/**
 * A viewer signed in with MyAnimeList: every release-index request carries the show's AniList id, never its MAL id.
 *
 * A MAL list row's `node.id` is a MyAnimeList id; the index (`GET /anime/anilist/{id}/{ep}.json`, `POST /requests`, `POST /rank`) is
 * keyed by the AniList id, a different number space. Here MAL 52991 is Frieren (AniList 154587) and AniList 52991 is another show
 * (the decoy), so asking by the MAL id would fetch the decoy's releases.
 *
 * The real AniList client (anilist.js), the real cache (cache.js, on fake-indexeddb), the real list reader (listTargets.js), work
 * queue (workQueue.js), library lists (library/lists.js), index client and the modal's loader run; the MyAnimeList list, AniList and
 * the index are a scripted fetch. Checked:
 *   1. the MAL list maps to AniList media through `idMal_in`, at most 50 MAL ids per AniList request;
 *   2. AutoGrab's work queue targets AniList 154587 (MAL progress 1 -> episode 2), and its episode file and POST /rank ask 154587, never
 *      52991; a hand grab or index event keyed by the AniList id finds the show, one keyed by the MAL id finds nothing;
 *   3. a MAL row with no AniList entry is skipped: no target, no index request;
 *   4. the library (cards, the torrent modal's POST /rank) holds the AniList media with MAL's progress; a row with no AniList entry,
 *      or with two, is shown with a note (owner 2026-11-06 "Show it, with a note"): id `mal-<MAL id>`, never a number.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/mal-auth-anilist-id-selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('mal-auth-anilist-id selftest: hung'); process.exit(3) }, 60_000)

const NOW = Math.floor(Date.now() / 1000)
const MAL_ID = 52991
const ANILIST_ID = 154587
const UNMAPPED_MAL_ID = 60000
// A MAL id two AniList entries carry: no single mapping.
const SEVERAL_MAL_ID = 61000
// MAL ids no AniList entry carries, past the first 50: the lookup takes two requests.
const FILLER_MAL_IDS = Array.from({ length: 51 }, (_, i) => 70000 + i)

const malNode = (id, title, progress) => ({
  node: {
    id,
    title,
    main_picture: {},
    status: 'currently_airing',
    num_episodes: 28,
    my_list_status: { status: 'watching', num_episodes_watched: progress, score: 8, is_rewatching: false, updated_at: '2026-11-01T10:00:00+00:00' }
  }
})
const MAL_LIST = {
  data: {
    MediaList: [malNode(MAL_ID, 'Sousou no Frieren', 1), malNode(UNMAPPED_MAL_ID, 'Not On AniList', 0), malNode(SEVERAL_MAL_ID, 'Twice On AniList', 2), ...FILLER_MAL_IDS.map((id) => malNode(id, `Filler ${id}`, 0))]
  }
}

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
// The modules that reach the browser, notifications, navigation and the schedule are stubbed; MyAnimeList's client is a store holding
// the list (the AniList client fills MAL list data into AniList media from it, as in the app).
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
export function nextAiring (nodes) { const now = Date.now(); return nodes?.filter(n => n.airingAt * 1000 > now).sort((a, b) => a.airingAt - b.airingAt).shift() }`),
  '/common/modules/anime/animedubs.js': stub('export const malDubs = { isDubMedia: async () => false }'),
  '/common/modules/notification/manager.js': stub('export function queueNotification () {}; export function readNotification () {}'),
  '/common/modules/providers/myanimelist/myanimelist.js': stub(`import { writable } from 'simple-store-svelte'
export const malClient = { userID: 1, userLists: writable(Promise.resolve(${JSON.stringify(MAL_LIST)})) }`),
  // Signed in with MyAnimeList (not AniList): the list is MAL's own `{ data: { MediaList: [{ node }] } }`.
  '/common/modules/providers/helper.js': stub(`const MAL_TO_ANILIST = { watching: 'CURRENT', plan_to_watch: 'PLANNING', completed: 'COMPLETED', dropped: 'DROPPED', on_hold: 'PAUSED' }
export default class Helper {
  static isAuthorized () { return true }
  static hasList () { return true }
  static isAniAuth () { return false }
  static isMalAuth () { return true }
  static statusMap (s) { return MAL_TO_ANILIST[s] }
  static isUserSort () { return false }
  static userLists () { return Promise.resolve(${JSON.stringify(MAL_LIST)}) }
  static requireUserListBuckets (res) { if (!Array.isArray(res?.data?.MediaList)) throw new Error('no list'); return res.data.MediaList }
  static getFuzzyDate () { return {} }
}`),
  '/common/modules/seasonal/weekSchedule.js': stub('export async function collectScheduleEntries () { return [] }; export function startOfLocalDay (d) { const dt = new Date(d); dt.setHours(0, 0, 0, 0); return dt }; export function addLocalDays (d, n) { const dt = startOfLocalDay(d); return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n) }; export function localDayKey (d) { const dt = startOfLocalDay(d); return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")}` }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const here = ${JSON.stringify(import.meta.url)}
export async function resolve (specifier, context, next) {
  const resolved = await next(specifier, context.parentURL?.startsWith('data:') ? { ...context, parentURL: here } : context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

// —— AniList: Frieren (AniList 154587, MAL 52991) and the decoy (AniList 52991, another show) ——
const show = (id, idMal, romaji) => ({
  id,
  idMal,
  type: 'ANIME',
  format: 'TV',
  status: 'RELEASING',
  episodes: 28,
  isAdult: false,
  genres: ['Adventure'],
  title: { romaji, english: romaji, native: romaji, userPreferred: romaji },
  synonyms: [],
  coverImage: { extraLarge: `${id}.jpg` },
  airingSchedule: { nodes: [{ episode: 1, airingAt: NOW - 14 * 86400 }, { episode: 2, airingAt: NOW - 7 * 86400 }, { episode: 3, airingAt: NOW - 3600 }, { episode: 4, airingAt: NOW + 6 * 86400 }] },
  nextAiringEpisode: { episode: 4, airingAt: NOW + 6 * 86400, timeUntilAiring: 6 * 86400 }
})
const FRIEREN = show(ANILIST_ID, MAL_ID, 'Sousou no Frieren')
const DECOY = show(MAL_ID, 40000, 'Decoy Show')
const ANILIST = [FRIEREN, DECOY, show(900001, SEVERAL_MAL_ID, 'Twin A'), show(900002, SEVERAL_MAL_ID, 'Twin B')]

const ALL = [] // every request: { host, url, method, body }
const idMalLookups = [] // the idMal_in lists AniList was asked
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const hex = (c) => c.repeat(40)
const episodeFile = (id, name) => ({ anilistId: id, episode: 2, count: 1, releases: [{ btih: hex(id === ANILIST_ID ? 'a' : 'd'), name, size: 1e9, nyaa: id, seeders: 30, source: ['nyaa'], nyaaTrusted: true }] })
const rankBody = (id) => ({
  anilistId: id,
  episode: 2,
  autoplay: null,
  hiddenRevisions: 0,
  resolution: null,
  shiro: { commit: 'c' },
  pick: null,
  sections: { recommended: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [] }
})

globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input)
  const { host, pathname } = new URL(url)
  ALL.push({ host, url, method: init.method || 'GET', body: init.body ? String(init.body) : null })
  if (host === 'graphql.anilist.co') {
    const { query, variables } = JSON.parse(String(init.body))
    if (Array.isArray(variables.idMal)) {
      idMalLookups.push([...variables.idMal])
      assert.match(query, /idMal_in:\s*\$idMal/, 'the MAL ids are looked up with idMal_in')
      return json(200, { data: { Page: { pageInfo: { hasNextPage: false }, media: ANILIST.filter((m) => variables.idMal.includes(m.idMal)) } } })
    }
    if (Array.isArray(variables.id)) return json(200, { data: { Page: { pageInfo: { hasNextPage: false }, media: ANILIST.filter((m) => variables.id.includes(m.id)) } } })
    if (variables.id != null) return json(200, { data: { Media: ANILIST.find((m) => m.id === variables.id) ?? null } })
    return json(200, { data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } })
  }
  if (host === 'index.test') {
    if (pathname === `/anime/anilist/${ANILIST_ID}/2.json`) return json(200, episodeFile(ANILIST_ID, '[G] Sousou no Frieren - 02 (1080p)'))
    if (pathname === `/anime/anilist/${MAL_ID}/2.json`) return json(200, episodeFile(MAL_ID, '[G] Decoy Show - 02 (1080p)'))
    if (pathname === '/rank' && init.method === 'POST') return json(200, rankBody(JSON.parse(String(init.body)).anilistId))
    return json(404, { error: 'not found' })
  }
  return json(599, { error: 'mal-auth-anilist-id selftest: no network' })
}

await import('fake-indexeddb/auto')
const { cache } = await import('../common/modules/cache.js')
await cache.isReady
const { getSeasonalListEntries } = await import('../common/modules/seasonal/listTargets.js')
const { buildGrabWorkQueue } = await import('../common/modules/seasonal/grab/workQueue.js')
const { flattenUserLists, aniListLibraryLists, watchingMedia, UNLINKED_NOTES } = await import('../common/modules/library/lists.js')
const { connectReleaseIndex } = await import('../common/modules/seasonal/grab/releaseIndexClient.js')
const { releaseIndexSearchRows } = await import('../common/modules/seasonal/grab/releaseIndexSearch.js')
const { loadRankedModal } = await import('../common/modules/seasonal/grab/rankedModal.js')
const { rankPrefsFor } = await import('../common/modules/seasonal/grab/rankPrefs.js')

let passed = 0
async function ok (name, fn) { await fn(); passed++; console.log(`  ok ${name}`) }
/** The index requests since `from`, as `METHOD path body`. */
const indexAsked = (from) => ALL.slice(from).filter((r) => r.host === 'index.test' && !r.url.endsWith('/latest.json') && !r.url.endsWith('/site.json'))
  .map((r) => `${r.method} ${new URL(r.url).pathname} ${r.body ?? ''}`.trim())
