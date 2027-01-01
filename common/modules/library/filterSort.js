/**
 * Pure filtering, facet-collection, activity-timestamp, progress-state, and sorting helpers for
 * the Library page. Kept free of browser/Electron imports so it runs cleanly in plain Node.
 *
 * @typedef {'recent' | 'title' | 'behind' | 'progress' | 'episodes' | 'watched' | 'size' | 'score' | 'note'} LibrarySortKey
 * @typedef {'all' | 'downloaded' | 'not_downloaded'} LibraryAvailability
 */

import { mergeSavedEntry } from '../providers/listSyncRules.js'
import { episodeToGoOnWith, hasEpisodeZero } from '../anime/nextEpisode.js'
import { resolveBarTotal } from './episodeMath.js'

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
 * labels, desktop context menu, and `LibraryPage.handlePlay` so Home, Library labels, and
 * playback never diverge.
 *
 * Online: always targets the episode to go on with (anime/nextEpisode.js: `watched + 1`, or `watched` for a show with an episode 0; matching Home Continue Watching), flagging
 * `hasLocalNext` when that exact episode is available locally or cached offline.
 * Offline: if that one is not available locally, jumps to the earliest locally/offline
 * available episode beyond `watched` so commuters can still play a saved episode.
 *
 * @param {{ watched?: number, aired?: number, total?: number, media?: any }} card
 * @param {{ available?: Set<number> | null, offlineEpisodes?: Set<number> | null, offline?: boolean }} [opts]
 * @returns {{ nextEp: number, hasLocalNext: boolean, playable: boolean, isCompleted: boolean, isNotReleased: boolean, isCaughtUpAiring: boolean, isOfflineUnavailable: boolean }}
 */
export function resolveNextPlayEpisode (card, opts = {}) {
  const media = card?.media
  const unlinked = !!media?.unlinked
  const watched = Math.max(0, Number(card?.watched) || 0)
  const total = Math.max(0, Number(card?.total) || 0)
  const aired = Math.max(0, Number(card?.aired) || 0)
  const available = opts.available || null
  const offlineEpisodes = opts.offlineEpisodes || null
  const isCompleted = total > 0 && watched >= total

  const isZero = hasEpisodeZero(media?.id)
  const candidate = episodeToGoOnWith(watched, isZero)
  const lastEp = isZero ? total - 1 : total
  const candidateLocal = !!(available?.has(candidate) || offlineEpisodes?.has(candidate))

  let nextEp = isCompleted ? lastEp : candidate
  let hasLocalNext = !isCompleted && candidateLocal

  if (!isCompleted && opts.offline && !candidateLocal) {
    const withinTotal = (ep) => Number.isInteger(ep) && ep > candidate && (total <= 0 || ep <= lastEp)
    const nextAvail = available ? [...available].filter(withinTotal).sort((a, b) => a - b)[0] : undefined
    const nextOffline = offlineEpisodes ? [...offlineEpisodes].filter(withinTotal).sort((a, b) => a - b)[0] : undefined
    const jumped = nextAvail != null && nextOffline != null
      ? Math.min(nextAvail, nextOffline)
      : (nextAvail ?? nextOffline)
    if (jumped != null) {
      nextEp = jumped
      hasLocalNext = true
    }
  }

  // If the resolved next episode is already downloaded or cached offline, keep playback enabled
  // even when AniList's release status or aired counter has not caught up yet (e.g. premiere day).
  const isNotReleased = !hasLocalNext && media?.status === 'NOT_YET_RELEASED'
  const isCaughtUpAiring = !isCompleted && !hasLocalNext && aired > 0 && watched >= aired
  const isOfflineUnavailable = !isCompleted && !isNotReleased && !isCaughtUpAiring && !!opts.offline && !hasLocalNext
  const playable = !unlinked && !isCompleted && !isNotReleased && !isCaughtUpAiring && !isOfflineUnavailable

  return {
    nextEp,
    hasLocalNext: playable && hasLocalNext,
    playable,
    isCompleted,
    isNotReleased,
    isCaughtUpAiring,
    isOfflineUnavailable
  }
}

