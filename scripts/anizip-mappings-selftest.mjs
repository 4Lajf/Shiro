/**
 * Selftest for real, unstubbed `getAniMappings` in `common/modules/anime/anime.js`:
 *   1. 200 response caches and serves repeat calls with 0 HTTP requests
 *   2. 404 with real api.ani.zip JSON string body ("Not Found") stores `{ _notFound: true }`, returns `null` to callers,
 *      and serves repeat calls with 0 HTTP requests
 *   3. 503 on expired cache (`hasStored: true`) falls back immediately without stalling on retry ladder, strips `_notFound`,
 *      and sets 5-minute cooldown so subsequent calls make 0 HTTP requests
 *   4. 429 with Retry-After sets global hold and falls back immediately when a stored copy exists
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/anizip-mappings-selftest.mjs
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
  '@/modals/torrent/TorrentModal.svelte': stub('export function playAnime (media, episode, force) { globalThis.__played = [episode, force] }'),
  '/common/modules/sections.js': stub(`import { writable } from 'simple-store-svelte'
export const search = writable({}); export const key = writable({}); export default {}`),
  '/common/modules/anime/animeschedule.js': stub('export const animeSchedule = {}; export const feedOrNull = async () => null'),
  '/common/modules/anime/animeresolver.js': stub('export default {}'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { title: (m) => m?.title?.romaji || "" }'),
  '/common/modules/providers/helper.js': stub(`export default {
  isAuthorized: () => true, isAniAuth: () => true, queuesOffline: () => false, syncLinkedProfiles: async () => {},
  changeBasis: async (media, status, { ask = false } = {}) => {
    const from = (entry) => ({ entry, status: typeof status === 'function' ? status(entry) : status, dates: {} })
    const held = media.mediaListEntry || null
    if (held && !ask) return { known: true, ...from(held) }
    return globalThis.__account ? { known: true, ...from(globalThis.__account.entry) } : { known: false, ...from(held) }
  },
  entry: async (media, variables) => { globalThis.__listSave = variables; return { data: { SaveMediaListEntry: variables } } }
}`),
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

await ok('a rewatch marked watched to its end counts as one more, as when it is played; no status change sends a rating', async () => {
  const { setStatus } = await import('../common/modules/anime/anime.js')
  const sent = async (status, entry) => { await setStatus(status, { episode: 12 }, { id: 1, mediaListEntry: entry }); return [globalThis.__listSave.repeat, globalThis.__listSave.score] }
  assert.deepEqual(await sent('COMPLETED', { status: 'REPEATING', progress: 10, repeat: 2, scoreRaw: 70 }), [3, undefined])
  assert.deepEqual(await sent('COMPLETED', { status: 'CURRENT', progress: 10, repeat: 2, scoreRaw: 70 }), [undefined, undefined], 'a count that does not change is not sent: the app\'s copy can be older')
  assert.deepEqual(await sent('REPEATING', { status: 'REPEATING', progress: 10, repeat: 2 }), [undefined, undefined])
  globalThis.__account = { known: true, entry: { status: 'REPEATING', progress: 11, repeat: 4 } }
  assert.deepEqual(await sent('COMPLETED', { status: 'REPEATING', progress: 10, repeat: 2 }), [5, undefined], 'counted on from the account\'s number')
  // A status that follows from the entry goes by the account's: a rewatch the app does not know of stays one. Not read, nothing is made up.
  const upTo = (entry) => entry?.status === 'REPEATING' ? 'REPEATING' : 'CURRENT'
  await setStatus(upTo, { episode: 4 }, { id: 1 })
  assert.equal(globalThis.__listSave.status, 'REPEATING')
  globalThis.__account = globalThis.__listSave = null
  assert.ok((await setStatus(upTo, { episode: 4 }, { id: 1 })).errors.length)
  assert.equal(globalThis.__listSave, null)
})

await ok('"Rewatch Now" starts a rewatch over only when the account has the show as completed', async () => {
  const { playMedia } = await import('../common/modules/anime/anime.js')
  const { mediaCache } = await import('../common/modules/cache.js')
  mode = 'ok'
  const show = { id: 81, idMal: 82, status: 'FINISHED', episodes: 12, title: {}, mediaListEntry: { status: 'COMPLETED', progress: 12, score: 9 } }
  const rewatch = async (account) => {
    mediaCache.update((medias) => ({ ...medias, 81: show }))
    globalThis.__account = account
    globalThis.__listSave = null
    await playMedia(show)
    return [globalThis.__listSave?.status, globalThis.__listSave?.episode, globalThis.__played[0]]
  }
  assert.deepEqual(await rewatch({ known: true, entry: { status: 'COMPLETED', progress: 12 } }), ['REPEATING', 0, 1])
  assert.deepEqual(await rewatch({ known: true, entry: { status: 'REPEATING', progress: 5 } }), [undefined, undefined, 6], 'under way on another device: it goes on there')
  assert.deepEqual([mediaCache.value[81].mediaListEntry.status, mediaCache.value[81].mediaListEntry.score], ['REPEATING', 9], 'and the app knows it now')
  assert.deepEqual(await rewatch(null), [undefined, undefined, 1], 'not read: the episode plays and the list is left alone')
  globalThis.__account = null
})

await ok('a show named without an episode goes on with its next one, and its list is not changed', async () => {
  const { handlePlay } = await import('../common/modules/anime/anime.js')
  const { mediaCache } = await import('../common/modules/cache.js')
  mode = 'ok'
  const played = async (entry, episode, torrentOnly, more = {}) => {
    mediaCache.value = { ...mediaCache.value, 7001: { id: 7001, title: {}, status: 'FINISHED', episodes: 12, mediaListEntry: entry, ...more } }
    globalThis.__played = globalThis.__listSave = null
    await handlePlay('7001', episode, torrentOnly)
    assert.equal(globalThis.__listSave, null, 'nothing was written to the list')
    return globalThis.__played
  }
  assert.deepEqual(await played({ status: 'PLANNING', progress: 0 }), [1, false])
  assert.deepEqual(await played(null), [1, false])
  assert.deepEqual(await played({ status: 'CURRENT', progress: 4 }), [5, false])
  assert.deepEqual(await played({ status: 'COMPLETED', progress: 12 }), [1, false], 'not episode 13 of 12')
  // The next episode aired since the show was read; data of weeks ago, or an airing show without a count, says nothing of how many are out.
  const ago = (days) => Math.floor(Date.now() / 1000) - days * 86400
  const airing = (entry, more) => played({ status: 'CURRENT', ...entry }, undefined, false, { status: 'RELEASING', episodes: null, ...more })
  assert.deepEqual(await airing({ progress: 5 }, { nextAiringEpisode: { episode: 6, airingAt: ago(1) } }), [6, false])
  assert.deepEqual(await airing({ progress: 5 }, { nextAiringEpisode: { episode: 6, airingAt: ago(-1) } }), [5, false], 'not out yet')
  assert.deepEqual(await airing({ progress: 8 }, { nextAiringEpisode: { episode: 6, airingAt: ago(40) } }), [9, false])
  assert.deepEqual(await airing({ progress: 5 }, {}), [6, false])
  const prologue = { streamingEpisodes: [{ title: 'Episode 0 - Eve' }, { title: 'Episode 1 - Day' }] }
  assert.deepEqual(await played({ status: 'PLANNING', progress: 0 }, undefined, false, prologue), [0, false], 'a real episode 0 is the first')
  assert.equal(await played({ status: 'PLANNING', progress: 0 }, undefined, false, { status: 'NOT_YET_RELEASED' }), null)
  // An episode that is named is that episode.
  assert.deepEqual(await played({ status: 'CURRENT', progress: 4 }, 0), [0, false])
  assert.deepEqual(await played({ status: 'COMPLETED', progress: 12 }, 9, true), [9, true])
})

await ok('an air time in the hour that comes twice in autumn keeps its place', async () => {
  const { roundAiringDate } = await import('../common/modules/anime/anime.js')
  const zone = process.env.TZ
  process.env.TZ = 'Europe/Warsaw'
  const second = Date.UTC(2026, 9, 25, 1, 29, 50) // 02:29:50, winter time
  assert.equal(new Date(second).getHours(), 2)
  assert.equal(roundAiringDate(new Date(second)).getTime(), Date.UTC(2026, 9, 25, 1, 30))
  if (zone == null) delete process.env.TZ
  else process.env.TZ = zone
})

clearTimeout(watchdog)
console.log(`anizip-mappings selftest: ok (${passed} checks)`)
process.exit(0)
