/**
 * Target-aware Syncplay echo/loop guard for Shiru's HTML5 <video> player.
 * Prevents slow remote seeks (including torrent streaming seeks), audio-track micro-seeks,
 * and seekbar scrubbing from echoing back to the Syncplay server as user-initiated seeks or pauses.
 */

export const REMOTE_SEEK_WINDOW_MS = 45_000
export const REMOTE_SEEK_TOLERANCE_SEC = 1.5
export const MIN_REMOTE_SEEK_DELTA_SEC = 0.5

export function createSyncGuard ({ now = () => Date.now() } = {}) {
  /** @type {{ time: number, expiresAt: number } | null} */
  let pendingSeek = null
  /** @type {{ paused: boolean, expiresAt: number } | null} */
  let pendingPaused = null
  let suppressUntil = 0
  let scrubbing = false

  function expire () {
    const t = now()
    if (pendingSeek && t > pendingSeek.expiresAt) pendingSeek = null
    if (pendingPaused && t > pendingPaused.expiresAt) pendingPaused = null
  }

  return {
    /**
     * Decide whether an incoming remote timestamp should seek the local `<video>`.
     * Always enforces a minimum gap (`0.5s`) so tiny differences never bounce between clients.
     * @param {number} currentTime
     * @param {number} targetTime
     */
    shouldSeek (currentTime, targetTime) {
      const cur = Number(currentTime) || 0
      const target = Math.max(0, Number(targetTime) || 0)
      return Math.abs(target - cur) > MIN_REMOTE_SEEK_DELTA_SEC
    },

    /**
     * Whether a programmatic seek, scrub, or local suppression window is currently active.
     * Prevents stale `timeupdate` ticks from overwriting the room's clock mid-seek.
     */
    isBusy () {
      expire()
      return scrubbing || pendingSeek != null || now() < suppressUntil
    },

    /**
     * Record that we are programmatically applying a remote playstate to `<video>`.
     * @param {{ willSeek?: boolean, targetTime?: number, paused?: boolean, windowMs?: number }} opts
     */
    noteRemoteApply ({ willSeek = false, targetTime = 0, paused, windowMs = REMOTE_SEEK_WINDOW_MS } = {}) {
      const t = now()
      if (willSeek) {
        pendingSeek = { time: Math.max(0, Number(targetTime) || 0), expiresAt: t + windowMs }
      }
      if (typeof paused === 'boolean') {
        pendingPaused = { paused, expiresAt: t + Math.min(windowMs, 2000) }
      }
    },

    /**
     * Suppress local reports for an internal player adjustment (e.g. `selectAudio`'s `-0.2s` nudge).
     * @param {number} [ms]
     */
    suppressLocal (ms = 600) {
      suppressUntil = Math.max(suppressUntil, now() + ms)
    },

    /** @param {boolean} active */
    setScrubbing (active) {
      scrubbing = !!active
    },

    /**
     * Check whether a `<video>` event (`play`, `pause`, `seeked`) should be swallowed rather than reported.
     * Consumes matching pending remote targets before timed/scrub suppression so fast SSD seeks/plays
     * completing inside a `suppressLocal()` window never leave `pendingSeek` stuck in `isBusy()`.
     * @param {{ type: string, time: number, paused: boolean }} evt
     * @returns {boolean} true if suppressed (do NOT report to Syncplay)
     */
    shouldSuppress ({ type, time, paused }) {
      expire()

      if (type === 'seeked' && pendingSeek) {
        const expected = pendingSeek.time
        pendingSeek = null
        if (Math.abs((Number(time) || 0) - expected) <= REMOTE_SEEK_TOLERANCE_SEC) {
          return true
        }
      }

      if (pendingPaused && (type === 'play' || type === 'pause')) {
        const matches = (type === 'play' && pendingPaused.paused === false) || (type === 'pause' && pendingPaused.paused === true)
        if (matches) {
          pendingPaused = null
          return true
        }
      }

      if (scrubbing) return true
      if (now() < suppressUntil) return true

      return false
    },

    reset () {
      pendingSeek = null
      pendingPaused = null
      suppressUntil = 0
      scrubbing = false
    }
  }
}