/**
 * Resolve all progress, stepper-bound, and primary-action states for a Library card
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

  const available = opts.available || new Set()
  const {
    nextEp,
    hasLocalNext,
    playable: canPlayNext,
    isCompleted,
    isNotReleased,
    isCaughtUpAiring,
    isOfflineUnavailable
  } = resolveNextPlayEpisode(
    { ...card, watched },
    { available, offlineEpisodes: opts.offlineEpisodes, offline: !!opts.offline }
  )

  const nextEpReady = canPlayNext && hasLocalNext
  const statusText = isNotReleased ? 'Not aired' : (isCaughtUpAiring ? 'Caught up' : (isOfflineUnavailable ? 'Offline' : ''))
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
    isOfflineUnavailable,
    canPlayNext,
    nextEp,
    nextEpReady,
    statusText,
    playLabel
  }
}

/**
 * What the + and - of a show's episode count save beside the episode. The last episode completes the show, and a rewatch then
 * counts, as when that episode is played (listSyncRules.js `nextListState`). A - right after it takes both back.
 *
 * @param {{ status?: string, repeat?: number } | null | undefined} entry the show's list entry now
 * @param {number} episode the episode count to save
 * @param {number} total the show's episodes, 0 when not known
 * @param {any} [completedFrom] the entry as it was before a + completed the show, while that can be taken back
 * @returns {{ status: string, repeat?: number, before?: any, undoes?: any }} `before`: to keep for the way back; `undoes`: the entry gone back to
 */
export function steppedEntry (entry, episode, total, completedFrom = null) {
  const status = entry?.status || 'CURRENT'
  if (!(total > 0)) return { status }
  if (episode >= total) {
    if (status === 'COMPLETED') return { status }
    return { status: 'COMPLETED', ...(status === 'REPEATING' ? { repeat: (Number(entry?.repeat) || 0) + 1 } : {}), before: { ...entry, status } }
  }
  if (status !== 'COMPLETED' || !completedFrom) return { status }
  return { status: completedFrom.status, ...(completedFrom.status === 'REPEATING' ? { repeat: Number(completedFrom.repeat) || 0 } : {}), undoes: completedFrom }
}

/**
 * Re-bucket a Library `lists` map so any show whose `mediaListEntry.status` changed inline
 * (e.g. auto-completed on the last episode, or stepped back down from Completed) moves into
 * its matching status bucket cleanly once the user thaws the view.
 *
 * @param {Record<string, any[]>} lists
 * @returns {Record<string, any[]>}
 */
export function rebalanceLibraryListsByStatus (lists) {
  if (!lists || typeof lists !== 'object') return lists
  /** @type {Record<string, any[]>} */
  const out = {}
  for (const key of Object.keys(lists)) out[key] = []
  /** @type {Map<string, Set<number | string>>} */
  const seenPerBucket = new Map()
  const pushTo = (bucket, item) => {
    if (!out[bucket]) out[bucket] = []
    let seen = seenPerBucket.get(bucket)
    if (!seen) { seen = new Set(); seenPerBucket.set(bucket, seen) }
    if (item?.id != null && seen.has(item.id)) return
    if (item?.id != null) seen.add(item.id)
    out[bucket].push(item)
  }
  for (const [bucket, items] of Object.entries(lists)) {
    for (const item of items || []) {
      const target = item?.mediaListEntry?.status || bucket
      pushTo(target, item)
    }
  }
  return out
}

const dayOf = (date) => (date?.year ? `${date.year}-${date.month || 0}-${date.day || 0}` : '')
/** What of a list entry a row shows or saves, as one text: the same entry comes in a new object after every read of the list. */
const entryText = (entry) => JSON.stringify([entry.status, Number(entry.progress) || 0, Number(entry.score) || 0, entry.scoreRaw == null ? null : Number(entry.scoreRaw), Number(entry.repeat) || 0, dayOf(entry.startedAt), dayOf(entry.completedAt), entry.notes || ''])

/**
 * The Library's lists with the entries the app holds now: one changed on the show's own page or by playback would stay as it was
 * here, and the next + or - would save the old episode over it. Each show stays in its bucket (`rebalanceLibraryListsByStatus`
 * moves it); one taken off the list meanwhile goes.
 *
 * @param {Record<string, any[]>} lists
 * @param {Record<number | string, any> | null | undefined} medias the app's show data (`mediaCache`)
 * @param {Map<number | string, { entry: any, item: any, gone?: boolean }>} seen each show's entry and row as they were looked at last; kept up to date here
 * @param {(id: number | string) => boolean} [skip] shows left alone (one this page is saving itself)
 * @returns {Record<string, any[]>} the same object when nothing changed
 */
