/**
 * Cut text that moves (common/modules/lib/cutText.js), with a stand-in for the few parts of the page it reads: when a text counts as
 * cut, how one and several lines move, a change of the text or the size, reduced motion, scrolling, something over the text, the TV's
 * focused card, and that nothing stays behind when the element goes away.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/cut-text-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// A clock the test moves on by hand.
let time = 0
let jobs = []
let ids = 0
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }
const later = (fn, ms = 0) => { jobs.push({ id: ++ids, at: time + ms, fn }); return ids }
const drop = (id) => { jobs = jobs.filter((job) => job.id !== id) }
function pass (ms) {
  const end = time + ms
  for (;;) {
    const next = jobs.filter((job) => job.at <= end).sort((a, b) => a.at - b.at)[0]
    if (!next) break
    drop(next.id)
    time = Math.max(time, next.at)
    next.fn()
  }
  time = end
}

class Observer {
  static all = []
  constructor (call) { this.call = call; this.on = new Set(); Observer.all.push(this) }
  observe (el) { this.on.add(el) }
  unobserve (el) { this.on.delete(el) }
  disconnect () { this.on.clear() }
}
class Sight extends Observer {}
class Size extends Observer {}
class Words extends Observer {}

const listeners = {}
const windowListeners = {}
const listen = (name, fn) => { (listeners[name] ||= []).push(fn) }
const listenWindow = (name, fn) => { (windowListeners[name] ||= []).push(fn) }
const fire = (name, event = {}) => { for (const fn of listeners[name] || []) fn(event) }
const fireWindow = (name, event = {}) => { for (const fn of windowListeners[name] || []) fn(event) }

let runs = []
class El {
  constructor (tag = 'span') { this.tag = tag; this.kids = []; this.parentElement = null; this.style = {}; this.role = null }
  get parentNode () { return this.parentElement }
  appendChild (kid) { this.kids.push(kid); kid.parentElement = this; return kid }
  contains (other) { for (let el = other; el; el = el.parentElement) if (el === this) return true; return false }
  getAttribute (name) { return name === 'role' ? this.role : null }
  matches (selector) { return selector.split(', ').includes(this.selector) }
  closest (selector) { for (let el = this; el; el = el.parentElement) if (el.selector === selector) return el; return null }
  getBoundingClientRect () { return { left: 0, top: 0, width: this.clientWidth || 0, height: this.clientHeight || 0 } }
  attachShadow () { this.shadowRoot = new El('root'); this.shadowRoot.parentElement = null; return this.shadowRoot }
  animate (keyframes, options) {
    const run = { keyframes, ...options, box: this, playState: 'running', cancel () { this.playState = 'idle' }, pause () { this.playState = 'paused' }, play () { this.playState = 'running' } }
    runs.push(run)
    return run
  }
}

const body = new El('body')
const card = body.appendChild(new El('div'))
let over = null
let selection = null
let reduced = false
let motionChanged = null
let probePoints = []
Object.assign(globalThis, {
  setTimeout: later,
  clearTimeout: drop,
  requestAnimationFrame: (fn) => later(fn, 16),
  IntersectionObserver: Sight,
  ResizeObserver: Size,
  MutationObserver: Words,
  getComputedStyle: (el) => ({ display: 'block', whiteSpace: 'nowrap', fontSize: '20px', lineHeight: '24px', height: '24px', paddingLeft: '0px', paddingRight: '0px', paddingTop: '0px', paddingBottom: '0px', position: 'static', opacity: '1', visibility: 'visible', backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none', backdropFilter: 'none', ...el.style }),
  window: {
    matchMedia: () => ({ get matches () { return reduced }, addEventListener: (_, fn) => { motionChanged = fn } }),
    addEventListener: listenWindow
  },
  document: {
    body,
    documentElement: { classList: { contains: (name) => name === 'tv' && globalThis.__tv } },
    hidden: false,
    activeElement: body,
    addEventListener: listen,
    createElement: (tag) => new El(tag),
    elementFromPoint: (x, y) => { probePoints.push([x, y]); return over || card },
    getSelection: () => selection,
    fonts: { addEventListener: (_, fn) => listen('fonts', fn) }
  }
})
Object.defineProperty(globalThis.performance, 'now', { value: () => time, configurable: true })

/** An element 200 wide; `wide` and `tall` are what its text needs. */
function text ({ wide = 200, tall = 24, high = 24, style = {}, into = card } = {}) {
  const el = into.appendChild(new El('div'))
  Object.assign(el, { clientWidth: 200, offsetWidth: 200, clientHeight: high, offsetHeight: high, style })
  const need = (w, t) => {
    el.scrollWidth = Math.max(200, w)
    el.scrollHeight = t
    el.need = { w, t }
  }
  need(wide, tall)
  el.say = need
  const attach = el.attachShadow.bind(el)
  el.attachShadow = () => {
    const root = attach()
    const append = root.appendChild.bind(root)
    root.appendChild = (kid) => {
      if (kid.className === 't') Object.defineProperties(kid, { offsetWidth: { get: () => el.need.w }, offsetHeight: { get: () => el.need.t } })
      return append(kid)
    }
    return root
  }
  return el
}
const two = { whiteSpace: 'normal', height: '48px' }

