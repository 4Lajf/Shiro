// The release list's "Set up Usenet" (Usenet tab, Usenet not set up) must land on the Usenet setup (owner 2026-11-02: "route the
// user to settings"). Live 2026-11-07 on One Piece 435 it opened Settings showing Player's page, and the Seasonal page hid its
// Usenet block behind the Seasonal mode switch, so a viewer without Seasonal mode found nothing to set up. Checks: the button asks
// for the Seasonal tab, the Seasonal settings page has a tab of that name, and the Usenet block sits at the page's top level
// (inside no {#if}). The tab switch itself is common/components/tabs/tabState.selftest.mjs.
// Run: node --experimental-default-type=module scripts/usenet-setup-reachable-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

/** How many {#if}/{#each}/{#await}/{#key} blocks are open at `index` of a Svelte file's markup. */
export function blockDepthAt (text, index) {
  let depth = 0
  for (const m of text.slice(0, index).matchAll(/\{([#/])(if|each|await|key)\b/g)) depth += m[1] === '#' ? 1 : -1
  return depth
}

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

ok('the detector: a heading inside an {#if} is at depth 1, after its {/if} at depth 0', () => {
  const t = '<a/>{#if x}<h5>In</h5>{/if}<h5>Out</h5>'
  assert.equal(blockDepthAt(t, t.indexOf('In')), 1)
  assert.equal(blockDepthAt(t, t.indexOf('Out')), 0)
})

ok('"Set up Usenet" in the release list asks for the Seasonal settings tab', () => {
  const src = source('common/modals/torrent/components/TorrentResults.svelte')
  const fn = src.slice(src.indexOf('function openUsenetSettings'), src.indexOf('}', src.indexOf('function openUsenetSettings')))
  assert.match(fn, /requestedSettingsTab\.set\('Seasonal'\)/)
  assert.match(src, /use:click=\{openUsenetSettings\}>Set up Usenet</)
})

ok('the Settings page has a tab named Seasonal', () => {
  assert.match(source('common/routes/settings/SettingsPage.svelte'), /name: 'Seasonal'/)
})

ok('the Usenet setup shows whether or not Seasonal mode is on (no condition around it)', () => {
  const tab = source('common/routes/seasonal/settings/SeasonalTab.svelte')
  const at = tab.indexOf('>Usenet archives</h5>')
  assert.ok(at > 0, 'the Usenet heading exists')
  const markup = tab.indexOf('</script>')
  assert.equal(blockDepthAt(tab.slice(markup), at - markup), 0, 'the Usenet archives block is inside no {#if}')
})

console.log(`usenet-setup-reachable selftest: ok (${passed} cases)`)
