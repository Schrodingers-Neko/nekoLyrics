import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LyricsCache, NEGATIVE_CACHE_TTL_MS } from "../src/plugin/lyrics/lyricsCache.js";

test("LyricsCache shares normalized keys across apps and expires negative cache after TTL", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nekolyrics-cache-"));
    let now = 1_000_000;
    try {
        const cache = new LyricsCache(tmpDir, () => now);
        cache.init();

        const hashA = LyricsCache.computeTrackHash({ title: "Song (Remastered)", artist: "Artist" });
        const hashB = LyricsCache.computeTrackHash({ title: "song", artist: "artist" });
        assert.equal(hashA, hashB);

        cache.saveLyrics({ title: "Song", artist: "Artist" }, null);
        let rec = cache.getTrackRecord({ title: "Song", artist: "Artist" });
        assert.equal(cache.isNegativeCacheFresh(rec), true);

        now += NEGATIVE_CACHE_TTL_MS + 1;
        rec = cache.getTrackRecord({ title: "Song", artist: "Artist" });
        assert.equal(cache.isNegativeCacheFresh(rec), false);

        cache.setManualBinding(
            { title: "Song", artist: "Artist" },
            { source: "netease", songmid: "42", songname: "Song", singer: ["Artist"] }
        );
        cache.setOffset({ title: "Song", artist: "Artist" }, -300);
        cache.setInstrumental({ title: "Song", artist: "Artist" }, true);

        const loaded = cache.getTrackRecord({ title: "Song", artist: "Artist" });
        assert.equal(loaded?.manualBinding?.songmid, "42");
        assert.equal(loaded?.offsetMs, -300);
        assert.equal(loaded?.instrumental, true);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
