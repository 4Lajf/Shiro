/**
 * Selftest for real, unstubbed `getAniMappings` in `common/modules/anime/anime.js`:
 *   1. 200 response caches and serves repeat calls with 0 HTTP requests
 *   2. 404 with real api.ani.zip JSON string body ("Not Found") stores `{ _notFound: true }`, returns `null` to callers,
 *      and serves repeat calls with 0 HTTP requests
 *   3. 503 on expired cache (`hasStored: true`) falls back immediately without stalling on retry ladder, strips `_notFound`,
 *      and sets 5-minute cooldown so subsequent calls make 0 HTTP requests
 *   4. 429 with Retry-After sets global hold and falls back immediately when a stored copy exists
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/anizip-mappings-selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/networking.js': stub(`import { writable } from 'simple-store-svelte'
export const status = writable('online')
export async function printError () {}
export async function isOffline () { return status.value === 'offline' }`),
  '/common/modules/navigation.js': stub(`import { writable } from 'simple-store-svelte'
export const page = writable('home'); export const modal = { open () {} }`),
  '/common/modules/lib/clipboard.js': stub('export default { on () {}, addEventListener () {} }'),
  '/common/modals/torrent/TorrentModal.svelte': stub('export function playAnime () {}'),
  '/common/modules/sections.js': stub(`import { writable } from 'simple-store-svelte'
export const search = writable({}); export const key = writable({}); export default {}`),
  '/common/modules/anime/animeschedule.js': stub('export const animeSchedule = {}; export const feedOrNull = async () => null'),
  '/common/modules/anime/animeresolver.js': stub('export default {}'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { title: (m) => m?.title?.romaji || "" }'),
  '/common/modules/providers/helper.js': stub('export default {}'),
  '/common/modules/anime/tvmazeTitles.js': stub('export async function loadTvmazeEpisodeTitles () { return {} }'),
  '/common/modules/bridge.js': stub(`export const COMMON = new Proxy({}, { get: () => () => {} })
export const ELECTRON = {}
export const TORRENT = { clear: () => {} }
export const IPC = { on: () => {}, emit: () => {} }
export const ANDROID = {}
export const SUPPORTS = { isAndroid: false }`),
  'svelte-sonner': stub('export const toast = { error () {}, warning () {}, info () {}, success () {} }'),
  'lucide-svelte': stub('const C = {}; export { C as Drama, C as BookHeart, C as MountainSnow, C as Laugh, C as Adult, C as Droplets, C as FlaskConical, C as Ghost, C as Skull, C as HeartPulse, C as Volleyball, C as Car, C as Brain, C as Footprints, C as Guitar, C as Bot, C as Sparkles, C as WandSparkles, C as Activity }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const here = ${JSON.stringify(import.meta.url)}
export async function resolve (specifier, context, next) {
  if (stubs[specifier]) return { shortCircuit: true, url: stubs[specifier] }
  const resolved = await next(specifier, context.parentURL?.startsWith('data:') ? { ...context, parentURL: here } : context)
  for (const [suffix, url] of Object.entries(stubs)) if (suffix.startsWith('/') && resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

globalThis.window = globalThis.window || {}
globalThis.window.addEventListener ||= () => {}
globalThis.window.removeEventListener ||= () => {}

let aniZipCalls = 0
let mode = 'ok'

globalThis.fetch = async (input) => {
  const url = String(input?.url ?? input)
  if (url.startsWith('https://api.ani.zip/v1/episodes')) {
    aniZipCalls++
    if (mode === '404-then-mal-throw') {
      if (url.includes('anilist_id=')) {
        return new Response(JSON.stringify('Not Found'), { status: 404, headers: { 'content-type': 'application/json' } })
      }
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    }
    if (mode === '404-string') {
      // Real api.ani.zip 404 body is the JSON string "Not Found".
      return new Response(JSON.stringify('Not Found'), { status: 404, headers: { 'content-type': 'application/json' } })
    }
    if (mode === '503') {
      return new Response('Service Unavailable', { status: 503 })
    }
    if (mode === '429') {
      return new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '1' } })
    }
    return new Response(JSON.stringify({
      episodes: { 1: { episode: '1', title: { en: 'Ep 1' } } },
      mappings: { anilist_id: 1001, mal_id: 2001 }
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response('', { status: 404 })
}

await import('fake-indexeddb/auto')
const { cache, caches } = await import('../common/modules/cache.js')
await cache.isReady
const { getAniMappings } = await import('../common/modules/anime/anime.js')
const watchdog = setTimeout(() => { console.error('anizip-mappings selftest: hung'); process.exit(3) }, 60_000)

let passed = 0
async function ok (name, fn) { await fn(); passed++; console.log(`  ok ${name}`) }

console.log('ani.zip mappings selftest')

await ok('200 response caches and serves repeat calls with 0 fetches', async () => {
  aniZipCalls = 0
  mode = 'ok'
  const first = await getAniMappings({ id: 1001 })
  assert.equal(first?.episodes?.[1]?.title?.en, 'Ep 1')
  assert.equal(aniZipCalls, 1)
  const second = await getAniMappings({ id: 1001 })
  assert.equal(second?.episodes?.[1]?.title?.en, 'Ep 1')
  assert.equal(aniZipCalls, 1, 'second call served from cache')
})

await ok('404 with real "Not Found" JSON string caches _notFound sentinel and returns null', async () => {
  aniZipCalls = 0
  mode = '404-string'
  const miss1 = await getAniMappings({ id: 40401 })
  assert.equal(miss1, null, 'caller gets null instead of "Not Found" or {_notFound:true}')
  assert.equal(aniZipCalls, 1)
  const rawStored = cache.peekEntry(caches.QUERY_MAPPINGS, 'ani-40401')
  assert.deepEqual(rawStored, { _notFound: true }, 'stored cache entry is {_notFound:true}')
  const miss2 = await getAniMappings({ id: 40401 })
  assert.equal(miss2, null)
  assert.equal(aniZipCalls, 1, 'cached 404 served with 0 fetches')
})

await ok('503 on expired _notFound falls back immediately (0 retries), strips _notFound, and sets cooldown', async () => {
  // Expire ani-40401 so next call hits network with hasStored = true.
  await cache.cacheEntry(caches.QUERY_MAPPINGS, 'ani-40401', { mappings: true }, { _notFound: true }, Date.now() - 1000)
  aniZipCalls = 0
  mode = '503'
  const fallback = await getAniMappings({ id: 40401 })
  assert.equal(fallback, null, '503 fallback stripped _notFound instead of leaking {_notFound:true}')
  assert.equal(aniZipCalls, 1, 'hasStored skipped retry ladder and fell back after 1 attempt')

  // Next call during 5-min cooldown makes 0 requests.
  const duringCooldown = await getAniMappings({ id: 40401 })
  assert.equal(duringCooldown, null)
  assert.equal(aniZipCalls, 1, 'cooldown prevented repeat 503 request')
})

await ok('429 on expired cached entry sets global hold and falls back immediately to stale data', async () => {
  await cache.cacheEntry(caches.QUERY_MAPPINGS, 'ani-1001', { mappings: true }, { episodes: { 1: { title: { en: 'Stale Ep 1' } } } }, Date.now() - 1000)
  aniZipCalls = 0
  mode = '429'
  const stale = await getAniMappings({ id: 1001 })
  assert.equal(stale?.episodes?.[1]?.title?.en, 'Stale Ep 1', '429 fell back to stale cached mappings')
  assert.equal(aniZipCalls, 1, 'hasStored fell back immediately after 1 attempt')

  // Another show with stored stale copy skips network entirely while aniRateLimitPromise is active.
  await cache.cacheEntry(caches.QUERY_MAPPINGS, 'ani-1002', { mappings: true }, { episodes: { 1: { title: { en: 'Show 2 Stale' } } } }, Date.now() - 1000)
  const show2 = await getAniMappings({ id: 1002 })
  assert.equal(show2?.episodes?.[1]?.title?.en, 'Show 2 Stale')
  assert.equal(aniZipCalls, 1, 'active 429 hold served stale copy for another show with 0 fetches')
})

await ok('anilist_id 404 followed by mal_id timeout does NOT cache _notFound (R125)', async () => {
  // Wait for 1s 429 hold from previous check to clear so fetch actually runs.
  await new Promise((r) => setTimeout(r, 2200))
  aniZipCalls = 0
  mode = '404-then-mal-throw'
  // Use a fresh ID with no stale copy; mal_id throws TimeoutError on each attempt.
  // Verify the thrown error is NOT swallowed by the earlier 404 status and nothing is stored as _notFound.
  const res = await getAniMappings({ id: 40402, idMal: 50402 })
  assert.equal(res, undefined, 'failed lookup returned undefined, not cached _notFound')
  assert.equal(cache.peekEntry(caches.QUERY_MAPPINGS, 'ani-40402'), null, 'mal_id timeout did NOT poison cache with _notFound')
  assert.ok(aniZipCalls >= 2, 'attempted both anilist_id and mal_id before failing')
})

clearTimeout(watchdog)
console.log(`anizip-mappings selftest: ok (${passed} checks)`)
process.exit(0)
