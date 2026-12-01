import {
    DEFAULT_OPENLYRICS_URL,
    type OpenLyricsConnectionState,
    type PluginToPiMessage,
    type TrackStatusPayload
} from "../shared/types.js";
import type { SdpiClient } from "./sdpi.js";

export interface GlobalControlsController {
    render(state: TrackStatusPayload): void;
    handleMessage(msg: PluginToPiMessage): boolean;
}

/**
 * Wires shared OpenLyrics Server and Ignored Apps controls used by multiple Property Inspectors.
 */
export function bindSharedGlobalControls<TSettings extends object>(
    client: SdpiClient<TSettings>,
    getLatestState: () => TrackStatusPayload | null
): GlobalControlsController {
    const openLyricsBadgeEl = document.getElementById("openLyricsBadge") as HTMLElement;
    const openLyricsEnabledInput = document.getElementById("openLyricsEnabled") as HTMLInputElement | null;
    const openLyricsUrlInput = document.getElementById("openLyricsUrl") as HTMLInputElement;
    const openLyricsTokenInput = document.getElementById("openLyricsToken") as HTMLInputElement;
    const saveOpenLyricsBtn = document.getElementById("saveOpenLyricsBtn") as HTMLButtonElement;
    const testOpenLyricsBtn = document.getElementById("testOpenLyricsBtn") as HTMLButtonElement;
    const clearOpenLyricsTokenBtn = document.getElementById("clearOpenLyricsTokenBtn") as HTMLButtonElement;
    const openLyricsTestHint = document.getElementById("openLyricsTestHint") as HTMLElement;
    const ignoreCurrentBtn = document.getElementById("ignoreCurrentBtn") as HTMLButtonElement;
    const ignoredAppsList = document.getElementById("ignoredAppsList") as HTMLElement;

    const renderOpenLyricsBadge = (status: OpenLyricsConnectionState, error: string): void => {
        openLyricsBadgeEl.className = "badge";
        switch (status) {
            case "connected":
                openLyricsBadgeEl.classList.add("connected");
                openLyricsBadgeEl.textContent = client.t("Connected", "Connected");
                break;
            case "connecting":
                openLyricsBadgeEl.textContent = client.t("Connecting...", "Connecting...");
                break;
            case "unauthorized":
                openLyricsBadgeEl.classList.add("error");
                openLyricsBadgeEl.textContent = client.t("Unauthorized", "Unauthorized");
                break;
            case "error":
                openLyricsBadgeEl.classList.add("error");
                openLyricsBadgeEl.textContent = error || client.t("Disconnected", "Disconnected");
                break;
            default:
                openLyricsBadgeEl.textContent = client.t("Disabled", "Disabled");
                break;
        }
    };

    const renderIgnoredApps = (apps: string[]): void => {
        ignoredAppsList.innerHTML = "";
        if (apps.length === 0) {
            const empty = document.createElement("span");
            empty.className = "hint";
            empty.textContent = client.t("No ignored apps", "No ignored apps");
            ignoredAppsList.appendChild(empty);
            return;
        }

        for (const app of apps) {
            const chip = document.createElement("span");
            chip.className = "chip";

            const label = document.createElement("span");
            label.textContent = app;

            const removeBtn = document.createElement("button");
            removeBtn.type = "button";
            removeBtn.textContent = "×";
            removeBtn.addEventListener("click", () => {
                const next = apps.filter((item) => item !== app);
                client.sendToPlugin({ type: "setIgnoredApps", ignoredApps: next });
            });

            chip.appendChild(label);
            chip.appendChild(removeBtn);
            ignoredAppsList.appendChild(chip);
        }
    };

    openLyricsEnabledInput?.addEventListener("change", () => {
        const baseUrl = openLyricsUrlInput.value.trim() || DEFAULT_OPENLYRICS_URL;
        const token = openLyricsTokenInput.value.trim();
        client.sendToPlugin({
            type: "setOpenLyricsConfig",
            baseUrl,
            enabled: openLyricsEnabledInput.checked,
            ...(token ? { token } : {})
        });
    });

    saveOpenLyricsBtn.addEventListener("click", () => {
        const baseUrl = openLyricsUrlInput.value.trim() || DEFAULT_OPENLYRICS_URL;
        const token = openLyricsTokenInput.value.trim();
        openLyricsTokenInput.value = "";
        openLyricsTestHint.classList.add("hidden");
        client.sendToPlugin({
            type: "setOpenLyricsConfig",
            baseUrl,
            ...(token ? { token } : {}),
            ...(openLyricsEnabledInput ? { enabled: openLyricsEnabledInput.checked } : {})
        });
    });

    testOpenLyricsBtn.addEventListener("click", () => {
        testOpenLyricsBtn.disabled = true;
        openLyricsTestHint.classList.remove("hidden");
        openLyricsTestHint.textContent = client.t("Connecting...", "Connecting...");
        const baseUrl = openLyricsUrlInput.value.trim() || DEFAULT_OPENLYRICS_URL;
        const token = openLyricsTokenInput.value.trim();
        client.sendToPlugin({
            type: "testOpenLyricsConnection",
            baseUrl,
            ...(token ? { token } : {})
        });
    });

    clearOpenLyricsTokenBtn.addEventListener("click", () => {
        openLyricsTokenInput.value = "";
        openLyricsTestHint.classList.add("hidden");
        client.sendToPlugin({
            type: "setOpenLyricsConfig",
            baseUrl: openLyricsUrlInput.value.trim() || DEFAULT_OPENLYRICS_URL,
            clearToken: true
        });
    });

    ignoreCurrentBtn.addEventListener("click", () => {
        const latest = getLatestState();
        if (!latest?.bundleIdentifier) return;
        const next = [...new Set([...latest.ignoredApps, latest.bundleIdentifier])];
        client.sendToPlugin({ type: "setIgnoredApps", ignoredApps: next });
    });

    return {
        render(state: TrackStatusPayload): void {
            if (openLyricsEnabledInput) {
                openLyricsEnabledInput.checked = Boolean(state.enabledSources?.openlyrics);
            }
            if (document.activeElement !== openLyricsUrlInput) {
                openLyricsUrlInput.value = state.openLyricsBaseUrl || DEFAULT_OPENLYRICS_URL;
            }
            openLyricsTokenInput.placeholder = state.openLyricsHasToken
                ? client.t("Token saved", "Token saved (leave blank to keep)")
                : "64-char Bearer token";
            clearOpenLyricsTokenBtn.disabled = !state.openLyricsHasToken;
            renderOpenLyricsBadge(state.openLyricsStatus, state.openLyricsError);

            const canIgnoreCurrent = Boolean(
                state.bundleIdentifier &&
                !state.bundleIdentifier.includes("(OpenLyrics)") &&
                !state.ignoredApps.some((a) => a.toLowerCase() === state.bundleIdentifier.toLowerCase())
            );
            ignoreCurrentBtn.disabled = !canIgnoreCurrent;
            renderIgnoredApps(state.ignoredApps);
        },
        handleMessage(msg: PluginToPiMessage): boolean {
            if (msg.type === "openLyricsTestResult") {
                testOpenLyricsBtn.disabled = false;
                openLyricsTestHint.classList.remove("hidden");
                openLyricsTestHint.textContent = msg.ok
                    ? client.t("Connected", "Connected")
                    : `${client.t("Disconnected", "Disconnected")}: ${msg.message}`;
                return true;
            }
            return false;
        }
    };
}
