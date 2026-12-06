import { WORDS } from './plainWords.js'

/**
 * What the Downloads bar says above its rows. Counted from the lists the rows come from (the torrent in the player, the downloading
 * list, the seeding list), by the state each row itself shows: a paused download is paused, not "seeding", and a finished one the
 * seeding limit stopped is completed, not "seeding".
 *
 * Pure (no stores).
 */

/**
 * @param {any} row a torrent as the worker lists it
 * @returns {'downloading' | 'paused' | 'seeding' | 'completed' | null} what its row reads; null for no torrent
 */
export function rowState (row) {
  if (!row?.infoHash) return null
  if (row.paused) return 'paused'
  const finished = row.done === true || row.seeding === true || (row.progress ?? 0) >= 1
  if (!finished) return 'downloading'
  return row.stopped ? 'completed' : 'seeding'
}

/**
 * @param {{ loaded?: any, staging?: any[], seeding?: any[], completed?: any[] }} lists
 * @returns {{ downloading: number, paused: number, seeding: number, completed: number }} one count per torrent, however many lists hold it
 */
export function downloadCounts ({ loaded, staging, seeding, completed } = {}) {
  const counts = { downloading: 0, paused: 0, seeding: 0, completed: 0 }
  const seen = new Set()
  for (const row of [...(staging || []), ...(seeding || []), loaded]) {
    const state = rowState(row)
    if (!state || seen.has(row.infoHash)) continue
    seen.add(row.infoHash)
    counts[state]++
  }
  for (const row of (completed || [])) {
    if (!row?.infoHash || seen.has(row.infoHash)) continue
    seen.add(row.infoHash)
    counts.completed++
  }
  return counts
}

/**
 * Whether the seeding limit is reached: as many downloads are in the engine (downloading, paused or sharing) as the limit allows.
 * A finished download the limit stopped ("completed") is not counted: counting every finished row kept the notice up for good on a
 * profile with more finished downloads than its limit (engine walk 2026-11-10). No limit (0), or files kept, never reaches it.
 * @param {{ downloading: number, paused: number, seeding: number, completed: number }} counts
 * @param {{ seedingLimit?: unknown, torrentPersist?: unknown }} settings
 */
export function seedingLimitReached (counts, settings) {
  const limit = Number(settings?.seedingLimit)
  if (!(limit > 0) || settings?.torrentPersist) return false
  return ((counts?.downloading || 0) + (counts?.paused || 0) + (counts?.seeding || 0)) >= limit
}

/**
 * Why a finished download is not being shared, for its row; '' when it is shared, or when the viewer paused it. One sentence, with
 * the setting's own name and the viewer's own number (owner 2026-11-11 answered "what" to "Not shared: your sharing limit is used
 * by rarer downloads").
 * @param {any} row a torrent as the worker lists it
 * @param {unknown} [limit] the Seeding limit setting
 */
export function notSharedWhy (row, limit) {
  if (!(row?.stopped && row.stoppedByLimit)) return ''
  const n = Number(limit)
  return n > 0
    ? `Not shared right now: the ${WORDS.seedingLimit} is ${n} download${n === 1 ? '' : 's'} at a time, and others are rarer.`
    : `Not shared right now: the ${WORDS.seedingLimit} is reached, and others are rarer.`
}

/** @param {{ downloading: number, paused: number, seeding: number, completed: number }} counts */
export function downloadsHeading (counts) {
  // "sharing" for the rows the code calls seeding: the row says Sharing, and so does every other line about it (plainWords.js WORDS).
  const parts = ['downloading', 'paused', 'seeding', 'completed'].filter((state) => counts?.[state] > 0).map((state) => `${counts[state]} ${state === 'seeding' ? WORDS.sharingCount : state}`)
  return parts.length ? parts.join(' · ') : 'No downloads'
}
