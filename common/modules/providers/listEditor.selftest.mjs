// What the list editor sends (listEditor.js): a show can be on the account's list while the app holds no entry for it, and then only
// what the viewer set is sent. Saving it as Watching used to put an empty note, no rating, no rewatches and episode 0 over the real ones.
// Run: node common/modules/providers/listEditor.selftest.mjs
import assert from 'node:assert/strict'
import { knownParts, statusEpisode, editorVariables, addWaiting, addUnread, guessedDay, toFuzzy, undoneDates, smileyOf, starsOf } from './listEditor.js'

const show = { id: 1, idMal: 2 }
const empty = { status: 'NOT IN LIST', episode: 0, scoreRaw: 0, repeat: 0, startDate: '', finishDate: '', notes: '', isPrivate: false, customLists: [{ name: 'Mine', enabled: false }] }
const picked = { ...empty, status: 'CURRENT', startDate: '2027-01-01' }
const byEditor = { touched: new Set(['status', 'startDate']), guessed: new Set(['startDate']), original: empty }
const some = (day) => ({ year: 2026, month: 1, day })
const today = { year: 2027, month: 1, day: 1 }

// Not read: the status alone, and the filled-in date waits for the account's entry.
for (const ani of [true, false]) {
  const { variables, waiting } = editorVariables(show, picked, { ...byEditor, known: knownParts(null, { account: true }), ani })
  assert.deepEqual(variables, { id: 1, idMal: 2, status: 'CURRENT', lists: [] })
  assert.deepEqual(waiting, { dates: { startedAt: today }, lists: false })
  assert.deepEqual(addWaiting(variables, waiting, { startedAt: { year: 2019 } }, []), variables, 'the account has its own')
  assert.deepEqual(addWaiting(variables, waiting, null, []).startedAt, today)
}

// Read, and on no list: everything is known to be empty. Signed out there is nothing to read.
for (const known of [knownParts(null, { fresh: true, account: true }), knownParts(null)]) {
  const { variables, waiting } = editorVariables(show, picked, { ...byEditor, known, ani: true })
  assert.deepEqual(variables, { id: 1, idMal: 2, status: 'CURRENT', episode: 0, score: 0, repeat: 0, lists: [], startedAt: today, notes: '', private: false, customLists: [] })
  assert.equal(waiting, null)
}

// Rewatching, chosen for a show that was seen to its end, begins before its first episode: saved at 12 of 12, no episode of the rewatch
// counted until the last one, which ended it at once.
{
  const over = { total: 12, isFinished: true }
  const at = (status, entry, show = over) => statusEpisode(status, entry, show)
  assert.equal(at('REPEATING', { status: 'COMPLETED', progress: 12 }), 0)
  assert.equal(at('REPEATING', { status: 'COMPLETED', progress: 12 }, { total: 0, isFinished: false }), 0, 'also with no episode count known')
  assert.equal(at('REPEATING', { status: 'PAUSED', progress: 12 }), 0)
  assert.equal(at('REPEATING', { status: 'REPEATING', progress: 5 }), null, 'one under way goes on')
  assert.equal(at('REPEATING', { status: 'DROPPED', progress: 5 }), null)
  assert.equal(at('REPEATING', { status: 'CURRENT', progress: 8 }, { total: 8, isFinished: false }), null, 'caught up is not seen to its end')
  assert.equal(at('REPEATING', null), null)
  assert.equal(at('COMPLETED', { status: 'CURRENT', progress: 4 }), 12)
  assert.equal(at('COMPLETED', null, { total: 8, isFinished: false }), null)
  assert.equal(at('PAUSED', { status: 'COMPLETED', progress: 12 }), null)
}

