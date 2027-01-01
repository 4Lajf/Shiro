// The "Ep" box of the File Manager (episodeBox.js): only a number the viewer typed is saved, and an episode 0 stays one.
// Run: node --experimental-default-type=module common/modals/manager/components/episodeBox.selftest.mjs
import assert from 'node:assert/strict'
import { episodeOf, shownEpisode, typedEpisode } from './episodeBox.js'

const none = { episode: null, parseObject: {} }
const seventh = { episode: 7, parseObject: { episode_number: '07' } }

// Walked over or left empty: nothing is saved. It was saved as Episode 0, set by the viewer.
for (const text of ['', '  ', null, undefined]) assert.equal(typedEpisode(text, none), null)
// Emptied on a file that has a number: the file keeps it.
assert.equal(typedEpisode('', seventh), null)
assert.equal(shownEpisode(seventh), 7)
assert.equal(typedEpisode('', { episode: 0 }), null)

// A number, a prologue's 0 and a recap's half included.
assert.deepEqual(typedEpisode('0', none), { episode: 0 })
assert.deepEqual(typedEpisode('0', seventh), { episode: 0 })
assert.deepEqual(typedEpisode('12', none), { episode: 12 })
assert.deepEqual(typedEpisode(' Ep. 012 ', seventh), { episode: 12 })
assert.deepEqual(typedEpisode('12.5', seventh), { episode: 12.5 })
assert.deepEqual(typedEpisode('12,5', seventh), { episode: 12.5 })

// Text, or half of a run, is no number.
for (const text of ['abc', '.', '~', '-', '1~', '~5', '1~2~3', '1.2.3']) assert.equal(typedEpisode(text, none), null, text)

// What the file has already is not saved again, however it is written.
for (const [text, media] of [
  ['7', seventh], ['07', seventh], ['0', { episode: 0 }], ['12.5', { episode: 12.5 }],
  ['3~4', { episode: 3, episodeRange: { first: 3, last: 4 } }], ['3 ~ 4', { episode: '3 ~ 4' }], ['3~4', { episode: ['03', '04'] }]
]) assert.equal(typedEpisode(text, media), null, text)

// A run, and one number in place of a run.
for (const text of ['6-10', '6 ~ 10', '6--10']) assert.deepEqual(typedEpisode(text, seventh), { episodeRange: { first: 6, last: 10 } })
assert.deepEqual(typedEpisode('3', { episode: 3, episodeRange: { first: 3, last: 4 } }), { episode: 3 })

// An episode 0 set by hand outlives "Change show"; without a number of its own a file goes by its name.
assert.equal(episodeOf({ episode: 0, parseObject: { episode_number: '01' } }), 0)
assert.equal(episodeOf({ episode: null, parseObject: { episode_number: '01' } }), '01')
assert.equal(episodeOf(none), undefined)
assert.equal(episodeOf(undefined), undefined)

console.log('episodeBox selftest: ok')
