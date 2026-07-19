# Library / Home / Syncplay Bug Pass Design

**Date:** 2026-07-19  
**Status:** Approved (brainstorming)  
**Scope:** Bug fixes and interaction polish only. Visual redesign of the library details panel, episode bar indicator, download drawer, and unaired episode placeholders are **out of scope** (follow-up cycle).

## Goals

1. Home and Library agree on what “On disk” means.
2. Context menus never fight card hover zoom.
3. Syncplay connection form: password, paste-invite, and Connect are always clickable when Server/Room/Nickname work.

## Decisions

| Topic | Choice |
|-------|--------|
| On-disk definition | **Any episode file** known for the show (Library meaning), not “unwatched ready only” |
| Context menu zoom | Suppress **card** hover zoom while a menu is open; menu rows never scale |
| Syncplay fix style | Targeted combobox layering / close behavior (no form rebuild) |
| Delivery order | This bug pass first; library visuals + progress UX next |

---

## 1. On-disk count alignment

### Current mismatch

- **Library** (`buildLibraryCard` / `EpisodeBar`): `onDisk` = unique episode count among discovered disk/torrent-tracked files for the show.
- **Home** (`MissedPosterCard` / `countBehindDisk`): “On disk” = count of **unwatched aired** episodes present in `localDiskMap` (`ready`). After the user watches those episodes, Home shows `0` even when files still exist.

### Target behavior

Home’s progress **tooltip label “On disk”** must use the **any file** definition:

- Count episodes for that AniList media that are known present on disk / in Shiru’s local torrent map (same practical meaning as Library’s unique episode file count).
- Prefer reusing or extending existing scan data (`localDiskMap` and/or library disk map) rather than inventing a third source of truth.
- **Missing** stays “unwatched aired and not on disk” (behind-and-not-ready). Do not redefine Missing as `aired − onDisk` (that would mix watched files into the catch-up story).
- Catch-up **bar coloring** may still use the ready/missing segments (unwatched on disk vs not). Only the tooltip number labeled “On disk” must switch to the any-file count so Home matches Library’s “you have files” meaning.

### Non-goals

- Changing Library scan pipeline, Anitomy matching, or delete-file behavior.
- Renaming labels (keep “On disk”).

### Acceptance

- For a show with at least one episode file on disk and list progress equal to that episode (or higher), Home tooltip “On disk” is **≥ 1**, matching Library’s sense of “you have files,” not “0 because nothing is behind.”
- Yani Neko–style case from screenshots: Library “On disk 1” and Home “On disk 0” must not disagree on presence of files.

---

## 2. Context menu vs card zoom

### Current behavior

Home posters use hover scale (`.zoom-hover`). Context menus are separate layers; when the menu is open, the parent card can still scale under the cursor / feel like the menu items are zooming.

### Target behavior

- While a card context menu is open, **disable** the parent card’s hover zoom.
- Context menu items themselves never use `transform: scale` / `scale` on hover.
- When the menu closes, normal card hover zoom (if enabled for that surface) returns.
- Apply consistently to Home (`MissedPosterCard`) and Library (`LibraryShowCard`) context menus. No new zoom on menu rows elsewhere.

### Non-goals

- Removing all card hover zoom app-wide.
- Redesigning menu styling beyond killing zoom interaction bugs.

### Acceptance

- Open a context menu on a Home poster: card does not grow under the menu; menu rows do not scale.
- Same for Library row/card menus.
- Closing the menu restores previous hover behavior.

---

## 3. Syncplay lower controls not clickable

### Current behavior

Server / Room / Nickname (`SyncplayCombobox`) work. Password, Paste invite, and Connect below them do not receive clicks. Combobox menus are `position: absolute; z-index: 30` and open on focus; a leftover open menu (especially Nickname in the 2-column grid) can cover the password cell and the full-width controls underneath.

### Target behavior

- Opening a combobox shows its option list as today.
- Selecting an option, pressing Escape, or focusing/clicking outside **closes** the menu and removes any hit-testing overlay.
- Password, Paste invite, and Connect remain clickable whenever no menu is intentionally open.
- Existing hover-scale opt-outs on the Watch Together page stay; do not rely on scale alone as the fix.

### Implementation notes (guidance, not mandatory structure)

- Ensure `open` is cleared on blur / outside interaction without racing focus moves between comboboxes.
- Prefer closing sibling comboboxes when one opens.
- Avoid leaving an empty or full-height invisible layer when `options.length === 0` or after select.

### Non-goals

- Redesigning Syncplay UX, invite format, or server list.
- Android Syncplay (desktop only remains).

### Acceptance

- After interacting with Server/Room/Nickname, password field focuses and accepts typing.
- Paste invite field accepts paste/typing.
- Connect button fires when server + room are filled (existing enable rules unchanged).

---

## Out of scope (next cycle)

- Library expandable/details panel: larger banner + huge poster, centered action icons, stronger episode presentation.
- Episode progress bar: thin on-disk indicator at bottom of the bar (replace thick overlay strip).
- Download drawer: visible progress bar; compress secondary stats; emphasize ETA / progress / download speed.
- Unaired episode placeholders in the details episode grid (assume 12 if unknown; show `?` in episode totals).
- Broader visual redesign of Home posters.

## Testing checklist

- [ ] Home vs Library “On disk” for a show with files but no catch-up behind.
- [ ] Home progress tooltip still shows Watched / On disk / Missing coherently.
- [ ] Context menu open: no card zoom; menu rows static.
- [ ] Syncplay: exercise all three comboboxes, then click password → paste → Connect.
- [ ] Syncplay: open Nickname dropdown on wide layout; confirm password/Connect not blocked after close.
