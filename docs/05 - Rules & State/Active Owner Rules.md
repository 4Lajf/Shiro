---
title: "Active Owner Rules"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-30"
---

> [[Shiro Wiki]] › **Rules & State** › Active Owner Rules

# Shiro Standing Product Rules (`R1`-`R21`)

**Only standing product and engineering invariants that must be constantly upheld on future edits.** One-off completed specs live in the code and selftests; historical verbatim quotes live in [[Decisions Log]]. `R` numbers in code comments and test names are the old archive numbers from that log, not the numbers on this page.

> **Before any UI edit (`common/**/*.svelte` or CSS):** also read [[Design Canvas]].

---

## 1. Product & Architecture

- **R1 — Local-first, opt-in sources:** Core app owns lists, metadata, playback, downloads, and Library. Never hardcode scrapers into core UI; the app must work cleanly with extensions off. PC and phone search their own built-in index by default; a private index server is an addition, and when it is down the built-in one answers.
- **R2 — Signed-out mode is first-class:** First screen, local watch lists, history, and downloads work without signing in. Signing in preserves local history rather than wiping it.
- **R3 — AniList primary + MAL web-pages backup:** Connect to AniList directly; on AniList outage fall back to **MyAnimeList web pages only** (keep MAL OAuth sign-in and list sync on the official API). External release servers never serve show metadata.
- **R4 — Client-side local ordering:** Changing preferences filters and re-orders the episode's release list locally — never trigger a new search or per-setting rebuild.
- **R5 — No permanent dead-ends or legacy bloat:** Every stored refusal/skip needs a way back. Delete obsolete internal code cleanly without backwards-compat shims.
- **R6 — Upstream merge hygiene:** Keep new logic in dedicated modules with minimal seams in upstream files, and retain the 5 unused upstream `.svelte` files (`TorrentResults`, `TrailerModal`, `NotificationCard`, `NotificationCardSk`, `torrentManager/TorrentCard`). Project links point to this fork; the Donate link stays with the original author.

## 2. Releases, Safety & Downloads

- **R7 — Fixed ranking & explicit resolution lock:** Order stays `Last used` → `Curated Best` → `Best` (with variety inside `Best`; no editable sort engine). A hand-picked resolution in `ReleaseSearch` shows **only** that resolution.
- **R8 — Release window discipline:** Never display leechers; a release nobody can count stays visible as `Seeders unknown`; never jump/regroup rows while acting on them; keep the toolbar to at most **2 rows**.
- **R9 — Safety & disk ownership:** Executable blocking is always on and non-bypassable (even for user-trusted groups). No download, from any source, writes over a file that is already there or into the app's own folders, and a hand-pasted torrent without a video is refused. Pack auto-downloads extract only the target episode + matching subs/fonts/audio. Finished downloads are kept by default (never auto-deleted).
- **R10 — Opt-in desktop AutoGrab:** Off on fresh installs; checks only airing unwatched shows (plus finale grace when turning Finished); never auto-downloads parody/abridged releases. One failed source, silent download, or AniList outage never stops it.
- **R11 — Trust & Usenet:** One `Trust` setting (`Allowed` = equal weight, `Last resort` default, `Only trusted`; SeaDex counts as trusted). Usenet is **PC-only**, off by default, uses only the viewer's own credentials, and ranks equal to torrents when enabled.

## 3. UI, Copy & Multi-Device UX

- **R12 — Design system, plain copy & zero em dashes:** Follow [[Design Canvas]]. Plain lighter-fill highlights only (no coloured bars, underlines, or new glows; keep the original 4 glows). Zero em dashes (`—` / `&mdash;`) in user-facing copy (CI-enforced). Left-aligned modal/card headers. Poster overlay badges use Shiro's dark translucent style (`MediaSourceBadge` / `.behind-badge`). Plain, general viewer words and Windows custom date/time patterns — never technical/internal jargon (protocols, URL paths, internal tokens), never personal server/domain names, and never raw ISO dates.
- **R13 — Accessible tooltips & non-intrusive chrome:** Every hover tooltip must also open on click, long-press, or keyboard Enter/focus. Miniplayer never swallows clicks beneath it. A name, title or status line that is cut off moves so it can be read to its end (`use:cutText`, [[Design Canvas]] §3) — especially tight status banners like `RemoteStatusBanner` and truncated filter/dropdown controls — **except** on Home's hero title & posters, on any poster card, on Schedule show cards, on Search result posters, on Library show rows / details / episodes, or on long descriptions, text a tap opens in full, inputs, and fixed button labels. Cross-device playback handoff pins as the #1 highlighted Continue Watching card (never inside the PC-offline status banner).
- **R14 — Minimal settings & no dead placeholders:** Do not add settings for internal knobs the app can get right by default, and do not keep disabled `"Watch online"` placeholders. On a fresh install one click on a show never starts playback, and no episode is downloaded unasked.
- **R15 — Watch Together & Syncplay:** Keep both, Syncplay on PC only; Watch Together auto-downloads host-signed picks with ephemeral cleanup rather than prompting per host.

## 4. Platforms, Updates & Verification

- **R16 — Active targets & parity:** Windows and Android (Phone + TV) are the active targets (Linux/macOS stay as-is until hardware-testable). Keep features consistent across platforms unless gated by `R11`, `R15`, `R17`, or `R18`.
- **R17 — Android Phone:** No automatic downloads (switch hidden). When paired to a download-capable Shiro PC Remote Host, ask whether to download on PC or on the phone.
- **R18 — Android TV:** **Stream-only by default** — no local downloads or Download UI unless paired with a Shiro PC Remote Host for offload.
- **R19 — Free Ed25519 updates:** Zero paid certificates; Windows and Android updates both verify free Ed25519 `.sig` + SHA-512 hashes ([[Update Signing]]).
- **R20 — Live verification & finalized-feature E2E:** Verify UI/cross-device changes live with real rendered screenshots on PC, Physical Phone, and Physical TV on the first pass (not boot-only checks). Write full multi-tier E2E only when a substantial new user-facing feature is confirmed finalized; keep guardrails lean and component-agnostic.
- **R21 — Always check, never guess:** Before diagnosing, restoring, or editing behavior or UI, inspect the actual files, git history, and live/computed state first — never guess from memory or assumptions.

---

| ← [[Windows Machine & Shell Pitfalls]] | [[Shiro Wiki\|Wiki Index]] | [[Current State]] → |
| :--- | :---: | ---: |
