---
title: "Shiru Wiki"
chapter: "00 - Start"
status: active
updated: "2026-12-19"
---

# Shiru Wiki

Engineering and operations wiki for **Shiru** (Windows Electron + `libmpv`, Android Phone, and Android TV). Built for human browsing in Obsidian and low-bloat progressive loading by AI agents (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`).

## Visual Maps (`.canvas`)

- [[Shiru Architecture.canvas]] — Master topology (`common/`, `electron/`, `capacitor/`, embedded local index, `client/`, Cloudflare Workers, Go TURN, external APIs).
- [[Media Sync & Networking.canvas]] — Watch Together relay + P2P + TURN, Syncplay, Remote Companion Host + Tailscale failover, LAN UDP 41236 CRDT sync, and 6 NAS adapters.
- [[Release & Playback Pipeline.canvas]] — Extensions / Library / Remote → client-side local ranking → AutoGrab & safety → WebTorrent / Usenet → `libmpv` / `mpv-android`.

## Chapters (Read Only What Your Task Needs)

| Chapter & Note | When to read |
| --- | --- |
| **01 · Architecture** | |
| [[Product Overview]] | Product promise and core boundaries. |
| [[Repository & Code Seams]] | Monorepo folder map, code seams, embedded local index, upstream merge hygiene. |
| [[Services & Edge Relays]] | Cloudflare Workers, Go `turn-server`, Remote Companion Host, embedded local index, LAN sync, 6 NAS adapters. |
| **02 · Features & Protocols** | |
| [[Extension Release List Protocol]] | Sandboxed Web Worker `source.list` v2 protocol, `onProgress`/`onPartial`, `setup.localIndex`, and blocked APIs. |
| [[Release Ranking & Playback]] | Pipeline flow and module paths for ranking, AutoGrab, transport, and native playback. |
| **03 · Design System** | |
| [[Design Canvas]] | **Mandatory before any UI edit** — tokens, Dark/AMOLED, `.ui-btn*`, `NOTE_HUES`, TV/Phone focus, WebView guards. |
| **04 · Platforms & Operations** | |
| [[Daytona & Foundation Tooling]] | `scripts/foundation/check.py` CI gates, `timecheck.py`, `statecheck.py`, and Daytona `boxq.py`. |
| [[Testing & Live Verification]] | Current PC / Phone / MiTV verification matrix and automated suite commands. |
| [[Update Signing]] | Free Ed25519 + SHA-512 release signing runbook for Windows and Android (`R19`). |
| [[Windows Machine & Shell Pitfalls]] | PowerShell 5.1, junction-safe deletion, and Electron/worktree dev traps. |
| **05 · Rules & State** | |
| [[Active Owner Rules]] | Single concise list of standing product & platform invariants (`R1`-`R21`, verified by `check.py`). |
| [[Current State]] | Durable live-verified release & architecture baseline. |
| [[Open Work]] | Active follow-ups waiting on owner input or hardware/release gates. |
| **99 · Meta & Archive** *(excluded from default repo search via `.ignore`)* | |
| [[Decisions Log]] | Archived historical verbatim provenance log (do not load for routine tasks). |
| [[Hardware Verification Log 2026-12]] | Archived Dec 17-18 3-device hardware run diary (Suites A-K). |

---

| ← [[Decisions Log]] | **Wiki Index** | [[Product Overview]] → |
| :--- | :---: | ---: |
