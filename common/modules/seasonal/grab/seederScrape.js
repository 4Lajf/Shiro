import bencode from 'bencode'
import { arr2hex, text2arr } from 'uint8-util'

export const SEEDER_SCRAPE_VERSION = 'seeder-scrape-v1'
export const SEEDER_SCRAPE_ENDPOINT = 'http://nyaa.tracker.wf:7777/scrape'
export const SEEDER_SCRAPE_BUDGET_MS = 8000
const MAX_BYTES = 1024 * 1024
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...keys].sort().join()
const hashesFor = values => [...new Set((Array.isArray(values) ? values : []).map(value => String(value).toLowerCase().trim())
  .filter(value => /^[a-f0-9]{40}$/.test(value)))].sort()
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const hex = bytes => [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
const digest = async bytes => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
const base64 = bytes => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text) }
const unbase64 = value => Uint8Array.from(atob(value), letter => letter.charCodeAt(0))
const query = hash => 'info_hash=' + hash.match(/../g).map(byte => `%${byte.toUpperCase()}`).join('')
const urlFor = hashes => `${SEEDER_SCRAPE_ENDPOINT}?${hashes.map(query).join('&')}`

function batchesFor (hashes) {
  const batches = []
  let batch = []
  for (const hash of hashes) {
    if (batch.length && urlFor([...batch, hash]).length > 1300) { batches.push(batch); batch = [] }
    batch.push(hash)
  }
  if (batch.length) batches.push(batch)
  return batches
}

function decodedCounts (bytes, hashes) {
  const row = bencode.decode(bytes)
  if (bencode.decode.position !== bytes.length || !row || row['failure reason'] || !row.files ||
      typeof row.files !== 'object' || Array.isArray(row.files)) throw new Error('invalid_response')
  const counts = new Map()
  for (const [key, value] of Object.entries(row.files)) {
    const hash = /^[a-f\d]{40}$/i.test(key) ? key.toLowerCase() : arr2hex(text2arr(key))
    if (!hashes.includes(hash)) continue
    // A missing `complete` field is unknown, never a measured dead swarm.
    if (Number.isSafeInteger(value?.complete) && value.complete >= 0) counts.set(hash, value.complete)
  }
  return counts
}

/** Same HTTP scrape protocol as the worker, with one deadline across all batches. */
export async function fetchSeederScrape (values, { fetchImpl = globalThis.fetch, signal } = {}) {
  const hashes = hashesFor(values)
  const startedAt = new Date().toISOString()
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  const timer = setTimeout(abort, SEEDER_SCRAPE_BUDGET_MS)
  const requests = []
  try {
    for (const batch of batchesFor(hashes)) {
      if (requests.length && !controller.signal.aborted) {
        await new Promise(resolve => {
          const done = () => { clearTimeout(wait); controller.signal.removeEventListener('abort', done); resolve() }
          const wait = setTimeout(done, 200)
          controller.signal.addEventListener('abort', done, { once: true })
        })
      }
      const request = { hashes: batch, url: urlFor(batch), startedAt: new Date().toISOString(), finishedAt: null,
        status: 'unavailable', httpStatus: null, bodyBase64: null, bodySha256: null, reason: null }
      let reader
      try {
        controller.signal.throwIfAborted()
        const response = await fetchImpl(request.url, { method: 'GET', redirect: 'error', signal: controller.signal })
        controller.signal.throwIfAborted()
        request.httpStatus = response.status
        if (response.url !== request.url || response.status !== 200) throw new Error(`http_${response.status}`)
        if (!response.body?.getReader) throw new Error('body_unavailable')
        reader = response.body.getReader()
        const chunks = []; let length = 0
        while (true) {
          const { value, done } = await reader.read()
          controller.signal.throwIfAborted()
          if (done) break
          length += value.byteLength
          if (length > MAX_BYTES) throw new Error('too_large')
          chunks.push(value)
        }
        const bytes = new Uint8Array(length); let offset = 0
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
        request.bodyBase64 = base64(bytes)
        request.bodySha256 = await digest(bytes)
        controller.signal.throwIfAborted()
        try { decodedCounts(bytes, batch) } catch { throw new Error('invalid_response') }
        request.status = 'fetched'
      } catch (error) {
        request.reason = controller.signal.aborted ? 'deadline'
          : /^(?:http_\d{3}|body_unavailable|too_large|invalid_response)$/.test(error.message) ? error.message : 'fetch_failed'
      } finally { reader?.cancel().catch(() => {}) }
      request.finishedAt = new Date().toISOString()
      requests.push(request)
    }
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); controller.abort() }
  return { version: SEEDER_SCRAPE_VERSION, hashes, endpoint: SEEDER_SCRAPE_ENDPOINT,
    budgetMs: SEEDER_SCRAPE_BUDGET_MS, startedAt, finishedAt: new Date().toISOString(), requests }
}

