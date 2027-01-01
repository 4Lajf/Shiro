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
    Object.assign(this, { name, kind, classes, style, scrollHeight, clientHeight, scrollWidth, clientWidth, scrollTop: 0, scrollLeft: 0, dataset, close, hidden: false, children: [], parentElement: null, readOnly: false })
    this.box = { left: box[0], top: box[1], right: box[0] + box[2], bottom: box[1] + box[3] }
  }

  add (...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k) } return this }
  * all () { for (const c of this.children) { yield c; yield * c.all() } }
  contains (el) { for (let p = el; p; p = p.parentElement) if (p === this) return true; return false }
  querySelectorAll (sel) {
    if (sel === CONTROL_SELECTOR) return [...this.all()].filter((e) => e.kind === 'control' || e.kind === 'input')
    if (sel === OPEN_WINDOW_SELECTOR) return [...this.all()].filter((e) => e.kind === 'window' && e.classes.includes('show'))
    if (sel.startsWith('.')) return [...this.all()].filter((e) => e.classes.includes(sel.slice(1)))
    throw new Error('the stand-in page does not know ' + sel)
  }

  querySelector (sel) { return this.querySelectorAll(sel)[0] ?? null }
  matches (sel) {
    // A window's close control (the Close in its top corner) is marked `close` on the stand-in.
    if (sel === CLOSE_CONTROL_SELECTOR) return this.close
    if (sel.includes('textarea')) return this.kind === 'input'
    if (sel.startsWith('.')) return this.classes.includes(sel.slice(1))
    return /modal-soft/.test(sel) ? this.kind === 'window' : false
  }
  closest (sel) { for (let p = this; p; p = p.parentElement) if (p.matches(sel)) return p; return null }
  addEventListener (type, fn) { (this._listeners ??= new Map()).set(type, [...(this._listeners.get(type) || []), fn]) }
  removeEventListener (type, fn) { if (this._listeners?.has(type)) this._listeners.set(type, this._listeners.get(type).filter((f) => f !== fn)) }
  dispatch (type, ev = {}) { for (const fn of [...(this._listeners?.get(type) || [])]) fn({ preventDefault () {}, stopPropagation () {}, ...ev }) }

  getAttribute () { return null }
  getBoundingClientRect () { const b = this.box; return { ...b, x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top } }
  // A closed window's controls are not shown (SoftModal hides the window when it is not open).
  checkVisibility () { for (let p = this; p; p = p.parentElement) if (p.hidden || (p.kind === 'window' && !p.classes.includes('show'))) return false; return true }
  focus () { globalThis.document.activeElement = this }
  scrollIntoView () {}
}

const body = new El('body', { box: [0, 0, 1280, 800] })
globalThis.window = { innerWidth: 1280, innerHeight: 800 }
globalThis.requestAnimationFrame = () => 0
globalThis.cancelAnimationFrame = () => {}
const rootClasses = new Set()
globalThis.document = {
  body,
  documentElement: { classList: { contains: (c) => rootClasses.has(c), add: (c) => rootClasses.add(c), remove: (c) => rootClasses.delete(c) } },
  activeElement: body,
  querySelector: (sel) => body.querySelector(sel),
  querySelectorAll: (sel) => body.querySelectorAll(sel)
}
globalThis.getComputedStyle = (el) => ({ zIndex: el.style.zIndex ?? 'auto', position: el.style.position ?? 'static', overflowY: el.style.overflowY ?? 'visible', overflowX: el.style.overflowX ?? 'visible' })

const { navigateDPad, exitTextFieldEditMode } = await import('../common/modules/lib/dpadNavigate.js')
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

// 2-column Show details with an Episode List (.ep-side) directly below the top-right Close ×:
// Down from × returns straight to Episode 1 instead of jumping across to Watch Now on the left.
body.children.length = 0
const details2 = new El('Show details 2-col', { kind: 'window', classes: ['modal-soft', 'show'], style: { zIndex: '50', position: 'fixed' }, box: [0, 0, 1280, 800] })
const close2 = new El('Close 2-col', { kind: 'control', box: [1200, 20, 40, 40], close: true })
const watchNow2 = new El('Watch Now 2-col', { kind: 'control', box: [100, 480, 250, 50], dataset: { dpadEntry: '' } })
const epSide = new El('ep-side', { classes: ['ep-side'], box: [700, 100, 560, 680] })
const ep1 = new El('Episode 1', { kind: 'control', box: [720, 110, 520, 120] })
epSide.add(ep1)
details2.add(close2, watchNow2, epSide)
body.add(details2)
close2.focus()
navigateDPad('down')
assert.equal(focused(), 'Episode 1', '2-column DetailsModal: Down from × lands on Episode 1 below it')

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

