// "AniList knows no such show" is an answer; "the request failed" is not (compoundAnswer.js; found 2026-11-13: a file whose
// name AniList does not know was never remembered by the Library's scan and was looked up again and again).
// Run: node --experimental-default-type=module common/modules/providers/anilist/compoundAnswer.selftest.mjs
import assert from 'node:assert/strict'
import { emptyCompoundAnswer } from './compoundAnswer.js'

// AniList answered, none of the titles is a show, nothing kept from before: an empty list, which is an answer.
assert.deepEqual(emptyCompoundAnswer({ answered: true, kept: undefined }), [])
assert.deepEqual(emptyCompoundAnswer({ answered: true, kept: null }), [])
// The request got no answer (an error, nothing at all): nothing, so the caller knows it was not answered.
assert.equal(emptyCompoundAnswer({ answered: false, kept: undefined }), undefined)
assert.equal(emptyCompoundAnswer({ answered: false, kept: null }), undefined)
// An earlier search's result is used either way, as before.
const kept = [['a.mkv', { id: 1 }]]
assert.equal(emptyCompoundAnswer({ answered: true, kept }), kept)
assert.equal(emptyCompoundAnswer({ answered: false, kept }), kept)
// The caller's own test (anime/animeresolver.js): `!search || search?.errors` counts a lookup as not answered.
const notAnswered = (search) => !search || !!search?.errors
assert.equal(notAnswered(emptyCompoundAnswer({ answered: true, kept: undefined })), false, '"no such show" is not counted as unanswered')
assert.equal(notAnswered(emptyCompoundAnswer({ answered: false, kept: undefined })), true)
// And its loop over the result does nothing for an empty answer.
let seen = 0
for (const _ of emptyCompoundAnswer({ answered: true, kept: undefined })) seen++ // eslint-disable-line no-unused-vars
assert.equal(seen, 0)
console.log('compoundAnswer selftest: ok')
