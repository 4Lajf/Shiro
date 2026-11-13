// node --experimental-default-type=module scripts/tip-press-selftest.mjs
// When a click, a tap or Enter shows a hover text (common/modules/lib/tipPress.js): plain text and icons yes, controls and
// clickable rows no, and where there is no hover a plain one is put in the focus order.
import assert from 'node:assert/strict'
import { actsOnClick, keyShowsTip, needsFocusStop, ownsItsClick, CONTROLS } from '../common/modules/lib/tipPress.js'

/**
 * A stand-in element: its own tag and attributes, its ancestors, the cursor it shows. `closest` and `matches` answer for the
 * selector lists tipPress.js uses (tags, roles, contenteditable), which is all it asks of an element.
 */
function el ({ tag = 'div', attrs = {}, parents = [], cursor = 'auto' } = {}) {
  const one = (node, simple) => {
    const m = /^([a-z]+)?(?:\[([a-z-]+)(?:="([^"]*)")?\])?$/.exec(simple.trim())
    if (!m) throw new Error(`selector not understood by the stand-in: ${simple}`)
    const [, t, attr, value] = m
    if (t && node.tag !== t) return false
    if (attr && !(attr in node.attrs)) return false
    if (attr && value !== undefined && node.attrs[attr] !== value) return false
    return true
  }
  const matchesAny = (node, selector) => selector.split(',').some((s) => one(node, s))
  const self = { tag, attrs, cursor }
  return {
    cursor,
    matches: (selector) => matchesAny(self, selector),
    closest: (selector) => [self, ...parents].find((node) => matchesAny(node, selector)) || null,
    hasAttribute: (name) => name in attrs
  }
}
const cursorOf = (node) => node.cursor
const p = (tag, attrs = {}) => ({ tag, attrs })

// 1. A click: plain text and icons show their hover text; a control, anything inside one, and anything with the hand cursor keep the click.
assert.equal(actsOnClick(el({ tag: 'span' }), cursorOf), false, 'a chip of plain text')
assert.equal(actsOnClick(el({ tag: 'div', attrs: { title: 'Listed on SeaDex' } }), cursorOf), false, 'an icon with a hover text')
assert.equal(actsOnClick(el({ tag: 'button' }), cursorOf), true, 'a button (the show page\'s Videos button)')
assert.equal(actsOnClick(el({ tag: 'svg', parents: [p('button')] }), cursorOf), true, 'the icon inside a button')
assert.equal(actsOnClick(el({ tag: 'a', attrs: { href: 'https://example.com' } }), cursorOf), true, 'a link')
assert.equal(actsOnClick(el({ tag: 'a' }), cursorOf), false, 'an anchor with no address is not a link')
assert.equal(actsOnClick(el({ tag: 'div', attrs: { role: 'button' } }), cursorOf), true, 'the countdown line: its own click shows the date in place')
// A hover text that asks to answer its own click, inside a clickable row (why a finished download is not shared).
const statusWord = el({ tag: 'span', attrs: { title: 'Not shared: the limit of 10 is reached.', 'data-tip-own-click': '' }, parents: [p('div', { role: 'button' })], cursor: 'pointer' })
assert.equal(ownsItsClick(statusWord), true)
assert.equal(actsOnClick(statusWord, cursorOf), false, 'its click shows its text; the row around it does not act')
assert.equal(keyShowsTip('Enter', statusWord, cursorOf), true, 'Enter on it shows its text')
assert.equal(ownsItsClick(el({ tag: 'span', attrs: { title: 'x' }, parents: [p('div', { role: 'button' })] })), false, 'a hover text that did not ask keeps the old rule')
assert.equal(actsOnClick(el({ tag: 'span', attrs: { title: 'x' }, parents: [p('div', { role: 'button' })] }), cursorOf), true)
assert.equal(actsOnClick(el({ tag: 'span', parents: [p('div', { role: 'menuitem' })] }), cursorOf), true, 'text inside a menu entry')
assert.equal(actsOnClick(el({ tag: 'span', cursor: 'pointer' }), cursorOf), true, 'a chip inside a clickable release row (the row\'s hand cursor)')
assert.equal(actsOnClick(el({ tag: 'div', attrs: { contenteditable: 'true' } }), cursorOf), true)
assert.equal(actsOnClick(el({ tag: 'div', attrs: { contenteditable: 'false' } }), cursorOf), false)
for (const nothing of [null, undefined, {}, 'text']) assert.equal(actsOnClick(nothing, cursorOf), false)
// A cursor that cannot be read is not a hand.
assert.equal(actsOnClick(el({ tag: 'span' }), () => { return '' }), false)

// 2. Keys: Enter or Space on focused plain text shows it; on a control the key is the control's; other keys never.
assert.equal(keyShowsTip('Enter', el({ tag: 'span', attrs: { tabindex: '0' } }), cursorOf), true)
assert.equal(keyShowsTip(' ', el({ tag: 'div', attrs: { tabindex: '0' } }), cursorOf), true)
assert.equal(keyShowsTip('Enter', el({ tag: 'button' }), cursorOf), false)
assert.equal(keyShowsTip('Enter', el({ tag: 'div', attrs: { role: 'button', tabindex: '0' } }), cursorOf), false)
assert.equal(keyShowsTip('Tab', el({ tag: 'span' }), cursorOf), false)
assert.equal(keyShowsTip('ArrowDown', el({ tag: 'span' }), cursorOf), false)
assert.equal(keyShowsTip('Enter', null, cursorOf), false)

// 3. The focus order: only where there is no hover, only plain text or an icon outside a control, never over a component's own tabindex.
const plain = () => el({ tag: 'span', attrs: { title: 'On disk' } })
assert.equal(needsFocusStop(plain(), { noHover: true }), true, 'touch or TV: a remote can reach it')
assert.equal(needsFocusStop(plain(), { noHover: false }), false, 'a desktop with a mouse keeps its tab order')
assert.equal(needsFocusStop(el({ tag: 'span', attrs: { title: 'x', tabindex: '-1' } }), { noHover: true }), false, 'a tabindex a component set is kept')
assert.equal(needsFocusStop(el({ tag: 'span', attrs: { title: 'x', tabindex: '0' } }), { noHover: true }), false)
assert.equal(needsFocusStop(el({ tag: 'button', attrs: { title: 'Videos' } }), { noHover: true }), false, 'a button already takes focus')
assert.equal(needsFocusStop(el({ tag: 'span', attrs: { title: 'x' }, parents: [p('button')] }), { noHover: true }), false, 'inside a button: the button is the stop')
for (const tag of ['iframe', 'img', 'svg', 'video']) assert.equal(needsFocusStop(el({ tag, attrs: { title: 'x' } }), { noHover: true }), false, tag)
assert.equal(needsFocusStop(null, { noHover: true }), false)

// The stand-in understands every selector in the list (a new one must be added to it, or this test says nothing about it).
for (const s of CONTROLS.split(',')) assert.doesNotThrow(() => el().matches(s), s)

console.log('tip-press selftest: ok (click, keys, focus order)')
