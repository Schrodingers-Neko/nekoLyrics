import { ChildProcess, execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { log } from "../sdk/plugin.js";
import { parseSampledAtUnixMs } from "./playbackClock.js";

export { parseSampledAtUnixMs };

const execFileAsync = promisify(execFile);

export interface MediaArtwork {
    id: string;
    mimeType: string;
    data: Buffer;
}

export interface MediaEvent {
    title: string;
    artist: string;
    album: string;
    durationMs: number;
    positionMs: number;
    sampledAtUnixMs?: number;
    playing: boolean;
    playbackRate: number;
    bundleIdentifier: string;
    artworkId?: string;
    artwork?: MediaArtwork | null;
}

export interface MacArtworkUpdate {
    trackKey: string;
    artwork: MediaArtwork | null;
}

interface RawMediaBridgePayload {
    payload?: {
        title?: string;
        artist?: string;
        album?: string;
        duration?: number;
        elapsedTime?: number;
        sampledAtUnixMs?: number;
        timestamp?: number | string;
        timestampEpochMicros?: number;
        playing?: boolean;
        playbackRate?: number;
        bundleIdentifier?: string;
        artworkId?: string;
        artworkMime?: string;
        artworkData?: string;
    };
}

interface RawMacGetPayload {
    artworkData?: string | null;
    artworkMimeType?: string | null;
}

export interface MediaBridgeServiceOptions {
    platform?: NodeJS.Platform;
    execFileFn?: (file: string, args: string[], options: { maxBuffer: number; timeout: number }) => Promise<{ stdout: string }>;
    normalizeMacArtworkFn?: (data: Buffer, mimeType: string) => Promise<{ data: Buffer; mimeType: string }>;
}

function ensureMacFrameworkSymlinks(pluginDir: string): void {
    const frameworkDir = path.join(pluginDir, "build", "MediaRemoteAdapter.framework");
    const symlinkPaths = [
        path.join(frameworkDir, "Versions", "Current"),
        path.join(frameworkDir, "Resources"),
        path.join(frameworkDir, "Headers"),
        path.join(frameworkDir, "MediaRemoteAdapter")
    ];

    for (const entryPath of symlinkPaths) {
        try {
            const stat = fs.lstatSync(entryPath);
            if (stat.isFile() && stat.size > 0 && stat.size < 100) {
                const target = fs.readFileSync(entryPath, "utf8").trim();
                if (target) {
                    fs.unlinkSync(entryPath);
                    fs.symlinkSync(target, entryPath);
                }
            }
        } catch {
            // Ignore if missing or already valid
        }
    }

    const execPaths = [
        path.join(frameworkDir, "Versions", "A", "MediaRemoteAdapter"),
        path.join(pluginDir, "bin", "mediaremote-adapter.pl")
    ];
    for (const execPath of execPaths) {
        try {
            if (fs.existsSync(execPath)) {
                fs.chmodSync(execPath, 0o755);
            }
        } catch {
            // Ignore permission errors
        }
    }
}

export function buildMacBridgeArgs(pluginDir: string, supportsNoArtwork?: boolean): string[] {
    const scriptPath = path.join(pluginDir, "bin", "mediaremote-adapter.pl");
    const frameworkPath = path.join(pluginDir, "build", "MediaRemoteAdapter.framework");
    let enableNoArtwork = supportsNoArtwork;
    if (enableNoArtwork === undefined) {
        try {
            enableNoArtwork = fs.readFileSync(scriptPath, "utf8").includes("no-artwork");
        } catch {
            enableNoArtwork = false;
        }
    }
    const args = [scriptPath, frameworkPath, "stream", "--no-diff", "--debounce=1000"];
    if (enableNoArtwork) {
        args.push("--no-artwork");
    }
    return args;
}

export function buildMacGetArgs(pluginDir: string): string[] {
    const scriptPath = path.join(pluginDir, "bin", "mediaremote-adapter.pl");
    const frameworkPath = path.join(pluginDir, "build", "MediaRemoteAdapter.framework");
    return [scriptPath, frameworkPath, "get"];
}

async function normalizeMacArtworkWithSips(data: Buffer, mimeType: string): Promise<{ data: Buffer; mimeType: string }> {
    const isPng = mimeType === "image/png" || (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
    if (isPng && data.length <= 128 * 1024) {
        return { data, mimeType: "image/png" };
    }
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nekolyrics-art-"));
    try {
        const inPath = path.join(tmpDir, "in.img");
        const outPath = path.join(tmpDir, "out.png");
        fs.writeFileSync(inPath, data);
        await execFileAsync("/usr/bin/sips", ["-Z", "256", "-s", "format", "png", inPath, "--out", outPath], {
            timeout: 4000,
            maxBuffer: 1024 * 1024
        });
        const pngData = fs.readFileSync(outPath);
        if (pngData.length > 0) {
            return { data: pngData, mimeType: "image/png" };
        }
    } catch (err) {
        log.warn("macOS sips artwork scaling failed; using original image:", (err as Error).message);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    return { data, mimeType: isPng ? "image/png" : mimeType };
}

export class MediaBridgeService extends EventEmitter {
    private readonly platform: NodeJS.Platform;
    private readonly execFileFn: NonNullable<MediaBridgeServiceOptions["execFileFn"]>;
    private readonly normalizeMacArtworkFn: NonNullable<MediaBridgeServiceOptions["normalizeMacArtworkFn"]>;

    private child: ChildProcess | null = null;
    private buffer = "";
    private shouldRun = false;
    private pluginDir = "";
    private restartTimer: NodeJS.Timeout | null = null;
    private killFallbackTimer: NodeJS.Timeout | null = null;
    private restartAttempts = 0;
    private lastEvent: MediaEvent | null = null;
    private artworkEnabled = false;
    private lastMacTrackKey = "";
    private lastMacArtworkId = "";
    private macArtworkGen = 0;
    private macRetryTimer: NodeJS.Timeout | null = null;

    constructor(options: MediaBridgeServiceOptions = {}) {
        super();
        this.platform = options.platform ?? process.platform;
        this.execFileFn = options.execFileFn ?? ((file, args, opts) => execFileAsync(file, args, opts));
        this.normalizeMacArtworkFn = options.normalizeMacArtworkFn ?? normalizeMacArtworkWithSips;
    }

    public getLastEvent(): MediaEvent | null {
        return this.lastEvent;
    }

    public setArtworkEnabled(enabled: boolean): void {
        if (this.artworkEnabled === enabled) return;
        this.artworkEnabled = enabled;

        if (this.platform === "win32") {
            try {
                if (this.child?.stdin?.writable) {
                    this.child.stdin.write(enabled ? "artwork=1\n" : "artwork=0\n");
                }
            } catch {
                // Ignore broken pipe while restarting
            }
            return;
        }

        if (this.platform === "darwin") {
            this.clearMacArtworkRetry();
            this.macArtworkGen++;
            if (!enabled) {
                this.lastMacArtworkId = "";
                return;
            }
            if (this.shouldRun && this.lastMacTrackKey) {
                this.lastMacArtworkId = "";
                void this.fetchMacArtwork(this.macArtworkGen, this.lastMacTrackKey, 0);
            }
        }
    }

    public refreshArtwork(): void {
        if (!this.artworkEnabled) return;
        if (this.platform === "win32") {
            try {
                if (this.child?.stdin?.writable) {
                    this.child.stdin.write("artwork=0\nartwork=1\n");
                }
            } catch {
                // Ignore broken pipe while restarting
            }
            return;
        }
        if (this.platform === "darwin" && this.shouldRun && this.lastMacTrackKey) {
            this.clearMacArtworkRetry();
            this.lastMacArtworkId = "";
            const gen = ++this.macArtworkGen;
            void this.fetchMacArtwork(gen, this.lastMacTrackKey, 0);
        }
    }

    public start(pluginDir: string): void {
        this.pluginDir = pluginDir;
        this.shouldRun = true;
        if (this.child) {
            return;
        }
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
        }
        this.spawnProcess();
    }

    private clearMacArtworkRetry(): void {
        if (this.macRetryTimer) {
            clearTimeout(this.macRetryTimer);
            this.macRetryTimer = null;
        }
    }

    public stop(): void {
        this.shouldRun = false;
        this.clearMacArtworkRetry();
        this.macArtworkGen++;
        this.lastMacTrackKey = "";
        this.lastMacArtworkId = "";
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
        }
        if (this.killFallbackTimer) {
            clearTimeout(this.killFallbackTimer);
            this.killFallbackTimer = null;
        }
        const proc = this.child;
        if (!proc) return;
        this.child = null;
        this.buffer = "";

        try {
            proc.stdin?.end();
        } catch {
            // Ignore stdin close error if already closed.
        }

        const fallback = setTimeout(() => {
            try {
                if (!proc.killed) {
                    proc.kill();
                }
            } catch {
                // Ignore kill errors.
            }
        }, 500);
        fallback.unref();
    }

    private spawnProcess(): void {
        if (!this.shouldRun || this.child) return;

        let proc: ChildProcess | null = null;
        if (this.platform === "win32") {
            const exePath = path.join(this.pluginDir, "bin", "MediaBridge.exe");
            proc = spawn(exePath, [], {
                stdio: ["pipe", "pipe", "pipe"],
                windowsHide: true
            });
            if (this.artworkEnabled) {
                try {
                    proc.stdin?.write("artwork=1\n");
                } catch {
                    // Ignore write errors on failed spawn
                }
            }
        } else if (this.platform === "darwin") {
            ensureMacFrameworkSymlinks(this.pluginDir);
            proc = spawn("/usr/bin/perl", buildMacBridgeArgs(this.pluginDir), {
                stdio: ["pipe", "pipe", "pipe"]
            });
        } else {
            log.warn("Unsupported platform for media bridge:", this.platform);
            return;
        }

        this.child = proc;
        this.buffer = "";

        proc.stdout?.setEncoding("utf8");
        proc.stdout?.on("data", (chunk: string) => {
            this.handleStdoutChunk(chunk);
        });

        proc.stderr?.setEncoding("utf8");
        proc.stderr?.on("data", (chunk: string) => {
            const msg = chunk.trim();
            if (msg) {
                log.error("MediaBridge stderr:", msg);
            }
        });

        proc.on("error", (err) => {
            log.error("MediaBridge spawn error:", err.message);
            if (this.child === proc) {
                this.child = null;
            }
            this.scheduleRestart();
        });

        proc.on("exit", (code, signal) => {
            if (this.child === proc) {
                this.child = null;
            }
            if (this.shouldRun) {
                log.warn(`MediaBridge exited unexpectedly (code=${code}, signal=${signal}); scheduling restart.`);
                this.scheduleRestart();
            }
        });
    }

    private scheduleRestart(): void {
        if (!this.shouldRun || this.restartTimer) return;
        const delays = [1000, 2000, 5000];
        const delay = delays[Math.min(this.restartAttempts, delays.length - 1)] ?? 5000;
        this.restartAttempts++;
        this.restartTimer = setTimeout(() => {
            this.restartTimer = null;
            this.spawnProcess();
        }, delay);
    }

    private handleStdoutChunk(chunk: string): void {
        this.buffer += chunk;
        const lines = this.buffer.split(/\r?\n/);
        this.buffer = lines.pop() ?? "";

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            let parsed: RawMediaBridgePayload;
            try {
                parsed = JSON.parse(trimmed) as RawMediaBridgePayload;
            } catch (err) {
                log.error("MediaBridge JSON parse error:", (err as Error).message);
                continue;
            }

            const p = parsed.payload;
            if (!p) continue;
            if (p.playing === undefined && p.playbackRate === undefined) continue;

            this.restartAttempts = 0;

            const playing = typeof p.playing === "boolean"
                ? p.playing
                : (Number(p.playbackRate) || 0) > 0;
            const rateRaw = typeof p.playbackRate === "number" && Number.isFinite(p.playbackRate)
                ? p.playbackRate
                : (playing ? 1 : 0);
            const playbackRate = playing ? (rateRaw > 0 ? rateRaw : 1) : 0;

            const durationSec = Number(p.duration) || 0;
            const elapsedSec = Number(p.elapsedTime) || 0;
            const sampledAtUnixMs = parseSampledAtUnixMs(p);
            const artworkId = typeof p.artworkId === "string" ? p.artworkId : undefined;
            let artwork: MediaArtwork | null | undefined;
            if (typeof p.artworkData === "string" && p.artworkData.length > 0) {
                artwork = {
                    id: artworkId || "",
                    mimeType: typeof p.artworkMime === "string" && p.artworkMime ? p.artworkMime : "image/png",
                    data: Buffer.from(p.artworkData, "base64")
                };
            } else if (artworkId === "") {
                artwork = null;
            }

            const event: MediaEvent = {
                title: p.title ?? "",
                artist: p.artist ?? "",
                album: p.album ?? "",
                durationMs: Math.max(0, durationSec * 1000),
                positionMs: Math.max(0, elapsedSec * 1000),
                sampledAtUnixMs,
                playing,
                playbackRate,
                bundleIdentifier: p.bundleIdentifier ?? "",
                artworkId,
                artwork
            };

            this.lastEvent = event;
            this.emit("update", event);

            if (this.platform === "darwin") {
                const trackName = event.title || event.album || event.artist;
                const nextKey = trackName
                    ? `${event.title}\0${event.artist}\0${event.album}\0${event.bundleIdentifier}`
                    : "";
                if (nextKey !== this.lastMacTrackKey) {
                    this.lastMacTrackKey = nextKey;
                    this.lastMacArtworkId = "";
                    this.clearMacArtworkRetry();
                    const gen = ++this.macArtworkGen;
                    if (this.artworkEnabled && nextKey) {
                        void this.fetchMacArtwork(gen, nextKey, 0);
                    }
                }
            }
        }
    }

    public async fetchMacArtwork(gen: number, trackKey: string, attempt: number): Promise<void> {
        if (gen !== this.macArtworkGen || !this.shouldRun || !this.artworkEnabled || this.lastMacTrackKey !== trackKey) {
            return;
        }
        try {
            const { stdout } = await this.execFileFn("/usr/bin/perl", buildMacGetArgs(this.pluginDir), {
                maxBuffer: 8 * 1024 * 1024,
                timeout: 4000
            });
            if (gen !== this.macArtworkGen || !this.shouldRun || !this.artworkEnabled || this.lastMacTrackKey !== trackKey) {
                return;
            }
            const trimmed = (stdout || "").trim();
            if (trimmed && trimmed !== "null") {
                const parsed = JSON.parse(trimmed) as RawMacGetPayload;
                if (typeof parsed.artworkData === "string" && parsed.artworkData.length > 0) {
                    const rawBuf = Buffer.from(parsed.artworkData, "base64");
                    if (rawBuf.length > 0) {
                        const rawMime = typeof parsed.artworkMimeType === "string" && parsed.artworkMimeType
                            ? parsed.artworkMimeType
                            : "image/jpeg";
                        const normalized = await this.normalizeMacArtworkFn(rawBuf, rawMime);
                        if (gen !== this.macArtworkGen || !this.shouldRun || !this.artworkEnabled || this.lastMacTrackKey !== trackKey) {
                            return;
                        }
                        const id = `${crypto.createHash("sha256").update(normalized.data).digest("hex").slice(0, 16)}_${normalized.data.length}`;
                        if (id !== this.lastMacArtworkId) {
                            this.lastMacArtworkId = id;
                            const artwork: MediaArtwork = {
                                id,
                                mimeType: normalized.mimeType,
                                data: normalized.data
                            };
                            this.emit("artwork", { trackKey, artwork } satisfies MacArtworkUpdate);
                        }
                        return;
                    }
                }
            }
        } catch (err) {
            log.warn("macOS artwork fetch failed:", (err as Error).message);
        }

        const retryDelays = [500, 1500];
        if (attempt < retryDelays.length && gen === this.macArtworkGen && this.shouldRun && this.artworkEnabled && this.lastMacTrackKey === trackKey) {
            const delayMs = retryDelays[attempt] ?? 1500;
            this.clearMacArtworkRetry();
            this.macRetryTimer = setTimeout(() => {
                this.macRetryTimer = null;
                void this.fetchMacArtwork(gen, trackKey, attempt + 1);
            }, delayMs);
        }
    }
}
