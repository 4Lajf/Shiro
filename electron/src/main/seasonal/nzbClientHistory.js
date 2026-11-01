/**
 * How a job handed to SABnzbd / NZBGet ended, read from the client's history, and the watcher that waits for it (pure apart from the
 * injected request: sabnzbd.js hands it the main process's `fetchRaw`). An indexer hears the outcome of its NZB through its download
 * report (newznab.js `reportNzbDownload`), as it does from the built-in downloader.
 */
import Debug from 'debug'

const debug = Debug('ui:seasonal:nzb-client-history')

/** NZBGet's Basic auth header for the configured credentials, or ''. @param {any} opts */
export function nzbgetAuth (opts) {
  return opts.username || opts.password
    ? 'Basic ' + Buffer.from(`${opts.username || ''}:${opts.password || opts.apiKey || ''}`).toString('base64')
    : (opts.apiKey ? 'Basic ' + Buffer.from(`:${opts.apiKey}`).toString('base64') : '')
}

/** Failures that mean the provider could not serve the post (missing or damaged articles), in SABnzbd's `fail_message`. */
const SAB_ARTICLE_FAILURE = /not on your server|cannot be completed|not complete|missing articles|repair failed|not enough repair blocks/i
/** History statuses of a job SABnzbd is still working on. */
const SAB_FINISHED = new Set(['completed', 'failed'])
/** NZBGet history statuses that mean the provider could not serve the post. */
const NZBGET_ARTICLE_FAILURE = new Set(['FAILURE/HEALTH', 'FAILURE/PAR', 'DELETED/HEALTH', 'WARNING/DAMAGED'])

/**
 * How a job handed to SABnzbd ended, in the result shape the indexer report reads (usenetIndexers.js `indexerReportStatus`):
 * `{ ok: true, repaired }` for a completed job (repaired when its Repair stage says so, not on a quick check), `{ ok: false, reason:
 * 'missing_articles' }` for one the provider could not serve, `{ ok: false, reason: 'client_failed' }` for any other failure (unpacking,
 * a password, the disk, a script), which says nothing about the post. null while the job is not in the history or has not finished.
 * @param {any} json `mode=history` answer
 * @param {string} id the job's `nzo_id`
 * @returns {{ ok: boolean, repaired?: boolean, reason?: string } | null}
 */
export function sabnzbdJobOutcome (json, id) {
  const slot = (json?.history?.slots || []).find((/** @type {any} */ row) => String(row?.nzo_id || '') === String(id || ''))
  const status = String(slot?.status || '').toLowerCase()
  if (!slot || !SAB_FINISHED.has(status)) return null
  if (status === 'completed') {
    const repair = (slot.stage_log || []).find((/** @type {any} */ stage) => /^repair$/i.test(String(stage?.name || '')))
    return { ok: true, repaired: (repair?.actions || []).some((/** @type {any} */ action) => /\brepaired\b/i.test(String(action))) }
  }
  return { ok: false, reason: SAB_ARTICLE_FAILURE.test(String(slot.fail_message || '')) ? 'missing_articles' : 'client_failed' }
}

/**
 * How a job appended to NZBGet ended (its `history` answer), in the same shape as `sabnzbdJobOutcome`: a `SUCCESS/*` status completed
 * (repaired when its repair took time), a health or par failure or damage is the provider's, anything else the client's own.
 * @param {any} json JSON-RPC `history` answer
 * @param {string} id the job's NZBID (`append`'s result)
 * @returns {{ ok: boolean, repaired?: boolean, reason?: string } | null}
 */
export function nzbgetJobOutcome (json, id) {
  const row = (json?.result || []).find((/** @type {any} */ item) => String(item?.NZBID ?? item?.ID ?? '') === String(id || ''))
  const status = String(row?.Status || '').toUpperCase()
  if (!row || !status) return null
  if (status.startsWith('SUCCESS/')) return { ok: true, repaired: Number(row.RepairTimeSec) > 0 }
  return { ok: false, reason: NZBGET_ARTICLE_FAILURE.has(status) ? 'missing_articles' : 'client_failed' }
}

/**
 * Ask the download client once how a job ended (`sabnzbdJobOutcome` / `nzbgetJobOutcome`); null while it runs, or on no answer.
 * @param {any} opts the client settings `enqueueNzb` was given
 * @param {string} id the job id `enqueueNzb` returned
 * @param {(url: string, init?: any) => Promise<{ status: number, body: string }>} request the main process's `fetchRaw`
 */
export async function nzbJobOutcome (opts, id, request) {
  const base = String(opts?.url || '').replace(/\/$/, '')
  if (!base || !id) return null
  try {
    if (opts.client === 'nzbget') {
      const auth = nzbgetAuth(opts)
      const { status, body } = await request(`${base}/jsonrpc`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'history', params: [false], id: 1 }) })
      return status < 400 ? nzbgetJobOutcome(JSON.parse(body), id) : null
    }
    const params = new URLSearchParams({ mode: 'history', output: 'json', limit: '200', nzo_ids: String(id), apikey: opts.apiKey || '' })
    const { status, body } = await request(`${base}/api?${params}`)
    return status < 400 ? sabnzbdJobOutcome(JSON.parse(body), id) : null
  } catch (e) {
    debug('history poll failed', e)
    return null
  }
}

/**
 * Poll the download client's history for one job until it finishes, then hand its outcome to `onOutcome` once (an indexer's
 * download report, newznab.js `reportNzbDownload`). Gives up silently after `maxMs`. Returns a function that stops it.
 * @param {{ opts: any, id: string, onOutcome: (outcome: any) => any, request: Function, intervalMs?: number, maxMs?: number,
 *   now?: () => number, setTimer?: (fn: () => void, ms: number) => any, clearTimer?: (handle: any) => void }} watch
 */
export function watchNzbJob ({ opts, id, onOutcome, request, intervalMs = 60_000, maxMs = 48 * 3600_000, now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout }) {
  const until = now() + maxMs
  let stopped = false
  /** @type {any} */
  let handle = null
  const tick = async () => {
    if (stopped) return
    const outcome = await nzbJobOutcome(opts, id, /** @type {any} */ (request))
    if (stopped) return
    if (outcome) {
      stopped = true
      try { await onOutcome(outcome) } catch (e) { debug('job outcome handler failed', e) }
      return
    }
    if (now() >= until) { stopped = true; return }
    handle = setTimer(tick, intervalMs)
    handle?.unref?.()
  }
  handle = setTimer(tick, intervalMs)
  handle?.unref?.()
  return () => { stopped = true; clearTimer(handle) }
}
