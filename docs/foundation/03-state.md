# Where Things Stand

Refreshed on **2026-12-11 15:26** (local Warsaw time) from `git rev-parse --short HEAD`, `git branch -avv`, `electron/package.json`, `package.json`, `docs/testing-status.md`, `pnpm test`, `pnpm -C electron run web:build`, `pnpm test:e2e`, `gradlew.bat :app:testDebugUnitTest`, and `python -I docs/foundation/check.py`.

> **Hosted server status (`anime.anithing.moe`):** Decommissioned prior to `2026-12-08` (`RELEASE_INDEX_DEFAULT_URL = ''` in `common/modules/seasonal/grab/releaseIndexClient.js`). Fresh installs pre-add `gh:AitsukiNakuru67/shiru-extensions` (Release Matcher) disabled by default in `Settings → Extensions`. Historical Nov 24 server snapshots live in git history.

## The App (`D:/Projekty/Shiru`)

- **Git branch & recent state (read 2026-12-11 15:26 via `git branch -avv` and `git status -sb`):** Single active branch `master` tracking `origin/master` (no unmerged local or remote branches, no extra worktrees). Includes Quartermoon removal (`common/base.css`), Watch Together direct file sharing (`common/modules/w2g/directShare.js`, `turn-server/`), multi-source subtitle search (`common/modules/player/subtitleSearch.js`), Chinese-origin filter (`common/modules/anime/chineseFilter.js`), Phone Miniplayer / Wake banner / offline drawer fixes, extension worker WASM/CORS fixes, `R531`/`R532` copy & modal consistency rules, and markdown/rule deduplication.
- **Platforms & runtime (read from `electron/package.json`, `.github/workflows/main.yml`):** Windows and Android (Phone + TV) are the active release targets (`R321`; Linux/macOS release jobs removed). Desktop runs on Electron `45.2.3` (`v6.8.0-beta.2`) with bundled `libmpv`.
- **Recent built artifacts (recorded in `docs/testing-status.md`):**
  - Windows portable `.exe`: `electron/dist/win-Shiru-v6.8.0-beta.2-portable.exe` (`189,881,028` bytes, Pass 2 design tokens verified live with `libmpv` MKV playback and 6-screen token audit).
  - Android debug APK: `capacitor/android/app/build/outputs/apk/debug/app-debug.apk` (`241,423,023` bytes, Pass 2 + `App.svelte` player-drawer fix + `Scoring.svelte` fix + `worker.js` WASM/CORS fixes installed and verified live on both physical POCO X6 Pro `PFIBWWCMU8GQCYAQ` and physical Xiaomi MiTV `192.168.1.17:5555`).
- **Automated & build verification (run 2026-12-11 15:26):**
  - 11-group `pnpm test` (`249` suites in `package.json`, incl. `svelte-compile-selftest.mjs` `192` components, `design-canvas-selftest.mjs`, `android-guards-selftest.mjs` `35` graph files, `app-e2e-selftest.mjs`, and `external-services-fullstack-selftest.mjs` Groups A–E) + `watch-worker/watch.selftest.mjs`: **ALL PASS**.
  - Production Electron bundle (`pnpm -C electron run web:build`) + real offline Electron + `libmpv` `pnpm test:e2e` (`e2e-sync-electron.mjs` `12/12`, `e2e-app-electron.mjs` `11/11`, `e2e-external-services-electron.mjs` `6/6`, `0` uncaught exceptions): **ALL PASS**.
  - Android native build & JUnit (`capacitor/android/gradlew.bat :app:testDebugUnitTest`): **BUILD SUCCESSFUL**.
- **Live hardware verification (summarized from `docs/testing-status.md`):**
  - Buckets 1 & 2 plus live away-from-home Tailscale cellular failover, live AniList/MAL OAuth & sync, YouTube trailer playback, `Release Matcher` extension search/streaming, `My calendar` (`R529`), 3-device Watch Together (`wss://watch.anithing.moe` + P2P fallback), 2-PC Syncplay, 3-device Remote Host / Cast / Offload / LAN Sync (`R528`), Phone offline Airplane Mode playback, direct Phone BitTorrent streaming, launcher shortcuts, 6 NAS backends on MiTV, and `pnpm test:hardware` (`5/5` on POCO X6 Pro and Xiaomi MiTV) are recorded in `docs/testing-status.md`. Remaining hardware/credential-gated checks (real S3 Wake-on-LAN sleep test, physical gamepad, live Discord IPC, paid NNTP, live GitHub binary updater) are listed in `docs/testing-status.md` Section 4.

## Foundation Docs & Integrity Checks

- **Active docs & integrity (checked 2026-12-11 15:26 via `python -I docs/foundation/check.py`):** Active owner rules live in `docs/foundation/active-rules.md`; verbatim provenance archive (`R1`–`R532`, `534` entries, `0` missing/doubled/untraced) lives in `docs/foundation/archive/02-decisions-log.md`; `docs/foundation/autopilot/` remains in place for Daytona `boxq.py` E2E runners.
