/**
 * Shared touch drag-to-dismiss gesture controller for mobile bottom sheets and drawers
 * (`BottomSheet.svelte` and `Bottombar.svelte`).
 */

export const DRAG_DISMISS_THRESHOLD_PX = 72
export const DRAG_DISMISS_QUICK_PX = 24
export const DRAG_DISMISS_VELOCITY = 0.45
export const DRAG_BACKDROP_DIVISOR = 320

/**
 * Backdrop opacity as a sheet is dragged downward.
 * @param {number} offsetY
 * @param {number} [divisor]
 * @param {number} [minOpacity]
 */
export function dragBackdropOpacity (offsetY, divisor = DRAG_BACKDROP_DIVISOR, minOpacity = 0.15) {
  return offsetY > 0 ? Math.max(minOpacity, 1 - offsetY / divisor) : 1
}

/**
 * Create touch/click handlers for a vertical drag-to-dismiss handle.
 * @param {{
 *   canStart?: () => boolean,
 *   onUpdate: (state: { dragging: boolean, offsetY: number }) => void,
 *   onDismiss: () => void,
 *   onTapDismiss?: (e: MouseEvent) => void
 * }} opts
 */
export function createDragDismiss ({ canStart = () => true, onUpdate, onDismiss, onTapDismiss }) {
  let startY = 0
  let startTime = 0
  let offsetY = 0
  let dragging = false
  let didDrag = false

  function reset () {
    dragging = false
    offsetY = 0
    didDrag = false
    onUpdate({ dragging: false, offsetY: 0 })
  }

  function onTouchStart (e) {
    if (!canStart() || !e?.touches?.length) return
    startY = e.touches[0].clientY
    startTime = Date.now()
    offsetY = 0
    dragging = true
    didDrag = false
    onUpdate({ dragging: true, offsetY: 0 })
  }

  function onTouchMove (e) {
    if (!dragging || !e?.touches?.length) return
    const dy = e.touches[0].clientY - startY
    if (Math.abs(dy) > 6) didDrag = true
    offsetY = dy > 0 ? dy : 0
    onUpdate({ dragging: true, offsetY })
  }

  function onTouchEnd () {
    if (!dragging) return
    const elapsed = Math.max(1, Date.now() - startTime)
    const velocity = offsetY / elapsed
    dragging = false
    const shouldDismiss = offsetY > DRAG_DISMISS_THRESHOLD_PX ||
      (offsetY > DRAG_DISMISS_QUICK_PX && velocity > DRAG_DISMISS_VELOCITY)
    if (shouldDismiss) {
      onUpdate({ dragging: false, offsetY })
      onDismiss()
    } else {
      offsetY = 0
      onUpdate({ dragging: false, offsetY: 0 })
    }
  }

  function onClick (e) {
    if (didDrag) {
      didDrag = false
      return
    }
    if (onTapDismiss) onTapDismiss(e)
    else onDismiss()
  }

  return { onTouchStart, onTouchMove, onTouchEnd, onClick, reset }
}