export function withHeldEntries (lists, medias, seen, skip = () => false) {
  let changed = false
  const looked = new Map()
  const out = Object.fromEntries(Object.entries(lists || {}).map(([bucket, items]) => [bucket, (items || []).flatMap((item) => {
    const held = medias?.[item?.id]
    if (!held || item.unlinked || skip(item.id)) return [item]
    const entry = held.mediaListEntry || null
    const before = seen.get(item.id)
    if (before && before.entry === entry && before.item === item) return [item]
    if (!entry) {
      // None was held before either: nothing says it was taken off.
      if (!before?.entry && !before?.gone) return [item]
      changed = true
      looked.set(item.id, { entry, item: null, gone: true })
      return []
    }
    const next = item.mediaListEntry === entry ? entry : mergeSavedEntry(item.mediaListEntry, entry)
    const same = item.mediaListEntry && (next === entry || entryText(item.mediaListEntry) === entryText(next))
    if (!same) changed = true
    const row = same ? item : { ...item, mediaListEntry: next }
    looked.set(item.id, { entry, item: row })
    return [row]
  })]))
  for (const [id, was] of looked) seen.set(id, was)
  return changed ? out : lists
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
 * Filter LibraryCards by availability, device, offline-cached, behind-only, finished-only, format, genre, and year.
 *
 * @param {any[]} cards
 * @param {{
 *   availability?: LibraryAvailability,
 *   deviceFilter?: 'all' | 'this_device' | 'remote',
 *   offlineOnly?: boolean,
 *   behindOnly?: boolean,
 *   finishedOnly?: boolean,
 *   format?: string,
 *   genre?: string,
 *   year?: string | number
 * }} [filters]
 * @param {{ offlineMediaIds?: Set<number> | null, remoteMediaIds?: Set<number> | null, isTV?: boolean, nowMs?: number }} [ctx]
 * @returns {any[]}
 */
export function filterByLibraryFacets (cards, filters = {}, ctx = {}) {
  const availability = ctx.isTV ? 'all' : (filters.availability || 'all')
  const rawDevice = filters.deviceFilter || 'all'
  const deviceFilter = (ctx.isTV && rawDevice === 'this_device') ? 'all' : rawDevice
  const offlineOnly = !ctx.isTV && !!filters.offlineOnly
  const behindOnly = !!filters.behindOnly
  const finishedOnly = !!filters.finishedOnly
  const format = filters.format || ''
  const genre = filters.genre || ''
  const year = filters.year ? Number(filters.year) : 0
  const offlineIds = ctx.offlineMediaIds || null
  const remoteIds = ctx.remoteMediaIds || null
  const nowMs = ctx.nowMs ?? Date.now()
  if (availability === 'all' && deviceFilter === 'all' && !offlineOnly && !behindOnly && !finishedOnly && !format && !genre && !year) return cards || []

  return (cards || []).filter((card) => {
    const m = card?.media
    if (!m) return false
    if (format && m.format !== format) return false
    if (genre && !(Array.isArray(m.genres) && m.genres.includes(genre))) return false
    if (year && Number(m.seasonYear || m.startDate?.year || 0) !== year) return false
    if (behindOnly && cardBehindCount(card) <= 0) return false
    if (finishedOnly && (m.format === 'MUSIC' || m.unlinked || isMediaCurrentlyAiring(m, nowMs))) return false
    if (offlineOnly && !(offlineIds && m.id != null && offlineIds.has(Number(m.id)))) return false
    if (deviceFilter === 'this_device' && !cardHasDownloaded(card, offlineIds)) return false
    if (deviceFilter === 'remote' && !(remoteIds && m.id != null && remoteIds.has(Number(m.id)))) return false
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
    deviceFilter: 'all',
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
    // Of as many episodes as the row's own bar has, which assumes a length where none is known.
    const ap = (a.watched || 0) / resolveBarTotal(a)
    const bp = (b.watched || 0) / resolveBarTotal(b)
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
