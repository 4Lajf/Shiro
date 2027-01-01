/**
 * Target-aware Syncplay echo/loop guard for Shiro's libmpv player engine.
 * Prevents slow remote seeks (including torrent streaming seeks), programmatic playback adjustments,
 * and seekbar scrubbing from echoing back to the Syncplay server as user-initiated seeks or pauses.
 */

export const REMOTE_SEEK_WINDOW_MS = 45_000
export const REMOTE_SEEK_TOLERANCE_SEC = 1.5
export const MIN_REMOTE_SEEK_DELTA_SEC = 0.5
/** Sub-frame snap threshold (~1 frame at 24fps) for explicit remote pause/play/seek commands. */
export const EXPLICIT_REMOTE_SEEK_DELTA_SEC = 0.035

/**
 * Compute a smooth playback-rate nudge plan to close playing drift without hard seeks.
 * Mirrors Watch Together's ±6% speed-nudge curve with hysteresis (`0.12s` engage, `0.08s` release).
 * @param {number} driftSec `targetTime - liveTime` (positive = behind room -> speed up, negative = ahead -> slow down)
 * @param {number} [baseRate=1]
 * @param {boolean} [active=false]
 * @returns {{ action: 'nudge' | 'clear' | 'noop', rate: number, holdMs: number }}
 */
export function computeDriftRateNudge (driftSec, baseRate = 1, active = false) {
  const rate = Math.max(0.1, Math.min(16, Number(baseRate) || 1))
  const drift = Number(driftSec)
  if (!Number.isFinite(drift)) {
    return { action: active ? 'clear' : 'noop', rate, holdMs: 0 }
  }
  const absDrift = Math.abs(drift)
  if (absDrift >= 0.12) {
    const factor = Math.max(-0.06, Math.min(0.06, drift * 0.22))
    const nudgedRate = Math.round(rate * (1 + factor) * 1000) / 1000
    const holdMs = Math.min(3200, Math.max(800, Math.round((absDrift / Math.max(0.01, Math.abs(factor))) * 1000)))
    return { action: 'nudge', rate: nudgedRate, holdMs }
  }
  if (active && absDrift < 0.08) {
    return { action: 'clear', rate, holdMs: 0 }
  }
  return { action: 'noop', rate, holdMs: 0 }
}

/**
 * Remembers the speed last set to close drift, so the player's report of it is not taken for a speed the viewer chose.
 */
export function createDriftRateTracker () {
  let nudged = null
  return {
    /** @param {number} rate */
    note (rate) { nudged = Number(rate) },
    /** The viewer picks a speed: from here on every report counts again. */
    forget () { nudged = null },
    /** @param {number} rate */
    isOwn (rate) { return nudged != null && Math.abs(Number(rate) - nudged) < 0.0005 }
  }
}

