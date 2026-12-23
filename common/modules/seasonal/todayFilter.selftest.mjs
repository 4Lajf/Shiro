import assert from 'node:assert/strict'
import {
  filterVisibleTodayCards,
  filterUpcomingAiringCards,
  isTodayCardWatched
} from './todayFilter.js'

const now = 1_700_000_000_000

const cardWatched = {
  media: { id: 1, mediaListEntry: { progress: 13 } },
  onList: true,
  progress: 13,
  latestAired: 13,
  dayEpisode: 13,
  nextEpisode: 13,
  airsAtMs: now - 3 * 3600_000
}
const cardUnwatched = {
  media: { id: 2, mediaListEntry: { progress: 11 } },
  onList: true,
  progress: 11,
  latestAired: 12,
  dayEpisode: 12,
  nextEpisode: 12,
  airsAtMs: now - 2 * 3600_000
}
const cardLaterToday = {
  media: { id: 3, mediaListEntry: { progress: 10 } },
  onList: true,
  progress: 10,
  latestAired: 10,
  dayEpisode: 11,
  nextEpisode: null,
  upcomingEpisode: 11,
  airsAtMs: now + 2 * 3600_000
}

// Hide anime where today's newest episode is already watched; keep unwatched past & later-today episodes
assert.equal(isTodayCardWatched(cardWatched), true)
assert.equal(isTodayCardWatched(cardUnwatched), false)
assert.equal(isTodayCardWatched(cardLaterToday), false)

const filtered = filterVisibleTodayCards([cardWatched, cardUnwatched, cardLaterToday])
assert.deepEqual(filtered.map((c) => c.media.id), [2, 3])

// Live mediaCache progress bump immediately hides the card before full rebuild
const bumped = filterVisibleTodayCards([cardUnwatched], {
  mediaById: { 2: { mediaListEntry: { progress: 12 } } }
})
assert.deepEqual(bumped, [])

// Public (signed-out, onList: false) cards stay visible even if >1h old (no 1h cutoff),
// and hide as soon as localList records the episode as watched
const publicOldUnwatched = { media: { id: 11 }, onList: false, progress: 5, latestAired: 5, dayEpisode: 5, airsAtMs: now - 4 * 3600_000 }
const publicWatchedInLocal = { media: { id: 12 }, onList: false, progress: 5, latestAired: 5, dayEpisode: 5, airsAtMs: now - 10 * 60_000 }
const localProgress = new Map([[12, 5]])
const unifiedPublic = filterVisibleTodayCards([publicOldUnwatched, publicWatchedInLocal], {
  localProgressById: (id) => localProgress.get(id)
})
assert.deepEqual(unifiedPublic.map((c) => c.media.id), [11])

// Upcoming ("Airing next"): stale already-watched past episode does not leak after divider, while next week's Ep 14 stays
const staleWatched = { media: { id: 1, mediaListEntry: { progress: 13 } }, onList: true, progress: 13, upcomingEpisode: 13, airsAtMs: now - 5 * 60_000 }
const nextWeekEp14 = { media: { id: 1, mediaListEntry: { progress: 13 } }, onList: true, progress: 13, upcomingEpisode: 14, airsAtMs: now + 6 * 24 * 3600_000 }
const upcoming = filterUpcomingAiringCards([staleWatched, nextWeekEp14], {
  todayIdSet: new Set([2, 3]),
  nowMs: now
})
assert.deepEqual(upcoming.map((c) => c.upcomingEpisode), [14])

console.log('todayFilter.selftest.mjs: OK')
