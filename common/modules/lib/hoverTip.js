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
    if (!text || tip) return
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

  function onEnter (e) {
    if (e.pointerType === 'touch' || !text) return
    clearTimeout(timer)
    const { clientX, clientY } = e
    timer = setTimeout(() => show(clientX, clientY), delay)
  }

  function onMove (e) {
    if (tip) place(e.clientX, e.clientY)
  }

  // Any click means the user has moved on to doing something; a tip left hanging over a
  // context menu they just opened is pure obstruction.
  node.addEventListener('pointerenter', onEnter)
  node.addEventListener('pointermove', onMove)
  node.addEventListener('pointerleave', hide)
  node.addEventListener('pointerdown', hide)

  apply(param)

  return {
    update: apply,
    destroy () {
      hide()
      node.removeEventListener('pointerenter', onEnter)
      node.removeEventListener('pointermove', onMove)
      node.removeEventListener('pointerleave', hide)
      node.removeEventListener('pointerdown', hide)
    }
  }
}
