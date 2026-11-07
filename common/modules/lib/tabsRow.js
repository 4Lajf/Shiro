/**
 * The search modal's section tabs (TorrentResults.svelte) share the toolbar row with the controls while they fit, and take a
 * second toolbar row of their own when they don't. Owner 2026-11-02: the tabs live in the Autoplay row, "the 3 levels of buttons
 * 2 is fine but not 3". When even their own row is too narrow (live 2026-11-07: seven tabs took a third row below a ~900 px wide
 * window and a fourth at 400 px), the tabs that don't fit go into a "More" menu at the row's end; the selected tab always stays
 * on the row. Nothing is cut off or scrolled (UI main 2026-11-05: "Raw list" sat cut off behind Refresh): every tab is on the
 * row or in the menu.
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
 * Which tabs stay on a row `rowWidth` wide: all of them when they fit; otherwise the leading tabs that fit beside a "More" button
 * `moreWidth` wide, with the selected tab (`active`) swapped in for the last one kept when it would be in the menu. At least one
 * tab always stays.
 * @param {{ rowWidth: number, tabWidths: number[], gap?: number, moreWidth?: number, active?: number }} o
 * @returns {number[]} the indices kept on the row, in order
 */
export function tabsThatFit ({ rowWidth, tabWidths, gap = 0, moreWidth = 0, active = -1 }) {
  const all = tabWidths.map((_, i) => i)
  const width = (idx) => idx.reduce((sum, i) => sum + tabWidths[i], 0) + gap * Math.max(0, idx.length - 1)
  if (width(all) <= rowWidth + 0.5) return all
  const room = rowWidth - moreWidth - gap
  const kept = []
  for (const i of all) {
    if (width([...kept, i]) > room + 0.5) break
    kept.push(i)
  }
  if (active >= 0 && active < tabWidths.length && !kept.includes(active)) {
    while (kept.length && width([...kept, active]) > room + 0.5) kept.pop()
    kept.push(active)
    kept.sort((a, b) => a - b)
  }
  return kept.length ? kept : [active >= 0 ? active : 0]
}

/**
 * Svelte action on the toolbar row: puts `own-row` on its `.section-tabs` when they do not fit beside `.toolbar-left` and
 * `.toolbar-right`, and takes it off when they do. On their own row, the tabs that don't fit are named in a `tabsoverflow` event
 * (`detail.hidden`: their `data-tab` ids) for the "More" menu (`.tab-more`). Re-measured when the row resizes or its text
 * changes (a tab count, Autoplay's countdown).
 * @param {HTMLElement} node
 */
export function tabsRow (node) {
  let last = ''
  const fit = () => {
    const tabs = /** @type {HTMLElement | null} */ (node.querySelector('.section-tabs'))
    if (!tabs) return
    const left = /** @type {HTMLElement | null} */ (node.querySelector('.toolbar-left'))
    const right = /** @type {HTMLElement | null} */ (node.querySelector('.toolbar-right'))
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    // Every tab is measured, those in the menu too (they keep their width, out of the flow: TorrentResults.svelte .tab-overflowed).
    const tabEls = /** @type {HTMLElement[]} */ ([...tabs.querySelectorAll('[data-tab]')])
    const tabWidths = tabEls.map((t) => t.offsetWidth)
    const gap = parseFloat(getComputedStyle(tabs).columnGap) || 0
    const fits = tabsFitInline({
      rowWidth: node.clientWidth,
      leftWidth: left?.offsetWidth || 0,
      rightWidth: right?.offsetWidth || 0,
      tabWidths,
      gap,
      // .section-tabs' own side margins (TorrentResults.svelte: 1rem each)
      margin: 2 * rem
    })
    tabs.classList.toggle('own-row', !fits)
    const more = /** @type {HTMLElement | null} */ (tabs.querySelector('.tab-more'))
    const kept = fits
      ? tabEls.map((_, i) => i)
      : tabsThatFit({ rowWidth: node.clientWidth, tabWidths, gap, moreWidth: more?.offsetWidth || 7 * rem, active: tabEls.findIndex((t) => t.getAttribute('aria-selected') === 'true') })
    const hidden = tabEls.filter((_, i) => !kept.includes(i)).map((t) => t.dataset.tab)
    if (hidden.join() !== last) {
      last = hidden.join()
      node.dispatchEvent(new CustomEvent('tabsoverflow', { detail: { hidden } }))
    }
  }
  const resize = new ResizeObserver(() => fit())
  resize.observe(node)
  const text = new MutationObserver(() => fit())
  // aria-selected: choosing a tab from the menu brings it onto the row.
  text.observe(node, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-selected'] })
  fit()
  return { destroy () { resize.disconnect(); text.disconnect() } }
}
