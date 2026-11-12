// A download row's "other files" (common/modules/otherFilesWords.js): how each file of the release that is not a video reads,
// and the one action it has. The rows are the engine's (torrentSelection.js `otherFileRows`).
// Run: node --experimental-default-type=module scripts/other-files-selftest.mjs
import assert from 'node:assert/strict'
import { otherFileWords, moreFilesLine, asksFirst, fileQuestionFor, OTHER_FILES_WORDS } from '../common/modules/otherFilesWords.js'

const row = (o) => ({ index: 4, path: 'Pack/Extras/Booklet.pdf', name: 'Booklet.pdf', size: 1000, kind: 'other', state: 'not_downloaded', withEpisode: false, broughtIn: false, downloaded: 0, ...o })

// Left out by default: said so, and it can be brought in.
assert.deepEqual(otherFileWords(row()), { name: 'Booklet.pdf', kind: '', status: 'Not downloaded', action: 'bring', actionLabel: 'Download this file too', muted: true, ask: false })
// Brought in by the viewer, on its way: its percent, and it can be left out again.
assert.deepEqual(otherFileWords(row({ state: 'downloading', broughtIn: true, downloaded: 250 })), { name: 'Booklet.pdf', kind: '', status: '25%', action: 'leave', actionLabel: 'Stop downloading this file', muted: false, ask: false })
// Came with the episode: no action of its own (it goes with the episode).
assert.deepEqual(otherFileWords(row({ name: 'Show - 01.eng.ass', kind: 'subtitle', state: 'downloading', withEpisode: true, downloaded: 999 })), { name: 'Show - 01.eng.ass', kind: 'Subtitles', status: '99%', action: null, actionLabel: '', muted: false, ask: false })
assert.equal(otherFileWords(row({ state: 'downloading', broughtIn: true, downloaded: 1000 })).status, '99%', 'never "100%" before the engine says it is whole')
assert.equal(otherFileWords(row({ state: 'downloading', broughtIn: true, size: 0 })).status, '0%')
// Whole: said so, nothing to do.
assert.deepEqual(otherFileWords(row({ kind: 'font', name: 'a.ttf', state: 'downloaded', withEpisode: true, downloaded: 1000 })), { name: 'a.ttf', kind: 'Font', status: 'Downloaded', action: null, actionLabel: '', muted: false, ask: false })
assert.equal(otherFileWords(row({ kind: 'audio', state: 'downloaded' })).kind, 'Audio')
// A file type the app never writes: shown as blocked, and it cannot be brought in.
const blocked = otherFileWords(row({ name: 'setup.exe', state: 'blocked' }))
assert.equal(blocked.action, null)
assert.equal(blocked.status, OTHER_FILES_WORDS.blocked)
assert.ok(/^Blocked/.test(blocked.status))
// An archive can be brought in, but is asked about first (owner: other files come "with option to bring them in too"): it reads
// as left out, with the same button, and says that the question comes; once it is on its way or whole it is a file like any other.
const archive = otherFileWords(row({ name: 'Extras.zip', state: 'ask' }))
assert.deepEqual(archive, { name: 'Extras.zip', kind: '', status: 'Not downloaded', action: 'bring', actionLabel: 'Download this file too', muted: true, ask: true, question: "This is an archive. Shiru can't check what is inside it." })
// Every other type outside media files, pictures and plain text is asked about too (security audit 2026-11-12), in its own words;
// the engine's row says which question it is (`ask: 'file'`).
const other = otherFileWords(row({ name: 'Booklet.pdf', state: 'ask', ask: 'file' }))
assert.deepEqual([other.ask, other.action, other.question], [true, 'bring', "This is a .pdf file. Shiru can't check what is inside it."], 'the type is named, as the archive line names the archive')
assert.equal(fileQuestionFor('Notes.DOCX'), "This is a .docx file. Shiru can't check what is inside it.")
assert.equal(fileQuestionFor('Extras/readme'), "Shiru can't check what is inside this file.", 'no type in the name: the plain words')
assert.equal(fileQuestionFor('weird.name with spaces.and-a-very-long-ending'), "Shiru can't check what is inside this file.", 'an ending that is no type')
assert.equal(fileQuestionFor(undefined), "Shiru can't check what is inside this file.")
assert.equal(otherFileWords(row({ name: 'Extras.rar', state: 'ask', ask: 'archive' })).question, OTHER_FILES_WORDS.archiveQuestion)
assert.equal(otherFileWords(row({ name: 'cover.jpg', state: 'not_downloaded' })).question, undefined, 'no question for a file that needs none')
assert.ok(!/pdf|doc|iso|unpack|extract|malware|virus|macro/i.test(OTHER_FILES_WORDS.fileQuestion), OTHER_FILES_WORDS.fileQuestion)
assert.equal(otherFileWords(row({ name: 'Extras.zip', state: 'not_downloaded', ask: 'archive' })).ask, true, 'the same when the engine sends a flag')
assert.equal(otherFileWords(row({ name: 'Extras.zip', state: 'downloading', ask: 'archive', broughtIn: true })).ask, false)
assert.equal(otherFileWords(row({ name: 'Extras.zip', state: 'downloaded', ask: 'archive' })).ask, false)
assert.equal(asksFirst({ state: 'blocked', ask: true }), false, 'a blocked file is never asked about: it cannot be brought in')
assert.equal(otherFileWords(row({ name: 'setup.iso', state: 'blocked', ask: true })).action, null)
assert.ok(!/zip|rar|7z|unpack|extract|malware|virus/i.test(OTHER_FILES_WORDS.archiveQuestion), OTHER_FILES_WORDS.archiveQuestion)
// A row with no name falls back to its path, then a dash; an unknown state reads as left out.
assert.equal(otherFileWords({ path: 'a/b.txt', state: 'not_downloaded' }).name, 'a/b.txt')
assert.equal(otherFileWords({}).name, '–')
assert.equal(otherFileWords({ name: 'x', state: 'something new' }).action, 'bring')
// No technical word in what the viewer reads.
for (const text of Object.values(OTHER_FILES_WORDS)) assert.ok(!/torrent|seed|index|select|piece|hash/i.test(text), text)

assert.equal(moreFilesLine(12), 'and 12 more files')
assert.equal(moreFilesLine(1), 'and 1 more file')
for (const none of [0, null, undefined, -3, 'x', 1.5]) assert.equal(moreFilesLine(none), '', String(none))

console.log('other-files selftest: PASS')
