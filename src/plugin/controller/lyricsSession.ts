import { EventEmitter } from "node:events";
import type {
    BindingMethod,
    LyricCandidateSummary,
    LyricSource,
    TrackStatusPayload
} from "../../shared/types.js";
import { HybridSearchEngine, type LyricCandidate } from "../lyrics/hybridSearch.js";
import { LyricsCache, type TrackIdentity } from "../lyrics/lyricsCache.js";
import { isValidTimedLyric, lookupLyrics, parseLrc, type ParsedLrc } from "../lyrics/lyricsParser.js";
import { MetadataCleaner } from "../lyrics/metadataCleaner.js";
import { MediaBridgeService, type MediaEvent } from "../media/mediaBridge.js";
import { PlaybackClock } from "../media/playbackClock.js";
import { log } from "../sdk/plugin.js";

const SEARCH_COOLDOWN_MS = 5000;
const OFFSET_TOAST_DURATION_MS = 900;

export type DisplayFrame =
    | { kind: "blank" }
    | { kind: "toast"; line1: string; line2: string }
    | { kind: "status"; line1: string; line2: string }
    | { kind: "lyrics"; current: string; next: string };

interface ActiveTrack {
    name: string;
    title: string;
    author: string;
    album: string;
    durationSec: number;
    bundleIdentifier: string;
}

export class LyricsSessionService extends EventEmitter {
    private readonly consumers = new Set<string>();
    private readonly mediaBridge: MediaBridgeService;
    private readonly clock: PlaybackClock;
    private readonly cache: LyricsCache;
    private readonly searchEngine: HybridSearchEngine;

    private pluginDir = "";
    private ignoredApps: string[] = [];
    private currentTrack: ActiveTrack | null = null;
    private parsedLrc: ParsedLrc | null = null;
    private candidates: LyricCandidate[] = [];
    private activeSource: LyricSource | null = null;
    private activeSongmid: string | null = null;
    private bindingMethod: BindingMethod = "none";
    private offsetMs = 0;
    private isInstrumental = false;
    private isSearching = false;
    private hasMedia = false;
    private playing = false;

    private selectionGeneration = 0;
    private lastSearchTimeMs = 0;
    private cooldownRetryTimer: NodeJS.Timeout | null = null;
    private offsetToastUntilPerfMs = 0;

    constructor(
        mediaBridge = new MediaBridgeService(),
        clock = new PlaybackClock(),
        cache = new LyricsCache(),
        searchEngine = new HybridSearchEngine()
    ) {
        super();
        this.mediaBridge = mediaBridge;
        this.clock = clock;
        this.cache = cache;
        this.searchEngine = searchEngine;
        this.cache.init();

        this.mediaBridge.on("update", (event: MediaEvent) => {
            this.handleMediaUpdate(event);
        });
    }

    public addConsumer(context: string, pluginDir: string): void {
        this.pluginDir = pluginDir;
        this.consumers.add(context);
        this.mediaBridge.start(pluginDir);
        const last = this.mediaBridge.getLastEvent();
        if (last && !this.hasMedia) {
            this.handleMediaUpdate(last);
        }
    }

    public removeConsumer(context: string): void {
        this.consumers.delete(context);
        if (this.consumers.size === 0) {
            this.clearCooldownTimer();
            this.mediaBridge.stop();
        }
    }

    public setIgnoredApps(apps: string[]): void {
        this.ignoredApps = apps.map((a) => a.trim()).filter((a) => a.length > 0);
        const last = this.mediaBridge.getLastEvent();
        if (last) {
            this.handleMediaUpdate(last);
        } else {
            this.emitChange();
        }
    }

    public getIgnoredApps(): string[] {
        return [...this.ignoredApps];
    }

    private isAppIgnored(bundleIdentifier: string): boolean {
        if (!bundleIdentifier || this.ignoredApps.length === 0) return false;
        const lower = bundleIdentifier.toLowerCase();
        return this.ignoredApps.some((pattern) => {
            const p = pattern.toLowerCase();
            return lower === p || lower.includes(p);
        });
    }

    private clearCooldownTimer(): void {
        if (this.cooldownRetryTimer) {
            clearTimeout(this.cooldownRetryTimer);
            this.cooldownRetryTimer = null;
        }
    }

    private getTrackIdentity(): TrackIdentity | null {
        if (!this.currentTrack) return null;
        return { title: this.currentTrack.name, artist: this.currentTrack.author };
    }

