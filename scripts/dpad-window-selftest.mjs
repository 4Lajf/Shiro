/**
 * The arrow move (common/modules/lib/dpadNavigate.js, which click.js calls) keeps the focus inside an open soft window (the release
 * window, Air dates, Profiles, ...: '.modal-soft.show'), as app-64's change to click.js did before the move left click.js (items
 * p2-2-49-release-search-keys and p2-2-49-arrow-keys-reach-all): the first press from behind the window goes to its first control,
 * the next ones stay among its controls even when a control of the page underneath lies nearer, and with no window open the page's
 * controls are used. Run against a small stand-in page (no browser).
 *
 * Run: node --experimental-default-type=module scripts/dpad-window-selftest.mjs
 */
import assert from 'node:assert/strict'
import { CONTROL_SELECTOR, OPEN_WINDOW_SELECTOR } from '../common/modules/lib/windowFocus.js'

// A stand-in page: just what dpadNavigate.js reads.
class El {
  constructor (name, { kind = 'box', box = [0, 0, 0, 0], classes = [], style = {}, scrollHeight = 0, clientHeight = 0 } = {}) {
    Object.assign(this, { name, kind, classes, style, scrollHeight, clientHeight, children: [], parentElement: null, readOnly: false })
    this.box = { left: box[0], top: box[1], right: box[0] + box[2], bottom: box[1] + box[3] }
  }

  add (...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k) } return this }
  * all () { for (const c of this.children) { yield c; yield * c.all() } }
  contains (el) { for (let p = el; p; p = p.parentElement) if (p === this) return true; return false }
  querySelectorAll (sel) {
    if (sel === CONTROL_SELECTOR) return [...this.all()].filter((e) => e.kind === 'control')
    if (sel === OPEN_WINDOW_SELECTOR) return [...this.all()].filter((e) => e.kind === 'window' && e.classes.includes('show'))
    throw new Error('the stand-in page does not know ' + sel)
  }

  querySelector (sel) { return this.querySelectorAll(sel)[0] ?? null }
  matches (sel) { return /modal-soft/.test(sel) ? this.kind === 'window' : false }
  getAttribute () { return null }
  getBoundingClientRect () { const b = this.box; return { ...b, x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top } }
  // A closed window's controls are not shown (SoftModal hides the window when it is not open).
  checkVisibility () { for (let p = this; p; p = p.parentElement) if (p.kind === 'window' && !p.classes.includes('show')) return false; return true }
  focus () { globalThis.document.activeElement = this }
  scrollIntoView () {}
}

const body = new El('body', { box: [0, 0, 1280, 800] })
globalThis.window = { innerWidth: 1280, innerHeight: 800 }
globalThis.document = {
  body,
  activeElement: body,
  querySelector: (sel) => body.querySelector(sel),
  querySelectorAll: (sel) => body.querySelectorAll(sel)
}
globalThis.getComputedStyle = (el) => ({ zIndex: el.style.zIndex ?? 'auto', position: el.style.position ?? 'static', overflowY: el.style.overflowY ?? 'visible' })

const { navigateDPad } = await import('../common/modules/lib/dpadNavigate.js')
const focused = () => globalThis.document.activeElement.name

// The page: Watch Now on Home, and controls of the page that sit under where the window will be.
const watchNow = new El('Watch Now', { kind: 'control', box: [420, 241, 109, 25] })
const pageUnderFirst = new El('page control under the window\'s first control', { kind: 'control', box: [400, 330, 200, 30] })
const pageBelow = new El('page control below the window', { kind: 'control', box: [400, 700, 200, 30] })
// The release window: a soft window over the page, with two controls; the page control above sits between them.
const win = new El('release window', { kind: 'window', classes: ['modal-soft'], style: { zIndex: '1050', position: 'fixed' }, box: [300, 200, 680, 450] })
const search = new El('Search box', { kind: 'control', box: [400, 260, 300, 40] })
const firstRow = new El('first release row', { kind: 'control', box: [400, 420, 500, 60] })
win.add(search, firstRow)
body.add(watchNow, pageUnderFirst, pageBelow, win)

// No window open: the page's controls are used (down from Watch Now goes to the page control under it).
watchNow.focus()
navigateDPad('down')
assert.equal(focused(), pageUnderFirst.name, 'no window open: the page')

// The window opens; the focus is still behind it, on Watch Now.
win.classes.push('show')
watchNow.focus()
navigateDPad('down')
assert.equal(focused(), 'Search box', 'the first press from behind the window goes to its first control')
navigateDPad('down')
assert.equal(focused(), 'first release row', 'down stays in the window although a page control lies nearer under the search box')
navigateDPad('down')
assert.equal(focused(), 'first release row', 'nothing more below in the window: the focus stays, it does not leave for the page')
navigateDPad('up')
assert.equal(focused(), 'Search box', 'up stays in the window')

// With nothing focused, the first press also goes into the window.
globalThis.document.activeElement = body
navigateDPad('right')
assert.equal(focused(), 'Search box', 'from nothing: into the window')

// The window closes: the page again.
win.classes.splice(win.classes.indexOf('show'), 1)
search.focus()
navigateDPad('down')
assert.notEqual(focused(), 'Search box')

// 11.40 place 3: Up from unlayered Downloads drawer bar ('No downloads') lands on scrollable Library list above it,
// not past it to unlayered 'Choose a folder' at the top.
body.children.length = 0
const chooseFolder = new El('Choose a folder', { kind: 'control', box: [54, 80, 140, 28] })
const listScroll = new El('list-scroll', { box: [54, 130, 800, 600], style: { overflowY: 'auto' }, scrollHeight: 1200, clientHeight: 600 })
const libraryRow = new El('Library row', { kind: 'control', box: [54, 650, 800, 50] })
listScroll.add(libraryRow)
const drawerBar = new El('No downloads', { kind: 'control', box: [54, 750, 1226, 30] })
body.add(chooseFolder, listScroll, drawerBar)
drawerBar.focus()
navigateDPad('up')
assert.equal(focused(), 'Library row', 'Up from drawer bar lands on Library list above it')

console.log('dpad-window selftest: 8 checks passed')
