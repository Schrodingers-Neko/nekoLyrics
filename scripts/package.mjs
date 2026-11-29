import fs from "node:fs";
import path from "node:path";
import { unzipSync, zipSync } from "fflate";
import { PLUGIN_ID, distDir } from "./build.mjs";

const rootDir = process.cwd();
const releaseDir = path.join(rootDir, "release");
const installerPath = path.join(releaseDir, PLUGIN_ID);

if (!fs.existsSync(distDir)) {
    throw new Error(`Build output missing at ${distDir}. Run npm run build first.`);
}

fs.mkdirSync(releaseDir, { recursive: true });

const MAC_FRAMEWORK_SYMLINKS = new Set([
    `${PLUGIN_ID}/plugin/build/MediaRemoteAdapter.framework/MediaRemoteAdapter`,
    `${PLUGIN_ID}/plugin/build/MediaRemoteAdapter.framework/Resources`,
    `${PLUGIN_ID}/plugin/build/MediaRemoteAdapter.framework/Headers`,
    `${PLUGIN_ID}/plugin/build/MediaRemoteAdapter.framework/Versions/Current`
]);

const MAC_EXECUTABLES = new Set([
    `${PLUGIN_ID}/plugin/build/MediaRemoteAdapter.framework/Versions/A/MediaRemoteAdapter`,
    `${PLUGIN_ID}/plugin/bin/mediaremote-adapter.pl`
]);

const entries = {};
function walk(currentDir, archivePrefix) {
    for (const item of fs.readdirSync(currentDir, { withFileTypes: true })) {
        const fullPath = path.join(currentDir, item.name);
        const relName = `${archivePrefix}/${item.name}`.replace(/\\/g, "/");
        if (MAC_FRAMEWORK_SYMLINKS.has(relName)) {
            const target = item.isSymbolicLink()
                ? fs.readlinkSync(fullPath)
                : fs.readFileSync(fullPath, "utf8").trim();
            entries[relName] = [
                new Uint8Array(Buffer.from(target, "utf8")),
                { os: 3, attrs: 0o120777 * 65536, level: 0 }
            ];
            continue;
        }
        if (item.isDirectory()) {
            walk(fullPath, relName);
            continue;
        }
        if (item.isFile()) {
            const bytes = new Uint8Array(fs.readFileSync(fullPath));
            if (MAC_EXECUTABLES.has(relName)) {
                entries[relName] = [bytes, { os: 3, attrs: 0o100755 * 65536 }];
            } else {
                entries[relName] = bytes;
            }
        }
    }
}

walk(distDir, PLUGIN_ID);

const zipped = zipSync(entries, { level: 6 });
fs.writeFileSync(installerPath, zipped);

// Read back and verify required archive structure
const verified = unzipSync(new Uint8Array(fs.readFileSync(installerPath)));
const keys = Object.keys(verified);
const requiredPaths = [
    `${PLUGIN_ID}/manifest.json`,
    `${PLUGIN_ID}/plugin/index.js`,
    `${PLUGIN_ID}/plugin/bin/MediaBridge.exe`,
    `${PLUGIN_ID}/plugin/bin/mediaremote-adapter.pl`,
    `${PLUGIN_ID}/plugin/build/MediaRemoteAdapter.framework/MediaRemoteAdapter`,
    `${PLUGIN_ID}/plugin/build/MediaRemoteAdapter.framework/Versions/Current`,
    `${PLUGIN_ID}/plugin/build/MediaRemoteAdapter.framework/Versions/A/MediaRemoteAdapter`,
    `${PLUGIN_ID}/propertyInspector/lyrics/index.html`,
    `${PLUGIN_ID}/propertyInspector/knob/index.html`,
    `${PLUGIN_ID}/en.json`,
    `${PLUGIN_ID}/zh_CN.json`,
    `${PLUGIN_ID}/el.json`,
    `${PLUGIN_ID}/tr.json`
];

for (const req of requiredPaths) {
    if (!keys.includes(req)) {
        throw new Error(`Packaged archive missing required entry: ${req}`);
    }
}

console.log(`Packaged installer (${keys.length} entries, ${zipped.byteLength} bytes): ${installerPath}`);
