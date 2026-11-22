/**
 * A file only played from the release window is listed in the Library by its episodes too (R325; item
 * p1-1-27-played-file-in-library; common/modules/library/playedFiles.js): the server's proven file of the played row, holding
 * several episodes, counts for each of them in the Library; a row with no proof or several files keeps nothing; a record the
 * viewer filed under another show is left alone; a "wrong episode" mark still hides it; and the one-line seams.
 *
 * Run: node --experimental-default-type=module scripts/played-file-in-library-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { playedSpan, withPlayedSpan, createPlayedFiles } from '../common/modules/library/playedFiles.js'
import { torrentInfoByMedia } from '../common/modules/library/actions.js'
import { withoutMarked, addMark } from '../common/modules/library/wrongEpisodeCore.js'

const show = { media: { id: 101 }, episode: 7 }
// Episode 7 is the 2nd of 5 in this file (the server's `joined`: place 2 of 5): the file holds 6 to 10.
const joinedRow = { selectedFiles: [{ index: 3, path: 'Show/Show - 02.mkv', joined: { lo: 6, hi: 10, episode: 2, place: 2, episodes: 5 } }] }

assert.deepEqual(playedSpan(joinedRow, show), { mediaId: 101, span: { first: 6, last: 10 } })
assert.equal(playedSpan({ selectedFiles: [{ index: 3, path: 'a.mkv' }] }, show), null, 'a file of one episode: nothing new')
assert.equal(playedSpan({ selectedFiles: [...joinedRow.selectedFiles, { index: 4, path: 'b.mkv', joined: { place: 1, episodes: 2 } }] }, show), null, 'several files: not the one played')
assert.equal(playedSpan(null, show), null, 'no proof')
assert.equal(playedSpan(joinedRow, { episode: 7 }), null, 'no show')

// The record of a played download (torrent.js add: the episode asked; MediaHandler: the file's own guess).
const played = { mediaId: 101, span: { first: 6, last: 10 } }
const asPlayed = { hash: 'abc', mediaId: 101, episode: 7 }
const listed = (item) => [...(torrentInfoByMedia([{ hash: 'abc', item }]).get(101)?.episodes || [])].sort((a, b) => a - b)
assert.deepEqual(listed(asPlayed), [7], 'before: one episode')
assert.deepEqual(listed(withPlayedSpan(asPlayed, played)), [6, 7, 8, 9, 10], 'after: every episode the file holds')
const withGuess = { hash: 'abc', mediaId: 101, files: [{ fileHash: 'f1', mediaId: 101, episode: 2 }] }
assert.deepEqual(listed(withPlayedSpan(withGuess, played)), [2, 6, 7, 8, 9, 10], 'the file-name guess stays as it was')

// Filed under another show by the viewer: left alone.
const moved = { hash: 'abc', mediaId: 202, files: [{ fileHash: 'f1', mediaId: 202, episode: 1 }] }
assert.equal(withPlayedSpan(moved, played), moved)
assert.equal(withPlayedSpan(null, played), null)
assert.equal(withPlayedSpan(asPlayed, null), asPlayed)

// Marked "wrong episode" for one it holds: the played file no longer counts (wrongEpisodeCore.js strips its span).
const marks = addMark({}, { hash: 'abc', mediaId: 101, episode: 8 })
const marked = withoutMarked(marks, 'abc', withPlayedSpan(asPlayed, played))
assert.ok(!listed(marked).includes(8))

// Kept per download in this install's storage, across a restart; the newest 300.
let stored = null
const io = { load: () => stored, save: (v) => { stored = JSON.parse(JSON.stringify(v)) } }
let t = 0
const keep = createPlayedFiles({ ...io, now: () => ++t })
assert.equal(keep.remember('ABC', show, joinedRow), true)
assert.equal(keep.remember('def', show, { selectedFiles: [] }), false)
assert.deepEqual(createPlayedFiles(io).of('abc'), played, 'after a restart')
assert.equal(createPlayedFiles(io).of('def'), null)
for (let i = 0; i < 305; i++) keep.remember(`h${i}`, show, joinedRow)
assert.equal(Object.keys(stored).length, 300)
assert.equal(keep.of('abc'), null, 'the oldest went first')
assert.deepEqual(createPlayedFiles({ load: () => { throw new Error('x') }, save: () => {} }).of('abc'), null, 'unreadable storage: nothing')

// The seams.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const release = read('common/modals/torrent/components/ReleaseSearch.svelte')
assert.match(release, /\n    rememberPlayedFile\(result\.hash, search, result\.delivery\)\n    add\(bytes \? bytesToBase64\(payload\.id\) : payload\.id, asked, result\.hash, undefined, bytes\)\n/)
const index = read('common/modules/library/index.js')
assert.equal((index.match(/withoutWrong\(hash, withPlayedFile\(hash, getId\(hash, \{\}, true\)\)\)/g) || []).length, 2, 'both Library readers of downloads')

console.log('played-file-in-library selftest: ok')