    private handleMediaUpdate(event: MediaEvent): void {
        const searchName = event.title || event.album;

        if ((!searchName && !event.artist) || this.isAppIgnored(event.bundleIdentifier)) {
            this.hasMedia = false;
            this.playing = false;
            this.currentTrack = null;
            this.parsedLrc = null;
            this.candidates = [];
            this.activeSource = null;
            this.activeSongmid = null;
            this.bindingMethod = "none";
            this.isInstrumental = false;
            this.isSearching = false;
            this.offsetMs = 0;
            this.clock.reset();
            this.clearCooldownTimer();
            this.emitChange();
            return;
        }

        this.hasMedia = true;
        this.playing = event.playing;
        this.clock.update({
            positionMs: event.positionMs,
            durationMs: event.durationMs,
            playing: event.playing,
            playbackRate: event.playbackRate,
            sampledAtUnixMs: event.sampledAtUnixMs
        });

        const durationSec = event.durationMs / 1000;
        const trackChanged = !this.currentTrack ||
            this.currentTrack.name !== searchName ||
            this.currentTrack.author !== event.artist ||
            Math.abs(this.currentTrack.durationSec - durationSec) > 1.5;

        if (trackChanged) {
            this.currentTrack = {
                name: searchName,
                title: event.title,
                author: event.artist,
                album: event.album,
                durationSec,
                bundleIdentifier: event.bundleIdentifier
            };
            this.selectionGeneration++;
            this.parsedLrc = null;
            this.candidates = [];
            this.activeSource = null;
            this.activeSongmid = null;
            this.bindingMethod = "none";
            this.isInstrumental = false;
            this.isSearching = false;
            this.offsetMs = 0;
            this.offsetToastUntilPerfMs = 0;
            this.clearCooldownTimer();

            log.info(`Track changed: "${searchName}" by "${event.artist}" (${Math.floor(durationSec)}s, ${event.bundleIdentifier})`);
            void this.resolveTrackLyrics(false);
        }

        this.emitChange();
    }

    private async resolveTrackLyrics(forceRefresh: boolean): Promise<void> {
        const track = this.currentTrack;
        if (!track) return;

        const identity: TrackIdentity = { title: track.name, artist: track.author };
        const generation = this.selectionGeneration;
        const record = this.cache.getTrackRecord(identity);

        if (record?.offsetMs !== undefined) {
            this.offsetMs = record.offsetMs;
        }

        const autoInstrumental = MetadataCleaner.isInstrumental(track.name) || MetadataCleaner.isInstrumental(track.title);
        if (record?.instrumental === true || (record?.instrumental === undefined && autoInstrumental)) {
            this.isInstrumental = true;
            this.bindingMethod = "instrumental";
            this.parsedLrc = null;
            this.emitChange();
            return;
        }

        if (!forceRefresh && record?.manualBinding) {
            const mb = record.manualBinding;
            this.bindingMethod = "manual_binding";
            this.activeSource = mb.source;
            this.activeSongmid = mb.songmid;
            if (record.lyrics && record.songmid === mb.songmid && record.source === mb.source && isValidTimedLyric(record.lyrics)) {
                this.parsedLrc = parseLrc(record.lyrics);
                this.emitChange();
                return;
            }
            const fetched = await this.searchEngine.getLyric(mb.source, mb.songmid);
            if (generation !== this.selectionGeneration) return;
            if (fetched && isValidTimedLyric(fetched.lyrics)) {
                this.parsedLrc = parseLrc(fetched.lyrics);
                this.cache.saveLyrics(identity, fetched.lyrics, mb.source, mb.songmid);
                this.emitChange();
                return;
            }
        }

        if (!forceRefresh && record?.lyrics && isValidTimedLyric(record.lyrics)) {
            this.parsedLrc = parseLrc(record.lyrics);
            this.activeSource = record.source ?? null;
            this.activeSongmid = record.songmid ?? null;
            this.bindingMethod = "auto";
            this.emitChange();
            return;
        }

        if (!forceRefresh && this.cache.isNegativeCacheFresh(record)) {
            this.parsedLrc = null;
            this.bindingMethod = "none";
            this.emitChange();
            return;
        }

        const now = Date.now();
        const elapsed = now - this.lastSearchTimeMs;
        if (!forceRefresh && elapsed < SEARCH_COOLDOWN_MS) {
            const waitMs = SEARCH_COOLDOWN_MS - elapsed;
            this.clearCooldownTimer();
            this.cooldownRetryTimer = setTimeout(() => {
                this.cooldownRetryTimer = null;
                if (generation === this.selectionGeneration) {
                    void this.resolveTrackLyrics(false);
                }
            }, waitMs);
            return;
        }

        this.isSearching = true;
        this.lastSearchTimeMs = now;
        this.emitChange();

        try {
            const results = await this.searchEngine.search(
                track.author,
                track.name,
                track.album,
                track.durationSec
            );
            if (generation !== this.selectionGeneration) return;

            this.candidates = results ?? [];
            if (this.candidates.length === 0) {
                this.cache.saveLyrics(identity, null);
                this.bindingMethod = "none";
                return;
            }

            const maxAttempts = Math.min(this.candidates.length, 3);
            for (let i = 0; i < maxAttempts; i++) {
                const candidate = this.candidates[i]!;
                let rawLyrics: string | null;
                if (candidate.source === "lrclib" && candidate.syncedLyrics) {
                    rawLyrics = candidate.syncedLyrics;
                } else {
                    const fetched = await this.searchEngine.getLyric(candidate.source, candidate.songmid);
                    if (generation !== this.selectionGeneration) return;
                    rawLyrics = fetched?.lyrics ?? null;
                }

                if (rawLyrics && isValidTimedLyric(rawLyrics)) {
                    this.parsedLrc = parseLrc(rawLyrics);
                    this.activeSource = candidate.source;
                    this.activeSongmid = candidate.songmid;
                    this.bindingMethod = "auto";
                    this.cache.saveLyrics(identity, rawLyrics, candidate.source, candidate.songmid);
                    log.info(`Loaded synced lyrics from ${candidate.source} (${candidate.songmid}, ${this.parsedLrc.lines.length} timed entries)`);
                    return;
                }
            }

            this.cache.saveLyrics(identity, null);
            this.bindingMethod = "none";
        } catch (err) {
            log.error("Lyrics search failed:", err);
        } finally {
            if (generation === this.selectionGeneration) {
                this.isSearching = false;
                this.emitChange();
            }
        }
    }

