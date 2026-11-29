export type ControllerType = "Keypad" | "Card" | "Knob" | "Information" | "SecondaryScreen";

export type DisplayMode = "double" | "fade" | "scroll" | "single";

export type ColorMode = "center" | "split";

export type PressAction = "cycleMode" | "nextCandidate" | "resetOffset" | "toggleInstrumental";

export type LyricSource = "lrclib" | "netease" | "qqmusic";

export type BindingMethod = "auto" | "manual_binding" | "instrumental" | "none";

export interface LyricsActionSettings {
    color: string;
    colorMode: ColorMode;
    mode: DisplayMode;
    fontFamily: string;
    pressAction: PressAction;
    showFirstLinePreview: boolean;
    touchbarWidth?: number;
    touchbarHeight?: number;
}

export interface KnobActionSettings {
    stepMs: number;
    pressAction: PressAction;
}

export interface GlobalSettings {
    ignoredApps: string[];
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
    | { type: "setIgnoredApps"; ignoredApps: string[] };

export type PluginToPiMessage =
    | { type: "fonts"; fonts: string[] }
    | { type: "state"; state: TrackStatusPayload };

export const DEFAULT_LYRICS_SETTINGS: LyricsActionSettings = {
    color: "#ffffff",
    colorMode: "center",
    mode: "double",
    fontFamily: "Arial",
    pressAction: "cycleMode",
    showFirstLinePreview: true
};

export const DEFAULT_KNOB_SETTINGS: KnobActionSettings = {
    stepMs: 100,
    pressAction: "cycleMode"
};

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
    ignoredApps: []
};
