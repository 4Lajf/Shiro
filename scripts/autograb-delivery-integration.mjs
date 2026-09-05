// Local-only transfer of synthetic bytes. No public trackers, DHT, or media downloads.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import WebTorrent from '../client/node_modules/webtorrent/index.js'
import { seasonalManifestDeliverySelection } from '../common/modules/seasonal/grab/deliveryPlan.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'

const root = await mkdtemp(path.join(tmpdir(), 'shiru-delivery-test-'))
const localOnly = { dht: false, tracker: false, lsd: false, utp: false, natUpnp: false, natPmp: false }
const seeder = new WebTorrent(localOnly)
const downloader = new WebTorrent(localOnly)
const clients = [seeder, downloader]
let rejectFailure
const failure = new Promise((resolve, reject) => { rejectFailure = reject })
for (const client of clients) client.on('error', rejectFailure)
const timeout = setTimeout(() => rejectFailure(new Error('Local delivery test exceeded 30 seconds')), 30_000)

try {
  await Promise.race([failure, (async () => {
    const source = path.join(root, 'Boundary Show')
    await mkdir(source)
    // Whole-piece file sizes ensure the unselected season cannot finish through a
    // shared boundary piece. Different bytes prevent accidental content equivalence.
    const expected = Buffer.alloc(64 * 1024, 0x31)
    await writeFile(path.join(source, 'Boundary Show S01E01.mkv'), expected)
    await writeFile(path.join(source, 'Boundary Show S02E01.mkv'), Buffer.alloc(64 * 1024, 0x32))
    const seed = await new Promise(resolve => seeder.seed(source, { announce: [], pieceLength: 16 * 1024 }, resolve))
    seed.on('error', rejectFailure)
    const torrent = await new Promise(resolve => downloader.add(seed.torrentFile, {
      path: path.join(root, 'download'), announce: [], deselect: true
    }, resolve))
    torrent.on('error', rejectFailure)
    // No peer is connected until the actual shared delivery selector has run.
    torrent.deselect(0, torrent.pieces.length - 1, 0)
    const target = {
      anilistId: 1, nextEpisode: 1, episodes: 12, latestAired: 12,
      seasonHint: 1, format: 'TV', titles: ['Boundary Show'], rawSearchTitles: ['Boundary Show']
    }
    const candidate = { title: 'Boundary Show S01-S02 Complete', infoHash: torrent.infoHash }
    const selection = seasonalManifestDeliverySelection(target, candidate.title, torrent)
    assert.deepEqual(selection.selectedFileIndexes, [0])
    assert.equal(selection.wholePackFallback, false)
    assert.equal(verifyBenchmarkTorrentManifest(candidate, target, torrent, selection).verdict, 'verified')
    assert.equal(verifyBenchmarkTorrentManifest(candidate, target, torrent, { selectedFileIndexes: [1] }).verdict, 'contradicted')

    const selected = torrent.files[0]
    const completed = once(selected, 'done')
    selected.select()
    assert.equal(torrent.addPeer(`127.0.0.1:${seeder.torrentPort}`), true)
    await completed
    assert.deepEqual(Buffer.from(await selected.arrayBuffer()), expected)
    assert.equal(selected.done, true)
    assert.equal(torrent.files[1].done, false, 'The other season must remain incomplete')
    assert.equal(torrent.files[1].downloaded, 0, 'The other season must not be requested')
    assert.ok(torrent.progress < 1, 'A selected file finishing is not a whole-pack completion')
    console.log('Local delivery passed: selected S01E01 completed byte-for-byte; S02E01 was not downloaded.')
  })()])
} finally {
  clearTimeout(timeout)
  await Promise.all(clients.map(client => new Promise(resolve => client.destroy(resolve))))
  // Only the exact directory returned by mkdtemp; never a computed broad parent.
  assert.equal(path.dirname(root), path.resolve(tmpdir()))
  assert.ok(path.basename(root).startsWith('shiru-delivery-test-'))
  await rm(root, { recursive: true, force: true })
}
