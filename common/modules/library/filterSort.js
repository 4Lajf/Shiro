/**
 * Pure filtering, facet-collection, activity-timestamp, progress-state, and sorting helpers for
 * the unified Library + Continue Watching page. Kept free of browser/Electron imports so it runs
 * cleanly in plain Node.
 *
 * @typedef {'recent' | 'title' | 'behind' | 'progress' | 'episodes' | 'watched' | 'size' | 'score' | 'note'} LibrarySortKey
 * @typedef {'all' | 'downloaded' | 'not_downloaded'} LibraryAvailability
 */

const DEFAULT_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' })

/** @type {Set<LibrarySortKey>} */
export const VALID_SORT_KEYS = new Set([
  'recent',
  'title',
  'behind',
  'progress',
  'episodes',
  'watched',
  'size',
  'score',
  'note'
])

/**
 * Resolve the latest watch or list-update timestamp in milliseconds for a media item.
 * Prefers local playback history over AniList/MAL list `updatedAt`.
 *
 * @param {any} media
 * @param {Map<number | string, number> | null | undefined} [localProgressMsByMedia]
 * @returns {number}
 */
export function resolveCardActivityMs (media, localProgressMsByMedia = null) {
  const id = media?.id
  let local = 0
  if (id != null && localProgressMsByMedia) {
    const byRaw = Number(localProgressMsByMedia.get(id)) || 0
    const byStr = Number(localProgressMsByMedia.get(String(id))) || 0
    local = Math.max(byRaw, byStr)
  }
  let listAt = Number(media?.mediaListEntry?.updatedAt) || 0
  // AniList and normalized MAL timestamps use unix seconds; local history uses ms.
  if (listAt > 0 && listAt < 1e12) listAt *= 1000
  const malUpdated = media?.my_list_status?.updated_at
  if (malUpdated) {
    const parsed = Date.parse(malUpdated)
    if (Number.isFinite(parsed) && parsed > listAt) listAt = parsed
  }
  return Math.max(local, listAt, 0)
}

/**
 * Build a Map<string, latestUpdatedAtMs> from `animeEpisodeProgress` cache entries.
 * Keys are normalized to strings so numeric and string media IDs merge into the newest timestamp.
 *
 * @param {Array<{ mediaId?: number | string, updatedAt?: number }> | null | undefined} rows
 * @returns {Map<string, number>}
 */
export function indexLocalProgressMs (rows) {
  /** @type {Map<string, number>} */
  const map = new Map()
  for (const row of rows || []) {
    if (row?.mediaId == null) continue
    const ts = Number(row.updatedAt) || 0
    if (ts <= 0) continue
    const key = String(row.mediaId)
    const prev = map.get(key) || 0
    if (ts > prev) map.set(key, ts)
  }
  return map
}

/**
 * Number of aired episodes not yet watched for a LibraryCard.
 *
 * @param {{ aired?: number, watched?: number, total?: number, media?: any }} card
 * @returns {number}
 */
export function cardBehindCount (card) {
  const watched = Math.max(0, Number(card?.watched) || 0)
  const aired = Math.max(0, Number(card?.aired) || 0)
  if (aired > 0) return Math.max(0, aired - watched)
  const total = Math.max(0, Number(card?.total) || 0)
  if (card?.media?.status === 'FINISHED' && total > 0) return Math.max(0, total - watched)
  return 0
}

/**
 * Whether a LibraryCard has any episode available locally (on disk, active torrent, or cached offline).
 *
 * @param {{ onDisk?: number, media?: { id?: number | string } }} card
 * @param {Set<number> | null | undefined} [offlineMediaIds]
 * @returns {boolean}
 */
export function cardHasDownloaded (card, offlineMediaIds = null) {
  if ((Number(card?.onDisk) || 0) > 0) return true
  if (offlineMediaIds && card?.media?.id != null && offlineMediaIds.has(Number(card.media.id))) return true
  return false
}

/**
 * Resolve the single next episode to play for a Library card from watched count, local
 * disk/torrent episodes, and mobile offline-cached episodes. Shared by card labels, drawer
 * labels, and `LibraryPage.handlePlay` so the label and played episode can never diverge.
 *
 * @param {{ watched?: number }} card
 * @param {{ available?: Set<number> | null, offlineEpisodes?: Set<number> | null }} [opts]
 * @returns {{ nextEp: number, hasLocalNext: boolean }}
 */
