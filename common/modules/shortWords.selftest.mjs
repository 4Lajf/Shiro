// Shorter words where a line of ours has no room (shortWords.js; owner 2026-11-13, R343).
// Run: node --experimental-default-type=module common/modules/shortWords.selftest.mjs
import assert from 'node:assert/strict'
import { wordings, wordingThatFits } from './shortWords.js'
import { badgeLabel } from './seasonal/grab/grabBadge.js'

// Longest first: the full words, then "Ep", then "subs" as well, then a word dropped.
assert.deepEqual(wordings('Episode 7 subtitles expected in'), ['Episode 7 subtitles expected in', 'Ep 7 subtitles expected in', 'Ep 7 subs expected in', 'Ep 7 subs in'])
assert.deepEqual(wordings('Episode 1100 subtitles expected in').at(-1), 'Ep 1100 subs in')
// The two texts the owner named.
assert.deepEqual(wordings('With your Usenet app · Episode 1100'), ['With your Usenet app · Episode 1100', 'With your Usenet app · Ep 1100'])
assert.deepEqual(wordings('Delayed · Episode 1100 subs · in 53d 0h'), ['Delayed · Episode 1100 subs · in 53d 0h', 'Delayed · Ep 1100 subs · in 53d 0h'])
// A line with neither word has one wording; nothing else in a line is touched.
assert.deepEqual(wordings('Delayed'), ['Delayed'])
assert.deepEqual(wordings('Next episode airs in'), ['Next episode airs in', 'Next ep airs in'])
assert.deepEqual(wordings('Episodes 5 / 12'), ['Episodes 5 / 12'], 'only the whole word "Episode"')
assert.deepEqual(wordings(null), [''])
// Every wording of a poster mark's words keeps the episode's number.
for (const status of ['queued', 'downloading', 'queued_nzb', 'failed']) {
  for (const w of wordings(badgeLabel({ status, episode: 1100 }))) assert.match(w, /\b(Episode|Ep) 1100$/, w)
}

// The room decides: the longest wording that fits; none fits -> the shortest, said as not fitting.
assert.deepEqual(wordingThatFits([200, 160, 120], 250), { index: 0, fits: true })
assert.deepEqual(wordingThatFits([200, 160, 120], 200.4), { index: 0, fits: true }, 'half a pixel is forgiven')
assert.deepEqual(wordingThatFits([200, 160, 120], 199), { index: 1, fits: true })
assert.deepEqual(wordingThatFits([200, 160, 120], 130), { index: 2, fits: true })
assert.deepEqual(wordingThatFits([200, 160, 120], 100), { index: 2, fits: false })
assert.deepEqual(wordingThatFits([90], 100), { index: 0, fits: true })
assert.deepEqual(wordingThatFits([], 100), { index: 0, fits: false })

console.log('shortWords selftest: ok')
