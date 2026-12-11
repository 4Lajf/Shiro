import { tick } from 'svelte'
import { SUPPORTS } from '@/modules/support.js'
import { keepsArrowKey } from '@/modules/lib/dpadChoice.js'

const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

/** Docked side-panel edge: bottom drawer on portrait mobile, right panel otherwise. */
export function drawerSide () {
  if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 768px) and (orientation: portrait)')?.matches) {
    return 'bottom'
  }
  return 'right'
}

/** Focus the first enabled button or input inside a docked player side panel. */
export async function focusPanelFirstControl (panelEl) {
  await tick()
  panelEl?.querySelector('button:not(:disabled), input:not(:disabled)')?.focus?.()
}

/** Safely restore focus to an element if it is still connected to the DOM. */
export function restorePanelFocus (el) {
  if (el && el.isConnected) {
    try { el.focus() } catch {}
  }
}

/**
 * Let arrow keys bubble to the TV remote handler when appropriate so D-pad navigation can leave
 * text fields and move between panel controls; stop propagation for all other keys.
 */
export function stopUnlessArrow (e) {
  if (ARROW_KEYS.includes(e.key) && (SUPPORTS.isAndroid || !keepsArrowKey(e.target, e.key))) return
  e.stopPropagation()
}

/** Svelte action that toggles `body.has-wt-side-panel` while any `.wt-side-panel` is mounted. */
export function markSidePanel () {
  document.body.classList.add('has-wt-side-panel')
  return {
    destroy () {
      if (!document.querySelector('.wt-side-panel')) document.body.classList.remove('has-wt-side-panel')
    }
  }
}
