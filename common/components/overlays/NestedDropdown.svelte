<script>
  import { afterUpdate, onDestroy, onMount, tick } from 'svelte'
  import { click } from '@/modules/lib/click.js'
  import { fadeIn, fadeOut, baseFontSize } from '@/modules/util.js'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { ChevronLeft, ChevronRight } from 'lucide-svelte'

  /**
   * @typedef {Object} DropdownItem
   * @property {any} [icon] lucide icon component
   * @property {string} [label] Display label
   * @property {string} [labelCSS] CSS to apply to the display label
   * @property {string} [value] Right-aligned display value
   * @property {string} [valueCSS] CSS to apply to the display value
   * @property {DropdownItem[]} [children] Nested items
   * @property {function} [onSelect] Called on selection
   * @property {string} [inputmode] For input type items
   * @property {string} [pattern] For input type items
   * @property {string} [step] For input type items
   * @property {number} [max] Maximum numerical value for input type items
   * @property {number} [min] Minimum numerical value for input type items
   * @property {function} [onInput] Called with the new value on input
   * @property {boolean} [close] If the dropdown should close after picking the item
   * @property {boolean} [disabled] If the item is disabled
   * @property {'separator'} [type] Renders a horizontal rule
   */

  /** @type {DropdownItem[]} */
  export let items = []
  /** Optional label shown in the root panel header. */
  export let title = ''
  /** @type {string | undefined} The button's own hover text, so a TV remote that focuses the button shows its name like the buttons beside it (review of 4 Dec). */
  export let triggerTitle = undefined
  /** @type {'auto'|'top'|'bottom'|'left'|'right'} */
  export let direction = 'auto'
  /** @type number */
  export let panelWidth = 36
  /** @type number */
  export let panelHeight = 42
  /** @type number */
  export let panelWidthPadding = 3
  /** @type number */
  export let panelHeightPadding = 3
  /** @type string */
  export let panelColor = 'var(--dm-dropdown-menu-bg-color)'
  /** @type {HTMLElement|null} Optional element to constrain the panels size and clamp positioning within */
  export let containerEl = null
  /** @type {boolean} */
  export let alignStart = false
  /** @type boolean */
  export let isOpen = false
  /** App menu sizing (rows and font like `ShowContextMenu.svelte`), and the panel only as wide as its widest row, up to `panelWidth`. */
  export let compact = false
  /** Keep a steady `panelWidth` across submenus and reactive item changes instead of resizing width on the fly. */
  export let fixedWidth = false
  /** Use clean instant submenu swaps and a subtle opacity fade instead of animated rAF height/slide morphing. */
  export let simpleTransition = false

  const CARET_GAP = .375
  const CARET_HEIGHT = 1
  const ANIMATION_MS = 200
  $: HEADER_HEIGHT = compact ? 4.4 : 6

  let isSliding = false
  let positioned = false
  let openSeq = 0
  let stack = []
  let depth = 0
  let headerDepth = 0
  let panelEl
  let portEl
  let trackEl
  let triggerWrapEl
  let activeAnimation = null
  let activeRaf = 0
  let activeObserver = null
  let unregBack = null
  let suppressClickTimer = 0
  let suppressNextClick = null
  let listHeight = 0
  /** The whole height (rem) of the level shown, however tall: the list scrolls only when this is more than the panel gives it. */
  let naturalHeight = 0
  let headerHeight = 0
  let renderPanelHeight = panelHeight
  let renderPanelWidth = panelWidth
  /** Widest natural row width (rem) of the levels opened so far; 0 until measured or when not `compact`. */
  let contentWidth = 0
  /** Whether `contentWidth` already holds a scrollbar's room (a level taller than `panelHeight`). */
  let scrollbarCounted = false
  /** The list's scrollbar width (rem), measured on open: a fixed pixel width, so a rem guess ran short at small zoom. */
  let scrollbarWidth = 0
  let panelStyle = ''
  let caretStyle = ''
  let caretTop = false
  let caretLeft = false
  let caretVertical = true

  $: syncStack(isOpen, items)
  // The list scrolls only when it is taller than the room it has. A list that fits never shows a scrollbar: a row height that is
  // not a whole pixel made the measured height a fraction short, and the scrollbar then took its width from the rows.
  $: listFits = !isSliding && naturalHeight - renderPanelHeight < .05

  /**
   * Rebuilds the navigation stack from the updated items prop, re-deriving each
   * levels items from its parents children so reactive values stay current.
   *
   * @param {boolean} isOpen
   * @param {DropdownItem[]} currentItems
   */
  function syncStack(isOpen, currentItems) {
    if (!isOpen || stack.length === 0 || stack[0].items === currentItems) return
    const rebuilt = [{ ...stack[0], items: currentItems }]
    for (let i = 1; i < stack.length; i++) {
      const match = rebuilt[i - 1].items.find((/** @type {DropdownItem} */ item) => item.label === stack[i].label)
      if (!match?.children) break
      rebuilt.push({ ...stack[i], items: match.children })
    }
    stack = rebuilt
    if (depth > stack.length - 1) depth = stack.length - 1
    if (headerDepth > stack.length - 1) headerDepth = stack.length - 1
    // Rows that arrive or change while the menu is open (a show's videos still loading) are measured again: the panel kept the
    // width and height of the rows it opened with, so a new longer row was cut and a new row made the list scroll.
    tick().then(remeasure)
  }

  /** Measures the open levels again and places the panel, after its rows changed. */
  function remeasure() {
    if (!isOpen || !panelEl || isSliding) return
    contentWidth = 0
    scrollbarCounted = false
    for (let i = 0; i < stack.length; i++) measureContentWidth(i)
    listHeight = measureListHeight(depth)
    position()
  }

  const onResize = () => requestAnimationFrame(() => requestAnimationFrame(position))

  /** Opens or closes the dropdown. */
  function toggle() { isOpen ? close() : open() }

  function cancelPendingTransition() {
    if (activeObserver) {
      activeObserver.disconnect()
      activeObserver = null
    }
    if (activeRaf) {
      cancelAnimationFrame(activeRaf)
      activeRaf = 0
    }
    if (activeAnimation) {
      try { activeAnimation.cancel() } catch {}
      activeAnimation = null
    }
    isSliding = false
  }

  /** Resets navigation state and opens the panel, then positions it relative to the trigger. */
  async function open() {
    cancelPendingTransition()
    const seq = ++openSeq
    positioned = false
    stack = [{ label: title, items }]
    depth = 0
    headerDepth = 0
    listHeight = 0
    naturalHeight = 0
    headerHeight = 0
    contentWidth = 0
    scrollbarCounted = false
    scrollbarWidth = 0
    isOpen = true

    window.addEventListener('pointerdown', onOutsideClick, true)
    window.addEventListener('keydown', onEscapeKey, true)
    window.addEventListener('resize', onResize, true)
    window.addEventListener('scroll', onOutsideScroll, true)
    window.visualViewport?.addEventListener('resize', onResize)
    unregBack?.()
    unregBack = registerBackOverlay(() => {
      if (!isOpen) return false
      if (depth > 0) drillBack(true)
      else close()
      return true
    })

    await tick()
    if (!isOpen || seq !== openSeq || !panelEl) return
    measureContentWidth(0)
    listHeight = measureListHeight(0)
    headerHeight = targetHeaderHeight(0)
    position()
    positioned = true
  }

  /** Closes the panel and removes all global event listeners. */
  function close() {
    openSeq++
    cancelPendingTransition()
    unregBack?.()
    unregBack = null
    // A keyboard or TV remote in the menu goes back to what opened it, not to nothing (Back/Escape left it on the page body, 3 Dec).
    // Touch taps must not force-focus the trigger, or Android WebView paints a stuck :focus-visible ring on it.
    const hadKeyFocus = !!panelEl?.contains(document.activeElement) && isKeyFocus(document.activeElement)
    isOpen = false
    positioned = false
    if (hadKeyFocus) {
      /** @type {HTMLElement | null | undefined} */
      const target = triggerWrapEl?.tabIndex === -1 ? triggerWrapEl.querySelector("button:not([tabindex='-1']), a[href], input, [tabindex]:not([tabindex='-1'])") : triggerWrapEl
      target?.focus({ preventScroll: true })
    }
    window.removeEventListener('pointerdown', onOutsideClick, true)
    window.removeEventListener('keydown', onEscapeKey, true)
    window.removeEventListener('resize', onResize, true)
    window.removeEventListener('scroll', onOutsideScroll, true)
    window.visualViewport?.removeEventListener('resize', onResize)
  }

  function clearClickSuppressor() {
    if (suppressClickTimer) {
      clearTimeout(suppressClickTimer)
      suppressClickTimer = 0
    }
    if (suppressNextClick) {
      window.removeEventListener('click', suppressNextClick, true)
      window.removeEventListener('pointerup', suppressNextClick, true)
      suppressNextClick = null
    }
  }

  function swallowOutsideTap() {
    clearClickSuppressor()
    suppressNextClick = (ev) => {
      ev.preventDefault()
      ev.stopImmediatePropagation()
      if (ev.type === 'click') clearClickSuppressor()
    }
    window.addEventListener('pointerup', suppressNextClick, true)
    window.addEventListener('click', suppressNextClick, true)
    suppressClickTimer = setTimeout(clearClickSuppressor, 350)
  }

  function onOutsideScroll(event) {
    if (!isOpen || !panelEl) return
    if (event.target instanceof Node && panelEl.contains(event.target)) return
    close()
  }

  /**
   * Converts pixels to rem using the current root font size.
   *
   * @param {number} px
   * @returns {number}
   */
  function toRem(px) {
    return px / baseFontSize.value
  }

  /**
   * Returns the natural scrollHeight of the list at the given stack index,
   * capped at panelHeight rem to keep the panel from growing too tall.
   *
   * @param {number} stackIndex
   * @returns {number}
   */
  function measureListHeight(stackIndex) {
    if (!trackEl) return 0
    const panels = trackEl.querySelectorAll(':scope > .nd-slide')
    const list = panels[stackIndex]?.querySelector('.nd-list')
    // `scrollHeight` is a whole number of pixels and rows are not always: one pixel more, so the last row is never cut short.
    naturalHeight = list ? toRem(list.scrollHeight + 1) : 0
    return Math.min(naturalHeight, panelHeight)
  }

  /**
   * In `compact` mode, widens `contentWidth` to the natural width of the level at the given stack index: the slide is laid out
   * at `max-content` for one synchronous read, so truncated labels count at their full length.
   *
   * @param {number} stackIndex
   */
  function measureContentWidth(stackIndex) {
    if (!compact || fixedWidth || !trackEl) return
    const slide = /** @type {HTMLElement | undefined} */ (trackEl.querySelectorAll(':scope > .nd-slide')[stackIndex])
    if (!slide) return
    const prior = slide.style.width
    slide.style.width = 'max-content'
    // The layout width, not the on-screen one: the panel opens scaled to .95 (fadeIn), and the scaled width cut the longest rows.
    const natural = toRem(slide.offsetWidth + 1)
    slide.style.width = prior
    // A list taller than the panel scrolls, and its scrollbar takes room from the rows.
    const list = slide.querySelector('.nd-list')
    if (list && !scrollbarWidth) scrollbarWidth = measureScrollbar(list)
    const scrollbar = list && toRem(list.scrollHeight) > panelHeight ? scrollbarWidth : 0
    if (scrollbar) scrollbarCounted = true
    // The card's own border sits inside the panel width, and a two-row menu ("Best", "Batch") read at its bare text width
    // truncated "Best" beside its check mark: room for the border, and a floor so short menus keep a sensible width.
    contentWidth = Math.max(contentWidth, natural + scrollbar + 0.4, 9)
  }

  /**
   * The width (rem) a scrollbar takes from `list`, read off a hidden copy of it (same classes, so the same scrollbar styles) holding
   * more than it can show: its `overflow-y-auto` class outranks an inline `scroll`.
   *
   * @param {HTMLElement} list
   * @returns {number}
   */
  function measureScrollbar(list) {
    const probe = document.createElement('div')
    probe.className = list.className.replace(/\bnd-fits\b/, '')
    probe.style.cssText = 'position: absolute; visibility: hidden; width: 5rem; height: 1rem; max-height: 1rem; padding: 0;'
    probe.appendChild(document.createElement('div')).style.height = '3rem'
    list.parentElement?.appendChild(probe)
    const width = probe.offsetWidth - probe.clientWidth
    probe.remove()
    return toRem(width)
  }

  /**
   * Returns the target header height for a given stack depth.
   *
   * @param {number} stackIndex
   * @returns {number}
   */
  function targetHeaderHeight(stackIndex) {
    return (stackIndex !== 0 || title) ? HEADER_HEIGHT : 0
  }

  /**
   * Positions the panel relative to the trigger and derives `renderPanelWidth`/`renderPanelHeight`,
   * capping them to the available space so the panel can shrink to fit.
   */
  function position() {
    if (!panelEl || !triggerWrapEl) return

    const viewportWidth = toRem(window.innerWidth)
    const viewportHeight = toRem(window.innerHeight)
    const rawBounds = containerEl ? containerEl.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
    const capLeft = Math.max(0, toRem(rawBounds.left))
    const capTop = Math.max(0, toRem(rawBounds.top))
    const capRight = Math.min(viewportWidth, toRem(rawBounds.right))
    const capBottom = Math.min(viewportHeight, toRem(rawBounds.bottom))
    const capWidth = Math.max(0, capRight - capLeft)
    const capHeight = Math.max(0, capBottom - capTop)
    const triggerClientRect = triggerWrapEl.getBoundingClientRect()
    const triggerRect = {
      top: toRem(triggerClientRect.top),
      bottom: toRem(triggerClientRect.bottom),
      left: toRem(triggerClientRect.left),
      right: toRem(triggerClientRect.right),
      width: toRem(triggerClientRect.width),
      height: toRem(triggerClientRect.height)
    }
    const spaceLeft = triggerRect.left - CARET_HEIGHT - CARET_GAP - panelWidthPadding
    const spaceRight = viewportWidth - triggerRect.right - CARET_HEIGHT - CARET_GAP - panelWidthPadding
    const spaceTopRaw = triggerRect.top - CARET_HEIGHT - CARET_GAP - panelHeightPadding
    const spaceBottomRaw = viewportHeight - triggerRect.bottom - CARET_HEIGHT - CARET_GAP - panelHeightPadding
    // A short window caps the panel below `panelHeight` too, and the list then scrolls: the scrollbar needs the same room, or the
    // longest rows lose their ends ("Character PV (Wirbel V…" in the info page's video menu, owner 2026-11-04).
    const widthCapFor = (/** @type {number} */ height) => contentWidth
      ? Math.min(panelWidth, contentWidth + (compact && !scrollbarCounted && naturalHeight - height >= .05 ? scrollbarWidth : 0))
      : panelWidth

    let openLeft, openTop
    if (direction === 'left' || direction === 'right') {
      openLeft = direction === 'left' ? true : direction === 'right' ? false : spaceRight < spaceLeft
      caretVertical = false
      caretLeft = openLeft

      const maxTotalHeight = capHeight - CARET_HEIGHT - CARET_GAP - 2 * panelHeightPadding
      renderPanelHeight = Math.max(0, Math.min(listHeight, maxTotalHeight - headerHeight))

      const sideSpace = openLeft ? spaceLeft : spaceRight
      renderPanelWidth = Math.max(0, Math.min(widthCapFor(renderPanelHeight), capWidth - 2 * panelWidthPadding, sideSpace))
      const totalPanelHeight = renderPanelHeight + headerHeight

      let left = openLeft ? triggerRect.left - renderPanelWidth - CARET_HEIGHT - CARET_GAP : triggerRect.right + CARET_HEIGHT + CARET_GAP
      let top = alignStart ? triggerRect.top : triggerRect.top + triggerRect.height / 2 - totalPanelHeight / 2
      top = Math.max(capTop + panelHeightPadding, Math.min(top, viewportHeight - totalPanelHeight - panelHeightPadding))

      const triggerCenterY = triggerRect.top + triggerRect.height / 2
      const caretY = Math.max(CARET_HEIGHT + .4, Math.min(triggerCenterY - top, totalPanelHeight - CARET_HEIGHT - .4))

      const offsetParentRect = panelEl.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 }
      const scrollTop = toRem(panelEl.offsetParent?.scrollTop ?? 0)
      const scrollLeft = toRem(panelEl.offsetParent?.scrollLeft ?? 0)
      left -= toRem(offsetParentRect.left) - scrollLeft
      top -= toRem(offsetParentRect.top) - scrollTop

      panelStyle = `left:${left}rem; top:${top}rem; width:${renderPanelWidth}rem; transform-origin:${openLeft ? 'right' : 'left'} center; --list-max-height:${renderPanelHeight}rem; --panel-max-width:${panelWidth}rem;`
      caretStyle = openLeft ? `right:-${CARET_HEIGHT}rem; top:${caretY}rem;` : `left:-${CARET_HEIGHT}rem; top:${caretY}rem;`
    } else {
      openTop = direction === 'top' ? true : direction === 'bottom' ? false : spaceBottomRaw < spaceTopRaw
      caretVertical = true
      caretTop = openTop
      const sideSpace = openTop ? spaceTopRaw : spaceBottomRaw
      const maxTotalHeight = Math.min(capHeight - CARET_HEIGHT - CARET_GAP - 2 * panelHeightPadding, sideSpace)
      renderPanelHeight = Math.max(0, Math.min(listHeight, maxTotalHeight - headerHeight))
      renderPanelWidth = Math.max(0, Math.min(widthCapFor(renderPanelHeight), capWidth - 2 * panelWidthPadding))
      const totalPanelHeight = renderPanelHeight + headerHeight

      let top = openTop ? triggerRect.top - totalPanelHeight - CARET_HEIGHT - CARET_GAP : triggerRect.bottom + CARET_HEIGHT + CARET_GAP
      const triggerCenterX = triggerRect.left + triggerRect.width / 2
      let left = Math.max(panelWidthPadding, Math.min(triggerCenterX - renderPanelWidth / 2, viewportWidth - renderPanelWidth - panelWidthPadding))
      const caretX = Math.max(CARET_HEIGHT + .4, Math.min(triggerCenterX - left, renderPanelWidth - CARET_HEIGHT - .4))

      const offsetParentRect = panelEl.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 }
      const scrollTop = toRem(panelEl.offsetParent?.scrollTop ?? 0)
      const scrollLeft = toRem(panelEl.offsetParent?.scrollLeft ?? 0)
      left -= toRem(offsetParentRect.left) - scrollLeft
      top -= toRem(offsetParentRect.top) - scrollTop

      panelStyle = `left:${left}rem; top:${top}rem; width:${renderPanelWidth}rem; transform-origin:${openTop ? 'bottom' : 'top'} center; --list-max-height:${renderPanelHeight}rem; --panel-max-width:${panelWidth}rem;`
      caretStyle = openTop ? `left:${caretX}rem; bottom:-${CARET_HEIGHT}rem;` : `left:${caretX}rem; top:-${CARET_HEIGHT}rem;`
    }

    if (portEl) {
      portEl.scrollLeft = 0
      portEl.scrollTop = 0
    }
    if (trackEl && !isSliding) trackEl.style.transform = `translateX(${-(depth * renderPanelWidth)}rem)`
  }

  /**
   * Pushes a submenu onto the navigation stack and animates the panel sliding in.
   *
   * @param {DropdownItem} item
   */
  async function drillIn(item) {
    if (isSliding || !item.children?.length) return
    const previousDepth = depth
    // A TV remote or keyboard in the menu moves on to the submenu's first row, and Back returns to the row that opened it: focus
    // stayed on the row slid away to the left, so Up/Down did nothing (TV walk of 3 Dec). Which row opened it is kept on the level.
    const hadFocus = !!panelEl?.contains(document.activeElement)
    const opener = hadFocus ? slideItems(previousDepth).indexOf(/** @type {HTMLElement} */ (document.activeElement)) : -1
    stack = [...stack, { label: item.label, items: item.children, opener }]
    const newDepth = stack.length - 1
    isSliding = true

    await tick()
    if (!isOpen || !trackEl) {
      isSliding = false
      return
    }
    depth = newDepth
    headerDepth = newDepth
    if (compact) {
      measureContentWidth(newDepth)
      position()
    }

    animateTransition({
      fromX: -(previousDepth * renderPanelWidth),
      toX: -(newDepth * renderPanelWidth),
      fromListHeight: listHeight,
      toListHeight: measureListHeight(newDepth),
      fromHeaderHeight: headerHeight,
      toHeaderHeight: targetHeaderHeight(newDepth),
      onComplete: () => {
        isSliding = false
        position()
        if (hadFocus && isOpen && depth === newDepth) focusRow(newDepth)
      }
    })
  }

  /**
   * Pops the current submenu off the stack and animates the panel sliding back.
   *
   * @param {boolean} [hadFocus] Whether a remote or keyboard was in the menu, so focus goes back to the row that opened the submenu.
   */
  function drillBack(hadFocus = !!panelEl?.contains(document.activeElement)) {
    if (isSliding || depth === 0) return
    const previousDepth = depth
    const opener = stack[previousDepth]?.opener ?? -1
    const newDepth = depth - 1
    depth = newDepth
    if (newDepth > 0 || title) headerDepth = newDepth
    isSliding = true

    animateTransition({
      fromX: -(previousDepth * renderPanelWidth),
      toX: -(newDepth * renderPanelWidth),
      fromListHeight: listHeight,
      toListHeight: measureListHeight(newDepth),
      fromHeaderHeight: headerHeight,
      toHeaderHeight: targetHeaderHeight(newDepth),
      onComplete: () => {
        headerDepth = newDepth
        stack = stack.slice(0, newDepth + 1)
        isSliding = false
        position()
        // Before the submenu's rows are removed, so focus never drops to the page behind the menu.
        if (hadFocus && isOpen && depth === newDepth) focusRow(newDepth, opener)
      }
    })
  }

  /**
   * The rows of the level at the given stack index, in order.
   *
   * @param {number} stackIndex
   * @returns {HTMLElement[]}
   */
  function slideItems(stackIndex) {
    const slide = trackEl?.querySelectorAll(':scope > .nd-slide')[stackIndex]
    return slide ? [...slide.querySelectorAll('.nd-item')] : []
  }

  /**
   * Focuses the row at `index` of the level at the given stack index if it can take focus, else that level's first enabled row,
   * else the Back button.
   *
   * @param {number} stackIndex
   * @param {number} [index]
   */
  function focusRow(stackIndex, index = -1) {
    const rows = slideItems(stackIndex)
    /** @type {HTMLElement | null | undefined} */
    const target = (rows[index]?.tabIndex === 0 ? rows[index] : rows.find(row => row.tabIndex === 0)) ?? panelEl?.querySelector('.nd-back')
    target?.focus({ preventScroll: true })
  }

  /**
   * Animates the panel slide and card resize in lockstep.
   * The track uses the Web Animations API (compositor-thread, no JS per frame).
   * The height values use a rAF loop since they drive Svelte reactive bindings.
   *
   * @param {{ fromX: number, toX: number, fromListHeight: number, toListHeight: number, fromHeaderHeight: number, toHeaderHeight: number, onComplete: function }} options
   */
  function animateTransition({ fromX, toX, fromListHeight, toListHeight, fromHeaderHeight, toHeaderHeight, onComplete }) {
    if (!trackEl || simpleTransition) {
      listHeight = toListHeight
      headerHeight = toHeaderHeight
      if (trackEl) trackEl.style.transform = `translateX(${toX}rem)`
      position()
      onComplete?.()
      return
    }
    if (activeAnimation) {
      try { activeAnimation.cancel() } catch {}
      activeAnimation = null
    }
    if (activeRaf) {
      cancelAnimationFrame(activeRaf)
      activeRaf = 0
    }
    const animate = trackEl.animate(
      [{ transform: `translateX(${fromX}rem)` }, { transform: `translateX(${toX}rem)` }],
      { duration: ANIMATION_MS, easing: 'cubic-bezier(.25, 1, .5, 1)', fill: 'forwards' })
    activeAnimation = animate

    const start = performance.now()
    /** @param {DOMHighResTimeStamp} now */
    const frame = (now) => {
      if (!isOpen || !trackEl || activeAnimation !== animate) return
      const elapsed = Math.min((now - start) / ANIMATION_MS, 1)
      const eased = 1 - Math.pow(1 - elapsed, 3) // cubic-out matching the WAAPI curve above
      listHeight = fromListHeight + (toListHeight - fromListHeight) * eased
      headerHeight = fromHeaderHeight + (toHeaderHeight - fromHeaderHeight) * eased
      position()
      if (elapsed < 1) {
        activeRaf = requestAnimationFrame(frame)
      } else {
        activeRaf = 0
        listHeight = toListHeight
        headerHeight = toHeaderHeight
        trackEl.style.transform = `translateX(${toX}rem)`
        try { animate.cancel() } catch {}
        if (activeAnimation === animate) activeAnimation = null
        onComplete?.()
      }
    }
    activeRaf = requestAnimationFrame(frame)
  }

  /**
   * Filters a panels items array, removing separators that have no
   * visible non-separator item on either side, and collapsing consecutive ones.
   *
   * @param {DropdownItem[]} items
   * @returns {DropdownItem[]}
   */
  function filterItems(items) {
    return items.filter((item, index) => {
      if (item.type !== 'separator') return true
      return (items.slice(0, index).findLast(_item => _item.type !== 'separator')) !== undefined && (items.slice(index + 1).find(_item => _item.type !== 'separator')) !== undefined
    })
  }

  /**
   * Handles item selection. Drills in if the item has children,
   * calls onSelect and closes if it's a leaf, or ignores display-only items.
   *
   * @param {DropdownItem} item
   */
  function pick(item) {
    if (item.disabled || item.type === 'separator') return
    if (item.children?.length) {
      drillIn(item)
      return
    }
    if (item.onSelect) item.onSelect()
    if (item.close) close()
  }

  /**
   * Closes the panel when a pointerdown fires outside both the panel and trigger.
   *
   * @param {PointerEvent} event
   */
  function onOutsideClick(event) {
    if (!panelEl || panelEl.contains(event.target) || triggerWrapEl.contains(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    swallowOutsideTap()
    close()
  }

  /**
   * Escape navigates back one level, or closes the panel if already at root.
   *
   * @param {KeyboardEvent} event
   */
  function onEscapeKey(event) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
    depth > 0 ? drillBack() : close()
  }

  /**
   * Handles keyboard navigation for a menu item.
   *
   * @param {KeyboardEvent} event
   * @param {DropdownItem} item
   */
  function onKey(event, item) {
    if ((SUPPORTS.isAndroid && event.key === 'Enter') || event.key === ' ') {
      event.preventDefault()
      pick(item)
    } else if (event.key === 'ArrowRight' && item.children?.length) {
      // Kept from the page's arrow handling too, or the remote's focus also moved and skipped the submenu's first row (3 Dec).
      event.preventDefault()
      event.stopPropagation()
      drillIn(item)
    } else if (event.key === 'ArrowLeft' && depth !== 0) {
      event.preventDefault()
      event.stopPropagation()
      drillBack()
    }
  }

  function isKeyFocus (el) {
    if (SUPPORTS.isTV || (typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav'))) return true
    try {
      return !!el?.matches?.(':focus-visible')
    } catch {
      return false
    }
  }

  onDestroy(() => {
    clearClickSuppressor()
    close()
  })

  function syncTriggerTabIndex () {
    if (!triggerWrapEl) return
    const hasInnerControl = Boolean(triggerWrapEl.querySelector('button, a[href], input, [tabindex]'))
    triggerWrapEl.tabIndex = hasInnerControl ? -1 : 0
  }

  // A trigger that is itself a control (a button in the slot) is the one focus stop: the wrapping button was a second one, so a TV
  // remote stopped twice on the same quality menu (TV walk of 3 Dec). Sync on mount & updates so dynamically enabled buttons
  // (e.g. ReleaseSearch `More` tabs) never leave a phantom focus stop on the wrapper.
  onMount(syncTriggerTabIndex)
  afterUpdate(syncTriggerTabIndex)
</script>

<button type='button' bind:this={triggerWrapEl} class='nd-trigger-wrap d-inline-flex align-items-center bg-transparent border-0 p-0 pointer h-full' title={triggerTitle} use:click={toggle}>
  <slot {isOpen} {toggle} />
</button>

{#if isOpen}
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <div
      bind:this={panelEl}
      class='nd-panel position-absolute z-30 cursor-default not-reactive'
      class:nd-measuring={!positioned}
      style={panelStyle}
      style:--panel-color={panelColor}
      role='dialog'
      aria-modal='true'
      aria-label={stack[depth]?.label ?? title}
      in:fadeIn={{ startScale: simpleTransition ? 1 : .95, duration: SUPPORTS.isTV ? 0 : (simpleTransition ? 100 : 150) }}
      out:fadeOut={{ endScale: 1, duration: SUPPORTS.isTV ? 0 : (simpleTransition ? 90 : 120) }}
      on:introstart={(e) => { e.currentTarget.style.pointerEvents = '' }}
      on:outrostart={(e) => { e.currentTarget.style.pointerEvents = 'none' }}
      on:click|stopPropagation
      on:pointerup|stopPropagation
      on:pointerleave|stopPropagation
      on:keydown={(e) => { if (e.key === 'Enter') e.stopPropagation() }}
      on:contextmenu|stopPropagation>
    <div
        class='nd-caret position-absolute pointer-events-none'
        class:nd-caret-top={caretVertical && !caretTop}
        class:nd-caret-bottom={caretVertical && caretTop}
        class:nd-caret-left={!caretVertical && !caretLeft}
        class:nd-caret-right={!caretVertical && caretLeft}
        style={caretStyle}
        aria-hidden='true'
    />
    <div class='nd-card w-full rounded-5 overflow-hidden mw-0 {$$restProps.class}' class:nd-compact={compact}>
      <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
      <div class='nd-header d-flex align-items-center overflow-hidden flex-shrink-0 mw-0 {compact ? `pr-10 pl-5` : `pr-20 pl-10`}' class:pointer={headerDepth !== 0} style='height: {headerHeight}rem; opacity: {headerHeight / HEADER_HEIGHT};' on:click={() => { if (headerDepth !== 0) drillBack(false) }}>
        {#if headerDepth !== 0}
          <!-- Back pressed with a remote or keyboard puts focus on the row that opened the submenu; a mouse click moves no focus (3 Dec). -->
          <button type='button' class='nd-back tv-focus-pill d-flex align-items-center justify-content-center border-0 rounded bg-transparent pointer flex-shrink-0 p-0' use:click={(e) => { const keyed = isKeyFocus(e?.currentTarget); e?.currentTarget?.blur?.(); drillBack(keyed) }} title='Back' aria-label='Back' style='transform: scale({headerHeight / HEADER_HEIGHT});'>
            <ChevronLeft size={compact ? '1.8rem' : '2rem'} strokeWidth='2.5' />
          </button>
        {/if}
        <span class='nd-title {compact ? `ml-5` : `font-size-18 ml-10`} font-weight-medium text-dropdown text-truncate flex-1 mw-0' style='transform: scaleY({headerHeight / HEADER_HEIGHT}); transform-origin: center center;'>{stack[headerDepth]?.label ?? title}</span>
      </div>
      <div class='nd-rule flex-shrink-0' style='opacity: {headerHeight / HEADER_HEIGHT};' />
      <div bind:this={portEl} class='nd-port mw-0' style='height: {listHeight > renderPanelHeight ? renderPanelHeight : listHeight}rem;'>
        <div bind:this={trackEl} class='nd-track d-flex align-items-start will-transform' style='width: {stack.length * renderPanelWidth}rem;'>
          {#each stack as panel, panelIndex (panelIndex)}
            <div class='nd-slide flex-shrink-0 mw-0' style='width: {renderPanelWidth}rem;' aria-hidden={panelIndex !== depth ? true : undefined} inert={panelIndex !== depth || undefined}>
              <ul role='menu' class='nd-list overflow-y-auto overflow-x-hidden mw-0 py-5 m-0' class:sliding={isSliding} class:nd-fits={listFits}>
                {#each filterItems(panel.items) as item, itemIndex (item.type === 'separator' ? `separator-${itemIndex}` : `${item.label ?? 'item'}-${itemIndex}`)}
                  {#if item.type === 'separator'}
                    <li class='nd-separator my-5 mx-0' role='separator' />
                  {:else if item.type === 'input'}
                    <li class='nd-item tv-focus-flat nd-item-input d-flex align-items-center justify-content-between pointer gap-10 mw-0 {compact ? `` : `px-20 my-5`}' aria-label={item.label} role='menuitem' tabindex={panelIndex !== depth || item.disabled ? -1 : 0}>
                      <span class='nd-item-left d-flex flex-1 align-items-center mw-0 {item.labelCSS ? item.labelCSS : ``}'>
                        {#if item.icon}
                          <span class='nd-icon d-flex align-items-center justify-content-center flex-shrink-0 w-20 h-20' aria-hidden='true'>
                            <svelte:component this={item.icon} size='2rem' strokeWidth='2' />
                          </span>
                        {/if}
                        <span class='nd-label {compact ? `` : `font-size-17`} text-truncate mw-0' class:ml-10={!item.icon && !compact}>{item.label}</span>
                      </span>
                    <input
                      class='nd-input font-size-14 text-right text-truncate'
                      type='text'
                      tabindex={panelIndex !== depth || item.disabled ? -1 : 0}
                      inputmode={item.inputmode}
                      pattern={item.pattern}
                      step={item.step}
                      value={item.value}
                      style='width: {(String(item.value ?? '').length || 1) * 1.2 + 1.6}rem'
                      use:click|stopPropagation
                      on:input|stopPropagation={(/** @type {InputEvent & { currentTarget: HTMLInputElement }} */ event) => {
                        if (item.inputmode === 'numeric' || item.inputmode === 'decimal') {
                          const raw = event.currentTarget.value
                          if (raw.endsWith('-') && raw.length > 1) event.currentTarget.value = String(-parseFloat(raw))
                          else event.currentTarget.value = raw.replace(/(?!^-)[^0-9.]/g, '').replace(/^(-?)0+(\d)/, '$1$2')
                          const value = parseFloat(event.currentTarget.value)
                          if (item.max !== undefined && !isNaN(value) && value > item.max) {
                            event.currentTarget.value = String(item.max)
                            item.onInput?.(String(item.max))
                          } else if (item.min !== undefined && !isNaN(value) && value < item.min) {
                            event.currentTarget.value = String(item.min)
                            item.onInput?.(String(item.min))
                          } else {
                            item.onInput?.(event.currentTarget.value)
                          }
                        } else {
                          item.onInput?.(event.currentTarget.value)
                        }
                        event.currentTarget.style.width = ((event.currentTarget.value.length || 1) * 1.2 + 1.6) + 'rem'
                      }}
                    />
                    </li>
                  {:else}
                    <li class='nd-item tv-focus-flat d-flex align-items-center justify-content-between pointer gap-10 mw-0 {compact ? `` : `px-20 my-5`}' class:disabled={item.disabled} aria-label={item.label} role='menuitem' tabindex={panelIndex !== depth || item.disabled ? -1 : 0} use:click={() => pick(item)} on:keydown={(/** @type {KeyboardEvent} */ event) => onKey(event, item)}>
                      <span class='nd-item-left d-flex flex-1 align-items-center mw-0 {item.labelCSS ? item.labelCSS : ``}'>
                        {#if item.icon}
                          <span class='nd-icon d-flex align-items-center justify-content-center flex-shrink-0 {compact ? `` : `w-20 h-20`}' aria-hidden='true'>
                              <svelte:component this={item.icon} size={compact ? '1.8rem' : '2rem'} strokeWidth='2' />
                          </span>
                        {/if}
                        <span class='nd-label {compact ? `` : `font-size-17`} text-dropdown text-truncate mw-0'>{item.label}</span>
                      </span>
                      <span class='nd-item-right d-flex align-items-center flex-shrink-0'>
                        {#if item.value !== undefined}
                          <span class='nd-value {compact ? `` : `font-size-14`} text-nowrap text-truncate mw-0 {item.valueCSS ? item.valueCSS : ``}' class:text-muted={!item.valueCSS}>{item.value}</span>
                        {/if}
                        {#if item.children?.length}
                          <span class='nd-chevron d-flex align-items-center {item.valueCSS ? item.valueCSS : ``}' class:text-muted={!item.valueCSS} aria-hidden='true'>
                            <ChevronRight size={compact ? '1.8rem' : '1.5rem'} strokeWidth='2' />
                          </span>
                        {/if}
                      </span>
                    </li>
                  {/if}
                {/each}
              </ul>
            </div>
          {/each}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .nd-panel {
    z-index: 65 !important;
    filter: drop-shadow(0 1rem 3.5rem hsla(var(--black-color-hsl), .60)) drop-shadow(0 .5rem 1rem hsla(var(--black-color-hsl), .38));
    max-width: var(--panel-max-width);
  }
  .nd-panel.nd-measuring {
    visibility: hidden;
    pointer-events: none;
  }
  :global(:root.tv) .nd-panel,
  :global(:root.phone) .nd-panel {
    filter: none;
  }
  :global(:root.tv) .nd-card,
  :global(:root.phone) .nd-card {
    box-shadow: 0 1.2rem 3.2rem hsla(var(--black-color-hsl), 0.72);
  }
  .nd-card {
    background: var(--panel-color);
    border: var(--dropdown-menu-border-width) solid var(--dm-dropdown-divider-bg-color);
    box-shadow: var(--dm-dropdown-menu-box-shadow);
  }

  .nd-caret {
    width: 0;
    height: 0;
    transform: translateX(-50%);
  }
  .nd-caret-top {
    border-left: 1.1rem solid transparent;
    border-right: 1.1rem solid transparent;
    border-bottom: 1.1rem solid var(--panel-color);
  }
  .nd-caret-bottom {
    border-left: 1.1rem solid transparent;
    border-right: 1.1rem solid transparent;
    border-top: 1.1rem solid var(--panel-color);
  }
  .nd-caret-left {
    transform: translateY(-50%);
    border-top: 1.1rem solid transparent;
    border-bottom: 1.1rem solid transparent;
    border-right: 1.1rem solid var(--panel-color);
  }
  .nd-caret-right {
    transform: translateY(-50%);
    border-top: 1.1rem solid transparent;
    border-bottom: 1.1rem solid transparent;
    border-left: 1.1rem solid var(--panel-color);
  }

  .nd-back {
    width: 4rem;
    height: 4rem;
    color: var(--dm-base-text-color-light);
    transition: background .12s, color .12s;
  }
  @media (hover: hover) {
    .nd-back:hover {
      background: var(--dm-button-bg-color-hover) !important;
      color: var(--dm-base-text-color) !important;
      outline: none;
    }
  }
  .nd-back:focus-visible {
    background: var(--dm-button-bg-color-hover) !important;
    color: var(--dm-base-text-color) !important;
    outline: none;
  }
  :global(:root.tv) .nd-back {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    transition: transform var(--tv-in, 170ms) var(--tv-ease, ease), background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .nd-back:focus,
  :global(:root.gamepad-nav) .nd-back:focus {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    transform: scale(var(--tv-scale-icon, 1.12)) !important;
  }

  .nd-rule {
    height: var(--dropdown-divider-height);
    background: var(--dm-dropdown-divider-bg-color);
  }

  /* `overflow: clip` prevents Chromium focus/scrollIntoView from shifting `.nd-port.scrollLeft`
     when an item inside a translated `.nd-slide` receives focus (which otherwise blanks the menu). */
  .nd-port {
    overflow: hidden;
    overflow: clip;
  }

  .nd-list {
    list-style: none;
    max-height: var(--list-max-height);
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
  }
  /* A list that fits has no scrollbar at all. */
  .nd-list.nd-fits {
    overflow-y: hidden !important;
  }
  .nd-list.sliding::-webkit-scrollbar-track,
  .nd-list.sliding::-webkit-scrollbar-thumb {
    border: transparent !important;
    background: transparent !important;
  }

  .nd-input {
    background: var(--dm-input-bg-color);
    border: var(--input-border-width) solid var(--dm-input-border-color);
    border-radius: var(--input-border-radius);
    color: var(--dm-base-text-color);
    padding: .4rem .8rem;
    min-width: 4rem;
  }
  .nd-item {
    height: 5.4rem;
    user-select: none;
    outline: none;
    transition: background .1s;
  }
  @media (hover: hover) {
    .nd-item:hover {
      background: var(--dm-dropdown-item-bg-color-hover, hsla(var(--white-color-hsl), .07));
    }
  }
  .nd-item:focus-visible {
    box-shadow: none !important;
    background: var(--dm-dropdown-item-bg-color-hover, hsla(var(--white-color-hsl), .07));
  }
  /* Native Android TV & gamepad Tier 5 menu row focus: crisp solid white inverted row (replaces legacy 0.4rem blue ring). */
  :global(:root.tv) .nd-item:focus,
  :global(:root.gamepad-nav) .nd-item:focus {
    border-radius: var(--base-border-radius, 0.4rem);
  }
  :global(:root.tv) .nd-item:focus .text-dropdown,
  :global(:root.tv) .nd-item:focus :global(.text-white),
  :global(:root.tv) .nd-item:focus .nd-icon,
  :global(:root.gamepad-nav) .nd-item:focus .text-dropdown,
  :global(:root.gamepad-nav) .nd-item:focus :global(.text-white),
  :global(:root.gamepad-nav) .nd-item:focus .nd-icon {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .nd-item:focus .text-muted,
  :global(:root.gamepad-nav) .nd-item:focus .text-muted {
    color: var(--tv-ink-focus-muted) !important;
  }
  /* On a TV the rows stop short of the menu's right edge, so the focused row's ring is whole there ("External Player" lost its right
     side, review of 4 Dec). */
  :global(:root.tv) .nd-list {
    padding-right: .4rem;
  }
  .nd-item.disabled {
    opacity: .34;
    cursor: default;
    pointer-events: none;
  }
  .nd-item-left {
    gap: 1.25rem;
  }
  .nd-item-right {
    gap: .8rem;
  }

  /* `compact`: shares the app's context menu sizing (`common/shiru.css` --ctx-menu-*). */
  .nd-compact {
    border-radius: var(--ctx-menu-radius) !important;
  }
  .nd-compact .nd-list {
    padding: var(--ctx-menu-padding) !important;
    display: flex;
    flex-direction: column;
    gap: var(--ctx-menu-gap);
  }
  .nd-compact .nd-item {
    height: auto;
    min-height: var(--ctx-menu-item-min-height);
    padding: var(--ctx-menu-item-padding);
    border-radius: var(--ctx-menu-item-radius);
    font-size: var(--ctx-menu-font-size);
    font-weight: 500;
    line-height: 1.3;
  }
  .nd-compact .nd-item-left {
    gap: var(--ctx-menu-item-gap);
  }
  .nd-compact .nd-item-right {
    gap: 0.6rem;
  }
  .nd-compact .nd-value {
    font-size: var(--ctx-menu-hint-size);
    font-weight: 400;
  }
  .nd-compact .nd-title {
    font-size: var(--ctx-menu-font-size);
  }
  .nd-compact .nd-back {
    width: 3.4rem;
    height: 3.4rem;
  }
  :global(:root.phone) .nd-compact .nd-back {
    width: var(--phone-touch-min, 36px);
    height: var(--phone-touch-min, 36px);
  }
  .nd-compact .nd-separator {
    margin: 0.45rem 0.6rem !important;
  }

  .nd-header {
    gap: .25rem;
  }

  .nd-icon {
    color: var(--dm-base-text-color-light);
  }

  .nd-separator {
    height: var(--dropdown-divider-height);
    background: var(--dm-dropdown-divider-bg-color);
  }

  .text-dropdown {
    color: var(--dm-dropdown-menu-text-color);
  }
</style>