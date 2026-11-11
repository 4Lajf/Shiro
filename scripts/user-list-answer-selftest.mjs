// Home's list rows (sections.js, upstream's lines) never read a list off an answer that has neither data nor an error: such an
// answer reaches them as an error in the app's own words, and the card shows that line as written (audit 2026-11-11, item 4).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { userListAnswer, LIST_NOT_LOADED } from '../common/modules/providers/userListAnswer.js'
import { plainShownError, isOwnShownLine } from '../common/modules/plainWords.js'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

// Upstream's own lines of a row, as sections.js has them: what a row does with the answer.
const row = (res) => {
  if (!res?.data && res?.errors) throw res.errors[0]
  return (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'COMPLETED')?.entries
}
const sections = read('../common/modules/sections.js')
assert.ok((sections.match(/if \(!res\?\.data && res\?\.errors\) throw res\.errors\[0\]/g) || []).length >= 9, "the rows still have upstream's line this test copies")
assert.ok(sections.includes('res.data.MediaListCollection?.lists'))

// An answer with neither: before, the row threw a raw TypeError (or, for an empty error list, `undefined`).
for (const empty of [undefined, null, {}, { errors: [] }, { data: null }, { data: undefined, errors: null }]) {
  // (an empty error list makes upstream's line throw nothing at all: `undefined`)
  assert.throws(() => row(empty), (e) => e === undefined || e instanceof TypeError, `upstream's line alone reads a list off ${JSON.stringify(empty)}`)
  const answer = userListAnswer(empty)
  assert.deepEqual(answer, { errors: [{ message: LIST_NOT_LOADED }] })
  assert.throws(() => row(answer), (e) => !(e instanceof TypeError) && e.message === LIST_NOT_LOADED, 'the row throws the plain line, not a TypeError')
}
// An answer with data or with the site's own error is left as it is.
const withData = { data: { MediaListCollection: { lists: [{ status: 'COMPLETED', entries: [1] }] } } }
assert.equal(userListAnswer(withData), withData)
assert.deepEqual(row(userListAnswer(withData)), [1])
const emptyList = { data: { MediaListCollection: null } }
assert.equal(userListAnswer(emptyList), emptyList)
assert.equal(row(userListAnswer(emptyList)), undefined)
const siteError = { errors: [{ message: 'Too Many Requests.', status: 429 }] }
assert.equal(userListAnswer(siteError), siteError)
assert.throws(() => row(userListAnswer(siteError)), (e) => e.message === 'Too Many Requests.')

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
  assert.equal(plainShownError('Not signed in to AniList. Open Profiles and log in again.'), 'Not signed in to AniList. Open Profiles and log in again.')
  // An own line is the whole message. The raw text behind a line is shown by the one "Show error details" component (off by
  // default; scripts/error-details-selftest.mjs), never by a fold of the card's own.
  for (const text of [...own.filter((t) => /list|signed in|session/i.test(t) && plainShownError(t) !== 'Something went wrong. Try again in a minute.'), LIST_NOT_LOADED]) assert.equal(isOwnShownLine(text), true, text)
  for (const text of ['The request timed out', 'Too Many Requests.', "Cannot read properties of undefined (reading 'MediaListCollection')", '', null]) assert.equal(isOwnShownLine(text), false, String(text))
  const errorLine = read('../common/components/cards/ErrorLine.svelte')
  assert.ok(errorLine.includes('<ErrorDetails {raw} line={plain} />') && !errorLine.includes('<details'))
  // Nor a "Something went wrong." above it (owner 2026-11-02: restating what is already said is "ai sloppy"): the card's heading
  // for a thrown error is left out when the error's text is the app's own line.
  const card = read('../common/components/cards/ErrorCard.svelte').replace(/\r\n/g, '\n')
  assert.match(card, /\{:catch error\}[\s\S]*\{#if !isOwnShownLine\(error\?\.message\)\}\n\s*<div class='font-size-20 text-center text-muted'>\n\s*Something went wrong\.\n\s*<\/div>\n\s*\{\/if\}/)
  // A site's or a library's raw text still gets the general line.
  assert.equal(plainShownError('The request timed out'), 'This took too long. Try again.')
  assert.equal(plainShownError('Too Many Requests.'), 'The site is busy right now. Try again in a minute.')
}

// helper.js hands every list answer through it, on both of its paths, and keeps one copy of the line.
const helper = read('../common/modules/providers/helper.js')
assert.ok(helper.includes("import { userListAnswer, LIST_NOT_LOADED } from '@/modules/providers/userListAnswer.js'"))
assert.ok(helper.includes('if (!useCached) return userListAnswer(res)') && helper.includes('return userListAnswer(fresh)'))
assert.ok(!/if \(this\.hasUserListData\(res\) \|\| !useCached\) return res/.test(helper), 'no path returns the raw answer unchecked')
assert.ok(!helper.includes("'Failed to load your anime list."), 'the line lives in userListAnswer.js only')

console.log('user-list-answer selftest: PASS')
