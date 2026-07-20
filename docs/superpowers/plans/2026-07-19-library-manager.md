# Library Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Torrents tab with a Taiga-inspired Library page: status tabs, horizontal show cards with layered episode bars, Electron folder scanning via WASM Anitomy, and the existing torrent manager in a bottom drawer.

**Architecture:** Keep route key `torrent_manager`. New `common/modules/library/` owns scan → resolve → disk map → per-media aggregation. `LibraryPage` mounts at the old Torrents route; `DownloadDrawer` wraps today’s torrent table. Electron gains allowlisted FS IPC; Capacitor stubs return empty walks.

**Tech Stack:** Svelte (common/), Electron IPC + preload bridge, existing `anitomyscript` WASM Anitomy, `AnimeResolver`, `Helper.userLists`, `torrent.js` + `animehash`, node `selftest.mjs` (no vitest).

**Spec:** `docs/superpowers/specs/2026-07-19-library-manager-design.md`

## Global Constraints

- Route id stays `page.TORRENT_MANAGER` / `'torrent_manager'` — only UI/nav rename to Library
- Anitomy via existing WASM (`anitomyscript` / `anitomyParse.js`) — do not add native Anitomy
- Full folder scan is Electron-only in v1; Android uses torrent-derived on-disk counts
- Folder roots = `settings.torrentPathNew` + `settings.libraryFolders[]`
- `libraryScanOnStartup` defaults to `false`
- Default status tab = Watching; sort within tab = title A–Z
- Layered bar: watched ⊂ on disk ⊂ aired ⊂ total (disk may overflow aired with distinct cue)
- Remove (v1) deletes **all** on-disk files for that show after confirm
- Nav badge = staging count + loaded download activity (not seeding-only)
- Do not introduce vitest/jest; use `common/modules/library/selftest.mjs`
- Prefer pnpm for any package scripts

---

## File map

| Path | Responsibility |
|------|----------------|
| `common/modules/util.js` | Defaults: `libraryFolders`, `libraryScanOnStartup` |
| `common/routes/settings/tabs/ClientTab.svelte` | Library folders UI + startup scan toggle |
| `common/modules/bridge.js` | `COMMON.listVideoFiles`, `deleteFiles`, `revealInFolder` stubs |
| `electron/src/preload/preload.js` | Expose new common IPC |
| `electron/src/main/libraryFs.js` (new) | Allowlisted walk / delete / reveal |
| `electron/src/main/app.js` (or ipc registration site) | Register handlers |
| `capacitor/...` or bridge defaults only | No-op stubs (already via `commonDefaults`) |
| `common/modules/library/types.js` | JSDoc typedefs |
| `common/modules/library/episodeMath.js` | Pure aired/total/bar math |
| `common/modules/library/aggregate.js` | Pure merge: list media + disk files + torrent eps → card model |
| `common/modules/library/diskMap.js` | Writable store + cache persist + verify |
| `common/modules/library/scan.js` | Walk → Anitomy/resolver → update diskMap |
| `common/modules/library/lists.js` | Flatten `Helper.userLists` into status buckets |
| `common/modules/library/index.js` | Public API: `rescanLibrary`, `libraryCards`, startup hook |
| `common/modules/library/selftest.mjs` | Pure-helper tests |
| `common/routes/library/LibraryPage.svelte` | Page shell |
| `common/routes/library/components/StatusTabs.svelte` | Status tabs |
| `common/routes/library/components/LibraryShowCard.svelte` | Horizontal card + layered bar |
| `common/routes/library/components/EpisodeBar.svelte` | Layered bar only |
| `common/routes/library/components/DownloadDrawer.svelte` | Collapsible torrent manager |
| `common/routes/torrentManager/TorrentPage.svelte` | Thin re-export or delete after Router switch |
| `common/routes/Router.svelte` | Mount `LibraryPage` |
| `common/components/navigation/components/NavItem.svelte` | Library label/icon + badge |

---

### Task 1: Settings defaults + ClientTab library folders

**Files:**
- Modify: `common/modules/util.js` (`defaults` object ~line 638+)
- Modify: `common/routes/settings/tabs/ClientTab.svelte`
- Test: manual settings UI (no selftest)

**Interfaces:**
- Consumes: `COMMON.pickFolder`, `settings` writable / `settings.value` mutation pattern already used in ClientTab
- Produces: `settings.libraryFolders: string[]`, `settings.libraryScanOnStartup: boolean`

- [ ] **Step 1: Add defaults**

In `common/modules/util.js` inside `defaults`, after `torrentPathNew`:

```js
torrentPathNew: undefined,
libraryFolders: [],
libraryScanOnStartup: false,
```

- [ ] **Step 2: Add ClientTab UI**

Near the torrent path SettingCard, add:

