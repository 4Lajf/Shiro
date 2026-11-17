// The search modal's section tabs never hide (owner 2026-11-02: tabs in the Autoplay row, at most two toolbar rows; UI main
// 2026-11-05: "Raw list" sat cut off behind Refresh). tabsRow.js keeps them beside the controls while they fit and gives them the
// second toolbar row, wrapping, when they don't; the row no longer scrolls sideways with a hidden scrollbar.
// Run: node --experimental-default-type=module scripts/tabs-row-selftest.mjs
import assert from 'node:assert/strict'
import { tabsFitInline, tabsThatFit, tabsKeptInline, openingTab } from '../common/modules/lib/tabsRow.js'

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
    assert.deepEqual(tabsKeptInline({ ...at, rowWidth: 200 }), [0], 'no room at all: one tab stays, the rest are in More')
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

  ok('the selected tab never goes into More: it takes the last kept place', () => {
    const tabWidths = [108, 62, 120, 110, 128, 86, 70]
    assert.deepEqual(tabsThatFit({ rowWidth: 479, tabWidths, gap: 3.07, moreWidth: 64, active: 6 }), [0, 1, 2, 6])
    assert.deepEqual(tabsThatFit({ rowWidth: 359, tabWidths, gap: 3.07, moreWidth: 64, active: 4 }), [0, 4])
    assert.deepEqual(tabsThatFit({ rowWidth: 100, tabWidths, gap: 3.07, moreWidth: 64, active: 4 }), [4], 'at least the selected tab stays')
    assert.deepEqual(tabsThatFit({ rowWidth: 100, tabWidths, gap: 3.07, moreWidth: 64 }), [0], 'at least one tab stays')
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

  console.log(`tabs-row-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
