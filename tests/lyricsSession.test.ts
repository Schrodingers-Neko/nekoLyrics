import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LyricsSessionService } from "../src/plugin/controller/lyricsSession.js";
import { LyricsCache } from "../src/plugin/lyrics/lyricsCache.js";
import type { HybridSearchEngine } from "../src/plugin/lyrics/hybridSearch.js";
import type { MediaBridgeService } from "../src/plugin/media/mediaBridge.js";
import type { OpenLyricsClient, OpenLyricsSnapshot } from "../src/plugin/media/openLyricsClient.js";
import { PlaybackClock } from "../src/plugin/media/playbackClock.js";

class MockMediaBridge extends EventEmitter {
    public started = false;
    public start(): void {
        this.started = true;
    }
    public stop(): void {
        this.started = false;
    }
    public getLastEvent() {
        return null;
    }
}

class MockOpenLyricsClient extends EventEmitter {
    public snapshot: OpenLyricsSnapshot | null = null;
    public posMs = 15_000;
    public started = false;
    public start(): void {
        this.started = true;
    }
    public stop(): void {
        this.started = false;
        this.snapshot = null;
    }
    public getSnapshot() {
        return this.snapshot;
    }
    public getStatus() {
        return { status: (this.started ? "connected" : "disabled") as "connected" | "disabled", error: "" };
    }
    public getPositionMs(offsetMs = 0) {
        return Math.max(0, this.posMs + offsetMs);
    }
}

function makeSnapshot(overrides: Partial<OpenLyricsSnapshot> = {}): OpenLyricsSnapshot {
    return {
        api_version: 1,
        instance_id: "inst-1",
        sequence: 1,
        revision: 1,
        track_id: "inst-1:1",
        server_time_ms: 10_000,
        playback: { state: "playing", position_seconds: 15, sampled_at_ms: 10_000 },
        track: { title: "乐园游梦记", artist: "Sān-Z & HOYO-MiX", album: "天琴座+", duration_seconds: 172 },
        lyrics: {
            status: "ready",
            reason: null,
            timed: true,
            plain_text: "",
            lines: [
                { time_seconds: 10, text: "想要一個人聽海風\n想要一个人听海风\nsoeng jiu jat go jan ting hoi fung" },
                { time_seconds: 20, text: "想要一個人看晚空\n想要一个人看晚空\nsoeng jiu jat go jan hon maan hung" },
                { time_seconds: 30, text: "帶著那份悸動逃離縛束\n带着那份悸动逃离缚束\ndaai zoek naa fan gwai dung tou lei bok cuk" }
            ]
        },
        ...overrides
    };
}

