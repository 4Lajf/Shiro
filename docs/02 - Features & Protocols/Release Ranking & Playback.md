---
title: "Release Ranking & Playback"
chapter: "02 - Features & Protocols"
status: active
updated: "2026-12-19"
---

> [[Shiro Wiki]] › **Features & Protocols** › Release Ranking & Playback

# Release Ranking, AutoGrab & Playback Pipeline

> **Visual Map:** [[Release & Playback Pipeline.canvas]]
> **Normative Rules:** Standing ranking, trust, AutoGrab, safety, and disk-ownership invariants live in [[Active Owner Rules]] (do not duplicate policy rules here).

## End-to-End Architecture

Shiro decouples **discovery** (opt-in extensions, local library files, or paired remote/NAS servers) from **ranking** (100% client-side pure JS) and **playback** (`libmpv` on Windows, `mpv-android` on Android Phone & TV).

```mermaid
flowchart LR
  Src["Sources<br/>Extensions / Library / Remote"] --> Rank["Local Ranking<br/>listOrderRules + orderedList"]
  Rank --> Pick["ReleaseSearch UI<br/>or Desktop AutoGrab"]
  Pick --> Safety["Safety & Size Gates<br/>torrentSafety + Pack Extract"]
  Safety --> Trans["Transport<br/>WebTorrent / Usenet / HTTP 206"]
  Trans --> Play["Native Player<br/>libmpv / mpv-android"]
```

## Key Pipeline Modules

- **Local client-side ranking (`common/modules/seasonal/grab/`):** `listOrderRules.js`, `orderedList.js`, and `rankedModal.js` filter and re-order in-memory `.list.json` v2 payloads inside `common/modals/torrent/components/ReleaseSearch.svelte` with zero network re-fetch.
- **Desktop AutoGrab & safety:** Catch-up polling, last-group waits, size-band filtering, and pack-entry selection live under `common/modules/seasonal/grab/` and `common/modules/torrentSafety.js`, storing finished media in `common/modules/library/`.
- **BitTorrent / WebTorrent (`client/`):** Streams sequentially into `libmpv` on Desktop and via `capacitor-nodejs` on Android Phone (direct Phone torrenting with zero PC server), with a sustained trickling-download failover threshold.
- **Usenet (`electron/src/main/seasonal/`):** Desktop-only (`R11`) NNTP fetch (`nntp.js`, `usenetFetch.js`) and `PAR2` repair (`par2.js`).
- **Native playback:**
  - **Windows Desktop:** Vendored zero-copy `vendor/electron-libmpv` (`sharedTexture`) controlled via `electron/src/main/mpv/controller.js`, with Anime4K, Quick Actions (`KeyQ`), A-B Loop (`KeyL`), Clip & GIF Recorder (`KeyR`), Desktop PiP, and Discord RPC.
  - **Android Phone & TV:** Native `MpvPlayer.kt` (`capacitor/android/app/src/main/java/watch/shiro/plugin/MpvPlayer.kt`) with `mediacodec-copy` on Phone, `hwdec=no` + `vd-lavc-threads=4` stability on MiTV, frames drawn straight to the screen on 32-bit TVs (`drawsStraightToScreen()`: any intermediate GPU texture freezes the whole app there; 10-bit is converted to 8-bit, no picture filters or HDR tone mapping, and the UI does not offer them), native Android PiP, offline `ShiruOffline/` playback, and multi-source subtitle search (`common/modules/player/subtitleSearch.js`).

---

| ← [[Extension Release List Protocol]] | [[Shiro Wiki\|Wiki Index]] | [[Design Canvas]] → |
| :--- | :---: | ---: |
