/**
 * The search modal's section tabs (TorrentResults.svelte) share the toolbar row with the controls while they fit, and take a
 * second toolbar row of their own, wrapping there, when they don't. Owner 2026-11-02: the tabs live in the Autoplay row, at most two
 * toolbar rows; UI main 2026-11-05: nothing hidden (the row used to scroll sideways with no scrollbar, and "Raw list" sat cut off
 * behind Refresh).
 */

/**
 * Whether the tabs fit on one line between the toolbar's left and right controls. All widths in px; widths that do not depend on
 * the layout (each tab keeps its width, the control groups never shrink), so the answer does not flip once applied.
 * @param {{ rowWidth: number, leftWidth: number, rightWidth: number, tabWidths: number[], gap?: number, margin?: number }} o
 *   `gap`: between two tabs; `margin`: the tabs' side margins together
 */
export function tabsFitInline ({ rowWidth, leftWidth, rightWidth, tabWidths, gap = 0, margin = 0 }) {
  const tabs = tabWidths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, tabWidths.length - 1)
  return leftWidth + margin + tabs + rightWidth <= rowWidth + 0.5
}

/**
 * Svelte action on the toolbar row: puts `own-row` on its `.section-tabs` when they do not fit beside `.toolbar-left` and
 * `.toolbar-right`, and takes it off when they do. Re-measured when the row resizes or its text changes (a tab count, Autoplay's
 * countdown).
 * @param {HTMLElement} node
 */
export function tabsRow (node) {
  const fit = () => {
    const tabs = /** @type {HTMLElement | null} */ (node.querySelector('.section-tabs'))
    if (!tabs) return
    const left = /** @type {HTMLElement | null} */ (node.querySelector('.toolbar-left'))
    const right = /** @type {HTMLElement | null} */ (node.querySelector('.toolbar-right'))
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const fits = tabsFitInline({
      rowWidth: node.clientWidth,
      leftWidth: left?.offsetWidth || 0,
      rightWidth: right?.offsetWidth || 0,
      tabWidths: [...tabs.children].map((t) => /** @type {HTMLElement} */ (t).offsetWidth),
      gap: parseFloat(getComputedStyle(tabs).columnGap) || 0,
      // .section-tabs' own side margins (TorrentResults.svelte: 1rem each)
      margin: 2 * rem
    })
    tabs.classList.toggle('own-row', !fits)
  }
  const resize = new ResizeObserver(() => fit())
  resize.observe(node)
  const text = new MutationObserver(() => fit())
  text.observe(node, { childList: true, subtree: true, characterData: true })
  fit()
  return { destroy () { resize.disconnect(); text.disconnect() } }
}
