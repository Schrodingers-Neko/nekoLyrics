import {
    DEFAULT_ARTWORK_SETTINGS,
    DEFAULT_KNOB_SETTINGS,
    DEFAULT_LYRICS_SETTINGS,
    normalizeGlobalSettings,
    type ArtworkActionSettings,
    type GlobalSettings,
    type KnobActionSettings,
    type LyricsActionSettings,
    type PiToPluginMessage,
    type PluginToPiMessage,
    type PressAction
} from "../shared/types.js";
import { ArtworkDisplayController } from "./controller/artworkDisplayController.js";
import { LyricsDisplayController } from "./controller/lyricsDisplayController.js";
import { LyricsKnobController } from "./controller/lyricsKnobController.js";
import { LyricsSessionService } from "./controller/lyricsSession.js";
import { testOpenLyricsConnection } from "./media/openLyricsClient.js";
import { getSystemFonts } from "./media/systemFontFetcher.js";
import { I18nService } from "./sdk/i18n.js";
import { Actions, Plugins, log } from "./sdk/plugin.js";

const plugin = new Plugins<GlobalSettings>();
const i18n = new I18nService(plugin.pluginRootDir);
const session = new LyricsSessionService();
let currentGlobalSettings: GlobalSettings = normalizeGlobalSettings();

const displayControllers = new Map<string, LyricsDisplayController>();
const knobControllers = new Map<string, LyricsKnobController>();
const artworkControllers = new Map<string, ArtworkDisplayController>();

function pushStateToPI(targetContext?: string, targetAction?: string): void {
    const message: PluginToPiMessage = {
        type: "state",
        state: session.getStatusPayload()
    };
    plugin.sendToPropertyInspector(message, targetContext, targetAction);
}

session.on("change", () => {
    pushStateToPI();
});

function updateGlobalSettings(patch: Partial<GlobalSettings>): void {
    currentGlobalSettings = normalizeGlobalSettings({
        ...currentGlobalSettings,
        ...patch,
        openLyrics: {
            ...currentGlobalSettings.openLyrics,
            ...(patch.openLyrics ?? {})
        },
        enabledSources: {
            ...currentGlobalSettings.enabledSources,
            ...(patch.enabledSources ?? {})
        }
    });
    plugin.setGlobalSettings(currentGlobalSettings);
    session.applyGlobalSettings(currentGlobalSettings);
}

function getFirstDisplayMode(): LyricsActionSettings["mode"] {
    for (const ctx of displayControllers.keys()) {
        return lyricsAction.getSettings(ctx).mode;
    }
    return DEFAULT_LYRICS_SETTINGS.mode;
}

function cycleLyricsDisplayMode(): void {
    if (displayControllers.size > 0) {
        for (const ctrl of displayControllers.values()) {
            ctrl.executePressAction("cycleMode");
        }
    }
    for (const knob of knobControllers.values()) {
        knob.render();
    }
}

function handleKnobPressAction(pressAction: PressAction): void {
    switch (pressAction) {
        case "cycleMode":
            cycleLyricsDisplayMode();
            break;
        case "nextCandidate":
            void session.cycleToNextCandidate();
            break;
        case "resetOffset":
            session.setOffset(0, true);
            break;
        case "toggleInstrumental":
            session.toggleInstrumental();
            break;
    }
}

async function handlePiMessage(rawPayload: Record<string, unknown>, context: string, action?: string): Promise<void> {
    const msg = rawPayload as unknown as PiToPluginMessage;
    if (!msg || typeof msg.type !== "string") return;

    switch (msg.type) {
        case "requestState":
            pushStateToPI(context, action);
            break;
        case "selectCandidate":
            await session.selectCandidate(msg.source, msg.songmid, false);
            break;
        case "rememberCandidate":
            await session.selectCandidate(msg.source, msg.songmid, true);
            break;
        case "restoreAuto":
            await session.restoreAuto();
            break;
        case "refreshCandidates":
            await session.refreshCandidates();
            break;
        case "setOffset":
            session.setOffset(msg.offsetMs, false);
            break;
        case "adjustOffset":
            session.adjustOffset(msg.deltaMs, false);
            break;
        case "setInstrumental":
            session.setInstrumental(msg.instrumental);
            break;
        case "setIgnoredApps":
            updateGlobalSettings({ ignoredApps: msg.ignoredApps });
            break;
        case "setSourceConfig":
            updateGlobalSettings({
                sourcePriority: msg.sourcePriority,
                enabledSources: msg.enabledSources
            });
            break;
        case "setVariantPreference":
            updateGlobalSettings({ variantPreference: msg.variantPreference });
            break;
        case "setOpenLyricsConfig": {
            const nextToken = msg.clearToken
                ? ""
                : (typeof msg.token === "string" && msg.token.trim()
                    ? msg.token.trim()
                    : currentGlobalSettings.openLyrics.token);
            const nextEnabled = typeof msg.enabled === "boolean"
                ? { ...currentGlobalSettings.enabledSources, openlyrics: msg.enabled }
                : currentGlobalSettings.enabledSources;
            updateGlobalSettings({
                enabledSources: nextEnabled,
                openLyrics: {
                    baseUrl: msg.baseUrl,
                    token: nextToken
                }
            });
            break;
        }
        case "testOpenLyricsConnection": {
            const tokenToTest = typeof msg.token === "string" && msg.token.trim()
                ? msg.token.trim()
                : currentGlobalSettings.openLyrics.token;
            const result = await testOpenLyricsConnection(msg.baseUrl, tokenToTest);
            const reply: PluginToPiMessage = {
                type: "openLyricsTestResult",
                ok: result.ok,
                status: result.status,
                message: result.message
            };
            plugin.sendToPropertyInspector(reply, context, action);
            break;
        }
        case "refreshArtwork":
            await session.refreshArtwork();
            break;
    }
}

