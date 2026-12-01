import type { ColorMode, DisplayMode } from "../../shared/types.js";

export const BLANK_IMAGE = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const BASE_Y_POS = [73, 55, 28, -20, -73] as const;

export function escapeXml(unsafe: string): string {
    if (!unsafe) return "";
    return unsafe.replace(/[<>&"']/g, (c) => {
        switch (c) {
            case "<":
                return "&lt;";
            case ">":
                return "&gt;";
            case "&":
                return "&amp;";
            case "\"":
                return "&quot;";
            case "'":
                return "&apos;";
            default:
                return c;
        }
    });
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
    const c = v * s;
    const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
    const m = v - c;
    let rgb: [number, number, number];
    if (h >= 0 && h < 1 / 6) rgb = [c, x, 0];
    else if (h < 2 / 6) rgb = [x, c, 0];
    else if (h < 3 / 6) rgb = [0, c, x];
    else if (h < 4 / 6) rgb = [0, x, c];
    else if (h < 5 / 6) rgb = [x, 0, c];
    else rgb = [c, 0, x];

    return [
        Math.floor((rgb[0] + m) * 255),
        Math.floor((rgb[1] + m) * 255),
        Math.floor((rgb[2] + m) * 255)
    ];
}

function isFullWidthChar(char: string): boolean {
    const codePoint = char.codePointAt(0) ?? 0;
    return (
        (codePoint >= 0x1100 && codePoint <= 0x115f) ||
        (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
        (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
        (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
        (codePoint >= 0xfe10 && codePoint <= 0xfe6f) ||
        (codePoint >= 0xff00 && codePoint <= 0xff60) ||
        (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
        (codePoint >= 0x1f300 && codePoint <= 0x1faff)
    );
}

const MONOSPACE_FONT_REGEX = /mono|consolas|courier|menlo|monaco|inconsolata|fira\s*(?:code|mono)|jetbrains|cascadia|source\s*code|\bhack\b|fixedsys|terminal|typewriter|andale|iosevka|monolisa|sarasa|meslo|cousine|coding|terminus|profont|fantasque|operator|anony|nsimsun|simsun|mingliu|\bcode\b|等宽|等距|更纱/i;
const WIDE_FONT_REGEX = /\b(?:arial\s*black|impact|wide\s*latin|copperplate|verdana|tahoma|lucida|century|bookman|rockwell|cooper|rounded|dejavu\s*sans|expanded|extended|heavy|black|wide)\b/i;

function getPrimaryFontName(fontFamily: string): string {
    return (fontFamily || "").split(",")[0]?.trim() ?? "";
}

export function isMonospaceFont(fontFamily: string): boolean {
    return MONOSPACE_FONT_REGEX.test(getPrimaryFontName(fontFamily));
}

export function isWideFont(fontFamily: string): boolean {
    return WIDE_FONT_REGEX.test(getPrimaryFontName(fontFamily));
}

export function estimateTextEmWidth(text: string, fontFamily = ""): number {
    const mono = isMonospaceFont(fontFamily);
    const wide = !mono && isWideFont(fontFamily);
    let width = 0;

    for (const char of text) {
        if (isFullWidthChar(char)) {
            width += 1.06;
        } else if (mono) {
            if (/[mwMW@#%&]/.test(char)) {
                width += 0.72;
            } else {
                width += 0.65;
            }
        } else if (/\s/.test(char)) {
            width += 0.36;
        } else if (/[ilI1'`.,:;!|]/.test(char)) {
            width += 0.36;
        } else if (/[mwMW@#%&]/.test(char)) {
            width += 1.02;
        } else if (/[A-Z0-9]/.test(char)) {
            width += 0.75;
        } else {
            width += 0.62;
        }
    }

    return wide ? width * 1.18 : width;
}

export function svgToDataUrl(svg: string): string {
    return `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
}

export function renderStatusSvg(
    width: number,
    height: number,
    line1: string,
    line2: string,
    color = "#ffffff",
    fontFamily = "Arial"
): string {
    const resolvedFont = fontFamily || "Arial";
    const safeFont = escapeXml(resolvedFont);
    const safeColor = escapeXml(color || "#ffffff");
    const maxWidth = Math.max(20, width * 0.88);
    const effectiveMaxWidth = Math.max(12, maxWidth - 6);
    const baseSize = width / height < 1.6 ? Math.min(20, width * 0.16) : 20 * (height / 66);

    const fit = (text: string, pref: number): number => {
        const em = estimateTextEmWidth(text, resolvedFont);
        const minSize = Math.max(6, Math.round(height * 0.045 * 10) / 10);
        const byWidth = em > 0 ? effectiveMaxWidth / em : pref;
        return Math.max(minSize, Math.min(pref, byWidth));
    };

    const makeText = (text: string, y: number, pref: number, opacity: number): string => {
        if (!text) return "";
        const size = Math.round(fit(text, pref) * 10) / 10;
        const strokeWidth = Math.max(1, Math.min(size * 0.065, height * 0.04));
        const needsClamp = estimateTextEmWidth(text, resolvedFont) * size > maxWidth;
        const widthAttr = needsClamp
            ? `textLength="${Math.round(maxWidth)}" lengthAdjust="spacingAndGlyphs"`
            : "";
        return `<text x="${width / 2}" y="${y}" font-family="${safeFont}" font-weight="bold" font-size="${size}" fill="${safeColor}" text-anchor="middle" opacity="${opacity}" stroke="black" stroke-width="${strokeWidth.toFixed(1)}" paint-order="stroke" ${widthAttr}>${escapeXml(text)}</text>`;
    };

    const parts: string[] = [];
    if (line1 && line2) {
        parts.push(makeText(line1, height * 0.42, baseSize, 1));
        parts.push(makeText(line2, height * 0.78, baseSize * 0.82, 0.72));
    } else if (line1 || line2) {
        parts.push(makeText(line1 || line2, height * 0.56, baseSize, 1));
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join("")}</svg>`;
}

export class LyricsAnimator {
    public width: number;
    public height: number;
    public color = "#ffffff";
    public colorMode: ColorMode = "center";
    public fontFamily = "Arial";

    private lines: [string, string, string, string] = ["", "", "", ""];
    private ypos: [number, number, number, number, number] = [73, 55, 28, -20, -73];
    private process = 1;
    private currentEffect = 1;
    private maxwidth = 120;
    private time = 0;

    constructor(width: number, height: number) {
        this.width = Math.max(1, width);
        this.height = Math.max(1, height);
        this.recomputeGeometry();
    }

    public resize(width: number, height: number): void {
        const w = Math.max(1, width);
        const h = Math.max(1, height);
        if (w === this.width && h === this.height) return;
        this.width = w;
        this.height = h;
        this.recomputeGeometry();
        this.reset();
    }

    public reset(): void {
        this.lines = ["", "", "", ""];
        this.process = 1;
    }

    private isCompactSurface(): boolean {
        return this.width / this.height < 1.6;
    }

    private recomputeGeometry(): void {
        const scale = this.height / 66;
        if (this.isCompactSurface()) {
            this.ypos = [
                this.height * 1.05,
                this.height * 0.78,
                this.height * 0.48,
                this.height * 0.14,
                -this.height * 0.25
            ];
        } else {
            this.ypos = [
                BASE_Y_POS[0] * scale,
                BASE_Y_POS[1] * scale,
                BASE_Y_POS[2] * scale,
                BASE_Y_POS[3] * scale,
                BASE_Y_POS[4] * scale
            ];
        }
        this.setMaxWidthForEffect();
    }

    private setMaxWidthForEffect(): void {
        if (this.currentEffect === 1) {
            this.maxwidth = Math.floor(this.width * 0.63);
        } else {
            this.maxwidth = Math.floor(this.width * 0.88);
        }
    }

    public setMode(mode: DisplayMode): void {
        const nextEffect = mode === "fade" ? 0 : mode === "double" ? 1 : mode === "scroll" ? 3 : 2;
        if (nextEffect !== this.currentEffect) {
            this.currentEffect = nextEffect;
            this.setMaxWidthForEffect();
        }
    }

    public addLine(newLine: string, currentLine: string): void {
        this.lines = [
            newLine || "",
            currentLine || "",
            this.lines[1],
            this.lines[0]
        ];
        this.process = 0;
    }

    public isAnimating(): boolean {
        return this.process < 1 || this.colorMode === "split";
    }

    private fittedFontSize(text: string, baseSize: number): number {
        const preferred = this.isCompactSurface()
            ? Math.min(baseSize * (this.height / 66), this.width * 0.21)
            : baseSize * (this.height / 66);
        const estimatedEm = estimateTextEmWidth(text, this.fontFamily);
        const effectiveMaxWidth = Math.max(12, this.maxwidth - 6);
        const fitted = estimatedEm > 0 ? effectiveMaxWidth / estimatedEm : preferred;
        const minimum = Math.max(6, Math.round(this.height * 0.045 * 10) / 10);
        return Math.max(minimum, Math.min(preferred, fitted));
    }

    public getSvg(): string {
        const fill = this.colorMode !== "center"
            ? "url(#rainbow)"
            : escapeXml(this.color || "#ffffff");

        this.time++;
        const nextProcess = this.process + 0.1;
        this.process = nextProcess >= 0.999 ? 1 : nextProcess;

        let body: string;
        switch (this.currentEffect) {
            case 0:
                body = this.renderFade(this.process, fill);
                break;
            case 1:
                body = this.renderDouble(this.process, fill);
                break;
            case 2:
                body = this.renderSingle(this.process, fill);
                break;
            case 3:
                body = this.renderScroll(this.process, fill);
                break;
            default:
                body = this.renderDouble(this.process, fill);
                break;
        }

        if (this.colorMode !== "center") {
            body = this.buildRainbowDefs() + body;
        }

        return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}">${body}</svg>`;
    }

    private renderFade(progress: number, fill: string): string {
        const parts: string[] = [];
        for (let i = 0; i < 3; i++) {
            const text = this.lines[i];
            if (!text) continue;
            if (i === 2 && (progress >= 0.99 || text === this.lines[1])) continue;
            const startY = this.ypos[i] ?? 0;
            const endY = this.ypos[i + 1] ?? 0;
            const y = startY + (endY - startY) * progress;
            const startSize = i === 2 ? 26 : 18;
            const endSize = i === 1 ? 26 : 18;
            const fontSize = this.fittedFontSize(text, startSize + (endSize - startSize) * progress);
            const startOpacity = i === 2 ? 1 : 0.48;
            const endOpacity = i === 1 ? 1 : 0.48;
            const opacity = startOpacity + (endOpacity - startOpacity) * progress;
            parts.push(this.svgText(text, fill, this.width / 2, y, fontSize, opacity));
        }
        return parts.join("\n");
    }

    private renderDouble(progress: number, fill: string): string {
        const angleIn = 45 - 45 * progress;
        const angleOut = -45 * progress;
        const cx = this.width / 2;
        const cy = this.height / 2;
        const padX = Math.max(4, Math.round(this.width * 0.015));
        const y1 = this.height * 0.34;
        const y2 = this.height * 0.8;
        const inBottom = this.lines[0] === this.lines[1] ? "" : this.lines[0];

        let out = `<g transform="rotate(${angleIn.toFixed(2)}, ${cx}, ${cy})">` +
            this.svgText(this.lines[1], fill, padX, y1, this.fittedFontSize(this.lines[1], 24), 1, "start") +
            this.svgText(inBottom, fill, this.width - padX, y2, this.fittedFontSize(inBottom, 24), 1, "end") +
            "</g>";

        const outTop = this.lines[2];
        const outBottom = this.lines[3] === outTop ? "" : this.lines[3];
        if (progress < 0.99 && (outTop || outBottom)) {
            out += `<g transform="rotate(${angleOut.toFixed(2)}, ${cx}, ${cy})">` +
                this.svgText(outTop, fill, padX - (this.width / 2) * progress, y1, this.fittedFontSize(outTop, 24), 1 - progress, "start") +
                this.svgText(outBottom, fill, this.width - padX + (this.width / 2) * progress, y2, this.fittedFontSize(outBottom, 24), 1 - progress, "end") +
                "</g>";
        }

        return out;
    }

    private renderSingle(progress: number, fill: string): string {
        const parts: string[] = [];
        const y = (this.height / 3) * 2;
        const inText = this.lines[1];
        if (inText) {
            const x = -this.width + (this.width / 2 + this.width) * progress;
            parts.push(this.svgText(inText, fill, x, y, this.fittedFontSize(inText, 36), 1));
        }
        const outText = this.lines[2];
        if (outText && outText !== inText && progress < 0.99) {
            const x = this.width / 2 + this.width * progress;
            parts.push(this.svgText(outText, fill, x, y, this.fittedFontSize(outText, 36), 1 - progress));
        }
        return parts.join("\n");
    }

    private renderScroll(progress: number, fill: string): string {
        const parts: string[] = [];
        const centerY = this.height * 0.6;
        const inText = this.lines[1];
        const newSize = this.fittedFontSize(inText, 24);
        const newY = (this.height + newSize) + (centerY - (this.height + newSize)) * progress;

        const outText = this.lines[2];
        if (outText && outText !== inText && progress < 0.99) {
            const oldSize = this.fittedFontSize(outText, 24);
            const oldY = centerY + (-oldSize - centerY) * progress;
            parts.push(this.svgText(outText, fill, this.width / 2, oldY, oldSize, 1 - progress));
        }
        if (inText) {
            parts.push(this.svgText(inText, fill, this.width / 2, newY, newSize, 1));
        }
        return parts.join("\n");
    }

    private buildRainbowDefs(): string {
        const numStops = 6;
        const stops: string[] = [];
        for (let i = 0; i <= numStops; i++) {
            const hue = (this.time * 0.04 + i / numStops) % 1;
            const [r, g, b] = hsvToRgb(hue, 1, 1);
            stops.push(`<stop offset="${(i / numStops) * 100}%" stop-color="rgb(${r},${g},${b})"/>`);
        }
        return `<defs><linearGradient id="rainbow" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${2 * this.width}" y2="0">${stops.join("")}</linearGradient></defs>`;
    }

    private svgText(
        text: string,
        fill: string,
        x: number,
        y: number,
        fontSize: number,
        opacity: number,
        anchor: "start" | "middle" | "end" = "middle"
    ): string {
        if (!text) return "";
        const resolvedFont = this.fontFamily || "Arial";
        const roundedSize = Math.max(1, Math.round(fontSize * 10) / 10);
        const strokeWidth = Math.max(1, Math.min(roundedSize * 0.065, this.height * 0.04));
        const needsWidthLimit = estimateTextEmWidth(text, resolvedFont) * roundedSize > this.maxwidth;
        const widthAttr = needsWidthLimit
            ? `textLength="${Math.max(1, Math.round(this.maxwidth))}" lengthAdjust="spacingAndGlyphs"`
            : "";
        const safeFont = escapeXml(resolvedFont);

        return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="${safeFont}" font-weight="bold" font-size="${roundedSize}" fill="${fill}" text-anchor="${anchor}" opacity="${opacity.toFixed(2)}" stroke="black" stroke-width="${strokeWidth.toFixed(1)}" paint-order="stroke" ${widthAttr}>${escapeXml(text)}</text>`;
    }
}
