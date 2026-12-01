import type { ArtworkPausedBehavior, ArtworkStyle } from "../../shared/types.js";
import { BLANK_IMAGE, svgToDataUrl } from "./lyricsAnimator.js";

export interface PreparedArtworkImage {
    dataUrl: string;
    drawWidth: number;
    drawHeight: number;
}

export interface ArtworkRenderInput {
    width: number;
    height: number;
    hasMedia: boolean;
    playing: boolean;
    preparedImage: PreparedArtworkImage | null;
    artworkStyle: ArtworkStyle;
    rotateArtwork: boolean;
    rotationDeg: number;
    artworkOpacity: number;
    pausedBehavior: ArtworkPausedBehavior;
    pausedOpacity: number;
    showIdlePlaceholder: boolean;
}

function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
}

/**
 * Renders a subtle SVG Tiny 1.2 disc/music-note placeholder when idle or coverless.
 */
export function renderArtworkPlaceholderSvg(width: number, height: number): string {
    const w = Math.max(48, Math.round(width));
    const h = Math.max(48, Math.round(height));
    const cx = w / 2;
    const cy = h / 2;
    const minSide = Math.min(w, h);
    const cardPad = Math.round(minSide * 0.08);
    const cardSize = minSide - cardPad * 2;
    const cardRx = Math.round(cardSize * 0.16);
    const outerR = Math.round(cardSize * 0.34);
    const innerR = Math.max(3, Math.round(cardSize * 0.1));

    return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">` +
        `<rect x="0" y="0" width="${w}" height="${h}" fill="#000000"/>` +
        `<rect x="${Math.round(cx - cardSize / 2)}" y="${Math.round(cy - cardSize / 2)}" width="${cardSize}" height="${cardSize}" rx="${cardRx}" fill="#17191e" stroke="#2c303a" stroke-width="2"/>` +
        `<circle cx="${cx}" cy="${cy}" r="${outerR}" fill="#232731" stroke="#454c5c" stroke-width="2"/>` +
        `<circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#17191e" stroke="#6f788c" stroke-width="2"/>` +
        "</svg>"
    );
}

/**
 * Renders album artwork, optional dim+pause glyph, or placeholder into an SVG Tiny 1.2 data URL.
 */
export function renderArtworkDataUrl(input: ArtworkRenderInput): string {
    const w = Math.max(48, Math.round(input.width));
    const h = Math.max(48, Math.round(input.height));

    if (!input.hasMedia || !input.preparedImage) {
        return input.showIdlePlaceholder
            ? svgToDataUrl(renderArtworkPlaceholderSvg(w, h))
            : BLANK_IMAGE;
    }

    if (!input.playing && input.pausedBehavior === "hide") {
        return BLANK_IMAGE;
    }

    const baseOpacity = clamp(input.artworkOpacity, 10, 100) / 100;
    const pauseFactor = !input.playing && input.pausedBehavior === "dim"
        ? clamp(input.pausedOpacity, 10, 90) / 100
        : 1;
    const effectiveOpacity = clamp(baseOpacity * pauseFactor, 0.05, 1);

    const drawW = Math.max(1, Math.min(w, Math.round(input.preparedImage.drawWidth)));
    const drawH = Math.max(1, Math.min(h, Math.round(input.preparedImage.drawHeight)));
    const x = Math.round((w - drawW) / 2);
    const y = Math.round((h - drawH) / 2);

    const shouldRotate = input.artworkStyle === "cover-circle" && input.rotateArtwork;
    const angle = ((input.rotationDeg % 360) + 360) % 360;
    const transformAttr = shouldRotate ? ` transform="rotate(${angle.toFixed(1)} ${w / 2} ${h / 2})"` : "";
    const opacityAttr = effectiveOpacity < 0.999 ? ` opacity="${effectiveOpacity.toFixed(2)}"` : "";

    let pauseOverlay = "";
    if (!input.playing && input.pausedBehavior === "dim") {
        const minSide = Math.min(w, h);
        const badgeR = Math.round(minSide * 0.19);
        const barW = Math.max(3, Math.round(minSide * 0.065));
        const barH = Math.max(8, Math.round(minSide * 0.2));
        const gap = Math.max(3, Math.round(minSide * 0.06));
        const leftX = Math.round(w / 2 - gap / 2 - barW);
        const rightX = Math.round(w / 2 + gap / 2);
        const barY = Math.round(h / 2 - barH / 2);
        const barRx = Math.max(1, Math.round(barW / 3));

        pauseOverlay =
            `<circle cx="${w / 2}" cy="${h / 2}" r="${badgeR}" fill="#000000" fill-opacity="0.55"/>` +
            `<rect x="${leftX}" y="${barY}" width="${barW}" height="${barH}" rx="${barRx}" fill="#ffffff" fill-opacity="0.95"/>` +
            `<rect x="${rightX}" y="${barY}" width="${barW}" height="${barH}" rx="${barRx}" fill="#ffffff" fill-opacity="0.95"/>`;
    }

    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">` +
        `<rect x="0" y="0" width="${w}" height="${h}" fill="#000000"/>` +
        `<image x="${x}" y="${y}" width="${drawW}" height="${drawH}"${opacityAttr}${transformAttr} xlink:href="${input.preparedImage.dataUrl}"/>` +
        pauseOverlay +
        "</svg>";

    return svgToDataUrl(svg);
}
