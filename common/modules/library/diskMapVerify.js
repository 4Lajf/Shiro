/**
 * Pure helpers for verifying the library disk map against filesystem existence checks.
 * Kept dependency-free (no cache/svelte imports) so it can run under plain Node for selftest.mjs.
 */
import { provenSpan, spanHolds, sameSpan, holdsEpisode } from '../anime/joinedFile.js'

/**
 * @typedef {Object} DiskMapEntry
 * @property {number} mediaId
 * @property {number} episode
 * @property {number} mtime
 * @property {number} size
 * @property {boolean} [unsure] matched while AniList could not be asked: looked up again when it can (scanMemory.js)
 * @property {{ first: number, last: number }} [span] a file proved to hold several catalogue episodes (anime/joinedFile.js):
 *   `episode` is the first of them
 */

/**
 * Splits a disk map into entries that still exist on disk and paths that no longer do.
 *
 * @param {Record<string, DiskMapEntry>} map
 * @param {Record<string, boolean>} existsResults Maps each path in `map` to whether it still exists on disk.
 * @returns {{ removed: string[], kept: Record<string, DiskMapEntry> }}
 */
export function verifyMapEntries (map, existsResults) {
  const removed = []
  const kept = {}
  for (const [path, entry] of Object.entries(map || {})) {
    if (existsResults?.[path]) kept[path] = entry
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
    if (!e?.path || !e.mediaId || !e.episode) continue
    // What a joined file holds, when the scan took it from the stored proof and it holds the entry's own episode.
    const span = provenSpan(e.span)
    const entry = { mediaId: e.mediaId, episode: e.episode, mtime: e.mtime || 0, size: e.size || 0, ...(spanHolds(span, e.episode) ? { span } : {}), ...(e.unsure ? { unsure: true } : {}), ...(e.byViewer ? { byViewer: true } : {}), ...(e.proven ? { proven: true } : {}) }
    const old = next[e.path]
    // The viewer's own word about this very file (`matchByViewer`) stands against any match the app makes by itself.
    if (old?.byViewer && !entry.byViewer && old.mtime === entry.mtime && old.size === entry.size) continue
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
 * Whether the list holds a file of this episode of this show. A match made while AniList could not be asked (`unsure`) is a
 * guess and does not count: this answer keeps an automatic download from starting, and a guess must not do that.
 * @param {Record<string, DiskMapEntry>} map @param {number} mediaId @param {number} episode
 * @returns {boolean}
 */
export function episodeInMap (map, mediaId, episode) {
  const id = Number(mediaId)
  const ep = Number(episode)
  if (!Number.isFinite(id) || !Number.isFinite(ep)) return false
  for (const entry of Object.values(map || {})) {
    // A file of several episodes holds each of them (`span`).
    if (entry && !entry.unsure && Number(entry.mediaId) === id && (Number(entry.episode) === ep || holdsEpisode(entry, ep))) return true
  }
  return false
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
 * @param {{ mediaId: number, episode?: number | null }} to the show; `episode` only when one file's episode number is corrected
 *   too (several files each keep their own number)
 * @returns {{ next: Record<string, DiskMapEntry>, changed: string[] }} `changed`: the paths whose entry changed
 */
export function matchByViewer (map, paths = [], { mediaId, episode = null } = {}) {
  const next = { ...map }
  const changed = []
  const show = Number(mediaId)
  if (!Number.isInteger(show) || show <= 0) return { next, changed }
  for (const path of paths || []) {
    const old = next[path]
    if (!old) continue
    // Episode 0 (a prologue, an S00 file) is an answer too (open work 5.43); no episode given keeps the file's own.
    const number = episode != null && episode !== '' && Number.isInteger(Number(episode)) && Number(episode) >= 0 ? Number(episode) : old.episode
    if (old.byViewer && old.mediaId === show && old.episode === number) continue
    next[path] = { mediaId: show, episode: number, mtime: old.mtime || 0, size: old.size || 0, byViewer: true }
    changed.push(path)
  }
  return { next, changed }
}

/**
 * The way back from `matchByViewer`: "Match automatically again". The viewer's mark comes off and the file is marked as a
 * guess, which is what makes the next scan that can ask AniList (or a Rescan) look it up (scanMemory.js). Until then it stays
 * where the viewer put it. Only files the viewer matched are touched.
 * @param {Record<string, DiskMapEntry>} map @param {string[]} paths
 * @returns {{ next: Record<string, DiskMapEntry>, changed: string[] }}
 */
export function matchAutomaticallyAgain (map, paths = []) {
  const next = { ...map }
  const changed = []
  for (const path of paths || []) {
    const old = next[path]
    if (!old?.byViewer) continue
    next[path] = { mediaId: old.mediaId, episode: old.episode, mtime: old.mtime || 0, size: old.size || 0, ...(old.span ? { span: old.span } : {}), unsure: true }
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
    const file = { path, episode: v.episode, mtime: v.mtime, size: v.size, source: 'scan', ...(v.span ? { span: v.span } : {}) }
    const list = out.get(v.mediaId)
    if (list) list.push(file)
    else out.set(v.mediaId, [file])
  }
  return out
}
