/**
 * One shared recovery of the viewer's list, with a growing pause after a failed one.
 *
 * providers/helper.js `userLists` asks the list site again when the stored list holds no data. Every caller did that for itself
 * (the nine Home rows, the Library, the Seasonal home, the waiting-for-a-release list, AutoGrab's checks), each with three requests
 * five seconds apart, none sharing another's (the forced fetch skips the client's in-flight share), and a failed answer was not kept,
 * so the next call started over. Counted 2026-11-11 with AniList answering the list with nothing: 95, 103 and 217 list requests in
 * one to four minutes, and Home's list rows on placeholders for about four minutes behind them.
 *
 * Here: callers that arrive while a recovery runs get that one's answer; after a failed recovery the failed answer is handed out
 * at once, with no request, until the pause has passed (30 s, then 1, 2, 5 and 15 minutes; the list's own 15-minute refresh and the
 * back-online refresh go on as before); a good answer clears it.
 *
 * Pure: the caller gives the fetch and says what a good answer is. Selftest: scripts/list-recovery-selftest.mjs.
 */

/** Pauses after the 1st, 2nd, ... failed recovery in a row. */
export const RECOVERY_PAUSES_MS = [30_000, 60_000, 120_000, 300_000, 900_000]

/**
 * @param {{ fetchFresh: () => Promise<any>, hasData: (res: any) => boolean, now?: () => number, pauses?: number[] }} o
 * @returns {{ recover: (opts?: { force?: boolean }) => Promise<any>, reset: () => void, state: () => { failures: number, running: boolean, waitMs: number } }}
 */
export function createListRecovery ({ fetchFresh, hasData, now = Date.now, pauses = RECOVERY_PAUSES_MS }) {
  /** @type {Promise<any> | null} */
  let running = null
  /** The last failed recovery: its answer, or the error it threw. @type {{ answer?: any, error?: any } | null} */
  let failed = null
  let failedAt = 0
  let failures = 0
  const pause = () => (failures ? pauses[Math.min(failures, pauses.length) - 1] : 0)
  const waitMs = () => (failed ? Math.max(0, failedAt + pause() - now()) : 0)
  const again = () => (failed && 'error' in failed ? Promise.reject(failed.error) : Promise.resolve(failed?.answer))
  return {
    recover ({ force = false } = {}) {
      if (running) return running
      if (!force && failed && waitMs() > 0) return again()
      running = Promise.resolve().then(fetchFresh).then((answer) => {
        if (hasData(answer)) {
          failed = null
          failures = 0
        } else {
          failed = { answer }
          failures++
          failedAt = now()
        }
        return answer
      }, (error) => {
        failed = { error }
        failures++
        failedAt = now()
        throw error
      }).finally(() => { running = null })
      return running
    },
    /** A good list arrived another way (the client's own refresh): the next failure starts from the first pause. */
    reset () {
      failed = null
      failures = 0
    },
    state: () => ({ failures, running: !!running, waitMs: waitMs() })
  }
}