export function resolveNextPlayEpisode (card, opts = {}) {
  const watched = Math.max(0, Number(card?.watched) || 0)
  const available = opts.available || null
  const sortedAvail = available ? [...available].sort((a, b) => a - b) : []
  const nextAvail = sortedAvail.find((ep) => ep > watched)
  const offlineLater = opts.offlineEpisodes
    ? [...opts.offlineEpisodes].filter((ep) => ep > watched).sort((a, b) => a - b)[0]
    : undefined
  const nextLocalEp = nextAvail != null && offlineLater != null
    ? Math.min(nextAvail, offlineLater)
    : (nextAvail ?? offlineLater)
  return {
    nextEp: nextLocalEp || watched + 1,
    hasLocalNext: nextLocalEp != null
  }
}

/**
 * Resolve all progress, stepper-bound, and primary-action states for a mobile Library card
 * from a single source of truth so `+`/`-` bounds and Play labels can never diverge.
 *
 * @param {{ watched?: number, aired?: number, total?: number, media?: any, files?: any[], torrentEpisodes?: number[] }} card
 * @param {{
 *   watched?: number,
 *   offline?: boolean,
 *   isAuthorized?: boolean,
 *   available?: Set<number>,
 *   offlineEpisodes?: Set<number> | null
 * }} [opts]
 */
export function resolveCardProgressState (card, opts = {}) {
  const media = card?.media
  const unlinked = !!media?.unlinked
  const savedWatched = Math.max(0, Number(card?.watched) || 0)
  const watched = opts.watched != null ? Math.max(0, Number(opts.watched) || 0) : savedWatched
  const total = Math.max(0, Number(card?.total) || 0)
  const aired = Math.max(0, Number(card?.aired) || 0)
  const maxEpisode = Math.max(total, aired, savedWatched, watched)
  // Cloud accounts need a connection to save progress; the local on-device list works offline.
  const locked = unlinked || (!!opts.offline && !!opts.isAuthorized)
  const canDec = !locked && watched > 0
  const canInc = !locked && watched < maxEpisode
  const behind = cardBehindCount({ ...card, watched })

  const isCompleted = total > 0 && watched >= total
  const isNotReleased = media?.status === 'NOT_YET_RELEASED'

  const available = opts.available || new Set()
  const { nextEp, hasLocalNext } = resolveNextPlayEpisode({ watched }, { available, offlineEpisodes: opts.offlineEpisodes })

  // If a later episode is already downloaded or cached offline, keep playback enabled even when
  // AniList's aired counter has not caught up yet.
  const isCaughtUpAiring = !isCompleted && !hasLocalNext && media?.status === 'RELEASING' && aired > 0 && watched >= aired

  const canPlayNext = !unlinked && !isCompleted && !isNotReleased && !isCaughtUpAiring
  const nextEpReady = canPlayNext && (available.has(nextEp) || !!opts.offlineEpisodes?.has(nextEp))

  const statusText = isNotReleased ? 'Not aired' : (isCaughtUpAiring ? 'Caught up' : '')
  const playLabel = canPlayNext ? `Episode ${nextEp}` : 'Episodes'

  return {
    watched,
    total,
    aired,
    maxEpisode,
    locked,
    canDec,
    canInc,
    behind,
    isCompleted,
    isNotReleased,
    isCaughtUpAiring,
    canPlayNext,
    nextEp,
    nextEpReady,
    statusText,
    playLabel
  }
}

/**
 * Collect distinct sorted format, genre, and year facet options for the current tab's cards.
 *
 * @param {Array<{ media?: any }>} cards
 * @returns {{ formats: string[], genres: string[], years: number[] }}
 */
export function collectLibraryFilterOptions (cards) {
  /** @type {Set<string>} */
  const formats = new Set()
  /** @type {Set<string>} */
  const genres = new Set()
  /** @type {Set<number>} */
  const years = new Set()
  for (const card of cards || []) {
    const m = card?.media
    if (!m) continue
    if (m.format) formats.add(m.format)
    if (Array.isArray(m.genres)) {
      for (const g of m.genres) if (g) genres.add(g)
    }
    const y = Number(m.seasonYear || m.startDate?.year || 0)
    if (y > 0) years.add(y)
  }
  return {
    formats: [...formats].sort(),
    genres: [...genres].sort((a, b) => a.localeCompare(b)),
    years: [...years].sort((a, b) => b - a)
  }
}

/**
 * Pure mirror of `missed.js` `isCurrentlyAiring` so Home Continue Watching and Library's
 * `finishedOnly` scope agree on membership without browser imports.
 *
 * @param {any} media
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function isMediaCurrentlyAiring (media, nowMs = Date.now()) {
  if (!media) return false
  if (media.status === 'RELEASING') return true
  if (media.nextAiringEpisode?.episode != null) return true
  const nodes = media.airingSchedule?.nodes
  if (Array.isArray(nodes)) {
    for (const node of nodes) {
      const at = Number(node?.airingAt)
      if (!Number.isFinite(at) || at <= 0) continue
      const ms = at > 1e12 ? at : at * 1000
      if (ms > nowMs) return true
    }
  }
  return false
}

/**
 * Filter LibraryCards by availability, offline-cached, behind-only, finished-only, format, genre, and year.
 *
 * @param {any[]} cards
 * @param {{
 *   availability?: LibraryAvailability,
 *   offlineOnly?: boolean,
 *   behindOnly?: boolean,
 *   finishedOnly?: boolean,
 *   format?: string,
 *   genre?: string,
 *   year?: string | number
 * }} [filters]
 * @param {{ offlineMediaIds?: Set<number> | null, isTV?: boolean, nowMs?: number }} [ctx]
 * @returns {any[]}
 */
