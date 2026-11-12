// What AutoGrab's tracker remembers of the questions it put to the engine: "is this downloaded episode's file on disk as its
// release says?" (client/lib/diskProof.js). One question per download and episode while the app runs; the tracker leaves the
// episode's record alone while one is open (statusBridge.js).

/** An unanswered question counts as "no" after this long: reading a large file takes a while, a silent engine is not waited for all day. */
export const DISK_PROOF_WAIT_MS = 30 * 60_000
/** A "yes" whose proof is not there (any more) is asked again no sooner than this. */
export const DISK_PROOF_AGAIN_MS = 60_000
/** After this many "yes" answers that left no proof, the answer is taken as "no": something else decides that file (the viewer's own choice for it). */
export const DISK_PROOF_MAX_YES = 3

/** @param {{ anilistId: number | string, episode: number | string }} ev @param {string} hash */
export const diskProofKey = (ev, hash) => `${String(hash || '').toLowerCase()}:${Number(ev?.anilistId)}:${Number(ev?.episode)}`

export function createDiskProofAsks () {
  /** @type {Map<string, { askedAt: number, proven: boolean | null, yes: number }>} */
  const asks = new Map()
  return {
    /**
     * What to do about an episode whose download is held and whose proof is missing.
     * @param {string} key `diskProofKey` @param {number} now
     * @returns {'ask' | 'wait' | 'no'} ask the engine; leave the record alone; the file is not confirmed
     */
    next (key, now) {
      const ask = asks.get(key)
      if (!ask) return 'ask'
      if (ask.proven == null) return now - ask.askedAt < DISK_PROOF_WAIT_MS ? 'wait' : 'no'
      if (ask.proven === false || ask.yes >= DISK_PROOF_MAX_YES) return 'no'
      return now - ask.askedAt < DISK_PROOF_AGAIN_MS ? 'wait' : 'ask'
    },
    /** @param {string} key @param {number} now */
    asked (key, now) {
      asks.set(key, { askedAt: now, proven: null, yes: asks.get(key)?.yes || 0 })
    },
    /** @param {string} key @param {boolean} proven @returns {boolean} whether that question was open */
    answered (key, proven) {
      const ask = asks.get(key)
      if (!ask || ask.proven != null) return false
      ask.proven = !!proven
      if (proven) ask.yes++
      return true
    }
  }
}
