# Library / Home / Syncplay Bug Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Align Home “On disk” with Library’s any-file meaning, stop context-menu / card zoom fights, and make Syncplay password / paste / Connect clickable again.

**Architecture:** Extend Home’s `localDisk` scan + pure counters so tooltip “On disk” counts all known files for a media id while catch-up bar coloring keeps using ready/missing. Kill global button `scale` on `.card-menu-item` and keep card hover zoom off while menus are open. Fix `SyncplayCombobox` so menus close on blur/Escape and cannot leave a hit-blocking layer over lower fields.

**Tech Stack:** Svelte 4, `simple-store-svelte`, existing `node --experimental-default-type=module …/selftest.mjs` pattern, Electron desktop Syncplay UI.

**Spec:** `docs/superpowers/specs/2026-07-19-library-home-syncplay-bugs-design.md`

## Global Constraints

- On-disk definition: **any episode file** known for the show (Library meaning), not unwatched-ready only.
- Missing stays behind-and-not-ready; bar coloring may keep ready/missing segments.
- Suppress **card** hover zoom while a context menu is open; menu rows never scale.
- Syncplay: targeted combobox close/layering fix only — no form rebuild.
- Desktop Syncplay only; do not change Android stub.
- Out of scope: library details visuals, episode-bar redesign, download drawer, unaired placeholders.

---

## File map

| File | Role |
|------|------|
| `common/modules/seasonal/grab/localDisk.js` | Expand scan targets + `countOnDiskEpisodes` |
| `common/modules/seasonal/grab/selftest.mjs` | Unit tests for disk count helpers |
| `common/routes/seasonal/components/MissedPosterCard.svelte` | Tooltip “On disk” uses any-file count |
| `common/css.css` | Opt out `.card-menu-item` from global button hover scale |
| `common/routes/seasonal/components/MissedPosterCard.svelte` | Confirm `zoom-hover` off when `menuOpen` |
| `common/routes/library/components/LibraryShowCard.svelte` | Menu item styles already plain; rely on global CSS opt-out |
| `common/routes/w2g/components/SyncplayCombobox.svelte` | Close on blur / Escape; avoid covering lower fields |

---

### Task 1: Home “On disk” = any episode file

**Files:**
- Modify: `common/modules/seasonal/grab/localDisk.js`
- Modify: `common/modules/seasonal/grab/selftest.mjs`
- Modify: `common/routes/seasonal/components/MissedPosterCard.svelte`
- Test: `common/modules/seasonal/grab/selftest.mjs`

**Interfaces:**
- Consumes: existing `localDiskKey`, `isOnDisk`, `countBehindDisk`, `scanLocalDisk`, `localDiskMap`
- Produces:
  - `countOnDiskEpisodes(anilistId, map = localDiskMap.value): number` — count of `true` keys matching `${anilistId}:`
  - `scanLocalDisk` also probes watched episodes in range `max(1, progress - MAX_BEHIND_SCAN + 1) … progress` (in addition to behind / nextEpisode), so caught-up shows still populate the map
  - `countBehindDisk` unchanged (still ready/missing for catch-up)

- [ ] **Step 1: Write failing selftests for `countOnDiskEpisodes`**

Add to `common/modules/seasonal/grab/selftest.mjs` (after imports, new section):

```js
import { countOnDiskEpisodes, countBehindDisk, localDiskKey } from './localDisk.js'

console.log('localDisk')
ok('countOnDiskEpisodes counts any mapped eps for media', () => {
  const map = {
    [localDiskKey(10, 1)]: true,
    [localDiskKey(10, 3)]: true,
    [localDiskKey(11, 1)]: true
  }
  assert.equal(countOnDiskEpisodes(10, map), 2)
  assert.equal(countOnDiskEpisodes(11, map), 1)
  assert.equal(countOnDiskEpisodes(99, map), 0)
})
ok('countBehindDisk stays ready-only when caught up', () => {
  const map = { [localDiskKey(10, 3)]: true }
  const r = countBehindDisk({ media: { id: 10 }, progress: 3, latestAired: 3, behind: 0 }, map)
  assert.equal(r.ready, 0)
  assert.equal(r.missing, 0)
  assert.equal(countOnDiskEpisodes(10, map), 1)
})
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `node --experimental-default-type=module common/modules/seasonal/grab/selftest.mjs`

Expected: FAIL — `countOnDiskEpisodes` is not exported / not a function.

- [ ] **Step 3: Implement `countOnDiskEpisodes` + expand scan targets**

In `localDisk.js`, add:

```js
/**
 * Count all episodes known on disk for a media id (any progress state).
 * @param {number} anilistId
 * @param {Record<string, boolean>} [map]
 */
