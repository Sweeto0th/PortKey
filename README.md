<p align="center">
  <img src="assets/logo.png" alt="Canon Events Story Porter" width="96" />
</p>

<h1 align="center">Canon Events Story Porter</h1>

<p align="center">
  <strong>Bidirectional, multi-platform Chrome &amp; Edge (Manifest V3) extension to Extract and Import interactive AI stories (text + images) across platforms.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.9.0-8b5cf6?style=flat-square" alt="Version 1.9.0" />
  <img src="https://img.shields.io/badge/Manifest-V3-34d399?style=flat-square" alt="Manifest V3" />
  <a href="https://discord.gg/ZgPkJuaQY">
    <img src="https://img.shields.io/badge/Discord-Join%20Community-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Discord" />
  </a>
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" />
</p>

---

> **Safety Guarantee:** Canon Events Story Porter **never** auto-clicks `Save`, `Publish`, or `Submit` on any platform. Visibility, content ratings, and publishing always remain under your manual control.

## Overview

**Canon Events Story Porter** lets AI story creators move interactive stories—including character sheets, keyword notes, opening scenarios, slash commands, stats, and images—between platforms using a single lossless `.json` / `.zip` package (`canon_story_package_v2`), with automatic per-platform optimization (`core/optimizer.js`).

### Credits & Community