// What the viewer set is sent, read or not; a date they chose does not wait; ticked lists are put on the account's own.
const set = { ...picked, episode: 3, scoreRaw: 85, notes: 'x', startDate: '2026-05-04', customLists: [{ name: 'Mine', enabled: true }] }
const own = editorVariables(show, set, { original: empty, touched: new Set(['status', 'episode', 'score', 'notes', 'startDate', 'lists']), guessed: new Set(), known: knownParts(null, { account: true }), ani: true })
assert.deepEqual(own.variables, { id: 1, idMal: 2, status: 'CURRENT', episode: 3, score: 85, lists: ['Mine'], startedAt: { year: 2026, month: 5, day: 4 }, notes: 'x' })
assert.deepEqual(addWaiting(own.variables, own.waiting, {}, [{ name: 'Theirs', enabled: true }, { name: 'Mine', enabled: true }]).customLists, ['Theirs', 'Mine'])

// An entry from the list read: its rounded score and a note it does not carry are not sent back.
const held = knownParts({ status: 'CURRENT', score: 9, customLists: [] }, { account: true })
assert.deepEqual(held, { fresh: false, entry: true, score: false, notes: false, private: false, lists: true })

// The entry held can be older than the account's (episode 5 was watched on the phone, the copy here says 4): only what the viewer changed
// is sent. Rating the show used to put episode 4, the old status and the old rewatch count back.
{
  const copy = { ...empty, status: 'CURRENT', episode: 4, repeat: 1, notes: 'old', customLists: [{ name: 'Mine', enabled: true }] }
  for (const ani of [true, false]) {
    const known = knownParts({ status: 'CURRENT', progress: 4, repeat: 1, scoreRaw: 0, notes: 'old', private: false, customLists: [{ name: 'Mine', enabled: true }] }, { account: true })
    const rated = editorVariables(show, { ...copy, scoreRaw: 80 }, { original: copy, touched: new Set(['score']), guessed: new Set(), known, ani })
    assert.deepEqual(rated.variables, { id: 1, idMal: 2, score: ani ? 80 : 8, lists: ['Mine'] })
    assert.equal(rated.waiting, null)
    // Completed by hand with the account not answering (offline): the day waits, for an entry that has none.
    const done = editorVariables(show, { ...copy, status: 'COMPLETED', finishDate: '2027-01-01' }, { original: copy, touched: new Set(['status', 'finishDate']), guessed: new Set(['finishDate']), known, ani })
    assert.deepEqual(done.variables, { id: 1, idMal: 2, status: 'COMPLETED', lists: ['Mine'] })
    for (const copied of [known, knownParts(null, { account: true })]) {
      const unread = addUnread(done.variables, done.waiting, copied, [])
      assert.deepEqual([unread.completedAt, unread.guessedDates], [undefined, { completedAt: today }])
    }
  }
  // Read just now, or kept on this device: all of it is the list's own and is sent.
  for (const o of [{ fresh: true, account: true }, {}]) {
    assert.equal(editorVariables(show, { ...copy, scoreRaw: 80 }, { original: copy, touched: new Set(['score']), guessed: new Set(), known: knownParts(copy, o), ani: false }).variables.episode, 4)
  }
}
// A date the list knows only in part is the entry's own: the day the editor filled in by itself is not put over it, read just now or not.
for (const o of [{ fresh: true, account: true }, { account: true }, {}]) {
  const entry = { status: 'COMPLETED', startedAt: { year: 2015, month: null, day: null }, completedAt: null }
  const again = { ...empty, status: 'REPEATING', startDate: '2027-01-01' }
  const edit = { original: empty, touched: new Set(['status', 'startDate']), known: knownParts(entry, o), ani: true }
  const { variables, waiting } = editorVariables(show, again, { ...edit, guessed: new Set(['startDate']), entry })
  const unread = addUnread(variables, waiting || { dates: {}, lists: false }, edit.known, [])
  assert.deepEqual([unread.startedAt, unread.guessedDates], [undefined, undefined])
  assert.deepEqual(editorVariables(show, again, { ...edit, guessed: new Set(), entry }).variables.startedAt, today, 'one the viewer chose is sent')
}
// Taken off the list elsewhere while the app still held it: a save puts it back whole, with its dates, also one known only in part. A
// date changed here goes before the old one, and one emptied here stays empty.
{
  const entry = { status: 'CURRENT', progress: 5, startedAt: some(5), completedAt: { year: 2019, month: null, day: null } }
  const shown = { ...empty, status: 'CURRENT', episode: 5, startDate: '2026-01-05' }
  const edit = { original: shown, guessed: new Set(), known: knownParts(null, { fresh: true }), ani: true, entry, gone: entry }
  const dates = (now, touched) => { const { variables } = editorVariables(show, { ...shown, ...now }, { ...edit, touched: new Set(touched) }); return [variables.startedAt, variables.completedAt, variables.episode] }
  assert.deepEqual(dates({ scoreRaw: 80 }, ['score']), [some(5), entry.completedAt, 5])
  assert.deepEqual(dates({ startDate: '2026-01-06' }, ['startDate']), [some(6), entry.completedAt, 5])
  assert.deepEqual(dates({ startDate: '' }, ['startDate']), [toFuzzy(''), entry.completedAt, 5])
}
// A date the viewer emptied is asked to be cleared.
assert.deepEqual(editorVariables(show, { ...empty, status: 'CURRENT' }, { original: { ...empty, startDate: '2020-01-01' }, touched: new Set(['startDate']), guessed: new Set(), known: held, ani: false }).variables.startedAt, toFuzzy(''))

