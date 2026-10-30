// peer-seed-v1: a delivered, file-verified torrent no tracker counted, proven live by a peer holding every piece of its selected
// files. Real case (live receipts of 2026-10-29 for the full-9a17c728 deliveries scored `seeders_unmeasured`): `[Cleo] Druaga no
// Tou: The Sword of Uruk` (a DHT peer's bitfield covers episode 1's pieces) and a delivery whose only answering peer holds none of
// them. Plus the decoder on constructed peer streams and the probe end to end against a local fake peer.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import crypto from 'node:crypto'
import parseTorrent from 'parse-torrent'
import { PEER_SEED_VERSION, peerInboundSeed, peerSeedAvailability, selectedPieces, validatePeerSeedReceipt } from '../common/modules/seasonal/grab/peerSeed.js'
import { fetchPeerSeedReceipt } from '../client/lib/peerSeedProbe.js'

const fixture = JSON.parse(fs.readFileSync(new URL('./peer-seed.fixture.json', import.meta.url), 'utf8'))
const bytesOf = (value) => new Uint8Array(Buffer.from(value, 'base64'))

// 1. The real receipts.
const druaga = fixture.druagaSeed
const druagaTorrent = bytesOf(druaga.torrentBase64)
const seen = await validatePeerSeedReceipt(druaga.receipt, druaga.hash, druagaTorrent, druaga.fileIndexes)
assert.deepEqual({ ok: seen.ok, seeds: seen.seeds, answered: seen.answered }, { ok: true, seeds: 1, answered: 1 })
assert.equal((await peerSeedAvailability(druaga.receipt, druaga.hash, druagaTorrent, druaga.fileIndexes)).status, 'measured_live')
const quiet = fixture.answeredNoSeed
const unseen = await peerSeedAvailability(quiet.receipt, quiet.hash, bytesOf(quiet.torrentBase64), quiet.fileIndexes)
assert.deepEqual([unseen.status, unseen.reason], ['measurement_missing', 'peer_seed_not_seen'])

// 2. A receipt is bound to its torrent, its files and its raw bytes.
const tampered = structuredClone(druaga.receipt)
const answered = tampered.peers.find((row) => row.status === 'answered')
const raw = Buffer.from(answered.inboundBase64, 'base64'); raw[raw.length - 1] ^= 1
answered.inboundBase64 = raw.toString('base64')
assert.equal((await validatePeerSeedReceipt(tampered, druaga.hash, druagaTorrent, druaga.fileIndexes)).reason, 'peer_row_bytes_invalid')
assert.equal((await validatePeerSeedReceipt(druaga.receipt, druaga.hash, druagaTorrent, [...druaga.fileIndexes, 999])).reason, 'peer_receipt_files_invalid')
assert.equal((await validatePeerSeedReceipt(druaga.receipt, druaga.hash, bytesOf(quiet.torrentBase64), druaga.fileIndexes)).reason, 'peer_receipt_torrent_invalid')
const relabelled = structuredClone(druaga.receipt)
relabelled.peers.find((row) => row.status === 'answered').status = 'timeout'
assert.equal((await validatePeerSeedReceipt(relabelled, druaga.hash, druagaTorrent, druaga.fileIndexes)).reason, 'peer_row_status_invalid')
assert.equal((await peerSeedAvailability({ ...druaga.receipt, version: 'peer-seed-v0' }, druaga.hash, druagaTorrent, druaga.fileIndexes)).status, 'invalid_evidence')

// 3. The decoder: what a peer's stream proves for a 20-piece torrent whose selected file spans pieces 4..9.
const infoHash = 'ab'.repeat(20)
const handshake = Buffer.concat([Buffer.from([19]), Buffer.from('BitTorrent protocol'), Buffer.alloc(8), Buffer.from(infoHash, 'hex'), Buffer.alloc(20)])
const message = (id, payload = Buffer.alloc(0)) => { const head = Buffer.alloc(5); head.writeUInt32BE(payload.length + 1); head[4] = id; return Buffer.concat([head, payload]) }
const bitfield = (pieces) => { const bits = Buffer.alloc(3); for (const piece of pieces) bits[piece >> 3] |= 1 << (7 - (piece & 7)); return message(5, bits) }
const have = (piece) => { const p = Buffer.alloc(4); p.writeUInt32BE(piece); return message(4, p) }
const needed = [4, 5, 6, 7, 8, 9]
const read = (...parts) => peerInboundSeed(new Uint8Array(Buffer.concat([handshake, ...parts])), infoHash, 20, needed)
assert.deepEqual(read(message(14)), { handshake: true, seed: true, how: 'have_all' })
assert.equal(read(bitfield([...Array(20).keys()])).seed, true)
assert.equal(read(bitfield(needed)).seed, true, 'a partial copy holding the selected file is a source for it')
assert.equal(read(bitfield([4, 5, 6, 7, 8])).seed, false)
assert.equal(read(bitfield([4, 5, 6, 7, 8]), have(9)).seed, true, 'a Have completing the span')
assert.equal(read(message(20, Buffer.concat([Buffer.from([0]), Buffer.from('d11:upload_onlyi1ee')]))).seed, false, 'upload_only alone proves no piece')
assert.equal(read(message(5, Buffer.from([0xff, 0xff]))).seed, false, 'a bitfield of the wrong width')
assert.equal(read(message(5, Buffer.from([0xff, 0xff, 0xff]))).seed, false, 'spare bits set')
assert.equal(peerInboundSeed(new Uint8Array(Buffer.concat([handshake, message(14)])), 'cd'.repeat(20), 20, needed).handshake, false, 'another torrent')
assert.equal(read().handshake, true)
const torrent = await parseTorrent(druagaTorrent)
assert.ok(selectedPieces(torrent, druaga.fileIndexes).length > 0)
assert.equal(selectedPieces(torrent, [torrent.files.length]), null)

