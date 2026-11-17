// node --experimental-default-type=module common/modules/library/wrongShow.selftest.mjs
// "Wrong show…" in the Library: the words and the small rules of its screens (wrongShow.js).
import assert from 'node:assert/strict'
import { WRONG_SHOW, WRONG_SHOW_TIP, MATCH_AGAIN, WHICH_SHOW, WHICH_EPISODE, MATCHING_AGAIN, UNDO, MOVE_NOTE, episodePaths, fileName, titleFromPath, alsoLabel, listedLine, notOnListLine, placedCountLabel, placedUnderLine, sameEpisodeLine } from './wrongShow.js'

// The words (owner's wording rule: plain, no technical term).
assert.deepEqual([WRONG_SHOW, MATCH_AGAIN, WHICH_SHOW, WHICH_EPISODE], ['Wrong show…', 'Match automatically again', 'Which show is this file?', 'Which episode is this?'])
assert.equal(WRONG_SHOW_TIP, 'Stays until the file is moved, renamed or replaced.')
for (const text of [WRONG_SHOW, WRONG_SHOW_TIP, MATCH_AGAIN, WHICH_SHOW, WHICH_EPISODE, MATCHING_AGAIN]) assert.doesNotMatch(text, /\b(match(ed)? id|media ?id|anilist id|store|cache|path|mtime|lookup|resolve)\b/i, text)

// The files of one episode of a show's Library card.
const card = { files: [{ path: 'D:\\Anime\\Show\\Show - 01.mkv', episode: 1 }, { path: 'D:\\Anime\\Show\\Show - 02.mkv', episode: 2 }, { path: 'D:\\Anime\\Show\\Show - 02 (v2).mkv', episode: 2 }, { episode: 3 }] }
assert.deepEqual(episodePaths(card, 2), ['D:\\Anime\\Show\\Show - 02.mkv', 'D:\\Anime\\Show\\Show - 02 (v2).mkv'])
assert.deepEqual(episodePaths(card, '1'), ['D:\\Anime\\Show\\Show - 01.mkv'])
assert.deepEqual(episodePaths(card, 3), [], 'an episode the Library knows from a download only has no file to correct')
for (const none of [null, undefined, {}, { files: null }]) assert.deepEqual(episodePaths(none, 1), [])
assert.deepEqual(episodePaths(card, 'x'), [])

assert.equal(fileName('D:\\Anime\\Show\\Show - 01.mkv'), 'Show - 01.mkv')
assert.equal(fileName('/home/me/Anime/Show - 01.mkv'), 'Show - 01.mkv')
assert.equal(fileName(''), '')

// What goes into the picker's search box: the show's name as the file states it, roughly.
for (const [path, title] of [
  ['D:\\Anime\\[SubsPlease] Sousou no Frieren - 05 (1080p) [ABCD1234].mkv', 'Sousou no Frieren'],
  ['/a/[Erai-raws] Kimi no Na wa - Movie [1080p].mkv', 'Kimi no Na wa - Movie'],
  ['/a/Show.Name.S01E05.1080p.WEB.x264-GRP.mkv', 'Show Name'],
  ['/a/Show Name - 12v2 [720p].mkv', 'Show Name'],
  ['/a/Show Name Episode 7.mp4', 'Show Name'],
  ['/a/Show_Name_03.avi', 'Show Name'],
  ['/a/One Piece - 1071 [1080p].mkv', 'One Piece'],
  ['/a/86 - 03.mkv', '86'],
  ['/a/Movie Title (2019) [BD 1080p].mkv', 'Movie Title']
]) assert.equal(titleFromPath(path), title, path)
assert.equal(titleFromPath(''), '')

