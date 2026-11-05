// "Fix the search..." panel fits its content (owner 2026-11-05, UI main): inside SoftModal the panel is as tall as its content,
// capped at the screen; it no longer fills the torrent-sized shell. Fails if the soft panel gets `min-height: 100%` back, or if the
// OverridesModal shell is forced to full height (`h-full`) instead of capped (`mh-full`). Other modals are not looked at.
// Run: node --experimental-default-type=module scripts/fix-search-panel-fit-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const panel = readFileSync(join(root, 'common/routes/seasonal/components/PerShowOverridesPanel.svelte'), 'utf8')
const modal = readFileSync(join(root, 'common/modals/OverridesModal.svelte'), 'utf8')

/** The declarations of the first rule whose selector is exactly `selector`. @param {string} css @param {string} selector */
export function ruleBody (css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^{}]*)\\}`).exec(css)
  return m ? m[1] : null
}

// The helper itself.
assert.equal(ruleBody('.a { x: 1 } .b.c { min-height: 100%; }', '.b.c').trim(), 'min-height: 100%;')
assert.equal(ruleBody('.a { x: 1 }', '.b'), null)

const soft = ruleBody(panel, '.ov-panel.ov-soft')
assert.ok(soft, 'the soft panel rule .ov-panel.ov-soft exists')
assert.ok(!/min-height\s*:\s*100%/.test(soft), 'the soft panel is not stretched to the shell (no min-height: 100%)')
assert.ok(!/(^|[;\s])height\s*:\s*100%/.test(soft), 'the soft panel is not stretched to the shell (no height: 100%)')
assert.ok(/width\s*:\s*100%/.test(soft) && /padding\s*:\s*2rem 3rem 2\.5rem/.test(soft), 'width and padding are kept')

// The shell: width and skin as the torrent shell, height capped (mh-full) rather than forced (h-full).
const shell = /<SoftModal\s+class=["']([^"']*)["']/.exec(modal)
assert.ok(shell, 'OverridesModal opens a SoftModal with a class list')
const classes = shell[1].split(/\s+/)
assert.ok(classes.includes('mh-full'), 'the shell is capped at the screen height (mh-full)')
assert.ok(!classes.includes('h-full'), 'the shell is not forced to full height (h-full)')
for (const keep of ['wm-1150', 'w-full', 'rounded', 'bg-very-dark']) assert.ok(classes.includes(keep), `the shell keeps ${keep}`)

console.log('fix-search-panel-fit selftest: ALL PASS')
