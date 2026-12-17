---
title: "Active Owner Rules"
chapter: "05 - Rules & State"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Rules & State** › Active Owner Rules

# Shiru Active Owner Rules

**Single source of active, non-negotiable owner decisions for Shiru.** Every rule below reflects the **final winning ruling** after superseding earlier contradictions. Verbatim quotes, dates, and historical server/weekend rules live in [[Decisions Log]] and are cross-checked by `python -I scripts/foundation/check.py`.

> **Before any UI edit (`common/**/*.svelte` or CSS):** also read [[Design Canvas]].
> **For live/E2E verification state:** read [[Current State]] and [[Testing & Live Verification]] (never store ephemeral implementation status here).

---

## 1. Product Direction & Architecture

- **Local-first app, no built-in scraper, opt-in release sources:** The app owns lists, metadata, playback, downloads, and the library; release finding lives outside core app UI (extensions or a configured release server), and the app must still work cleanly with the default release extension off *(R3, R12, R34, R432)*.
- **Client-side ordering over one complete episode list:** Settings only filter and re-order the episode's release list locally in the app — never trigger a new search or per-setting rebuild when changing preferences *(R-ONCE, R20, R99, R102, R140)*.
- **Metadata & AniList outage resilience:** The app connects to AniList itself; when AniList is down, the backup source of show data is **MyAnimeList only** (read via MAL's own pages, never switching show-data scraping to MAL's official API, while keeping MAL OAuth sign-in and list sync on the official API). The release server serves no show data *(R34, R35, R74, R167, R284, R298, R432)*.
- **Signed-out mode is first-class:** The first screen works fully without signing in (never mostly a sign-in wall). Signed-out users get local watched history and lists, "Download the best one" works, and signing in to AniList/MAL warns that account history temporarily replaces local history while preserving local history for export/sign-out or deletion in Settings *(R110, R344, R348)*.
- **Minimal "final" states & no legacy bloat:** Avoid permanent dead-end states — every stored refusal or skip needs a way back, and confirmed site 404s (while the site is up) are simply dropped rather than tracked forever. No backwards compatibility with obsolete internal formats: delete dead code cleanly *(R14, R125, R341)*.
- **Upstream & fork hygiene:** Take upstream improvements with small, clean seams in original files (keeping the 5 unused original files for merge ease and never dropping approved 6 Nov waste-audit fixes). Fork links point to this fork; the Donate link stays with the original author with a fork notice shown only when Donate is pressed; "About this version" stays in Settings *(R136, R151, R182, R510)*.

---

## 2. Release Window, Ranking & Trust

- **Fixed ranking order (no editable sort engine):** `Last used` → `Curated Best` → `Best` (with variety inside `Best`: Blu-ray, fansubs, small re-encodes, multi-language, and predictable weekly groups Erai-raws / SubsPlease / ASW or EMBER when present; no Sort menu) *(R13, R169, R259, R260, R281, R288, R425, R509)*.
- **Curated & resolution rules:**
  - A **hand-picked resolution** in the release window shows **only** that resolution (never relax to other resolutions or inject curated-at-another-resolution when the user picked one explicitly; relaxation applies only to the default view) *(R233, R261, R286)*.
  - Preferred resolution is still tried first even at 1–2 seeders (low-seeder penalties rank within the same resolution; 576p is not added as a resolution target). Real native resolution beats an upscale; curated best beats preferred resolution unless oversized for auto-downloads *(R117, R118, R119, R135, R231, R287, R470)*.
- **Codec, container & group preferences:** AV1 gets a boost; HEVC ranks above AVC; MKV above MP4; Blu-ray/fansub/web variety comes from dedicated list slots rather than inflated points; dual audio is a bonus; re-encodes are allowed by default; newer group versions (`v2`, `v3`) hide older versions while alive; hard-subbed releases are penalized; preferred groups rank ahead without hard-rejecting others *(R17, R36, R232, R234, R235, R237, R266, R435)*.
- **Trust model:** One trust setting (`Trust` card in Settings), SeaDex counts as trusted (stated clearly in Settings), and user-added trusted groups never skip file safety scans *(R32, R84, R228, R514)*.
  - `Allowed`: untrusted releases are weighed equally with trusted ones (no trusted-first barrier; trusted stays ahead only against oversized/pack traps, and an untrusted ordinary row only passes a 1–2 seeder curated best when healthy). No post-upload delay on untrusted releases *(R40, R307, R308, R309, R354, R419, R421)*.
  - `Last resort`: untrusted taken only when no trusted release exists *(R301, R421)*.
  - `Only trusted`: untrusted never taken *(R421)*.
