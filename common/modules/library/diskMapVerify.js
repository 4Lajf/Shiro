/**
 * Pure helpers for verifying the library disk map against filesystem existence checks.
 * Kept dependency-free (no cache/svelte imports) so it can run under plain Node for selftest.mjs.
 */
import { provenSpan, spanHolds, sameSpan, holdsEpisode, episodeNumber, movedSpan } from '../anime/joinedFile.js'

/**
 * @typedef {Object} DiskMapEntry
 * @property {number} mediaId
 * @property {number} episode
 * @property {number} mtime
 * @property {number} size
 * @property {boolean} [unsure] matched while AniList could not be asked: looked up again when it can (scanMemory.js)
 * @property {{ first: number, last: number }} [span] a file proved to hold several catalogue episodes (anime/joinedFile.js):
 *   `episode` is the first of them
 * @property {boolean} [byViewer] the viewer's own word (`matchByViewer`, `placeByViewer`), `at`: when they gave it
 * @property {number} [at]
 * @property {boolean} [unseen] set in the player, and no scan has found the file yet: it may lie outside the Library's folders, where nobody
 *   learns that it is gone. Kept for its next play only: it is not listed and holds no download back.
 * @property {string} [download] beside `unseen`: the download the file comes with. It is not gone while that one is still listed (`isToCome`).
 */

/**
 * Splits a disk map into entries that still exist on disk and paths that no longer do.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @param {Record<string, boolean>} existsResults Maps each path in `map` to whether it still exists on disk.
 * @param {(entry: DiskMapEntry) => boolean} [isToCome] whether its file is still being downloaded: under another name until it is whole
 * @returns {{ removed: string[], kept: Record<string, DiskMapEntry> }}
 */
export function verifyMapEntries (map, existsResults, isToCome = () => false) {
  const removed = []
  const kept = {}
  for (const [path, entry] of Object.entries(map || {})) {
    if (existsResults?.[path] || isToCome(entry)) kept[path] = entry
    else removed.push(path)
  }
  return { removed, kept }
}

/**
 * A disk map with scanned entries merged in, and whether anything in it changed. A rescan that finds the same files again
 * changes nothing, and then nothing is saved or redrawn.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @param {Array<{ path: string, mediaId: number, episode: number, mtime?: number, size?: number }>} entries
 * @returns {{ next: Record<string, DiskMapEntry>, changed: boolean }}
 */
export function mergeDiskEntries (map, entries = []) {
  const next = { ...map }
  let changed = false
  for (const e of entries) {
    if (!e?.path || !e.mediaId || episodeNumber(e.episode) == null) continue
    // What a joined file holds, when the scan took it from the stored proof and it holds the entry's own episode.
    const span = provenSpan(e.span)
    const entry = { mediaId: e.mediaId, episode: e.episode, mtime: e.mtime || 0, size: e.size || 0, ...(spanHolds(span, e.episode) ? { span } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.byViewer ? { byViewer: true } : {}), ...(e.proven ? { proven: true } : {}) }
    const old = next[e.path]
    // The viewer's own word about this very file (`matchByViewer`) stands against any match the app makes by itself.
    if (old?.byViewer && !entry.byViewer && old.mtime === entry.mtime && old.size === entry.size) continue
    // One given in the player has no time yet (`placeByViewer`): the first scan that sees the file gives it its own.
    if (old?.byViewer && !entry.byViewer && !old.mtime && old.size === entry.size) {
      const { unseen: _unseen, download: _download, ...seen } = old
      next[e.path] = { ...seen, mtime: entry.mtime }
      changed = true
      continue
    }
    // A file the app saved itself for an episode the server proved it for (the built-in Usenet download, `recordDownloadedFile`
    // with `proven`) stands against a match the scan makes by the file's name: a file of several episodes named "02" is
    // episodes 6 to 10, not episode 2 (5.28). The first scan that sees it gives it its own size and time (it was recorded
    // without them); a later change to the file is a new file and is matched by its name again.
    if (old?.proven && !entry.proven && !entry.byViewer) {
      if (!old.mtime) { next[e.path] = { ...old, mtime: entry.mtime, size: entry.size }; changed = true; continue }
      if (old.mtime === entry.mtime && old.size === entry.size) continue
    }
    if (old && old.mediaId === entry.mediaId && old.episode === entry.episode && old.mtime === entry.mtime && old.size === entry.size && !!old.unsure === !!entry.unsure && !!old.byViewer === !!entry.byViewer && !!old.proven === !!entry.proven && (!(old.span || entry.span) || sameSpan(old.span, entry.span))) continue
    next[e.path] = entry
    changed = true
  }
  return { next, changed }
}

