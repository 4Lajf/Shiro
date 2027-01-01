/**
 * An AniList outage with no backup metadata provider (owner 2026-11-05: "we dont want have to maintain MAL with anilist have outage
 * becuase that would mena possibly different data feteched"; "when queried with the IDs mapped in ani.zip (anilist being primary)
 * the app should still return the same things as it has that datae").
 *
 * The real AniList client (anilist.js) and the real cache (cache.js, on fake-indexeddb) first load a show while AniList answers, then
 * AniList goes down (`status` 'offline_anilist', every AniList request a 403). Checked:
 *   1. nothing asks Kitsu or Jikan/MyAnimeList, and no source file names the removed backup provider;
 *   2. the cached show still resolves from mediaCache, and its release search (the modal's POST /rank, AutoGrab's episode file and
 *      POST /rank) asks the index the same `{ anilistId, episode }` as when AniList was up and gets the same served answer;
 *   3. AutoGrab's work queue builds the same item from the cached list;
 *   and what is lost: a show the app never loaded is not found (search, id lookups) until AniList is back.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/anilist-outage-selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('anilist-outage selftest: hung'); process.exit(3) }, 60_000)

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
// The outage monitor is a plain store here (its pings and fetch wrapper need a browser); the modules that reach the dub lists,
// notifications, MyAnimeList, navigation and the schedule are stubbed. AniList's client, the cache, the work queue, the list
// reader, the index client and the modal's loader are the app's own.
const stubs = {
  '/common/modules/networking.js': stub(`import { writable } from 'simple-store-svelte'
export const status = writable('online')
export async function printError () {}
export async function isOffline () { return status.value === 'offline' }
export async function isAnilistDown () { return status.value === 'offline_anilist' }
export function isCertificateError () { return false }`),
  '/common/modules/navigation.js': stub(`import { writable } from 'simple-store-svelte'
export const page = writable('home'); export const modal = { open () {} }`),
  '/common/modules/anime/anime.js': stub(`export async function isSubbedProgress () { return true }
export function getMediaMaxEp (m) { return m?.episodes || 0 }
export function nextAiring (nodes) { const now = Date.now(); return nodes?.filter(n => n.airingAt * 1000 > now).sort((a, b) => a.airingAt - b.airingAt).shift() }`),
  '/common/modules/anime/animedubs.js': stub('export const malDubs = { isDubMedia: async () => false }'),
  '/common/modules/notification/manager.js': stub('export function queueNotification () {}; export function readNotification () {}'),
  '/common/modules/providers/myanimelist/myanimelist.js': stub(`import { writable } from 'simple-store-svelte'
export const malClient = { userID: null, userLists: writable() }`),
  // Signed in to AniList as user 1; the list is AniList's own (getUserLists), read through the real client.
  '/common/modules/providers/helper.js': stub(`export default class Helper {
  static isAuthorized () { return true }
  static hasList () { return true }
  static isAniAuth () { return true }
  static isUserSort (v) { return ['UPDATED_TIME_DESC', 'STARTED_ON_DESC', 'FINISHED_ON_DESC', 'PROGRESS_DESC', 'USER_SCORE_DESC'].includes(v?.sort) }
  static userLists () { return globalThis.__anilistClient.getUserLists({ userID: 1, sort: 'UPDATED_TIME_DESC' }) }
  static requireUserListBuckets (res) { if (!res?.data?.MediaListCollection?.lists) throw new Error(res?.errors?.[0]?.message || 'no list'); return res.data.MediaListCollection.lists }
  static getFuzzyDate () { return {} }
}`),
  '/common/modules/seasonal/weekSchedule.js': stub('export async function collectScheduleEntries () { return [] }; export function startOfLocalDay (d) { const dt = new Date(d); dt.setHours(0, 0, 0, 0); return dt }; export function addLocalDays (d, n) { const dt = startOfLocalDay(d); return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n) }; export function localDayKey (d) { const dt = startOfLocalDay(d); return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")}` }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const here = ${JSON.stringify(import.meta.url)}
export async function resolve (specifier, context, next) {
  // A stub (a data: module) imports its packages as this script would.
  const resolved = await next(specifier, context.parentURL?.startsWith('data:') ? { ...context, parentURL: here } : context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

// —— The network: AniList (answering, then down), the release index, and a record of everything else asked ——
const NOW = Math.floor(Date.now() / 1000)
const SHOW = {
  id: 154587,
  idMal: 52991,
  type: 'ANIME',
  format: 'TV',
  status: 'RELEASING',
  episodes: 28,
  isAdult: false,
  genres: ['Adventure'],
  season: 'FALL',
  seasonYear: 2023,
  title: { romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", native: '葬送のフリーレン', userPreferred: 'Sousou no Frieren' },
  synonyms: ['Frieren'],
  coverImage: { extraLarge: 'cover.jpg' },
  airingSchedule: { nodes: [{ episode: 1, airingAt: NOW - 14 * 86400 }, { episode: 2, airingAt: NOW - 7 * 86400 }, { episode: 3, airingAt: NOW - 3600 }, { episode: 4, airingAt: NOW + 6 * 86400 }] },
  nextAiringEpisode: { episode: 4, airingAt: NOW + 6 * 86400, timeUntilAiring: 6 * 86400 },
  mediaListEntry: { id: 9, status: 'CURRENT', progress: 1 }
}
const NEVER_LOADED = 99999
const LATE = { ...SHOW, id: 777, idMal: 778, title: { romaji: 'Late Show', userPreferred: 'Late Show' }, synonyms: [], mediaListEntry: null }
let lateFails = true
const ALL = [] // every request: { host, url, body }
const anilistBodies = []
let anilistDown = false
let noSignIn = false // AniList answers a request without a sign-in: the lists of a public profile, with no entry of the viewer's
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const hex = (c) => c.repeat(40)
const RELEASES = [{ btih: hex('a'), name: '[G] Sousou no Frieren - 02 (1080p)', size: 1_000_000_000, nyaa: 1001, uploaded: '2026-11-01T00:00:00Z', seeders: 30, source: ['nyaa'], nyaaTrusted: true }]
const SERVED = {
  v: 3,
  pass: true,
  kind: 'torrent',
  delivered: { hash: hex('a'), attempt: 0, via: 'torrent' },
  pick: { ok: true, winner: { hash: hex('a'), group: 'G' } },
  handoff: { torrentUrl: 'https://nyaa.si/download/1001.torrent' },
  privatelyAvailable: []
}
const RANK_ROW = {
  key: `torrent:${hex('a')}`,
  hash: hex('a'),
  title: RELEASES[0].name,
  displayName: RELEASES[0].name,
  kind: 'torrent',
  link: 'https://nyaa.si/download/1001.torrent',
  pageUrl: 'https://nyaa.si/view/1001',
  host: 'nyaa',
  size: RELEASES[0].size,
  episodesCovered: 1,
  seeders: 30,
  group: 'G',
  stale: false
}
const RANK_BODY = {
  anilistId: SHOW.id,
  episode: 2,
  autoplay: null,
  hiddenRevisions: 0,
  resolution: null,
  shiro: { commit: 'c' },
  pick: { btih: hex('a'), pass: true, via: 'shiro', kind: 'torrent', selectedFiles: [] },
  sections: { recommended: [RANK_ROW], usenet: [], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [] }
}

globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input)
  const { host, pathname } = new URL(url)
  ALL.push({ host, url, method: init.method || 'GET', body: init.body ? String(init.body) : null })
  if (host === 'graphql.anilist.co') {
    if (anilistDown) return json(403, { errors: [{ message: 'The AniList API has been temporarily disabled due to severe stability issues.', status: 403 }] })
    const body = JSON.parse(String(init.body))
    anilistBodies.push(body)
    if (noSignIn) {
      const bare = { ...SHOW, mediaListEntry: null, isFavourite: false }
      if (/MediaListCollection/.test(body.query)) return json(200, { data: { MediaListCollection: { lists: [{ status: 'CURRENT', entries: [{ media: bare }] }] } } })
      if (/Media\(id:\$id/.test(body.query)) return json(200, { data: { Media: bare } })
    }
    // Another profile's own list, asked for with its sign-in: it finished the show.
    if (/MediaListCollection/.test(body.query) && init.headers.Authorization === 'linked') return json(200, { data: { MediaListCollection: { lists: [{ status: 'COMPLETED', entries: [{ media: { ...SHOW, mediaListEntry: { id: 77, status: 'COMPLETED', progress: 28 } } }] }] } } })
    if (/MediaListCollection/.test(body.query)) return json(200, { data: { MediaListCollection: { lists: [{ status: 'CURRENT', entries: [{ media: SHOW }] }] } } })
    if (/Media\(id:\$id/.test(body.query)) return json(200, { data: { Media: body.variables.id === SHOW.id ? SHOW : null } })
    if (/v0:Page/.test(body.query)) return json(200, { data: { v0: { media: [{ id: LATE.id, title: LATE.title, synonyms: [] }] } } })
    if (lateFails && body.variables.id?.includes?.(LATE.id)) return json(400, { errors: [{ message: 'Something went wrong', status: 400 }] })
    if (body.variables.id?.includes?.(LATE.id)) return json(200, { data: { Page: { pageInfo: { hasNextPage: false }, media: [LATE] } } })
    const ids = body.variables.id
    const hit = (Array.isArray(ids) ? ids.includes(SHOW.id) : true) && (!body.variables.search || /frieren/i.test(body.variables.search))
    return json(200, { data: { Page: { pageInfo: { hasNextPage: false }, media: hit ? [SHOW] : [] } } })
  }
  if (host === 'index.test') {
    if (pathname === `/anime/anilist/${SHOW.id}/2.json`) return json(200, { anilistId: SHOW.id, episode: 2, count: 1, releases: RELEASES, answer: SERVED })
    if (pathname === '/rank' && init.method === 'POST') return json(200, RANK_BODY)
    return json(404, { error: 'not found' })
  }
  return json(599, { error: 'anilist-outage selftest: no network' })
}

await import('fake-indexeddb/auto')
const { status } = await import('@/modules/networking.js')
const cacheModule = await import('../common/modules/cache.js')
const { cache } = cacheModule
await cache.isReady
const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
globalThis.__anilistClient = anilistClient
const { buildGrabWorkQueue } = await import('../common/modules/seasonal/grab/workQueue.js')
const { connectReleaseIndex } = await import('../common/modules/seasonal/grab/releaseIndexClient.js')
const { releaseIndexSearchRows } = await import('../common/modules/seasonal/grab/releaseIndexSearch.js')
const { loadRankedModal } = await import('../common/modules/seasonal/grab/rankedModal.js')
const { rankPrefsFor } = await import('../common/modules/seasonal/grab/rankPrefs.js')

let passed = 0
async function ok (name, fn) { await fn(); passed++; console.log(`  ok ${name}`) }

/**
 * What the app asks the index for the show, as the modal (ReleaseSearch.svelte rankList: the show's media from the AniList client,
 * `loadRankedModal` with its id) and AutoGrab (client.js grabShow: the work queue's target, the episode file, POST /rank) ask it.
 */
