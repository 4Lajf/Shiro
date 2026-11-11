/**
 * What a Library scan already knows about a file, so each file is looked up on AniList once and not at every Library open
 * (2026-11-11: with the temporary download folder scanned beside a chosen folder, every file left there was looked up again each
 * time the Library opened, and the app's next AniList requests were refused).
 *
 * - A file the disk map holds with the same size and change time is matched: no lookup.
 * - A file that was looked up and matched nothing is remembered with its size and change time: no lookup while it is unchanged, for
 *   `UNMATCHED_KEEP_MS` (a show AniList adds later is found then), unless the viewer asks for a rescan (`force`).
 * - A lookup made while AniList was refusing requests or the app was offline is no answer and is not remembered (the caller says so).
 *
 * Pure: the caller hands in the maps and stores the result (scan.js). Selftest: common/modules/library/selftest.mjs.
 */

/** How long a "matched nothing" answer stands for an unchanged file. */
export const UNMATCHED_KEEP_MS = 7 * 24 * 60 * 60 * 1000

const same = (entry, file) => !!entry && (entry.mtime || 0) === (file.mtime || 0) && (entry.size || 0) === (file.size || 0)

/**
 * @param {{ path: string, mtime?: number, size?: number }} file
 * @param {{ diskMap: Record<string, { mtime?: number, size?: number }>, unmatched: Record<string, { mtime?: number, size?: number, at?: number }>, now?: number, force?: boolean }} o
 * @returns {'matched' | 'unmatched' | null} the remembered answer, or null when the file has to be looked up
 */
export function rememberedAnswer (file, { diskMap, unmatched, now = Date.now(), force = false }) {
  if (same(diskMap?.[file.path], file)) return 'matched'
  if (force) return null
  const no = unmatched?.[file.path]
  if (same(no, file) && now - (Number(no.at) || 0) < UNMATCHED_KEEP_MS) return 'unmatched'
  return null
}

/**
 * The remembered "matched nothing" answers after a scan: the new ones added, and every one whose file is gone from a folder this
 * scan walked, or that is matched now, dropped.
 * @param {Record<string, { mtime?: number, size?: number, at?: number }>} unmatched
 * @param {{ add?: Array<{ path: string, mtime?: number, size?: number }>, matched?: string[], seenPaths?: Set<string>, walked?: (path: string) => boolean, now?: number }} o
 * @returns {Record<string, { mtime: number, size: number, at: number }>}
 */
export function nextUnmatched (unmatched, { add = [], matched = [], seenPaths = new Set(), walked = () => false, now = Date.now() } = {}) {
  /** @type {Record<string, { mtime: number, size: number, at: number }>} */
  const next = {}
  const isMatched = new Set(matched)
  for (const [path, v] of Object.entries(unmatched || {})) {
    if (isMatched.has(path)) continue
    if (walked(path) && !seenPaths.has(path)) continue
    next[path] = { mtime: v.mtime || 0, size: v.size || 0, at: Number(v.at) || 0 }
  }
  for (const file of add) if (file?.path && !isMatched.has(file.path)) next[file.path] = { mtime: file.mtime || 0, size: file.size || 0, at: now }
  return next
}
