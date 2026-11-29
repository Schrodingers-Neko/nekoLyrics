import { ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { log } from "../sdk/plugin.js";
import { parseSampledAtUnixMs } from "./playbackClock.js";

export { parseSampledAtUnixMs };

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
    };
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

export class MediaBridgeService extends EventEmitter {
    private child: ChildProcess | null = null;
    private buffer = "";
    private shouldRun = false;
    private pluginDir = "";
    private restartTimer: NodeJS.Timeout | null = null;
    private killFallbackTimer: NodeJS.Timeout | null = null;
    private restartAttempts = 0;
    private lastEvent: MediaEvent | null = null;

    public getLastEvent(): MediaEvent | null {
        return this.lastEvent;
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

    public stop(): void {
        this.shouldRun = false;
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
        if (process.platform === "win32") {
            const exePath = path.join(this.pluginDir, "bin", "MediaBridge.exe");
            proc = spawn(exePath, [], {
                stdio: ["pipe", "pipe", "pipe"],
                windowsHide: true
            });
        } else if (process.platform === "darwin") {
            ensureMacFrameworkSymlinks(this.pluginDir);
            proc = spawn("/usr/bin/perl", buildMacBridgeArgs(this.pluginDir), {
                stdio: ["pipe", "pipe", "pipe"]
            });
        } else {
            log.warn("Unsupported platform for media bridge:", process.platform);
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

            const event: MediaEvent = {
                title: p.title ?? "",
                artist: p.artist ?? "",
                album: p.album ?? "",
                durationMs: Math.max(0, durationSec * 1000),
                positionMs: Math.max(0, elapsedSec * 1000),
                sampledAtUnixMs,
                playing,
                playbackRate,
                bundleIdentifier: p.bundleIdentifier ?? ""
            };

            this.lastEvent = event;
            this.emit("update", event);
        }
    }
}
