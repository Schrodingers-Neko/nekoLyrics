export interface ImageDimensions {
    width: number;
    height: number;
}

/**
 * Reads pixel dimensions from PNG, JPEG, GIF, or WebP headers without external dependencies.
 */
export function parseImageDimensions(data: Uint8Array): ImageDimensions | null {
    if (data.length < 10) return null;

    // PNG: 8-byte signature + IHDR chunk (width at offset 16, height at offset 20, big-endian)
    if (
        data.length >= 24 &&
        data[0] === 0x89 &&
        data[1] === 0x50 &&
        data[2] === 0x4e &&
        data[3] === 0x47
    ) {
        const width = ((data[16]! << 24) | (data[17]! << 16) | (data[18]! << 8) | data[19]!) >>> 0;
        const height = ((data[20]! << 24) | (data[21]! << 16) | (data[22]! << 8) | data[23]!) >>> 0;
        return width > 0 && height > 0 ? { width, height } : null;
    }

    // GIF: "GIF87a" / "GIF89a"
    if (data.length >= 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) {
        const width = data[6]! | (data[7]! << 8);
        const height = data[8]! | (data[9]! << 8);
        return width > 0 && height > 0 ? { width, height } : null;
    }

    // WebP: RIFF....WEBP (VP8 / VP8L / VP8X)
    if (
        data.length >= 30 &&
        data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46 &&
        data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50
    ) {
        const chunk = String.fromCharCode(data[12]!, data[13]!, data[14]!, data[15]!);
        if (chunk === "VP8 " && data.length >= 30) {
            const width = (data[26]! | (data[27]! << 8)) & 0x3fff;
            const height = (data[28]! | (data[29]! << 8)) & 0x3fff;
            return width > 0 && height > 0 ? { width, height } : null;
        }
        if (chunk === "VP8L" && data.length >= 25) {
            const bits = data[21]! | (data[22]! << 8) | (data[23]! << 16) | (data[24]! << 24);
            const width = (bits & 0x3fff) + 1;
            const height = ((bits >> 14) & 0x3fff) + 1;
            return width > 0 && height > 0 ? { width, height } : null;
        }
        if (chunk === "VP8X" && data.length >= 30) {
            const width = (data[24]! | (data[25]! << 8) | (data[26]! << 16)) + 1;
            const height = (data[27]! | (data[28]! << 8) | (data[29]! << 16)) + 1;
            return width > 0 && height > 0 ? { width, height } : null;
        }
    }

    // JPEG: scan SOF markers (0xFFC0..0xFFCF except DHT/DAC/RST)
    if (data[0] === 0xff && data[1] === 0xd8) {
        let offset = 2;
        while (offset + 4 < data.length) {
            if (data[offset] !== 0xff) break;
            const marker = data[offset + 1]!;
            if (marker === 0xd9 || marker === 0xda) break;
            if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
                offset += 2;
                continue;
            }
            const segLen = (data[offset + 2]! << 8) | data[offset + 3]!;
            if (segLen < 2 || offset + 2 + segLen > data.length) break;
            const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
            if (isSof && offset + 9 < data.length) {
                const height = (data[offset + 5]! << 8) | data[offset + 6]!;
                const width = (data[offset + 7]! << 8) | data[offset + 8]!;
                return width > 0 && height > 0 ? { width, height } : null;
            }
            offset += 2 + segLen;
        }
    }

    return null;
}