const { cutText } = await import('../common/modules/lib/cutText.js')
const { isOverflowing } = await import('../common/modules/lib/hoverTip.js')
const sight = () => Observer.all.find((o) => o instanceof Sight)
const sizes = () => Observer.all.filter((o) => o instanceof Size).at(-1)
const words = () => Observer.all.filter((o) => o instanceof Words).at(-1)
const show = (el, ratio = 1) => {
  sight().call([{ target: el, isIntersecting: ratio > 0, intersectionRatio: ratio }])
  if (sizes().on.has(el)) sizes().call([{ target: el }])
}
const last = () => runs.at(-1)
const css = (el) => el.shadowRoot.kids[0].textContent
const resting = (el) => css(el) === '.t{display:contents}'

// Text that fits: no shadow root, no movement, nothing about it changes. Letters that reach past a tight line height are no cut text.
{
  const fits = text()
  const tight = text({ tall: 52, high: 48, style: two })
  const a = cutText(fits)
  const b = cutText(tight)
  show(fits); show(tight)
  pass(5000)
  assert.equal(runs.length, 0)
  assert.equal(fits.shadowRoot || tight.shadowRoot, undefined)
  a.destroy(); b.destroy()
}

// One line: waits, moves sideways by what is cut, rests at the end, comes back and starts again.
{
  const el = text({ wide: 304 })
  const action = cutText(el)
  show(el)
  pass(1400)
  assert.equal(runs.length, 0, 'it waits first')
  pass(200)
  assert.equal(runs.length, 1)
  assert.deepEqual(last().keyframes.map((k) => k.transform), ['translate3d(0px, 0, 0)', 'translate3d(-104px, 0, 0)', 'translate3d(-104px, 0, 0)', 'translate3d(0px, 0, 0)'])
  assert.ok(last().keyframes.every((k) => Object.keys(k).sort().join() === 'easing,offset,transform'), 'only transform is animated')
  assert.match(css(el), /text-overflow:clip/)
  assert.match(css(el), /height:24px/)
  assert.equal(isOverflowing(Object.assign(el, { scrollWidth: 200 })), true, 'its tooltip still knows that it is cut')
  el.say(304, 24)
  const first = last()
  first.onfinish()
  assert.ok(resting(el), 'the "…" is back while it rests')
  pass(1600)
  assert.equal(runs.length, 2, 'and once more')
  // One speed: three times the way takes three times as long.
  const going = (run) => run.keyframes[1].offset * run.duration
  const long = text({ wide: 512 })
  const other = cutText(long)
  show(long); pass(1600)
  assert.ok(Math.abs(going(last()) / going(first) - 3) < 0.01)
  other.destroy(); action.destroy()
  assert.ok(resting(el) && resting(long))
}

