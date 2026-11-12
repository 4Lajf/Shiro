// Playing an episode from a download that holds a file known to be that episode: the real common/modules/torrent.js add() pins
// that file and sends the engine no episode number. Read off the names, episode 7 of a show released five to a file (Saiki K.,
// Onipan!) is the file named 07, which holds episodes 31 to 35; the proven file is the one named 02.
// Which file is known: scripts/joined-files-selftest.mjs (the app's real store of proofs). Here: what add() does with the answer.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/play-proven-file-selftest.mjs
import assert from 'node:assert/strict'
import { torrent, settle, setSettings, watchdog } from './stage-stand.mjs'

// A folder is chosen: the "where should downloads go" question plays no part here.
setSettings({ torrentPathNew: 'D:/Anime', downloadFolderAsked: true })

const streamed = []
globalThis.__engine.stream = (...args) => { streamed.push(args) }
// By the app's own alias: the stand's stood-in player store, the one torrent.js writes to.
const { nowPlaying } = await import('@/components/MediaHandler.svelte')

const PACK = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const media = { id: 21804 }
const asked = []
globalThis.__provenFile = (hash, mediaId, episode) => {
  asked.push([hash, mediaId, episode])
  return hash === PACK && mediaId === 21804 && episode >= 6 && episode <= 10 ? 'saiki-02' : null
}

// Episode 7 of a download whose file 02 is proven to hold it.
await torrent.add(PACK, { media, episode: 7 }, PACK)
await settle()
assert.deepEqual(asked.at(-1), [PACK, 21804, 7])
assert.equal(streamed.length, 1)
assert.deepEqual(streamed[0][4], { episodes: [] }, 'no episode number goes to the engine: it would pick the file named 07')
assert.equal(nowPlaying.value.fileHash, 'saiki-02', 'the player is given the proven file')
assert.equal(nowPlaying.value.episode, 7, 'and still knows which episode was asked')

// An episode no file is known for: as before, the episode number is sent and no file is pinned.
await torrent.add(PACK, { media, episode: 31 }, PACK)
await settle()
assert.deepEqual(streamed[1][4], { episodes: [31] })
assert.equal(nowPlaying.value.fileHash, undefined)

// A row played from the download list names its file itself: not asked about, and left as it is.
const before = asked.length
await torrent.add(PACK, { media, episode: 7, fileHash: 'row-file' }, PACK)
await settle()
assert.equal(asked.length, before)
assert.equal(nowPlaying.value.fileHash, 'row-file')
assert.deepEqual(streamed[2][4], { episodes: [] })

// A play with no known download (a link), or with no show: nothing is asked.
await torrent.add(PACK, { episode: 7 }, PACK)
await torrent.add(OTHER, { media, episode: 7 }, undefined)
await settle()
assert.equal(asked.length, before)
assert.deepEqual(streamed[4][4], { episodes: [7] })

clearTimeout(watchdog)
console.log('play-proven-file-selftest: ok (a play of an episode pins the file known to be it and sends no episode number)')
process.exit(0)