/** Every AniList id the index was asked about: the episode-file path's id and each POST body's `anilistId`. */
const idsAsked = (asked) => asked.map((s) => {
  const path = /^GET \/anime\/anilist\/(\d+)\//.exec(s)
  return path ? Number(path[1]) : JSON.parse(s.slice(s.indexOf('{'))).anilistId
})

console.log('MyAnimeList sign-in: the release index is asked by AniList id')

await ok('the MAL list maps to AniList media with idMal_in, at most 50 MAL ids per request; the unmapped row is skipped', async () => {
  const entries = await getSeasonalListEntries()
  assert.deepEqual(entries.map((e) => e.media.id), [ANILIST_ID])
  assert.equal(entries[0].media.idMal, MAL_ID)
  assert.equal(entries[0].progress, 1, 'MAL progress is the source of truth')
  assert.equal(entries[0].status, 'CURRENT')
  assert.equal(entries[0].media.mediaListEntry.progress, 1)
  assert.equal(entries[0].media.mediaListEntry.updatedAt, Math.floor(Date.parse('2026-11-01T10:00:00+00:00') / 1000))
  assert.ok(idMalLookups.length >= 2, 'two requests for 54 MAL ids')
  assert.ok(idMalLookups.every((ids) => ids.length <= 50), JSON.stringify(idMalLookups.map((ids) => ids.length)))
  assert.deepEqual([...new Set(idMalLookups.flat())].sort((a, b) => a - b), [MAL_ID, UNMAPPED_MAL_ID, SEVERAL_MAL_ID, ...FILLER_MAL_IDS].sort((a, b) => a - b))
})

