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
 * @param {{ loaded?: any, staging?: any[], seeding?: any[] }} lists
 * @returns {{ downloading: number, paused: number, seeding: number, completed: number }} one count per torrent, however many lists hold it
 */
export function downloadCounts ({ loaded, staging, seeding } = {}) {
  const counts = { downloading: 0, paused: 0, seeding: 0, completed: 0 }
  const seen = new Set()
  for (const row of [...(staging || []), ...(seeding || []), loaded]) {
    const state = rowState(row)
    if (!state || seen.has(row.infoHash)) continue
    seen.add(row.infoHash)
    counts[state]++
  }
  return counts
}

/** @param {{ downloading: number, paused: number, seeding: number, completed: number }} counts */
export function downloadsHeading (counts) {
  const parts = ['downloading', 'paused', 'seeding', 'completed'].filter((state) => counts?.[state] > 0).map((state) => `${counts[state]} ${state}`)
  return parts.length ? parts.join(' · ') : 'No downloads'
}
