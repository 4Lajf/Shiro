/**
 * Delayed hover tooltip.
 *
 * The native `title` attribute would be simpler, but it cannot be used here: the cards
 * that need this already set `title` for their own text, and on the seasonal poster a
 * hover opens a preview popup that the OS tooltip renders on top of. This also lets the
 * delay be deliberate — the tip explains something the user is not looking for, so it
 * should appear only once they have clearly settled on the card, not on a pass-through.
 *
 * Usage:
 *   <div use:hoverTip={text}>            // default delay
 *   <div use:hoverTip={{ text, delay }}>
 *
 * Passing a falsy text disables it, so a card with nothing to say costs one comparison.
 *
 * @param {HTMLElement} node
 * @param {string | { text?: string, delay?: number } | null} [param]
 */
/**
 * One popover at a time (owner 2026-11-09: "Do not trigger popover when another popover exists like hovering over the error
 * icon"). A popover is an open menu, a hover card (`role="tooltip"` other than these tips) or anything marked `data-popover`.
 */
const POPOVER = '[role="menu"], [role="tooltip"]:not(.shiru-hover-tip), [data-popover]'

/** Whether a popover other than these tips is on screen. */
export function popoverOpen () {
  return !!document.querySelector(POPOVER)
}

/** Whether the pointer is over something that opens its own popover (`data-popover-trigger`) or over a popover. @param {EventTarget | null} target */
function overPopover (target) {
  return target instanceof Element && !!target.closest(`${POPOVER}, [data-popover-trigger]`)
}

/** Removes every tip on screen, for a popover that is opening. */
export function hideHoverTips () {
  for (const tip of document.querySelectorAll('.shiru-hover-tip')) tip.remove()
}

export function hoverTip (node, param) {
  /** Long enough that it never fires while the pointer is crossing the card. */
  const DEFAULT_DELAY = 1400
  const GAP = 8

  let text = ''
  let delay = DEFAULT_DELAY
  let timer = null
  /** @type {HTMLElement | null} */
  let tip = null

  function apply (next) {
    if (typeof next === 'string' || next == null) {
      text = String(next || '')
      delay = DEFAULT_DELAY
    } else {
      text = String(next.text || '')
      delay = Number(next.delay) > 0 ? Number(next.delay) : DEFAULT_DELAY
    }
    // Text can change while the tip is up (the preference was just reset from the menu
    // underneath it); an open tip showing the old value would be actively misleading.
    if (tip) {
      if (!text) hide()
      else tip.textContent = text
    }
  }

  function place (x, y) {
    if (!tip) return
    const rect = tip.getBoundingClientRect()
    // Flip rather than clamp: a tip pinned to the edge covers the thing it describes.
    const left = x + GAP + rect.width > window.innerWidth ? x - GAP - rect.width : x + GAP
    const top = y + GAP + rect.height > window.innerHeight ? y - GAP - rect.height : y + GAP
    tip.style.left = `${Math.max(GAP, left)}px`
    tip.style.top = `${Math.max(GAP, top)}px`
  }

  function show (x, y) {
    if (!text || tip || popoverOpen()) return
    // A title tip drawn by `installTitleTips` gives way to this one.
    for (const other of document.querySelectorAll('.shiru-hover-tip[data-shiru-global-tip]')) other.remove()
    tip = document.createElement('div')
    tip.className = 'shiru-hover-tip'
    tip.setAttribute('role', 'tooltip')
    tip.textContent = text
    document.body.appendChild(tip)
    place(x, y)
  }

  function hide () {
    clearTimeout(timer)
    timer = null
    if (tip?.parentNode) tip.parentNode.removeChild(tip)
    tip = null
  }

  let x = 0
  let y = 0
  /** Clicked since the pointer came in: no tip until it leaves. */
  let clicked = false

  function onEnter (e) {
    if (e.pointerType === 'touch' || !text) return
    clearTimeout(timer)
    clicked = false
    x = e.clientX
    y = e.clientY
    if (!overPopover(e.target)) timer = setTimeout(() => show(x, y), delay)
  }

  function onMove (e) {
    x = e.clientX
    y = e.clientY
    // Over a part of the card with its own popover (the poster's AutoGrab mark): no tip, and the wait starts again on leaving it.
    if (overPopover(e.target)) {
      hide()
      return
    }
    if (tip) place(x, y)
    else if (!timer && !clicked && text && e.pointerType !== 'touch') timer = setTimeout(() => show(x, y), delay)
  }

  function onDown () {
    clicked = true
    hide()
  }

  // Any click means the user has moved on to doing something; a tip left hanging over a
  // context menu they just opened is pure obstruction.
  node.addEventListener('pointerenter', onEnter)
  node.addEventListener('pointermove', onMove)
  node.addEventListener('pointerleave', hide)
  node.addEventListener('pointerdown', onDown)

  apply(param)

  return {
    update: apply,
    destroy () {
      hide()
      node.removeEventListener('pointerenter', onEnter)
      node.removeEventListener('pointermove', onMove)
      node.removeEventListener('pointerleave', hide)
      node.removeEventListener('pointerdown', onDown)
    }
  }
}

