/**
 * Retry with backoff for one nyaa.si / sukebei.nyaa.si search, and the AutoGrab reason for a
 * search that still failed.
 *
 * nyaa.si is the only source that answers a nyaa search: there is no mirror fallback. A
 * search that times out, errors, or answers 429/5xx is retried with exponential backoff and
 * jitter (1 s, 2 s, 4 s), never sooner than a `Retry-After` the server sent, within a bounded
 * number of attempts and within the caller's `deadlineAt`. When it still fails, the error is
 * thrown, and AutoGrab picks nothing for that show this poll (`NYAA_UNAVAILABLE_REASON`): the
 * next poll asks again.
 *
 * Pure: no Electron, no network. `electron/src/main/seasonal/nyaa.js` runs its requests
 * through `nyaaSearchWithRetry`; the clock, sleep and randomness are injectable for tests.
 */

/**
 * Grab-event reason (and cascade `reason`) for a show whose nyaa search failed after its
 * retries. Nothing is picked; the show waits for the next poll.
 */
export const NYAA_UNAVAILABLE_REASON = 'nyaa_unavailable'

/**
 * Whether a cascade result saw a nyaa search fail after its retries: `NYAA_UNAVAILABLE_REASON`
 * from the AutoGrab path, or `nyaaFailures` on the listing path (`modal`, which a thorough grab
 * also takes). AutoGrab then picks nothing for the show this poll.
 * @param {any} cascade
 */
export function cascadeNyaaUnavailable (cascade) {
  return cascade?.reason === NYAA_UNAVAILABLE_REASON || (Array.isArray(cascade?.nyaaFailures) && cascade.nyaaFailures.length > 0)
}

export const NYAA_RETRY_POLICY = Object.freeze({
  /** First try plus three retries. */
  maxAttempts: 4,
  /** Backoff before retry n (1-based): baseDelayMs * 2^(n-1), capped at maxDelayMs. */
  baseDelayMs: 1000,
  maxDelayMs: 4000,
  /** Each backoff is scaled by a random factor in [1 - jitter, 1 + jitter]. */
  jitterRatio: 0.25,
  /**
   * A `Retry-After` longer than this ends the search instead of waiting: nyaa is asking
   * for a pause no single AutoGrab attempt should sit through, and the next poll retries.
   */
  maxRetryAfterMs: 30_000,
  /**
   * Per-attempt timeout of an RSS search. nyaa.si's RSS answers in ~0.9-4 s (p95); a hung
   * request past 6 s is retried rather than waited on, so a 15 s host budget still has room
   * for another attempt.
   */
  attemptTimeoutMs: 6000,
  /** A retry is not started with less than this left before `deadlineAt`. */
  minAttemptMs: 1000,
  /** Bound on the whole search (attempts and waits) when the caller gives no deadline. */
  defaultBudgetMs: 30_000
})

/** The seeder-sorted HTML listing is a rendered page (measured 4.6-7.2 s), not a feed. */
export const NYAA_HTML_RETRY_POLICY = Object.freeze({ ...NYAA_RETRY_POLICY, attemptTimeoutMs: 12_000 })

/**
 * Milliseconds a `Retry-After` header asks for, or null when absent or unreadable.
 * Accepts delta-seconds or an HTTP date.
 * @param {unknown} value
 * @param {number} [nowMs]
 * @returns {number | null}
 */
export function parseRetryAfterMs (value, nowMs = Date.now()) {
  const text = String(Array.isArray(value) ? value[0] : (value ?? '')).trim()
  if (!text) return null
  if (/^\d+$/.test(text)) return Number(text) * 1000
  const at = Date.parse(text)
  if (!Number.isFinite(at)) return null
  return Math.max(0, at - nowMs)
}

/**
 * Whether a failed attempt may be retried: a timeout, a network error, an unreadable body,
 * HTTP 429 or 5xx. Any other HTTP status (400 for an over-long URL, 404) is an answer, and the
 * caller's own deadline running out ends the search.
 * @param {any} error
 */
export function nyaaSearchRetryable (error) {
  const code = String(error?.code || '')
  if (code === 'HOST_DEADLINE_ABORTED' || code === 'CASCADE_DEADLINE_ABORTED') return false
  const status = Number(error?.status)
  if (Number.isInteger(status) && status > 0) return status === 429 || status >= 500
  return true
}

/**
 * Backoff before retry `retry` (1-based), with jitter.
 * @param {number} retry
 * @param {{ baseDelayMs: number, maxDelayMs: number, jitterRatio: number }} policy
 * @param {() => number} random
 */
export function nyaaRetryBackoffMs (retry, policy = NYAA_RETRY_POLICY, random = Math.random) {
  const base = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** Math.max(0, retry - 1))
  const factor = 1 - policy.jitterRatio + 2 * policy.jitterRatio * Math.min(1, Math.max(0, Number(random()) || 0))
  return Math.round(base * factor)
}

