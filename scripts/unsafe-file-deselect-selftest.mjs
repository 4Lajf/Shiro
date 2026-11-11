// A torrent whose episode sits beside a dangerous file (`setup.exe`, a DVD-ROM folder, a `.url` shortcut) is delivered with
// that file left out, never written (owner: "deselect flagged files, only once provably safe").
//
// The safety proof is a local swarm of synthetic bytes driving the real torrent worker (client/core/webtorrent.js, WebTorrent
// 3.0.21, fs-chunk-store 5.0.1). No public tracker, DHT, LSD, NAT mapping or media download. Every dangerous file shares a
// boundary piece with a file the worker keeps, and one piece holds nothing but dangerous bytes:
// 1. With the default store, the deselected dangerous file bordering the episode still gets the boundary piece's bytes. This is the hazard.
// 2. Streamed mode: the worker delivers episode 01, and then everything it can be made to select. No dangerous path, folder or
//    byte is ever on disk.
// 3. Background mode: the whole torrent completes and seeds. After a restart with a dead swarm the kept files are still complete
//    from disk, and nothing dangerous appears.
// 4. A torrent with no other video is still destroyed whole.
//
// Which releases are delivered beside a dangerous file is the index server's verdict (its walk); the worker's
// guard here is the app's: a dangerous file is never written, whatever was staged.
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { readFileSync, existsSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import WebTorrent from '../client/node_modules/webtorrent/index.js'
import { dangerousTorrentFileIndexes, isDangerousTorrentFileName } from '../common/modules/torrentSafety.js'

register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))
const { default: TorrentClient } = await import('../client/core/webtorrent.js')