// Two lines: the box keeps its height, the lines move up by the ones that are not seen. A single clamped line moves sideways.
{
  const el = text({ tall: 96, high: 48, style: two })
  const action = cutText(el)
  show(el); pass(1600)
  // One whole line, a rest to read, the next one; the end rests and it goes back at once.
  assert.deepEqual(last().keyframes.map((k) => k.transform), [0, -24, -24, -48, -48, 0].map((y) => `translate3d(0, ${y}px, 0)`).map((t) => t.replace('-0px', '0px')))
  assert.match(css(el), /height:48px!important;display:block!important;-webkit-line-clamp:none!important/)
  action.destroy()
  const one = text({ wide: 260, tall: 48, style: { whiteSpace: 'normal' } })
  const single = cutText(one)
  show(one); pass(1600)
  assert.equal(last().keyframes[1].transform, 'translate3d(-60px, 0, 0)')
  assert.match(css(one), /white-space:nowrap/)
  single.destroy()
}

// Another text, another size.
{
  const el = text()
  const action = cutText(el)
  show(el); pass(3000)
  const before = runs.length
  el.say(300, 24)
  words().call([{ target: el }])
  pass(1700)
  assert.equal(runs.length, before + 1, 'a text that became too long moves')
  const run = last()
  el.say(301, 24)
  words().call([{ target: el }])
  pass(20)
  assert.equal(run.playState, 'running', 'a counter that ticks does not send it back')
  el.clientWidth = el.offsetWidth = 400
  sizes().call([{ target: el }])
  assert.equal(run.playState, 'idle')
  assert.ok(resting(el), 'with more room it fits and rests')
  pass(5000)
  assert.equal(runs.length, before + 1)
  el.clientWidth = el.offsetWidth = 200
  fire('fonts'); pass(1700)
  assert.equal(runs.length, before + 2, 'a font that arrives makes it look again')
  action.destroy()
}

// Half on the screen, under a dialog, in a menu's shadow, faded out, being scrolled, being selected: it stays.
{
  const el = text({ wide: 300 })
  const action = cutText(el)
  const before = runs.length
  show(el, 0.5); pass(3000)
  assert.equal(runs.length, before, 'half a card does not move')
  show(el)
  const dialog = body.appendChild(new El('div'))
  dialog.role = 'dialog'
  over = dialog
  pass(5000)
  assert.equal(runs.length, before, 'nor one under a dialog')
  over = null
  pass(1600)
  assert.equal(runs.length, before + 1)
  over = dialog
  pass(500)
  assert.equal(last().playState, 'idle', 'a dialog that opens stops it')
  over = null
  card.style = { opacity: '0' }
  pass(3000)
  assert.equal(runs.length, before + 1)
  card.style = {}
  pass(1600)
  assert.equal(runs.length, before + 2)
  fire('scroll', { target: new El() })
  assert.equal(last().playState, 'running', 'another list scrolls')
  fire('scroll', { target: card })
  assert.equal(last().playState, 'paused')
  pass(900)
  assert.equal(last().playState, 'running', 'and goes on when the list stands still')
  selection = { isCollapsed: false, containsNode: (node) => node === el }
  pass(500)
  assert.equal(last().playState, 'paused')
  selection = null
  show(el, 0)
  assert.equal(last().playState, 'idle', 'off the screen')
  action.destroy()
}

// Reduced motion: no movement, also when it is switched on in the middle.
{
  const el = text({ wide: 300 })
  const action = cutText(el)
  show(el); pass(1600)
  const run = last()
  const before = runs.length
  reduced = true
  motionChanged()
  assert.equal(run.playState, 'idle')
  assert.ok(resting(el))
  pass(10_000)
  assert.equal(runs.length, before)
  assert.equal(jobs.length, 0, 'and no timer runs for it')
  reduced = false
  motionChanged(); pass(1600)
  assert.equal(runs.length, before + 1)
  action.destroy()
}

// Gone: nothing watches it, nothing runs, no timer.
{
  const el = text({ wide: 300 })
  const action = cutText(el)
  show(el); pass(1600)
  action.destroy()
  assert.equal(last().playState, 'idle')
  pass(1000)
  assert.equal(jobs.length, 0)
  assert.ok(Observer.all.every((o) => !o.on.has(el)))
}