// Gamepad text-field deferred-edit cycle: D-pad lands readOnly -> Enter unlocks for typing -> B calls exitTextFieldEditMode
// which re-arms readOnly -> D-pad moves cleanly to the next field (and Enter can unlock again).
body.children.length = 0
rootClasses.add('gamepad-nav')
const leftField = new El('Title input', { kind: 'input', box: [100, 100, 220, 36] })
leftField.value = 'test'
const rightField = new El('Genres trigger', { kind: 'control', box: [360, 100, 200, 36] })
body.add(leftField, rightField)
rightField.focus()
navigateDPad('left')
assert.equal(focused(), 'Title input', 'D-pad lands on text field')
assert.equal(leftField.readOnly, true, 'D-pad arms deferred edit (readOnly=true)')
leftField.dispatch('keydown', { key: 'Enter', code: 'Enter' })
assert.equal(leftField.readOnly, false, 'Enter unlocks text field for editing')
assert.equal(leftField.dataset.tvNavArmed, undefined, 'unlockForEdit clears tvNavArmed so re-arming works')
assert.equal(exitTextFieldEditMode(leftField), true, 'exitTextFieldEditMode re-arms deferred edit')
assert.equal(leftField.readOnly, true, 'field is readOnly again after exitTextFieldEditMode')
leftField.dispatch('keydown', { key: 'Enter', code: 'Enter' })
assert.equal(leftField.readOnly, false, 'Enter can unlock the field a second time after exiting edit mode')
assert.equal(exitTextFieldEditMode(leftField), true, 'exitTextFieldEditMode re-arms a second time')
navigateDPad('right')
assert.equal(focused(), 'Genres trigger', 'D-pad Right leaves field cleanly after exitTextFieldEditMode')
rootClasses.clear()

// TV/gamepad DetailsModal: Right from Watch Now jumps straight to the episode list (preferring .scale-target),
// and Left from the episode list (or Reverse Episodes) returns to the other hero buttons (More/Note/Edit) before Watch Now.
// Desktop without tv/gamepad-nav keeps normal Right -> Edit order.
body.children.length = 0
const dm = new El('DetailsModal', { kind: 'window', classes: ['modal-soft', 'show'], style: { zIndex: '50', position: 'fixed' }, box: [0, 0, 1280, 800] })
const dmMain = new El('details-main', { classes: ['details-main'], box: [100, 120, 630, 680] })
const dmPlay = new El('play', { classes: ['play'], box: [300, 340, 420, 44] })
const dmWatch = new El('Watch Now', { kind: 'control', classes: ['cta'], box: [300, 340, 220, 44], dataset: { dpadEntry: '' } })
const dmEdit = new El('Edit', { kind: 'control', box: [530, 340, 80, 44] })
const dmNote = new El('Note', { kind: 'control', box: [620, 340, 40, 44] })
const dmMore = new El('More', { kind: 'control', box: [668, 340, 40, 44] })
const dmBelow = new El('Below button', { kind: 'control', box: [300, 520, 400, 44] })
dmPlay.add(dmWatch, dmEdit, dmNote, dmMore)
dmMain.add(dmPlay, dmBelow)
const dmSide = new El('ep-side', { classes: ['ep-side'], box: [750, 120, 430, 680] })
const dmOrder = new El('Reverse Episodes', { kind: 'control', classes: ['order'], box: [700, 190, 40, 40] })
const dmEpList = new El('episode-list', { classes: ['episode-list'], box: [770, 120, 410, 680], style: { overflowY: 'auto' }, scrollHeight: 1200, clientHeight: 680 })
const dmEp1 = new El('Episode 1', { kind: 'control', classes: ['episode-card'], box: [770, 140, 390, 150] })
const dmEp2Wrap = new El('ep2-target', { classes: ['scale-target'], box: [770, 310, 390, 150] })
const dmEp2 = new El('Episode 2', { kind: 'control', classes: ['episode-card'], box: [770, 310, 390, 150] })
dmEp2Wrap.add(dmEp2)
const dmEp3 = new El('Episode 3', { kind: 'control', classes: ['episode-card'], box: [770, 490, 390, 150] })
dmEpList.add(dmEp1, dmEp2Wrap, dmEp3)
dmSide.add(dmOrder, dmEpList)
dm.add(dmMain, dmSide)
body.add(dm)

