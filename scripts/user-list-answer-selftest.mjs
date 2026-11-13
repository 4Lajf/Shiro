// Home's list rows (sections.js, upstream's lines) never read a list off an answer that has neither data nor an error: such an
// answer reaches them as an error in the app's own words, and the card shows that line as written (audit 2026-11-11, item 4).
// The rows are the real ones of sections.js, asking the real providers/helper.js `userLists` of a stand-in list site.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/user-list-answer-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { userListAnswer, LIST_NOT_LOADED } from '../common/modules/providers/userListAnswer.js'
import { plainShownError, isOwnShownLine } from '../common/modules/plainWords.js'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

// sections.js loads as in scripts/offline-sections-selftest.mjs: the schedule and the stored data (IndexedDB) are stand-ins.
const list = 'const list = () => { let v = Promise.resolve(null); const subs = new Set(); return { get value () { return v }, set value (n) { v = n; for (const f of subs) f(v) }, subscribe (f) { subs.add(f); f(v); return () => subs.delete(f) } } }'
const schedule = 'data:text/javascript,' + encodeURIComponent(`${list}
export const feedOrNull = async () => null
export const animeSchedule = { async feedChanged () { return false }, subAiringLists: list(), dubAiringLists: list(), hentaiAiringLists: list(), subAiredLists: list(), dubAiredLists: list(), hentaiAiredLists: list() }`)
const cacheStub = 'data:text/javascript,' + encodeURIComponent(`
export const caches = new Proxy({}, { get: (_, key) => ({ key: String(key).toLowerCase() }) })
const store = new Map()
const id = (c, k) => (c?.key ?? c) + ':' + k
export const cache = new Proxy({
  getEntry: (c, k) => store.get(id(c, k)),
  setEntry: (c, k, v) => { store.set(id(c, k), typeof v === 'function' ? v(store.get(id(c, k))) : v) },
  peekEntry: () => null, cachedEntry: async () => null, cacheEntry: async () => {}, getMedia: () => null, requestMedia: async () => null
}, { get: (target, key) => key in target ? target[key] : () => undefined })
const box = (value) => { let v = value; const subs = new Set(); return { get value () { return v }, set value (n) { v = n; for (const f of subs) f(v) }, subscribe (f) { subs.add(f); f(v); return () => subs.delete(f) }, set (n) { this.value = n }, update (f) { this.value = f(v) } } }
export const mediaCache = box({})
export const cacheReady = Promise.resolve()
export const migrationStatus = box(null)
export const mapStatus = (s) => s
export const fromCache = () => null
export default cache`)
register('data:text/javascript,' + encodeURIComponent(`export async function resolve (specifier, context, next) {
  if (specifier === '@/modules/anime/animeschedule.js') return { shortCircuit: true, url: ${JSON.stringify(schedule)} }
  if (specifier === '@/modules/cache.js') return { shortCircuit: true, url: ${JSON.stringify(cacheStub)} }
  return next(specifier, context)
}`))
globalThis.addEventListener ??= () => {}

const { defaults } = await import('../common/modules/util.js')
const { settings } = await import('@/modules/settings.js')
settings.value = { ...structuredClone(defaults), ...settings.value, rssFeedsNew: [], customSections: [], homeSections: [] }
// sections.js first: it and helper.js import each other, and loaded the other way round sections.js stops at its first line that
// reads Helper.
const { sections } = await import('../common/modules/sections.js')
const { default: Helper } = await import('@/modules/providers/helper.js')

// A viewer signed in to AniList whose list site answers `site.answer` (the stored list and every fresh ask alike).
const site = { answer: undefined }
const client = { userLists: { get value () { return Promise.resolve(site.answer) }, set value (v) {} }, getUserLists: async () => site.answer }
Object.assign(Helper, { isAniAuth: () => true, isMalAuth: () => false, isAuthorized: () => true, getClient: () => client })
const rows = sections.value.filter((section) => section.variables?.userList)
assert.deepEqual(rows.map((r) => r.title), ['Sequels You Missed', 'Stories You Missed', 'Continue Watching', 'Watching List', 'Rewatching List', 'Completed List', 'Planning List', 'Paused List', 'Dropped List'])
// Nothing here reaches a site.
globalThis.fetch = async (url) => { throw new Error(`user-list-answer selftest: no network (${url})`) }
/** What each list row's first card gets from `answer`: { error } or { value }. */
const cardsOf = async (answer, of = rows) => {
  site.answer = answer
  const got = []
  for (const row of of) {
    // Each row asks afresh (helper.js keeps a failed recovery's answer for 30 s; listRecovery.js has its own test).
    Helper.listRecoveries.clear()
    got.push(await row.load(1, 50, {})[0].data.then((value) => ({ value }), (error) => ({ error })))
  }
  return got
}

