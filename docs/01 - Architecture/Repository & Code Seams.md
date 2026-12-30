---
title: "Repository & Code Seams"
chapter: "01 - Architecture"
status: active
updated: "2026-12-19"
---

> [[Shiro Wiki]] › **Architecture** › Repository & Code Seams

# How Shiro Fits Together

Concise architecture map of `D:/Projekty/Shiru`. For owner rules see [[Active Owner Rules]]; for UI tokens see [[Design Canvas]]; for visual topology see [[Shiro Architecture.canvas]].

## Top-Level Folders

| Folder | Role |
| --- | --- |
| `common/` | Shared Svelte UI (`common/routes/`, `common/components/`, `common/modals/`), 4-layer CSS (`common/styles/`), and core app logic (`common/modules/`), bundled by `common/webpack.config.cjs`. |
| `common/modules/seasonal/` | Seasonal Home, airing schedule, delay notices, AutoGrab (`common/modules/seasonal/grab/`), and **My calendar** (`watchCalendar*.js`). |
| `common/modules/library/` | Personal media Library aggregation, filtering, sorting, actions, and folder watching. |
| `common/modules/remoteServer/` & `common/modules/lanSync/` | Remote Companion Host client, 6 NAS adapters, TV casting, offline cache, and PC <-> Mobile LAN sync. |
| `common/modules/w2g/` & `common/modules/syncplay/` | Watch Together lobby client (relay + P2P fallback + direct file share + ephemeral cleanup) and Syncplay protocol/sync guard. |
| `electron/` | Desktop shell (`electron/src/main/` IPC, `libmpv` bridge, `electron/src/main/remoteHost/` HTTP/SSE server, `electron/src/main/localIndex/`, `electron/src/main/lanSync/`, Usenet/PAR2, auto-updater). |
| `capacitor/` | Android Phone & TV Capacitor shell (`capacitor/android/app/src/main/java/watch/shiro/`, native `MpvPlayer.kt`, `RemoteDiscovery.java`, `MainActivity.java`, embedded `capacitor/src/background/localIndex.js`, WebView polyfills). |
| `client/` | BitTorrent / WebTorrent download engine integration + optional TorBox debrid client (`client/lib/torbox.js`). |
| `webos/` | Stream-only LG webOS TV companion shell (`webos/README.md`, HTML5 `<video>` + JASSUB via `common/modules/player/adapters/html5PlayerAdapter.js`). |
| `vendor/` | `electron-libmpv` vendored N-API native addon bridging `libmpv` into Electron `sharedTexture` zero-copy rendering. |
| `watch-worker/`, `signal-worker/`, `artwork-worker/` | Cloudflare Workers for Watch Together relay (`wss://watch.anithing.moe`), WebRTC signaling, and artwork proxy. |
| `turn-server/` | Production native C `coturn` Docker setup (`turn-server/coturn/`) plus hardened Go RFC 5766 TURN relay (`shiro-turn`) for Watch Together direct file sharing across strict NAT/CGNAT. |
| `extensions/` & `patches/` | Example source extension (`extensions/index.d.ts`, `extensions/sources/abstract.js`) and `pnpm` package patches. |
| `scripts/` | Offline test suites (`pnpm test`), offline Electron + `libmpv` E2E (`scripts/e2e-app-electron.mjs`, `scripts/e2e-sync-electron.mjs`, `scripts/e2e-external-services-electron.mjs`), hardware smoke (`scripts/hardware-release-smoke.mjs`), update signing tools, and foundation check/Daytona tooling (`scripts/foundation/`). |
| `docs/` | Obsidian documentation vault ([[Shiro Wiki]], `.canvas` maps, [[Design Canvas]], [[Active Owner Rules]], [[Testing & Live Verification]], [[Current State]], [[Open Work]]). |

Not in git: `.local/` (local scratch tools, logs, and artifacts that do not travel with clones).

## Key Code Seams & Conventions

- **Release sources:** `common/modules/seasonal/grab/releaseIndexClient.js` defaults `RELEASE_INDEX_DEFAULT_URL = ''` (hosted `anime.anithing.moe` decommissioned). Fresh installs ship with zero pre-installed extensions (`common/modules/extensions/defaultSources.js`); signed-in users are offered optional `gh:shiro-extensions/shiro-extensions` via `ExtensionPromptModal`.
- **Embedded local index:** Runs via `electron/src/main/localIndex/` on desktop and `capacitor/src/background/localIndex.js` on Android Phone (client logic and UI in `common/modules/extensions/localIndex.js` and `common/components/LocalIndexDock.svelte`).
- **Settings defaults, import & migrations:** General defaults live in `common/modules/util.js` (`defaults`), loaded by `common/modules/settings.js`; sanitized backup import lives in `common/modules/settingsImport.js`; Seasonal defaults live in `common/modules/seasonal/defaults.js`; one-time migrations live in `common/modules/settingsMoves.js`.
- **Companion TV Drop & subtitles:** QR companion file/subtitle/settings drop lives in `common/modals/TvDropModal.svelte` + `electron/src/main/remoteHost/dropPage.js`; shared online subtitle search & bundled subtitle fonts live in `common/components/OnlineSubtitleSearch.svelte`, `common/modules/player/onlineSubtitles.js`, `common/modules/player/subtitleFonts.js`, and `common/public/subtitle-fonts/`.
- **Viewer wording & dates:** Plain-language strings live in `common/modules/plainWords.js` (pinned by `scripts/plain-words-selftest.mjs`); dates/times format via `common/modules/humanDate.js` + `common/modules/windowsPatterns.js`.
- **UI Kit & Design Canvas:** Live interactive showcase lives in `common/routes/showcase/` (`common/routes/showcase/scenes/DesignCanvasScene.svelte` imports live `NOTE_HUES` from `common/modules/animeNotesCore.js`, guarded by `scripts/design-canvas-selftest.mjs`).
- **Upstream merge hygiene:** Keep new functionality in dedicated files with minimal seams in upstream files (`git cat-file -e e5c17df6:<path>` identifies upstream-origin files). Keep the 5 unused upstream files (`common/modals/torrent/components/TorrentResults.svelte`, `common/modals/TrailerModal.svelte`, `common/modals/notification/components/NotificationCard.svelte`, `common/components/skeletons/NotificationCardSk.svelte`, `common/routes/torrentManager/components/TorrentCard.svelte`) intact to ease upstream merges.

## Verification Tiers

See [[Testing & Live Verification]] for commands and coverage across all 5 gates (`check.py`, `pnpm test`, `pnpm test:e2e`, Android `:app:testDebugUnitTest`, and `pnpm test:hardware`).

---

| ← [[Product Overview]] | [[Shiro Wiki\|Wiki Index]] | [[Services & Edge Relays]] → |
| :--- | :---: | ---: |
