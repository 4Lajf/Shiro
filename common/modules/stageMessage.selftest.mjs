// The message that hands a download to the engine (stageMessage.js), which both systems' bridges send.
// Run: node --experimental-default-type=module common/modules/stageMessage.selftest.mjs
import assert from 'node:assert/strict'
import { stageMessage } from './stageMessage.js'

const HASH = 'a'.repeat(40)
// What an automatic download hands over (grab/enqueue.js): the episode it is for, the season, the server's proven files.
const full = stageMessage('magnet:?xt=urn:btih:' + HASH, HASH, undefined, [3], {
  unattended: true,
  targetMediaId: 7,
  targetEpisode: 3,
  seasonHint: 2,
  fileIndexHints: [{ index: 4, path: 'Show/Show - 03.mkv', source: 'index' }],
  seasonalProofSessionId: 'session-12345678',
  seasonalProofRunId: 'run-12345678'
})
assert.deepEqual(full, {
  id: 'magnet:?xt=urn:btih:' + HASH,
  hash: HASH,
  path: undefined,
  episodes: [3],
  unattended: true,
  targetMediaId: 7,
  targetEpisode: 3,
  seasonHint: 2,
  seasonalProofSessionId: 'session-12345678',
  seasonalProofRunId: 'run-12345678',
  fileIndexHints: [{ index: 4, path: 'Show/Show - 03.mkv', source: 'index' }]
}, 'nothing of what the engine chooses a pack\'s files by is left out')
// A download with nothing more to say: the four fields, and no made-up ones.
assert.deepEqual(stageMessage('id', HASH, 'D:/x', null, undefined), { id: 'id', hash: HASH, path: 'D:/x', episodes: null })
assert.deepEqual(stageMessage('id', HASH, 'D:/x', null, {}), { id: 'id', hash: HASH, path: 'D:/x', episodes: null })
assert.deepEqual(stageMessage('id', HASH, undefined, undefined, { extrasTarget: true, extrasKind: 'op' }), { id: 'id', hash: HASH, path: undefined, episodes: undefined, extrasTarget: true, extrasKind: 'op' })
// Who started it is said only when the app itself did.
assert.deepEqual([stageMessage('id', HASH, '', [1], { isFilm: true }).isFilm, 'isFilm' in stageMessage('id', HASH, '', [1], {})], [true, false])
assert.equal(stageMessage('id', HASH, '', [1], { isFilm: false }).isFilm, false, 'known to be no film')
assert.deepEqual([true, false].map((isFilm) => stageMessage('id', HASH, '', [1], { isFilm, filmTitles: ['Film'] }).filmTitles), [['Film'], undefined])
for (const unattended of [false, 1, 'true', null]) assert.equal('unattended' in stageMessage('id', HASH, '', [], { unattended }), false)
// The proven files: only the server's (`index`), with a real number; `null` is not file 0; said twice is said once.
const hints = (list) => stageMessage('id', HASH, '', [], { fileIndexHints: list }).fileIndexHints
assert.deepEqual(hints([{ index: 0, path: 'a.mkv', source: 'index' }]), [{ index: 0, path: 'a.mkv', source: 'index' }], 'file 0 is a file')
assert.equal(hints([{ index: null, path: 'a.mkv', source: 'index' }]), undefined, 'no index is not file 0')
assert.equal(hints([{ index: '', path: 'a.mkv', source: 'index' }, { index: ' ', source: 'index' }, { index: -1, source: 'index' }, { index: 1.5, source: 'index' }, { index: 'x', source: 'index' }]), undefined)
assert.equal(hints([{ index: 2, path: 'a.mkv', source: 'name' }, { index: 2, path: 'a.mkv' }, null, 'x', 7]), undefined, 'only the server\'s own')
assert.deepEqual(hints([{ index: '3', path: ' A.mkv ', source: ' INDEX ' }, { index: 3, path: 'a.mkv', source: 'index' }, { index: 3, path: 'b.mkv', source: 'index' }]), [{ index: 3, path: 'a.mkv', source: 'index' }, { index: 3, path: 'b.mkv', source: 'index' }])
assert.equal(hints('not a list'), undefined)
// Which episode it is for: both numbers, or neither.
const target = (o) => { const m = stageMessage('id', HASH, '', [], o); return [m.targetMediaId, m.targetEpisode] }
assert.deepEqual(target({ targetMediaId: 7, targetEpisode: 0 }), [7, 0], 'episode 0 is an episode')
assert.deepEqual(target({ targetMediaId: '7', targetEpisode: '3' }), [7, 3])
for (const o of [{ targetMediaId: 7 }, { targetEpisode: 3 }, { targetMediaId: 0, targetEpisode: 3 }, { targetMediaId: -1, targetEpisode: 3 }, { targetMediaId: 7, targetEpisode: -1 }, { targetMediaId: 7.5, targetEpisode: 3 }, { targetMediaId: 'x', targetEpisode: 3 }]) {
  assert.deepEqual(target(o), [undefined, undefined], JSON.stringify(o))
}
for (const seasonHint of [0, -1, null, undefined, 'x']) assert.equal('seasonHint' in stageMessage('id', HASH, '', [], { seasonHint }), false, String(seasonHint))
// The proof run: both names, each in the form the engine takes; else neither.
const proof = (a, b) => { const m = stageMessage('id', HASH, '', [], { seasonalProofSessionId: a, seasonalProofRunId: b }); return [m.seasonalProofSessionId, m.seasonalProofRunId] }
assert.deepEqual(proof(' session-12345678 ', 'run-12345678'), ['session-12345678', 'run-12345678'])
for (const [a, b] of [['session-12345678', ''], ['', 'run-12345678'], ['short', 'run-12345678'], ['session 12345678', 'run-12345678'], ['s'.repeat(161), 'run-12345678'], [null, null]]) assert.deepEqual(proof(a, b), [undefined, undefined])
console.log('stageMessage selftest: ok')
