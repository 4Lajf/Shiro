/**
 * Telling the release server that a release's link answered with another file (owner 2026-11-11: "but if that s the caes user or
 * we wont ever know that the fingerprint doesnt match"; the server counts these since its round 8: `POST
 * /releases/{btih}/link-mismatch { answeredBtih, linkHost }`, each release counted once there).
 *
 * One request per mismatching click, and at most one per release per day from this install: the time of the last one is kept
 * and a second click on the same row inside a day sends nothing. It is sent once and never retried: a server that is down is
 * not asked again. What is sent: the release's fingerprint (in the address), the fingerprint the link answered with, the link's
 * host name. Nothing about the viewer, the show, the episode or the link's path.
 *
 * Pure: the sending, the storage and the clock are given. Selftest: scripts/link-mismatch-report-selftest.mjs.
 */
import { mismatchReport } from './linkMismatch.js'

export const ONCE_PER_MS = 24 * 60 * 60 * 1000
/** Releases whose last report time is kept: the most recent. */
export const KEEP = 200

const HEX40 = /^[a-f0-9]{40}$/
const HOST = /^[a-z0-9.-]{1,80}$/

/**
 * The request for a mismatch, or null when it cannot be worded as the server reads it.
 * @param {import('./linkMismatch.js').LinkMismatch | null | undefined} m
 * @returns {{ btih: string, body: { answeredBtih: string | null, linkHost: string | null } } | null}
 */
export function reportRequest (m) {
  if (!m) return null
  const said = mismatchReport(m)
  const btih = String(said.btih || '').toLowerCase()
  if (!HEX40.test(btih)) return null
  const answered = said.answeredBtih == null ? null : String(said.answeredBtih).toLowerCase()
  const host = String(said.linkHost || '').toLowerCase()
  return { btih, body: { answeredBtih: answered !== null && HEX40.test(answered) ? answered : null, linkHost: HOST.test(host) ? host : null } }
}

/**
 * @param {{
 *   post: (btih: string, body: { answeredBtih: string | null, linkHost: string | null }) => Promise<unknown> | unknown,
 *   load: () => Record<string, number> | null | undefined,
 *   save: (sent: Record<string, number>) => void,
 *   now?: () => number
 * }} deps `post`: sends once, may fail; `load`/`save`: when each release was last reported
 */
export function createMismatchReporter ({ post, load, save, now = Date.now }) {
  return {
    /**
     * @param {import('./linkMismatch.js').LinkMismatch | null | undefined} m
     * @returns {boolean} whether a request was sent
     */
    report (m) {
      const request = reportRequest(m)
      if (!request) return false
      const at = now()
      const kept = load()
      const sent = kept && typeof kept === 'object' ? { ...kept } : {}
      if (Number.isFinite(sent[request.btih]) && at - sent[request.btih] < ONCE_PER_MS && at >= sent[request.btih]) return false
      // Kept before it is sent: a request that fails is not sent again today.
      sent[request.btih] = at
      const recent = Object.entries(sent).filter(([, t]) => Number.isFinite(t) && at - t < ONCE_PER_MS && at >= t).sort((a, b) => b[1] - a[1]).slice(0, KEEP)
      save(Object.fromEntries(recent))
      try {
        const going = post(request.btih, request.body)
        if (going && typeof (/** @type {any} */ (going)).catch === 'function') (/** @type {any} */ (going)).catch(() => {})
      } catch {}
      return true
    }
  }
}
