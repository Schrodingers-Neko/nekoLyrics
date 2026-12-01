# AGENTS.md — com.neko.streamdock.nekolyrics

Cross-platform, real-time synced lyrics and album artwork plugin for **Mirabox Stream Dock** (`SDKVersion: 3`), tailored for the **Stream Dock N4 Pro** (Control Bar, LCD keys, and 4 rotary knobs) as well as compatible `Card` / `Keypad` Stream Dock models.

## Architecture

| Layer | Location | Technology | Purpose |
| :--- | :--- | :--- | :--- |
| **Plugin Backend** | `src/plugin/` | TypeScript -> CJS (`esbuild`) on StreamDock's built-in Node 20 | WebSocket SDK v3 host comms, session state, lyrics search/sync, PNG shaper (`node:zlib`), SVG Tiny 1.2 rendering |
| **Property Inspector** | `src/pi/` | Vanilla TypeScript + dark CSS (`esbuild` IIFE) | Settings UI for `lyrics` (`propertyInspector/lyrics/`), `knob` (`propertyInspector/knob/`), and `artwork` (`propertyInspector/artwork/`) |
| **Shared Types** | `src/shared/types.ts` | TypeScript | Strict contracts (`GlobalSettings`, `LyricsActionSettings`, `KnobActionSettings`, `ArtworkActionSettings`, `TrackStatusPayload`, PI <-> plugin messages) |
| **Windows Bridge** | `windows-bridge-src/` | C++20 / WinRT SMTC + WIC (`/MT` static CRT) | Streams NDJSON track metadata, `LastUpdatedTime`-adjusted elapsed time, `sampledAtUnixMs`, app ID, and on-demand (`artwork=1`/`0` stdin) 256px PNG thumbnails to `stdout` |
| **OpenLyrics Client** | `src/plugin/media/openLyricsClient.ts` | Node 20 `fetch` SSE + RTT clock sync | Connects to `foo_openlyrics-furigana` (`127.0.0.1:27636`, Bearer auth, QPC clock calibration, `/v1/album-art`); raw tokens stay in Global Settings only |
| **macOS Bridge** | `plugin/bin/mediaremote-adapter.pl` + `plugin/build/MediaRemoteAdapter.framework/` | Perl + macOS MediaRemote | Streams NDJSON now-playing metadata (`stream --no-artwork`) + on-demand one-shot `get` + `sips` PNG scaling when artwork keys exist |
| **Locales** | Root `*.json` (15 files) | JSON | 14 required Mirabox SDK locales (`de`, `el`, `en`, `es`, `fr`, `it`, `ja`, `ko`, `pl`, `pt`, `ru`, `tr`, `zh_CN`, `zh_HK`) + `ar` |

### Actions Declared in `manifest.json`
1. `com.neko.streamdock.nekolyrics.lyrics` (`Controllers: ["Card"]`) — renders synced lyrics dynamically on Control Bar / Card surfaces using `payload.width` / `payload.height` (with legacy `touchbarWidth`/`touchbarHeight` fallback). Not exposed on LCD `Keypad` keys where multi-word lyrics are too small to read comfortably.
2. `com.neko.streamdock.nekolyrics.knob` (`Controllers: ["Knob"]`) — rotary dial HUD for N4 Pro; `dialRotate` adjusts lyric offset in real time, `dialUp` and bare `touchTap` invoke the configured press action.
3. `com.neko.streamdock.nekolyrics.artwork` (`Controllers: ["Keypad"]`) — renders album artwork on LCD keys (`cover-rounded`, `cover-square`, `cover-circle` + rotation, `contain`) via pure-TS `pngShaper` + SVG Tiny 1.2; enables bridge/`/v1/album-art` capture only while at least one artwork key is active.

## Commands

> **Windows PATH note:** If system `PATH` contains a stray `"` character before Node.js, sanitize it in PowerShell before running npm scripts:
> `$env:PATH = ($env:PATH -replace '"', '')`

```powershell
npm install              # Install TypeScript, esbuild, fflate, ESLint, ws, log4js
npm run typecheck        # Run tsc --noEmit
npm run lint             # Run ESLint across src/, scripts/, and tests/
npm run validate:locales # Verify all 15 locale JSON files and action UUID keys
npm test                 # Run unit tests via node --import tsx --test
npm run build            # Validate locales and bundle backend + PIs into dist/
npm run package          # Build and produce release/com.neko.streamdock.nekolyrics.sdPlugin (ZIP)
npm run dev              # Build and install into local StreamDock plugins folder
```

### Rebuilding `MediaBridge.exe` (Windows)
```powershell
cmd /c "`"C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat`" && cmake -S windows-bridge-src -B windows-bridge-src/build -G Ninja -DCMAKE_BUILD_TYPE=Release && cmake --build windows-bridge-src/build"
Copy-Item windows-bridge-src\build\MediaBridge.exe plugin\bin\MediaBridge.exe -Force
```

## Key Invariants & SDK v3 Rules

1. **Never store runtime lists or raw lyrics in `setSettings`:** `this.data[context]` holds user configuration only; send `TrackStatusPayload` to the PI via `sendToPropertyInspector`.
2. **Always clean up timers & bridge consumers:** Clear `setInterval` inside `dispose()` (`_willDisappear`) and stop the singleton `MediaBridgeService` via `stdin.end()` when the last context disappears.
3. **Never block the render loop:** Lyrics search runs asynchronously with `AbortSignal.timeout(4500)` and a `selectionGeneration` token to discard stale responses.
4. **Deduplicate `setImage` frames:** Skip sending unchanged SVGs when paused or when animations are settled in solid-color mode.
5. **SVG Tiny 1.2 compliance:** Always wrap SVG data URIs with `encodeURIComponent(svg)`, include `viewBox="0 0 W H"`, XML-escape both lyric text and `fontFamily`, and avoid `<style>`, `<filter>`, `<clipPath>`, or `<foreignObject>`.
6. **OS User-Data Cache:** Cache files, per-song offsets, manual lyric bindings, and instrumental flags live in `%LOCALAPPDATA%\nekoLyrics\tracks\` (Windows) or `~/Library/Application Support/nekoLyrics/tracks/` (macOS) keyed by cleaned `title + "\0" + artist` (excluding `bundleIdentifier`), with a 24h TTL on negative hits.
7. **Do not read compiled bundles:** Never open `dist/**/plugin/index.js` or `release/*` in the editor/agent.
8. **Lyrics Engine, Host & CI Notes:** Unified `sourcePriority` (`openlyrics`, `lrclib`, `netease`, `qqmusic`) + `enabledSources` arbitrates OpenLyrics SSE vs SMTC playback and ranks online results. Multi-variant normalization strips romanization under CJK and applies `variantPreference` (`original` | `secondary` | `locale`). `LyricsAnimator` uses font-family-aware glyph width estimation (`monospace` / `wide` / bold stroke) instead of relying on `textLength` (ignored by SVG Tiny 1.2), and `showWhenPaused` keeps paused lyrics visible. Requires Stream Dock `v3.10.188.226+` on Windows (`3.10.191.0421+` on macOS) for built-in Node 20 (`v3.10.200+` recommended for full SDK v3 sizing). CI/Release workflows build `ungive/mediaremote-adapter@v0.9.1` natively on `macos-latest` and keep `--no-artwork` on `stream` (artwork is requested on macOS only via one-shot `get` when an artwork key exists).
