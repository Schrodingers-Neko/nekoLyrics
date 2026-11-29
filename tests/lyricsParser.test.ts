import assert from "node:assert/strict";
import test from "node:test";
import { isValidTimedLyric, lookupLyrics, parseLrc, unescapeHtml } from "../src/plugin/lyrics/lyricsParser.js";

test("unescapeHtml decodes common HTML entities", () => {
    assert.equal(unescapeHtml("Rock &amp; Roll &quot;Live&quot; &#39;99 &lt;3&gt;"), "Rock & Roll \"Live\" '99 <3>");
});

test("parseLrc handles CRLF, multi-timestamp chorus lines, and [offset:] tag", () => {
    const raw = [
        "[ar:Artist]",
        "[offset:-250]",
        "[00:10.00][01:20.50]Chorus &amp; Hook",
        "[00:05.5]First Line",
        "[00:15.123]Second Line"
    ].join("\r\n");

    const parsed = parseLrc(raw);
    assert.equal(parsed.tagOffsetMs, -250);
    assert.deepEqual(parsed.lines, [
        { timeMs: 5500, text: "First Line" },
        { timeMs: 10000, text: "Chorus & Hook" },
        { timeMs: 15123, text: "Second Line" },
        { timeMs: 80500, text: "Chorus & Hook" }
    ]);
});

test("lookupLyrics binary searches correctly and supports first-line preview", () => {
    const parsed = parseLrc("[00:10.00]Line 1\n[00:20.00]Line 2\n[00:30.00]Line 3");

    assert.deepEqual(lookupLyrics(parsed, 2000, false), { current: "", next: "", index: -1 });
    assert.deepEqual(lookupLyrics(parsed, 2000, true), { current: "Line 1", next: "Line 2", index: -1 });
    assert.deepEqual(lookupLyrics(parsed, 10000, false), { current: "Line 1", next: "Line 2", index: 0 });
    assert.deepEqual(lookupLyrics(parsed, 35000, false), { current: "Line 3", next: "", index: 2 });
});

test("isValidTimedLyric accepts short 3-line synced lyrics and rejects plain text", () => {
    assert.equal(isValidTimedLyric("[00:01.00]A\n[00:02.00]B\n[00:03.00]C"), true);
    assert.equal(isValidTimedLyric("[00:01.00]A\n[00:02.00]B"), false);
    assert.equal(isValidTimedLyric("Just plain text\nWithout timestamps\nAt all"), false);
});
