/**
 * ameNZB for the strict benchmark's Usenet fallback (profile v84, scripts/strict-usenet-fallback.mjs `USENET_INDEXER_STAGE`): the
 * owner's indexer asked the way the app asks it (cascadeSearch.js `amenzbQueries`), with receipts that never hold the key.
 *
 * The key: read from `.local/usenet/amenzb.key` (gitignored) and put on the request at the network edge only. ameNZB writes the
 * caller's key into every link and guid of its answer, so a receipt keeps the answer's rows as `parseNewznabXml` reads them (key
 * stripped, `stripApiKey`) and the sha256 of the body with the key cut out; an NZB is read the same way. Requests go out over
 * node:https, never through the strict transport, whose response store keeps raw bodies.
 *
 * Budget (owner, 2026-10-31): 10,000 API requests and 100 NZB downloads per UTC day for the account. Every request is counted before
 * it is made in the measurement usage file (`.local/usenet/amenzb-usage.json`, shared with the reach scripts), and nothing is asked
 * past API_STOP / NZB_STOP: a refused request is an `unavailable` receipt (`daily_budget`), as a failed source is no rows (owner,
 * 2026-11-01). No key file (a Daytona box, a re-execution): every receipt is `unavailable` (`no_key`) and nothing is asked.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import { newznabSearchUrl, parseNewznabXml, AMENZB_BASE } from '../electron/src/main/seasonal/newznabParse.js'
import { stripApiKey } from '../common/modules/seasonal/grab/usenetIndexers.js'

export const USENET_INDEXER_SEARCH_RECEIPT_VERSION = 'usenet-indexer-search-v1'
export const AMENZB_KEY_FILE = 'D:/Projekty/Shiru/.local/usenet/amenzb.key'
export const AMENZB_USAGE_FILE = 'D:/Projekty/Shiru/.local/usenet/amenzb-usage.json'
/** This harness's own stops, under the account's 10,000 / 100 a day (the app keeps its own count, stopping at 9,500 / 90). */
export const API_STOP = 4000
export const NZB_STOP = 80
const GAP_MS = 2500
const MAX_BYTES = 32 * 1024 * 1024

const sha256Hex = (/** @type {Uint8Array} */ bytes) => createHash('sha256').update(bytes).digest('hex')

/** The query a receipt is bound to: exactly the fields `amenzbQueries` gives. */
export const indexerQueryOf = (/** @type {any} */ query) => ({ ...(query?.animeId ? { animeId: Number(query.animeId) } : {}),
  ...(query?.q ? { q: String(query.q) } : {}), ...(query?.limit ? { limit: Number(query.limit) } : {}) })

/** One row of a receipt: what the fallback rebuilds the NZB row from (`indexerRowsOf`). */
const receiptItem = (/** @type {any} */ row) => ({ title: String(row.title || ''), guid: String(row.guid || ''), link: String(row.link || ''),
  size: Number(row.size) || 0, pubDate: String(row.pubDate || '') })

/**
 * A plain GET over node:https (no proxy, no strict transport). Resolves { status, bytes } or { error }.
 * @param {string} url
 */
function httpsGet (url) {
  return new Promise((resolve) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Shiru-benchmark/1.0 (owner account; one request at a time)' }, timeout: 60000 }, (res) => {
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_BYTES) { req.destroy(); resolve({ error: 'too_large' }); return }
        chunks.push(chunk)
      })
      res.on('end', () => resolve({ status: res.statusCode || 0, bytes: new Uint8Array(Buffer.concat(chunks)) }))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', (error) => resolve({ error: String(error?.code || error?.message || error) }))
  })
}

/**
 * The ameNZB client the probe hands the fallback. `get` and the files are injectable for the selftest.
 * @param {{ keyFile?: string, usageFile?: string, get?: (url: string) => Promise<any>, now?: () => number, gapMs?: number,
 *   apiStop?: number, nzbStop?: number }} [opts]
 */
