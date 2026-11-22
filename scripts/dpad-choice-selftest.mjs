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
import { chooseNext, keepsArrowKey, liesToward, linedUp, gapAlong } from '../common/modules/lib/dpadChoice.js'

const box = (x, y, w, h) => ({ left: x, top: y, right: x + w, bottom: y + h })
const at = (b, more = {}) => ({ box: b, inViewport: true, visible: true, ...more })
const pick = (current, named, direction) => {
  const names = Object.keys(named)
  const i = chooseNext(current, names.map((n) => named[n]), direction)
  return i === -1 ? null : names[i]
}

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
const pickIn = (current, named, direction, layer) => { const names = Object.keys(named); const i = chooseNext(current, names.map((n) => named[n]), direction, layer); return i === -1 ? null : names[i] }
assert.equal(pick(card, { ...floating, ...under }, 'down'), 'Seek', 'without layers the floating bar is nearer')
assert.equal(pickIn(card, { ...floating, ...under, ...sideLinks }, 'down', 'page'), 'NARUTO: Shippuuden', 'the poster most under the card')
assert.equal(pickIn(card, { ...floating, ...sideLinks }, 'down', 'page'), 'Seek', 'nothing more below in the page: the bar')
assert.equal(pickIn(floating.Seek.box, { 'Play/Pause': floating['Play/Pause'], ...under }, 'down', 'bar'), 'Play/Pause')
// From the page's first poster, left goes to the sidebar (another layer) when the page has nothing to its left.
assert.equal(pickIn(box(54, 413, 161, 299), { 'sidebar 413': at(box(6, 413, 43, 37), { layer: null }), 'next poster': at(box(215, 413, 161, 299), { layer: 'page' }) }, 'left', 'page'), 'sidebar 413')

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
assert.match(clickSrc, /^import \{ navigateDPad as moveFocus \} from '\.\/dpadNavigate\.js'\r?$/m)
assert.match(clickSrc, /keepsArrowKey\(activeEl, e\.key\)/)
assert.match(clickSrc, /lastInteractionMethod = 'dpad'\r?\n\s*moveFocus\(DirectionKeyMap\[e\.key\]\)/)
const navSrc = readFileSync(new URL('../common/modules/lib/dpadNavigate.js', import.meta.url), 'utf8')
assert.match(navSrc, /import \{ chooseNext \} from '\.\/dpadChoice\.js'/)
assert.match(navSrc, /direction, layerOf\(current, seen\)\)/, 'the focused control\'s layer is given')

console.log('dpad-choice selftest: 65 checks passed')
