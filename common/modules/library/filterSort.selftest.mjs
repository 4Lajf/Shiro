/**
 * Selftest for unified Library + Continue Watching filter, sort, request handoff, frozen order,
 * progress-state, and Home parity invariants (`filterSort.js`, `sortCatchUp.js`, `LibraryPage.svelte`).
 * Run: node --experimental-default-type=module common/modules/library/filterSort.selftest.mjs
 */
import { noteEpisodeZero } from '../anime/nextEpisode.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  VALID_SORT_KEYS,
  resolveCardActivityMs,
  indexLocalProgressMs,
  cardBehindCount,
  cardHasDownloaded,
  isMediaCurrentlyAiring,
  resolveNextPlayEpisode,
  resolveCardProgressState,
  steppedEntry,
  rebalanceLibraryListsByStatus,
  withHeldEntries,
  collectLibraryFilterOptions,
  filterByLibraryFacets,
  applyLibraryRequest,
  applyFrozenOrder,
  defaultSortAsc,
  defaultTabSort,
  mapCatchUpSortToLibrary,
  mapLibrarySortToCatchUp,
  compareLibraryCards
} from './filterSort.js'
import { createProgressSaveQueue } from './progressQueue.js'
import { sortCatchUpCards } from '../seasonal/grab/sortCatchUp.js'

// + and -: the last episode completes a show and counts a rewatch, and the - right after takes both back.
{
  const rewatch = { status: 'REPEATING', progress: 11, repeat: 1, completedAt: { year: 2025, month: 1, day: 2 } }
  const done = steppedEntry(rewatch, 12, 12)
  assert.deepEqual([done.status, done.repeat], ['COMPLETED', 2], 'a rewatch that ends counts, as when its last episode is played')
  const back = steppedEntry({ ...rewatch, status: done.status, repeat: done.repeat, progress: 12 }, 11, 12, done.before)
  assert.deepEqual([back.status, back.repeat, back.undoes], ['REPEATING', 1, rewatch], 'taken back with the count')
  assert.deepEqual(steppedEntry({ status: 'REPEATING' }, 5, 5).repeat, 1, 'a first rewatch')
  assert.deepEqual(steppedEntry(rewatch, 10, 12), { status: 'REPEATING' }, 'the count is left out while the rewatch goes on')
  assert.deepEqual(steppedEntry(rewatch, 12, 0), { status: 'REPEATING' }, 'no end is known')
  const watching = { status: 'CURRENT', progress: 11, repeat: 0 }
  assert.deepEqual(steppedEntry(watching, 12, 12), { status: 'COMPLETED', before: watching }, 'a first watch counts no rewatch')
  assert.deepEqual(steppedEntry({ ...watching, status: 'COMPLETED' }, 11, 12, watching), { status: 'CURRENT', undoes: watching })
  assert.deepEqual(steppedEntry({ status: 'COMPLETED', repeat: 3 }, 11, 12), { status: 'COMPLETED' }, 'nothing to take back')
}

// Local progress timestamps merge numeric and string IDs to the newest timestamp and beat older AniList seconds
const localMap = indexLocalProgressMs([
  { mediaId: 1, updatedAt: 1_750_000_000_000 },
  { mediaId: '1', updatedAt: 1_765_000_000_000 },
  { mediaId: 1, updatedAt: 1_760_000_000_000 },
  { mediaId: 'str-42', updatedAt: 1_770_000_000_000 }
])
assert.equal(resolveCardActivityMs({ id: 1, mediaListEntry: { updatedAt: 1_700_000_000 } }, localMap), 1_765_000_000_000)
assert.equal(resolveCardActivityMs({ id: '1', mediaListEntry: { updatedAt: 1_700_000_000 } }, localMap), 1_765_000_000_000)
assert.equal(resolveCardActivityMs({ id: 2, mediaListEntry: { updatedAt: 1_700_000_000 } }, localMap), 1_700_000_000_000)
assert.equal(resolveCardActivityMs({ id: 3, my_list_status: { updated_at: '2026-01-01T00:00:00Z' } }, localMap), Date.parse('2026-01-01T00:00:00Z'))
assert.equal(resolveCardActivityMs({ id: 'str-42' }, localMap), 1_770_000_000_000)

const nowMs = Date.UTC(2026, 5, 1)
const cards = [
  {
    media: { id: 1, format: 'TV', genres: ['Action', 'Drama'], seasonYear: 2024, status: 'RELEASING' },
    watched: 4,
    aired: 10,
    total: 12,
    onDisk: 0
  },
  {
    media: { id: 2, format: 'MOVIE', genres: ['Drama'], seasonYear: 2023, status: 'FINISHED' },
    watched: 0,
    aired: 1,
    total: 1,
    onDisk: 1
  },
  {
    media: { id: 3, format: 'TV', genres: ['Comedy'], seasonYear: 2024, status: 'FINISHED' },
    watched: 12,
    aired: 12,
    total: 12,
    onDisk: 0
  }
]

