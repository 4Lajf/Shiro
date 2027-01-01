/**
 * Which control an arrow key moves to (common/modules/lib/dpadChoice.js, used by dpadNavigate.js, which click.js calls). The boxes
 * are the ones the app drew at 1280 x 800 in the arrow-keys probe of 20 Nov 01:36 (item p2-2-49-arrow-keys-reach-all): Home's
 * sidebar, banner buttons and poster rows, and the Downloads drawer. Also checked: click.js's arrow handler calls dpadNavigate.js
 * (a two-line seam in the original author's file) and dpadNavigate.js takes its choice from dpadChoice.js with the layers.
 *
 * Run: node --experimental-default-type=module scripts/dpad-choice-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chooseNext, keepsArrowKey, keepsRemoteArrowKey, liesToward, linedUp, gapAlong, closeLeadsToEntry, CLOSE_CONTROL_SELECTOR } from '../common/modules/lib/dpadChoice.js'

const box = (x, y, w, h) => ({ left: x, top: y, right: x + w, bottom: y + h })
const at = (b, more = {}) => ({ box: b, inViewport: true, visible: true, ...more })
const pick = (current, named, direction) => {
  const names = Object.keys(named)
  const i = chooseNext(current, names.map((n) => named[n]), direction)
  return i === -1 ? null : names[i]
}
const pickIn = (current, named, direction, layer, floating) => { const names = Object.keys(named); const i = chooseNext(current, names.map((n) => named[n]), direction, layer, floating); return i === -1 ? null : names[i] }

// Home at 1280 x 800, scrolled to the top (probe of 01:36).
const sidebar = {
  'sidebar 209': at(box(6, 209, 43, 37)),
  'sidebar 260': at(box(6, 260, 43, 37)),
  'sidebar 311': at(box(6, 311, 43, 37)),
  'sidebar 362': at(box(6, 362, 43, 37)),
  'sidebar 413': at(box(6, 413, 43, 37))
}
const banner = {
  'Watch Now': at(box(69, 241, 109, 25)),
  'View Details': at(box(186, 241, 92, 25))
}
const today = {
  'Previous day': at(box(69, 370, 25, 25)),
  Today: at(box(98, 370, 44, 25)),
  'Next day': at(box(145, 370, 25, 25))
}

// The banner's buttons: up from the Today row lands on them, not on the sidebar beside it (the walk never reached them).
assert.equal(pick(today['Previous day'].box, { ...sidebar, ...banner, Today: today.Today, 'Next day': today['Next day'] }, 'up'), 'Watch Now')
assert.equal(pick(today['Next day'].box, { ...sidebar, ...banner, ...{ 'Previous day': today['Previous day'], Today: today.Today } }, 'up'), 'Watch Now')
// From the sidebar link beside them, right reaches them (it found them "down" before).
assert.equal(pick(sidebar['sidebar 260'].box, { ...banner, ...today, 'sidebar 209': sidebar['sidebar 209'], 'sidebar 311': sidebar['sidebar 311'] }, 'right'), 'Watch Now')
assert.equal(pick(banner['Watch Now'].box, { ...sidebar, 'View Details': banner['View Details'], ...today }, 'right'), 'View Details')
// Down from Watch Now: of the day buttons under it, the one most directly under it.
assert.equal(pick(banner['Watch Now'].box, { ...sidebar, 'View Details': banner['View Details'], ...today }, 'down'), 'Today')
// The sidebar still walks up and down within itself.
assert.equal(pick(sidebar['sidebar 311'].box, { ...sidebar, ...banner, ...today }, 'up'), 'sidebar 260')
assert.equal(pick(sidebar['sidebar 311'].box, { ...sidebar, ...banner, ...today }, 'down'), 'sidebar 362')

// Poster rows (Home scrolled down to the Isekai Comedy row): down from the row above lands on the row below, not on the sidebar.
const rowAbove = { 'Koori no Jouheki': at(box(54, 79, 161, 299)), 'Hotaru no Yomeiri': at(box(215, 79, 161, 299)) }
const isekai = { 'Tensei Shitara Slime 4': at(box(54, 413, 161, 299)), 'Sasaki to Pii-chan 2': at(box(215, 413, 161, 299)) }
const side = { 'sidebar 362': sidebar['sidebar 362'], 'sidebar 413': sidebar['sidebar 413'], 'sidebar 592': at(box(6, 592, 43, 37)) }
assert.equal(pick(rowAbove['Koori no Jouheki'].box, { ...side, ...isekai, 'Hotaru no Yomeiri': rowAbove['Hotaru no Yomeiri'] }, 'down'), 'Tensei Shitara Slime 4')
assert.equal(pick(rowAbove['Hotaru no Yomeiri'].box, { ...side, ...isekai, 'Koori no Jouheki': rowAbove['Koori no Jouheki'] }, 'down'), 'Sasaki to Pii-chan 2')
assert.equal(pick(isekai['Tensei Shitara Slime 4'].box, { ...side, ...rowAbove, 'Sasaki to Pii-chan 2': isekai['Sasaki to Pii-chan 2'] }, 'up'), 'Koori no Jouheki')
// From the sidebar, right goes into the row beside it (it found the posters "down" before).
assert.equal(pick(sidebar['sidebar 413'].box, { ...isekai, ...rowAbove, 'sidebar 362': sidebar['sidebar 362'] }, 'right'), 'Tensei Shitara Slime 4')
// Along the row, right and left.
assert.equal(pick(isekai['Tensei Shitara Slime 4'].box, { ...side, ...rowAbove, 'Sasaki to Pii-chan 2': isekai['Sasaki to Pii-chan 2'] }, 'right'), 'Sasaki to Pii-chan 2')
assert.equal(pick(isekai['Sasaki to Pii-chan 2'].box, { ...side, ...rowAbove, 'Tensei Shitara Slime 4': isekai['Tensei Shitara Slime 4'] }, 'left'), 'Tensei Shitara Slime 4')
// Left from the row's first poster: the sidebar link beside its middle.
assert.equal(pick(isekai['Tensei Shitara Slime 4'].box, { ...side, ...rowAbove }, 'left'), 'sidebar 592')

// The Downloads drawer on Library: up from its filter box goes to its own bar, not out of the drawer to the sidebar.
const drawer = {
  bar: at(box(54, 723, 1226, 29)),
  filter: at(box(69, 752, 461, 25)),
  advanced: at(box(583, 758, 13, 13)),
  'Check files again': at(box(637, 752, 106, 25))
}
const page = { ...sidebar, 'sidebar 592': at(box(6, 592, 43, 37)), 'sidebar 643': at(box(6, 643, 43, 37)), Seek: at(box(69, 620, 1196, 25)) }
assert.equal(pick(drawer.filter.box, { ...page, bar: drawer.bar, advanced: drawer.advanced, 'Check files again': drawer['Check files again'] }, 'up'), 'bar')
assert.equal(pick(drawer['Check files again'].box, { ...page, bar: drawer.bar, filter: drawer.filter, advanced: drawer.advanced }, 'up'), 'bar')
// Down from the full-width bar: the drawer's control under its middle.
assert.equal(pick(drawer.bar.box, { ...page, filter: drawer.filter, advanced: drawer.advanced, 'Check files again': drawer['Check files again'] }, 'down'), 'Check files again')
assert.equal(pick(drawer.filter.box, { ...page, bar: drawer.bar, advanced: drawer.advanced, 'Check files again': drawer['Check files again'] }, 'right'), 'advanced')

// Nothing lined up: the earlier rule (nearest centre within a quarter turn) still finds a control; and none at all gives -1.
assert.equal(pick(box(500, 500, 40, 40), { far: at(box(700, 300, 40, 40)), wrong: at(box(300, 500, 40, 40)) }, 'right'), 'far')
assert.equal(pick(box(500, 500, 40, 40), { wrong: at(box(300, 500, 40, 40)) }, 'right'), null)
// A control in the window but hidden (a window over it) is skipped; one off screen is not taken to the right, but is up and down.
assert.equal(pick(box(100, 100, 40, 40), { hidden: at(box(160, 100, 40, 40), { visible: false }), shown: at(box(300, 100, 40, 40)) }, 'right'), 'shown')
assert.equal(pick(box(100, 100, 40, 40), { off: at(box(1400, 100, 40, 40), { inViewport: false }) }, 'right'), null)
assert.equal(pick(box(100, 700, 40, 40), { below: at(box(100, 900, 40, 40), { inViewport: false }) }, 'down'), 'below')
// Right from the third card of Home's "New episodes": the fourth, just past the screen's edge in the same sideways row, is taken;
// one off screen in another row or anywhere else is not (review of 4 Dec).
assert.equal(pick(box(1000, 570, 260, 180), { 'card 4': at(box(1290, 570, 260, 180), { inViewport: false, inOwnRow: true }) }, 'right'), 'card 4')
assert.equal(pick(box(1000, 570, 260, 180), { 'another row': at(box(1290, 570, 260, 180), { inViewport: false, inOwnRow: false }) }, 'right'), null)
assert.equal(pickIn(box(1000, 570, 260, 180), { 'card 4': at(box(1290, 570, 260, 180), { inViewport: false, inOwnRow: true, layer: 'page' }) }, 'right', 'page'), 'card 4', 'with layers too')
// A control inside a poster at its bottom (its progress line) is below it; the poster around it is not.
const poster = box(557, 439, 146, 210)
const line = box(557, 639, 146, 10)
assert.equal(liesToward(poster, line, 'down'), true)
assert.equal(liesToward(line, poster, 'down'), false)
assert.equal(liesToward(line, poster, 'up'), true, 'up from the line goes back to its poster')
assert.equal(gapAlong(poster, line, 'down'), 0)
assert.equal(linedUp(poster, line, 'down'), true)
assert.equal(linedUp(box(0, 0, 10, 10), box(10, 20, 10, 10), 'down'), false, 'boxes that only touch at a corner are not lined up')

// Layers (map of 03:04, Home scrolled down, the player's bar floating over the bottom of the page): down from a release card goes to
// the poster row below in the page, not to the bar's Seek line nearer to it; with nothing more below in the page, down reaches the bar.
const card = box(54, 290, 307, 220)
const floating = { Seek: at(box(69, 620, 1196, 25), { layer: 'bar' }), 'Play/Pause': at(box(73, 648, 38, 38), { layer: 'bar' }) }
const under = { 'Kikansha no Mahou': at(box(-20, 661, 161, 300), { layer: 'page' }), 'NARUTO: Shippuuden': at(box(141, 661, 161, 300), { layer: 'page' }) }
const sideLinks = { 'sidebar 592': at(box(6, 592, 43, 37), { layer: null }) }
assert.equal(pick(card, { ...floating, ...under }, 'down'), 'Seek', 'without layers the floating bar is nearer')
assert.equal(pickIn(card, { ...floating, ...under, ...sideLinks }, 'down', 'page'), 'NARUTO: Shippuuden', 'the poster most under the card')
assert.equal(pickIn(card, { ...floating, ...sideLinks }, 'down', 'page'), 'Seek', 'nothing more below in the page: the bar')
assert.equal(pickIn(floating.Seek.box, { 'Play/Pause': floating['Play/Pause'], ...under }, 'down', 'bar'), 'Play/Pause')
// From the page's first poster, left goes to the sidebar (another layer) when the page has nothing to its left.
assert.equal(pickIn(box(54, 413, 161, 299), { 'sidebar 413': at(box(6, 413, 43, 37), { layer: null }), 'next poster': at(box(215, 413, 161, 299), { layer: 'page' }) }, 'left', 'page'), 'sidebar 413')

// Up or down past the end of a layer: another layer's control only when lined up (TV walk of 3 Dec: Down on Home's last row went
// to the side rail's More, and Down from More to a poster beside it).
assert.equal(pickIn(box(72, 250, 98, 270), { More: at(box(5, 467, 58, 68), { layer: 'rail', floating: true }) }, 'down', 'page'), null, 'last row: Down does not jump to the side rail')
assert.equal(pickIn(box(5, 467, 58, 68), { poster: at(box(90, 480, 160, 240), { layer: 'page' }) }, 'down', 'rail'), null, 'More: Down does not jump to a poster beside it')
// The same with the focused control's floating flag as dpadNavigate.js gives it (review of 4 Dec): the rail floats, so from the last
// row it is still never taken, and from the rail (floating itself) Down takes no poster, not even one wholly below it.
assert.equal(pickIn(box(72, 250, 98, 270), { More: at(box(5, 467, 58, 68), { layer: 'rail', floating: true }) }, 'down', 'page', false), null, 'last row, flag given: Down does not jump to the side rail')
assert.equal(pickIn(box(5, 467, 58, 68), { poster: at(box(90, 480, 160, 240), { layer: 'page' }) }, 'down', 'rail', true), null, 'More, flag given: Down does not jump to a poster beside it')
assert.equal(pickIn(box(5, 467, 58, 68), { poster: at(box(90, 560, 160, 240), { layer: 'page' }) }, 'down', 'rail', true), null, 'More: nor to a poster wholly below it')
assert.equal(pickIn(box(72, 250, 98, 270), { Seek: at(box(300, 620, 600, 25), { layer: 'miniplayer', floating: true }) }, 'down', 'page', false), null, 'last row: Down does not jump sideways into the miniplayer')

// Up or down with nothing lined up: the nearest row that way, nearest across in it (TV walk of 3 Dec: Down from the Settings tab
// "Player" at the left went past six settings on the right to the seventh).
const settingsRows = { 'Use the miniplayer': at(box(853, 120, 40, 20)), 'Auto-hide': at(box(853, 175, 40, 20)), 'Resolution limit': at(box(653, 290, 269, 31)) }
assert.equal(pick(box(77, 10, 112, 53), settingsRows, 'down'), 'Use the miniplayer')
assert.equal(pick(box(853, 175, 40, 20), { Cancel: at(box(660, 420, 70, 36)), 'Start date': at(box(101, 377, 241, 40)) }, 'down'), 'Start date', 'the nearer row first')

// Up or down never goes sideways to a control in the focused one's own row (review of 3 Dec).
assert.equal(pick(box(100, 100, 40, 40), { sameRow: at(box(300, 110, 40, 40)), nextRow: at(box(600, 200, 40, 40)) }, 'down'), 'nextRow')
// On a page that does not scroll (no layer), Down past its last control does not cross to the side rail (Watch Together, 3 Dec).
assert.equal(pickIn(box(300, 300, 400, 40), { Inbox: at(box(5, 392, 58, 68), { layer: 'rail', floating: true }) }, 'down', null), null)
assert.equal(pickIn(box(300, 300, 400, 40), { Inbox: at(box(5, 392, 58, 68), { layer: 'rail', floating: true }) }, 'down', null, false), null, 'with the floating flag too')

// A hidden control is skipped wherever it is (Home's closed list-entry menu sat over the banner and took the day buttons' up press).
assert.equal(pick(box(98, 370, 44, 25), { 'closed list menu': at(box(60, 280, 300, 80), { visible: false }), 'Watch Now': at(box(69, 241, 109, 25)) }, 'up'), 'Watch Now')
assert.equal(pick(box(100, 700, 40, 40), { 'hidden below': at(box(100, 900, 40, 40), { inViewport: false, visible: false }), shown: at(box(100, 1000, 40, 40), { inViewport: false }) }, 'down'), 'shown')
// Controls inside a release row (its Website links, seeders): reached from the row; the next row after them.
const row = box(400, 420, 500, 60)
const inRow = { 'Website links': at(box(800, 425, 70, 15)), Seeders: at(box(420, 460, 70, 15)), 'next row': at(box(400, 490, 500, 60)) }
assert.equal(pick(row, inRow, 'right'), 'Website links')
assert.equal(pick(row, inRow, 'down'), 'Seeders')
assert.equal(pick(inRow.Seeders.box, { 'Website links': inRow['Website links'], 'next row': inRow['next row'] }, 'down'), 'next row')

// 11.40 place 3: Up from unlayered Downloads drawer bar ('No downloads', layer === null) lands on the scrollable Library list
// directly above it, not past it to unlayered 'Choose a folder' at the top, while still ignoring floating overlays.
const drawerBar = box(54, 750, 1226, 30)
const libraryUp = {
  'Choose a folder': at(box(54, 80, 140, 28), { layer: null, floating: false }),
  'Library row': at(box(54, 650, 800, 50), { layer: 'list-scroll', floating: false }),
  'Floating seek': at(box(69, 710, 1196, 25), { layer: 'player-bar', floating: true })
}
assert.equal(pickIn(drawerBar, libraryUp, 'up', null), 'Library row', 'Up from drawer bar lands on Library list above it')
assert.equal(pickIn(drawerBar, { 'Floating seek': libraryUp['Floating seek'] }, 'up', null), 'Floating seek', 'floating bar still reachable when nothing non-floating lies above')

// 11.40 places 1 & 2: single-line text/search and number inputs release Up/Down and boundary Left/Right on desktop so arrow keys
// reach the release window's 'Autoplay: off' toggle and '5' episode input.
const emptySearch = { tagName: 'INPUT', type: 'search', value: '', selectionStart: 0, selectionEnd: 0 }
for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) assert.equal(keepsArrowKey(emptySearch, k), false, `empty search releases ${k}`)
const midSearch = { tagName: 'INPUT', type: 'search', value: 'subs', selectionStart: 2, selectionEnd: 2 }
assert.equal(keepsArrowKey(midSearch, 'ArrowDown'), false, 'non-empty search releases ArrowDown')
assert.equal(keepsArrowKey(midSearch, 'ArrowUp'), false, 'non-empty search releases ArrowUp')
assert.equal(keepsArrowKey(midSearch, 'ArrowLeft'), true, 'mid-text search keeps ArrowLeft for caret')
assert.equal(keepsArrowKey(midSearch, 'ArrowRight'), true, 'mid-text search keeps ArrowRight for caret')
assert.equal(keepsArrowKey({ ...midSearch, selectionStart: 0, selectionEnd: 0 }, 'ArrowLeft'), false, 'caret at start releases ArrowLeft')
assert.equal(keepsArrowKey({ ...midSearch, selectionStart: 4, selectionEnd: 4 }, 'ArrowRight'), false, 'caret at end releases ArrowRight')
const epNumber = { tagName: 'INPUT', type: 'number', value: '5', selectionStart: null, selectionEnd: null }
for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) assert.equal(keepsArrowKey(epNumber, k), false, `episode number input releases ${k}`)
assert.equal(keepsArrowKey({ tagName: 'SELECT' }, 'ArrowDown'), true)
assert.equal(keepsArrowKey({ tagName: 'TEXTAREA', value: 'a\nb', selectionStart: 1, selectionEnd: 1 }, 'ArrowDown'), true)
assert.equal(keepsArrowKey({ tagName: 'INPUT', type: 'range', value: '1' }, 'ArrowLeft'), true)
assert.equal(keepsArrowKey({ tagName: 'INPUT', type: 'range', value: '1' }, 'ArrowDown'), false)
assert.equal(keepsArrowKey({ tagName: 'INPUT', type: 'checkbox' }, 'ArrowDown'), false)
// A TV remote: a field keeps the arrows only while it is being edited, not while the remote passes over it (read-only until OK).
const notes = { tagName: 'TEXTAREA', value: 'a\nb', selectionStart: 1, selectionEnd: 1 }
for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
  assert.equal(keepsRemoteArrowKey({ ...notes, readOnly: true }, k), false, `a text the remote passes over releases ${k}`)
  assert.equal(keepsRemoteArrowKey({ tagName: 'SELECT' }, k), false, `a list of choices releases ${k}`)
  assert.equal(keepsRemoteArrowKey(notes, k), true, `a text being edited keeps ${k}`)
}
assert.equal(keepsRemoteArrowKey({ ...midSearch, readOnly: true }, 'ArrowLeft'), false)
assert.equal(keepsRemoteArrowKey(midSearch, 'ArrowLeft'), true)
// Geometry in the release window toolbar: Down from search box -> toolbar, Left from tab -> '5' -> 'Autoplay: off'.
const relSearch = box(30, 140, 740, 40)
const relToolbar = {
  'Autoplay: off': at(box(30, 190, 100, 32)),
  '5': at(box(135, 190, 54, 32)),
  Recommended: at(box(200, 190, 108, 32)),
  Refresh: at(box(650, 190, 32, 32))
}
assert.equal(pick(relSearch, relToolbar, 'down'), 'Recommended')
assert.equal(pick(relToolbar.Recommended.box, { 'Autoplay: off': relToolbar['Autoplay: off'], '5': relToolbar['5'], Refresh: relToolbar.Refresh }, 'left'), '5')
assert.equal(pick(relToolbar['5'].box, { 'Autoplay: off': relToolbar['Autoplay: off'], Recommended: relToolbar.Recommended }, 'left'), 'Autoplay: off')

// click.js's arrow handler calls dpadNavigate.js (the seam), and dpadNavigate.js takes its choice from here, with the layers.
const clickSrc = readFileSync(new URL('../common/modules/lib/click.js', import.meta.url), 'utf8')
assert.match(clickSrc, /^import \{ navigateDPad as moveFocus(?:, [^}]+)? \} from '\.\/dpadNavigate\.js'\r?$/m)
assert.match(clickSrc, /lastInteractionMethod = 'dpad'\r?\n\s*moveFocus\(DirectionKeyMap\[e\.key\]\)/)
const navSrc = readFileSync(new URL('../common/modules/lib/dpadNavigate.js', import.meta.url), 'utf8')
assert.match(navSrc, /import \{ chooseNext, CLOSE_CONTROL_SELECTOR, closeLeadsToEntry, openTabFor \} from '\.\/dpadChoice\.js'/)
assert.match(navSrc, /direction, layerOf\(current, seen, stop\), own\.floating\)/, 'the focused control\'s layer and whether it floats are given')
// In an open window the layers are counted inside the window only (the bulk-download question, review of 3 Dec).
assert.match(navSrc, /const stop = root \?\? document\.body/)
assert.match(navSrc, /layerInfoOf\(el, seen, stop\)/)
// A list that scrolls inside the focused control's scrolling page counts as that page (Show details' episodes, TV walk of 3 Dec).
assert.match(navSrc, /layer: nestedScroll\(info, own\) \? own\.el : info\.el/)
// No line may begin with "(": without semicolons it continues the line before as a call (it threw `element.readOnly is not a
// function` on every press onto a text field, TV walk of 3 Dec).
assert.doesNotMatch(navSrc, /^\s*(\/\*\*[^\n]*?\*\/\s*)?\(/m, 'a line of dpadNavigate.js begins with "("')

// The bulk-download question (review of 3 Dec): a dialog drawn in a layer fixed over the page, its episode list scrolling inside
// it. Counted up to the page, the buttons are in the fixed layer and the rows in the list, so Up and Down skipped the list; counted
// inside the window, the buttons have no layer and the rows are in the list (reached from the buttons as from page chrome).
const node = (name, parentElement, style = {}, scroll = [0, 0]) => ({ name, parentElement, style, scrollHeight: scroll[0], clientHeight: scroll[1] })
const pageBody = node('body', null)
const fixedLayer = node('dialog-layer', pageBody, { position: 'fixed' })
const dialog = node('dialog', fixedLayer)
const footer = node('footer', dialog)
const primary = node('Download 3 episodes', footer)
const list = node('episode-list', dialog, { overflowY: 'auto' }, [600, 300])
const tick = node('episode tick box', node('episode-label', node('episode-row', list)))
globalThis.document = { body: pageBody }
globalThis.getComputedStyle = (el) => ({ position: el.style?.position ?? 'static', overflowY: el.style?.overflowY ?? 'visible', overflowX: el.style?.overflowX ?? 'visible' })
const { layerInfoOf } = await import('../common/modules/lib/dpadNavigate.js')
assert.deepEqual(layerInfoOf(primary, new Map()), { el: fixedLayer, floating: true }, 'up to the page: the fixed frame')
assert.equal(layerInfoOf(tick, new Map()).el, list)
const inWindow = new Map()
assert.deepEqual(layerInfoOf(primary, inWindow, dialog), { el: null, floating: false }, 'inside the window: no layer')
assert.deepEqual(layerInfoOf(tick, inWindow, dialog), { el: list, floating: false }, 'inside the window: the list')
assert.deepEqual(layerInfoOf(node('Not now', footer), inWindow, dialog), { el: null, floating: false }, 'the press\'s cache keeps the window\'s answer')

// A control scrolled out of sight inside another list counts as at that list's edge (the bulk-download question, review of 3 Dec).
assert.match(navSrc, /box: clippedBox\(el, info, current, rows\)/)
assert.match(navSrc, /if \(box\.top >= edge\.bottom\) return \{ \.\.\.box, top: edge\.bottom - 1, bottom: edge\.bottom \}/)

// The time picker's two columns, each a list that scrolls inside the panel (popover.js, review of 3 Dec): the Hour list shows 17 to
// 23, the Min list 00 to 06, its 07 to 16 scrolled out of sight below (counted at its bottom edge, as clippedBox gives them).
const hourAt = (h) => box(100, 100 + (h - 17) * 33, 64, 31)
const minAt = (m) => box(170, 100 + m * 33, 64, 31)
const timeCols = (clipMinutes) => {
  const named = {}
  for (let h = 17; h <= 23; h++) named[`hour ${h}`] = at(hourAt(h), { layer: 'hours' })
  for (let m = 0; m <= 16; m++) named[`min ${m}`] = at(m > 6 && clipMinutes ? box(170, 329, 64, 1) : minAt(m), { layer: 'minutes' })
  return named
}
const without = (named, name) => { const rest = { ...named }; delete rest[name]; return rest }
assert.equal(pick(hourAt(23), without(timeCols(false), 'hour 23'), 'down'), 'min 7', 'without columns: Down from 23 went across to a minute out of sight')
assert.equal(pickIn(hourAt(23), without(timeCols(true), 'hour 23'), 'down', 'hours'), null, 'Down from the last hour stays in the Hour column')
assert.equal(pickIn(hourAt(23), without(timeCols(true), 'hour 23'), 'right', 'hours'), 'min 6', 'Right: the minute shown at the same height')
assert.equal(pickIn(hourAt(20), without(timeCols(true), 'hour 20'), 'down', 'hours'), 'hour 21', 'Down walks the Hour column')
assert.equal(pickIn(minAt(6), without(timeCols(false), 'min 6'), 'down', 'minutes'), 'min 7', 'Down walks the Min column on to the next minute')
assert.equal(pickIn(minAt(3), without(timeCols(true), 'min 3'), 'left', 'minutes'), 'hour 20', 'Left: the hour shown at the same height')
const { clippedBox } = await import('../common/modules/lib/dpadNavigate.js')
const standIn = (b) => ({ matches: () => false, getBoundingClientRect: () => b })
const min6 = standIn(minAt(6))
const min7 = standIn(minAt(7))
const minuteList = { contains: (x) => x === min6 || x === min7, getBoundingClientRect: () => box(170, 100, 64, 230) }
assert.deepEqual(clippedBox(min7, { el: minuteList, floating: false }, standIn(hourAt(23))), box(170, 329, 64, 1), 'a minute out of sight, seen from the Hour column: at the list\'s edge')
assert.deepEqual(clippedBox(min7, { el: minuteList, floating: false }, min6), minAt(7), 'seen from its own column: where it is')

// The same across (Home on a 1280-wide TV, review of 4 Dec): Trending walked right, its first card scrolled off to the left behind
// the side rail. Seen from the rail's Schedule, it is at the row's left edge, so Left from Schedule no longer jumps to it; a card
// partly in sight counts as the part in sight; seen from inside its own row, a card is where it is.
const { sideRowOf, outOfSightAcross } = await import('../common/modules/lib/dpadNavigate.js')
const sideNode = (name, parentElement, b, style = {}, wide = [0, 0]) => ({
  name,
  parentElement,
  style,
  scrollWidth: wide[0],
  clientWidth: wide[1],
  matches: () => false,
  getBoundingClientRect: () => b,
  contains (x) { for (let p = x; p; p = p.parentElement) if (p === this) return true; return false }
})
const homePage = sideNode('home page', null, box(0, 0, 1280, 800), { overflowY: 'auto', overflowX: 'hidden' }, [1280, 1280])
const trending = sideNode('Trending', homePage, box(67, 280, 1213, 240), { overflowX: 'scroll' }, [3000, 1213])
const hiddenCard = sideNode('first card', trending, box(-150, 290, 182, 230))
const partCard = sideNode('second card', trending, box(42, 290, 182, 230))
const railItem = sideNode('Schedule', sideNode('side rail', null, box(0, 0, 67, 800), { position: 'fixed' }), box(5, 300, 58, 60))
const noLayer = { el: null, floating: false }
assert.equal(pick(railItem.getBoundingClientRect(), { 'first card': at(hiddenCard.getBoundingClientRect()) }, 'left'), 'first card', 'unclipped, the hidden card lies left of the rail')
assert.deepEqual(clippedBox(hiddenCard, noLayer, railItem), box(67, 290, 1, 230), 'all out of sight: a sliver at the row\'s left edge')
assert.deepEqual(clippedBox(partCard, noLayer, railItem), { left: 67, top: 290, right: 224, bottom: 520 }, 'partly in sight: the part in sight')
assert.deepEqual(clippedBox(hiddenCard, noLayer, partCard), box(-150, 290, 182, 230), 'seen from its own row: where it is')
assert.deepEqual(clippedBox(sideNode('past the right', trending, box(1400, 290, 182, 230)), noLayer, railItem), box(1279, 290, 1, 230), 'past the right edge: at it')
assert.equal(pick(railItem.getBoundingClientRect(), { 'first card': at(clippedBox(hiddenCard, noLayer, railItem)) }, 'left'), null, 'Left from Schedule: not the hidden card')
// All out of sight in another row counts as off screen (so Right from Schedule takes the card in sight); partly in sight, or seen
// from its own row, it does not.
assert.equal(outOfSightAcross(hiddenCard, railItem, new Map()), true)
assert.equal(outOfSightAcross(partCard, railItem, new Map()), false)
assert.equal(outOfSightAcross(hiddenCard, partCard, new Map()), false)
assert.match(navSrc, /inViewport: inViewport\(el\.getBoundingClientRect\(\)\) && !outOfSightAcross\(el, current, rows\)/)
assert.match(navSrc, /get inOwnRow \(\) \{ return ownRow !== null && sideRowOf\(el, rows\) === ownRow \}/)
// The row a card is in: Trending (it scrolls sideways); not the page around it, which only hides what overflows; none for the rail.
assert.equal(sideRowOf(partCard, new Map()), trending)
assert.equal(sideRowOf(railItem, new Map()), null)
assert.equal(sideRowOf(sideNode('banner button', homePage, box(69, 241, 109, 25)), new Map()), null, 'the page that hides overflow is not a row')
assert.equal(sideRowOf(sideNode('card in a short row', sideNode('short row', homePage, box(67, 560, 1213, 200), { overflowX: 'scroll' }, [1213, 1213]), box(67, 570, 260, 180)), new Map()), null, 'a row that does not overflow is not counted')

// Down or Right from a window's close control goes to its main control below it (Show details, review of 4 Dec); never Up or Left,
// and not to one above it.
const closeBox = box(1200, 20, 40, 40)
assert.equal(closeLeadsToEntry(closeBox, box(300, 300, 250, 50), 'down'), true)
assert.equal(closeLeadsToEntry(closeBox, box(300, 300, 250, 50), 'right'), true)
assert.equal(closeLeadsToEntry(closeBox, box(300, 300, 250, 50), 'up'), false)
assert.equal(closeLeadsToEntry(closeBox, box(300, 300, 250, 50), 'left'), false)
assert.equal(closeLeadsToEntry(box(1200, 400, 40, 40), box(300, 300, 250, 50), 'down'), false, 'a main control above it is not taken')
// Show details' Close (details-close) counts; its Reverse Episodes button wears the same "close" look but has a title, so it does not.
assert.match(CLOSE_CONTROL_SELECTOR, /\.details-close/)
assert.match(CLOSE_CONTROL_SELECTOR, /\.close:not\(\.order\):not\(\[title\]\):not\(\[data-shiro-tip\]\):not\(\[aria-label\]\)/, 'the hover text moved to data-shiro-tip still leaves Reverse Episodes out')
assert.match(CLOSE_CONTROL_SELECTOR, /\[data-shiro-tip="Close" i\]/)
assert.doesNotMatch(CLOSE_CONTROL_SELECTOR, /(^|, )\.close(,|$)/, 'a bare .close would also take Reverse Episodes')
const detailsSrc = readFileSync(new URL('../common/modals/details/DetailsModal.svelte', import.meta.url), 'utf8')
assert.match(detailsSrc, /<button class='[^']*details-close'/)
assert.match(detailsSrc, /<button class='[^']*order[^']*' [^>]*title='Reverse Episodes'/)
assert.match(detailsSrc, /data-dpad-entry/)
assert.match(navSrc, /current\.matches\(CLOSE_CONTROL_SELECTOR\)/)
assert.match(navSrc, /hasDirectBelow/, 'Down from DetailsModal × yields to an in-viewport control directly underneath (e.g. Episode 1) instead of jumping across to Watch Now')
// The panel's keys use the columns and keep the focused item in sight (popover.js).
const popSrc = readFileSync(new URL('../common/modules/lib/popover.js', import.meta.url), 'utf8')
assert.match(popSrc, /import \{ layerInfoOf, clippedBox \} from '\.\/dpadNavigate\.js'/)
assert.match(popSrc, /ARROWS\[event\.key\], own\.el\)/)
assert.match(popSrc, /el\.scrollIntoView\(\{ block: 'nearest', inline: 'nearest' \}\)/)
assert.doesNotMatch(popSrc, /\.focus\(\{ preventScroll: true \}\)\r?\n\s*\}\s*else if \(ARROWS/, 'the Tab move also scrolls the item into sight')
assert.doesNotMatch(popSrc, /^\s*[([`]/m, 'a line of popover.js begins with "(", "[" or "`"')
// The first press into a window: visibility counted, a text field focused read-only (review of 3 Dec).
assert.match(navSrc, /entryControl\(root, document\.activeElement, focusableIn\(root\), \(el\) => shownByStyle\(el\)\)/)
assert.match(navSrc, /focusControl\(entry\)/)
assert.doesNotMatch(navSrc, /entry\.focus\(\)/)
// A slider keeps Left and Right on Android too, so the TV remote changes Settings' Scale (review of 3 Dec): pressed in webos-html5-player-selftest.mjs.

// TV Settings (review of 4 Dec): Down from the Client tab went to "Reset to Defaults" scrolled off below (counted at the settings
// list's bottom edge, the only control lined up with the tab); the settings in sight come first. One in sight that is lined up still
// beats one that is not (a dropdown under the tab over a switch to the right).
const clientTab = box(20, 60, 120, 40)
const settingsPage = {
  'Torrent port': at(box(300, 140, 200, 32), { layer: 'settings' }),
  'Max connections': at(box(300, 200, 200, 32), { layer: 'settings' }),
  'Reset to Defaults': at(box(20, 759, 160, 1), { layer: 'settings', inViewport: false })
}
assert.equal(pickIn(clientTab, settingsPage, 'down', 'tabs'), 'Torrent port', 'Client tab: Down takes the first setting in sight')
assert.equal(pickIn(clientTab, { 'Reset to Defaults': settingsPage['Reset to Defaults'] }, 'down', 'tabs'), 'Reset to Defaults', 'nothing in sight: the far one')
assert.equal(pickIn(clientTab, { 'Sort: Last Updated': at(box(20, 759, 160, 1), { layer: 'settings', inViewport: false }), 'Use the miniplayer': at(box(853, 120, 40, 20), { layer: 'settings' }) }, 'down', 'tabs'), 'Use the miniplayer', 'Interface tab: the switch in sight, not the far sort')
assert.equal(pickIn(clientTab, { Dropdown: at(box(30, 160, 200, 32), { layer: 'settings' }), Switch: at(box(853, 120, 40, 20), { layer: 'settings' }) }, 'down', 'tabs'), 'Dropdown', 'a lined-up control in sight wins')
assert.equal(pickIn(clientTab, { 'Reset to Defaults': settingsPage['Reset to Defaults'], 'rail item': at(box(300, 140, 60, 60), { layer: 'rail', floating: true }) }, 'down', 'tabs'), 'Reset to Defaults', 'only the same layer\'s controls in sight take its place')
// The real tab row is page chrome with no layer (null): the first, layer-less pick took the far lined-up control (live TV walk of 4 Dec).
assert.equal(pickIn(clientTab, settingsPage, 'down', null), 'Torrent port', 'Client tab with no layer: the first setting in sight')
assert.equal(pickIn(clientTab, { 'Reset to Defaults': settingsPage['Reset to Defaults'] }, 'down', null), 'Reset to Defaults', 'no layer, nothing in sight: the far one')

// TV Schedule (review of 4 Dec): Up and Down stay in the focused show's day (data-dpad-column), then leave only to a control in no
// day; Left and Right cross days.
const { columnSteps, COLUMN_SELECTOR } = await import('../common/modules/lib/dpadNavigate.js')
assert.equal(COLUMN_SELECTOR, '[data-dpad-column]')
const colNode = (name, parentElement, column = false) => ({
  name,
  parentElement,
  column,
  closest (sel) { assert.equal(sel, COLUMN_SELECTOR); for (let p = this; p; p = p.parentElement) if (p.column) return p; return null },
  contains (x) { for (let p = x; p; p = p.parentElement) if (p === this) return true; return false }
})
const weekGrid = colNode('week grid', null)
const wednesday = colNode('Wednesday', weekGrid, true)
const saturday = colNode('Saturday', weekGrid, true)
const wedHead = colNode('Wednesday head', wednesday)
const wedLast = colNode('Wednesday last show', colNode('Wednesday body', wednesday))
const satSeventh = colNode('Saturday 7th show', colNode('Saturday body', saturday))
const prevWeek = colNode('Previous week', colNode('toolbar', null))
const othersOf = (cur) => [wedHead, wedLast, satSeventh, prevWeek].filter((el) => el !== cur)
const names = (steps) => steps.map((step) => step.map((el) => el.name))
assert.deepEqual(names(columnSteps(wedLast, othersOf(wedLast), 'down')), [['Wednesday head'], ['Previous week']], 'Down: its own day, then no day; never Saturday')
assert.deepEqual(names(columnSteps(wedHead, othersOf(wedHead), 'up')), [['Wednesday last show'], ['Previous week']], 'Up from a day\'s head: the bar above')
assert.deepEqual(names(columnSteps(wedLast, othersOf(wedLast), 'right')), [['Wednesday head', 'Saturday 7th show', 'Previous week']], 'Right crosses days')
assert.deepEqual(names(columnSteps(prevWeek, othersOf(prevWeek), 'down')), [['Wednesday head', 'Wednesday last show', 'Saturday 7th show']], 'from no day: every control')
assert.match(navSrc, /for \(const step of columnSteps\(current, others, direction\)\)/)
assert.match(navSrc, /const element = \/\*\* @type \{HTMLElement\} \*\/ \(pool\[index\]\)/)
const weekColSrc = readFileSync(new URL('../common/routes/seasonal/components/WeekColumn.svelte', import.meta.url), 'utf8')
assert.match(weekColSrc, /<div class='week-col [^>]*data-dpad-column>/)

// TV Schedule at 960 x 540 (review of 4 Dec): the week's arrows, Today and Refresh sit at the right of the bar (from x 627), over
// Saturday and Sunday only. Up from Friday's head (the first press lands there; the days scroll inside the frame, a layer of their
// own) went nowhere: in its day nothing is above it, and of the controls in no day none is lined up with it. Now it takes the nearest
// control above that does not float; the side rail (floating) is still never taken.
const weekBar = {
  'Previous week': at(box(627, 27, 40, 40), { layer: null, floating: false }),
  'Next week': at(box(786, 27, 40, 40), { layer: null, floating: false }),
  Today: at(box(830, 27, 66, 40), { layer: null, floating: false }),
  Refresh: at(box(900, 27, 40, 40), { layer: null, floating: false })
}
const weekRail = {
  Home: at(box(5, 30, 58, 60), { layer: 'rail', floating: true }),
  Schedule: at(box(5, 100, 58, 60), { layer: 'rail', floating: true })
}
const credit = { 'AnimeSchedule.net': at(box(86, 512, 110, 14), { layer: null, floating: false }) }
const thuHead = box(86, 85, 214, 50)
const friHead = box(300, 85, 214, 50)
const satHead = box(514, 85, 214, 50)
const noDay = { ...weekBar, ...weekRail, ...credit }
assert.equal(pickIn(friHead, noDay, 'up', 'week frame'), null, 'without the flag (as before): Up from Friday\'s head goes nowhere')
assert.equal(pickIn(friHead, noDay, 'up', 'week frame', false), 'Previous week', 'Up from Friday\'s head: the nearest control above, the previous-week arrow')
assert.equal(pickIn(thuHead, noDay, 'up', 'week frame', false), 'Previous week', 'Up from Thursday\'s head too')
assert.equal(pickIn(satHead, noDay, 'up', 'week frame', false), 'Previous week', 'Saturday\'s head is lined up with it, as before')
assert.equal(pickIn(box(728, 85, 214, 50), noDay, 'up', 'week frame', false), 'Today', 'Sunday\'s head: the control most over it, as before')
assert.equal(pickIn(friHead, { ...weekBar, ...weekRail, Airing: at(box(160, 27, 80, 40), { layer: null, floating: false }) }, 'up', 'week frame', false), 'Airing', 'signed in: the list tab nearer across')
assert.equal(pickIn(friHead, { ...weekRail, ...credit }, 'up', 'week frame', false), null, 'only the rail above: not taken')
// Down from the last show of a day reaches the credit link below it (a control in no day), not the rail.
assert.equal(pickIn(box(300, 420, 214, 60), noDay, 'down', 'week frame', false), 'AnimeSchedule.net')
assert.equal(pickIn(box(300, 420, 214, 60), { ...weekBar, ...weekRail }, 'down', 'week frame', false), null, 'no link below: Down stays')
// A control beside the head at its own height is no row above it (Left and Right's).
assert.equal(pickIn(friHead, { beside: at(box(600, 90, 40, 40), { layer: null, floating: false }) }, 'up', 'week frame', false), null)
// A pick out of sight gives way to one of its layer in sight that way.
assert.equal(pickIn(friHead, { far: at(box(520, 50, 40, 20), { layer: null, inViewport: false }), 'Previous week': weekBar['Previous week'] }, 'up', 'week frame', false), 'Previous week')
// The time picker (popover.js gives no flag) keeps its columns: Down from the last hour still goes to no minute.
assert.equal(pickIn(hourAt(23), without(timeCols(true), 'hour 23'), 'down', 'hours'), null)

// TV Settings (review of 4 Dec): a move into the tab row from outside lands on the open tab while it is in sight (Up from the open
// Client tab's first setting took "Download choice", the tab nearest by place); Left and Right inside the row keep their pick.
const { openTabFor, TAB_ROW_SELECTOR, OPEN_TAB_SELECTOR } = await import('../common/modules/lib/dpadChoice.js')
assert.equal(TAB_ROW_SELECTOR, '[data-dpad-tabs]')
assert.equal(OPEN_TAB_SELECTOR, '[data-dpad-active]')
const tabNode = (name, parentElement, marks = {}) => {
  const node = {
    name,
    parentElement,
    ...marks,
    kids: [],
    closest (sel) { assert.equal(sel, TAB_ROW_SELECTOR); for (let p = this; p; p = p.parentElement) if (p.tabs) return p; return null },
    contains (x) { for (let p = x; p; p = p.parentElement) if (p === this) return true; return false },
    querySelector (sel) {
      assert.equal(sel, OPEN_TAB_SELECTOR)
      const walk = (n) => { for (const k of n.kids) { if (k.open) return k; const f = walk(k); if (f) return f } return null }
      return walk(this)
    }
  }
  parentElement?.kids.push(node)
  return node
}
const settingsRoot = tabNode('settings', null)
const tabRow = tabNode('tab row', settingsRoot, { tabs: true })
const playerTabEl = tabNode('Player', tabRow)
const clientTabEl = tabNode('Client', tabRow, { open: true })
const downloadChoiceTab = tabNode('Download choice', tabRow)
const clientPage = tabNode('Client page', settingsRoot)
const firstSetting = tabNode('Torrent port', clientPage)
const always = () => true
assert.equal(openTabFor(firstSetting, downloadChoiceTab, always).name, 'Client', 'Up from the first setting: the open tab, not the nearest one')
assert.equal(openTabFor(firstSetting, clientTabEl, always).name, 'Client', 'the open tab picked by place stays')
assert.equal(openTabFor(firstSetting, downloadChoiceTab, (el) => el !== clientTabEl).name, 'Download choice', 'the open tab out of sight: the pick by place')
assert.equal(openTabFor(clientTabEl, downloadChoiceTab, always).name, 'Download choice', 'Right inside the row keeps its pick')
assert.equal(openTabFor(downloadChoiceTab, playerTabEl, always).name, 'Player', 'Left inside the row keeps its pick')
assert.equal(openTabFor(clientTabEl, firstSetting, always).name, 'Torrent port', 'a move out of the row is unchanged')
const noOpenRow = tabNode('row with no open tab', settingsRoot, { tabs: true })
const loneTab = tabNode('Lone', noOpenRow)
assert.equal(openTabFor(firstSetting, loneTab, always).name, 'Lone', 'a row with no open tab: the pick')
const plainPick = tabNode('Reset to Defaults', clientPage)
assert.equal(openTabFor(firstSetting, plainPick, always).name, 'Reset to Defaults', 'outside any tab row: the pick')
// dpadNavigate.js lands on the open tab; the Settings tab row and TabLabel's open tab carry the marks.
assert.match(navSrc, /const target = \/\*\* @type \{HTMLElement\} \*\/ \(openTabFor\(current, element, inSight\)\)/)
assert.match(navSrc, /focusControl\(target\)/)
const settingsPageSrc = readFileSync(new URL('../common/routes/settings/SettingsPage.svelte', import.meta.url), 'utf8')
assert.match(settingsPageSrc, /<div class='[^']*\btab-row' data-dpad-tabs /)
const tabLabelSrc = readFileSync(new URL('../common/components/tabs/TabLabel.svelte', import.meta.url), 'utf8')
assert.match(tabLabelSrc, /<div data-dpad-active=\{\$selectedTab === tab \? '' : undefined\}[^>]*class='tab-label /)

// TV Settings at 960 x 540, Interface > Sections and order (review of 4 Dec): Right from the Delete at the end of a row went up and
// left out of the settings (a layer of their own) to the tabs on top (no layer). Now Right takes another layer's control only when it
// is lined up beside the focused one, else the focus stays.
const rowDelete = box(560, 150, 36, 36)
const settingsTabs = { Interface: at(box(400, 30, 100, 40), { layer: null }), About: at(box(820, 30, 100, 40), { layer: null }) }
const sectionsRows = { 'next row Delete': at(box(560, 196, 36, 36), { layer: 'settings' }), 'next row section': at(box(40, 196, 170, 36), { layer: 'settings' }) }
assert.equal(pick(rowDelete, { ...settingsTabs, ...sectionsRows }, 'right'), 'About', 'without layers: Right went up to a tab')
assert.equal(pickIn(rowDelete, { ...settingsTabs, ...sectionsRows }, 'right', 'settings', false), null, 'Delete at the end of a row: Right stays')
assert.equal(pickIn(rowDelete, { ...settingsTabs, ...sectionsRows, beside: at(box(640, 150, 200, 36), { layer: 'other list' }) }, 'right', 'settings', false), 'beside', 'a control of another layer lined up beside it is still reached')
assert.equal(pickIn(rowDelete, { ...settingsTabs, ...sectionsRows, 'own beside': at(box(620, 150, 40, 36), { layer: 'settings' }) }, 'right', 'settings', false), 'own beside', 'its own layer first, as before')

// Gamepad / TV carousel regressions:
// 1) Pressing Right on the rightmost visible card must advance to the off-screen next card in its own row (`inOwnRow`),
//    never letting `inSightFirst` hijack focus to an unrelated in-viewport control in the same layer.
const rightEdgeCard = box(1040, 220, 190, 296)
const rowAndChrome = {
  'next card off-screen': at(box(1250, 220, 190, 296), { inViewport: false, inOwnRow: true, layer: 'home' }),
  'header btn right': at(box(1210, 120, 40, 32), { inViewport: true, inOwnRow: false, layer: 'home' })
}
assert.equal(pickIn(rightEdgeCard, rowAndChrome, 'right', 'home', false), 'next card off-screen', 'inSightFirst keeps off-screen inOwnRow card instead of jumping to an in-viewport button')

// 2) A horizontal card carousel whose overflow-x:scroll forces overflow-y:auto (and slight card-zoom vertical overhang)
//    must NOT be misclassified as a vertical scroll layer by layerInfoOf (otherwise Down gets trapped inside the row).
const verticalHome = {
  parentElement: null,
  style: { overflowY: 'scroll', overflowX: 'hidden' },
  scrollHeight: 2400,
  clientHeight: 800,
  scrollWidth: 1280,
  clientWidth: 1280,
  matches: () => false
}
const horizontalRow = {
  parentElement: verticalHome,
  style: { overflowX: 'scroll', overflowY: 'auto' },
  scrollHeight: 332,
  clientHeight: 320,
  scrollWidth: 3200,
  clientWidth: 1200,
  matches: (sel) => sel.includes('.seasonal-row')
}
const zoomedPoster = {
  parentElement: horizontalRow,
  style: {},
  scrollHeight: 0,
  clientHeight: 0,
  scrollWidth: 0,
  clientWidth: 0,
  matches: () => false
}
assert.equal(layerInfoOf(zoomedPoster, new Map()).el, verticalHome, 'horizontal carousel row with slight zoom overhang resolves to parent vertical scroller')

// 3) TodayTimelineRow & MissedPosterGrid both load ahead on focusin so gamepad/TV Right never stalls at the initial slice.
const todayRowSrc = readFileSync(new URL('../common/routes/home/components/TodayTimelineRow.svelte', import.meta.url), 'utf8')
const missedGridSrc = readFileSync(new URL('../common/routes/seasonal/components/MissedPosterGrid.svelte', import.meta.url), 'utf8')
assert.match(todayRowSrc, /on:focusin=\{loadAheadOfFocus\}/)
assert.match(missedGridSrc, /on:focusin=\{loadAheadOfFocus\}/)

console.log('dpad-choice selftest: 185 checks passed')
