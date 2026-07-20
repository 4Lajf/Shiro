# Library Master–Detail (D1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Library into a D1 master–detail page: Taiga table on the left, Shiru-style details + episode cards on the right (drawer on narrow screens).

**Architecture:** Keep existing `LibraryPage` data/actions. Add selection state + a new `LibraryDetailsPanel` that consumes a `LibraryCard`. Table rows gain selected styling and click-to-select. Below ~960px, panel renders as a fixed right drawer with scrim.

**Tech Stack:** Svelte 4, existing AniList media fields, `playAnime`, library actions, SmartImage, dark tooltips.

**Spec:** `docs/superpowers/specs/2026-07-19-library-master-detail-d1-design.md`

## Global Constraints

- Do not regress disk scan, download drawer, context menu, hover ±, or scoreFormat display.
- Reuse existing play/download/remove handlers from `LibraryPage`.
- Prefer composing existing Details/episode patterns over new GraphQL fields.
- Match app dark surfaces (`--dark-color*`, existing Library styles).

---

## File map

| File | Role |
|------|------|
| `common/routes/library/LibraryPage.svelte` | Selection state, split layout, wire panel actions |
| `common/routes/library/components/LibraryShowCard.svelte` | Click select, selected class, stop contextmenu from blocking select |
| `common/routes/library/components/LibraryDetailsPanel.svelte` | **New** — banner/poster/actions/synopsis/episodes |
| `common/routes/library/components/LibraryEpisodeCard.svelte` | **New** — one episode row/card |
| `common/css.css` / panel styles | Narrow-drawer breakpoints if needed in component `<style>` |

---

### Task 1: Selection state + split shell

**Files:** `LibraryPage.svelte`, `LibraryShowCard.svelte`

- [ ] Add `selectedMediaId` (number | null); default to first `filteredCards[0]?.media.id` when list changes and current selection missing.
- [ ] Pass `selected={card.media.id === selectedMediaId}` and `onSelect={() => selectedMediaId = card.media.id}` into `LibraryShowCard`.
- [ ] On row click (not only contextmenu), call `onSelect`.
- [ ] Wrap table + details in `.library-split` flex row; table column `flex: 1 1 48%`; details `flex: 1 1 52%; min-width: 0`.
- [ ] Derive `selectedCard` from `filteredCards`.

**Verify:** Clicking rows highlights selection; selection clears/resets when changing status tab if id not in list.

---

### Task 2: `LibraryDetailsPanel` chrome

**Files:** `LibraryDetailsPanel.svelte` (new), `LibraryPage.svelte`

- [ ] Props: `card`, `onPlay`, `onDownload`, `onRemove`, `onClose` (narrow drawer).
- [ ] Empty state when `!card`.
- [ ] Banner (`bannerImage` / trailer thumb) + gradient; poster via `SmartImage`; title via `anilistClient.title`.
- [ ] Stats row: format, status, score label (`Helper.formatListScore`), `watched/total`.
- [ ] Action buttons: Play, Download, Remove (confirm), Details (open `modal.ANIME_DETAILS`).
- [ ] Genre chips from `media.genres`; synopsis from `media.description` (strip HTML lightly / existing util if any).

**Verify:** Selecting Frieren-like entry shows banner/poster/title/actions without console errors.

---

### Task 3: Episode cards in details

**Files:** `LibraryEpisodeCard.svelte`, `LibraryDetailsPanel.svelte`

- [ ] Build episode list `1..max(total, aired, watched)` (cap reasonably if total unknown — use aired or watched+5).
- [ ] For each ep: label, on-disk if in `availableEpisodes(card)` or files set, watched if `ep <= watched`.
- [ ] Click: if on disk / available → `playAnime(media, ep, force)`; else download/search force true.
- [ ] Visual: dim unaired; disk cue; watched cue.

**Verify:** Clicking an on-disk episode starts play path; missing aired episode triggers download/search.

---

### Task 4: Narrow viewport drawer

**Files:** `LibraryDetailsPanel.svelte`, `LibraryPage.svelte`

- [ ] CSS: default split side-by-side; `@media (max-width: 960px)` hide inline details column; when `selectedMediaId` set, render panel as fixed overlay drawer + scrim; scrim/close clears selection or only closes drawer while keeping selection (prefer close clears for simplicity).
- [ ] Ensure download drawer still usable (z-index below or above consistently — details drawer above content, below modals).

**Verify:** Resize window; list goes full width; selecting opens drawer; close returns to list.

---

### Task 5: Polish + regression check

- [ ] Selected row styles match dark theme; keyboard optional (not required v1).
- [ ] Context menu still works; hover ± / tooltips unchanged.
- [ ] Quick smoke: status tabs, sort, rescan, download drawer toggle.

**Verify:** Manual pass on Electron Library page.

---

## Done when

D1 split works on desktop, drawer fallback on narrow, details actions parity with table/context menu, no regressions to scan/drawer/progress UX.
