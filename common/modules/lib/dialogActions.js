/**
 * Shared Svelte actions and input-modality helpers for modal confirmation/action dialogs
 * (`DialogShell`, `ConfirmDialog`, `BulkGrabConfirmDialog`, `DownloadFolderDialog`, `DeleteFilesDialog`).
 * Pointer-vs-keyboard modality tracking ported from lycoris-cafe-v2 `ui/focus.ts`.
 */

let modalityInstalled = false
let lastInputModality = 'keyboard'

/**
 * Track whether the user's latest interaction was a mouse/touch pointer press or keyboard/remote navigation.
 * Idempotent and safe to call multiple times (installed once at startup in `common/main.js`).
 */
export function installInputModality () {
  if (modalityInstalled || typeof window === 'undefined') return
  modalityInstalled = true
  window.addEventListener('pointerdown', (event) => {
    if (event.pointerType) lastInputModality = 'pointer'
  }, { capture: true, passive: true })
  window.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt' || event.key === 'Meta') return
    lastInputModality = 'keyboard'
  }, { capture: true, passive: true })
}

/**
 * Whether the last user interaction was a mouse/touch pointer press (never true on TV or active Gamepad mode).
 * Used so pointer-opened dialogs focus the dialog container silently without flashing a focus ring onto the
 * first button, while keyboard/TV/gamepad opens focus the primary control immediately.
 */
export function wasPointerInteraction () {
  installInputModality()
  if (typeof document !== 'undefined') {
    const cl = document.documentElement?.classList
    if (cl?.contains('tv') || cl?.contains('gamepad-nav')) return false
  }
  return lastInputModality === 'pointer'
}

/** Test-only helper for deterministic modality unit tests. */
export function _setInputModalityForTest (mode) {
  lastInputModality = mode === 'pointer' ? 'pointer' : 'keyboard'
}

/**
 * Whether `el` is a text-entry control where autofocus is genuinely expected even after a pointer click.
 * @param {Element | null | undefined} el
 */
export function isTextInput (el) {
  if (!el) return false
  if (el.tagName === 'TEXTAREA' || /** @type {HTMLElement} */ (el).isContentEditable) return true
  if (el.tagName !== 'INPUT') return false
  const type = String(/** @type {HTMLInputElement} */ (el).type || 'text').toLowerCase()
  return (
    type === 'text' ||
    type === 'search' ||
    type === 'email' ||
    type === 'url' ||
    type === 'password' ||
    type === 'tel' ||
    type === 'number'
  )
}

/**
 * Mounts `node` onto `document.body`, remembers whatever had focus when the dialog opened, and
 * restores focus when the dialog closes so TV remotes and keyboard users never lose their place.
 * @param {HTMLElement} node
 * @param {boolean} [enabled=true]
 */
export function dialogPortal (node, enabled = true) {
  if (!enabled) return {}
  const active = document.activeElement
  const previousFocus = active instanceof HTMLElement && active !== document.body && !node.contains(active) ? active : null
  document.body.appendChild(node)
  return {
    destroy () {
      const focused = document.activeElement
      const lost = !focused || focused === document.body || node.contains(focused)
      node.parentNode?.removeChild(node)
      if (lost && previousFocus?.isConnected) {
        try { previousFocus.focus({ preventScroll: true }) } catch (_) {}
      }
    }
  }
}

/**
 * Focuses `node` on the next animation frame (after `dialogPortal` has moved the dialog onto `document.body`)
 * so keyboard, gamepad, and TV remote focus starts cleanly inside the dialog.
 * When opened by mouse/touch click and `node` is not a text input, focuses the dialog container instead
 * (`[role="dialog"][tabindex="-1"]`) so Chromium never flashes a keyboard ring onto a button.
 * @param {HTMLElement} node
 * @param {boolean} [enabled=true]
 */
export function focusFirst (node, enabled = true) {
  if (!enabled) return
  requestAnimationFrame(() => {
    if (!node.isConnected) return
    if (wasPointerInteraction() && !isTextInput(node)) {
      const dialog = node.closest('[role="dialog"][tabindex="-1"], [role="alertdialog"][tabindex="-1"]')
      if (dialog instanceof HTMLElement && dialog.isConnected) {
        dialog.focus({ preventScroll: true })
        return
      }
    }
    node.focus({ preventScroll: true })
  })
}
