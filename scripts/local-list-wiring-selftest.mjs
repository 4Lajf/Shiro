/**
 * Signed out, the app's list calls go to the list kept on this device (R344, step 2 of its plan; common/modules/localList/index.js
 * and its one-line seams in providers/helper.js): `Helper.getClient()` is the local client, a show saved through `Helper.entry` is on
 * it, `Helper.userLists` reads it in the shape the app reads signed out (MyAnimeList's), a delete naming the show by its MyAnimeList
 * id (Scoring.svelte) removes it, progress after playing is saved there, and an empty list leaves the signed-out screens as they
 * were (`hasList` false) while a show can always be put on a list (`keepsList`).
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/local-list-wiring-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

for (const target of [globalThis, globalThis.window, globalThis.document]) if (target) target.addEventListener ??= () => {} // the app's navigation, loaded beside the cache, listens for keys
await import('fake-indexeddb/auto')
const cacheModule = await import('../common/modules/cache.js')
await cacheModule.cache.isReady
const { cache, caches, mediaCache } = cacheModule
const { localClient, localList, localMediaListEntry, hasList, keepsList } = await import('../common/modules/localList/index.js')

localList.clear()
assert.equal(hasList(), false, 'signed out with nothing kept: the signed-out screens stay as they were')
assert.equal(keepsList(), true, 'a show can be put on a list signed out')

const media = { id: 5114, idMal: 5114, title: { userPreferred: 'Fullmetal Alchemist: Brotherhood' }, episodes: 64 }
mediaCache.update((c) => ({ ...c, [media.id]: media }))

// Saved as Scoring.svelte saves it signed out (score on 10).
const saved = await localClient.entry({ id: 5114, idMal: 5114, status: 'CURRENT', episode: 2, score: 8, repeat: 0, lists: [] })
assert.deepEqual([saved.data.SaveMediaListEntry.status, saved.data.SaveMediaListEntry.progress, saved.data.SaveMediaListEntry.score], ['CURRENT', 2, 8])
assert.equal(localList.events().at(-1).variables.scoreRaw, 80, "kept as AniList's raw score on 100")
assert.equal(hasList(), true, 'something kept: the list screens read it')

const lists = await localClient.userLists.value
assert.deepEqual(lists.data.MediaList.map(({ node }) => [node.id, node.my_list_status.status, node.my_list_status.num_episodes_watched, node.my_list_status.score]), [[5114, 'watching', 2, 8]])
assert.deepEqual(await localClient.getUserLists({ sort: 'list_updated_at' }), lists)

// A show MyAnimeList does not have is listed too, by its AniList id alone.
mediaCache.update((c) => ({ ...c, 99: { id: 99, title: { userPreferred: 'No MAL id', english: 'The Other Name' } } }))
await localClient.entry({ id: 99, status: 'PLANNING' })
assert.deepEqual((await localClient.userLists.value).data.MediaList.map(({ node }) => [node.id, node.anilist_id]).sort(), [[5114, 5114], [undefined, 99]].sort())

// Deleted as Scoring.svelte deletes signed out: by the MyAnimeList id.
assert.deepEqual((await localClient.delete({ idMal: 5114 })).data.DeleteMediaListEntry, { deleted: true })
assert.equal(localList.get(5114), null)

// Each order the lists offer is the one shown; a show with no date, or not started, goes last.
localList.clear()
const kept = [[1, 5, 7, [2024, 1, 1], [2025, 1, 1]], [2, 0, 9, null, null], [3, 11, 3, [2025, 6, 1], null], [4, 2, 0, null, [2023, 1, 1]], [5, 1, 8, [2023, 1, 1], [2026, 1, 1]]]
mediaCache.update((c) => ({ ...c, ...Object.fromEntries(kept.map(([id]) => [id, { id, idMal: id, episodes: 12, title: { userPreferred: `Show ${id}` } }])) }))
const fuzzy = (d) => (d ? { year: d[0], month: d[1], day: d[2] } : null)
for (const [id, episode, score, started, finished] of kept) await localClient.entry({ id, status: 'CURRENT', episode, score, startedAt: fuzzy(started), completedAt: fuzzy(finished) })
const order = async (sort) => (await localClient.getUserLists({ sort })).data.MediaList.map(({ node }) => node.id)
assert.deepEqual((await order('list_start_date_nan')).slice(0, 3), [3, 1, 5])
assert.deepEqual((await order('list_finish_date_nan')).slice(0, 3), [5, 1, 4])
assert.deepEqual(await order('list_progress_nan'), [3, 1, 4, 5, 2])
assert.deepEqual(await order('list_score'), [2, 5, 1, 3, 4])

// The list changed while an account was signed in (a list file, another device): the next start signed out shows what it holds now, not
// the older copy on the show. A copy newer than the list stays, and a show taken off it since does not come back.
{
  const at = Math.floor(Date.now() / 1000)
  const show = (id, entry) => ({ id, idMal: id, title: { userPreferred: `Show ${id}` }, mediaListEntry: { status: 'CURRENT', progress: 3, customLists: [], ...entry } })
  mediaCache.update((c) => ({ ...c, 81: show(81, { updatedAt: at - 50, notes: 'mine' }), 82: show(82, { progress: 9, updatedAt: at + 50 }), 83: show(83, { updatedAt: at - 50 }), 84: show(84, {}) }))
  const before = localStorage.getItem('shiro.localList')
  const held = (id, progress) => [id, { id, mediaId: id, status: 'CURRENT', progress, repeat: 0, score: 0, customLists: [], updatedAt: at }]
  localStorage.setItem('shiro.localList', JSON.stringify({ entries: Object.fromEntries([held(81, 10), held(82, 4), held(84, 6)]), events: [], deleted: { 83: at }, clearedAt: 0 }))
  await import('../common/modules/localList/index.js?next-start')
  await new Promise((resolve) => setTimeout(resolve, 20))
  const shown = (id) => mediaCache.value[id].mediaListEntry
  assert.deepEqual([81, 82, 83, 84].map((id) => shown(id)?.progress ?? null), [10, 9, null, 6])
  assert.equal(shown(81).notes, 'mine', 'a note only the copy has stays')
  localStorage.setItem('shiro.localList', before)
  cache._localEntryLookup = localMediaListEntry
}

// A MyAnimeList list just read puts its entries on the shows the app holds; a read that failed changes nothing.
const malRow = (id, progress) => ({ node: { id, my_list_status: { status: 'completed', score: 9, num_episodes_watched: progress, is_rewatching: false, num_times_rewatched: 1 } } })
cache.fillListEntries({ data: { MediaList: [malRow(1, 12)] } })
assert.deepEqual([mediaCache.value[1].mediaListEntry.status, mediaCache.value[1].mediaListEntry.progress, mediaCache.value[1].mediaListEntry.score, mediaCache.value[1].mediaListEntry.repeat], ['COMPLETED', 12, 9, 1])
cache.fillListEntries({ errors: [{ message: 'no answer' }] })
assert.equal(mediaCache.value[1].mediaListEntry.progress, 12)

// Playback of an airing show nobody gives an episode count: caught up is no end, and the next episode is saved too.
globalThis.fetch = async () => { throw new Error('local-list-wiring selftest: no network') }
const { settings } = await import('@/modules/settings.js')
const { defaults } = await import('../common/modules/util.js')
settings.value = { ...structuredClone(defaults), ...settings.value, rssFeedsNew: [], customSections: [], homeSections: [] }
await import('../common/modules/sections.js') // first: helper.js and it import each other
const { default: Helper } = await import('../common/modules/providers/helper.js')
const airing = { id: 70, idMal: 70, title: { userPreferred: 'Long Runner' }, status: 'RELEASING', format: 'TV', episodes: null, streamingEpisodes: [] }
const aired = (count) => ({ nodes: [{ episode: count, airingAt: Math.floor(Date.now() / 1000) - 3600 }] })
const playTo = async (show, episode) => {
  mediaCache.update((c) => ({ ...c, [show.id]: { ...c[show.id], ...show } }))
  await Helper.updateEntry({ media: show, episode })
  const entry = localList.get(show.id)
  return [entry?.status, entry?.progress]
}
assert.deepEqual(await playTo({ ...airing, airingSchedule: aired(382) }, 382), ['CURRENT', 382])
assert.deepEqual(await playTo({ ...airing, airingSchedule: aired(383) }, 383), ['CURRENT', 383])
assert.deepEqual(await playTo({ ...airing, airingSchedule: { nodes: [] } }, 384), ['CURRENT', 384], 'with no schedule either, the viewer\'s own progress is no limit')
assert.deepEqual(await playTo({ ...airing, id: 71, idMal: 71, status: 'FINISHED', episodes: 12 }, 12), ['COMPLETED', 12])
assert.deepEqual(await playTo({ ...airing, id: 73, idMal: 73, episodes: 12, airingSchedule: aired(12) }, 12), ['COMPLETED', 12], 'the finale on the day it airs')
assert.equal((await playTo({ ...airing, id: 72, idMal: 72, status: 'FINISHED', episodes: 12 }, 13))[0], undefined, 'past a known end is still refused')
// A show on hold or cancelled has episodes that aired: they count, without a known number of them as well.
const stopped = { ...airing, airingSchedule: { nodes: [] } }
assert.deepEqual(await playTo({ ...stopped, id: 74, idMal: 74, status: 'HIATUS' }, 2), ['CURRENT', 2])
assert.deepEqual(await playTo({ ...stopped, id: 75, idMal: 75, status: 'CANCELLED' }, 3), ['CURRENT', 3])
assert.deepEqual(await playTo({ ...stopped, id: 76, idMal: 76, status: 'CANCELLED', episodes: 12 }, 4), ['CURRENT', 4])
assert.equal((await playTo({ ...stopped, id: 77, idMal: 77, status: 'CANCELLED', episodes: 12 }, 13))[0], undefined)
assert.equal((await playTo({ ...stopped, id: 78, idMal: 78, status: 'FINISHED', format: 'MOVIE' }, 2))[0], undefined, 'the 2 of a film is in its name')
// With an episode 0 in its count, that one is the first; a recap between two episodes is none.
const withZero = { ...stopped, id: 79, idMal: 79, status: 'FINISHED', episodes: 13, streamingEpisodes: [{ title: 'Episode 0 - Pre' }] }
assert.deepEqual([await playTo(withZero, 0), await playTo(withZero, 1), await playTo(withZero, 1.5), await playTo(withZero, 12)], [['CURRENT', 1], ['CURRENT', 2], ['CURRENT', 2], ['COMPLETED', 13]])
assert.equal((await playTo({ ...stopped, id: 80, idMal: 80, status: 'HIATUS' }, 7.5))[0], undefined)

// A row of the list kept here, and a search in it: shows MyAnimeList does not have are there, and every title of a show finds it.
{
  const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
  const real = anilistClient.searchIDS
  const asked = []
  anilistClient.searchIDS = async (variables) => { asked.push(variables); return { data: { Page: { pageInfo: {}, media: [...variables.id].reverse().map((id) => ({ id })) } } } }
  const rows = [[901, { userPreferred: 'Shingeki no Kyojin', romaji: 'Shingeki no Kyojin', english: 'Attack on Titan' }, 16498], [902, { userPreferred: 'Only Here', romaji: 'Koko Dake' }, null]]
  mediaCache.update((c) => ({ ...c, ...Object.fromEntries(rows.map(([id, title, idMal]) => [id, { id, idMal, title }])) }))
  for (const [id] of rows) await localClient.entry({ id, status: 'PLANNING' })
  const all = (await localClient.userLists.value).data.MediaList.filter(({ node }) => [901, 902].includes(node.anilist_id))
  const found = async (variables) => { const res = await Helper.getPaginatedMediaList(1, 50, variables, all); return res.data?.Page.media.map(({ id }) => id) ?? [] }
  assert.deepEqual((await found({ sort: 'POPULARITY_DESC' })).sort(), [901, 902])
  assert.deepEqual(await found({ sort: 'UPDATED_TIME_DESC' }), all.map(({ node }) => node.anilist_id), 'in the order of the list')
  assert.deepEqual(await found({ search: 'Attack on Titan' }), [901])
  assert.deepEqual(await found({ search: 'Koko Dake' }), [902])
  assert.ok(asked.every(({ idMal }) => !idMal))
  anilistClient.searchIDS = real
  for (const [id] of rows) await localClient.delete({ idAni: id })
}

// The Library signed out with shows the app holds no data of: drawn with what the list has of them while AniList is slow, and drawn
// again when they came. AniList not answering is asked once, not for every page of a long list.
{
  const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
  const { loadLibraryLists } = await import('../common/modules/library/lists.js')
  const real = anilistClient.searchIDS
  const ids = Array.from({ length: 120 }, (_, i) => 5000 + i)
  localList.entryAll(ids.map((id) => ({ id, status: 'PAUSED', meta: { title: { userPreferred: `Kept ${id}` } } })))
  let calls = 0
  let answer
  anilistClient.searchIDS = () => { calls++; return new Promise((resolve) => { answer = resolve }) }
  const start = Date.now()
  const drawn = await loadLibraryLists()
  assert.ok(Date.now() - start < 6_000)
  assert.equal(drawn.PAUSED.find(({ id }) => id === 5000).title.userPreferred, 'Kept 5000')
  let arrived
  const redraw = new Promise((resolve) => { arrived = resolve })
  const stop = localList.onChange(({ source }) => { if (source === 'shows') arrived() })
  mediaCache.update((c) => ({ ...c, 5000: { id: 5000, title: { userPreferred: 'From AniList' } } }))
  answer({ data: { Page: { media: [] } }, fromFallback: true })
  await redraw
  stop()
  assert.equal(calls, 1)
  anilistClient.searchIDS = async () => ({ data: null, errors: [{}] })
  assert.equal((await loadLibraryLists()).PAUSED.find(({ id }) => id === 5000).title.userPreferred, 'From AniList')
  await new Promise((resolve) => setTimeout(resolve, 20))
  anilistClient.searchIDS = real
  for (const id of ids) await localClient.delete({ idAni: id })
}

// The list deleted on another device, with a show added there since: the shows it held are marked on none of this device's screens.
assert.ok(mediaCache.value[1].mediaListEntry && mediaCache.value[70].mediaListEntry)
const cleared = Math.floor(Date.now() / 1000) + 100
localList.merge({ clearedAt: cleared, deleted: {}, entries: { 2: { mediaId: 2, status: 'CURRENT', progress: 1, updatedAt: cleared + 1 } } })
assert.deepEqual([1, 70, 2].map((id) => mediaCache.value[id].mediaListEntry?.progress ?? null), [null, null, 1])

// "Reset History" stays reset: neither the positions nor the remembered downloads come back with the next one saved. Nothing was stored
// before, as in the first session of a new install.
const { setAnimeProgress, getAllAnimeProgress } = await import('../common/modules/anime/animeprogress.js')
const { setHash, getId } = await import('../common/modules/anime/animehash.js')
setAnimeProgress({ mediaId: 1, episode: 1, currentTime: 100, safeduration: 1000 })
setHash('a'.repeat(40), { mediaId: 1, episode: 1, parseObject: {} })
await cache.resetHistory()
setAnimeProgress({ mediaId: 2, episode: 4, currentTime: 50, safeduration: 1000 })
setHash('b'.repeat(40), { mediaId: 2, episode: 4, parseObject: {} })
assert.deepEqual(getAllAnimeProgress().map((p) => p.mediaId), [2])
assert.equal(getId('a'.repeat(40), {}, true), null)
assert.deepEqual(cache.getEntry(caches.HISTORY, 'animeResolvedHash').map(({ hash }) => hash), ['b'.repeat(40)])

// A paired PC still has the old positions and sends them again, also after a restart: they stay away, one watched there since comes.
{
  const { mergeRemoteAnimeProgress } = await import('../common/modules/anime/animeprogress.js')
  const resetAt = cache.getEntry(caches.HISTORY, 'historyResetAt')
  const sent = (mediaId, updatedAt) => ({ mediaId, episode: 1, currentTime: 9, safeduration: 100, updatedAt })
  mergeRemoteAnimeProgress([sent(61, resetAt - 5_000), sent(62, resetAt + 5_000)])
  assert.deepEqual(getAllAnimeProgress().map((p) => p.mediaId).sort(), [2, 62])
  assert.equal(await cache.read(caches.HISTORY, 'historyResetAt'), resetAt, 'known at the next start')
}

// Signing in takes the remembered downloads along, the viewer's own corrections first.
setHash('c'.repeat(40), { mediaId: 3, episode: 1, fileHash: 'f1', locked: true, parseObject: {} })
const guestHashes = structuredClone(cache.getEntry(caches.HISTORY, 'animeResolvedHash'))

// Accounts taken over from the PC: which profiles to also update is there at the next start, read from that account's own storage.
const { applyRemoteAccountsSnapshot } = await import('../common/modules/settings.js')
const account = (id) => ({ token: `t${id}`, viewer: { data: { Viewer: { id, name: `V${id}`, avatar: { medium: 'a' } } } } })
const applied = await applyRemoteAccountsSnapshot({ alToken: account(7), profiles: [account(8)], sync: ['anilist:8'] })
assert.deepEqual([applied.ok, applied.changed], [true, true])
assert.equal(cache.cacheID, 'anilist:7')
assert.deepEqual(await cache.read(caches.GENERAL, 'sync'), ['anilist:8'])
assert.deepEqual(await cache.read(caches.HISTORY, 'animeResolvedHash'), guestHashes, 'a list, as it was')
// An account that has its own: both are kept, file by file.
const other = (files) => ({ hash: 'C'.repeat(40), mediaId: 9, updatedAt: Date.now() + 1000, files })
await cache.writeTo('anilist:9', caches.HISTORY, 'animeResolvedHash', [other([{ fileHash: 'f1', mediaId: 9, updatedAt: Date.now() + 1000 }, { fileHash: 'f2', mediaId: 9, updatedAt: 1 }]), { hash: 'd'.repeat(40), files: [] }])
await cache.abandon('anilist:9', { preserveOld: true })
const both = await cache.read(caches.HISTORY, 'animeResolvedHash')
assert.deepEqual(both.map(({ hash }) => hash[0].toLowerCase()).sort(), ['b', 'c', 'd'])
assert.deepEqual(both.find(({ hash }) => /^c/i.test(hash)).files.map(({ fileHash, mediaId }) => [fileHash, mediaId]), [['f1', 3], ['f2', 9]])
// An account whose storage could not be read whole: nothing it has is written over, and what could be read is used.
const realGetAll = IDBObjectStore.prototype.getAll
const realGet = IDBObjectStore.prototype.get
const realKeys = IDBObjectStore.prototype.getAllKeys
await cache.writeTo('anilist:31', caches.GENERAL, 'settings', { mine: 1 })
await cache.writeTo('anilist:31', caches.GENERAL, 'volume', 5)
await cache.writeTo('anilist:31', caches.HISTORY, 'animeEpisodeProgress', [{ mediaId: 1, episode: 1, currentTime: 9, updatedAt: 9 }])
const ofAccount = (store) => store.transaction.db.name === 'anilist:31'
IDBObjectStore.prototype.getAll = function () { if (ofAccount(this)) throw new Error('damaged'); return realGetAll.apply(this, arguments) }
IDBObjectStore.prototype.get = function (key) { if (ofAccount(this) && key === 'settings') throw new Error('damaged'); return realGet.apply(this, arguments) }
IDBObjectStore.prototype.getAllKeys = function () { if (ofAccount(this) && this.name === 'history') throw new Error('damaged'); return realKeys.apply(this, arguments) }
cache.setEntry(caches.GENERAL, 'settings', { guest: 1 })
cache.setEntry(caches.GENERAL, 'volume', 1)
cache.setEntry(caches.GENERAL, 'onlyGuest', 7)
cache.setEntry(caches.HISTORY, 'animeEpisodeProgress', [{ mediaId: 2, episode: 2, currentTime: 1, updatedAt: 1 }])
await cache.abandon('anilist:31', { preserveOld: true })
Object.assign(IDBObjectStore.prototype, { getAll: realGetAll, get: realGet, getAllKeys: realKeys })
assert.deepEqual(await cache.read(caches.GENERAL, 'settings'), { mine: 1 }, 'the one that could not be read')
assert.equal(await cache.read(caches.GENERAL, 'volume'), 5, 'one that could')
assert.equal(await cache.read(caches.GENERAL, 'onlyGuest'), 7, 'what the account does not have comes along')
assert.deepEqual((await cache.read(caches.HISTORY, 'animeEpisodeProgress')).map(({ mediaId }) => mediaId), [1], 'a store that could not be read at all')

// An install where signing in had already stored it as no list starts with an empty one, and keeps what comes after.
await cache.writeTo('anilist:7', caches.HISTORY, 'animeResolvedHash', {})
localStorage.setItem('ALviewer', JSON.stringify(account(7)))
const restarted = (await import('../common/modules/cache.js?restart')).cache
await restarted.isReady
assert.equal(restarted.cacheID, 'anilist:7')
assert.deepEqual(restarted.getEntry(caches.HISTORY, 'animeResolvedHash'), [])

// A start at which part of the storage could not be read: what failed is still stored afterwards, and the app starts all the same.
const stays = [[caches.GENERAL, 'settings', { mine: 1 }], [caches.GENERAL, 'sync', ['anilist:8']], [caches.GENERAL, 'volume', 5], [caches.NOTIFICATIONS, 'lastAni', 77]]
const startWith = async (name, { broken }) => {
  for (const [store, key, value] of stays) await cache.writeTo('anilist:41', store, key, value)
  localStorage.setItem('ALviewer', JSON.stringify(account(41)))
  const ofThis = (store) => store.transaction.db.name === 'anilist:41'
  const realClear = IDBObjectStore.prototype.clear
  let cleared = 0
  IDBObjectStore.prototype.getAll = function () { if (ofThis(this)) throw new Error('busy'); return realGetAll.apply(this, arguments) }
  IDBObjectStore.prototype.get = function (key) { if (ofThis(this) && broken.includes(key)) throw new Error('busy'); return realGet.apply(this, arguments) }
  IDBObjectStore.prototype.clear = function () { if (ofThis(this)) cleared++; return realClear.apply(this, arguments) }
  const started = (await import(`../common/modules/cache.js?${name}`)).cache
  await started.isReady
  Object.assign(IDBObjectStore.prototype, { getAll: realGetAll, get: realGet, clear: realClear })
  return { started, cleared }
}
for (const broken of [['settings', 'sync'], ['settings', 'sync', 'volume', 'lastAni']]) {
  const { started, cleared } = await startWith(`partly-${broken.length}`, { broken })
  assert.equal(cleared, 0, 'nothing is emptied to be put back: closed in between, all of it would be gone')
  assert.ok(started.isUnread(caches.GENERAL, 'settings') && started.isUnread(caches.GENERAL, 'sync'), 'settings.js is told')
  assert.equal(started.isUnread(caches.GENERAL, 'volume'), broken.includes('volume'))
  if (!broken.includes('volume')) assert.equal(started.getEntry(caches.GENERAL, 'volume'), 5, 'what could be read is used')
  started.setEntry(caches.GENERAL, 'sync', started.getEntry(caches.GENERAL, 'sync')) // as settings.js does at every start
  started.setEntry(caches.GENERAL, 'other', 1)
  await started.flush()
  for (const [store, key, value] of stays) assert.deepEqual(await started.read(store, key), value, `${key} is still there`)
  started.setEntry(caches.GENERAL, 'sync', ['anilist:9'])
  await started.flush()
  assert.deepEqual(await started.read(caches.GENERAL, 'sync'), ['anilist:9'], 'a choice made now is saved')
}

// What an older version stored under the account's number alone is taken over whole: also when the last start was stopped after the
// settings, or could not read all of it.
{
  const startAs = async (id, name) => {
    localStorage.setItem('ALviewer', JSON.stringify(account(id)))
    const started = (await import(`../common/modules/cache.js?${name}`)).cache
    await started.isReady
    return started
  }
  const positions = (started) => (started.getEntry(caches.HISTORY, 'animeEpisodeProgress') || []).map(({ mediaId }) => mediaId)
  const older = async (id) => {
    await cache.writeTo(String(id), caches.GENERAL, 'settings', { mine: id })
    await cache.writeTo(String(id), caches.HISTORY, 'animeEpisodeProgress', [{ mediaId: id, episode: 1, updatedAt: 5 }])
  }
  await older(51)
  await cache.writeTo('anilist:51', caches.GENERAL, 'settings', { mine: 51 })
  assert.deepEqual(positions(await startAs(51, 'stopped')), [51])
  await older(52)
  IDBObjectStore.prototype.getAll = function () { if (this.transaction.db.name === '52' && this.name === 'history') throw new Error('busy'); return realGetAll.apply(this, arguments) }
  const first = await startAs(52, 'busy')
  IDBObjectStore.prototype.getAll = realGetAll
  assert.deepEqual([first.getEntry(caches.GENERAL, 'settings'), positions(first)], [{ mine: 52 }, []])
  first.setEntry(caches.HISTORY, 'animeEpisodeProgress', [{ mediaId: 1, episode: 1, updatedAt: 9 }])
  await first.flush()
  assert.deepEqual(positions(await startAs(52, 'again')).sort(), [1, 52], 'what was watched meanwhile stays')
  await cache.writeTo('anilist:52', caches.HISTORY, 'animeEpisodeProgress', [])
  assert.deepEqual(positions(await startAs(52, 'done')), [], 'moved once')
}

// Signing out or to another account: the downloads and saved episodes of this device go along, to one list only. Lists and history do not.
{
  // Each change of account ends this start of the app, so each is made by settings.js loaded anew.
  let starts = 0
  const startedAs = async (id, { folder, saved = [] } = {}) => {
    if (id) localStorage.setItem('ALviewer', JSON.stringify(account(id)))
    else localStorage.removeItem('ALviewer')
    localStorage.setItem('profiles', JSON.stringify(saved.map(account)))
    cache.cacheID = id ? `anilist:${id}` : 'default'
    const app = await import(`../common/modules/settings.js?account-${++starts}`)
    app.settings.value = { ...app.settings.value, torrentPathNew: folder, downloadFolderAsked: !!folder }
    return app
  }
  /** Signed out, in the app that is running: what it holds is stored as well. */
  const guestHolds = async (stored) => {
    cache.cacheID = 'default'
    for (const [key, value] of Object.entries({ completedTorrents: [], offlineRemoteEpisodes: {}, ...stored })) cache.setEntry(caches.GENERAL, key, value)
    await cache.flush()
    await put('default', stored)
  }
  const signedIn = () => [localStorage.getItem('ALviewer'), localStorage.getItem('profiles')].map((text) => JSON.parse(text)).map((one) => Array.isArray(one) ? one.map(({ token }) => token) : one?.token)
  const { TORRENT } = await import('../common/modules/bridge.js')
  const hadLocation = globalThis.location
  globalThis.location = { reload () {} }
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((one) => one.repeat(40))
  const keys = ['stagingTorrents', 'seedingTorrents', 'completedTorrents', 'loadedTorrent', 'offlineRemoteEpisodes']
  const put = async (id, stored) => { for (const [key, value] of Object.entries({ stagingTorrents: [], seedingTorrents: [], completedTorrents: [], loadedTorrent: {}, offlineRemoteEpisodes: {}, ...stored })) await cache.writeTo(id, caches.GENERAL, key, value) }
  const held = async (id) => { const stored = await cache.storedGeneral(id); return keys.map((key) => stored[key]) }
  const nothing = [[], [], [], {}, {}]
  const episode = { x1: { id: 'x1', relPath: 'ShiroOffline/x1.mkv', savedAt: 1 } }
  const historyOf = async (id) => JSON.stringify(await (async () => { cache.cacheID = id; return cache.read(caches.HISTORY, 'animeEpisodeProgress') })())

  // The starts above still store things of the guest a moment later: on a busy computer that came over what is put there now.
  cache.cacheID = 'default'
  await cache.flush()
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  await cache.flush()
  // Signed out, to a guest without a folder: it gets the one the downloads are known in.
  await cache.writeTo('default', caches.GENERAL, 'settings', { playerSeek: 9 })
  await put('default', {})
  await put('anilist:7', { stagingTorrents: [a], seedingTorrents: [b], loadedTorrent: { infoHash: c }, offlineRemoteEpisodes: episode })
  const guestHistory = await historyOf('default')
  await (await startedAs(7, { folder: 'D:/dl' })).swapProfiles(null)
  assert.deepEqual(await held('default'), [[a], [b], [], { infoHash: c }, episode])
  assert.deepEqual(await held('anilist:7'), nothing, 'not in two lists: one removed signed out would come back')
  const guest = (await cache.storedGeneral('default')).settings
  assert.deepEqual([guest.torrentPathNew, guest.playerSeek], ['D:/dl', 9])
  assert.equal(await historyOf('default'), guestHistory)

  // Signed in again, to an account with a download of its own in the player: the other one is listed.
  await put('anilist:7', { loadedTorrent: { infoHash: d }, completedTorrents: [b] })
  await cache.writeTo('anilist:7', caches.GENERAL, 'settings', { torrentPathNew: 'D:/dl' })
  await cache.moveDownloads('default', 'anilist:7')
  assert.deepEqual(await held('anilist:7'), [[a], [b], [b, c], { infoHash: d }, episode])
  assert.deepEqual(await held('default'), nothing)

  // Another account with another download folder: the engine is told first. While it cannot be, the downloads stay, listed where it knows them.
  await cache.writeTo('anilist:8', caches.GENERAL, 'settings', { torrentPathNew: 'E:/other' })
  await put('anilist:8', {})
  await (await startedAs(7, { folder: 'D:/dl' })).swapProfiles(account(8))
  assert.deepEqual(await held('anilist:8'), [[], [], [], {}, episode])
  assert.deepEqual((await held('anilist:7')).slice(0, 4), [[a], [b], [b, c], { infoHash: d }])
  const told = []
  const app = await startedAs(7, { folder: 'D:/dl' })
  const stop = app.settings.subscribe((value) => told.push(value.torrentPathNew))
  TORRENT.isPortReady = () => true
  await app.swapProfiles(account(8))
  stop()
  assert.equal(told.at(-1), 'E:/other')
  assert.deepEqual(await held('anilist:8'), [[a], [b], [b, c], { infoHash: d }, episode])
  await cache.flush()
  assert.equal(cache.getEntry(caches.GENERAL, 'settings').torrentPathNew, 'D:/dl', 'the folder of the next account is not stored for this one')

  // Signed in from signed-out use, to an account that was here before and never chose a folder: it gets the one the downloads are in.
  for (const isReady of [true, false]) {
    TORRENT.isPortReady = () => isReady
    const id = isReady ? 21 : 22
    await cache.writeTo(`anilist:${id}`, caches.GENERAL, 'settings', { playerSeek: 9 })
    await put(`anilist:${id}`, {})
    await guestHolds({ completedTorrents: [a] })
    await (await startedAs(null, { folder: 'D:/dl' })).swapProfiles(account(id), true)
    assert.equal((await cache.storedGeneral(`anilist:${id}`)).settings.torrentPathNew, 'D:/dl')
    assert.deepEqual([(await held(`anilist:${id}`))[2], (await held('default'))[2]], [[a], []])
  }
  // One that has another folder, with the engine out of reach: they stay on the signed-out list, known where they are.
  await cache.writeTo('anilist:23', caches.GENERAL, 'settings', { torrentPathNew: 'E:/other' })
  await put('anilist:23', {})
  await guestHolds({ completedTorrents: [a] })
  await (await startedAs(null, { folder: 'D:/dl' })).swapProfiles(account(23), true)
  assert.deepEqual([(await held('anilist:23'))[2], (await held('default'))[2]], [[], [a]])

  // Pressed twice: one change of account.
  {
    await put('default', {})
    const out = await startedAs(7, { saved: [8, 9] })
    await Promise.all([out.swapProfiles(null), out.swapProfiles(null)])
    await out.swapProfiles(null)
    assert.deepEqual(signedIn(), ['t8', ['t9']])
    const over = await startedAs(7, { saved: [8, 9] })
    await Promise.all([over.swapProfiles(account(8)), over.swapProfiles(account(9))])
    assert.deepEqual(signedIn(), ['t8', ['t7', 't9']])
  }

  // To an account not opened since an older version: its storage is still under its number alone. What goes along is written into the new
  // one first, and that was taken for "moved": the account started on the default settings, and its waiting changes were never sent.
  {
    const waits = (mediaId, more) => ({ type: 'entry', mediaId, variables: { id: mediaId, episode: 3 }, progressBefore: 2, executed: false, queuedAt: 1, ...more })
    const older = async (id) => {
      const stored = { settings: { playerSeek: 30, cards: 'full', torrentPathNew: 'D:/dl', seasonal: { groups: ['Mine'] } }, sync: ['anilist:8'], syncQueueAni: JSON.stringify([waits(1), waits(2), waits(3, { type: 'delete' })]), completedTorrents: [b], libraryDiskMap: { x: 1 } }
      for (const [key, value] of Object.entries(stored)) await cache.writeTo(String(id), caches.GENERAL, key, value)
      await cache.writeTo(String(id), caches.HISTORY, 'animeEpisodeProgress', [{ mediaId: id, episode: 1, updatedAt: 5 }])
    }
    const nextStart = async (id) => {
      localStorage.setItem('ALviewer', JSON.stringify(account(id)))
      const next = (await import(`../common/modules/cache.js?next-${id}-${++starts}`)).cache
      await next.isReady
      const get = (key) => next.getEntry(caches.GENERAL, key)
      const queue = get('syncQueueAni')
      return { next, get, queue: (typeof queue === 'string' ? JSON.parse(queue) : queue).map(({ mediaId }) => mediaId), watched: next.getEntry(caches.HISTORY, 'animeEpisodeProgress').map(({ mediaId }) => mediaId) }
    }
    const waysThere = {
      61: async () => (await startedAs(7, { folder: 'D:/dl' })).swapProfiles(account(61)),
      62: async () => (await startedAs(null, { folder: 'D:/dl' })).swapProfiles(account(62), true),
      63: async () => (await startedAs(null, { folder: 'D:/dl' })).applyRemoteAccountsSnapshot({ alToken: account(63), sync: [] })
    }
    for (const [id, go] of Object.entries(waysThere)) {
      await older(id)
      await guestHolds({ completedTorrents: [a], offlineRemoteEpisodes: episode })
      await put('anilist:7', { completedTorrents: [a], offlineRemoteEpisodes: episode })
      await go()
      const { get, queue, watched } = await nextStart(id)
      assert.deepEqual([get('settings').playerSeek, get('settings').cards, get('settings').torrentPathNew], [30, 'full', 'D:/dl'], `${id}: its own settings`)
      assert.deepEqual(queue, [1, 2, 3], `${id}: its waiting changes`)
      assert.ok(watched.includes(id), `${id}: its watch history`)
      assert.deepEqual([get('completedTorrents').sort(), get('offlineRemoteEpisodes')], [[a, b], episode], `${id}: what came along is there too`)
    }

    // An install that went through that already, and was used since: what was chosen since stays, everything else comes back. Once.
    const { defaults } = await import('../common/modules/util.js')
    const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')
    const { defaultHomeSections } = await import('../common/modules/olderStorage.js')
    for (const [id, folder] of [[64, 'D:/dl'], [65, 'F:/new']]) {
      await older(id)
      const began = { ...structuredClone(defaults), homeSections: defaultHomeSections(null), seasonal: structuredClone(DEFAULT_SEASONAL), settingsMovesDone: ['all'], torrentPathNew: folder, downloadFolderAsked: true, cards: 'small', playerVideoGamma: 4 }
      for (const [key, value] of Object.entries({ settings: began, sync: [], syncQueueAni: [waits(2, { variables: { id: 2, episode: 7 } })], completedTorrents: [a], legacyStorageMoved: true })) await cache.writeTo(`anilist:${id}`, caches.GENERAL, key, value)
      await cache.writeTo(`anilist:${id}`, caches.HISTORY, 'animeEpisodeProgress', [{ mediaId: 1, episode: 1, updatedAt: 9 }])
      const { next, get, queue, watched } = await nextStart(id)
      const settings = get('settings')
      assert.deepEqual([settings.playerSeek, settings.cards, settings.playerVideoGamma, settings.seasonal.groups, settings.settingsMovesDone], [30, 'full', 4, ['Mine'], undefined])
      assert.equal(settings.torrentPathNew, folder, 'the folder the downloads listed here are in')
      assert.deepEqual(get('completedTorrents').sort(), folder === 'D:/dl' ? [a, b] : [a], 'the older ones only where the engine finds them')
      assert.deepEqual([queue, get('sync'), watched.sort()], [[1, 2], ['anilist:8'], [1, id]])
      assert.equal(get('syncQueueAni')[1].variables.episode, 7, 'the newer change of a show stands')
      next.setEntry(caches.GENERAL, 'settings', { ...settings, playerSeek: 5 })
      await next.flush()
      assert.equal((await nextStart(id)).get('settings').playerSeek, 5, 'not again')
    }
    // One whose move did run keeps what it has, also a setting put back to how it comes.
    await older(66)
    for (const [key, value] of Object.entries({ settings: { playerSeek: 5 }, sync: [], syncQueueAni: [], completedTorrents: [], libraryDiskMap: {}, legacyStorageMoved: true })) await cache.writeTo('anilist:66', caches.GENERAL, key, value)
    const kept = await nextStart(66)
    assert.deepEqual([kept.get('settings').playerSeek, kept.queue, kept.get('completedTorrents'), kept.watched], [5, [], [], []])
    // The older storage cannot be read at the moment: nothing is written into the new one, and the next start takes it over.
    await older(67)
    await put('anilist:7', { completedTorrents: [a] })
    IDBObjectStore.prototype.getAll = function () { if (this.transaction.db.name === '67' && this.name === 'general') throw new Error('busy'); return realGetAll.apply(this, arguments) }
    await (await startedAs(7, { folder: 'D:/dl' })).swapProfiles(account(67))
    IDBObjectStore.prototype.getAll = realGetAll
    assert.deepEqual((await held('anilist:7'))[2], [a], 'the downloads stay')
    assert.equal((await nextStart(67)).get('settings').playerSeek, 30)
    // Only its older watch history cannot be read: it comes at the next start, beside what was watched since.
    await older(68)
    for (const [key, value] of Object.entries({ settings: { playerSeek: 5 }, legacyStorageMoved: true })) await cache.writeTo('anilist:68', caches.GENERAL, key, value)
    await cache.writeTo('anilist:68', caches.HISTORY, 'animeEpisodeProgress', [{ mediaId: 1, episode: 1, updatedAt: 9 }])
    IDBObjectStore.prototype.getAll = function () { if (this.transaction.db.name === '68' && this.name === 'history') throw new Error('busy'); return realGetAll.apply(this, arguments) }
    const without = await nextStart(68)
    IDBObjectStore.prototype.getAll = realGetAll
    assert.deepEqual([without.get('libraryDiskMap'), without.watched], [{ x: 1 }, [1]])
    assert.deepEqual((await nextStart(68)).watched.sort(), [1, 68])
  }
  globalThis.location = hadLocation
}

