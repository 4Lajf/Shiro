/**
 * Dynamic top/bottom scroll-edge fade controller for mobile sheets and scrollable drawers.
 * Ported from lycoris-cafe-v2 `Dialog.svelte` (`updateBodyFade`), kept WebView 80+ safe.
 */

/**
 * Compute whether top/bottom scroll-edge fades should show.
 * @param {number} scrollTop
 * @param {number} scrollHeight
 * @param {number} clientHeight
 * @param {number} [threshold=2]
 * @returns {{ top: boolean, bottom: boolean }}
 */
export function computeScrollFade (scrollTop, scrollHeight, clientHeight, threshold = 2) {
  if (!Number.isFinite(clientHeight) || clientHeight <= 0) return { top: false, bottom: false }
  const maxScroll = scrollHeight - clientHeight
  if (!Number.isFinite(maxScroll) || maxScroll <= threshold) return { top: false, bottom: false }
  return {
    top: scrollTop > threshold,
    bottom: scrollTop < maxScroll - threshold
  }
}

/**
 * Svelte action placed on a scrollable container; toggles `data-fade-top` and `data-fade-bottom`
 * on `opts.wrapper || node.parentElement || node` whenever scroll position or content size changes.
 * @param {HTMLElement} node
 * @param {{ active?: boolean, wrapper?: HTMLElement | null, threshold?: number }} [opts]
 */
export function scrollFade (node, opts = {}) {
  let active = opts?.active !== false
  let threshold = typeof opts?.threshold === 'number' ? opts.threshold : 2
  let wrapper = opts?.wrapper || node.parentElement || node
  let rafId = 0

  function setFlags (top, bottom) {
    if (!wrapper) return
    if (top) wrapper.setAttribute('data-fade-top', '')
    else wrapper.removeAttribute('data-fade-top')
    if (bottom) wrapper.setAttribute('data-fade-bottom', '')
    else wrapper.removeAttribute('data-fade-bottom')
  }

  function sync () {
    if (!active) {
      setFlags(false, false)
      return
    }
    const { top, bottom } = computeScrollFade(node.scrollTop, node.scrollHeight, node.clientHeight, threshold)
    setFlags(top, bottom)
  }

  function scheduleSync () {
    sync()
    if (typeof requestAnimationFrame === 'function') {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        rafId = 0
        sync()
      })
    }
  }

  node.addEventListener('scroll', sync, { passive: true })
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null
  resizeObserver?.observe(node)
  const mutationObserver = typeof MutationObserver === 'function' ? new MutationObserver(sync) : null
  mutationObserver?.observe(node, { childList: true, subtree: true })
  if (typeof window !== 'undefined') window.addEventListener('resize', sync)
  scheduleSync()

  return {
    update (next = {}) {
      const nextWrapper = next?.wrapper || node.parentElement || node
      if (nextWrapper !== wrapper) {
        setFlags(false, false)
        wrapper = nextWrapper
      }
      active = next?.active !== false
      threshold = typeof next?.threshold === 'number' ? next.threshold : 2
      scheduleSync()
    },
    destroy () {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      node.removeEventListener('scroll', sync)
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      if (typeof window !== 'undefined') window.removeEventListener('resize', sync)
      setFlags(false, false)
    }
  }
}