// TV: only the focused card, or the row whose button has the focus. No text is watched before that.
{
  globalThis.__tv = true
  const { cutText: onTv } = await import('../common/modules/lib/cutText.js?tv')
  const observers = Observer.all.filter((o) => o instanceof Sight).length
  const row = body.appendChild(new El('div'))
  row.selector = '.row'
  const button = row.appendChild(new El('button'))
  const inCard = text({ wide: 300 })
  const inRow = text({ wide: 320, into: row })
  onTv(inCard); onTv(inRow, '.row')
  assert.equal(Observer.all.filter((o) => o instanceof Sight).length, observers)
  const before = runs.length
  pass(3000)
  assert.equal(runs.length, before)
  const focus = (el) => { document.activeElement = el; fire('focusin'); for (const seen of [...sizes().on]) sizes().call([{ target: seen }]) }
  focus(card); pass(1600)
  assert.equal(runs.length, before + 1)
  assert.equal(last().keyframes[1].transform, 'translate3d(-100px, 0, 0)')
  const run = last()
  over = button
  focus(button)
  assert.equal(run.playState, 'idle', 'the card that lost the focus rests')
  pass(1600)
  assert.equal(last().keyframes[1].transform, 'translate3d(-120px, 0, 0)')
  const next = text({ wide: 340, into: row })
  onTv(next, '.row')
  for (const seen of [...sizes().on]) sizes().call([{ target: seen }])
  pass(1600)
  assert.equal(last().keyframes[1].transform, 'translate3d(-140px, 0, 0)', 'a text that arrives in the focused row moves too')

  // Forensic Bug 4: TV blur / focusout without a subsequent focusin must stop scrolling and release observers/timers.
  {
    const activeRun = last()
    assert.equal(activeRun.playState, 'running')
    document.activeElement = body
    fire('focusout', { relatedTarget: null })
    assert.equal(activeRun.playState, 'idle', 'focusout to null/body stops TV marquee')
    assert.ok(resting(next), 'blurred TV text rests immediately')
    assert.equal(sizes().on.has(next), false, 'blurred TV text is unwatched from ResizeObserver')
    pass(3000)
    assert.equal(jobs.length, 0, 'no timer leaks after TV focusout')

    // Window blur while document.activeElement still points to the focused card must also stop scrolling.
    over = null
    focus(card)
    pass(1600)
    const cardRun = last()
    assert.equal(cardRun.playState, 'running')
    fireWindow('blur')
    assert.equal(cardRun.playState, 'idle', 'window blur stops TV marquee even when activeElement stays on card')
    assert.ok(resting(inCard))
    pass(3000)
    assert.equal(jobs.length, 0, 'no timer leaks while TV window is blurred')

    // Regaining window focus resumes the still-focused card.
    fireWindow('focus')
    for (const seen of [...sizes().on]) sizes().call([{ target: seen }])
    pass(1600)
    assert.equal(last().playState, 'running', 'window focus resumes marquee on activeElement')
    fireWindow('blur')
  }
}

// Forensic Bug 2: WebView 80 (no checkVisibility) display:none / 0x0 rect must not probe elementFromPoint(0, 0) or animate.
{
  const nonTvSizes = Observer.all.find((o) => o instanceof Size)
  const hiddenWrap = card.appendChild(new El('div'))
  const el = text({ wide: 300, into: hiddenWrap })
  const action = cutText(el)
  sight().call([{ target: el, isIntersecting: true, intersectionRatio: 1 }])
  if (nonTvSizes.on.has(el)) nonTvSizes.call([{ target: el }])
  hiddenWrap.style = { display: 'none' }
  el.clientWidth = el.offsetWidth = 0
  el.clientHeight = el.offsetHeight = 0
  probePoints = []
  const before = runs.length
  pass(2000)
  assert.equal(runs.length, before, 'display:none element must not start moving')
  assert.equal(probePoints.length, 0, 'WebView 80 display:none must not call elementFromPoint(0, 0)')

  // If hidden via display:none mid-run, it must stop without probing (0, 0).
  hiddenWrap.style = {}
  el.clientWidth = el.offsetWidth = 200
  el.clientHeight = el.offsetHeight = 24
  nonTvSizes.call([{ target: el }])
  pass(1600)
  assert.equal(runs.length, before + 1)
  const running = last()
  hiddenWrap.style = { display: 'none' }
  el.clientWidth = el.offsetWidth = 0
  el.clientHeight = el.offsetHeight = 0
  probePoints = []
  pass(500)
  assert.equal(running.playState, 'idle', 'display:none mid-run stops animation')
  assert.equal(probePoints.length, 0, 'display:none mid-run must not probe elementFromPoint(0, 0)')
  action.destroy()
}

