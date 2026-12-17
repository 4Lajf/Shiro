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

- **Wake-on-LAN real S3 sleep test (hardware-gated):** Windows NIC `Ethernet 3` is armed and 102-byte UDP:9 magic packets from POCO X6 Pro and Xiaomi MiTV were verified ([[Testing & Live Verification]]); real PC S3 Sleep → Wake + `powercfg /lastwake` remains to be run when convenient.

---

*Historical note:*
- *`2.53` "My calendar" (`R529`) follow-ups were implemented, selftested, and live-verified on `2026-12-17` ([[Testing & Live Verification]]): LAN sync of local in-app notes (`shiru-local-anime-notes`) for both listed and unlisted shows with clear tombstones and `getKnownNoteLabels` canonical `mediaId` deduplication; shared group schedules across accounts (`shared` / `sharedUpdatedAt` CRDT register + `WatchPlanModal` toggle); one-click batch migration of signed-out schedules upon sign-in (`rebindAllLocalPlans` + inline banner with Undo); offline merge conflict detection and inline resolution (`Keep mine` / `Keep theirs` / `Dismiss`); away-from-home CRDT sync of `watchCalendar` and `localNotes` via PC Remote Host `/remote/v1/profile`; direct `malClient.userLists` listener (`malListsReady`); `Watch Together` launch row on `CalendarEntry`; older missed week marking (`isPastMarkable` + `markSessionWatched` + Undo); real `libmpv` multi-episode (`episodeRange`) and unmatched-file (`matchUnmatchedTitleToPlan`) session completion; and middle-click retained on show details (`DetailsModal`, matching `MissedPosterCard` and `WeekEntry` identically while Watch online stays disabled).*
- *Design-system post-centralization follow-ups were completed and live-verified on `2026-12-17` ([[Testing & Live Verification]]): `--nav-inactive-color` declared in `common/styles/tokens.css` (`--phone-bottombar-height` and `--tv-backdrop` verified absent), and all remaining legacy `.btn-secondary`/`.btn-danger` controls across `common/**/*.svelte` (Settings tabs, `DetailsModal`, `ReleaseSearch`, `MinimizeModal`, `ProfilesModal`, cards, notifications, and player) migrated to `.ui-btn*` primitives (`@tier-legacy` compatibility rules kept in `platforms.css` for design-canvas tier anchors).*
- *Item `5.27` (trickling-download give-up threshold) was implemented and verified on `2026-12-16` (`5450605f4`). Earlier Nov 2026 items (`2.49`–`2.52`, hosted `anime.anithing.moe` server items `8.7`, `3.32`, `5.54`, `5.55`, `9.48`) are closed in git history.*

---

| ← [[Current State]] | [[Shiru Wiki\|Wiki Index]] | [[Decisions Log]] → |
| :--- | :---: | ---: |
