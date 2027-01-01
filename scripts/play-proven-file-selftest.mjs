// Playing an episode from a download that holds a file known to be that episode: the real common/modules/torrent.js add() pins
// that file and sends the engine no episode number. Read off the names, episode 7 of a show released five to a file (Saiki K.,
// Onipan!) is the file named 07, which holds episodes 31 to 35; the proven file is the one named 02.
// Which file is known: scripts/joined-files-selftest.mjs (the app's real store of proofs). Here: what add() does with the answer.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/play-proven-file-selftest.mjs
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
assert.deepEqual(streamed[0][4], { episodes: [], fileHash: 'saiki-02' }, 'the engine is told the proven file and no episode number: that would pick the file named 07')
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
assert.deepEqual(streamed[2][4], { episodes: [], fileHash: 'row-file' })

// A play with no known download (a link), or with no show: nothing is asked.
await torrent.add(PACK, { episode: 7 }, PACK)
await torrent.add(OTHER, { media, episode: 7 }, undefined)
await settle()
assert.equal(asked.length, before)
assert.deepEqual(streamed[4][4], { episodes: [7] })

// A play counts from the press: what was opened while its link was looked up stays, whichever way it was opened.
{
  const { files } = await import('@/components/MediaHandler.svelte')
  const { playRelease } = await import('../common/modals/torrent/releaseWindow.js')
  const other = { id: 2 }
  const pressed = async (meanwhile) => {
    let answer
    const from = streamed.length
    const said = []
    const play = playRelease({
      check: () => new Promise((resolve) => { answer = resolve }),
      refused: () => said.push('refused'),
      start: () => torrent.add(PACK, { media, episode: 31 }, PACK),
      handedOver: () => said.push('handedOver'),
      started: () => said.push('started')
    })
    await meanwhile()
    answer({ id: PACK })
    const plays = await play
    await settle()
    return { plays, said, streamed: streamed.slice(from).map(([id]) => id), shows: nowPlaying.value.media?.id }
  }
  files.set([])
  assert.deepEqual(await pressed(async () => {}), { plays: true, said: ['handedOver', 'started'], streamed: [PACK], shows: media.id })
  // Another release.
  assert.deepEqual(await pressed(() => torrent.add(OTHER, { media: other, episode: 1 }, OTHER)), { plays: false, said: [], streamed: [OTHER], shows: other.id })
  // A saved file, or an episode of the PC: no download of the engine.
  assert.deepEqual(await pressed(async () => { nowPlaying.set({ media: other, episode: 1 }); files.set([{ name: '01.mkv', path: 'D:/01.mkv', localFile: true }]) }), { plays: false, said: [], streamed: [], shows: other.id })
  assert.equal(files.value.length, 1, 'its file stays in the player')
  // What was opened before the press and only gets its files now takes nothing from it.
  await torrent.add(OTHER, { media: other, episode: 1 }, OTHER)
  assert.deepEqual(await pressed(async () => { files.set([{ name: '01.mkv', infoHash: OTHER }]) }), { plays: true, said: ['handedOver', 'started'], streamed: [PACK], shows: media.id })
  // The same while a play waits inside add() itself (a feed's link, the question about the folder).
  setSettings({})
  const { folderQuestion, keepTemporaryFolder } = await import('../common/modules/downloadFolder.js')
  const waits = torrent.add(PACK, { media, episode: 31 }, PACK)
  for (let i = 0; i < 50 && !folderQuestion.value; i++) await settle()
  const from = streamed.length
  const newest = torrent.add(OTHER, { media: other, episode: 1 }, OTHER)
  await settle()
  const question = folderQuestion.value
  keepTemporaryFolder()
  question.done(true)
  assert.deepEqual([await waits, await newest], [false, true])
  assert.deepEqual(streamed.slice(from).map(([id]) => id), [OTHER])
}

clearTimeout(watchdog)
console.log('play-proven-file-selftest: ok (a play of an episode pins the file known to be it and sends no episode number)')
process.exit(0)
