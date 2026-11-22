/**
 * Home rows keep their stored stale answers immediately when AniList refuses (HTTP 429 / 5xx / empty data),
 * instead of stalling for 3x61s Bottleneck retries or dropping cards to 0 (item 11.29).
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/home-stale-cache-429-selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('home-stale-cache-429 selftest: hung (likely blocked in 61s Bottleneck retry!)'); process.exit(3) }, 15_000)

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/networking.js': stub(`import { writable } from 'simple-store-svelte'
export const status = writable('online')
export async function printError () {}
export async function isOffline () { return false }
export async function isAnilistDown () { return false }
export function isCertificateError () { return false }`),
  '/common/modules/navigation.js': stub(`import { writable } from 'simple-store-svelte'
export const page = writable('home'); export const modal = { open () {} }`),
  '/common/modules/anime/anime.js': stub(`export async function isSubbedProgress () { return true }
export function getMediaMaxEp (m) { return m?.episodes || 0 }
export function nextAiring () { return null }`),
  '/common/modules/anime/animedubs.js': stub('export const malDubs = { isDubMedia: async () => false }'),
  '/common/modules/notification/manager.js': stub('export function queueNotification () {}; export function readNotification () {}'),
  '/common/modules/providers/myanimelist/myanimelist.js': stub(`import { writable } from 'simple-store-svelte'
export const malClient = { userID: null, userLists: writable() }`),
  '/common/modules/providers/helper.js': stub(`export default class Helper {
  static isAuthorized () { return false }
  static isAniAuth () { return false }
}`)
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const here = ${JSON.stringify(import.meta.url)}
export async function resolve (specifier, context, next) {
  const resolved = await next(specifier, context.parentURL?.startsWith('data:') ? { ...context, parentURL: here } : context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const show = (id, title) => ({
  id,
  idMal: null,
  type: 'ANIME',
  format: 'TV',
  status: 'RELEASING',
  episodes: 12,
  isAdult: false,
  genres: ['Romance'],
  title: { romaji: title, english: title, userPreferred: title },
  coverImage: { extraLarge: 'cover.jpg' },
  mediaListEntry: null
})

let mode = 'ok'
let fetchCount = 0
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input)
  if (new URL(url).host === 'graphql.anilist.co') {
    fetchCount++
    if (mode === '429') {
      return new Response(JSON.stringify({ errors: [{ message: 'Too Many Requests', status: 429 }] }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '60' }
      })
    }
    const body = JSON.parse(String(init.body))
    const sort = body?.variables?.sort
    const media = sort === 'TRENDING_DESC'
      ? [show(101, 'Trending One'), show(102, 'Trending Two')]
      : [show(201, 'Popular One'), show(202, 'Popular Two')]
    return new Response(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, media } } }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })
  }
  return new Response('{}', { status: 404 })
}

await import('fake-indexeddb/auto')
const cacheModule = await import('../common/modules/cache.js')
const { cache, caches } = cacheModule
await cache.isReady
const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')

const titles = (res) => (res?.data?.Page?.media || []).map((m) => m?.title?.userPreferred)

// 1. Prime two Home rows while AniList is healthy.
const r1 = await anilistClient.search({ sort: 'TRENDING_DESC', page: 1, perPage: 20 })
const r2 = await anilistClient.search({ sort: 'POPULARITY_DESC', page: 1, perPage: 20 })
assert.deepEqual(titles(r1), ['Trending One', 'Trending Two'])
assert.deepEqual(titles(r2), ['Popular One', 'Popular Two'])
assert.equal(fetchCount, 2)

// 2. Expire the stored rows (next day) and simulate AniList returning 429 (Retry-After: 60s).
const realNow = Date.now
Date.now = () => realNow() + 26 * 60 * 60_000
mode = '429'
try {
  const before = fetchCount
  const t0 = realNow()
  const stale1 = await anilistClient.search({ sort: 'TRENDING_DESC', page: 1, perPage: 20 })
  const elapsed = realNow() - t0
  assert.deepEqual(titles(stale1), ['Trending One', 'Trending Two'], 'row 1 serves stored stale answer on first 429')
  assert.ok(elapsed < 3_000, `row 1 returned immediately (${elapsed} ms), not blocked behind 3x61s retries`)
  assert.equal(fetchCount - before, 1, 'row 1 did not retry in Bottleneck when a stored answer exists')
  assert.ok(anilistClient.rateLimitPromise, 'rateLimitPromise is active for subsequent calls')

  // 3. Row 2 arrives while rateLimitPromise is active: served immediately from expired cache with 0 AniList requests!
  const beforeRow2 = fetchCount
  const stale2 = await anilistClient.search({ sort: 'POPULARITY_DESC', page: 1, perPage: 20 })
  assert.deepEqual(titles(stale2), ['Popular One', 'Popular Two'], 'row 2 serves stored stale answer during rateLimitPromise')
  assert.equal(fetchCount, beforeRow2, 'row 2 made 0 requests while rateLimitPromise was active')

  // 4. cache.cachedEntry filters out missing mediaCache IDs instead of leaving undefined holes (cache.js:1112).
  delete cacheModule.mediaCache.value[102]
  const partial = await anilistClient.search({ sort: 'TRENDING_DESC', page: 1, perPage: 20 })
  assert.deepEqual(titles(partial), ['Trending One'], 'missing mediaCache entries are filtered out cleanly')

  // 5. cache.cacheEntry falls back to stored cache when !res?.data (even with no errors array, cache.js:1165).
  const key = JSON.stringify({ sort: 'POPULARITY_DESC', page: 1, perPage: 20, isAdult: false, genre_not: ['Hentai'] })
  const fallbackOnNullData = await cache.cacheEntry(caches.QUERY_SEARCH, key, { sort: 'POPULARITY_DESC' }, Promise.resolve({ data: null }), realNow() + 60_000)
  assert.deepEqual(titles(fallbackOnNullData), ['Popular One', 'Popular Two'], 'falls back to stored answer when !res.data')
} finally {
  Date.now = realNow
}

clearTimeout(watchdog)
console.log('home-stale-cache-429 selftest: ok')
process.exit(0)