async function releaseSearch () {
  const index = connectReleaseIndex({ url: 'https://index.test', fetch: globalThis.fetch })
  const from = ALL.length
  const media = (await anilistClient.searchIDSingle({ id: SHOW.id }))?.data?.Media
  const modal = await loadRankedModal({ client: index, anilistId: media?.id, episode: 2, resolution: '1080' })
  const queue = await buildGrabWorkQueue()
  const target = queue.find((t) => t.anilistId === SHOW.id)
  await index.prefetch(target)
  const answer = index.answer(target)
  const rows = releaseIndexSearchRows(target, { primary: true })
  const ranked = await index.rank(target, rankPrefsFor({ anilistId: target.anilistId, seasonal: {}, app: {} }))
  const indexAsked = ALL.slice(from).filter((r) => r.host === 'index.test' && r.url !== 'https://index.test/latest.json' && r.url !== 'https://index.test/site.json')
    .map((r) => `${r.method} ${new URL(r.url).pathname} ${r.body ?? ''}`)
  connectReleaseIndex({ url: '' })
  return { media, modal, queue, answer, rows, ranked, indexAsked }
}

console.log('AniList outage: no backup provider, cached shows keep their release search')

const up = await releaseSearch()
await ok('AniList up: the show loads from AniList and its release search asks the index by AniList id and episode', async () => {
  assert.equal(up.media?.id, SHOW.id)
  assert.equal(up.modal.status, 'ok')
  assert.deepEqual(up.queue.map((t) => [t.anilistId, t.nextEpisode]), [[SHOW.id, 2]], 'progress 1, episode 3 aired: episode 2 is next')
  assert.ok(anilistBodies.length > 0, 'AniList was asked')
  assert.deepEqual(up.indexAsked.map((s) => s.split(' ').slice(0, 2).join(' ')), [`GET /anime/anilist/${SHOW.id}/2.list.json`, `GET /anime/anilist/${SHOW.id}/2.rank.json`, 'POST /rank', `GET /anime/anilist/${SHOW.id}/2.json`, 'POST /rank'], 'the modal reads .list.json then .rank.json first; without them it asks /rank')
  for (const s of up.indexAsked.filter((s) => s.startsWith('POST'))) {
    const { anilistId, episode } = JSON.parse(s.slice('POST /rank '.length))
    assert.deepEqual({ anilistId, episode }, { anilistId: SHOW.id, episode: 2 })
  }
})

