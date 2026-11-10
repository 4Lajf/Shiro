// The next-episode label from AniList air times (airingEpisode.js), including the case that blanked the Seasonal home on 2026-11-10:
// a long runner whose 50 listed times are all past (anime.js episode() read the air time of a node it never found).
// Run: node --experimental-default-type=module common/modules/anime/airingEpisode.selftest.mjs
import assert from 'node:assert/strict'
import { nextAiring, lastAired, nextEpisodeLabel } from './airingEpisode.js'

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

console.log('airingEpisode selftest: ok')
