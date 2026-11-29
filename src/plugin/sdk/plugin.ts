import fs from "node:fs";
import path from "node:path";
import log4js from "log4js";
import WebSocket from "ws";
import type { ControllerType } from "../../shared/types.js";

export interface Dimensions {
    width: number;
    height: number;
}

export interface StreamDockPayload<TSettings = Record<string, unknown>> {
    settings?: TSettings;
    coordinates?: { column: number; row: number };
    controller?: ControllerType;
    width?: number;
    height?: number;
    state?: number;
    userDesiredState?: number;
    ticks?: number;
    pressed?: boolean;
    tapPos?: [number, number];
    hold?: boolean;
    phase?: "down" | "move" | "up" | "cancel";
    touchId?: number;
    position?: [number, number];
    startPosition?: [number, number];
    delta?: [number, number];
    title?: string;
    [key: string]: unknown;
}

export interface StreamDockEvent<TSettings = Record<string, unknown>, TPayload = StreamDockPayload<TSettings>> {
    event: string;
    action?: string;
    context: string;
    device?: string;
    payload: TPayload;
}

export interface ActionHandlers<TSettings extends object> {
    defaultSettings: TSettings;
    _willAppear?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    _willDisappear?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    _didReceiveSettings?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    _propertyInspectorDidAppear?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    propertyInspectorDidDisappear?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    keyDown?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    keyUp?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    dialDown?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    dialUp?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    dialRotate?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    touchTap?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    touchEvent?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    titleParametersDidChange?(data: StreamDockEvent<TSettings>): void | Promise<void>;
    sendToPlugin?(data: StreamDockEvent<TSettings, Record<string, unknown>>): void | Promise<void>;
}

const pluginDir = __dirname;
const logDir = path.join(pluginDir, "log");
try {
    fs.mkdirSync(logDir, { recursive: true });
} catch {
    // Ignore directory creation failure; log4js fallback will handle if possible.
}

const now = new Date();
const logFileName = `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}.log`;
export const log = log4js.configure({
    appenders: {
        file: { type: "file", filename: path.join(logDir, logFileName) }
    },
    categories: {
        default: { appenders: ["file"], level: "info" }
    }
}).getLogger();

process.on("uncaughtException", (error) => {
    log.error("Uncaught Exception:", error);
});

process.on("unhandledRejection", (reason) => {
    log.error("Unhandled Rejection:", reason);
});

interface LaunchArgs {
    port: string;
    uuid: string;
    registerEvent: string;
    language: string;
}

function parseLaunchArgs(argv: string[]): LaunchArgs {
    const getFlagValue = (flag: string): string | undefined => {
        const idx = argv.indexOf(flag);
        return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : undefined;
    };

    const port = getFlagValue("-port") ?? argv[3] ?? "";
    const uuid = getFlagValue("-pluginUUID") ?? argv[5] ?? "";
    const registerEvent = getFlagValue("-registerEvent") ?? argv[7] ?? "registerPlugin";
    const infoRaw = getFlagValue("-info") ?? argv[9] ?? "{}";

    let language = "en";
    try {
        const info = JSON.parse(infoRaw) as { application?: { language?: string } };
        if (typeof info?.application?.language === "string" && info.application.language) {
            language = info.application.language;
        }
    } catch {
        const match = infoRaw.match(/"language"\s*:\s*"([^"]+)"/);
        if (match && match[1]) {
            language = match[1];
        }
    }

    return { port, uuid, registerEvent, language };
}

export class Actions<TSettings extends object> {
    public readonly defaultSettings: TSettings;
    public readonly data: Record<string, TSettings> = {};
    public readonly dimensions = new Map<string, Dimensions>();
    public readonly controllers = new Map<string, ControllerType>();

    public static currentAction: string | null = null;
    public static currentContext: string | null = null;
    public static readonly piContexts = new Map<string, string>();
    public static readonly contextActions = new Map<string, string>();

    private readonly handlers: ActionHandlers<TSettings>;

    constructor(handlers: ActionHandlers<TSettings>) {
        this.defaultSettings = handlers.defaultSettings;
        this.handlers = handlers;
    }

    public getSettings(context: string): TSettings {
        return this.data[context] ?? { ...this.defaultSettings };
    }

