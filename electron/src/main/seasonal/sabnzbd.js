/**
 * SABnzbd / NZBGet handoff for NZB jobs.
 */
import crypto from 'node:crypto'
import Debug from 'debug'
import { fetchRaw } from './http.js'
import { nzbgetAuth, watchNzbJob as watchNzbJobWith, nzbJobOutcome as nzbJobOutcomeWith } from './nzbClientHistory.js'

const debug = Debug('ui:seasonal:sabnzbd')

/**
 * @param {{
 *   client: 'sabnzbd' | 'nzbget',
 *   url: string,
 *   apiKey?: string,
 *   username?: string,
 *   password?: string,
 *   category?: string,
 *   nzbContent?: string,
 *   nzbUrl?: string,
 *   name?: string
 * }} opts
 * @returns {Promise<{ ok: boolean, error?: string, id?: string }>}
 */
export async function enqueueNzb (opts) {
  const base = String(opts.url || '').replace(/\/$/, '')
  if (!base) return { ok: false, error: 'Download client URL not configured' }
  try {
    const u = new URL(base)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Download client URL must use http or https' }
  } catch {
    return { ok: false, error: 'Invalid download client URL' }
  }

  if (opts.client === 'nzbget') {
    return enqueueNzbGet(base, opts)
  }
  return enqueueSabnzbd(base, opts)
}

/**
 * @param {string} base
 * @param {any} opts
 */
async function enqueueSabnzbd (base, opts) {
  const params = new URLSearchParams({
    mode: 'addurl',
    output: 'json',
    apikey: opts.apiKey || ''
  })
  if (opts.category) params.set('cat', opts.category)
  if (opts.name) params.set('nzbname', opts.name)

  if (opts.nzbContent) {
    // addfile via multipart is heavier; prefer URL when available
    params.set('mode', 'addfile')
  }
  if (opts.nzbUrl) {
    params.set('mode', 'addurl')
    params.set('name', opts.nzbUrl)
  } else if (opts.nzbContent) {
    // POST nzb as form field
    const boundary = '----ShiroNzb' + crypto.randomBytes(16).toString('hex')
    const body =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="nzbfile"; filename="${(opts.name || 'shiro').replace(/[^\w.-]+/g, '_')}.nzb"\r\n` +
      `Content-Type: application/x-nzb\r\n\r\n` +
      opts.nzbContent + `\r\n` +
      `--${boundary}--\r\n`
    const url = `${base}/api?mode=addfile&output=json&apikey=${encodeURIComponent(opts.apiKey || '')}` +
      (opts.category ? `&cat=${encodeURIComponent(opts.category)}` : '')
    try {
      const { status, body: resp } = await fetchRaw(url, {
        method: 'POST',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
        body
      })
      if (status >= 400) return { ok: false, error: `SABnzbd HTTP ${status}` }
      const json = JSON.parse(resp)
      if (json?.status === false) return { ok: false, error: json?.error || 'SABnzbd rejected NZB' }
      return { ok: true, id: String(json?.nzo_ids?.[0] || '') }
    } catch (e) {
      debug('sab addfile failed', e)
      return { ok: false, error: e?.message || String(e) }
    }
  } else {
    return { ok: false, error: 'No NZB URL or content' }
  }

  const url = `${base}/api?${params}`
  try {
    const { status, body } = await fetchRaw(url)
    if (status >= 400) return { ok: false, error: `SABnzbd HTTP ${status}` }
    const json = JSON.parse(body)
    if (json?.status === false) return { ok: false, error: json?.error || 'SABnzbd rejected NZB' }
    return { ok: true, id: String(json?.nzo_ids?.[0] || '') }
  } catch (e) {
    debug('sab addurl failed', e)
    return { ok: false, error: e?.message || String(e) }
  }
}

/**
 * NZBGet append via JSON-RPC.
 * @param {string} base
 * @param {any} opts
 */
async function enqueueNzbGet (base, opts) {
  const nzbContent = opts.nzbContent
  if (!nzbContent && opts.nzbUrl) {
    // NZBGet can append by URL via append with URL in some versions; prefer content
    return { ok: false, error: 'NZBGet handoff requires NZB content (fetch nzb first)' }
  }
  if (!nzbContent) return { ok: false, error: 'No NZB content' }

  const b64 = Buffer.from(nzbContent, 'utf8').toString('base64')
  const auth = nzbgetAuth(opts)
  const payload = {
    jsonrpc: '2.0',
    method: 'append',
    params: [
      opts.name || 'shiro.nzb',
      b64,
      opts.category || '',
      0, // priority
      false, // addToTop
      false, // addPaused
      '', // dupeKey
      0, // dupeScore
      'FORCE', // dupeMode
      [] // pp parameters
    ],
    id: 1
  }

  try {
    const { status, body } = await fetchRaw(`${base}/jsonrpc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: auth } : {})
      },
      body: JSON.stringify(payload)
    })
    if (status >= 400) return { ok: false, error: `NZBGet HTTP ${status}` }
    const json = JSON.parse(body)
    if (json?.error) return { ok: false, error: json.error?.message || 'NZBGet error' }
    // The job's number. Anything else (0, a negative number, nothing) is NZBGet not taking it.
    if (!Number.isSafeInteger(json?.result) || json.result <= 0) return { ok: false, error: 'NZBGet rejected NZB' }
    return { ok: true, id: String(json.result) }
  } catch (e) {
    debug('nzbget append failed', e)
    return { ok: false, error: e?.message || String(e) }
  }
}

/**
 * Poll the download client's history for one job until it finishes (nzbClientHistory.js `watchNzbJob`, over the main process's HTTP).
 * @param {Omit<Parameters<typeof watchNzbJobWith>[0], 'request'>} watch
 */
export function watchNzbJob (watch) {
  return watchNzbJobWith({ ...watch, request: fetchRaw })
}

/**
 * Ask the download client once how a job ended (nzbClientHistory.js `nzbJobOutcome`, over the main process's HTTP): its outcome,
 * or null while it runs or when the client does not answer.
 * @param {any} opts the client settings `enqueueNzb` was given @param {string} id the job id it returned
 */
export function nzbJobOutcome (opts, id) {
  return nzbJobOutcomeWith(opts, id, fetchRaw)
}
