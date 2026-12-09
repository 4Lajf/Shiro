import assert from 'node:assert/strict'
import {
  noteOf,
  resolveLiveNote,
  parseAnimeNote,
  composeAnimeNote,
  normalizeNoteKey,
  noteHueFor,
  collectKnownNoteLabels,
  buildNoteVariables,
  compareByNote,
  matchesNoteFilter
} from './animeNotesCore.js'
import { createLocalList, malCall } from './localList/localList.js'

// 1. Parsing & composition
assert.equal(noteOf(null), '')
assert.equal(noteOf({ mediaListEntry: { notes: 'With Sarah\npaused at ep 4' } }), 'With Sarah\npaused at ep 4')

const p1 = parseAnimeNote('With: Alex, Sam & Kai\nWait for weekend')
assert.equal(p1.label, 'With: Alex, Sam & Kai')
assert.equal(p1.details, 'Wait for weekend')
assert.deepEqual(p1.people, ['Alex', 'Sam', 'Kai'])

const p2 = parseAnimeNote('Without a doubt best show')
assert.deepEqual(p2.people, [], 'Without... must not be parsed as a With-people line')
assert.equal(p2.label, 'Without a doubt best show')

const p3 = parseAnimeNote('  \n  With Sarah  \n\nLine 2\r\nLine 3  ')
assert.equal(p3.label, 'With Sarah')
assert.equal(p3.details, 'Line 2\nLine 3')
assert.deepEqual(p3.people, ['Sarah'])

assert.equal(composeAnimeNote('With Sarah', ''), 'With Sarah')
assert.equal(composeAnimeNote('With Sarah', 'ep 4 paused'), 'With Sarah\nep 4 paused')
assert.equal(composeAnimeNote('   ', '   '), '')

// Long single-line existing notes must round-trip without silent truncation at 80 chars
const longLine = 'A'.repeat(150)
const parsedLong = parseAnimeNote(longLine)
assert.equal(parsedLong.label, longLine)
assert.equal(composeAnimeNote(parsedLong.label, parsedLong.details), longLine)
assert.equal(composeAnimeNote(parsedLong.label, 'extra line'), `${longLine}\nextra line`)

// 2. Deterministic hue & case-insensitive key normalization
assert.equal(normalizeNoteKey('  With   SARAH '), 'with sarah')
assert.deepEqual(noteHueFor('With Sarah'), noteHueFor('with   sarah'))

// 3. Known label discovery ordered by frequency desc
const labels = collectKnownNoteLabels([
  { id: 1, mediaListEntry: { notes: 'With Sarah', updatedAt: 100 } },
  { id: 2, mediaListEntry: { notes: 'with sarah\nep 2', updatedAt: 200 } },
  { id: 3, mediaListEntry: { notes: 'With Alex', updatedAt: 300 } },
  { id: 4, mediaListEntry: { notes: '' } },
  { id: 2, mediaListEntry: { notes: 'with sarah', updatedAt: 200 } } // duplicate id ignored
])
assert.equal(labels.length, 2)
assert.equal(labels[0].label, 'With Sarah')
assert.equal(labels[0].count, 2)
assert.equal(labels[1].label, 'With Alex')
assert.equal(labels[1].count, 1)

// 4. buildNoteVariables preserves existing fields and defaults unlisted shows to PLANNING
const unlistedVars = buildNoteVariables({ id: 55, idMal: 66 }, 'With Sarah', { isAniAuth: true })
assert.equal(unlistedVars.status, 'PLANNING')
assert.equal(unlistedVars.episode, 0)
assert.equal(unlistedVars.notes, 'With Sarah')

const listedVars = buildNoteVariables({
  id: 55,
  idMal: 66,
  mediaListEntry: { status: 'CURRENT', progress: 4, score: 8.5, repeat: 1, customLists: [{ name: 'Favs', enabled: true }] }
}, 'With Alex', { isAniAuth: true })
assert.equal(listedVars.status, 'CURRENT')
assert.equal(listedVars.episode, 4)
assert.equal(listedVars.score, 85)
assert.deepEqual(listedVars.lists, ['Favs'])
assert.equal(listedVars.notes, 'With Alex')

