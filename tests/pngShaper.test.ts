import assert from "node:assert/strict";
import test from "node:test";
import { decodePngRgba, encodePngRgba, shapePngForKey } from "../src/plugin/render/pngShaper.js";

function makeRectRgbaPng(width: number, height: number, r = 240, g = 80, b = 160, a = 255): Buffer {
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            rgba[idx] = r;
            rgba[idx + 1] = g;
            rgba[idx + 2] = b;
            rgba[idx + 3] = a;
        }
    }
    return encodePngRgba(width, height, rgba);
}

test("encodePngRgba and decodePngRgba round-trip RGBA buffers accurately", () => {
    const png = makeRectRgbaPng(16, 12, 100, 150, 200, 255);
    const decoded = decodePngRgba(png);
    assert.ok(decoded);
    assert.equal(decoded.width, 16);
    assert.equal(decoded.height, 12);
    assert.equal(decoded.rgba[0], 100);
    assert.equal(decoded.rgba[1], 150);
    assert.equal(decoded.rgba[2], 200);
    assert.equal(decoded.rgba[3], 255);
});

test("shapePngForKey center-crops 16:9 PNG to 1:1 and applies square, rounded, and circle masks", () => {
    const src = makeRectRgbaPng(160, 90, 220, 120, 60, 255);

    const square = shapePngForKey(src, 144, 144, "cover-square");
    assert.ok(square);
    assert.equal(square.width, 144);
    assert.equal(square.height, 144);
    const squareDecoded = decodePngRgba(square.png)!;
    assert.equal(squareDecoded.rgba[3], 255); // corner opaque

    const rounded = shapePngForKey(src, 144, 144, "cover-rounded");
    assert.ok(rounded);
    const roundedDecoded = decodePngRgba(rounded.png)!;
    assert.equal(roundedDecoded.rgba[3], 0); // top-left corner transparent
    const centerIdx = (72 * 144 + 72) * 4;
    assert.equal(roundedDecoded.rgba[centerIdx + 3], 255);

    const circle = shapePngForKey(src, 144, 144, "cover-circle");
    assert.ok(circle);
    const circleDecoded = decodePngRgba(circle.png)!;
    // Top-left corner (0,0) and outer edge pixel transparent for clean rotation
    assert.equal(circleDecoded.rgba[3], 0);
    assert.equal(circleDecoded.rgba[(0 * 144 + 72) * 4 + 3], 0);
    assert.equal(circleDecoded.rgba[centerIdx + 3], 255);

    const contained = shapePngForKey(src, 144, 144, "contain");
    assert.ok(contained);
    assert.equal(contained.width, 144);
    assert.equal(contained.height, 81);
});
