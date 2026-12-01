import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildMacBridgeArgs, buildMacGetArgs, MediaBridgeService, type MacArtworkUpdate, type MediaEvent } from "../src/plugin/media/mediaBridge.js";

test("buildMacBridgeArgs respects explicit supportsNoArtwork override", () => {
    const pluginDir = path.join(os.tmpdir(), "nekolyrics-test-plugin");
    const expectedScript = path.join(pluginDir, "bin", "mediaremote-adapter.pl");
    const expectedFramework = path.join(pluginDir, "build", "MediaRemoteAdapter.framework");

    assert.deepEqual(buildMacBridgeArgs(pluginDir, true), [
        expectedScript,
        expectedFramework,
        "stream",
        "--no-diff",
        "--debounce=1000",
        "--no-artwork"
    ]);

    assert.deepEqual(buildMacBridgeArgs(pluginDir, false), [
        expectedScript,
        expectedFramework,
        "stream",
        "--no-diff",
        "--debounce=1000"
    ]);
});

test("buildMacBridgeArgs auto-detects --no-artwork support from mediaremote-adapter.pl", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nekolyrics-bridge-"));
    try {
        const binDir = path.join(tempDir, "bin");
        fs.mkdirSync(binDir, { recursive: true });
        const scriptPath = path.join(binDir, "mediaremote-adapter.pl");

        fs.writeFileSync(scriptPath, "elsif ($key eq \"no-artwork\") {}", "utf8");
        assert.equal(buildMacBridgeArgs(tempDir).at(-1), "--no-artwork");

        fs.writeFileSync(scriptPath, "elsif ($key eq \"no-diff\") {}", "utf8");
        assert.equal(buildMacBridgeArgs(tempDir).includes("--no-artwork"), false);

        fs.rmSync(scriptPath);
        assert.equal(buildMacBridgeArgs(tempDir).includes("--no-artwork"), false);
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test("buildMacGetArgs builds one-shot get command and MediaBridgeService parses edge-triggered artwork", () => {
    const pluginDir = path.join(os.tmpdir(), "nekolyrics-test-plugin");
    assert.deepEqual(buildMacGetArgs(pluginDir), [
        path.join(pluginDir, "bin", "mediaremote-adapter.pl"),
        path.join(pluginDir, "build", "MediaRemoteAdapter.framework"),
        "get"
    ]);

    const svc = new MediaBridgeService({ platform: "win32" });
    const events: MediaEvent[] = [];
    svc.on("update", (ev: MediaEvent) => events.push(ev));

    const chunk = (payload: Record<string, unknown>) =>
        (svc as unknown as { handleStdoutChunk(chunk: string): void }).handleStdoutChunk(`${JSON.stringify({ payload })}\n`);

    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
    chunk({
        title: "Track 1",
        artist: "Artist",
        playing: true,
        playbackRate: 1,
        artworkId: "abc_4",
        artworkMime: "image/png",
        artworkData: pngBase64
    });
    chunk({
        title: "Track 1",
        artist: "Artist",
        playing: true,
        playbackRate: 1,
        elapsedTime: 1,
        artworkId: "abc_4"
    });
    chunk({
        title: "Track 2",
        artist: "Artist",
        playing: true,
        playbackRate: 1,
        artworkId: ""
    });

    assert.equal(events.length, 3);
    assert.equal(events[0]?.artwork?.id, "abc_4");
    assert.equal(events[0]?.artwork?.mimeType, "image/png");
    assert.deepEqual(events[0]?.artwork?.data, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal(events[1]?.artwork, undefined);
    assert.equal(events[2]?.artwork, null);
});

test("MediaBridgeService fetches macOS artwork via one-shot get on track change when enabled", async () => {
    const getCalls: string[][] = [];
    const fakeBytes = Buffer.from([1, 2, 3, 4]);
    const svc = new MediaBridgeService({
        platform: "darwin",
        execFileFn: async (_file, args) => {
            getCalls.push(args);
            return {
                stdout: JSON.stringify({
                    artworkMimeType: "image/jpeg",
                    artworkData: fakeBytes.toString("base64")
                })
            };
        },
        normalizeMacArtworkFn: async (data) => ({ data, mimeType: "image/png" })
    });

    (svc as unknown as { shouldRun: boolean; pluginDir: string }).shouldRun = true;
    (svc as unknown as { pluginDir: string }).pluginDir = "/tmp/plugin";

    const artworks: MacArtworkUpdate[] = [];
    svc.on("artwork", (item: MacArtworkUpdate) => artworks.push(item));

    const pushLine = (payload: Record<string, unknown>) =>
        (svc as unknown as { handleStdoutChunk(chunk: string): void }).handleStdoutChunk(`${JSON.stringify({ payload })}\n`);

    // While artwork is disabled, stream events do not invoke get.
    pushLine({ title: "Song A", artist: "Artist A", playing: true, playbackRate: 1 });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getCalls.length, 0);

    // Enabling artwork triggers one-shot get for the active track.
    svc.setArtworkEnabled(true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(getCalls.length, 1);
    assert.equal(artworks.length, 1);
    assert.equal(artworks[0]?.artwork?.mimeType, "image/png");
    assert.deepEqual(artworks[0]?.artwork?.data, fakeBytes);
    svc.stop();
});
