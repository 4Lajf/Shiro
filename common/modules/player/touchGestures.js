/**
 * Mobile touch gesture recognizer for Shiro's video player:
 * - Double-tap left / right side: seek -/+ configurable seconds (default 5s, accumulates on rapid taps)
 * - Vertical swipe on left half: brightness adjustment (0.25 .. 1.0)
 * - Vertical swipe on right half: volume delta adjustment
 * - Two-finger pinch in / out: toggle video fit/fill (`cover` vs `contain`)
 *
 * Pure state machine with injectable callbacks so it is directly unit-testable in Node.
 */

const SWIPE_THRESHOLD_PX = 18
const DOUBLE_TAP_WINDOW_MS = 260
const DOUBLE_TAP_MAX_DIST_PX = 72
const PINCH_OUT_RATIO = 1.18
const PINCH_IN_RATIO = 0.84
const EDGE_EXCLUSION_PX = 32

function touchDistance (t1, t2) {
  const dx = t1.clientX - t2.clientX
  const dy = t1.clientY - t2.clientY
  return Math.hypot(dx, dy)
}

/**
 * Create a touch gesture controller for the mobile player overlay.
 * @param {{
 *   getSeekSeconds?: () => number,
 *   onSeek?: (deltaSeconds: number, totalDeltaSeconds: number, side: 'left' | 'right') => void,
 *   onVolumeDelta?: (delta: number) => void,
 *   onBrightnessDelta?: (delta: number) => void,
 *   onPinchFit?: (cover: boolean) => void,
 *   onSingleTap?: () => void,
 *   onCancelHold?: () => void,
 *   nowFn?: () => number
 * }} opts
 */
