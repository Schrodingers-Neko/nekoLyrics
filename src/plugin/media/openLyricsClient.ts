import { EventEmitter } from "node:events";
import {
    DEFAULT_OPENLYRICS_URL,
    type OpenLyricsConnectionState
} from "../../shared/types.js";
import { parseImageDimensions } from "../render/imageDimensions.js";

export interface OpenLyricsTrack {
    artist: string;
    title: string;
    album: string;
    duration_seconds: number | null;
}

export interface OpenLyricsPlayback {
    state: "playing" | "paused" | "stopped";
    position_seconds: number | null;
    sampled_at_ms: number;
}

export interface OpenLyricsFuriganaSpan {
    start: number;
    length: number;
    reading: string;
}

export interface OpenLyricsLine {
    text: string;
    time_seconds: number | null;
    furigana?: OpenLyricsFuriganaSpan[];
}

export interface OpenLyricsLyrics {
    status: "waiting_metadata" | "searching" | "ready" | "not_found" | "skipped" | "unavailable";
    reason: string | null;
    timed: boolean;
    plain_text: string;
    lines: OpenLyricsLine[];
    kana_metadata?: {
        present: boolean;
        valid: boolean;
    };
}

export interface OpenLyricsPlaybackEnvelope {
    api_version: number;
    instance_id: string;
    sequence: number;
    revision: number;
    track_id: string | null;
    server_time_ms: number;
    playback: OpenLyricsPlayback;
}

export interface OpenLyricsArtworkMetadata {
    available: boolean;
    revision: number;
    mime_type: string | null;
    width: number | null;
    height: number | null;
    byte_length: number;
    hash: string | null;
}

export interface OpenLyricsArtworkResult {
    data: Buffer;
    mimeType: string;
    hash: string;
    width: number;
    height: number;
}

export interface OpenLyricsSnapshot extends OpenLyricsPlaybackEnvelope {
    track: OpenLyricsTrack | null;
    lyrics: OpenLyricsLyrics | null;
    artwork?: OpenLyricsArtworkMetadata | null;
    display?: {
        furigana_enabled?: boolean;
    };
}

export interface OpenLyricsStatusInfo {
    status: OpenLyricsConnectionState;
    error: string;
}

export interface OpenLyricsTestResult {
    ok: boolean;
    status: number;
    message: string;
}

type FetchLike = typeof globalThis.fetch;

const RETRY_DELAYS_MS = [1000, 2000, 5000, 10000] as const;
const STALE_THRESHOLD_MS = 3000;
const REQUEST_TIMEOUT_MS = 3000;

export function normalizeOpenLyricsBaseUrl(rawUrl: string): string {
    const trimmed = (rawUrl || "").trim() || DEFAULT_OPENLYRICS_URL;
    return trimmed.replace(/\/+$/, "");
}

function createLinkedAbort(parentSignal: AbortSignal | undefined, timeoutMs?: number): {
    signal: AbortSignal;
    cleanup: () => void;
} {
    const ctrl = new AbortController();
    const onParentAbort = () => ctrl.abort();
    if (parentSignal) {
        if (parentSignal.aborted) {
            ctrl.abort();
        } else {
            parentSignal.addEventListener("abort", onParentAbort, { once: true });
        }
    }
    const timer = typeof timeoutMs === "number" && timeoutMs > 0
        ? setTimeout(() => ctrl.abort(), timeoutMs)
        : null;
    return {
        signal: ctrl.signal,
        cleanup: () => {
            if (timer) clearTimeout(timer);
            if (parentSignal) parentSignal.removeEventListener("abort", onParentAbort);
        }
    };
}

export async function testOpenLyricsConnection(
    baseUrl: string,
    token: string,
    fetchFn: FetchLike = globalThis.fetch
): Promise<OpenLyricsTestResult> {
    const normalized = normalizeOpenLyricsBaseUrl(baseUrl);
    if (!/^https?:\/\//i.test(normalized)) {
        return { ok: false, status: 0, message: "Invalid URL" };
    }
    const cleanToken = (token || "").trim();
    if (!cleanToken) {
        return { ok: false, status: 401, message: "Missing token" };
    }

    const { signal, cleanup } = createLinkedAbort(undefined, REQUEST_TIMEOUT_MS);
    try {
        const res = await fetchFn(`${normalized}/v1/playback`, {
            headers: {
                Authorization: `Bearer ${cleanToken}`,
                "Cache-Control": "no-store"
            },
            signal
        });
        if (res.ok) {
            const body = (await res.json()) as Partial<OpenLyricsPlaybackEnvelope>;
            if (body && body.api_version === 1) {
                return { ok: true, status: res.status, message: "Connected" };
            }
            return { ok: false, status: res.status, message: "Unexpected API response" };
        }
        if (res.status === 401) {
            return { ok: false, status: 401, message: "Unauthorized" };
        }
        if (res.status === 503) {
            return { ok: false, status: 503, message: "Subscriber limit reached" };
        }
        return { ok: false, status: res.status, message: `HTTP ${res.status}` };
    } catch (err) {
        const msg = err instanceof Error && err.name === "AbortError"
            ? "Connection timed out"
            : "Unreachable";
        return { ok: false, status: 0, message: msg };
    } finally {
        cleanup();
    }
}

