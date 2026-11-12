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
localStorage.setItem('MALviewer', JSON.stringify({ token: 'acc1', refresh: 'ref1', refresh_in: nowSec() - 60, reauth: false, viewer: viewerOf(5, 'malviewer') }))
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
  if (u === 'https://graphql.anilist.co') {
    const token = init.headers?.Authorization
    if (token === 'al-no-answer') return OFFLINE
    if (token === 'al-refused') return answer(400, { data: null, errors: [{ message: 'Invalid token', status: 400 }] })
    return answer(200, { data: { Viewer: { id: 1 } } })
  }
  if (mal === 'offline') return OFFLINE
  if (u === 'https://myanimelist.net/v1/oauth2/token') {
    if (mal === 'refuses') return answer(400, { error: 'invalid_grant' })
    if (mal === 'busy') return answer(503, {})
    const n = nextToken++
    return answer(200, { access_token: `acc${n}`, refresh_token: `ref${n}` })
  }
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
export const cache = { getEntry: (store, key) => (key === 'settings' ? {} : undefined), setEntry () {}, abandon: async () => {} }
export const mediaCache = writable({})`),
  '/common/modules/util.js': stub(`export const defaults = { rssFeedsNew: [], customSections: [], trackers: [], toasts: [] }
export const sleep = (t) => new Promise((resolve) => setTimeout(resolve, t).unref?.())
export function uniqueStore (store) { return store }
export function debounce (fn) { return fn }`),
  '/common/modules/bridge.js': stub('export const COMMON = { onProviderToken () {}, handleProtocol () {} }; export const TORRENT = { reload () {} }'),
  '/common/modules/networking.js': stub(`import { writable } from 'simple-store-svelte'
export const status = writable('online')
export async function printError () {}`),
  '/common/modules/providers/lib/mutationqueue.js': stub('export class MutationQueue { hasPending = false }'),
  '/common/modules/providers/helper.js': stub('export default class Helper { static statusMap (status) { return status } }')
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

clearTimeout(watchdog)
console.log('sign-in-client-selftest: ok (8 cases on the real settings.js and MyAnimeList client)')
process.exit(0)