// The checkbox: named for the show the files are listed under now.
assert.equal(alsoLabel(3, 'Bleach'), 'Also the other 3 files in this folder listed under Bleach')
assert.equal(alsoLabel(1, 'Bleach'), 'Also the other 1 file in this folder listed under Bleach')
assert.equal(alsoLabel(2, ''), 'Also the other 2 files in this folder listed under the same show')
assert.equal(alsoLabel(0, 'Bleach'), '', 'no other file: no checkbox')
// The episode has more than one file: the window says which others the answer moves.
assert.equal(sameEpisodeLine([]), '')
assert.equal(sameEpisodeLine(null), '')
assert.equal(sameEpisodeLine(['Show - 02 v2.mkv']), 'Your answer also moves Show - 02 v2.mkv: it is listed as this episode too.')
assert.equal(sameEpisodeLine(['a.mkv', 'b.mkv']), 'Your answer also moves 2 other files listed as this episode: a.mkv, b.mkv.')
assert.equal(sameEpisodeLine(['a.mkv', 'b.mkv', 'c.mkv', 'd.mkv', 'e.mkv']), 'Your answer also moves 5 other files listed as this episode: a.mkv, b.mkv, c.mkv and 2 more.')

// The line after the answer.
assert.equal(listedLine({ showName: 'Naruto', episode: 5 }), 'Listed under Naruto, episode 5.')
assert.equal(listedLine({ showName: 'Naruto', episode: 5, files: 4 }), '4 files are now listed under Naruto.')
assert.equal(listedLine({ showName: 'Naruto' }), 'Listed under Naruto.')
assert.equal(listedLine({ episode: 2 }), 'Listed under the show you chose, episode 2.')

// A show on none of the viewer's lists: said before the answer (the Library would list the file nowhere).
assert.equal(notOnListLine('Naruto'), 'Naruto is not on your list. The Library lists only shows on your list, so this file will not appear until it is.')
assert.ok(notOnListLine('').startsWith('This show is not on your list.'))
assert.equal(UNDO, 'Undo')

// Said in the window before the answer, not only in a hover text (coordinator's wording).
assert.equal(MOVE_NOTE, 'If you move or rename this file later, Shiru matches it again by itself.')

// The standing line for the files the viewer placed, and each file's line in its list.
assert.equal(placedCountLabel(3), 'Files you placed yourself: 3')
assert.equal(placedCountLabel(1), 'Files you placed yourself: 1')
assert.equal(placedUnderLine({ showName: 'Naruto', episode: 5 }), 'Listed under Naruto, episode 5')
assert.equal(placedUnderLine({ showName: 'Naruto' }), 'Listed under Naruto')
assert.equal(placedUnderLine({ episode: 2 }), 'Listed under a show that is not loaded yet, episode 2')

// Episode 0 can be chosen (open work 5.43): the store keeps the viewer's 0, the window offers it, and no episode given keeps the
// file's own number (the checkbox's other files of the folder).
{
  const { matchByViewer } = await import('./diskMapVerify.js')
  const { readFileSync } = await import('node:fs')
  const start = { 'D:/Anime/Show - OVA.mkv': { mediaId: 7, episode: 3, mtime: 5, size: 9 } }
  assert.deepEqual(matchByViewer(start, ['D:/Anime/Show - OVA.mkv'], { mediaId: 99, episode: 0 }).next['D:/Anime/Show - OVA.mkv'], { mediaId: 99, episode: 0, mtime: 5, size: 9, byViewer: true })
  assert.equal(matchByViewer(start, ['D:/Anime/Show - OVA.mkv'], { mediaId: 99 }).next['D:/Anime/Show - OVA.mkv'].episode, 3)
  assert.equal(matchByViewer(start, ['D:/Anime/Show - OVA.mkv'], { mediaId: 99, episode: null }).next['D:/Anime/Show - OVA.mkv'].episode, 3)
  assert.equal(matchByViewer(start, ['D:/Anime/Show - OVA.mkv'], { mediaId: 99, episode: -1 }).next['D:/Anime/Show - OVA.mkv'].episode, 3)
  const flow = readFileSync(new URL('./wrongShowFlow.js', import.meta.url), 'utf8')
  assert.doesNotMatch(flow, /noZero/, '"Wrong show…" no longer leaves episode 0 out of the window')
}

console.log('wrongShow selftest: ok')
