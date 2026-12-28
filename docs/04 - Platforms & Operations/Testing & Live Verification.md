---
title: "Testing & Live Verification"
chapter: "04 - Platforms & Operations"
status: active
updated: "2026-12-24"
---

> [[Shiru Wiki]] › **Platforms & Operations** › Testing & Live Verification

# Shiru Testing & Live Verification Matrix

> **Last updated:** 2026-12-24 (local Warsaw time)
> **Scope:** Concise current verification status across **PC (Windows Electron + `libmpv`)**, **Physical Phone (POCO X6 Pro)**, **Physical Android TV (Xiaomi MiTV)**, and automated suites. Detailed Dec 17-18 per-suite run logs are archived in [[Hardware Verification Log 2026-12]].

---

## 1. Live Hardware Matrix (PC, Phone, Android TV)

Every row was exercised live on real builds with `0` uncaught JS exceptions and `0` Android ANRs.

| Feature Area | PC (Electron + `libmpv`) | Physical Phone (POCO X6 Pro) | Physical TV (Xiaomi MiTV) |
| --- | --- | --- | --- |
| **Playback (`libmpv` / `mpv-android`)** | Confirmed: local MKV, live WebTorrent + `Release Matcher` extension, HTTP 206 + sidecar subs, 300% Volume Boost (`R16`), Online Subtitles UI, MP4/GIF clip export (`KeyR`), A-B Loop (`KeyL`), Quick Actions (`KeyQ`), custom keybinds, `ManagerModal` (`KeyH`), Desktop PiP | Confirmed: LAN/local MKV, 1080p dual-audio deep-seek, `480p` live FFmpeg transcode (`0` orphan `ffmpeg`), touch-drag Miniplayer (`R13`), 300% Volume Boost & Match Frame Rate (`R16`), rotation/background recovery, MediaSession, native PiP, Airplane-Mode offline, direct BitTorrent | Confirmed: 1080p dual-audio deep-seek (`hwdec=no`, `vd-lavc-threads=4`), 300% Volume Boost & Match Frame Rate (`R16`), MediaSession, Anime4K fast shader, Online Subtitles UI, `480p` transcode (`0` orphan `ffmpeg`), `FLAG_KEEP_SCREEN_ON` |
| **Watch Together & Syncplay** | Confirmed: `wss://watch.anithing.moe` primary + P2P fallback (`signal.anithing.moe`), 3-device chaos + `Make host` + auto-takeover, WebRTC `directShare`, prompt-free ephemeral cleanup (`R15`), 2-PC Syncplay (`R15`) | Confirmed: 3-device W2G relay + P2P fallback, host-transfer reactivity, WebRTC `directShare`, in-player chat Gboard IME (Syncplay is PC-only) | Confirmed: 3-device W2G relay + P2P fallback, sub-frame `0.035 s` sync, WebRTC `directShare` (Syncplay is PC-only) |
| **Remote Companion, TV Cast & 6 NAS** | Confirmed: Built-in Remote Host (`401`, 6-digit PIN, Tailscale URL, HTTP 206 + `.ass`, FFmpeg `480p` transcode, Smart Storage Cleanup), TV `PixelCopy` PNG save, `202` TV download offload, 6 NAS adapters | Confirmed: PIN & Camera QR pairing, `480p` transcode + seek, embedded `localIndex`, `"Save next 3 offline"` + `autoDeleteOfflineWatched`, away-from-home Tailscale 5G failover + metered guard, full-screen `TvRemoteModal` + `Browse & Cast` | Confirmed: PIN & `shiru://pair` + native SSE, `480p` transcode, all 6 NAS backends (Jellyfin/Emby/Plex/Komga/Kavita/WebDAV), `nodejs-mobile` boot dormancy (`R18`), TV Launcher Watch Next & Preview Channel + deep-links |
| **My Calendar & LAN Sync** | Confirmed: Airing / My Calendar toggle, `WatchPlanModal` + shared schedules, older missed weeks + Undo, EOF & multi-ep completion, offline merge conflict banner, batch signed-out migration, UDP 41236 LAN sync + Remote Host `/remote/v1/profile` CRDT sync (`localNotes` listed & unlisted) | Confirmed: Responsive toolbar & bottom sheet, Android `LocalNotifications`, bidirectional PC <-> Phone LAN sync & offline tombstone merge, cross-account `shared` toggle, conflict banner | Confirmed: Single-row TV toolbar (`0` download controls, `R18`), D-pad navigation, TV reminders disabled, 3-device LAN sync + tombstone purge |
| **Library, Downloads, Settings & Modals** | Confirmed: Disk scan, `PlacedFiles` persistence, `DownloadDrawer` + `BulkGrabConfirmDialog` + AutoGrab catch-up/finale grace (`R10`), Simple & 9 Advanced Settings tabs, `DetailsModal` + YouTube trailers, `Reset to Defaults`, Desktop Gamepad, Dark/AMOLED `.ui-btn*` audit | Confirmed: 5-tab mobile bar, `RemoteDownloadsDrawer`, `R17` PC-vs-Phone download chooser, Simple & 7 Advanced Settings tabs (Usenet hidden `R11`), Search `"My anime"` filter (`R16`), launcher shortcuts, Dark/AMOLED + Gboard IME | Confirmed: Library & inline editor (`0` download controls, `R18`), Simple & 8 Advanced Settings tabs (Usenet hidden `R11`, Match FPS visible `R16`), multi-profile D-pad picker, Dark/AMOLED hardware D-pad focus |
| **External APIs, Discord & Packaging** | Confirmed: System-browser AniList & MAL OAuth + sync, 24 external endpoints `200 OK`, live Discord RPC, packaged Windows portable `.exe` + `libmpv`, native OS folder picker, `electron-updater` + Ed25519 `.sig` tamper rejection (`R19`) | Confirmed: Signed `assembleRelease` APKs across 4 ABIs (`apksigner` v2), native `FileManager.hashDownloadedUpdate()` SHA-512 + Ed25519 `.sig` valid & tamper rejection (`R19`) | Confirmed: Signed `app-armeabi-v7a-release.apk` (`watch.shiru`, non-debuggable) live-booted cleanly on physical Xiaomi MiTV |

