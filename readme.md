<div align="center">

# 🎵 nekoLyrics 喵 (`com.neko.streamdock.nekolyrics`)

[![Version](https://img.shields.io/badge/version-v2.0.1-blue.svg)](https://github.com/Schrodingers-Neko/nekoLyrics/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![StreamDock SDK](https://img.shields.io/badge/StreamDock_SDK-v3-5b9dff.svg)](https://github.com/MiraboxSpace/StreamDock-Plugin-SDK)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6.svg)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2B%20%7C%20macOS%2010.15%2B-lightgrey.svg)](#环境要求与安装)
[![GitHub Release](https://img.shields.io/github/v/release/Schrodingers-Neko/nekoLyrics?label=release)](https://github.com/Schrodingers-Neko/nekoLyrics/releases)

**[简体中文](#简体中文) | [English](#english)**

</div>

---

## 简体中文

高性能、跨平台的 **Mirabox Stream Dock** 实时同步歌词插件（`SDKVersion: 3`），基于 TypeScript 构建。为 **Stream Dock N4 Pro**（2.8 英寸触控条、10 个 LCD 按键与 4 个旋转编码器旋钮）深度优化，同时兼容标准 `Keypad` 与 `Card` 设备。

### 功能特性

* **全播放器通用支持：** Windows 端采用轻量级原生 C++17 WinRT SMTC 桥接程序（`MediaBridge.exe`），macOS 端采用 `mediaremote-adapter.pl` —— 无需内存读取或 DLL 注入即可支持 Spotify、Apple Music、foobar2000、浏览器等任意支持系统媒体控制的应用。
* **三源混合搜索：** 并行查询 **LRCLIB**、**网易云音乐** 与 **QQ 音乐**，结合 Damerau–Levenshtein 相似度评分与多时间戳 LRC 解析（支持 `[00:10.00][01:20.50]` 与 `[offset:]` 标签）。
* **Stream Dock N4 Pro 原生体验：**
  * **歌词显示喵（`Keypad` / `Card`）：** 读取 `SDKVersion: 3` 动态尺寸（`payload.width` × `payload.height`），自适应触控条与 LCD 按键；支持 **双行 / 渐变 / 滚动 / 单行** 四种动画、自定义颜色/彩虹渐变、系统字体选择、按字符宽度自适应排版与静音/暂停零帧去重。
  * **歌词控制喵（`Knob`）：** 专为 N4 Pro 旋钮打造的状态盘（透明背景 + 双极偏移进度条 + 本地化模式显示）；旋转实时微调歌词偏移，按压或轻触旋钮上方屏幕可执行自定义动作（切换模式 / 切换候选词 / 重置偏移 / 切换纯音乐）。
* **持久化单曲配置：** 将手动选择的歌词（**记住当前歌词 / 恢复自动**）、时间偏移与 **标记为纯音乐** 保存到系统用户数据目录（`%LOCALAPPDATA%\nekoLyrics` / `~/Library/Application Support/nekoLyrics`），更新或重装插件不丢失。
* **SMTC 应用过滤与 15 种语言：** 可在属性检查器中一键忽略指定媒体应用（如浏览器标签页）；完整支持官方 14 种 SDK 语言及阿拉伯语。

### 环境要求与安装

* **Stream Dock 客户端：** 推荐 `v3.10.200+`（完整支持 `SDKVersion: 3` 动态画布尺寸；内置 Node 20 最低需 `v3.10.188.226+`）。
* **操作系统：** Windows 10 及以上 / macOS 10.15 及以上（macOS 端通过 `mediaremote-adapter` 提供支持，暂未在物理 Mac 上实机测试；若从 GitHub Releases 下载触发 Gatekeeper 拦截，请在「隐私与安全性」中放行或清除 quarantine 属性）。
* **安装方法：** 从 [Releases](https://github.com/Schrodingers-Neko/nekoLyrics/releases) 下载 `com.neko.streamdock.nekolyrics.sdPlugin`（或通过 `npm run package` 本地打包），双击导入后重启 Stream Dock 即可。

### 开发与打包

```bash
npm install
npm run typecheck
npm run lint
npm run validate:locales
npm test
npm run package   # 生成可分享安装包：release/com.neko.streamdock.nekolyrics.sdPlugin
npm run dev       # 构建并热更新安装到本地 StreamDock 插件目录
```

### 未来计划

* **更多中文歌词源（酷狗 / 酷我 / 汽水音乐）：** 在 LRCLIB、网易云与 QQ 音乐之外提供更多可选候选歌词源。
* **本地 `.lrc` 歌词导入：** 在属性检查器中手动导入本地 `.lrc` 文件并绑定至当前曲目。
* **StreamDock Craft 桌面组件支持：** 适配 Mirabox StreamDock Craft 桌面悬浮窗口宿主（`isCraft` / 动态 `ActionGeometry`）。

### 许可证与致谢

* 本项目基于 [MIT License](LICENSE) 开源。
* macOS 媒体信息桥接使用 [mediaremote-adapter](https://github.com/ungive/mediaremote-adapter)（BSD-3-Clause）。

---

## English

A high-performance, cross-platform synced lyrics plugin for the **Mirabox Stream Dock** (`SDKVersion: 3`), built in TypeScript with first-class support for the **Stream Dock N4 Pro** (2.8" Control Bar, 10 LCD keys, and 4 rotary knobs), as well as standard `Keypad` and `Card` devices.

### Features

* **Universal Player Support:** Uses a lightweight native C++17 WinRT SMTC bridge on Windows (`MediaBridge.exe`) and `mediaremote-adapter.pl` on macOS — works with Spotify, Apple Music, foobar2000, browsers, and more without memory reading or DLL injection.
* **Triple-Source Hybrid Search:** Queries **LRCLIB**, **NetEase Cloud Music**, and **QQ Music** in parallel with Damerau–Levenshtein scoring and multi-timestamp LRC parsing (`[00:10.00][01:20.50]` and `[offset:]` tags).
* **Responsive N4 Pro Support:**
  * **Lyrics Display Meow (`Keypad` / `Card`):** Adapts dynamically to Control Bar strips and LCD keys via `SDKVersion: 3` dimensions (`payload.width` × `payload.height`) with 4 animation modes (`Double`, `Fade`, `Scroll`, `Single`), custom system fonts, Custom/Rainbow colors, per-glyph width fitting, and 0 FPS idle/paused frame deduplication.
  * **Lyrics Control Meow (`Knob`):** Dedicated rotary dial HUD for N4 Pro knobs (transparent background, bipolar offset gauge, localized mode label); `dialRotate` nudges lyric offset live, and `dialUp` / `touchTap` triggers your configured press action (`Cycle Mode`, `Next Candidate`, `Reset Offset`, or `Toggle Instrumental`).
* **Persistent Per-Track Overrides:** Remembers manual lyric selections (**Remember / Restore auto**), time offsets, and **Mark as Instrumental** flags in OS user-data storage (`%LOCALAPPDATA%\nekoLyrics` / `~/Library/Application Support/nekoLyrics`) across plugin updates.
* **SMTC App Filter & 15 Locales:** Ignore unwanted media apps (e.g., browsers) globally from the Property Inspector; localized across all 14 official Mirabox SDK locales plus Arabic.

### Requirements & Installation

* **Stream Dock App:** `v3.10.200+` recommended (`SDKVersion: 3` dynamic sizing; `v3.10.188.226+` minimum for built-in Node 20).
* **OS:** Windows 10+ or macOS 10.15+ (macOS support via `mediaremote-adapter` is included but not yet tested on physical Mac hardware; clear Gatekeeper quarantine if prompted on downloaded builds).
* **Install:** Download `com.neko.streamdock.nekolyrics.sdPlugin` from [Releases](https://github.com/Schrodingers-Neko/nekoLyrics/releases) (or build with `npm run package`), double-click to import into Stream Dock, and restart Stream Dock if upgrading from v1.

### Development & Packaging

```bash
npm install
npm run typecheck
npm run lint
npm run validate:locales
npm test
npm run package   # Outputs shareable installer at release/com.neko.streamdock.nekolyrics.sdPlugin
npm run dev       # Builds and hot-reloads into local StreamDock plugins directory
```

### Future Plans

* **Extra Chinese Lyric APIs (KuGou / KuWo / Soda Music):** Optional search/lyric fallback providers alongside LRCLIB, NetEase, and QQ Music for broader Chinese catalog coverage.
* **Local `.lrc` File Import:** Manual `.lrc` file picker / local lyric binding for offline or niche tracks not found online.
* **StreamDock Craft Widget Support:** Desktop widget host support (`isCraft` / dynamic `ActionGeometry` resize) for Mirabox StreamDock Craft.

### License & Acknowledgements

* Licensed under the [MIT License](LICENSE).
* macOS media sensing powered by [mediaremote-adapter](https://github.com/ungive/mediaremote-adapter) (BSD-3-Clause).
