/**
 * The list kept on this device while signed out (common/modules/localList/localList.js, R344, step 1 of its plan): it answers as the
 * AniList client does, keeps every change in the shape of AniList's own call, words it as MyAnimeList's, survives a restart through
 * its storage, and is deleted whole on request.
 *
 * Run: node --experimental-default-type=module scripts/local-list-selftest.mjs
 */
import assert from 'node:assert/strict'
import { createLocalList, malCall } from '../common/modules/localList/localList.js'

let stored = null
let clock = Date.UTC(2026, 10, 17, 18, 0)
const make = () => createLocalList({ load: () => stored && JSON.parse(stored), save: (s) => { stored = JSON.stringify(s) }, now: () => clock })
const media = { 21: { id: 21, idMal: 21, title: { userPreferred: 'ONE PIECE' }, episodes: null }, 5114: { id: 5114, idMal: 5114, title: { userPreferred: 'Fullmetal Alchemist: Brotherhood' }, episodes: 64 } }
const mediaOf = (id) => media[id] || null

const list = make()
// Put on Watching, then an episode watched: answered as AniList's SaveMediaListEntry.
let res = list.entry({ id: 5114, status: 'CURRENT', episode: 0 })
assert.equal(res.data.SaveMediaListEntry.status, 'CURRENT')
clock += 60_000
res = list.entry({ id: 5114, episode: 3, score: 85, lists: ['Favourites'], startedAt: { year: 2026, month: 11, day: 17 } })
assert.deepEqual([res.data.SaveMediaListEntry.status, res.data.SaveMediaListEntry.progress, res.data.SaveMediaListEntry.score], ['CURRENT', 3, 8.5], 'the status stays; the score reads on 10 as AniList answers it')
assert.deepEqual(res.data.SaveMediaListEntry.customLists, [{ name: 'Favourites', enabled: true }])
list.entry({ id: 21, status: 'PLANNING' })
assert.deepEqual(list.entry({ status: 'CURRENT' }).errors?.[0]?.message, 'no show')

// The lists in AniList's shape, one per status, with the app's own show data and the entry on it.
const lists = list.collection(mediaOf).data.MediaListCollection.lists
assert.deepEqual(lists.map((l) => [l.status, l.entries.map((e) => e.media.id)]), [['CURRENT', [5114]], ['PLANNING', [21]]])
assert.equal(lists[0].entries[0].media.mediaListEntry.progress, 3)
assert.equal(lists[0].entries[0].media.title.userPreferred, 'Fullmetal Alchemist: Brotherhood')
assert.deepEqual(list.collection(() => null).data.MediaListCollection.lists, [], 'a show the app knows nothing of is left out, not shown empty')

// Every change kept in AniList's call shape, in order.
const events = list.events()
assert.deepEqual(events.map((e) => e.call), ['SaveMediaListEntry', 'SaveMediaListEntry', 'SaveMediaListEntry'])
assert.deepEqual(events[1].variables, { mediaId: 5114, status: 'CURRENT', progress: 3, repeat: 0, scoreRaw: 85, startedAt: { year: 2026, month: 11, day: 17 }, completedAt: null, customLists: ['Favourites'] })
// ... and as MyAnimeList's call.
assert.deepEqual(malCall(events[1], 5114), { method: 'PATCH', path: '/v2/anime/5114/my_list_status', body: { status: 'watching', is_rewatching: 'false', num_watched_episodes: '3', score: '9', start_date: '2026-11-17' } })
assert.equal(malCall(events[1], null), null, 'no MyAnimeList id: nothing to send')

// A restart: the list is read back from its storage.
const again = make()
assert.equal(again.get(5114).progress, 3)
assert.equal(again.events().length, 3)
// Removed from the list, as the AniList client's delete (its idAni is the entry's id).
assert.deepEqual(again.delete({ idAni: 21 }).data.DeleteMediaListEntry, { deleted: true })
assert.deepEqual(again.delete({ idAni: 21 }).data.DeleteMediaListEntry, { deleted: false })
assert.deepEqual(malCall(again.events().at(-1), 21), { method: 'DELETE', path: '/v2/anime/21/my_list_status' })
// Completed and rewatching read as MyAnimeList's words.
again.entry({ id: 5114, status: 'REPEATING', episode: 1, repeat: 1 })
assert.equal(malCall(again.events().at(-1), 5114).body.is_rewatching, 'true')
// Deleted whole (Settings).
again.clear()
assert.deepEqual([again.entries(), again.events(), make().entries()], [[], [], []])
// Storage that cannot be read starts empty instead of failing.
assert.deepEqual(createLocalList({ load: () => { throw new Error('broken') }, save: () => {} }).entries(), [])
console.log('local-list selftest: ok')
