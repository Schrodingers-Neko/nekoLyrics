import {
    ALL_LYRIC_SOURCES,
    type ColorMode,
    type DisplayMode,
    type LyricSource,
    type LyricVariantPreference,
    type LyricsActionSettings,
    type PluginToPiMessage,
    type PressAction,
    type TrackStatusPayload
} from "../shared/types.js";
import { SdpiClient } from "./sdpi.js";
import { bindSharedGlobalControls, type GlobalControlsController } from "./sharedGlobalControls.js";

const SOURCE_LABELS: Record<LyricSource, string> = {
    openlyrics: "OpenLyrics (foobar2000)",
    lrclib: "LRCLIB",
    netease: "NetEase",
    qqmusic: "QQ Music"
};

const trackTitleEl = document.getElementById("trackTitle") as HTMLElement;
const trackMetaEl = document.getElementById("trackMeta") as HTMLElement;
const matchBadgeEl = document.getElementById("matchBadge") as HTMLElement;
const candidateSelect = document.getElementById("candidateSelect") as HTMLSelectElement;
const rememberBtn = document.getElementById("rememberBtn") as HTMLButtonElement;
const restoreAutoBtn = document.getElementById("restoreAutoBtn") as HTMLButtonElement;
const refreshBtn = document.getElementById("refreshBtn") as HTMLButtonElement;
const singleHintEl = document.getElementById("singleHint") as HTMLElement;
const instrumentalToggle = document.getElementById("instrumentalToggle") as HTMLInputElement;

const displayModeSelect = document.getElementById("displayMode") as HTMLSelectElement;
const variantPreferenceSelect = document.getElementById("variantPreference") as HTMLSelectElement;
const colorModeSelect = document.getElementById("colorMode") as HTMLSelectElement;
const textColorField = document.getElementById("textColorField") as HTMLElement;
const textColorInput = document.getElementById("textColor") as HTMLInputElement;
const fontFamilySelect = document.getElementById("fontFamily") as HTMLSelectElement;
const firstLinePreviewInput = document.getElementById("firstLinePreview") as HTMLInputElement;
const showWhenPausedInput = document.getElementById("showWhenPaused") as HTMLInputElement;

const offsetMinusBtn = document.getElementById("offsetMinusBtn") as HTMLButtonElement;
const offsetPlusBtn = document.getElementById("offsetPlusBtn") as HTMLButtonElement;
const offsetResetBtn = document.getElementById("offsetResetBtn") as HTMLButtonElement;
const offsetInput = document.getElementById("offsetValue") as HTMLInputElement;
const pressActionSelect = document.getElementById("pressAction") as HTMLSelectElement;

const sourcePriorityList = document.getElementById("sourcePriorityList") as HTMLElement;

let availableFonts: string[] = [];
let latestState: TrackStatusPayload | null = null;
let sharedGlobalControls: GlobalControlsController | null = null;

function renderFonts(selectedFont: string): void {
    const fonts = availableFonts.length > 0 ? availableFonts : ["Arial"];
    fontFamilySelect.innerHTML = "";
    const hasSelected = fonts.includes(selectedFont);
    if (!hasSelected && selectedFont) {
        const opt = document.createElement("option");
        opt.value = selectedFont;
        opt.textContent = selectedFont;
        fontFamilySelect.appendChild(opt);
    }
    for (const font of fonts) {
        const opt = document.createElement("option");
        opt.value = font;
        opt.textContent = font;
        fontFamilySelect.appendChild(opt);
    }
    fontFamilySelect.value = selectedFont || "Arial";
}

function updateColorVisibility(colorMode: ColorMode): void {
    textColorField.classList.toggle("hidden", colorMode === "split");
}

function parseCandidateValue(value: string): { source: LyricSource; songmid: string } | null {
    const sep = value.indexOf(":");
    if (sep <= 0) return null;
    const source = value.slice(0, sep) as LyricSource;
    const songmid = value.slice(sep + 1);
    return songmid ? { source, songmid } : null;
}