await ok('a hand-asked episode is a target with the show on another list or its automatic downloads switched off; the checks the app makes by itself obey both', async () => {
  const { updateSeasonalSettings } = await import('../common/modules/seasonal/settings.js')
  const keys = (queue) => queue.map((t) => [t.anilistId, t.nextEpisode])
  const planned = { ...DECOY, mediaListEntry: { status: 'PLANNING', progress: 0 } }
  const forceEpisode = { [MAL_ID]: 3 }
  assert.deepEqual(keys(await buildGrabWorkQueue({ forceEpisode, askedMedia: { [MAL_ID]: planned }, byHand: true })).filter(([id]) => id === MAL_ID), [[MAL_ID, 3]])
  updateSeasonalSettings({ perShow: { [ANILIST_ID]: { enabled: false } } })
  try {
    const named = { [ANILIST_ID]: 2 }
    assert.deepEqual(keys(await buildGrabWorkQueue()), [])
    assert.deepEqual(keys(await buildGrabWorkQueue({ forceEpisode: named })), [], 'an event for a switched-off show')
    assert.deepEqual(keys(await buildGrabWorkQueue({ forceEpisode: named, byHand: true })), [[ANILIST_ID, 2]])
  } finally {
    updateSeasonalSettings({ perShow: {} })
  }
})

