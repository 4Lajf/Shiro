import { get as httpsGet } from 'node:https'
import { get as httpGet } from 'node:http'
import { Readable } from 'node:stream'
import parseTorrent from 'parse-torrent'
import { resolveVerifiedTorrentStagePayload, validateTorrentPayloadInfoHash, TORRENT_METADATA_MAX_BYTES } from '../../common/modules/seasonal/grab/torrentPayload.js'
import { normalizeTorrentId, selectedTorrentV1InfoHash, directTorrentMetadataUrls } from '../../common/modules/seasonal/grab/torrentId.js'
import { inspectCandidateManifest } from '../../common/modules/seasonal/grab/candidateInspection.js'
import { fetchCatalogReferencePage } from './catalogReferenceFetch.js'
import { seederAvailability, privateTrackerOnly } from '../../common/modules/seasonal/grab/seederScrape.js'
import { fetchAnnounceScrape } from './announceScrape.js'
import { fetchPeerSeedReceipt } from './peerSeedProbe.js'
import { ANIMETOSHO_FEED } from '../../common/modules/seasonal/grab/animetoshoHosts.js'

export const INSPECTION_DIRECT_TIMEOUT_MS = 30_000
export const INSPECTION_PEER_TIMEOUT_MS = 45_000
const metadataJobs = new WeakMap()

/** Metadata preflight never writes media chunks, even if a peer sends unsolicited data. */
export class MetadataOnlyStore {
  constructor (chunkLength) { this.chunkLength = chunkLength }
  get (index, options, callback) {
    if (typeof options === 'function') callback = options
    queueMicrotask(() => callback?.(new Error('Metadata inspection has no media chunks')))
  }
  put (index, bytes, callback) { queueMicrotask(() => callback?.(new Error('Media writes are disabled during metadata inspection'))) }
  close (callback) { queueMicrotask(() => callback?.()) }
  destroy (callback) { this.close(callback) }
}

/** Native fetch avoids the torrent BrowserWindow's renderer CORS restrictions. */
export function fetchTorrentMetadataNative (url, { signal } = {}, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed
    try { parsed = new URL(url) } catch (error) { reject(error); return }
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      reject(new Error('Invalid torrent metadata URL')); return
    }
    const request = (parsed.protocol === 'https:' ? httpsGet : httpGet)(parsed, {
      signal, headers: { Accept: 'application/x-bittorrent, application/json', 'Accept-Encoding': 'identity' }
    }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location && redirects < 3) {
        response.resume()
        try {
          fetchTorrentMetadataNative(new URL(response.headers.location, parsed).href, { signal }, redirects + 1).then(resolve, reject)
        } catch (error) { reject(error) }
        return
      }
      resolve({ status: response.statusCode, ok: response.statusCode >= 200 && response.statusCode < 300,
        url: parsed.href, headers: { get: name => response.headers[String(name).toLowerCase()] ?? null },
        body: Readable.toWeb(response) })
    })
    request.on('error', reject)
  })
}

async function exactHashIndexRows (hash, signal, fetchImpl) {
  const response = await fetchImpl(`${ANIMETOSHO_FEED}/json?show=torrent&hash=${hash}`, { signal })
  if (response.status !== 200 || !response.body?.getReader) {
    await response.body?.cancel?.().catch(() => {})
    return []
  }
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > TORRENT_METADATA_MAX_BYTES) throw new Error('Index metadata exceeds limit')
      chunks.push(Buffer.from(value))
    }
  } finally { await reader.cancel().catch(() => {}) }
  const row = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (String(row?.info_hash || '').toLowerCase() !== hash || row.deleted === true) return []
  return { ok: true, rows: [{ infoHash: hash, link: row.torrent_url }] }
}

export async function waitForSeasonalMetadataInspection (client, hash) {
  await metadataJobs.get(client)?.get(String(hash || '').toLowerCase())?.catch(() => {})
}

/** Borrow existing metadata without taking ownership; otherwise own one deselected torrent. */
export function inspectPeerMetadata (client, hash, magnet, { signal, timeoutMs = INSPECTION_PEER_TIMEOUT_MS } = {}) {
  let jobs = metadataJobs.get(client)
  if (!jobs) { jobs = new Map(); metadataJobs.set(client, jobs) }
  if (jobs.has(hash)) return jobs.get(hash)
  const job = (async () => {
    let torrent = client.torrents.find(t => !t.destroyed && t.infoHash === hash)
    const owned = !torrent
    if (!torrent) {
      torrent = client.add(magnet, { deselect: true, skipVerify: true, store: MetadataOnlyStore,
        storeCacheSlots: 0, destroyStoreOnDestroy: true, announce: client.settings?.trackers || [] })
      torrent._seasonalMetadataInspection = true
    }
    try {
      return await new Promise((resolve, reject) => {
        let settled = false
        const finish = (error, bytes) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          signal?.removeEventListener('abort', aborted)
          torrent.removeListener('metadata', ready)
          torrent.removeListener('error', failed)
          torrent.removeListener('close', closed)
          error ? reject(error) : resolve(bytes)
        }
        const ready = () => {
          if (torrent.torrentFile?.byteLength > TORRENT_METADATA_MAX_BYTES) {
            finish(new Error('Peer torrent metadata exceeds limit')); return
          }
          if (torrent.torrentFile?.byteLength) finish(null, new Uint8Array(torrent.torrentFile))
        }
        const failed = error => finish(error)
        const closed = () => finish(new Error('Metadata torrent closed'))
        const aborted = () => finish(new Error('Metadata inspection aborted'))
        const timer = setTimeout(() => finish(new Error('Peer metadata inspection timed out')), timeoutMs)
        torrent.on('metadata', ready)
        torrent.on('error', failed)
        torrent.on('close', closed)
        signal?.addEventListener('abort', aborted, { once: true })
        if (signal?.aborted) aborted()
        else ready()
      })
    } finally {
      if (owned && !torrent.destroyed) await new Promise(resolve => torrent.destroy({ destroyStore: true }, resolve))
    }
  })()
  jobs.set(hash, job)
  job.finally(() => { if (jobs.get(hash) === job) jobs.delete(hash) }).catch(() => {})
  return job
}

