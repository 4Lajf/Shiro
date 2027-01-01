// The app's own sign-in code, run: the real settings.js and the real MyAnimeList client, with the browser and the two sites stood in.
// What a viewer sees: starting the app offline when the MyAnimeList refresh is due no longer signs them out for good, a list read that
// failed is not shown as an empty list, a "sign in again" mark made by a bad moment undoes itself at the next start, and an AniList
// sign-in is not marked by the clock (owner 2026-11-11: "doing anything as final is scary maybe we should likmit those cases to
// minimum, across the whole app?").
// Run: node --experimental-default-type=module scripts/sign-in-client-selftest.mjs   (about 15 s: the client paces its requests)
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ANILIST = process.argv[2] === 'anilist' // the second part, in its own process: signed in with AniList
const watchdog = setTimeout(() => { console.error('sign-in-client-selftest: hung'); process.exit(3) }, 120_000)
const here = import.meta.url
const commonRoot = pathToFileURL(join(dirname(fileURLToPath(here)), '..', 'common') + '/').href

// —— the browser ——
const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)) }, removeItem: (k) => { m.delete(k) } } }
globalThis.localStorage = memoryStorage()
globalThis.sessionStorage = memoryStorage()
globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.location = { reload () {} }
globalThis.__toasts = []
const realNow = Date.now
let skew = 0
Date.now = () => realNow() + skew
const nowSec = () => Math.floor(Date.now() / 1000)

const viewerOf = (id, name, anilist = false) => ({ data: { Viewer: { id, name, ...(anilist ? { avatar: { medium: 'a.png' } } : {}) } } })
// Signed in with MyAnimeList; the refresh came due before this start.
if (ANILIST) localStorage.setItem('ALviewer', JSON.stringify({ token: 'al-own', expires_in: nowSec() + 200 * 86400, reauth: false, viewer: viewerOf(21, 'own', true) }))
else localStorage.setItem('MALviewer', JSON.stringify({ token: 'acc1', refresh: 'ref1', refresh_in: nowSec() - 60, reauth: false, viewer: viewerOf(5, 'malviewer') }))
// Four other AniList profiles, each past the stored date (sign-in + 335 days); the second already carries the mark.
const pastDate = nowSec() - 10 * 86400
localStorage.setItem('profiles', JSON.stringify([
  { token: 'al-works', expires_in: pastDate, reauth: false, viewer: viewerOf(11, 'works', true) },
  { token: 'al-marked-but-works', expires_in: pastDate, reauth: true, viewer: viewerOf(12, 'marked', true) },
  { token: 'al-refused', expires_in: pastDate, reauth: false, viewer: viewerOf(13, 'refused', true) },
  { token: 'al-no-answer', expires_in: pastDate, reauth: false, viewer: viewerOf(14, 'noanswer', true) }
]))

// —— the two sites ——
const OFFLINE = { message: 'failed to fetch: client is offline' } // what networking.js answers while the app is offline
const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, statusText: String(status), headers: new Map(), json: async () => body })
const row = { node: { id: 52991, title: 'Sousou no Frieren', my_list_status: { status: 'watching', num_episodes_watched: 1, updated_at: '2026-11-01T10:00:00+00:00' } } }
let mal = 'offline' // 'offline' | 'good' | 'refuses' | 'busy'
let nextToken = 2
const calls = []
globalThis.fetch = async (url, init = {}) => {
  const u = String(url)
  calls.push(u)
  if (u.endsWith('/my_list_status')) globalThis.__bodies?.push(init.body)
  if (u === 'https://graphql.anilist.co') {
    const token = init.headers?.Authorization
    if (ANILIST) return globalThis.__aniList(token, JSON.parse(init.body))
    if (token === 'al-no-answer') return OFFLINE
    if (token === 'al-refused') return answer(400, { data: null, errors: [{ message: 'Invalid token', status: 400 }] })
    return answer(200, { data: { Viewer: { id: 1 } } })
  }
  if (mal === 'offline') return OFFLINE
  if (mal === 'busySite') return answer(503, {})
  if (u === 'https://myanimelist.net/v1/oauth2/token') {
    if (mal === 'refuses') return answer(400, { error: 'invalid_grant' })
    if (mal === 'busy') return answer(503, {})
    const n = nextToken++
    return answer(200, { access_token: `acc${n}`, refresh_token: `ref${n}` })
  }
  if (u.includes('/users/@me/animelist') && mal === 'listDown') return answer(503, {})
  if (u.includes('/users/@me/animelist')) return answer(200, { data: [row], paging: {} })
  // A save of one show's progress: taken, or refused with MyAnimeList's own error answer (nothing thrown).
  if (u.endsWith('/my_list_status')) return globalThis.__malSave === 'refuses' ? answer(403, { error: 'forbidden', message: '' }) : answer(200, { status: 'watching', num_episodes_watched: 5 })
  if (u.endsWith('/users/@me')) return answer(200, { id: 5, name: 'malviewer' })
  return answer(404, {})
}
const tokenAsks = () => calls.filter((u) => u.includes('oauth2/token')).length
const listAsks = () => calls.filter((u) => u.includes('/animelist')).length

