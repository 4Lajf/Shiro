// node --experimental-default-type=module scripts/held-menu-selftest.mjs
// A held press raises an element's right-click event (common/modules/lib/heldMenu.js): whether a menu took it, and the
// platform's own late event for the same press being dropped once.
import assert from 'node:assert/strict'
import { raiseMenu, dropNativeEcho, NATIVE_ECHO_MS, MENU_OWNER } from '../common/modules/lib/heldMenu.js'

const make = (x, y) => ({ type: 'contextmenu', clientX: x, clientY: y, prevented: false, preventDefault () { this.prevented = true } })
/** A stand-in element: `handlers` run on dispatch; the answer is false when one prevented the default, as the DOM's is. */
// `owner`: the element is, or sits inside, one marked as having a menu of its own.
const el = (handlers = [], extra = {}, owner = true) => ({ isConnected: true, got: [], closest (selector) { assert.equal(selector, MENU_OWNER); return owner ? this : null }, dispatchEvent (e) { this.got.push(e); for (const h of handlers) h(e); return !e.prevented }, ...extra })

// 1. An element with a menu (its handler stops the default): the menu took the press; the event carries the press point.
{
  const poster = el([(e) => e.preventDefault()])
  assert.equal(raiseMenu(poster, 145, 421, make), true)
  assert.equal(poster.got.length, 1)
  assert.deepEqual([poster.got[0].type, poster.got[0].clientX, poster.got[0].clientY], ['contextmenu', 145, 421])
}
// 2. An element with no menu: nothing took it, so the caller goes on to the hover text.
assert.equal(raiseMenu(el(), 10, 10, make), false)
assert.equal(raiseMenu(el([() => {}]), 10, 10, make), false, 'a listener that does not stop the default is not a menu')
// 2b. Menus only: outside a marked menu owner nothing is raised at all, even where a right-click does something (it opens a
//     site, starts playback, toggles): a held finger never fires that.
{
  const openTheSite = el([(e) => e.preventDefault()], {}, false)
  assert.equal(raiseMenu(openTheSite, 10, 10, make), false)
  assert.equal(openTheSite.got.length, 0, 'the right-click action of an element with no menu is never fired by a held press')
}
// 3. Nothing to raise it on: no element, one that left the page, something that is not an element.
assert.equal(raiseMenu(null, 1, 1, make), false)
assert.equal(raiseMenu({}, 1, 1, make), false)
{
  const gone = el([(e) => e.preventDefault()], { isConnected: false })
  assert.equal(raiseMenu(gone, 1, 1, make), false)
  assert.equal(gone.got.length, 0, 'an element that left the page gets no event')
}

// 4. The platform's own event for the same press is dropped once, then the listener is gone; ours (not trusted) passes.
{
  const listeners = []
  const timers = []
  const doc = {
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    removeEventListener: (type, fn) => { const i = listeners.findIndex((l) => l.fn === fn); if (i >= 0) listeners.splice(i, 1) }
  }
  dropNativeEcho(doc, (fn, ms) => timers.push({ fn, ms }))
  assert.equal(listeners.length, 1)
  assert.deepEqual([listeners[0].type, listeners[0].capture], ['contextmenu', true])
  assert.equal(timers[0].ms, NATIVE_ECHO_MS)
  const ours = { isTrusted: false, stopped: false, prevented: false, preventDefault () { this.prevented = true }, stopImmediatePropagation () { this.stopped = true } }
  listeners[0].fn(ours)
  assert.equal(ours.stopped, false, 'the event the app raised itself is not dropped')
  assert.equal(listeners.length, 1)
  const native = { isTrusted: true, stopped: false, prevented: false, preventDefault () { this.prevented = true }, stopImmediatePropagation () { this.stopped = true } }
  listeners[0].fn(native)
  assert.equal(native.stopped && native.prevented, true, 'the platform\'s late event does not reach the menu a second time')
  assert.equal(listeners.length, 0, 'once')
  timers[0].fn()
  assert.equal(listeners.length, 0)
}
// 5. No late event came: the listener is taken away by the timer.
{
  const listeners = []
  const timers = []
  const doc = { addEventListener: (t, fn) => listeners.push(fn), removeEventListener: (t, fn) => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1) } }
  dropNativeEcho(doc, (fn, ms) => timers.push({ fn, ms }))
  timers[0].fn()
  assert.equal(listeners.length, 0)
}

console.log('held-menu selftest: ok (5 cases)')
