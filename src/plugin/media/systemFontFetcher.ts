import { exec } from "node:child_process";
import { log } from "../sdk/plugin.js";

let cachedFonts: string[] | null = null;
const FALLBACK_FONTS = [
    "Arial",
    "Helvetica",
    "PingFang SC",
    "Microsoft YaHei",
    "Segoe UI",
    "Courier New"
];

export function getSystemFonts(): Promise<string[]> {
    if (cachedFonts) {
        return Promise.resolve(cachedFonts);
    }

    if (process.platform !== "win32") {
        cachedFonts = FALLBACK_FONTS;
        return Promise.resolve(cachedFonts);
    }

    const cmd = "powershell -NoProfile -NonInteractive -Command \"$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; [System.Drawing.Text.InstalledFontCollection]::new().Families.Name\"";

    return new Promise((resolve) => {
        exec(cmd, { encoding: "utf8", maxBuffer: 2 * 1024 * 1024, timeout: 5000, windowsHide: true }, (err, stdout) => {
            if (err) {
                log.error("Font fetch error:", err.message);
                resolve(FALLBACK_FONTS);
                return;
            }
            const fonts = stdout
                .split(/\r?\n/)
                .map((f) => f.trim())
                .filter((f) => f.length > 0);
            if (fonts.length === 0) {
                resolve(FALLBACK_FONTS);
                return;
            }
            cachedFonts = [...new Set(fonts)].sort((a, b) => a.localeCompare(b));
            resolve(cachedFonts);
        });
    });
}