export async function inspectSeasonalCandidate (client, { item, target, matchedEpisode }, {
  signal, fetchImpl = fetchTorrentMetadataNative, catalogFetchImpl = fetchCatalogReferencePage,
  directTimeoutMs = INSPECTION_DIRECT_TIMEOUT_MS, peerTimeoutMs = INSPECTION_PEER_TIMEOUT_MS,
  announceScrapeImpl = fetchAnnounceScrape, peerSeedImpl = fetchPeerSeedReceipt
} = {}) {
  const hash = selectedTorrentV1InfoHash(item)
  if (!hash) return { verification: { verdict: 'unavailable' }, reason: 'invalid_candidate_hash' }
  const direct = new AbortController()
  const abort = () => direct.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) direct.abort()
  const timer = setTimeout(abort, directTimeoutMs)
  let resolved
  try {
    const boundedFetch = (url, options = {}) => fetchImpl(url, { ...options,
      signal: AbortSignal.any([direct.signal, ...(options.signal ? [options.signal] : [])]) })
    const existing = client.torrents.find(torrent => !torrent.destroyed && torrent.infoHash === hash && torrent.torrentFile?.byteLength)
    resolved = existing ? { kind: 'existing_metadata', payload: existing.torrentFile }
      : await resolveVerifiedTorrentStagePayload(normalizeTorrentId(item), hash, {
      directUrls: directTorrentMetadataUrls(item).slice(0, 3), fetchImpl: boundedFetch,
      indexLookup: requestedHash => exactHashIndexRows(requestedHash, direct.signal, boundedFetch),
      sleepImpl: ms => direct.signal.aborted ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, ms))
    })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    direct.abort()
  }
  if (signal?.aborted) throw new Error('Candidate inspection aborted')
  let bytes = resolved.payload
  if (!(bytes instanceof Uint8Array)) {
    if (!['magnet', 'magnet_fallback', 'magnet_expected_hash'].includes(resolved.kind)) {
      return { verification: { verdict: 'unavailable' }, reason: resolved.error || 'metadata_unavailable', metadataResolver: resolved }
    }
    bytes = await inspectPeerMetadata(client, hash, resolved.payload, { signal, timeoutMs: peerTimeoutMs })
  }
  if (bytes.byteLength > TORRENT_METADATA_MAX_BYTES) {
    return { verification: { verdict: 'unavailable' }, reason: 'torrent_metadata_too_large' }
  }
  const identity = await validateTorrentPayloadInfoHash(bytes, hash)
  if (!identity.ok) return { verification: { verdict: 'contradicted' }, reason: identity.reason, metadataResolver: resolved }
  const parsed = await parseTorrent(bytes)
  const manifest = { infoHash: parsed.infoHash, name: parsed.name,
    files: parsed.files.map(file => ({ path: file.path, length: file.length })) }
  const inspection = await inspectCandidateManifest(item, target, manifest, { matchedEpisode, fetchImpl: catalogFetchImpl, signal })
  let alternateReceipt = null
  // A verified torrent nobody has counted yet is scraped on every public tracker it, or this
  // client, announces to. A private torrent with no public tracker is never scraped: the walk
  // refuses it (private_tracker_only).
  if (inspection.verification?.verdict === 'verified' && item.seeders == null && !privateTrackerOnly(bytes)) {
    const prior = await seederAvailability(item, item.seederScrape)
    if (['unmeasured', 'measurement_missing', 'scrape_failed'].includes(prior.status)) {
      try {
        alternateReceipt = await announceScrapeImpl(bytes, hash, { signal, clientTrackers: client.settings?.trackers })
      } catch { /* Optional tracker failure retains the original unknown observation. */ }
    }
  }
  // Still no tracker counting a seeder: the swarm is asked from its peers (peer-seed-v1, the client's own DHT included).
  let peerSeed = null
  if (inspection.verification?.verdict === 'verified' && item.seeders == null && !privateTrackerOnly(bytes) &&
      ['unmeasured', 'measurement_missing', 'scrape_failed'].includes((await seederAvailability(item, alternateReceipt || item.seederScrape,
        new Uint8Array(bytes))).status)) {
    try {
      peerSeed = await peerSeedImpl(new Uint8Array(bytes), hash, { signal, clientTrackers: client.settings?.trackers, dht: client.dht || null,
        fileIndexes: inspection.deliverySelectedFileIndexes })
    } catch { /* No receipt retains the unknown observation. */ }
  }
  return { ...inspection, preparedPayload: new Uint8Array(bytes), metadataResolver: { ...resolved, payload: undefined },
    ...(alternateReceipt ? { seederScrape: alternateReceipt } : {}), ...(peerSeed ? { peerSeed } : {}) }
}