- **Seeders, dead releases & sections:**
  - Never display leechers *(R51)*. Unknown seeders stay visible as `"Seeders unknown"` (verified counted seeders win for auto-download) *(R52, R78)*. Clicking a release's seeder count re-checks and reports it *(R163, R457)*.
  - Zero-seeder releases go to the existing **Unseeded** tab (with file-host mirror link if available); a fansub with 1 seeder stays in the main list *(R221, R231, R263, R289)*.
  - Keep **Recommended** and **Raw list** tabs (Raw list sparse, sortable, resizable, wide title), **Possibly inaccurate** section (always showable; old pre-server rows without receipts stay hidden), and **Private trackers** section after Usenet when present *(R23, R50, R215, R511)*.
  - Same release in Torrents and Usenet tabs is not a duplicate *(R261)*. Split episodes that only exist in parts are listed as `"download manually, not supported"`; joined multi-episode files carry a note; parody/Abridged releases stay listed but never auto-download *(R65, R115, R129, R265, R464)*.
- **Usenet:** **PC-only** (hidden in settings, release tabs, and menus on Android Phone and Android TV) *(R534)*. Off by default on PC (`R290`). When enabled, Usenet posts rank as **equals beside torrents** (a dub-only Usenet post never replaces a subbed torrent for sub viewers). Users supply their own Usenet credentials; built-in Usenet downloader includes repair data (`PAR2`); unconfigured users still see Usenet rows held without showing a failure *(R15, R79, R85, R116, R149, R180, R249, R290)*.
- **Release window controls & stability:**
  - **At most 2 toolbar rows** (tabs sit in the Autoplay row; filter box counts toward the 2-row cap) *(R8)*.
  - **Rows never jump while acting on them** — regroup only on fresh window open *(R48)*.
  - No Play button on rows; pack rows explain only the episode is downloaded with estimated per-episode size `(~)`; no checksums or repeated labels; `"Curated Best / Curated Alt"` with `"SeaDex"` hover text; `"Play now"`; window closes after picking; wrong-link clicks always announce clearly on the row *(R47, R132, R170, R264)*.

---

## 3. Automatic Downloads, Safety & Seeding

- **Off on fresh installs & airing-only catch-up:** Fresh installs start with automatic downloads **off** (Watching shows get notices, finished shows on Watching get none). Once enabled, automatic catch-up checks only **airing, unwatched** shows on Watching/Rewatching through one unified path (next missing episode in order, one per show per check), still grabbing the finale when a show transitions to Finished *(R128b, R291, R347, R353, R439)*.
- **Waiting & fallback:** Episodes not yet available are automatically waited for (`"Download when available"` button for non-Watching shows) *(R112, R128b, R300)*. Never stall on a failed source or AniList outage; if a download stays silent, start the next beside it (keep 12-minute give-up only when it is the sole download); no Nyaa cache fallback *(R56, R63, R188, R296, R521)*.
- **Last-group setting (`Last group`):** Offers `"Always wait"` (only listed/last-used group) vs. `"Prefer"` (default, configurable `"Wait"` timer defaulting to **1 hour**, then falls back to any good release — folding the old `"Group Order: One after another"` setting into this) *(R280, R334, R426, R495)*.
- **Size bands & curated cap:** Four size bands (default Standard `<= 1,500 MB`, scaled by runtime) steer automatic downloads. An oversized curated download is **not** auto-grabbed when a normal-sized option exists, but **is** auto-grabbed if it is the only option *(R210, R239, R240, R267, R269, R279)*.
- **Single-episode extraction & dangerous-file protection:** Automatic downloads take only the target episode plus matching episode-numbered subtitles/fonts/audio; other pack files remain listed in Downloads for manual fetch *(R139, R147)*. Dangerous-file protection (blocking executables/programs) is **always on** and read-only in Settings (`.iso` disk images are not treated as dangerous); patch scripts are flagged rather than silently dropped; hand-pasted non-video torrents and cross-download file overwrites are blocked *(R138, R186, R187, R250, R354)*.
- **Seeding & keeping files:** Finished downloads are **kept by default** (nothing deleted automatically; app asks where downloads go, marking temp folder clearly as temporary) *(R109, R111)*. Every install defaults to a **seeding limit of 10** (user overrides respected); when the limit is hit, **keep sharing the rarest downloads** (fewest other seeders first). Local peer discovery and UPnP/NAT port mapping stay on *(R113, R120, R136, R292, R477)*.

