/**
 * Framework-free local playback sync controller shared by `PlayerPage.svelte` and
 * the offline Daytona E2E suite (`scripts/sync-e2e-selftest.mjs`).
 *
 * Coordinates Syncplay (`syncplayGuard`) and Watch Together (`lobbyGuard`) so that:
 * - Rapid keyboard/double-tap seeks AND rapid seekbar clicks coalesce into one clean
 *   remote seek (`LOCAL_SEEK_COALESCE_MS = 140ms`) with zero pause/play spam or bounce.
 * - Temporary `pointerdown` scrub pauses never leak `pause`/`play` toggles to peers and
 *   never let a delayed async `onPause` from `libmpv` flip `paused` back to `true` after release.
 * - Explicit `playPause()` (Space / Play button) clears any scrub-release suppression
 *   immediately and fires at `0ms` latency, carrying `doSeek: true` if a coalesced seek
 *   had not flushed yet.
 * - Frame-by-frame stepping (`.` / `,`) stays instant locally and emits one trailing
 *   paused-frame sync (`FRAME_STEP_SYNC_DEBOUNCE_MS = 260ms`) once stepping stops.
 */

export const LOCAL_SEEK_COALESCE_MS = 140
export const FRAME_STEP_SYNC_DEBOUNCE_MS = 260
export const LOCAL_SEEK_GRACE_MS = 700
export const SCRUB_RELEASE_GUARD_MS = 280

/**
 * @param {{
 *   syncplayGuard: ReturnType<import('./syncGuard.js').createSyncGuard>,
 *   lobbyGuard: ReturnType<import('./syncGuard.js').createSyncGuard>,
 *   getToken?: () => any,
 *   isReady: () => boolean,
 *   isScrubbing?: () => boolean,
 *   getLiveTime: () => number,
 *   getPaused: () => boolean,
 *   onEmit: (detail: {
 *     type: string,
 *     liveTime: number,
 *     evtPaused: boolean,
 *     doSeek: boolean,
 *     syncplayAllowed: boolean,
 *     lobbyAllowed: boolean,
 *     skipSyncplayGuard: boolean
 *   }) => void,
 *   now?: () => number,
 *   setTimer?: typeof setTimeout,
 *   clearTimer?: typeof clearTimeout,
 *   coalesceMs?: number,
 *   frameStepMs?: number,
 *   graceMs?: number,
 *   scrubReleaseMs?: number
 * }} opts
 */