    public async selectCandidate(source: LyricSource, songmid: string, remember: boolean): Promise<void> {
        const identity = this.getTrackIdentity();
        if (!identity) return;

        const generation = ++this.selectionGeneration;
        const candidate = this.candidates.find((c) => c.source === source && c.songmid === songmid);
        let rawLyrics: string | null;

        if (candidate?.source === "lrclib" && candidate.syncedLyrics) {
            rawLyrics = candidate.syncedLyrics;
        } else {
            const fetched = await this.searchEngine.getLyric(source, songmid);
            if (generation !== this.selectionGeneration) return;
            rawLyrics = fetched?.lyrics ?? null;
        }

        if (!rawLyrics || !isValidTimedLyric(rawLyrics)) {
            log.warn(`Selected candidate ${source}:${songmid} has no valid timed lyrics; keeping current lyrics.`);
            return;
        }

        this.parsedLrc = parseLrc(rawLyrics);
        this.activeSource = source;
        this.activeSongmid = songmid;
        this.isInstrumental = false;
        this.cache.saveLyrics(identity, rawLyrics, source, songmid);

        if (remember && candidate) {
            this.cache.setManualBinding(identity, {
                source: candidate.source,
                songmid: candidate.songmid,
                songname: candidate.songname,
                singer: candidate.singer
            });
            this.bindingMethod = "manual_binding";
        } else if (remember) {
            this.cache.setManualBinding(identity, {
                source,
                songmid,
                songname: identity.title,
                singer: [identity.artist]
            });
            this.bindingMethod = "manual_binding";
        }

        this.emitChange();
    }

    public async restoreAuto(): Promise<void> {
        const identity = this.getTrackIdentity();
        if (!identity) return;
        this.cache.clearManualBinding(identity);
        this.bindingMethod = "none";
        this.selectionGeneration++;
        await this.resolveTrackLyrics(true);
    }

    public async refreshCandidates(): Promise<void> {
        if (!this.currentTrack) return;
        this.selectionGeneration++;
        this.lastSearchTimeMs = 0;
        await this.resolveTrackLyrics(true);
    }