/**
 * The list without the unfinished files, and what was known of them kept aside until they are whole again (diskMap.js
 * `hideUnfinished`). A file that was listed anew meanwhile keeps its new entry.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @param {Record<string, DiskMapEntry>} aside what is kept aside already
 * @param {{ unfinished?: string[], whole?: string[], isGone?: (path: string) => boolean }} scan
 * @returns {{ map: Record<string, DiskMapEntry>, aside: Record<string, DiskMapEntry>, changed: boolean, asideChanged: boolean }}
 */
export function setAsideUnfinished (map, aside, { unfinished = [], whole = [], isGone = () => false } = {}) {
  const next = { ...map }
  const kept = { ...aside }
  let changed = false
  let asideChanged = false
  for (const path of unfinished) {
    if (!next[path]) continue
    kept[path] = next[path]
    delete next[path]
    changed = asideChanged = true
  }
  const isWhole = new Set(whole)
  for (const path of Object.keys(kept)) {
    if (!isWhole.has(path) && !isGone(path)) continue
    if (isWhole.has(path) && !next[path]) {
      next[path] = kept[path]
      changed = true
    }
    delete kept[path]
    asideChanged = true
  }
  return { map: next, aside: kept, changed, asideChanged }
}

/** The sure entries of each list by show, made once for it: a list is replaced when it changes, never changed in place. @type {WeakMap<object, Map<number, DiskMapEntry[]>>} */
const byShow = new WeakMap()

/** @param {Record<string, DiskMapEntry>} map @param {number} id @returns {DiskMapEntry[]} */
function sureFilesOfShow (map, id) {
  let shows = byShow.get(map)
  if (!shows) {
    shows = new Map()
    for (const entry of Object.values(map)) {
      if (!entry || entry.unsure || entry.unseen) continue
      const show = Number(entry.mediaId)
      const files = shows.get(show)
      if (files) files.push(entry)
      else shows.set(show, [entry])
    }
    byShow.set(map, shows)
  }
  return shows.get(id) || []
}

/**
 * Whether the list holds a file of this episode of this show. A match made while AniList could not be asked (`unsure`) is a
 * guess and does not count: this answer keeps an automatic download from starting, and a guess must not do that.
 * @param {Record<string, DiskMapEntry>} map @param {number} mediaId @param {number} episode
 * @returns {boolean}
 */
export function episodeInMap (map, mediaId, episode) {
  const id = Number(mediaId)
  const ep = Number(episode)
  if (!map || !Number.isFinite(id) || !Number.isFinite(ep)) return false
  // Home asks this for hundreds of episodes at every download report: going through a library of 10,000 files for each took seconds.
  // A file of several episodes holds each of them (`span`).
  return sureFilesOfShow(map, id).some((entry) => Number(entry.episode) === ep || holdsEpisode(entry, ep))
}

/**
 * "Wrong show": the viewer says which show files are (owner 2026-11-12, about a match AniList itself gave wrongly: "so what
 * about it should we do something as according to the mission and goals of this app"). A match AniList gave comes back the
 * same from the same lookup, so no scan and no Rescan could ever correct it. The viewer's choice is kept in the file's own
 * entry, marked `byViewer`: such a file is not looked up again and no automatic match replaces it, for as long as it is the
 * same file (the map is keyed by path, with size and change time: a file that is moved, renamed or changed is a new file and
 * is matched automatically again). Nothing on disk and nothing on the list sites is touched.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @param {string[]} paths the files the viewer means
 * @param {{ mediaId: number, episode?: number | null, from?: number | null, at?: number }} to the show; `episode` only when one file's episode
 *   number is corrected too (several files each keep their own number), `from` the episode it was asked about, `at` when. A file of several stays one.
 * @returns {{ next: Record<string, DiskMapEntry>, changed: string[] }} `changed`: the paths whose entry changed
 */
