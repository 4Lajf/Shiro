/**
 * Text that does not fit its place moves so it can be read to the end, and goes back (`use:cutText` on the element that cuts it).
 *
 * One line moves sideways; a text of two lines or more keeps its lines and moves up. Only text that is really cut moves; the "…"
 * is there while it rests and gone while it moves. Phone and PC: while the whole element is on the screen. TV: only in the focused
 * card or row (`use:cutText={'.row'}` names the row where the focus sits on a button beside the text).
 *
 * The moving box lives in a shadow root around a <slot>, made the first time a text moves. Svelte's own nodes, the words a screen
 * reader gets, `textContent` and selecting stay as they are, and a re-rendered class or style cannot undo the movement. A shadow
 * root is possible on div, span, p and h1-h6 (not on button, a, strong, li, code or td: put a span inside those).
 *
 * All texts share one IntersectionObserver, one ResizeObserver, one MutationObserver and one timer. A cycle costs one layout when
 * it starts and one when it ends; between them the compositor moves the box (transform only).
 */
import { SUPPORTS } from '@/modules/support.js'
import { movingText } from './hoverTip.js'

/** Rest before each cycle, and at the end of the text. */
export const WAIT_MS = 1500
/** One line moves this many times its own letter height each second, so short and long texts read at one speed. */
const EM_PER_SECOND = 2.6
/** Several lines: one more line each time this has passed, and how long its move takes. */
const MS_PER_LINE = 1700
const LINE_MOVE_MS = 450
const BACK_FASTER = 2.5
const SCROLL_QUIET_MS = 300
/** How often a moving text is checked for a dialog, menu or player that came over it. */
const GUARD_MS = 400
/** A focused element with more texts than this is a page or a list, not a card. */
const TV_CARD_TEXTS = 8
const SHELL = '.router-slot, .content-wrapper, .page-wrapper'

const px = (value) => parseFloat(value) || 0

/**
 * How an element cuts its text: 'line' (moves sideways), 'lines' (moves up) or '' when all of it is seen.
 * @param {any} host
 * @param {any} style its computed style
 */
export function cutKind (host, style) {
  if (!host.clientWidth || !host.clientHeight) return ''
  if (/flex|grid/.test(style.display)) return ''
  if (/^(nowrap|pre)$/.test(style.whiteSpace)) return host.scrollWidth > host.clientWidth + 1 ? 'line' : ''
  const line = px(style.lineHeight) || px(style.fontSize) * 1.2
  // Letters reach a little past a tight line height: less than half a line is not a cut text.
  if (!line || host.scrollHeight - host.clientHeight < line * 0.6) return ''
  const seen = Math.round((host.clientHeight - px(style.paddingTop) - px(style.paddingBottom)) / line)
  return seen <= 1 ? 'line' : 'lines'
}

/**
 * One cycle: to the end, a rest there, and back. One line glides; several lines go up one whole line at a time, so the lines are
 * whole nearly all the time (a steady slide showed halves of two lines).
 * @param {'line' | 'lines'} kind
 * @param {number} distance in pixels
 * @param {any} style the element's computed style
 */
export function cutCycle (kind, distance, style) {
  const size = px(style.fontSize) || 16
  const at = (shift) => kind === 'line' ? `translate3d(${-shift}px, 0, 0)` : `translate3d(0, ${-shift}px, 0)`
  /** @type {Array<{ time: number, shift: number, easing?: string }>} */
  const stops = [{ time: 0, shift: 0 }]
  let time = 0
  if (kind === 'line') {
    time = distance / (size * EM_PER_SECOND) * 1000
    stops.push({ time, shift: distance })
  } else {
    const steps = Math.max(1, Math.round(distance / (px(style.lineHeight) || size * 1.2)))
    for (let step = 1; step <= steps; step++) {
      stops[stops.length - 1].easing = 'ease-in-out'
      time += LINE_MOVE_MS
      stops.push({ time, shift: distance * step / steps })
      if (step < steps) stops.push({ time: time += MS_PER_LINE - LINE_MOVE_MS, shift: distance * step / steps })
    }
  }
  const back = kind === 'line' ? time / BACK_FASTER : LINE_MOVE_MS
  stops.push({ time: time += WAIT_MS, shift: distance, easing: 'ease-in-out' }, { time: time += back, shift: 0 })
  return {
    duration: time,
    keyframes: stops.map((stop) => ({ transform: at(stop.shift), offset: stop.time / time, easing: stop.easing || 'linear' }))
  }
}

