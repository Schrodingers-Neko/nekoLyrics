import assert from "node:assert/strict";
import test from "node:test";
import { PlaybackClock, parseSampledAtUnixMs } from "../src/plugin/media/playbackClock.js";

test("PlaybackClock advances monotonically, compensates sample age, and clamps to duration", () => {
    let perfMs = 10_000;
    const wallMs = 1_700_000_000_000;

    const clock = new PlaybackClock(() => perfMs, () => wallMs);
    clock.update({
        positionMs: 5000,
        durationMs: 20_000,
        playing: true,
        playbackRate: 1.0,
        sampledAtUnixMs: wallMs - 400
    });

    assert.equal(clock.getPositionMs(0), 5400);

    perfMs += 2000;
    assert.equal(clock.getPositionMs(500), 7900);

    perfMs += 50_000;
    assert.equal(clock.getPositionMs(0), 20_000);

    clock.update({
        positionMs: 12_000,
        durationMs: 20_000,
        playing: false,
        playbackRate: 0
    });
    perfMs += 5000;
    assert.equal(clock.getPositionMs(0), 12_000);
});

test("parseSampledAtUnixMs handles Windows ms, macOS ISO timestamps, numeric seconds, and epoch micros", () => {
    assert.equal(parseSampledAtUnixMs({ sampledAtUnixMs: 1_700_000_000_123 }), 1_700_000_000_123);
    assert.equal(parseSampledAtUnixMs({ timestampEpochMicros: 1_700_000_000_500_000 }), 1_700_000_000_500);
    assert.equal(parseSampledAtUnixMs({ timestamp: 1_700_000_000 }), 1_700_000_000_000);
    assert.equal(
        parseSampledAtUnixMs({ timestamp: "2026-11-28T21:00:00.000Z" }),
        Date.parse("2026-11-28T21:00:00.000Z")
    );
    assert.equal(parseSampledAtUnixMs({ timestamp: "not-a-date" }), undefined);
});