---

## 4. UI, Home, Schedule, Wording & Dates

- **Visual rules (mandatory):** Follow [[Design Canvas]]. Plain lighter-fill highlights only — never coloured bars, underlines, or new glows (leave the original author's 4 glows alone). No click focus outline on desktop mouse click; real spinners; centered icons/labels; no usage-hint clutter; equal poster sizes (large cards and small-card rows keep their own consistent sizes); card image fade-in stays; fix text cut-offs at 320px width; modals and empty-state cards use Shiru's consistent left-aligned headers (never stack a large singular boxed icon on top of a modal heading with centered text underneath) *(R6, R54, R256, R277, R299, R324, R429, R488, R532)*.
- **Home & Schedule:** Original Home is the main page with Seasonal as a section; Today, Airing (truly airing only), Behind, and Continue Watching (downloaded first, then last watched) are single scrolling rows. RSS feeds stay. Delay banners show `"Delayed"` + countdown (no weekday/date; dub delays only for dub-preferring viewers; `"In Production"`, `"Not Planned"`, `"TBA"` stay). Future air times show a countdown with the date on hover/press; show context menu includes episode air dates *(R44, R92, R98, R110, R127, R131, R183, R255, R257, R428)*.
- **My Calendar (Schedule view):** Schedule provides two views — **Airing** and **My calendar** — tracking weekly or one-time watch sessions (`Anytime` or set time, episodes per session) using app design tokens and integrated with show notes (filter by note/person, name them in reminders; reminders on PC and Android phone, disabled on TV; `"Copy week"` removed) *(R529, R537)*.
- **Show clicks & right-click menu:**
  - Click gestures are fixed (not configurable): single click opens download search; double click plays best download; middle click plays online (greyed while unimplemented). Mouse gestures on rows stay when documented in the context menu *(R105, R427)*.
  - Show right-click menu order: `Play the best one` → `Download the best one` → `Download missing episodes` → `Watch online` (disabled placeholder until unofficial stream sites are chosen) → `Find downloads` *(R293, R433)*.
  - `"Wrong episode"` / `"Not this Usenet post"` lives in the right-click menu (never a button on every row), acting locally and picking the next release *(R283, R346, R471)*.
- **Show details page:** Official streams, MAL trailers (unofficial route), and Music Videos sit on the show's details page with a switcher — never inside the release window. MAL-only shows list with a note; official-only short uploads can play embedded *(R27, R81, R205, R271)*.
- **Plain words, hover accessibility & dates:**
  - Use plain viewer words (`"download"` not `"copy"`, `"On disk"`, `"Queued"`, `"Remove from this list"`, `"private tracker"`, `"re-encode"` stay; no `"dead swarm"` or raw technical jargon; raw errors only behind the bug-report switch; use `"Ep"` / `"subs"` where full words would wrap or clip). **Never use em dashes (`—` / `&mdash;`) anywhere in user-facing UI copy, labels, subtitles, tooltips, toasts, dialogs, or exports** — use periods, commas, colons, parentheses, `·`, or hyphens instead *(R7, R46, R71, R124, R142, R143, R144, R184, R206, R251, R343, R455, R456, R496, R497, R532)*.
  - Every hover-only tooltip (including countdowns and not-shared reasons) must also open via click, long-press, or keyboard Enter/focus while preserving mouse hover on PC *(R145, R152, R323)*.
  - Dates and clock follow the user's **exact Windows custom date/time patterns** (including the original author's 5 date spots and Raw list Date column) — never raw ISO/machine dates *(R123, R302, R338, R422, R448)*.
- **Settings & UI Kit:** Cut superficial settings; sentence-case card titles (`"Preferred resolution"`); original Settings tabs may be improved; Settings click-action and default download method stay *(R58, R108, R326, R345, R440, R441)*. UI Kit renders live app states driven by real app code (including release window, popups, hover texts, and Design Canvas) *(R339)*.

---

## 5. Library, Downloads, Player & Watch Together