await ok(`AutoGrab: the target is AniList ${ANILIST_ID} episode 2, and the index is asked for ${ANILIST_ID}, never ${MAL_ID}`, async () => {
  const index = connectReleaseIndex({ url: 'https://index.test', fetch: globalThis.fetch })
  const from = ALL.length
  const queue = await buildGrabWorkQueue()
  assert.deepEqual(queue.map((t) => [t.anilistId, t.idMal, t.nextEpisode]), [[ANILIST_ID, MAL_ID, 2]])
  assert.equal(queue[0].displayTitle, 'Sousou no Frieren')
  const target = queue[0]
  await index.prefetch(target)
  const rows = releaseIndexSearchRows(target, { primary: true })
  const ranked = await index.rank(target, rankPrefsFor({ anilistId: target.anilistId, seasonal: {}, app: {} }))
  const asked = indexAsked(from)
  assert.deepEqual(asked.map((s) => s.split(' ').slice(0, 2).join(' ')), [`GET /anime/anilist/${ANILIST_ID}/2.json`, 'POST /rank'])
  assert.deepEqual(idsAsked(asked), [ANILIST_ID, ANILIST_ID])
  assert.ok(rows.length && rows.every((r) => /Frieren/.test(r.title)), 'the rows are Frieren\'s, not the decoy\'s')
  assert.equal(ranked.status, 'ok')
  assert.equal(ranked.body.anilistId, ANILIST_ID)
  connectReleaseIndex({ url: '' })
})

await ok('a hand grab or an index event keyed by the AniList id finds the show; the MAL id finds nothing', async () => {
  // client.js runSweep: `forceEpisode: { [anilistId]: episode }`, then the targets of that id; wakeForReleaseIndexEvent: the list
  // entry whose media.id is the event's AniList id.
  const byAniList = (await buildGrabWorkQueue({ forceEpisode: { [ANILIST_ID]: 3 } })).filter((t) => t.anilistId === ANILIST_ID)
  assert.deepEqual(byAniList.map((t) => [t.anilistId, t.nextEpisode]), [[ANILIST_ID, 3]])
  const byMal = (await buildGrabWorkQueue({ forceEpisode: { [MAL_ID]: 3 } })).filter((t) => t.anilistId === MAL_ID)
  assert.deepEqual(byMal, [])
  const entries = await getSeasonalListEntries()
  assert.ok(entries.find((e) => Number(e.media?.id) === ANILIST_ID))
  assert.equal(entries.find((e) => Number(e.media?.id) === MAL_ID), undefined)
})

await ok('the unmapped MAL row has no target and no index request', async () => {
  const queue = await buildGrabWorkQueue({ forceEpisode: { [UNMAPPED_MAL_ID]: 1 } })
  assert.ok(queue.every((t) => t.anilistId !== UNMAPPED_MAL_ID && !FILLER_MAL_IDS.includes(t.anilistId)))
  assert.ok(!ALL.some((r) => r.host === 'index.test' && (r.url.includes(`/${UNMAPPED_MAL_ID}/`) || String(r.body).includes(`"anilistId":${UNMAPPED_MAL_ID}`))))
  assert.ok(!ALL.some((r) => r.host === 'index.test' && (r.url.includes(`/${MAL_ID}/`) || String(r.body).includes(`"anilistId":${MAL_ID}`))), 'nothing anywhere asked by the MAL id')
})

