---
title: "Services & Edge Relays"
chapter: "01 - Architecture"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Architecture** › Services & Edge Relays

# Services & Edge Relays

> **Visual Map:** [[Media Sync & Networking.canvas]]

Shiru is local-first, with four tiny, stateless edge/relay services in the monorepo plus PC-hosted LAN/Tailscale services for multi-device viewing. None of the Cloudflare Workers ever proxy video, audio, or torrent payloads.

## Monorepo Edge & Relay Services

| Service | Path & Host | Runtime | Responsibility |
| --- | --- | --- | --- |
| **Watch Together Relay** | `watch-worker/README.md` (`wss://watch.anithing.moe`) | Cloudflare Workers + Durable Objects (WebSocket Hibernation) | Primary room relay (`/room/<lobby-code>`) for playback sync, signed host election, chat, and `ice_config` STUN/TURN credentials. Zero media traffic. |
| **WebRTC Signaling Worker** | `signal-worker/README.md` (`wss://signal.anithing.moe`) | Cloudflare Workers + Durable Objects | Automatic P2P fallback signaling tracker (plus 3 public WebTorrent WSS trackers) when `watch.anithing.moe` is unreachable. Relays SDP offers/answers only. |
| **Hero Artwork Proxy** | `artwork-worker/README.md` (`https://artwork.anithing.moe`) | Cloudflare Workers + Edge Cache | Resolves AniList IDs to TMDB show logos and 16:9 textless backdrops (`api.ani.zip/v2/images/tmdb` response parity); `common/modules/anime/heroArtwork.js` falls back to AniZip and TVDB mappings. |
| **TURN Relay (`shiru-turn`)** | `turn-server/README.md` (`turn-server/`) | Standalone Go RFC 5766 (`pion/turn`) | Unprivileged UDP/TCP TURN relay for Watch Together direct arbitrary file sharing across strict NAT/5G CGNAT, using stateless HMAC-SHA1 auth shared with `watch-worker/src/index.js` + SSRF/LAN IP guard. |

## Multi-Device & Home Network Topology

### Watch Together & Syncplay
- **Watch Together (`common/modules/w2g/`):** Connects to `wss://watch.anithing.moe` by default; on mid-session relay outage (3 reconnect retries), automatically drops into WebRTC P2P mesh via `wss://signal.anithing.moe` + public trackers. Direct local video sharing uses `common/modules/w2g/directShare.js` with optional `shiru-turn` relay. Ephemeral host-signed downloads auto-clean after 30-minute TTL (`R536`).
- **Syncplay (`common/modules/syncplay/`):** PC-only classic Syncplay TCP/TLS client with managed rooms, operator auth, shared playlist, and seek/frame-step convergence guards (`R106`, `R475`).

### PC Remote Companion Host & 6 NAS Backends
- **Companion Server (`electron/src/main/remoteHost/`, `common/modules/remoteServer/`):** Runs inside Shiru Desktop with 6-digit PIN pairing (`shiru://pair`), `401` auth gate, opaque media IDs, HTTP `206` Range streaming + `.ass`/`.srt` sidecar subtitles, Native SSE, mDNS discovery, Wake-on-LAN (`electron/src/main/remoteHost/wol.js`), TV download offload (`202 Accepted`), and remote TV `PixelCopy` screenshot capture.
- **Away-from-Home Tailscale Failover:** Auto-detects the PC's Tailscale address as `fallbackUrl`. When Android leaves Wi-Fi, Shiru fails over cleanly to Tailscale, checks `RemoteDiscovery.isNetworkMetered()`, blocks background cellular prefetch, and prompts before streaming over mobile data.
- **6 NAS / Media Server Backends:** Unified GUI setup and playback adapters for **Jellyfin**, **Emby**, **Plex**, **Komga**, **Kavita**, and **WebDAV** (plus HTTP Directory and Shiru Companion Host), live-verified on Android TV and Phone.

### Local Network Offline Sync (UDP 41236)
- **LAN Sync (`common/modules/lanSync/`, `electron/src/main/lanSync/`):** Peer discovery over UDP `41236` + unicast fan-out synchronizing `localList`, `notesAt` (LWW), `watchCalendar` CRDT create/edit/move/skip/delete tombstones + Undo revival, and `progressResets` across PC, Phone, and TV — never leaking settings or OAuth tokens.

```mermaid
flowchart LR
  Phone["Android Phone<br/>Offline Cache & Remote"] <-->|"Wi-Fi / Tailscale<br/>HTTP 206 + SSE"| Host["Shiru PC<br/>Remote Companion Host"]
  TV["Android TV<br/>Stream-Only + Cast"] <-->|"LAN mDNS + SSE<br/>202 Offload"| Host
  Phone <-->|"UDP 41236<br/>CRDT Sync"| TV
  Host <-->|"WSS Relay / P2P"| W2G["watch.anithing.moe<br/>+ signal / TURN"]
```

---

| ← [[Repository & Code Seams]] | [[Shiru Wiki\|Wiki Index]] | [[Extension Release List Protocol]] → |
| :--- | :---: | ---: |