```svelte
<SettingCard title='Library Folders' description='Extra folders scanned for on-disk episodes (in addition to the torrent download path). Electron only.'>
  <div class='d-flex flex-column gap-10 w-full'>
    {#each settings.libraryFolders || [] as folder, i}
      <div class='d-flex align-items-center'>
        <span class='text-truncate flex-1 mr-10'>{folder}</span>
        <button type='button' class='btn btn-square' use:click={() => {
          settings.libraryFolders = settings.libraryFolders.filter((_, idx) => idx !== i)
        }} title='Remove folder'>Remove</button>
      </div>
    {/each}
    <button type='button' class='btn btn-primary' use:click={() => {
      COMMON.pickFolder('Select library folder').then(({ path, cancelled = false }) => {
        if (cancelled || !path) return
        const next = [...(settings.libraryFolders || [])]
        if (!next.includes(path)) {
          next.push(path)
          settings.libraryFolders = next
        }
      })
    }}>Add Folder</button>
  </div>
</SettingCard>

<SettingCard title='Scan Library on Startup' description='Walk library folders when the app starts. Off by default for large libraries.'>
  <input type='checkbox' bind:checked={settings.libraryScanOnStartup} />
</SettingCard>
```

Adapt to ClientTab’s existing SettingCard / checkbox patterns (match neighboring markup exactly).

- [ ] **Step 3: Manual check**

Run Electron app → Settings → Client → confirm folders persist after restart (settings cache).

- [ ] **Step 4: Commit**

```bash
git add common/modules/util.js common/routes/settings/tabs/ClientTab.svelte
git commit -m "feat(library): add library folder settings defaults and Client tab UI"
```

---

### Task 2: Electron FS bridge (list / delete / reveal)

**Files:**
- Create: `electron/src/main/libraryFs.js`
- Modify: `electron/src/preload/preload.js` (`common` expose block)
- Modify: IPC registration file used by `common:pickFolder` (find via grep `common:pickFolder` in `electron/src/main/`)
- Modify: `common/modules/bridge.js` (`commonDefaults`)
- Test: manual invoke from DevTools or temporary log in Library later

**Interfaces:**
- Consumes: Node `fs/promises`, `path`, Electron `shell`
- Produces:
  - `COMMON.listVideoFiles(roots: string[]) => Promise<{ files: Array<{ path: string, size: number, mtime: number }>, errors: Array<{ root: string, message: string }> }>`
  - `COMMON.deleteFiles(paths: string[], allowedRoots: string[]) => Promise<{ deleted: string[], failed: Array<{ path: string, message: string }> }>`
  - `COMMON.revealInFolder(filePath: string) => Promise<void>`
  - Capacitor / missing bridge: defaults return `{ files: [], errors: [] }`, `{ deleted: [], failed: [] }`, no-op

- [ ] **Step 1: Implement `libraryFs.js`**

```js
import fs from 'fs/promises'
import path from 'path'
import { shell } from 'electron'

const VIDEO_EXT = new Set(['.mkv', '.mp4', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.ts', '.m2ts'])

function isInsideRoot (filePath, root) {
  const resolved = path.resolve(filePath)
  const rootResolved = path.resolve(root)
  return resolved === rootResolved || resolved.startsWith(rootResolved + path.sep)
}

function assertAllowed (filePath, allowedRoots) {
  if (!allowedRoots?.length) throw new Error('No allowed roots')
  if (!allowedRoots.some(r => isInsideRoot(filePath, r))) {
    throw new Error('Path not under an allowed library root')
  }
}

async function walk (root, out, errors) {
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch (e) {
    errors.push({ root, message: e.message })
    return
  }
  for (const ent of entries) {
    const full = path.join(root, ent.name)
    try {
      if (ent.isDirectory()) await walk(full, out, errors)
      else if (ent.isFile() && VIDEO_EXT.has(path.extname(ent.name).toLowerCase())) {
        const st = await fs.stat(full)
        out.push({ path: full, size: st.size, mtime: st.mtimeMs })
      }
    } catch (e) {
      errors.push({ root: full, message: e.message })
    }
  }
}

export async function listVideoFiles (roots = []) {
  const files = []
  const errors = []
  const unique = [...new Set((roots || []).filter(Boolean).map(r => path.resolve(r)))]
  for (const root of unique) await walk(root, files, errors)
  return { files, errors }
}

export async function deleteFiles (paths = [], allowedRoots = []) {
  const deleted = []
  const failed = []
  for (const p of paths) {
    try {
      assertAllowed(p, allowedRoots)
      await fs.unlink(p)
      deleted.push(p)
    } catch (e) {
      failed.push({ path: p, message: e.message })
    }
  }
  return { deleted, failed }
}

export async function revealInFolder (filePath) {
  shell.showItemInFolder(filePath)
}
```

