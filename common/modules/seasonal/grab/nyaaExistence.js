/**
 * Deletion safety for nyaa-identity releases (fail closed).
 *
 * Neither NyaaCacheV2 nor Anime Tosho NEW marks a torrent nyaa deleted, and nyaa deletes
 * torrents for a reason (deleted uploads can be malware). So before AutoGrab delivers a
 * release whose identity is a nyaa / sukebei torrent, it asks nyaa.si itself, once:
 *
 *   200          → exists   → delivery proceeds
 *   404 / 410    → deleted  → this candidate is refused (`deleted_on_nyaa`), the walk moves on
 *   anything else → unknown → transient: nothing is delivered this poll (`existence_unconfirmed`)
 *
 * An unknown answer never opens the oversized size tier: it says nothing about whether the
 * in-band release can work, only that it could not be confirmed right now.
 *
 * Pure apart from the injected `request`; the Electron client routes it through main-process
 * IPC, the benchmark through its post-cascade verification fetch. Both keep this receipt.
 */
import { nyaaIdentity } from './nyaaCache.js'

export const NYAA_EXISTENCE_VERSION = 'nyaa-existence-v1'
export const NYAA_EXISTENCE_TIMEOUT_MS = 10_000
export const NYAA_EXISTENCE_RECEIPT_KEYS = Object.freeze(['version', 'domain', 'nyaaId', 'url', 'status', 'verdict', 'error', 'checkedAt'])

/**
 * @param {unknown} status
 * @returns {'exists' | 'deleted' | 'unknown'}
 */
export function nyaaExistenceVerdict (status) {
  const code = Number(status)
  if (code === 200) return 'exists'
  if (code === 404 || code === 410) return 'deleted'
  return 'unknown'
}

/** Attempt reason of a candidate nyaa answered 404/410 for: refused, the walk moves on. */
export const NYAA_DELETED_REASON = 'deleted_on_nyaa'
/** Walk reason when nyaa could not confirm a candidate: transient, the next poll retries. */
export const NYAA_EXISTENCE_UNCONFIRMED_REASON = 'existence_unconfirmed'

/**
 * Whether the deletion check applies to this row at all: it names a nyaa / sukebei torrent.
 * @param {any} item
 */
export function nyaaExistenceApplies (item) {
  return nyaaIdentity(item) != null
}

/**
 * What one existence receipt means for the delivery walk. `null` lets the attempt proceed
 * (no nyaa identity, or nyaa confirmed the torrent); otherwise the attempt's decision and
 * reason. Shared by `selectVerifiedRelease` and the benchmark report's replay of it.
 *
 * @param {{ verdict?: string } | null | undefined} receipt
 * @returns {{ decision: 'rejected' | 'unproven', reason: string } | null}
 */
export function nyaaExistenceAttemptOutcome (receipt) {
  if (receipt == null || receipt.verdict === 'exists') return null
  if (receipt.verdict === 'deleted') return { decision: 'rejected', reason: NYAA_DELETED_REASON }
  return { decision: 'unproven', reason: NYAA_EXISTENCE_UNCONFIRMED_REASON }
}

/**
 * One checker per AutoGrab run: identical view URLs share one request.
 *
 * `request(url)` resolves to `{ status }` (an HTTP answer of any status) or rejects / resolves
 * `{ error }` when no answer arrived. Rows without a nyaa identity resolve to `null` — the
 * gate does not apply to them.
 *
 * @param {{ request: (url: string) => Promise<{ status?: number, error?: string } | null | undefined>, now?: () => number }} opts
 */
export function createNyaaExistenceChecker ({ request, now = Date.now }) {
  if (typeof request !== 'function') throw new TypeError('request is required')
  /** @type {Map<string, Promise<any>>} */
  const cache = new Map()
  return function confirmNyaaExists (item) {
    const identity = nyaaIdentity(item)
    if (!identity) return Promise.resolve(null)
    const hit = cache.get(identity.viewUrl)
    if (hit) return hit
    const pending = (async () => {
      let status = null
      let error = null
      try {
        const answer = await request(identity.viewUrl)
        const code = Number(answer?.status)
        if (Number.isSafeInteger(code) && code >= 100 && code <= 599) status = code
        else error = String(answer?.error || 'no_http_status').slice(0, 200)
      } catch (caught) {
        error = String(caught?.message || caught || 'request_failed').replace(/\s+/g, ' ').slice(0, 200)
      }
      return {
        version: NYAA_EXISTENCE_VERSION,
        domain: identity.domain,
        nyaaId: identity.id,
        url: identity.viewUrl,
        status,
        verdict: nyaaExistenceVerdict(status),
        error,
        checkedAt: new Date(now()).toISOString()
      }
    })()
    cache.set(identity.viewUrl, pending)
    return pending
  }
}

/**
 * Independent replay of one recorded existence receipt against the candidate it gated.
 * A receipt must be present exactly when the candidate has a nyaa identity, name that
 * torrent's canonical view URL, and carry the verdict its own status implies.
 *
 * @param {any} receipt
 * @param {any} candidate
 * @returns {string[]}
 */
export function nyaaExistenceReceiptIssues (receipt, candidate) {
  const identity = nyaaIdentity(candidate)
  if (!identity) return receipt == null ? [] : ['nyaa_existence_receipt_unexpected']
  if (receipt == null) return ['nyaa_existence_receipt_missing']
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return ['nyaa_existence_receipt_invalid']
  const keys = Object.keys(receipt)
  if (keys.length !== NYAA_EXISTENCE_RECEIPT_KEYS.length || keys.some((key) => !NYAA_EXISTENCE_RECEIPT_KEYS.includes(key))) {
    return ['nyaa_existence_receipt_invalid']
  }
  const statusOk = receipt.status === null || (Number.isSafeInteger(receipt.status) && receipt.status >= 100 && receipt.status <= 599)
  const errorOk = receipt.status === null ? typeof receipt.error === 'string' && receipt.error.length > 0 : receipt.error === null
  if (receipt.version !== NYAA_EXISTENCE_VERSION || !statusOk || !errorOk ||
      typeof receipt.checkedAt !== 'string' || !Number.isFinite(Date.parse(receipt.checkedAt))) {
    return ['nyaa_existence_receipt_invalid']
  }
  if (receipt.domain !== identity.domain || receipt.nyaaId !== identity.id || receipt.url !== identity.viewUrl) {
    return ['nyaa_existence_receipt_identity_mismatch']
  }
  if (receipt.verdict !== nyaaExistenceVerdict(receipt.status)) return ['nyaa_existence_receipt_verdict_mismatch']
  return []
}