    public resolveDimensions(context: string, settings?: Partial<TSettings & { touchbarWidth?: number; touchbarHeight?: number }>): Dimensions {
        const cached = this.dimensions.get(context);
        if (cached) {
            return cached;
        }
        const tbWidth = settings?.touchbarWidth;
        const tbHeight = settings?.touchbarHeight;
        if (typeof tbWidth === "number" && Number.isFinite(tbWidth) && tbWidth > 0) {
            return {
                width: tbWidth,
                height: typeof tbHeight === "number" && Number.isFinite(tbHeight) && tbHeight > 0 ? tbHeight : 66
            };
        }
        return { width: 144, height: 144 };
    }

    private captureMetadata(event: StreamDockEvent<TSettings>): void {
        const { context, payload } = event;
        if (!payload) return;
        if (
            typeof payload.width === "number" &&
            Number.isFinite(payload.width) &&
            payload.width > 0 &&
            typeof payload.height === "number" &&
            Number.isFinite(payload.height) &&
            payload.height > 0
        ) {
            this.dimensions.set(context, { width: payload.width, height: payload.height });
        }
        if (payload.controller) {
            this.controllers.set(context, payload.controller);
        }
    }

    public async dispatch(event: StreamDockEvent<TSettings>): Promise<void> {
        const { context, payload, action } = event;
        if (action) {
            Actions.contextActions.set(context, action);
        }
        this.captureMetadata(event);

        switch (event.event) {
            case "willAppear": {
                this.data[context] = Object.assign({ ...this.defaultSettings }, payload?.settings);
                await this.handlers._willAppear?.(event);
                break;
            }
            case "didReceiveSettings": {
                this.data[context] = Object.assign({ ...this.defaultSettings }, payload?.settings);
                await this.handlers._didReceiveSettings?.(event);
                break;
            }
            case "willDisappear": {
                await this.handlers._willDisappear?.(event);
                delete this.data[context];
                this.dimensions.delete(context);
                this.controllers.delete(context);
                Actions.piContexts.delete(context);
                Actions.contextActions.delete(context);
                break;
            }
            case "propertyInspectorDidAppear": {
                Actions.currentAction = action ?? null;
                Actions.currentContext = context;
                if (action) {
                    Actions.piContexts.set(context, action);
                }
                await this.handlers._propertyInspectorDidAppear?.(event);
                break;
            }
            case "propertyInspectorDidDisappear": {
                Actions.piContexts.delete(context);
                if (Actions.currentContext === context) {
                    Actions.currentContext = null;
                    Actions.currentAction = null;
                }
                await this.handlers.propertyInspectorDidDisappear?.(event);
                break;
            }
            case "keyDown":
                await this.handlers.keyDown?.(event);
                break;
            case "keyUp":
                await this.handlers.keyUp?.(event);
                break;
            case "dialDown":
                await this.handlers.dialDown?.(event);
                break;
            case "dialUp":
                await this.handlers.dialUp?.(event);
                break;
            case "dialRotate":
                await this.handlers.dialRotate?.(event);
                break;
            case "touchTap":
                await this.handlers.touchTap?.(event);
                break;
            case "touchEvent":
                await this.handlers.touchEvent?.(event);
                break;
            case "titleParametersDidChange":
                await this.handlers.titleParametersDidChange?.(event);
                break;
            case "sendToPlugin":
                await this.handlers.sendToPlugin?.(event as StreamDockEvent<TSettings, Record<string, unknown>>);
                break;
            default:
                break;
        }
    }
}

export class Plugins<TGlobalSettings = Record<string, unknown>> {
    private static instance: Plugins | null = null;
    public static language = "en";
    public static globalSettings: Record<string, unknown> = {};

    public readonly pluginDir = pluginDir;
    public readonly pluginRootDir = path.resolve(pluginDir, "..");
    private readonly ws!: WebSocket;
    private readonly uuid!: string;
    private readonly actionRegistry = new Map<string, Actions<never>>();
    private getGlobalSettingsSent = false;

    public didReceiveGlobalSettings?: (settings: TGlobalSettings) => void;
    public deviceDidConnect?: (data: Record<string, unknown>) => void;
    public deviceDidDisconnect?: (data: Record<string, unknown>) => void;
    public systemDidWakeUp?: (data: Record<string, unknown>) => void;