/** Marks a tip drawn by `installTitleTips`, so a `hoverTip` action's own tip can replace it. */
const GLOBAL_TIP = 'data-shiru-global-tip'
/** Where a `title` goes once the native tooltip is taken away from it. */
const TITLE_STASH = 'data-shiru-tip'

/**
 * Every native `title` tooltip in the app, drawn as the styled tip instead (owner 2026-11-01: "remove the native unstyled
 * tooltips from every point of the app").
 *
 * One delegated listener for the whole document rather than an action on each element: a `title` can come from any
 * component, including ones that set it later. On hover the element's `title` moves to `data-shiru-tip` (so Chromium never
 * draws its own box) and the same `.shiru-hover-tip` the `hoverTip` action uses appears after a short delay. A `title` a
 * component writes again later is picked up on the next hover. A `hoverTip` action's tip wins over this one.
 * @returns {() => void} uninstall
 */
export function installTitleTips () {
  const DELAY = 450
  const GAP = 8
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  /** @type {HTMLElement | null} */
  let tip = null
  /** @type {Element | null} */
  let owner = null
  let x = 0
  let y = 0

  /** @param {Element} el */
  function textOf (el) {
    const title = el.getAttribute('title')
    if (title != null) {
      if (title.trim()) el.setAttribute(TITLE_STASH, title)
      el.removeAttribute('title')
    }
    return el.getAttribute(TITLE_STASH) || ''
  }

  function place () {
    if (!tip) return
    const rect = tip.getBoundingClientRect()
    const left = x + GAP + rect.width > window.innerWidth ? x - GAP - rect.width : x + GAP
    const top = y + GAP + rect.height > window.innerHeight ? y - GAP - rect.height : y + GAP
    tip.style.left = `${Math.max(GAP, left)}px`
    tip.style.top = `${Math.max(GAP, top)}px`
  }

  function show () {
    timer = null
    if (!owner || !owner.isConnected) return
    // An element's own hoverTip is up: it says more than a title does. Another popover is up: one at a time.
    if (document.querySelector(`.shiru-hover-tip:not([${GLOBAL_TIP}])`) || popoverOpen()) return
    const text = owner.getAttribute(TITLE_STASH)
    if (!text) return
    tip = document.createElement('div')
    tip.className = 'shiru-hover-tip'
    tip.setAttribute('role', 'tooltip')
    tip.setAttribute(GLOBAL_TIP, '')
    tip.textContent = text
    document.body.appendChild(tip)
    place()
  }

  function hide () {
    if (timer) clearTimeout(timer)
    timer = null
    tip?.remove()
    tip = null
    owner = null
  }

  /** @param {PointerEvent} e */
  function onOver (e) {
    if (e.pointerType === 'touch') return
    const target = /** @type {Element | null} */ (e.target instanceof Element ? e.target : null)
    // Always strip the native title first, even where no tip is shown, so Chromium has nothing to draw.
    const el = target?.closest(`[title], [${TITLE_STASH}]`) || null
    if (el && el.hasAttribute('title')) textOf(el)
    if (el === owner) return
    hide()
    if (!el || !el.getAttribute(TITLE_STASH)) return
    owner = el
    x = e.clientX
    y = e.clientY
    timer = setTimeout(show, DELAY)
  }

  /** @param {PointerEvent} e */
  function onMove (e) {
    x = e.clientX
    y = e.clientY
    if (tip) place()
  }

  /** @param {PointerEvent} e */
  function onOut (e) {
    if (!owner) return
    const to = /** @type {Node | null} */ (e.relatedTarget)
    if (!to || !owner.contains(to)) hide()
  }

  document.addEventListener('pointerover', onOver, true)
  document.addEventListener('pointermove', onMove, true)
  document.addEventListener('pointerout', onOut, true)
  document.addEventListener('pointerdown', hide, true)
  document.addEventListener('wheel', hide, { capture: true, passive: true })
  document.addEventListener('keydown', hide, true)
  window.addEventListener('blur', hide)
  return () => {
    hide()
    document.removeEventListener('pointerover', onOver, true)
    document.removeEventListener('pointermove', onMove, true)
    document.removeEventListener('pointerout', onOut, true)
    document.removeEventListener('pointerdown', hide, true)
    document.removeEventListener('wheel', hide, true)
    document.removeEventListener('keydown', hide, true)
    window.removeEventListener('blur', hide)
  }
}