await ok('a linked profile\'s list is read without touching the signed-in viewer\'s entries, each time as that profile has it', async () => {
  for (const time of ['first', 'second']) {
    const res = await anilistClient.getUserLists({ userID: 2, token: 'linked' })
    assert.deepEqual(res.data.MediaListCollection.lists[0].entries[0].media.mediaListEntry, { id: 77, status: 'COMPLETED', progress: 28 }, time)
    assert.equal(cacheModule.mediaCache.value[SHOW.id].mediaListEntry.progress, 1, 'the viewer is still at episode 1')
    assert.equal(cacheModule.mediaCache.value[SHOW.id].mediaListEntry.id, 9)
  }
})

await ok('with an expired sign-in the saved entries stay, and the viewer is told to sign in again', async () => {
  const was = [anilistClient.userID, globalThis.localStorage]
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (key) => key === 'ALviewer' ? '{}' : null, setItem () {}, removeItem () {} } })
  anilistClient.userID = { token: 'old', reauth: true, expires_in: 1, viewer: { data: { Viewer: { id: 1, name: 'V' } } } }
  noSignIn = true
  const saved = () => cacheModule.mediaCache.value[SHOW.id].mediaListEntry?.progress
  const list = await anilistClient.getUserLists({ sort: 'UPDATED_TIME_DESC' }, false, true)
  assert.equal(saved(), 1, 'not written over by the list')
  assert.match(list.errors?.[0]?.message || '', /sign in again/, 'none saved under this request: said plainly')
  const kept = await anilistClient.getUserLists({ userID: 1, sort: 'UPDATED_TIME_DESC' }, false, true)
  assert.deepEqual([kept.fromStale, kept.data.MediaListCollection.lists[0].entries[0].media.mediaListEntry.progress], [true, 1], 'the saved list is shown')
  await anilistClient.searchIDSingle({ id: SHOW.id, skipCache: true })
  assert.equal(saved(), 1, 'not written over by a show that was opened')
  assert.equal((await anilistClient.listEntry({ id: SHOW.id })).data, null, 'no answer about the entry')
  noSignIn = false
  anilistClient.userID = was[0]
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: was[1] })
})