    constructor() {
        if (Plugins.instance) {
            return Plugins.instance as Plugins<TGlobalSettings>;
        }
        const args = parseLaunchArgs(process.argv);
        Plugins.language = args.language;
        this.uuid = args.uuid;

        this.ws = new WebSocket(`ws://127.0.0.1:${args.port}`);
        this.ws.on("open", () => {
            this.sendRaw({ uuid: this.uuid, event: args.registerEvent });
        });
        this.ws.on("close", () => {
            process.exit(0);
        });
        this.ws.on("error", (err) => {
            log.error("StreamDock WebSocket error:", err);
        });
        this.ws.on("message", (raw) => {
            if (!this.getGlobalSettingsSent) {
                this.getGlobalSettingsSent = true;
                this.getGlobalSettings();
            }
            let data: StreamDockEvent;
            try {
                data = JSON.parse(raw.toString()) as StreamDockEvent;
            } catch (err) {
                log.error("Failed to parse StreamDock message:", err);
                return;
            }

            if (data.event === "didReceiveGlobalSettings") {
                const settings = (data.payload?.settings ?? {}) as TGlobalSettings;
                Plugins.globalSettings = settings as Record<string, unknown>;
                this.didReceiveGlobalSettings?.(settings);
            } else if (data.event === "deviceDidConnect") {
                this.deviceDidConnect?.(data as unknown as Record<string, unknown>);
            } else if (data.event === "deviceDidDisconnect") {
                this.deviceDidDisconnect?.(data as unknown as Record<string, unknown>);
            } else if (data.event === "systemDidWakeUp") {
                this.systemDidWakeUp?.(data as unknown as Record<string, unknown>);
            }

            const shortAction = data.action?.split(".").pop();
            if (shortAction) {
                const handler = this.actionRegistry.get(shortAction);
                if (handler) {
                    void handler.dispatch(data as StreamDockEvent<never>).catch((err) => {
                        log.error(`Action "${shortAction}" handler error for "${data.event}":`, err);
                    });
                }
            }
        });

        Plugins.instance = this as unknown as Plugins;
    }

    public registerAction<TSettings extends object>(shortName: string, action: Actions<TSettings>): Actions<TSettings> {
        this.actionRegistry.set(shortName, action as unknown as Actions<never>);
        return action;
    }

    private sendRaw(msg: Record<string, unknown>): void {
        if (this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(msg));
        }
    }

    public setGlobalSettings(payload: TGlobalSettings): void {
        Plugins.globalSettings = payload as Record<string, unknown>;
        this.sendRaw({
            event: "setGlobalSettings",
            context: this.uuid,
            payload
        });
    }

    public getGlobalSettings(): void {
        this.sendRaw({
            event: "getGlobalSettings",
            context: this.uuid
        });
    }

    public setTitle(context: string, title: string, target = 0): void {
        this.sendRaw({
            event: "setTitle",
            context,
            payload: { target, title }
        });
    }

    public setImage(context: string, image: string, target = 0): void {
        this.sendRaw({
            event: "setImage",
            context,
            payload: { target, image }
        });
    }

    public setState(context: string, state: number): void {
        this.sendRaw({
            event: "setState",
            context,
            payload: { state }
        });
    }

    public setSettings<TSettings extends object>(context: string, payload: TSettings): void {
        this.sendRaw({
            event: "setSettings",
            context,
            payload
        });
    }

    public showAlert(context: string): void {
        this.sendRaw({ event: "showAlert", context });
    }

    public showOk(context: string): void {
        this.sendRaw({ event: "showOk", context });
    }

    public sendToPropertyInspector(payload: unknown, targetContext?: string, targetAction?: string): void {
        if (targetContext) {
            const action = targetAction ?? Actions.piContexts.get(targetContext) ?? Actions.contextActions.get(targetContext);
            if (!action) return;
            this.sendRaw({
                event: "sendToPropertyInspector",
                action,
                context: targetContext,
                payload
            });
            return;
        }

        if (Actions.piContexts.size > 0) {
            for (const [ctx, action] of Actions.piContexts.entries()) {
                this.sendRaw({
                    event: "sendToPropertyInspector",
                    action,
                    context: ctx,
                    payload
                });
            }
            return;
        }

        if (Actions.currentContext && Actions.currentAction) {
            this.sendRaw({
                event: "sendToPropertyInspector",
                action: Actions.currentAction,
                context: Actions.currentContext,
                payload
            });
        }
    }

    public openUrl(url: string): void {
        this.sendRaw({ event: "openUrl", payload: { url } });
    }

    public logMessage(message: string): void {
        this.sendRaw({ event: "logMessage", payload: { message } });
    }
}
