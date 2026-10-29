import { createHash, randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { createSocket } from 'node:dgram'
import { connect } from 'node:net'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { DEFAULT_CLIENT_SCRAPE_TRACKERS, announceScrapeTrackers, privateTrackerOnly } from '../../common/modules/seasonal/grab/seederScrape.js'
import { PEER_SEED_BUDGET_MS, PEER_SEED_MAX_INBOUND, PEER_SEED_MAX_PEERS, PEER_SEED_VERSION, peerInboundSeed, peerRowBytes,
  selectedPieces } from '../../common/modules/seasonal/grab/peerSeed.js'
import { nativeScrapeGet } from './announceScrape.js'

const iso = () => new Date().toISOString()
const hashOf = bytes => createHash('sha256').update(bytes).digest('hex')
const peerTag = (host, port) => hashOf(`${host}:${port}`).slice(0, 12)
const ANNOUNCE_MS = 6000
const DHT_MS = 12000
const HANDSHAKE_MS = 8000

function compactPeers (bytes) {
  const peers = []
  for (let at = 0; at + 6 <= bytes.length; at += 6) {
    peers.push({ host: `${bytes[at]}.${bytes[at + 1]}.${bytes[at + 2]}.${bytes[at + 3]}`, port: (bytes[at + 4] << 8) + bytes[at + 5] })
  }
  return peers.filter(peer => peer.port > 0)
}
const escaped = bytes => [...bytes].map(byte => '%' + byte.toString(16).padStart(2, '0')).join('')

/** One HTTP announce (BEP 3, compact BEP 23): the peers the tracker lists, or none. */
async function httpAnnounce (announce, hash, peerId, left, { signal, httpImpl }) {
  const url = `${announce}?info_hash=${escaped(Buffer.from(hash, 'hex'))}&peer_id=${escaped(peerId)}&port=6881&uploaded=0&downloaded=0` +
    `&left=${left}&compact=1&numwant=50&event=started`
  try {
    const response = await httpImpl(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(ANNOUNCE_MS)]) })
    if (response.status !== 200) return []
    const body = bencode.decode(response.bytes)
    return body?.peers instanceof Uint8Array ? compactPeers(body.peers) : []
  } catch { return [] }
}

/** One UDP announce (BEP 15): connect, then announce; the peers in its reply, or none. */
async function udpAnnounce (announce, hash, peerId, left, { signal, lookupImpl = lookup, socketImpl = () => createSocket('udp4') }) {
  const tracker = new URL(announce)
  const port = Number(tracker.port)
  let address
  try { address = (await lookupImpl(tracker.hostname, { family: 4 })).address } catch { return [] }
  return new Promise(resolve => {
    const socket = socketImpl()
    const transaction = randomBytes(4).readUInt32BE(0)
    let settled = false
    const done = peers => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', aborted)
      try { socket.close() } catch {}
      resolve(peers)
    }
    const aborted = () => done([])
    const timer = setTimeout(() => done([]), ANNOUNCE_MS)
    signal.addEventListener('abort', aborted, { once: true })
    socket.on('error', () => done([]))
    socket.on('message', message => {
      if (message.length < 8 || message.readUInt32BE(4) !== transaction) return
      const action = message.readUInt32BE(0)
      if (action === 0 && message.length >= 16) {
        const request = Buffer.alloc(98)
        message.copy(request, 0, 8, 16)
        request.writeUInt32BE(1, 8); request.writeUInt32BE(transaction, 12)
        Buffer.from(hash, 'hex').copy(request, 16); Buffer.from(peerId).copy(request, 36)
        request.writeBigUInt64BE(0n, 56); request.writeBigUInt64BE(BigInt(left), 64); request.writeBigUInt64BE(0n, 72)
        request.writeUInt32BE(2, 80); request.writeUInt32BE(0, 84); request.writeUInt32BE(randomBytes(4).readUInt32BE(0), 88)
        request.writeInt32BE(50, 92); request.writeUInt16BE(6881, 96)
        socket.send(request, port, address)
      } else if (action === 1 && message.length >= 20) done(compactPeers(message.subarray(20)))
      else done([])
    })
    const connectRequest = Buffer.alloc(16)
    connectRequest.writeBigUInt64BE(0x41727101980n, 0); connectRequest.writeUInt32BE(0, 8); connectRequest.writeUInt32BE(transaction, 12)
    socket.send(connectRequest, port, address)
  })
}

/** The peers a DHT lists for the hash within `DHT_MS` (`dht`: a started bittorrent-dht instance, e.g. the client's own). */
function dhtPeers (dht, hash, signal) {
  if (!dht || typeof dht.lookup !== 'function') return Promise.resolve([])
  return new Promise(resolve => {
    const peers = []
    const onPeer = (peer, infoHash) => { if (Buffer.from(infoHash).toString('hex') === hash) peers.push({ host: peer.host, port: peer.port }) }
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); dht.removeListener?.('peer', onPeer); resolve(peers) }
    const timer = setTimeout(done, DHT_MS)
    signal.addEventListener('abort', done, { once: true })
    dht.on('peer', onPeer)
    try { dht.lookup(hash, () => {}) } catch { done() }
  })
}

/**
 * One peer connection: our handshake (extension protocol and fast extension bits), an extended handshake and `interested`;
 * every byte the peer sends back is kept until it proves the needed pieces, closes, or `HANDSHAKE_MS` passes. Nothing is
 * requested: no piece data is ever downloaded or written.
 */
