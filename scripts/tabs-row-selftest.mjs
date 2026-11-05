// The search modal's section tabs never hide (owner 2026-11-02: tabs in the Autoplay row, at most two toolbar rows; UI main
// 2026-11-05: "Raw list" sat cut off behind Refresh). tabsRow.js keeps them beside the controls while they fit and gives them the
// second toolbar row, wrapping, when they don't; the row no longer scrolls sideways with a hidden scrollbar.
// Run: node --experimental-default-type=module scripts/tabs-row-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tabsFitInline } from '../common/modules/lib/tabsRow.js'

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
    assert.match(modal, /<div class='toolbar-row [^']*' use:tabsRow>/)
    assert.match(modal, /<div class='toolbar-left /)
    assert.match(modal, /<div class='toolbar-right /)
    const css = modal.slice(modal.indexOf('.section-tabs {'), modal.indexOf('.section-tab {'))
    assert.doesNotMatch(css, /overflow-x:\s*auto|scrollbar-width:\s*none|::-webkit-scrollbar/)
    assert.match(css, /\.section-tabs:global\(\.own-row\) \{[^}]*flex: 1 1 100%;[^}]*flex-wrap: wrap !important;/)
  })

  console.log(`tabs-row-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
