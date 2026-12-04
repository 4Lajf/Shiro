// The arrow keys stay in the open window, a SoftModal window too (item p2-2-49-release-search-keys: the arrows walk of 20 Nov
// found the release window, opened with Watch Now, with 0 of its 53 controls reachable while the arrows moved on Home behind it).
// windowFocus.js picks the window on top and, when the focus is not on one of its controls, the control the first press goes to.
// Run: node --experimental-default-type=module scripts/window-focus-selftest.mjs
import assert from 'node:assert/strict'
import { OPEN_WINDOW_SELECTOR, CONTROL_SELECTOR, topWindow, entryControl, windowFocusKeeper, stackZ, windowControls } from '../common/modules/lib/windowFocus.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

// Stand-ins: an element knows its children and the classes it matches.
const el = (name, classes = [], kids = []) => {
  const e = { name, classes, kids, contains: (x) => x === e || kids.some((k) => k.contains(x)), matches: (sel) => sel.split(',').some((s) => s.trim().split('.').filter(Boolean).every((c) => classes.includes(c))) }
  return e
}

try {
  ok('the soft windows count as open windows, not only ".modal.show"', () => {
    assert.ok(OPEN_WINDOW_SELECTOR.split(',').map((s) => s.trim()).includes('.modal-soft.show'))
    assert.ok(OPEN_WINDOW_SELECTOR.split(',').map((s) => s.trim()).includes('.modal.show'))
  })

  ok('of two open windows the one painted on top wins: higher z-index, else the later one (release window over Show details)', () => {
    const details = { id: 'details', z: 50 }
    const release = { id: 'release', z: 50 }
    const update = { id: 'update', z: 105 }
    assert.equal(topWindow([details, release], (w) => w.z), release)
    assert.equal(topWindow([update, details, release], (w) => w.z), update)
    assert.equal(topWindow([{ id: 'a', z: NaN }, { id: 'b', z: 'auto' }], (w) => w.z).id, 'b', 'no z-index counts as 0, the later wins')
    assert.equal(topWindow([], (w) => w.z), null)
  })

  ok('the focus left behind the window (the Watch Now button on Home): the first press goes to the window\'s first shown control', () => {
    const close = el('close'); const filter = el('filter'); const tab = el('tab')
    const frame = el('frame', ['modal-soft-dialog'], [close, filter, tab])
    const win = el('window', ['modal-soft', 'show'], [frame])
    const watchNow = el('watch now')
    assert.equal(entryControl(win, watchNow, [close, filter, tab]), close)
    assert.equal(entryControl(win, watchNow, [close, filter, tab], (c) => c !== close), filter, 'a hidden first control is skipped')
    assert.equal(entryControl(win, null, [close, filter]), close, 'focus on nothing')
  })

  ok('a window is as high as the outermost z-index around it: a ⋮ menu (1) in a menu layer (100000) is over a window (50)', () => {
    const z = (p) => p.z
    const body = { z: 'auto', parentElement: null }
    const menuLayer = { z: '100000', parentElement: body }; const menu = { z: '1', parentElement: menuLayer }
    const content = { z: 'auto', parentElement: body }; const soft = { z: '50', parentElement: content }
    const inner = { z: '1000', parentElement: soft }
    assert.equal(stackZ(menu, z), 100000)
    assert.equal(topWindow([soft, menu], (w) => stackZ(w, z)), menu)
    assert.equal(topWindow([soft, inner], (w) => stackZ(w, z)), inner, 'a dialog inside a window, later in the page, is on top')
  })

  ok('a window that names its main control (data-dpad-entry, Show details\' Watch Now): the first press goes there, not to Close', () => {
    const close = el('close'); const watch = el('watch'); watch.dataset = { dpadEntry: '' }; const tab = el('tab')
    const win = el('window', ['modal', 'show'], [close, watch, tab])
    assert.equal(entryControl(win, null, [close, watch, tab]), watch)
    assert.equal(entryControl(win, null, [close, watch, tab], (c) => c !== watch), close, 'a hidden or disabled main control: the first shown one')
    assert.equal(entryControl(win, tab, [close, watch, tab]), null, 'already on a control: the normal move')
  })

  ok('the focus on the window\'s own frame (a press on its backdrop): the first press goes to its first control', () => {
    const close = el('close')
    const frame = el('frame', ['modal-soft-dialog'], [close])
    const win = el('window', ['modal-soft', 'show'], [frame])
    assert.equal(entryControl(win, frame, [close]), close)
    assert.equal(entryControl(win, win, [close]), close)
  })

  ok('the focus already on one of the window\'s controls: the normal move applies', () => {
    const close = el('close'); const filter = el('filter')
    const win = el('window', ['modal-soft', 'show'], [close, filter])
    assert.equal(entryControl(win, filter, [close, filter]), null)
  })

  ok('inside the window on something the arrows do not list (a clicked row): the normal move starts from there', () => {
    const close = el('close'); const row = el('row', ['card'])
    const win = el('window', ['modal-soft', 'show'], [close, row])
    assert.equal(entryControl(win, row, [close]), null)
  })

  ok('no window open: nothing changes', () => {
    assert.equal(entryControl(null, el('x'), []), null)
  })

  ok('a window with no shown control: nothing to move to', () => {
    const win = el('window', ['modal-soft', 'show'], [])
    assert.equal(entryControl(win, el('outside'), []), null)
  })

  // SoftModal's focus on opening and closing (windowFocusKeeper), on a stand-in page: `page.active` is the focused element,
  // a control takes the focus only while the window is not hidden (its first fade-in frame is), timers run when told.
  const stage = () => {
    const page = { active: null, hidden: true, open: false, timers: [] }
    const focusable = (name) => { const e = el(name); e.isConnected = true; e.focus = () => { if (!(e.inWindow && page.hidden)) page.active = e }; return e }
    const close = focusable('close'); const filter = focusable('filter')
    close.inWindow = filter.inWindow = true
    const frame = el('frame', ['modal-soft-dialog'], [close, filter])
    const watchNow = focusable('watch now')
    const keep = windowFocusKeeper({
      active: () => page.active,
      frame: () => frame,
      isOpen: () => page.open,
      controls: () => [close, filter],
      later: (fn, ms) => page.timers.push({ fn, ms })
    })
    const run = (upTo) => { const due = page.timers.filter((t) => t.ms <= upTo); page.timers = page.timers.filter((t) => t.ms > upTo); for (const t of due) t.fn() }
    return { page, close, filter, watchNow, keep, run }
  }

  ok('opening (from Watch Now): the focus moves to the window\'s first control, once the fade-in lets it', () => {
    const { page, close, watchNow, keep, run } = stage()
    page.active = watchNow
    page.open = true; keep(true)
    run(0)
    assert.equal(page.active, watchNow, 'still hidden at the first frame: no focus taken')
    page.hidden = false
    run(250)
    assert.equal(page.active, close)
    run(600)
    assert.equal(page.active, close, 'the last try leaves it alone once inside')
  })

  ok('opening: a control the window focused itself keeps the focus', () => {
    const { page, filter, watchNow, keep, run } = stage()
    page.active = watchNow; page.hidden = false
    page.open = true; keep(true)
    page.active = filter
    run(600)
    assert.equal(page.active, filter)
  })

  ok('closing: the focus goes back where it was (Watch Now), from inside the window or from nothing', () => {
    const { page, close, watchNow, keep, run } = stage()
    page.active = watchNow; page.hidden = false
    page.open = true; keep(true); run(600)
    assert.equal(page.active, close)
    page.open = false; keep(false)
    assert.equal(page.active, watchNow)
    const s2 = stage()
    s2.page.active = s2.watchNow; s2.page.hidden = false
    s2.page.open = true; s2.keep(true); s2.run(600)
    s2.page.active = null // the focused control went away
    s2.page.open = false; s2.keep(false)
    assert.equal(s2.page.active, s2.watchNow)
  })

  ok('closing: not pulled back when the viewer already moved elsewhere, or the earlier place left the page', () => {
    const { page, watchNow, keep, run } = stage()
    page.active = watchNow; page.hidden = false
    page.open = true; keep(true); run(600)
    const other = el('sidebar'); page.active = other
    page.open = false; keep(false)
    assert.equal(page.active, other)
    const s2 = stage()
    s2.page.active = s2.watchNow; s2.page.hidden = false
    s2.page.open = true; s2.keep(true); s2.run(600)
    s2.watchNow.isConnected = false
    s2.page.open = false; s2.keep(false)
    assert.equal(s2.page.active, s2.close, 'nothing to go back to: left as it is')
  })

  ok('opened with the focus on nothing: on closing it is left alone', () => {
    const { page, close, keep, run } = stage()
    page.hidden = false
    page.open = true; keep(true); run(600)
    assert.equal(page.active, close)
    page.open = false; keep(false)
    assert.equal(page.active, close)
  })

  ok('the same open state twice changes nothing (Svelte runs the reactive line on other changes too)', () => {
    const { page, watchNow, keep } = stage()
    page.active = watchNow
    keep(false)
    assert.equal(page.timers.length, 0)
    page.open = true; keep(true); const n = page.timers.length; keep(true)
    assert.equal(page.timers.length, n)
  })

  ok('an opening window\'s controls: one hidden by visibility (a parent\'s too) is not one of them (review of 3 Dec)', () => {
    // A stand-in control: shown by display, hidden only by visibility, which the check sees only when asked to.
    const control = (name, hiddenByVisibility = false, ariaHidden = false) => ({
      name,
      getAttribute: (a) => (a === 'aria-hidden' && ariaHidden ? 'true' : null),
      checkVisibility: (o = {}) => !(hiddenByVisibility && (o.visibilityProperty || o.checkVisibilityCSS))
    })
    const shown = control('shown'); const invisible = control('invisible', true); const decor = control('decor', false, true)
    const root = { querySelectorAll: (sel) => { assert.equal(sel, CONTROL_SELECTOR); return [invisible, decor, shown] } }
    assert.deepEqual(windowControls(root).map((c) => c.name), ['shown'])
    assert.deepEqual(windowControls(null), [])
  })
} catch (e) {
  console.error(e)
  console.log(`window-focus selftest: ${passed} passed, 1 not`)
  process.exit(1)
}
console.log(`window-focus selftest: ${passed} passed`)
