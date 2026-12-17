---
title: "Open Work"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Rules & State** › Open Work

# Open Work

Active Shiru app follow-ups and open checks. Historical completed items from Nov 2026 live in git history. Full live/E2E test coverage and external mock boundaries live in [[Testing & Live Verification]].

## Open App Items

- **2.53 "My calendar" (`R529`) optional follow-ups & pre-existing bugs noticed during review** — First version is built and live-verified on PC, Phone, and MiTV ([[Testing & Live Verification]]). Optional follow-ups waiting for owner pick:
  - **LAN sync & notes:** Sync notes of shows not on any list over LAN; deduplicate `"Used before"` counts when a note exists both on a list and locally (`getKnownNoteLabels`).
  - **Account & remote sync:** Shared group schedules across accounts; one-click batch migration of signed-out schedules upon sign-in (currently per-schedule `"Use my account"`); offline merge conflict handling; away-from-home sync via PC Remote Host; MAL list-change listener (currently via show-data refresh).
  - **Calendar UX extras:** Watch Together launch row on session cards; marking older missed weeks (currently only newest missed session); multi-episode file (`episodeRange` in `PlayerPage.svelte`) and unmatched-file session completion; decide whether middle-click on a calendar card opens show details or follows `R427` (Watch online placeholder). *(Note: all 6 pre-existing list/cache/context-menu bugs previously noted here — AniList `scoreRaw` rounding, linked-profile sync in `setStatus`, Episode 0 in `offlineEpisodeSetFor`, signed-out `cache.updateMedia` preservation, `anilist.js` `entry()` error guard, and local-only `saveAnimeNote` — were fixed and verified on `2026-12-15`.)*
- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from POCO X6 Pro and Xiaomi MiTV were verified ([[Testing & Live Verification]]); real PC S3 Sleep → Wake + `powercfg /lastwake` remains to be run when convenient.
- **Design-system post-centralization follow-ups (optional):** (1) Audit and either declare or prune the 3 pre-existing undeclared fallback CSS variables (`--phone-bottombar-height`, `--nav-inactive-color`, `--tv-backdrop`); (2) incrementally migrate remaining legacy `.btn-secondary`/`.btn-danger` controls in non-migrated Settings tabs (`RemoteServerSettings`, `PlayerTab`, `ExtensionTab`, `InterfaceTab`, `ClientTab`, `SeasonalTab`) and older routes (`LibraryPage`, `FullBanner`, `DetailsModal`) to `.ui-btn*` primitives so `@tier-legacy` compatibility rules can shrink over time.

---

*Historical note: Item `5.27` (trickling-download give-up threshold) was implemented and verified on `2026-12-16` (`5450605f4`). Earlier Nov 2026 items (`2.49`–`2.52`, hosted `anime.anithing.moe` server items `8.7`, `3.32`, `5.54`, `5.55`, `9.48`) are closed in git history.*

---

| ← [[Current State]] | [[Shiru Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