assert.equal(cardBehindCount(cards[0]), 6)
assert.equal(cardBehindCount(cards[1]), 1)
assert.equal(cardBehindCount(cards[2]), 0)
assert.equal(cardHasDownloaded(cards[0]), false)
assert.equal(cardHasDownloaded(cards[1]), true)
assert.equal(cardHasDownloaded(cards[0], new Set([1])), true)

assert.equal(isMediaCurrentlyAiring(cards[0].media, nowMs), true)
assert.equal(isMediaCurrentlyAiring(cards[1].media, nowMs), false)
assert.equal(isMediaCurrentlyAiring({ status: 'FINISHED', nextAiringEpisode: { episode: 5 } }, nowMs), true)
assert.equal(isMediaCurrentlyAiring({ status: 'FINISHED', airingSchedule: { nodes: [{ airingAt: Math.floor((nowMs + 60_000) / 1000) }] } }, nowMs), true)
assert.equal(isMediaCurrentlyAiring({ status: 'FINISHED', airingSchedule: { nodes: [{ airingAt: Math.floor((nowMs - 60_000) / 1000) }] } }, nowMs), false)

const opts = collectLibraryFilterOptions(cards)
assert.deepEqual(opts.formats, ['MOVIE', 'TV'])
assert.deepEqual(opts.genres, ['Action', 'Comedy', 'Drama'])
assert.deepEqual(opts.years, [2024, 2023])

// Facet filtering: availability, offlineOnly, behindOnly, finishedOnly (Home Continue Watching scope), TV R528 guard
assert.deepEqual(filterByLibraryFacets(cards, { availability: 'downloaded' }).map((c) => c.media.id), [2])
assert.deepEqual(filterByLibraryFacets(cards, { availability: 'not_downloaded' }).map((c) => c.media.id), [1, 3])
assert.deepEqual(filterByLibraryFacets(cards, { availability: 'downloaded' }, { isTV: true }).map((c) => c.media.id), [1, 2, 3])
assert.deepEqual(filterByLibraryFacets(cards, { behindOnly: true }).map((c) => c.media.id), [1, 2])
assert.deepEqual(filterByLibraryFacets(cards, { behindOnly: true, finishedOnly: true }, { nowMs }).map((c) => c.media.id), [2])
assert.deepEqual(filterByLibraryFacets(cards, { offlineOnly: true }, { offlineMediaIds: new Set([3]) }).map((c) => c.media.id), [3])
assert.deepEqual(filterByLibraryFacets(cards, { offlineOnly: true }, { offlineMediaIds: new Set([3]), isTV: true }).map((c) => c.media.id), [1, 2, 3])
assert.deepEqual(filterByLibraryFacets(cards, { genre: 'Drama', year: 2024 }).map((c) => c.media.id), [1])
assert.deepEqual(filterByLibraryFacets(cards, { format: 'MOVIE' }).map((c) => c.media.id), [2])

// Navigation request handoff (`applyLibraryRequest`)
const STATUSES = ['CURRENT', 'PLANNING', 'PAUSED', 'COMPLETED', 'DROPPED']
const fromHome = applyLibraryRequest(
  { status: 'CURRENT', sort: 'behind', asc: false, behindOnly: true, finishedOnly: true },
  { activeStatus: 'COMPLETED', savedCatchUpSort: 'behind' },
  { statuses: STATUSES, isTV: false }
)
assert.equal(fromHome.activeStatus, 'CURRENT')
assert.equal(fromHome.sortKey, 'behind')
assert.equal(fromHome.sortAsc, false)
assert.equal(fromHome.behindOnly, true)
assert.equal(fromHome.finishedOnly, true)
assert.equal(fromHome.searchText, '')
assert.equal(fromHome.noteFilter, 'all')

// TV handoff ignores `size` sort and `availability` filter (R528)
const tvReq = applyLibraryRequest(
  { status: 'CURRENT', sort: 'size', availability: 'downloaded' },
  { activeStatus: 'CURRENT', savedCatchUpSort: 'recent' },
  { statuses: STATUSES, isTV: true }
)
assert.equal(tvReq.sortKey, 'recent')
assert.equal(tvReq.availability, 'all')

