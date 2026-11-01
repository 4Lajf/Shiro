// A SeaDex failure is a failed source, not an answer of nothing (owner spec audit item 7, E3). `fetchSeadexTorrents` with
// `reportFailure` throws when SeaDex cannot answer for the id and nothing is cached; the cascade's SeaDex host passes it, so the
// wave records `ok: false` with the error. The pick is not held back by it: only a failed nyaa search defers AutoGrab (an owner
// decision whether SeaDex should too).
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/seadexFailure.selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fetchSeadexTorrents, resetSeadexCacheForTest, SeaDexUnavailableError } from '../../anime/seadex.js'
import { status } from '../../networking.js'
import { fetchHostForTest, timedFetchHost } from './cascadeSearch.js'

const realFetch = globalThis.fetch
/** @type {(url: string) => Response | Promise<Response>} */
let answer = () => new Response('', { status: 500 })
globalThis.fetch = async (input) => answer(String(input?.url || input))
const online = () => { status.value = 'online' }
const listing = (id) => ({ page: 1, perPage: 50, totalItems: 1, totalPages: 1,
  items: [{ alID: id, expand: { trs: [{ infoHash: 'ab'.repeat(20), isBest: true, releaseGroup: 'Grp', tracker: 'Nyaa', url: 'https://nyaa.si/view/1',
    files: [{ name: '[Grp] Example Saga - 01.mkv', length: 5e8 }] }] } }] })

try {
  // 1. The lookup: HTTP errors, network errors and an answer for another id throw under `reportFailure`; without it they read as
  // none, as every other caller expects.
  for (const [label, fail] of [['HTTP 500', () => new Response('', { status: 500 })], ['HTTP 429', () => new Response('', { status: 429 })],
    ['network error', () => { throw new TypeError('fetch failed') }], ['another id', () => new Response(JSON.stringify(listing(999)), { status: 200 })]]) {
    resetSeadexCacheForTest()
    answer = fail
    online()
    await assert.rejects(fetchSeadexTorrents(21, { reportFailure: true }), (e) => e instanceof SeaDexUnavailableError && e.code === 'SEADEX_UNAVAILABLE', label)
    online()
    assert.deepEqual(await fetchSeadexTorrents(21), [], `${label}: no flag, none`)
  }
  // A real answer, then a failed refresh: the cached answer stands, flag or not.
  resetSeadexCacheForTest()
  answer = () => new Response(JSON.stringify(listing(21)), { status: 200 })
  online()
  const fresh = await fetchSeadexTorrents(21, { reportFailure: true })
  assert.equal(fresh.length, 1)
  // An empty answer is an answer: nothing listed, no failure.
  answer = () => new Response(JSON.stringify({ page: 1, perPage: 50, totalItems: 0, totalPages: 0, items: [] }), { status: 200 })
  online()
  assert.deepEqual(await fetchSeadexTorrents(22, { reportFailure: true }), [])

  // 2. The cascade's SeaDex host: a failure reaches the wave as `ok: false` with its error; an answer stays `ok: true`.
  const target = { anilistId: 30, nextEpisode: 1, episodes: 12, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], format: 'TV' }
  resetSeadexCacheForTest()
  answer = () => new Response('', { status: 503 })
  online()
  const failed = await timedFetchHost('seadex', () => fetchHostForTest('seadex', target, {}), 5000)
  assert.equal(failed.ok, false, 'a failed SeaDex is recorded as failed')
  assert.equal(failed.count, 0)
  assert.match(failed.error, /seadex_http_503/)
  answer = () => new Response(JSON.stringify(listing(30)), { status: 200 })
  online()
  const answered = await timedFetchHost('seadex', () => fetchHostForTest('seadex', target, {}), 5000)
  assert.equal(answered.ok, true)
  assert.equal(answered.count, 1)
  assert.equal(answered.items[0].host, 'seadex')

  // 3. AutoGrab does not wait on it: the cascade's hold-back reads the nyaa failures alone.
  const cascade = fs.readFileSync(new URL('./cascadeSearch.js', import.meta.url), 'utf8')
  assert.match(cascade, /const nyaaVetoes = \(\) => nyaaHealth\.failures\.length > 0 && !\(olderMedia && answeredPrimary\.size > 0\)/)
  assert.ok(!/seadex[^\n]*Deferred|deferred[^\n]*seadex/i.test(cascade), 'no SeaDex deferral')
} finally {
  globalThis.fetch = realFetch
  resetSeadexCacheForTest()
}
console.log('seadexFailure selftest: ok')