test("LyricsSessionService prioritizes OpenLyrics, arbitrates with SMTC, and re-parses variants live", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nekolyrics-session-"));
    let sessionRef: LyricsSessionService | null = null;
    try {
        const bridge = new MockMediaBridge();
        const ol = new MockOpenLyricsClient();
        const cache = new LyricsCache(tmpDir);
        let onlineSearches = 0;

        const searchEngine = {
            search: async () => {
                onlineSearches++;
                return [{
                    songmid: "lrclib-1",
                    songname: "Fallback Track",
                    singer: ["Artist"],
                    duration: 172,
                    cover: null,
                    source: "lrclib" as const,
                    score: 200,
                    syncedLyrics: "[00:05.00]Online L1\n[00:15.00]Online L2\n[00:25.00]Online L3"
                }];
            },
            getLyric: async () => null
        } as unknown as HybridSearchEngine;

        let perfMs = 1000;
        const clock = new PlaybackClock(() => perfMs, () => 1_700_000_000_000);

        const session = new LyricsSessionService(
            bridge as unknown as MediaBridgeService,
            clock,
            cache,
            searchEngine,
            ol as unknown as OpenLyricsClient,
            () => "zh_CN"
        );
        sessionRef = session;
        session.addConsumer("ctx-1", tmpDir);
        session.applyGlobalSettings({
            enabledSources: { openlyrics: true, lrclib: true, netease: true, qqmusic: true },
            openLyrics: { baseUrl: "http://127.0.0.1:27636", token: "dummy-token" },
            sourcePriority: ["openlyrics", "lrclib", "netease", "qqmusic"],
            variantPreference: "original"
        });

        ol.snapshot = makeSnapshot();
        ol.emit("snapshot", ol.snapshot);
        await new Promise((r) => setTimeout(r, 10));

        assert.equal(onlineSearches, 0);
        assert.equal(session.getStatusPayload().activeSource, "openlyrics");
        assert.equal(session.getStatusPayload().candidates[0]?.source, "openlyrics");
        assert.deepEqual(session.getDisplayFrame(false, (k) => k), {
            kind: "lyrics",
            current: "想要一個人聽海風",
            next: "想要一個人看晚空"
        });

        // Cycling candidates while OpenLyrics is active fetches online options and allows switching back to OpenLyrics
        await session.cycleToNextCandidate();
        assert.equal(onlineSearches, 1);
        assert.equal(session.getStatusPayload().activeSource, "lrclib");
        assert.equal(session.getStatusPayload().candidates.length, 2);

        await session.cycleToNextCandidate();
        assert.equal(session.getStatusPayload().activeSource, "openlyrics");

        // Switching variantPreference to "locale" (zh_CN) updates live without re-fetching
        session.applyGlobalSettings({
            ...session.getGlobalSettings(),
            variantPreference: "locale"
        });
        assert.deepEqual(session.getDisplayFrame(false, (k) => k), {
            kind: "lyrics",
            current: "想要一个人听海风",
            next: "想要一个人看晚空"
        });

        // Pausing foobar2000 while Spotify plays via SMTC yields to SMTC
        ol.snapshot = makeSnapshot({ playback: { state: "paused", position_seconds: 15, sampled_at_ms: 10_000 } });
        ol.emit("snapshot", ol.snapshot);
        bridge.emit("update", {
            title: "Fallback Track",
            artist: "Artist",
            album: "Album",
            durationMs: 172_000,
            positionMs: 16_000,
            playing: true,
            playbackRate: 1,
            bundleIdentifier: "Spotify.exe"
        });
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(onlineSearches, 2);
        assert.equal(session.getStatusPayload().activeSource, "lrclib");
        assert.deepEqual(session.getDisplayFrame(false, (k) => k), {
            kind: "lyrics",
            current: "Online L2",
            next: "Online L3"
        });

        // OpenLyrics untimed / not_found falls back to online sources when OpenLyrics is active player
        ol.snapshot = makeSnapshot({
            revision: 3,
            track_id: "inst-1:2",
            track: { title: "Missing Lyrics Song", artist: "Singer", album: "", duration_seconds: 180 },
            lyrics: { status: "not_found", reason: null, timed: false, plain_text: "", lines: [] }
        });
        ol.emit("snapshot", ol.snapshot);
        // Bypass 5s rapid-skip search cooldown inside fast unit test
        await session.refreshCandidates();
        assert.equal(session.getStatusPayload().activeSource, "lrclib");

        // Ranking LRCLIB ahead of OpenLyrics prefers online lyrics even when OpenLyrics has lyrics ready
        ol.snapshot = makeSnapshot({ revision: 4, track_id: "inst-1:3" });
        ol.emit("snapshot", ol.snapshot);
        session.applyGlobalSettings({
            ...session.getGlobalSettings(),
            sourcePriority: ["lrclib", "openlyrics", "netease", "qqmusic"]
        });
        await session.refreshCandidates();
        assert.equal(session.getStatusPayload().activeSource, "lrclib");

        perfMs += 100;
    } finally {
        sessionRef?.removeConsumer("ctx-1");
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test("LyricsSessionService keeps displaying current lyric line when paused only when showWhenPaused is true", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nekolyrics-pause-"));
    let sessionRef: LyricsSessionService | null = null;
    try {
        const bridge = new MockMediaBridge();
        const ol = new MockOpenLyricsClient();
        const cache = new LyricsCache(tmpDir);
        const searchEngine = {
            search: async () => [],
            getLyric: async () => null
        } as unknown as HybridSearchEngine;

        const session = new LyricsSessionService(
            bridge as unknown as MediaBridgeService,
            new PlaybackClock(() => 1000, () => 1_700_000_000_000),
            cache,
            searchEngine,
            ol as unknown as OpenLyricsClient,
            () => "en"
        );
        sessionRef = session;
        session.addConsumer("ctx-pause", tmpDir);
        session.applyGlobalSettings({
            enabledSources: { openlyrics: true, lrclib: true, netease: true, qqmusic: true },
            openLyrics: { baseUrl: "http://127.0.0.1:27636", token: "dummy-token" },
            sourcePriority: ["openlyrics", "lrclib", "netease", "qqmusic"],
            variantPreference: "original"
        });

        ol.posMs = 22_000;
        ol.snapshot = makeSnapshot({ playback: { state: "paused", position_seconds: 22, sampled_at_ms: 10_000 } });
        ol.emit("snapshot", ol.snapshot);
        await new Promise((r) => setTimeout(r, 10));

        assert.deepEqual(session.getDisplayFrame(true, (k) => k, false), { kind: "blank" });
        assert.deepEqual(session.getDisplayFrame(true, (k) => k, true), {
            kind: "lyrics",
            current: "想要一個人看晚空",
            next: "帶著那份悸動逃離縛束"
        });

        // When actually stopped, showWhenPaused still blanks the display
        ol.snapshot = makeSnapshot({ playback: { state: "stopped", position_seconds: null, sampled_at_ms: 10_000 }, track: null });
        ol.emit("snapshot", ol.snapshot);
        await new Promise((r) => setTimeout(r, 10));
        assert.deepEqual(session.getDisplayFrame(true, (k) => k, true), { kind: "blank" });
    } finally {
        sessionRef?.removeConsumer("ctx-pause");
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
