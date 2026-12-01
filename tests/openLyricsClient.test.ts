import assert from "node:assert/strict";
import test from "node:test";
import { OpenLyricsClient, testOpenLyricsConnection, type OpenLyricsSnapshot } from "../src/plugin/media/openLyricsClient.js";

function makeSnapshot(overrides: Partial<OpenLyricsSnapshot> = {}): OpenLyricsSnapshot {
    return {
        api_version: 1,
        instance_id: "inst-1",
        sequence: 10,
        revision: 2,
        track_id: "inst-1:1",
        server_time_ms: 50_000,
        playback: {
            state: "playing",
            position_seconds: 12.0,
            sampled_at_ms: 49_900
        },
        track: {
            title: "Song A",
            artist: "Artist A",
            album: "Album A",
            duration_seconds: 120
        },
        lyrics: {
            status: "ready",
            reason: null,
            timed: true,
            plain_text: "Line 1",
            lines: [{ time_seconds: 10, text: "Line 1" }]
        },
        ...overrides
    };
}

test("OpenLyricsClient calibrates RTT offset, interpolates playback, and freezes when stale", async () => {
    let perfMs = 1000;
    const serverTimeSamples = [100_020, 100_050, 100_090];
    const rttSteps = [20, 4, 16];
    let callIdx = 0;

    const fakeFetch: typeof globalThis.fetch = async () => {
        const idx = callIdx++;
        perfMs += rttSteps[idx] ?? 10;
        return new Response(JSON.stringify({
            api_version: 1,
            instance_id: "inst-1",
            sequence: 1,
            revision: 1,
            track_id: "inst-1:1",
            server_time_ms: serverTimeSamples[idx] ?? 100_000,
            playback: { state: "playing", position_seconds: 10, sampled_at_ms: 100_000 }
        }), { status: 200 });
    };

    const client = new OpenLyricsClient({ fetchFn: fakeFetch, nowFn: () => perfMs });
    // Bypass internal runLoop by setting baseUrl/token indirectly via start then aborting or using accept/calibrate directly
    (client as unknown as { shouldRun: boolean; baseUrl: string; token: string }).shouldRun = true;
    (client as unknown as { baseUrl: string }).baseUrl = "http://127.0.0.1:27636";
    (client as unknown as { token: string }).token = "test-token";

    const ok = await client.calibrate();
    assert.equal(ok, true);
    // Call 1 had lowest RTT (4ms): before=1020, after=1024 -> mid=1022, server=100050 -> offset=99028
    // After Call 2 (perfMs += 16), perfMs is now 1040.
    client.accept(makeSnapshot({
        server_time_ms: 100_100,
        playback: { state: "playing", position_seconds: 20.0, sampled_at_ms: 100_000 }
    }), false);

    // At perfMs=1040: now + offset = 1040 + 99028 = 100068 -> elapsed since 100000 is 68ms -> 20068ms
    assert.equal(Math.round(client.getPositionMs(0)), 20_068);
    assert.equal(Math.round(client.getPositionMs(-200)), 19_868);

    // Advance 3500ms (>= 3000ms stale threshold): freezes at lastPositionMs (20068)
    perfMs += 3500;
    assert.equal(Math.round(client.getPositionMs(0)), 20_068);
});

