---
title: "Release Ranking & Playback"
chapter: "02 - Features & Protocols"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Features & Protocols** › Release Ranking & Playback

# Release Ranking, AutoGrab & Playback Pipeline

> **Visual Map:** [[Release & Playback Pipeline.canvas]]
> **Normative Rules:** Every ranking, trust, and AutoGrab invariant is governed by [[Active Owner Rules]] (Sections 2, 3, and 5).

## End-to-End Flow

Shiru decouples **discovery** (opt-in extensions, local library files, or paired remote/NAS servers) from **ranking** (100% client-side pure JS) and **playback** (`libmpv` on Windows, `mpv-android` on Android Phone & TV).

```mermaid
flowchart LR
  Src["Sources<br/>Extensions / Library / Remote"] --> Rank["Local Ranking<br/>Last used -> Curated Best -> Best"]
  Rank --> Pick["ReleaseSearch UI<br/>or Desktop AutoGrab"]
  Pick --> Safety["Safety & Size Gates<br/>No Exes / Pack Extract"]
  Safety --> Trans["Transport<br/>WebTorrent / Usenet / HTTP 206"]
  Trans --> Play["Native Player<br/>libmpv / mpv-android"]
```

## 1. Local Client-Side Ranking (`common/modules/seasonal/grab/`)

- **Fixed order (no Sort menu):** `Last used` → `Curated Best` (SeaDex) → `Best` (variety across Blu-ray, fansubs, small re-encodes, multi-language, and predictable weekly groups).
- **Instant preference re-ordering:** Changing resolution, trust, audio, or group preferences re-sorts the in-memory episode list locally (`common/modules/seasonal/grab/listOrderRules.js`, `common/modules/seasonal/grab/orderedList.js`) without triggering a new network search (`R-ONCE`, `R20`).
- **Explicit resolution lock:** Picking a resolution in `common/modals/torrent/components/ReleaseSearch.svelte` shows **only** that resolution (`R233`, `R286`); relaxation applies only to the default view.
- **Trust levels (`Trust` card):** `Allowed` (equal weight, no trusted-first wall), `Last resort` (untrusted only if no trusted exists), or `Only trusted` (`R421`). SeaDex counts as trusted; user-trusted groups never skip file safety checks.

## 2. Desktop AutoGrab & Safety (`R128b`, `R138`, `R439`)

- **Opt-in, desktop-only:** Off on fresh installs and never exposed on Android Phone or TV (`R322`, `R528`).
- **Airing catch-up:** Checks airing, unwatched shows on Watching/Rewatching through one unified path (including finale grace on transition to Finished, `R439`).
- **Last-group wait:** `Prefer` (default 1-hour fallback timer) vs. `Always wait` (`R426`, `R495`).
- **Four size bands & curated cap:** Standard (`<= 1,500 MB`, runtime-scaled) prevents oversized curated releases from auto-downloading when a normal-sized release exists (`R269`).
- **Mandatory file safety & seeding:** Dangerous executable blocking is always on and read-only; pack downloads extract only the target episode plus matching subs/fonts/audio; finished files are kept in `common/modules/library/` with a default seeding limit of 10 keeping the rarest swarms alive (`R109`, `R113`, `R138`, `R292`).

## 3. Transport & Native Playback

- **BitTorrent / WebTorrent (`client/`):** Streams sequentially into `libmpv` on Desktop and via `capacitor-nodejs` on Android Phone (direct Phone torrenting with zero PC server). Trickling-download threshold (`5.27`) switches sources when a swarm stalls.
- **Usenet (`electron/src/main/seasonal/`):** PC-only (`R534`), off by default, ranks as equals beside torrents when enabled, with built-in NNTP fetch and `PAR2` repair.
- **Native Playback:**
  - **Windows Desktop:** Vendored zero-copy `vendor/electron-libmpv` (`sharedTexture`) with Anime4K, Quick Actions (`KeyQ`), A-B Loop (`KeyL`), Clip & GIF Recorder (`KeyR`), Desktop PiP, and Discord RPC.
  - **Android Phone & TV:** Native `MpvPlayer.kt` (`capacitor/android/app/src/main/java/watch/shiru/`) with hardware `mediacodec-copy` on Phone, `hwdec=no` + `vd-lavc-threads=4` stability on MiTV, native Android PiP, offline `ShiruOffline/` playback, and multi-source subtitle search (`common/modules/player/subtitleSearch.js`).

---

| ← [[Extension Release List Protocol]] | [[Shiru Wiki\|Wiki Index]] | [[Design Canvas]] → |
| :--- | :---: | ---: |
