# Where Things Stand

Refreshed on **2026-12-10 18:56** (local Warsaw time) from `git rev-parse --short HEAD`, `git status -s`, `electron/package.json`, `docs/testing-status.md`, and `python -I docs/foundation/check.py`.

> **Hosted server status (`anime.anithing.moe`):** Decommissioned prior to `2026-12-08` (`RELEASE_INDEX_DEFAULT_URL = ''` in `common/modules/seasonal/grab/releaseIndexClient.js`). Fresh installs pre-add `gh:AitsukiNakuru67/shiru-extensions` (Release Matcher) disabled by default in `Settings → Extensions`. Historical Nov 24 server snapshots live in git history.

## The App (`D:/Projekty/Shiru`)

- **Git HEAD & working tree (read 2026-12-10 18:56 via `git rev-parse --short HEAD` / `git status -s`):** `master` is at `fae46336` with uncommitted Dec 9–10 working-tree work (`My calendar`, Design Canvas Pass 2, E2E suites, `WatchTogetherLobby.svelte` `Make host` fix, `.github/workflows/main.yml` CI gate, `scripts/hardware-release-smoke.mjs`, and foundation docs restructuring).
- **Platforms & runtime (read from `electron/package.json`, `.github/workflows/main.yml`):** Windows and Android (Phone + TV) are the active release targets (`R321`; Linux/macOS release jobs removed). Desktop runs on Electron `45.2.3` with bundled `libmpv`.
- **Recent built artifacts (recorded in `docs/testing-status.md`, built 2026-12-10):**
  - Windows portable `.exe`: `electron/dist/win-Shiru-v6.8.0-beta.2-portable.exe` (`189,881,028` bytes, Pass 2 design tokens verified live with `libmpv` MKV playback and 6-screen token audit).
  - Android debug APK: `capacitor/android/app/build/outputs/apk/debug/app-debug.apk` (`231,880,519` bytes, Pass 2 installed and verified live on physical Xiaomi MiTV `192.168.1.17:5555`; Phone Pass 2 reinstall waits on POCO X6 Pro reconnection).
- **Live hardware & offline E2E verification (summarized from `docs/testing-status.md`, verified 2026-12-10 21:30):**
  - Every controllable app surface verified live across PC Electron (`libmpv`), Physical Phone (`PFIBWWCMU8GQCYAQ`), and Physical MiTV (`192.168.1.17:5555`) — including live system-browser **AniList** (`4Lajf`, 1,056 entries synced) & **MyAnimeList** (`4LiveTV`, 173 entries synced, `refresh_token` + reload persistence, `0` uncaught JS exceptions after fixing `electron/src/main/app.js`, `protocol.js`, and `myanimelist.js`), `My calendar` (`R529`), 3-device Watch Together (`wss://watch.anithing.moe` + P2P fallback + ephemeral cleanup), 2-PC Syncplay, 3-device Remote Host / Cast / Offload / LAN Sync (`R528`), 6 NAS backends on MiTV, `MpvPlayer.kt` fixes, all 9 Advanced Settings tabs, and secondary modals.
  - Automated suites confirmed passing: 11-group `pnpm test` (`252+` checks via Daytona `steps.mjs`, including `oauth-browser-and-mal-null-selftest.mjs` & `sign-in-client-selftest.mjs`), `pnpm test:e2e` (`e2e-sync-electron.mjs` `9/9` / `42` checks + `e2e-app-electron.mjs` `12/12` / `167` checks, `0` uncaught JS exceptions), `pnpm smoke` (`13/13`), `test_app_tests.py` + `test_boxq_app.py` (`11/11`), `pnpm test:hardware` (PASS on physical MiTV in `38 s`), and Gradle `:app:testDebugUnitTest`.
  - Remaining external / credential-gated flows (live Discord RPC, paid NNTP, live GitHub auto-updater binary, native OS folder picker) remain verified via offline mocks and selftests (`docs/testing-status.md` Section 4).

## Foundation Docs & Integrity Checks

- **Restructured layout (checked 2026-12-10 18:56 via `docs/foundation/check.py`):** Active rules consolidated into `docs/foundation/active-rules.md`; verbatim `R1`–`R530` quotes, Nov 14 checklist, completed work, and Nov 2026 handbook/audit logs archived under `docs/foundation/archive/`. `docs/foundation/autopilot/` stays in place for Daytona `boxq.py` E2E runners.
