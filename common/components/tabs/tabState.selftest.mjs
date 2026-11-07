// "Set up Usenet" (the release list's Usenet tab) opened Settings with Seasonal marked in the sidebar but Player's page showing:
// the asked label selected itself before any panel had registered, and the panel fell back to the first one. tabState.js keeps
// the asked position until its panel registers. Run: node --experimental-default-type=module common/components/tabs/tabState.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createTabState } from './tabState.js'

/** A minimal store with the shape Tabs.svelte uses (set, update, value). */
const writable = (value) => ({ get value () { return value }, set (v) { value = v }, update (fn) { value = fn(value) } })
const names = ['Player', 'Client', 'Interface', 'Extensions', 'Seasonal']
let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

ok('Settings opened fresh on Seasonal: labels mount, Seasonal selects itself, then panels mount; Seasonal\'s page shows', () => {
  const s = createTabState(writable)
  const tabs = names.map((n) => ({ n }))
  const panels = names.map((n) => ({ n }))
  for (const t of tabs) s.registerTab(t)
  s.selectTab(tabs[4])
  assert.equal(s.selectedPanel.value, null, 'no page shows before Seasonal\'s exists (Player never flashes)')
  for (const p of panels) s.registerPanel(p)
  assert.equal(s.selectedTab.value, tabs[4])
  assert.equal(s.selectedPanel.value, panels[4], 'the page is Seasonal\'s, matching the sidebar')
})

ok('Settings opened with no request shows the first tab and its page', () => {
  const s = createTabState(writable)
  const tabs = names.map((n) => ({ n }))
  const panels = names.map((n) => ({ n }))
  for (const t of tabs) s.registerTab(t)
  for (const p of panels) s.registerPanel(p)
  assert.equal(s.selectedTab.value, tabs[0])
  assert.equal(s.selectedPanel.value, panels[0])
})

ok('a click after everything mounted switches label and page together', () => {
  const s = createTabState(writable)
  const tabs = names.map((n) => ({ n }))
  const panels = names.map((n) => ({ n }))
  for (const t of tabs) s.registerTab(t)
  for (const p of panels) s.registerPanel(p)
  s.selectTab(tabs[2])
  assert.equal(s.selectedPanel.value, panels[2])
  s.selectTab(tabs[4])
  assert.equal(s.selectedPanel.value, panels[4])
})

ok('removing the shown tab and panel moves both to the neighbour', () => {
  const s = createTabState(writable)
  const tabs = names.map((n) => ({ n }))
  const panels = names.map((n) => ({ n }))
  const offTabs = tabs.map((t) => s.registerTab(t))
  const offPanels = panels.map((p) => s.registerPanel(p))
  s.selectTab(tabs[4])
  offTabs[4](); offPanels[4]()
  assert.equal(s.selectedTab.value, tabs[3])
  assert.equal(s.selectedPanel.value, panels[3])
})

ok('Tabs.svelte uses this state (the old inline selectTab that set panels[i] blindly is gone)', () => {
  const src = readFileSync(new URL('./Tabs.svelte', import.meta.url), 'utf8')
  assert.match(src, /createTabState\(writable\)/)
  assert.doesNotMatch(src, /selectedPanel\.set\(panels\[i\]\)/)
})

console.log(`tabState selftest: ok (${passed} cases)`)
