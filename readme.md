<div align="center">

# 🎵 nekoLyrics 喵 (`com.neko.streamdock.nekolyrics`)

[![Version](https://img.shields.io/badge/version-v2.1.0-blue.svg)](https://github.com/Schrodingers-Neko/nekoLyrics/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![StreamDock SDK](https://img.shields.io/badge/StreamDock_SDK-v3-5b9dff.svg)](https://github.com/MiraboxSpace/StreamDock-Plugin-SDK)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6.svg)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2B%20%7C%20macOS%2010.15%2B-lightgrey.svg)](#快速安装)
[![GitHub Release](https://img.shields.io/github/v/release/Schrodingers-Neko/nekoLyrics?label=release)](https://github.com/Schrodingers-Neko/nekoLyrics/releases)

**[简体中文](#简体中文) | [English](#english)**

</div>

---

## 简体中文

在你的 **Mirabox Stream Dock** 触控条或旋钮上实时显示同步歌词 —— 开箱即用，支持 Spotify、Apple Music、网易云、QQ 音乐、foobar2000 及浏览器等常见播放器。专为 **Stream Dock N4 Pro** 深度适配，也兼容支持 `Card` 触控条的 Stream Dock 设备。

### 预览

> 以下 SVG 预览由插件渲染引擎直接生成（示例曲目：Sān-Z & HOYO-MiX —— *预言 (feat. Gin Wigmore)*、*原色*、*ReDreaming Angel*）。

**触控条 —— 双行模式（彩虹渐变 · Georgia 字体 · 英文）**

![触控条双行彩虹模式预览](docs/previews/control-bar-double.svg)

**触控条 —— 渐变模式（纯白字体 · 中文）**

![触控条中文渐变模式预览](docs/previews/control-bar-zh-fade.svg)

**触控条 —— 滚动模式（自定义配色 · 日文）**

![触控条日文滚动模式预览](docs/previews/control-bar-ja-scroll.svg)

**触控条 —— 单行模式（彩虹渐变 · 英文）**

![触控条单行彩虹模式预览](docs/previews/control-bar-single.svg)

**旋钮状态盘（`Lyrics Control Meow`）**

![旋钮状态盘预览](docs/previews/knob-hud.svg)

### 主要功能

* **常见播放器都能用：** 自动读取系统正在播放的歌曲，无需任何插件或注入，打开播放器放歌就能显示歌词；支持直连 [foo_openlyrics-furigana](https://github.com/Schrodingers-Neko/foo_openlyrics-furigana) 本地实时共享接口，实现 foobar2000 毫秒级时钟同步与本地歌词优先读取。
* **自定义歌词源优先级与版本偏好：** 可自由排序并开关 **OpenLyrics**、**LRCLIB**、**网易云音乐**、**QQ 音乐** 四个歌词源，未匹配或无时间轴时自动顺延回退；自动过滤拼音 / 罗马音注音行，并支持切换 **原文 / 次选译文 / 优先匹配应用语言**（如按界面语言选择简/繁体或译文）。
* **多种样式随意挑：**
  * **歌词显示喵（`Card` 触控条）：** 自动适配触控条（`Card`）画布尺寸；支持 **双行 / 渐变 / 滚动 / 单行** 四种动画，支持自定义文字颜色、彩虹渐变、系统字体（含等宽/宽体字自适应防溢出），以及 **暂停时保持显示当前歌词** 开关。
  * **歌词控制喵（N4 Pro 旋钮）：** 旋转实时微调歌词快慢（时间偏移），按下或点击旋钮上方屏幕可一键切换模式、换下一版歌词、重置偏移或标记为纯音乐。
* **自动记住你的调整：** 为某首歌调过时间偏移、选定过歌词版本或标记过纯音乐后，插件会自动记住，以后重装或更新插件也不会丢失。
* **屏蔽指定播放器 & 15 种语言：** 可以在设置里一键忽略浏览器或特定应用，避免抢占歌词显示；界面支持简体中文、繁体中文、英文、日文等 15 种语言。

### 快速安装

1. 确认 **Stream Dock 客户端** 已更新至最新版本（建议 `v3.10.200+`；Windows 10+ / macOS 10.15+）。
2. 前往 [Releases 页面](https://github.com/Schrodingers-Neko/nekoLyrics/releases) 下载 `com.neko.streamdock.nekolyrics.sdPlugin`。
3. 双击安装包导入（如果是从 v1.x 升级，建议重启一次 Stream Dock），然后将 **歌词显示喵** 或 **歌词控制喵** 拖到你的设备上即可使用。

> **macOS 用户提示：** macOS 版暂未在物理 Mac 上实机测试。若从网上下载后系统提示无法打开，请在「系统设置 → 隐私与安全性」中点击允许运行。

### 未来计划

* **更多中文歌词源（酷狗 / 酷我 / 汽水音乐）**
* **支持导入本地 `.lrc` 歌词文件**
* **支持 StreamDock Craft 桌面悬浮组件**

<details>
<summary>开发者本地构建与测试</summary>

```bash
npm install
npm run typecheck
npm run lint
npm run validate:locales
npm test
npm run package   # 输出可分享安装包：release/com.neko.streamdock.nekolyrics.sdPlugin
npm run dev       # 构建并安装到本地 StreamDock 插件目录
```

</details>

### 许可证与致谢

* 本项目基于 [MIT License](LICENSE) 开源。
* macOS 媒体信息读取使用 [mediaremote-adapter](https://github.com/ungive/mediaremote-adapter)（BSD-3-Clause）。

---

## English

Show real-time synced lyrics right on your **Mirabox Stream Dock** Control Bar or rotary knobs — works out of the box with Spotify, Apple Music, foobar2000, local players, browsers, and more. Tailored for the **Stream Dock N4 Pro**, while supporting compatible `Card` Stream Dock models.

### Preview

> SVG previews rendered directly by `nekoLyrics`'s engine using *预言 (feat. Gin Wigmore)*, *原色*, and *ReDreaming Angel* by Sān-Z & HOYO-MiX.

**Control Bar — Double Line (Rainbow · Georgia · EN)**

![Control Bar Double Line Rainbow preview](docs/previews/control-bar-double.svg)

**Control Bar — Fade Mode (Solid White · ZH)**

![Control Bar Chinese Fade Mode preview](docs/previews/control-bar-zh-fade.svg)

**Control Bar — Scroll Mode (Custom Color · JA)**

![Control Bar Japanese Scroll Mode preview](docs/previews/control-bar-ja-scroll.svg)

**Control Bar — Single Line (Rainbow · EN)**

![Control Bar Single Line Rainbow preview](docs/previews/control-bar-single.svg)

**Rotary Knob HUD (`Lyrics Control Meow`)**

![Rotary Knob HUD preview](docs/previews/knob-hud.svg)

### Highlights

* **Works With Any Modern Player:** Reads what's currently playing directly from Windows or macOS — no player mods needed — plus optional direct SSE integration with [foo_openlyrics-furigana](https://github.com/Schrodingers-Neko/foo_openlyrics-furigana) for QPC-calibrated foobar2000 timing and local lyrics.
* **Source Priority & Lyric Variants:** Reorder and toggle **OpenLyrics**, **LRCLIB**, **NetEase Cloud Music**, and **QQ Music** with automatic fallback; automatically strips romanization lines under CJK lyrics and lets you choose **Original**, **Secondary / Translation**, or **Prefer App Language**.
* **Custom Looks & N4 Pro Controls:**
  * **Lyrics Display Meow (`Card` Control Bar):** Automatically scales to fit Control Bar (`Card`) dimensions, with 4 animation styles (**Double**, **Fade**, **Scroll**, **Single**), custom colors or rainbow gradients, font-aware overflow protection (including monospace/wide fonts), and an option to **keep showing lyrics when paused**.
  * **Lyrics Control Meow (N4 Pro Knob):** Turn the knob to nudge lyric timing live, and press or tap above the knob to switch styles, try the next lyric match, reset offset, or mark an instrumental track.
* **Remembers Your Tweaks:** Per-song timing offsets, pinned lyric choices, and instrumental flags are saved automatically across plugin updates.
* **App Ignore List & 15 Languages:** Easily hide unwanted apps (such as browsers) from taking over your display; localized in 15 languages.

### Quick Install

1. Make sure the **Stream Dock app** is up to date (`v3.10.200+` recommended; Windows 10+ or macOS 10.15+).
2. Download `com.neko.streamdock.nekolyrics.sdPlugin` from [Releases](https://github.com/Schrodingers-Neko/nekoLyrics/releases).
3. Double-click to install (restart Stream Dock if upgrading from v1), then drag **Lyrics Display Meow** or **Lyrics Control Meow** onto your device.

> **macOS note:** macOS support has not yet been tested on physical Mac hardware. If Gatekeeper blocks a downloaded build, allow it in **System Settings → Privacy & Security**.

### Future Plans

* **More Chinese lyric sources (KuGou / KuWo / Soda Music)**
* **Local `.lrc` file import**
* **StreamDock Craft desktop widget support**

<details>
<summary>Developer Build & Test Commands</summary>

```bash
npm install
npm run typecheck
npm run lint
npm run validate:locales
npm test
npm run package   # Outputs shareable installer at release/com.neko.streamdock.nekolyrics.sdPlugin
npm run dev       # Builds and reloads into local StreamDock plugins directory
```

</details>

### License & Acknowledgements

* Licensed under the [MIT License](LICENSE).
* macOS now-playing sensing powered by [mediaremote-adapter](https://github.com/ungive/mediaremote-adapter) (BSD-3-Clause).
