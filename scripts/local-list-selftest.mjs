/**
 * The list kept on this device while signed out (common/modules/localList/localList.js, R344, step 1 of its plan): it answers as the
 * AniList client does, words what it keeps as AniList's own calls and as MyAnimeList's, never says a change was saved that was not, survives a restart through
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

// What is kept, in AniList's call shape: one call per show, which holds all its changes.
const events = list.events()
assert.deepEqual(events.map((e) => [e.call, e.variables.mediaId]).sort(), [['SaveMediaListEntry', 21], ['SaveMediaListEntry', 5114]])
const ofShow = events.find((e) => e.variables.mediaId === 5114)
assert.deepEqual(ofShow.variables, { mediaId: 5114, status: 'CURRENT', progress: 3, repeat: 0, scoreRaw: 85, startedAt: { year: 2026, month: 11, day: 17 }, completedAt: null, customLists: ['Favourites'] })
// ... and as MyAnimeList's call.
assert.deepEqual(malCall(ofShow, 5114), { method: 'PATCH', path: '/v2/anime/5114/my_list_status', body: { status: 'watching', is_rewatching: 'false', num_watched_episodes: '3', score: '9', start_date: '2026-11-17' } })
assert.equal(malCall(ofShow, null), null, 'no MyAnimeList id: nothing to send')

// A restart: the list is read back from its storage.
const again = make()
assert.equal(again.get(5114).progress, 3)
assert.deepEqual(again.events(), events)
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

// A list stored by an older version, with every change in it: nothing is lost, and the next save leaves the changes out.
{
  const at = Date.UTC(2026, 11, 1) / 1000
  const old = { id: 7, mediaId: 7, status: 'CURRENT', progress: 500, repeat: 0, score: 8, startedAt: null, completedAt: null, customLists: [], notes: 'mine', notesAt: at, updatedAt: at }
  const changes = Array.from({ length: 500 }, (_, i) => ({ at: (at - 500 + i) * 1000, call: 'SaveMediaListEntry', variables: { mediaId: 7, status: 'CURRENT', progress: i + 1, customLists: [] } }))
  stored = JSON.stringify({ entries: { 7: old }, events: [...changes, { at: at * 1000, call: 'DeleteMediaListEntry', variables: { mediaId: 8 } }], clearedAt: 0 })
  const size = stored.length
  const upgraded = make()
  assert.deepEqual(upgraded.get(7), old)
  assert.equal(upgraded.snapshot().deleted[8], at, 'a removal only the changes tell of')
  for (let i = 0; i < 100; i++) upgraded.entry({ id: 7, episode: 501 + i })
  assert.ok(stored.length < size / 20, `${stored.length} of ${size} characters`)
  const after = make()
  assert.deepEqual([after.get(7).progress, after.get(7).notes, after.snapshot().deleted[8]], [600, 'mine', at])
}

// A change the device cannot store: answered as an error, taken back, and told; the stored list stays whole. Room again: saved again.
{
  let room = 1000
  let kept = null
  const told = []
  const heard = []
  const full = createLocalList({ load: () => kept && JSON.parse(kept), save: (s) => { const text = JSON.stringify(s); if (text.length > room) throw new Error('QuotaExceededError'); kept = text }, onSaveFailed: (e) => told.push(e.message) })
  full.entry({ id: 1, status: 'CURRENT', episode: 1 })
  full.onChange(({ source }) => heard.push(source))
  const before = kept
  room = before.length
  const warn = console.warn
  console.warn = () => {}
  const refused = full.entry({ id: 2, status: 'CURRENT', episode: 1 })
  assert.ok(!refused.data && refused.errors.length)
  assert.equal(full.entryAll([{ id: 3 }, { id: 4 }]), null)
  assert.equal(full.merge({ entries: { 5: { mediaId: 5, status: 'CURRENT', updatedAt: 9e9 } } }), false)
  console.warn = warn
  assert.deepEqual([full.entries().map((e) => e.mediaId), kept, heard, told.length], [[1], before, [], 2], 'whoever saves many says it themselves')
  room = 10_000
  assert.ok(full.entry({ id: 2, status: 'CURRENT' }).data)
  assert.deepEqual(JSON.parse(kept).entries[2].status, 'CURRENT')
}

// Many shows are one save.
{
  let saves = 0
  const many = createLocalList({ load: () => null, save: () => { saves++ } })
  assert.equal(many.entryAll(Array.from({ length: 2000 }, (_, i) => ({ id: i + 1, status: 'COMPLETED', episode: 12 }))).length, 2000)
  assert.deepEqual([saves, many.entries().length], [1, 2000])
}
console.log('local-list selftest: ok')