// A date the editor fills in by itself fits the one the entry has: a show finished before today gets no start, or Save stayed disabled.
assert.equal(guessedDay('startDate', { finishDate: '2025-05-01' }, '2027-01-01'), '')
assert.equal(guessedDay('startDate', { finishDate: '2027-01-01' }, '2027-01-01'), '2027-01-01')
assert.equal(guessedDay('startDate', {}, '2027-01-01'), '2027-01-01')
assert.equal(guessedDay('finishDate', { startDate: '2027-01-05' }, '2027-01-01'), '2027-01-05')
assert.equal(guessedDay('finishDate', { startDate: '2026-01-05' }, '2027-01-01'), '2027-01-01')
// Saved before the account's entry was read: what waited has to fit the dates it turned out to have.
{
  const waits = (name) => ({ dates: { [name]: today }, lists: false })
  assert.equal(addWaiting({}, waits('startedAt'), { completedAt: { year: 2025, month: 5, day: 1 } }, []).startedAt, undefined, 'no start after the finish is written')
  assert.deepEqual(addWaiting({}, waits('startedAt'), { completedAt: { year: 2025, month: null, day: null } }, []).startedAt, today)
  assert.deepEqual(addWaiting({}, waits('completedAt'), { startedAt: { year: 2027, month: 2, day: 3 } }, []).completedAt, { year: 2027, month: 2, day: 3 })
  assert.deepEqual(addWaiting({ completedAt: today }, waits('startedAt'), { completedAt: { year: 2025, month: 5, day: 1 } }, []).startedAt, today, 'the finish chosen here counts')
}

// AniList's own steps: 35, 60 and 85 are its three smileys, 10 to 90 its five stars, and a score from another scale falls between them.
assert.deepEqual([0, 1, 35, 36, 60, 61, 85, 100].map(smileyOf), [0, 1, 1, 2, 2, 3, 3, 3])
assert.deepEqual([0, 1, 10, 29, 30, 49, 50, 69, 70, 89, 90, 100].map(starsOf), [0, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5])

// Taking a change back: the dates the entry had, and an empty one where it had none.
assert.deepEqual(undoneDates({ startedAt: some(2) }, { startedAt: some(2), completedAt: today }), { completedAt: toFuzzy('') }, 'a date that did not change is not sent')
assert.deepEqual(undoneDates({ completedAt: { year: 2019, month: null, day: null } }, { completedAt: today }), { completedAt: { year: 2019, month: null, day: null } })
assert.deepEqual(undoneDates({}, { startedAt: { year: null } }), {})

console.log('listEditor selftest: ok')
