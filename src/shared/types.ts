export type ControllerType = "Keypad" | "Card" | "Knob" | "Information" | "SecondaryScreen";

export type DisplayMode = "double" | "fade" | "scroll" | "single";

export type ColorMode = "center" | "split";

export type PressAction = "cycleMode" | "nextCandidate" | "resetOffset" | "toggleInstrumental";

export type ArtworkStyle = "cover-rounded" | "cover-square" | "cover-circle" | "contain";

export type ArtworkPausedBehavior = "dim" | "show" | "hide";

export type ArtworkPressAction = "refreshArtwork" | "none" | "cycleMode" | "toggleInstrumental";

export type OnlineLyricSource = "lrclib" | "netease" | "qqmusic";

export type LyricSource = "openlyrics" | OnlineLyricSource;

export const ALL_LYRIC_SOURCES: readonly LyricSource[] = ["openlyrics", "lrclib", "netease", "qqmusic"];

export const ONLINE_LYRIC_SOURCES: readonly OnlineLyricSource[] = ["lrclib", "netease", "qqmusic"];

export type LyricVariantPreference = "original" | "secondary" | "locale";

export type OpenLyricsConnectionState = "disabled" | "connecting" | "connected" | "unauthorized" | "error";

export type BindingMethod = "auto" | "manual_binding" | "instrumental" | "none";

export interface OpenLyricsSettings {
    baseUrl: string;
    token: string;
}

export interface LyricsActionSettings {
    color: string;
    colorMode: ColorMode;
    mode: DisplayMode;
    fontFamily: string;
    pressAction: PressAction;
    showFirstLinePreview: boolean;
    showWhenPaused: boolean;
    touchbarWidth?: number;
    touchbarHeight?: number;
}

export interface KnobActionSettings {
    stepMs: number;
    pressAction: PressAction;
}

export interface ArtworkActionSettings {
    artworkStyle: ArtworkStyle;
    rotateArtwork: boolean;
    artworkOpacity: number;
    pausedBehavior: ArtworkPausedBehavior;
    pausedOpacity: number;
    showIdlePlaceholder: boolean;
    pressAction: ArtworkPressAction;
}

export interface GlobalSettings {
    ignoredApps: string[];
    sourcePriority: LyricSource[];
    enabledSources: Record<LyricSource, boolean>;
    openLyrics: OpenLyricsSettings;
    variantPreference: LyricVariantPreference;
}

export interface LyricCandidateSummary {
    songmid: string;
    songname: string;
    singer: string[];
    duration: number;
    source: LyricSource;
    score: number;
}

export interface TrackStatusPayload {
    hasMedia: boolean;
    title: string;
    artist: string;
    album: string;
    bundleIdentifier: string;
    playing: boolean;
    offsetMs: number;
    bindingMethod: BindingMethod;
    activeSource: LyricSource | null;
    activeSongmid: string | null;
    isInstrumental: boolean;
    isSearching: boolean;
    candidates: LyricCandidateSummary[];
    ignoredApps: string[];
    sourcePriority: LyricSource[];
    enabledSources: Record<LyricSource, boolean>;
    variantPreference: LyricVariantPreference;
    openLyricsBaseUrl: string;
    openLyricsHasToken: boolean;
    openLyricsStatus: OpenLyricsConnectionState;
    openLyricsError: string;
    artworkAvailable: boolean;
    artworkWidth: number;
    artworkHeight: number;
    artworkSource: "openlyrics" | "smtc" | null;
}

export type PiToPluginMessage =
    | { type: "requestState" }
    | { type: "selectCandidate"; source: LyricSource; songmid: string }
    | { type: "rememberCandidate"; source: LyricSource; songmid: string }
    | { type: "restoreAuto" }
    | { type: "refreshCandidates" }
    | { type: "setOffset"; offsetMs: number }
    | { type: "adjustOffset"; deltaMs: number }
    | { type: "setInstrumental"; instrumental: boolean }
    | { type: "setIgnoredApps"; ignoredApps: string[] }
    | { type: "setSourceConfig"; sourcePriority: LyricSource[]; enabledSources: Record<LyricSource, boolean> }
    | { type: "setVariantPreference"; variantPreference: LyricVariantPreference }
    | { type: "setOpenLyricsConfig"; baseUrl: string; token?: string; clearToken?: boolean; enabled?: boolean }
    | { type: "testOpenLyricsConnection"; baseUrl: string; token?: string }
    | { type: "refreshArtwork" };

