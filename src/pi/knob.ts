import type { KnobActionSettings, PluginToPiMessage, PressAction, TrackStatusPayload } from "../shared/types.js";
import { SdpiClient } from "./sdpi.js";

const trackTitleEl = document.getElementById("trackTitle") as HTMLElement;
const sourceBadgeEl = document.getElementById("sourceBadge") as HTMLElement;
const offsetSummaryEl = document.getElementById("offsetSummary") as HTMLElement;
const stepMsSelect = document.getElementById("stepMs") as HTMLSelectElement;
const pressActionSelect = document.getElementById("pressAction") as HTMLSelectElement;
const offsetMinusBtn = document.getElementById("offsetMinusBtn") as HTMLButtonElement;
const offsetPlusBtn = document.getElementById("offsetPlusBtn") as HTMLButtonElement;
const offsetResetBtn = document.getElementById("offsetResetBtn") as HTMLButtonElement;

function renderState(state: TrackStatusPayload): void {
    trackTitleEl.textContent = state.hasMedia
        ? (state.title || "-")
        : client.t("No media playing", "No media playing");
    sourceBadgeEl.textContent = state.isInstrumental
        ? client.t("Instrumental", "Instrumental")
        : (state.activeSource ?? "--");
    const sec = state.offsetMs / 1000;
    const sign = sec > 0.001 ? "+" : "";
    offsetSummaryEl.textContent = `${client.t("Lyric Offset", "Lyric Offset")}: ${sign}${sec.toFixed(1)}s`;
}

const client = new SdpiClient<KnobActionSettings>({
    onSettings(settings) {
        stepMsSelect.value = String(settings.stepMs || 100);
        pressActionSelect.value = settings.pressAction || "cycleMode";
    },
    onPluginMessage(msg: PluginToPiMessage) {
        if (msg.type === "state") {
            renderState(msg.state);
        }
    }
});

client.install();

stepMsSelect.addEventListener("change", () => {
    client.updateSetting("stepMs", Number.parseInt(stepMsSelect.value, 10) || 100);
});

pressActionSelect.addEventListener("change", () => {
    client.updateSetting("pressAction", pressActionSelect.value as PressAction);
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