export function createLocalSyncController ({
  syncplayGuard,
  lobbyGuard,
  getToken = () => null,
  isReady,
  isScrubbing = () => false,
  getLiveTime,
  getPaused,
  onEmit,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  coalesceMs = LOCAL_SEEK_COALESCE_MS,
  frameStepMs = FRAME_STEP_SYNC_DEBOUNCE_MS,
  graceMs = LOCAL_SEEK_GRACE_MS,
  scrubReleaseMs = SCRUB_RELEASE_GUARD_MS
}) {
  let localSeekReportTimer = null
  let frameStepSyncTimer = null
  let localSeekGraceUntil = 0
  let scrubReleaseGuardUntil = 0
  let pendingScrubSeekDirty = false
  let destroyed = false

  function clearPending () {
    pendingScrubSeekDirty = false
    if (localSeekReportTimer) {
      clearTimer(localSeekReportTimer)
      localSeekReportTimer = null
    }
    if (frameStepSyncTimer) {
      clearTimer(frameStepSyncTimer)
      frameStepSyncTimer = null
    }
  }

  function clearScrubReleaseGuard () {
    scrubReleaseGuardUntil = 0
  }

  function noteLocalSeekStarted () {
    localSeekGraceUntil = now() + coalesceMs + graceMs
    syncplayGuard.noteLocalSeek()
    lobbyGuard.noteLocalSeek()
  }

  function hasPendingLocalSeek () {
    return !!(localSeekReportTimer || frameStepSyncTimer) || now() < localSeekGraceUntil
  }

  function shouldIgnoreStalePause (currentPaused) {
    return now() < scrubReleaseGuardUntil && !currentPaused
  }

  function scheduleLocalSeekReport ({ syncplayAllowed, lobbyAllowed, skipSyncplayGuard = true }) {
    const targetToken = getToken()
    localSeekGraceUntil = now() + coalesceMs + graceMs
    if (localSeekReportTimer) clearTimer(localSeekReportTimer)
    localSeekReportTimer = setTimer(() => {
      localSeekReportTimer = null
      pendingScrubSeekDirty = false
      localSeekGraceUntil = now() + graceMs
      if (destroyed || getToken() !== targetToken || !isReady()) return
      // Never flush while the pointer is still held down on the seekbar; onScrubEnd will flush the final position.
      if (isScrubbing()) {
        pendingScrubSeekDirty = true
        return
      }
      const settledTime = Number(getLiveTime()) || 0
      onEmit({
        type: 'seeked',
        liveTime: settledTime,
        evtPaused: !!getPaused(),
        doSeek: true,
        syncplayAllowed: !!syncplayAllowed,
        lobbyAllowed: !!lobbyAllowed,
        skipSyncplayGuard: !!skipSyncplayGuard
      })
    }, coalesceMs)
  }

  function onEngineEvent ({ type, liveTime, exactTime, evtPaused, readyForRoom }) {
    const t = Number(liveTime) || 0
    const ex = Number.isFinite(exactTime) ? exactTime : (Math.round(t * 1000) / 1000)
    const doSeek = type === 'seeked'
    const evtType = type || (doSeek ? 'seeked' : (evtPaused ? 'pause' : 'play'))

    if (doSeek) {
      const syncplaySuppressed = !readyForRoom || syncplayGuard.shouldSuppress({ type: 'seeked', time: t, paused: evtPaused })
      const lobbySuppressed = !readyForRoom || lobbyGuard.shouldSuppress({ type: 'seeked', time: ex, paused: evtPaused })
      if (!syncplaySuppressed || !lobbySuppressed) {
        scheduleLocalSeekReport({
          syncplayAllowed: !syncplaySuppressed,
          lobbyAllowed: !lobbySuppressed,
          skipSyncplayGuard: true
        })
      }
      return
    }

    const syncplayAllowed = !!readyForRoom && !syncplayGuard.shouldSuppress({ type: evtType, time: t, paused: evtPaused })
    const lobbyAllowed = !!readyForRoom && !lobbyGuard.shouldSuppress({ type: evtType, time: ex, paused: evtPaused })
    if (syncplayAllowed || lobbyAllowed) {
      const hadPendingSeek = Boolean(localSeekReportTimer || pendingScrubSeekDirty)
      clearPending()
      onEmit({
        type: evtType,
        liveTime: t,
        evtPaused: !!evtPaused,
        doSeek: hadPendingSeek,
        syncplayAllowed,
        lobbyAllowed,
        skipSyncplayGuard: true
      })
    }
  }

  function onScrubStart () {
    if (localSeekReportTimer) {
      clearTimer(localSeekReportTimer)
      localSeekReportTimer = null
      pendingScrubSeekDirty = true
    }
    syncplayGuard.setScrubbing(true)
    lobbyGuard.setScrubbing(true)
  }

  function onScrubEnd ({ seekTarget, willSeek, resumePaused, readyForRoom }) {
    if (resumePaused === false) {
      scrubReleaseGuardUntil = now() + scrubReleaseMs
    } else {
      scrubReleaseGuardUntil = 0
    }
    syncplayGuard.setScrubbing(false)
    lobbyGuard.setScrubbing(false)
    if (!readyForRoom) return

    const scrubGuardOpts = {
      willSeek: !!willSeek,
      targetTime: Number(seekTarget) || 0,
      ...(resumePaused === false ? { paused: false } : {})
    }
    syncplayGuard.noteRemoteApply(scrubGuardOpts)
    lobbyGuard.noteRemoteApply(scrubGuardOpts)
    if (resumePaused === false) {
      syncplayGuard.suppressLocal(scrubReleaseMs)
      lobbyGuard.suppressLocal(scrubReleaseMs)
    }
    if (willSeek || pendingScrubSeekDirty) {
      pendingScrubSeekDirty = true
      scheduleLocalSeekReport({
        syncplayAllowed: true,
        lobbyAllowed: true,
        skipSyncplayGuard: true
      })
    }
  }

  function onExplicitPlayPause () {
    scrubReleaseGuardUntil = 0
    syncplayGuard.clearSuppressLocal()
    lobbyGuard.clearSuppressLocal()
  }

  function onFrameStepStart () {
    // libmpv executes `frame-step` by briefly setting `pause=false` for 1 frame and then `pause=true`,
    // emitting transient internal `play`+`pause` events. Suppress them on both guards so tapping `.` / `,`
    // never blasts fake play/pause toggles to Syncplay or Watch Together peers.
    const windowMs = frameStepMs + 140
    syncplayGuard.suppressLocal(windowMs)
    lobbyGuard.suppressLocal(windowMs)
    localSeekGraceUntil = now() + frameStepMs + graceMs
  }

  function onFrameStep () {
    if (!isReady()) return
    const targetToken = getToken()
    localSeekGraceUntil = now() + frameStepMs + graceMs
    if (frameStepSyncTimer) clearTimer(frameStepSyncTimer)
    frameStepSyncTimer = setTimer(() => {
      frameStepSyncTimer = null
      localSeekGraceUntil = now() + graceMs
      if (destroyed || getToken() !== targetToken || !isReady()) return
      const settledTime = Number(getLiveTime()) || 0
      onEmit({
        type: 'seeked',
        liveTime: settledTime,
        evtPaused: true,
        doSeek: true,
        syncplayAllowed: true,
        lobbyAllowed: true,
        skipSyncplayGuard: true
      })
    }, frameStepMs)
  }

  function reset () {
    clearPending()
    scrubReleaseGuardUntil = 0
    syncplayGuard.setScrubbing(false)
    lobbyGuard.setScrubbing(false)
  }

  function destroy () {
    destroyed = true
    reset()
  }

  return {
    clearPending,
    clearScrubReleaseGuard,
    noteLocalSeekStarted,
    hasPendingLocalSeek,
    shouldIgnoreStalePause,
    scheduleLocalSeekReport,
    onEngineEvent,
    onScrubStart,
    onScrubEnd,
    onExplicitPlayPause,
    onFrameStepStart,
    onFrameStep,
    reset,
    destroy
  }
}
