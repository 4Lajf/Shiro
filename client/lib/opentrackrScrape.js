import { createHash, randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { createSocket } from 'node:dgram'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { OPENTRACKR_UDP_ENDPOINT, OPENTRACKR_SCRAPE_BUDGET_MS, OPENTRACKR_SCRAPE_VERSION,
  validateOpentrackrScrapeReceipt } from '../../common/modules/seasonal/grab/seederScrape.js'

const hashOf = bytes => createHash('sha256').update(bytes).digest('hex')
const host = 'tracker.opentrackr.org'
const port = 1337

/** Fixed-provider fallback for a raw, exact-hash torrent that actually announces it. */
export async function fetchAnnouncedOpentrackrScrape (payload, expectedHash, { signal } = {}) {
  const hash = String(expectedHash || '').toLowerCase()
  if (!/^[a-f0-9]{40}$/.test(hash) || !(payload instanceof Uint8Array) ||
      !payload.byteLength || payload.byteLength > 12 * 1024 * 1024) return null
  let parsed; let announces
  try {
    parsed = await parseTorrent(payload)
    const raw = bencode.decode(payload)
    announces = [raw.announce, ...(raw['announce-list'] || []).flat()]
      .filter(Boolean).map(value => Buffer.from(value).toString('utf8'))
  } catch { return null }
  if (String(parsed.infoHash || '').toLowerCase() !== hash || !announces.includes(OPENTRACKR_UDP_ENDPOINT)) return null
  signal?.throwIfAborted()
  const startedAt = new Date().toISOString()
  const startedMs = Date.now()
  let dnsTimer
  let address
  try {
    address = await Promise.race([
      lookup(host, { family: 4 }).then(row => row.address),
      new Promise((_, reject) => { dnsTimer = setTimeout(() => reject(new Error('udp_dns_timeout')), 2000) })
    ])
  } finally { clearTimeout(dnsTimer) }
  const socket = createSocket('udp4')
  let socketFailure = null
  socket.on('error', error => { socketFailure = error })
  const packets = []
  const send = async (request, action, transactionId) => {
    signal?.throwIfAborted()
    if (socketFailure) throw socketFailure
    const remaining = OPENTRACKR_SCRAPE_BUDGET_MS - (Date.now() - startedMs)
    if (remaining <= 0) throw new Error('udp_deadline')
    const packetStart = new Date().toISOString()
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('udp_deadline')) }, remaining)
      const aborted = () => { cleanup(); reject(new Error('udp_aborted')) }
      const failed = error => { cleanup(); reject(error) }
      const onMessage = (bytes, remote) => {
        if (remote.address !== address || remote.port !== port || bytes.length < 8 || bytes.readUInt32BE(4) !== transactionId) return
        cleanup()
        resolve(bytes)
      }
      const cleanup = () => { clearTimeout(timer); socket.off('message', onMessage); socket.off('error', failed); signal?.removeEventListener('abort', aborted) }
      socket.on('message', onMessage)
      socket.on('error', failed)
      signal?.addEventListener('abort', aborted, { once: true })
      socket.send(request, port, address, error => { if (error) { cleanup(); reject(error) } })
    })
    if (response.readUInt32BE(0) !== action) throw new Error('udp_wrong_action')
    packets.push({ action, transactionId, startedAt: packetStart, finishedAt: new Date().toISOString(),
      requestBase64: request.toString('base64'), requestSha256: hashOf(request),
      responseBase64: response.toString('base64'), responseSha256: hashOf(response),
      responseAddress: address, responsePort: port })
    return response
  }
  try {
    const connectId = randomBytes(4).readUInt32BE(0)
    const connectRequest = Buffer.alloc(16)
    connectRequest.writeBigUInt64BE(0x41727101980n, 0)
    connectRequest.writeUInt32BE(connectId, 12)
    const connected = await send(connectRequest, 0, connectId)
    if (connected.length !== 16) throw new Error('udp_connect_size')
    const scrapeId = randomBytes(4).readUInt32BE(0)
    const scrapeRequest = Buffer.alloc(36)
    connected.copy(scrapeRequest, 0, 8, 16)
    scrapeRequest.writeUInt32BE(2, 8)
    scrapeRequest.writeUInt32BE(scrapeId, 12)
    Buffer.from(hash, 'hex').copy(scrapeRequest, 16)
    const scraped = await send(scrapeRequest, 2, scrapeId)
    if (scraped.length !== 20) throw new Error('udp_scrape_size')
    const receipt = { version: OPENTRACKR_SCRAPE_VERSION, hashes: [hash], endpoint: OPENTRACKR_UDP_ENDPOINT,
      budgetMs: OPENTRACKR_SCRAPE_BUDGET_MS, startedAt, finishedAt: new Date().toISOString(),
      remoteAddress: address, remotePort: port, torrentSha256: hashOf(payload), packets }
    const replayed = await validateOpentrackrScrapeReceipt(receipt, [hash], payload)
    if (!replayed.ok) throw new Error(replayed.reason)
    return receipt
  } finally { socket.close() }
}
