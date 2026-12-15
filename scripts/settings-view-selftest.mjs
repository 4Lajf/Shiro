/**
 * Default curated single-scroll Settings view + Advanced Settings switcher selftest:
 * - Pure helpers in common/routes/settings/settingsView.js (default view, advanced default, scroll spy, tab-name mapping).
 * - Wiring in util.js, SettingsPage.svelte, SettingsModeBanner.svelte, and every settings tab.
 *
 * Run: node --experimental-default-type=module scripts/settings-view-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  SIMPLE_SECTION_KEYS,
  parseRequestedTab,
  resolveInitialAdvancedView,
  requestedTabToSectionKey,
  computeActiveSection
} from '../common/routes/settings/settingsView.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 1. Initial view resolution
assert.equal(resolveInitialAdvancedView({}), false, 'opens standard view by default')
assert.equal(resolveInitialAdvancedView({ advancedSettingsDefault: false }), false, 'false keeps standard view by default')
assert.equal(resolveInitialAdvancedView({ advancedSettingsDefault: true }), true, 'true opens advanced view by default')
assert.equal(resolveInitialAdvancedView({ advancedSettingsDefault: false }, 'Client'), false, 'Client opens in standard single-scroll view')
assert.equal(resolveInitialAdvancedView({ advancedSettingsDefault: false }, 'Seasonal'), false, 'Seasonal opens in standard single-scroll view')
assert.equal(resolveInitialAdvancedView({ advancedSettingsDefault: false }, 'Seasonal:advanced'), true, ':advanced suffix switches to advanced view')
assert.deepEqual(parseRequestedTab('Seasonal:advanced'), { name: 'Seasonal', forceAdvanced: true }, 'parseRequestedTab strips :advanced suffix')
assert.deepEqual(parseRequestedTab('Seasonal'), { name: 'Seasonal', forceAdvanced: false }, 'parseRequestedTab keeps plain tab name')
assert.equal(resolveInitialAdvancedView({ advancedSettingsDefault: false }, 'Changelog'), true, 'advanced-only Changelog tab switches to advanced view')

// 2. Requested tab name -> scrollable section key mapping
const sampleGroups = {
  player: { name: 'Player' },
  client: { name: 'Client' },
  interface: { name: 'Interface' },
  extensions: { name: 'Extensions' },
  releases: { name: 'Download choice' },
  seasonal: { name: 'Seasonal' },
  app: { name: 'App' },
  changelog: { name: 'Changelog' }
}
assert.equal(requestedTabToSectionKey('Client', sampleGroups), 'client')
assert.equal(requestedTabToSectionKey('Seasonal', sampleGroups), 'seasonal')
assert.equal(requestedTabToSectionKey('Download choice', sampleGroups), 'releases')
assert.equal(requestedTabToSectionKey('player', sampleGroups), 'player')
assert.equal(requestedTabToSectionKey('Changelog', sampleGroups), null)
assert.equal(requestedTabToSectionKey('', sampleGroups), null)

// 3. Scroll-spy active section computation
const offsets = [
  { key: 'player', top: 100 },
  { key: 'client', top: 700 },
  { key: 'interface', top: 1500 },
  { key: 'extensions', top: 2100 },
  { key: 'releases', top: 2700 },
  { key: 'seasonal', top: 3200 },
  { key: 'app', top: 3800 }
]
assert.equal(computeActiveSection(0, 800, 4400, offsets), 'player', 'at top: first section')
assert.equal(computeActiveSection(500, 800, 4400, offsets), 'player', 'before client threshold: still player')
assert.equal(computeActiveSection(620, 800, 4400, offsets), 'client', 'within threshold of client: switches to client')
assert.equal(computeActiveSection(2650, 800, 4400, offsets), 'releases', 'midway: highlights releases')
assert.equal(computeActiveSection(3590, 800, 4400, offsets), 'app', 'scrolled to bottom: highlights last section')
assert.equal(computeActiveSection(0, 800, 4400, []), null, 'empty sections returns null')

// 4. Wiring checks
const utilSrc = read('common/modules/util.js')
assert.match(utilSrc, /advancedSettingsDefault:\s*false/, 'defaults sets advancedSettingsDefault to false')

const bannerSrc = read('common/routes/settings/components/SettingsModeBanner.svelte')
assert.match(bannerSrc, /Looking for advanced settings\?/, 'simple banner asks if user is looking for advanced settings')
assert.match(bannerSrc, /Open advanced settings/, 'simple banner has button to open advanced settings')
assert.match(bannerSrc, /Make advanced settings view the default/, 'advanced banner has option to make advanced view default')
assert.match(bannerSrc, /bind:checked=\{settings\.advancedSettingsDefault\}/, 'advanced default toggle persists to settings.advancedSettingsDefault')

const pageSrc = read('common/routes/settings/SettingsPage.svelte')
assert.match(pageSrc, /<SettingsModeBanner mode='simple'/, 'SettingsPage renders simple mode banner')
assert.match(pageSrc, /<SettingsModeBanner mode='advanced'/, 'SettingsPage renders advanced mode banner')
assert.match(pageSrc, /class='[^']*\bsimple-settings-scroll'/, 'SettingsPage has single scrollable list container')
for (const key of SIMPLE_SECTION_KEYS) {
  assert.match(pageSrc, new RegExp(`sec\\.key === '${key}'`), `SettingsPage renders ${key} inside simple scrollable view`)
}

for (const file of [
  'common/routes/settings/tabs/PlayerTab.svelte',
  'common/routes/settings/tabs/ClientTab.svelte',
  'common/routes/settings/tabs/InterfaceTab.svelte',
  'common/routes/settings/tabs/ExtensionTab.svelte',
  'common/routes/seasonal/settings/ReleasesTab.svelte',
  'common/routes/seasonal/settings/SeasonalTab.svelte',
  'common/routes/settings/tabs/AppTab.svelte',
  'common/routes/settings/components/RemoteServerSettings.svelte'
]) {
  assert.match(read(file), /export let simple = false/, `${file} accepts simple prop defaulting to false`)
}

console.log('settings-view selftest: ok')
