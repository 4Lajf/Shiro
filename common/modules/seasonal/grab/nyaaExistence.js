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
 * A benchmark receipt is also bound to the strict run that made it: the request went through
 * the transport's explicit post-cascade GET boundary of that run (`cascadeRunId`, transport
 * version). The app's receipt is the unbound subset.
 */
export const NYAA_EXISTENCE_STRICT_BINDING = 'strict_transport_explicit_get_only'
export const NYAA_EXISTENCE_BOUND_RECEIPT_KEYS = Object.freeze([...NYAA_EXISTENCE_RECEIPT_KEYS, 'binding', 'strictTransportVersion', 'cascadeRunId'])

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
 * The nyaa listing an Anime Tosho / TsukiHime NZB was posted from. Those NZBs are Usenet
 * posts of that torrent's files, so a torrent nyaa deleted is the same payload as an NZB.
 * The NZB is not the torrent (`nyaaIdentity` stays null for it: no hash, no metadata URL), so
 * the listing rides on `sourceNyaaUrl`, read only by the deletion check.
 *
 * @param {any} item
 * @returns {{ domain: 'nyaa.si' | 'sukebei.nyaa.si', id: number, viewUrl: string } | null}
 */
export function nzbSourceNyaaIdentity (item) {
  if (!item || item.kind !== 'nzb' || !item.sourceNyaaUrl) return null
  return nyaaIdentity({ nyaaUrl: item.sourceNyaaUrl })
}

/**
 * The listing the deletion check asks nyaa about: the torrent itself, or an NZB's source.
 * @param {any} item
 */
export function nyaaExistenceIdentity (item) {
  return nyaaIdentity(item) || nzbSourceNyaaIdentity(item)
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
 * gate does not apply to them. An NZB is checked against the listing it was posted from
 * (`nzbSourceNyaaIdentity`).
 *
 * `binding` (benchmark only) stamps every receipt with the strict run it belongs to.
 *
 * @param {{
 *   request: (url: string) => Promise<{ status?: number, error?: string } | null | undefined>,
 *   now?: () => number,
 *   binding?: { strictTransportVersion: string, cascadeRunId: string } | null
 * }} opts
 */
export function createNyaaExistenceChecker ({ request, now = Date.now, binding = null }) {
  if (typeof request !== 'function') throw new TypeError('request is required')
  /** @type {Map<string, Promise<any>>} */
  const cache = new Map()
  return function confirmNyaaExists (item) {
    const identity = nyaaExistenceIdentity(item)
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
        checkedAt: new Date(now()).toISOString(),
        ...(binding
          ? {
              binding: NYAA_EXISTENCE_STRICT_BINDING,
              strictTransportVersion: String(binding.strictTransportVersion || ''),
              cascadeRunId: String(binding.cascadeRunId || '')
            }
          : {})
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
 * With `expected` (the benchmark report), the receipt must also be bound to that strict run:
 * the transport version and cascade run id it was recorded under, and checked no earlier than
 * the run's search ended (`notBefore`, the transport's `endedAt`) and not in the future. A
 * receipt copied from another run or day, or a hand-written `{ status: 200 }`, fails.
 *
 * @param {any} receipt
 * @param {any} candidate
 * @param {{ strictTransportVersion?: unknown, cascadeRunId?: unknown, notBefore?: unknown, nowMs?: number } | null} [expected]
 * @returns {string[]}
 */
export function nyaaExistenceReceiptIssues (receipt, candidate, expected = null) {
  const identity = nyaaIdentity(candidate)
  if (!identity) return receipt == null ? [] : ['nyaa_existence_receipt_unexpected']
  if (receipt == null) return ['nyaa_existence_receipt_missing']
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return ['nyaa_existence_receipt_invalid']
  const keys = Object.keys(receipt)
  const shape = expected ? NYAA_EXISTENCE_BOUND_RECEIPT_KEYS : NYAA_EXISTENCE_RECEIPT_KEYS
  if (keys.length !== shape.length || keys.some((key) => !shape.includes(key))) {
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
  if (expected) {
    const checkedAt = Date.parse(receipt.checkedAt)
    const notBefore = Date.parse(String(expected.notBefore || ''))
    if (receipt.binding !== NYAA_EXISTENCE_STRICT_BINDING ||
        !String(expected.strictTransportVersion || '') || receipt.strictTransportVersion !== expected.strictTransportVersion ||
        !String(expected.cascadeRunId || '') || receipt.cascadeRunId !== expected.cascadeRunId ||
        !Number.isFinite(notBefore) || checkedAt < notBefore || checkedAt > (expected.nowMs ?? Date.now())) {
      return ['nyaa_existence_receipt_binding_invalid']
    }
  }
  return []
}