---

## 2. Automated Verification Suites (Commands)

Run these commands directly rather than trusting historical counts:

| Tier | Command | What It Verifies |
| --- | --- | --- |
| **Foundation Doc Integrity** | `python -I scripts/foundation/check.py` | Unique archive numbers in `Decisions Log.md`, existing repo paths and wikilinks, `timecheck.py`, `statecheck.py`. |
| **Fast Node & UI Guards** | `pnpm test` | 11 offline test groups in `package.json`, including `svelte-compile-selftest.mjs`, `design-canvas-selftest.mjs`, `android-guards-selftest.mjs`, `app-e2e-selftest.mjs`, and `external-services-fullstack-selftest.mjs`. |
| **Offline Electron + `libmpv` E2E** | `pnpm test:e2e` | `e2e-sync-electron.mjs` (Syncplay + W2G), `e2e-app-electron.mjs` (full GUI, Phone/TV viewports, Remote Host, LAN sync, My Calendar), `e2e-external-services-electron.mjs` (AniList/MAL/GitHub loopback). |
| **Android Native Unit Tests** | `./gradlew :app:testDebugUnitTest` (in `capacitor/android/`) | Native Kotlin/Java unit tests and debug compilation (also run in `.github/workflows/ci.yml`). |
| **Physical Hardware Smoke** | `pnpm test:hardware` | ADB install + WebView CDP 5-route navigation, TV D-pad, token/overflow/IME/ANR/exception gate on physical Phone + TV. |
| **Engine on the device** | `pnpm test:device <adb address>` | The app by itself on a physical TV or phone: its Node engine comes up, its search index answers, and a torrent seeded from the PC is downloaded and played by the device, with the subtitles beside it (`--picture <file>` keeps a picture of the screen). **No version goes on a TV or phone without it:** a film sent from a PC does not use the engine and says nothing of it. Before each APK `android-node-bundle-check.mjs` starts the bundle in a Node like the one there (no ICU, no `\p{...}`). |
| **Foundation Python Unit Tests** | `python -B -m unittest discover -s scripts/foundation/autopilot/tools/tests` | Daytona `boxq.py`, `timecheck.py`, and `statecheck.py` unit suites. |

---

## 3. Honest Boundaries & Deferred Checks

- **Simulated locally (not run against paid/destructive third-party accounts):** paid Usenet NNTP (`usenetFetch.selftest.mjs` + `usenetGuards.selftest.mjs`), keyed Jimaku queries (`external-services-fullstack-selftest.mjs`), and destructive writes to real AniList/MAL accounts (read-only live sync confirmed; CRUD/401-refresh verified on loopback).
- **Film on the MiTV (24 December, debug build, films cast from the PC):** since the picture froze the app after a film started, frames are drawn straight to the screen there. Three films in a row (720p H.264, 1080p 10-bit HEVC, 1080p HDR10) with pause, seek and going back gave a moving picture, a working interface and no graphics fault; Windows-1250 subtitles beside the film showed every Polish letter. The sliders for brightness, contrast, saturation and gamma all work there. Both 1080p HEVC films keep time but drop frames (software decoding), and the player offers the lighter stream from the PC. Whether the WebView update of 18 December brought the freeze on was not established. Rows above that name Anime4K on the TV describe the time before.
- **Not checked on a device:** the private index address no longer accepted and a start without a network were tried on the PC with the index module alone against the real server (24 December 2026: list, sync and live search with the right address; list and sync with a wrong key; a list from a server out of reach and then in reach again), not in the app's window, on a phone or with the network really off; subtitles in old encodings from a home media server saved for offline use on Android are covered by selftests only; LG webOS has only run in a browser and the simulator; ADB cannot press the Bluetooth remote itself.
- **Old subtitle encodings:** Polish, Western European, Czech, Slovak, Hungarian, Romanian and Croatian (Windows-1250), Turkish, Cyrillic, Greek, Hebrew, Arabic, KOI8-R, Czech, Slovak, Croatian and Hungarian in ISO-8859-2, Japanese (with kana), Korean and Chinese (GBK) are recognised; Thai files that are not UTF-8 or UTF-16 show some wrong letters, and so do Greek and KOI8-R in capitals only, Big5, EUC-JP, Japanese without kana, UTF-16 without a mark and the œ of French ISO-8859-15. An encoding is told from the letters in the file, so one with only a line or two and hardly any accented letters can be read wrong.
- **Deferred hardware / release items:**
  1. **Real S3 Sleep -> Wake-on-LAN (`powercfg /lastwake`):** NIC armed and UDP:9 magic packets confirmed from Phone & MiTV; full BIOS S3 sleep wake deferred.
  2. **Public `4Lajf/Shiru` GitHub Release auto-update check:** `4Lajf/Shiru` is private with no published release yet and `electron/src/main/updateKeys.js` is empty; run one live release-tag check once published with keys configured.
  3. **Paid Usenet (NNTP) live provider test:** deferred until a live provider account is tested.

---

| ← [[Daytona & Foundation Tooling]] | [[Shiru Wiki\|Wiki Index]] | [[Update Signing]] → |
| :--- | :---: | ---: |
