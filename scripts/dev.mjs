import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PLUGIN_ID, buildPlugin } from "./build.mjs";

function getStreamDockPluginsDir() {
    if (process.platform === "win32") {
        const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
        return path.join(appData, "HotSpot", "StreamDock", "plugins");
    }
    if (process.platform === "darwin") {
        return path.join(os.homedir(), "Library", "Application Support", "HotSpot", "StreamDock", "plugins");
    }
    throw new Error(`Unsupported platform: ${process.platform}`);
}

function stopRunningPluginProcesses(onlyMediaBridge = false) {
    if (process.platform !== "win32") return;
    const script = onlyMediaBridge
        ? "Get-CimInstance Win32_Process -Filter \"Name = 'MediaBridge.exe'\" | Where-Object { $_.ExecutablePath -match 'neko\\.streamdock\\.nekolyrics' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
        : "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node20.exe' -and $_.CommandLine -match 'neko\\.streamdock\\.nekolyrics') -or ($_.Name -eq 'MediaBridge.exe' -and $_.ExecutablePath -match 'neko\\.streamdock\\.nekolyrics') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
    try {
        execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
            stdio: "ignore",
            windowsHide: true
        });
    } catch {
        // Ignore if no process was running
    }
}

function syncDirInPlace(srcDir, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        const srcPath = path.join(srcDir, entry.name);
        const destPath = path.join(destDir, entry.name);

        if (entry.isSymbolicLink()) {
            if (!fs.existsSync(destPath)) {
                fs.cpSync(srcPath, destPath, { recursive: true });
            }
            continue;
        }

        if (entry.isDirectory()) {
            syncDirInPlace(srcPath, destPath);
            continue;
        }

        if (entry.isFile()) {
            const nextBytes = fs.readFileSync(srcPath);
            if (fs.existsSync(destPath)) {
                try {
                    const prevBytes = fs.readFileSync(destPath);
                    if (prevBytes.equals(nextBytes)) {
                        continue;
                    }
                } catch {
                    // Proceed to overwrite
                }
            }
            if (entry.name.toLowerCase() === "mediabridge.exe") {
                stopRunningPluginProcesses(true);
            }
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

const builtDir = await buildPlugin();
const targetDir = path.join(getStreamDockPluginsDir(), PLUGIN_ID);

syncDirInPlace(builtDir, targetDir);
stopRunningPluginProcesses(false);

console.log(`Installed plugin in-place to: ${targetDir}`);
console.log("StreamDock will auto-relaunch the updated plugin (restart StreamDock if manifest.json changed).");