- [ ] **Step 2: Register IPC**

Where `common:pickFolder` is handled, add:

```js
import * as libraryFs from './libraryFs.js'
ipcMain.handle('common:listVideoFiles', (_e, roots) => libraryFs.listVideoFiles(roots))
ipcMain.handle('common:deleteFiles', (_e, paths, allowedRoots) => libraryFs.deleteFiles(paths, allowedRoots))
ipcMain.handle('common:revealInFolder', (_e, filePath) => libraryFs.revealInFolder(filePath))
```

- [ ] **Step 3: Preload**

In `contextBridge.exposeInMainWorld('common', { ... })`:

```js
listVideoFiles: (roots) => ipcRenderer.invoke('common:listVideoFiles', roots),
deleteFiles: (paths, allowedRoots) => ipcRenderer.invoke('common:deleteFiles', paths, allowedRoots),
revealInFolder: (filePath) => ipcRenderer.invoke('common:revealInFolder', filePath),
```

- [ ] **Step 4: Bridge defaults**

In `common/modules/bridge.js` `commonDefaults`:

```js
listVideoFiles: async () => ({ files: [], errors: [] }),
deleteFiles: async () => ({ deleted: [], failed: [] }),
revealInFolder: async () => {},
```

- [ ] **Step 5: Smoke test**

From Electron renderer DevTools (after rebuild):

```js
await window.common.listVideoFiles(['C:\\\\path\\\\to\\\\small\\\\anime\\\\folder'])
```

Expected: `{ files: [...], errors: [] }` with video paths only.

- [ ] **Step 6: Commit**

```bash
git add electron/src/main/libraryFs.js electron/src/preload/preload.js electron/src/main/*.js common/modules/bridge.js
git commit -m "feat(library): add Electron allowlisted video walk and delete IPC"
```

---

### Task 3: Pure episode math + aggregate + selftest (TDD)

**Files:**
- Create: `common/modules/library/types.js`
- Create: `common/modules/library/episodeMath.js`
- Create: `common/modules/library/aggregate.js`
- Create: `common/modules/library/selftest.mjs`

**Interfaces:**
- Consumes: none (pure)
- Produces:
  - `resolveAiredCount(media) => number`
  - `resolveTotalCount(media) => number`
  - `barWidths({ watched, onDisk, aired, total }) => { total, aired, onDisk, watched, overflowDisk }` — fractions 0–1 of total track; `overflowDisk` true when onDisk > aired
  - `buildLibraryCard({ media, diskFiles, torrentEpisodes }) => LibraryCard`
  - `mergeDiskFiles(filesByMediaId, pathEntries) => Map`
  - `uniqueEpisodeCount(files) => number`

- [ ] **Step 1: Write failing selftest**

Create `common/modules/library/selftest.mjs`:

```js
/**
 * Run: node --experimental-default-type=module common/modules/library/selftest.mjs
 */
import assert from 'node:assert/strict'
import { barWidths, resolveAiredCount, uniqueEpisodeCount } from './episodeMath.js'
import { buildLibraryCard } from './aggregate.js'

let passed = 0
function ok (name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { console.error(`  ✗ ${name}`); console.error(e); process.exitCode = 1 }
}

console.log('episodeMath')
ok('bar layers nest when disk <= aired', () => {
  const w = barWidths({ watched: 4, onDisk: 7, aired: 8, total: 28 })
  assert.ok(w.watched <= w.onDisk && w.onDisk <= w.aired && w.aired <= 1)
  assert.equal(w.overflowDisk, false)
})
ok('disk overflow flagged when onDisk > aired', () => {
  const w = barWidths({ watched: 2, onDisk: 12, aired: 8, total: 12 })
  assert.equal(w.overflowDisk, true)
  assert.ok(w.onDisk > w.aired)
})
ok('aired from nextAiringEpisode', () => {
  assert.equal(resolveAiredCount({ nextAiringEpisode: { episode: 9 }, airingSchedule: { nodes: [] } }), 8)
})
ok('unique episodes', () => {
  assert.equal(uniqueEpisodeCount([{ episode: 1 }, { episode: 1 }, { episode: 2 }]), 2)
})

console.log('aggregate')
ok('builds card counts', () => {
  const media = {
    id: 1,
    title: { userPreferred: 'Test', english: 'Test', romaji: 'Test' },
    episodes: 12,
    status: 'RELEASING',
    nextAiringEpisode: { episode: 6 },
    airingSchedule: { nodes: [] },
    mediaListEntry: { progress: 3, status: 'CURRENT', score: 8 }
  }
  const card = buildLibraryCard({
    media,
    diskFiles: [
      { path: '/a/01.mkv', episode: 1, mtime: 1, size: 1, source: 'scan' },
      { path: '/a/02.mkv', episode: 2, mtime: 1, size: 1, source: 'scan' },
      { path: '/a/04.mkv', episode: 4, mtime: 1, size: 1, source: 'scan' }
    ],
    torrentEpisodes: [3],
    torrentHashes: ['abc']
  })
  assert.equal(card.watched, 3)
  assert.equal(card.onDisk, 4) // 1,2,3,4
  assert.equal(card.aired, 5)
  assert.equal(card.total, 12)
  assert.deepEqual(card.torrentHashes, ['abc'])
})

if (!process.exitCode) console.log(`\n${passed} passed`)
```

