import assert from "node:assert/strict";
import test from "node:test";
import { renderKnobSvg } from "../src/plugin/render/knobRenderer.js";
import { LyricsAnimator, renderStatusSvg } from "../src/plugin/render/lyricsAnimator.js";

test("LyricsAnimator emits valid viewBox, escapes fontFamily/text, and settles idle state", () => {
    const anim = new LyricsAnimator(750, 66);
    anim.fontFamily = "My \"Font\" & Co";
    anim.color = "#ffaa33";
    anim.colorMode = "center";

    for (const mode of ["double", "fade", "scroll", "single"] as const) {
        anim.setMode(mode);
        anim.addLine("Next <Line>", "Current & Line");
        assert.equal(anim.isAnimating(), true);

        let svg = "";
        for (let i = 0; i < 10; i++) {
            svg = anim.getSvg();
        }
        assert.equal(anim.isAnimating(), false);
        assert.ok(svg.includes("viewBox=\"0 0 750 66\""));
        assert.ok(svg.includes("My &quot;Font&quot; &amp; Co"));
        assert.ok(!svg.includes("<Current & Line>"));
    }
});

test("LyricsAnimator adapts cleanly to square LCD keys and clamps overflowing lines", () => {
    const anim = new LyricsAnimator(144, 144);
    anim.setMode("fade");
    anim.addLine("A very long lyric line that should be clamped within key bounds", "Second very long line");
    const svg = anim.getSvg();
    assert.ok(svg.includes("viewBox=\"0 0 144 144\""));
    assert.ok(svg.includes("lengthAdjust=\"spacingAndGlyphs\""));

    const status = renderStatusSvg(370, 66, "Track Title", "Artist");
    assert.ok(status.includes("viewBox=\"0 0 370 66\""));
});

test("renderKnobSvg displays transparent background, bipolar gauge, localized mode, and ellipsis truncation", () => {
    const svg = renderKnobSvg({
        width: 144,
        height: 144,
        hasMedia: true,
        isInstrumental: false,
        title: "A Very Long Song Title That Exceeds Knob Width",
        offsetMs: 300,
        mode: "scroll",
        modeLabel: "滚动"
    });
    assert.ok(svg.includes("viewBox=\"0 0 144 144\""));
    assert.ok(!svg.includes("rgb(22,24,32)"));
    assert.ok(!svg.includes("lengthAdjust"));
    assert.ok(svg.includes("…"));
    assert.ok(svg.includes("+0.3s"));
    assert.ok(svg.includes("rgb(255,178,56)"));
    assert.ok(svg.includes("滚动"));
});
