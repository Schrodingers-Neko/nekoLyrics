import assert from "node:assert/strict";
import test from "node:test";
import { BLANK_IMAGE } from "../src/plugin/render/lyricsAnimator.js";
import { renderArtworkDataUrl } from "../src/plugin/render/artworkRenderer.js";

function decodeSvgDataUrl(url: string): string {
    const prefix = "data:image/svg+xml;charset=utf8,";
    assert.ok(url.startsWith(prefix));
    return decodeURIComponent(url.slice(prefix.length));
}

test("renderArtworkDataUrl renders SVG Tiny 1.2 with rotation, opacity, paused dim, and idle placeholder", () => {
    const imgUrl = "data:image/png;base64,AAAA";

    // Playing circular artwork with rotation and 80% opacity
    const playingUrl = renderArtworkDataUrl({
        width: 144,
        height: 144,
        hasMedia: true,
        playing: true,
        preparedImage: { dataUrl: imgUrl, drawWidth: 144, drawHeight: 144 },
        artworkStyle: "cover-circle",
        rotateArtwork: true,
        rotationDeg: 45,
        artworkOpacity: 80,
        pausedBehavior: "dim",
        pausedOpacity: 50,
        showIdlePlaceholder: true
    });
    const playingSvg = decodeSvgDataUrl(playingUrl);
    assert.match(playingSvg, /viewBox="0 0 144 144"/);
    assert.match(playingSvg, /transform="rotate\(45\.0 72 72\)"/);
    assert.match(playingSvg, /opacity="0\.80"/);
    assert.equal(playingSvg.includes("<clipPath"), false);
    assert.equal(playingSvg.includes("<filter"), false);

    // Paused in "dim" multiplies opacity and adds pause bars
    const pausedDimSvg = decodeSvgDataUrl(renderArtworkDataUrl({
        width: 144,
        height: 144,
        hasMedia: true,
        playing: false,
        preparedImage: { dataUrl: imgUrl, drawWidth: 144, drawHeight: 144 },
        artworkStyle: "cover-circle",
        rotateArtwork: true,
        rotationDeg: 45,
        artworkOpacity: 80,
        pausedBehavior: "dim",
        pausedOpacity: 50,
        showIdlePlaceholder: true
    }));
    assert.match(pausedDimSvg, /opacity="0\.40"/);
    assert.match(pausedDimSvg, /<circle cx="72" cy="72"/);

    // Paused in "hide" blanks the key
    const pausedHide = renderArtworkDataUrl({
        width: 144,
        height: 144,
        hasMedia: true,
        playing: false,
        preparedImage: { dataUrl: imgUrl, drawWidth: 144, drawHeight: 144 },
        artworkStyle: "cover-rounded",
        rotateArtwork: false,
        rotationDeg: 0,
        artworkOpacity: 100,
        pausedBehavior: "hide",
        pausedOpacity: 50,
        showIdlePlaceholder: true
    });
    assert.equal(pausedHide, BLANK_IMAGE);

    // Idle with placeholder off -> BLANK_IMAGE; placeholder on -> SVG disc placeholder
    assert.equal(renderArtworkDataUrl({
        width: 144,
        height: 144,
        hasMedia: false,
        playing: false,
        preparedImage: null,
        artworkStyle: "cover-rounded",
        rotateArtwork: false,
        rotationDeg: 0,
        artworkOpacity: 100,
        pausedBehavior: "dim",
        pausedOpacity: 50,
        showIdlePlaceholder: false
    }), BLANK_IMAGE);

    const idleSvg = decodeSvgDataUrl(renderArtworkDataUrl({
        width: 144,
        height: 144,
        hasMedia: false,
        playing: false,
        preparedImage: null,
        artworkStyle: "cover-rounded",
        rotateArtwork: false,
        rotationDeg: 0,
        artworkOpacity: 100,
        pausedBehavior: "dim",
        pausedOpacity: 50,
        showIdlePlaceholder: true
    }));
    assert.match(idleSvg, /viewBox="0 0 144 144"/);
});