export function matchByViewer (map, paths = [], { mediaId, episode = null, from = null, at = 0 } = {}) {
  const next = { ...map }
  const changed = []
  const show = Number(mediaId)
  if (!Number.isInteger(show) || show <= 0) return { next, changed }
  for (const path of paths || []) {
    const old = next[path]
    if (!old) continue
    // Episode 0 (a prologue, an S00 file) is an answer too (open work 5.43); no episode given keeps the file's own.
    const given = episode != null && episode !== '' && Number.isInteger(Number(episode)) && Number(episode) >= 0 ? Number(episode) : null
    const span = given == null ? provenSpan(old.span) : movedSpan(old.span, from ?? old.episode, given)
    const number = span ? span.first : given ?? old.episode
    // (The same answer given again is the newest word: one given in the Downloads list since then is older.)
    if (old.byViewer && old.mediaId === show && old.episode === number && !at) continue
    next[path] = { mediaId: show, episode: number, mtime: old.mtime || 0, size: old.size || 0, ...(span ? { span } : {}), byViewer: true, ...(at ? { at } : {}) }
    changed.push(path)
  }
  return { next, changed }
}

/** A path as it is compared: slashes alike, and on a Windows drive without regard to case. @param {unknown} path */
const comparedPath = (path) => { const p = String(path || '').replace(/\\/g, '/'); return /^(?:[a-z]:|\/\/)/i.test(p) ? p.toLowerCase() : p }

/** The paths of each list as they are compared, made once for it (see `byShow`). @type {WeakMap<object, Map<string, string>>} */
const byPath = new WeakMap()

/** @param {Record<string, any>} map @param {unknown} path */
function samePath (map, path) {
  let paths = byPath.get(map)
  if (!paths) byPath.set(map, paths = new Map(Object.keys(map).map((key) => [comparedPath(key), key])))
  return paths.get(comparedPath(path))
}

/**
 * The path the list holds this very file under, or null. A file of another size there is another file.
 * @param {Record<string, DiskMapEntry>} map @param {unknown} path @param {number} [size] 0: not known
 */
export function listedPath (map, path, size = 0) {
  if (!map || !path) return null
  const key = map[String(path)] ? String(path) : samePath(map, path)
  return key && !(size && map[key].mtime && map[key].size && map[key].size !== size) ? key : null
}

/**
 * Where the list holds a download's file whose place the engine did not say (one finished before it did): the one file of that name and
 * exact size in the download's folder, or null.
 * @param {Record<string, DiskMapEntry>} map @param {{ folder?: string, name?: string, size?: number }} file
 */
export function listedDownloadPath (map, { folder = '', name = '', size = 0 }) {
  const root = comparedPath(folder).replace(/\/+$/, '')
  if (!root || !name || !size) return null
  const end = comparedPath(`${folder}/${name}`).slice(comparedPath(folder).length)
  const hits = Object.keys(map || {}).filter((path) => map[path]?.size === size && comparedPath(path).startsWith(`${root}/`) && comparedPath(path).endsWith(end))
  return hits.length === 1 ? hits[0] : null
}

/**
 * The viewer set a file right in the player (the File Manager there) or in the Downloads list: kept where the Library and the next play find it.
 * @param {Record<string, DiskMapEntry>} map
 * @param {{ path: string, size?: number, mediaId: number, episode?: number | null, span?: any, add?: boolean, at?: number, download?: string }} file `add`: also when the
 *   list does not hold it yet; `at`: when; `download`: the one it comes with
 * @returns {Record<string, DiskMapEntry> | null} null when nothing changes
 */
export function placeByViewer (map, { path, size = 0, mediaId, episode = null, span = null, add = false, at = 0, download = '' }) {
  const key = listedPath(map, path, size)
  const old = key ? map[key] : null
  const held = provenSpan(span)
  const number = held ? held.first : episodeNumber(episode) ?? old?.episode
  if (!(Number(mediaId) > 0) || number == null || (!old && !add)) return null
  return { ...map, [key || String(path)]: { mediaId: Number(mediaId), episode: number, mtime: old?.mtime || 0, size: old?.size || size || 0, ...(held ? { span: held } : {}), byViewer: true, ...(at ? { at } : {}), ...(!old || old.unseen ? { unseen: true, ...(download ? { download: download.toLowerCase() } : {}) } : {}) } }
}

