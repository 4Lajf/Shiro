// A download row's "other files" (common/modules/otherFilesWords.js): how each file of the release that is not a video reads,
// and the one action it has. The rows are the engine's (torrentSelection.js `otherFileRows`).
// Run: node --experimental-default-type=module scripts/other-files-selftest.mjs
import assert from 'node:assert/strict'
import { otherFileWords, moreFilesLine, OTHER_FILES_WORDS } from '../common/modules/otherFilesWords.js'

const row = (o) => ({ index: 4, path: 'Pack/Extras/Booklet.pdf', name: 'Booklet.pdf', size: 1000, kind: 'other', state: 'not_downloaded', withEpisode: false, broughtIn: false, downloaded: 0, ...o })

// Left out by default: said so, and it can be brought in.
assert.deepEqual(otherFileWords(row()), { name: 'Booklet.pdf', kind: '', status: 'Not downloaded', action: 'bring', actionLabel: 'Download this file too', muted: true })
// Brought in by the viewer, on its way: its percent, and it can be left out again.
assert.deepEqual(otherFileWords(row({ state: 'downloading', broughtIn: true, downloaded: 250 })), { name: 'Booklet.pdf', kind: '', status: '25%', action: 'leave', actionLabel: 'Stop downloading this file', muted: false })
// Came with the episode: no action of its own (it goes with the episode).
assert.deepEqual(otherFileWords(row({ name: 'Show - 01.eng.ass', kind: 'subtitle', state: 'downloading', withEpisode: true, downloaded: 999 })), { name: 'Show - 01.eng.ass', kind: 'Subtitles', status: '99%', action: null, actionLabel: '', muted: false })
assert.equal(otherFileWords(row({ state: 'downloading', broughtIn: true, downloaded: 1000 })).status, '99%', 'never "100%" before the engine says it is whole')
assert.equal(otherFileWords(row({ state: 'downloading', broughtIn: true, size: 0 })).status, '0%')
// Whole: said so, nothing to do.
assert.deepEqual(otherFileWords(row({ kind: 'font', name: 'a.ttf', state: 'downloaded', withEpisode: true, downloaded: 1000 })), { name: 'a.ttf', kind: 'Font', status: 'Downloaded', action: null, actionLabel: '', muted: false })
assert.equal(otherFileWords(row({ kind: 'audio', state: 'downloaded' })).kind, 'Audio')
// A file type the app never writes: shown as blocked, and it cannot be brought in.
const blocked = otherFileWords(row({ name: 'setup.exe', state: 'blocked' }))
assert.equal(blocked.action, null)
assert.equal(blocked.status, OTHER_FILES_WORDS.blocked)
assert.ok(/^Blocked/.test(blocked.status))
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
