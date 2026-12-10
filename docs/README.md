# Shiru Documentation Map

Non-code documentation for Shiru lives in this folder; source folders sit at the repository root.

## In This Folder

| Path | What It Is |
|---|---|
| [`design-canvas.md`](design-canvas.md) | **Shared Design Canvas** for models & developers: Dark/AMOLED tokens, outline-less button recipes, `NOTE_HUES`, and TV/Phone UI guardrails (live in UI Kit → Design canvas). |
| [`testing-status.md`](testing-status.md) | Consolidated live hardware (PC, Phone, MiTV) and automated/E2E verification matrix. |
| [`foundation/`](foundation/README.md) | Active owner rules ([`foundation/active-rules.md`](foundation/active-rules.md)), current state, open work, and Windows/architecture handbook — plus [`foundation/archive/`](foundation/archive/02-decisions-log.md) for verbatim historical logs (`R1`–`R530`). |
| [`foundation/autopilot/`](foundation/autopilot/README.md) | Historical weekend kit + active Daytona E2E runner tools (`autopilot/tools/boxq.py`). |
| [`signing-updates.md`](signing-updates.md) | How Shiru updates are signed and verified with free Ed25519 keys. |
| [`extension-list-protocol.md`](extension-list-protocol.md) | Protocol for Shiru release extensions. |
| [`episode-delays-research-2026-11-07.md`](episode-delays-research-2026-11-07.md) | Research notes on episode delay sources. |

## Source Folders

| Folder | Role |
|---|---|
| `../common/` | Shared Svelte UI (`routes/`, `components/`, `modals/`) and core logic (`modules/`, incl. `seasonal/`, `library/`, `remoteServer/`, `lanSync/`, `w2g/`, `syncplay/`). |
| `../electron/` | Desktop Electron shell (`electron/src/main/` IPC, `libmpv`, `remoteHost/`, `lanSync/`, Usenet). |
| `../capacitor/` | Android Phone & Android TV Capacitor shell + native Kotlin/Java plugins (`MpvPlayer.kt`, `RemoteDiscovery.java`). |
| `../client/` | BitTorrent / WebTorrent engine layer. |
| `../vendor/` | Vendored `electron-libmpv` N-API addon. |
| `../watch-worker/`, `../signal-worker/`, `../artwork-worker/` | Cloudflare Workers for Watch Together relay, signaling, and artwork proxy. |
| `../web/` | Standalone web search page. |
| `../extensions/` | Example source extension. |
| `../patches/` | `pnpm` package patches. |
| `../scripts/` | Automated test suites (`pnpm test`), offline Electron E2E (`pnpm test:e2e`), hardware smoke (`pnpm test:hardware`), `smoke.mjs`, and update signing tools. |

Not in git: `../.local/` (local scratch tools, logs, and archived artifacts that do not travel with clones).
