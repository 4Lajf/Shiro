// node --experimental-default-type=module scripts/tip-press-selftest.mjs
// When a click, a tap or Enter shows a hover text (common/modules/lib/tipPress.js): plain text and icons yes, controls and
// clickable rows no, and where there is no hover a plain one is put in the focus order.
import assert from 'node:assert/strict'
import { actsOnClick, keyShowsTip, needsFocusStop, ownsItsClick, holdsControl, CONTROLS, FOCUS_STOP } from '../common/modules/lib/tipPress.js'
import { findTipOwner, focusTipSpot, touchTipSpot, shownTipText, TITLE_STASH } from '../common/modules/lib/hoverTip.js'

/**
 * A stand-in element: its own tag and attributes, its ancestors, the cursor it shows. `closest` and `matches` answer for the
 * selector lists tipPress.js uses (tags, roles, contenteditable), which is all it asks of an element.
 */
function el ({ tag = 'div', attrs = {}, parents = [], children = [], cursor = 'auto' } = {}) {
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
    hasAttribute: (name) => name in attrs,
    // What it holds, as the browser would answer: the matching ones, each with its tag and attributes.
    querySelectorAll: (selector) => children.filter((node) => matchesAny(node, selector))
      .map((node) => ({ tagName: node.tag.toUpperCase(), getAttribute: (name) => (name in node.attrs ? node.attrs[name] : null) }))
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

// 4. A titled wrapper around a control is no stop of its own: the remote lands on the control and its Enter is the control's
// (review of 4 Dec: Downloads "Sort downloads", the release window's "Episode" and "Refresh", "Stop preferring <group>").
const wrapper = (...children) => el({ tag: 'div', attrs: { title: 'x' }, children })
assert.equal(needsFocusStop(wrapper(p('button')), { noHover: true }), false, 'Refresh: the button inside is the stop')
assert.equal(needsFocusStop(wrapper(p('svg'), p('input', { type: 'number' })), { noHover: true }), false, 'Episode: the number box is the stop')
assert.equal(needsFocusStop(wrapper(p('svg'), p('div', { role: 'button', tabindex: '0' })), { noHover: true }), false, 'Sort downloads: the menu button is the stop')
assert.equal(needsFocusStop(wrapper(p('a', { href: '#x' })), { noHover: true }), false)
assert.equal(needsFocusStop(wrapper(p('select')), { noHover: true }), false)
assert.equal(needsFocusStop(wrapper(p('textarea')), { noHover: true }), false)
assert.equal(needsFocusStop(wrapper(p('div', { tabindex: '0' })), { noHover: true }), false, 'anything placed in the focus order')
assert.equal(needsFocusStop(wrapper(p('span'), p('svg')), { noHover: true }), true, 'only words and an icon: still a stop')
assert.equal(needsFocusStop(wrapper(p('button', { tabindex: '-1' })), { noHover: true }), true, 'a control out of the focus order does not count')
assert.equal(needsFocusStop(wrapper(p('input', { type: 'hidden' })), { noHover: true }), true, 'a hidden input does not count')
assert.equal(needsFocusStop(wrapper(p('label')), { noHover: true }), true, 'a label is only words')
assert.equal(needsFocusStop(wrapper(p('span', { tabindex: '0', [FOCUS_STOP]: '' })), { noHover: true }), true, 'plain text given a stop by the tips does not count')
assert.equal(needsFocusStop(wrapper(p('button')), { noHover: false }), false, 'a desktop: unchanged')
assert.equal(holdsControl(wrapper(p('button'))), true)
assert.equal(holdsControl(wrapper()), false)
assert.equal(holdsControl(null), false)
// Focus or a held press on the control inside finds the wrapper's words by walking up to it (installTitleTips).
const node = (attrs, parentElement = null, text = '') => ({ attrs, parentElement, textContent: text, getAttribute: (n) => (n in attrs ? attrs[n] : null), hasAttribute: (n) => n in attrs, querySelectorAll: () => [] })
const sortWrap = node({ [TITLE_STASH]: 'Sort downloads' }, null, 'Newest')
assert.equal(findTipOwner(node({ type: 'button' }, sortWrap, 'Newest'), { checkOverflow: () => false }), sortWrap, 'the sort menu button shows "Sort downloads"')

// 5. A tip shown by focus or a key: under the element, above it when there is no room below, never beside it on its row.
const view = { width: 960, height: 540 }
const box = { width: 120, height: 30 }
assert.deepEqual(focusTipSpot(box, { left: 100, top: 100, bottom: 140 }, view, 8), { left: 100, top: 148 }, 'room below: under it, as before')
// The TV player's Fullscreen button in the bottom-right corner: above it, kept on screen, not on its row over Popout and More.
const full = { left: 900, top: 490, bottom: 530 }
const spot = focusTipSpot(box, full, view, 8)
assert.equal(spot.top, full.top - 8 - box.height, 'above the button')
assert.ok(spot.top + box.height <= full.top, 'clear of the button row')
assert.equal(spot.left, view.width - 8 - box.width, 'moved left only as far as the screen needs')
assert.ok(spot.left >= 8)
assert.equal(focusTipSpot({ width: 2000, height: 30 }, { left: 10, top: 10, bottom: 20 }, view, 8).left, 8, 'wider than the screen: from its left edge')

// 6. A key letter at the end of a hover text is left out on a TV only; the words are kept everywhere else.
assert.equal(shownTipText('Fullscreen [F]', true), 'Fullscreen')
assert.equal(shownTipText('Popout Window [P]', true), 'Popout Window')
assert.equal(shownTipText('Last [B]', true), 'Last')
assert.equal(shownTipText('Fullscreen [F]', false), 'Fullscreen [F]', 'a PC shows it whole')
assert.equal(shownTipText('Seek [Shift+Right]', true), 'Seek')
assert.equal(shownTipText('Batch [1-12] of the season', true), 'Batch [1-12] of the season', 'only at the end')
assert.equal(shownTipText('[F]', true), '[F]', 'nothing left: kept as it is')
assert.equal(shownTipText('', true), '')
// Only key names are dropped: a release name's tags at its end stay (review of 4 Dec).
assert.equal(shownTipText('[SubsPlease] Sousou no Frieren - 01 (1080p) [F02B9CEE]', true), '[SubsPlease] Sousou no Frieren - 01 (1080p) [F02B9CEE]')
assert.equal(shownTipText('[G] Show - 05 [NZB]', true), '[G] Show - 05 [NZB]')
assert.equal(shownTipText('X - 05 [1080p][HEVC]', true), 'X - 05 [1080p][HEVC]')
assert.equal(shownTipText('Show - 05 [V2]', true), 'Show - 05 [V2]')
assert.equal(shownTipText('Play/Pause [Space]', true), 'Play/Pause')
assert.equal(shownTipText('Keybinds [`]', true), 'Keybinds')

// 7. Mobile touch popout sits ABOVE the element and finger so the thumb never covers it, flipping below only near the top edge.
const phoneView = { width: 406, height: 904 }
const midAnchor = { left: 300, top: 320, right: 360, bottom: 356, width: 60, height: 36 }
const midPop = touchTipSpot({ width: 220, height: 42 }, midAnchor, { x: 330, y: 338 }, phoneView, { safeTop: 32 })
assert.ok(midPop.top + 42 <= midAnchor.top - 12, 'placed above anchor')
assert.ok(midPop.top + 42 <= 338 - 44, 'clear above finger')
assert.ok(midPop.left >= 12 && midPop.left + 220 <= phoneView.width - 12, 'clamped inside phone width')
const topAnchor = { left: 20, top: 44, right: 90, bottom: 80, width: 70, height: 36 }
const topPop = touchTipSpot({ width: 200, height: 42 }, topAnchor, { x: 55, y: 62 }, phoneView, { safeTop: 36 })
assert.ok(topPop.top >= topAnchor.bottom + 12, 'flips below when too close to status bar')
assert.ok(topPop.top >= 62 + 44, 'flipped popout stays clear below finger')

// The stand-in understands every selector in the list (a new one must be added to it, or this test says nothing about it).
for (const s of CONTROLS.split(',')) assert.doesNotThrow(() => el().matches(s), s)

console.log('tip-press selftest: ok (click, keys, focus order, wrappers, focus tip spot, touch tip spot, TV key hints)')
