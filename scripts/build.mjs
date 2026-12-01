import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";
import { validateLocales } from "./validate-locales.mjs";

export const PLUGIN_ID = "com.neko.streamdock.nekolyrics.sdPlugin";

const rootDir = process.cwd();
export const distDir = path.join(rootDir, "dist", PLUGIN_ID);

export async function buildPlugin() {
    console.log("Validating locales...");
    const locales = validateLocales(rootDir);

    if (fs.existsSync(distDir)) {
        fs.rmSync(distDir, { recursive: true, force: true });
    }

    const pluginOutDir = path.join(distDir, "plugin");
    const piLyricsDir = path.join(distDir, "propertyInspector", "lyrics");
    const piKnobDir = path.join(distDir, "propertyInspector", "knob");
    const piArtworkDir = path.join(distDir, "propertyInspector", "artwork");

    fs.mkdirSync(pluginOutDir, { recursive: true });
    fs.mkdirSync(piLyricsDir, { recursive: true });
    fs.mkdirSync(piKnobDir, { recursive: true });
    fs.mkdirSync(piArtworkDir, { recursive: true });

    console.log("Bundling backend (esbuild)...");
    await esbuild.build({
        entryPoints: [path.join(rootDir, "src", "plugin", "index.ts")],
        bundle: true,
        platform: "node",
        target: "node20",
        format: "cjs",
        minify: true,
        external: ["bufferutil", "utf-8-validate"],
        outfile: path.join(pluginOutDir, "index.js")
    });

    console.log("Bundling Property Inspectors (esbuild)...");
    await esbuild.build({
        entryPoints: [path.join(rootDir, "src", "pi", "lyrics.ts")],
        bundle: true,
        platform: "browser",
        target: "es2022",
        format: "iife",
        minify: true,
        outfile: path.join(piLyricsDir, "index.js")
    });

    await esbuild.build({
        entryPoints: [path.join(rootDir, "src", "pi", "knob.ts")],
        bundle: true,
        platform: "browser",
        target: "es2022",
        format: "iife",
        minify: true,
        outfile: path.join(piKnobDir, "index.js")
    });

    await esbuild.build({
        entryPoints: [path.join(rootDir, "src", "pi", "artwork.ts")],
        bundle: true,
        platform: "browser",
        target: "es2022",
        format: "iife",
        minify: true,
        outfile: path.join(piArtworkDir, "index.js")
    });

    fs.copyFileSync(path.join(rootDir, "src", "pi", "lyrics.html"), path.join(piLyricsDir, "index.html"));
    fs.copyFileSync(path.join(rootDir, "src", "pi", "knob.html"), path.join(piKnobDir, "index.html"));
    fs.copyFileSync(path.join(rootDir, "src", "pi", "artwork.html"), path.join(piArtworkDir, "index.html"));
    fs.copyFileSync(path.join(rootDir, "src", "pi", "style.css"), path.join(piLyricsDir, "style.css"));
    fs.copyFileSync(path.join(rootDir, "src", "pi", "style.css"), path.join(piKnobDir, "style.css"));
    fs.copyFileSync(path.join(rootDir, "src", "pi", "style.css"), path.join(piArtworkDir, "style.css"));

    const copyDir = (relSrc, relDest) => {
        const src = path.join(rootDir, relSrc);
        if (fs.existsSync(src)) {
            fs.cpSync(src, path.join(distDir, relDest), { recursive: true });
        }
    };

    copyDir("plugin/bin", "plugin/bin");
    copyDir("plugin/build", "plugin/build");
    copyDir("res", "res");

    fs.copyFileSync(path.join(rootDir, "manifest.json"), path.join(distDir, "manifest.json"));
    for (const locale of locales) {
        fs.copyFileSync(path.join(rootDir, `${locale}.json`), path.join(distDir, `${locale}.json`));
    }

    console.log(`Build complete: ${distDir}`);
    return distDir;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
    await buildPlugin();
}
