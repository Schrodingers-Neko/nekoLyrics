import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildMacBridgeArgs } from "../src/plugin/media/mediaBridge.js";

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