export function countOnDiskEpisodes (anilistId, map = localDiskMap.value) {
  if (anilistId == null) return 0
  const prefix = `${anilistId}:`
  let n = 0
  for (const [k, ok] of Object.entries(map || {})) {
    if (ok && k.startsWith(prefix)) n++
  }
  return n
}
```

In `scanLocalDisk`, inside the per-card loop, **also** add watched-range targets before the `behind <= 0` early continue (or in both branches):

```js
// Probe recently watched episodes so "On disk" still counts files after catch-up.
const watchedEnd = progress
const watchedStart = Math.max(1, watchedEnd - MAX_BEHIND_SCAN + 1)
for (let ep = watchedStart; ep <= watchedEnd; ep++) {
  targets.set(localDiskKey(id, ep), { id, ep })
}
```

Keep existing behind-range and `nextEpisode` logic. Do **not** wipe the map with `{}` when the only targets are watched-range probes that all fail — only assign `localDiskMap.value = next` from actual probe results (empty object is fine when nothing is on disk).

Important: today when `!targets.size` the code sets `localDiskMap.value = {}`. After adding watched-range probes, cards with `progress >= 1` always contribute targets, so caught-up shows are scanned.

- [ ] **Step 4: Wire Home tooltip to any-file count**

In `MissedPosterCard.svelte`:

1. Import `countOnDiskEpisodes` alongside `countBehindDisk`.
2. Add derived:

```js
$: onDiskCount = card?.media?.id != null
  ? countOnDiskEpisodes(card.media.id, $localDiskMap)
  : 0
```

3. In the progress tooltip, change the “On disk” value from `diskBehind.ready` to `onDiskCount`. Keep Missing as `diskBehind.missing`. Keep `readyRatio` / `missingRatio` based on `diskBehind` (catch-up bar unchanged).

- [ ] **Step 5: Re-run selftests — expect PASS**

Run: `node --experimental-default-type=module common/modules/seasonal/grab/selftest.mjs`

Expected: all tests pass, including new `localDisk` section.

- [ ] **Step 6: Manual check**

On Home, open a show that Library reports “On disk ≥ 1” with no catch-up behind (e.g. Yani Neko). Tooltip “On disk” must be ≥ 1, not 0.

- [ ] **Step 7: Commit**

```bash
git add common/modules/seasonal/grab/localDisk.js common/modules/seasonal/grab/selftest.mjs common/routes/seasonal/components/MissedPosterCard.svelte
git commit -m "$(cat <<'EOF'
fix(home): count On disk as any episode file like Library

EOF
)"
```

---

### Task 2: Context menu — no zoom on menu / card while open

**Files:**
- Modify: `common/css.css` (global hover scale block ~1185–1227)
- Modify: `common/routes/seasonal/components/MissedPosterCard.svelte` (verify / harden `zoom-hover`)
- Modify: `common/routes/library/components/LibraryShowCard.svelte` (menu item opt-out if needed)
- Test: manual UI

**Interfaces:**
- Consumes: existing `menuOpen`, `.zoom-hover`, global `button:hover { scale: … }`
- Produces: `.card-menu-item` never scales; Home card scale off while `menuOpen`

- [ ] **Step 1: Opt out menu items from global button scale**

In `common/css.css`, inside the `@media (hover: hover) and (pointer: fine)` block, update the button hover scale rule so menu items are excluded:

Find:

```css
button:not([disabled], .long-button):hover {
  scale: 1.04;
}
```

Replace with:

```css
button:not([disabled], .long-button, .card-menu-item):hover {
  scale: 1.04;
}
```

Also exclude from the transition selector if it causes layout jitter — add `.card-menu-item` to the `:not(...)` list on the shared `transition: scale` rule the same way.

Optionally add an explicit reset near other menu styles (either in `css.css` or both card components):

```css
.card-menu-item:hover,
.card-menu-item:focus {
  scale: 1 !important;
  transform: none;
}
```

Prefer the global `:not(.card-menu-item)` exclusion first; add the `!important` reset only if something still scales.

- [ ] **Step 2: Harden Home card zoom while menu open**

In `MissedPosterCard.svelte`, confirm the root still has:

```svelte
class:zoom-hover={!enablePreview && !menuOpen}
```

If any other hover-zoom class applies while `menuOpen` (e.g. preview path scales the card under a portaled menu), gate that path on `!menuOpen` as well. Do **not** remove normal hover zoom when the menu is closed.

Library table rows have no card zoom today — no new zoom behavior. They only need the `.card-menu-item` scale opt-out.

- [ ] **Step 3: Manual verify**

1. Home poster: right-click → menu open → card does not grow; menu rows do not scale on hover.
2. Library row: right-click → menu rows do not scale.
3. Close menus → Home poster hover zoom (when preview disabled) still works.

- [ ] **Step 4: Commit**

```bash
git add common/css.css common/routes/seasonal/components/MissedPosterCard.svelte common/routes/library/components/LibraryShowCard.svelte
git commit -m "$(cat <<'EOF'
fix(ui): stop context menu items and open menus from zooming

