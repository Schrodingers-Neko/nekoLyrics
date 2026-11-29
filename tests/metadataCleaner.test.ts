import assert from "node:assert/strict";
import test from "node:test";
import { MetadataCleaner } from "../src/plugin/lyrics/metadataCleaner.js";

test("MetadataCleaner strips common noise suffixes and tags", () => {
    assert.equal(MetadataCleaner.clean("Song Title (feat. Guest) [Official Video] - Single"), "Song Title");
    assert.equal(MetadataCleaner.clean("Track (2024 Remaster) (Live)"), "Track");
});

test("MetadataCleaner detects instrumental markers", () => {
    assert.equal(MetadataCleaner.isInstrumental("Theme (Instrumental)"), true);
    assert.equal(MetadataCleaner.isInstrumental("夜曲 (伴奏)"), true);
    assert.equal(MetadataCleaner.isInstrumental("Normal Song"), false);
});

test("MetadataCleaner Damerau-Levenshtein treats adjacent transpositions as cost 1", () => {
    assert.equal(MetadataCleaner.editDistance("ab", "ba"), 1);
    assert.equal(MetadataCleaner.editDistance("abcdef", "abcfed"), 2);
    assert.ok(MetadataCleaner.similarity("hello", "ehllo") >= 0.8);
});
