// node --experimental-default-type=module scripts/pack-words-selftest.mjs
// What the row of a download of several episodes says about what is downloaded (common/modules/seasonal/grab/packWords.js;
// owner 2026-08-10: "user can think we are downloading the whole batch while we not so we should indicate that somehow").
import assert from 'node:assert/strict'
import { packOnlyLine, PACK_WHOLE_SIZE } from '../common/modules/seasonal/grab/packWords.js'

// The window is open for an episode: the row names it.
assert.equal(packOnlyLine({ episode: 5 }), 'Only episode 5 is downloaded')
assert.equal(packOnlyLine({ episode: '12' }), 'Only episode 12 is downloaded')
assert.equal(packOnlyLine({ episode: 0 }), 'Only episode 0 is downloaded', 'an episode 0 is an episode')
// No episode known: still said, without a number.
assert.equal(packOnlyLine({}), 'Only this episode is downloaded')
assert.equal(packOnlyLine({ episode: null }), 'Only this episode is downloaded')
assert.equal(packOnlyLine({ episode: '' }), 'Only this episode is downloaded')
assert.equal(packOnlyLine({ episode: 'x' }), 'Only this episode is downloaded')
// "Streamed Download" off: a play then fetches every episode, and the row does not claim otherwise.
assert.equal(packOnlyLine({ episode: 5, streamed: false }), 'Download takes only episode 5, Play takes all of them')
// Plain words: the noun is "download", nothing technical.
for (const line of [packOnlyLine({ episode: 5 }), packOnlyLine({ episode: 5, streamed: false }), PACK_WHOLE_SIZE]) assert.doesNotMatch(line, /batch|pack|torrent|release|file/i)
assert.equal(PACK_WHOLE_SIZE, 'All episodes together:')

console.log('pack-words selftest: ok')
