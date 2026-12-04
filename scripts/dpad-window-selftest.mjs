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
import { CLOSE_CONTROL_SELECTOR } from '../common/modules/lib/dpadChoice.js'

// A stand-in page: just what dpadNavigate.js reads.
class El {
  constructor (name, { kind = 'box', box = [0, 0, 0, 0], classes = [], style = {}, scrollHeight = 0, clientHeight = 0, scrollWidth = 0, clientWidth = 0, dataset = {}, close = false } = {}) {
    Object.assign(this, { name, kind, classes, style, scrollHeight, clientHeight, scrollWidth, clientWidth, dataset, close, hidden: false, children: [], parentElement: null, readOnly: false })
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
  matches (sel) {
    // A window's close control (the Close in its top corner) is marked `close` on the stand-in.
    if (sel === CLOSE_CONTROL_SELECTOR) return this.close
    return /modal-soft/.test(sel) ? this.kind === 'window' : false
  }

  getAttribute () { return null }
  getBoundingClientRect () { const b = this.box; return { ...b, x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top } }
  // A closed window's controls are not shown (SoftModal hides the window when it is not open).
  checkVisibility () { for (let p = this; p; p = p.parentElement) if (p.hidden || (p.kind === 'window' && !p.classes.includes('show'))) return false; return true }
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
globalThis.getComputedStyle = (el) => ({ zIndex: el.style.zIndex ?? 'auto', position: el.style.position ?? 'static', overflowY: el.style.overflowY ?? 'visible', overflowX: el.style.overflowX ?? 'visible' })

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

// Show details (review of 4 Dec): Down or Right from the Close in the window's top corner goes to Watch Now (data-dpad-entry), not
// past it and its icon buttons to "More details" lined up under Close; Up stays; with Watch Now hidden, Down is the normal move.
body.children.length = 0
const details = new El('Show details', { kind: 'window', classes: ['modal-soft', 'show'], style: { zIndex: '50', position: 'fixed' }, box: [0, 0, 1280, 800] })
const closeButton = new El('Close', { kind: 'control', box: [1200, 20, 40, 40], close: true })
const detailsWatchNow = new El('Watch Now (details)', { kind: 'control', box: [300, 300, 250, 50], dataset: { dpadEntry: '' } })
const iconButton = new El('icon button', { kind: 'control', box: [560, 300, 50, 50] })
const moreDetails = new El('More details', { kind: 'control', box: [1150, 100, 120, 30] })
details.add(closeButton, detailsWatchNow, iconButton, moreDetails)
body.add(details)
closeButton.focus()
navigateDPad('down')
assert.equal(focused(), 'Watch Now (details)', 'Down from Close: Watch Now')
closeButton.focus()
navigateDPad('right')
assert.equal(focused(), 'Watch Now (details)', 'Right from Close: Watch Now')
closeButton.focus()
navigateDPad('up')
assert.equal(focused(), 'Close', 'Up from Close: nothing above')
detailsWatchNow.hidden = true
closeButton.focus()
navigateDPad('down')
assert.equal(focused(), 'More details', 'Watch Now hidden: the normal move')
detailsWatchNow.hidden = false

// Home on a 1280-wide TV (review of 4 Dec). Trending walked right, its first card scrolled off to the left behind the side rail:
// Left from the rail's Schedule does not jump to it, and Right still reaches the card in sight. In "New episodes", the fourth card
// sits just past the screen's edge: Right from the third reaches it; with it gone, Right takes nothing off screen in another row
// or elsewhere.
body.children.length = 0
const rail = new El('side rail', { box: [0, 0, 67, 800], style: { position: 'fixed' } })
const schedule = new El('Schedule', { kind: 'control', box: [5, 300, 58, 60] })
rail.add(schedule)
const homePage = new El('home page', { box: [0, 0, 1280, 800], style: { overflowY: 'auto', overflowX: 'hidden' }, scrollHeight: 2000, clientHeight: 800, scrollWidth: 1280, clientWidth: 1280 })
const trendingRow = new El('Trending', { box: [67, 280, 1213, 240], style: { overflowX: 'scroll' }, scrollWidth: 3000, clientWidth: 1213 })
const trending1 = new El('Trending card 1', { kind: 'control', box: [-150, 290, 182, 230] })
const trending2 = new El('Trending card 2', { kind: 'control', box: [42, 290, 182, 230] })
const trendingOff = new El('Trending card off screen', { kind: 'control', box: [1300, 280, 182, 240] })
trendingRow.add(trending1, trending2, trendingOff)
const newRow = new El('New episodes', { box: [67, 560, 1213, 200], style: { overflowX: 'scroll' }, scrollWidth: 2000, clientWidth: 1213 })
const episode3 = new El('New episodes card 3', { kind: 'control', box: [1000, 570, 260, 180] })
const episode4 = new El('New episodes card 4', { kind: 'control', box: [1290, 570, 260, 180] })
newRow.add(episode3, episode4)
const elsewhere = new El('off screen elsewhere', { kind: 'control', box: [1300, 600, 40, 40] })
homePage.add(trendingRow, newRow, elsewhere)
body.add(rail, homePage)
schedule.focus()
navigateDPad('left')
assert.equal(focused(), 'Schedule', 'Left from Schedule: not the card hidden behind the rail')
navigateDPad('right')
assert.equal(focused(), 'Trending card 2', 'Right from Schedule: the card in sight')
episode3.focus()
navigateDPad('right')
assert.equal(focused(), 'New episodes card 4', 'Right from card 3: card 4 just past the screen\'s edge')
episode4.hidden = true
episode3.focus()
navigateDPad('right')
assert.equal(focused(), 'New episodes card 3', 'nothing more in the row: not another row\'s card or a control off screen elsewhere')

console.log('dpad-window selftest: 16 checks passed')
