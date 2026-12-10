/**
 * Shared Svelte actions for modal confirmation/action dialogs (`DialogShell`, `ConfirmDialog`,
 * `BulkGrabConfirmDialog`, `DownloadFolderDialog`, `DeleteFilesDialog`).
 */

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
 * so keyboard and TV remote focus starts cleanly inside the dialog.
 * @param {HTMLElement} node
 * @param {boolean} [enabled=true]
 */
export function focusFirst (node, enabled = true) {
  if (!enabled) return
  requestAnimationFrame(() => {
    if (node.isConnected) node.focus()
  })
}