await ok('a title AniList knows but whose show it did not hand over is no answer, and is asked for again at once', async () => {
  const titles = [{ key: 'late', title: 'Late Show', isAdult: false }]
  const first = await anilistClient.alSearchCompound(titles)
  assert.deepEqual([...first], [], 'no "no such show"')
  assert.equal(first.unanswered, true, 'the Library\'s scan counts it as not answered (animeresolver.js)')
  lateFails = false
  assert.deepEqual((await anilistClient.alSearchCompound(titles)).map(([key, media]) => [key, media?.id]), [['late', LATE.id]])
})

// AniList goes down: the outage monitor's state (networking.js isAnilistDown sets it), and every AniList request a 403.
status.value = 'offline_anilist'
anilistDown = true
const before = ALL.length
const down = await releaseSearch()

await ok('AniList down: the cached show resolves from mediaCache, unchanged', async () => {
  assert.equal(down.media?.id, SHOW.id)
  for (const k of ['idMal', 'format', 'episodes', 'title', 'airingSchedule', 'mediaListEntry']) assert.deepEqual(down.media[k], up.media[k], k)
  assert.equal('metaSource' in down.media, false, 'no record is marked as another source\'s')
})

await ok('AniList down: the modal and AutoGrab ask the index the same {anilistId, episode} and get the same served answer', async () => {
  assert.deepEqual(down.indexAsked, up.indexAsked)
  assert.equal(down.modal.status, 'ok')
  assert.deepEqual(down.modal, up.modal)
  assert.deepEqual(down.answer, SERVED)
  assert.deepEqual(down.answer, up.answer)
  assert.deepEqual(down.rows, up.rows)
  assert.deepEqual(down.ranked, up.ranked)
})