- [ ] **Step 2: Run — expect FAIL**

```bash
node --experimental-default-type=module common/modules/library/selftest.mjs
```

Expected: module not found / export errors.

- [ ] **Step 3: Implement `episodeMath.js`**

```js
/** @param {any} media */
export function resolveAiredCount (media) {
  if (!media) return 0
  const nodes = media.airingSchedule?.nodes || []
  const past = nodes.filter(n => n?.airingAt && n.airingAt * 1000 <= Date.now())
  let aired = 0
  for (const n of past) if (n.episode > aired) aired = n.episode
  if (!aired && media.nextAiringEpisode?.episode) {
    aired = Math.max(0, media.nextAiringEpisode.episode - 1)
  }
  if (!aired && media.status === 'FINISHED' && media.episodes) aired = media.episodes
  return aired || 0
}

/** @param {any} media */
export function resolveTotalCount (media) {
  if (!media) return 0
  return media.episodes || resolveAiredCount(media) || 0
}

export function uniqueEpisodeCount (files = []) {
  return new Set(files.map(f => Number(f.episode)).filter(n => Number.isFinite(n) && n > 0)).size
}

export function barWidths ({ watched = 0, onDisk = 0, aired = 0, total = 0 }) {
  const t = Math.max(1, Number(total) || 0)
  const w = Math.min(t, Math.max(0, Number(watched) || 0))
  const d = Math.max(0, Number(onDisk) || 0)
  const a = Math.max(0, Number(aired) || 0)
  return {
    total: 1,
    aired: Math.min(1, a / t),
    onDisk: Math.min(1, d / t),
    watched: Math.min(1, w / t),
    overflowDisk: d > a
  }
}
```

- [ ] **Step 4: Implement `aggregate.js`**

```js
import { resolveAiredCount, resolveTotalCount, uniqueEpisodeCount } from './episodeMath.js'

/**
 * @param {{ media: any, diskFiles?: any[], torrentEpisodes?: number[], torrentHashes?: string[] }} opts
 */
export function buildLibraryCard ({ media, diskFiles = [], torrentEpisodes = [], torrentHashes = [] }) {
  const fromTorrent = torrentEpisodes.map(episode => ({
    path: '', episode, mtime: 0, size: 0, source: 'torrent'
  }))
  const files = [...diskFiles, ...fromTorrent]
  const onDisk = uniqueEpisodeCount(files)
  return {
    media,
    watched: media?.mediaListEntry?.progress || 0,
    onDisk,
    aired: resolveAiredCount(media),
    total: resolveTotalCount(media),
    files: diskFiles,
    torrentHashes: torrentHashes || []
  }
}

export function mediaSortTitle (media) {
  return (media?.title?.userPreferred || media?.title?.english || media?.title?.romaji || '').toLowerCase()
}
```

- [ ] **Step 5: Add `types.js` JSDoc** (typedef `LibraryCard` matching the object above).

- [ ] **Step 6: Run selftest — expect PASS**

```bash
node --experimental-default-type=module common/modules/library/selftest.mjs
```

Expected: all `✓` and `N passed`.

- [ ] **Step 7: Commit**

```bash
git add common/modules/library/
git commit -m "feat(library): add episode math, aggregate helpers, and selftest"
```

---

### Task 4: Disk map store, cache, verify

**Files:**
- Create: `common/modules/library/diskMap.js`
- Modify: `common/modules/library/selftest.mjs` (add verify/cache pure tests if helpers are pure-exported)
- Modify: use `cache.setEntry(caches.GENERAL, 'libraryDiskMap', data)` pattern from `settings.js`

**Interfaces:**
- Consumes: `cache`, `caches.GENERAL` from `@/modules/cache.js`; `writable` from svelte/store
- Produces:
  - `libraryDiskMap` — `writable<Record<path, { mediaId: number, episode: number, mtime: number, size: number }>>`
  - `loadDiskMap()`, `persistDiskMap()`
  - `upsertDiskEntries(entries)`
  - `removeDiskPaths(paths: string[])`
  - `verifyDiskMap(existsFn) => Promise<{ removed: string[] }>` where `existsFn(path) => Promise<boolean>`
  - `filesForMedia(mediaId) => Array<{ path, episode, mtime, size, source: 'scan' }>`

