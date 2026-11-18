// A range the player guesses from a file's length (common/modules/anime/guessedRange.js, the original app's 30c280c1).
// Run: node --experimental-default-type=module common/modules/anime/guessedRange.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rangeWithinShow } from './guessedRange.js'

// Two episodes in one file of a 12-episode show: kept, as before.
assert.equal(rangeWithinShow(2, 4, 12), true)
// Episode 7 of 12 read five times too long: 31 ~ 35 is past the show's end, refused.
assert.equal(rangeWithinShow(5, 35, 12), false)
// Unknown episode count: up to four episodes in one file, no more.
assert.equal(rangeWithinShow(4, 8, null), true)
assert.equal(rangeWithinShow(6, 12, undefined), false)
// A file longer than the whole show is a wrong reading.
assert.equal(rangeWithinShow(3, 3, 2), false)
// One episode is not a range.
assert.equal(rangeWithinShow(1, 7, 12), false)

// The player asks it before it sets a guessed range.
const handler = readFileSync(new URL('../../components/MediaHandler.svelte', import.meta.url), 'utf8')
assert.match(handler, /if \(!rangeWithinShow\(episodeMultiplier, finalEpisode, nowPlaying\.value\.media\?\.episodes\)\) \{/)
assert.ok(handler.indexOf('rangeWithinShow(episodeMultiplier') < handler.indexOf('current.media.episodeRange = {'), 'checked before the range is set')
console.log('guessedRange selftest: ok')
