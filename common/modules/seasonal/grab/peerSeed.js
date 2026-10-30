import bencode from 'bencode'
import parseTorrent from 'parse-torrent'

/**
 * peer-seed-v1: the swarm of a delivered, file-verified torrent no tracker counts, seen from its peers.
 *
 * After every public tracker the torrent or the client announces to has answered without a seeder (seeder-scrape-v4), the
 * client asks those trackers and the DHT for peers, opens a BitTorrent connection to each (handshake with the extension and
 * fast-extension bits, an extended handshake, `interested`) and keeps every byte the peer sends back. A peer whose bytes show,
 * for this torrent, that it holds every piece of the files this delivery selects is a source the download can finish from:
 *
 *   HaveAll (BEP 6)                                     -> holds every piece
 *   a bitfield (with any Have after it) covering them   -> holds those pieces
 *   anything else, `upload_only` alone included         -> no proof (a client finished with a part of a torrent says it too)
 *
 * The receipt lists every peer it tried, answered or not, with its raw inbound bytes, so the decision is re-derived from them
 * (`validatePeerSeedReceipt`) and bound to the raw torrent (its SHA-256, its piece count and the selected files' piece span).
 * Peers are named by a SHA-256 prefix of their address, never in clear. No seed seen is no measurement, never a dead swarm.
 */
export const PEER_SEED_VERSION = 'peer-seed-v1'
export const PEER_SEED_BUDGET_MS = 25000
export const PEER_SEED_MAX_PEERS = 40
/** Bytes kept of what one peer sends: a handshake, a bitfield of up to ~2 million pieces and the messages around it. */
export const PEER_SEED_MAX_INBOUND = 256 * 1024

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...keys].sort().join()
const hex = bytes => [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
const digest = async bytes => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
const base64 = bytes => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text) }
const unbase64 = value => Uint8Array.from(atob(value), letter => letter.charCodeAt(0))
const PROTOCOL = 'BitTorrent protocol'

/**
 * The pieces holding the selected files of a parsed torrent: the sorted piece indexes from each file's first byte to its last.
 * @param {{ pieceLength: number, pieces: string[], files: Array<{ offset: number, length: number }> }} torrent
 * @param {number[]} fileIndexes
 */
export function selectedPieces (torrent, fileIndexes) {
  const pieceLength = Number(torrent?.pieceLength)
  const count = Array.isArray(torrent?.pieces) ? torrent.pieces.length : 0
  const indexes = [...new Set((fileIndexes || []).filter(Number.isInteger))]
  if (!(pieceLength > 0) || !count || !indexes.length) return null
  const pieces = new Set()
  for (const index of indexes) {
    const file = torrent.files?.[index]
    if (!file || !(Number(file.length) > 0)) return null
    const first = Math.floor(Number(file.offset) / pieceLength)
    const last = Math.floor((Number(file.offset) + Number(file.length) - 1) / pieceLength)
    if (!(first >= 0) || last >= count) return null
    for (let piece = first; piece <= last; piece++) pieces.add(piece)
  }
  return [...pieces].sort((a, b) => a - b)
}

/**
 * What one peer's inbound bytes say: whether it answered this torrent's handshake, and whether it holds every piece in
 * `needed` (of `pieceCount`). A malformed stream after a good handshake proves nothing more than the handshake.
 * @param {Uint8Array} bytes @param {string} infoHash @param {number} pieceCount @param {number[]} needed
 * @returns {{ handshake: boolean, seed: boolean, how: string | null }}
 */
export function peerInboundSeed (bytes, infoHash, pieceCount, needed) {
  const none = { handshake: false, seed: false, how: null }
  if (!(bytes instanceof Uint8Array) || bytes.length < 68 || bytes[0] !== 19 ||
    String.fromCharCode(...bytes.subarray(1, 20)) !== PROTOCOL || hex(bytes.subarray(28, 48)) !== infoHash) return none
  const result = { handshake: true, seed: false, how: null }
  const have = new Uint8Array(Math.ceil(pieceCount / 8))
  const holds = () => needed.every(piece => (have[piece >> 3] >> (7 - (piece & 7))) & 1)
  let at = 68
  let seenBitfield = false
  while (at + 4 <= bytes.length) {
    const length = ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3]
    if (at + 4 + length > bytes.length) break
    const message = bytes.subarray(at + 4, at + 4 + length)
    at += 4 + length
    if (!length) continue
    const id = message[0]
    if (id === 14 && length === 1) return { handshake: true, seed: true, how: 'have_all' }
    if (id === 5 && !seenBitfield) {
      // A bitfield is exactly the torrent's piece count wide, its spare bits zero; anything else proves nothing.
      seenBitfield = true
      const bits = message.subarray(1)
      const spare = have.length * 8 - pieceCount
      if (bits.length !== have.length || (spare && (bits[bits.length - 1] & ((1 << spare) - 1)))) return result
      have.set(bits)
      result.how = 'bitfield'
    } else if (id === 4 && length === 5) {
      const piece = ((message[1] << 24) >>> 0) + (message[2] << 16) + (message[3] << 8) + message[4]
      if (piece < pieceCount) have[piece >> 3] |= 1 << (7 - (piece & 7))
    } else if (id === 20 && message[1] === 0 && !result.how) {
      try { if (bencode.decode(message.subarray(2))?.upload_only === 1) result.how = 'upload_only' } catch {}
    }
    if (seenBitfield && holds()) return { handshake: true, seed: true, how: result.how === 'bitfield' ? 'bitfield' : 'bitfield_have' }
  }
  return result
}