const REST_CSS = '.t{display:contents}'
function movingCss (kind, style) {
  // The computed height keeps its fractions, so nothing below the text moves by part of a pixel.
  const height = px(style.height) ? `height:${style.height}!important;` : ''
  const clamped = /^(nowrap|pre)$/.test(style.whiteSpace) ? '' : 'display:block!important;-webkit-line-clamp:none!important;'
  const nowrap = kind === 'line' ? 'white-space:nowrap!important;' : ''
  return `:host{${height}${clamped}${nowrap}text-overflow:clip!important}.t{display:${kind === 'line' ? 'inline-block' : 'block'}}`
}

function hasVisibleFill (color) {
  if (!color || color === 'transparent') return false
  const rgba = /^rgba?\(([^)]+)\)$/i.exec(color.trim())
  if (rgba) {
    const parts = rgba[1].split(/[,\s/]+/).filter(Boolean)
    if (parts.length >= 4 && parseFloat(parts[3]) === 0) return false
  }
  return true
}

function coversVisually (el, style) {
  if (hasVisibleFill(style.backgroundColor)) return true
  if (style.backgroundImage && style.backgroundImage !== 'none') return true
  if (style.backdropFilter && style.backdropFilter !== 'none') return true
  return el.tagName === 'IMG' || el.tagName === 'VIDEO' || el.tagName === 'CANVAS'
}

/** Something that is not part of the same card lies over the text, or the text is off the screen or faded out. */
function outOfSight (host) {
  if (host.isConnected === false) return true
  if (typeof host.checkVisibility === 'function') {
    if (!host.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return true
  } else {
    for (let el = host; el; el = el.parentElement) {
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || parseFloat(style.opacity) === 0) return true
    }
  }
  const box = host.getBoundingClientRect()
  if (box.width <= 0 || box.height <= 0) return true
  const top = document.elementFromPoint(box.left + Math.min(box.width / 2, 24), box.top + box.height / 2)
  if (!top) return true
  let el = top
  let opaque = false
  for (; el && !el.contains(host); el = el.parentElement) {
    if (/^(dialog|alertdialog|menu|listbox)$/.test(el.getAttribute('role') || '')) return true
    const style = getComputedStyle(el)
    if (/fixed|sticky/.test(style.position)) return true
    if (coversVisually(el, style)) opaque = true
    if (style.position === 'absolute' && opaque) return true
  }
  if (!el || el === document.body || el === document.documentElement) return el !== top
  return el !== top && el.matches(SHELL)
}

