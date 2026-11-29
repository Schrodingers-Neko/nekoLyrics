import type { PiToPluginMessage, PluginToPiMessage } from "../shared/types.js";

export interface SdpiHandlers<TSettings extends object> {
    onSettings(settings: TSettings): void;
    onPluginMessage(message: PluginToPiMessage): void;
    onGlobalSettings?(settings: Record<string, unknown>): void;
}

interface ActionInfoArg {
    action?: string;
    context?: string;
}

interface AppInfoArg {
    application?: {
        language?: string;
    };
}

export class SdpiClient<TSettings extends object> {
    private ws: WebSocket | null = null;
    private uuid = "";
    private action = "";
    private settingsObj: TSettings | null = null;
    private settingsProxy: TSettings | null = null;
    private saveTimer: number | null = null;
    private langTable: Record<string, string> = {};

    constructor(private readonly handlers: SdpiHandlers<TSettings>) {}

    public install(): void {
        const connect = (
            port: string,
            uuid: string,
            registerEvent: string,
            appInfoRaw: string,
            actionInfoRaw: string
        ): void => {
            this.uuid = uuid;
            try {
                const actionInfo = JSON.parse(actionInfoRaw) as ActionInfoArg;
                this.action = actionInfo.action ?? "";
            } catch {
                this.action = "";
            }

            let language = "en";
            try {
                const appInfo = JSON.parse(appInfoRaw) as AppInfoArg;
                if (appInfo.application?.language) {
                    language = appInfo.application.language;
                }
            } catch {
                language = "en";
            }

            void this.loadTranslations(language);

            this.ws = new WebSocket(`ws://127.0.0.1:${port}`);
            this.ws.onopen = () => {
                this.ws?.send(JSON.stringify({ event: registerEvent, uuid: this.uuid }));
                this.sendToPlugin({ type: "requestState" });
            };
            this.ws.onmessage = (evt) => {
                let data: {
                    event?: string;
                    payload?: {
                        settings?: TSettings;
                    } & PluginToPiMessage;
                };
                try {
                    data = JSON.parse(String(evt.data));
                } catch {
                    return;
                }

                if (data.event === "didReceiveSettings" && data.payload?.settings) {
                    this.settingsObj = { ...data.payload.settings };
                    this.settingsProxy = new Proxy(this.settingsObj, {
                        get: (target, prop) => Reflect.get(target, prop),
                        set: (target, prop, value) => {
                            const ok = Reflect.set(target, prop, value);
                            if (ok) {
                                this.scheduleSaveSettings();
                            }
                            return ok;
                        }
                    });
                    const wrapper = document.querySelector<HTMLElement>(".sdpi-wrapper");
                    if (wrapper) {
                        wrapper.style.display = "block";
                    }
                    this.handlers.onSettings(this.settingsProxy);
                } else if (data.event === "sendToPropertyInspector" && data.payload) {
                    this.handlers.onPluginMessage(data.payload as PluginToPiMessage);
                } else if (data.event === "didReceiveGlobalSettings" && data.payload?.settings) {
                    this.handlers.onGlobalSettings?.(data.payload.settings as unknown as Record<string, unknown>);
                }
            };
        };

        const win = window as unknown as Record<string, unknown>;
        win.connectElgatoStreamDeckSocket = connect;
        win.connectSocket = connect;
    }

    public getSettings(): TSettings | null {
        return this.settingsProxy;
    }

    public updateSetting<K extends keyof TSettings>(key: K, value: TSettings[K]): void {
        if (!this.settingsProxy) return;
        this.settingsProxy[key] = value;
    }

    public sendToPlugin(payload: PiToPluginMessage): void {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.ws.send(JSON.stringify({
            event: "sendToPlugin",
            action: this.action,
            context: this.uuid,
            payload
        }));
    }

    private scheduleSaveSettings(): void {
        if (this.saveTimer !== null) {
            window.clearTimeout(this.saveTimer);
        }
        this.saveTimer = window.setTimeout(() => {
            this.saveTimer = null;
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.settingsObj) return;
            this.ws.send(JSON.stringify({
                event: "setSettings",
                context: this.uuid,
                payload: this.settingsObj
            }));
        }, 120);
    }

    public t(key: string, fallback?: string): string {
        const val = this.langTable[key];
        return typeof val === "string" && val.length > 0 ? val : (fallback ?? key);
    }

    private async loadTranslations(language: string): Promise<void> {
        const normalized = language.replace("-", "_");
        const base = normalized.split("_")[0] ?? "en";
        const candidates = [...new Set([language, normalized, base, "en"])];

        for (const candidate of candidates) {
            try {
                const res = await fetch(`../../${candidate}.json`);
                if (!res.ok) continue;
                const json = (await res.json()) as { Localization?: Record<string, string> };
                if (json.Localization) {
                    this.langTable = json.Localization;
                    this.applyDomTranslations();
                    return;
                }
            } catch {
                // Try next fallback candidate
            }
        }
    }

    private applyDomTranslations(): void {
        document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
            const key = el.dataset.i18n;
            if (!key) return;
            el.textContent = this.t(key, el.textContent ?? key);
        });
        document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-i18n-placeholder]").forEach((el) => {
            const key = el.dataset.i18nPlaceholder;
            if (!key) return;
            el.placeholder = this.t(key, el.placeholder);
        });
    }
}