- [ ] **Step 1: Implement store**

```js
import { writable, get } from 'svelte/store'
import { cache, caches } from '@/modules/cache.js'

/** @type {import('svelte/store').Writable<Record<string, { mediaId: number, episode: number, mtime: number, size: number }>>} */
export const libraryDiskMap = writable({})

export function loadDiskMap () {
  const stored = cache.general?.value?.libraryDiskMap || {}
  libraryDiskMap.set(stored)
}

export function persistDiskMap () {
  cache.setEntry(caches.GENERAL, 'libraryDiskMap', get(libraryDiskMap))
}

export function upsertDiskEntries (entries) {
  libraryDiskMap.update(map => {
    const next = { ...map }
    for (const e of entries) {
      if (!e?.path || !e.mediaId || !e.episode) continue
      next[e.path] = { mediaId: e.mediaId, episode: e.episode, mtime: e.mtime || 0, size: e.size || 0 }
    }
    return next
  })
  persistDiskMap()
}

export function removeDiskPaths (paths) {
  libraryDiskMap.update(map => {
    const next = { ...map }
    for (const p of paths) delete next[p]
    return next
  })
  persistDiskMap()
}

export function filesForMedia (mediaId) {
  const map = get(libraryDiskMap)
  return Object.entries(map)
    .filter(([, v]) => v.mediaId === mediaId)
    .map(([path, v]) => ({ path, episode: v.episode, mtime: v.mtime, size: v.size, source: 'scan' }))
}

export async function verifyDiskMap (existsFn) {
  const map = get(libraryDiskMap)
  const removed = []
  for (const p of Object.keys(map)) {
    if (!(await existsFn(p))) removed.push(p)
  }
  if (removed.length) removeDiskPaths(removed)
  return { removed }
}
```

Note: confirm `cache.general.value` shape — if GENERAL settings and other keys coexist, store `libraryDiskMap` beside `settings` the same way other GENERAL keys are stored. If only `settings` is under GENERAL, nest under a dedicated key via `cache.setEntry(caches.GENERAL, 'libraryDiskMap', …)` and read with the project’s existing `getEntry` API (match `settings.js` / `cache.js` usage exactly; adjust `loadDiskMap` if `cache.general` is the whole bag).

- [ ] **Step 2: Export pure verify helper for selftest** (optional): test that missing paths are dropped when `existsFn` returns false for one path.

- [ ] **Step 3: Commit**

```bash
git add common/modules/library/diskMap.js common/modules/library/selftest.mjs
git commit -m "feat(library): persist and verify library disk map"
```

---

### Task 5: Scan pipeline (Anitomy + AnimeResolver)

**Files:**
- Create: `common/modules/library/scan.js`
- Create: `common/modules/library/lists.js`
- Create: `common/modules/library/index.js`

**Interfaces:**
- Consumes: `COMMON.listVideoFiles`, `AnimeResolver.resolveFileAnime`, `settings.value`, `upsertDiskEntries`, `path` basename / dirname
- Produces:
  - `getLibraryRoots() => string[]`
  - `scanLibraryFolders({ onProgress? }) => Promise<{ matched: number, unmatched: number, errors: [...] }>`
  - `flattenUserLists(listsResponse) => { CURRENT: media[], REPEATING: media[], ... }`
  - `collectTorrentEpisodesForMedia(mediaId) => { episodes: number[], hashes: string[] }` using `animehash` + torrent stores

- [ ] **Step 1: `getLibraryRoots` + scan**

```js
import { COMMON } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import AnimeResolver from '@/modules/anime/animeresolver.js'
import { upsertDiskEntries } from './diskMap.js'

export function getLibraryRoots () {
  const roots = []
  if (settings.value.torrentPathNew) roots.push(settings.value.torrentPathNew)
  for (const f of settings.value.libraryFolders || []) if (f) roots.push(f)
  return [...new Set(roots)]
}

function parentFolderName (filePath) {
  const norm = String(filePath || '').replace(/\\/g, '/')
  const parts = norm.split('/').filter(Boolean)
  return parts.length >= 2 ? parts[parts.length - 2] : ''
}

export async function scanLibraryFolders ({ onProgress } = {}) {
  const roots = getLibraryRoots()
  const { files, errors } = await COMMON.listVideoFiles(roots)
  let matched = 0
  let unmatched = 0
  const batch = []

  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    onProgress?.({ current: i + 1, total: files.length })
    const fileResolved = (await AnimeResolver.resolveFileAnime(file.path))?.[0]
    let media = fileResolved?.media
    let episode = Number(fileResolved?.episode)
    if ((!media?.id || fileResolved?.failed) && parentFolderName(file.path)) {
      // Taiga-style: identify show from parent folder; keep episode from file parse when present
      const folderResolved = (await AnimeResolver.resolveFileAnime(`${parentFolderName(file.path)} - 01.mkv`))?.[0]
      if (folderResolved?.media?.id && !folderResolved.failed) media = folderResolved.media
    }
    const mediaId = media?.id
    if (!mediaId || !Number.isFinite(episode) || episode <= 0) {
      unmatched++
      continue
    }
    matched++
    batch.push({ path: file.path, mediaId, episode, mtime: file.mtime, size: file.size })
    if (batch.length >= 50) upsertDiskEntries(batch.splice(0, batch.length))
  }
  if (batch.length) upsertDiskEntries(batch)
  return { matched, unmatched, errors }
}
```