// Null and invalid requests fall back cleanly without throwing or corrupting state
const nullReq = applyLibraryRequest(null, { activeStatus: 'PAUSED', savedCatchUpSort: 'recent' }, { statuses: STATUSES })
assert.equal(nullReq.activeStatus, 'PAUSED')
assert.equal(nullReq.sortKey, 'title')
const invalidReq = applyLibraryRequest(
  { status: 'NONEXISTENT', sort: 'bogus', availability: 'weird' },
  { activeStatus: 'CURRENT', savedCatchUpSort: 'behind' },
  { statuses: STATUSES }
)
assert.equal(invalidReq.activeStatus, 'CURRENT')
assert.equal(invalidReq.sortKey, 'behind')
assert.equal(invalidReq.sortCustomized, false)
assert.equal(invalidReq.availability, 'all')

// Explicit non-default sort marks sortCustomized true
const customSortReq = applyLibraryRequest(
  { status: 'COMPLETED', sort: 'size', asc: false },
  { activeStatus: 'CURRENT', savedCatchUpSort: 'recent' },
  { statuses: STATUSES }
)
assert.equal(customSortReq.activeStatus, 'COMPLETED')
assert.equal(customSortReq.sortKey, 'size')
assert.equal(customSortReq.sortAsc, false)
assert.equal(customSortReq.sortCustomized, true)

// `finishedOnly` excludes MUSIC and unlinked MAL entries to match Home Continue Watching
const musicAndUnlinked = [
  ...cards,
  { media: { id: 4, format: 'MUSIC', status: 'FINISHED' }, watched: 0, aired: 1, total: 1, onDisk: 0 },
  { media: { id: 5, format: 'TV', status: 'FINISHED', unlinked: 'none' }, watched: 0, aired: 12, total: 12, onDisk: 0 }
]
assert.deepEqual(
  filterByLibraryFacets(musicAndUnlinked, { behindOnly: true, finishedOnly: true }, { nowMs }).map((c) => c.media.id),
  [2]
)

// Frozen order & membership (`applyFrozenOrder`): a card under `behindOnly` that reaches caught-up stays in place until thawed
const beforeTab = [
  { media: { id: 10, status: 'FINISHED' }, watched: 11, aired: 12, total: 12 },
  { media: { id: 11, status: 'FINISHED' }, watched: 2, aired: 12, total: 12 }
]
const frozenIds = [10, 11]
const afterTab = [
  { media: { id: 10, status: 'FINISHED' }, watched: 12, aired: 12, total: 12 }, // now caught up!
  { media: { id: 11, status: 'FINISHED' }, watched: 2, aired: 12, total: 12 }
]
const filteredAfterBump = filterByLibraryFacets(afterTab, { behindOnly: true })
assert.deepEqual(filteredAfterBump.map((c) => c.media.id), [11])
const frozenResult = applyFrozenOrder(filteredAfterBump, afterTab, frozenIds)
assert.deepEqual(frozenResult.map((c) => c.media.id), [10, 11])
assert.equal(frozenResult[0].watched, 12)
// Card removed from the tab disappears even while frozen; new card appends cleanly
const tabWithNew = [
  afterTab[1],
  { media: { id: 12, status: 'FINISHED' }, watched: 1, aired: 12, total: 12 }
]
assert.deepEqual(applyFrozenOrder(tabWithNew, tabWithNew, frozenIds).map((c) => c.media.id), [11, 12])
// Thawing returns to filtered order
assert.deepEqual(applyFrozenOrder(filteredAfterBump, afterTab, null).map((c) => c.media.id), [11])

// Defaults and Home Continue Watching sort round-tripping
assert.equal(VALID_SORT_KEYS.has('watched'), true)
assert.equal(defaultSortAsc('title'), true)
assert.equal(defaultSortAsc('note'), true)
assert.equal(defaultSortAsc('recent'), false)
assert.equal(defaultSortAsc('behind'), false)
assert.equal(defaultSortAsc('watched'), false)
assert.deepEqual(defaultTabSort('CURRENT', 'behind'), { key: 'behind', asc: false })
assert.deepEqual(defaultTabSort('CURRENT', 'ready'), { key: 'recent', asc: false })
assert.deepEqual(defaultTabSort('COMPLETED', 'behind'), { key: 'title', asc: true })
assert.deepEqual(mapCatchUpSortToLibrary('behind'), { key: 'behind', asc: false })
assert.deepEqual(mapCatchUpSortToLibrary('title'), { key: 'title', asc: true })
assert.deepEqual(mapCatchUpSortToLibrary('watched'), { key: 'watched', asc: false })
assert.deepEqual(mapCatchUpSortToLibrary('recent'), { key: 'recent', asc: false })
assert.deepEqual(mapCatchUpSortToLibrary('ready'), { key: 'recent', asc: false })
assert.equal(mapLibrarySortToCatchUp('watched'), 'watched')
assert.equal(mapLibrarySortToCatchUp('size'), null)

