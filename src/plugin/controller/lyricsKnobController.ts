import type { DisplayMode, GlobalSettings, KnobActionSettings, PressAction } from "../../shared/types.js";
import { renderKnobSvg } from "../render/knobRenderer.js";
import { svgToDataUrl } from "../render/lyricsAnimator.js";
import type { I18nService } from "../sdk/i18n.js";
import { type Actions, Plugins } from "../sdk/plugin.js";
import type { LyricsSessionService } from "./lyricsSession.js";

const MODE_LOCALE_KEYS: Record<DisplayMode, string> = {
    double: "Double Line",
    fade: "Fade Mode",
    scroll: "Scroll",
    single: "Single Line"
};

export class LyricsKnobController {
    private lastSentImage = "";
    private readonly onSessionChange: () => void;

    constructor(
        private readonly context: string,
        private readonly plugin: Plugins<GlobalSettings>,
        private readonly action: Actions<KnobActionSettings>,
        private readonly session: LyricsSessionService,
        private readonly i18n: I18nService,
        private readonly onPressAction: (pressAction: PressAction) => void
    ) {
        this.onSessionChange = () => this.render();
        this.session.on("change", this.onSessionChange);
        this.render();
    }

    public handleRotate(ticks: number): void {
        if (!Number.isFinite(ticks) || ticks === 0) return;
        const settings = this.action.getSettings(this.context);
        const stepMs = typeof settings.stepMs === "number" && settings.stepMs > 0 ? settings.stepMs : 100;
        this.session.adjustOffset(ticks * stepMs, true);
    }

    public handlePressOrTap(): void {
        const settings = this.action.getSettings(this.context);
        this.onPressAction(settings.pressAction ?? "cycleMode");
    }

    public render(): void {
        const dims = this.action.resolveDimensions(this.context, { width: 144, height: 144 } as never);
        const summary = this.session.getKnobSummary();
        const mode = this.getActiveDisplayMode();
        const lang = Plugins.language;

        const svg = renderKnobSvg({
            width: dims.width,
            height: dims.height,
            hasMedia: summary.hasMedia,
            isInstrumental: summary.isInstrumental,
            title: summary.title,
            offsetMs: summary.offsetMs,
            mode,
            modeLabel: this.i18n.t(lang, MODE_LOCALE_KEYS[mode], mode.toUpperCase()),
            noMediaLabel: this.i18n.t(lang, "No media playing", "No media"),
            instrumentalLabel: this.i18n.t(lang, "Instrumental", "Instrumental")
        });

        const url = svgToDataUrl(svg);
        if (url !== this.lastSentImage) {
            this.lastSentImage = url;
            this.plugin.setImage(this.context, url);
        }
    }

    public getActiveDisplayMode(): DisplayMode {
        return "double";
    }

    public dispose(): void {
        this.session.off("change", this.onSessionChange);
    }
}
