import zlib from "node:zlib";
import type { ArtworkStyle } from "../../shared/types.js";

export interface DecodedRgbaImage {
    width: number;
    height: number;
    rgba: Uint8Array;
}

export interface ShapedPngOutput {
    png: Buffer;
    width: number;
    height: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(buf: Uint8Array): number {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Buffer {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, "ascii");
    Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(out, 8);
    const crc = crc32(out.subarray(4, 8 + data.length));
    out.writeUInt32BE(crc, 8 + data.length);
    return out;
}

function paethPredictor(a: number, b: number, c: number): number {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
}

/**
 * Decodes a non-interlaced 8-bit PNG buffer into tightly packed RGBA pixels.
 */
export function decodePngRgba(input: Uint8Array): DecodedRgbaImage | null {
    if (input.length < 33 || !Buffer.from(input.subarray(0, 8)).equals(PNG_SIGNATURE)) {
        return null;
    }

    let offset = 8;
    let width = 0;
    let height = 0;
    let colorType = 0;
    let palette: Uint8Array | null = null;
    let trns: Uint8Array | null = null;
    const idatParts: Uint8Array[] = [];

    while (offset + 12 <= input.length) {
        const view = new DataView(input.buffer, input.byteOffset + offset, 8);
        const len = view.getUint32(0, false);
        const type = String.fromCharCode(input[offset + 4]!, input[offset + 5]!, input[offset + 6]!, input[offset + 7]!);
        const dataStart = offset + 8;
        const dataEnd = dataStart + len;
        if (dataEnd + 4 > input.length) return null;
        const payload = input.subarray(dataStart, dataEnd);

        if (type === "IHDR" && len >= 13) {
            const ihdr = new DataView(payload.buffer, payload.byteOffset, 13);
            width = ihdr.getUint32(0, false);
            height = ihdr.getUint32(4, false);
            const bitDepth = payload[8]!;
            colorType = payload[9]!;
            const compression = payload[10]!;
            const filter = payload[11]!;
            const interlace = payload[12]!;
            if (width === 0 || height === 0 || width > 2048 || height > 2048) return null;
            if (bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0) return null;
        } else if (type === "PLTE") {
            palette = payload;
        } else if (type === "tRNS") {
            trns = payload;
        } else if (type === "IDAT") {
            idatParts.push(payload);
        } else if (type === "IEND") {
            break;
        }
        offset = dataEnd + 4;
    }

    if (width === 0 || height === 0 || idatParts.length === 0) return null;

    const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : (colorType === 0 || colorType === 3) ? 1 : 0;
    if (channels === 0) return null;

    let inflated: Buffer;
    try {
        inflated = zlib.inflateSync(Buffer.concat(idatParts));
    } catch {
        return null;
    }

    const stride = width * channels;
    if (inflated.length < height * (stride + 1)) return null;

    const rawScanlines = new Uint8Array(height * stride);
    for (let y = 0; y < height; y++) {
        const srcRowStart = y * (stride + 1);
        const filterType = inflated[srcRowStart]!;
        const rowOut = y * stride;
        const prevRowOut = (y - 1) * stride;

        for (let x = 0; x < stride; x++) {
            const rawByte = inflated[srcRowStart + 1 + x]!;
            const a = x >= channels ? rawScanlines[rowOut + x - channels]! : 0;
            const b = y > 0 ? rawScanlines[prevRowOut + x]! : 0;
            const c = (x >= channels && y > 0) ? rawScanlines[prevRowOut + x - channels]! : 0;

            let recon: number;
            switch (filterType) {
                case 0: recon = rawByte; break;
                case 1: recon = (rawByte + a) & 0xff; break;
                case 2: recon = (rawByte + b) & 0xff; break;
                case 3: recon = (rawByte + ((a + b) >> 1)) & 0xff; break;
                case 4: recon = (rawByte + paethPredictor(a, b, c)) & 0xff; break;
                default: return null;
            }
            rawScanlines[rowOut + x] = recon;
        }
    }

    const rgba = new Uint8Array(width * height * 4);
    if (colorType === 6) {
        rgba.set(rawScanlines);
        return { width, height, rgba };
    }

    for (let i = 0; i < width * height; i++) {
        const dst = i * 4;
        if (colorType === 2) {
            const s = i * 3;
            rgba[dst] = rawScanlines[s]!;
            rgba[dst + 1] = rawScanlines[s + 1]!;
            rgba[dst + 2] = rawScanlines[s + 2]!;
            rgba[dst + 3] = 255;
        } else if (colorType === 0) {
            const v = rawScanlines[i]!;
            rgba[dst] = v;
            rgba[dst + 1] = v;
            rgba[dst + 2] = v;
            rgba[dst + 3] = 255;
        } else if (colorType === 4) {
            const s = i * 2;
            const v = rawScanlines[s]!;
            rgba[dst] = v;
            rgba[dst + 1] = v;
            rgba[dst + 2] = v;
            rgba[dst + 3] = rawScanlines[s + 1]!;
        } else if (colorType === 3) {
            if (!palette) return null;
            const idx = rawScanlines[i]!;
            const pOff = idx * 3;
            if (pOff + 2 >= palette.length) return null;
            rgba[dst] = palette[pOff]!;
            rgba[dst + 1] = palette[pOff + 1]!;
            rgba[dst + 2] = palette[pOff + 2]!;
            rgba[dst + 3] = trns && idx < trns.length ? trns[idx]! : 255;
        }
    }

    return { width, height, rgba };
}

/**
 * Encodes an RGBA pixel buffer into a standard 32-bit PNG using Sub filtering.
 */
export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0; // compression
    ihdr[11] = 0; // filter
    ihdr[12] = 0; // interlace