// Home Continue Watching sort parity with Library (non-TV pins downloaded & offline first in every mode; behind ties break by activityMs; TV disables pinning even for legacy 'ready')
const homeCards = [
  { media: { id: 1, title: { userPreferred: 'Alpha' } }, nextEpisode: 5, progress: 4, behind: 6, lastActivityMs: 100 },
  { media: { id: 2, title: { userPreferred: 'Beta' } }, nextEpisode: 1, progress: 0, behind: 1, lastActivityMs: 200 },
  { media: { id: 3, title: { userPreferred: 'Gamma' } }, nextEpisode: 3, progress: 2, behind: 6, lastActivityMs: 300 }
]
assert.deepEqual(
  sortCatchUpCards(homeCards, { mode: 'recent', pinDownloaded: true, diskMap: { '2:1': true } }).map((c) => c.media.id),
  [2, 3, 1]
)
assert.deepEqual(
  sortCatchUpCards(homeCards, { mode: 'behind', pinDownloaded: true, diskMap: { '2:1': true } }).map((c) => c.media.id),
  [2, 3, 1]
)
assert.deepEqual(
  sortCatchUpCards(homeCards, { mode: 'behind', pinDownloaded: false }).map((c) => c.media.id),
  [3, 1, 2]
)
assert.deepEqual(
  sortCatchUpCards(homeCards, { mode: 'ready', pinDownloaded: false, diskMap: { '2:1': true } }).map((c) => c.media.id),
  [3, 2, 1]
)
assert.deepEqual(
  sortCatchUpCards(homeCards, { mode: 'recent', pinDownloaded: true, offlineMediaIds: new Set([1]) }).map((c) => c.media.id),
  [1, 3, 2]
)
// Shared Library downloadedMediaIds predicate takes precedence over AutoGrab's grabQueue / diskMap
assert.deepEqual(
  sortCatchUpCards(homeCards, {
    mode: 'recent',
    pinDownloaded: true,
    downloadedMediaIds: new Set([1]),
    diskMap: { '2:1': true },
    grabQueue: [{ anilistId: 2, episode: 1, status: 'ready' }]
  }).map((c) => c.media.id),
  [1, 3, 2]
)

// All sort keys, directions, pinning (disk + offline), note comparator, and title tie-breaks
const metaMap = new Map([
  [1, { sortTitle: 'alpha', activityMs: 300, behind: 6, bytes: 200, score: 8, noteKey: 'b' }],
  [2, { sortTitle: 'beta', activityMs: 100, behind: 1, bytes: 500, score: 9, noteKey: '' }],
  [3, { sortTitle: 'gamma', activityMs: 200, behind: 0, bytes: 0, score: 7, noteKey: 'a' }]
])
const sortBy = (opts) => cards.slice().sort((a, b) => compareLibraryCards(a, b, { metaMap, ...opts })).map((c) => c.media.id)

assert.deepEqual(sortBy({ key: 'recent', asc: false }), [2, 1, 3])
assert.deepEqual(sortBy({ key: 'recent', asc: false, offlineMediaIds: new Set([3]) }), [3, 2, 1])
assert.deepEqual(sortBy({ key: 'recent', asc: false, pinDownloaded: false }), [1, 3, 2])
assert.deepEqual(sortBy({ key: 'recent', asc: true, pinDownloaded: false }), [2, 3, 1])
assert.deepEqual(sortBy({ key: 'behind', asc: false, pinDownloaded: false }), [1, 2, 3])
assert.deepEqual(sortBy({ key: 'watched', asc: false, pinDownloaded: false }), [3, 1, 2])
assert.deepEqual(sortBy({ key: 'episodes', asc: false, pinDownloaded: false }), [3, 1, 2])
assert.deepEqual(sortBy({ key: 'progress', asc: false, pinDownloaded: false }), [3, 1, 2])
assert.deepEqual(sortBy({ key: 'size', asc: false, pinDownloaded: false }), [2, 1, 3])
assert.deepEqual(sortBy({ key: 'score', asc: false, pinDownloaded: false }), [2, 1, 3])
assert.deepEqual(sortBy({ key: 'score', asc: true, pinDownloaded: false }), [3, 1, 2])
assert.deepEqual(sortBy({ key: 'title', asc: true, pinDownloaded: false }), [1, 2, 3])
assert.deepEqual(sortBy({ key: 'title', asc: false, pinDownloaded: false }), [3, 2, 1])
const mockCompareNote = (a, b, { asc = true } = {}) => {
  if (!a?.noteKey && !b?.noteKey) return 0
  if (!a?.noteKey) return 1
  if (!b?.noteKey) return -1
  return asc ? a.noteKey.localeCompare(b.noteKey) : b.noteKey.localeCompare(a.noteKey)
}
assert.deepEqual(sortBy({ key: 'note', asc: true, pinDownloaded: false, compareNote: mockCompareNote }), [3, 1, 2])
assert.deepEqual(sortBy({ key: 'note', asc: false, pinDownloaded: false, compareNote: mockCompareNote }), [1, 3, 2])

