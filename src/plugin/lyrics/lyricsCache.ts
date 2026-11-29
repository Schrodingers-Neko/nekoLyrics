import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LyricSource } from "../../shared/types.js";
import { MetadataCleaner } from "./metadataCleaner.js";

export interface ManualBinding {
    source: LyricSource;
    songmid: string;
    songname: string;
    singer: string[];
}

export interface TrackCacheRecord {
    lyrics: string | null;
    source?: LyricSource;
    songmid?: string;
    cachedAt: number;
    offsetMs?: number;
    manualBinding?: ManualBinding | null;
    instrumental?: boolean;
}

export interface TrackIdentity {
    title: string;
    artist: string;
}

export const NEGATIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function getDefaultCacheBaseDir(): string {
    if (process.platform === "win32") {
        const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
        return path.join(localAppData, "nekoLyrics");
    }
    if (process.platform === "darwin") {
        return path.join(os.homedir(), "Library", "Application Support", "nekoLyrics");
    }
    return path.join(os.homedir(), ".config", "nekoLyrics");
}

export class LyricsCache {
    private readonly tracksDir: string;

    constructor(
        baseDir: string = getDefaultCacheBaseDir(),
        private readonly nowFn: () => number = () => Date.now()
    ) {
        this.tracksDir = path.join(baseDir, "tracks");
    }

    public init(): void {
        fs.mkdirSync(this.tracksDir, { recursive: true });
    }

    public static computeTrackHash(track: TrackIdentity): string {
        const cleanTitle = (MetadataCleaner.clean(track.title) || track.title).trim().toLowerCase();
        const cleanArtist = (MetadataCleaner.clean(track.artist) || track.artist).trim().toLowerCase();
        return crypto
            .createHash("sha256")
            .update(`${cleanTitle}\0${cleanArtist}`)
            .digest("hex");
    }

    private getFilePath(track: TrackIdentity): string {
        return path.join(this.tracksDir, `${LyricsCache.computeTrackHash(track)}.json`);
    }

    private readRawRecord(track: TrackIdentity): TrackCacheRecord | null {
        if (!track.title.trim()) return null;
        const filePath = this.getFilePath(track);
        if (!fs.existsSync(filePath)) return null;
        try {
            const raw = fs.readFileSync(filePath, "utf8");
            if (!raw.trim()) return null;
            return JSON.parse(raw) as TrackCacheRecord;
        } catch {
            return null;
        }
    }

    private writeRawRecord(track: TrackIdentity, record: TrackCacheRecord): void {
        if (!track.title.trim()) return;
        this.init();
        const filePath = this.getFilePath(track);
        fs.writeFileSync(filePath, JSON.stringify(record, null, 2), "utf8");
    }

    public getTrackRecord(track: TrackIdentity): TrackCacheRecord | null {
        const record = this.readRawRecord(track);
        if (!record) return null;

        // Expire negative cache entries after NEGATIVE_CACHE_TTL_MS so transient network failures recover.
        if (record.lyrics === null && record.cachedAt > 0) {
            if (this.nowFn() - record.cachedAt >= NEGATIVE_CACHE_TTL_MS) {
                return {
                    ...record,
                    lyrics: null,
                    cachedAt: 0
                };
            }
        }
        return record;
    }

    public isNegativeCacheFresh(record: TrackCacheRecord | null): boolean {
        if (!record || record.lyrics !== null) return false;
        return record.cachedAt > 0 && this.nowFn() - record.cachedAt < NEGATIVE_CACHE_TTL_MS;
    }

    public saveLyrics(
        track: TrackIdentity,
        lyrics: string | null,
        source?: LyricSource,
        songmid?: string
    ): void {
        const existing = this.readRawRecord(track);
        const updated: TrackCacheRecord = {
            ...existing,
            lyrics: lyrics?.trim() ? lyrics : null,
            source: lyrics ? source : existing?.source,
            songmid: lyrics ? songmid : existing?.songmid,
            cachedAt: this.nowFn()
        };
        this.writeRawRecord(track, updated);
    }

    public setOffset(track: TrackIdentity, offsetMs: number): void {
        const existing = this.readRawRecord(track) ?? { lyrics: null, cachedAt: 0 };
        this.writeRawRecord(track, {
            ...existing,
            offsetMs: Math.round(offsetMs)
        });
    }

    public setManualBinding(track: TrackIdentity, binding: ManualBinding): void {
        const existing = this.readRawRecord(track) ?? { lyrics: null, cachedAt: 0 };
        this.writeRawRecord(track, {
            ...existing,
            manualBinding: binding
        });
    }

    public clearManualBinding(track: TrackIdentity): void {
        const existing = this.readRawRecord(track);
        if (!existing) return;
        this.writeRawRecord(track, {
            ...existing,
            manualBinding: null,
            lyrics: null,
            cachedAt: 0
        });
    }

    public setInstrumental(track: TrackIdentity, instrumental: boolean): void {
        const existing = this.readRawRecord(track) ?? { lyrics: null, cachedAt: 0 };
        this.writeRawRecord(track, {
            ...existing,
            instrumental
        });
    }
}
