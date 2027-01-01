// Which file the player starts on (playbackPick.js). One Piece 435 from the release list, autoplayed into the
// "[Koten Gars] One Piece - Season 13 {S19 - Whole Cake}" pack (episodes 783-877), opened episode 783; the asked episode was
// never looked for. Run: node --experimental-default-type=module common/modules/playbackPick.selftest.mjs
import assert from 'node:assert/strict'
import { pickPlaybackFile, missingEpisodeNotice } from './playbackPick.js'

const OP = 21
const file = (episode, id = OP, hash = `h${episode}`) => ({ name: `One Piece - ${episode}.mkv`, fileHash: hash, media: { episode, media: { id } } })
const wholeCake = [783, 784, 785, 786].map((e) => file(e))
const impelDown = [433, 434, 435, 436].map((e) => file(e))
let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

ok('the One Piece case: 435 asked, a pack of 783-786 -> nothing plays, the viewer is told', () => {
  const r = pickPlaybackFile({ result: wholeCake, asked: { mediaId: OP, episode: 435 }, guessEpisode: 1 })
  assert.equal(r.file, null)
  assert.equal(r.missing, 435)
  assert.deepEqual(missingEpisodeNotice(435), {
    title: "Episode 435 isn't in this download",
    description: 'It is paused. Choose another one for this episode.'
  })
})

ok('the asked episode wins over list progress (it was ignored unless the server named the file)', () => {
  const r = pickPlaybackFile({ result: impelDown, asked: { mediaId: OP, episode: 435 }, guessEpisode: 433 })
  assert.equal(r.file, impelDown[2])
})

ok('a pinned file (download list) and a pinned hash still win', () => {
  assert.equal(pickPlaybackFile({ result: wholeCake, pinned: wholeCake[1], asked: { mediaId: OP, episode: 435 } }).file, wholeCake[1])
  assert.equal(pickPlaybackFile({ result: wholeCake, wantHash: 'h785', asked: { mediaId: OP, episode: 435 } }).file, wholeCake[2])
})

ok('no asked episode (opening a pack to browse it) keeps the old order: progress, episode 1, first file', () => {
  assert.equal(pickPlaybackFile({ result: impelDown, guessEpisode: 434 }).file, impelDown[1])
  assert.equal(pickPlaybackFile({ result: [file(2), file(1)], guessEpisode: 9 }).file.media.episode, 1)
  assert.equal(pickPlaybackFile({ result: wholeCake }).file, wholeCake[0])
})

ok('a single-file release plays even when its number reads differently (it is the release picked for this episode)', () => {
  const one = [file(14)]
  assert.equal(pickPlaybackFile({ result: one, asked: { mediaId: OP, episode: 435 } }).file, one[0])
})

ok('files with no episode numbers are not called missing', () => {
  const blank = [{ name: 'a.mkv', media: { media: { id: OP } } }, { name: 'b.mkv', media: { media: { id: OP } } }]
  assert.equal(pickPlaybackFile({ result: blank, asked: { mediaId: OP, episode: 435 } }).file, blank[0])
})

ok('another show\'s files in the pack do not count as the asked episode', () => {
  const mixed = [file(435, 999), file(783)]
  assert.equal(pickPlaybackFile({ result: mixed, asked: { mediaId: OP, episode: 435 } }).missing, 435)
})

ok('episode 0 is an episode', () => {
  const zero = [file(0), file(1)]
  assert.equal(pickPlaybackFile({ result: zero, asked: { mediaId: OP, episode: 0 } }).file, zero[0])
})

ok('a file named for two episodes is picked for either of them', () => {
  const pairs = ['1 ~ 2', '3 ~ 4', '5 ~ 6'].map((e) => file(e))
  for (const [episode, at] of [[1, 0], [2, 0], [3, 1], [4, 1], [6, 2]]) assert.equal(pickPlaybackFile({ result: pairs, asked: { mediaId: OP, episode } }).file, pairs[at], `episode ${episode}`)
  assert.equal(pickPlaybackFile({ result: pairs, asked: { mediaId: OP, episode: 7 } }).missing, 7)
  const mixed = [file('1 ~ 2'), file(3)]
  assert.equal(pickPlaybackFile({ result: mixed, asked: { mediaId: OP, episode: 2 } }).file, mixed[0])
  assert.equal(pickPlaybackFile({ result: [file('1 ~ 3'), file(2)], asked: { mediaId: OP, episode: 2 } }).file.media.episode, 2, 'its own file goes first')
  assert.equal(pickPlaybackFile({ result: pairs, guessEpisode: 4 }).file, pairs[1])
})

console.log(`playbackPick selftest: ok (${passed} cases)`)