// Progress-state helper: Online parity with Home (always watched+1), Offline jump to saved episode, Downloaded beats Caught up, Completed, Caught up, Unreleased, Unlinked, Unknown total, Offline lock
const watchingOnline = resolveCardProgressState(
  { media: { id: 10, status: 'RELEASING' }, watched: 0, aired: 5, total: 12 },
  { available: new Set([3]), offlineEpisodes: new Set([2]) }
)
assert.equal(watchingOnline.nextEp, 1)
assert.equal(watchingOnline.playLabel, 'Episode 1')
assert.equal(watchingOnline.nextEpReady, false)
assert.equal(watchingOnline.canDec, false)
assert.equal(watchingOnline.canInc, true)

const watchingOnlineReady = resolveCardProgressState(
  { media: { id: 10, status: 'RELEASING' }, watched: 0, aired: 5, total: 12 },
  { available: new Set([1, 3]) }
)
assert.equal(watchingOnlineReady.nextEp, 1)
assert.equal(watchingOnlineReady.playLabel, 'Episode 1')
assert.equal(watchingOnlineReady.nextEpReady, true)

const watchingOfflineJump = resolveCardProgressState(
  { media: { id: 10, status: 'RELEASING' }, watched: 0, aired: 5, total: 12 },
  { available: new Set([3]), offlineEpisodes: new Set([2]), offline: true }
)
assert.equal(watchingOfflineJump.nextEp, 2)
assert.equal(watchingOfflineJump.playLabel, 'Episode 2')
assert.equal(watchingOfflineJump.nextEpReady, true)

const offlineNotNext = resolveCardProgressState(
  { media: { id: 11, status: 'RELEASING' }, watched: 2, aired: 5, total: 12 },
  { available: new Set(), offlineEpisodes: new Set([1]) }
)
assert.equal(offlineNotNext.nextEp, 3)
assert.equal(offlineNotNext.playLabel, 'Episode 3')
assert.equal(offlineNotNext.nextEpReady, false)

// Downloaded next episode enables play even when watched === aired on a RELEASING show
const downloadedAheadOfAired = resolveCardProgressState(
  { media: { id: 19, status: 'RELEASING' }, watched: 5, aired: 5, total: 12 },
  { available: new Set([6]) }
)
assert.equal(downloadedAheadOfAired.isCaughtUpAiring, false)
assert.equal(downloadedAheadOfAired.canPlayNext, true)
assert.equal(downloadedAheadOfAired.nextEp, 6)
assert.equal(downloadedAheadOfAired.playLabel, 'Episode 6')
assert.equal(downloadedAheadOfAired.nextEpReady, true)

const completed = resolveCardProgressState(
  { media: { id: 12, status: 'FINISHED' }, watched: 12, aired: 12, total: 12 }
)
assert.equal(completed.isCompleted, true)
assert.equal(completed.canPlayNext, false)
assert.equal(completed.playLabel, 'Episodes')
assert.equal(completed.canInc, false)
// A show with an episode 0: after 5 counted comes episode 5, and its last is one below its count.
noteEpisodeZero(146065, true)
const zeroCard = { media: { id: 146065, status: 'FINISHED' }, watched: 5, aired: 13, total: 13 }
assert.equal(resolveNextPlayEpisode(zeroCard).nextEp, 5)
assert.equal(resolveNextPlayEpisode(zeroCard, { available: new Set([5]) }).hasLocalNext, true)
assert.equal(resolveNextPlayEpisode(zeroCard, { available: new Set([4, 7]), offline: true }).nextEp, 7)
assert.equal(resolveNextPlayEpisode({ ...zeroCard, watched: 0 }).nextEp, 0)
assert.equal(resolveNextPlayEpisode({ ...zeroCard, watched: 13 }).nextEp, 12)

