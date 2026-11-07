// The search modal's section tabs never hide (owner 2026-11-02: tabs in the Autoplay row, at most two toolbar rows; UI main
// 2026-11-05: "Raw list" sat cut off behind Refresh). tabsRow.js keeps them beside the controls while they fit and gives them the
// second toolbar row, wrapping, when they don't; the row no longer scrolls sideways with a hidden scrollbar.
// Run: node --experimental-default-type=module scripts/tabs-row-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tabsFitInline, tabsThatFit } from '../common/modules/lib/tabsRow.js'

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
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

  ok('the boundary: exactly fitting stays inline, one pixel short moves; a single tab and no tabs', () => {
    assert.equal(tabsFitInline({ rowWidth: 300, leftWidth: 100, rightWidth: 100, tabWidths: [40, 40], gap: 10, margin: 10 }), true)
    assert.equal(tabsFitInline({ rowWidth: 299, leftWidth: 100, rightWidth: 100, tabWidths: [40, 40], gap: 10, margin: 10 }), false)
    assert.equal(tabsFitInline({ rowWidth: 250, leftWidth: 100, rightWidth: 100, tabWidths: [40] }), true)
    assert.equal(tabsFitInline({ rowWidth: 200, leftWidth: 100, rightWidth: 100, tabWidths: [] }), true)
  })

  ok('the modal measures its own toolbar, and the tab row neither scrolls sideways nor hides its scrollbar any more', () => {
    const modal = source('common/modals/torrent/components/TorrentResults.svelte')
    assert.match(modal, /<div class='toolbar-row [^']*' use:tabsRow on:tabsoverflow=/)
    assert.match(modal, /<div class='toolbar-left /)
    assert.match(modal, /<div class='toolbar-right /)
    const css = modal.slice(modal.indexOf('.section-tabs {'), modal.indexOf('.section-tab {'))
    assert.doesNotMatch(css, /overflow-x:\s*auto|scrollbar-width:\s*none|::-webkit-scrollbar/)
    assert.match(css, /\.section-tabs:global\(\.own-row\) \{[^}]*flex: 1 1 100%;[^}]*flex-wrap: wrap !important;/)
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

  ok('the modal renders More from the action\'s list, measured but unseen while empty', () => {
    const modal = source('common/modals/torrent/components/TorrentResults.svelte')
    assert.match(modal, /data-tab=\{t\.id\}/)
    assert.match(modal, /class:tab-overflowed=\{hiddenTabs\.includes\(t\.id\)\}/)
    assert.match(modal, /<div class='tab-more' class:tab-overflowed=\{!moreItems\.length\}>/)
    assert.match(modal, /\.section-tabs :global\(\.tab-overflowed\) \{[^}]*position: absolute !important;[^}]*visibility: hidden;/)
  })

  console.log(`tabs-row-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
