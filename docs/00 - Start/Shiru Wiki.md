---
title: "Shiru Wiki"
chapter: "00 - Start"
status: active
updated: "2026-12-17"
---

# Shiru Wiki

Self-contained engineering and operations wiki for **Shiru** (Windows Electron + `libmpv`, Android Phone, and Android TV). Built for both human browsing in Obsidian and fast, low-bloat lookups by AI coding agents (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`).

> **New here?** Start at [[Product Overview]] → follow the **Next →** footer across every chapter in sidebar order, or open the interactive visual maps below.

## Visual Architecture Maps (`.canvas`)

| Map | What It Visualizes |
| --- | --- |
| [[Shiru Architecture.canvas]] | Master hub-and-spoke topology: `common/` Svelte core, Electron + `libmpv`, Capacitor Phone/TV + `mpv-android`, WebTorrent `client/`, Cloudflare Workers, Go TURN server, and external APIs |
| [[Media Sync & Networking.canvas]] | Watch Together relay + P2P + TURN, Syncplay, PC Remote Companion Host + Tailscale cellular failover + metered guard, LAN UDP 41236 CRDT sync, and 6 NAS adapters |
| [[Release & Playback Pipeline.canvas]] | Extensions / Local Library / Remote Host → client-side local ranking (`Last used` → `Curated Best` → `Best`) → AutoGrab & Safety → WebTorrent / Usenet → `libmpv` / `mpv-android` |

## Task Shortcuts (Read Only What You Need)

| When your task touches… | Jump straight to |
| --- | --- |
| Any UI (`common/**/*.svelte` or CSS) | [[Design Canvas]] (Dark/AMOLED tokens, `.ui-btn*` primitives, `NOTE_HUES`, TV/Phone guardrails, `R532` rules) |
| Any app behavior, ranking, settings, or platform rule | [[Active Owner Rules]] (concise final-winning rules; verbatim provenance archived in [[Decisions Log]]) |
| Repo layout, code seams, or edge services | [[Repository & Code Seams]] and [[Services & Edge Relays]] |
| Extension `source.list` protocol or playback pipeline | [[Extension Release List Protocol]] and [[Release Ranking & Playback]] |
| Live hardware matrix, E2E suites, or current build state | [[Testing & Live Verification]], [[Current State]], and [[Open Work]] |
| Windows PowerShell 5.1 / Git Bash / junctions / Electron | [[Windows Machine & Shell Pitfalls]] |
| Ed25519 update signing or Daytona runner tools | [[Update Signing]] and [[Daytona & Foundation Tooling]] |

## Chapter Index

### 01 · Architecture
- [[Product Overview]] — Product promise and local-first + opt-in extension architecture.
- [[Repository & Code Seams]] — Monorepo folder map, code seams, upstream merge hygiene, and testing tiers.
- [[Services & Edge Relays]] — Cloudflare Workers (`watch-worker`, `signal-worker`, `artwork-worker`), Go `turn-server`, Remote Companion Host, LAN Sync, and NAS adapters.

### 02 · Features & Protocols
- [[Extension Release List Protocol]] — Sandboxed Web Worker `source.list` `.list.json` v2 protocol and pure ES module breakdown.
- [[Release Ranking & Playback]] — Client-side ranking order, AutoGrab safety guardrails, WebTorrent/Usenet delivery, and `libmpv` / `mpv-android` playback.

### 03 · Design System
- [[Design Canvas]] — Single visual source of truth for Desktop, Phone, and TV across Dark and AMOLED themes (live preview in `common/routes/showcase/scenes/DesignCanvasScene.svelte`).

### 04 · Platforms & Operations
- [[Daytona & Foundation Tooling]] — Active Python foundation checks (`scripts/foundation/check.py`, `timecheck.py`, `statecheck.py`) and Daytona runner (`boxq.py`).
- [[Testing & Live Verification]] — Consolidated PC, POCO X6 Pro, Xiaomi MiTV, offline Electron E2E, and Daytona verification matrix.
- [[Update Signing]] — Free Ed25519 release signing workflow (`scripts/update-key.mjs`, `scripts/sign-release.mjs`).
- [[Windows Machine & Shell Pitfalls]] — Windows PowerShell 5.1, Git Bash, junction-safe deletion, and Electron dev traps.

### 05 · Rules & State
- [[Active Owner Rules]] — Concise, topical, final-winning owner decisions (`R1`–`R537`), CI-checked for size and 100% traceability.
- [[Current State]] — Live-verified git, build, artifact, and docs state (checked by `statecheck.py` & `timecheck.py`).
- [[Open Work]] — Active follow-ups waiting for owner selection or hardware verification.

### 99 · Meta & Archive
- [[Decisions Log]] — Archived immutable verbatim owner provenance log (`R1`–`R537`, do not load for routine tasks).
- Templates live in `docs/99 - Meta/Templates/` for creating new wiki notes with valid breadcrumbs and footers.

---

| ← [[Decisions Log]] | **Wiki Index** | [[Product Overview]] → |
| :--- | :---: | ---: |
