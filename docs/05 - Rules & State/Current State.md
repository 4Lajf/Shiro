---
title: "Current State"
chapter: "05 - Rules & State"
status: active
updated: "2027-01-01"
---

> [[Shiro Wiki]] › **Rules & State** › Current State

# Where Things Stand

Refreshed on **2026-12-19**, the local index and doc check parts on **2026-12-23**, from live repository files (`electron/package.json`, `.github/workflows/main.yml`, `electron/src/main/updateKeys.js`, `common/modules/seasonal/grab/releaseIndexClient.js`, `common/modules/extensions/defaultSources.js`, and `scripts/foundation/check.py`). Do not record volatile per-commit SHAs, artifact byte sizes, or exact selftest counts here — read `git log -1`, `package.json`, or `pnpm test` live when needed.

## Active Architecture & Release Baseline

- **Release targets & companion shells (read in `electron/package.json`, `.github/workflows/main.yml`, and `webos/README.md`):** Windows (`v6.8.0`, Electron `45.2.3` + bundled `libmpv`) and Android (Phone + TV) are the active release targets (`R16`); Linux and macOS CI release jobs are retired. An experimental stream-only LG webOS TV companion shell (`webos/`, HTML5 `<video>` + JASSUB) also lives in the repo (simulator/browser verified; pending physical LG TV check).
- **Debrid, TV Drop & subtitle tooling (read in `client/lib/torbox.js`, `electron/src/main/remoteHost/dropPage.js`, `common/components/OnlineSubtitleSearch.svelte`, and `common/modules/player/subtitleFonts.js`):** Optional TorBox debrid streaming/downloads, QR companion TV Drop (subtitles/text/settings/fonts via PC Remote Host), standalone Online Subtitle Search, 8 bundled subtitle fonts (`common/public/subtitle-fonts/`), and sanitized settings backup import (`common/modules/settingsImport.js`) are wired into the codebase.
- **Release sources & decommissioned hosted server (read in `common/modules/seasonal/grab/releaseIndexClient.js` and `common/modules/extensions/defaultSources.js`):** Hosted `anime.anithing.moe` is decommissioned (`RELEASE_INDEX_DEFAULT_URL = ''`). Fresh installs ship with zero pre-installed extensions; signed-in users are offered optional `gh:shiro-extensions/shiro-extensions` via `ExtensionPromptModal`.
- **Embedded local index (read in `electron/src/main/localIndex/server.js`, `capacitor/src/background/localIndex.js`, `common/modules/extensions/localIndex.js`, and `common/components/LocalIndexDock.svelte`):** PC and Android Phone search their own index by default; an optional private server is asked first and synced once a day.
- **Separate audio files, media-server folders & TV speed test (read in `common/modules/library/sidecarAudio.js`, `common/modules/library/mediaServerLayout.js`, `common/modules/player/sideFiles.js`, and `common/modules/player/tvBenchmark.js`):** Audio files beside a video or in the Library are offered as tracks, the Library follows the folder names Jellyfin and Plex use (`Season 01`, `Specials`, `Extras`, `.ignore`), and a TV measures itself once and can switch its stream to TV-friendly.
- **Design system & `.ui-btn*` migration (read in `common/styles/tokens.css`, `common/styles/primitives.css`, `common/styles/platforms.css`, and `scripts/design-canvas-selftest.mjs`):** Tokens, Dark/AMOLED themes, sharp `--media-radius: 0px`, `.ui-*` primitives, and unified TV/Gamepad/Phone focus rules are centralized in `common/styles/`. Active `.svelte` routes are migrated off legacy `.btn-primary`/`.btn-secondary`/`.btn-danger` (keeping `common/themes.css` untouched for `R6` upstream merge hygiene).
- **Update signing status (read in `electron/src/main/updateKeys.js` and `docs/04 - Platforms & Operations/Update Signing.md`):** Ed25519 `.sig` + SHA-512 verification is active on Electron and Android (`R19`), with the owner's public key in `UPDATE_KEYS` and Android release keystore secrets configured on public `4Lajf/Shiro`.
- **Live verification & automated suites (cited from `docs/04 - Platforms & Operations/Testing & Live Verification.md`):** Full 3-device live hardware verification (PC, POCO X6 Pro, Xiaomi MiTV) and automated suites (`pnpm test`, `pnpm test:e2e`, `:app:testDebugUnitTest`, `pnpm test:hardware`) are tracked in [[Testing & Live Verification]]; detailed Dec 17-18 logs live in [[Hardware Verification Log 2026-12]].

## Documentation & Governance

- **Obsidian wiki & standing rules (checked via `python -I scripts/foundation/check.py`):** Standing product invariants (`R1`-`R21`) live in one concise [[Active Owner Rules]] file; `scripts/foundation/check.py` checks archive numbers, paths, and wikilinks.

---

| ← [[Active Owner Rules]] | [[Shiro Wiki\|Wiki Index]] | [[Open Work]] → |
| :--- | :---: | ---: |
