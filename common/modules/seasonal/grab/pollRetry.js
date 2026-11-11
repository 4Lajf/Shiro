/**
 * When AutoGrab's next check comes after one that failed.
 *
 * The first check comes 10 s after start, and the viewer's list is often not loaded by then: reading it throws, the check fails
 * with nothing on screen, and the next one used to wait the whole interval (5 min), so an episode released while the app was
 * closed waited that long too (AutoGrab leftovers, 2026-11-10). After a failed check the next one now comes after RETRY_SEC, up to
 * RETRY_MAX times in a row; then the usual interval again. A check that did not fail (also one that found nothing) resets it.
 */
export const RETRY_SEC = 30
export const RETRY_MAX = 10

/**
 * @param {{ ok?: boolean, error?: string } | null | undefined} result what the check gave back
 * @param {number} failedInARow failed checks right before this one
 * @returns {{ failedInARow: number, afterSec: number | null }} afterSec null = the usual interval
 */
export function afterCheck (result, failedInARow) {
  const failed = !!result?.error
  const n = failed ? failedInARow + 1 : 0
  return { failedInARow: n, afterSec: failed && n <= RETRY_MAX ? RETRY_SEC : null }
}