const completedNext = resolveNextPlayEpisode({ media: { id: 12, status: 'FINISHED' }, watched: 12, aired: 12, total: 12 })
assert.equal(completedNext.playable, false)
assert.equal(completedNext.nextEp, 12)

const caughtUp = resolveCardProgressState(
  { media: { id: 13, status: 'RELEASING' }, watched: 5, aired: 5, total: 12 }
)
assert.equal(caughtUp.isCaughtUpAiring, true)
assert.equal(caughtUp.statusText, 'Caught up')
assert.equal(caughtUp.playLabel, 'Episodes')

// Hiatus show with watched === aired (below total) is also caught up rather than targeting an unaired episode
const caughtUpHiatus = resolveCardProgressState(
  { media: { id: 21, status: 'HIATUS' }, watched: 10, aired: 10, total: 24 }
)
assert.equal(caughtUpHiatus.isCaughtUpAiring, true)
assert.equal(caughtUpHiatus.canPlayNext, false)
assert.equal(caughtUpHiatus.statusText, 'Caught up')

// Re-bucketing moves auto-completed shows cleanly from CURRENT to COMPLETED without losing entries
const rebalanced = rebalanceLibraryListsByStatus({
  CURRENT: [
    { id: 1, mediaListEntry: { status: 'COMPLETED', progress: 12 } },
    { id: 2, mediaListEntry: { status: 'CURRENT', progress: 4 } }
  ],
  COMPLETED: [{ id: 3, mediaListEntry: { status: 'COMPLETED', progress: 24 } }]
})
assert.deepEqual(rebalanced.CURRENT.map((m) => m.id), [2])
assert.deepEqual(rebalanced.COMPLETED.map((m) => m.id), [1, 3])

// An entry edited on the show's own page reaches the row, so + and - count from it; the row's own save and an unknown show do not
{
  const row = (id, entry) => ({ id, episodes: 12, mediaListEntry: entry })
  const seen = new Map()
  const medias = { 1: row(1, { status: 'CURRENT', progress: 5, score: 7, scoreRaw: 70 }), 2: row(2, { status: 'CURRENT', progress: 2 }), 3: row(3, null) }
  const loaded = { CURRENT: [row(1, { ...medias[1].mediaListEntry }), row(2, { ...medias[2].mediaListEntry }), row(3, { status: 'CURRENT', progress: 1 }), row('mal-9', { status: 'CURRENT', progress: 1 })], COMPLETED: [] }
  assert.equal(withHeldEntries(loaded, medias, seen), loaded, 'the same entries in new objects change nothing')
  const edited = { ...medias, 1: row(1, { status: 'COMPLETED', progress: 12, score: 9, scoreRaw: 90 }) }
  assert.equal(withHeldEntries(loaded, edited, seen, (id) => id === 1), loaded, 'a show being saved here is left alone')
  const after = withHeldEntries(loaded, edited, seen)
  assert.deepEqual([after.CURRENT[0].mediaListEntry.progress, after.CURRENT[0].mediaListEntry.scoreRaw, after.CURRENT.length], [12, 90, 4])
  assert.deepEqual(rebalanceLibraryListsByStatus(after).COMPLETED.map((m) => m.id), [1])
  // A list read before the edit and arriving after it does not bring the old entry back.
  assert.equal(withHeldEntries(loaded, edited, seen).CURRENT[0].mediaListEntry.progress, 12)
  // Taken off on its page: gone here, also from a list read before that. A show never held with an entry stays.
  const removed = { ...edited, 2: row(2, undefined) }
  assert.deepEqual(withHeldEntries(after, removed, seen).CURRENT.map((m) => m.id), [1, 3, 'mal-9'])
  assert.deepEqual(withHeldEntries(loaded, removed, seen).CURRENT.map((m) => m.id), [1, 3, 'mal-9'])
}

const unreleased = resolveCardProgressState(
  { media: { id: 14, status: 'NOT_YET_RELEASED' }, watched: 0, aired: 0, total: 12 }
)
assert.equal(unreleased.isNotReleased, true)
assert.equal(unreleased.statusText, 'Not aired')
assert.equal(unreleased.playLabel, 'Episodes')

// Premiere-day stale NOT_YET_RELEASED status still allows Play when Episode 1 is already on disk
const unreleasedOnDisk = resolveCardProgressState(
  { media: { id: 14, status: 'NOT_YET_RELEASED' }, watched: 0, aired: 0, total: 12 },
  { available: new Set([1]) }
)
assert.equal(unreleasedOnDisk.isNotReleased, false)
assert.equal(unreleasedOnDisk.canPlayNext, true)
assert.equal(unreleasedOnDisk.nextEp, 1)
assert.equal(unreleasedOnDisk.nextEpReady, true)
assert.equal(unreleasedOnDisk.playLabel, 'Episode 1')