test("OpenLyricsClient enforces sequence/revision ordering and parses chunked SSE events", async () => {
    const perfMs = 500;
    const snap1 = makeSnapshot({ sequence: 10, revision: 2 });
    const encoder = new TextEncoder();
    const ssePayload = [
        `: heartbeat\n\nevent: snapshot\ndata: ${JSON.stringify(snap1)}\n\n`,
        `event: playback\ndata: ${JSON.stringify({
            api_version: 1,
            instance_id: "inst-1",
            sequence: 11,
            revision: 2,
            track_id: "inst-1:1",
            server_time_ms: 51_000,
            playback: { state: "paused", position_seconds: 30, sampled_at_ms: 51_000 }
        })}\n\n`
    ];

    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            // Split across weird UTF-8/event chunk boundaries
            const combined = ssePayload.join("");
            controller.enqueue(encoder.encode(combined.slice(0, 40)));
            controller.enqueue(encoder.encode(combined.slice(40)));
            controller.close();
        }
    });

    const fakeFetch: typeof globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.endsWith("/v1/playback")) {
            return new Response(JSON.stringify({
                api_version: 1,
                instance_id: "inst-1",
                sequence: 1,
                revision: 1,
                track_id: "inst-1:1",
                server_time_ms: 50_000,
                playback: { state: "playing", position_seconds: 12, sampled_at_ms: 50_000 }
            }), { status: 200 });
        }
        return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    };

    const client = new OpenLyricsClient({ fetchFn: fakeFetch, nowFn: () => perfMs });
    const receivedEvents: string[] = [];
    client.on("snapshot", () => receivedEvents.push("snapshot"));
    client.on("playback", () => receivedEvents.push("playback"));

    client.start("http://127.0.0.1:27636/", "tok");
    await new Promise((r) => setTimeout(r, 30));
    client.stop();

    assert.deepEqual(receivedEvents, ["snapshot", "playback"]);

    // Out-of-order / mismatched revision checks
    assert.equal(client.accept(snap1, false), true);
    assert.equal(client.accept(makeSnapshot({ sequence: 5 }), false), false);
    assert.equal(client.accept({
        api_version: 1,
        instance_id: "inst-1",
        sequence: 12,
        revision: 999,
        track_id: "inst-1:1",
        server_time_ms: 52_000,
        playback: { state: "playing", position_seconds: 40, sampled_at_ms: 52_000 }
    }, true), false);
});

test("OpenLyricsClient marks unauthorized without spinning and testOpenLyricsConnection reports status", async () => {
    let eventCalls = 0;
    const unauthorizedFetch: typeof globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.endsWith("/v1/events")) eventCalls++;
        return new Response(JSON.stringify({ error: { code: "unauthorized" } }), { status: 401 });
    };

    const unauthRes = await testOpenLyricsConnection("http://127.0.0.1:27636", "bad", unauthorizedFetch);
    assert.equal(unauthRes.ok, false);
    assert.equal(unauthRes.status, 401);

    const client = new OpenLyricsClient({ fetchFn: unauthorizedFetch });
    client.start("http://127.0.0.1:27636", "bad");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(client.getStatus().status, "unauthorized");
    assert.equal(eventCalls, 1);
    client.stop();

    const okFetch: typeof globalThis.fetch = async () => new Response(JSON.stringify({ api_version: 1 }), { status: 200 });
    const okRes = await testOpenLyricsConnection("http://127.0.0.1:27636/", "good", okFetch);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
});

test("OpenLyricsClient.fetchArtwork handles 200 PNG and 204 empty responses cleanly", async () => {
    // Minimal 1x1 PNG header bytes (signature + IHDR dimensions 64x32)
    const pngHeader = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngHeader, 0);
    pngHeader.writeUInt32BE(64, 16);
    pngHeader.writeUInt32BE(32, 20);

    let call = 0;
    const fakeFetch: typeof globalThis.fetch = async (input, init) => {
        call++;
        assert.equal(String(input), "http://127.0.0.1:27636/v1/album-art?format=png&max_size=256");
        const headers = init?.headers as Record<string, string>;
        assert.equal(headers.Authorization, "Bearer secret-tok");
        if (call === 1) {
            return new Response(pngHeader, {
                status: 200,
                headers: { "Content-Type": "image/png", ETag: "\"abc123\"" }
            });
        }
        return new Response(null, { status: 204 });
    };

    const client = new OpenLyricsClient({ fetchFn: fakeFetch });
    (client as unknown as { shouldRun: boolean; baseUrl: string; token: string }).shouldRun = true;
    (client as unknown as { baseUrl: string }).baseUrl = "http://127.0.0.1:27636";
    (client as unknown as { token: string }).token = "secret-tok";

    const first = await client.fetchArtwork(256);
    assert.ok(first);
    assert.equal(first.mimeType, "image/png");
    assert.equal(first.hash, "abc123");
    assert.equal(first.width, 64);
    assert.equal(first.height, 32);

    const second = await client.fetchArtwork(256);
    assert.equal(second, null);
});