// 5. compareByNote keeps empty notes strictly last in BOTH ascending & descending order
const items = [
  { sortTitle: 'Zeta', noteLabel: '', noteDetails: '' },
  { sortTitle: 'Beta', noteLabel: 'With Sarah', noteDetails: '' },
  { sortTitle: 'Alpha', noteLabel: 'With Alex', noteDetails: '' },
  { sortTitle: 'Gamma', noteLabel: '', noteDetails: '' }
]
const asc = [...items].sort((a, b) => compareByNote(a, b, { asc: true })).map((x) => x.sortTitle)
assert.deepEqual(asc, ['Alpha', 'Beta', 'Gamma', 'Zeta'])
const desc = [...items].sort((a, b) => compareByNote(a, b, { asc: false })).map((x) => x.sortTitle)
assert.deepEqual(desc, ['Beta', 'Alpha', 'Gamma', 'Zeta'])

// 6. matchesNoteFilter
assert.equal(matchesNoteFilter({ noteKey: 'with sarah' }, 'all'), true)
assert.equal(matchesNoteFilter({ noteKey: 'with sarah' }, 'has_note'), true)
assert.equal(matchesNoteFilter({ noteKey: '' }, 'has_note'), false)
assert.equal(matchesNoteFilter({ noteKey: '' }, 'no_note'), true)
assert.equal(matchesNoteFilter({ noteKey: 'with sarah' }, 'label:with sarah'), true)
assert.equal(matchesNoteFilter({ noteKey: 'with alex' }, 'label:with sarah'), false)

// 7. LocalList field-level notes & notesAt merge (PC note + offline phone progress never clobber)
let clock = 100_000
let saved = null
const list = createLocalList({ load: () => saved, save: (s) => { saved = s }, now: () => clock })
list.entry({ id: 10, status: 'CURRENT', episode: 2, notes: 'With Sarah' })
assert.equal(list.get(10).notes, 'With Sarah')
assert.equal(list.get(10).notesAt, 100)

// Progress update without notes preserves existing note and notesAt
clock = 200_000
list.entry({ id: 10, status: 'CURRENT', episode: 3 })
assert.equal(list.get(10).notes, 'With Sarah')
assert.equal(list.get(10).notesAt, 100)
assert.equal(list.events().at(-1).variables.notes, undefined, 'progress-only event omits notes')

// Newer remote progress with older note keeps local note while taking remote progress
list.merge({
  entries: {
    10: { id: 10, mediaId: 10, status: 'CURRENT', progress: 5, score: 0, updatedAt: 300, notes: 'Old note', notesAt: 50 }
  }
})
assert.equal(list.get(10).progress, 5)
assert.equal(list.get(10).notes, 'With Sarah', 'newer remote progress never overwrites newer local note')

// Older remote entry without notes key (older app) never clears local note
list.merge({
  entries: {
    10: { id: 10, mediaId: 10, status: 'CURRENT', progress: 6, score: 0, updatedAt: 350 }
  }
})
assert.equal(list.get(10).progress, 6)
assert.equal(list.get(10).notes, 'With Sarah', 'snapshot without notes key never wipes local note')

// Newer remote clear (empty string with newer notesAt) clears local note
list.merge({
  entries: {
    10: { id: 10, mediaId: 10, status: 'CURRENT', progress: 6, score: 0, updatedAt: 360, notes: '', notesAt: 360 }
  }
})
assert.equal(list.get(10).notes, '')
assert.equal(list.get(10).notesAt, 360)

// malCall emits comments only when event includes notes
assert.equal(malCall({ call: 'SaveMediaListEntry', variables: { status: 'CURRENT', progress: 3, scoreRaw: 80 } }, 99).body.comments, undefined)
assert.equal(malCall({ call: 'SaveMediaListEntry', variables: { status: 'CURRENT', progress: 3, scoreRaw: 80, notes: 'With Sarah' } }, 99).body.comments, 'With Sarah')

// 8. resolveLiveNote preserves unlisted local notes when a show is later added to a list with empty notes,
// while still letting an explicit clear override a stale prop without leaking it back.
assert.equal(resolveLiveNote({ own: '', cachedNotes: '', localText: 'Peak E2E Note' }), 'Peak E2E Note', 'unlisted local note survives adding show to Planning with empty notes')
assert.equal(resolveLiveNote({ own: 'Stale Old Note', cachedNotes: '', localText: undefined }), '', 'explicit clear does not leak stale prop note')
assert.equal(resolveLiveNote({ own: '', cachedNotes: 'List Note', localText: 'Peak E2E Note' }), 'List Note', 'non-empty cached list note wins over local fallback')
assert.equal(resolveLiveNote({ own: '', cachedNotes: undefined, localText: 'Peak E2E Note' }), 'Peak E2E Note', 'unlisted show reads local fallback')

console.log('animeNotes selftest: ok')