const unknownTotals = resolveCardProgressState(
  { media: { id: 15, status: 'RELEASING' }, watched: 0, aired: 0, total: 0 }
)
assert.equal(unknownTotals.maxEpisode, 0)
assert.equal(unknownTotals.canInc, false)

const unlinked = resolveCardProgressState(
  { media: { id: 16, unlinked: 'none', status: 'FINISHED' }, watched: 2, aired: 12, total: 12 }
)
assert.equal(unlinked.locked, true)
assert.equal(unlinked.canDec, false)
assert.equal(unlinked.canInc, false)

const offlineLocal = resolveCardProgressState(
  { media: { id: 17, status: 'FINISHED' }, watched: 2, aired: 12, total: 12 },
  { offline: true, isAuthorized: false }
)
assert.equal(offlineLocal.locked, false)
assert.equal(offlineLocal.canInc, true)

const offlineCloud = resolveCardProgressState(
  { media: { id: 18, status: 'FINISHED' }, watched: 2, aired: 12, total: 12 },
  { offline: true, isAuthorized: true }
)
assert.equal(offlineCloud.locked, true)
assert.equal(offlineCloud.canInc, false)

// Online: downloaded episode 10 does not skip unwatched episode 9 (parity with Home Continue Watching)
const gapCard = { media: { id: 20, status: 'RELEASING' }, watched: 8, aired: 10, total: 12 }
const gapOnline = resolveCardProgressState(gapCard, { available: new Set([10]) })
assert.equal(gapOnline.nextEp, 9)
assert.equal(gapOnline.playLabel, 'Episode 9')
assert.equal(gapOnline.nextEpReady, false)
assert.equal(resolveNextPlayEpisode(gapCard, { available: new Set([10]) }).nextEp, 9)

// Offline: jumps to earliest saved episode beyond watched so offline commuters can still play
const gapOfflineOpts = { available: new Set(), offlineEpisodes: new Set([10]), offline: true }
const gapOffline = resolveCardProgressState(gapCard, gapOfflineOpts)
assert.equal(gapOffline.playLabel, 'Episode 10')
assert.equal(gapOffline.nextEpReady, true)
assert.equal(resolveNextPlayEpisode(gapCard, gapOfflineOpts).nextEp, 10)

// Offline with no saved episodes disables Play instead of opening an unusable download search
const offlineEmpty = resolveCardProgressState(gapCard, { available: new Set(), offlineEpisodes: new Set(), offline: true })
assert.equal(offlineEmpty.canPlayNext, false)
assert.equal(offlineEmpty.statusText, 'Offline')
assert.equal(offlineEmpty.playLabel, 'Episodes')
assert.equal(resolveNextPlayEpisode(gapCard, { available: new Set(), offline: true }).playable, false)