// Desktop keyboard (not TV/gamepad): Right from Watch Now still moves to Edit
rootClasses.clear()
dmWatch.focus()
navigateDPad('right')
assert.equal(focused(), 'Edit', 'Desktop non-gamepad: Right from Watch Now goes to Edit')

// TV and gamepad-nav modes: Right from Watch Now jumps straight to target episode; Left returns to other hero buttons
for (const mode of ['tv', 'gamepad-nav']) {
  rootClasses.clear()
  rootClasses.add(mode)
  dmWatch.focus()
  navigateDPad('right')
  assert.equal(focused(), 'Episode 2', `${mode}: Right from Watch Now jumps instantly to target episode`)
  navigateDPad('left')
  assert.equal(focused(), 'More', `${mode}: Left from episode list returns to rightmost other hero button`)
  navigateDPad('left')
  assert.equal(focused(), 'Note', `${mode}: continuing Left walks through Note`)
  navigateDPad('left')
  assert.equal(focused(), 'Edit', `${mode}: continuing Left reaches Edit`)
  navigateDPad('left')
  assert.equal(focused(), 'Watch Now', `${mode}: continuing Left returns to Watch Now`)
  // Episode 1 (above .play, with .order beside it): Left still returns directly to hero buttons
  dmEp1.focus()
  navigateDPad('left')
  assert.equal(focused(), 'More', `${mode}: Left from Episode 1 returns to hero buttons instead of skipping them`)
  // Reverse Episodes (.order): Left also returns to hero buttons instead of jumping over them to Watch Now
  dmOrder.focus()
  navigateDPad('left')
  assert.equal(focused(), 'More', `${mode}: Left from Reverse Episodes returns to hero buttons`)
  // Lower episode card lined up with a control below .play: Left reaches that control normally
  dmEp3.focus()
  navigateDPad('left')
  assert.equal(focused(), 'Below button', `${mode}: Left from lower episode enters aligned left-column control`)
  // Right from Edit still walks normally across other hero buttons
  dmEdit.focus()
  navigateDPad('right')
  assert.equal(focused(), 'Note', `${mode}: Right from Edit walks normally to Note`)
}
rootClasses.clear()

// A menu opened in a window that scrolls: moving between its rows does not scroll the window behind, which would close the menu.
body.children.length = 0
const scroller = new El('window list', { box: [0, 0, 1280, 800], style: { overflowY: 'auto' }, scrollHeight: 3000, clientHeight: 800 })
scroller.scrollTop = 500
const menu = new El('menu', { classes: ['nd-panel'], box: [500, 600, 200, 190], style: { position: 'absolute' } })
const row1 = new El('row 1', { kind: 'control', box: [500, 610, 200, 40] })
const row2 = new El('row 2', { kind: 'control', box: [500, 740, 200, 40] })
const plainRow = new El('plain row', { kind: 'control', box: [500, 660, 200, 40] })
menu.add(row1, row2)
scroller.add(menu)
body.add(scroller)
let asked = null
for (const el of [row2, plainRow]) el.scrollIntoView = (how) => { asked = how.block }
globalThis.matchMedia = () => ({ matches: true }) // no motion: a scroll happens at once
for (const mode of [null, 'tv']) {
  rootClasses.clear()
  if (mode) rootClasses.add(mode)
  row1.focus()
  navigateDPad('down')
  assert.equal(focused(), 'row 2')
  assert.equal(scroller.scrollTop, 500, `${mode || 'keyboard'}: the window behind stays`)
}
assert.equal(asked, 'nearest', 'a row of the menu is not centred')
rootClasses.clear()
scroller.children.length = 0
scroller.add(row1, plainRow)
row1.focus()
navigateDPad('down')
assert.equal(asked, 'center', 'elsewhere the control is centred as before')

console.log('dpad-window selftest: all checks passed')
