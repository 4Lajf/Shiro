/**
 * Selftest for Stage 1 network resource & API calling optimizations:
 *   1. TVmaze titles persist through cache.cacheEntry ({ mappings: true }) so repeat opens make 0 requests
 *   2. MALDubs reuses non-expired cache when online & coalesces concurrent fetches
 *   3. showVideoExtras respects empty [] from native common.animeThemes bridge (no duplicate renderer GraphQL fetch)
 *   4. AniList client: getNotifications requests RELATED_MEDIA_ADDITION only; searchAllIDS canonicalizes/coalesces;
 *      alSearchCompound coalesces; getUserLists stops immediately on 401/403 instead of 3x retries;
 *      requestMediaID briefly negative-caches absent IDs (5 min)
 *   5. MAL client: getUserLists coalesces concurrent requests; Retry-After parses numerically; invalid_token caps at 1 retry
 *   6. Local index server: 429 cooldown + incremental discovery avoids rescanning 48h on every 3-min sweep
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/network-audit-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { register } from 'node:module'

const unhandledRejections = []
process.on('unhandledRejection', (err) => unhandledRejections.push(err))
async function waitUntil (pred, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs
  while (!pred() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 15))
}

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/networking.js': stub(`import { writable } from 'simple-store-svelte'
export const status = writable('online')
export async function printError (...args) { globalThis.__printErrorCalls = (globalThis.__printErrorCalls || 0) + 1 }
export async function isOffline () { return status.value === 'offline' }
export async function isAnilistDown () { return status.value === 'offline_anilist' }
export function isCertificateError () { return false }`),
  '/common/modules/navigation.js': stub(`import { writable } from 'simple-store-svelte'
export const page = writable('home'); export const modal = { open () {} }`),
  '/common/modules/anime/anime.js': stub(`export async function isSubbedProgress () { return true }
export async function hasZeroEpisode () { return false }
export async function getAniMappings () { return null }
export function getMediaMaxEp (m) { return m?.episodes || 0 }
export function nextAiring () { return null }`),
  '/common/modules/notification/manager.js': stub('export function queueNotification () {}; export function readNotification () {}'),
  '/common/modules/bridge.js': stub(`export const COMMON = new Proxy({
  animeThemes: (...args) => globalThis.__mockAnimeThemes?.(...args),
  malTrailers: async () => [],
  malEpisodes: async () => null
}, { get: (t, k) => (k in t ? t[k] : () => {}) })
export const TORRENT = { clear: () => {} }
export const ELECTRON = {}
export const IPC = { on: () => {}, emit: () => {} }
export const ANDROID = {}
export const SUPPORTS = { isAndroid: false }`)
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const here = ${JSON.stringify(import.meta.url)}
export async function resolve (specifier, context, next) {
  const resolved = await next(specifier, context.parentURL?.startsWith('data:') ? { ...context, parentURL: here } : context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

let tvmazeCalls = 0
let malDubsCalls = 0
let animeThemesDirectCalls = 0
let anilistRequests = []
let anilistMode = 'ok'
let malListCalls = 0
let malTokenInvalidCalls = 0
let malRetryAfterCalls = 0
let malRetryAfterMode = false
let aniSkipCalls = 0
let aniSkipMode = '404'
let jikanCalls = 0
let jikanMode = 'ok'
let jikan429Once = false

const show = (id, title) => ({
  id,
  idMal: id + 1000,
  type: 'ANIME',
  format: 'TV',
  status: 'FINISHED',
  episodes: 12,
  isAdult: false,
  genres: ['Action'],
  title: { romaji: title, english: title, native: title, userPreferred: title },
  synonyms: [],
  coverImage: { extraLarge: 'c.jpg', medium: 'm.jpg' }
})

globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input)
  const parsed = new URL(url)
  if (parsed.host === 'api.tvmaze.com') {
    tvmazeCalls++
    if (parsed.pathname.startsWith('/lookup/shows')) {
      const tvdb = parsed.searchParams.get('thetvdb')
      if (tvdb === '999999') return new Response('', { status: 404 })
      return new Response(JSON.stringify({ id: 4242 }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (parsed.pathname === '/shows/4242/episodes') {
      return new Response(JSON.stringify([{ season: 1, number: 1, name: 'Pilot Title', airdate: '2026-01-01' }]), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('', { status: 404 })
  }
  if (parsed.host === 'raw.githubusercontent.com' && parsed.pathname.includes('dubInfo.json')) {
    malDubsCalls++
    await new Promise((r) => setTimeout(r, 20))
    return new Response(JSON.stringify({ dubbed: [52991], incomplete: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (parsed.host === 'graphql.animethemes.moe') {
    animeThemesDirectCalls++
    return new Response(JSON.stringify({ data: { findAnimeByExternalSite: [] } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (parsed.host === 'graphql.anilist.co') {
    const body = JSON.parse(String(init.body || '{}'))
    anilistRequests.push(body)
    if (anilistMode === '401') {
      return new Response(JSON.stringify({ data: null, errors: [{ message: 'Invalid token', status: 401 }] }), { status: 401, headers: { 'content-type': 'application/json' } })
    }
    if (anilistMode === '502') {
      return new Response('Bad Gateway', { status: 502 })
    }
    if (anilistMode === '502-once') {
      anilistMode = 'ok'
      return new Response('Bad Gateway', { status: 502 })
    }
    if (body.query.includes('SaveMediaListEntry(')) {
      return new Response(JSON.stringify({ data: { SaveMediaListEntry: { id: 1, status: 'CURRENT', progress: 3 } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (body.query.includes('MediaListCollection(')) {
      return new Response(JSON.stringify({ data: { MediaListCollection: { lists: [{ status: 'CURRENT', entries: [{ media: show(301, 'Saved Show') }] }] } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (body.query.includes('notifications(')) {
      return new Response(JSON.stringify({ data: { Page: { notifications: [] } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (body.query.includes('v0:Page')) {
      await new Promise((r) => setTimeout(r, 20))
      return new Response(JSON.stringify({ data: { v0: { media: [show(101, 'Frieren')] } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (body.query.includes('airingSchedules(mediaId:')) {
      await new Promise((r) => setTimeout(r, 20))
      if (anilistMode === 'airtimes-fail') {
        return new Response(JSON.stringify({ data: null, errors: [{ message: 'Temporary error' }] }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        data: {
          Page: {
            pageInfo: { hasNextPage: false },
            airingSchedules: [{ episode: 1, airingAt: 1700000000 }]
          }
        }
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (body.query.includes('Media(id:')) {
      if (anilistMode === 'single-fail') {
        return new Response('Bad Gateway', { status: 502 })
      }
      return new Response(JSON.stringify({ data: { Media: show(body.variables?.id || 1, 'Full Show') } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (Array.isArray(body.variables?.id)) {
      await new Promise((r) => setTimeout(r, 15))
      const found = body.variables.id.filter((id) => id !== 888888).map((id) => show(id, `Show ${id}`))
      return new Response(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, media: found } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (parsed.host === 'api.myanimelist.net') {
    if (malRetryAfterMode) {
      malRetryAfterCalls++
      if (malRetryAfterCalls === 1) {
        return new Response(JSON.stringify({ error: 'too_many_requests' }), { status: 429, headers: { 'retry-after': '1' } })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (parsed.pathname.includes('users/@me/animelist')) {
      malListCalls++
      await new Promise((r) => setTimeout(r, 25))
      return new Response(JSON.stringify({ data: [{ node: { id: 52991, title: 'Frieren', my_list_status: { status: 'watching', num_episodes_watched: 1 } } }] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (parsed.pathname.includes('invalid-loop-test')) {
      malTokenInvalidCalls++
      return new Response(JSON.stringify({ error: 'invalid_token' }), { status: 401, headers: { 'content-type': 'application/json' } })
    }
  }
  if (parsed.host === 'api.aniskip.com') {
    aniSkipCalls++
    await new Promise((r) => setTimeout(r, 15))
    if (aniSkipMode === '404') return new Response('{}', { status: 404 })
    if (aniSkipMode === '500') return new Response('err', { status: 500 })
    if (aniSkipMode === 'partial-rough-503') {
      if (parsed.searchParams.get('episodeLength') === '0') return new Response('err', { status: 503 })
      return new Response(JSON.stringify({
        found: true,
        results: [{ skipType: 'op', interval: { startTime: 10, endTime: 100 }, episodeLength: 1440 }]
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({
      found: true,
      results: [
        { skipType: 'op', interval: { startTime: 10, endTime: 100 }, episodeLength: 1440 },
        { skipType: 'ed', interval: { startTime: 1300, endTime: 1390 }, episodeLength: 1440 },
        { skipType: 'recap', interval: { startTime: 0, endTime: 10 }, episodeLength: 1440 }
      ]
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (parsed.host === 'api.tenrai.org' || parsed.host === 'api.jikan.moe') {
    jikanCalls++
    if (jikanMode === '502') return new Response('Bad Gateway', { status: 502 })
    if (jikanMode === '429') {
      if (!jikan429Once) {
        jikan429Once = true
        return new Response('{}', { status: 429, headers: { 'retry-after': '1' } })
      }
      return new Response(JSON.stringify({ data: [{ mal_id: 2, title: 'Ep After 429' }], pagination: { has_next_page: false } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ data: [{ mal_id: 1, title: 'Ep 1' }], pagination: { has_next_page: false } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response('{}', { status: 404 })
}

await import('fake-indexeddb/auto')
const { cache, caches } = await import('../common/modules/cache.js')
await cache.isReady
const watchdog = setTimeout(() => { console.error('network-audit selftest: hung'); process.exit(3) }, 90_000)

let passed = 0
async function ok (name, fn) { await fn(); passed++; console.log(`  ok ${name}`) }

console.log('Network audit selftest')

await ok('TVmaze titles persist to cache via { mappings: true } and reuse cached entry on repeat calls', async () => {
  const { loadTvmazeEpisodeTitles } = await import('../common/modules/anime/tvmazeTitles.js')
  const anizip = { mappings: { thetvdb_id: 12345 }, episodes: { 1: { seasonNumber: 1, episodeNumber: 1, airDate: '2026-01-01' } } }
  const first = await loadTvmazeEpisodeTitles(5001, anizip, { waitMs: 10_000 })
  assert.deepEqual(first, { 1: 'Pilot Title' })
  assert.equal(tvmazeCalls, 2)
  const stored = cache.peekEntry(caches.QUERY_EPISODES, 'tvmaze:5001')
  assert.equal(stored?.show, 4242, 'TVmaze show id persisted to cache')
  assert.deepEqual(stored?.titles, { 1: 'Pilot Title' })
  const second = await loadTvmazeEpisodeTitles(5001, anizip, { waitMs: 10_000 })
  assert.deepEqual(second, { 1: 'Pilot Title' })
  assert.equal(tvmazeCalls, 2, 'second call served from cache with 0 TVmaze requests')

  // Unmapped show caches negative entry for 6h so repeat opens don't re-hit TVmaze.
  const unmappedBefore = tvmazeCalls
  const miss1 = await loadTvmazeEpisodeTitles(5002, { mappings: { thetvdb_id: 999999 }, episodes: { 1: { seasonNumber: 1, episodeNumber: 1 } } }, { waitMs: 10_000 })
  assert.deepEqual(miss1, {})
  assert.equal(tvmazeCalls - unmappedBefore, 1)
  const miss2 = await loadTvmazeEpisodeTitles(5002, { mappings: { thetvdb_id: 999999 }, episodes: { 1: { seasonNumber: 1, episodeNumber: 1 } } }, { waitMs: 10_000 })
  assert.deepEqual(miss2, {})
  assert.equal(tvmazeCalls - unmappedBefore, 1, 'unmapped show cached without second lookup')
})

await ok('MALDubs coalesces concurrent calls and reuses non-expired cache when online', async () => {
  const { malDubs } = await import('../common/modules/anime/animedubs.js')
  const [a, b] = await Promise.all([malDubs.getMALDubs(), malDubs.getMALDubs()])
  assert.deepEqual(a.dubbed, [52991])
  assert.deepEqual(b.dubbed, [52991])
  assert.equal(malDubsCalls, 1, 'startup + concurrent getMALDubs coalesced into 1 fetch')
  const c = await malDubs.getMALDubs()
  assert.deepEqual(c.dubbed, [52991])
  assert.equal(malDubsCalls, 1, 'fresh cache served while online with 0 fetches')
})

await ok('MALDubs: a start without the list loads it when the connection is back', async () => {
  const { malDubs } = await import('../common/modules/anime/animedubs.js')
  const { status } = await import('../common/modules/networking.js')
  const before = malDubsCalls
  await cache.deleteEntry(caches.QUERY_RSS, 'MALDubs')
  status.value = 'offline'
  malDubs.dubLists.value = Promise.resolve([])
  status.value = 'online'
  let lists
  await waitUntil(() => { Promise.resolve(malDubs.dubLists.value).then((value) => { lists = value }); return lists?.dubbed }, 2_000)
  assert.deepEqual(lists?.dubbed, [52991])
  assert.equal(malDubsCalls, before + 1)
  status.value = 'offline'
  status.value = 'online'
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(malDubsCalls, before + 1, 'with a list nothing is asked for')
})

await ok('showVideoExtras trusts [] from native bridge and retries on null failure without direct GraphQL fallback (A2)', async () => {
  let bridgeCalls = 0
  let bridgeAnswer = []
  globalThis.window = globalThis.window || {}
  globalThis.window.addEventListener ||= () => {}
  globalThis.window.removeEventListener ||= () => {}
  globalThis.window.common = { animeThemes: async () => { bridgeCalls++; return bridgeAnswer } }
  globalThis.__mockAnimeThemes = globalThis.window.common.animeThemes
  const { showVideoExtras, retryVideoExtras } = await import('../common/modules/anime/showVideoExtras.js')
  const base = { trailer: { id: 'abcdefghijk', site: 'youtube' }, externalLinks: [{ site: 'Crunchyroll', type: 'STREAMING', url: 'https://example.test' }], relations: { edges: [] } }
  // Clean empty [] is trusted and NOT re-asked on reopen.
  showVideoExtras({ id: 7771, idMal: 7772, ...base })
  await waitUntil(() => bridgeCalls >= 1)
  await new Promise((r) => setTimeout(r, 30))
  showVideoExtras({ id: 7771, idMal: 7772, ...base })
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(bridgeCalls, 1, 'clean empty [] asked once and not repeated')
  assert.equal(animeThemesDirectCalls, 0, 'did not fall through to direct GraphQL fetch when bridge returned []')

  // Failure/cooldown (null) does NOT fall through to direct GraphQL and DOES retry on reopen.
  bridgeCalls = 0
  bridgeAnswer = null
  const failing = showVideoExtras({ id: 7773, idMal: 7774, ...base })
  await waitUntil(() => bridgeCalls >= 1)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(bridgeCalls, 1)
  assert.equal(animeThemesDirectCalls, 0, 'null from native bridge did not fall through to renderer GraphQL')
  assert.equal(failing.value.failedThemes, true, 'no answer is not "no openings or endings"')
  bridgeAnswer = [{ tag: 'OP 1', videoUrl: 'https://v.animethemes.moe/Test-OP1.webm' }]
  const store = showVideoExtras({ id: 7773, idMal: 7774, ...base })
  await waitUntil(() => store.value.animeThemes.length === 1)
  assert.equal(bridgeCalls, 2, 'reopening after null failure retried native bridge')
  assert.equal(store.value.animeThemes.length, 1, 'retried themes populated store')
  await waitUntil(() => !store.value.loadingThemes)
  assert.equal(store.value.failedThemes, false, 'answered: no longer failed')

  // askedFull resets on fallback/failure with a 60s cooldown so outages don't spin reactive calls, then retries cleanly (R125).
  const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
  const origSingle = anilistClient.searchIDSingle.bind(anilistClient)
  const realNow = Date.now
  let fullCalls = 0
  anilistClient.searchIDSingle = async () => {
    fullCalls++
    if (fullCalls === 1) return { data: { Media: show(7775, 'Stale') }, fromFallback: true }
    return { data: { Media: { ...show(7775, 'Full'), trailer: { id: 'xyz12345678', site: 'youtube' } } } }
  }
  try {
    const leanShow = { id: 7775, idMal: 7776, relations: { edges: [] } }
    const sFull = showVideoExtras(leanShow)
    await waitUntil(() => fullCalls >= 1)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(fullCalls, 1)
    assert.equal(sFull.value.full, null, 'fallback did not populate full or lock askedFull')
    // Immediate reactive re-call during 60s cooldown makes 0 requests.
    showVideoExtras(leanShow)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(fullCalls, 1, '60s cooldown prevented immediate outage spin')
    assert.equal(sFull.value.failedVideos, true, 'AniList did not answer: not "no trailers"')
    // After 60s cooldown, reopening retries and succeeds.
    Date.now = () => realNow() + 65_000
    showVideoExtras(leanShow)
    await waitUntil(() => sFull.value.full?.trailer?.id === 'xyz12345678')
    assert.equal(fullCalls, 2, 'reopening after cooldown retried searchIDSingle')
    assert.equal(sFull.value.full?.trailer?.id, 'xyz12345678')
    await waitUntil(() => !sFull.value.failedVideos)
    // "Try again" asks at once, cooldown or not.
    fullCalls = 0
    const other = { id: 7779, idMal: 7780, relations: { edges: [] } }
    const sOther = showVideoExtras(other)
    await waitUntil(() => sOther.value.failedVideos)
    retryVideoExtras(other)
    await waitUntil(() => sOther.value.full && !sOther.value.failedVideos)
    assert.equal(fullCalls, 2, 'Try again did not wait out the cooldown')
  } finally {
    Date.now = realNow
    anilistClient.searchIDSingle = origSingle
  }
})

await ok('AniList getNotifications queries RELATED_MEDIA_ADDITION only; searchAllIDS & alSearchCompound coalesce; getUserLists stops on 401; requestMediaID negative-caches misses', async () => {
  const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
  anilistRequests = []
  await anilistClient.getNotifications()
  assert.equal(anilistRequests.length, 1)
  assert.match(anilistRequests[0].query, /type_in:\[RELATED_MEDIA_ADDITION\]/)
  assert.doesNotMatch(anilistRequests[0].query, /AiringNotification/)

  // searchAllIDS: concurrent calls with [202, 201] and [201, 202] coalesce to 1 request.
  anilistRequests = []
  const [s1, s2] = await Promise.all([
    anilistClient.searchAllIDS({ id: [202, 201] }),
    anilistClient.searchAllIDS({ id: [201, 202] })
  ])
  assert.equal(s1?.data?.Page?.media?.length, 2)
  assert.equal(s2?.data?.Page?.media?.length, 2)
  assert.equal(anilistRequests.length, 1, 'canonicalized + coalesced searchAllIDS sent 1 request')

  // alSearchCompound: concurrent identical calls coalesce into 1 compound query + 1 searchIDS.
  anilistRequests = []
  const titles = [{ key: 'Frieren', title: 'Frieren', isAdult: false }]
  const [c1, c2] = await Promise.all([
    anilistClient.alSearchCompound(titles),
    anilistClient.alSearchCompound(titles)
  ])
  assert.equal(c1.length, 1)
  assert.equal(c2.length, 1)
  assert.equal(anilistRequests.filter((r) => r.query.includes('v0:Page')).length, 1, 'compound search coalesced')

  // searchIDS canonicalizes shuffled id arrays so Sequels homeRow and Search share cache keys (Stage 3 A4).
  anilistRequests = []
  await anilistClient.searchIDS({ id: [302, 301], sort: 'POPULARITY_DESC', page: 1, perPage: 50 })
  await anilistClient.searchIDS({ id: [301, 302], sort: 'POPULARITY_DESC', page: 1, perPage: 50 })
  assert.equal(anilistRequests.length, 1, 'shuffled id array hit canonical searchIDS cache key')

  // alSearchCompound rejection clears in-flight entry with zero unhandled rejections (Stage 3 A3).
  const savedAlRequest = anilistClient.alRequest.bind(anilistClient)
  anilistClient.alRequest = async () => { throw new Error('offline test') }
  let compoundThrew = false
  try {
    await anilistClient.alSearchCompound([{ key: 'RejectTest', title: 'RejectTest', isAdult: false }])
  } catch {
    compoundThrew = true
  } finally {
    anilistClient.alRequest = savedAlRequest
  }
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(compoundThrew, true, 'alSearchCompound propagated rejection')
  assert.equal(unhandledRejections.length, 0, 'detached finally produced zero unhandled rejections')

  // getUserLists stops immediately on 401 instead of 3x retry loop.
  anilistRequests = []
  anilistMode = '401'
  const listRes = await anilistClient.getUserLists({ userID: 99999 }, false, true)
  assert.ok(listRes?.errors?.length)
  assert.equal(anilistRequests.length, 1, 'getUserLists did not loop 3x on 401')
  anilistMode = 'ok'

  // getUserLists falls back to expired cached list on HTTP 502 with fromStale: true (A1 + Stage 3 A7).
  anilistMode = 'ok'
  const primed = await anilistClient.getUserLists({ userID: 77777 }, false, true)
  assert.equal(primed?.data?.MediaListCollection?.lists?.[0]?.entries?.[0]?.media?.id, 301)
  assert.equal(primed?.fromStale, undefined)
  anilistMode = '502'
  const origAlRequest = anilistClient.alRequest.bind(anilistClient)
  anilistClient.alRequest = async () => { throw Object.assign(new Error('HTTP 502'), { status: 502 }) }
  try {
    const fallback502 = await anilistClient.getUserLists({ userID: 77777 }, false, true)
    assert.equal(fallback502?.data?.MediaListCollection?.lists?.[0]?.entries?.[0]?.media?.id, 301, 'getUserLists falls back to expired saved list when alRequest rejects with 502')
    assert.equal(fallback502?.fromStale, true, 'stale fallback is tagged with fromStale: true')
  } finally {
    anilistClient.alRequest = origAlRequest
    anilistMode = 'ok'
  }

  // ToggleFavourite on 502 is NOT auto-retried, rolls back isFavourite, fires printError once, and leaves 0 unhandled rejections (R3 M1+M2).
  const favShow = show(701, 'Fav Show')
  favShow.isFavourite = false
  cache.updateMedia([favShow])
  anilistRequests = []
  anilistMode = '502'
  globalThis.__printErrorCalls = 0
  anilistClient.favourite({ id: 701, isFavourite: true })
  await waitUntil(() => anilistRequests.length >= 1 && globalThis.__printErrorCalls >= 1 && cache.getMedia(701)?.isFavourite === false)
  anilistMode = 'ok'
  assert.equal(anilistRequests.length, 1, 'ToggleFavourite was not auto-retried on 502')
  assert.equal(globalThis.__printErrorCalls, 1, 'printError fired once for failed ToggleFavourite, not per retry')
  assert.equal(cache.getMedia(701)?.isFavourite, false, 'failed ToggleFavourite rolled back local isFavourite')

  // SaveMediaListEntry (idempotent) STILL retries transient 502 and succeeds on retry 1 without spamming printError (R3 M1).
  anilistRequests = []
  anilistMode = '502-once'
  globalThis.__printErrorCalls = 0
  const savedEntry = await anilistClient.entry({ id: 701, status: 'CURRENT', episode: 3, token: 'tok' })
  assert.equal(savedEntry?.data?.SaveMediaListEntry?.progress, 3, 'SaveMediaListEntry retried 502 and succeeded')
  assert.equal(anilistRequests.length, 2, 'SaveMediaListEntry ran initial 502 + 1 retry')
  assert.equal(globalThis.__printErrorCalls, 0, 'recovered 502 did not spam printError')

  // Persistent 502 on entry() resolves to error payload instead of throwing unhandled rejection.
  const savedAlReqForEntry = anilistClient.alRequest.bind(anilistClient)
  anilistClient.alRequest = async () => { throw Object.assign(new Error('HTTP 502'), { status: 502 }) }
  try {
    const failedEntry = await anilistClient.entry({ id: 701, status: 'CURRENT', episode: 4, token: 'tok' })
    assert.equal(failedEntry?.data, null)
    assert.ok(failedEntry?.errors?.length, 'entry() returned error payload instead of rejecting')
  } finally {
    anilistClient.alRequest = savedAlReqForEntry
  }

  // requestMediaID briefly negative-caches absent ID 888888.
  anilistRequests = []
  const missFirst = await anilistClient.requestMediaID(888888)
  assert.equal(missFirst, null)
  const afterFirst = anilistRequests.length
  assert.ok(afterFirst >= 1)
  const missSecond = await anilistClient.requestMediaID(888888)
  assert.equal(missSecond, null)
  assert.equal(anilistRequests.length, afterFirst, 'absent ID served from 5-min negative cache with 0 requests')
})

await ok('MAL client coalesces concurrent getUserLists and caps invalid_token retry to 1', async () => {
  const { malClient } = await import('../common/modules/providers/myanimelist/myanimelist.js')
  malClient.userID = { token: 'tok', refresh: 'ref', refresh_in: Math.floor(Date.now() / 1000) + 3600, viewer: { data: { Viewer: { id: 1 } } } }
  malListCalls = 0
  const [m1, m2] = await Promise.all([
    malClient.getUserLists({ sort: 'list_updated_at' }),
    malClient.getUserLists({ sort: 'list_updated_at' })
  ])
  assert.equal(m1?.data?.MediaList?.length, 1)
  assert.equal(m2?.data?.MediaList?.length, 1)
  assert.equal(malListCalls, 1, 'concurrent MAL getUserLists coalesced into 1 HTTP request')

  // invalid_token recursive retry caps at 1 and 2 concurrent invalid_token requests never deadlock limiter (maxConcurrent: 2) (B1).
  malTokenInvalidCalls = 0
  const origRefresh = malClient.refreshToken.bind(malClient)
  malClient.refreshToken = async () => ({ access_token: 'still-bad' })
  try {
    await Promise.all([
      malClient.malRequest({ type: 'GET', path: 'invalid-loop-test-1' }),
      malClient.malRequest({ type: 'GET', path: 'invalid-loop-test-2' })
    ])
  } finally {
    malClient.refreshToken = origRefresh
  }
  assert.equal(malTokenInvalidCalls, 4, '2 concurrent invalid_token requests each ran initial + 1 retry without deadlocking limiter')
  // Retry-After on 429 parses numerically ((1+1)*1000 = 2000ms, NOT ("1"+1)*1000 = 11000ms) and sets rateLimitPromise without spamming printError.
  malRetryAfterCalls = 0
  malRetryAfterMode = true
  globalThis.__printErrorCalls = 0
  let sawMalHold = false
  const watchMalHold = setInterval(() => { if (malClient.rateLimitPromise) sawMalHold = true }, 50)
  try {
    const r429 = await malClient.malRequest({ type: 'GET', path: 'retry-after-numeric-test' })
    assert.equal(r429?.ok, true, '429 retried and succeeded')
    assert.equal(malRetryAfterCalls, 2, 'made initial 429 + 1 retry')
    assert.equal(sawMalHold, true, '429 set shared malClient.rateLimitPromise')
    assert.equal(globalThis.__printErrorCalls, 0, 'transient 429 that succeeded on retry did not spam printError')
  } finally {
    clearInterval(watchMalHold)
    malRetryAfterMode = false
  }
})

await ok('MyAnimeList out of reach: the list read last is shown with the changes still waiting on it, and never taken for one just read', async () => {
  const { malClient } = await import('../common/modules/providers/myanimelist/myanimelist.js')
  const { default: Helper } = await import('../common/modules/providers/helper.js')
  const { status } = await import('../common/modules/networking.js')
  const { settings } = await import('@/modules/settings.js') // the one the client reads here
  settings.value = { ...settings.value, offlineSync: true } // as it is by default
  const site = globalThis.fetch
  const account = malClient.userID
  const wasOn = settings.value.offlineSync
  const row = (id, progress, status = 'watching') => ({ node: { id, title: `Show ${id}`, synopsis: 'long', my_list_status: { status, num_episodes_watched: progress, is_rewatching: false, score: 7 } } })
  let list = [row(5001, 4), row(5002, 1), row(5003, 2)]
  globalThis.fetch = async (input, init) => {
    const { host, pathname } = new URL(String(input))
    if (host !== 'api.myanimelist.net') return site(input, init)
    if (status.value === 'offline') return { message: 'failed to fetch: client is offline' } // as networking.js answers
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    return pathname.endsWith('/my_list_status') ? json({ status: 'watching', num_episodes_watched: 2 }) : json({ data: list })
  }
  const as = (id) => { malClient.userID = { token: 'tok', refresh: 'ref', refresh_in: Math.floor(Date.now() / 1000) + 3600, viewer: { data: { Viewer: { id } } } } }
  const read = (sort = 'list_updated_at') => malClient.getUserLists({ sort })
  const shown = async (lists) => Object.fromEntries((await lists).data.MediaList.map(({ node }) => [node.id, node.my_list_status.num_episodes_watched]))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60))
  const auth = [Helper.isMalAuth, Helper.isAuthorized, Helper.isAniAuth]
  try {
    as(41)
    const first = await read()
    assert.equal(first.fromStale, undefined)
    malClient.userLists.value = Promise.resolve(first)
    await malClient.entry({ id: 1, idMal: 5002, episode: 2 }) // taken by the site: on the stored list as well
    await settle()

    status.value = 'offline'
    await malClient.entry({ id: 2, idMal: 5001, status: 'CURRENT', episode: 5 })
    await malClient.entry({ id: 3, idMal: 6001, status: 'CURRENT', episode: 1 })
    await malClient.delete({ id: 4, idMal: 5003 })
    await malClient.entry({ id: 5, idMal: 5002, episode: 9, token: 'linked' }) // another profile's
    Helper.keepWatched({ id: 1, idMal: 5002 }, { id: 1, status: 'CURRENT', episode: 3, watched: { progress: 3 } }, Date.now()) // what playback keeps while the site fails
    const changed = { 5001: 5, 5002: 3, 6001: 1 }
    assert.deepEqual(await shown(malClient.userLists.value), changed, 'shown at once')
    const offline = await read() // as the next start does
    assert.equal(offline.fromStale, true)
    assert.deepEqual(await shown(offline), changed)
    assert.equal(offline.data.MediaList[0].node.id, 5002, 'the last changed first')
    assert.equal((await read('list_score')).data.MediaList[0].node.my_list_status.score, 7)
    as(42)
    assert.equal((await read()).data, undefined, 'another account gets nothing of it')
    as(41)

    // Signed in and not answering: shown at once, and asked for again behind it.
    status.value = 'online_again'
    Object.assign(Helper, { isMalAuth: () => true, isAuthorized: () => true, isAniAuth: () => false })
    malClient.userLists.value = Promise.resolve(offline)
    list = [row(5001, 8)]
    assert.deepEqual(await shown(Helper.userLists()), changed)
    for (let i = 0; i < 100 && (await malClient.userLists.value).fromStale; i++) await settle()
    assert.deepEqual(await shown(malClient.userLists.value), { 5001: 8 })

    // What decides by the list waits for that answer: the site's own once it gives one, the stored one again while it fails.
    for (const fails of [false, true]) {
      Helper.listRecovery(malClient, 'list_updated_at').reset()
      malClient.userLists.value = Promise.resolve(offline)
      if (fails) list = undefined
      const decided = await Helper.userLists({}, { isRead: true })
      assert.deepEqual([!!decided.fromStale, await shown(decided)], fails ? [true, changed] : [false, { 5001: 8 }])
    }
    // Offline nothing is asked and nothing waited for.
    status.value = 'offline'
    Helper.listRecovery(malClient, 'list_updated_at').reset()
    assert.equal((await Helper.userLists({}, { isRead: true })).fromStale, true)
    assert.deepEqual(Helper.listRecovery(malClient, 'list_updated_at').state(), { failures: 0, running: false, waitMs: 0 })
  } finally {
    Object.assign(Helper, { isMalAuth: auth[0], isAuthorized: auth[1], isAniAuth: auth[2] })
    const limits = malClient.mutationQueue.RATE_LIMITS
    malClient.mutationQueue.RATE_LIMITS = { MyAnimeList: { perMinute: 100, delayMs: 0 } }
    await malClient.mutationQueue.flush(null, async () => {}, async () => true) // nothing waits for the tests after this one
    malClient.mutationQueue.RATE_LIMITS = limits
    await malClient.limiter.incrementReservoir(20) // what was asked here: the limiter is not refilled once the tests below change its settings
    status.value = 'online'
    settings.value = { ...settings.value, offlineSync: wasOn }
    malClient.userID = account
    malClient.userLists.value = undefined
    globalThis.fetch = site
  }
})

// A stand-in list site: one entry per show, and what happens to each save in turn ('takes' when nothing is said).
//   'busy': an error answer, nothing saved; 'lost': nothing saved and no answer; 'late': saved, but its answer never comes
const savesOf = async (kind, run) => {
  const account = new Map()
  const saves = []
  const plan = []
  let clock = 0
  const tick = () => (clock = Math.max(clock + 1, Math.floor(Date.now() / 1_000))) // as the sites: the time of the change
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const take = (id, change) => { account.set(id, { id: id * 10, score: 0, scoreRaw: 0, repeat: 0, ...account.get(id), ...change, updatedAt: tick() }) }
  const answer = (id, change) => {
    saves.push([id, change])
    const how = plan.shift() || 'takes'
    if (typeof how === 'function') how()
    if (how === 'busy') return json({ error: 'busy', message: '' }, 500)
    if (how !== 'lost') take(id, change)
    if (how !== 'takes') throw new DOMException('The operation timed out.', 'TimeoutError')
    return account.get(id)
  }
  const held = globalThis.fetch
  globalThis.fetch = globalThis.window.fetch = async (url, init = {}) => {
    if (kind === 'AniList') {
      const { query, variables } = JSON.parse(init.body)
      if (query.includes('SaveMediaListEntry')) {
        const { id, status, episode, score } = variables
        const said = answer(id, { ...(status ? { status } : {}), ...(episode != null ? { progress: episode } : {}), ...(score != null ? { scoreRaw: score } : {}) })
        return said instanceof Response ? said : json({ data: { SaveMediaListEntry: said } })
      }
      if (query.includes('mediaList(')) return json({ data: { Page: { mediaList: [account.get(variables.id)].filter(Boolean) } } })
      return json({ data: { Page: { pageInfo: { hasNextPage: false }, media: [variables.id].flat().map((id) => ({ id })) } } })
    }
    const id = Number(/anime\/(\d+)/.exec(String(url))?.[1])
    const shown = () => { const { updatedAt, progress, ...entry } = account.get(id); return { ...entry, num_episodes_watched: progress || 0, updated_at: new Date(updatedAt * 1000).toISOString() } }
    if (init.method === 'PUT') {
      const body = Object.fromEntries(init.body)
      const said = answer(id, { ...(body.status ? { status: body.status } : {}), ...(body.num_watched_episodes ? { progress: Number(body.num_watched_episodes) } : {}), ...(body.score ? { score: Number(body.score) } : {}) })
      return said instanceof Response ? said : json(shown())
    }
    return json({ id, ...(account.has(id) ? { my_list_status: shown() } : {}) })
  }
  try { await run({ account, saves, plan, take }) } finally { globalThis.fetch = globalThis.window.fetch = held }
}
for (const [kind, load, save] of [
  ['AniList', async () => (await import('../common/modules/providers/anilist/anilist.js')).anilistClient, (client, id, change) => client.entry({ id, ...change })],
  ['MyAnimeList', async () => (await import('../common/modules/providers/myanimelist/myanimelist.js')).malClient, (client, id, change) => client.entry({ id, idMal: id, ...change })]
]) {
  const word = (status) => kind === 'AniList' ? status : { DROPPED: 'dropped', CURRENT: 'watching', COMPLETED: 'completed' }[status]
  const client = await load()
  client.limiter.updateSettings({ minTime: 0 })
  client.userID = { token: 'tok', refresh: 'ref', refresh_in: Math.floor(Date.now() / 1000) + 3600, viewer: { data: { Viewer: { id: 1 } } } }
  const took = (res) => !!res?.data?.SaveMediaListEntry && !res.errors && res.refusedBySite !== true

  await ok(`${kind}: a save that has to be sent again never goes over a newer one of the same show; another show does not wait for it`, () => savesOf(kind, async ({ account, saves, plan }) => {
    plan.push('busy')
    const older = save(client, 31, { status: 'DROPPED', score: 7 })
    await waitUntil(() => saves.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 50))
    const newer = save(client, 31, { status: 'CURRENT' })
    assert.equal(took(await save(client, 32, { status: 'COMPLETED' })), true)
    assert.deepEqual([await older, await newer].map(took), [true, true])
    assert.equal(account.get(31).status, word('CURRENT'), 'what the viewer chose last')
    assert.equal(saves[1][0], 32, 'the other show was saved while this one waited')
    assert.equal(kind === 'AniList' ? account.get(31).scoreRaw : account.get(31).score, 7, 'the rating, which the newer one did not name, is saved')
    assert.equal(saves.filter(([id, change]) => id === 31 && change.status === word('DROPPED')).length, 1, 'the older status was not sent again')
  }))

  await ok(`${kind}: a save with no answer is looked for before it is sent again`, () => savesOf(kind, async ({ account, saves, plan, take }) => {
    plan.push('late')
    assert.equal(took(await save(client, 41, { status: 'CURRENT', episode: 5 })), true)
    assert.equal(saves.length, 1, 'it had arrived: not sent a second time')
    // It had arrived, and another device went on since.
    plan.push(() => setTimeout(() => take(42, { status: word('CURRENT'), progress: 6 }), 100))
    assert.equal(took(await save(client, 42, { status: 'CURRENT', episode: 5 })), false, 'the viewer is told')
    assert.equal(account.get(42).progress, 6, 'the newer episode stands')
    plan.push('lost')
    assert.equal(took(await save(client, 43, { status: 'CURRENT', episode: 5 })), true)
    assert.equal(account.get(43).progress, 5, 'it had not arrived: sent again')
  }))

  await ok(`${kind}: a change from the offline queue that comes after a newer one was taken loses what that one named`, () => savesOf(kind, async ({ account, saves }) => {
    const before = Date.now() - 60_000
    await save(client, 51, { status: 'CURRENT' })
    await client.entry({ id: 51, idMal: 51, status: 'DROPPED', episode: 3 }, { queued: true, madeAt: before })
    assert.equal(account.get(51).status, word('CURRENT'))
    assert.equal(account.get(51).progress, 3)
    await client.entry({ id: 51, idMal: 51, status: 'DROPPED' }, { queued: true, madeAt: before })
    assert.equal(saves.length, 2, 'with nothing left of it, nothing is sent')
  }))
}

await ok('the season and the year move on while the app stays open', async () => {
  const realDate = globalThis.Date
  const realInterval = globalThis.setInterval
  const ticks = []
  let now = new realDate(2026, 11, 31, 23, 59).getTime()
  globalThis.Date = class extends realDate { constructor (...args) { super(...(args.length ? args : [now])) } static now () { return now } }
  globalThis.setInterval = (fn) => { ticks.push(fn); return { unref () {} } }
  try {
    const live = await import('../common/modules/providers/anilist/anilist.js?start=new-year')
    assert.deepEqual([live.currentSeason, live.currentYear], ['FALL', 2026])
    now = new realDate(2027, 0, 1, 0, 1).getTime()
    ticks[0]()
    assert.deepEqual([live.currentSeason, live.currentYear], ['WINTER', 2027])
  } finally {
    globalThis.Date = realDate
    globalThis.setInterval = realInterval
  }
})

await ok('airTimesPage coalesces concurrent calls, caches 15 min, and does not cache failures', async () => {
  const { airTimesPage } = await import('../common/modules/seasonal/airDatesPanel.js')
  anilistRequests = []
  anilistMode = 'ok'
  const [p1, p2] = await Promise.all([airTimesPage(60101, 1), airTimesPage(60101, 1)])
  assert.equal(p1.failed, false)
  assert.equal(p2.times.length, 1)
  assert.equal(anilistRequests.length, 1, 'concurrent airTimesPage coalesced into 1 request')
  await airTimesPage(60101, 1)
  assert.equal(anilistRequests.length, 1, 'repeat airTimesPage served from cache')

  // Failure is not cached.
  anilistMode = 'airtimes-fail'
  const fail1 = await airTimesPage(60102, 1)
  assert.equal(fail1.failed, true)
  assert.equal(anilistRequests.length, 2)
  anilistMode = 'ok'
  const recover = await airTimesPage(60102, 1)
  assert.equal(recover.failed, false)
  assert.equal(anilistRequests.length, 3, 'failed airTimesPage was not cached')
})

await ok('Helper.sanitiseObject strips internal homeRow flag so Home and Search share AniList cache keys (B3)', async () => {
  const { default: Helper } = await import('../common/modules/providers/helper.js')
  assert.deepEqual(Helper.sanitiseObject({ sort: 'TRENDING_DESC', homeRow: true, empty: '' }), { sort: 'TRENDING_DESC' })
})

await ok('AniSkip chapters coalesce concurrent loads, cache 404s, skip rough when complete, do not cache failed rough/500, and return cloned chapters', async () => {
  const { default: Chapters } = await import('../common/modules/player/chapters.js')
  const { settings } = await import('../common/modules/settings.js')
  settings.update((s) => ({ ...s, playerChapterSkip: 'aniskip' }))

  // 404 is coalesced and cached.
  aniSkipCalls = 0
  aniSkipMode = '404'
  const c1 = new Chapters()
  const c2 = new Chapters()
  const file404 = { media: { media: { idMal: 9001 }, episode: 1 } }
  await Promise.all([c1.load(file404, 1440), c2.load(file404, 1440)])
  assert.equal(aniSkipCalls, 1, 'concurrent 404 AniSkip requests coalesced')
  await c1.load(file404, 1440)
  assert.equal(aniSkipCalls, 1, 'cached 404 made 0 repeat requests')

  // 500 is NOT cached.
  aniSkipCalls = 0
  aniSkipMode = '500'
  const file500 = { media: { media: { idMal: 9002 }, episode: 1 } }
  await c1.load(file500, 1440)
  assert.equal(aniSkipCalls, 1)
  await c1.load(file500, 1440)
  assert.equal(aniSkipCalls, 2, '500 failure was not cached')

  // Partial accurate + 503 rough is NOT cached so next load retries and gets full chapters.
  aniSkipCalls = 0
  aniSkipMode = 'partial-rough-503'
  const filePartial = { media: { media: { idMal: 9004 }, episode: 1 } }
  await c1.load(filePartial, 1440)
  assert.equal(aniSkipCalls, 2, 'tried accurate + rough')
  aniSkipMode = 'ok'
  await c2.load(filePartial, 1440)
  assert.equal(aniSkipCalls, 3, 'failed rough response was not cached; retried and succeeded')

  // Complete accurate response (op + ed + recap) skips rough fetch, caches, and returns cloned objects so sanitise never mutates cache.
  c1.clear()
  c2.clear()
  aniSkipCalls = 0
  aniSkipMode = 'ok'
  const fileOk = { media: { media: { idMal: 9003 }, episode: 1 } }
  let c1Chapters = []
  let c2Chapters = []
  const unsub1 = c1.subscribe((v) => { c1Chapters = v })
  const unsub2 = c2.subscribe((v) => { c2Chapters = v })
  await c1.load(fileOk, 1440)
  assert.equal(aniSkipCalls, 1, 'complete accurate response skipped rough fetch')
  const origStart = c1Chapters[0]?.start
  c1.sanitise(c1Chapters, 1440) // mutates c1Chapters[0].start = 0 in place
  await c2.load(fileOk, 1440)
  assert.equal(aniSkipCalls, 1, 'successful chapters served from cache')
  assert.equal(c2Chapters[0]?.start, origStart, 'cached chapters were cloned and not mutated by sanitise()')
  unsub1()
  unsub2()
  c1.destroy()
  c2.destroy()
})

await ok('a feed card names a run of episodes only where the release holds one, never a number of the show\'s name', async () => {
  const { episodesList } = await import('../common/modules/episodes.js')
  const run = (episode, name) => { const r = episodesList.handleArray(episode, name); return r && [r.first, r.last] }
  assert.equal(run(10, '[SubsPlease] Kaiju No. 8 - 10 (1080p)'), null)
  assert.equal(run('10', '[SubsPlease] Kaiju No. 8 - 10 (1080p)'), null)
  assert.equal(run(5, '[G] Show Season 2 - 05 [1080p]'), null)
  assert.equal(run(5, 'Mobile Suit Gundam 00 - 05'), null)
  assert.equal(run(1, '2-5 Jigen no Ririsa - 01'), null)
  assert.deepEqual(run('3 ~ 4', '[G] Show - 03-04'), [3, 4])
  assert.deepEqual(run(null, '[G] Show (01-12) [Batch]'), [1, 12])
  assert.deepEqual(run(null, '[G] Show 01 ~ 12'), [1, 12])
  assert.deepEqual(run(5, '[G] Show 05 - 08 [1080p]'), [5, 8])
})

await ok('episodes.js real limiter retries 502 with stale fallback (no rateLimitPromise) and sets rateLimitPromise only on 429', async () => {
  const { episodesList } = await import('../common/modules/episodes.js')
  jikanCalls = 0
  jikanMode = 'ok'
  const okRes = await episodesList.requestEpisodes(9501, 1, false)
  assert.equal(okRes?.data?.[0]?.title, 'Ep 1')
  assert.equal(jikanCalls, 1)

  // Real limiter.on('failed') on 429: sets rateLimitPromise and retries once to succeed.
  jikanCalls = 0
  jikanMode = '429'
  jikan429Once = false
  let sawHoldOn429 = false
  const watch429 = setInterval(() => { if (episodesList.rateLimitPromise) sawHoldOn429 = true }, 50)
  try {
    const r429 = await episodesList.requestEpisodes(9502, 1, false)
    assert.equal(sawHoldOn429, true, '429 set shared rateLimitPromise')
    assert.equal(r429?.data?.[0]?.title, 'Ep After 429', '429 retried and recovered')
    assert.equal(jikanCalls, 2, '429 made initial attempt + 1 retry')
  } finally {
    clearInterval(watch429)
  }

  // Real limiter.on('failed') on 502 WITH stored cache (hasStored = true): falls back immediately in 1 attempt, no 6s stall, no rateLimitPromise (R2 M2).
  await cache.cacheEntry(caches.QUERY_EPISODES, '9501:1:false', {}, okRes, Date.now() - 1000)
  jikanCalls = 0
  jikanMode = '502'
  let sawHoldOn502 = false
  const watchHold = setInterval(() => { if (episodesList.rateLimitPromise) sawHoldOn502 = true }, 100)
  try {
    const staleRes = await episodesList.requestEpisodes(9501, 1, false)
    assert.equal(staleRes?.data?.[0]?.title, 'Ep 1', '502 fell back immediately to stale cache')
    assert.equal(jikanCalls, 1, 'hasStored skipped retry ladder on 502')
    assert.equal(sawHoldOn502, false, '502 never set shared rateLimitPromise')
    assert.equal(episodesList.rateLimitPromise, null)

    // Real limiter.on('failed') on 502 WITHOUT stored cache (hasStored = false): runs initial + 3 retries and never sets rateLimitPromise.
    jikanCalls = 0
    let uncachedThrew = false
    try {
      await episodesList.requestEpisodes(9599, 1, false)
    } catch {
      uncachedThrew = true
    }
    assert.equal(uncachedThrew, true, 'uncached 502 rejected after retries')
    assert.equal(jikanCalls, 4, 'uncached 502 ran initial + 3 retries through real limiter')
    assert.equal(sawHoldOn502, false, 'uncached 502 never set shared rateLimitPromise')
  } finally {
    clearInterval(watchHold)
    jikanMode = 'ok'
  }
})

await ok('Local index catchupSweep uses incremental window, drops removed rows on full discovery, and honors AniList 429 cooldown', async () => {
  const { createEmbeddedLocalIndexServer } = await import('../electron/src/main/localIndex/server.js')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-net-audit-'))
  try {
    let nowMs = Date.parse('2026-12-04T12:00:00Z')
    const seenFrom = []
    let includeSecondShow = true
    let returnGqlError200 = false
    const srv = createEmbeddedLocalIndexServer({
      dataDir: path.join(tmpDir, 'data'),
      seedDir: path.join(tmpDir, 'seed'),
      autoCatchup: true,
      refreshMinutes: 0,
      yieldMs: 0,
      nowFn: () => nowMs,
      buildMiss: async () => ({ sections: { recommended: [{ hash: 'a'.repeat(40) }] } }),
      fetchImpl: async (url, init) => {
        const body = JSON.parse(String(init?.body || '{}'))
        seenFrom.push(body.variables.from)
        if (returnGqlError200) {
          return new Response(JSON.stringify({ data: null, errors: [{ message: 'Temp GraphQL error' }] }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        const airingAt = Math.floor(nowMs / 1000) - 600
        const airingSchedules = [
          { airingAt, episode: 1, media: { id: 1001, status: 'RELEASING', title: { romaji: 'Test 1' } } },
          ...(includeSecondShow ? [{ airingAt, episode: 1, media: { id: 1002, status: 'RELEASING', title: { romaji: 'Test 2' } } }] : [])
        ]
        return new Response(JSON.stringify({
          data: {
            Page: {
              pageInfo: { hasNextPage: false },
              airingSchedules
            }
          }
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
    })
    const basePort = 18781 + (process.pid % 400) * 2
    await srv.start({ port: basePort })
    try {
      // Sweep 1: full 48h window discovery (discovers 2 shows).
      const r1 = await srv.catchupSweep()
      assert.equal(seenFrom.length, 1)
      assert.equal(r1.discovered, 2)
      const nowSec1 = Math.floor(nowMs / 1000)
      assert.ok(nowSec1 - seenFrom[0] >= 47 * 3600, 'first sweep queries full 48h recheck window')

      // Sweep 2 (3 min later): incremental window (~30 min overlap), NOT 48h!
      nowMs += 3 * 60_000
      await srv.catchupSweep()
      assert.equal(seenFrom.length, 2)
      const nowSec2 = Math.floor(nowMs / 1000)
      assert.ok(nowSec2 - seenFrom[1] <= 3600, `second sweep used incremental window (${nowSec2 - seenFrom[1]}s), not 48h`)

      // Sweep 3 (31 min later): HTTP 200 GraphQL error ({ data: null, errors }) must NOT prune recentScheduled.
      nowMs += 31 * 60_000
      returnGqlError200 = true
      const rErr = await srv.catchupSweep()
      assert.equal(rErr.discovered, 2, 'HTTP 200 GraphQL error did not wipe recentScheduled')
      returnGqlError200 = false

      // Sweep 4 (next sweep): full discovery still runs and cleanly prunes 1002:1 when genuinely absent from AniList.
      includeSecondShow = false
      const r3 = await srv.catchupSweep()
      assert.equal(r3.discovered, 1, 'removed episode pruned after clean full discovery')
    } finally {
      await srv.destroy()
    }

    // Sweep 4: AniList returns 429 with retry-after 120s -> next sweep within cooldown makes 0 AniList requests.
    nowMs += 3 * 60_000
    let callsOn429 = 0
    const srv2 = createEmbeddedLocalIndexServer({
      dataDir: path.join(tmpDir, 'data2'),
      seedDir: path.join(tmpDir, 'seed2'),
      autoCatchup: true,
      refreshMinutes: 0,
      yieldMs: 0,
      nowFn: () => nowMs,
      buildMiss: async () => null,
      fetchImpl: async () => {
        callsOn429++
        return new Response('{}', { status: 429, headers: { 'retry-after': '120' } })
      }
    })
    await srv2.start({ port: basePort + 1 })
    try {
      await srv2.catchupSweep()
      assert.equal(callsOn429, 1)
      nowMs += 30_000
      await srv2.catchupSweep()
      assert.equal(callsOn429, 1, 'second sweep during 429 cooldown made 0 AniList requests')
    } finally {
      await srv2.destroy()
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

assert.equal(unhandledRejections.length, 0, 'no unhandled promise rejections occurred')
clearTimeout(watchdog)
console.log(`network-audit selftest: ok (${passed} checks)`)
process.exit(0)
