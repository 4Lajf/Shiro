/**
 * Verifies that Shiro has zero native OS tooltips and zero Quartermoon pseudo-tooltips left:
 *  1. `common/main.js` installs `installTitleTips()` at startup.
 *  2. Zero `data-toggle="tooltip"` / `data-title=` Quartermoon tooltips or `<svg><title>` tags exist in `common/`.
 *  3. `absorbTitleElement` and `absorbTitlesInTree` eagerly strip every native `title` attribute (including nested
 *     subtrees, reactive updates, empty clears, `<iframe>` accessibility-only titles, and `<svg><title>`).
 *
 * Run: node --experimental-default-type=module scripts/title-tips-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { attr } from 'svelte/internal'
import { absorbTitleElement, absorbTitlesInTree, findTipOwner, isOverflowing, isRedundantTip, OVERFLOW_TIP, TITLE_STASH } from '../common/modules/lib/hoverTip.js'

const root = fileURLToPath(new URL('..', import.meta.url))

// 1. Static audit across `common/`
const mainSrc = readFileSync(join(root, 'common/main.js'), 'utf8')
assert.match(mainSrc, /\binstallTitleTips\s*\(\s*\)/, 'common/main.js must call installTitleTips()')

const skip = new Set(['node_modules', 'vendor', 'fixtures'])
const badQuartermoon = []
const badSvgTitle = []
function walk (dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full)
      continue
    }
    if (!/\.(svelte|js)$/.test(entry.name) || /\.selftest\./.test(entry.name)) continue
    const src = readFileSync(full, 'utf8')
    const rel = relative(root, full).replace(/\\/g, '/')
    if (/data-toggle=['"]tooltip['"]/.test(src) || /\bdata-title=/.test(src)) badQuartermoon.push(rel)
    if (entry.name.endsWith('.svelte') && /<svg\b[\s\S]*?<title\b/i.test(src)) badSvgTitle.push(rel)
  }
}
walk(join(root, 'common'))
assert.deepEqual(badQuartermoon, [], `Quartermoon tooltips still present in: ${badQuartermoon.join(', ')}`)
assert.deepEqual(badSvgTitle, [], `Native <svg><title> still present in: ${badSvgTitle.join(', ')}`)

// 2. Runtime DOM stand-in verifying eager stripping & mutation edge cases
function makeEl (tagName, attrs = {}, { textContent = '', children = [] } = {}) {
  const map = new Map(Object.entries(attrs))
  const el = {
    tagName: tagName.toUpperCase(),
    textContent,
    parentElement: null,
    children: [],
    removed: false,
    getAttribute: (k) => (map.has(k) ? map.get(k) : null),
    setAttribute: (k, v) => { map.set(k, String(v)) },
    removeAttribute: (k) => { map.delete(k) },
    hasAttribute: (k) => map.has(k),
    remove () {
      this.removed = true
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this)
        this.parentElement = null
      }
    },
    querySelectorAll () {
      const out = []
      const visit = (node) => {
        for (const c of node.children) {
          if (c.hasAttribute('title') || (c.tagName === 'TITLE' && c.parentElement?.tagName === 'SVG')) out.push(c)
          visit(c)
        }
      }
      visit(this)
      return out
    }
  }
  for (const child of children) {
    child.parentElement = el
    el.children.push(child)
  }
  return el
}

const justStripped = new WeakSet()

// 2a. Initial strip on nested parent + child (e.g. hero logo inside banner) leaves zero `title` attributes
{
  const child = makeEl('img', { title: 'Frieren\nClick to switch to English logo' })
  const parent = makeEl('div', { title: 'Outer wrapper' }, { children: [child] })
  absorbTitlesInTree(parent, { justStripped })
  assert.equal(parent.hasAttribute('title'), false)
  assert.equal(child.hasAttribute('title'), false)
  assert.equal(parent.getAttribute(TITLE_STASH), 'Outer wrapper')
  assert.equal(child.getAttribute(TITLE_STASH), 'Frieren\nClick to switch to English logo')

  // Simulated MutationObserver echo from our own removeAttribute('title') keeps stashed text intact
  const echo = absorbTitleElement(child, { justStripped, fromAttributeMutation: true })
  assert.equal(echo.changed, false)
  assert.equal(child.getAttribute(TITLE_STASH), 'Frieren\nClick to switch to English logo')

  // Clicking hero logo mutates `title` in place: immediately stripped and reports changed=true with new text
  child.setAttribute('title', 'Frieren\nClick to switch to Japanese logo')
  const updated = absorbTitleElement(child, { justStripped, fromAttributeMutation: true })
  assert.equal(child.hasAttribute('title'), false)
  assert.equal(updated.changed, true)
  assert.equal(updated.text, 'Frieren\nClick to switch to Japanese logo')
  assert.equal(child.getAttribute(TITLE_STASH), 'Frieren\nClick to switch to Japanese logo')

  // Clearing `title` to empty string clears `data-shiro-tip` instead of keeping stale text
  child.setAttribute('title', '')
  const cleared = absorbTitleElement(child, { justStripped, fromAttributeMutation: true })
  assert.equal(child.hasAttribute('title'), false)
  assert.equal(cleared.changed, true)
  assert.equal(child.getAttribute(TITLE_STASH), null)
}

// 2a'. A component with nothing to say any more removes its `title` (Svelte's own `attr`), which is long gone: the kept text goes too
{
  const button = makeEl('button')
  const gone = []
  attr(button, 'title', 'Connect to a TV to send subtitles')
  absorbTitleElement(button, { justStripped, onFocusStop: (el) => { el.setAttribute('tabindex', '0'); el.setAttribute('data-shiro-tip-stop', '') }, onTipGone: (el) => gone.push(el) })
  assert.equal(button.getAttribute(TITLE_STASH), 'Connect to a TV to send subtitles', 'taking the title off keeps the text')
  attr(button, 'title', undefined)
  assert.equal(button.getAttribute(TITLE_STASH), null)
  assert.equal(button.hasAttribute('tabindex'), false, 'and the remote no longer stops there for it')
  assert.deepEqual(gone, [button], 'an open tip is told')
  attr(button, 'title', 'Send')
  absorbTitleElement(button, { justStripped, fromAttributeMutation: true })
  assert.equal(button.getAttribute(TITLE_STASH), 'Send', 'a new text is taken again')
}

// 2a''. An icon's `title` was its name for a screen reader: it stays its name
{
  const svg = makeEl('svg')
  const mute = makeEl('span', { title: 'Mute [M]' }, { children: [svg] })
  absorbTitlesInTree(mute, { justStripped })
  assert.equal(mute.getAttribute('aria-label'), 'Mute', 'without the key')
  mute.setAttribute('title', 'Unmute [PgDn]')
  absorbTitleElement(mute, { justStripped, fromAttributeMutation: true })
  assert.equal(mute.getAttribute('aria-label'), 'Unmute', 'the name follows the title')
  mute.setAttribute('title', '')
  absorbTitleElement(mute, { justStripped, fromAttributeMutation: true })
  assert.equal(mute.getAttribute('aria-label'), null)
  const named = makeEl('button', { title: 'Close this [X]', 'aria-label': 'Close' })
  const worded = makeEl('button', { title: 'More about it' }, { textContent: 'Details' })
  for (const el of [named, worded]) absorbTitleElement(el, { justStripped })
  assert.deepEqual([named, worded].map((el) => el.getAttribute('aria-label')), ['Close', null], 'a name of its own is kept')
}

// 2b. <iframe> moves `title` to `aria-label` without stashing into `data-shiro-tip`
{
  const frame = makeEl('iframe', { title: 'Trailer Video' })
  absorbTitleElement(frame, { justStripped })
  assert.equal(frame.hasAttribute('title'), false)
  assert.equal(frame.getAttribute(TITLE_STASH), null)
  assert.equal(frame.getAttribute('aria-label'), 'Trailer Video')
}

// 2c. <svg><title> is absorbed onto <svg> and removed; <head><title> stays untouched
{
  const svgTitle = makeEl('title', {}, { textContent: 'Play icon' })
  const svg = makeEl('svg', {}, { children: [svgTitle] })
  absorbTitlesInTree(svg, { justStripped })
  assert.equal(svgTitle.removed, true)
  assert.equal(svg.getAttribute(TITLE_STASH), 'Play icon')

  const docTitle = makeEl('title', {}, { textContent: 'Shiro' })
  const head = makeEl('head', {}, { children: [docTitle] })
  absorbTitlesInTree(head, { justStripped })
  assert.equal(docTitle.removed, false)
}

// 2d. Overflow-only tooltips (`data-tip-overflow`) suppress when text fits and show when truncated;
//     when suppressed, `findTipOwner` falls through to any outer element with its own tooltip.
{
  const fits = Object.assign(makeEl('div', { [TITLE_STASH]: 'Vertex Force', [OVERFLOW_TIP]: '' }), {
    scrollWidth: 80, clientWidth: 180, scrollHeight: 20, clientHeight: 20, style: { whiteSpace: 'nowrap' }
  })
  assert.equal(isOverflowing(fits), false)
  assert.equal(findTipOwner(fits), null)

  // Single-line `nowrap` ignores vertical descender jitter
  const nowrapJitter = Object.assign(makeEl('div', { [TITLE_STASH]: 'Short', [OVERFLOW_TIP]: '' }), {
    scrollWidth: 60, clientWidth: 180, scrollHeight: 23, clientHeight: 20, style: { whiteSpace: 'nowrap' }
  })
  assert.equal(isOverflowing(nowrapJitter), false)
  assert.equal(findTipOwner(nowrapJitter), null)

  // Horizontally truncated single-line text shows its tip
  const clippedX = Object.assign(makeEl('div', { [TITLE_STASH]: 'Tsuihou Sareta Tensei Juukishi wa Game Chishiki de Musou Suru', [OVERFLOW_TIP]: '' }), {
    scrollWidth: 320, clientWidth: 180, scrollHeight: 20, clientHeight: 20, style: { whiteSpace: 'nowrap' }
  })
  assert.equal(isOverflowing(clippedX), true)
  assert.equal(findTipOwner(clippedX), clippedX)

  // Vertically line-clamped multi-line text shows its tip
  const clippedY = Object.assign(makeEl('div', { [TITLE_STASH]: 'Very long multi-line title', [OVERFLOW_TIP]: '' }), {
    scrollWidth: 180, clientWidth: 180, scrollHeight: 60, clientHeight: 40, style: { whiteSpace: 'normal' }
  })
  assert.equal(isOverflowing(clippedY), true)
  assert.equal(findTipOwner(clippedY), clippedY)

  // Non-overflowing inner `data-tip-overflow` falls through to outer tooltip (e.g. CastAndStaff role inside link button)
  const innerRole = Object.assign(makeEl('span', { [TITLE_STASH]: 'Director', [OVERFLOW_TIP]: '' }), {
    scrollWidth: 50, clientWidth: 120, scrollHeight: 16, clientHeight: 16, style: { whiteSpace: 'nowrap' }
  })
  const outerBtn = makeEl('button', { [TITLE_STASH]: 'Copy link (right-click opens the site)' }, { children: [innerRole] })
  assert.equal(findTipOwner(innerRole), outerBtn)

  // Once inner role overflows, it wins over outer button
  innerRole.scrollWidth = 220
  assert.equal(findTipOwner(innerRole), innerRole)
}

// 2e. Redundant tooltips repeating an element's own fully visible text are suppressed, while icon-only,
//     informative, or truncated buttons keep their tips.
{
  const echoBtn = Object.assign(makeEl('button', { [TITLE_STASH]: 'Trailer' }, { textContent: 'Trailer' }), {
    scrollWidth: 60, clientWidth: 80, scrollHeight: 20, clientHeight: 20, style: { whiteSpace: 'nowrap' }
  })
  assert.equal(isRedundantTip(echoBtn, 'Trailer'), true)
  assert.equal(findTipOwner(echoBtn), null)

  const truncatedBtn = Object.assign(makeEl('button', { [TITLE_STASH]: 'Very Long Trailer Name' }, { textContent: 'Very Long Trailer Name' }), {
    scrollWidth: 240, clientWidth: 120, scrollHeight: 20, clientHeight: 20, style: { whiteSpace: 'nowrap' }
  })
  assert.equal(isRedundantTip(truncatedBtn, 'Very Long Trailer Name'), false)
  assert.equal(findTipOwner(truncatedBtn), truncatedBtn)

  const iconBtn = makeEl('button', { [TITLE_STASH]: 'Close' }, { textContent: '' })
  assert.equal(isRedundantTip(iconBtn, 'Close'), false)
  assert.equal(findTipOwner(iconBtn), iconBtn)

  const infoBtn = makeEl('button', { [TITLE_STASH]: 'Copy link (right-click opens the site)' }, { textContent: 'AniList' })
  assert.equal(isRedundantTip(infoBtn, 'Copy link (right-click opens the site)'), false)
  assert.equal(findTipOwner(infoBtn), infoBtn)
}

console.log('title-tips selftest: PASS (zero native OS or Quartermoon tooltips; overflow & redundant tips verified)')