export type PluginToPiMessage =
    | { type: "fonts"; fonts: string[] }
    | { type: "state"; state: TrackStatusPayload }
    | { type: "openLyricsTestResult"; ok: boolean; status: number; message: string };

export const DEFAULT_LYRICS_SETTINGS: LyricsActionSettings = {
    color: "#ffffff",
    colorMode: "center",
    mode: "double",
    fontFamily: "Arial",
    pressAction: "cycleMode",
    showFirstLinePreview: true,
    showWhenPaused: false
};

export const DEFAULT_KNOB_SETTINGS: KnobActionSettings = {
    stepMs: 100,
    pressAction: "cycleMode"
};

export const DEFAULT_ARTWORK_SETTINGS: ArtworkActionSettings = {
    artworkStyle: "cover-rounded",
    rotateArtwork: false,
    artworkOpacity: 100,
    pausedBehavior: "dim",
    pausedOpacity: 50,
    showIdlePlaceholder: true,
    pressAction: "refreshArtwork"
};

export const DEFAULT_OPENLYRICS_URL = "http://127.0.0.1:27636";

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
    ignoredApps: [],
    sourcePriority: ["openlyrics", "lrclib", "netease", "qqmusic"],
    enabledSources: {
        openlyrics: false,
        lrclib: true,
        netease: true,
        qqmusic: true
    },
    openLyrics: {
        baseUrl: DEFAULT_OPENLYRICS_URL,
        token: ""
    },
    variantPreference: "original"
};

function isLyricSource(value: unknown): value is LyricSource {
    return value === "openlyrics" || value === "lrclib" || value === "netease" || value === "qqmusic";
}

function isVariantPreference(value: unknown): value is LyricVariantPreference {
    return value === "original" || value === "secondary" || value === "locale";
}

export function normalizeGlobalSettings(raw?: Partial<GlobalSettings> | null): GlobalSettings {
    const ignoredApps = Array.isArray(raw?.ignoredApps)
        ? raw.ignoredApps.filter((a): a is string => typeof a === "string").map((a) => a.trim()).filter(Boolean)
        : [];

    const sourcePriority: LyricSource[] = [];
    if (Array.isArray(raw?.sourcePriority)) {
        for (const item of raw.sourcePriority) {
            if (isLyricSource(item) && !sourcePriority.includes(item)) {
                sourcePriority.push(item);
            }
        }
    }
    for (const fallback of ALL_LYRIC_SOURCES) {
        if (!sourcePriority.includes(fallback)) {
            sourcePriority.push(fallback);
        }
    }

    const rawEnabled = raw?.enabledSources;
    const enabledSources: Record<LyricSource, boolean> = {
        openlyrics: typeof rawEnabled?.openlyrics === "boolean"
            ? rawEnabled.openlyrics
            : DEFAULT_GLOBAL_SETTINGS.enabledSources.openlyrics,
        lrclib: typeof rawEnabled?.lrclib === "boolean"
            ? rawEnabled.lrclib
            : DEFAULT_GLOBAL_SETTINGS.enabledSources.lrclib,
        netease: typeof rawEnabled?.netease === "boolean"
            ? rawEnabled.netease
            : DEFAULT_GLOBAL_SETTINGS.enabledSources.netease,
        qqmusic: typeof rawEnabled?.qqmusic === "boolean"
            ? rawEnabled.qqmusic
            : DEFAULT_GLOBAL_SETTINGS.enabledSources.qqmusic
    };

    const rawBaseUrl = typeof raw?.openLyrics?.baseUrl === "string" ? raw.openLyrics.baseUrl.trim() : "";
    const baseUrl = (rawBaseUrl || DEFAULT_OPENLYRICS_URL).replace(/\/+$/, "");
    const token = typeof raw?.openLyrics?.token === "string" ? raw.openLyrics.token.trim() : "";

    const variantPreference: LyricVariantPreference = isVariantPreference(raw?.variantPreference)
        ? raw.variantPreference
        : DEFAULT_GLOBAL_SETTINGS.variantPreference;

    return {
        ignoredApps,
        sourcePriority,
        enabledSources,
        openLyrics: { baseUrl, token },
        variantPreference
    };
}
