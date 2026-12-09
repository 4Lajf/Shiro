/**
 * Signed out, the app's list calls go to the list kept on this device (R344, step 2 of its plan; common/modules/localList/index.js
 * and its one-line seams in providers/helper.js): `Helper.getClient()` is the local client, a show saved through `Helper.entry` is on
 * it, `Helper.userLists` reads it in the shape the app reads signed out (MyAnimeList's), a delete naming the show by its MyAnimeList
 * id (Scoring.svelte) removes it, progress after playing is saved there, and an empty list leaves the signed-out screens as they
 * were (`hasList` false) while a show can always be put on a list (`keepsList`).
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/local-list-wiring-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

await import('fake-indexeddb/auto')
const cacheModule = await import('../common/modules/cache.js')
await cacheModule.cache.isReady
const { mediaCache } = cacheModule
const { localClient, localList, hasList, keepsList } = await import('../common/modules/localList/index.js')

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

// A show whose MyAnimeList id the app does not know is not listed (it could not be found again by it).
mediaCache.update((c) => ({ ...c, 99: { id: 99, title: { userPreferred: 'No MAL id' } } }))
await localClient.entry({ id: 99, status: 'PLANNING' })
assert.equal((await localClient.userLists.value).data.MediaList.length, 1)

// Deleted as Scoring.svelte deletes signed out: by the MyAnimeList id.
assert.deepEqual((await localClient.delete({ idMal: 5114 })).data.DeleteMediaListEntry, { deleted: true })
assert.equal(localList.get(5114), null)

// The seams: one line each in the original author's helper.js.
const helper = readFileSync(new URL('../common/modules/providers/helper.js', import.meta.url), 'utf8')
assert.match(helper, /return this\.isAniAuth\(\) \? anilistClient : this\.isMalAuth\(\) \? malClient : localClient/, 'signed out, the local client')
assert.match(helper, /if \(filemedia\.media && this\.keepsList\(\)\) \{/, 'progress after playing is saved with a local list even when previously empty')
assert.match(helper, /\} else res = await localClient\.entry\(variables\)/, 'and saved on it when no account is signed in')
// The list button on a show can be pressed signed out (the review of 19:41: its own disabled check still asked for an account).
const scoring = readFileSync(new URL('../common/components/Scoring.svelte', import.meta.url), 'utf8')
assert.ok(scoring.includes('disabled={disabled || !Helper.keepsList()}') && !scoring.includes('Helper.isAuthorized()'), 'the list button works signed out')
localList.clear()
console.log('local-list-wiring selftest: ok')
process.exit(0)