/**
 * "Undo" right after `matchByViewer`: each file's entry as it was before the answer, whatever it was (the viewer's earlier answer, a
 * proven file, a guess). One that changed again since the answer, or is gone, is left alone.
 * @param {Record<string, DiskMapEntry>} map @param {string[]} paths the files the answer moved
 * @param {Record<string, DiskMapEntry>} before the map before the answer @param {Record<string, DiskMapEntry>} after the map right after it
 * @returns {{ next: Record<string, DiskMapEntry>, changed: string[] }}
 */
export function undoMatchByViewer (map, paths, before, after) {
  const next = { ...map }
  const changed = (paths || []).filter((path) => next[path] && before[path] && next[path] === after[path])
  for (const path of changed) next[path] = before[path]
  return { next, changed }
}

/**
 * The way back from `matchByViewer`: "Match automatically again". The viewer's mark comes off and the file is marked as a
 * guess, which is what makes the next scan that can ask AniList (or a Rescan) look it up (scanMemory.js). Until then it stays
 * where the viewer put it. Only files the viewer matched are touched. One no scan has found is forgotten.
 * @param {Record<string, DiskMapEntry>} map @param {string[]} paths
 * @returns {{ next: Record<string, DiskMapEntry>, changed: string[] }}
 */
export function matchAutomaticallyAgain (map, paths = []) {
  const next = { ...map }
  const changed = []
  for (const path of paths || []) {
    const old = next[path]
    if (!old?.byViewer) continue
    if (old.unseen) delete next[path]
    else next[path] = { mediaId: old.mediaId, episode: old.episode, mtime: old.mtime || 0, size: old.size || 0, ...(old.span ? { span: old.span } : {}), unsure: true }
    changed.push(path)
  }
  return { next, changed }
}

/**
 * Every file the viewer matched themselves, newest path order aside: for a way back that needs no row (a file matched to a show
 * that is on none of the viewer's lists has no row in the Library, so its menu cannot be opened).
 * @param {Record<string, DiskMapEntry>} map
 * @returns {Array<{ path: string, mediaId: number, episode: number }>}
 */
export function viewerMatches (map) {
  return Object.entries(map || {}).filter(([, entry]) => entry?.byViewer).map(([path, entry]) => ({ path, mediaId: entry.mediaId, episode: entry.episode })).sort((a, b) => a.path.localeCompare(b.path))
}

/** The folder of a path, whichever way its slashes lean. @param {string} path */
const folderOf = (path) => String(path).slice(0, Math.max(String(path).lastIndexOf('/'), String(path).lastIndexOf('\\')))

/**
 * The other files in a file's folder that are matched to the same show: a wrong match usually takes a whole folder, so the
 * "Wrong show…" window offers to move them together. Files the viewer already matched themselves are left out.
 * @param {Record<string, DiskMapEntry>} map @param {string} path
 * @returns {string[]}
 */
export function sameFolderSameShow (map, path) {
  const mine = map?.[path]
  if (!mine) return []
  const folder = folderOf(path)
  return Object.entries(map).filter(([other, entry]) => other !== path && folderOf(other) === folder && entry.mediaId === mine.mediaId && !entry.byViewer).map(([other]) => other).sort()
}

/**
 * Every tracked file grouped by show, in the shape `buildLibraryCard` reads: one pass over the map for all the Library's rows.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @returns {Map<number, Array<{ path: string, episode: number, mtime: number, size: number, source: 'scan' }>>}
 */
export function groupFilesByMedia (map) {
  const out = new Map()
  for (const [path, v] of Object.entries(map || {})) {
    if (v.unseen) continue
    const file = { path, episode: v.episode, mtime: v.mtime, size: v.size, source: 'scan', ...(v.span ? { span: v.span } : {}), ...(v.unsure ? { unsure: true } : {}) }
    const list = out.get(v.mediaId)
    if (list) list.push(file)
    else out.set(v.mediaId, [file])
  }
  return out
}
