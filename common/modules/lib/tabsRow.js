/**
 * The search modal's section tabs (ReleaseSearch.svelte) share the toolbar row with the controls (owner: the tabs live in the
 * Autoplay row, "the 3 levels of buttons 2 is fine but not 3"). Until 14 Nov they took a second toolbar row of their own when they
 * did not fit, and when even that row was too narrow (seven tabs took a third row below a ~900 px wide window and a
 * fourth at 400 px), the tabs that don't fit go into a "More" menu at the row's end; the selected tab always stays
 * on the row. Nothing is cut off or scrolled: every tab is on the row or in the menu.
 * Since 14 Nov (R8, his answer X2: "Two rows: the tabs move up into the Autoplay row, as I said"; the filter box is the first row)
 * the tabs never take a row of their own: those with no room beside the controls go into "More" (`tabsKeptInline`).
 */

/**
 * The tab a new list opens on. The first tab when it has rows; when it has none, the first other tab that has (never the listing
 * of everything): an episode with nothing in English opens on "Other language", where its Chinese-subbed downloads are (owner
 * 2026-11-11, on offering those: "yes in the right section of the modal"), not on an empty "Recommended".
 * @param {Array<{ id: string, count?: number }>} tabs in the row's order
 * @param {{ first?: string, never?: string[] }} [o] `never`: tabs a list never opens on by itself
 * @returns {string} a tab's id
 */
export function openingTab (tabs, { first = 'main', never = ['raw'] } = {}) {
  const has = (/** @type {any} */ t) => (Number(t?.count) || 0) > 0
  const list = Array.isArray(tabs) ? tabs : []
  if (list.some((t) => t?.id === first && has(t))) return first
  return list.find((t) => t?.id !== first && !never.includes(t?.id) && has(t))?.id ?? first
}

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
 * `moreWidth` wide, with the selected tab (`active`) swapped in for the last one kept when it would be in the menu. When not even
 * the selected tab fits beside "More" (narrow phone widths like 375 px), returns `[]` so all tabs fold into one dropdown button
 * showing the active tab instead of overlapping adjacent controls (11.34; R8 max 2 rows).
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
    if (tabWidths[active] <= room + 0.5) {
      kept.push(active)
      kept.sort((a, b) => a - b)
    }
  }
  if (kept.length === 0 || (kept.length === 1 && tabWidths[kept[0]] > room + 0.5)) return []
  return kept
}

/**
 * The tabs kept in the Autoplay row, between the left and right controls (R8: two rows at most, the filter box being the first):
 * all of them when they fit there; otherwise those that fit beside "More" in the room left (`tabsThatFit`). Widths in px.
 * @param {{ rowWidth: number, leftWidth: number, rightWidth: number, tabWidths: number[], gap?: number, margin?: number,
 *   moreWidth?: number, active?: number }} o
 * @returns {number[]} the indices kept on the row, in order
 */
export function tabsKeptInline ({ rowWidth, leftWidth, rightWidth, tabWidths, gap = 0, margin = 0, moreWidth = 0, active = -1 }) {
  if (tabsFitInline({ rowWidth, leftWidth, rightWidth, tabWidths, gap, margin })) return tabWidths.map((_, i) => i)
  return tabsThatFit({ rowWidth: Math.max(0, rowWidth - leftWidth - rightWidth - margin), tabWidths, gap, moreWidth, active })
}

/**
 * Whether two boxes of a wrapping flex row sit on the same line: their vertical extents overlap (they are centred on a line, so
 * a taller box, like the tabs with a TV's padding, still overlaps the shorter ones beside it). In px, as `offsetTop` and
 * `offsetHeight` read them.
 * @param {{ top: number, height: number } | null} a
 * @param {{ top: number, height: number } | null} b
 */
export function onSameLine (a, b) {
  if (!a || !b) return false
  return a.top < b.top + b.height && b.top < a.top + a.height
}