export function filterByLibraryFacets (cards, filters = {}, ctx = {}) {
  const availability = ctx.isTV ? 'all' : (filters.availability || 'all')
  const offlineOnly = !ctx.isTV && !!filters.offlineOnly
  const behindOnly = !!filters.behindOnly
  const finishedOnly = !!filters.finishedOnly
  const format = filters.format || ''
  const genre = filters.genre || ''
  const year = filters.year ? Number(filters.year) : 0
  const offlineIds = ctx.offlineMediaIds || null
  const nowMs = ctx.nowMs ?? Date.now()
  if (availability === 'all' && !offlineOnly && !behindOnly && !finishedOnly && !format && !genre && !year) return cards || []

  return (cards || []).filter((card) => {
    const m = card?.media
    if (!m) return false
    if (format && m.format !== format) return false
    if (genre && !(Array.isArray(m.genres) && m.genres.includes(genre))) return false
    if (year && Number(m.seasonYear || m.startDate?.year || 0) !== year) return false
    if (behindOnly && cardBehindCount(card) <= 0) return false
    if (finishedOnly && (m.format === 'MUSIC' || m.unlinked || isMediaCurrentlyAiring(m, nowMs))) return false
    if (offlineOnly && !(offlineIds && m.id != null && offlineIds.has(Number(m.id)))) return false
    if (availability !== 'all') {
      const hasDl = cardHasDownloaded(card, offlineIds)
      if (availability === 'downloaded' && !hasDl) return false
      if (availability === 'not_downloaded' && hasDl) return false
    }
    return true
  })
}

/**
 * Apply a `libraryRequest` navigation handoff to the current Library view state.
 * Pure so Home -> Library handoffs are testable in plain Node.
 *
 * @param {import('./libraryRequest.js').LibraryNavRequest | null | undefined} req
 * @param {{ activeStatus: string, savedCatchUpSort?: string | null }} current
 * @param {{ statuses: readonly string[], isTV?: boolean }} opts
 */
export function applyLibraryRequest (req, current, { statuses, isTV = false }) {
  const targetStatus = req?.status && statuses.includes(req.status) ? req.status : current.activeStatus
  const baseSort = defaultTabSort(targetStatus, current.savedCatchUpSort)
  let sortKey = baseSort.key
  let sortAsc = baseSort.asc
  let sortCustomized = false
  if (req?.sort && VALID_SORT_KEYS.has(req.sort) && (!isTV || req.sort !== 'size')) {
    sortKey = req.sort
    sortAsc = typeof req.asc === 'boolean' ? req.asc : defaultSortAsc(req.sort)
    sortCustomized = sortKey !== baseSort.key || sortAsc !== baseSort.asc
  }
  const availability = !isTV && (req?.availability === 'downloaded' || req?.availability === 'not_downloaded' || req?.availability === 'all')
    ? req.availability
    : 'all'
  return {
    activeStatus: targetStatus,
    sortKey,
    sortAsc,
    sortCustomized,
    availability,
    behindOnly: typeof req?.behindOnly === 'boolean' ? req.behindOnly : false,
    finishedOnly: typeof req?.finishedOnly === 'boolean' ? req.finishedOnly : false,
    formatFilter: '',
    genreFilter: '',
    yearFilter: '',
    noteFilter: 'all',
    offlineOnly: false,
    searchText: ''
  }
}

/**
 * Keep cards frozen in their pre-bump order AND membership while the user is tapping +/-,
 * so a show that just reached "caught up" under `behindOnly` does not vanish under the finger.
 * Cards removed from `allTabCards` (e.g. status change) are dropped cleanly; newly appearing cards append.
 *
 * @param {any[]} sortedFilteredCards
 * @param {any[]} allTabCards
 * @param {Array<number | string> | null | undefined} frozenOrderIds
 * @returns {any[]}
 */
export function applyFrozenOrder (sortedFilteredCards, allTabCards, frozenOrderIds) {
  if (!frozenOrderIds || !frozenOrderIds.length) return sortedFilteredCards || []
  const byId = new Map()
  for (const card of allTabCards || []) {
    if (card?.media?.id != null) byId.set(card.media.id, card)
  }
  const seen = new Set()
  const out = []
  for (const id of frozenOrderIds) {
    const card = byId.get(id)
    if (!card || seen.has(id)) continue
    seen.add(id)
    out.push(card)
  }
  for (const card of sortedFilteredCards || []) {
    const id = card?.media?.id
    if (id == null || seen.has(id)) continue
    seen.add(id)
    out.push(card)
  }
  return out
}