// Forensic Bug 3: opaque position:absolute overlays inside the same non-SHELL container must block/stop cutText,
// while transparent decorative overlays (like TorrentCard .card-highlight-overlay) must not block it.
{
  const nonTvSizes = Observer.all.find((o) => o instanceof Size)
  const panel = body.appendChild(new El('div'))
  const el = text({ wide: 300, into: panel })
  const action = cutText(el)
  sight().call([{ target: el, isIntersecting: true, intersectionRatio: 1 }])
  if (nonTvSizes.on.has(el)) nonTvSizes.call([{ target: el }])

  // Opaque absolute sibling inside the same container (e.g. SelectMenu dropdown / popover / scrim)
  const absOverlay = panel.appendChild(new El('div'))
  absOverlay.style = { position: 'absolute', backgroundColor: 'rgba(18, 21, 28, 0.96)' }
  const before = runs.length
  over = absOverlay
  pass(2000)
  assert.equal(runs.length, before, 'opaque position:absolute overlay must block cutText from starting')

  // Transparent absolute wrapper containing an opaque child
  const absWrap = panel.appendChild(new El('div'))
  absWrap.style = { position: 'absolute', backgroundColor: 'rgba(0, 0, 0, 0)' }
  const innerCard = absWrap.appendChild(new El('div'))
  innerCard.style = { backgroundColor: 'rgb(24, 28, 36)' }
  const innerText = innerCard.appendChild(new El('span'))
  over = innerText
  pass(2000)
  assert.equal(runs.length, before, 'opaque child inside position:absolute wrapper must block cutText')

  // Transparent border overlay inside the same card (like .card-highlight-overlay.bd-highlight) must NOT block cutText
  const borderOverlay = panel.appendChild(new El('div'))
  borderOverlay.style = { position: 'absolute', backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none', backdropFilter: 'none' }
  over = borderOverlay
  pass(1600)
  assert.equal(runs.length, before + 1, 'transparent position:absolute border overlay must not block cutText')

  // Opaque position:absolute overlay appearing mid-run must stop the active marquee
  over = absOverlay
  pass(500)
  assert.equal(last().playState, 'idle', 'opaque position:absolute overlay appearing mid-run stops cutText')
  over = null
  action.destroy()
}

// Forensic Bug 1: no Svelte template may place use:cutText directly on a flex/grid container (which cutKind always skips).
{
  const offenders = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.svelte')) {
        const src = fs.readFileSync(full, 'utf8')
        const tagRx = /<[a-zA-Z][\w:-]*\b[^>]*\buse:cutText\b[^>]*>/g
        for (const m of src.matchAll(tagRx)) {
          const tag = m[0]
          const cls = /\bclass\s*=\s*(?:'([^']*)'|"([^"]*)")/.exec(tag)
          const classText = cls ? (cls[1] ?? cls[2] ?? '') : ''
          if (/\bd-(?:inline-)?(?:flex|grid)\b/.test(classText)) {
            const line = src.slice(0, m.index).split('\n').length
            offenders.push(`${path.relative(ROOT, full)}:${line}`)
          }
        }
      }
    }
  }
  walk(path.join(ROOT, 'common'))
  assert.deepEqual(offenders, [], `use:cutText on a flex/grid container is always a no-op (cutKind skips flex/grid): ${offenders.join(', ')}`)
}

Object.assign(globalThis, real)
console.log('cut-text selftest: ok (cut or not, one and more lines, text and size, reduced motion, covered, absolute overlays, WebView 80 display:none, TV focus/blur, no flex hosts, clean-up)')
process.exit(0)