function renderSourcePriority(
    priority: LyricSource[],
    enabled: Record<LyricSource, boolean>
): void {
    sourcePriorityList.innerHTML = "";
    const order = priority.length > 0 ? priority : [...ALL_LYRIC_SOURCES];

    order.forEach((source, index) => {
        const row = document.createElement("div");
        row.className = "source-row";

        const label = document.createElement("label");
        label.className = "checkbox-row source-label";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(enabled[source]);
        checkbox.addEventListener("change", () => {
            client.sendToPlugin({
                type: "setSourceConfig",
                sourcePriority: [...order],
                enabledSources: {
                    ...enabled,
                    [source]: checkbox.checked
                }
            });
        });

        const nameSpan = document.createElement("span");
        nameSpan.textContent = SOURCE_LABELS[source] ?? source;
        label.appendChild(checkbox);
        label.appendChild(nameSpan);

        const moveWrap = document.createElement("div");
        moveWrap.className = "source-move";

        const upBtn = document.createElement("button");
        upBtn.type = "button";
        upBtn.textContent = "↑";
        upBtn.disabled = index === 0;
        upBtn.addEventListener("click", () => {
            if (index === 0) return;
            const nextOrder = [...order];
            [nextOrder[index - 1], nextOrder[index]] = [nextOrder[index]!, nextOrder[index - 1]!];
            client.sendToPlugin({
                type: "setSourceConfig",
                sourcePriority: nextOrder,
                enabledSources: { ...enabled }
            });
        });

        const downBtn = document.createElement("button");
        downBtn.type = "button";
        downBtn.textContent = "↓";
        downBtn.disabled = index === order.length - 1;
        downBtn.addEventListener("click", () => {
            if (index === order.length - 1) return;
            const nextOrder = [...order];
            [nextOrder[index], nextOrder[index + 1]] = [nextOrder[index + 1]!, nextOrder[index]!];
            client.sendToPlugin({
                type: "setSourceConfig",
                sourcePriority: nextOrder,
                enabledSources: { ...enabled }
            });
        });

        moveWrap.appendChild(upBtn);
        moveWrap.appendChild(downBtn);
        row.appendChild(label);
        row.appendChild(moveWrap);
        sourcePriorityList.appendChild(row);
    });
}

function renderState(state: TrackStatusPayload): void {
    latestState = state;

    if (!state.hasMedia) {
        trackTitleEl.textContent = client.t("No media playing", "No media playing");
        trackMetaEl.textContent = "-";
    } else {
        trackTitleEl.textContent = state.title || "-";
        const metaParts = [state.artist, state.bundleIdentifier].filter(Boolean);
        trackMetaEl.textContent = metaParts.join(" · ") || "-";
    }

    matchBadgeEl.className = "badge";
    if (state.isInstrumental) {
        matchBadgeEl.classList.add("instrumental");
        matchBadgeEl.textContent = client.t("Instrumental", "Instrumental");
    } else if (state.bindingMethod === "manual_binding") {
        matchBadgeEl.classList.add("remembered");
        const src = state.activeSource ? ` · ${state.activeSource}` : "";
        matchBadgeEl.textContent = `${client.t("Remembered", "Remembered")}${src}`;
    } else if (state.isSearching) {
        matchBadgeEl.textContent = client.t("Searching...", "Searching...");
    } else if (state.activeSource) {
        matchBadgeEl.textContent = `${client.t("Auto match", "Auto match")} · ${state.activeSource}`;
    } else {
        matchBadgeEl.textContent = client.t("No lyrics available", "No lyrics available");
    }

    candidateSelect.innerHTML = "";
    if (state.candidates.length === 0) {
        const emptyOpt = document.createElement("option");
        emptyOpt.value = "";
        emptyOpt.textContent = client.t("No lyrics available", "No lyrics available");
        candidateSelect.appendChild(emptyOpt);
        candidateSelect.disabled = true;
    } else {
        candidateSelect.disabled = false;
        for (const c of state.candidates) {
            const opt = document.createElement("option");
            opt.value = `${c.source}:${c.songmid}`;
            const singer = c.singer.join("/");
            opt.textContent = `[${c.source}] ${c.songname}${singer ? ` - ${singer}` : ""}`;
            candidateSelect.appendChild(opt);
        }
        if (state.activeSource && state.activeSongmid) {
            candidateSelect.value = `${state.activeSource}:${state.activeSongmid}`;
        }
    }

    singleHintEl.classList.toggle("hidden", state.candidates.length !== 1);
    rememberBtn.disabled = !state.hasMedia || !candidateSelect.value;
    restoreAutoBtn.disabled = !state.hasMedia || state.bindingMethod !== "manual_binding";
    refreshBtn.disabled = !state.hasMedia;
    instrumentalToggle.checked = state.isInstrumental;
    instrumentalToggle.disabled = !state.hasMedia;

    if (document.activeElement !== offsetInput) {
        offsetInput.value = (state.offsetMs / 1000).toFixed(1);
    }

    variantPreferenceSelect.value = state.variantPreference || "original";
    renderSourcePriority(state.sourcePriority, state.enabledSources);
    sharedGlobalControls?.render(state);
}