function createMover () {
  /** @type {Map<any, any>} every element with the action */
  const texts = new Map()
  /** The ones that may move: whole on the screen, or in the TV's focused card. */
  const watched = new Set()
  const moving = new Set()
  const changed = new Set()
  const onTv = SUPPORTS.isTV || document.documentElement.classList.contains('tv')
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const now = () => performance.now()
  let timer = null
  let frame = 0
  let letGo = false
  /** @type {any} what was scrolled last, and until when it counts as being scrolled */
  let scroller = null
  let quietAt = 0

  const beingScrolled = (host) => now() < quietAt && !!scroller && scroller !== host && scroller.contains(host)
  const beingSelected = (host) => {
    const selection = document.getSelection()
    return !!selection && !selection.isCollapsed && selection.containsNode(host, true)
  }

  function rest (text) {
    if (!text.run) return
    text.run.onfinish = null
    text.run.cancel()
    text.run = null
    text.sheet.textContent = REST_CSS
    moving.delete(text)
    movingText.delete(text.host)
  }

  /** Looks again whether the text is cut; a text that already waits keeps its turn. */
  function look (text) {
    if (text.run) return
    text.kind = cutKind(text.host, getComputedStyle(text.host))
    if (!text.kind) text.due = Infinity
    else if (text.due === Infinity) text.due = now() + WAIT_MS
  }

  function prepare (text) {
    if (text.box) return true
    try {
      const root = text.host.shadowRoot || text.host.attachShadow({ mode: 'open' })
      root.textContent = ''
      text.sheet = document.createElement('style')
      text.sheet.textContent = REST_CSS
      text.box = document.createElement('span')
      text.box.className = 't'
      text.box.appendChild(document.createElement('slot'))
      root.appendChild(text.sheet)
      root.appendChild(text.box)
      return true
    } catch (error) {
      console.warn('cutText needs a div, span, p or heading', text.host, error)
      forget(text.host)
      return false
    }
  }

  const room = (text, style) => text.kind === 'line'
    ? text.host.clientWidth - px(style.paddingLeft) - px(style.paddingRight)
    : text.host.clientHeight - px(style.paddingTop) - px(style.paddingBottom)
  const reach = (text) => text.kind === 'line' ? text.box.offsetWidth : text.box.offsetHeight

  /** All that start together are first read, then written, then read once more: two layouts for the lot. */
  function start (ready) {
    const going = []
    for (const text of ready) {
      const style = getComputedStyle(text.host)
      text.kind = cutKind(text.host, style)
      if (!text.kind) { text.due = Infinity; continue }
      going.push({ text, css: movingCss(text.kind, style), style })
    }
    const set = going.filter(({ text, css }) => {
      if (!prepare(text)) return false
      text.sheet.textContent = css
      return true
    })
    const runs = set.map(({ text, style }) => {
      text.distance = reach(text) - room(text, style)
      return { text, cycle: text.distance > 1 ? cutCycle(text.kind, text.distance, style) : null }
    })
    for (const { text, cycle } of runs) {
      if (!cycle) { text.sheet.textContent = REST_CSS; text.due = Infinity; continue }
      text.run = text.box.animate(cycle.keyframes, { duration: cycle.duration })
      text.run.onfinish = () => { rest(text); text.due = now() + WAIT_MS; plan() }
      moving.add(text)
      movingText.add(text.host)
    }
  }

  function tick () {
    timer = null
    if (reduced.matches || document.hidden) {
      for (const text of [...moving]) rest(text)
      return
    }
    const time = now()
    for (const text of [...moving]) {
      if (outOfSight(text.host)) {
        rest(text)
        text.due = time + WAIT_MS
      } else if (beingScrolled(text.host) || beingSelected(text.host)) text.run.pause()
      else if (text.run.playState === 'paused') text.run.play()
    }
    const ready = []
    for (const text of watched) {
      if (text.run || text.due > time) continue
      if (beingScrolled(text.host) || beingSelected(text.host) || outOfSight(text.host)) text.due = time + WAIT_MS
      else ready.push(text)
    }
    if (ready.length) start(ready)
    plan()
  }

  function plan () {
    let next = moving.size ? now() + GUARD_MS : Infinity
    for (const text of watched) if (!text.run && text.due < next) next = text.due
    clearTimeout(timer)
    timer = next === Infinity || reduced.matches || document.hidden ? null : setTimeout(tick, Math.max(16, next - now()))
  }

  const resized = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const text = texts.get(target)
      if (!text || !watched.has(text)) continue
      const size = [text.host.offsetWidth, text.host.offsetHeight]
      if (text.run) {
        if (Math.abs(size[0] - text.size[0]) <= 1 && Math.abs(size[1] - text.size[1]) <= 1) continue
        rest(text)
        text.due = Infinity
      }
      text.size = size
      look(text)
    }
    plan()
  })

  const reworded = new MutationObserver((records) => {
    for (const { target } of records) {
      for (let el = target; el; el = el.parentNode) {
        const text = texts.get(el)
        if (text) { changed.add(text); break }
      }
    }
    if (changed.size) lookLater()
  })
  const wording = { characterData: true, childList: true, subtree: true }

  function lookLater () {
    if (!frame) frame = requestAnimationFrame(lookNow)
  }
  function lookNow () {
    frame = 0
    if (letGo) watchWordsAgain()
    for (const text of changed) {
      if (!watched.has(text)) continue
      if (text.run) {
        // A counter in the line ticks on without sending the text back to its start.
        if (Math.abs(reach(text) - room(text, getComputedStyle(text.host)) - text.distance) <= 2) continue
        rest(text)
        text.due = Infinity
      }
      look(text)
    }
    changed.clear()
    plan()
  }

  function watch (text) {
    if (watched.has(text)) return
    watched.add(text)
    text.due = Infinity
    text.size = [text.host.offsetWidth, text.host.offsetHeight]
    // Its first call comes after the next layout and looks whether the text is cut.
    resized.observe(text.host)
    reworded.observe(text.host, wording)
  }
  function unwatch (text) {
    if (!watched.delete(text)) return false
    rest(text)
    resized.unobserve(text.host)
    return true
  }
  /** A MutationObserver can only let go of everything at once. */
  function watchWordsAgain () {
    letGo = false
    reworded.disconnect()
    for (const text of watched) reworded.observe(text.host, wording)
  }

  function forget (host) {
    const text = texts.get(host)
    if (!text) return
    texts.delete(host)
    seen?.unobserve(host)
    changed.delete(text)
    // A page that goes away takes many texts with it: once for all of them.
    if (unwatch(text)) { letGo = true; lookLater() }
  }

  const seen = onTv
    ? null
    : new IntersectionObserver((entries) => {
      let left = false
      for (const entry of entries) {
        const text = texts.get(entry.target)
        if (!text) continue
        // A card that only half shows because its row goes on does not move.
        if (entry.isIntersecting && entry.intersectionRatio >= 0.98) watch(text)
        else left = unwatch(text) || left
      }
      if (left) watchWordsAgain()
      plan()
    }, { threshold: [0, 0.98] })

  const inFocus = (text, focus) => focus.contains(text.host) || text.host.contains(focus) || !!(text.row && text.host.closest(text.row)?.contains(focus))

  function followFocus (focus = document.activeElement) {
    const near = []
    if (focus && focus !== document.body && focus !== document.documentElement) {
      for (const text of texts.values()) {
        if (inFocus(text, focus)) near.push(text)
      }
    }
    const next = new Set(near.length > TV_CARD_TEXTS ? [] : near)
    let left = false
    for (const text of [...watched]) if (!next.has(text)) left = unwatch(text) || left
    if (left) watchWordsAgain()
    for (const text of next) watch(text)
    plan()
  }

  document.addEventListener('scroll', (event) => {
    scroller = event.target
    quietAt = now() + SCROLL_QUIET_MS
    for (const text of moving) if (text.run.playState === 'running' && beingScrolled(text.host)) text.run.pause()
  }, { capture: true, passive: true })
  document.addEventListener('selectstart', (event) => {
    for (const text of moving) if (text.host.contains(event.target)) text.run.pause()
  })
  document.addEventListener('visibilitychange', plan)
  const motionChanged = () => { for (const text of [...moving]) rest(text); for (const text of watched) { text.due = Infinity; look(text) } plan() }
  if (reduced.addEventListener) reduced.addEventListener('change', motionChanged)
  else reduced.addListener(motionChanged)
  document.fonts?.addEventListener?.('loadingdone', () => { for (const text of watched) changed.add(text); lookLater() })
  if (onTv) {
    document.addEventListener('focusin', () => followFocus(document.activeElement))
    document.addEventListener('focusout', (event) => {
      const nextTarget = event?.relatedTarget
      if (!nextTarget || nextTarget === document.body || nextTarget === document.documentElement) followFocus(null)
    })
    window.addEventListener?.('blur', () => followFocus(null))
    window.addEventListener?.('focus', () => followFocus(document.activeElement))
  }

  return {
    add (host, row) {
      texts.set(host, { host, row, kind: '', due: Infinity, size: [0, 0], run: null, box: null, sheet: null, distance: 0 })
      if (seen) seen.observe(host)
      // A text that arrives beside the focus, such as the banner's next show.
      else if (document.activeElement && inFocus(texts.get(host), document.activeElement)) followFocus()
    },
    forget
  }
}

let mover = null

/**
 * @param {HTMLElement} host the element that cuts the text (`text-overflow` or `line-clamp`)
 * @param {string} [row] on a TV the text also moves while the focus is in the nearest ancestor of this selector
 */
export function cutText (host, row = '') {
  if (!mover) mover = createMover()
  mover.add(host, row)
  return { destroy: () => mover.forget(host) }
}