- **Library:** Watching and Rewatching share one tab; shows with downloaded episodes highlight and list first; show a tall watched bar + thin on-disk strip (gapped for missing episodes), no genres, user's AniList score format, season label, single-episode deletion, and an always-visible downloading/seeding section. Files played from the release window are recorded in Library *(R53, R254, R325)*.
- **Downloads drawer:** Visible globally only while actively downloading, always in Library, never auto-opens. Click unfolds pack episodes; pause button + right-click pause/remove; priority low/normal/high; removed downloads never show as failed; speed unlimited by default; per-episode progress inside packs; finished downloads appear in Inbox immediately *(R173, R253, R270, R353)*.
- **Player:** Fresh installs have **"Play the Best One Without Asking" (autoplay) OFF** *(R349)*. Mini-player never swallows clicks intended for elements beneath it *(R55)*. Auto-PiP on window blur exists (off by default); finer volume steps are not added *(R483)*. Fresh installs keep Discord RPC full details on *(R327)*.
- **Watch Together & Syncplay:** Both online Watch Together lobbies and Syncplay (PC-only) stay *(R106, R475)*. Lobby creator is host, can hand off host, and host auto-transfers after **10 seconds** if host vanishes (no host code; prevent takeovers silently) *(R150, R320)*. Watch Together automatically downloads host-signed picks with ephemeral cleanup rather than prompting per host *(R536; supersedes prompt clause of R155, R473, R474)*.

---

## 6. Platforms (Windows, Android Phone, Android TV) & Updates

- **Target platforms:** Windows and Android (Phone + TV) are the primary release targets; Linux and macOS stay as-is until testable on hardware *(R321, R490)*.
- **Android Phone:** Ships **without automatic downloads** (switch hidden) *(R322)*. When paired to a download-capable Shiru PC Remote Host, download actions ask whether to download on the paired PC or on the phone *(R533)*. Native torrent engine builds cleanly; D-pad/phone layouts tested at phone widths (`>= 36px` touch targets, safe areas) *(R107, R461)*.
- **Android TV:** **Stream-only by default** — played episodes are not kept locally, Download buttons and Downloads list are hidden unless paired with a PC Remote Host running Shiru (or custom companion server) to offload downloads and stream them back with subtitles *(R528)*.
- **Cross-platform feature parity:** `"Mark watched up to episode N"`, Search `"Show My Anime only"`, 300% Volume Boost, and Android Match Frame Rate (Phone + TV) are exposed consistently across platforms *(R537)*.
- **Updates & signing:** Zero money spent on paid certificates; updates on both Electron and Android are verified via **free Ed25519 key-signed SHA-512 hashes** signed on the owner's PC, with no forced version floor *(R146, R423, R490, R535)*.
- **Fresh-start hygiene & speed:** Investigate and fix warnings/errors appearing in the first minute of a fresh launch (signed out and signed in), and measure startup / list-open / Continue speed regressions *(R174, R181)*.

---

## 7. Working Rules & Testing Policy (Summary)

Canonical operational wording lives in `CLAUDE.md` and `AGENTS.md`; owner provenance tags:
- **Finalized-feature E2E & anti-rot policy:** Write full multi-tier E2E tests only when the owner confirms a substantial new user-facing feature is finalized (not for styling/refactors/small fixes), and keep all E2E suites and static guardrails lean, behavior/invariant-first, and component-agnostic *(R530, R531)*.
- **Judgement, live verification & clean git:** Make technical choices inside the task with data/rules and state why; ask before irreversible/destructive actions; verify live before claiming `"fixed"`/`"done"`; plain words, local Warsaw time, silent bookkeeping; merge finished checked branches promptly and fix mistakes in code rather than inventing chat-made rules *(R4, R31, R90, R91, R95, R96, R101, R196, R197, R208, R222, R258, R278, R336, R337, R413, R416, R417, R445, R508)*.

---

## 8. Archived Domains (Not Active in Shiru App Repo)

Rules governing the **decommissioned hosted release server (`anime.anithing.moe` / `anime-release-index`)** — matcher scoring internals, Nyaa/Tosho/Usenet crawling, Decodo proxies, Coolify/VPS tuning, Daytona re-judge pipelines, hidden test set (`R330`, `R512`), and the completed Nov 14–15 unattended weekend autopilot kit (`R358`–`R415`, `R498`–`R507`) — are preserved verbatim in [[Decisions Log]]. Consult that log only if reviving server/matcher work.

---

| ← [[Windows Machine & Shell Pitfalls]] | [[Shiru Wiki\|Wiki Index]] | [[Current State]] → |
| :--- | :---: | ---: |