const client = new SdpiClient<LyricsActionSettings>({
    onSettings(settings) {
        displayModeSelect.value = settings.mode || "double";
        colorModeSelect.value = settings.colorMode || "center";
        textColorInput.value = settings.color || "#ffffff";
        firstLinePreviewInput.checked = settings.showFirstLinePreview ?? true;
        showWhenPausedInput.checked = settings.showWhenPaused ?? false;
        pressActionSelect.value = settings.pressAction || "cycleMode";
        updateColorVisibility(settings.colorMode || "center");
        renderFonts(settings.fontFamily || "Arial");
    },
    onPluginMessage(msg: PluginToPiMessage) {
        if (msg.type === "fonts" && Array.isArray(msg.fonts)) {
            availableFonts = msg.fonts;
            renderFonts(client.getSettings()?.fontFamily || "Arial");
        } else if (msg.type === "state") {
            renderState(msg.state);
        } else {
            sharedGlobalControls?.handleMessage(msg);
        }
    }
});

sharedGlobalControls = bindSharedGlobalControls(client, () => latestState);
client.install();

displayModeSelect.addEventListener("change", () => {
    client.updateSetting("mode", displayModeSelect.value as DisplayMode);
});

variantPreferenceSelect.addEventListener("change", () => {
    client.sendToPlugin({
        type: "setVariantPreference",
        variantPreference: variantPreferenceSelect.value as LyricVariantPreference
    });
});

colorModeSelect.addEventListener("change", () => {
    const mode = colorModeSelect.value as ColorMode;
    client.updateSetting("colorMode", mode);
    updateColorVisibility(mode);
});

textColorInput.addEventListener("input", () => {
    client.updateSetting("color", textColorInput.value);
});

fontFamilySelect.addEventListener("change", () => {
    client.updateSetting("fontFamily", fontFamilySelect.value);
});

firstLinePreviewInput.addEventListener("change", () => {
    client.updateSetting("showFirstLinePreview", firstLinePreviewInput.checked);
});

showWhenPausedInput.addEventListener("change", () => {
    client.updateSetting("showWhenPaused", showWhenPausedInput.checked);
});

pressActionSelect.addEventListener("change", () => {
    client.updateSetting("pressAction", pressActionSelect.value as PressAction);
});

candidateSelect.addEventListener("change", () => {
    const parsed = parseCandidateValue(candidateSelect.value);
    if (!parsed) return;
    client.sendToPlugin({ type: "selectCandidate", source: parsed.source, songmid: parsed.songmid });
});

rememberBtn.addEventListener("click", () => {
    const parsed = parseCandidateValue(candidateSelect.value);
    if (!parsed) return;
    client.sendToPlugin({ type: "rememberCandidate", source: parsed.source, songmid: parsed.songmid });
});

restoreAutoBtn.addEventListener("click", () => {
    client.sendToPlugin({ type: "restoreAuto" });
});

refreshBtn.addEventListener("click", () => {
    client.sendToPlugin({ type: "refreshCandidates" });
});

instrumentalToggle.addEventListener("change", () => {
    client.sendToPlugin({ type: "setInstrumental", instrumental: instrumentalToggle.checked });
});

offsetMinusBtn.addEventListener("click", () => {
    client.sendToPlugin({ type: "adjustOffset", deltaMs: -100 });
});

offsetPlusBtn.addEventListener("click", () => {
    client.sendToPlugin({ type: "adjustOffset", deltaMs: 100 });
});

offsetResetBtn.addEventListener("click", () => {
    client.sendToPlugin({ type: "setOffset", offsetMs: 0 });
});

offsetInput.addEventListener("change", () => {
    const sec = Number.parseFloat(offsetInput.value);
    const offsetMs = Number.isFinite(sec) ? Math.round(sec * 1000) : 0;
    offsetInput.value = (offsetMs / 1000).toFixed(1);
    client.sendToPlugin({ type: "setOffset", offsetMs });
});
