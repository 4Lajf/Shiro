/**
 * Pure card-action helpers for the Library page (play/download next-episode picking, remove
 * path extraction). Side-effecting pieces — `playAnime`, `modal`, `COMMON.deleteFiles`,
 * `untrack` — need browser-only modules, so they stay in `LibraryPage.svelte`; this file mirrors
 * the aggregate.js/episodeMath.js split already used elsewhere in this module so the decision
 * logic is covered by the module's plain-Node selftest.
 */

/**
 * Episodes considered "already available" for a card: real on-disk files (`card.files`) plus
 * whatever `card.torrentEpisodes` reports (in-flight/seeding/completed torrents — see
 * `aggregate.js#buildLibraryCard`/`index.js#torrentInfoForMedia`). A torrent-only episode has no
 * playable path yet, but it's not "missing" either — `handlePlay`/`handleDownload` should treat
 * it the same as an on-disk file rather than re-triggering a search/download for it.
 *
 * Episode numbers are always coerced to Number so Set lookups stay consistent (string "2" vs 2
 * previously made an episode look "Watched" while still being deletable, or vice versa).
 *
 * @param {{ files?: Array<{ episode?: number | string }>, torrentEpisodes?: Array<number | string> }} card
 * @returns {Set<number>}
 */
export function availableEpisodes (card) {
  const out = new Set()
  for (const f of card?.files || []) {
    const ep = Number(f?.episode)
    if (Number.isFinite(ep) && ep > 0) out.add(ep)
  }
  for (const n of card?.torrentEpisodes || []) {
    const ep = Number(n)
    if (Number.isFinite(ep) && ep > 0) out.add(ep)
  }
  return out
}

/**
 * Whether this episode has a deletable download (scanned file path and/or torrent client entry).
 * @param {{ files?: Array<{ path?: string, episode?: number | string }>, torrentEpisodes?: Array<number | string> }} card
 * @param {number | string} episode
 * @returns {boolean}
 */
export function episodeHasDownload (card, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep) || ep < 1) return false
  if ((card?.files || []).some(f => Number(f.episode) === ep && f.path)) return true
  return (card?.torrentEpisodes || []).some(n => Number(n) === ep)
}

/**
 * Next episode to play: the smallest available (on-disk or torrent-tracked) episode ahead of
 * what's watched, or `watched + 1` (the next needed episode) when nothing further is available
 * yet.
 *
 * @param {{ watched?: number, files?: Array<{ episode: number }>, torrentEpisodes?: number[] }} card
 * @returns {number}
 */
export function nextPlayEpisode (card) {
  const watched = card?.watched || 0
  const available = [...availableEpisodes(card)].sort((a, b) => a - b)
  const nextAvailable = available.find(ep => ep > watched)
  return nextAvailable || watched + 1
}

/**
 * First aired-but-missing episode to fetch: the smallest episode in `(watched, aired]` that has
 * no file on disk and isn't already tracked via a torrent. Returns `null` when nothing is
 * missing (fully caught up, or nothing has aired past what's already watched).
 *
 * @param {{ watched?: number, aired?: number, files?: Array<{ episode: number }>, torrentEpisodes?: number[] }} card
 * @returns {number|null}
 */
export function nextDownloadEpisode (card) {
  const watched = card?.watched || 0
  const aired = card?.aired || 0
  const available = availableEpisodes(card)
  for (let ep = watched + 1; ep <= aired; ep++) {
    if (!available.has(ep)) return ep
  }
  return null
}

/**
 * Disk file paths tracked for a card, in the shape `COMMON.deleteFiles` expects.
 *
 * @param {{ files?: Array<{ path?: string }> }} card
 * @returns {string[]}
 */
export function diskPathsForCard (card) {
  return (card?.files || []).map(f => f.path).filter(Boolean)
}

/**
 * Disk file paths for a single episode on a card.
 *
 * @param {{ files?: Array<{ path?: string, episode?: number }> }} card
 * @param {number} episode
 * @returns {string[]}
 */
export function diskPathsForEpisode (card, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep) || ep < 1) return []
  return (card?.files || [])
    .filter(f => Number(f.episode) === ep && f.path)
    .map(f => f.path)
}

/**
 * Whether a resolved-hash entry (from `animehash.js#getId`) still references any media other
 * than `mediaId` — either the entry's own top-level `mediaId`, or (for batch releases recorded
 * per-file) any `files[]` entry's `mediaId`. An entry we couldn't look up at all is treated as
 * referencing other media (conservative): we have no evidence the hash is exclusive to this show.
 *
 * @param {{ mediaId?: number, files?: Array<{ mediaId?: number }> } | null | undefined} hashItem
 * @param {number} mediaId
 * @returns {boolean}
 */
export function hashReferencesOtherMedia (hashItem, mediaId) {
  if (!hashItem) return true
  if (hashItem.mediaId != null && hashItem.mediaId !== mediaId) return true
  if (Array.isArray(hashItem.files) && hashItem.files.some(file => file?.mediaId != null && file.mediaId !== mediaId)) return true
  return false
}

/**
 * Whether it's safe to `untrack(hash)` when removing a show's files. Conservative by design:
 * skip untrack if the delete itself failed for any of this media's files (some may still be on
 * disk under that hash) or if the hash entry still references another mediaId — only untrack a
 * completed torrent hash once nothing library-relevant remains on it for anyone else.
 *
 * @param {{ hashItem: object|null|undefined, mediaId: number, deleteFailed?: boolean }} opts
 * @returns {boolean}
 */
export function isSafeToUntrack ({ hashItem, mediaId, deleteFailed = false }) {
  if (deleteFailed) return false
  return !hashReferencesOtherMedia(hashItem, mediaId)
}