export class OpenLyricsClient extends EventEmitter {
    private readonly fetchFn: FetchLike;
    private readonly nowFn: () => number;

    private shouldRun = false;
    private runGeneration = 0;
    private baseUrl = "";
    private token = "";
    private activeAbort: AbortController | null = null;
    private retryTimer: NodeJS.Timeout | null = null;
    private retryAttempts = 0;

    private status: OpenLyricsConnectionState = "disabled";
    private errorMessage = "";
    private snapshot: OpenLyricsSnapshot | null = null;
    private clockOffsetMs = 0;
    private clockInstance: string | null = null;
    private lastFreshPerfMs = -Infinity;
    private lastPositionMs = 0;

    constructor(options: { fetchFn?: FetchLike; nowFn?: () => number } = {}) {
        super();
        this.fetchFn = options.fetchFn ?? globalThis.fetch;
        this.nowFn = options.nowFn ?? (() => performance.now());
    }

    public getSnapshot(): OpenLyricsSnapshot | null {
        return this.snapshot;
    }

    public getStatus(): OpenLyricsStatusInfo {
        return { status: this.status, error: this.errorMessage };
    }

    public start(baseUrl: string, token: string): void {
        const normalizedUrl = normalizeOpenLyricsBaseUrl(baseUrl);
        const cleanToken = (token || "").trim();

        if (!cleanToken) {
            this.stop();
            return;
        }

        if (this.shouldRun && this.baseUrl === normalizedUrl && this.token === cleanToken) {
            return;
        }

        this.abortCurrentRun();
        this.baseUrl = normalizedUrl;
        this.token = cleanToken;
        this.shouldRun = true;
        this.retryAttempts = 0;
        this.snapshot = null;
        this.clockInstance = null;
        this.clockOffsetMs = 0;
        this.lastFreshPerfMs = -Infinity;
        this.lastPositionMs = 0;

        if (!/^https?:\/\//i.test(normalizedUrl)) {
            this.shouldRun = false;
            this.setStatus("error", "Invalid URL");
            return;
        }

        const gen = ++this.runGeneration;
        this.setStatus("connecting", "");
        void this.runLoop(gen);
    }

    public stop(): void {
        this.shouldRun = false;
        this.runGeneration++;
        this.abortCurrentRun();
        this.snapshot = null;
        this.clockInstance = null;
        this.clockOffsetMs = 0;
        this.lastFreshPerfMs = -Infinity;
        this.lastPositionMs = 0;
        this.baseUrl = "";
        this.token = "";
        this.setStatus("disabled", "");
    }

    public getPositionMs(offsetMs = 0): number {
        const timing = this.snapshot?.playback;
        if (!timing || timing.position_seconds === null || timing.position_seconds === undefined) {
            return 0;
        }

        if (this.nowFn() - this.lastFreshPerfMs >= STALE_THRESHOLD_MS || timing.state !== "playing") {
            return Math.max(0, this.lastPositionMs + offsetMs);
        }

        let positionMs = timing.position_seconds * 1000;
        if (this.clockInstance === this.snapshot?.instance_id) {
            positionMs += Math.max(0, this.nowFn() + this.clockOffsetMs - timing.sampled_at_ms);
        }

        const durationSec = this.snapshot?.track?.duration_seconds;
        if (typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0) {
            positionMs = Math.min(positionMs, durationSec * 1000);
        }

        this.lastPositionMs = Math.max(0, positionMs);
        return Math.max(0, this.lastPositionMs + offsetMs);
    }

