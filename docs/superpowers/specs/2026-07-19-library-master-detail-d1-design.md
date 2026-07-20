# Library Master–Detail (D1) Design Addendum

**Date:** 2026-07-19  
**Status:** Approved (visual companion choice **D1 — Anchor**)  
**Parent:** `docs/superpowers/specs/2026-07-19-library-manager-design.md`

## Summary

Evolve the Library page from a **full-width table** into a **master–detail** layout: left pane stays the Taiga-style list; selecting a show opens a **Shiru details panel** on the right (banner, poster, play/download actions, tags, synopsis, episode cards). Scan, drawer, status tabs, and disk model from the parent spec are unchanged.

## Layout

```
┌──────────────────────────────────────────────────────────────┐
│ Header (Library · search · Rescan)                           │
│ Status tabs                                                  │
├────────────────────────────┬─────────────────────────────────┤
│ Taiga table (~48–55%)      │ Details panel (~45–52%)         │
│  · title (link-colored)    │  · banner + poster              │
│  · progress bar + fraction │  · Continue / Download / …      │
│  · score · type · season   │  · tags + synopsis              │
│  · row selection highlight │  · episode cards (scroll)       │
├────────────────────────────┴─────────────────────────────────┤
│ Download drawer (unchanged)                                  │
└──────────────────────────────────────────────────────────────┘
```

- **Default:** first visible row in the active tab is selected (or none if empty).
- **Empty details:** centered muted “Select a show” when nothing is selected.
- **Narrow viewports (&lt; ~960px):** details become a **right slide-over drawer** (D3 behavior as fallback) so the list stays usable; no permanent split.
- Keep page `max-width` shell; within the shell the split uses remaining width.

## Left: Taiga table (delta from current)

Keep current interactions: sort headers, hover ± on progress, context menu, dark tooltips, scoreFormat display.

**Tighten for density (Taiga feel):**

| Column | Behavior |
|--------|----------|
| Title | Compact poster optional (keep small poster); title uses primary/link accent; muted format under title |
| Progress | Existing layered bar + episode fraction; ± only on hover |
| Score | User scoreFormat (existing) |
| Type | Format short label (TV / Movie / …) — can replace or sit with meta |
| Season | Season + year when available |

Row **selected** state: distinct background + left accent (or outline) matching app primary.

## Right: Details panel

Reuse Shiru patterns from Details modal / cards where possible — do **not** invent a second media schema.

**Contents (top → bottom):**

1. Banner image (media banner or trailer fallback) with gradient fade into panel bg  
2. Poster + title + quiet stats (score, format, status, episodes)  
3. **Actions:** Continue/Play (same as card Play), Download next missing, overflow for Remove / Reveal / Edit list (same handlers as context menu)  
4. Genre/tag chips  
5. Synopsis (clamped with expand if long)  
6. **Episode list:** scrollable cards showing episode number, title if known, on-disk vs missing cue; click plays/downloads that episode via existing `playAnime` paths

**Data:** selected card’s `media` + `files` / `torrentEpisodes` / watched-aired-total already on `LibraryCard`. Episode titles from existing episode metadata helpers when available; otherwise “Episode N”.

## Non-goals (this addendum)

- D2–D6 alternate pane geometries (minimal 2-col, stack split, triple pane, episode tiles as primary)  
- Replacing the bottom download drawer  
- Changing disk scan / Anitomy pipeline  
- Android-specific master–detail (use drawer fallback when narrow)

## Decisions

| Topic | Choice |
|-------|--------|
| Variant | **D1** side-by-side Taiga + Shiru details |
| Narrow screens | Slide-over details (D3-like) |
| Selection | Click row selects; context menu still works without changing selection unless click |
| Episode cards | In details panel only (not in table rows) |
| Existing Details modal | Still available from context menu “View details” / Edit list |

## Success criteria

- Selecting a show updates the right panel without full page navigation  
- Play / Download / Remove from details match table/context-menu behavior  
- Progress bar + hover ± and dark tooltips still work in the list  
- At mobile/narrow widths, list remains full-width and details overlay  