// —— the app's modules: settings.js, myanimelist.js, signInVerdict.js, userListAnswer.js, signInGate.js are the real ones ——
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub(`import { writable } from 'simple-store-svelte'
export const caches = { GENERAL: 'general' }
const show = { id: 1, idMal: 2, title: { userPreferred: 'Show' }, status: 'RELEASING', episodes: 12, mediaListEntry: { id: 900, status: 'CURRENT', progress: 4 } }
export const cache = { getEntry: (store, key) => (key === 'settings' ? {} : undefined), setEntry () {}, fillListEntries () {}, abandon: async () => {},
  cachedEntry: () => null, peekEntry: () => null, entryExpiry: () => null, cacheEntry: async (store, key, vars, data) => data, updateMedia () {}, getMedia: () => show, requestMedia: async () => show }
export const mediaCache = writable({ 1: show })
export const mapStatus = (status) => status`),
  '/common/modules/util.js': stub(`export const defaults = { rssFeedsNew: [], customSections: [], trackers: [], toasts: [], offlineSync: true, aniNotify: 'none' }
export const getRandomInt = (min) => min
export const normalizeASCII = (text) => text
export const isValidNumber = (n) => Number.isFinite(Number(n))
export const matchKeys = () => true
export const sleep = (t) => new Promise((resolve) => setTimeout(resolve, t).unref?.())
export function uniqueStore (store) { let last = store.value; return { subscribe: (fn) => store.subscribe((v) => { if (v !== last) { last = v; fn(v) } }) } }
export function debounce (fn) { return fn }`),
  '/common/modules/bridge.js': stub('export const COMMON = { onProviderToken () {}, handleProtocol () {} }; export const TORRENT = { reload () {} }'),
  '/common/modules/networking.js': stub(`import { writable } from 'simple-store-svelte'
export const status = writable('online')
export async function printError () {}`),
  '/common/modules/providers/lib/mutationqueue.js': stub('export class MutationQueue { get hasPending () { return !!globalThis.__waiting } sent () {} async flush (lists, apply, send) { globalThis.__flushedWith = lists; globalThis.__waiting = false } }'),
  '/common/modules/providers/helper.js': stub('export default class Helper { static statusMap (status) { return status } }')
}
if (ANILIST) {
  // The real queue and the real helper.js run too.
  delete stubs['/common/modules/providers/lib/mutationqueue.js']
  delete stubs['/common/modules/providers/helper.js']
  Object.assign(stubs, {
    '/common/modules/anime/anime.js': stub('export const isSubbedProgress = async () => true; export const getMediaMaxEp = (m) => m?.episodes || 0; export const hasZeroEpisode = async () => false'),
    '/common/modules/anime/animedubs.js': stub('export const malDubs = {}'),
    '/common/modules/anime/animeprogress.js': stub('export const resetAnimeProgress = () => {}'),
    '/common/modules/anime/chineseFilter.js': stub('export const filterChinesePageResponse = (res) => res'),
    '/common/modules/notification/manager.js': stub('export const queueNotification = () => {}; export const readNotification = () => {}'),
    '/common/modules/localList/index.js': stub('export const localClient = {}; export const localMediaListEntry = () => null; export const hasList = () => true; export const keepsList = () => true')
  })
}
const packages = {
  'svelte-sonner': stub('export const toast = { error: (title, o) => { globalThis.__toasts.push([title, o?.description || ""]) }, success () {}, info () {}, warning () {} }'),
  'svelte-persisted-store': stub(`import { writable } from 'simple-store-svelte'
export const persisted = (key, value) => writable(value)`)
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const packages = ${JSON.stringify(packages)}
const here = ${JSON.stringify(here)}
const commonRoot = ${JSON.stringify(commonRoot)}
export async function resolve (specifier, context, next) {
  if (packages[specifier]) return { shortCircuit: true, url: packages[specifier] }
  const from = context.parentURL?.startsWith('data:') ? { ...context, parentURL: here } : context
  const resolved = specifier.startsWith('@/') ? { url: new URL(specifier.slice(2), commonRoot).href } : await next(specifier, from)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return specifier.startsWith('@/') ? next(resolved.url, from) : resolved
}`))

const stored = () => JSON.parse(localStorage.getItem('MALviewer'))
const profile = (token) => JSON.parse(localStorage.getItem('profiles')).find((p) => p.token === token)
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 5)) }

if (ANILIST) {
  const { confirmRefusal } = await import('../common/modules/settings.js')
  const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
  const { default: Helper } = await import('../common/modules/providers/helper.js')
  anilistClient.limiter.updateSettings({ minTime: 0 })
  anilistClient.mutationQueue.RATE_LIMITS.AniList = { perMinute: 100, delayMs: 0 }
  const own = () => JSON.parse(localStorage.getItem('ALviewer'))
  const invalid = answer(400, { data: null, errors: [{ message: 'Invalid token', status: 400 }] })
  const shows = answer(200, { data: { Page: { pageInfo: { hasNextPage: false }, media: [{ id: 7, mediaListEntry: null }] } } })
  const saves = []
  let account = { id: 900, status: 'CURRENT', progress: 4 }
  const works = (token, { query, variables }) => {
    if (query === '{Viewer{id}}') return answer(200, { data: { Viewer: { id: 21 } } })
    if (query.includes('SaveMediaListEntry')) {
      saves.push(variables)
      account = { ...account, status: variables.status, progress: variables.episode }
      return answer(200, { data: { SaveMediaListEntry: account } })
    }
    if (query.includes('MediaListCollection')) return answer(200, { data: { MediaListCollection: { lists: [{ status: 'CURRENT', entries: [{ media: { id: 1, mediaListEntry: account } }] }] } } })
    if (query.includes('mediaList(')) return answer(200, { data: { Page: { mediaList: [account] } } })
    return shows
  }
  globalThis.__aniList = works
  await settle()

  // A1. One stray refusal: AniList is asked about the sign-in, still takes it, and the request is sent once more.
  let stray = 1
  globalThis.__aniList = (token, body) => stray && body.query !== '{Viewer{id}}' ? (stray--, invalid) : works(token, body)
  assert.equal((await anilistClient.searchIDS({ id: [7] }))?.data?.Page?.media?.length, 1)
  assert.equal(own().reauth, false)
  assert.equal(anilistClient.tokenDropped(), false)
  assert.ok(own().expires_in > nowSec() + 199 * 86400, 'its date is not brought forward')
  assert.deepEqual(globalThis.__toasts, [])
  console.log('  ok AniList: one stray refusal changes nothing')

  // A2. Access taken away on AniList, long before the stored date. Before: every request failed, and nothing said why.
  skew += 11 * 60_000
  const sentWith = []
  const revoked = (token, body) => { sentWith.push(token); return token ? invalid : works(token, body) }
  globalThis.__aniList = revoked
  const media = (await anilistClient.searchIDS({ id: [7] }))?.data?.Page?.media
  assert.equal(media?.length, 1, 'public data is read without the sign-in')
  assert.equal('mediaListEntry' in media[0], false, 'which says nothing about the list')
  assert.equal(own().reauth, true)
  assert.equal(globalThis.__toasts.length, 1)
  sentWith.length = 0
  await anilistClient.searchIDS({ id: [7] })
  assert.deepEqual(sentWith, [undefined], 'the refused sign-in is not sent again')
  assert.equal(await confirmRefusal('not-kept-here'), 'unknown')
  console.log('  ok AniList: a confirmed refusal marks the sign-in, and public data still loads')

  // A3. An episode watched and a show edited meanwhile wait, for longer than the 7 days a refused change is kept, and are sent after
  //     signing in again. The account has moved on to episode 6 by then: the 5 watched here does not take it back.
  const waiting = () => anilistClient.mutationQueue.hasPending
  await Helper.updateEntry({ media: { id: 1 }, episode: 5 })
  assert.equal(waiting(), true, 'the episode is kept')
  await anilistClient.entry({ id: 3, status: 'PLANNING', notes: 'x' })
  assert.equal(saves.length, 0)
  skew += 8 * 86400_000
  assert.equal((await anilistClient.getUserLists({}))?.data, null, 'the list read without a sign-in is no list')
  Object.assign(anilistClient.userID, { token: 'al-new', reauth: false, refused: false }) // signed in again
  globalThis.__aniList = works
  account = { ...account, progress: 6 }
  await anilistClient.getUserLists({}, false, true)
  for (let i = 0; i < 40 && waiting(); i++) await settle()
  assert.equal(waiting(), false)
  assert.deepEqual(saves.map(({ id, notes }) => [id, notes]), [[3, 'x']])
  console.log('  ok AniList: changes made meanwhile are kept and sent after signing in again')

  // A4. The very request that finds the sign-in refused is a save: it waits too.
  skew += 11 * 60_000
  saves.length = 0
  await anilistClient.searchIDS({ id: [7] })
  globalThis.__aniList = revoked
  const kept = await anilistClient.entry({ id: 1, status: 'CURRENT', episode: 9 })
  assert.equal(kept?.data?.SaveMediaListEntry?.progress, 9)
  assert.equal(waiting(), true)
  console.log('  ok AniList: the save that was refused waits as well')

  // A4b. Custom lists ticked in a change that waits are on the entry the app shows: the editor opened again starts from them, and the
  //      second change, which names every ticked list, does not take the first one off.
  const { cache } = await import('../common/modules/cache.js')
  cache.getMedia(1).mediaListEntry.customLists = [{ name: 'A', enabled: false }, { name: 'B', enabled: true }]
  const listsAfter = async (change) => (await anilistClient.entry({ id: 1, ...change })).data.SaveMediaListEntry.customLists
  assert.deepEqual(await listsAfter({ customLists: ['A', 'C'] }), [{ name: 'A', enabled: true }, { name: 'B', enabled: false }, { name: 'C', enabled: true }])
  assert.deepEqual(await listsAfter({ score: 70 }), cache.getMedia(1).mediaListEntry.customLists, 'a change that names none leaves them')
  console.log('  ok AniList: custom lists of a change that waits are shown')

  // A5. A rating alone is saved; a linked profile without the show still gets it with its status and episode.
  Object.assign(anilistClient.userID, { token: 'al-newer', reauth: false, refused: false })
  saves.length = 0
  const { sync } = await import('../common/modules/settings.js')
  sync.value = ['anilist:11']
  const show = { id: 1, idMal: 2, mediaListEntry: { status: 'PAUSED', progress: 4 } }
  for (const list of [[], [{ status: 'COMPLETED', progress: 12 }]]) {
    globalThis.__aniList = (token, body) => token === 'al-works' && body.query.includes('mediaList(') ? answer(200, { data: { Page: { mediaList: list } } }) : works(token, body)
    await Helper.syncLinkedProfiles(show, { id: 1, score: 80 }, { syncScore: true, score10: 8, scoreRaw: 80 })
  }
  assert.deepEqual(saves.map(({ status, episode, score }) => [status, episode, score]), [['PAUSED', 4, 80], [undefined, undefined, 80]])
  console.log('  ok a linked profile without the show gets it whole; one that has it keeps its status and episode')

  // A6. The Library's + ends a rewatch and its - takes that back: so does the linked profile's count, once, and only where one was given.
  saves.length = 0
  for (const [entry, status, rewatchTakenBack] of [
    [{ status: 'REPEATING', progress: 11, repeat: 2 }, 'COMPLETED', false],
    [{ status: 'COMPLETED', progress: 12, repeat: 3 }, 'REPEATING', true],
    [{ status: 'COMPLETED', progress: 12, repeat: 3 }, 'REPEATING', true]
  ]) {
    globalThis.__aniList = (token, body) => token === 'al-works' && body.query.includes('mediaList(') ? answer(200, { data: { Page: { mediaList: [entry] } } }) : works(token, body)
    await Helper.syncLinkedProfiles(show, { id: 1, status, episode: 11 }, { rewatchTakenBack })
  }
  assert.deepEqual(saves.map(({ repeat }) => repeat), [3, 2, 3])
  console.log('  ok a rewatch taken back is taken back on the linked profile too')

  // A7. An episode finished while AniList is failing, the app counting as online: kept, and sent once AniList answers. It was only
  //     told as not saved, and never sent.
  {
    sync.value = []
    const toasts = () => globalThis.__toasts.length
    const play = async (site, episode) => {
      const before = toasts()
      globalThis.__aniList = site
      await Helper.updateEntry({ media: { id: 1 }, episode })
      return toasts() - before
    }
    const back = async () => {
      saves.length = 0
      globalThis.__aniList = works
      await anilistClient.getUserLists({}, false, true)
      for (let i = 0; i < 40 && waiting(); i++) await settle()
      return saves.map(({ status, episode }) => [status, episode])
    }
    await back()
    account = { id: 900, status: 'CURRENT', progress: 4 }
    const busy = answer(503, {})
    // The list cannot be read.
    assert.equal(await play(() => busy, 5), 0, 'nothing to tell: it is kept')
    assert.equal(waiting(), true)
    assert.deepEqual([await back(), waiting()], [[['CURRENT', 5]], false])
    // It can be read, and the save fails.
    account = { id: 900, status: 'CURRENT', progress: 4 }
    assert.equal(await play((token, body) => body.query.includes('SaveMediaListEntry') ? busy : works(token, body), 5), 0)
    assert.deepEqual([await back(), waiting()], [[['CURRENT', 5]], false])
    // The save arrives and only its answer is lost; meanwhile the show is finished elsewhere. Neither is written over.
    account = { id: 900, status: 'CURRENT', progress: 4 }
    await play((token, body) => { const res = works(token, body); return body.query.includes('SaveMediaListEntry') ? busy : res }, 5)
    assert.deepEqual([account.progress, waiting()], [5, true])
    assert.deepEqual([await back(), waiting()], [[], false], 'not twice')
    await play(() => busy, 5)
    account = { id: 900, status: 'COMPLETED', progress: 12 }
    assert.deepEqual([await back(), waiting()], [[], false])
    // AniList's own refusal is told and not kept.
    account = { id: 900, status: 'CURRENT', progress: 4 }
    const refusal = answer(403, { data: null, errors: [{ message: 'Forbidden', status: 403 }] })
    assert.equal(await play(() => refusal, 5), 1)
    assert.equal(await play((token, body) => body.query.includes('SaveMediaListEntry') ? refusal : works(token, body), 5), 1)
    assert.equal(waiting(), false)
    // A linked MyAnimeList profile whose site fails, and one that refuses: the same.
    const { profiles } = await import('../common/modules/settings.js')
    profiles.value = [{ token: 'mal-linked', refresh: 'r', refresh_in: nowSec() + 86400, viewer: viewerOf(31, 'linked') }]
    sync.value = ['myanimelist:31']
    const { malClient } = await import('../common/modules/providers/myanimelist/myanimelist.js')
    account = { id: 900, status: 'CURRENT', progress: 4 }
    mal = 'busySite'
    assert.equal(await play(works, 5), 0)
    assert.equal(malClient.mutationQueue.hasPending, true)
    console.log('  ok an episode finished while the list site is failing is kept and sent once it answers, never twice')
  }
  process.exit(0)
}

globalThis.__waiting = true // a list change left in the queue by an earlier session
// 1. The app starts offline with the refresh due. Before: marked "sign in again" for good, with a "Login Expired" message.
const { validateToken } = await import('../common/modules/settings.js')
const { malClient } = await import('../common/modules/providers/myanimelist/myanimelist.js')
const first = await malClient.userLists.value
assert.equal(stored().reauth, false, 'offline at start: the sign-in is not marked')
assert.equal(stored().token, 'acc1')
assert.deepEqual(globalThis.__toasts, [], 'no "Login Expired" message')
assert.equal(first?.data, undefined, 'a list read that failed is not an empty list')
assert.ok(first?.errors?.[0]?.message, 'it says the list could not be loaded')
assert.equal(tokenAsks(), 1)
console.log('  ok offline at start: nothing marked, no message, the failed list read is not an empty list')

// 2. Still no answer a moment later: the refresh is not hammered, and nothing is marked.
mal = 'busy'
const second = await malClient.getUserLists({ sort: 'list_updated_at' })
assert.equal(tokenAsks(), 1, 'within the minute the refresh is not asked again')
assert.equal(stored().reauth, false)
assert.equal(second?.data?.MediaList?.length, 1, 'the list is still read with the sign-in the app has')
skew += 61_000
await malClient.getUserLists({ sort: 'list_updated_at' })
assert.equal(tokenAsks(), 2, 'after a minute it is asked again')
assert.equal(stored().reauth, false, 'a busy MyAnimeList is no refusal')
console.log('  ok MyAnimeList busy: asked again after a minute, nothing marked, the list still loads')

// 3. Back to normal: the refresh goes through and the list loads.
mal = 'good'
skew += 61_000
const third = await malClient.getUserLists({ sort: 'list_updated_at' })
assert.equal(stored().token, 'acc2', 'the new sign-in is stored')
assert.equal(stored().reauth, false)
assert.equal(third.data.MediaList.length, 1)
console.log('  ok back online: refreshed, list loaded')

// 3b. The next start, online from its first moment: what an earlier session left in the queue is sent once the list was read.
assert.equal(globalThis.__waiting, true, 'a start that could not read the list sent nothing')
const { malClient: nextStart } = await import('../common/modules/providers/myanimelist/myanimelist.js?start=2')
await nextStart.userLists.value
await settle()
assert.equal(globalThis.__waiting, false)
assert.equal(globalThis.__flushedWith?.length, 1, 'checked against the list just read')
console.log('  ok a change left by an earlier session is sent at the next start')

// 4. MyAnimeList itself refuses the refresh: now it is marked, with the message, and nothing more is sent with it.
mal = 'refuses'
malClient.userID.refresh_in = nowSec() - 60
const fourth = await malClient.getUserLists({ sort: 'list_updated_at' })
assert.equal(stored().reauth, true, "MyAnimeList's own refusal marks the sign-in")
assert.equal(globalThis.__toasts.length, 1)
assert.equal(globalThis.__toasts[0][0], 'Sign-in expired')
assert.equal(fourth?.data, undefined)
const asksBefore = calls.length
await malClient.getUserLists({ sort: 'list_updated_at' })
assert.equal(calls.length, asksBefore, 'a refused sign-in sends nothing more in this session')
console.log('  ok refused by MyAnimeList: marked, one message, nothing more sent')

// 5. The next start (the client's per-start memory is new): a marked sign-in gets one more refresh. MyAnimeList takes it: the mark is gone.
malClient.failedRefresh = []
malClient.secondLooks = new Set()
mal = 'good'
const fifth = await malClient.getUserLists({ sort: 'list_updated_at' })
assert.equal(stored().reauth, false, 'the mark undoes itself when MyAnimeList takes the refresh')
assert.equal(fifth.data.MediaList.length, 1)
assert.equal(globalThis.__toasts.length, 1, 'no second message')
console.log('  ok next start: a marked sign-in is asked about once more and comes back')

// 5b. A save MyAnimeList refuses still reads like a save for everyone who reads its data (as before), and carries a mark: the
//     queue of changes made offline must not count it as sent (refusedUpdates.js; scripts/refused-offline-update-selftest.mjs).
{
  const toasts = globalThis.__toasts.length
  globalThis.__malSave = 'takes'
  const taken = await malClient.entry({ id: 154587, idMal: 52991, episode: 5, status: 'CURRENT' })
  assert.equal(taken.data.SaveMediaListEntry.progress, 5)
  assert.ok(!('refusedBySite' in taken), 'a save MyAnimeList took carries no mark')
  globalThis.__malSave = 'refuses'
  const refused = await malClient.entry({ id: 154587, idMal: 52991, episode: 6, status: 'CURRENT' })
  assert.equal(refused.data.SaveMediaListEntry.progress, 6, 'the answer keeps its shape')
  assert.equal(refused.refusedBySite, true, 'and says MyAnimeList refused it')
  globalThis.__malSave = 'takes'
  globalThis.__toasts.length = toasts
  console.log('  ok a save MyAnimeList refuses is marked as refused')
}

// 5b2. The list the app holds has a change MyAnimeList took at once (AniList's answers are filled from it), and not one it refused.
{
  const held = async () => (await malClient.userLists.value)?.data?.MediaList?.find(({ node }) => node.id === 52991)?.node.my_list_status
  malClient.userLists.value = Promise.resolve({ data: { MediaList: [row] } })
  await malClient.entry({ id: 154587, idMal: 52991, score: 8 })
  assert.equal((await held()).score, 8)
  assert.equal((await held()).num_episodes_watched, 5, 'as MyAnimeList answered')
  globalThis.__malSave = 'refuses'
  await malClient.entry({ id: 154587, idMal: 52991, score: 2 })
  assert.equal((await held()).score, 8, 'a refused change is not put on it')
  globalThis.__malSave = 'takes'
  await malClient.entry({ id: 5, idMal: 777, status: 'PLANNING' })
  assert.equal((await malClient.userLists.value).data.MediaList[0].node.id, 777, 'a show just added is on it')
  await malClient.delete({ idMal: 777 })
  assert.equal((await malClient.userLists.value).data.MediaList.length, 2 - 1)
  console.log('  ok a change MyAnimeList took is on the held list at once, a refused one is not')
}

// 5b3. MyAnimeList down: the list read answers with an error and never throws. Every AniList answer waits for this promise.
{
  mal = 'listDown'
  const down = await malClient.getUserLists({ sort: 'list_updated_at' }).catch((error) => ({ thrown: error }))
  mal = 'good'
  assert.equal(down.thrown, undefined)
  assert.ok(down.errors?.[0]?.message)
  console.log('  ok MyAnimeList down: a failed list read is an answer, not an exception')
}

// 5c. Two requests at once when the refresh is due: one refresh is made, and both are answered. Each held one of the client's two turns
//     while the refresh waited for a third, and nothing was sent to MyAnimeList any more until a restart.
{
  const before = tokenAsks()
  malClient.userID.refresh_in = nowSec() - 60
  const both = await Promise.race([
    Promise.all(['list_updated_at', 'list_score'].map((sort) => malClient.getUserLists({ sort }))),
    new Promise((resolve) => setTimeout(() => resolve('stuck'), 15_000).unref())
  ])
  assert.notEqual(both, 'stuck', 'the client still sends')
  assert.deepEqual(both.map((lists) => lists.data?.MediaList.length), [1, 1])
  assert.equal(tokenAsks(), before + 1)
  assert.equal(stored().reauth, false)
  console.log('  ok two requests at once when the refresh is due: one refresh, both answered')
}

// 5c2. A refresh MyAnimeList never answers: given up after a while, and the requests behind it go on. They waited until a restart.
{
  const realFetch = globalThis.fetch
  const realTimeout = AbortSignal.timeout
  AbortSignal.timeout = () => realTimeout.call(AbortSignal, 300)
  globalThis.fetch = (url, init) => String(url).endsWith('/oauth2/token') ? new Promise((resolve, reject) => { init.signal?.addEventListener('abort', () => reject(init.signal.reason)) }) : realFetch(url, init)
  skew += 61_000
  malClient.userID.refresh_in = nowSec() - 60
  const lists = await Promise.race([malClient.getUserLists({ sort: 'list_updated_at' }), new Promise((resolve) => setTimeout(() => resolve('stuck'), 15_000).unref())])
  Object.assign(globalThis, { fetch: realFetch })
  AbortSignal.timeout = realTimeout
  assert.notEqual(lists, 'stuck')
  assert.equal(lists.data?.MediaList.length, 1, 'read with the sign-in the app has')
  assert.equal(stored().reauth, false, 'no answer is no refusal')
  skew += 61_000
  await malClient.getUserLists({ sort: 'list_updated_at' })
  console.log('  ok a refresh that is never answered stops nothing')
}

// 5d. Clearing a date: how MyAnimeList wants it is not known, so it is not sent, and the answer says the date stays. A part of the entry
//     the editor did not name is not sent either.
{
  globalThis.__bodies = []
  const res = await malClient.entry({ id: 154587, idMal: 52991, status: 'CURRENT', startedAt: { year: null, month: null, day: null }, completedAt: { year: 2026, month: 2, day: 3 } })
  const sent = Object.fromEntries(globalThis.__bodies.at(-1))
  assert.deepEqual(sent, { status: 'CURRENT', is_rewatching: 'false', finish_date: '2026-02-03' }, 'no episode 0, no score, no empty date')
  assert.deepEqual(res.datesKept, ['startedAt'])
  assert.equal(res.data.SaveMediaListEntry.startedAt, undefined, 'the real date stays on screen')
  console.log('  ok a date MyAnimeList was not asked to clear is not shown as cleared')
}

// 6. A marked sign-in MyAnimeList still refuses stays marked, and is asked about once per start, not on every request.
mal = 'refuses'
malClient.userID.refresh_in = nowSec() - 60
await malClient.getUserLists({ sort: 'list_updated_at' })
assert.equal(stored().reauth, true)
malClient.failedRefresh = []
malClient.secondLooks = new Set()
const tokenAsksBefore = tokenAsks()
await malClient.getUserLists({ sort: 'list_updated_at' })
await malClient.getUserLists({ sort: 'list_updated_at' })
assert.equal(tokenAsks(), tokenAsksBefore + 1, 'one more look per start')
assert.equal(stored().reauth, true, 'still refused: still marked')
assert.equal(globalThis.__toasts.length, 2, 'the message is not repeated for a sign-in already marked')
console.log('  ok still refused at the next start: stays marked, asked once')

// 6b. One sign-in on a PC and its TV: a renewal key works once, so the one of the two that comes second takes the other's newer one.
{
  const { signInNews } = await import('../common/modules/remoteServer/signInNews.js')
  const mine = stored()
  const fromPc = { ...mine, token: 'acc-pc', refresh: 'ref-pc', refresh_in: nowSec() + 14 * 86400, reauth: false }
  assert.equal(await signInNews.take({ ...fromPc, refresh_in: mine.refresh_in - 1 }), false, 'an older one is not taken')
  assert.equal(await signInNews.take({ ...fromPc, viewer: viewerOf(6, 'else') }), false, 'nor one of another account')
  assert.equal(stored().refresh, mine.refresh)

  // Refused here, renewed there: nobody is told "expired".
  signInNews.askNewer = async () => fromPc
  Object.assign(malClient, { failedRefresh: [], secondLooks: new Set() })
  const toasts = globalThis.__toasts.length
  assert.equal((await malClient.getUserLists({ sort: 'list_updated_at' }))?.data?.MediaList?.length, 1)
  assert.deepEqual([stored().refresh, stored().reauth, malClient.userID.token], ['ref-pc', false, 'acc-pc'])
  assert.equal(globalThis.__toasts.length, toasts)
  signInNews.askNewer = async () => null

  // Renewed here: the other one is told.
  const told = []
  signInNews.onRenewed((one) => told.push(one.refresh))
  mal = 'good'
  malClient.userID.refresh_in = nowSec() - 60
  await malClient.getUserLists({ sort: 'list_updated_at' })
  assert.deepEqual(told, [stored().refresh])
  // And "Sync from PC" does not put the PC's used-up one back.
  const { applyRemoteAccountsSnapshot } = await import('../common/modules/settings.js')
  await applyRemoteAccountsSnapshot({ malToken: fromPc, profiles: JSON.parse(localStorage.getItem('profiles')).slice(0, 4), sync: [] })
  assert.equal(stored().refresh, told[0])
  mal = 'refuses'
  console.log('  ok a sign-in shared with the paired device: the newest one goes on')
}

// 7. AniList: the clock marks nothing. Past the stored date, AniList is asked; only its refusal marks the sign-in.
const toastsBefore = globalThis.__toasts.length
assert.equal(validateToken('al-works'), true, 'past the date: still used while AniList is asked')
assert.equal(validateToken('al-marked-but-works'), false, 'a marked sign-in is not used until AniList answers')
assert.equal(validateToken('al-refused'), true)
assert.equal(validateToken('al-no-answer'), true)
await settle()
assert.equal(profile('al-works').reauth, false, 'AniList still takes it: not marked')
assert.ok(profile('al-works').expires_in > nowSec() + 29 * 86400, 'looked at again in a month')
assert.equal(profile('al-marked-but-works').reauth, false, 'an old mark is taken off when AniList still takes the sign-in')
assert.equal(validateToken('al-marked-but-works'), true)
assert.equal(profile('al-refused').reauth, true, "AniList's own refusal marks it")
assert.equal(profile('al-no-answer').reauth, false, 'no answer (offline): nothing changes')
assert.equal(profile('al-no-answer').expires_in, pastDate)
assert.equal(globalThis.__toasts.length, toastsBefore + 1, 'one message, for the refused one')
assert.match(globalThis.__toasts.at(-1)[1], /refused/)
assert.equal(calls.filter((u) => u === 'https://graphql.anilist.co').length, 4, 'one ask per sign-in')
assert.equal(validateToken('al-no-answer'), true)
await settle()
assert.equal(calls.filter((u) => u === 'https://graphql.anilist.co').length, 4, 'no answer: not asked again at once')
console.log('  ok AniList: asked instead of the clock; refusal marks, a working sign-in loses an old mark, no answer changes nothing')

const aniListPart = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(here), 'anilist'], { stdio: 'inherit', timeout: 110_000 })
assert.equal(aniListPart.status, 0, 'the AniList part')

clearTimeout(watchdog)
console.log('sign-in-client-selftest: ok (22 cases on the real settings.js and MyAnimeList client)')
process.exit(0)