export function createSyncGuard ({ now = () => Date.now() } = {}) {
  /**
   * Queue of in-flight remote seek targets (newest last) so rapid bursts of incoming remote seeks
   * (e.g., a peer holding ArrowRight or clicking rapidly) never let an older in-flight `seeked`
   * completion fail to match the latest target and echo backward to the room.
   * @type {Array<{ time: number, expiresAt: number }>}
   */
  let pendingSeeks = []
  /** @type {{ paused: boolean, expiresAt: number } | null} */
  let pendingPaused = null
  let suppressUntil = 0
  let scrubbing = false
  /** A remote seek went to the nearest keyframe: until the viewer seeks, wherever the player lands is that seek's doing. */
  let keyframeSeek = false
  /** How far short of its target the last keyframe seek landed, in seconds. */
  let shortBy = 0

  function expire () {
    const t = now()
    if (pendingSeeks.length) {
      pendingSeeks = pendingSeeks.filter((entry) => t <= entry.expiresAt)
    }
    if (pendingPaused && t > pendingPaused.expiresAt) pendingPaused = null
  }

  return {
    /**
     * Decide whether an incoming remote timestamp should seek the local player.
     * Defaults to `MIN_REMOTE_SEEK_DELTA_SEC` (`0.5s`) for drift checks; pass
     * `EXPLICIT_REMOTE_SEEK_DELTA_SEC` (`0.035s`) for sub-frame explicit pause/play/seek snaps.
     * @param {number} currentTime
     * @param {number} targetTime
     * @param {number} [minDeltaSec]
     */
    shouldSeek (currentTime, targetTime, minDeltaSec = MIN_REMOTE_SEEK_DELTA_SEC) {
      const cur = Number(currentTime) || 0
      const target = Math.max(0, Number(targetTime) || 0)
      const threshold = Math.max(0, Number(minDeltaSec) || 0)
      return Math.abs(target - cur) > threshold
    },

    /**
     * Whether a programmatic seek, scrub, or local suppression window is currently active.
     * Prevents stale `timeupdate` ticks from overwriting the room's clock mid-seek.
     */
    isBusy () {
      expire()
      return scrubbing || pendingSeeks.length > 0 || now() < suppressUntil
    },

    /**
     * Record that we are programmatically applying a remote playstate to the player.
     * @param {{ willSeek?: boolean, targetTime?: number, paused?: boolean, windowMs?: number, keyframes?: boolean }} opts
     *   `keyframes`: the seek goes to the nearest keyframe, which can be many seconds before `targetTime`
     */
    noteRemoteApply ({ willSeek = false, targetTime = 0, paused, windowMs = REMOTE_SEEK_WINDOW_MS, keyframes = false } = {}) {
      expire()
      const t = now()
      if (willSeek) {
        pendingSeeks.push({ time: Math.max(0, Number(targetTime) || 0), expiresAt: t + windowMs })
        if (pendingSeeks.length > 16) pendingSeeks = pendingSeeks.slice(-16)
        keyframeSeek = keyframes
        shortBy = 0
      }
      if (typeof paused === 'boolean') {
        pendingPaused = { paused, expiresAt: t + Math.min(windowMs, 2000) }
      }
    },

    /** The viewer seeks: from here on a landing far from a remote target is theirs. */
    noteLocalSeek () {
      keyframeSeek = false
      shortBy = 0
    },

    /**
     * The drift that is worth another seek: after a keyframe seek that landed short, that much more, because the same seek
     * would land on the same keyframe again. Back to `base` once the speed nudge has closed the gap.
     * @param {number} driftSec @param {number} base
     */
    hardSeekDrift (driftSec, base) {
      if (Math.abs(driftSec) < base) shortBy = 0
      return base + shortBy
    },

    /**
     * Suppress local reports for an internal player adjustment.
     * @param {number} [ms]
     */
    suppressLocal (ms = 600) {
      suppressUntil = Math.max(suppressUntil, now() + ms)
    },

    /** Clear any active timed local suppression window (e.g. when the user explicitly toggles Play/Pause). */
    clearSuppressLocal () {
      suppressUntil = 0
    },

    /** @param {boolean} active */
    setScrubbing (active) {
      scrubbing = !!active
    },

    /**
     * Check whether a player event (`play`, `pause`, `seeked`) should be swallowed rather than reported.
     * Consumes matching pending remote targets before timed/scrub suppression so fast SSD seeks/plays
     * completing inside a `suppressLocal()` window never leave `pendingSeeks` stuck in `isBusy()`.
     * @param {{ type: string, time: number, paused: boolean }} evt
     * @returns {boolean} true if suppressed (do NOT report to Syncplay)
     */
    shouldSuppress ({ type, time, paused }) {
      expire()

      if (type === 'seeked' && pendingSeeks.length) {
        const cur = Number(time) || 0
        if (keyframeSeek) shortBy = Math.max(0, pendingSeeks[pendingSeeks.length - 1].time - cur)
        // Match the newest pending target within tolerance; if an older in-flight seek finishes first
        // during a rapid seek burst, suppress it and drop only targets up through that match so newer
        // in-flight remote seeks stay armed.
        let matchIdx = -1
        for (let i = pendingSeeks.length - 1; i >= 0; i--) {
          if (Math.abs(cur - pendingSeeks[i].time) <= REMOTE_SEEK_TOLERANCE_SEC) {
            matchIdx = i
            break
          }
        }
        if (matchIdx >= 0) {
          pendingSeeks = pendingSeeks.slice(matchIdx + 1)
          return true
        }
        // Genuine local seek far from every queued remote target: disarm stale pending targets and report it.
        pendingSeeks = []
      }
      if (type === 'seeked' && keyframeSeek) return true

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
      pendingSeeks = []
      pendingPaused = null
      suppressUntil = 0
      scrubbing = false
      keyframeSeek = false
      shortBy = 0
    }
  }
}