    public async cycleToNextCandidate(): Promise<void> {
        if (this.candidates.length === 0) {
            await this.refreshCandidates();
            return;
        }
        const idx = this.candidates.findIndex(
            (c) => c.source === this.activeSource && c.songmid === this.activeSongmid
        );
        const nextIdx = (idx + 1) % this.candidates.length;
        const next = this.candidates[nextIdx];
        if (next) {
            await this.selectCandidate(next.source, next.songmid, false);
        }
    }

    public setOffset(offsetMs: number, showToast = false): void {
        const rounded = Math.round(offsetMs);
        this.offsetMs = rounded;
        const identity = this.getTrackIdentity();
        if (identity) {
            this.cache.setOffset(identity, rounded);
        }
        if (showToast) {
            this.offsetToastUntilPerfMs = performance.now() + OFFSET_TOAST_DURATION_MS;
        }
        this.emitChange();
    }

    public adjustOffset(deltaMs: number, showToast = true): void {
        this.setOffset(this.offsetMs + deltaMs, showToast);
    }

    public setInstrumental(instrumental: boolean): void {
        const identity = this.getTrackIdentity();
        if (!identity) return;
        this.isInstrumental = instrumental;
        this.cache.setInstrumental(identity, instrumental);
        if (instrumental) {
            this.parsedLrc = null;
            this.bindingMethod = "instrumental";
            this.emitChange();
        } else {
            this.bindingMethod = "none";
            this.selectionGeneration++;
            void this.resolveTrackLyrics(true);
        }
    }

    public toggleInstrumental(): void {
        this.setInstrumental(!this.isInstrumental);
    }

    public getStatusPayload(): TrackStatusPayload {
        const candidatesSummary: LyricCandidateSummary[] = this.candidates.map((c) => ({
            songmid: c.songmid,
            songname: c.songname,
            singer: c.singer,
            duration: c.duration,
            source: c.source,
            score: c.score
        }));

        return {
            hasMedia: this.hasMedia,
            title: this.currentTrack?.title ?? "",
            artist: this.currentTrack?.author ?? "",
            album: this.currentTrack?.album ?? "",
            bundleIdentifier: this.currentTrack?.bundleIdentifier ?? "",
            playing: this.playing,
            offsetMs: this.offsetMs,
            bindingMethod: this.bindingMethod,
            activeSource: this.activeSource,
            activeSongmid: this.activeSongmid,
            isInstrumental: this.isInstrumental,
            isSearching: this.isSearching,
            candidates: candidatesSummary,
            ignoredApps: [...this.ignoredApps]
        };
    }

    public getKnobSummary() {
        return {
            hasMedia: this.hasMedia,
            isInstrumental: this.isInstrumental,
            title: this.currentTrack?.title || this.currentTrack?.name || "",
            offsetMs: this.offsetMs,
            source: this.activeSource
        };
    }

    public getDisplayFrame(showFirstLinePreview: boolean, translate: (key: string) => string): DisplayFrame {
        if (!this.hasMedia || !this.playing) {
            return { kind: "blank" };
        }

        if (performance.now() < this.offsetToastUntilPerfMs) {
            const sec = this.offsetMs / 1000;
            const sign = sec > 0.001 ? "+" : "";
            return {
                kind: "toast",
                line1: translate("Lyric Offset"),
                line2: `${sign}${sec.toFixed(1)}s`
            };
        }

        if (this.isInstrumental) {
            return {
                kind: "status",
                line1: this.currentTrack?.title || this.currentTrack?.name || "",
                line2: translate("Instrumental")
            };
        }

        if (this.parsedLrc) {
            const timeMs = this.clock.getPositionMs(this.offsetMs);
            const lookup = lookupLyrics(this.parsedLrc, timeMs, showFirstLinePreview);
            if (lookup.current) {
                return { kind: "lyrics", current: lookup.current, next: lookup.next };
            }
        }

        const line1 = this.currentTrack?.title || this.currentTrack?.name || translate("No media playing");
        const line2 = this.isSearching
            ? translate("Searching...")
            : ([this.currentTrack?.author, this.currentTrack?.album].filter(Boolean).join(" - ") || translate("No lyrics available"));

        return { kind: "status", line1, line2 };
    }

    private emitChange(): void {
        this.emit("change");
    }

    public getPluginDir(): string {
        return this.pluginDir;
    }
}
