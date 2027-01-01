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
  computeActiveSection,
  encryptedLookup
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

// 6. Home's order moved with the keys: Escape puts the row back where it was picked up. The component is compiled, not drawn.
{
  const { compile } = await import('svelte/compiler')
  const internal = await import('svelte/internal')
  const module = { default: class {}, sections: { subscribe: (fn) => { fn([]); return () => {} } } }
  const code = compile(read('common/routes/settings/components/HomeSections.svelte'), { filename: 'HomeSections.svelte', generate: 'dom', css: 'none' }).js.code
    .replace(/^import\s+(\w+) from ["']([^"']+)["'];?$/gm, 'const { default: $1 } = given("$2");')
    .replace(/^import\s+\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = given("${from}");`)
    .replace(/^import ["'][^"']+["'];?$/gm, '')
    .replace('export default', 'return')
  const HomeSections = new Function('given', code)((from) => from === 'svelte/internal' ? internal : module)
  const hadDocument = globalThis.document
  globalThis.document = { querySelector: () => null }
  internal.set_current_component({ $$: { root: {}, context: new Map(), on_destroy: [] } })
  const rows = ['A', 'B', 'C', 'D'].map((title) => [title, 'N/A', []])
  const list = new HomeSections({ props: { homeSections: [...rows] } })
  list.$$.fragment = { p () {} }
  const order = () => list.$$.ctx[list.$$.props.homeSections].map(([title]) => title).join('')
  const press = (key, index) => {
    list.$$.ctx.find((value) => typeof value === 'function' && value.name === 'handleKeyDown')({ key, preventDefault () {}, stopPropagation () {} }, index, rows[0])
    internal.flush()
  }
  press(' ', 0)
  press('ArrowDown', 0)
  press('ArrowDown', 1)
  assert.equal(order(), 'BCAD')
  press('Escape', 2)
  assert.equal(order(), 'ABCD', 'Escape cancels the move')
  press(' ', 3)
  press('ArrowUp', 3)
  press(' ', 2)
  press('Escape', 2)
  assert.equal(order(), 'ABDC', 'a row that was put down stays')
  await new Promise((resolve) => setTimeout(resolve, 5))
  if (hadDocument === undefined) delete globalThis.document
  else globalThis.document = hadDocument
}

// 7. The number field: steps below one keep their decimals, a value that arrives later is shown, and passing through writes nothing.
{
  const { compile } = await import('svelte/compiler')
  const internal = await import('svelte/internal')
  const util = { clamp: (value, min, max) => Math.min(Math.max(value, min), max), isValidNumber: (value) => typeof value === 'number' && !isNaN(value) }
  const code = compile(read('common/components/inputs/ClampedNumber.svelte'), { filename: 'ClampedNumber.svelte', generate: 'dom', css: 'none' }).js.code
    .replace(/^import\s+\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = given("${from}");`)
    .replace(/^import ["'][^"']+["'];?$/gm, '')
    .replace('export default', 'return')
  const ClampedNumber = new Function('given', code)((from) => from === 'svelte/internal' ? internal : util)
  const open = (props) => {
    internal.set_current_component({ $$: { root: {}, context: new Map(), on_destroy: [] } })
    const field = new ClampedNumber({ props })
    field.$$.fragment = { p () {} }
    const value = () => field.$$.ctx[field.$$.props.bindTo]
    /** Left with this text in it. */
    const leave = (text) => {
      const target = { value: text }
      field.$$.ctx.find((fn) => typeof fn === 'function' && fn.name === 'handleBlur')({ target })
      internal.flush()
      return [value(), target.value]
    }
    return { field, leave }
  }
  const seek = open({ bindTo: 5, min: 0.2, max: 360, step: 0.1 })
  assert.deepEqual(['0.5', '1.5', '2.54', '0', '999', ''].map((text) => seek.leave(text)[0]), [0.5, 1.5, 2.5, 0.2, 360, 0.2])
  const whole = open({ bindTo: 10, min: 0, max: 20 })
  assert.equal(whole.leave('7.9')[0], 7)
  const port = open({ bindTo: 8789, min: 1024, max: 65535 })
  port.field.$set({ bindTo: 9000 })
  internal.flush()
  assert.ok(port.field.$$.ctx.filter((value) => value === 9000).length >= 2, 'the port that arrived is the one in the field')
  assert.deepEqual(port.leave('9000'), [9000, '9000'])
  const low = open({ bindTo: 3, min: 5, max: 360, step: 0.1 })
  assert.deepEqual(low.leave('3'), [3, '3'], 'a value from another device is not changed by passing through')
}

// 8. Encrypted lookups: On is never without a service.
{
  const standard = 'https://dns.example/dns-query'
  for (const empty of ['', '  ', null, undefined]) assert.deepEqual(encryptedLookup(empty, standard), { address: standard, isUsable: true })
  for (const bad of ['http://dns.example/dns-query', 'dns.example', 'https://']) assert.deepEqual(encryptedLookup(bad, standard), { address: standard, isUsable: false })
  for (const good of ['https://other.example/q', ' https://other.example/q{?dns} ']) assert.deepEqual(encryptedLookup(good, standard), { address: good.trim(), isUsable: true })
}

console.log('settings-view selftest: ok')