// The app closed right after a notification came or was read: the Inbox is stored with the queue it came from, and nothing after the close.
{
  const realTimeout = globalThis.setTimeout
  const waits = []
  globalThis.setTimeout = (fn, ms, ...rest) => { if (ms === 15_000) { waits.push(fn); return { unref () {} } } return realTimeout(fn, ms, ...rest) }
  const notices = await import('../common/modules/notification/manager.js')
  const stored = async (key) => (await cache.read(caches.NOTIFICATIONS, key) || [])
  cache.cacheID = 'default'
  notices.queueNotification({ id: 8, title: 'Show', episode: 4, timestamp: 2, click_action: 'TORRENT' })
  waits.at(-1)()
  globalThis.setTimeout = realTimeout
  await cache.flush()
  assert.deepEqual([(await stored('notifications')).map(({ id }) => id), await stored('incomingNotifications')], [[8], []])
  notices.localNotifications.update((list) => list.map((one) => ({ ...one, read: true })))
  await cache.flush()
  assert.equal((await stored('notifications'))[0].read, true)
}

// An imported list: no answer is not "no such show".
{
  const { lookUpShow, importMessage } = await import('../common/components/localList/lookUpShow.js')
  const answers = [[{ data: { Media: { id: 4 } } }, 4, true], [{ data: { Media: null }, errors: [{ status: 404, message: 'Not Found.' }] }, null, true], [{ data: null, errors: [{ status: 0, message: 'AniList did not answer. Try again in a minute.' }] }, null, false], [{ data: { Media: null }, fromFallback: true }, null, false], [null, null, false]]
  for (const [answer, id, isAnswered] of answers) {
    const got = await lookUpShow(async () => answer)
    assert.deepEqual([got.media?.id ?? null, got.isAnswered], [id, isAnswered], JSON.stringify(answer))
  }
  assert.equal((await lookUpShow(async () => { throw new Error('offline') })).isAnswered, false)
  const unsaved = importMessage({ imported: 3, unknown: 0, unanswered: 0, unsaved: 2 })
  assert.ok(unsaved.kind === 'warning' && /2 shows could not be saved/.test(unsaved.description))
  // A file of 120 shows known by their MyAnimeList ids only: three questions, each answer saved as it comes. AniList stopping halfway, or
  // the device running full, leaves what came before.
  const { importItems } = await import('../common/modules/localList/importList.js')
  const file = Array.from({ length: 120 }, (_, i) => ({ mediaId: null, idMal: i + 1, title: `Show ${i + 1}`, status: 'COMPLETED', progress: 12, score: 8 }))
  const bring = async (items, o = {}) => {
    const run = { kept: [], saves: 0, questions: 0, single: 0, progress: [] }
    run.counts = await importItems(items, {
      held: () => null,
      findByMal: async (ids) => { run.questions++; return new Map(ids.map((id) => [id, { id: id + 1000 }])) },
      findOne: async () => { run.single++; return { media: null, isAnswered: true } },
      load: async () => true,
      metaOf: () => null,
      keep: (list) => { run.saves++; run.kept.push(...list); return true },
      onProgress: (done, total) => run.progress.push([done, total]),
      ...o
    })
    return run
  }
  const whole = await bring(file)
  assert.deepEqual([whole.counts, whole.questions, whole.saves, whole.single], [{ imported: 120, unknown: 0, unanswered: 0, unsaved: 0 }, 3, 3, 0])
  assert.deepEqual(whole.progress.at(-1), [120, 120])
  assert.deepEqual([whole.kept[0].id, whole.kept[0].score, whole.kept[0].meta], [1001, 80, { idMal: 1, title: { userPreferred: 'Show 1', romaji: 'Show 1' } }])
  const silent = (ids, misses) => { for (const id of ids) misses.set(id, 'unanswered'); return new Map() }
  let asks = 0
  const halfway = await bring(Array.from({ length: 500 }, (_, i) => ({ ...file[0], idMal: i + 1 })), { findByMal: async (ids, misses) => (++asks === 1 ? new Map(ids.map((id) => [id, { id }])) : silent(ids, misses)) })
  assert.deepEqual([halfway.counts, halfway.kept.length, asks], [{ imported: 50, unknown: 0, unanswered: 450, unsaved: 0 }, 50, 4])
  let room = 1
  assert.deepEqual((await bring(file, { keep: () => room-- > 0 })).counts, { imported: 50, unknown: 0, unanswered: 0, unsaved: 70 })
  // One AniList leaves out of many is asked for by itself; the picture kept of a show is not lost to the file's bare title.
  const alone = await bring([file[0]], { findByMal: async (ids, misses) => { misses.set(1, 'none'); return new Map() }, findOne: async () => ({ media: { id: 9 }, isAnswered: true }), metaOf: () => ({ coverImage: { medium: 'https://x/y.jpg' } }) })
  assert.deepEqual([alone.counts.imported, alone.kept[0].id, alone.kept[0].meta.coverImage.medium], [1, 9, 'https://x/y.jpg'])
  assert.deepEqual((await bring(file.slice(0, 60).map((item, i) => ({ ...item, mediaId: i + 1 })))).saves, 1, 'nothing to look up: one save')
  assert.deepEqual([[0, 0, 5], [3, 0, 2], [3, 1, 0], [3, 0, 0]].map(([imported, unknown, unanswered]) => importMessage({ imported, unknown, unanswered }).kind), ['error', 'warning', 'success', 'success'])
}

