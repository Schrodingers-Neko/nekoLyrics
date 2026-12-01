import { EventEmitter } from "node:events";
import {
    normalizeGlobalSettings,
    type BindingMethod,
    type GlobalSettings,
    type LyricCandidateSummary,
    type LyricSource,
    type OnlineLyricSource,
    type TrackStatusPayload
} from "../../shared/types.js";
import { HybridSearchEngine, type LyricCandidate } from "../lyrics/hybridSearch.js";
import { LyricsCache, type TrackIdentity } from "../lyrics/lyricsCache.js";
import {
    isValidTimedLyric,
    lookupLyrics,
    parseLrc,
    parseOpenLyricsLines,
    type ParsedLrc
} from "../lyrics/lyricsParser.js";
import { MetadataCleaner } from "../lyrics/metadataCleaner.js";
import { MediaBridgeService, type MacArtworkUpdate, type MediaEvent } from "../media/mediaBridge.js";
import {
    OpenLyricsClient,
    type OpenLyricsLine,
    type OpenLyricsSnapshot
} from "../media/openLyricsClient.js";
import { PlaybackClock } from "../media/playbackClock.js";
import { parseImageDimensions } from "../render/imageDimensions.js";
import { Plugins, log } from "../sdk/plugin.js";

const SEARCH_COOLDOWN_MS = 5000;
const OFFSET_TOAST_DURATION_MS = 900;

export type DisplayFrame =
    | { kind: "blank" }
    | { kind: "toast"; line1: string; line2: string }
    | { kind: "status"; line1: string; line2: string }
    | { kind: "lyrics"; current: string; next: string };

export interface ActiveArtwork {
    id: string;
    data: Buffer;
    mimeType: string;
    width: number;
    height: number;
    source: "openlyrics" | "smtc";
}

function computeOpenLyricsLyricsKey(snap: OpenLyricsSnapshot): string {
    const firstLineTs = snap.lyrics?.lines?.[0]?.time_seconds ?? "";
    const len = snap.lyrics?.lines?.length ?? 0;
    const plainLen = snap.lyrics?.plain_text?.length ?? 0;
    return `${snap.track_id ?? ""}:${snap.lyrics?.status ?? ""}:${snap.lyrics?.reason ?? ""}:${snap.display?.furigana_enabled ? 1 : 0}:${len}:${firstLineTs}:${plainLen}`;
}