export function createTouchGestureHandler (opts = {}) {
  const getSeekSeconds = () => {
    const n = Number(opts.getSeekSeconds?.())
    return Number.isFinite(n) && n > 0 ? n : 5
  }
  const nowFn = opts.nowFn || (() => Date.now())

  let mode = 'idle' // 'idle' | 'pending' | 'brightness' | 'volume' | 'pinch'
  let startX = 0
  let startY = 0
  let lastY = 0
  let width = 360
  let height = 640
  let pinchStartDist = 0
  let pinchApplied = false

  let lastTapAt = 0
  let lastTapSide = null
  let lastTapX = 0
  let lastTapY = 0
  let accumulatedSeek = 0
  let singleTapTimer = null

  function clearSingleTapTimer () {
    if (singleTapTimer) {
      clearTimeout(singleTapTimer)
      singleTapTimer = null
    }
  }

  function sideForX (x, boxWidth) {
    const ratio = boxWidth > 0 ? x / boxWidth : 0.5
    if (ratio < 0.36) return 'left'
    if (ratio > 0.64) return 'right'
    return 'center'
  }

  function onTouchStart (touches, rect) {
    width = Math.max(1, Number(rect?.width) || 360)
    height = Math.max(1, Number(rect?.height) || 640)
    const offsetX = Number(rect?.left) || 0

    if (touches.length >= 2) {
      clearSingleTapTimer()
      mode = 'pinch'
      pinchStartDist = Math.max(1, touchDistance(touches[0], touches[1]))
      pinchApplied = false
      opts.onCancelHold?.()
      return { handled: true }
    }
    if (touches.length === 1) {
      const x = touches[0].clientX - offsetX
      const offsetY = Number(rect?.top) || 0
      const y = touches[0].clientY - offsetY
      // Exclude outermost 32px bezel on all 4 edges so Android 16 system Back / notification / gesture bar swipes never collide.
      if (width > EDGE_EXCLUSION_PX * 3 && height > EDGE_EXCLUSION_PX * 3) {
        if (x < EDGE_EXCLUSION_PX || x > width - EDGE_EXCLUSION_PX || y < EDGE_EXCLUSION_PX || y > height - EDGE_EXCLUSION_PX) {
          mode = 'idle'
          return { handled: false }
        }
      }
      mode = 'pending'
      startX = x
      startY = touches[0].clientY
      lastY = startY
      return { handled: false }
    }
    return { handled: false }
  }

  function onTouchMove (touches, rect) {
    if (rect?.width) width = Math.max(1, rect.width)
    if (rect?.height) height = Math.max(1, rect.height)

    if (mode === 'pinch' && touches.length >= 2) {
      if (pinchApplied) return { handled: true }
      const dist = touchDistance(touches[0], touches[1])
      const ratio = dist / pinchStartDist
      if (ratio >= PINCH_OUT_RATIO) {
        pinchApplied = true
        opts.onPinchFit?.(true)
      } else if (ratio <= PINCH_IN_RATIO) {
        pinchApplied = true
        opts.onPinchFit?.(false)
      }
      return { handled: true }
    }

    if (touches.length !== 1) return { handled: false }
    const offsetX = Number(rect?.left) || 0
    const curX = touches[0].clientX - offsetX
    const curY = touches[0].clientY

    if (mode === 'pending') {
      const dx = Math.abs(curX - startX)
      const dy = Math.abs(curY - startY)
      if (dy >= SWIPE_THRESHOLD_PX && dy > dx * 1.25) {
        clearSingleTapTimer()
        mode = startX < width / 2 ? 'brightness' : 'volume'
        lastY = curY
        opts.onCancelHold?.()
        return { handled: true }
      }
      return { handled: false }
    }

    if (mode === 'brightness' || mode === 'volume') {
      const dy = lastY - curY // swipe up => positive delta
      lastY = curY
      const delta = dy / Math.max(180, height * 0.65)
      if (Math.abs(delta) > 0.001) {
        if (mode === 'brightness') opts.onBrightnessDelta?.(delta)
        else opts.onVolumeDelta?.(delta)
      }
      return { handled: true }
    }

    return { handled: false }
  }

  function onTouchEnd (changedTouches, remainingCount, rect) {
    const prevMode = mode
    if (remainingCount === 0) mode = 'idle'

    if (prevMode === 'brightness' || prevMode === 'volume' || prevMode === 'pinch') {
      return { handled: true, consumedClick: true }
    }

    if (prevMode !== 'pending' || remainingCount > 0 || !changedTouches?.length) {
      return { handled: false, consumedClick: false }
    }

    const offsetX = Number(rect?.left) || 0
    const endX = changedTouches[0].clientX - offsetX
    const endY = changedTouches[0].clientY
    if (Math.hypot(endX - startX, endY - startY) > 16) {
      return { handled: false, consumedClick: false }
    }

    const side = sideForX(endX, width)
    const now = nowFn()

    if (side === 'left' || side === 'right') {
      const withinWindow = lastTapSide === side && (now - lastTapAt) <= DOUBLE_TAP_WINDOW_MS && Math.hypot(endX - lastTapX, endY - lastTapY) <= DOUBLE_TAP_MAX_DIST_PX
      if (withinWindow) {
        clearSingleTapTimer()
        const step = getSeekSeconds()
        const signed = side === 'left' ? -step : step
        accumulatedSeek += signed
        lastTapAt = now
        lastTapX = endX
        lastTapY = endY
        opts.onSeek?.(signed, accumulatedSeek, side)
        return { handled: true, consumedClick: true }
      }
      // First tap on left/right: wait briefly in case a second tap arrives, otherwise trigger single tap.
      accumulatedSeek = 0
      lastTapAt = now
      lastTapSide = side
      lastTapX = endX
      lastTapY = endY
      clearSingleTapTimer()
      singleTapTimer = setTimeout(() => {
        singleTapTimer = null
        lastTapSide = null
        accumulatedSeek = 0
        opts.onSingleTap?.()
      }, DOUBLE_TAP_WINDOW_MS)
      singleTapTimer.unref?.()
      return { handled: true, consumedClick: true }
    }

    // Center single tap: immediate toggle immerse
    clearSingleTapTimer()
    lastTapSide = null
    accumulatedSeek = 0
    opts.onSingleTap?.()
    return { handled: true, consumedClick: true }
  }

  function cancelPending () {
    clearSingleTapTimer()
    mode = 'idle'
    lastTapSide = null
    accumulatedSeek = 0
  }

  function destroy () {
    cancelPending()
  }

  return { onTouchStart, onTouchMove, onTouchEnd, cancelPending, destroy }
}