// Copying says "Copied" only when it was; two exports of one day have two names; "Spoiler control" turned on hides something.
{
  const { copyToClipboard } = await import('../common/modules/lib/clipboard.js')
  const clipboard = (writeText) => Object.defineProperty(globalThis.navigator, 'clipboard', { value: writeText && { writeText }, configurable: true })
  clipboard(async () => {})
  assert.equal(await copyToClipboard('x'), true)
  clipboard(async () => { throw new Error('refused') })
  assert.equal(await copyToClipboard('x'), false)
  clipboard(undefined)
  assert.equal(await copyToClipboard('x'), false)
  const { exportFileName } = await import('../common/modules/util.js')
  assert.equal(exportFileName('shiro-settings', 'json', new Date(2027, 0, 2, 3, 4, 5)), 'shiro-settings-2027-01-02-030405.json')
  const { spoilerStatusFor } = await import('../common/modules/settingsOptions.js')
  assert.ok(['CURRENT', 'PLANNING', 'NOTONLIST'].every((status) => spoilerStatusFor('minimal', []).includes(status)))
  assert.deepEqual([spoilerStatusFor('strict', ['PAUSED']), spoilerStatusFor('off', ['PAUSED'])], [['PAUSED'], []])
}

// Leaving a format out of a list leaves it out.
Helper.isAniAuth = () => true
const listed = ['TV', 'OVA', 'ONA'].map((format, i) => ({ media: { id: i + 1, idMal: i + 1, format, genres: [], tags: [], title: { userPreferred: format } } }))
const shownFormats = async (format_not) => (await Helper.getPaginatedMediaList(1, 50, { sort: 'UPDATED_TIME_DESC', format_not }, listed)).data.Page.media.map(({ format }) => format)
assert.deepEqual([await shownFormats(['OVA']), await shownFormats('OVA'), await shownFormats([])], [['TV', 'ONA'], ['TV', 'ONA'], ['TV', 'OVA', 'ONA']])

