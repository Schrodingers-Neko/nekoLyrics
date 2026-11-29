import fs from "node:fs";
import path from "node:path";

export class I18nService {
    private readonly cache = new Map<string, Record<string, string>>();
    private readonly rootDir: string;

    constructor(rootDir: string) {
        this.rootDir = rootDir;
    }

    private loadLocale(code: string): Record<string, string> | null {
        if (this.cache.has(code)) {
            return this.cache.get(code) ?? null;
        }
        const filePath = path.join(this.rootDir, `${code}.json`);
        if (!fs.existsSync(filePath)) {
            return null;
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
                Localization?: Record<string, string>;
            };
            const map = parsed.Localization ?? {};
            this.cache.set(code, map);
            return map;
        } catch {
            return null;
        }
    }

    public t(language: string, key: string, fallback?: string): string {
        const normalized = language.replace("-", "_");
        const base = normalized.split("_")[0] ?? "en";
        const candidates = [language, normalized, base, "en"];

        for (const candidate of candidates) {
            if (!candidate) continue;
            const table = this.loadLocale(candidate);
            const value = table?.[key];
            if (typeof value === "string" && value.length > 0) {
                return value;
            }
        }
        return fallback ?? key;
    }
}
