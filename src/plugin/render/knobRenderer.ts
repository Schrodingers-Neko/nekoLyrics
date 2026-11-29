import type { DisplayMode } from "../../shared/types.js";
import { escapeXml, estimateTextEmWidth } from "./lyricsAnimator.js";

export interface KnobRenderInput {
    width: number;
    height: number;
    hasMedia: boolean;
    isInstrumental: boolean;
    title: string;
    offsetMs: number;
    mode: DisplayMode;
    modeLabel?: string;
    noMediaLabel?: string;
    instrumentalLabel?: string;
}

const KNOB_FONT_FAMILY = "HarmonyOS Sans, Segoe UI, Microsoft YaHei, Arial";

function formatOffsetLabel(offsetMs: number): string {
    const sec = offsetMs / 1000;
    const sign = sec > 0.001 ? "+" : "";
    return `${sign}${sec.toFixed(1)}s`;
}

function truncateToWidth(text: string, fontSize: number, maxWidth: number): string {
    if (!text) return "";
    if (estimateTextEmWidth(text) * fontSize <= maxWidth) {
        return text;
    }
    const chars = Array.from(text);
    const ellipsisEm = estimateTextEmWidth("…");
    let current = "";
    let currentEm = ellipsisEm;
    for (const ch of chars) {
        const chEm = estimateTextEmWidth(ch);
        if ((currentEm + chEm) * fontSize > maxWidth) {
            break;
        }
        current += ch;
        currentEm += chEm;
    }
    return current ? `${current.trimEnd()}…` : "…";
}

export function renderKnobSvg(input: KnobRenderInput): string {
    const w = Math.max(64, input.width);
    const h = Math.max(64, input.height);
    const padX = w * 0.1;
    const maxTextWidth = w - padX * 2;

    const rawTopLabel = !input.hasMedia
        ? (input.noMediaLabel || "No media")
        : input.isInstrumental
            ? (input.instrumentalLabel || "Instrumental")
            : (input.title || "Lyrics");

    const titleSize = Math.max(10, Math.round(h * 0.13));
    const topLabel = truncateToWidth(rawTopLabel, titleSize, maxTextWidth);

    const offsetLabel = formatOffsetLabel(input.offsetMs);
    const hasOffset = Math.abs(input.offsetMs) >= 1;
    const offsetColor = hasOffset ? "rgb(255,178,56)" : "rgb(255,255,255)";
    const offsetSize = Math.max(16, Math.round(Math.min(h * 0.27, w * 0.25)));

    // Bipolar offset gauge (-5s .. +5s)
    const trackW = Math.round(w * 0.76);
    const trackH = Math.max(4, Math.round(h * 0.05));
    const trackX = Math.round((w - trackW) / 2);
    const trackY = Math.round(h * 0.64);
    const trackRx = Math.round(trackH / 2);
    const centerX = w / 2;

    const norm = Math.max(-1, Math.min(1, input.offsetMs / 5000));
    const halfTrack = trackW / 2;
    const fillW = Math.abs(norm) * halfTrack;
    const fillX = norm >= 0 ? centerX : centerX - fillW;

    const gaugeFill = hasOffset && fillW >= 1
        ? `<rect x="${fillX.toFixed(1)}" y="${trackY}" width="${fillW.toFixed(1)}" height="${trackH}" rx="${trackRx}" fill="rgb(255,178,56)"/>`
        : `<circle cx="${centerX}" cy="${(trackY + trackH / 2).toFixed(1)}" r="${Math.max(2, Math.round(trackH * 0.7))}" fill="rgb(0,120,255)"/>`;

    const modeText = input.modeLabel || input.mode.toUpperCase();
    const footerSize = Math.max(10, Math.round(h * 0.125));
    const footerLabel = truncateToWidth(modeText, footerSize, maxTextWidth);

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
        `<text x="${centerX}" y="${(h * 0.22).toFixed(1)}" font-family="${KNOB_FONT_FAMILY}" font-weight="bold" font-size="${titleSize}" fill="rgb(185,185,185)" text-anchor="middle">${escapeXml(topLabel)}</text>` +
        `<text x="${centerX}" y="${(h * 0.53).toFixed(1)}" font-family="${KNOB_FONT_FAMILY}" font-weight="bold" font-size="${offsetSize}" fill="${offsetColor}" text-anchor="middle">${escapeXml(offsetLabel)}</text>` +
        `<rect x="${trackX}" y="${trackY}" width="${trackW}" height="${trackH}" rx="${trackRx}" fill="rgb(58,58,58)"/>` +
        `<rect x="${(centerX - 0.75).toFixed(2)}" y="${trackY - 1}" width="1.5" height="${trackH + 2}" fill="rgb(130,130,130)"/>` +
        gaugeFill +
        `<text x="${centerX}" y="${(h * 0.86).toFixed(1)}" font-family="${KNOB_FONT_FAMILY}" font-weight="bold" font-size="${footerSize}" fill="rgb(160,160,160)" text-anchor="middle">${escapeXml(footerLabel)}</text>` +
        "</svg>";
}