plugin.didReceiveGlobalSettings = (settings) => {
    currentGlobalSettings = normalizeGlobalSettings(settings);
    session.applyGlobalSettings(currentGlobalSettings);
};

const lyricsAction = new Actions<LyricsActionSettings>({
    defaultSettings: DEFAULT_LYRICS_SETTINGS,
    _willAppear({ context }) {
        session.addConsumer(context, plugin.pluginDir);
        if (!displayControllers.has(context)) {
            const ctrl = new LyricsDisplayController(context, plugin, lyricsAction, session, i18n);
            displayControllers.set(context, ctrl);
            ctrl.onSettingsOrResize();
        }
    },
    _willDisappear({ context }) {
        log.info("lyrics willDisappear:", context);
        const ctrl = displayControllers.get(context);
        ctrl?.dispose();
        displayControllers.delete(context);
        session.removeConsumer(context);
    },
    _didReceiveSettings({ context }) {
        displayControllers.get(context)?.onSettingsOrResize();
        for (const knob of knobControllers.values()) {
            knob.render();
        }
    },
    _propertyInspectorDidAppear({ context, action }) {
        pushStateToPI(context, action);
        void getSystemFonts().then((fonts) => {
            const msg: PluginToPiMessage = { type: "fonts", fonts };
            plugin.sendToPropertyInspector(msg, context, action);
        });
    },
    keyUp({ context }) {
        displayControllers.get(context)?.executePressAction();
    },
    touchTap({ context, payload }) {
        if (payload.controller !== "Card") return;
        displayControllers.get(context)?.executePressAction();
    },
    touchEvent({ context, payload }) {
        if (payload.controller !== "Card") return;
        if (payload.phase === "up") {
            displayControllers.get(context)?.executePressAction();
        }
    },
    titleParametersDidChange({ context }) {
        displayControllers.get(context)?.onSettingsOrResize();
    },
    async sendToPlugin({ payload, context, action }) {
        await handlePiMessage(payload, context, action);
    }
});

const knobAction = new Actions<KnobActionSettings>({
    defaultSettings: DEFAULT_KNOB_SETTINGS,
    _willAppear({ context }) {
        session.addConsumer(context, plugin.pluginDir);
        if (!knobControllers.has(context)) {
            const ctrl = new class extends LyricsKnobController {
                public override getActiveDisplayMode() {
                    return getFirstDisplayMode();
                }
            }(context, plugin, knobAction, session, i18n, handleKnobPressAction);
            knobControllers.set(context, ctrl);
        }
    },
    _willDisappear({ context }) {
        log.info("knob willDisappear:", context);
        const ctrl = knobControllers.get(context);
        ctrl?.dispose();
        knobControllers.delete(context);
        session.removeConsumer(context);
    },
    _didReceiveSettings({ context }) {
        knobControllers.get(context)?.render();
    },
    _propertyInspectorDidAppear({ context, action }) {
        pushStateToPI(context, action);
    },
    dialRotate({ context, payload }) {
        const ticks = typeof payload.ticks === "number" ? payload.ticks : 0;
        knobControllers.get(context)?.handleRotate(ticks);
    },
    dialUp({ context }) {
        knobControllers.get(context)?.handlePressOrTap();
    },
    touchTap({ context, payload }) {
        if (payload.controller === "Knob" || !payload.controller) {
            knobControllers.get(context)?.handlePressOrTap();
        }
    },
    async sendToPlugin({ payload, context, action }) {
        await handlePiMessage(payload, context, action);
    }
});

const artworkAction = new Actions<ArtworkActionSettings>({
    defaultSettings: DEFAULT_ARTWORK_SETTINGS,
    _willAppear({ context }) {
        session.addConsumer(context, plugin.pluginDir, { artwork: true });
        if (!artworkControllers.has(context)) {
            const ctrl = new ArtworkDisplayController(context, plugin, artworkAction, session, {
                onCycleLyricsMode: cycleLyricsDisplayMode
            });
            artworkControllers.set(context, ctrl);
            ctrl.onSettingsOrResize();
        }
    },
    _willDisappear({ context }) {
        log.info("artwork willDisappear:", context);
        const ctrl = artworkControllers.get(context);
        ctrl?.dispose();
        artworkControllers.delete(context);
        session.removeConsumer(context);
    },
    _didReceiveSettings({ context }) {
        artworkControllers.get(context)?.onSettingsOrResize();
    },
    _propertyInspectorDidAppear({ context, action }) {
        pushStateToPI(context, action);
    },
    keyUp({ context }) {
        artworkControllers.get(context)?.executePressAction();
    },
    async sendToPlugin({ payload, context, action }) {
        await handlePiMessage(payload, context, action);
    }
});

plugin.registerAction("lyrics", lyricsAction);
plugin.registerAction("knob", knobAction);
plugin.registerAction("artwork", artworkAction);