// Left-out genres and tags are left out of a list too, and a show read without its tags is asked about, not failed on.
const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
const row = (id, genres, tags) => ({ media: { id, idMal: id, genres, ...(tags ? { tags: tags.map((name) => ({ name })) } : {}), title: { userPreferred: `T${id}` } } })
const rows = [row(9001, ['Action'], ['Isekai']), row(9002, ['Drama'], []), row(9003, ['Action'])]
const asked = []
anilistClient.searchAllIDS = async ({ id }) => { asked.push(...id); return { data: { Page: { media: [{ id: 9003, tags: [{ name: 'Isekai' }, { name: 'Magic' }] }] } } } }
const left = async (filter) => (await Helper.getPaginatedMediaList(1, 50, { sort: 'UPDATED_TIME_DESC', ...filter }, rows)).data?.Page.media.map(({ id }) => id) ?? []
assert.deepEqual([await left({ genre_not: ['Action'] }), asked], [[9002], []], 'no tag chosen: nothing is asked')
assert.deepEqual([await left({ tag: ['Isekai'] }), await left({ tag_not: ['Magic'] }), await left({ tag: ['Isekai'], genre_not: ['Action'] })], [[9001, 9003], [9001, 9002], []])
assert.deepEqual([...new Set(asked)], [9003])

