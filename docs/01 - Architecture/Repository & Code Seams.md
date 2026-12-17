---
title: "Repository & Code Seams"
chapter: "01 - Architecture"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Architecture** › Repository & Code Seams

# How Shiru Fits Together

Concise architecture map of `D:/Projekty/Shiru` (checked against the repository layout on **2026-12-17**). For owner rules see [[Active Owner Rules]]; for UI tokens and recipes see [[Design Canvas]]; for visual topology see [[Shiru Architecture.canvas]].

## Top-Level Folders

| Folder | Role |
| --- | --- |
| `common/` | Shared Svelte UI (`common/routes/`, `common/components/`, `common/modals/`) and core app logic (`common/modules/`), bundled by webpack (`common/webpack.config.cjs`). |
| `common/modules/seasonal/` | Seasonal Home, airing schedule, delay notices, automatic downloads (`common/modules/seasonal/grab/`), and **My calendar** (`watchCalendar*.js`). |
| `common/modules/library/` | Personal media Library aggregation, filtering, sorting, actions, and folder watching. |
| `common/modules/remoteServer/` & `common/modules/lanSync/` | Remote Companion Host client, NAS/media-server adapters, TV casting, offline cache, and PC ↔ Mobile LAN sync. |
| `common/modules/w2g/` & `common/modules/syncplay/` | Watch Together lobby client (relay + P2P fallback + ephemeral download cleanup) and Syncplay protocol/sync guard. |
| `electron/` | Desktop shell (`electron/src/main/` IPC, `libmpv` bridge, `electron/src/main/remoteHost/` HTTP/SSE server, `electron/src/main/lanSync/` discovery/service, Usenet/PAR2, auto-updater). |
| `capacitor/` | Android Phone & Android TV Capacitor shell (`capacitor/android/app/src/main/java/watch/shiru/`, native `MpvPlayer.kt`, `RemoteDiscovery.java`, `MainActivity.java`, WebView polyfills). |
| `client/` | BitTorrent / WebTorrent download engine integration. |
| `vendor/` | `electron-libmpv` vendored N-API native addon bridging `libmpv` into Electron `sharedTexture` zero-copy rendering. |
| `watch-worker/`, `signal-worker/`, `artwork-worker/` | Cloudflare Workers for Watch Together relay (`wss://watch.anithing.moe`), WebRTC signaling, and artwork proxy. |
| `turn-server/` | Standalone Go RFC 5766 TURN relay (`shiru-turn`) for Watch Together direct file sharing across strict NAT/CGNAT. |
| `extensions/` & `patches/` | Example source extension (`extensions/index.d.ts`, `extensions/sources/abstract.js`) and `pnpm` package patches. |
| `scripts/` | Automated test suites (`pnpm test`), offline Electron + `libmpv` E2E (`scripts/e2e-app-electron.mjs`, `scripts/e2e-sync-electron.mjs`, `scripts/e2e-external-services-electron.mjs`), hardware smoke (`scripts/hardware-release-smoke.mjs`), `scripts/smoke.mjs`, update signing tools, and foundation check/Daytona runner tooling (`scripts/foundation/`). |
| `docs/` | Obsidian documentation vault ([[Shiru Wiki]], `.canvas` maps, [[Design Canvas]], [[Active Owner Rules]], [[Testing & Live Verification]], [[Current State]], [[Open Work]]). |

Not in git: `.local/` (local scratch tools, logs, and archived artifacts that do not travel with clones).

## Key Code Seams & Conventions

- **Release sources:** `common/modules/seasonal/grab/releaseIndexClient.js` defaults `RELEASE_INDEX_DEFAULT_URL = ''` (hosted `anime.anithing.moe` decommissioned). Fresh installs ship with zero pre-installed extensions (`common/modules/extensions/defaultSources.js`); signed-in users are offered the optional `gh:AitsukiNakuru67/shiru-extensions` source via `ExtensionPromptModal`, and users can configure any extension or custom release server URL in `Settings → Extensions`.
- **Settings defaults & migrations:** General defaults live in `common/modules/util.js` (`defaults`), loaded by `common/modules/settings.js`; Seasonal defaults live in `common/modules/seasonal/defaults.js`. One-time migrations for existing installs live in `common/modules/settingsMoves.js`.
- **Viewer wording & dates:** Plain-language strings live in `common/modules/plainWords.js` (pinned by `scripts/plain-words-selftest.mjs` and UI Kit text selftests); dates/times format via `common/modules/humanDate.js` + `common/modules/windowsPatterns.js`.
- **UI Kit & Design Canvas:** Live interactive showcase lives in `common/routes/showcase/` (`common/routes/showcase/scenes/DesignCanvasScene.svelte` imports live `NOTE_HUES` from `common/modules/animeNotesCore.js`, guarded by `scripts/design-canvas-selftest.mjs`).
- **Upstream merge hygiene:** Keep new functionality in dedicated files with minimal seams in upstream files (`git cat-file -e e5c17df6:<path>` identifies upstream-origin files). Keep the 5 unused upstream files (`common/modals/torrent/components/TorrentResults.svelte`, `common/modals/TrailerModal.svelte`, `common/modals/notification/components/NotificationCard.svelte`, `common/components/skeletons/NotificationCardSk.svelte`, `common/routes/torrentManager/components/TorrentCard.svelte`) intact to ease upstream merges.

## Testing & Verification Tiers

1. **Fast Node & Guard Tier (`pnpm test`):** 11 groups covering unit/module logic, Svelte compilation (`scripts/svelte-compile-selftest.mjs`), Design Canvas token invariants (`scripts/design-canvas-selftest.mjs`), Android/WebView guards (`scripts/android-guards-selftest.mjs`), and offline app logic E2E (`scripts/app-e2e-selftest.mjs`).
2. **Real Offline Electron + `libmpv` E2E (`pnpm test:e2e`):** `scripts/e2e-sync-electron.mjs` (Syncplay + Watch Together), `scripts/e2e-app-electron.mjs` (desktop GUI, Phone `406×904`, TV `960×540`, Remote Host, LAN sync, My calendar, persistence), and `scripts/e2e-external-services-electron.mjs` (AniList/MAL/GitHub full-stack loopback GUI). Runs headless in Daytona (`ari-app-e2e-node22` via `scripts/foundation/autopilot/tools/boxq.py`) and GitHub Actions (`.github/workflows/main.yml`).
3. **Android Native Unit Tests:** `./gradlew :app:testDebugUnitTest` (run in `capacitor/android/` and CI `release-android`).
4. **Physical Hardware Release Smoke (`pnpm test:hardware`):** `scripts/hardware-release-smoke.mjs` installs the APK over ADB and verifies live 5-route navigation, D-pad, Pass 2 tokens, and zero ANRs/exceptions on physical Phone/TV.
5. **Foundation Integrity Check:** `python -I scripts/foundation/check.py` (runs in `.github/workflows/ci.yml` and `.github/workflows/main.yml`).

---

| ← [[Product Overview]] | [[Shiru Wiki\|Wiki Index]] | [[Services & Edge Relays]] → |
| :--- | :---: | ---: |