EOF
)"
```

---

### Task 3: Syncplay — password / paste / Connect clickable

**Files:**
- Modify: `common/routes/w2g/components/SyncplayCombobox.svelte`
- Test: manual on Watch Together (desktop)

**Interfaces:**
- Consumes: existing `open`, `options`, `onWindowClick`, focus/blur handlers
- Produces: menu closes on blur (after mousedown on items), Escape, and select; no leftover overlay over siblings

**Root cause to fix:** `on:focus` sets `open = true`, but `on:blur` only calls `commit()` and never sets `open = false`. Tabbing or clicking toward password leaves the Nickname/Server/Room menu open (`position: absolute; z-index: 30`), which intercepts clicks on password / paste / Connect.

- [ ] **Step 1: Close menu on blur without breaking item clicks**

In `SyncplayCombobox.svelte`, track a blur timer and close safely:

```js
let open = false
/** @type {ReturnType<typeof setTimeout> | null} */
let blurTimer = null

function clearBlurTimer () {
  if (blurTimer != null) {
    clearTimeout(blurTimer)
    blurTimer = null
  }
}

function scheduleClose () {
  clearBlurTimer()
  blurTimer = setTimeout(() => {
    blurTimer = null
    open = false
  }, 120)
}

function keepOpenForMenu () {
  clearBlurTimer()
}
```

On the input:

```svelte
on:focus={() => { clearBlurTimer(); open = true }}
on:blur={() => { commit(); scheduleClose() }}
```

On the dropdown container (menu root), cancel scheduled close so picking an option still works:

```svelte
<div
  class="sp-combo-menu ..."
  role="listbox"
  on:mousedown|preventDefault={keepOpenForMenu}
>
```

After `select(opt)`, keep `open = false` (already present).

- [ ] **Step 2: Escape closes menu**

On the input `keydown` handler, extend:

```js
on:keydown={(e) => {
  if (e.key === 'Escape') {
    e.preventDefault()
    open = false
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    commit()
    open = false
  }
}}
```

- [ ] **Step 3: Toggle button should not leave orphan menus**

Ensure the chevron toggle sets `open = !open` and calls `clearBlurTimer()` when opening. When closing via toggle, `open = false` immediately.

- [ ] **Step 4: Manual verify (desktop Watch Together)**

1. Focus Server → list opens → Tab/click into Room → previous menu closed.
2. Focus Nickname (wide 2-col layout) → open list → click **Server password** → caret focuses, typing works.
3. Click **Paste invite** → accepts text.
4. Fill server + room → **Connect** clicks and starts connect (or shows existing validation/errors).
5. Open Nickname list, press Escape → list closes; password clickable.

- [ ] **Step 5: Commit**

```bash
git add common/routes/w2g/components/SyncplayCombobox.svelte
git commit -m "$(cat <<'EOF'
fix(syncplay): close combobox menus so lower fields stay clickable

EOF
)"
```

---

## Plan self-review

| Spec requirement | Task |
|------------------|------|
| Home On disk = any file | Task 1 |
| Missing stays behind-and-not-ready; bar coloring may keep ready/missing | Task 1 (tooltip only changes On disk number) |
| Card zoom off while menu open | Task 2 |
| Menu rows never scale | Task 2 (global CSS) |
| Syncplay password / paste / Connect clickable | Task 3 |
| No library visual redesign / drawer / episode bar / placeholders | Explicitly out of file map |

No TBD/placeholder steps. Signatures: `countOnDiskEpisodes(anilistId, map)`, `countBehindDisk` unchanged.
