// A torrent whose episode sits beside a dangerous file (`setup.exe`, a DVD-ROM folder, a `.url` shortcut) is delivered with
// that file left out, never written (refusal audit 2026-10-29, defect N2; owner: "deselect flagged files, only once provably
// safe").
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
// The verifier side uses real targets and file lists from the full-9a17c728 live run (scripts/unsafe-file-deselect.fixture.json):
// audit cases R227, R230, R394 and R395 are delivered with their dangerous file left out, and the right
// refusals R226, R228, R231 stay undelivered.
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises'
import { readFileSync, existsSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import WebTorrent from '../client/node_modules/webtorrent/index.js'
import UnsafeFileGuardStore from '../client/lib/unsafeFileStore.js'
import { manifestInspection, classifyDeliveryInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { dangerousTorrentFileIndexes, isDangerousTorrentFileName } from '../common/modules/torrentSafety.js'

register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))
const { default: TorrentClient } = await import('../client/core/webtorrent.js')

// --- Real cases: the verifier ---------------------------------------------------------------------------------------------
const fixture = JSON.parse(readFileSync(new URL('./unsafe-file-deselect.fixture.json', import.meta.url), 'utf8'))
const realCase = id => fixture.cases.find(entry => entry.audit === id)
for (const entry of fixture.cases) {
  const { target, item, manifest, recorded } = entry
  const { verification, delivery } = manifestInspection({ ...item }, target, manifest)
  // The walk's inspection record, as the inspector hands it to `classifyDeliveryInspection`.
  entry.decision = classifyDeliveryInspection({ manifest, deliveryPlan: delivery.deliveryPlan, deliverySelectedFileIndexes: delivery.selectedFileIndexes,
    deliveryWholePackFallback: delivery.wholePackFallback, verification })
  entry.selectedPaths = delivery.selectedFileIndexes.map(index => manifest.files[index].path)
  entry.uncertainties = verification.uncertainties
  if (recorded.reason === 'verified_delivery') continue
  assert.equal(recorded.reason, 'unsafe_torrent', `${entry.audit} was refused as unsafe live`)
  // Alien Nine's walk selected the DVD-ROM extras live (9a17c728); at this code it selects `Episode 01` (below).
  if (entry.audit !== 'R395') assert.deepEqual(delivery.selectedFileIndexes, recorded.selectedFileIndexes, `${entry.audit}: the live selection replays`)
  assert.deepEqual(verification.torrentSafety.dangerousFiles, recorded.dangerousFiles, entry.audit)
  const dangerous = new Set(dangerousTorrentFileIndexes(manifest.files))
  assert.ok(dangerous.size > 0, entry.audit)
  if (delivery.selectedFileIndexes.length && !delivery.wholePackFallback) {
    assert.equal(verification.torrentSafety.verdict, 'deselected', `${entry.audit}: its dangerous files are left out`)
    assert.ok(delivery.selectedFileIndexes.every(index => !dangerous.has(index)), entry.audit)
    assert.ok(!verification.conflicts.includes('torrent_safety_dangerous_files'), entry.audit)
  } else {
    assert.equal(verification.torrentSafety.verdict, 'rejected', `${entry.audit}: no selection keeps the all-files veto`)
  }
}
for (const id of ['R227', 'R230', 'R394', 'R395']) {
  assert.equal(realCase(id).decision, 'accepted', `${id}: the episode is delivered with the dangerous file left out`)
  assert.equal(realCase(id).recorded.verdict, 'contradicted', `${id}: refused only for the dangerous file live`)
}
assert.deepEqual(realCase('R395').selectedPaths, ['[Obscurerips] Alien Nine/[Obscurerips] Alien Nine Episode 01.mkv'], 'beside DVDROM.EXE')
for (const id of ['R226', 'R228', 'R231']) assert.notEqual(realCase(id).decision, 'accepted', `${id} is a right refusal`)
assert.equal(realCase('R228').decision, 'rejected', 'Food Wars: nothing selected, so the all-files veto stands')
// The safety veto had been hiding an identity question: the 2019 remake's neoHEVC `Season 1-3` pack (its `Language Options/`
// holds mkvmerge.exe and .bat files) names its files `Fruits Basket - S01E01` like the 2001 series'. Its `Season 1/` numbers
// the remake's 25 episodes, not the 2001 series' 26.
assert.equal(realCase('FB2019').decision, 'accepted', 'the remake\'s own pack for the remake')
assert.notEqual(realCase('FB2001').decision, 'accepted', 'never for the 26-episode 2001 series')
assert.ok(realCase('FB2001').uncertainties.includes('manifest_count_names_alternative_version'))
// An alternative of another name says nothing: AniList links these OVAs to differently named works of that count.
for (const id of ['MILK', 'GENMUKAN']) {
  assert.equal(realCase(id).decision, 'accepted', `${id} is delivered as it was live`)
  assert.ok(!realCase(id).uncertainties.includes('manifest_count_names_alternative_version'), id)
}

