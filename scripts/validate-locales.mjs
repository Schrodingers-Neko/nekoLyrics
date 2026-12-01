import fs from "node:fs";
import path from "node:path";

const REQUIRED_LOCALES = [
    "de", "el", "en", "es", "fr", "it", "ja",
    "ko", "pl", "pt", "ru", "tr", "zh_CN", "zh_HK"
];
const EXTRA_LOCALES = ["ar"];
const ALL_LOCALES = [...REQUIRED_LOCALES, ...EXTRA_LOCALES];
const REQUIRED_ACTION_UUIDS = [
    "com.neko.streamdock.nekolyrics.lyrics",
    "com.neko.streamdock.nekolyrics.knob",
    "com.neko.streamdock.nekolyrics.artwork"
];

export function validateLocales(rootDir = process.cwd()) {
    const errors = [];
    const enPath = path.join(rootDir, "en.json");
    if (!fs.existsSync(enPath)) {
        throw new Error("Missing reference locale en.json");
    }

    const enJson = JSON.parse(fs.readFileSync(enPath, "utf8"));
    const expectedKeys = Object.keys(enJson.Localization || {});

    for (const locale of ALL_LOCALES) {
        const filePath = path.join(rootDir, `${locale}.json`);
        if (!fs.existsSync(filePath)) {
            errors.push(`Missing locale file: ${locale}.json`);
            continue;
        }

        let parsed;
        try {
            parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        } catch (err) {
            errors.push(`Invalid JSON in ${locale}.json: ${err.message}`);
            continue;
        }

        for (const field of ["Name", "Description", "Category"]) {
            if (typeof parsed[field] !== "string" || !parsed[field].trim()) {
                errors.push(`${locale}.json missing top-level "${field}"`);
            }
        }

        for (const uuid of REQUIRED_ACTION_UUIDS) {
            if (!parsed[uuid] || typeof parsed[uuid].Name !== "string" || typeof parsed[uuid].Tooltip !== "string") {
                errors.push(`${locale}.json missing action localization for "${uuid}"`);
            }
        }

        const loc = parsed.Localization;
        if (!loc || typeof loc !== "object") {
            errors.push(`${locale}.json missing "Localization" object`);
            continue;
        }

        for (const key of expectedKeys) {
            if (typeof loc[key] !== "string" || !loc[key].trim()) {
                errors.push(`${locale}.json missing Localization key "${key}"`);
            }
        }
    }

    if (errors.length > 0) {
        throw new Error(`Locale validation failed:\n- ${errors.join("\n- ")}`);
    }

    return ALL_LOCALES;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
    const locales = validateLocales();
    console.log(`Validated ${locales.length} locales successfully.`);
}
