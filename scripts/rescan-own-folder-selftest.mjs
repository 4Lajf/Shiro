// "Rescan" forgets a saved download whose files are gone. It also removed a file of that download's NAME from the download
// folder in Settings, even when the download's own folder is another one (AutoGrab's folder, or the folder of its own a
// download gets when it names a file another download holds: client/lib/heldFiles.js). The file removed was then somebody
// else's: the other download's, under the same name. A forgotten download now only ever touches its own folder.
//
// The app's real engine (client/core/webtorrent.js) on a temp download folder: saved records are written as the engine
// writes them, a rescan is asked for as the app asks, and the folder is looked at afterwards. No network, no torrent added.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/rescan-own-folder-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import bencode from 'bencode'
import { CACHE_FOLDER_NAME } from '../client/lib/writePlaces.js'

register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))
const { default: TorrentClient } = await import('../client/core/webtorrent.js')

let finished = false
process.on('exit', () => { if (!finished) { console.error('rescan-own-folder selftest: stopped before its end'); process.exitCode = 1 } })
const timeout = setTimeout(() => { console.error('rescan-own-folder selftest exceeded 2 minutes'); process.exit(1) }, 120_000)

const root = mkdtempSync(path.join(tmpdir(), 'shiru-rescan-'))
const downloads = path.join(root, 'downloads')
const cache = path.join(downloads, CACHE_FOLDER_NAME)
mkdirSync(cache, { recursive: true })
/** A saved download as the engine saves one: the release's own description, and the folder it was written to. */
const records = []
function save (name, folder, salt) {
  const info = { name: Buffer.from(name), 'piece length': 16384, pieces: Buffer.alloc(20, salt), length: 10 }
  // Under its fingerprint, as the engine names a record.
  const hash = createHash('sha1').update(bencode.encode(info)).digest('hex')
  writeFileSync(path.join(cache, hash), bencode.encode({ info, ...(folder ? { downloadPath: folder } : {}) }))
  records.push(hash)
}

const ipc = new EventEmitter()
ipc.send = () => {}
const messages = []
// "Persist Files" off: a saved download whose files are not all there is forgotten by a rescan, not started again.
const worker = new TorrentClient(ipc, async () => Infinity, 'node', {
  dht: false, torrentUTP: false, torrentPeX: false, maxConns: 20, downloadLimit: -1, uploadLimit: -1, torrentPort: 0, dhtPort: 0,
  torrentPersist: false, torrentStreamedDownload: false, torrentPathNew: downloads, trackers: [], seedingLimit: 1, playerPath: ''
}, null)
worker.lsd = false
ipc.emit('torrent:port', { ports: [{ postMessage: (message) => messages.push(message) }] })
let failed = null
worker.on('error', (error) => { failed = error })

try {
  // The first download's file, finished long ago and still on disk; the app no longer has a record of it.
  writeFileSync(path.join(downloads, 'Show - 01.mkv'), 'the first download')
  // A second release of the same name was kept apart in a folder of its own, and never fetched anything: only its record is left.
  const apart = path.join(downloads, 'Show - 01 (separate copy 0123abcd)')
  save('Show - 01.mkv', apart, 1)
  // The same for a download made into AutoGrab's own folder, outside the download folder.
  const autograb = path.join(root, 'autograb')
  mkdirSync(autograb)
  writeFileSync(path.join(downloads, 'Other - 01.mkv'), 'another finished file')
  save('Other - 01.mkv', autograb, 2)
  // And one with no folder of its own (written to the download folder) whose file is gone: forgotten, as before.
  save('Gone - 01.mkv', null, 3)

  await worker.handleMessage({ data: { type: 'rescan' } })
  // What the engine tells the app arrives a moment later.
  for (let waited = 0; waited < 15_000 && !messages.some((message) => message?.type === 'rescan_done'); waited += 50) await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(failed, null)
  const said = messages.filter((message) => message?.type === 'info').map((message) => String(message.data))
  assert.ok(said.some((line) => /3 removed from cache/.test(line)), `the three records are forgotten: ${JSON.stringify(said)}`)
  assert.deepEqual(readdirSync(cache).filter((name) => records.includes(name)), [], 'their records are gone')
  assert.equal(readFileSync(path.join(downloads, 'Show - 01.mkv'), 'utf8'), 'the first download', 'the first download\'s file is still there')
  assert.equal(readFileSync(path.join(downloads, 'Other - 01.mkv'), 'utf8'), 'another finished file', 'and so is the file that only shares a name with AutoGrab\'s download')
  assert.ok(!existsSync(apart), 'nothing was made in the folder of its own')
  console.log('  ok a rescan that forgets a download leaves a file of the same name in the download folder alone')
  console.log('rescan-own-folder selftest: 1 passed')
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  clearTimeout(timeout)
  finished = true
  const gone = once(ipc, 'destroyed')
  worker.destroy()
  await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 10_000))])
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('shiru-rescan-')) rmSync(root, { recursive: true, force: true })
}
process.exit(process.exitCode || 0)