// Guards on a constructed manifest.
{
  const target = { anilistId: 1, nextEpisode: 1, episodes: 12, latestAired: 12, seasonHint: 1, format: 'TV', titles: ['Guard Show'],
    rawSearchTitles: ['Guard Show'] }
  const candidate = { title: '[Grp] Guard Show - 01', infoHash: 'a'.repeat(40) }
  const manifest = { infoHash: 'a'.repeat(40), name: 'Guard Show', files: [
    { path: 'Guard Show/[Grp] Guard Show - 01.mkv', length: 300_000_000 }, { path: 'Guard Show/setup.exe', length: 40_000 }] }
  const verify = opts => verifyBenchmarkTorrentManifest(candidate, target, manifest, opts).torrentSafety.verdict
  assert.equal(verify({ selectedFileIndexes: [0] }), 'deselected')
  assert.equal(verify({ selectedFileIndexes: [0], wholePackFallback: true }), 'rejected', 'a whole-pack fallback keeps the veto')
  assert.equal(verify({ selectedFileIndexes: [0, 1] }), 'rejected', 'a selection naming the executable keeps the veto')
  assert.equal(verify({ selectedFileIndexes: [] }), 'rejected', 'no selection keeps the veto')
  const clean = { ...manifest, files: manifest.files.slice(0, 1) }
  assert.equal(verifyBenchmarkTorrentManifest(candidate, target, clean, { selectedFileIndexes: [0] }).torrentSafety.verdict, 'accepted')
}

// --- The worker wires the guard on its one media add -----------------------------------------------------------------------
{
  const source = readFileSync(new URL('../client/core/webtorrent.js', import.meta.url), 'utf8')
  assert.equal(source.match(/\bthis\.add\(/g)?.length, 1, 'one media add in the worker')
  assert.match(source, /this\.add\(structuredClone\(cache \?\? id\), \{[^}]*store: UnsafeFileGuardStore,/)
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
const timeout = setTimeout(() => rejectFailure(new Error('Unsafe file swarm test exceeded 90 seconds')), 90_000)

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

function makeWorker (dir, streamed) {
  const ipc = new EventEmitter()
  ipc.send = () => {}
  const messages = []
  const worker = new TorrentClient(ipc, async () => Infinity, 'node', {
    dht: false, torrentUTP: false, torrentPeX: false, maxConns: 20, downloadLimit: -1, uploadLimit: -1, torrentPort: 0, dhtPort: 0,
    torrentPersist: true, torrentStreamedDownload: streamed, torrentPathNew: dir, trackers: [], seedingLimit: 1, playerPath: ''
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

    // 2. The real worker, streamed download: episode 01 is delivered; then everything is selected, and still nothing dangerous lands.
    {
      const dir = path.join(root, 'streamed')
      const { worker, messages, destroy } = makeWorker(dir, true)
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
      // Whatever asks: every file, the whole torrent, and critical pieces, as the resume and playback paths do.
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
    //    even a background torrent to it): the torrent completes and is handed on as complete, then a restart with a dead swarm
    //    finds the kept files complete from disk.
    {
      const dir = path.join(root, 'background')
      const first = makeWorker(dir, false)
      await first.worker.addTorrent(seed.torrentFile, null, false, false, dir)
      const torrent = first.worker.torrents.find(entry => entry.infoHash === seed.infoHash)
      const finished = once(torrent, 'close')
      torrent.addPeer(seedPeer)
      await doneTorrent(torrent)
      await finished
      assert.ok(first.messages.some(message => message.type === 'completed' && message.data.infoHash === seed.infoHash), 'completed')
      await first.destroy()
      await assertKept(dir, ['Unsafe Show - 01.mkv', 'Unsafe Show - 02.mkv', 'readme.txt'], 'background')
      await assertNoDangerOnDisk(dir, 'background, complete')

      const second = makeWorker(dir, false)
      const cache = await second.worker.torrentCache.get(seed.infoHash)
      assert.ok(cache?._bitfield, 'the bitfield was saved')
      await second.worker.addTorrent(seed.torrentFile, cache, false, false, dir)
      const again = second.worker.torrents.find(entry => entry.infoHash === seed.infoHash)
      // No peer: everything must come from disk.
      if (again && !again.destroyed) {
        const episodeFile = fileByName(again, 'Unsafe Show - 01.mkv')
        assert.equal(episodeFile.done, true, 'the episode is complete from disk after a restart')
        assert.ok(Buffer.from(await episodeFile.arrayBuffer()).equals(layout['Unsafe Show - 01.mkv']), 'and reads back through the store')
      }
      await second.destroy()
      await assertKept(dir, ['Unsafe Show - 01.mkv', 'Unsafe Show - 02.mkv', 'readme.txt'], 'background, restarted')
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
      await worker.addTorrent(loneSeed.torrentFile, null, false, false, dir, [1], {})
      assert.ok(!worker.torrents.some(entry => entry.infoHash === loneSeed.infoHash && !entry.destroyed), 'destroyed')
      assert.ok(messages.some(message => message.type === 'error' && /^Blocked unsafe torrent/.test(message.data)))
      await destroy()
      await assertNoDangerOnDisk(dir, 'no other video')
      console.log('A torrent with no other video is still destroyed whole.')
    }
  })()])
  console.log('unsafe-file-deselect selftest: all checks passed')
} finally {
  clearTimeout(timeout)
  await Promise.all([...clients.values()].map(destroy => destroy()))
  // Only the exact directory returned by mkdtemp; never a computed broad parent.
  assert.equal(path.dirname(root), path.resolve(tmpdir()))
  assert.ok(path.basename(root).startsWith('shiru-unsafe-file-test-'))
  await rm(root, { recursive: true, force: true })
}