// Debounced single-flight progress save queue (`createProgressSaveQueue`): rapid taps, in-flight tap, failure revert, unmount flush
{
  let saved = 2
  const calls = []
  let nextId = 1
  const timers = new Map()
  const fakeSet = (fn) => { const id = nextId++; timers.set(id, fn); return id }
  const fakeClear = (id) => { timers.delete(id) }
  let pendingSeen = null

  // 1. Rapid taps collapse into a single save of the latest value
  const q1 = createProgressSaveQueue({
    getSaved: () => saved,
    save: async (target) => { calls.push(target); saved = target },
    onPendingChange: (p) => { pendingSeen = p },
    setTimer: fakeSet,
    clearTimer: fakeClear
  })
  q1.schedule(3)
  q1.schedule(4)
  q1.schedule(5)
  assert.equal(pendingSeen, 5)
  assert.equal(timers.size, 1)
  const [onlyFn] = timers.values()
  timers.clear()
  onlyFn()
  await Promise.resolve()
  assert.deepEqual(calls, [5])
  assert.equal(pendingSeen, null)

  // 2. Tap during an in-flight save queues a second save after the first resolves
  let resolveFirst
  const calls2 = []
  let saved2 = 1
  const q2 = createProgressSaveQueue({
    getSaved: () => saved2,
    save: (target) => new Promise((resolve) => {
      calls2.push(target)
      if (calls2.length === 1) {
        resolveFirst = () => { saved2 = target; resolve() }
      } else {
        saved2 = target
        resolve()
      }
    }),
    setTimer: fakeSet,
    clearTimer: fakeClear
  })
  q2.schedule(2)
  const flushP = q2.flush()
  assert.deepEqual(calls2, [2])
  q2.schedule(3)
  const [secondFn] = timers.values()
  timers.clear()
  secondFn()
  resolveFirst()
  await flushP
  await Promise.resolve()
  assert.deepEqual(calls2, [2, 3])
  assert.equal(q2.getPending(), null)

  // 3. Flush during an in-flight save with a newer pending tap dispatches the newer value after the first settles
  let resolveSlow
  const callsSlow = []
  let savedSlow = 1
  const qSlow = createProgressSaveQueue({
    getSaved: () => savedSlow,
    save: (target) => new Promise((resolve) => {
      callsSlow.push(target)
      if (callsSlow.length === 1) {
        resolveSlow = () => { savedSlow = target; resolve() }
      } else {
        savedSlow = target
        resolve()
      }
    }),
    setTimer: fakeSet,
    clearTimer: fakeClear
  })
  qSlow.schedule(2)
  const firstFlush = qSlow.flush()
  qSlow.schedule(6)
  // Flushing while save #1 is still in flight cancels the debounce timer so drain() picks up 6 immediately after #1 resolves
  const secondFlush = qSlow.flush()
  assert.equal(timers.size, 0)
  resolveSlow()
  await Promise.all([firstFlush, secondFlush])
  assert.deepEqual(callsSlow, [2, 6])
  assert.equal(qSlow.getPending(), null)

  // 4. Failure (thrown error OR returning false) reverts optimistic count back to saved
  const q3 = createProgressSaveQueue({
    getSaved: () => 4,
    save: async () => { throw new Error('network down') },
    setTimer: fakeSet,
    clearTimer: fakeClear
  })
  q3.schedule(5)
  await q3.flush()
  assert.equal(q3.getPending(), null)

  const q3False = createProgressSaveQueue({
    getSaved: () => 4,
    save: async () => false,
    setTimer: fakeSet,
    clearTimer: fakeClear
  })
  q3False.schedule(5)
  await q3False.flush()
  assert.equal(q3False.getPending(), null)

  // 5. Tap + then - back to original value during an in-flight save + unmount (stale getSaved) still saves the reverted value
  let resolveRevertFirst
  const callsRevert = []
  const qRevert = createProgressSaveQueue({
    // Simulates a destroyed component whose `card.watched` prop stays stuck at 1
    getSaved: () => 1,
    save: (target) => new Promise((resolve) => {
      callsRevert.push(target)
      if (callsRevert.length === 1) resolveRevertFirst = resolve
      else resolve()
    }),
    setTimer: fakeSet,
    clearTimer: fakeClear
  })
  qRevert.schedule(2)
  const pFirst = qRevert.flush()
  assert.deepEqual(callsRevert, [2])
  // User immediately taps - back to 1 and navigates away (unmount calls flush)
  qRevert.schedule(1)
  const pUnmount = qRevert.flush()
  resolveRevertFirst()
  await Promise.all([pFirst, pUnmount])
  assert.deepEqual(callsRevert, [2, 1])
  assert.equal(qRevert.getPending(), null)
}

// Page-level wiring guard: LibraryPage imports compareByNote whenever it passes it to compareLibraryCards
const libraryPageSrc = readFileSync(new URL('../../routes/library/LibraryPage.svelte', import.meta.url), 'utf8')
assert.match(libraryPageSrc, /import\s*\{[^}]*\bcompareByNote\b[^}]*\}\s*from\s*['"]@\/modules\/animeNotes\.js['"]/, 'LibraryPage imports compareByNote')
assert.doesNotMatch(libraryPageSrc, /ContinueWatchingPage/, 'LibraryPage does not reference removed ContinueWatchingPage')
assert.match(libraryPageSrc, /applyLibraryRequest\(/, 'LibraryPage delegates request handoff to applyLibraryRequest')
assert.match(libraryPageSrc, /applyFrozenOrder\(/, 'LibraryPage delegates frozen order to applyFrozenOrder')
assert.match(libraryPageSrc, /function handlePlay \(card, explicitEpisode = null\)/, 'LibraryPage handlePlay honors explicit episode')

// By progress: a show without a known length is a share too, not its plain episode count.
{
  const shows = [{ media: { id: 1 }, watched: 12, total: 12 }, { media: { id: 2 }, watched: 2, total: 0, aired: 24 }, { media: { id: 3 }, watched: 6, total: 12 }]
  assert.deepEqual(shows.sort((a, b) => compareLibraryCards(a, b, { key: 'progress', asc: false, metaMap: new Map(), pinDownloaded: false })).map((c) => c.media.id), [1, 3, 2])
}

console.log('library filterSort selftest: ok')