export function createAmenzbIndexer ({ keyFile = AMENZB_KEY_FILE, usageFile = AMENZB_USAGE_FILE, get = httpsGet, now = Date.now,
  gapMs = GAP_MS, apiStop = API_STOP, nzbStop = NZB_STOP } = {}) {
  let key = ''
  try { key = fs.readFileSync(keyFile, 'utf8').trim() } catch {}
  if (process.env.SHIRU_BENCH_AMENZB === 'off') key = ''
  let last = 0
  const cut = (/** @type {string} */ text) => key ? text.split(key).join('') : text
  /** Count one request of `kind` for today (UTC) before it is made; false at the stop. */
  function take (/** @type {'api'|'nzb'} */ kind) {
    let data = {}
    try { data = JSON.parse(fs.readFileSync(usageFile, 'utf8')) } catch {}
    const day = new Date(now()).toISOString().slice(0, 10)
    const today = data[day] ||= { api: 0, nzb: 0 }
    if ((today[kind] || 0) >= (kind === 'api' ? apiStop : nzbStop)) return false
    today[kind] = (today[kind] || 0) + 1
    fs.mkdirSync(path.dirname(usageFile), { recursive: true })
    fs.writeFileSync(usageFile, JSON.stringify(data, null, 1))
    return true
  }
  async function paced (/** @type {string} */ url) {
    const wait = Math.max(0, gapMs - (now() - last))
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
    last = now()
    return get(url)
  }
  return {
    indexer: 'amenzb',
    /**
     * One search, as a receipt.
     * @param {{ animeId?: number, q?: string, limit?: number }} query
     */
    async search (query) {
      const bound = indexerQueryOf(query)
      const url = stripApiKey(newznabSearchUrl({ baseUrl: AMENZB_BASE, ...bound }))
      const base = { version: USENET_INDEXER_SEARCH_RECEIPT_VERSION, indexer: 'amenzb', query: bound, url }
      if (!key) return { ...base, status: 'unavailable', reason: 'no_key' }
      if (!take('api')) return { ...base, status: 'unavailable', reason: 'daily_budget' }
      const res = await paced(newznabSearchUrl({ baseUrl: AMENZB_BASE, apikey: key, ...bound }))
      if (res.error) return { ...base, status: 'unavailable', reason: String(res.error).slice(0, 60) }
      if (res.status !== 200) return { ...base, status: 'unavailable', reason: `http_${res.status}` }
      const text = cut(new TextDecoder('utf-8', { fatal: false }).decode(res.bytes))
      let rows
      try { rows = parseNewznabXml(text) } catch (error) { return { ...base, status: 'unavailable', reason: error?.code === 100 ? 'error_100' : 'parse_failed' } }
      return { ...base, status: 'fetched', sha256: sha256Hex(new TextEncoder().encode(text)), items: rows.map(receiptItem) }
    },
    /**
     * An ameNZB NZB as a fetch Response (`fetchUsenetNzbManifestReceipt` reads status, url, arrayBuffer): the key goes on the request
     * only, the response names the key-free URL, the body has the key cut out. Any other host answers 404 without a request.
     * @param {string} url
     */
    async fetchNzb (url) {
      const plain = stripApiKey(String(url || ''))
      const refuse = (/** @type {number} */ status) => ({ status, url: plain, body: null, arrayBuffer: async () => new ArrayBuffer(0) })
      if (!plain.startsWith(`${AMENZB_BASE}/`) || !key) return refuse(404)
      if (!take('nzb')) return refuse(429)
      const res = await paced(`${plain}${plain.includes('?') ? '&' : '?'}apikey=${encodeURIComponent(key)}`)
      if (res.error || res.status !== 200) return refuse(res.status || 502)
      const bytes = new TextEncoder().encode(cut(new TextDecoder('utf-8', { fatal: false }).decode(res.bytes)))
      return { status: 200, url: plain, body: null, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
    }
  }
}