- **Co-created with Nicu**, another AI creator.
- **Need help, updates, or more info?** Join us on Discord: **[https://discord.gg/ZgPkJuaQY](https://discord.gg/ZgPkJuaQY)**

---

## Supported Platforms (Auto-Detected by URL)

| Platform | Domains | Import | Extract | Images (ZIP) | Notes |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **OOC.ai** | `ooc.ai` | State engine: whole story in one press (starts added via builder, notes & commands merged by name, verified after) + typing fallback | Native 6-step | Title Image (Crop confirmed), scene images via Bulk upload (`Category_Situation.webp`, per start) | Over-limit fields are skipped & listed, never silently truncated. Genre, Visibility, and Save stay yours. |
| **EKA** | `eka.chat` | State engine: whole story in one press (scenarios, notes, commands merged; publish fields except Visibility / 18+) + typing fallback | Native 6-step + Fallback | Title Image (Profile image → Image settings), Media to Image Board (`Character_mood.webp`) | Over-limit fields are skipped & listed. Visibility, 18+ toggle, and Save draft stay yours. |
| **KAGESEKAI** | `kagesekai.ai` | Native resumable (`KIMP_ENGINE`) + per-step Fill (`Story`, `Casts`, `Media`, `Picker`, `Publish`) | Native | Yes | Auto-lowercases `{{user}}`, 30-word character summary clamp, external URL check. See [KAGESEKAI guide](platforms/kagesekai/README.md). |
| **ISEKAI ZERO** | `isekaizero.ai`, `isekaizero.com`, `isekai.world` | KAGESEKAI engine + per-step Fill (same storyline editor) | Native (KAGE extractor) | Yes | No Secret Mode on IZ. Content Rating reads `izRating` (`SFW` / `M17` / `+18`) from `kage.json`, otherwise left for you. |
| **WAKU** | `playwaku.app` | Unified WAKU state engine (all fields in one press + per-section Fill: `Basic`, `Prompt`, `Starts`, `Notes`, `Characters`, `Stats & Commands`) | Native (`WAKU Extractor`) | Portraits, scene images, cover | Supports Canon v2 `.json`/`.zip` and native WAKU `.md`/`.zip` archives. See [WAKU guide](platforms/waku/README.md). |

---

## Key Features

- **Lossless Master Format + Per-Platform Optimizer (`core/optimizer.js`)** — Keeps your source `canon_story_package_v2` JSON/ZIP untouched while automatically adapting character limits, field merges (`guideline` / reminders), `{{user}}` casing, genre mapping, KBs ↔ Cast conversion, and hashtag rules for the active site.
- **Dedicated Side Panel + Floating Panel** — Full-height Obsidian & Amethyst Side Panel for Drag & Drop, cover previews, queue switching, `⚡ Optimized` status badge, and live progress logs—plus a draggable floating panel anchored at bottom-right.
- **Dual-Compatible ZIP Layout** — Every exported `.zip` bundles both:
  - `story.json` + `images/` (`canon_story_package_v2`, superset of `ooc_story_package_v1`)
  - `story/story-fields.md` + `story/characters.md` + `story/kage.json` + `story/UPLOAD/` (native KAGESEKAI compatibility)
- **Built-in DOM Inspector** — If a platform changes its editor layout, open `Tools → Inspect DOM → Copy report` to capture a clean technical snapshot for troubleshooting.

---

## Installation (Chrome / Edge / Brave)

1. Download this repository (click **Code → Download ZIP** and unzip it, or `git clone` it) into a permanent folder on your computer.
2. Open `chrome://extensions` (or `edge://extensions`) in your browser.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the root folder containing `manifest.json`.
5. Refresh (**F5**) any already-open story creator tab.
6. Click the **Canon Events** icon in your browser toolbar → **Open Side Panel** (or use the floating panel at the bottom-right of supported sites).

---

## Quick Start

### Exporting (Extracting) a Story
1. Open your story in the creator/editor on any supported platform.
2. Open the **Side Panel** (or floating panel) and switch to the **Extract** tab.
3. Run the extraction and download either a `.json` (text only) or `.zip` (text + images).

### Importing a Story
1. Open a new or existing story editor on the target platform.
2. Drag & drop your `.json` or `.zip` archive into the **Import** tab.
3. Review any platform optimization notes or over-limit warnings.
4. Click **Fill / Import**, double-check the populated fields in the editor, and click **Save / Publish** yourself when ready.

---

## Project Structure

```text
.
├── manifest.json          # Chrome/Edge Manifest V3 configuration
├── background.js          # Service worker (CORS-free image fetch, side panel & RPC relay)
├── content_bridge.js      # Isolated-world bridge between page & extension UI
├── core/
│   ├── registry.js        # URL-based platform detection & adapter registry
│   ├── storage.js         # IndexedDB (media blobs & state) + UI storage
│   ├── dom.js             # Cross-platform React/Vue/Radix DOM primitives
│   ├── schema.js          # canon_story_package_v2 schema & JSON/ZIP converters
│   ├── optimizer.js       # Non-destructive per-platform projection engine
│   └── panel.js           # Draggable Shadow DOM floating panel
├── platforms/
│   ├── ooc/               # OOC.ai state engine, importer & extractor
│   ├── eka/               # EKA adapter, importer & state engine
│   ├── kagesekai/         # KAGESEKAI & ISEKAI ZERO resumable importer + extractor
│   ├── waku/              # WAKU unified state engine + extractor
│   └── generic/           # Reusable semantic adapter primitives
├── sidepanel/             # Chrome Side Panel UI
├── popup/                 # Toolbar popup UI
├── lib/jszip.min.js       # Bundled JSZip library (MIT/GPLv3)
├── assets/                # UI artwork
└── icons/                 # Extension icons
```

---

## Privacy & Permissions

Canon Events Story Porter runs **100% locally in your browser**:
- **No external servers, no analytics, no telemetry.**
- Story data and images stay in your browser's local storage / IndexedDB and exported files.
- `activeTab`, `tabs`, `sidePanel`, `storage`: used to detect the active creator tab, open the Side Panel, and persist your loaded story queue locally.
- `host_permissions`: used on supported story platforms and for CORS-free fetching of your own story's images when bundling `.zip` exports.

---

## Support & Community

For questions, bug reports, platform updates, or to chat with other AI story creators, join the Discord server:

**[https://discord.gg/ZgPkJuaQY](https://discord.gg/ZgPkJuaQY)**

---

## License

Released under the [MIT License](LICENSE). Third-party library `lib/jszip.min.js` is bundled under its own license (JSZip).