    const stride = width * 4;
    const raw = Buffer.alloc(height * (stride + 1));
    for (let y = 0; y < height; y++) {
        const dstStart = y * (stride + 1);
        const srcStart = y * stride;
        raw[dstStart] = 1; // Sub filter
        for (let x = 0; x < stride; x++) {
            const cur = rgba[srcStart + x]!;
            const left = x >= 4 ? rgba[srcStart + x - 4]! : 0;
            raw[dstStart + 1 + x] = (cur - left) & 0xff;
        }
    }

    const compressed = zlib.deflateSync(raw, { level: 6 });
    return Buffer.concat([
        PNG_SIGNATURE,
        makeChunk("IHDR", ihdr),
        makeChunk("IDAT", compressed),
        makeChunk("IEND", Buffer.alloc(0))
    ]);
}

function sampleBilinearRgba(
    src: DecodedRgbaImage,
    sx: number,
    sy: number
): [number, number, number, number] {
    const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(sx)));
    const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(sy)));
    const x1 = Math.min(src.width - 1, x0 + 1);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const fx = Math.max(0, Math.min(1, sx - x0));
    const fy = Math.max(0, Math.min(1, sy - y0));

    const idx00 = (y0 * src.width + x0) * 4;
    const idx10 = (y0 * src.width + x1) * 4;
    const idx01 = (y1 * src.width + x0) * 4;
    const idx11 = (y1 * src.width + x1) * 4;

    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;

    return [
        Math.round(src.rgba[idx00]! * w00 + src.rgba[idx10]! * w10 + src.rgba[idx01]! * w01 + src.rgba[idx11]! * w11),
        Math.round(src.rgba[idx00 + 1]! * w00 + src.rgba[idx10 + 1]! * w10 + src.rgba[idx01 + 1]! * w01 + src.rgba[idx11 + 1]! * w11),
        Math.round(src.rgba[idx00 + 2]! * w00 + src.rgba[idx10 + 2]! * w10 + src.rgba[idx01 + 2]! * w01 + src.rgba[idx11 + 2]! * w11),
        Math.round(src.rgba[idx00 + 3]! * w00 + src.rgba[idx10 + 3]! * w10 + src.rgba[idx01 + 3]! * w01 + src.rgba[idx11 + 3]! * w11)
    ];
}

function computeShapeCoverage(x: number, y: number, outW: number, outH: number, style: ArtworkStyle): number {
    if (style === "cover-square" || style === "contain") {
        return 1;
    }
    const size = Math.min(outW, outH);
    const cx = outW / 2;
    const cy = outH / 2;
    const px = x + 0.5 - cx;
    const py = y + 0.5 - cy;

    if (style === "cover-circle") {
        // Leave ~1px transparent margin so SVG rotation stays strictly inside canvas bounds.
        const radius = Math.max(4, size / 2 - 1.0);
        const dist = Math.hypot(px, py) - radius;
        return Math.max(0, Math.min(1, 0.5 - dist));
    }

    // "cover-rounded": smooth anti-aliased rounded square (~17% corner radius)
    const half = Math.max(4, size / 2 - 0.5);
    const radius = Math.max(4, size * 0.17);
    const inner = half - radius;
    const qx = Math.abs(px) - inner;
    const qy = Math.abs(py) - inner;
    const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
    return Math.max(0, Math.min(1, 0.5 - dist));
}

/**
 * Center-crops (for cover styles) or aspect-fits (for contain), scales to key dimensions,
 * and applies anti-aliased alpha masking into a compact RGBA PNG.
 */
export function shapePngForKey(
    pngBytes: Uint8Array,
    targetWidth: number,
    targetHeight: number,
    style: ArtworkStyle
): ShapedPngOutput | null {
    const decoded = decodePngRgba(pngBytes);
    if (!decoded) return null;

    const maxW = Math.max(32, Math.round(targetWidth));
    const maxH = Math.max(32, Math.round(targetHeight));

    let outW: number;
    let outH: number;
    let cropX = 0;
    let cropY = 0;
    let cropW = decoded.width;
    let cropH = decoded.height;

    if (style === "contain") {
        const scale = Math.min(maxW / decoded.width, maxH / decoded.height);
        outW = Math.max(1, Math.round(decoded.width * scale));
        outH = Math.max(1, Math.round(decoded.height * scale));
    } else {
        const side = Math.min(maxW, maxH);
        outW = side;
        outH = side;
        const srcSquare = Math.min(decoded.width, decoded.height);
        cropW = srcSquare;
        cropH = srcSquare;
        cropX = (decoded.width - srcSquare) / 2;
        cropY = (decoded.height - srcSquare) / 2;
    }

    const outRgba = new Uint8Array(outW * outH * 4);
    for (let y = 0; y < outH; y++) {
        const sy = cropY + ((y + 0.5) * cropH) / outH - 0.5;
        for (let x = 0; x < outW; x++) {
            const sx = cropX + ((x + 0.5) * cropW) / outW - 0.5;
            const [r, g, b, a] = sampleBilinearRgba(decoded, sx, sy);
            const cov = computeShapeCoverage(x, y, outW, outH, style);
            const dstIdx = (y * outW + x) * 4;
            const alpha = Math.round(a * cov);
            if (alpha === 0) {
                outRgba[dstIdx] = 0;
                outRgba[dstIdx + 1] = 0;
                outRgba[dstIdx + 2] = 0;
                outRgba[dstIdx + 3] = 0;
            } else {
                outRgba[dstIdx] = r;
                outRgba[dstIdx + 1] = g;
                outRgba[dstIdx + 2] = b;
                outRgba[dstIdx + 3] = alpha;
            }
        }
    }

    return {
        png: encodePngRgba(outW, outH, outRgba),
        width: outW,
        height: outH
    };
}
