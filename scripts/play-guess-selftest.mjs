// The episode a download was played for is written when Play is pressed, before its files are known (audit row A24; owner
// 2026-11-11: "doing anything as final is scary"). Through the app's real mapping store (common/modules/anime/animehash.js, with
// the app's storage and download lists stood in for): once the files are identified, a guess they refute is dropped and the
// download no longer answers for that episode; a guess they do not refute stays.
// The rule itself: common/modules/anime/playGuess.js, cases in scripts/nothing-final-small-selftest.mjs.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/play-guess-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub('const kept = globalThis.__kept; export const caches = { HISTORY: "history" }; export const cache = { getEntry: (_, key) => kept[key], setEntry: (_, key, value) => { kept[key] = value }, getMedia: () => ({ status: "RELEASING" }) }'),
  '/common/modules/torrent.js': stub('const l = globalThis.__lists; export const loadedTorrent = l.loaded, completedTorrents = l.completed, seedingTorrents = l.seeding, stagingTorrents = l.staging; export const stagedTargetMemory = { recall: () => null }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier.startsWith('@/') && stubs['/common/' + specifier.slice(2)]) return { shortCircuit: true, url: stubs['/common/' + specifier.slice(2)] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const PACK = 'a'.repeat(40)
const RIGHT = 'b'.repeat(40)
globalThis.__kept = {}
globalThis.__lists = { loaded: { value: {} }, completed: { value: [{ infoHash: PACK }, { infoHash: RIGHT }] }, seeding: { value: [] }, staging: { value: [] } }

const { setHash, getHash, dropRefutedPlayGuess } = await import('../common/modules/anime/animehash.js')
const answersFor = (episode) => getHash(7, { episode, client: true, batchGuess: true }, false, true, true) ?? []

// Play is pressed for episode 13 on a release that holds episodes 1 to 3: the download is written down for episode 13.
setHash(PACK, { mediaId: 7, episode: 13, client: true })
assert.deepEqual(answersFor(13), [PACK], 'before its files are known the download answers for the episode it was played for')
// The player identifies its three files as episodes 1, 2 and 3 of the same show.
for (const [n, fileHash] of [[1, 'f1'], [2, 'f2'], [3, 'f3']]) setHash(PACK, { fileHash, mediaId: 7, episode: n, parseObject: { file_name: `Show - 0${n}` } })
assert.deepEqual(answersFor(13), [PACK], 'still, until the guess is checked')
assert.equal(dropRefutedPlayGuess(PACK, 4), false, 'one video file not identified yet: the guess stays')
assert.equal(dropRefutedPlayGuess(PACK, 3), true, 'all three identified, none is episode 13: the guess is dropped')
assert.deepEqual(answersFor(13), [], 'the download no longer answers for an episode it does not hold')
assert.deepEqual(answersFor(2), [PACK], 'and answers for the episodes its files are')
assert.equal(dropRefutedPlayGuess(PACK, 3), false, 'nothing left to drop')

// A release that does hold the episode: nothing changes.
setHash(RIGHT, { mediaId: 7, episode: 5, client: true })
setHash(RIGHT, { fileHash: 'g5', mediaId: 7, episode: 5, parseObject: { file_name: 'Show - 05' } })
assert.equal(dropRefutedPlayGuess(RIGHT, 1), false)
assert.deepEqual(answersFor(5), [RIGHT])
// The viewer's own correction is never touched.
setHash(RIGHT, { mediaId: 7, episode: 9, locked: true })
assert.equal(dropRefutedPlayGuess(RIGHT, 1), false, "the viewer's own word stands")
assert.deepEqual(answersFor(9), [RIGHT])
assert.equal(dropRefutedPlayGuess('c'.repeat(40), 1), false, 'a download with no entry')

console.log('play-guess-selftest: ok (a guess written at Play is dropped once the download\'s own files refute it)')
process.exit(0)
