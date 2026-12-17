---
title: "Product Overview"
chapter: "01 - Architecture"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Architecture** › Product Overview

# What Shiru Is

> Refreshed on **2026-12-10** to reflect Shiru's current local-first architecture after decommissioning the hosted `anime.anithing.moe` release server (`RELEASE_INDEX_DEFAULT_URL = ''`). Where any line here conflicts with an explicit owner ruling, [[Active Owner Rules]] wins.
> **Visual Map:** [[Shiru Architecture.canvas]]

## The Promise

Open the app and watch anime across Windows, Android Phone, and Android TV with as little waiting, clicking, and clutter as possible.

1. **What's on — even signed out or offline.** The first screen shows what you follow: Today, Airing, Behind, and Continue Watching. It works without an account (with local lists and watched history), falls back cleanly when AniList is down (cached state + MyAnimeList metadata), and includes a **My calendar** view integrated with show notes for planning watch sessions.
2. **Fast, transparent release selection.** Fresh installs ship with zero pre-installed extensions and play files from your local library or connected home media server. Signed-in users are offered the optional extension (`gh:AitsukiNakuru67/shiru-extensions`) via a post-login opt-in prompt (or can configure any extension / self-hosted release server in `Settings → Extensions`). Preferences filter and re-order the episode's release list locally in the app (`Last used` → `Curated Best` → `Best`, with variety and plain labels).
3. **Automatic downloads when you want them.** Off on fresh installs and never offered on Android. When enabled on desktop, new unwatched episodes of airing shows on Watching/Rewatching download automatically, preferring the group you used last (with a configurable fallback wait) and respecting size and trust settings.
4. **Your disk is yours.** Finished downloads are kept by default as a personal Library, nothing deletes automatically, dangerous executables are always blocked, and seeding limits (default 10) prioritize keeping the rarest downloads alive.
5. **Seamless multi-device viewing.** Watch Together lobbies (relay + P2P fallback) and Syncplay keep friends synchronized with `libmpv`; Android TV runs stream-only by default and pairs with Shiru PC's Remote Companion Host (or compatible media/NAS servers) to offload downloads and stream saved episodes with subtitles; PC and mobile sync Library/calendar/notes over LAN.
6. **Plain words and calm dark UI.** Human-readable dates/countdowns following Windows custom patterns, zero technical jargon on viewer screens, and consistent Dark/AMOLED surfaces with outline-less controls ([[Design Canvas]]).

## How It Is Built

- **Shared Svelte frontend (`common/`) + native shells:** Desktop runs on Electron (`electron/`) with zero-copy `libmpv` (`vendor/electron-libmpv`); Android Phone and Android TV run on Capacitor (`capacitor/`) with native `MpvPlayer.kt`, WebView polyfills, and D-pad navigation.
- **Settings filter and sort locally:** Changing preferences re-orders/filters the release list in the app without rebuilding per-setting server caches.
- **Minimal upstream drift:** New features live in dedicated modules/components with minimal seams in upstream files so upstream improvements remain easy to integrate.
- **Verification by real playback and screens:** Fast offline Node suites (`pnpm test`), real headless Electron + `libmpv` E2E (`pnpm test:e2e`), Android JUnit (`:app:testDebugUnitTest`), and physical Phone/TV smoke (`pnpm test:hardware`).

## What It Is Not

- Not a built-in scraper hardcoded into core app UI (sources are opt-in extensions or user-configured servers).
- Not a bloated settings panel for every internal knob: if the app can do the right thing by default, don't add a setting.
- Not generic "AI slop" UI: no default blue `btn-primary` buttons, no pill buttons, no decorative glows or outlines.

---

| ← [[Shiru Wiki]] | [[Shiru Wiki\|Wiki Index]] | [[Repository & Code Seams]] → |
| :--- | :---: | ---: |
