// A release started outside the release window (the download / watch icon, a feed notification's click) takes the server's file
// choice when the episode's list has that release (common/modules/seasonal/grab/servedChoiceCore.js); else it starts as before.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/served-choice-selftest.mjs
import assert from 'node:assert/strict'
import { deliveryOfHash, servedChoiceFor, canAskFor, SERVED_CHOICE_TIMEOUT_MS } from '../common/modules/seasonal/grab/servedChoiceCore.js'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)
const delivery = { selectedFiles: [{ index: 3, path: 'Pack/Show - 05.mkv', length: 100 }], wantedEpisodes: [5] }
const body = { profile: {}, sections: { recommended: [{ hash: B, delivery: null }, { hash: A.toUpperCase(), delivery }], raw: [{ hash: A }, { hash: C }], note: 'not a list' } }

// ---- the list's file choice for a release ----
assert.equal(deliveryOfHash(body, A), delivery, 'by its hash, whatever the letter case, from the row that carries one')
assert.equal(deliveryOfHash(body, B), null, 'listed with no file choice')
assert.equal(deliveryOfHash(body, C), null)
assert.equal(deliveryOfHash(body, 'd'.repeat(40)), null, 'not listed')
for (const none of [null, {}, { sections: null }]) assert.equal(deliveryOfHash(none, A), null)
assert.equal(deliveryOfHash(body, 'magnet:?xt=urn:btih:' + A), null, 'only a plain hash is looked up')

// ---- when the server is asked at all ----
assert.equal(canAskFor({ media: { id: 7 }, episode: 5 }, A), true)
assert.equal(canAskFor({ media: { id: 7 }, episode: 0 }, A), true, 'a prologue, which the client asks for as the server counts it')
for (const [search, hash] of [[{ media: { id: 7 }, episode: 5, episodeRange: { first: 1, last: 12 } }, A], [{ media: { id: 7 } }, A], [{ media: { id: 7 }, episode: null }, A], [{ episode: 5 }, A], [null, A], [{ media: { id: 7 }, episode: 5 }, 'https://nyaa.si/download/1.torrent'], [{ media: { id: 7 }, episode: 5 }, null]]) {
  assert.equal(canAskFor(search, hash), false, JSON.stringify([search, hash]))
}

// ---- reading it: the prebuilt file first, the list request only without one, never an error, never a long wait ----
{
  const calls = []
  const client = { rankFile: async (t) => { calls.push(['file', t.anilistId, t.episode]); return body }, rank: async () => { calls.push(['rank']); return { status: 'ok', body } } }
  const got = await servedChoiceFor({ anilistId: 7, episode: 5, hash: A }, { client })
  assert.deepEqual(got.episodes, [5])
  assert.deepEqual(got.paths, ['Pack/Show - 05.mkv'])
  assert.equal(got.opts.fileIndexHints.length, 1)
  assert.deepEqual(calls, [['file', 7, 5]], 'the file answered: the list is not asked for')
  assert.equal(await servedChoiceFor({ anilistId: 7, episode: 5, hash: B }, { client }), null, 'listed without a file choice: as before')
}
{
  const calls = []
  const client = { rankFile: async () => null, rank: async (t, prefs, o) => { calls.push([t.anilistId, t.episode, prefs.resolution, o.timeoutMs]); return { status: 'ok', body } } }
  const got = await servedChoiceFor({ anilistId: 7, episode: 5, hash: A }, { client, prefs: { resolution: '1080' } })
  assert.deepEqual(got.paths, ['Pack/Show - 05.mkv'])
  assert.deepEqual(calls, [[7, 5, '1080', SERVED_CHOICE_TIMEOUT_MS]], 'no file: the list is asked for once, with the click\'s short limit')
}
for (const rank of [async () => ({ status: 'busy' }), async () => ({ status: 'none' }), async () => { throw new Error('network down') }, async () => null]) {
  assert.equal(await servedChoiceFor({ anilistId: 7, episode: 5, hash: A }, { client: { rankFile: async () => null, rank } }), null)
}
assert.equal(await servedChoiceFor({ anilistId: 7, episode: 5, hash: A }, { client: { rankFile: async () => { throw new Error('boom') }, rank: async () => ({ status: 'ok', body }) } }), null)
assert.equal(await servedChoiceFor({ anilistId: 7, episode: 5, hash: A }, { client: null }), null)
assert.equal(await servedChoiceFor({ anilistId: 7, episode: 5, hash: 'nope' }, { client: { rank: async () => { throw new Error('must not be asked') } } }), null)
{
  // A server that does not answer: the click goes on after the limit, with no file choice.
  const t0 = Date.now()
  const got = await servedChoiceFor({ anilistId: 7, episode: 5, hash: A }, { client: { rankFile: () => new Promise(() => {}), rank: async () => ({ status: 'ok', body }) }, timeoutMs: 80 })
  assert.equal(got, null)
  assert.ok(Date.now() - t0 < 1000, 'it does not wait past its limit')
}

console.log('served-choice selftest: PASS')
