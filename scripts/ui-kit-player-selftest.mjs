/**
 * The UI Kit's player scene (R339, step 5 of the kit's plan): the made-up video gets its length written in (the browser's recorder
 * leaves it out, and the player's seek bar would be endless), the made-up show can never be marked watched on a list by the
 * player, and the scene is in the kit's table.
 *
 * Run: node --experimental-default-type=module scripts/ui-kit-player-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { addWebmDuration, readVint, writeVint } from '../common/routes/showcase/standInVideo.js'
import { PLAYER_STATES, playerMedia, playerFiles, videoAddresses } from '../common/routes/showcase/playerFixtures.js'

const playerSource = () => readFileSync(new URL('../common/routes/player/PlayerPage.svelte', import.meta.url), 'utf8')

// Sizes.
for (const [value, length] of [[0, 1], [5, 1], [125, 1], [126, 2], [1000, 2], [123456, 8]]) {
  const bytes = writeVint(value, length)
  assert.equal(bytes.length, length)
  assert.deepEqual(readVint(bytes, 0), { length, value }, `${value} in ${length}`)
}
assert.equal(readVint(Uint8Array.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0).value, null, 'unknown size')
assert.throws(() => writeVint(127, 1))

// A file shaped like the recorder's: header, a segment of unknown size, Info (time scale and app name), then the tracks.
function file (infoBody, infoSize = writeVint(infoBody.length, 1)) {
  const header = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01]
  const segment = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]
  const tracks = [0x16, 0x54, 0xae, 0x6b, 0x81, 0x00]
  return Uint8Array.from([...header, ...segment, 0x15, 0x49, 0xa9, 0x66, ...infoSize, ...infoBody, ...tracks])
}
const infoBody = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x4d, 0x80, 0x81, 0x41]
const before = file(infoBody)
const after = addWebmDuration(before, 8123.5)
const infoAt = 21
assert.deepEqual([...after.subarray(infoAt, infoAt + 4)], [0x15, 0x49, 0xa9, 0x66])
const size = readVint(after, infoAt + 4)
assert.equal(size.value, infoBody.length + 11, 'Info grew by the length element')
const body = after.subarray(infoAt + 4 + size.length, infoAt + 4 + size.length + size.value)
assert.deepEqual([...body.subarray(0, infoBody.length)], infoBody, 'what Info held stays first')
assert.deepEqual([...body.subarray(infoBody.length, infoBody.length + 3)], [0x44, 0x89, 0x88])
assert.equal(new DataView(body.buffer, body.byteOffset + infoBody.length + 3, 8).getFloat64(0), 8123.5, 'the length in ms')
assert.deepEqual([...after.subarray(after.length - 6)], [0x16, 0x54, 0xae, 0x6b, 0x81, 0x00], 'the tracks follow unchanged')
assert.deepEqual([...after.subarray(0, infoAt)], [...before.subarray(0, infoAt)], 'header and segment unchanged')
assert.equal(addWebmDuration(after, 1), after, 'a file that names its length is left as it is')
assert.equal(addWebmDuration(Uint8Array.from([1, 2, 3]), 1).length, 3, 'no Info part: unchanged')

// An Info part whose new size no longer fits its one-byte size gets an eight-byte one.
const big = Array.from({ length: 120 }, () => 0xec) // filler bytes stand in for longer app names
const grown = addWebmDuration(file(big), 10)
const grownSize = readVint(grown, infoAt + 4)
assert.deepEqual(grownSize, { length: 8, value: 131 })
assert.equal(grown.length, file(big).length + 11 + 7)

// The made-up show: the player marks an episode watched on a list only for a show with an episode count or a next airing.
assert.throws(() => playerMedia({ episodes: 12, title: { userPreferred: 'x' } }))
assert.throws(() => playerMedia({ nextAiringEpisode: { episode: 3 }, title: { userPreferred: 'x' } }))
const np = playerMedia({ episodes: null, nextAiringEpisode: null, title: { userPreferred: 'Made-up Show' } })
assert.equal(np.title, 'Made-up Show')
assert.equal(np.episode, 2)
const files = playerFiles('blob:x')
assert.ok(files.every(f => /\.webm$/.test(f.name) && f.url === 'blob:x' && !f.failed))
assert.ok(playerFiles('blob:x', true).every(f => f.failed), 'the "show not known" state marks its files')

// Later states never loaded their video (the look of 20 Nov 06:08): at the video's end the player started the scene's second
// made-up file, and starting a file frees the address of the video its seek-bar pictures came from, which was the one address every
// state shared. One file, so the end is the end; and each state's player has its own address, freed only when the scene is left.
const thumbnailsSource = () => readFileSync(new URL('../common/modules/player/thumbnails.js', import.meta.url), 'utf8')
assert.equal(files.length, 1, 'one file: the player has no next file to move to at the end')
assert.match(thumbnailsSource(), /#releaseVideo\s*\(|URL\.revokeObjectURL\(this\.#data\.video\?\.src\)/, 'the player still frees its picture video on a new file (why each state needs its own)')
const made = []
const freed = []
let n = 0
const addresses = videoAddresses(blob => { const url = `blob:${blob}-${++n}`; made.push(url); return url }, url => freed.push(url))
const a = addresses.next('video')
const b = addresses.next('video')
assert.notEqual(a, b, 'each state gets its own address')
assert.deepEqual(freed, [], 'no address is freed while the scene is open')
addresses.freeAll()
assert.deepEqual(freed, [a, b], 'leaving the scene frees every address it made')
addresses.freeAll()
assert.deepEqual(freed, [a, b], 'and only once')
const scene = readFileSync(new URL('../common/routes/showcase/scenes/PlayerScene.svelte', import.meta.url), 'utf8')
assert.match(scene, /\$: files = recorded \? playerFiles\(addresses\.next\(recorded\), state === 'unknown'\)/, 'the scene makes a new address for each state')
assert.match(scene, /onDestroy\(\(\) => addresses\.freeAll\(\)\)/, 'the scene frees its addresses on leaving')
assert.doesNotMatch(scene, /URL\.createObjectURL\(blob\) \}\)/, 'no single address made once and shared by every state')
const ids = PLAYER_STATES.map(s => s.id)
assert.equal(new Set(ids).size, ids.length)
for (const id of ['paused', 'playing', 'ended', 'keys', 'stats', 'unknown', 'mini']) assert.ok(ids.includes(id), id)

// The scene is in the kit's table and its file exists; it uses the player's own key actions by the names the player gives them.
const table = readFileSync(new URL('../common/routes/showcase/scenes.js', import.meta.url), 'utf8')
assert.match(table, /\{ id: 'player', label: 'Player', component: PlayerScene \}/)
assert.ok(existsSync(new URL('../common/routes/showcase/scenes/PlayerScene.svelte', import.meta.url)))
const player = readFileSync(new URL('../common/routes/player/PlayerPage.svelte', import.meta.url), 'utf8')
for (const id of ['help_outline', 'list']) assert.ok(player.includes(`id: '${id}'`), `the player still names its key action ${id}`)
assert.match(player, /export function playFile/, 'the player still lets its holder start a file')

// The player says a video with no sound track cannot be played, and that message covered the scene's state buttons (the look of
// 18 Nov 12:26): the made-up video is recorded with a silent sound track, in a format that carries sound.
assert.match(player, /audioTracks\.length/, 'the player still checks for a sound track')
const recorder = readFileSync(new URL('../common/routes/showcase/standInVideo.js', import.meta.url), 'utf8')
assert.match(recorder, /createMediaStreamDestination\(\)/, 'the made-up video has a sound track to record')
assert.match(recorder, /stream\.addTrack\(track\)/, 'its sound track is recorded with the picture')
assert.match(recorder, /gain\.value = 0/, 'the sound track is silent')
assert.match(recorder, /codecs=vp9,opus/, 'the recording format carries sound')

console.log('ui-kit-player-selftest: ok')
