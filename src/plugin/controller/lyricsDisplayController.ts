import type { DisplayMode, GlobalSettings, LyricsActionSettings, PressAction } from "../../shared/types.js";
import { BLANK_IMAGE, LyricsAnimator, renderStatusSvg, svgToDataUrl } from "../render/lyricsAnimator.js";
import type { I18nService } from "../sdk/i18n.js";
import { type Actions, Plugins } from "../sdk/plugin.js";
import type { LyricsSessionService } from "./lyricsSession.js";

const DISPLAY_MODES: readonly DisplayMode[] = ["double", "fade", "scroll", "single"];

export class LyricsDisplayController {
    private animator: LyricsAnimator | null = null;
    private timer: NodeJS.Timeout | null = null;
    private lastLyricKey = "";
    private lastSentImage = "";

    constructor(
        private readonly context: string,
        private readonly plugin: Plugins<GlobalSettings>,
        private readonly action: Actions<LyricsActionSettings>,
        private readonly session: LyricsSessionService,
        private readonly i18n: I18nService
    ) {
        this.timer = setInterval(() => {
            this.renderFrame();
        }, 50);
    }

    public onSettingsOrResize(): void {
        const settings = this.action.getSettings(this.context);
        const dims = this.action.resolveDimensions(this.context, settings);
        if (!this.animator) {
            this.animator = new LyricsAnimator(dims.width, dims.height);
        } else {
            this.animator.resize(dims.width, dims.height);
        }
        this.lastSentImage = "";
        this.renderFrame();
    }

    public executePressAction(overrideAction?: PressAction): void {
        const settings = this.action.getSettings(this.context);
        const actionName = overrideAction ?? settings.pressAction ?? "cycleMode";

        switch (actionName) {
            case "cycleMode": {
                const idx = DISPLAY_MODES.indexOf(settings.mode);
                const nextMode = DISPLAY_MODES[(idx + 1) % DISPLAY_MODES.length] ?? "double";
                settings.mode = nextMode;
                this.action.data[this.context] = settings;
                this.plugin.setSettings(this.context, settings);
                this.lastSentImage = "";
                this.renderFrame();
                break;
            }
            case "nextCandidate":
                void this.session.cycleToNextCandidate();
                break;
            case "resetOffset":
                this.session.setOffset(0, true);
                break;
            case "toggleInstrumental":
                this.session.toggleInstrumental();
                break;
        }
    }

    public renderFrame(): void {
        const settings = this.action.getSettings(this.context);
        const dims = this.action.resolveDimensions(this.context, settings);

        if (!this.animator) {
            this.animator = new LyricsAnimator(dims.width, dims.height);
        } else if (this.animator.width !== dims.width || this.animator.height !== dims.height) {
            this.animator.resize(dims.width, dims.height);
            this.lastSentImage = "";
        }

        const translate = (key: string): string => this.i18n.t(Plugins.language, key, key);
        const frame = this.session.getDisplayFrame(
            settings.showFirstLinePreview ?? true,
            translate,
            settings.showWhenPaused ?? false
        );

        if (frame.kind === "blank") {
            this.animator.reset();
            this.lastLyricKey = "";
            if (this.lastSentImage !== BLANK_IMAGE) {
                this.lastSentImage = BLANK_IMAGE;
                this.plugin.setImage(this.context, BLANK_IMAGE);
            }
            return;
        }

        if (frame.kind === "toast" || frame.kind === "status") {
            this.animator.reset();
            this.lastLyricKey = "";
            const svg = renderStatusSvg(
                dims.width,
                dims.height,
                frame.line1,
                frame.line2,
                settings.color || "#ffffff",
                settings.fontFamily || "Arial"
            );
            const url = svgToDataUrl(svg);
            if (url !== this.lastSentImage) {
                this.lastSentImage = url;
                this.plugin.setImage(this.context, url);
            }
            return;
        }

        this.animator.color = settings.color || "#ffffff";
        this.animator.colorMode = settings.colorMode || "center";
        this.animator.fontFamily = settings.fontFamily || "Arial";
        this.animator.setMode(settings.mode || "double");

        const lyricKey = `${frame.current}\0${frame.next}`;
        const lyricChanged = lyricKey !== this.lastLyricKey;
        if (lyricChanged) {
            this.lastLyricKey = lyricKey;
            this.animator.addLine(frame.next, frame.current);
        }

        if (!lyricChanged && !this.animator.isAnimating() && this.lastSentImage !== "") {
            return;
        }

        const svg = this.animator.getSvg();
        const url = svgToDataUrl(svg);
        if (url !== this.lastSentImage) {
            this.lastSentImage = url;
            this.plugin.setImage(this.context, url);
        }
    }

    public dispose(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
}
