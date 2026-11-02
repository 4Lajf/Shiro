import { createHash, randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { createSocket } from 'node:dgram'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import parseTorrent from 'parse-torrent'
import { ANNOUNCE_SCRAPE_BUDGET_MS, ANNOUNCE_SCRAPE_VERSION, DEFAULT_CLIENT_SCRAPE_TRACKERS, PUBLIC_SCRAPE_BUDGET_MS,
  PUBLIC_SCRAPE_MAX_HASHES, PUBLIC_SCRAPE_TRACKERS, PUBLIC_SCRAPE_VERSION, announceScrapeTrackers, announceScrapeUrl,
  decodeScrapeCounts, normalizeAnnounceUrl, privateTrackerOnly, publicScrapeClientTrackers, torrentAnnounceFacts,
  validateAnnounceScrapeReceipt, validatePublicScrapeReceipt } from '../../common/modules/seasonal/grab/seederScrape.js'
import { TRACKER_OUTAGE_REASON, trackerHealth, trackerMissed } from '../../common/modules/seasonal/grab/trackerHealth.js'

const MAX_BYTES = 1024 * 1024
const DNS_TIMEOUT_MS = 2000
const hashOf = bytes => createHash('sha256').update(bytes).digest('hex')
const iso = () => new Date().toISOString()

/** One GET to an allowlisted scrape URL: no redirects, identity encoding, bounded body. */
export function nativeScrapeGet (url, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url)
    const request = (parsed.protocol === 'https:' ? httpsGet : httpGet)(parsed, {
      signal, headers: { 'Accept-Encoding': 'identity' }
    }, response => {
      const chunks = []
      let length = 0
      response.on('data', chunk => {
        length += chunk.length
        if (length > MAX_BYTES) { response.destroy(new Error('too_large')); return }
        chunks.push(chunk)
      })
      response.on('end', () => resolve({ status: response.statusCode, bytes: new Uint8Array(Buffer.concat(chunks)) }))
      response.on('error', reject)
      // A body cut off without 'error' (an abort a runtime fails to report) must still settle.
      response.on('close', () => { if (!response.complete) reject(new Error('fetch_failed')) })
    })
    request.on('error', reject)
    request.on('close', () => { if (!request.res) reject(new Error('fetch_failed')) })
  })
}

async function httpTracker (announce, hash, { signal, httpImpl }) {
  const url = announceScrapeUrl(announce, [hash])
  const row = { announce, protocol: 'http', url, startedAt: iso(), finishedAt: null, status: 'unavailable', reason: null,
    httpStatus: null, bodyBase64: null, bodySha256: null }
  try {
    signal.throwIfAborted()
    const response = await httpImpl(url, { signal })
    signal.throwIfAborted()
    row.httpStatus = response.status
    if (response.status !== 200) throw new Error(`http_${response.status}`)
    // A body that does not decode is this tracker's failure, not the receipt's.
    try { decodeScrapeCounts(response.bytes, [hash]) } catch { throw new Error('invalid_response') }
    row.bodyBase64 = Buffer.from(response.bytes).toString('base64')
    row.bodySha256 = hashOf(response.bytes)
    row.status = 'fetched'
  } catch (error) {
    row.status = 'unavailable'
    row.reason = signal.aborted ? 'deadline' : /^(?:http_\d{3}|too_large|invalid_response)$/.test(error?.message) ? error.message : 'fetch_failed'
    if (row.reason !== `http_${row.httpStatus}`) row.httpStatus = null
    row.bodyBase64 = null
    row.bodySha256 = null
  }
  row.finishedAt = iso()
  return row
}