// 4. The probe end to end: a local peer answering with HaveAll, found through a tracker announce, recorded and validated.
const fake = await parseTorrent(druagaTorrent)
const server = net.createServer((socket) => {
  socket.once('data', (data) => {
    if (data.subarray(28, 48).toString('hex') !== fake.infoHash) return socket.destroy()
    socket.write(Buffer.concat([Buffer.from([19]), Buffer.from('BitTorrent protocol'), Buffer.alloc(8), Buffer.from(fake.infoHash, 'hex'),
      crypto.randomBytes(20), message(14)]))
  })
  socket.on('error', () => {})
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const receipt = await fetchPeerSeedReceipt(druagaTorrent, fake.infoHash, {
  fileIndexes: druaga.fileIndexes, clientTrackers: ['udp://tracker.opentrackr.org:1337/announce'],
  httpImpl: async () => ({ status: 503, bytes: new Uint8Array(0) }),
  udpImpl: async () => [{ host: '127.0.0.1', port }, { host: '127.0.0.1', port: 1 }],
  dhtImpl: async () => []
})
server.close()
assert.equal(receipt.version, PEER_SEED_VERSION)
assert.deepEqual(receipt.peers.map((row) => row.status).sort(), ['answered', 'refused'])
assert.ok(receipt.peers.every((row) => /^[a-f0-9]{12}$/.test(row.peer) && !JSON.stringify(row).includes('127.0.0.1')), 'no address in clear')
assert.equal((await peerSeedAvailability(receipt, fake.infoHash, druagaTorrent, druaga.fileIndexes)).status, 'measured_live')
// A torrent with no selected file, or not this hash, is never probed.
assert.equal(await fetchPeerSeedReceipt(druagaTorrent, fake.infoHash, { fileIndexes: [] }), null)
assert.equal(await fetchPeerSeedReceipt(druagaTorrent, 'cd'.repeat(20), { fileIndexes: druaga.fileIndexes }), null)

// 5. The walk: a verified delivery no tracker counted is delivered on its peer receipt, and stays `availability_unproven` without
// one or with a receipt that saw no seed.
const { selectVerifiedRelease } = await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const target = { anilistId: 1, displayTitle: 'Pipeline Show', titles: ['Pipeline Show'], rawSearchTitles: ['Pipeline Show'],
  nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', seasonHint: 1, resolution: '1080' }
const settings = { autoGrabResolution: '1080', autoGrabSize: '' }
const item = { title: '[ASW] Pipeline Show - 01 [1080p]', infoHash: druaga.hash, host: 'animetosho', guid: 'https://animetosho.org/view/1',
  link: 'https://animetosho.org/storage/torrent/1.torrent', trusted: true, seeders: null, size: '500 MiB' }
const walk = async (peerSeed) => {
  const initialResult = await pickAcceptableRelease([item], target, settings, { isSeenHash: () => false, isClaimed: () => false })
  return selectVerifiedRelease({ items: [item], target, settings, initialResult, ledger: {},
    inspectCandidate: async () => ({ manifest: { infoHash: druaga.hash, files: torrent.files.map((file) => ({ path: file.path, length: file.length })) },
      deliverySelectedFileIndexes: druaga.fileIndexes, deliveryWholePackFallback: false, verification: { verdict: 'verified' },
      preparedPayload: druagaTorrent, ...(peerSeed ? { peerSeed } : {}) }) })
}
const live = await walk(druaga.receipt)
assert.deepEqual([live.attempts[0]?.decision, live.attempts[0]?.reason, live.attempts[0]?.availability?.source], ['accepted', 'verified_delivery', 'peer'])
for (const receipt of [null, { ...druaga.receipt, peers: druaga.receipt.peers.filter((row) => row.status !== 'answered') }]) {
  const pending = await walk(receipt)
  assert.deepEqual([pending.attempts[0]?.decision, pending.attempts[0]?.reason], ['unproven', 'availability_unproven'])
}

console.log('peer-seed selftest: ok')