await ok('library: AniList media with MAL progress and score; the modal\'s POST /rank asks the AniList id; unmapped rows carry a note', async () => {
  const lists = await aniListLibraryLists(flattenUserLists(MAL_LIST))
  const watching = watchingMedia(lists).filter((m) => !m.unlinked)
  assert.deepEqual(watching.map((m) => m.id), [ANILIST_ID])
  const unlinked = watchingMedia(lists).filter((m) => m.unlinked)
  assert.equal(unlinked.length, 2 + FILLER_MAL_IDS.length, 'every unmapped row is shown')
  assert.ok(unlinked.every((m) => typeof m.id === 'string' && m.id === `mal-${m.idMal}`), 'never a number in the AniList id\'s place')
  const none = unlinked.find((m) => m.idMal === UNMAPPED_MAL_ID)
  assert.deepEqual([none.id, none.unlinked, none.title.userPreferred, none.episodes, none.status, none.mediaListEntry.progress, none.mediaListEntry.status],
    [`mal-${UNMAPPED_MAL_ID}`, 'none', 'Not On AniList', 28, 'RELEASING', 0, 'CURRENT'])
  const several = unlinked.find((m) => m.idMal === SEVERAL_MAL_ID)
  assert.deepEqual([several.unlinked, several.mediaListEntry.progress], ['several', 2])
  assert.ok(UNLINKED_NOTES.none && UNLINKED_NOTES.several && UNLINKED_NOTES.none !== UNLINKED_NOTES.several)
  assert.equal(watching[0].idMal, MAL_ID, 'a progress write to MAL has the MAL id (malClient.malEntry reads media.idMal)')
  assert.deepEqual([watching[0].mediaListEntry.progress, watching[0].mediaListEntry.status, watching[0].mediaListEntry.score], [1, 'CURRENT', 8])
  const index = connectReleaseIndex({ url: 'https://index.test', fetch: globalThis.fetch })
  const from = ALL.length
  // ReleaseSearch.svelte rankList: `anilistId: request.media.id` of the card's media.
  const modal = await loadRankedModal({ client: index, anilistId: watching[0].id, episode: 2, resolution: '1080' })
  assert.equal(modal.status, 'ok')
  // The published list file, then prebuilt .rank.json, then /rank (no files here): all by the AniList id.
  assert.deepEqual(indexAsked(from).map((s) => s.split(' ').slice(0, 2).join(' ')), [`GET /anime/anilist/${ANILIST_ID}/2.list.json`, `GET /anime/anilist/${ANILIST_ID}/2.rank.json`, 'POST /rank'])
  assert.deepEqual(idsAsked(indexAsked(from)), [ANILIST_ID, ANILIST_ID, ANILIST_ID])
  connectReleaseIndex({ url: '' })
})

await ok('the stored list, while MyAnimeList does not answer: shown, and nothing is downloaded by it', async () => {
  const { default: Helper } = await import('../common/modules/providers/helper.js')
  const read = Helper.userLists
  Helper.userLists = async () => ({ ...MAL_LIST, fromStale: true })
  try {
    assert.deepEqual((await getSeasonalListEntries({ stored: true })).map(({ media, progress }) => [media.id, progress]), [[ANILIST_ID, 1]])
    await assert.rejects(() => getSeasonalListEntries())
    await assert.rejects(() => buildGrabWorkQueue())
    // It answers again when it is asked for: the same press goes on with that list.
    Helper.userLists = async (_variables, { isRead = false } = {}) => isRead ? MAL_LIST : { ...MAL_LIST, fromStale: true }
    assert.deepEqual((await getSeasonalListEntries()).map(({ media }) => media.id), [ANILIST_ID])
    assert.equal((await buildGrabWorkQueue({ forceEpisode: { [ANILIST_ID]: 2 } })).length, 1)
  } finally {
    Helper.userLists = read
  }
})

await ok('an AniList answer asked for before a change on MyAnimeList does not put the old entry back on the show', async () => {
  const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
  const { malClient } = await import('../common/modules/providers/myanimelist/myanimelist.js')
  const before = malClient.userLists.value
  const asked = anilistClient.searchIDS({ id: [ANILIST_ID], perPage: 7 })
  malClient.userLists.value = Promise.resolve({ data: { MediaList: [malNode(MAL_ID, 'Sousou no Frieren', 2)] } }) // episode 2 saved meanwhile
  await asked
  malClient.userLists.value = before
  assert.equal(cache.getMedia(ANILIST_ID).mediaListEntry.progress, 2)
})

await ok('while AniList does not answer, a show is not said to be missing there', async () => {
  const { aniListMediaByMalId } = await import('../common/modules/providers/malAniListIds.js')
  const answers = {
    down: async () => { throw new Error('down') },
    standIn: async () => ({ data: { Page: { media: [], pageInfo: {} } }, fromFallback: true }),
    answered: async () => ({ data: { Page: { media: [], pageInfo: {} } } })
  }
  const reasons = {}
  for (const [name, searchIDS] of Object.entries(answers)) {
    const misses = new Map()
    await aniListMediaByMalId([MAL_ID], { client: { searchIDS }, misses })
    reasons[name] = misses.get(MAL_ID)
  }
  assert.deepEqual(reasons, { down: 'unanswered', standIn: 'unanswered', answered: 'none' })
  const lists = await aniListLibraryLists(flattenUserLists(MAL_LIST), { client: { searchIDS: answers.down } })
  assert.equal(watchingMedia(lists).find((m) => m.idMal === MAL_ID).unlinked, 'unanswered')
  assert.ok(UNLINKED_NOTES.unanswered && UNLINKED_NOTES.unanswered !== UNLINKED_NOTES.none)
})

clearTimeout(watchdog)
console.log(`mal-auth-anilist-id selftest: ok (${passed} checks)`)
process.exit(0)
