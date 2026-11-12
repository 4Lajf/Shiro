// AniList refuses (an outage, or its limit): a Home row whose real answer is stored shows THAT answer, expired or not, and not
// the thin stand-in made from the shows the app happens to hold (half-built audit HB02; coordinator 2026-11-10; the fix was
// written on 2026-11-10 as 0ddde5e60 and never reached a branch). The stand-in is still never stored, and it is still what a
// row shows when nothing real is stored for it.
// The app's own stored-answer module (common/modules/cache.js) over an in-memory IndexedDB.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/outage-stored-rows-selftest.mjs
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'

globalThis.window ??= globalThis
globalThis.localStorage ??= (() => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)) }, removeItem: (k) => { m.delete(k) }, clear: () => m.clear() } })()

const stored = await import('../common/modules/cache.js')
const { cache, caches } = stored
await cache.isReady

const show = (id, title) => ({ id, idMal: null, title: { userPreferred: title, romaji: title }, format: 'TV', status: 'RELEASING', episodes: 12, mediaListEntry: null })
const titles = (res) => (res?.data?.Page?.media || []).map((m) => m?.title?.userPreferred)
const QUERY = JSON.stringify({ sort: 'TRENDING_DESC', page: 1, perPage: 50 })
const vars = { sort: 'TRENDING_DESC', page: 1, perPage: 50 }
const real = { data: { Page: { pageInfo: { hasNextPage: false }, media: [show(1, 'Real One'), show(2, 'Real Two'), show(3, 'Real Three')] } } }
const standIn = () => ({ data: { Page: { pageInfo: { hasNextPage: false }, media: [show(9, 'Only Held Locally')] } }, fromFallback: true })

// AniList answers: the row's answer is stored, with a lifetime of one second.
let got = await cache.cacheEntry(caches.QUERY_SEARCH, QUERY, vars, Promise.resolve(real), Date.now() + 1000)
assert.deepEqual(titles(got), ['Real One', 'Real Two', 'Real Three'])
assert.ok(stored.mediaCache.value[1], 'its shows are held')

// AniList refuses a moment later: the stored real answer, not the stand-in.
got = await cache.cacheEntry(caches.QUERY_SEARCH, QUERY, vars, Promise.resolve(standIn()), Date.now() + 1000)
assert.deepEqual(titles(got), ['Real One', 'Real Two', 'Real Three'], "yesterday's real row is shown")
assert.notEqual(got.fromFallback, true)

// The stored answer is past its lifetime (the app is started the next day, during the outage): still the real one.
const realNow = Date.now
Date.now = () => realNow() + 26 * 60 * 60_000
try {
  assert.ok((await cache.cachedEntry(caches.QUERY_SEARCH, QUERY, false)) == null, 'past its lifetime, by the ordinary read')
  got = await cache.cacheEntry(caches.QUERY_SEARCH, QUERY, vars, Promise.resolve(standIn()), Date.now() + 1000)
  assert.deepEqual(titles(got), ['Real One', 'Real Two', 'Real Three'], 'expired or not, what AniList said is shown before a guess')
  // Nothing real is stored for another row: the stand-in is what there is.
  const OTHER = JSON.stringify({ sort: 'POPULARITY_DESC', page: 1, perPage: 50 })
  got = await cache.cacheEntry(caches.QUERY_SEARCH, OTHER, { sort: 'POPULARITY_DESC', page: 1, perPage: 50 }, Promise.resolve(standIn()), Date.now() + 1000)
  assert.deepEqual(titles(got), ['Only Held Locally'])
  assert.equal(got.fromFallback, true)
  // And the stand-in was not stored: the next ask of that row, AniList still refusing with nothing to stand in, finds nothing kept.
  assert.ok((await cache.cachedEntry(caches.QUERY_SEARCH, OTHER, true)) == null, 'a stand-in is never stored as an answer')
  // Nor did it replace the real answer of the first row.
  assert.deepEqual(titles(await cache.cachedEntry(caches.QUERY_SEARCH, QUERY, true)), ['Real One', 'Real Two', 'Real Three'])
} finally {
  Date.now = realNow
}

console.log('outage-stored-rows selftest: ok')
process.exit(0)
