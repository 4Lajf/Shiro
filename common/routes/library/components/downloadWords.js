/** What the downloads list says of a download that gets nothing, and of a check of the files. Selftest: scripts/seeders-dash-selftest.mjs. */
const PAUSE_MS = 15_000
const STUCK_MS = 60_000
/** Not looked at for this long (its row was closed, the PC slept): the wait starts again. */
const UNSEEN_MS = 30_000

/** Since when each download has been getting nothing, and when that was last looked at. @type {Map<string, { since: number, seen: number }>} */
const quiet = new Map()

/**
 * A speed of zero is at first only a pause: a download is called stuck when nobody has been connected for a whole minute, never while
 * someone is.
 * @param {any} row a download as the engine lists it @param {number} [now]
 * @returns {string} '' while something arrives, and for a row that is not fetching
 */
export function idleWords (row, now = Date.now()) {
  const hash = row?.infoHash
  if (!hash) return ''
  if (row.downloadSpeed > 0 || row.paused || row.waiting || row.priorityPaused || (row.progress ?? 0) >= 1) {
    quiet.delete(hash)
    return ''
  }
  const last = quiet.get(hash)
  const since = last && now - last.seen < UNSEEN_MS ? last.since : now
  quiet.set(hash, { since, seen: now })
  if (row.numPeers > 0 || row.numSeeders > 0) return now - since < PAUSE_MS ? 'Downloading' : 'Waiting for data'
  return now - since < STUCK_MS ? 'Looking for people who have it' : 'Stuck: nobody online has it'
}

/**
 * How far a download is, in whole percent: 100 only once it is done, so the last piece that does not come is not hidden.
 * @param {unknown} progress 0 to 1 @returns {number}
 */
export const percentDone = (progress) => Math.floor(Math.min(1, Math.max(0, Number(progress) || 0)) * 100 + 1e-9)

/**
 * What one press that saves several episodes on this device says of all of them, or null when the viewer stopped it before the first.
 * @param {Array<{ ok?: boolean, cancelled?: boolean, said?: string } | null | undefined>} results each episode's answer (remoteServer/offlineCache.js);
 *   `said`: what it has to tell besides, as a part that is missing or why it was not saved
 * @param {string} title the show
 * @returns {{ kind: 'success' | 'warning' | 'error', title: string, text: string } | null}
 */
export function savedOfflineWords (results, title) {
  const saved = results.filter((res) => res?.ok).length
  const failed = results.filter((res) => !res?.ok && !res?.cancelled).length
  if (!saved && !failed) return null
  const text = [title, ...new Set(results.map((res) => res?.said).filter(Boolean))].join('\n')
  const episodes = (n) => `${n} episode${n === 1 ? '' : 's'}`
  if (!saved) return { kind: 'error', title: 'Could not save episodes offline', text }
  if (failed) return { kind: 'warning', title: `Saved ${saved} of ${episodes(saved + failed)} for offline viewing`, text }
  return { kind: text === title ? 'success' : 'warning', title: `Saved ${episodes(saved)} for offline viewing`, text }
}

/**
 * @param {{ matched?: number, unmatched?: number, noAnswer?: number }} result what `scanLibraryFolders` found
 * @returns {{ sure: boolean, text: string } | null} null when there were no files
 */
export function checkedFilesWords ({ matched = 0, unmatched = 0, noAnswer = 0 } = {}) {
  // Files nobody answered about are among the unmatched too, and are not known to be without a show.
  if (noAnswer) return { sure: false, text: `${matched} recognised. Some files could not be looked up right now. Check again when you are online.` }
  if (unmatched) return { sure: false, text: `${matched} recognised, ${unmatched} could not be matched to a show.` }
  return matched ? { sure: true, text: `${matched} recognised.` } : null
}
