// The search modal's section tabs never hide (owner 2026-11-02: tabs in the Autoplay row, at most two toolbar rows; UI main
// 2026-11-05: "Raw list" sat cut off behind Refresh). tabsRow.js keeps them beside the controls while they fit and gives them the
// second toolbar row, wrapping, when they don't; the row no longer scrolls sideways with a hidden scrollbar.
// Run: node --experimental-default-type=module scripts/tabs-row-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tabsFitInline, tabsThatFit, tabsKeptInline, openingTab, onSameLine } from '../common/modules/lib/tabsRow.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

try {
  ok('the case of shot 61 (CSS px read off the screenshot at 1.25): six tabs do not fit beside the controls, so they take the second row', () => {
    // Toolbar 826 wide; Autoplay + episode 154; Refresh + 1080p 96; Recommended, Usenet, Other language, Possibly inaccurate,
    // Unseeded, Raw list; 0.4rem gaps and 1rem margins at the 48% root size (7.68 px).
    const tabWidths = [108, 62, 106, 128, 86, 70]
    assert.equal(tabsFitInline({ rowWidth: 826, leftWidth: 154, rightWidth: 96, tabWidths, gap: 3.07, margin: 15.36 }), false)
    assert.equal(tabsFitInline({ rowWidth: 1300, leftWidth: 154, rightWidth: 96, tabWidths, gap: 3.07, margin: 15.36 }), true, 'a wide modal keeps one row')
  })

  ok('R8 (14 Nov, X2): the filter box is the first row, so the tabs stay in the Autoplay row: those with no room go into More', () => {
    // Shot 61 again: 826 - 154 - 96 - 15.36 = 560.64 px between the controls, beside a 64 px More.
    const tabWidths = [108, 62, 106, 128, 86, 70]
    const at = { rowWidth: 826, leftWidth: 154, rightWidth: 96, tabWidths, gap: 3.07, margin: 15.36, moreWidth: 64 }
    const kept = tabsKeptInline(at)
    assert.deepEqual(kept, [0, 1, 2, 3])
    const used = kept.reduce((sum, i) => sum + tabWidths[i], 0) + 3.07 * kept.length + 64
    assert.ok(used <= 826 - 154 - 96 - 15.36, `kept tabs and More fit between the controls (${used})`)
    assert.deepEqual(tabsKeptInline({ ...at, rowWidth: 1300 }), [0, 1, 2, 3, 4, 5], 'a wide modal keeps every tab')
    assert.deepEqual(tabsKeptInline({ ...at, active: 5 }), [0, 1, 2, 3, 5], "the selected tab stays in the row (Raw list fits where Unseeded did not)")
    assert.deepEqual(tabsKeptInline({ ...at, rowWidth: 200 }), [], 'no room beside More: all tabs fold into the single active-tab dropdown')
  })

  ok('11.34: at 375 px phone width, tabs fold into one dropdown instead of overlapping Refresh and Quality', () => {
    // 375 px window: ~329 px row inside padding; left 154 px, right 96 px, margins 15.36 px -> ~63.6 px left for tabs.
    // Active "Recommended" (109 px) + gap (3.07 px) + "More" (63 px) = 175.07 px > 63.6 px -> fold all tabs into one dropdown.
    const tabWidths = [109, 62, 110, 128, 86, 70]
    assert.deepEqual(
      tabsKeptInline({ rowWidth: 329, leftWidth: 154, rightWidth: 96, tabWidths, gap: 3.07, margin: 15.36, moreWidth: 63, active: 0 }),
      [],
      '375 px with Recommended active folds all tabs into one button'
    )
    assert.deepEqual(
      tabsKeptInline({ rowWidth: 329, leftWidth: 154, rightWidth: 96, tabWidths, gap: 3.07, margin: 15.36, moreWidth: 63, active: 3 }),
      [],
      '375 px with a wider tab active also folds all tabs'
    )
    // Once room fits active + gap + More (62 + 3.07 + 63 = 128.07 <= 135), that tab stays beside More.
    assert.deepEqual(
      tabsKeptInline({ rowWidth: 400, leftWidth: 154, rightWidth: 96, tabWidths, gap: 3.07, margin: 15.36, moreWidth: 63, active: 1 }),
      [1],
      'a narrower active tab that fits beside More stays inline'
    )
  })

  ok('the boundary: exactly fitting stays inline, one pixel short moves; a single tab and no tabs', () => {
    assert.equal(tabsFitInline({ rowWidth: 300, leftWidth: 100, rightWidth: 100, tabWidths: [40, 40], gap: 10, margin: 10 }), true)
    assert.equal(tabsFitInline({ rowWidth: 299, leftWidth: 100, rightWidth: 100, tabWidths: [40, 40], gap: 10, margin: 10 }), false)
    assert.equal(tabsFitInline({ rowWidth: 250, leftWidth: 100, rightWidth: 100, tabWidths: [40] }), true)
    assert.equal(tabsFitInline({ rowWidth: 200, leftWidth: 100, rightWidth: 100, tabWidths: [] }), true)
  })

  ok('live 2026-11-07, seven tabs on their own 479 px row (a 520 px window): they took two lines, a third toolbar row; now the rest go into More', () => {
    // Widths read in the app (CSS px): Recommended, Usenet, Private trackers, Other language, Possibly inaccurate, Unseeded, Raw list.
    const tabWidths = [108, 62, 120, 110, 128, 86, 70]
    const gap = 3.07
    assert.deepEqual(tabsThatFit({ rowWidth: 873, tabWidths, gap }), [0, 1, 2, 3, 4, 5, 6], 'a wide list keeps all seven on the row')
    const kept = tabsThatFit({ rowWidth: 479, tabWidths, gap, moreWidth: 64 })
    assert.deepEqual(kept, [0, 1, 2, 3])
    const used = kept.reduce((sum, i) => sum + tabWidths[i], 0) + gap * kept.length + 64
    assert.ok(used <= 479, `kept tabs and More fit one line (${used})`)
  })

  ok('the selected tab stays on the row while it fits beside More, and folds into one dropdown when even it does not fit', () => {
    const tabWidths = [108, 62, 120, 110, 128, 86, 70]
    assert.deepEqual(tabsThatFit({ rowWidth: 479, tabWidths, gap: 3.07, moreWidth: 64, active: 6 }), [0, 1, 2, 6])
    assert.deepEqual(tabsThatFit({ rowWidth: 359, tabWidths, gap: 3.07, moreWidth: 64, active: 4 }), [0, 4])
    assert.deepEqual(tabsThatFit({ rowWidth: 100, tabWidths, gap: 3.07, moreWidth: 64, active: 4 }), [], 'active tab + More would overflow 100 px: fold all into one dropdown')
    assert.deepEqual(tabsThatFit({ rowWidth: 100, tabWidths, gap: 3.07, moreWidth: 64 }), [], 'first tab + More would overflow 100 px: fold all into one dropdown')
    assert.deepEqual(tabsThatFit({ rowWidth: 196, tabWidths, gap: 3.07, moreWidth: 64, active: 4 }), [4], 'active tab + More fits in 196 px: stays inline')
  })

  ok('a new list opens on Recommended when it has rows, else on the first other tab that has (never the list of everything)', () => {
    const tabs = (counts) => ['main', 'usenet', 'private', 'foreign', 'possible', 'dead', 'raw'].filter((id) => id === 'main' || counts[id]).map((id) => ({ id, count: counts[id] || 0 }))
    assert.equal(openingTab(tabs({ main: 4, foreign: 2, raw: 6 })), 'main')
    // Nothing in English: the two Chinese-subbed downloads are under "Other language" (the server's sample of 2026-11-12).
    assert.equal(openingTab(tabs({ foreign: 2, raw: 2 })), 'foreign')
    assert.equal(openingTab(tabs({ usenet: 1, foreign: 2, raw: 3 })), 'usenet', 'the first in the order of the row')
    assert.equal(openingTab(tabs({ possible: 3, dead: 1, raw: 4 })), 'possible')
    assert.equal(openingTab(tabs({ raw: 5 })), 'main', 'the list of everything is never opened by itself')
    assert.equal(openingTab(tabs({})), 'main', 'an empty list stays on Recommended, where its line is')
    assert.equal(openingTab([]), 'main')
    assert.equal(openingTab(null), 'main')
  })

  ok('11.34 wiring: ReleaseSearch marks data-folded on .section-tabs and tabsRow guards baseMoreWidth against it', () => {
    const modal = readFileSync(new URL('../common/modals/torrent/components/ReleaseSearch.svelte', import.meta.url), 'utf8')
    const action = readFileSync(new URL('../common/modules/lib/tabsRow.js', import.meta.url), 'utf8')
    assert.match(modal, /class='section-tabs [^']*'[^>]*data-folded=\{allTabsFolded \? 'true' : undefined\}/)
    assert.match(action, /!tabs\.hasAttribute\('data-folded'\)/)
  })

  ok('a phone\'s wrapped toolbar: only the controls on the tabs\' own line take room from them (onSameLine)', () => {
    // Several servers at 360 px: chooser + Episode + Autoplay fill line 1 (top 0); the tabs (top 40) share line 2 with Refresh + Quality.
    const tabs = { top: 40, height: 34 }
    assert.equal(onSameLine({ top: 0, height: 34 }, tabs), false, 'the first line is not the tabs\'')
    assert.equal(onSameLine({ top: 40, height: 34 }, tabs), true)
    assert.equal(onSameLine({ top: 41, height: 32 }, tabs), true, 'a 32 px button centred on the 34 px line')
    assert.equal(onSameLine({ top: 0, height: 42 }, { top: -3, height: 48 }), true, 'TV: the padded tabs overlap the controls beside them')
    assert.equal(onSameLine({ top: 0, height: 34 }, { top: 34, height: 34 }), false, 'touching lines are two lines')
    assert.equal(onSameLine(null, tabs), false)
    // One server: Episode, Autoplay and the right-hand controls on line 1, the tabs alone on line 2 get the whole 336 px row.
    assert.deepEqual(tabsKeptInline({ rowWidth: 336, leftWidth: 0, rightWidth: 0, tabWidths: [120, 62, 70], gap: 3.5, moreWidth: 63 }), [0, 1, 2])
  })

  ok('mobile toolbar wiring: the server chooser takes the wide slot with several servers, Autoplay shrinks to an icon, one server gives the tabs line 2', () => {
    const modal = readFileSync(new URL('../common/modals/torrent/components/ReleaseSearch.svelte', import.meta.url), 'utf8')
    const action = readFileSync(new URL('../common/modules/lib/tabsRow.js', import.meta.url), 'utf8')
    assert.match(modal, /import \{ phoneLayout \} from '@\/modules\/layout\.js'/)
    assert.match(modal, /\$: mobileToolbar = \$phoneLayout && !SUPPORTS\.isTV/)
    assert.match(modal, /\$: serverSlot = mobileToolbar && serverOptions\.length > 1/)
    assert.match(modal, /class='toolbar-row [^']*' class:server-slot=\{serverSlot\}/)
    assert.match(modal, /source-picker-wide' use:hoverTip=\{sourceTriggerTip\}/)
    // The kit has `text-left`, not `text-start`: without it the stretched chooser centres its label.
    assert.doesNotMatch(modal, /text-start[^']*source-picker-btn/)
    // Compact button carries a hover/hold tip and lights up while on or counting down (R152).
    assert.match(modal, /use:hoverTip=\{autoplayCounting \? `Autoplay in \$\{countdown\}s \(tap to cancel\)` : \$settings\.rssAutoplay \? 'Autoplay: on for new searches' : 'Autoplay: off'\}/)
    assert.match(modal, /class='form-control control [^']*autoplay-compact' class:bg-dark-very-light=\{!autoplayOn\} class:active=\{autoplayOn\}/)
    assert.match(modal, /\.toolbar-row:not\(\.server-slot\) \.section-tabs \{\s*order: 1;\s*flex: 1 0 100%;/)
    // Theme tokens only: the controls' own surfaces and the app's colours, never a raw hex or rgba of their own.
    const css = modal.slice(modal.indexOf('.source-picker-btn {'), modal.indexOf('.px-25 {'))
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(/i)
    assert.match(action, /beside\(left\)/)
    assert.match(action, /beside\(right\)/)
  })

  console.log(`tabs-row-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