/**
 * Default sort direction (ascending = true, descending = false) for a LibrarySortKey.
 *
 * @param {LibrarySortKey} key
 * @returns {boolean}
 */
export function defaultSortAsc (key) {
  return key === 'title' || key === 'note'
}

/**
 * Default sort key + direction for a Library status tab.
 * Watching defaults to the saved Home Continue Watching preference (or Latest update);
 * all other tabs default to Title A to Z.
 *
 * @param {string} status
 * @param {string | null | undefined} [savedCatchUpSort]
 * @returns {{ key: LibrarySortKey, asc: boolean }}
 */
export function defaultTabSort (status, savedCatchUpSort = 'recent') {
  if (status === 'CURRENT') {
    return mapCatchUpSortToLibrary(savedCatchUpSort)
  }
  return { key: 'title', asc: true }
}

/**
 * Map a Home Continue Watching `catchUpSort` preference into a Library sort key + direction.
 *
 * @param {string | null | undefined} catchUpSort
 * @returns {{ key: LibrarySortKey, asc: boolean }}
 */
export function mapCatchUpSortToLibrary (catchUpSort) {
  if (catchUpSort === 'title') return { key: 'title', asc: true }
  if (catchUpSort === 'behind') return { key: 'behind', asc: false }
  if (catchUpSort === 'watched') return { key: 'watched', asc: false }
  return { key: 'recent', asc: false }
}

/**
 * Map a Library sort key back to a Home Continue Watching `catchUpSort` value (or null when
 * Library-only, such as Size/Score/Note).
 *
 * @param {LibrarySortKey} key
 * @returns {'recent' | 'behind' | 'title' | 'watched' | null}
 */
export function mapLibrarySortToCatchUp (key) {
  if (key === 'recent' || key === 'behind' || key === 'title' || key === 'watched') return key
  return null
}

/**
 * Compare two LibraryCards by the active sort key and direction.
 * Pins downloaded/offline shows first on non-TV devices unless disabled.
 *
 * @param {any} a
 * @param {any} b
 * @param {{
 *   key: LibrarySortKey,
 *   asc: boolean,
 *   metaMap: Map<number | string, any>,
 *   pinDownloaded?: boolean,
 *   offlineMediaIds?: Set<number> | null,
 *   compareNote?: (a: any, b: any, opts?: { asc?: boolean, collator?: Intl.Collator }) => number,
 *   collator?: Intl.Collator
 * }} opts
 * @returns {number}
 */
export function compareLibraryCards (a, b, { key, asc, metaMap, pinDownloaded = true, offlineMediaIds = null, compareNote = null, collator = DEFAULT_COLLATOR }) {
  if (pinDownloaded) {
    const aDisk = cardHasDownloaded(a, offlineMediaIds) ? 0 : 1
    const bDisk = cardHasDownloaded(b, offlineMediaIds) ? 0 : 1
    if (aDisk !== bDisk) return aDisk - bDisk
  }
  const am = metaMap.get(a.media.id)
  const bm = metaMap.get(b.media.id)
  if (key === 'note' && compareNote) return compareNote(am, bm, { asc, collator })
  let cmp = 0
  if (key === 'title') {
    cmp = collator.compare(am?.sortTitle || '', bm?.sortTitle || '')
  } else if (key === 'recent') {
    cmp = (am?.activityMs || 0) - (bm?.activityMs || 0)
  } else if (key === 'behind') {
    cmp = (am?.behind || 0) - (bm?.behind || 0) || (am?.activityMs || 0) - (bm?.activityMs || 0)
  } else if (key === 'watched') {
    cmp = (a.watched || 0) - (b.watched || 0)
  } else if (key === 'progress') {
    const ap = (a.total || 0) > 0 ? a.watched / a.total : a.watched
    const bp = (b.total || 0) > 0 ? b.watched / b.total : b.watched
    cmp = ap - bp || (a.watched || 0) - (b.watched || 0)
  } else if (key === 'episodes') {
    cmp = (a.total || 0) - (b.total || 0) || (a.watched || 0) - (b.watched || 0)
  } else if (key === 'size') {
    cmp = (am?.bytes || 0) - (bm?.bytes || 0)
  } else if (key === 'score') {
    cmp = (am?.score || 0) - (bm?.score || 0)
  }
  if (cmp === 0) return collator.compare(am?.sortTitle || '', bm?.sortTitle || '')
  return asc ? cmp : -cmp
}