function computeOpenLyricsArtworkKey(snap: OpenLyricsSnapshot): string {
    if (!snap.artwork) return `${snap.track_id ?? ""}:legacy`;
    return `${snap.track_id ?? ""}:${snap.artwork.available ? 1 : 0}:${snap.artwork.revision}:${snap.artwork.hash ?? ""}`;
}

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
    private readonly artworkConsumers = new Set<string>();
    private readonly mediaBridge: MediaBridgeService;
    private readonly clock: PlaybackClock;
    private readonly cache: LyricsCache;
    private readonly searchEngine: HybridSearchEngine;
    private readonly openLyrics: OpenLyricsClient;
    private readonly getLanguage: () => string;

    private pluginDir = "";
    private globalSettings: GlobalSettings = normalizeGlobalSettings();
    private lastSmtcEvent: MediaEvent | null = null;
    private lastSmtcTrackKey = "";
    private lastSmtcArtwork: ActiveArtwork | null = null;
    private activeProvider: "smtc" | "openlyrics" | "none" = "none";
    private openLyricsTrackKey = "";
    private openLyricsArtworkKey = "";
    private currentArtwork: ActiveArtwork | null = null;
    private artworkGeneration = 0;

    private currentTrack: ActiveTrack | null = null;
    private parsedLrc: ParsedLrc | null = null;
    private lastRawLrc: string | null = null;
    private lastOpenLyricsLines: OpenLyricsLine[] | null = null;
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
        searchEngine = new HybridSearchEngine(),
        openLyrics = new OpenLyricsClient(),
        getLanguage: () => string = () => Plugins.language
    ) {
        super();
        this.mediaBridge = mediaBridge;
        this.clock = clock;
        this.cache = cache;
        this.searchEngine = searchEngine;
        this.openLyrics = openLyrics;
        this.getLanguage = getLanguage;
        this.cache.init();

        this.mediaBridge.on("update", (event: MediaEvent) => {
            this.lastSmtcEvent = event;
            const trackName = event.title || event.album || event.artist;
            const smtcTrackKey = trackName
                ? `${event.title}\0${event.artist}\0${event.album}\0${event.bundleIdentifier}`
                : "";
            if (smtcTrackKey !== this.lastSmtcTrackKey) {
                this.lastSmtcTrackKey = smtcTrackKey;
                this.lastSmtcArtwork = null;
            }
            if (event.artwork) {
                const dims = parseImageDimensions(event.artwork.data);
                this.lastSmtcArtwork = {
                    id: event.artwork.id,
                    data: event.artwork.data,
                    mimeType: event.artwork.mimeType,
                    width: dims?.width ?? 0,
                    height: dims?.height ?? 0,
                    source: "smtc"
                };
            } else if (event.artwork === null) {
                this.lastSmtcArtwork = null;
            }
            this.recomputeActiveSource();
        });

        this.mediaBridge.on("artwork", (update: MacArtworkUpdate) => {
            if (!update.trackKey || update.trackKey !== this.lastSmtcTrackKey) {
                return;
            }
            if (update.artwork) {
                const dims = parseImageDimensions(update.artwork.data);
                this.lastSmtcArtwork = {
                    id: update.artwork.id,
                    data: update.artwork.data,
                    mimeType: update.artwork.mimeType,
                    width: dims?.width ?? 0,
                    height: dims?.height ?? 0,
                    source: "smtc"
                };
            } else {
                this.lastSmtcArtwork = null;
            }
            if (this.activeProvider === "smtc" && this.artworkConsumers.size > 0) {
                if (this.setCurrentArtwork(this.lastSmtcArtwork)) {
                    this.emitChange();
                }
            }
        });

        this.openLyrics.on("snapshot", () => {
            this.recomputeActiveSource();
        });

        this.openLyrics.on("playback", () => {
            this.recomputeActiveSource();
        });

        this.openLyrics.on("status", () => {
            this.recomputeActiveSource();
            this.emitChange();
        });
    }

    public addConsumer(context: string, pluginDir: string, options?: { artwork?: boolean }): void {
        this.pluginDir = pluginDir;
        const prevArtworkCount = this.artworkConsumers.size;
        this.consumers.add(context);
        if (options?.artwork) {
            this.artworkConsumers.add(context);
        }
        const hasArtwork = this.artworkConsumers.size > 0;
        this.mediaBridge.setArtworkEnabled?.(hasArtwork);
        this.mediaBridge.start(pluginDir);
        this.syncOpenLyricsLifecycle();
        this.recomputeActiveSource();
        if (prevArtworkCount === 0 && hasArtwork && this.activeProvider === "openlyrics") {
            void this.syncOpenLyricsArtwork(this.openLyrics.getSnapshot(), true);
        }
    }

    public removeConsumer(context: string): void {
        this.consumers.delete(context);
        this.artworkConsumers.delete(context);
        const hasArtwork = this.artworkConsumers.size > 0;
        this.mediaBridge.setArtworkEnabled?.(hasArtwork);
        if (!hasArtwork) {
            this.artworkGeneration++;
            this.openLyricsArtworkKey = "";
            this.setCurrentArtwork(null);
        }
        if (this.consumers.size === 0) {
            this.clearCooldownTimer();
            this.mediaBridge.stop();
            this.openLyrics.stop();
        }
    }

    public applyGlobalSettings(nextRaw: Partial<GlobalSettings> | null | undefined): void {
        const prev = this.globalSettings;
        const next = normalizeGlobalSettings(nextRaw);
        this.globalSettings = next;

        const priorityChanged =
            prev.sourcePriority.join(",") !== next.sourcePriority.join(",") ||
            JSON.stringify(prev.enabledSources) !== JSON.stringify(next.enabledSources);
        const variantChanged = prev.variantPreference !== next.variantPreference;

        this.syncOpenLyricsLifecycle();

        if (variantChanged) {
            this.reparseLoadedLyrics();
        }

        if (priorityChanged && this.currentTrack && !this.isInstrumental && this.bindingMethod !== "manual_binding") {
            this.selectionGeneration++;
            this.lastSearchTimeMs = 0;
            const startedResolve = this.recomputeActiveSource();
            if (!startedResolve && this.currentTrack) {
                void this.resolveTrackLyrics(true);
            }
            return;
        }

        this.recomputeActiveSource();
        if (variantChanged) {
            this.emitChange();
        }
    }

    public getGlobalSettings(): GlobalSettings {
        return normalizeGlobalSettings(this.globalSettings);
    }

    public setIgnoredApps(apps: string[]): void {
        this.applyGlobalSettings({
            ...this.globalSettings,
            ignoredApps: apps
        });
    }

    public getIgnoredApps(): string[] {
        return [...this.globalSettings.ignoredApps];
    }

    private syncOpenLyricsLifecycle(): void {
        const shouldConnect =
            this.consumers.size > 0 &&
            this.globalSettings.enabledSources.openlyrics &&
            Boolean(this.globalSettings.openLyrics.token.trim());

        if (shouldConnect) {
            this.openLyrics.start(this.globalSettings.openLyrics.baseUrl, this.globalSettings.openLyrics.token);
        } else {
            this.openLyrics.stop();
        }
    }

    private reparseLoadedLyrics(): void {
        const pref = this.globalSettings.variantPreference;
        const lang = this.getLanguage();
        if (this.lastOpenLyricsLines) {
            this.parsedLrc = parseOpenLyricsLines(this.lastOpenLyricsLines, pref, lang);
        } else if (this.lastRawLrc) {
            this.parsedLrc = parseLrc(this.lastRawLrc, pref, lang);
        }
    }

    private isAppIgnored(bundleIdentifier: string): boolean {
        if (!bundleIdentifier || this.globalSettings.ignoredApps.length === 0) return false;
        const lower = bundleIdentifier.toLowerCase();
        return this.globalSettings.ignoredApps.some((pattern) => {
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

    private setCurrentArtwork(next: ActiveArtwork | null): boolean {
        const prev = this.currentArtwork;
        if (
            prev?.id === next?.id &&
            prev?.source === next?.source &&
            (prev === null) === (next === null)
        ) {
            return false;
        }
        this.currentArtwork = next;
        this.emitArtworkChange();
        return true;
    }

    private resetTrackState(): void {
        this.selectionGeneration++;
        this.artworkGeneration++;
        this.openLyricsArtworkKey = "";
        this.parsedLrc = null;
        this.lastRawLrc = null;
        this.lastOpenLyricsLines = null;
        this.candidates = [];
        this.activeSource = null;
        this.activeSongmid = null;
        this.bindingMethod = "none";
        this.isInstrumental = false;
        this.isSearching = false;
        this.offsetMs = 0;
        this.offsetToastUntilPerfMs = 0;
        this.setCurrentArtwork(null);
        this.clearCooldownTimer();
    }

    private recomputeActiveSource(): boolean {
        const olEnabled = this.globalSettings.enabledSources.openlyrics;
        const olSnap = olEnabled ? this.openLyrics.getSnapshot() : null;
        const olEligible = Boolean(
            olEnabled &&
            olSnap?.track &&
            (olSnap.playback.state === "playing" || olSnap.playback.state === "paused")
        );

        const smtcEv = this.lastSmtcEvent;
        const smtcSearchName = smtcEv ? (smtcEv.title || smtcEv.album) : "";
        const smtcEligible = Boolean(
            smtcEv &&
            (smtcSearchName || smtcEv.artist) &&
            !this.isAppIgnored(smtcEv.bundleIdentifier)
        );
        const smtcPlayingOther = Boolean(
            smtcEligible &&
            smtcEv?.playing &&
            !smtcEv.bundleIdentifier.toLowerCase().includes("foobar2000")
        );

        let nextProvider: "smtc" | "openlyrics" | "none" = "none";
        if (olEligible && (olSnap!.playback.state === "playing" || !smtcPlayingOther)) {
            nextProvider = "openlyrics";
        } else if (smtcEligible) {
            nextProvider = "smtc";
        }

        if (nextProvider === "none") {
            const wasActive = this.hasMedia || this.activeProvider !== "none";
            this.activeProvider = "none";
            this.openLyricsTrackKey = "";
            this.hasMedia = false;
            this.playing = false;
            this.currentTrack = null;
            this.resetTrackState();
            this.clock.reset();
            if (wasActive) {
                this.emitChange();
            }
            return false;
        }

        if (nextProvider === "openlyrics") {
            const snap = olSnap!;
            const track = snap.track!;
            const searchName = track.title || track.album;
            const durationSec = typeof track.duration_seconds === "number" && Number.isFinite(track.duration_seconds)
                ? track.duration_seconds
                : 0;
            const nextPlaying = snap.playback.state === "playing";
            const trackChanged =
                this.activeProvider !== "openlyrics" ||
                !this.currentTrack ||
                this.currentTrack.name !== searchName ||
                this.currentTrack.author !== (track.artist || "") ||
                Math.abs(this.currentTrack.durationSec - durationSec) > 1.5;

            const nextOlKey = computeOpenLyricsLyricsKey(snap);
            const revisionChanged = nextOlKey !== this.openLyricsTrackKey;
            const nextArtKey = computeOpenLyricsArtworkKey(snap);
            const artKeyChanged = nextArtKey !== this.openLyricsArtworkKey;

            if (trackChanged) {
                this.currentTrack = {
                    name: searchName,
                    title: track.title || "",
                    author: track.artist || "",
                    album: track.album || "",
                    durationSec,
                    bundleIdentifier: "foobar2000 (OpenLyrics)"
                };
                this.resetTrackState();
                log.info(`Track changed (OpenLyrics): "${searchName}" by "${track.artist}" (${Math.floor(durationSec)}s)`);
            }

            const uiChanged =
                trackChanged ||
                revisionChanged ||
                this.playing !== nextPlaying ||
                !this.hasMedia ||
                this.activeProvider !== "openlyrics";

            this.activeProvider = "openlyrics";
            this.openLyricsTrackKey = nextOlKey;
            this.openLyricsArtworkKey = nextArtKey;
            this.hasMedia = true;
            this.playing = nextPlaying;

            let startedResolve = false;
            if (trackChanged) {
                startedResolve = true;
                void this.resolveTrackLyrics(false);
            } else if (revisionChanged) {
                if (this.bindingMethod !== "manual_binding" || this.activeSource === "openlyrics") {
                    this.selectionGeneration++;
                    startedResolve = true;
                    void this.resolveTrackLyrics(false, true);
                }
            }

            if (this.artworkConsumers.size > 0 && (trackChanged || artKeyChanged || uiChanged)) {
                void this.syncOpenLyricsArtwork(snap, trackChanged);
            }

            if (uiChanged) {
                this.emitChange();
            }
            return startedResolve;
        }

        // nextProvider === "smtc"
        const event = smtcEv!;
        this.clock.update({
            positionMs: event.positionMs,
            durationMs: event.durationMs,
            playing: event.playing,
            playbackRate: event.playbackRate,
            sampledAtUnixMs: event.sampledAtUnixMs
        });

        const searchName = event.title || event.album;
        const durationSec = event.durationMs / 1000;
        const trackChanged =
            this.activeProvider !== "smtc" ||
            !this.currentTrack ||
            this.currentTrack.name !== searchName ||
            this.currentTrack.author !== event.artist ||
            Math.abs(this.currentTrack.durationSec - durationSec) > 1.5;

        this.activeProvider = "smtc";
        this.openLyricsTrackKey = "";
        this.openLyricsArtworkKey = "";
        this.hasMedia = true;
        this.playing = event.playing;

        let startedResolve = false;
        if (trackChanged) {
            this.currentTrack = {
                name: searchName,
                title: event.title,
                author: event.artist,
                album: event.album,
                durationSec,
                bundleIdentifier: event.bundleIdentifier
            };
            this.resetTrackState();
            log.info(`Track changed: "${searchName}" by "${event.artist}" (${Math.floor(durationSec)}s, ${event.bundleIdentifier})`);
            startedResolve = true;
            void this.resolveTrackLyrics(false);
        }

        const artChanged = this.artworkConsumers.size > 0
            ? this.setCurrentArtwork(this.lastSmtcArtwork)
            : false;

        const uiChanged =
            trackChanged ||
            artChanged ||
            this.playing !== event.playing ||
            !this.hasMedia ||
            this.currentTrack?.bundleIdentifier !== event.bundleIdentifier;

        if (uiChanged) {
            this.emitChange();
        }
        return startedResolve;
    }

    private async syncOpenLyricsArtwork(snap: OpenLyricsSnapshot | null, force: boolean): Promise<void> {
        if (this.artworkConsumers.size === 0 || this.activeProvider !== "openlyrics") return;
        if (!snap?.track || snap.playback.state === "stopped") {
            if (this.setCurrentArtwork(null)) {
                this.emitChange();
            }
            return;
        }

        // Fallback if talking to an older OpenLyrics component without /v1/album-art.
        if (snap.artwork === undefined) {
            const smtcFoo = this.lastSmtcEvent?.bundleIdentifier.toLowerCase().includes("foobar2000")
                ? this.lastSmtcArtwork
                : null;
            if (this.setCurrentArtwork(smtcFoo)) {
                this.emitChange();
            }
            return;
        }

        if (!snap.artwork || !snap.artwork.available) {
            if (this.setCurrentArtwork(null)) {
                this.emitChange();
            }
            return;
        }

        const hash = snap.artwork.hash || `${snap.track_id ?? ""}:${snap.artwork.revision}`;
        if (!force && this.currentArtwork?.source === "openlyrics" && this.currentArtwork.id === hash) {
            return;
        }

        const gen = ++this.artworkGeneration;
        const expectedTrackId = snap.track_id ?? "";
        const fetched = typeof this.openLyrics.fetchArtwork === "function"
            ? await this.openLyrics.fetchArtwork(256)
            : null;
        if (
            gen !== this.artworkGeneration ||
            this.activeProvider !== "openlyrics" ||
            this.artworkConsumers.size === 0 ||
            (this.openLyrics.getSnapshot()?.track_id ?? "") !== expectedTrackId
        ) {
            return;
        }

        if (fetched) {
            const artChanged = this.setCurrentArtwork({
                id: fetched.hash || hash,
                data: fetched.data,
                mimeType: fetched.mimeType,
                width: fetched.width,
                height: fetched.height,
                source: "openlyrics"
            });
            if (artChanged) {
                this.emitChange();
            }
        } else if (!this.openLyrics.getSnapshot()?.artwork?.available) {
            if (this.setCurrentArtwork(null)) {
                this.emitChange();
            }
        }
    }

    public async refreshArtwork(): Promise<void> {
        if (this.artworkConsumers.size === 0 || !this.hasMedia) return;
        if (this.activeProvider === "openlyrics") {
            this.openLyricsArtworkKey = "";
            await this.syncOpenLyricsArtwork(this.openLyrics.getSnapshot(), true);
        } else if (this.activeProvider === "smtc") {
            this.mediaBridge.refreshArtwork?.();
        }
    }

    public getArtworkState(): { hasMedia: boolean; playing: boolean; artwork: ActiveArtwork | null } {
        return {
            hasMedia: this.hasMedia,
            playing: this.playing,
            artwork: this.currentArtwork
        };
    }

    private async resolveTrackLyrics(forceRefresh: boolean, openLyricsRevisionRefresh = false): Promise<void> {
        const track = this.currentTrack;
        if (!track) return;

        const identity: TrackIdentity = { title: track.name, artist: track.author };
        const generation = this.selectionGeneration;
        const record = this.cache.getTrackRecord(identity);
        const pref = this.globalSettings.variantPreference;
        const lang = this.getLanguage();

        if (record?.offsetMs !== undefined) {
            this.offsetMs = record.offsetMs;
        }

        const autoInstrumental = MetadataCleaner.isInstrumental(track.name) || MetadataCleaner.isInstrumental(track.title);
        if (record?.instrumental === true || (record?.instrumental === undefined && autoInstrumental)) {
            this.isInstrumental = true;
            this.bindingMethod = "instrumental";
            this.parsedLrc = null;
            this.lastRawLrc = null;
            this.lastOpenLyricsLines = null;
            this.emitChange();
            return;
        }

        if (!forceRefresh && record?.manualBinding) {
            const mb = record.manualBinding;
            this.bindingMethod = "manual_binding";
            this.activeSource = mb.source;
            this.activeSongmid = mb.songmid;
            if (mb.source === "openlyrics") {
                if (this.activeProvider === "openlyrics" && this.applyOpenLyricsSnapshot(this.openLyrics.getSnapshot(), record, true) === "matched") {
                    return;
                }
            } else if (record.lyrics && record.songmid === mb.songmid && record.source === mb.source && isValidTimedLyric(record.lyrics)) {
                this.parsedLrc = parseLrc(record.lyrics, pref, lang);
                this.lastRawLrc = record.lyrics;
                this.lastOpenLyricsLines = null;
                this.emitChange();
                return;
            } else {
                const fetched = await this.searchEngine.getLyric(mb.source, mb.songmid);
                if (generation !== this.selectionGeneration) return;
                if (fetched && isValidTimedLyric(fetched.lyrics)) {
                    this.parsedLrc = parseLrc(fetched.lyrics, pref, lang);
                    this.lastRawLrc = fetched.lyrics;
                    this.lastOpenLyricsLines = null;
                    this.cache.saveLyrics(identity, fetched.lyrics, mb.source, mb.songmid);
                    this.emitChange();
                    return;
                }
            }
        }

        const enabledOnline = this.globalSettings.sourcePriority.filter(
            (s): s is OnlineLyricSource => s !== "openlyrics" && this.globalSettings.enabledSources[s]
        );

        if (this.activeProvider === "openlyrics") {
            const olIndex = this.globalSettings.sourcePriority.indexOf("openlyrics");
            const onlineBeforeOl = enabledOnline.filter(
                (s) => this.globalSettings.sourcePriority.indexOf(s) < olIndex
            );
            const onlineAfterOl = enabledOnline.filter(
                (s) => this.globalSettings.sourcePriority.indexOf(s) > olIndex
            );

            if (onlineBeforeOl.length > 0) {
                const matchedBefore = await this.resolveOnlineLyrics(
                    track,
                    identity,
                    record,
                    onlineBeforeOl,
                    generation,
                    forceRefresh,
                    false
                );
                if (generation !== this.selectionGeneration) return;
                if (matchedBefore) return;
            }

            const olOutcome = this.applyOpenLyricsSnapshot(this.openLyrics.getSnapshot(), record);
            if (olOutcome === "matched" || olOutcome === "waiting") {
                return;
            }

            if (onlineAfterOl.length > 0) {
                await this.resolveOnlineLyrics(
                    track,
                    identity,
                    record,
                    onlineAfterOl,
                    generation,
                    forceRefresh || openLyricsRevisionRefresh,
                    true
                );
            } else {
                this.parsedLrc = null;
                this.lastRawLrc = null;
                this.lastOpenLyricsLines = null;
                this.activeSource = null;
                this.activeSongmid = null;
                this.bindingMethod = "none";
                this.isSearching = false;
                this.emitChange();
            }
            return;
        }

        // Active provider is SMTC: resolve from enabled online sources in priority order
        await this.resolveOnlineLyrics(track, identity, record, enabledOnline, generation, forceRefresh, true);
    }

    private buildOpenLyricsCandidate(snap: OpenLyricsSnapshot): LyricCandidate {
        return {
            songmid: snap.track_id ?? "openlyrics",
            songname: snap.track?.title || this.currentTrack?.title || this.currentTrack?.name || "OpenLyrics",
            singer: snap.track?.artist ? [snap.track.artist] : (this.currentTrack?.author ? [this.currentTrack.author] : []),
            duration: typeof snap.track?.duration_seconds === "number" ? snap.track.duration_seconds : (this.currentTrack?.durationSec ?? 0),
            cover: null,
            source: "openlyrics",
            score: 1000
        };
    }

    private applyOpenLyricsSnapshot(
        snap: OpenLyricsSnapshot | null,
        record: ReturnType<LyricsCache["getTrackRecord"]>,
        preserveManualBinding = false
    ): "matched" | "waiting" | "fallback" {
        if (!snap?.lyrics) return "fallback";
        const lyrics = snap.lyrics;

        if (lyrics.status === "searching" || lyrics.status === "waiting_metadata") {
            this.isSearching = true;
            this.emitChange();
            return "waiting";
        }

        if (lyrics.status === "skipped" && lyrics.reason === "instrumental" && record?.instrumental !== false) {
            this.isInstrumental = true;
            this.bindingMethod = "instrumental";
            this.parsedLrc = null;
            this.lastRawLrc = null;
            this.lastOpenLyricsLines = null;
            this.isSearching = false;
            this.emitChange();
            return "matched";
        }

        if (lyrics.status === "ready" && lyrics.timed && Array.isArray(lyrics.lines)) {
            const parsed = parseOpenLyricsLines(
                lyrics.lines,
                this.globalSettings.variantPreference,
                this.getLanguage()
            );
            if (parsed.lines.length >= 1) {
                const olCandidate = this.buildOpenLyricsCandidate(snap);
                this.candidates = [
                    olCandidate,
                    ...this.candidates.filter((c) => c.source !== "openlyrics")
                ];
                this.parsedLrc = parsed;
                this.lastOpenLyricsLines = lyrics.lines;
                this.lastRawLrc = null;
                this.activeSource = "openlyrics";
                this.activeSongmid = olCandidate.songmid;
                this.bindingMethod = preserveManualBinding ? "manual_binding" : "auto";
                this.isInstrumental = false;
                this.isSearching = false;
                this.emitChange();
                return "matched";
            }
        }

        this.isSearching = false;
        return "fallback";
    }

    private async resolveOnlineLyrics(
        track: ActiveTrack,
        identity: TrackIdentity,
        record: ReturnType<LyricsCache["getTrackRecord"]>,
        sources: OnlineLyricSource[],
        generation: number,
        forceRefresh: boolean,
        allowNegativeCacheWrite: boolean
    ): Promise<boolean> {
        if (sources.length === 0) return false;
        const pref = this.globalSettings.variantPreference;
        const lang = this.getLanguage();

        if (
            !forceRefresh &&
            record?.lyrics &&
            record.source &&
            record.source !== "openlyrics" &&
            sources.includes(record.source) &&
            isValidTimedLyric(record.lyrics)
        ) {
            this.parsedLrc = parseLrc(record.lyrics, pref, lang);
            this.lastRawLrc = record.lyrics;
            this.lastOpenLyricsLines = null;
            this.activeSource = record.source;
            this.activeSongmid = record.songmid ?? null;
            this.bindingMethod = "auto";
            this.isSearching = false;
            this.emitChange();
            return true;
        }

        if (!forceRefresh && this.cache.isNegativeCacheFresh(record)) {
            this.parsedLrc = null;
            this.lastRawLrc = null;
            this.lastOpenLyricsLines = null;
            this.bindingMethod = "none";
            this.emitChange();
            return false;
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
            return false;
        }

        this.isSearching = true;
        this.lastSearchTimeMs = now;
        this.emitChange();

        try {
            const results = await this.searchEngine.search(
                track.author,
                track.name,
                track.album,
                track.durationSec,
                sources
            );
            if (generation !== this.selectionGeneration) return false;

            this.candidates = results ?? [];
            if (this.candidates.length === 0) {
                if (allowNegativeCacheWrite) {
                    this.cache.saveLyrics(identity, null);
                }
                this.bindingMethod = "none";
                return false;
            }

            const maxAttempts = Math.min(this.candidates.length, 3);
            for (let i = 0; i < maxAttempts; i++) {
                const candidate = this.candidates[i]!;
                let rawLyrics: string | null;
                if (candidate.source === "lrclib" && candidate.syncedLyrics) {
                    rawLyrics = candidate.syncedLyrics;
                } else {
                    const fetched = await this.searchEngine.getLyric(candidate.source, candidate.songmid);
                    if (generation !== this.selectionGeneration) return false;
                    rawLyrics = fetched?.lyrics ?? null;
                }

                if (rawLyrics && isValidTimedLyric(rawLyrics)) {
                    this.parsedLrc = parseLrc(rawLyrics, pref, lang);
                    this.lastRawLrc = rawLyrics;
                    this.lastOpenLyricsLines = null;
                    this.activeSource = candidate.source;
                    this.activeSongmid = candidate.songmid;
                    this.bindingMethod = "auto";
                    this.cache.saveLyrics(identity, rawLyrics, candidate.source, candidate.songmid);
                    log.info(`Loaded synced lyrics from ${candidate.source} (${candidate.songmid}, ${this.parsedLrc.lines.length} timed entries)`);
                    return true;
                }
            }

            if (allowNegativeCacheWrite) {
                this.cache.saveLyrics(identity, null);
            }
            this.bindingMethod = "none";
            return false;
        } catch (err) {
            log.error("Lyrics search failed:", err);
            return false;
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

        if (source === "openlyrics") {
            const record = this.cache.getTrackRecord(identity);
            const outcome = this.applyOpenLyricsSnapshot(this.openLyrics.getSnapshot(), record, remember);
            if (outcome !== "matched") {
                log.warn("OpenLyrics candidate is not currently ready; keeping current lyrics.");
                return;
            }
            if (remember) {
                this.cache.setManualBinding(identity, {
                    source: "openlyrics",
                    songmid: "openlyrics",
                    songname: identity.title,
                    singer: [identity.artist]
                });
                this.bindingMethod = "manual_binding";
                this.emitChange();
            }
            return;
        }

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

        this.parsedLrc = parseLrc(rawLyrics, this.globalSettings.variantPreference, this.getLanguage());
        this.lastRawLrc = rawLyrics;
        this.lastOpenLyricsLines = null;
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

        if (this.activeProvider === "openlyrics" && this.activeSource === "openlyrics") {
            const track = this.currentTrack;
            const generation = this.selectionGeneration;
            const enabledOnline = this.globalSettings.sourcePriority.filter(
                (s): s is OnlineLyricSource => s !== "openlyrics" && this.globalSettings.enabledSources[s]
            );
            if (track && enabledOnline.length > 0) {
                try {
                    const online = await this.searchEngine.search(
                        track.author,
                        track.name,
                        track.album,
                        track.durationSec,
                        enabledOnline
                    );
                    if (generation === this.selectionGeneration && online && online.length > 0) {
                        const olExisting = this.candidates.filter((c) => c.source === "openlyrics");
                        this.candidates = [...olExisting, ...online];
                        this.emitChange();
                    }
                } catch (err) {
                    log.error("Supplementary online search failed:", err);
                }
            }
        }
    }

    public async cycleToNextCandidate(): Promise<void> {
        const hasOnline = this.candidates.some((c) => c.source !== "openlyrics");
        if (this.candidates.length === 0 || (this.activeProvider === "openlyrics" && !hasOnline)) {
            await this.refreshCandidates();
            if (this.candidates.length <= 1) return;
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
            this.lastRawLrc = null;
            this.lastOpenLyricsLines = null;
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

        const olStatus = this.openLyrics.getStatus();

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
            ignoredApps: [...this.globalSettings.ignoredApps],
            sourcePriority: [...this.globalSettings.sourcePriority],
            enabledSources: { ...this.globalSettings.enabledSources },
            variantPreference: this.globalSettings.variantPreference,
            openLyricsBaseUrl: this.globalSettings.openLyrics.baseUrl,
            openLyricsHasToken: Boolean(this.globalSettings.openLyrics.token.trim()),
            openLyricsStatus: olStatus.status,
            openLyricsError: olStatus.error,
            artworkAvailable: Boolean(this.currentArtwork),
            artworkWidth: this.currentArtwork?.width ?? 0,
            artworkHeight: this.currentArtwork?.height ?? 0,
            artworkSource: this.currentArtwork?.source ?? null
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

    public getDisplayFrame(
        showFirstLinePreview: boolean,
        translate: (key: string) => string,
        showWhenPaused = false
    ): DisplayFrame {
        if (!this.hasMedia || (!this.playing && !showWhenPaused)) {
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
            const timeMs = this.activeProvider === "openlyrics"
                ? this.openLyrics.getPositionMs(this.offsetMs)
                : this.clock.getPositionMs(this.offsetMs);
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

    private emitArtworkChange(): void {
        this.emit("artworkChange");
    }

    public getPluginDir(): string {
        return this.pluginDir;
    }
}