Renderer has no Node `path` module in common/ — use string helpers only. Validate `resolveFileAnime` return shape in `animeresolver.js` while implementing.

- [ ] **Step 2: `lists.js`**

```js
import Helper from '@/modules/providers/helper.js'

const STATUSES = ['CURRENT', 'REPEATING', 'PLANNING', 'PAUSED', 'COMPLETED', 'DROPPED']

export async function loadLibraryLists () {
  const res = await Helper.userLists({})
  /** @type {Record<string, any[]>} */
  const buckets = Object.fromEntries(STATUSES.map(s => [s, []]))

  if (Helper.isAniAuth()) {
    const lists = res?.data?.MediaListCollection?.lists || []
    for (const list of lists) {
      const status = list.status
      if (!buckets[status]) continue
      for (const entry of list.entries || []) {
        if (entry?.media) buckets[status].push(entry.media)
      }
    }
  } else {
    // MAL path: map Helper.statusMap / MediaList nodes into buckets — mirror sections.js
  }
  return buckets
}

export { STATUSES }
```

Mirror exact MAL flattening from `common/modules/sections.js` (copy the branch that builds Watching etc.).

- [ ] **Step 3: Torrent episode merge in `index.js`**

Use `getHash` from `animehash.js` and filter `stagingTorrents` / `loadedTorrent` / `seedingTorrents` / `completedTorrents` by hash. Expose:

```js
export function torrentInfoForMedia (mediaId) {
  // return { episodes: number[], hashes: string[] }
}
```

- [ ] **Step 4: Manual scan smoke** (after UI exists can wait; or call from console). Commit when lists+scan compile.

```bash
git add common/modules/library/
git commit -m "feat(library): scan folders with Anitomy resolver and flatten user lists"
```

---

### Task 6: Nav rename + download badge

**Files:**
- Modify: `common/components/navigation/components/NavItem.svelte`

**Interfaces:**
- Consumes: `stagingTorrents`, `loadedTorrent` from `@/modules/torrent.js`
- Produces: label `Library`, Lucide `Library` (or `LibraryBig`) icon; visual badge when downloads active

- [ ] **Step 1: Update TORRENT_MANAGER NavLink**

```svelte
{:else if item === page.TORRENT_MANAGER}
  <NavLink ... text='Library' ...>
    <Library class={iconCss} style='height: {size}; width: {size};' strokeWidth='2.5'
      class:text-primary={downloadActive} />
  </NavLink>
```

Compute `downloadActive` similarly to notifications: `$stagingTorrents.length > 0` or loaded torrent is downloading (use existing torrent status fields on `loadedTorrent` — e.g. progress &lt; 1 / status string). Prefer matching how `TorrentCard` decides “downloading”.

Import `Library` from `lucide-svelte` (check icon exists in pinned lucide version; fallback `Folders`).

- [ ] **Step 2: Visual check** — nav says Library; badge/accent when staging.

- [ ] **Step 3: Commit**

```bash
git add common/components/navigation/components/NavItem.svelte
git commit -m "feat(library): rename Torrents nav to Library with download activity cue"
```

---

### Task 7: EpisodeBar + LibraryShowCard (visual)

**Files:**
- Create: `common/routes/library/components/EpisodeBar.svelte`
- Create: `common/routes/library/components/LibraryShowCard.svelte`
- Modify: `common/modules/library/selftest.mjs` only if barWidths edge cases appear

**Interfaces:**
- Consumes: `barWidths` from `episodeMath.js`; card model from `buildLibraryCard`; `playAnime` from TorrentModal; `Helper` / compact Scoring patterns; `COMMON.deleteFiles`, `removeDiskPaths`, `untrack`
- Produces: events / clicks wired in Task 9; this task builds presentational card + local edit UI

- [ ] **Step 1: `EpisodeBar.svelte`**

Props: `watched`, `onDisk`, `aired`, `total`. Render layered absolute fills (aired → disk → watched) matching design mockup A; secondary muted `watched · onDisk · aired / total`; `title` tooltip with legend. If `overflowDisk`, style disk fill with a second tone beyond aired width.