// An answer with neither: before, the row threw a raw TypeError (or, for an empty error list, `undefined`).
for (const empty of [undefined, null, {}, { errors: [] }, { data: null }, { data: undefined, errors: null }]) {
  assert.deepEqual(userListAnswer(empty), { errors: [{ message: LIST_NOT_LOADED }] })
  for (const [i, card] of (await cardsOf(empty)).entries()) {
    assert.ok(card.error && !(card.error instanceof TypeError) && card.error.message === LIST_NOT_LOADED, `${rows[i].title} on ${JSON.stringify(empty)}: ${card.error?.stack || JSON.stringify(card)}`)
  }
}
// An answer with data or with the site's own error is left as it is.
const withData = { data: { MediaListCollection: { lists: [{ status: 'COMPLETED', entries: [1] }] } } }
assert.equal(userListAnswer(withData), withData)
const emptyList = { data: { MediaListCollection: null } }
assert.equal(userListAnswer(emptyList), emptyList)
// (Continue Watching goes on to ask for the shows' airing times with an empty list: not this test's matter.)
const listRows = rows.filter((r) => r.title !== 'Continue Watching')
for (const [i, card] of (await cardsOf(emptyList, listRows)).entries()) assert.deepEqual(card, { value: undefined }, `${listRows[i].title}: an empty list is an empty row`)
const siteError = { errors: [{ message: 'Too Many Requests.', status: 429 }] }
assert.equal(userListAnswer(siteError), siteError)
for (const [i, card] of (await cardsOf(siteError)).entries()) assert.equal(card.error?.message, 'Too Many Requests.', rows[i].title)

// The card shows the app's own line as written; the site's raw text still gets the general line.
assert.equal(plainShownError(LIST_NOT_LOADED), LIST_NOT_LOADED)
assert.notEqual(plainShownError("Cannot read properties of undefined (reading 'MediaListCollection')"), "Cannot read properties of undefined (reading 'MediaListCollection')")
assert.ok(!/TypeError|undefined|MediaList/.test(LIST_NOT_LOADED))

// The app's own sentences for a list that could not be read reach the card as they are, or as the one list line: none becomes a
// general line (AniList's client words an empty answer itself; seen in the app as "This took too long. Try again.").
{
  const al = read('../common/modules/providers/anilist/anilist.js')
  const own = [...al.matchAll(/errors: \[\{ message: (['`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2].replace(/\$\{statusHint\}/g, ' (HTTP 503)').replace(/\$\{[^}]*\}/g, ''))
  assert.ok(own.length >= 3 && own.some((t) => /^Failed to load your AniList anime lists/.test(t)), `the app's own list messages were not found in anilist.js (${own.length})`)
  for (const text of own) {
    const shown = plainShownError(text)
    assert.ok(shown === text || shown === LIST_NOT_LOADED, `"${text}" is shown as "${shown}"`)
    assert.ok(!/HTTP \d|timed out|Something went wrong|This took too long/.test(shown), shown)
  }
  assert.equal(plainShownError('Failed to load your AniList anime lists (HTTP 503). The request timed out or returned no data. Try again shortly.'), LIST_NOT_LOADED)
  assert.equal(plainShownError('Not signed in to AniList. Open Profiles and sign in.'), 'Not signed in to AniList. Open Profiles and sign in.')
  // AniList sent nothing that can be read: the app's own line for it, read from where it is made, reaches the card as written
  // (it read "Something went wrong. Try again in a minute." before it was on the list).
  const { aniListNoAnswer } = await import('../common/modules/notFinal.js')
  const noAnswer = aniListNoAnswer({ status: 502 }).errors[0].message
  assert.equal(noAnswer, 'AniList did not answer. Try again in a minute.')
  assert.equal(plainShownError(noAnswer), noAnswer)
  assert.equal(isOwnShownLine(noAnswer), true, 'the whole message: no "Details" fold under it')
  // An own line is the whole message. The raw text behind a line is shown by the one "Show error details" component (off by
  // default; scripts/error-details-selftest.mjs), never by a fold of the card's own.
  for (const text of [...own.filter((t) => /list|signed in|sign-in/i.test(t) && plainShownError(t) !== 'Something went wrong. Try again in a minute.'), LIST_NOT_LOADED]) assert.equal(isOwnShownLine(text), true, text)
  for (const text of ['The request timed out', 'Too Many Requests.', "Cannot read properties of undefined (reading 'MediaListCollection')", '', null]) assert.equal(isOwnShownLine(text), false, String(text))
  // A site's or a library's raw text still gets the general line.
  assert.equal(plainShownError('The request timed out'), 'This took too long. Try again.')
  assert.equal(plainShownError('Too Many Requests.'), 'The site is busy right now. Try again in a minute.')
}

console.log('user-list-answer selftest: PASS')
process.exit(0)
