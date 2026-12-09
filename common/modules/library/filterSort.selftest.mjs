/**
 * Selftest for unified Library + Continue Watching filter, sort, request handoff, frozen order,
 * progress-state, and Home parity invariants (`filterSort.js`, `sortCatchUp.js`, `LibraryPage.svelte`).
 * Run: node --experimental-default-type=module common/modules/library/filterSort.selftest.mjs
 */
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
assert.equal(invalidReq.availability, 'all')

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

// Progress-state helper: Watching, Downloaded beats Caught up, Completed, Caught up, Unreleased, Unlinked, Unknown total, Offline
const watching = resolveCardProgressState(
  { media: { id: 10, status: 'RELEASING' }, watched: 0, aired: 5, total: 12 },
  { available: new Set([3]), offlineEpisodes: new Set([2]) }
)
assert.equal(watching.nextEp, 2)
assert.equal(watching.playLabel, 'Episode 2')
assert.equal(watching.nextEpReady, true)
assert.equal(watching.canDec, false)
assert.equal(watching.canInc, true)

const offlineNotNext = resolveCardProgressState(
  { media: { id: 11, status: 'RELEASING' }, watched: 2, aired: 5, total: 12 },
  { available: new Set(), offlineEpisodes: new Set([1]) }
)
assert.equal(offlineNotNext.nextEp, 3)
assert.equal(offlineNotNext.playLabel, 'Episode 3')
assert.equal(offlineNotNext.nextEpReady, false)

// Downloaded later episode enables play even when watched === aired on a RELEASING show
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

const caughtUp = resolveCardProgressState(
  { media: { id: 13, status: 'RELEASING' }, watched: 5, aired: 5, total: 12 }
)
assert.equal(caughtUp.isCaughtUpAiring, true)
assert.equal(caughtUp.statusText, 'Caught up')
assert.equal(caughtUp.playLabel, 'Episodes')

const unreleased = resolveCardProgressState(
  { media: { id: 14, status: 'NOT_YET_RELEASED' }, watched: 0, aired: 0, total: 12 }
)
assert.equal(unreleased.isNotReleased, true)
assert.equal(unreleased.statusText, 'Not aired')
assert.equal(unreleased.playLabel, 'Episodes')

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

// Play label episode always matches resolveNextPlayEpisode (including offline-saved episode beyond watched+1)
const offlineJumpCard = { media: { id: 20, status: 'RELEASING' }, watched: 2, aired: 10, total: 12 }
const offlineJumpOpts = { available: new Set(), offlineEpisodes: new Set([5]) }
const offlineJumpState = resolveCardProgressState(offlineJumpCard, offlineJumpOpts)
assert.equal(offlineJumpState.playLabel, 'Episode 5')
assert.equal(offlineJumpState.nextEpReady, true)
assert.equal(resolveNextPlayEpisode(offlineJumpCard, offlineJumpOpts).nextEp, offlineJumpState.nextEp)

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

  // 3. Failure reverts optimistic count back to saved
  const q3 = createProgressSaveQueue({
    getSaved: () => 4,
    save: async () => { throw new Error('network down') },
    setTimer: fakeSet,
    clearTimer: fakeClear
  })
  q3.schedule(5)
  await q3.flush()
  assert.equal(q3.getPending(), null)
}

// Page-level wiring guard: LibraryPage imports compareByNote whenever it passes it to compareLibraryCards
const libraryPageSrc = readFileSync(new URL('../../routes/library/LibraryPage.svelte', import.meta.url), 'utf8')
assert.match(libraryPageSrc, /import\s*\{[^}]*\bcompareByNote\b[^}]*\}\s*from\s*['"]@\/modules\/animeNotes\.js['"]/, 'LibraryPage imports compareByNote')
assert.doesNotMatch(libraryPageSrc, /ContinueWatchingPage/, 'LibraryPage does not reference removed ContinueWatchingPage')
assert.match(libraryPageSrc, /applyLibraryRequest\(/, 'LibraryPage delegates request handoff to applyLibraryRequest')
assert.match(libraryPageSrc, /applyFrozenOrder\(/, 'LibraryPage delegates frozen order to applyFrozenOrder')
assert.match(libraryPageSrc, /function handlePlay \(card, explicitEpisode = null\)/, 'LibraryPage handlePlay honors explicit episode')

console.log('library filterSort selftest: ok')
