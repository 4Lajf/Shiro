/**
 * The stuck-download watchdog's rules (pure).
 *
 * A download AutoGrab started is given up when it receives no bytes for five minutes, so the next release gets a turn. Only
 * bytes settle it: seeder counts are unreliable in both directions (a live probe found a release advertising 19 seeders that
 * transferred nothing in four minutes, and one advertising 1 seeder that downloaded fine), and a connected seeder that sends
 * nothing is no better than none. It holds for a download that never started and for one that started and then stopped.
 */

/**
 * How long a download may receive nothing before it is given up.
 *
 * Deliberately generous. In the same probe, One Piece and Horimiya both produced nothing at 75 s and completed comfortably at
 * 240 s, so anything near that lower bound would abandon swarms that are merely slow. The cost of waiting is a background
 * download starting late; the cost of being wrong is dropping a working release.
 */
export const DEAD_SWARM_MS = 300_000

/** Give up on an episode after this many stuck picks rather than cycling forever. */
export const MAX_DEAD_RETRIES = 3

/**
 * When each download last received bytes, as seen while the app runs (statusBridge.js notes every staged torrent on each
 * update). A torrent seen for the first time starts its clock then, so a download restored at app start gets its five minutes
 * again. One the engine holds back (queued behind higher-priority downloads) keeps restarting its clock: it is waiting, not stuck.
 */
export function createStallClock () {
  /** @type {Map<string, { progress: number, since: number }>} */
  const seen = new Map()
  return {
    /**
     * Note a torrent's state now. Bytes arrived when its progress changed or its download speed is above zero (a slow swarm can
     * take longer than five minutes to finish one piece).
     * @param {string} hash @param {{ progress?: number, downloadSpeed?: number }} torrent @param {number} now
     * @param {{ held?: boolean }} [o] `held`: the engine is not downloading it right now
     */
    note (hash, torrent, now, { held = false } = {}) {
      const progress = Number(torrent?.progress) || 0
      const prev = seen.get(hash)
      if (!prev || held || progress !== prev.progress || (Number(torrent?.downloadSpeed) || 0) > 0) seen.set(hash, { progress, since: now })
    },
    /** Since when the torrent has received nothing, or null when it was never noted. @param {string} hash */
    idleSince: (hash) => seen.get(hash)?.since ?? null,
    /** Forget every torrent not in `hashes` (removed, finished, paused). @param {Set<string>} hashes */
    keepOnly (hashes) { for (const hash of seen.keys()) if (!hashes.has(hash)) seen.delete(hash) },
    clear () { seen.clear() }
  }
}

/**
 * Whether a download should be given up for the next release: it is queued or downloading, not paused by the viewer, and has
 * received nothing for `deadAfterMs`. The wait counts from the later of the last bytes (`idleSince`) and the episode's own last
 * change (`updatedAt`: a retry of the same release gets a full wait again).
 *
 * @param {{ status?: string, reason?: string | null, updatedAt?: number, deadRetries?: number } | null | undefined} ev the episode's record
 * @param {{ now?: number, idleSince?: number | null, deadAfterMs?: number, maxRetries?: number }} [opts] `idleSince`: `createStallClock().idleSince(hash)`
 * @returns {{ dead: boolean, exhausted: boolean }} `exhausted`: this was the last try the episode gets
 */
export function deadSwarmVerdict (ev, opts = {}) {
  const no = { dead: false, exhausted: false }
  if (!ev || (ev.status !== 'queued' && ev.status !== 'downloading') || ev.reason === 'paused') return no
  const idleSince = Number(opts.idleSince) || 0
  if (!idleSince) return no

  const now = Number(opts.now) || Date.now()
  const since = Math.max(idleSince, Number(ev.updatedAt) || 0)
  if (now - since < (opts.deadAfterMs ?? DEAD_SWARM_MS)) return no

  const retries = Number(ev.deadRetries) || 0
  return { dead: true, exhausted: retries + 1 >= (opts.maxRetries ?? MAX_DEAD_RETRIES) }
}

/**
 * Whether this ledger row is an episode whose stuck-download tries are used up.
 *
 * `deadSwarmVerdict` marks the last allowed stuck pick `skipped`. A row this answers true for is held: no
 * unattended sweep searches it again, and it waits on the pending-decisions banner for the
 * user. An explicit retry dismisses the row, which clears the count.
 *
 * @param {{ status?: string, reason?: string, deadRetries?: number } | null | undefined} ev
 * @param {{ maxRetries?: number }} [opts]
 */
export function deadRetriesExhausted (ev, opts = {}) {
  if (ev?.status !== 'skipped' || ev?.reason !== 'dead_swarm') return false
  return (Number(ev.deadRetries) || 0) >= (opts.maxRetries ?? MAX_DEAD_RETRIES)
}
