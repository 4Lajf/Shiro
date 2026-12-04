/**
 * How long a failed AniList request waits before it is asked again, and whether every other AniList request waits with it.
 *
 * Only AniList's own "too many requests" (429) holds every request: that is AniList asking the app to stop, for the time its
 * retry-after header names. A request that got no answer at all (a dropped connection, one that ran out on a busy PC) waits on its
 * own, a little longer each try. Before this, any failure without a status text held every AniList request for 61 s, and over
 * HTTP/2 the status text is always empty: one request that stalled left Home's pictures and rows empty for a minute
 * (coordinator 2026-11-10, smoke on a busy PC with no refusal seen).
 * @param {{ status?: number, headers?: { get?: (name: string) => string | null } } | Error | undefined} error what the request failed with
 * @param {number} retryCount tries already made
 * @returns {{ ms: number, holdAll: boolean } | null} null: do not try again
 */
export function retryWait (error, retryCount = 0) {
  if (retryCount >= 3) return null
  const status = /** @type {any} */ (error)?.status
  if (status === 429) {
    const after = Number(/** @type {any} */ (error)?.headers?.get?.('retry-after'))
    const secs = Number.isFinite(after) && after > 0 ? Math.min(after, 300) : 60
    return { ms: (secs + 1) * 1_000, holdAll: true }
  }
  if (status >= 500 && status <= 504) return { ms: 1_000 * (retryCount + 1), holdAll: false }
  return { ms: 2_000 * (retryCount + 1), holdAll: false }
}
