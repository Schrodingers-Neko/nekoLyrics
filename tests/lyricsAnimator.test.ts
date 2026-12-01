import assert from "node:assert/strict";
import test from "node:test";
import { renderKnobSvg } from "../src/plugin/render/knobRenderer.js";
import {
    LyricsAnimator,
    estimateTextEmWidth,
    isMonospaceFont,
    isWideFont,
    renderStatusSvg
} from "../src/plugin/render/lyricsAnimator.js";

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
        assert.ok(svg.includes("Current &amp; Line"), `${mode} should render current line`);
        if (mode === "scroll" || mode === "single") {
            assert.equal(svg.includes("Next &lt;Line&gt;"), false, `${mode} must not show next line as current`);
        } else {
            assert.ok(svg.includes("Next &lt;Line&gt;"), `${mode} should preview next line`);
        }
        assert.ok(!svg.includes("<Current & Line>"));
    }
});

test("LyricsAnimator scroll and single modes display current line and handle final empty-next line", () => {
    for (const mode of ["scroll", "single"] as const) {
        const anim = new LyricsAnimator(600, 90);
        anim.setMode(mode);

        anim.addLine("Line 2", "Line 1");
        let svg = "";
        for (let i = 0; i < 10; i++) svg = anim.getSvg();
        assert.ok(svg.includes(">Line 1<"));
        assert.equal(svg.includes(">Line 2<"), false);

        // Transition to Line 2: Line 1 animates out on frame 1 while Line 2 enters
        anim.addLine("Line 3", "Line 2");
        const midSvg = anim.getSvg();
        assert.ok(midSvg.includes(">Line 1<"));
        assert.ok(midSvg.includes(">Line 2<"));

        // Settled shows Line 2 only
        for (let i = 1; i < 10; i++) svg = anim.getSvg();
        assert.ok(svg.includes(">Line 2<"));
        assert.equal(svg.includes(">Line 3<"), false);

        // Final line (next = "") still shows current line cleanly
        anim.addLine("", "Final Line");
        for (let i = 0; i < 10; i++) svg = anim.getSvg();
        assert.ok(svg.includes(">Final Line<"));
    }
});

test("LyricsAnimator adapts cleanly to compact surfaces and clamps overflowing lines", () => {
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

test("LyricsAnimator scales down monospace and wide fonts so lines never overflow without textLength", () => {
    const sample = "Still I feel it all inside a small bar.";
    assert.equal(isMonospaceFont("Consolas"), true);
    assert.equal(isMonospaceFont("JetBrainsMono NF"), true);
    assert.equal(isWideFont("Arial Black"), true);
    assert.equal(isMonospaceFont("Arial"), false);

    assert.ok(estimateTextEmWidth(sample, "Consolas") > estimateTextEmWidth(sample, "Arial"));
    assert.ok(estimateTextEmWidth(sample, "Arial Black") > estimateTextEmWidth(sample, "Arial"));

    const anim = new LyricsAnimator(370, 66);
    anim.fontFamily = "Courier New";
    anim.setMode("fade");
    anim.addLine(sample, sample);
    let svg = "";
    for (let i = 0; i < 10; i++) svg = anim.getSvg();

    const sizeMatches = Array.from(svg.matchAll(/font-size="([0-9.]+)"/g), (m) => Number(m[1]));
    assert.ok(sizeMatches.length > 0);
    for (const fontSize of sizeMatches) {
        // Real monospace advance (~0.62-0.65em) fits comfortably within 88% canvas width (325px)
        assert.ok(fontSize * sample.length * 0.65 <= 326, `Expected fitted fontSize=${fontSize} to fit mono line`);
    }

    anim.setMode("double");
    anim.addLine(sample, sample);
    for (let i = 0; i < 10; i++) svg = anim.getSvg();
    const doubleSizes = Array.from(svg.matchAll(/font-size="([0-9.]+)"/g), (m) => Number(m[1]));
    assert.ok(doubleSizes.length > 0);
    for (const fontSize of doubleSizes) {
        assert.ok(fontSize * sample.length * 0.65 <= 236, `Expected double fontSize=${fontSize} to fit 63% width`);
    }

    const status = renderStatusSvg(200, 66, sample, sample, "#ffffff", "Consolas");
    const statusSize = Number(/font-size="([0-9.]+)"/.exec(status)?.[1] ?? "999");
    assert.ok(statusSize * sample.length * 0.65 <= 176);
});