/** BEP 15 connect + scrape for one hash; every packet is kept raw for replay. */
export async function udpExchange (host, port, hash, { signal, lookupImpl = lookup, socketImpl = () => createSocket('udp4') }) {
  let dnsTimer
  let address
  try {
    address = await Promise.race([
      lookupImpl(host, { family: 4 }).then(row => row.address),
      new Promise((_resolve, reject) => { dnsTimer = setTimeout(() => reject(new Error('dns_failed')), DNS_TIMEOUT_MS) })
    ])
  } catch { throw new Error('dns_failed') } finally { clearTimeout(dnsTimer) }
  const socket = socketImpl()
  let socketFailure = null
  socket.on('error', error => { socketFailure = error })
  const packets = []
  const send = async (request, action, transactionId) => {
    signal.throwIfAborted()
    if (socketFailure) throw socketFailure
    const packetStart = iso()
    const response = await new Promise((resolve, reject) => {
      const aborted = () => { cleanup(); reject(new Error('deadline')) }
      const failed = error => { cleanup(); reject(error) }
      const onMessage = (bytes, remote) => {
        if (remote.address !== address || remote.port !== port || bytes.length < 8 || bytes.readUInt32BE(4) !== transactionId) return
        cleanup()
        resolve(bytes)
      }
      const cleanup = () => { socket.off('message', onMessage); socket.off('error', failed); signal.removeEventListener('abort', aborted) }
      socket.on('message', onMessage)
      socket.on('error', failed)
      signal.addEventListener('abort', aborted, { once: true })
      socket.send(request, port, address, error => { if (error) { cleanup(); reject(error) } })
    })
    if (response.readUInt32BE(0) !== action) throw new Error('udp_wrong_action')
    packets.push({ action, transactionId, startedAt: packetStart, finishedAt: iso(),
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
    return { remoteAddress: address, packets }
  } finally { socket.close() }
}

async function udpTracker (announce, hash, { signal, udpImpl }) {
  const url = new URL(announce)
  const port = Number(url.port)
  const row = { announce, protocol: 'udp', startedAt: iso(), finishedAt: null, status: 'unavailable', reason: null,
    remoteAddress: null, remotePort: port, packets: [] }
  try {
    const exchange = await udpImpl(url.hostname, port, hash, { signal })
    row.remoteAddress = exchange.remoteAddress
    row.packets = exchange.packets
    row.status = 'fetched'
  } catch (error) {
    row.status = 'unavailable'
    row.reason = signal.aborted ? 'deadline' : error?.message === 'dns_failed' ? 'dns_failed' : 'udp_failed'
    row.remoteAddress = null
    row.packets = []
  }
  row.finishedAt = iso()
  return row
}

/** A tracker skipped because its breaker is open (trackerHealth.js): not asked, its count unknown. */
function outageRow (announce, hash) {
  const at = iso()
  return announce.startsWith('udp:')
    ? { announce, protocol: 'udp', startedAt: at, finishedAt: at, status: 'unavailable', reason: TRACKER_OUTAGE_REASON,
        remoteAddress: null, remotePort: Number(new URL(announce).port), packets: [] }
    : { announce, protocol: 'http', url: announceScrapeUrl(announce, [hash]), startedAt: at, finishedAt: at, status: 'unavailable',
        reason: TRACKER_OUTAGE_REASON, httpStatus: null, bodyBase64: null, bodySha256: null }
}

/** One tracker's row of a check: skipped while its breaker is open, else asked under the check's own budget. */
function askTracker (announce, hash, { signal, httpImpl, udpImpl, health }) {
  if (health?.skip(announce)) return Promise.resolve(outageRow(announce, hash))
  return announce.startsWith('udp:') ? udpTracker(announce, hash, { signal, udpImpl }) : httpTracker(announce, hash, { signal, httpImpl })
}

/** One note per tracker per check: answered when any of its rows answered, a miss when none did and one missed. */
function noteTrackers (health, rows) {
  if (!health) return
  const byTracker = new Map()
  for (const row of rows) {
    if (row.reason === TRACKER_OUTAGE_REASON) continue
    byTracker.set(row.announce, (byTracker.get(row.announce) || false) || !trackerMissed(row.reason))
  }
  for (const [announce, answered] of byTracker) health.note(announce, answered)
}

/**
 * The breaker a check uses: the caller's, else the process's when the check asks the network itself; a caller that injects
 * its own transport (the strict benchmark replays stored answers through it) gets none, so a stored answer is never skipped.
 */
function healthFor (health, httpImpl, udpImpl) {
  if (health !== undefined) return health
  return httpImpl === nativeScrapeGet && udpImpl === udpExchange ? trackerHealth : null
}

/**
 * Scrape a verified torrent on every allowlisted public tracker it, or the client, announces
 * to (seeder-scrape-v4), in parallel under one 6 s budget. Returns null when there is nothing
 * to ask: a malformed or mismatched torrent, a private torrent that announces no public
 * tracker (nobody outside its tracker can download it, so it is refused, never scraped), or no
 * allowlisted tracker at all. The receipt is replayed before it is returned.
 */
export async function fetchAnnounceScrape (payload, expectedHash, {
  clientTrackers = DEFAULT_CLIENT_SCRAPE_TRACKERS, signal, httpImpl = nativeScrapeGet, udpImpl = udpExchange, health = undefined
} = {}) {
  const breaker = healthFor(health, httpImpl, udpImpl)
  const hash = String(expectedHash || '').toLowerCase()
  if (!/^[a-f0-9]{40}$/.test(hash) || !(payload instanceof Uint8Array) ||
      !payload.byteLength || payload.byteLength > 12 * 1024 * 1024) return null
  try {
    if (String((await parseTorrent(payload)).infoHash || '').toLowerCase() !== hash) return null
  } catch { return null }
  if (privateTrackerOnly(payload)) return null
  const client = [...new Set((Array.isArray(clientTrackers) ? clientTrackers : []).map(normalizeAnnounceUrl)
    .filter(url => url && PUBLIC_SCRAPE_TRACKERS.includes(url)))].sort()
  const trackers = announceScrapeTrackers(payload, client)
  if (!trackers.length) return null
  signal?.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, ANNOUNCE_SCRAPE_BUDGET_MS)
  const startedAt = iso()
  let rows
  try {
    rows = await Promise.all(trackers.map(announce => askTracker(announce, hash, { signal: controller.signal, httpImpl, udpImpl, health: breaker })))
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.abort() }
  noteTrackers(breaker, rows)
  signal?.throwIfAborted()
  const receipt = { version: ANNOUNCE_SCRAPE_VERSION, hashes: [hash], budgetMs: ANNOUNCE_SCRAPE_BUDGET_MS,
    startedAt, finishedAt: iso(), torrentSha256: hashOf(payload), clientTrackers: client,
    torrentTrackers: torrentAnnounceFacts(payload).publicAnnounces, trackers: rows }
  const replayed = await validateAnnounceScrapeReceipt(receipt, [hash], payload)
  if (!replayed.ok) throw new Error(replayed.reason)
  return receipt
}

/**
 * Ask the client's own allowlisted trackers about up to PUBLIC_SCRAPE_MAX_HASHES info hashes
 * (seeder-scrape-v5), every tracker and hash in parallel under one 8 s budget. The picker's second
 * look at listing zeros nyaa's tracker did not revive; no torrent is needed. Returns null when
 * there is nothing to ask. The receipt is replayed before it is returned.
 * @param {string[]} values
 */
export async function fetchPublicScrape (values, {
  clientTrackers = DEFAULT_CLIENT_SCRAPE_TRACKERS, signal, httpImpl = nativeScrapeGet, udpImpl = udpExchange, health = undefined
} = {}) {
  const breaker = healthFor(health, httpImpl, udpImpl)
  const hashes = [...new Set((Array.isArray(values) ? values : []).map(value => String(value).toLowerCase().trim())
    .filter(value => /^[a-f0-9]{40}$/.test(value)))].sort()
  if (!hashes.length || hashes.length > PUBLIC_SCRAPE_MAX_HASHES) return null
  const client = publicScrapeClientTrackers(clientTrackers)
  if (!client.length) return null
  signal?.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, PUBLIC_SCRAPE_BUDGET_MS)
  const startedAt = iso()
  let entries
  try {
    entries = await Promise.all(hashes.map(async hash => ({ hash,
      trackers: await Promise.all(client.map(announce => askTracker(announce, hash, { signal: controller.signal, httpImpl, udpImpl, health: breaker }))) })))
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.abort() }
  noteTrackers(breaker, entries.flatMap(entry => entry.trackers))
  signal?.throwIfAborted()
  const receipt = { version: PUBLIC_SCRAPE_VERSION, hashes, budgetMs: PUBLIC_SCRAPE_BUDGET_MS, startedAt, finishedAt: iso(),
    clientTrackers: client, entries }
  const replayed = await validatePublicScrapeReceipt(receipt, hashes)
  if (!replayed.ok) throw new Error(replayed.reason)
  return receipt
}