await ok('AniList down: AutoGrab\'s work queue builds the same item from the cached list', async () => {
  assert.deepEqual(down.queue, up.queue)
  assert.ok(down.queue.every((t) => !('metadataSource' in t)))
})

await ok('AniList down: a show the app never loaded is not found until AniList is back (what the user loses)', async () => {
  assert.equal((await anilistClient.searchIDSingle({ id: NEVER_LOADED }))?.data?.Media ?? null, null, 'details of an unopened show')
  assert.deepEqual((await anilistClient.searchIDS({ id: [SHOW.id, NEVER_LOADED] }))?.data?.Page?.media?.map((m) => m.id), [SHOW.id], 'an id batch returns the cached ones only')
  assert.equal(await anilistClient.requestMediaID(NEVER_LOADED), null, 'requestMediaID asks nothing')
  const found = (await anilistClient.search({ search: 'Frieren', perPage: 20 }))?.data?.Page?.media?.map((m) => m.id)
  assert.deepEqual(found, [SHOW.id], 'search finds what is cached')
  assert.deepEqual((await anilistClient.search({ search: 'Frieren', perPage: 20, id_not: 5 }))?.data?.Page?.media?.map((m) => m.id), [SHOW.id], 'also with one show left out, as the file names are looked up')
  assert.deepEqual((await anilistClient.search({ search: 'Frieren', perPage: 20, id_not: SHOW.id }))?.data?.Page?.media, [])
  assert.deepEqual((await anilistClient.search({ search: 'Never Loaded Show', perPage: 20 }))?.data?.Page?.media, [], 'and nothing else')
  await assert.rejects(anilistClient.alSearchCompound([{ key: 'f.mkv', title: 'Some Uncached Show' }]), 'file names of uncached titles resolve to nothing (the caller retries later)')
})

await ok('no request to Kitsu or Jikan/MyAnimeList; AniList is not even asked while it is down', async () => {
  const hosts = ALL.map((r) => r.host)
  assert.ok(!hosts.some((h) => /kitsu|jikan|myanimelist|ani\.zip/.test(h)), JSON.stringify([...new Set(hosts)]))
  assert.deepEqual([...new Set(ALL.slice(before).map((r) => r.host))], ['index.test'], 'during the outage only the release index is asked')
})

clearTimeout(watchdog)
console.log(`anilist-outage selftest: ok (${passed} checks)`)
process.exit(0)