    public async calibrate(parentSignal?: AbortSignal): Promise<boolean> {
        const gen = this.runGeneration;
        let best: { rtt: number; offset: number; instance: string } | null = null;

        for (let i = 0; i < 3; i++) {
            if (!this.shouldRun || gen !== this.runGeneration || parentSignal?.aborted) {
                return false;
            }
            const { signal, cleanup } = createLinkedAbort(parentSignal, REQUEST_TIMEOUT_MS);
            try {
                const before = this.nowFn();
                const res = await this.fetchFn(`${this.baseUrl}/v1/playback`, {
                    headers: {
                        Authorization: `Bearer ${this.token}`,
                        "Cache-Control": "no-store"
                    },
                    signal
                });
                const after = this.nowFn();
                if (!res.ok) {
                    if (res.status === 401) {
                        return false;
                    }
                    continue;
                }
                const sample = (await res.json()) as Partial<OpenLyricsPlaybackEnvelope>;
                if (
                    sample &&
                    sample.api_version === 1 &&
                    typeof sample.server_time_ms === "number" &&
                    typeof sample.instance_id === "string"
                ) {
                    const rtt = after - before;
                    if (!best || best.instance !== sample.instance_id || rtt < best.rtt) {
                        best = {
                            rtt,
                            offset: sample.server_time_ms - (before + after) / 2,
                            instance: sample.instance_id
                        };
                    }
                }
            } catch {
                // Retry next sample
            } finally {
                cleanup();
            }
        }

        if (!best || !this.shouldRun || gen !== this.runGeneration) {
            return false;
        }
        this.clockOffsetMs = best.offset;
        this.clockInstance = best.instance;
        return true;
    }

