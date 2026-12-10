# Open Work

Active Shiru app follow-ups and open checks. Completed items and Nov 2026 server/weekend items live in [`archive/08-completed.md`](archive/08-completed.md). Full live/E2E test coverage and external mock boundaries live in [`../testing-status.md`](../testing-status.md).

## Open App Items

- **5.27 Trickling downloads never given up** — A download receiving tiny amounts of data every few minutes stays alive indefinitely, which can stall `"preferred resolution first"` / `"curated first"` at 1–2 seeders. Left: measure real-world trickling frequency on live torrent peers, then design a give-up threshold.
- **2.53 "My calendar" (`R529`) optional follow-ups & pre-existing bugs noticed during review** — First version is built and live-verified on PC, Phone, and MiTV (`docs/testing-status.md`). Optional follow-ups waiting for owner pick:
  - **LAN sync & notes:** Sync notes of shows not on any list over LAN; deduplicate `"Used before"` counts when a note exists both on a list and locally (`getKnownNoteLabels`); extract shared note-filter chip component between Library and Calendar (`CalendarNoteFilters.svelte`).
  - **Account & remote sync:** Shared group schedules across accounts; one-click batch migration of signed-out schedules upon sign-in (currently per-schedule `"Use my account"`); offline merge conflict handling; away-from-home sync via PC Remote Host; MAL list-change listener (currently via show-data refresh).
  - **Calendar UX extras:** Watch Together launch row on session cards; marking older missed weeks (currently only newest missed session); multi-episode file (`episodeRange` in `PlayerPage.svelte`) and unmatched-file session completion; decide whether middle-click on a calendar card opens show details or follows `R427` (Watch online placeholder).
  - **Pre-existing bugs spotted during calendar plan review (not yet fixed):** AniList score rounding on note save (`common/modules/providers/helper.js`), MAL refusal check in `saveAnimeNote`, signed-out `cache.updateMedia` overwriting local list entry, AniList `entry()` error path calling `updateListEntry(id, undefined)`, Episode 0 omission in `offlineEpisodeSetFor` (`ShowContextMenu.svelte`), `setStatus` ignoring linked second profiles.
- **Physical Phone Pass 2 verification (pending POCO X6 Pro reconnect)** — Install the Dec 10 Pass 2 debug APK (`231,880,519 B`), run `pnpm test:hardware`, and spot-check Phone *"Save next 3 offline"* + airplane-mode playback, direct BitTorrent streaming, launcher shortcuts, and Tailscale cellular failover (`docs/testing-status.md` Section 4).

## Pending Housekeeping

- **Commit Dec 9–10 working-tree work on `master`** — `My calendar`, Design Canvas Pass 2, E2E suites, CI release gate, hardware smoke runner, and foundation doc cleanup are in the working tree awaiting review/commit.

---

*Historical archive note: Nov 2026 items `2.49`–`2.52` (Android Phone, physical MiTV, PC Remote Host offload, mobile/TV council polish) were verified live on hardware (`docs/testing-status.md`) and closed into [`archive/08-completed.md`](archive/08-completed.md). Hosted `anime.anithing.moe` server items (`8.7`, `3.32`, `5.54`, `5.55`, `9.48`) were archived following server decommissioning.*
