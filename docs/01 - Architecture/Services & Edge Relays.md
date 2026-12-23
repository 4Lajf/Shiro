---
title: "Services & Edge Relays"
chapter: "01 - Architecture"
status: active
updated: "2026-12-23"
---

> [[Shiru Wiki]] › **Architecture** › Services & Edge Relays

# Services & Edge Relays

> **Visual Map:** [[Media Sync & Networking.canvas]]

Shiru is local-first, backed by four tiny stateless edge/relay services plus on-device LAN/Tailscale services. None of the Cloudflare Workers ever proxy video, audio, or torrent payloads.

## Monorepo Edge & Relay Services

| Service | Path & Host | Runtime | Responsibility |
| --- | --- | --- | --- |
| **Watch Together Relay** | `watch-worker/README.md` (`wss://watch.anithing.moe`) | Cloudflare Workers + Durable Objects | Room relay (`/room/<lobby-code>`) for playback sync, signed host election, chat, and `ice_config` STUN/TURN credentials. Zero media traffic. |
| **WebRTC Signaling** | `signal-worker/README.md` (`wss://signal.anithing.moe`) | Cloudflare Workers + Durable Objects | P2P fallback signaling tracker (with 3 public WSS trackers) when `watch.anithing.moe` is unreachable. Relays SDP only. |
| **Hero Artwork Proxy** | `artwork-worker/README.md` (`https://artwork.anithing.moe`) | Cloudflare Workers + Edge Cache | Resolves AniList IDs to TMDB show logos and 16:9 textless backdrops (`common/modules/anime/heroArtwork.js` falls back to AniZip/TVDB). |
| **TURN Relay (`coturn` / `shiru-turn`)** | `turn-server/README.md` (`turn-server/coturn/`, `turn-server/`) | Native C `coturn` (prod) + Go RFC 5766 (`pion/turn`) | Production `coturn` relay (`13.140.153.84:3478`, plus Go `shiru-turn` fallback) for Watch Together direct file sharing across strict NAT/5G CGNAT, sharing HMAC-SHA1 auth with `watch-worker/src/index.js` + SSRF/LAN IP guard. |

## On-Device & Home-Network Services

- **Watch Together & Syncplay:** `common/modules/w2g/` connects to `wss://watch.anithing.moe` and auto-falls back to WebRTC P2P (`signal.anithing.moe`) after 3 failed reconnects; direct file sharing (`directShare.js`) uses `shiru-turn` when needed; ephemeral downloads clean up after 30-min TTL (`R15`). `common/modules/syncplay/` is PC-only (`R15`).
- **PC Remote Companion Host & 6 NAS Backends:** `electron/src/main/remoteHost/` serves paired Phone, Android TV, and LG webOS TV (`webos/`) devices via 6-digit PIN (`shiru://pair`), `401` auth gate, HTTP `206` Range + `.ass`/`.srt` sidecar subtitles, FFmpeg Matroska/fMP4/HLS transcoding, QR companion Drop page (`dropPage.js` + `TvDropModal.svelte`), native SSE, a small standby helper that answers while Shiru is closed and can start it (`electron/src/main/remoteHost/standbyWorker.cjs`), mDNS, Wake-on-LAN (`wol.js`), TV `202` download offload, and TV `PixelCopy` capture. Auto-detects Tailscale `fallbackUrl` for away-from-home cellular failover with `RemoteDiscovery.isNetworkMetered()` guard. `common/modules/remoteServer/` also integrates **Jellyfin, Emby, Plex, Komga, Kavita, WebDAV**, and HTTP Directory.
- **Embedded Local Index (port `8787`):** `electron/src/main/localIndex/` (desktop) and `capacitor/src/background/localIndex.js` (Android Phone) serve fast local release snapshots (`http://127.0.0.1:8787`) for extensions that declare `setup.localIndex` (`common/modules/extensions/localIndex.js`, `common/components/LocalIndexDock.svelte`). With a private index server set in the extension, the built-in one stays in front: it asks the server first, keeps every answer, fetches new episodes once a day from `/sync/delta.ndjson`, and answers by itself when the server is down or refuses the address. The base snapshot is downloaded once and never refreshed by itself. Android TV has no index of its own and asks the server or the paired PC directly.
- **Private index server:** its address holds a key in the path, so the address is a password: never in source, docs, logs, backups, or screenshots (`common/modules/urlSecrets.js` hides it wherever settings and log lines leave the app).
- **LAN Offline Sync (UDP `41236`):** `common/modules/lanSync/` + `electron/src/main/lanSync/` syncs `localList`, `notesAt`, `localNotes` (listed & unlisted), `watchCalendar` CRDTs/tombstones, and `progressResets` across PC, Phone, and TV — never leaking settings or OAuth tokens.

```mermaid
flowchart LR
  Phone["Android Phone<br/>Offline Cache & Local Index"] <-->|"Wi-Fi / Tailscale<br/>HTTP 206 + SSE"| Host["Shiru PC<br/>Remote Companion Host"]
  TV["Android TV<br/>Stream-Only + Cast"] <-->|"LAN mDNS + SSE<br/>202 Offload"| Host
  Phone <-->|"UDP 41236<br/>CRDT Sync"| TV
  Host <-->|"WSS Relay / P2P"| W2G["watch.anithing.moe<br/>+ signal / TURN"]
```

---

| ← [[Repository & Code Seams]] | [[Shiru Wiki\|Wiki Index]] | [[Extension Release List Protocol]] → |
| :--- | :---: | ---: |
