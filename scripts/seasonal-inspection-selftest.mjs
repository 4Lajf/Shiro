import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import WebTorrent from '../client/node_modules/webtorrent/index.js'
import { inspectSeasonalCandidate, inspectPeerMetadata, waitForSeasonalMetadataInspection, MetadataOnlyStore, fetchTorrentMetadataNative } from '../client/lib/seasonalInspection.js'
import { validateTorrentPayloadInfoHash } from '../common/modules/seasonal/grab/torrentPayload.js'
import { mapTsukihimeTorrent } from '../electron/src/main/seasonal/tsukihimeParse.js'

const seeder = new WebTorrent({ dht: false, tracker: false, lsd: false, utp: false, natUpnp: false, natPmp: false })
const peer = new WebTorrent({ dht: false, tracker: false, lsd: false, utp: false, natUpnp: false, natPmp: false })
const errors = []
for (const client of [seeder, peer]) client.on('error', error => errors.push(error))
let server
try {
  const seed = await new Promise(resolve => seeder.seed(Buffer.alloc(32 * 1024, 1), {
    name: 'Example Saga S01E01.mkv', announce: [], pieceLength: 16 * 1024
  }, resolve))
  server = createServer((request, response) => {
    if (request.url === '/redirect.torrent') {
      response.writeHead(302, { Location: '/release.torrent' }); response.end(); return
    }
    response.writeHead(200, { 'Content-Type': 'application/x-bittorrent', 'Content-Length': seed.torrentFile.length })
    response.end(seed.torrentFile)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const item = { title: 'Example Saga S01E01', infoHash: seed.infoHash,
    link: `http://127.0.0.1:${server.address().port}/redirect.torrent` }
  const target = { anilistId: 1, nextEpisode: 1, latestAired: 12, episodes: 12,
    seasonHint: 1, format: 'TV', titles: ['Example Saga'], rawSearchTitles: ['Example Saga'] }
  const inspected = await inspectSeasonalCandidate(peer, { item, target, matchedEpisode: 1 })
  assert.equal(inspected.verification.verdict, 'verified')
  assert.deepEqual(inspected.deliverySelectedFileIndexes, [0])
  assert.ok(inspected.preparedPayload instanceof Uint8Array)
  assert.deepEqual(Buffer.from(inspected.preparedPayload), Buffer.from(seed.torrentFile))
  assert.equal(peer.torrents.length, 0, 'Direct metadata must never add a torrent')
  let alternateCalls = 0
  const withAlternate = await inspectSeasonalCandidate(peer, { item, target, matchedEpisode: 1 }, {
    announceScrapeImpl: async (payload, hash, options) => {
      alternateCalls++
      assert.equal(hash, seed.infoHash)
      assert.deepEqual(Buffer.from(payload), Buffer.from(seed.torrentFile))
      assert.equal(options.clientTrackers, peer.settings?.trackers, 'The client\'s own tracker list decides which public trackers count')
      return { version: 'fixture-alternate' }
    }
  })
  assert.equal(alternateCalls, 1, 'Unknown availability should reach the announce-list scrape after file verification')
  assert.equal(withAlternate.seederScrape.version, 'fixture-alternate')
  const alreadyMeasured = await inspectSeasonalCandidate(peer, { item: { ...item, seeders: 4 }, target, matchedEpisode: 1 }, {
    announceScrapeImpl: async () => { throw new Error('Known source count must not use the announce-list scrape') }
  })
  assert.equal(alreadyMeasured.seederScrape, undefined)
  // A private torrent announcing only its own (passkey) tracker is never scraped: the walk refuses it.
  const raw = bencode.decode(Buffer.from(seed.torrentFile))
  delete raw['announce-list']
  const privatePayload = Buffer.from(bencode.encode({ ...raw, announce: Buffer.from('http://tracker.bakabt.me:2710/0123456789abcdef0123456789abcdef/announce.php'),
    info: { ...raw.info, private: 1 } }))
  const privateHash = (await parseTorrent(privatePayload)).infoHash
  let privateScrapes = 0
  const privateInspected = await inspectSeasonalCandidate(peer, { item: { ...item, infoHash: privateHash, link: 'https://example.invalid/private.torrent' }, target, matchedEpisode: 1 }, {
    fetchImpl: async () => new Response(privatePayload, { status: 200, headers: { 'Content-Type': 'application/x-bittorrent' } }),
    announceScrapeImpl: async () => { privateScrapes++; return null }
  })
  assert.equal(privateInspected.verification.verdict, 'verified')
  assert.equal(privateScrapes, 0, 'A private-tracker-only torrent must not be scraped')
  assert.equal(privateInspected.seederScrape, undefined)
  assert.deepEqual(Buffer.from(privateInspected.preparedPayload), privatePayload)
  const viaIndex = await inspectSeasonalCandidate(peer, { item: { ...item, link: '' }, target }, {
    fetchImpl: (url, options) => url.startsWith('https://feed.animetosho.net/')
      ? Promise.resolve(new Response(JSON.stringify({ info_hash: seed.infoHash, torrent_url: item.link })))
      : fetchTorrentMetadataNative(url, options)
  })
  assert.equal(viaIndex.verification.verdict, 'verified')
  assert.equal(viaIndex.metadataResolver.indexLookup.status, 'matched')
  assert.equal(peer.torrents.length, 0)

  // A TsukiHime row is magnet-only, but it names the Nyaa listing it mirrors. Inspection
  // must take the metadata from that listing's .torrent instead of waiting on peers.
  const tsukihimeRow = mapTsukihimeTorrent({ id: 1000079632, name: 'Example Saga S01E01',
    btih: seed.infoHash, nyaa_id: 4242 })
  assert.match(tsukihimeRow.link, /^magnet:/)
  const nyaaRequests = []
  const viaNyaaId = await inspectSeasonalCandidate(peer, { item: tsukihimeRow, target, matchedEpisode: 1 }, {
    fetchImpl: (url, options) => {
      nyaaRequests.push(url)
      if (url === 'https://nyaa.si/download/4242.torrent') return fetchTorrentMetadataNative(item.link, options)
      return Promise.reject(new Error(`unexpected metadata request ${url}`))
    },
    peerTimeoutMs: 1
  })
  assert.equal(viaNyaaId.verification.verdict, 'verified')
  assert.deepEqual(nyaaRequests, ['https://nyaa.si/download/4242.torrent'])
  assert.equal(peer.torrents.length, 0, 'Nyaa-id metadata must not join the swarm')
  // The listing is a lead, not proof: bytes of another swarm are refused, never staged.
  const otherSwarm = await inspectSeasonalCandidate(peer, {
    item: mapTsukihimeTorrent({ name: 'Example Saga S01E01', btih: 'c'.repeat(40), nyaa_id: 4242 }),
    target, matchedEpisode: 1
  }, {
    fetchImpl: (url, options) => url === 'https://nyaa.si/download/4242.torrent'
      ? fetchTorrentMetadataNative(item.link, options)
      : Promise.reject(new Error(`unexpected metadata request ${url}`)),
    peerTimeoutMs: 1
  }).catch(error => ({ verification: { verdict: 'unavailable' }, reason: error.message }))
  assert.notEqual(otherSwarm.verification.verdict, 'verified')
  assert.equal(otherSwarm.preparedPayload, undefined)
  for (const torrent of [...peer.torrents]) await new Promise(resolve => torrent.destroy({ destroyStore: true }, resolve))

  let mediaRequests = 0
  seed.on('wire', wire => wire.on('request', () => { mediaRequests++ }))
  peer.once('add', torrent => {
    queueMicrotask(() => torrent.addPeer(`127.0.0.1:${seeder.torrentPort}`))
  })
  const bytes = await inspectPeerMetadata(peer, seed.infoHash, seed.magnetURI, { timeoutMs: 5000 })
  assert.equal((await validateTorrentPayloadInfoHash(bytes, seed.infoHash)).ok, true)
  assert.equal(mediaRequests, 0, 'Metadata preflight must not request media pieces')
  assert.equal(peer.torrents.length, 0, 'Owned temporary torrent must be removed')

  const existing = peer.add(seed.torrentFile, { deselect: true, skipVerify: true, store: MetadataOnlyStore })
  await new Promise(resolve => existing.once('ready', resolve))
  const borrowed = await inspectPeerMetadata(peer, seed.infoHash, seed.magnetURI)
  assert.deepEqual(Buffer.from(borrowed), Buffer.from(seed.torrentFile))
  assert.equal(existing.destroyed, false, 'An existing torrent is never owned or removed')
  assert.equal(peer.torrents.length, 1)
  const reused = await inspectSeasonalCandidate(peer, { item, target }, {
    fetchImpl: async () => { throw new Error('Existing metadata must not refetch') }
  })
  assert.equal(reused.verification.verdict, 'verified')
  assert.equal(reused.metadataResolver.kind, 'existing_metadata')
  assert.equal(existing.destroyed, false)
  await new Promise(resolve => existing.destroy(resolve))

  const absentHash = 'a'.repeat(40)
  await assert.rejects(inspectPeerMetadata(peer, absentHash, `magnet:?xt=urn:btih:${absentHash}`, { timeoutMs: 20 }), /timed out/)
  await waitForSeasonalMetadataInspection(peer, absentHash)
  assert.equal(peer.torrents.length, 0)
  const controller = new AbortController()
  const pending = inspectPeerMetadata(peer, absentHash, `magnet:?xt=urn:btih:${absentHash}`, { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, /aborted/)
  assert.equal(peer.torrents.length, 0)
  assert.deepEqual(errors, [])
} finally {
  if (server) await new Promise(resolve => server.close(resolve))
  await Promise.all([seeder, peer].map(client => new Promise(resolve => client.destroy(resolve))))
}

// Exercise the actual preload correlation and cleanup code without starting Electron.
const source = (await readFile(new URL('../electron/src/preload/preload.js', import.meta.url), 'utf8'))
  .replace(/^import .* from 'electron'\s*/m, '')
const exposed = {}
const ipc = new EventEmitter()
ipc.invoke = async () => {}
ipc.send = () => {}
const timers = new Map()
let nextTimer = 0
const context = vm.createContext({ contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api } },
  ipcRenderer: ipc, console, URL, Uint8Array, ArrayBuffer, Date,
  setTimeout: callback => { const id = ++nextTimer; timers.set(id, callback); return id },
  clearTimeout: id => timers.delete(id) })
vm.runInContext(source, context)
const sent = []
const port = { postMessage: message => sent.push(message), addEventListener: (type, fn) => { port.listener = fn },
  removeEventListener: () => {}, start: () => {}, close: () => {} }
context.port = port
vm.runInContext('attachPort(port)', context)
const first = exposed.torrent.inspectSeasonalCandidate({ item: { infoHash: 'a'.repeat(40) }, target: {} })
const second = exposed.torrent.inspectSeasonalCandidate({ item: { infoHash: 'b'.repeat(40) }, target: {} })
await Promise.resolve()
assert.equal(sent.length, 2)
port.listener({ data: { type: 'seasonal_inspection_done', data: { id: sent[1].data.id, result: { second: true } } } })
assert.equal((await second).second, true)
port.listener({ data: { type: 'seasonal_inspection_done', data: { id: sent[0].data.id, result: { first: true } } } })
assert.equal((await first).first, true)
assert.equal(timers.size, 0)
const timeout = exposed.torrent.inspectSeasonalCandidate({ item: {}, target: {} })
const timeoutRejected = assert.rejects(timeout, /timed out/)
await Promise.resolve()
for (const callback of [...timers.values()]) callback()
await timeoutRejected
assert.equal(sent.at(-1).type, 'cancel_seasonal_inspection')
const disconnected = exposed.torrent.inspectSeasonalCandidate({ item: {}, target: {} })
const disconnectedRejected = assert.rejects(disconnected, /disconnected/)
vm.runInContext('detachPort()', context)
await disconnectedRejected
assert.equal(vm.runInContext('_inspections.size', context), 0)

// Execute the production lookup block: another preflight starts during cleanup.
const workerSource = await readFile(new URL('../client/core/webtorrent.js', import.meta.url), 'utf8')
const lookupStart = workerSource.indexOf('    let existing = infoHash ?')
const lookupEnd = workerSource.indexOf('    const currentTorrent = current &&', lookupStart)
assert.ok(lookupStart > 0 && lookupEnd > lookupStart)
const lookup = new (Object.getPrototypeOf(async function () {}).constructor)(
  'infoHash', 'waitForSeasonalMetadataInspection', `${workerSource.slice(lookupStart, lookupEnd)}\nreturn existing`)
const fakeClient = { torrents: [{ infoHash: 'abc', _seasonalMetadataInspection: true }] }
let waits = 0
const resolvedExisting = await lookup.call(fakeClient, 'abc', async () => {
  if (++waits === 1) fakeClient.torrents = [{ infoHash: 'abc', _seasonalMetadataInspection: true }]
  else fakeClient.torrents = [{ infoHash: 'abc', staging: true }]
})
assert.equal(waits, 2)
assert.equal(resolvedExisting.staging, true)
assert.equal(resolvedExisting._seasonalMetadataInspection, undefined)
fakeClient.torrents = []
await lookup.call(fakeClient, 'abc', async () => { throw new Error('An empty lookup must not yield before checking ownership') })
console.log('Seasonal inspection passed: native direct fetch, peer metadata only, ownership, timeout/cancel, and preload correlation.')