- [ ] **Step 2: `LibraryShowCard.svelte`**

Layout: poster (`media.coverImage.medium` / existing card image helper) | title + score | meta | EpisodeBar | action buttons (Play / Download / Remove) | optional compact status/progress/score controls (reuse patterns from `Scoring.svelte` — extract minimal inline controls rather than embedding full Scoring if too heavy).

Wire click handlers as empty stubs `export let onPlay`, `onDownload`, `onRemove` for Task 9.

- [ ] **Step 3: Commit**

```bash
git add common/routes/library/components/
git commit -m "feat(library): add layered EpisodeBar and LibraryShowCard"
```

---

### Task 8: DownloadDrawer + LibraryPage shell + StatusTabs

**Files:**
- Create: `common/routes/library/components/DownloadDrawer.svelte`
- Create: `common/routes/library/components/StatusTabs.svelte`
- Create: `common/routes/library/LibraryPage.svelte`
- Modify: `common/routes/Router.svelte`
- Modify or delete: `common/routes/torrentManager/TorrentPage.svelte` (re-export LibraryPage to avoid broken imports)

**Interfaces:**
- Consumes: torrent stores + existing `TorrentCard.svelte`; `loadLibraryLists`; `buildLibraryCard`; `filesForMedia`; `torrentInfoForMedia`; `scanLibraryFolders`; `TORRENT.rescan`
- Produces: working Library page with tabs + list + drawer (actions can still be stubs)

- [ ] **Step 1: Extract torrent table into `DownloadDrawer.svelte`**

Move filter/magnet input + column headers + `TorrentCard` loops from `TorrentPage.svelte` into the drawer body. Collapsed bar:

```svelte
<button type='button' class='drawer-bar' on:click={() => open = !open}>
  {#if downloading || staging}
    {staging} downloading · {seeding} seeding
  {:else if seeding}
    {seeding} seeding
  {:else}
    No active downloads
  {/if}
</button>
```

`autoExpand` prop / subscribe: when `$stagingTorrents.length` increases, set `open = true` unless user pinned closed this session (`let pinnedClosed`).

- [ ] **Step 2: `StatusTabs.svelte`**

Props: `buckets` counts, `active`, `onSelect`. Labels from `Helper.statusName`. Dim zero-count tabs.

- [ ] **Step 3: `LibraryPage.svelte`**

- Header Library + search + Rescan (calls `scanLibraryFolders` + `TORRENT.rescan`, toast unmatched count)
- StatusTabs; default `CURRENT`, fallback first non-empty
- Filter cards by search (`matchPhrase` like TorrentPage)
- Sort via `mediaSortTitle`
- `{#each}` `LibraryShowCard`
- `DownloadDrawer` at bottom
- Scan error banner from `errors`

- [ ] **Step 4: Router**

```svelte
import LibraryPage from '@/routes/library/LibraryPage.svelte'
...
{:else if $page === page.TORRENT_MANAGER}
  <LibraryPage />
```

- [ ] **Step 5: Manual** — open Library, switch tabs, expand drawer, magnet paste still works.

- [ ] **Step 6: Commit**

```bash
git add common/routes/library/ common/routes/Router.svelte common/routes/torrentManager/
git commit -m "feat(library): mount Library page with status tabs and download drawer"
```

---

### Task 9: Card actions (play / download / remove / list edit)

**Files:**
- Modify: `common/routes/library/components/LibraryShowCard.svelte`
- Modify: `common/routes/library/LibraryPage.svelte` (handlers)
- Possibly: thin helpers in `common/modules/library/actions.js`

**Interfaces:**
- Consumes: `playAnime(media, episode, force?)`, `stage` / AutoGrab search entry points used by seasonal grab, `COMMON.deleteFiles`, `getLibraryRoots`, `untrack`, `Helper.entry`
- Produces: working management actions per spec

- [ ] **Step 1: Play**

```js
function nextPlayEpisode (card) {
  const watched = card.watched
  const onDiskEps = [...new Set(card.files.map(f => f.episode))].sort((a, b) => a - b)
  const nextOnDisk = onDiskEps.find(ep => ep > watched)
  if (nextOnDisk) return nextOnDisk
  return watched + 1
}
// playAnime(card.media, nextPlayEpisode(card), true) when forcing search; if file on disk prefer play via existing local/torrent play path used elsewhere
```

If an on-disk file exists for that episode, prefer the same play path seasonal/home uses for local files (`playAnime` → torrent menu is OK for v1 if local play wiring is complex — document choice in commit). Prefer: if `getHash(mediaId, { episode, client: true }, …)` hits, `playAnime` with force false to resume.

- [ ] **Step 2: Download**

