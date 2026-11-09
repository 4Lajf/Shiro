/**
 * For a site that sometimes can't be reached at all (Jikan, 2026-11-09 from this PC: every connection ran out after about 21 s). Until a
 * request has come back, one goes at a time and the others wait for it. After a request that never got an answer, every request fails
 * at once for `holdMs`, so a viewer's lists use the other source straight away and don't each wait 21 s.
 * @param {{ holdMs: number, now?: () => number }} o
 * @returns {<T>(request: () => Promise<T>) => Promise<T>} throws `{ held: true }` errors while on hold
 */
export function connectionHold ({ holdMs, now = Date.now }) {
  let heldUntil = 0
  let answered = false
  /** @type {Promise<void> | null} */
  let first = null

  return async function through (request) {
    if (first) {
      await first
      return through(request)
    }
    if (now() < heldUntil) throw Object.assign(new Error('site unreachable, not asking again yet'), { held: true })
    if (answered) {
      try {
        return await request()
      } catch (error) {
        hold(error)
        throw error
      }
    }
    let done
    first = new Promise((resolve) => { done = resolve })
    try {
      const result = await request()
      answered = true
      return result
    } catch (error) {
      hold(error)
      throw error
    } finally {
      first = null
      done()
    }
  }

  function hold (error) {
    // The app going offline is its own state; the site may be fine.
    if (error?.name === 'AbortedOffline') return
    heldUntil = now() + holdMs
    answered = false
  }
}
