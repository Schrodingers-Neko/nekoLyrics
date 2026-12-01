import assert from "node:assert/strict";
import test from "node:test";
import { HybridSearchEngine } from "../src/plugin/lyrics/hybridSearch.js";

test("HybridSearchEngine scores results accurately and guards empty artist against false positives", async () => {
    const fakeFetch: typeof globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes("music.163.com")) {
            return new Response(JSON.stringify({
                result: {
                    songs: [
                        { id: 1, name: "Wrong Cover (Live)", artists: [{ name: "Someone" }], duration: 200_000 },
                        { id: 2, name: "Target Song", artists: [{ name: "Artist A" }], duration: 200_000 }
                    ]
                }
            }), { status: 200 });
        }
        if (url.includes("y.qq.com")) {
            return new Response(JSON.stringify({ data: { song: { list: [] } } }), { status: 200 });
        }
        if (url.includes("lrclib.net/api/get")) {
            return new Response(JSON.stringify({
                id: 99,
                trackName: "Target Song",
                artistName: "Artist A",
                duration: 200,
                syncedLyrics: "[00:01.00]Line 1\n[00:02.00]Line 2\n[00:03.00]Line 3",
                plainLyrics: "Line 1\nLine 2\nLine 3"
            }), { status: 200 });
        }
        return new Response("[]", { status: 200 });
    };

    const engine = new HybridSearchEngine(fakeFetch);
    const results = await engine.search("Artist A", "Target Song", "Album", 200);
    assert.ok(results && results.length >= 2);
    assert.equal(results[0]!.source, "lrclib");
    assert.equal(results[0]!.songmid, "99");
    assert.ok(results[0]!.score > results[1]!.score);
});

test("HybridSearchEngine does not assign plainLyrics as syncedLyrics on LRCLIB", async () => {
    const fakeFetch: typeof globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes("lrclib.net/api/get?")) {
            return new Response(JSON.stringify({
                id: 101,
                trackName: "Plain Only",
                artistName: "Artist B",
                duration: 180,
                syncedLyrics: null,
                plainLyrics: "Unsynced text"
            }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
    };

    const engine = new HybridSearchEngine(fakeFetch);
    const lrc = await engine.searchLRCLIB("Plain Only", "Artist B", "", 180);
    assert.equal(lrc.length, 1);
    assert.equal(lrc[0]!.syncedLyrics, undefined);
    assert.equal(lrc[0]!.plainLyrics, "Unsynced text");
});

test("HybridSearchEngine respects priority ordering and skips disabled sources", async () => {
    const fetchedUrls: string[] = [];
    const fakeFetch: typeof globalThis.fetch = async (input) => {
        const url = String(input);
        fetchedUrls.push(url);
        if (url.includes("music.163.com")) {
            return new Response(JSON.stringify({
                result: {
                    songs: [
                        { id: 77, name: "Track One", artists: [{ name: "Singer" }], duration: 200_000 }
                    ]
                }
            }), { status: 200 });
        }
        if (url.includes("lrclib.net/api/get")) {
            return new Response(JSON.stringify({
                id: 88,
                trackName: "Track One",
                artistName: "Singer",
                duration: 200,
                syncedLyrics: "[00:01.00]A\n[00:02.00]B\n[00:03.00]C"
            }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
    };

    const engine = new HybridSearchEngine(fakeFetch);
    const results = await engine.search("Singer", "Track One", "Album", 200, ["netease", "lrclib"]);
    assert.ok(results && results.length === 2);
    assert.equal(results[0]!.source, "netease");
    assert.equal(results[1]!.source, "lrclib");
    assert.equal(fetchedUrls.some((u) => u.includes("y.qq.com")), false);
});