Open torrent menu / queue for `aired` gap: first missing episode in `watched+1 … aired` not in `onDisk` set. Use `playAnime(media, ep, true)` or seasonal `stage` helper if one is exported for a single show — prefer existing `playAnime`/`modal.TORRENT_MENU` for v1.

- [ ] **Step 3: Remove**

Confirm dialog (existing confirm modal if any; else `window.confirm` only if app already uses it — prefer app modal). Then:

```js
const paths = card.files.map(f => f.path).filter(Boolean)
const roots = getLibraryRoots()
const { deleted, failed } = await COMMON.deleteFiles(paths, roots)
removeDiskPaths(deleted)
// for each card.torrentHashes on completedTorrents, untrack if appropriate
```

Toast failures.

- [ ] **Step 4: Status / progress / score**

Call `Helper.entry` with same variable shape as `Scoring.svelte` (status, episode, score). Disable when offline (`$status`).

- [ ] **Step 5: Overflow**

- Details: `modal.open(modal.ANIME_DETAILS, { media })` (verify modal API)
- Reveal: `COMMON.revealInFolder(card.files[0].path)` when files exist

- [ ] **Step 6: Manual regression** — play, download opens search, remove deletes files, list edit syncs.

- [ ] **Step 7: Commit**

```bash
git add common/routes/library/ common/modules/library/
git commit -m "feat(library): wire play, download, remove, and list edits on show cards"
```

---

### Task 10: Startup scan hook + polish polish + Android path

**Files:**
- Modify: `common/App.svelte` or library `index.js` init called from App
- Modify: `common/modules/library/index.js`
- Modify: scan path to skip `COMMON.listVideoFiles` when not Electron (`COMMON.getPlatformInfo` / absence of real list)

**Interfaces:**
- Consumes: `settings.value.libraryScanOnStartup`, `loadDiskMap`, `verifyDiskMap`, `scanLibraryFolders`
- Produces: on app ready — load cache, verify paths (Electron), optional full scan

- [ ] **Step 1: Init**

```js
export async function initLibrary () {
  loadDiskMap()
  const roots = getLibraryRoots()
  if (roots.length && COMMON.listVideoFiles !== /* stub detection */) {
    await verifyDiskMap(async (p) => {
      // cheapest: list is heavy — prefer a new COMMON.fileExists if added; else skip verify in v1 and only full scan
      return true
    })
  }
  if (settings.value.libraryScanOnStartup) {
    await scanLibraryFolders()
  }
}
```

**Prefer adding** `COMMON.pathExists(path) => Promise<boolean>` in the same Electron module as Task 2 if verify needs it — small addition:

```js
export async function pathExists (p) {
  try { await fs.access(p); return true } catch { return false }
}
```

Wire through preload/bridge like Task 2.

- [ ] **Step 2: Call `initLibrary()`** once after cache/settings ready in `App.svelte` (find where seasonal/torrent init runs; place beside it).

- [ ] **Step 3: Android** — `listVideoFiles` stub already returns `[]`; ensure aggregate still merges torrent episodes so cards show on-disk from torrents.

- [ ] **Step 4: Final selftest + manual checklist**

```bash
node --experimental-default-type=module common/modules/library/selftest.mjs
```

Manual: tabs, bar, drawer collapse/expand, nav badge, Rescan unmatched toast, settings folders, remove confirm.

- [ ] **Step 5: Commit**

```bash
git add common/App.svelte common/modules/library/ electron/src/main/libraryFs.js electron/src/preload/preload.js common/modules/bridge.js
git commit -m "feat(library): init disk map, optional startup scan, pathExists verify"
```

---

## Spec coverage checklist

| Spec item | Task |
|-----------|------|
| Status tabs, one list | 8 |
| Horizontal cards + layered bar | 7 |
| All statuses | 5 (`lists.js`), 8 |
| Electron scan + WASM Anitomy + resolver | 2, 5 |
| Library folders + download path roots | 1, 5 |
| Bottom download drawer | 8 |
| Play / download / remove / list edit | 9 |
| Nav Library + badge | 6 |
| Cache + verify | 4, 10 |
| Android torrent-only disk | 2 stubs, 5 torrent merge, 10 |
| Unmatched count on Rescan | 5, 8 |
| Selftest fixtures | 3 |
| Startup scan toggle | 1, 10 |

## Self-review notes

- Folder-name fallback in Task 5 must be validated against `AnimeResolver.resolveFileAnime` real signature during implementation (synthetic filename).
- GENERAL cache nesting for `libraryDiskMap` must match how `cache.setEntry(caches.GENERAL, key, value)` stores sibling keys to `settings`.
- `path` in renderer: use string helpers only (no Node `path` / path-browserify in `common/` today).
- Directory watcher (spec “when possible”) deferred; Rescan + startup scan cover v1.