// A change made offline is on the stored list too, for a start while still offline; what anyone else answers while offline is not stored.
{
  const key = JSON.stringify({ sort: 'UPDATED_TIME_DESC', id: anilistClient.userID?.viewer?.data?.Viewer?.id })
  const shows = [9101, 9102, 9103].map((id) => ({ id, idMal: id, title: { userPreferred: `T${id}` }, mediaListEntry: id === 9103 ? null : { status: 'CURRENT', progress: 1 } }))
  const lists = { data: { MediaListCollection: { lists: [{ status: 'CURRENT', entries: shows.slice(0, 2).map((media) => ({ media })) }] } } }
  cache.updateMedia(shows)
  const online = cache.status
  cache.status = { value: 'online' }
  const expiry = Date.now() + 60_000
  await cache.cacheEntry(caches.USER_LISTS, key, {}, structuredClone(lists), expiry)
  anilistClient.userLists.value = Promise.resolve(lists)
  cache.status = { value: 'offline' }
  await anilistClient.updateListEntry(9101, { status: 'COMPLETED', progress: 12 })
  await anilistClient.updateListEntry(9103, { status: 'PLANNING', progress: 0 })
  await anilistClient.deleteListEntry(9102)
  await new Promise((resolve) => setTimeout(resolve, 20))
  const onList = async () => Object.fromEntries((await cache.cachedEntry(caches.USER_LISTS, key, true)).data.MediaListCollection.lists.map(({ status, entries }) => [status, entries.map(({ media }) => media.id)]))
  assert.deepEqual(await onList(), { CURRENT: [], COMPLETED: [9101], PLANNING: [9103] })
  assert.equal(cache.entryExpiry(caches.USER_LISTS, key), expiry, 'the list is no newer for it: it is read again as before')
  await cache.cacheEntry(caches.USER_LISTS, key, {}, structuredClone(lists), expiry)
  assert.deepEqual((await onList()).COMPLETED, [9101], 'not the viewer\'s own change: not stored offline')
  cache.status = { value: 'online' }
  await cache.cacheEntry(caches.USER_LISTS, key, {}, structuredClone(lists), expiry)
  assert.deepEqual(await onList(), { CURRENT: [9101, 9102] }, 'online, the site\'s list takes its place')
  cache.status = online
}

