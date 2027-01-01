// The next-episode label from AniList air times (airingEpisode.js), including the case that blanked the Seasonal home on 2026-11-10:
// a long runner whose 50 listed times are all past (anime.js episode() read the air time of a node it never found).
// Run: node --experimental-default-type=module common/modules/anime/airingEpisode.selftest.mjs
import assert from 'node:assert/strict'
import { nextAiring, lastAired, startDay, nextEpisodeLabel, airingLabel } from './airingEpisode.js'

const now = new Date('2026-11-10T12:00:00Z')
const at = (hoursFromNow) => Math.floor(now.getTime() / 1000) + hoursFromNow * 3600

// A long runner: 50 listed times, all past; AniList's own next episode is 1151.
const longRunner = Array.from({ length: 50 }, (_, i) => ({ episode: 1101 + i, airingAt: at(-24 * 7 * (50 - i)) }))
assert.equal(nextAiring(longRunner, {}, now), undefined, 'no listed time is ahead')
assert.equal(nextEpisodeLabel({ nodes: longRunner, nextAiringEpisode: { episode: 1151, airingAt: at(48) }, now }), 'Episode 1151 {suffix}')
assert.equal(nextEpisodeLabel({ nodes: longRunner, now }), 'Episode 1150 {suffix}', 'no next episode known: the last aired one')

// Exactly one listed time ahead.
const oneAhead = [{ episode: 5, airingAt: at(-24 * 7) }, { episode: 6, airingAt: at(-1) }, { episode: 7, airingAt: at(30) }]
assert.equal(nextAiring(oneAhead, {}, now).episode, 7)
assert.equal(lastAired(oneAhead, {}, now).episode, 6)
assert.equal(nextEpisodeLabel({ nodes: oneAhead, now }), 'Episode 7 {suffix}')

// A finished show: no time ahead and no next episode.
const finished = [{ episode: 11, airingAt: at(-24 * 14) }, { episode: 12, airingAt: at(-24 * 7) }]
assert.equal(nextEpisodeLabel({ nodes: finished, nextAiringEpisode: null, now }), 'Episode 12 {suffix}')

// Two episodes at the same time ahead: a range.
const double = [{ episode: 1, airingAt: at(-10) }, { episode: 2, airingAt: at(5) }, { episode: 3, airingAt: at(5) }]
assert.equal(nextEpisodeLabel({ nodes: double, now }), 'Episode 2 ~ 3 {suffix}')

// The dub schedule counts in milliseconds.
const dubMs = [{ episode: 3, airingAt: now.getTime() - 1000 }, { episode: 4, airingAt: now.getTime() + 60_000 }]
assert.equal(nextEpisodeLabel({ nodes: dubMs, hideSubs: true, now }), 'Episode 4 {suffix}')

// The label's words: a countdown reads "airs in", an aired episode "came out"; a label with no "{suffix}" is left as it is.
assert.equal(airingLabel('Episode 5 {suffix}', 3 * 86_400), 'Episode 5 airs in')
assert.equal(airingLabel('Episode 2 ~ 3 {suffix}', 1), 'Episode 2 ~ 3 airs in')
assert.equal(airingLabel('Episode 5 {suffix}', 0), 'Episode 5 came out')
assert.equal(airingLabel('Episode 5 {suffix}', -7200), 'Episode 5 came out')
assert.equal(airingLabel('Episode 6', 60), 'Episode 6')
assert.equal(airingLabel(undefined, 60), '')

// A start date's month is the month it names, also when AniList knows no day.
assert.deepEqual([startDay({ year: 2027, month: 1, day: 9 }), startDay({ year: 2027, month: 1, day: null }), startDay({ year: 2026, month: 12, day: 31 })], [new Date(2027, 0, 9), new Date(2027, 0, 1), new Date(2026, 11, 31)])

console.log('airingEpisode selftest: ok')