    public async fetchArtwork(maxSize = 256, parentSignal?: AbortSignal): Promise<OpenLyricsArtworkResult | null> {
        if (!this.shouldRun || !this.baseUrl || !this.token) {
            return null;
        }
        const bounded = Math.max(64, Math.min(512, Math.round(maxSize)));
        const { signal, cleanup } = createLinkedAbort(parentSignal, REQUEST_TIMEOUT_MS);
        try {
            const res = await this.fetchFn(`${this.baseUrl}/v1/album-art?format=png&max_size=${bounded}`, {
                headers: {
                    Authorization: `Bearer ${this.token}`,
                    "Cache-Control": "no-store"
                },
                signal
            });
            if (res.status === 204 || !res.ok) {
                return null;
            }
            const data = Buffer.from(await res.arrayBuffer());
            if (data.length === 0) return null;
            const dims = parseImageDimensions(data);
            const mimeType = res.headers.get("Content-Type")?.split(";")[0]?.trim() || "image/png";
            const etag = (res.headers.get("ETag") || "").replace(/"/g, "").trim();
            return {
                data,
                mimeType,
                hash: etag || this.snapshot?.artwork?.hash || "",
                width: dims?.width ?? this.snapshot?.artwork?.width ?? 0,
                height: dims?.height ?? this.snapshot?.artwork?.height ?? 0
            };
        } catch {
            return null;
        } finally {
            cleanup();
        }
    }

    public accept(sample: OpenLyricsSnapshot | OpenLyricsPlaybackEnvelope, playbackOnly = false): boolean {
        if (!sample || sample.api_version !== 1 || !sample.playback) {
            return false;
        }

        if (playbackOnly) {
            if (
                !this.snapshot ||
                this.snapshot.instance_id !== sample.instance_id ||
                this.snapshot.track_id !== sample.track_id ||
                this.snapshot.revision !== sample.revision ||
                sample.sequence < this.snapshot.sequence
            ) {
                return false;
            }
            this.snapshot = {
                ...this.snapshot,
                ...sample
            };
            this.recordTimingSample(this.snapshot);
            this.emit("playback", this.snapshot);
            return true;
        }

        const full = sample as OpenLyricsSnapshot;
        if (this.snapshot?.instance_id === full.instance_id && full.sequence < this.snapshot.sequence) {
            return false;
        }
        this.snapshot = full;
        this.recordTimingSample(full);
        if (this.clockInstance !== full.instance_id && this.shouldRun) {
            void this.calibrate(this.activeAbort?.signal);
        }
        this.emit("snapshot", this.snapshot);
        return true;
    }

    private recordTimingSample(snap: OpenLyricsSnapshot): void {
        this.lastFreshPerfMs = this.nowFn();
        this.lastPositionMs = typeof snap.playback.position_seconds === "number"
            ? Math.max(0, snap.playback.position_seconds * 1000)
            : 0;
    }

    private abortCurrentRun(): void {
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
        if (this.activeAbort) {
            this.activeAbort.abort();
            this.activeAbort = null;
        }
    }

    private setStatus(status: OpenLyricsConnectionState, error: string): void {
        if (this.status === status && this.errorMessage === error) {
            return;
        }
        this.status = status;
        this.errorMessage = error;
        this.emit("status", { status, error });
    }

    private scheduleReconnect(gen: number): void {
        if (!this.shouldRun || gen !== this.runGeneration || this.retryTimer) {
            return;
        }
        const delay = RETRY_DELAYS_MS[Math.min(this.retryAttempts, RETRY_DELAYS_MS.length - 1)] ?? 10_000;
        this.retryAttempts++;
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            if (this.shouldRun && gen === this.runGeneration) {
                this.setStatus("connecting", "");
                void this.runLoop(gen);
            }
        }, delay);
    }

    private async runLoop(gen: number): Promise<void> {
        if (!this.shouldRun || gen !== this.runGeneration) return;

        const controller = new AbortController();
        this.activeAbort = controller;

        await this.calibrate(controller.signal).catch(() => false);
        if (!this.shouldRun || gen !== this.runGeneration || controller.signal.aborted) {
            return;
        }

        try {
            const res = await this.fetchFn(`${this.baseUrl}/v1/events`, {
                headers: {
                    Authorization: `Bearer ${this.token}`,
                    Accept: "text/event-stream",
                    "Cache-Control": "no-cache"
                },
                signal: controller.signal
            });

            if (!this.shouldRun || gen !== this.runGeneration) {
                return;
            }

            if (res.status === 401) {
                this.snapshot = null;
                this.setStatus("unauthorized", "Unauthorized");
                return;
            }

            if (!res.ok || !res.body) {
                this.snapshot = null;
                const msg = res.status === 503 ? "Subscriber limit reached" : `HTTP ${res.status}`;
                this.setStatus("error", msg);
                this.scheduleReconnect(gen);
                return;
            }

            this.retryAttempts = 0;
            this.setStatus("connected", "");

            await this.consumeSseBody(res.body, controller.signal, gen);

            if (this.shouldRun && gen === this.runGeneration && !controller.signal.aborted) {
                this.snapshot = null;
                this.setStatus("error", "Disconnected");
                this.scheduleReconnect(gen);
            }
        } catch {
            if (!this.shouldRun || gen !== this.runGeneration || controller.signal.aborted) {
                return;
            }
            this.snapshot = null;
            this.setStatus("error", "Unreachable");
            this.scheduleReconnect(gen);
        } finally {
            if (this.activeAbort === controller) {
                this.activeAbort = null;
            }
        }
    }

    private async consumeSseBody(
        body: ReadableStream<Uint8Array>,
        signal: AbortSignal,
        gen: number
    ): Promise<void> {
        const reader = body.getReader();
        const decoder = new TextDecoder("utf-8", { fatal: false });
        let buffer = "";

        const abortReader = () => {
            void reader.cancel().catch(() => {});
        };
        signal.addEventListener("abort", abortReader, { once: true });

        try {
            while (this.shouldRun && gen === this.runGeneration && !signal.aborted) {
                const { done, value } = await reader.read();
                if (done) {
                    buffer += decoder.decode();
                    if (buffer.trim()) {
                        this.processSseBlock(buffer);
                    }
                    break;
                }
                if (value) {
                    buffer += decoder.decode(value, { stream: true });
                    const parts = buffer.split(/\r?\n\r?\n/);
                    buffer = parts.pop() ?? "";
                    for (const part of parts) {
                        this.processSseBlock(part);
                    }
                }
            }
        } finally {
            signal.removeEventListener("abort", abortReader);
            reader.releaseLock();
        }
    }

    private processSseBlock(block: string): void {
        const trimmed = block.trim();
        if (!trimmed) return;

        let eventName = "message";
        const dataLines: string[] = [];

        for (const rawLine of block.split(/\r?\n/)) {
            if (!rawLine || rawLine.startsWith(":")) continue;
            const colonIdx = rawLine.indexOf(":");
            const field = colonIdx >= 0 ? rawLine.slice(0, colonIdx) : rawLine;
            let value = colonIdx >= 0 ? rawLine.slice(colonIdx + 1) : "";
            if (value.startsWith(" ")) {
                value = value.slice(1);
            }
            if (field === "event") {
                eventName = value.trim();
            } else if (field === "data") {
                dataLines.push(value);
            }
        }

        if (dataLines.length === 0) return;

        let parsed: OpenLyricsSnapshot | OpenLyricsPlaybackEnvelope;
        try {
            parsed = JSON.parse(dataLines.join("\n")) as OpenLyricsSnapshot | OpenLyricsPlaybackEnvelope;
        } catch {
            return;
        }

        if (eventName === "snapshot") {
            this.accept(parsed, false);
        } else if (eventName === "playback") {
            this.accept(parsed, true);
        }
    }
}