/**
 * Whether an attempt failed by running out of its own timeout.
 * @param {any} error
 */
export function nyaaAttemptTimedOut (error) {
  return error?.code === 'NYAA_TIMEOUT' || error?.timeout === true || /^timeout\b/i.test(String(error?.message || ''))
}

const defaultSleep =ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * One nyaa search with retries.
 *
 * - `attempt(timeoutMs)` performs one request with that timeout and resolves to parsed rows.
 *   Its rows (an empty list included) are the answer. It rejects with an error carrying
 *   `status` (HTTP) and `retryAfterMs` (a `Retry-After` it read) when it can.
 * - A retryable failure (`nyaaSearchRetryable`) waits `nyaaRetryBackoffMs`, or the
 *   `Retry-After`, whichever is longer, and tries again, up to `policy.maxAttempts`.
 * - No attempt starts past `deadlineAt` (or the default budget without one), and no retry
 *   starts with less than `policy.minAttemptMs` left after its wait. Each attempt's timeout is
 *   capped by what is left.
 * - When it gives up, the last error is thrown with `attempts` and `gaveUp` ('exhausted' |
 *   'deadline' | 'retry_after' | 'not_retryable') set on it.
 * - An attempt whose timeout `deadlineAt` cut short, and that timed out on that cut, did not
 *   see nyaa fail: the caller's budget ran out. When every failed attempt was such a cut, the
 *   search ends as `host_deadline_aborted` (code `HOST_DEADLINE_ABORTED`), like a search sent
 *   past the deadline, so the cascade tells its own truncated ladder from a failing nyaa.
 *
 * @template T
 * @param {{
 *   attempt: (timeoutMs: number, attemptNumber: number) => Promise<T[]>,
 *   deadlineAt?: number,
 *   policy?: typeof NYAA_RETRY_POLICY,
 *   now?: () => number,
 *   sleep?: (ms: number) => Promise<void>,
 *   random?: () => number,
 *   onRetry?: (info: { attempt: number, delayMs: number, error: any }) => void
 * }} opts
 * @returns {Promise<{ items: T[], attempts: number }>}
 */
export async function nyaaSearchWithRetry ({ attempt, deadlineAt, policy = NYAA_RETRY_POLICY, now = Date.now, sleep = defaultSleep, random = Math.random, onRetry }) {
  const started = now()
  const hasDeadline = typeof deadlineAt === 'number' && Number.isFinite(deadlineAt)
  const until = hasDeadline ? deadlineAt : started + policy.defaultBudgetMs
  // Nothing starts once the caller's deadline has passed: its answer could not be used.
  if (started >= until) {
    throw Object.assign(new Error('host_deadline_aborted'), { code: 'HOST_DEADLINE_ABORTED', attempts: 0, gaveUp: 'deadline' })
  }
  // Whether nyaa itself failed at least once, as opposed to the caller's budget only cutting
  // attempts short.
  let nyaaFailed = false
  for (let n = 1; ; n++) {
    const timeoutMs = Math.max(1, Math.min(policy.attemptTimeoutMs, until - now()))
    const cut = timeoutMs < policy.attemptTimeoutMs
    try {
      return { items: await attempt(timeoutMs, n), attempts: n }
    } catch (error) {
      if (!(cut && nyaaAttemptTimedOut(error))) nyaaFailed = true
      /** @param {string} gaveUp */
      const giveUp = (gaveUp) => {
        if (!nyaaFailed) {
          return Object.assign(new Error('host_deadline_aborted'), { code: 'HOST_DEADLINE_ABORTED', attempts: n, gaveUp: 'deadline', cause: error })
        }
        const failure = error instanceof Error ? error : new Error(String(error))
        if (failure.attempts == null) failure.attempts = n
        failure.gaveUp = gaveUp
        return failure
      }
      if (!nyaaSearchRetryable(error)) throw giveUp('not_retryable')
      if (n >= policy.maxAttempts) throw giveUp('exhausted')
      const retryAfterMs = Number.isFinite(error?.retryAfterMs) ? Math.max(0, error.retryAfterMs) : null
      if (retryAfterMs != null && retryAfterMs > policy.maxRetryAfterMs) throw giveUp('retry_after')
      const delayMs = Math.max(nyaaRetryBackoffMs(n, policy, random), retryAfterMs ?? 0)
      if (now() + delayMs + policy.minAttemptMs > until) throw giveUp(retryAfterMs != null && retryAfterMs >= delayMs ? 'retry_after' : 'deadline')
      onRetry?.({ attempt: n, delayMs, error })
      await sleep(delayMs)
    }
  }
}
