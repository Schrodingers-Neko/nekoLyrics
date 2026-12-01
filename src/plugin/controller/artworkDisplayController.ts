import {
    DEFAULT_ARTWORK_SETTINGS,
    type ArtworkActionSettings,
    type ArtworkPressAction,
    type GlobalSettings
} from "../../shared/types.js";
import { renderArtworkDataUrl, type PreparedArtworkImage } from "../render/artworkRenderer.js";
import { parseImageDimensions } from "../render/imageDimensions.js";
import { shapePngForKey } from "../render/pngShaper.js";
import { type Actions, type Plugins } from "../sdk/plugin.js";
import type { ActiveArtwork, LyricsSessionService } from "./lyricsSession.js";

const ROTATION_INTERVAL_MS = 85;
const ROTATION_DEG_PER_SEC = 18;

export interface ArtworkControllerCallbacks {
    onCycleLyricsMode: () => void;
}

export class ArtworkDisplayController {
    private rotationTimer: NodeJS.Timeout | null = null;
    private rotationDeg = 0;
    private lastRotationTickPerfMs = 0;
    private lastArtworkId = "";
    private cachedShapeKey = "";
    private cachedPrepared: PreparedArtworkImage | null = null;
    private lastSentImage = "";

    private readonly onSessionChange: () => void;

    constructor(
        private readonly context: string,
        private readonly plugin: Plugins<GlobalSettings>,
        private readonly action: Actions<ArtworkActionSettings>,
        private readonly session: LyricsSessionService,
        private readonly callbacks: ArtworkControllerCallbacks
    ) {
        this.onSessionChange = () => this.render();
        this.session.on("change", this.onSessionChange);
        this.session.on("artworkChange", this.onSessionChange);
        this.render();
    }

    public onSettingsOrResize(): void {
        this.lastSentImage = "";
        this.render();
    }

    public executePressAction(): void {
        const settings = { ...DEFAULT_ARTWORK_SETTINGS, ...this.action.getSettings(this.context) };
        const pressAction: ArtworkPressAction = settings.pressAction ?? "refreshArtwork";

        switch (pressAction) {
            case "refreshArtwork":
                void this.session.refreshArtwork();
                break;
            case "cycleMode":
                this.callbacks.onCycleLyricsMode();
                break;
            case "toggleInstrumental":
                this.session.toggleInstrumental();
                break;
            case "none":
            default:
                break;
        }
    }

    private getPreparedImage(
        artwork: ActiveArtwork | null,
        width: number,
        height: number,
        settings: ArtworkActionSettings
    ): PreparedArtworkImage | null {
        if (!artwork) {
            this.cachedShapeKey = "";
            this.cachedPrepared = null;
            return null;
        }

        const key = `${artwork.id}:${width}x${height}:${settings.artworkStyle}`;
        if (key === this.cachedShapeKey && this.cachedPrepared) {
            return this.cachedPrepared;
        }

        const shaped = shapePngForKey(artwork.data, width, height, settings.artworkStyle);
        let prepared: PreparedArtworkImage;
        if (shaped) {
            prepared = {
                dataUrl: `data:image/png;base64,${shaped.png.toString("base64")}`,
                drawWidth: shaped.width,
                drawHeight: shaped.height
            };
        } else {
            const dims = parseImageDimensions(artwork.data);
            const srcW = dims?.width || artwork.width || width;
            const srcH = dims?.height || artwork.height || height;
            let drawW: number;
            let drawH: number;
            if (settings.artworkStyle === "contain" && srcW > 0 && srcH > 0) {
                const scale = Math.min(width / srcW, height / srcH);
                drawW = Math.max(1, Math.round(srcW * scale));
                drawH = Math.max(1, Math.round(srcH * scale));
            } else {
                const side = Math.min(width, height);
                drawW = side;
                drawH = side;
            }
            prepared = {
                dataUrl: `data:${artwork.mimeType};base64,${artwork.data.toString("base64")}`,
                drawWidth: drawW,
                drawHeight: drawH
            };
        }

        this.cachedShapeKey = key;
        this.cachedPrepared = prepared;
        return prepared;
    }

    private syncRotationTimer(shouldRun: boolean): void {
        if (shouldRun && !this.rotationTimer) {
            this.lastRotationTickPerfMs = performance.now();
            this.rotationTimer = setInterval(() => {
                const now = performance.now();
                const deltaSec = Math.max(0, (now - this.lastRotationTickPerfMs) / 1000);
                this.lastRotationTickPerfMs = now;
                this.rotationDeg = (this.rotationDeg + deltaSec * ROTATION_DEG_PER_SEC) % 360;
                this.render();
            }, ROTATION_INTERVAL_MS);
        } else if (!shouldRun && this.rotationTimer) {
            clearInterval(this.rotationTimer);
            this.rotationTimer = null;
        }
    }

    public render(): void {
        const settings: ArtworkActionSettings = {
            ...DEFAULT_ARTWORK_SETTINGS,
            ...this.action.getSettings(this.context)
        };
        const dims = this.action.resolveDimensions(this.context);
        const state = this.session.getArtworkState();

        const artworkId = state.artwork?.id ?? "";
        if (artworkId !== this.lastArtworkId) {
            this.lastArtworkId = artworkId;
            this.rotationDeg = 0;
        }

        const shouldRotateNow = Boolean(
            state.hasMedia &&
            state.playing &&
            state.artwork &&
            settings.artworkStyle === "cover-circle" &&
            settings.rotateArtwork
        );
        this.syncRotationTimer(shouldRotateNow);

        const preparedImage = state.hasMedia
            ? this.getPreparedImage(state.artwork, dims.width, dims.height, settings)
            : null;

        const dataUrl = renderArtworkDataUrl({
            width: dims.width,
            height: dims.height,
            hasMedia: state.hasMedia,
            playing: state.playing,
            preparedImage,
            artworkStyle: settings.artworkStyle,
            rotateArtwork: settings.rotateArtwork,
            rotationDeg: this.rotationDeg,
            artworkOpacity: settings.artworkOpacity,
            pausedBehavior: settings.pausedBehavior,
            pausedOpacity: settings.pausedOpacity,
            showIdlePlaceholder: settings.showIdlePlaceholder
        });

        if (dataUrl !== this.lastSentImage) {
            this.lastSentImage = dataUrl;
            this.plugin.setImage(this.context, dataUrl);
        }
    }

    public dispose(): void {
        if (this.rotationTimer) {
            clearInterval(this.rotationTimer);
            this.rotationTimer = null;
        }
        this.session.off("change", this.onSessionChange);
        this.session.off("artworkChange", this.onSessionChange);
        this.cachedPrepared = null;
        this.cachedShapeKey = "";
        this.lastSentImage = "";
    }
}
