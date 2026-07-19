/**
 * Pure card-action helpers for the Library page (play/download next-episode picking, remove
 * path extraction). Side-effecting pieces — `playAnime`, `modal`, `COMMON.deleteFiles`,
 * `untrack` — need browser-only modules, so they stay in `LibraryPage.svelte`; this file mirrors
 * the aggregate.js/episodeMath.js split already used elsewhere in this module so the decision
 * logic is covered by the module's plain-Node selftest.
 */

/**
 * Next episode to play: the smallest on-disk episode ahead of what's watched, or `watched + 1`
 * (the next needed episode) when nothing further is on disk yet.
 *
 * @param {{ watched?: number, files?: Array<{ episode: number }> }} card
 * @returns {number}
 */
export function nextPlayEpisode (card) {
  const watched = card?.watched || 0
  const onDiskEps = [...new Set((card?.files || []).map(f => f.episode))].sort((a, b) => a - b)
  const nextOnDisk = onDiskEps.find(ep => ep > watched)
  return nextOnDisk || watched + 1
}

/**
 * First aired-but-missing episode to fetch: the smallest episode in `(watched, aired]` that has
 * no file on disk. Returns `null` when nothing is missing (fully caught up, or nothing has aired
 * past what's already watched).
 *
 * @param {{ watched?: number, aired?: number, files?: Array<{ episode: number }> }} card
 * @returns {number|null}
 */
export function nextDownloadEpisode (card) {
  const watched = card?.watched || 0
  const aired = card?.aired || 0
  const onDiskEps = new Set((card?.files || []).map(f => f.episode))
  for (let ep = watched + 1; ep <= aired; ep++) {
    if (!onDiskEps.has(ep)) return ep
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