const RECEIPT_KEYS = ['version', 'hash', 'budgetMs', 'startedAt', 'finishedAt', 'torrentSha256', 'fileIndexes', 'peers']
const PEER_KEYS = ['peer', 'source', 'startedAt', 'finishedAt', 'status', 'inboundBase64', 'inboundSha256']
const PEER_STATUS = /^(?:answered|refused|timeout|closed|unreachable)$/

/**
 * The seeds a peer-seed-v1 receipt shows for `infoHash`, re-derived from each peer's raw inbound bytes and bound to the raw
 * torrent and the delivery's selected files. `{ ok: false, reason }` on any defect.
 * @param {any} receipt @param {string} infoHash @param {Uint8Array | null} torrentPayload @param {number[]} fileIndexes
 * @returns {Promise<{ ok: boolean, seeds: number, peers: number, answered: number, reason: string | null }>}
 */
export async function validatePeerSeedReceipt (receipt, infoHash, torrentPayload, fileIndexes) {
  const fail = reason => ({ ok: false, seeds: 0, peers: 0, answered: 0, reason })
  const hash = String(infoHash || '').toLowerCase()
  if (!exact(receipt, RECEIPT_KEYS) || receipt.version !== PEER_SEED_VERSION || receipt.hash !== hash || !/^[a-f0-9]{40}$/.test(hash) ||
    receipt.budgetMs !== PEER_SEED_BUDGET_MS || !Array.isArray(receipt.peers) || receipt.peers.length > PEER_SEED_MAX_PEERS ||
    !/^[a-f0-9]{64}$/.test(receipt.torrentSha256 || '')) return fail('peer_receipt_invalid')
  const wanted = [...new Set((fileIndexes || []).filter(Number.isInteger))].sort((a, b) => a - b)
  if (!wanted.length || JSON.stringify(receipt.fileIndexes) !== JSON.stringify(wanted)) return fail('peer_receipt_files_invalid')
  const start = Date.parse(receipt.startedAt); const end = Date.parse(receipt.finishedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start > PEER_SEED_BUDGET_MS + 2000) return fail('peer_receipt_timing_invalid')
  if (!(torrentPayload instanceof Uint8Array) || !torrentPayload.byteLength || await digest(torrentPayload) !== receipt.torrentSha256) return fail('peer_receipt_torrent_invalid')
  let torrent
  try { torrent = await parseTorrent(torrentPayload) } catch { return fail('peer_receipt_torrent_invalid') }
  if (String(torrent.infoHash || '').toLowerCase() !== hash) return fail('peer_receipt_torrent_hash_mismatch')
  const needed = selectedPieces(torrent, wanted)
  if (!needed) return fail('peer_receipt_files_invalid')
  const tags = new Set()
  let seeds = 0; let answered = 0
  for (const row of receipt.peers) {
    if (!exact(row, PEER_KEYS) || !/^[a-f0-9]{12}$/.test(row.peer || '') || tags.has(row.peer) || !['tracker', 'dht'].includes(row.source) ||
      !PEER_STATUS.test(String(row.status))) return fail('peer_row_invalid')
    tags.add(row.peer)
    const rowStart = Date.parse(row.startedAt); const rowEnd = Date.parse(row.finishedAt)
    if (!Number.isFinite(rowStart) || !Number.isFinite(rowEnd) || rowStart < start || rowEnd < rowStart || rowEnd > end) return fail('peer_row_timing_invalid')
    if (typeof row.inboundBase64 !== 'string' || row.inboundBase64.length > Math.ceil(PEER_SEED_MAX_INBOUND / 3) * 4) return fail('peer_row_bytes_invalid')
    let bytes
    try { bytes = unbase64(row.inboundBase64) } catch { return fail('peer_row_bytes_invalid') }
    if (base64(bytes) !== row.inboundBase64 || await digest(bytes) !== row.inboundSha256) return fail('peer_row_bytes_invalid')
    const read = peerInboundSeed(bytes, hash, torrent.pieces.length, needed)
    if ((row.status === 'answered') !== read.handshake) return fail('peer_row_status_invalid')
    if (read.handshake) answered++
    if (read.seed) seeds++
  }
  return { ok: true, seeds, peers: receipt.peers.length, answered, reason: null }
}

/**
 * The swarm state a peer-seed receipt gives a delivery: a seen seed is live (`seeders` = the seeds seen), anything else is no
 * measurement (`peer_seed_not_seen`), an invalid receipt invalid evidence.
 */
export async function peerSeedAvailability (receipt, infoHash, torrentPayload, fileIndexes) {
  const result = await validatePeerSeedReceipt(receipt, infoHash, torrentPayload, fileIndexes)
  if (!result.ok) return { status: 'invalid_evidence', seeders: null, source: 'peer', observedAt: null, reason: result.reason }
  if (result.seeds > 0) return { status: 'measured_live', seeders: result.seeds, source: 'peer', observedAt: receipt.finishedAt }
  return { status: 'measurement_missing', seeders: null, source: 'peer', observedAt: receipt.finishedAt, reason: 'peer_seed_not_seen' }
}

/** A peer row's inbound bytes, encoded for a receipt. */
export async function peerRowBytes (bytes) {
  const kept = bytes.subarray(0, PEER_SEED_MAX_INBOUND)
  return { inboundBase64: base64(kept), inboundSha256: await digest(kept) }
}