/**
 * Svelte action on the toolbar row: puts `own-row` on its `.section-tabs` when they do not fit beside `.toolbar-left` and
 * `.toolbar-right`, and takes it off when they do. On their own row, the tabs that don't fit are named in a `tabsoverflow` event
 * (`detail.hidden`: their `data-tab` ids) for the "More" menu (`.tab-more`). Re-measured when the row resizes or its text
 * changes (a tab count, Autoplay's countdown). A phone's toolbar wraps (ReleaseSearch.svelte, max-width 575px): only the controls
 * on the tabs' own line take room from them.
 * @param {HTMLElement} node
 */
export function tabsRow (node) {
  let last = ''
  let rafId = 0
  // Keep the natural width of the unfolded "More" button so folding all tabs into an active-tab dropdown never feeds back
  // its wider label into the fit calculation when the window widens again.
  let baseMoreWidth = 0
  const fit = () => {
    const tabs = /** @type {HTMLElement | null} */ (node.querySelector('.section-tabs'))
    if (!tabs) return
    const left = /** @type {HTMLElement | null} */ (node.querySelector('.toolbar-left'))
    const right = /** @type {HTMLElement | null} */ (node.querySelector('.toolbar-right'))
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    // Every tab is measured, those in the menu too (they keep their width, out of the flow: ReleaseSearch.svelte .tab-overflowed).
    const tabEls = /** @type {HTMLElement[]} */ ([...tabs.querySelectorAll('[data-tab]')])
    const tabWidths = tabEls.map((t) => t.offsetWidth)
    const tabsStyle = getComputedStyle(tabs)
    const gap = parseFloat(tabsStyle.columnGap) || 0
    const margin = (parseFloat(tabsStyle.marginLeft) || 0) + (parseFloat(tabsStyle.marginRight) || 0)
    const rowGap = parseFloat(getComputedStyle(node).columnGap) || 0
    // Never a row of their own (R8, 14 Nov): the tabs stay beside the controls, the rest go into More.
    tabs.classList.remove('own-row')
    const more = /** @type {HTMLElement | null} */ (tabs.querySelector('.tab-more'))
    if (more && !tabs.hasAttribute('data-folded') && !more.hasAttribute('data-folded') && more.offsetWidth > 0) baseMoreWidth = more.offsetWidth
    const box = (/** @type {HTMLElement} */ el) => ({ top: el.offsetTop, height: el.offsetHeight })
    const beside = (/** @type {HTMLElement | null} */ el) => el && onSameLine(box(el), box(tabs)) ? el.offsetWidth + rowGap : 0
    const kept = tabsKeptInline({
      rowWidth: Math.max(0, node.clientWidth - 2),
      leftWidth: beside(left),
      rightWidth: beside(right),
      tabWidths,
      gap,
      margin,
      moreWidth: baseMoreWidth || more?.offsetWidth || 7 * rem,
      active: tabEls.findIndex((t) => t.getAttribute('aria-selected') === 'true')
    })
    const hidden = tabEls.filter((_, i) => !kept.includes(i)).map((t) => t.dataset.tab)
    if (hidden.join() !== last) {
      last = hidden.join()
      node.dispatchEvent(new CustomEvent('tabsoverflow', { detail: { hidden } }))
    }
  }
  const scheduleFit = () => {
    if (rafId) return
    rafId = requestAnimationFrame(() => {
      rafId = 0
      fit()
    })
  }
  const resize = new ResizeObserver(() => scheduleFit())
  resize.observe(node)
  const text = new MutationObserver((records) => {
    // Ignore dropdown popup mount/unmount/animation mutations inside .nd-panel so opening/hiding menus never glitches the tab bar.
    const onlyDropdown = records.length > 0 && records.every((r) => {
      const target = r.target instanceof Element ? r.target : r.target?.parentElement
      if (target?.closest?.('.nd-panel')) return true
      const touched = [...r.addedNodes, ...r.removedNodes]
      return touched.length > 0 && touched.every((n) => n instanceof Element && (n.classList.contains('nd-panel') || n.closest('.nd-panel')))
    })
    if (onlyDropdown) return
    scheduleFit()
  })
  // aria-selected: choosing a tab from the menu brings it onto the row.
  text.observe(node, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-selected'] })
  fit()
  return {
    destroy () {
      if (rafId) cancelAnimationFrame(rafId)
      resize.disconnect()
      text.disconnect()
    }
  }
}
