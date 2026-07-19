# Library Manager Design

**Date:** 2026-07-19  
**Status:** Approved for implementation planning  
**Route:** Keep `page.TORRENT_MANAGER` (`torrent_manager`); rename UI/nav to **Library**

## Summary

Replace the Torrents tab with a Taiga-inspired **library manager**: status tabs, horizontal show cards with layered episode indicators, Electron full-folder scanning via existing WASM Anitomy, and the torrent download manager retained as a **bottom drawer** that stays collapsed when idle.

## Goals

- Show-centric library management (not torrent-row-centric)
- Visual telegraphing of watched / on-disk / aired / total episode state
- Download, play, remove, and quick list edits from each card
- Keep download control as a first-class but foldable function of the page
- Nav honesty: label **Library**, badge when downloads are active

## Non-goals (v1)

- Full folder scan on Capacitor/Android (list UI + torrent-derived on-disk only)
- Dedicated unmatched-files linker UI (unmatched count in Rescan feedback only)
- New pause/resume torrent APIs beyond existing stage/unload/complete/untrack
- Kanban / multi-status columns on one screen

## Decisions

| Topic | Choice |
|-------|--------|
| Layout | Status tabs; one dense list of horizontal cards for the active tab |
| Statuses | All: Watching, Rewatching, Planning, Paused, Completed, Dropped |
| Episode UI | Layered progress bar (watched ⊂ on disk ⊂ aired ⊂ total) |
| Disk inventory | Full Electron folder scan + WASM Anitomy + AnimeResolver |
| Folder roots | Torrent download/persist path + user-addable library folders |
| Downloads UI | Bottom collapsible drawer; auto-expand on new download/stage |
| Card actions | Play, Download, Remove + status / progress / score |
| Nav | Rename to Library + badge for staging/loaded downloads |
| Approach | In-place replace of Torrents page (Approach 1) |
| Platform | Electron full scan first; Android deferred |

## Page shell

**Top → bottom:**

1. **Header** — “Library”, search filter, Rescan (disk + torrent cache), entry to library folders settings
2. **Status tabs** — counts on each tab; empty statuses dimmed but selectable; only active tab’s shows render. Default tab: **Watching** (fall back to first non-empty status if Watching is empty)
3. **Show list** — vertical stack of horizontal cards, default sort **title A–Z** within the active tab
4. **Download drawer** — collapsed summary bar by default; expands to existing torrent manager table

**Drawer behavior**

- Collapsed copy: `N downloading · M seeding` or “No active downloads”
- Auto-expand when a download/stage starts from a Library card; user may collapse; optional pin-open
- Nav badge when staging or loaded-download count > 0
- Seeding-only activity appears in the collapsed bar text; badge focuses on active download/staging

## Show card

**Left → right:** poster → main column → actions

**Main column**

- Title + score
- Quiet meta: format · airing status
- **Layered episode bar:** track = total episodes; stacked fills for aired → on disk → watched
- Secondary muted counts (`4 · 7 · 8 / 28`) with tooltip legend — not primary UI
- If `onDisk > aired` (batch packs), allow disk fill to exceed aired with a distinct overflow cue
- Catch-up: accent the unwatched-aired portion when `aired − watched > 0` (tooltip for “behind”; no permanent text badge)

**Actions**

| Control | Behavior |
|---------|----------|
| Play | Next unwatched on-disk episode if present; else torrent search/play for next needed episode |
| Download | Queue next missing aired episode (reuse AutoGrab / torrent search prefs where possible) |
| Remove | Confirm → delete **all** on-disk episode files for that show (v1); untrack related completed torrents when those files were their only content. Per-episode delete can live in overflow / file list later |
| Status / progress / score | Same provider update path as existing Scoring / list edit |
| Overflow | Details modal, reveal files on disk |

## Disk scan & data model

### Aggregated card model

Per list media id:

```ts
{
  media,              // AniList/MAL-shaped media + mediaListEntry
  watched: number,    // list progress
  onDisk: number,     // unique episode files resolved to this media
  aired: number,      // released / airable count (existing airing helpers)
  total: number,      // expected episode count (getMediaMaxEp / media.episodes)
  files: Array<{ path: string, episode: number, mtime: number, size: number, source: 'scan' | 'torrent' }>,
  torrentHashes?: string[]  // staging / loaded / seeding / completed torrents tied to this media
}
```

### Roots (Electron)

1. Configured torrent download / persist path  
2. User-addable library folders (settings: add/remove)

### Pipeline

1. Walk roots for video files (async; UI stays responsive; progress on Rescan)
2. Parse filenames with existing WASM Anitomy (`anitomyscript` / `anitomyParse.js`)
3. Resolve title → media via `AnimeResolver`, with **folder-name fallback** when file title is weak (Taiga-style)
4. Map episode number(s); aggregate unique episodes per media
5. Merge list progress + aired/total via existing `getMediaMaxEp` / airing fields
6. Merge episodes known from tracked torrents so in-progress downloads count

### Persistence

- Cache `path → { mediaId, episode, mtime, size }` across restarts (Taiga lesson: available episodes should survive relaunch)
- Rescan = full walk; lighter verify checks cached paths still exist
- Watch roots for new files when the platform allows

### Android (v1)

- Same Library UI and list/tabs/cards
- On-disk counts from torrent / tracked files only (no multi-folder walk)

### Unmatched files (v1)

- Skip ambiguous matches (no silent wrong attach)
- Surface unmatched count in Rescan feedback only

## Modules & UI wiring

### UI (`common/`)

- `LibraryPage` replaces Torrents page shell at the same route
- `StatusTabs`, `LibraryShowCard`, `DownloadDrawer` (wraps existing `TorrentCard` table)
- Settings: library folders list + “Scan library folders on startup” (default **off**)
- NavItem: Library label, library-oriented icon, download badge

### Logic

- `common/modules/library/` — `scan.js`, disk map store, `aggregate.js`
- Electron bridge helpers: recursive list, delete file; Capacitor stubs or torrent-only path
- Reuse: `Helper.userLists`, `AnimeResolver`, WASM Anitomy, `torrent.js`, `getMediaMaxEp`, Scoring updates

## Errors

- Scan folder failures → non-blocking banner
- Ambiguous title → skip + unmatched count
- Delete failures → toast; leave cache until next verify
- Offline list → cached lists; disable edits via existing offline handling

## Verification

- Manual: tabs, bar correctness on a known folder, play/download/remove, drawer + nav badge
- Fixture tests: Anitomy → resolve → episode aggregate; cache verify drops missing paths
- Regression: magnet paste, stage/unload/untrack from the drawer

## Open follow-ups (post-v1)

- Android SAF / library folder scan
- Unmatched-file manual linker
- Directory watcher polish and large-library performance tuning
