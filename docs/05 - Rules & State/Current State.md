---
title: "Current State"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Rules & State** › Current State

# Where Things Stand

Refreshed on **2026-12-17 11:25** (local Warsaw time) from `git rev-parse --short HEAD`, `git branch -avv`, `electron/package.json`, `package.json`, `Get-Item` artifact checks, and `python -I scripts/foundation/check.py` (prior automated/E2E & hardware records cited explicitly from [[Testing & Live Verification]]).

> **Hosted server status (`anime.anithing.moe`):** Decommissioned prior to `2026-12-08` (`RELEASE_INDEX_DEFAULT_URL = ''` in `common/modules/seasonal/grab/releaseIndexClient.js`). Fresh installs ship with zero pre-installed extensions (`common/modules/extensions/defaultSources.js`); signed-in users are offered the optional `gh:AitsukiNakuru67/shiru-extensions` source via `ExtensionPromptModal`. Historical Nov 24 server snapshots live in git history.

## The App (`D:/Projekty/Shiru`)

- **Git branch & recent state (read 2026-12-17 11:25 via `git branch -avv` and `git rev-parse --short HEAD`):** Single active branch `master` at `d0c0d0859` tracking `origin/master` (no unmerged local or remote branches, no extra worktrees). Recent commits include Quartermoon removal (`common/base.css`), Watch Together direct file sharing (`common/modules/w2g/directShare.js`, `turn-server/`), multi-source subtitle search (`common/modules/player/subtitleSearch.js`), Chinese-origin filter (`common/modules/anime/chineseFilter.js`), sustained trickling-download threshold (`5450605f4`), design-system single-source centralization (`4a7f9d8c3`), and Tailscale cellular failover / metered network guard / Android IME & drawer polish (`d0c0d0859`).
- **Design-system single-source centralization (completed 2026-12-16, commit `4a7f9d8c3`):** Centralized tokens, themes, shared `.ui-*` primitives, and unified TV/Gamepad/Phone focus & platform rules into `common/styles/{tokens,themes,primitives,platforms}.css` (keeping `common/themes.css` untouched on disk for `R182` upstream merges under an LF-normalized pinned SHA-256 guard, lifting `common/modules/themes.js` `customCSS` to `(0,5,0)` with `!important` stripped beneath `(0,6,0)`–`(0,7,0)` protected Phone/reduced-motion blocks, retiring all active `.btn-primary` buttons and hardcoded focus/note palette literals, darkening `--danger-focus-fill` to `#d92b48` for 4.78:1 AA, migrating core dialogs/modals/editors/chips and Settings primary/confirm controls to `.ui-*` primitives while keeping legacy `.btn-secondary`/`.btn-danger` compatibility across older routes and remaining Settings tabs, dogfooding `DesignCanvasScene.svelte`, and enforcing 8 permanent component-agnostic invariant groups / 13 AST+CSS sub-assertions in `scripts/design-canvas-selftest.mjs`).
- **Platforms & runtime (read from `electron/package.json`, `.github/workflows/main.yml`):** Windows and Android (Phone + TV) are the active release targets (`R321`; Linux/macOS release jobs removed). Desktop runs on Electron `45.2.3` (`v6.8.0-beta.2`) with bundled `libmpv`.
- **Local built artifacts on disk (read 2026-12-17 11:25 via `Get-Item`):**
  - Windows portable `.exe`: `electron/dist/win-Shiru-v6.8.0-beta.2-portable.exe` (`189,881,028` bytes, built `2026-12-10 14:37`, verified live in [[Testing & Live Verification]]).
  - Android debug APK: `capacitor/android/app/build/outputs/apk/debug/app-debug.apk` (`241,843,988` bytes, built `2026-12-17 11:15`; prior `4a7f9d8c3` production-bundled APK verified live via `pnpm test:hardware` on both POCO X6 Pro `PFIBWWCMU8GQCYAQ` and Xiaomi MiTV `192.168.1.17:5555` in [[Testing & Live Verification]]).
- **Automated & build verification (cited from `docs/04 - Platforms & Operations/Testing & Live Verification.md`, last full run `2026-12-16`):**
  - 11-group `pnpm test` (`251` commands incl. `scripts/svelte-compile-selftest.mjs` `194` components, `scripts/design-canvas-selftest.mjs`, `scripts/android-guards-selftest.mjs` `35` graph files, `scripts/app-e2e-selftest.mjs`, and `scripts/external-services-fullstack-selftest.mjs` Groups A–E) + `watch-worker/watch.selftest.mjs`: **ALL PASS**.
  - Production Electron bundle (`pnpm -C electron run web:build`, all 4 targets) + real offline Electron + `libmpv` `pnpm test:e2e` (`scripts/e2e-sync-electron.mjs` `12/12`, `scripts/e2e-app-electron.mjs` `11/11`, `scripts/e2e-external-services-electron.mjs` `6/6`, `0` uncaught exceptions): **ALL PASS**.
  - Android native build & JUnit (`capacitor/android/gradlew.bat :app:testDebugUnitTest`, last run `2026-12-15` in [[Testing & Live Verification]]): **BUILD SUCCESSFUL**.
- **Live hardware verification (summarized from `docs/04 - Platforms & Operations/Testing & Live Verification.md`):**
  - Buckets 1 & 2 plus live away-from-home Tailscale cellular failover, live AniList/MAL OAuth & sync, live **Discord Rich Presence** against the running Discord desktop app (`\\.\pipe\discord-ipc-0`), **Desktop Gamepad Navigation** (TV-exact control schema, focus visuals & zero micro-nav stops), real **native Windows OS folder picker dialog** + `DownloadFolderDialog`, **signed Android release APKs** (`assembleRelease` across 4 ABIs, `apksigner` v2 verified, live-booted on physical MiTV), real Electron **`electron-updater` binary download + Ed25519 `.sig` gate**, YouTube trailer playback, `Release Matcher` extension search/streaming, `My calendar` (`R529`), 3-device Watch Together (`wss://watch.anithing.moe` + P2P fallback), 2-PC Syncplay, 3-device Remote Host / Cast / Offload / LAN Sync (`R528`), Phone offline Airplane Mode playback, direct Phone BitTorrent streaming, launcher shortcuts, 6 NAS backends on MiTV, and `pnpm test:hardware` (`5/5` on POCO X6 Pro and Xiaomi MiTV) are recorded in [[Testing & Live Verification]]. Deferred Bucket 3 items (real S3 Wake-on-LAN sleep test, paid Usenet NNTP, and public `4Lajf/Shiru` release publish) are kept noted in [[Testing & Live Verification]] Section 3.

## Foundation Docs & Integrity Checks

- **Obsidian wiki & integrity (checked 2026-12-17 11:56 via `python -I scripts/foundation/check.py`):** Documentation lives in the Obsidian vault under `docs/` ([[Shiru Wiki]] + 3 `.canvas` maps); active owner rules live in [[Active Owner Rules]] (`<= 350` lines / `<= 30,000` bytes budget, `247` `R`-IDs cited, `0` untraced); verbatim provenance archive (`R1`–`R537`, `539` unique entries, `0` doubled) lives in [[Decisions Log]]; active Python integrity checks and Daytona `boxq.py` runner live outside `docs/` in `scripts/foundation/`.

---

| ← [[Active Owner Rules]] | [[Shiru Wiki\|Wiki Index]] | [[Open Work]] → |
| :--- | :---: | ---: |