/** Re-derive all measurements from exact raw responses, not serialized count projections. */
export async function validateSeederScrapeReceipt (receipt, expectedHashes) {
  const fail = reason => ({ ok: false, counts: new Map(), reason })
  const hashes = hashesFor(expectedHashes)
  if (!exact(receipt, ['version', 'hashes', 'endpoint', 'budgetMs', 'startedAt', 'finishedAt', 'requests']) ||
      receipt.version !== SEEDER_SCRAPE_VERSION || receipt.endpoint !== SEEDER_SCRAPE_ENDPOINT ||
      receipt.budgetMs !== SEEDER_SCRAPE_BUDGET_MS || !same(receipt.hashes, hashes) || !Array.isArray(receipt.requests)) return fail('scrape_receipt_invalid')
  const started = Date.parse(receipt.startedAt); const finished = Date.parse(receipt.finishedAt)
  const batches = batchesFor(hashes)
  if (!Number.isFinite(started) || !Number.isFinite(finished) || finished < started || receipt.requests.length !== batches.length) return fail('scrape_receipt_timing_invalid')
  const counts = new Map(); let previous = started
  for (let index = 0; index < batches.length; index++) {
    const r = receipt.requests[index]; const batch = batches[index]
    if (!exact(r, ['hashes', 'url', 'startedAt', 'finishedAt', 'status', 'httpStatus', 'bodyBase64', 'bodySha256', 'reason']) ||
        !same(r.hashes, batch) || r.url !== urlFor(batch)) return fail('scrape_request_binding_invalid')
    const start = Date.parse(r.startedAt); const end = Date.parse(r.finishedAt)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < previous || end < start || end > finished) return fail('scrape_request_timing_invalid')
    if (r.status === 'fetched' && start >= started + SEEDER_SCRAPE_BUDGET_MS) return fail('scrape_request_after_deadline')
    previous = end
    let bytes
    if (r.bodyBase64 !== null || r.bodySha256 !== null) {
      try {
        if (typeof r.bodyBase64 !== 'string' || r.bodyBase64.length > Math.ceil(MAX_BYTES / 3) * 4) return fail('scrape_body_invalid')
        bytes = unbase64(r.bodyBase64)
        if (bytes.length > MAX_BYTES || base64(bytes) !== r.bodyBase64 || await digest(bytes) !== r.bodySha256) return fail('scrape_body_digest_invalid')
      } catch { return fail('scrape_body_invalid') }
    }
    if (r.status === 'fetched') {
      if (r.reason !== null || r.httpStatus !== 200 || !bytes) return fail('scrape_response_invalid')
      try { for (const [hash, count] of decodedCounts(bytes, batch)) counts.set(hash, count) } catch { return fail('scrape_response_invalid') }
    } else {
      if (r.status !== 'unavailable' || !/^(?:deadline|fetch_failed|body_unavailable|too_large|invalid_response|http_\d{3})$/.test(r.reason)) return fail('scrape_failure_invalid')
      if (r.httpStatus !== null && (!Number.isSafeInteger(r.httpStatus) || r.httpStatus < 100 || r.httpStatus > 599)) return fail('scrape_failure_status_invalid')
      if (/^http_/.test(r.reason) && (r.reason !== `http_${r.httpStatus}` || bytes)) return fail('scrape_failure_status_invalid')
      if (['body_unavailable', 'too_large', 'invalid_response'].includes(r.reason) && r.httpStatus !== 200) return fail('scrape_failure_status_invalid')
      if (r.reason === 'invalid_response') {
        if (!bytes) return fail('scrape_failure_body_missing')
        let invalid = false
        try { decodedCounts(bytes, batch) } catch { invalid = true }
        if (!invalid) return fail('scrape_valid_response_hidden')
      } else if (r.reason !== 'deadline' && bytes) return fail('scrape_failure_body_unexpected')
    }
  }
  return { ok: true, counts, reason: null }
}

export async function replaySeederScrapeReceipt (receipt, hashes) {
  const result = await validateSeederScrapeReceipt(receipt, hashes)
  if (!result.ok) throw new Error(result.reason)
  result.counts.receipt = receipt
  return result.counts
}

/** State of the saved observation, not a claim that the swarm is live now.
 * A successful scrape with no `complete` field differs from failed transport;
 * neither becomes zero. Counts are always re-derived from raw response bytes.
 */
export async function seederAvailability (item, receipt = item?.seederScrape) {
  if (item?.kind === 'nzb') return { status: 'not_applicable', seeders: null, source: null, observedAt: null }
  const hash = String(item?.infoHash || '').trim().toLowerCase()
  if (receipt) {
    const result = await validateSeederScrapeReceipt(receipt, receipt.hashes)
    if (!result.ok || !receipt.hashes.includes(hash)) return { status: 'invalid_evidence', seeders: null, source: 'tracker', observedAt: null }
    const request = receipt.requests.find(row => row.hashes.includes(hash))
    if (result.counts.has(hash)) {
      const seeders = result.counts.get(hash)
      return { status: seeders > 0 ? 'measured_live' : 'measured_zero', seeders,
        source: 'tracker', observedAt: request?.finishedAt || receipt.finishedAt }
    }
    return { status: request?.status === 'unavailable' ? 'scrape_failed' : 'measurement_missing',
      seeders: null, source: 'tracker', observedAt: request?.finishedAt || receipt.finishedAt,
      ...(request?.reason ? { reason: request.reason } : {}) }
  }
  const seeders = item?.seeders
  if (typeof seeders === 'number' && Number.isSafeInteger(seeders) && seeders >= 0) {
    return { status: seeders > 0 ? 'measured_live' : 'measured_zero', seeders, source: 'listing', observedAt: null }
  }
  return { status: 'unmeasured', seeders: null, source: null, observedAt: null }
}