// --- The worker wires the guard on its one media add -----------------------------------------------------------------------
{
  const source = readFileSync(new URL('../client/core/webtorrent.js', import.meta.url), 'utf8')
  assert.equal(source.match(/\bthis\.add\(/g)?.length, 1, 'one media add in the worker')
  assert.match(source, /this\.add\(structuredClone\(cache \?\? id\), \{[^}]*store: UnsafeFileGuardStore,/)
}

// --- A name is judged as the store will write it (security audit 2026-11-11, row 3) -----------------------------------------
// The file store drops the characters Windows forbids before it writes a name, so "x.mkv.ex:e" would land as "x.mkv.exe".
// Such a file is refused like any program: never opened, never written. (No such name can be seeded from a Windows disk, so
// this builds the store itself, as WebTorrent does, and reads what it would write.)
{
  const { default: UnsafeFileGuardStore } = await import('../client/lib/unsafeFileStore.js')
  const files = [
    { path: 'Show/Show - 01.mkv', length: 40_000 },
    { path: 'Show/Show - 01.mkv.ex:e', length: 20_000 },
    { path: 'Show/setup.l:nk', length: 500 },
    { path: 'Show/What?! - 01.ass', length: 500 },
    { path: 'Show/run.bat|', length: 500 },
    // second pass: a path ending in a separator, or in a part that comes to nothing, is the file before it
    { path: 'Show/evil.exe/', length: 500 },
    { path: 'Show/evil.scr/:', length: 500 },
    { path: 'Show/aux.ass', length: 500 }
  ]
  const store = new UnsafeFileGuardStore(16 * 1024, { files, path: path.join(tmpdir(), 'shiru-unsafe-name-test-never-written'), name: 'Show' })
  assert.deepEqual(store.refusedFileIndexes, [1, 2, 4, 5, 6, 7], 'the hidden programs and the device name are refused')
  const written = store.files.map(file => path.basename(file.path))
  assert.deepEqual(written, ['Show - 01.mkv', 'What! - 01.ass'], 'only the video and the subtitle would be written, under their written names')
  for (const name of written) assert.ok(!isDangerousTorrentFileName(name), `${name} is not a program`)
}

// --- Local swarm -----------------------------------------------------------------------------------------------------------
const root = await mkdtemp(path.join(tmpdir(), 'shiru-unsafe-file-test-'))
const localOnly = { dht: false, tracker: false, lsd: false, utp: false, natUpnp: false, natPmp: false }
const seeder = new WebTorrent(localOnly)
// Each running client with its own way to shut down (the worker's `destroy` takes no callback).
const clients = new Map([[seeder, () => new Promise(resolve => seeder.destroy(resolve))]])
let rejectFailure
const failure = new Promise((resolve, reject) => { rejectFailure = reject })
seeder.on('error', error => rejectFailure(error))
// A run that ends without having said so is a failed run. The worker under test takes over the process's uncaught errors, so
// a time-out here was printed and then lost: the run ended with exit code 0 and `pnpm test` went on (seen 2026-11-10 on a
// busy machine).
let finished = false
process.on('exit', () => {
  if (finished) return
  console.error('unsafe-file-deselect selftest: stopped before its end')
  process.exitCode = 1
})
const timeout = setTimeout(() => rejectFailure(new Error('Unsafe file swarm test exceeded 3 minutes')), 180_000)

// Dangerous bytes carry a marker no kept file contains, so a stray write anywhere on disk shows up as the marker.
const MARKER = Buffer.from('SHIRU-DANGER-0xE')
const danger = length => Buffer.alloc(length).fill(MARKER)
const PIECE = 16 * 1024
const layout = {
  'DVD-ROM/AUTORUN.INF': danger(300),
  'DVD-ROM/START.EXE': danger(20_000),
  'Unsafe Show - 01.mkv': Buffer.alloc(40_000, 0x31),
  'Unsafe Show - 02.mkv': Buffer.alloc(30_000, 0x32),
  'readme.txt': Buffer.alloc(1_000, 0x33),
  'setup.exe': danger(50_000)
}

async function filesUnder (dir, base = dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push({ dir: true, rel: path.relative(base, full).replace(/\\/g, '/') }, ...await filesUnder(full, base))
    else out.push({ dir: false, rel: path.relative(base, full).replace(/\\/g, '/'), full })
  }
  return out
}

/** Nothing dangerous anywhere under `dir`: no path, no folder holding only dangerous files, no byte of their content. */
async function assertNoDangerOnDisk (dir, label) {
  const entries = await filesUnder(dir)
  for (const entry of entries) {
    assert.ok(!entry.rel.split('/').includes('DVD-ROM'), `${label}: the DVD-ROM folder (only dangerous files) exists: ${entry.rel}`)
    if (entry.dir) continue
    assert.ok(!isDangerousTorrentFileName(entry.rel), `${label}: a dangerous file exists: ${entry.rel}`)
    assert.ok(!(await readFile(entry.full)).includes(MARKER), `${label}: dangerous bytes landed in ${entry.rel}`)
  }
  return entries
}

async function assertKept (dir, names, label) {
  for (const name of names) {
    const bytes = await readFile(path.join(dir, 'Unsafe Show', name))
    assert.ok(bytes.equals(layout[name]), `${label}: ${name} byte for byte`)
  }
}

function makeWorker (dir, streamed, seedingLimit = 1) {
  const ipc = new EventEmitter()
  ipc.send = () => {}
  const messages = []
  const worker = new TorrentClient(ipc, async () => Infinity, 'node', {
    dht: false, torrentUTP: false, torrentPeX: false, maxConns: 20, downloadLimit: -1, uploadLimit: -1, torrentPort: 0, dhtPort: 0,
    torrentPersist: true, torrentStreamedDownload: streamed, torrentPathNew: dir, trackers: [], seedingLimit, playerPath: ''
  }, null)
  worker.lsd = false
  ipc.emit('torrent:port', { ports: [{ postMessage: message => messages.push(message) }] })
  worker.on('error', error => rejectFailure(error))
  const destroy = async () => {
    clients.delete(worker)
    const done = once(ipc, 'destroyed')
    worker.destroy()
    await done
  }
  clients.set(worker, destroy)
  return { worker, messages, destroy }
}

const fileByName = (torrent, name) => torrent.files.find(file => file.path.replace(/\\/g, '/').endsWith(`/${name}`))
const doneFile = file => file.done ? Promise.resolve() : once(file, 'done')
const doneTorrent = torrent => torrent.done ? Promise.resolve() : once(torrent, 'done')

try {
  await Promise.race([failure, (async () => {
    const source = path.join(root, 'seed', 'Unsafe Show')
    await mkdir(path.join(source, 'DVD-ROM'), { recursive: true })
    for (const [name, bytes] of Object.entries(layout)) await writeFile(path.join(source, name), bytes)
    const seed = await new Promise(resolve => seeder.seed(source, { announce: [], pieceLength: PIECE }, resolve))
    seed.on('error', error => rejectFailure(error))
    const seedPeer = `127.0.0.1:${seeder.torrentPort}`

    // Preconditions: every dangerous file shares a piece with a kept file, and one piece holds only dangerous bytes.
    const spans = seed.files.map(file => ({ name: file.path.replace(/\\/g, '/').split('/').slice(1).join('/'), from: file.offset, to: file.offset + file.length - 1 }))
    const piecesOf = span => new Set(Array.from({ length: Math.floor(span.to / PIECE) - Math.floor(span.from / PIECE) + 1 }, (_, k) => Math.floor(span.from / PIECE) + k))
    const keptSpans = spans.filter(span => !isDangerousTorrentFileName(span.name))
    for (const span of spans.filter(span => isDangerousTorrentFileName(span.name) && span.name !== 'DVD-ROM/AUTORUN.INF')) {
      assert.ok(keptSpans.some(kept => [...piecesOf(kept)].some(piece => piecesOf(span).has(piece))), `${span.name} shares a boundary piece`)
    }
    // The file order is the folder's listing order; take the dangerous file that borders the episode, whichever it is.
    const episode = spans.find(span => span.name === 'Unsafe Show - 01.mkv')
    const neighbour = spans.find(span => isDangerousTorrentFileName(span.name) && [...piecesOf(span)].some(piece => piecesOf(episode).has(piece)))
    assert.ok(neighbour, 'a dangerous file shares a piece with the episode')
    assert.ok(spans.some(span => isDangerousTorrentFileName(span.name) && [...piecesOf(span)].some(piece =>
      keptSpans.every(kept => !piecesOf(kept).has(piece)))), 'a piece of dangerous bytes only')

    // 1. The hazard: the default store, the executable deselected, only the episode selected.
    {
      const plain = new WebTorrent(localOnly)
      clients.set(plain, () => new Promise(resolve => plain.destroy(resolve)))
      const dir = path.join(root, 'plain')
      const torrent = await new Promise(resolve => plain.add(seed.torrentFile, { path: dir, announce: [], deselect: true }, resolve))
      const file = fileByName(torrent, 'Unsafe Show - 01.mkv')
      file.select()
      torrent.addPeer(seedPeer)
      await doneFile(file)
      await new Promise(resolve => torrent.destroy({ destroyStore: false }, resolve))
      const exe = path.join(dir, 'Unsafe Show', neighbour.name)
      assert.ok(existsSync(exe), `the default store creates the deselected ${neighbour.name}`)
      assert.ok((await readFile(exe)).includes(MARKER), 'and writes the boundary piece\'s executable bytes into it')
      await clients.get(plain)()
      clients.delete(plain)
      console.log(`Hazard reproduced: the default store wrote part of a deselected ${neighbour.name} through a boundary piece.`)
    }

    // 2. The real worker, streamed download: episode 01 is delivered; then everything is asked for, and still nothing dangerous lands.
    {
      const dir = path.join(root, 'streamed')
      const { worker, messages, destroy } = makeWorker(dir, true, 5)
      await worker.addTorrent(seed.torrentFile, null, false, false, dir, [1], {})
      const torrent = worker.torrents.find(entry => entry.infoHash === seed.infoHash)
      assert.ok(torrent && !torrent.destroyed, 'the torrent is kept')
      assert.deepEqual(torrent._unsafeFileGuard.fileIndexes, dangerousTorrentFileIndexes(torrent.files.map(file => file.path)))
      assert.ok(messages.some(message => message.type === 'info' && /^Skipped unsafe files: /.test(message.data)), 'the user is told')
      assert.ok(!messages.some(message => message.type === 'error'), JSON.stringify(messages.filter(message => message.type === 'error')))
      torrent.addPeer(seedPeer)
      await doneFile(fileByName(torrent, 'Unsafe Show - 01.mkv'))
      await assertKept(dir, ['Unsafe Show - 01.mkv'], 'streamed')
      // Playback reads through the torrent, boundary piece included.
      assert.ok(Buffer.from(await fileByName(torrent, 'Unsafe Show - 01.mkv').arrayBuffer()).equals(layout['Unsafe Show - 01.mkv']),
        'the episode reads back through the torrent')
      await assertNoDangerOnDisk(dir, 'streamed, episode delivered')
      // Whatever asks: the other episode queued through the worker (which decides the selection, and decides it again whenever
      // a file finishes), then every file, the whole torrent and critical pieces asked of the torrent directly.
      await worker.addTorrent(seed.torrentFile, null, false, false, dir, [2], {})
      for (const file of torrent.files) file.select()
      torrent.select(0, torrent.pieces.length - 1)
      torrent.critical(0, torrent.pieces.length - 1)
      await doneTorrent(torrent)
      await assertKept(dir, ['Unsafe Show - 01.mkv', 'Unsafe Show - 02.mkv', 'readme.txt'], 'streamed, all selected')
      const refused = new Set(torrent._unsafeFileGuard.refusedPieces)
      assert.ok(refused.size > 0 && [...refused].every(piece => !torrent.bitfield.get(piece)), 'no dangerous-only piece was fetched')
      await destroy()
      await assertNoDangerOnDisk(dir, 'streamed, everything selected')
      console.log('Streamed worker: episode 01 and then every kept file delivered; no dangerous path, folder or byte on disk.')
    }

    // 3. The real worker, background download of a whole torrent (no wanted episode: a manual add; with one, the worker narrows
    //    even a background torrent to it): the torrent completes and is seeded, then a restart with a dead swarm
    //    finds the kept files complete from disk.
    {
      const dir = path.join(root, 'background')
      const first = makeWorker(dir, false)
      await first.worker.addTorrent(seed.torrentFile, null, false, false, dir)
      const torrent = first.worker.torrents.find(entry => entry.infoHash === seed.infoHash)
      torrent.addPeer(seedPeer)
      // Finished is the videos (a download holds its episodes and what belongs to them; readme.txt is left out and listed).
      while (!first.worker.wantedDone(torrent)) await new Promise(resolve => setTimeout(resolve, 25))
      // Finished and saved: the app is told it is seeding.
      while (!first.messages.some(message => message.type === 'seeding' && message.data === seed.infoHash)) await new Promise(resolve => setTimeout(resolve, 25))
      await first.destroy()
      await assertKept(dir, ['Unsafe Show - 01.mkv', 'Unsafe Show - 02.mkv'], 'background')
      await assertNoDangerOnDisk(dir, 'background, complete')

      const second = makeWorker(dir, false, 5)
      const cache = await second.worker.torrentCache.get(seed.infoHash)
      assert.ok(cache?._bitfield, 'the bitfield was saved')
      await second.worker.addTorrent(seed.torrentFile, cache, false, false, dir)
      const again = second.worker.torrents.find(entry => entry.infoHash === seed.infoHash)
      // No peer: everything must come from disk.
      assert.ok(again && !again.destroyed, 'the torrent is loaded again after a restart')
      const episodeFile = fileByName(again, 'Unsafe Show - 01.mkv')
      assert.equal(episodeFile.done, true, 'the episode is complete from disk after a restart')
      assert.ok(Buffer.from(await episodeFile.arrayBuffer()).equals(layout['Unsafe Show - 01.mkv']), 'and reads back through the store')
      await second.destroy()
      await assertKept(dir, ['Unsafe Show - 01.mkv', 'Unsafe Show - 02.mkv'], 'background, restarted')
      await assertNoDangerOnDisk(dir, 'background, restarted')
      console.log('Background worker: torrent completed and seeded; after a restart with no peers the kept files are complete from disk.')
    }

    // 4. No other video: still destroyed whole.
    {
      const lone = path.join(root, 'seed-lone', 'Lone')
      await mkdir(lone, { recursive: true })
      await writeFile(path.join(lone, 'Lone - 01.mkv.exe'), danger(40_000))
      await writeFile(path.join(lone, 'readme.txt'), Buffer.alloc(500, 0x34))
      const loneSeed = await new Promise(resolve => seeder.seed(lone, { announce: [], pieceLength: PIECE }, resolve))
      const dir = path.join(root, 'lone')
      const { worker, messages, destroy } = makeWorker(dir, true)
      // The viewer already has a folder where the blocked torrent names a file: blocking the torrent must not take it away.
      const mine = path.join(dir, 'Lone', 'readme.txt', 'mine.txt')
      await mkdir(path.dirname(mine), { recursive: true })
      await writeFile(mine, 'mine')
      await worker.addTorrent(loneSeed.torrentFile, null, false, false, dir, [1], {})
      assert.ok(!worker.torrents.some(entry => entry.infoHash === loneSeed.infoHash && !entry.destroyed), 'destroyed')
      assert.ok(messages.some(message => message.type === 'error' && /^Blocked unsafe torrent/.test(message.data)))
      await destroy()
      assert.equal(await readFile(mine, 'utf8'), 'mine', "a folder of the viewer's named like one of the blocked torrent's files is untouched")
      await assertNoDangerOnDisk(dir, 'no other video')
      console.log('A torrent with no other video is still destroyed whole.')
    }
  })()])
  finished = true
  console.log('unsafe-file-deselect selftest: all checks passed')
} finally {
  clearTimeout(timeout)
  await Promise.all([...clients.values()].map(destroy => destroy()))
  // Only the exact directory returned by mkdtemp; never a computed broad parent.
  assert.equal(path.dirname(root), path.resolve(tmpdir()))
  assert.ok(path.basename(root).startsWith('shiru-unsafe-file-test-'))
  await rm(root, { recursive: true, force: true })
}
