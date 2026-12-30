---
title: "Product Overview"
chapter: "01 - Architecture"
status: active
updated: "2026-12-19"
---

> [[Shiro Wiki]] › **Architecture** › Product Overview

# What Shiro Is

> Local-first anime player across Windows (Electron + `libmpv`), Android Phone, and Android TV (`mpv-android`).
> **Visual Map:** [[Shiro Architecture.canvas]] · **Normative Rules:** [[Active Owner Rules]] · **UI Spec:** [[Design Canvas]]

## Core Promise

1. **Works signed out or offline:** Home (Today, Airing, Behind, Continue Watching), **My calendar**, show notes, and local watch history work without an account, falling back to cached state + MyAnimeList metadata when AniList is down.
2. **Local-first, opt-in sources:** Fresh installs ship with zero extensions and play local Library or home media-server files. Signed-in users are offered optional `gh:shiro-extensions/shiro-extensions` via a post-login prompt; all ranking and preference filtering run locally on-device.
3. **Personal Library ownership:** Finished downloads stay on disk by default, dangerous executables are always blocked, and desktop-only AutoGrab is opt-in.
4. **Multi-device playback & sync:** Watch Together (relay + WebRTC P2P + direct file sharing), desktop Syncplay, PC Remote Companion Host (Wi-Fi / Tailscale + transcode + offline caching), 6 NAS adapters, stream-only Android TV (`R18`), and LAN CRDT sync.
5. **Calm dark UI & plain words:** Zero jargon or em dashes (`R12`), Windows custom date/time patterns, and consistent Dark/AMOLED tokens.

## Non-Goals

- No built-in scraper hardcoded into core app UI.
- No settings bloat for internal knobs that should work sensibly by default.
- No generic decorative UI chrome (no default blue buttons, pill buttons, borders, or new glows).

---

| ← [[Shiro Wiki]] | [[Shiro Wiki\|Wiki Index]] | [[Repository & Code Seams]] → |
| :--- | :---: | ---: |
