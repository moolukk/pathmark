<div align="center">
  <img src="./public/icons/icon-128.png" width="76" height="76" alt="PathMark Logo" />
  <h1>PathMark</h1>
  <p>
    <strong>High signal-to-noise screen recorder &amp; spatial annotator built for product walkthroughs and AI Agents.</strong>
  </p>
  <p>
    <a href="https://github.com/moolukk/pathmark/actions/workflows/ci.yml">
      <img src="https://github.com/moolukk/pathmark/actions/workflows/ci.yml/badge.svg" alt="CI" />
    </a>
    <a href="https://github.com/moolukk/pathmark/releases">
      <img src="https://img.shields.io/github/v/release/moolukk/pathmark?color=0f172a" alt="Release" />
    </a>
    <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-3b82f6" alt="Chrome Manifest V3" />
    <img src="https://img.shields.io/badge/TypeScript-Strict-2563eb" alt="TypeScript" />
    <a href="./LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-10b981" alt="MIT License" />
    </a>
  </p>
  <p>
    <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
  </p>
</div>

---

## Overview

Traditional screen recordings are low signal-to-noise: engineers and AI Agents have to scrub through minutes of video just to locate a single UI bug or copy issue.

**PathMark** is a 100% local-first Chrome extension (zero backend, zero telemetry) that lets you press **`Alt+A`** anytime during a product walkthrough to freeze the frame, draw crisp red boxes (plus irreversible privacy blur), attach per-box notes, and immediately return to browsing. When you finish, PathMark generates a structured **Markdown timeline report + MP4 video + full-DPI annotated screenshots** — ready to drop straight into Claude / Cursor / Codex / Antigravity or a GitHub Issue.

<p align="center">
  <img src="./docs/screenshots/demo.gif" alt="PathMark 12-Second Walkthrough Demo" width="96%" />
</p>

<p align="center">
  <img src="./docs/screenshots/annotator-en.png" alt="PathMark Frosted Glass Annotator" width="96%" />
</p>

<p align="center">
  <img src="./docs/screenshots/review-en.png" alt="PathMark Playback and Export Workbench" width="96%" />
</p>

---

## Features

- **Instant Freeze-Frame Annotation (`Alt+A`)**: Freezes hover menus, tooltips, and animations at the exact millisecond you hit `Alt+A` (macOS `Option+A`). Built on native Top Layer (`<dialog>.showModal()` & `popover="manual"`), so it stays above Radix, Shadcn, and native `<dialog>` modals.
- **Multi-Box & Privacy Blur on One Frame**: Draw multiple draggable/resizable red boxes (`#1.1`, `#1.2`, ...) with independent per-box notes, plus irreversible mosaic blur boxes to redact emails, keys, or user data.
- **Auto DOM Context Extraction**: Automatically inspects the host DOM under your red box to capture a compact CSS selector, element tag, role/type, and visible text — giving AI Agents an instant pointer into your codebase.
- **Pause, Resume & Discard**: Pause/resume recording anytime with automatic paused-duration subtraction so timestamps stay 1:1 aligned with video playback; discard aborted takes without cluttering history.
- **Native MP4 Recording + Click Ripples + Optional Mic**: Uses Chrome's native `video/mp4` hardware encoding (falls back to WebM with EBML duration patching), shows subtle click ripples during playback, and supports optional microphone narration.
- **One-Click High-SNR Export**: Copy any single annotated PNG straight to clipboard (`Cmd+V` into AI chat or Slack/Feishu), copy Markdown, or download a complete ZIP bundle (`report.md` + `recording.mp4` + `screenshots/*.png`).

---

## Installation

### Option 1: Download Pre-Built Release (No Node.js Required)

1. Download the latest `pathmark-v*-chrome.zip` from [**GitHub Releases**](https://github.com/moolukk/pathmark/releases).
2. Unzip the archive to a local folder.
3. Open `chrome://extensions/` in Chrome, toggle **Developer mode** (top right), click **Load unpacked**, and select the unzipped folder.

### Option 2: Build from Source

Requires Node.js `>= 20`.

```bash
git clone https://github.com/moolukk/pathmark.git
cd pathmark
npm install
npm run build
```

Then open `chrome://extensions/`, enable **Developer mode**, click **Load unpacked**, and select the `dist/` directory.

---

## What AI Agents Receive (`report.md`)

Every exported ZIP contains:

```text
pathmark-20261201-160213/
├── report.md               # Structured timeline + DOM context + notes
├── recording.mp4           # Full walkthrough video (MP4 or WebM fallback)
└── screenshots/
    ├── 01-00m04s.png       # Full-DPI keyframe with red boxes & mosaic redaction
    └── 02-00m19s.png
```

Example excerpt from `report.md`:

```markdown
### #1 · [00:04] Submit button lacks a loading state

- **时间戳**: `00:04` (4.2s)
- **页面 URL**: https://app.example.com/billing
- **页面标题**: Acme Billing — Checkout
- **红框坐标**: `x=196, y=428, w=472, h=64` (视口 `1280x800`，含 1 处打码)
- **目标元素**: `<button>` `#checkout-submit` · 文案 "Pay $49 / month"
- **关键帧截图**:

![#1 [00:04]](./screenshots/01-00m04s.png)

**问题/观察备注**:
> Submit button lacks a loading state — double clicks trigger duplicate charge requests.
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt+A` (macOS: `Option+A`) | Freeze current viewport and enter box annotation mode |
| `Alt+Shift+A` | Global browser command fallback to trigger annotation |
| `Enter` | Save annotation and immediately return to normal page interaction |
| `Shift+Enter` | Insert a newline inside the annotation note |
| `Esc` | Cancel annotation without saving |

---

## Architecture

```text
src/
├── background/index.ts      # MV3 Service Worker: session state machine, tabCapture, captureVisibleTab
├── recorder/engine.ts       # Shared MediaRecorder -> IndexedDB chunk writer (MP4 / WebM)
├── offscreen/index.ts       # Single-tab capture via chrome.tabCapture + optional mic
├── studio/index.ts          # Window/screen capture via getDisplayMedia + mic mixing
├── content/
│   ├── hud.ts               # Top-Layer frosted glass HUD (timer, pause, annotate, stop, discard)
│   ├── annotator.ts         # Native <dialog>.showModal() multi-box + blur + per-box notes
│   ├── compositor.ts        # Full-DPI Canvas compositor (irreversible mosaic + red callouts)
│   ├── dom-inspector.ts     # Compact selector & text extractor underneath selection box
│   └── ripple.ts            # Lightweight click ripple overlay during recording
├── popup/index.ts           # Extension popup launcher & session history
├── review/index.ts          # Playback workbench, timestamp seeking, clipboard image copy, ZIP export
└── shared/                  # IndexedDB storage, Markdown generator, JSZip bundler, WebM duration patcher
```

---

## Development & Testing

```bash
# Typecheck + production build
npm run build

# Unit tests (Vitest)
npm run test:unit

# End-to-end tests in real Chromium (tabCapture + getDisplayMedia + ZIP verification)
npm run test:e2e

# Package dist/ into release/pathmark-v0.1.0-chrome.zip
npm run pack
```

---

## Privacy & License

- **100% Local-First**: PathMark has no backend server, no analytics, and makes zero network requests. Recordings and screenshots are stored solely in your browser's local IndexedDB until you export or delete them.
- Released under the [MIT License](./LICENSE).