function peerExchange (peer, hash, peerId, pieceCount, needed, { signal, connectImpl = connect }) {
  return new Promise(resolve => {
    const startedAt = iso()
    const chunks = []
    let length = 0
    let error = null
    let settled = false
    const socket = connectImpl({ host: peer.host, port: peer.port })
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      socket.destroy()
      const bytes = new Uint8Array(Buffer.concat(chunks)).subarray(0, PEER_SEED_MAX_INBOUND)
      const read = peerInboundSeed(bytes, hash, pieceCount, needed)
      const status = read.handshake ? 'answered' : error === 'ECONNREFUSED' ? 'refused' : error === 'timeout' ? 'timeout'
        : error ? 'unreachable' : 'closed'
      resolve({ peer: peerTag(peer.host, peer.port), startedAt, finishedAt: iso(), status, bytes, seed: read.seed })
    }
    const timer = setTimeout(() => { error = error || 'timeout'; finish() }, HANDSHAKE_MS)
    signal.addEventListener('abort', finish, { once: true })
    socket.on('error', failure => { error = failure?.code || 'socket_error'; finish() })
    socket.on('close', finish)
    socket.on('connect', () => {
      const reserved = Buffer.alloc(8); reserved[5] |= 0x10; reserved[7] |= 0x04
      socket.write(Buffer.concat([Buffer.from([19]), Buffer.from('BitTorrent protocol'), reserved, Buffer.from(hash, 'hex'), Buffer.from(peerId)]))
      const extended = Buffer.from(bencode.encode({ m: {} }))
      const header = Buffer.alloc(6); header.writeUInt32BE(extended.length + 2, 0); header[4] = 20; header[5] = 0
      socket.write(Buffer.concat([header, extended, Buffer.from([0, 0, 0, 1, 2])]))
    })
    socket.on('data', chunk => {
      chunks.push(chunk)
      length += chunk.length
      if (length >= PEER_SEED_MAX_INBOUND || peerInboundSeed(new Uint8Array(Buffer.concat(chunks)), hash, pieceCount, needed).seed) finish()
    })
  })
}

/**
 * A peer-seed-v1 receipt (`common/modules/seasonal/grab/peerSeed.js`) for a file-verified torrent no tracker counted: peers
 * from every public tracker the torrent or the client announces to and from `dht`, up to `PEER_SEED_MAX_PEERS` of them, each
 * asked once inside one `PEER_SEED_BUDGET_MS` window. null for a malformed or private-only torrent, or no selected file.
 * @param {Uint8Array} payload @param {string} expectedHash @param {{ fileIndexes: number[], clientTrackers?: string[], dht?: any,
 *   signal?: AbortSignal, httpImpl?: typeof nativeScrapeGet, udpImpl?: typeof udpAnnounce, connectImpl?: typeof connect, dhtImpl?: typeof dhtPeers }} opts
 */
export async function fetchPeerSeedReceipt (payload, expectedHash, {
  fileIndexes, clientTrackers = DEFAULT_CLIENT_SCRAPE_TRACKERS, dht = null, signal,
  httpImpl = nativeScrapeGet, udpImpl = udpAnnounce, connectImpl = connect, dhtImpl = dhtPeers
} = {}) {
  const hash = String(expectedHash || '').toLowerCase()
  if (!/^[a-f0-9]{40}$/.test(hash) || !(payload instanceof Uint8Array) || !payload.byteLength || privateTrackerOnly(payload)) return null
  let torrent
  try { torrent = await parseTorrent(payload) } catch { return null }
  if (String(torrent.infoHash || '').toLowerCase() !== hash) return null
  const wanted = [...new Set((fileIndexes || []).filter(Number.isInteger))].sort((a, b) => a - b)
  const needed = selectedPieces(torrent, wanted)
  if (!needed) return null
  const window = new AbortController()
  const abort = () => window.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, PEER_SEED_BUDGET_MS)
  const startedAt = iso()
  const peerId = Buffer.concat([Buffer.from('-SH0001-'), randomBytes(12)])
  const left = Number(torrent.length) || 1
  const rows = []
  try {
    const trackers = announceScrapeTrackers(payload, clientTrackers)
    const lists = await Promise.all([
      ...trackers.map(announce => announce.startsWith('udp:')
        ? udpImpl(announce, hash, peerId, left, { signal: window.signal }).then(peers => peers.map(peer => ({ ...peer, source: 'tracker' })))
        : httpAnnounce(announce, hash, peerId, left, { signal: window.signal, httpImpl }).then(peers => peers.map(peer => ({ ...peer, source: 'tracker' })))),
      dhtImpl(dht, hash, window.signal).then(peers => peers.map(peer => ({ ...peer, source: 'dht' })))
    ])
    const peers = new Map()
    for (const peer of lists.flat()) {
      const tag = peerTag(peer.host, peer.port)
      if (!peers.has(tag) && peers.size < PEER_SEED_MAX_PEERS) peers.set(tag, peer)
    }
    const exchanges = await Promise.all([...peers.values()].map(peer =>
      peerExchange(peer, hash, peerId, torrent.pieces.length, needed, { signal: window.signal, connectImpl })
        .then(async exchange => ({ peer: exchange.peer, source: peer.source, startedAt: exchange.startedAt, finishedAt: exchange.finishedAt,
          status: exchange.status, ...(await peerRowBytes(exchange.bytes)) }))))
    rows.push(...exchanges)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
  return { version: PEER_SEED_VERSION, hash, budgetMs: PEER_SEED_BUDGET_MS, startedAt, finishedAt: iso(), torrentSha256: hashOf(payload),
    fileIndexes: wanted, peers: rows }
}
