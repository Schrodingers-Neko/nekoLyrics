import {
    DEFAULT_ARTWORK_SETTINGS,
    type ArtworkActionSettings,
    type ArtworkPausedBehavior,
    type ArtworkPressAction,
    type ArtworkStyle,
    type PluginToPiMessage,
    type TrackStatusPayload
} from "../shared/types.js";
import { SdpiClient } from "./sdpi.js";
import { bindSharedGlobalControls, type GlobalControlsController } from "./sharedGlobalControls.js";

const trackTitleEl = document.getElementById("trackTitle") as HTMLElement;
const trackMetaEl = document.getElementById("trackMeta") as HTMLElement;
const artworkBadgeEl = document.getElementById("artworkBadge") as HTMLElement;
const refreshArtworkBtn = document.getElementById("refreshArtworkBtn") as HTMLButtonElement;

const artworkStyleSelect = document.getElementById("artworkStyle") as HTMLSelectElement;
const rotateArtworkField = document.getElementById("rotateArtworkField") as HTMLElement;
const rotateArtworkInput = document.getElementById("rotateArtwork") as HTMLInputElement;
const artworkOpacityInput = document.getElementById("artworkOpacity") as HTMLInputElement;
const artworkOpacityValueEl = document.getElementById("artworkOpacityValue") as HTMLElement;
const pausedBehaviorSelect = document.getElementById("pausedBehavior") as HTMLSelectElement;
const pausedOpacityField = document.getElementById("pausedOpacityField") as HTMLElement;
const pausedOpacityInput = document.getElementById("pausedOpacity") as HTMLInputElement;
const pausedOpacityValueEl = document.getElementById("pausedOpacityValue") as HTMLElement;
const showIdlePlaceholderInput = document.getElementById("showIdlePlaceholder") as HTMLInputElement;
const pressActionSelect = document.getElementById("pressAction") as HTMLSelectElement;

let latestState: TrackStatusPayload | null = null;
let sharedGlobalControls: GlobalControlsController | null = null;

function updateConditionalFields(style: ArtworkStyle, pausedBehavior: ArtworkPausedBehavior): void {
    rotateArtworkField.classList.toggle("hidden", style !== "cover-circle");
    pausedOpacityField.classList.toggle("hidden", pausedBehavior !== "dim");
}

function renderState(state: TrackStatusPayload): void {
    latestState = state;

    if (!state.hasMedia) {
        trackTitleEl.textContent = client.t("No media playing", "No media playing");
        trackMetaEl.textContent = "-";
    } else {
        trackTitleEl.textContent = state.title || "-";
        const metaParts = [state.artist, state.album || state.bundleIdentifier].filter(Boolean);
        trackMetaEl.textContent = metaParts.join(" · ") || "-";
    }

    artworkBadgeEl.className = "badge";
    if (!state.hasMedia) {
        artworkBadgeEl.textContent = "--";
    } else if (state.artworkAvailable) {
        artworkBadgeEl.classList.add("connected");
        const src = state.artworkSource === "openlyrics" ? "OpenLyrics" : "SMTC";
        const dims = state.artworkWidth > 0 && state.artworkHeight > 0
            ? `${state.artworkWidth}×${state.artworkHeight}`
            : "";
        artworkBadgeEl.textContent = dims ? `${src} · ${dims}` : src;
    } else {
        artworkBadgeEl.textContent = client.t("No artwork", "No artwork");
    }

    refreshArtworkBtn.disabled = !state.hasMedia;
    sharedGlobalControls?.render(state);
}

const client = new SdpiClient<ArtworkActionSettings>({
    onSettings(rawSettings) {
        const settings: ArtworkActionSettings = { ...DEFAULT_ARTWORK_SETTINGS, ...rawSettings };
        artworkStyleSelect.value = settings.artworkStyle;
        rotateArtworkInput.checked = Boolean(settings.rotateArtwork);
        artworkOpacityInput.value = String(settings.artworkOpacity);
        artworkOpacityValueEl.textContent = `${settings.artworkOpacity}%`;
        pausedBehaviorSelect.value = settings.pausedBehavior;
        pausedOpacityInput.value = String(settings.pausedOpacity);
        pausedOpacityValueEl.textContent = `${settings.pausedOpacity}%`;
        showIdlePlaceholderInput.checked = settings.showIdlePlaceholder ?? true;
        pressActionSelect.value = settings.pressAction;
        updateConditionalFields(settings.artworkStyle, settings.pausedBehavior);
    },
    onPluginMessage(msg: PluginToPiMessage) {
        if (msg.type === "state") {
            renderState(msg.state);
        } else {
            sharedGlobalControls?.handleMessage(msg);
        }
    }
});

sharedGlobalControls = bindSharedGlobalControls(client, () => latestState);
client.install();

refreshArtworkBtn.addEventListener("click", () => {
    client.sendToPlugin({ type: "refreshArtwork" });
});

artworkStyleSelect.addEventListener("change", () => {
    const style = artworkStyleSelect.value as ArtworkStyle;
    client.updateSetting("artworkStyle", style);
    updateConditionalFields(style, pausedBehaviorSelect.value as ArtworkPausedBehavior);
});

rotateArtworkInput.addEventListener("change", () => {
    client.updateSetting("rotateArtwork", rotateArtworkInput.checked);
});

artworkOpacityInput.addEventListener("input", () => {
    const val = Number.parseInt(artworkOpacityInput.value, 10) || 100;
    artworkOpacityValueEl.textContent = `${val}%`;
    client.updateSetting("artworkOpacity", val);
});

pausedBehaviorSelect.addEventListener("change", () => {
    const behavior = pausedBehaviorSelect.value as ArtworkPausedBehavior;
    client.updateSetting("pausedBehavior", behavior);
    updateConditionalFields(artworkStyleSelect.value as ArtworkStyle, behavior);
});

pausedOpacityInput.addEventListener("input", () => {
    const val = Number.parseInt(pausedOpacityInput.value, 10) || 50;
    pausedOpacityValueEl.textContent = `${val}%`;
    client.updateSetting("pausedOpacity", val);
});

showIdlePlaceholderInput.addEventListener("change", () => {
    client.updateSetting("showIdlePlaceholder", showIdlePlaceholderInput.checked);
});

pressActionSelect.addEventListener("change", () => {
    client.updateSetting("pressAction", pressActionSelect.value as ArtworkPressAction);
});