// A change of one show is stored, and the other shows of the list are neither put back to the list's own copies nor written again. A show
// read again is stored again when it changed, or once its stored age is a day old.
{
  const key = JSON.stringify({ sort: 'UPDATED_TIME_DESC', id: anilistClient.userID?.viewer?.data?.Viewer?.id })
  const shows = [9201, 9202, 9203].map((id) => ({ id, idMal: id, status: 'RELEASING', title: { userPreferred: `T${id}` }, isFavourite: false, mediaListEntry: { status: 'CURRENT', progress: 1 } }))
  const answer = () => ({ data: { MediaListCollection: { lists: [{ status: 'CURRENT', entries: structuredClone(shows).map((media) => ({ media })) }] } } })
  const online = cache.status
  const now = Date.now
  let clock = now()
  Date.now = () => clock
  const stored = (id) => cache.read(caches.MEDIA_CACHE, String(id))
  const read = async () => { anilistClient.userLists.value = Promise.resolve(await cache.cacheEntry(caches.USER_LISTS, key, {}, answer(), clock + 60_000)); await cache.flush() }
  try {
    cache.status = { value: 'online' }
    await read()
    const first = clock
    mediaCache.update((cur) => ({ ...cur, 9202: { ...cur[9202], isFavourite: true } }))
    clock += 1000
    await anilistClient.updateListEntry(9201, { status: 'COMPLETED', progress: 12 })
    await anilistClient.deleteListEntry(9203)
    await new Promise((resolve) => setTimeout(resolve, 20))
    await cache.flush()
    assert.equal(mediaCache.value[9202].isFavourite, true, 'another show keeps its favourite')
    assert.deepEqual([9201, 9202, 9203].map((id) => mediaCache.value[id].cachedAt), [first, first, first], 'no show was read: none is newer')
    const entries = await cache.read(caches.USER_LISTS, 'entries')
    assert.deepEqual([entries[9201].mediaListEntry.progress, entries[9202].isFavourite, entries[9203]], [12, true, undefined], 'stored for the next start')
    const { lists } = (await cache.read(caches.USER_LISTS, key)).data.data.MediaListCollection
    assert.deepEqual(lists.map(({ status, entries }) => [status, entries]), [['CURRENT', [{ media: 9202 }]], ['COMPLETED', [{ media: 9201 }]]])

    // A show dropped from the app's data meanwhile comes back with the list, or the list would lack it after a start.
    await cache.deleteEntry(caches.MEDIA_CACHE, 9202)
    await anilistClient.updateListEntry(9201, { status: 'COMPLETED', progress: 11 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    await cache.flush()
    assert.equal((await stored(9202)).title.userPreferred, 'T9202')

    clock = first + 60_000
    await read()
    const again = clock
    clock += 15 * 60_000
    shows[0].episodes = 13
    await read()
    assert.deepEqual([mediaCache.value[9201].cachedAt, mediaCache.value[9203].cachedAt], [clock, clock], 'both were read just now')
    assert.deepEqual([(await stored(9201)).cachedAt, (await stored(9201)).episodes], [clock, 13], 'one that changed is stored with its age')
    assert.ok((await stored(9203)).cachedAt < clock, 'one that did not is not written again')
    for (let i = 0; i < 25; i++) { clock += 60 * 60_000; await read() }
    assert.ok(clock - (await stored(9203)).cachedAt < 24 * 60 * 60_000, 'its stored age never falls a day behind')
    assert.ok((await stored(9203)).cachedAt > again)
  } finally {
    Date.now = now
    cache.status = online
  }
}

// The Library shows a rating as exactly as the account keeps it; without the exact one, from the score on 10.
assert.deepEqual([['POINT_100', 85], ['POINT_10_DECIMAL', 85], ['POINT_3', 35], ['POINT_5', 70], ['POINT_10', 85]].map(([format, raw]) => Helper.formatListScore(Math.round(raw / 10), format, raw)), ['85', '8.5', ':(', '4★', '8'])
assert.deepEqual([Helper.formatListScore(8, 'POINT_100'), Helper.formatListScore(0, 'POINT_100', 0), Helper.formatListScore(null)], ['80', null, null])

// The seams: one line each in the original author's helper.js.
const helper = readFileSync(new URL('../common/modules/providers/helper.js', import.meta.url), 'utf8')
assert.match(helper, /return this\.isAniAuth\(\) \? anilistClient : this\.isMalAuth\(\) \? malClient : localClient/, 'signed out, the local client')
assert.match(helper, /if \(filemedia\.media && this\.keepsList\(\)\) \{/, 'progress after playing is saved with a local list even when previously empty')
assert.match(helper, /\} else res = await localClient\.entry\(variables\)/, 'and saved on it when no account is signed in')
// The list button on a show can be pressed signed out (the review of 19:41: its own disabled check still asked for an account).
const scoring = readFileSync(new URL('../common/components/Scoring.svelte', import.meta.url), 'utf8')
assert.ok(scoring.includes('disabled={!Helper.keepsList()}') && !scoring.includes('Helper.isAuthorized()'), 'the list button works signed out')
localList.clear()
// Reset to Defaults: the engine finds a download by what it wrote into the download folder, so with downloads listed the folder stays;
// with another one they were taken for gone at the next start and left the list.
{
  const had = globalThis.location
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { ...had, reload () {} } })
  const stored = async (lists) => {
    for (const [key, value] of Object.entries({ stagingTorrents: [], seedingTorrents: [], completedTorrents: [], loadedTorrent: {}, ...lists })) cache.setEntry(caches.GENERAL, key, value)
    cache.setEntry(caches.GENERAL, 'settings', { ...cache.getEntry(caches.GENERAL, 'settings'), torrentPathNew: 'D:\\Anime', downloadFolderAsked: true, playerSeek: 25 })
    await cache.flush()
    await cache.resetSettings()
    return cache.storedGeneral(cache.cacheID)
  }
  try {
    const kept = await stored({ completedTorrents: ['a'.repeat(40)] })
    assert.deepEqual([kept.settings.torrentPathNew, kept.settings.downloadFolderAsked, kept.settings.playerSeek], ['D:\\Anime', true, 5])
    const none = await stored({})
    assert.deepEqual([none.settings.torrentPathNew, none.settings.downloadFolderAsked], [undefined, false], 'with no downloads it is a setting like any other')
  } finally {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: had })
  }
}

console.log('local-list-wiring selftest: ok')
process.exit(0)
