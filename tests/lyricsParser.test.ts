import assert from "node:assert/strict";
import test from "node:test";
import {
    isValidTimedLyric,
    lookupLyrics,
    parseLrc,
    parseOpenLyricsLines,
    unescapeHtml
} from "../src/plugin/lyrics/lyricsParser.js";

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

test("parseLrc groups duplicate timestamps, strips romanization, and supports variant preferences", () => {
    const cantonese = [
        "[00:16.34]想要一個人聽海風",
        "[00:16.34]想要一个人听海风",
        "[00:16.34]soeng jiu jat go jan ting hoi fung",
        "[00:20.28]帶著那份悸動逃離縛束",
        "[00:20.28]带着那份悸动逃离缚束",
        "[00:20.28]daai zoek naa fan gwai dung tou lei bok cuk"
    ].join("\n");

    assert.deepEqual(parseLrc(cantonese, "original", "zh_CN").lines.map((l) => l.text), [
        "想要一個人聽海風",
        "帶著那份悸動逃離縛束"
    ]);
    assert.deepEqual(parseLrc(cantonese, "secondary", "en").lines.map((l) => l.text), [
        "想要一个人听海风",
        "带着那份悸动逃离缚束"
    ]);
    assert.deepEqual(parseLrc(cantonese, "locale", "zh_CN").lines.map((l) => l.text), [
        "想要一个人听海风",
        "带着那份悸动逃离缚束"
    ]);
    assert.deepEqual(parseLrc(cantonese, "locale", "zh_HK").lines.map((l) => l.text), [
        "想要一個人聽海風",
        "帶著那份悸動逃離縛束"
    ]);
    assert.deepEqual(parseLrc(cantonese, "locale", "en").lines.map((l) => l.text), [
        "想要一個人聽海風",
        "帶著那份悸動逃離縛束"
    ]);
});

test("parseLrc strips Mandarin pinyin and Japanese romaji even under secondary preference", () => {
    const mandarin = [
        "[00:16.68]Stars",
        "[00:16.68]Stars",
        "[00:17.95]被湮灭在霓虹的夜",
        "[00:17.95]bei yan mie zai ni hong de ye",
        "[00:20.28]视线所及如同荒诞的谎言",
        "[00:20.28]shi xian suo ji ru tong huang dan de huang yan"
    ].join("\n");

    assert.deepEqual(parseLrc(mandarin, "secondary", "zh_CN").lines.map((l) => l.text), [
        "Stars",
        "被湮灭在霓虹的夜",
        "视线所及如同荒诞的谎言"
    ]);

    const japanese = [
        "[00:17.01]罪深き身を隠して",
        "[00:17.01]tsumibukaki mi o kakushite",
        "[01:17.68]星の無い空を切り裂いた",
        "[01:17.68]hoshi no nai sora o kirisaita"
    ].join("\n");

    assert.deepEqual(parseLrc(japanese, "secondary", "ja").lines.map((l) => l.text), [
        "罪深き身を隠して",
        "星の無い空を切り裂いた"
    ]);
    assert.deepEqual(parseLrc(japanese, "locale", "en").lines.map((l) => l.text), [
        "罪深き身を隠して",
        "星の無い空を切り裂いた"
    ]);
});

test("parseOpenLyricsLines splits multi-variant blocks and picks bilingual translation when appropriate", () => {
    const enPlusCn = [
        { time_seconds: 10.5, text: "When the first light shattered the silence\n当第一道光划破寂静" },
        { time_seconds: 15.0, text: "No one asked the price of prophecy\n无人问津预言的代价" },
        { time_seconds: null, text: "Untimed comment line" }
    ];

    assert.deepEqual(parseOpenLyricsLines(enPlusCn, "original", "zh_CN"), {
        lines: [
            { timeMs: 10500, text: "When the first light shattered the silence" },
            { timeMs: 15000, text: "No one asked the price of prophecy" }
        ],
        tagOffsetMs: 0
    });

    assert.deepEqual(parseOpenLyricsLines(enPlusCn, "locale", "zh_CN").lines.map((l) => l.text), [
        "当第一道光划破寂静",
        "无人问津预言的代价"
    ]);

    assert.deepEqual(parseOpenLyricsLines(enPlusCn, "locale", "en").lines.map((l) => l.text), [
        "When the first light shattered the silence",
        "No one asked the price of prophecy"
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
