# How Shiru Fits Together

Concise architecture map of `D:/Projekty/Shiru` (checked against the repository layout on **2026-12-11**). For owner rules see [`../active-rules.md`](../active-rules.md); for UI tokens and recipes see [`../../design-canvas.md`](../../design-canvas.md).

## Top-Level Folders

| Folder | Role |
|---|---|
| `common/` | Shared Svelte UI (`routes/`, `components/`, `modals/`) and core app logic (`modules/`), bundled by webpack (`common/webpack.config.cjs`). |
| `common/modules/seasonal/` | Seasonal Home, airing schedule, delay notices, automatic downloads (`grab/`), and **My calendar** (`watchCalendar*.js`). |
| `common/modules/library/` | Personal media Library aggregation, filtering, sorting, actions, and folder watching. |
| `common/modules/remoteServer/` & `lanSync/` | Remote Companion Host client, NAS/media-server adapters, TV casting, offline cache, and PC ↔ Mobile LAN sync. |
| `common/modules/w2g/` & `syncplay/` | Watch Together lobby client (relay + P2P fallback + ephemeral download cleanup) and Syncplay protocol/sync guard. |
| `electron/` | Desktop shell (`electron/src/main/` IPC, `libmpv` bridge, `remoteHost/` HTTP/SSE server, `lanSync/` discovery/service, Usenet/PAR2, auto-updater). |
| `capacitor/` | Android Phone & Android TV Capacitor shell (`capacitor/android/app/src/main/java/watch/shiru/`, native `MpvPlayer.kt`, `RemoteDiscovery.java`, `MainActivity.java`, WebView polyfills). |
| `client/` | BitTorrent / WebTorrent download engine integration. |
| `vendor/` | `electron-libmpv` vendored N-API native addon bridging `libmpv` into Electron `sharedTexture` zero-copy rendering. |
| `watch-worker/` & `signal-worker/` & `artwork-worker/` | Cloudflare Workers for Watch Together relay (`wss://watch.anithing.moe`), WebRTC signaling, and artwork proxy. |
| `turn-server/` | Standalone Go RFC 5766 TURN relay (`shiru-turn`) for Watch Together direct file sharing across strict NAT/CGNAT. |
| `scripts/` | Automated test suites (`pnpm test`), offline Electron + `libmpv` E2E (`e2e-app-electron.mjs`, `e2e-sync-electron.mjs`, `e2e-external-services-electron.mjs`), hardware smoke (`hardware-release-smoke.mjs`), `smoke.mjs`, and update signing tools. |
| `docs/` | `design-canvas.md`, `testing-status.md`, `foundation/`, `signing-updates.md`, `extension-list-protocol.md`. |

## Key Code Seams & Conventions

- **Release sources:** `common/modules/seasonal/grab/releaseIndexClient.js` defaults `RELEASE_INDEX_DEFAULT_URL = ''` (hosted `anime.anithing.moe` decommissioned). Fresh installs pre-add `gh:AitsukiNakuru67/shiru-extensions` disabled by default (`Settings → Extensions`), and users can configure extensions or a custom release server URL.
- **Settings defaults & migrations:** General defaults live in `common/modules/util.js` (`defaults`), loaded by `common/modules/settings.js`; Seasonal defaults live in `common/modules/seasonal/defaults.js`. One-time migrations for existing installs live in `common/modules/settingsMoves.js`.
- **Viewer wording & dates:** Plain-language strings live in `common/modules/plainWords.js` (pinned by `scripts/plain-words-selftest.mjs` and UI Kit text selftests); dates/times format via `common/modules/humanDate.js` + `common/modules/windowsPatterns.js`.
- **UI Kit & Design Canvas:** Live interactive showcase lives in `common/routes/showcase/` (`DesignCanvasScene.svelte` imports live `NOTE_HUES` from `common/modules/animeNotesCore.js`, guarded by `scripts/design-canvas-selftest.mjs`).
- **Upstream merge hygiene:** Keep new functionality in dedicated files with minimal seams in upstream files (`git cat-file -e e5c17df6:<path>` identifies upstream-origin files). Keep the 5 unused upstream files (`TorrentResults.svelte`, `TrailerModal.svelte`, `NotificationCard.svelte`, `NotificationCardSk.svelte`, `torrentManager/components/TorrentCard.svelte`) intact to ease upstream merges.

## Testing & Verification Tiers

1. **Fast Node & Guard Tier (`pnpm test`):** 11 groups covering unit/module logic, Svelte compilation (`scripts/svelte-compile-selftest.mjs`), Design Canvas token invariants (`scripts/design-canvas-selftest.mjs`), Android/WebView guards (`scripts/android-guards-selftest.mjs`), and offline app logic E2E (`scripts/app-e2e-selftest.mjs`).
2. **Real Offline Electron + `libmpv` E2E (`pnpm test:e2e`):** `scripts/e2e-sync-electron.mjs` (Syncplay + Watch Together), `scripts/e2e-app-electron.mjs` (desktop GUI, Phone `406×904`, TV `960×540`, Remote Host, LAN sync, My calendar, persistence), and `scripts/e2e-external-services-electron.mjs` (AniList/MAL/GitHub full-stack loopback GUI). Runs headless in Daytona (`ari-app-e2e-node22` via `docs/foundation/autopilot/tools/boxq.py`) and GitHub Actions (`.github/workflows/main.yml`).
3. **Android Native Unit Tests:** `./gradlew :app:testDebugUnitTest` (run in `capacitor/android/` and CI `release-android`).
4. **Physical Hardware Release Smoke (`pnpm test:hardware`):** `scripts/hardware-release-smoke.mjs` installs the APK over ADB and verifies live 5-route navigation, D-pad, Pass 2 tokens, and zero ANRs/exceptions on physical Phone/TV.
5. **Foundation Integrity Check:** `python -I docs/foundation/check.py` (runs in CI).
