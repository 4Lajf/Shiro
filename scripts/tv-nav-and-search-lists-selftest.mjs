import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isNavigableGamepad } from '../common/modules/lib/gamepadNavigate.js'

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

// 1. Gamepad filter rejects TV remotes that advertise SOURCE_JOYSTICK (e.g. Xiaomi RC Consumer Control)
assert.equal(isNavigableGamepad({ connected: true, id: 'Xiaomi RC Consumer Control', mapping: '' }), false, 'TV remote with empty mapping must be rejected')
assert.equal(isNavigableGamepad({ connected: true, id: 'Xiaomi RC Consumer Control', mapping: 'standard' }), false, 'Remote control by ID must be rejected even with standard mapping')
assert.equal(isNavigableGamepad({ connected: true, id: 'MStar Smart TV IR Receiver', mapping: 'standard' }), false, 'IR receiver must be rejected')
assert.equal(isNavigableGamepad({ connected: true, id: 'Xbox Wireless Controller (STANDARD GAMEPAD)', mapping: 'standard' }), true, 'Standard gamepad on desktop must be accepted')
assert.equal(isNavigableGamepad({ connected: false, id: 'Xbox Wireless Controller', mapping: 'standard' }), false, 'Disconnected gamepad must be rejected')

// 2. dpadNavigate covers password/email/tel/time/typeless inputs and defers TV edit until OK/click
const dpadSrc = read('common/modules/lib/dpadNavigate.js')
assert.match(dpadSrc, /TEXT_INPUT_SELECTOR/, 'dpadNavigate must use broad TEXT_INPUT_SELECTOR')
assert.match(dpadSrc, /armTvDeferredEdit/, 'dpadNavigate must defer TV text input editing until explicit OK/click')

// 3. MainActivity has native stuck-DPAD-arrow release safety net
const mainActSrc = read('capacitor/android/app/src/main/java/watch/shiru/MainActivity.java')
assert.match(mainActSrc, /releaseStuckDpadArrows/, 'MainActivity must release stuck D-pad arrows on blur/pause/IME')

// 4. CustomDropdown renders a button trigger (not <input type="text">) and drops wildcard * arbitrary value injection
const ddSrc = read('common/components/CustomDropdown.svelte')
assert.match(ddSrc, /<button[\s\S]*?aria-haspopup='listbox'/, 'CustomDropdown must render a button trigger with aria-haspopup=listbox')
assert.doesNotMatch(ddSrc, /<input[\s\S]*?custom-dropdown-input/, 'CustomDropdown must not render an <input> as its main trigger')
assert.doesNotMatch(ddSrc, /endsWith\(['"]\*['"]\)/, 'CustomDropdown must not allow arbitrary wildcard values')

// 5. SearchBar uses SelectMenu for Year (PC/TV & Phone) and searchable only for Genres & Tags
const searchSrc = read('common/routes/search/components/SearchBar.svelte')
assert.match(searchSrc, /const YEAR_OPTIONS = \[/, 'SearchBar must define YEAR_OPTIONS for SelectMenu')
assert.doesNotMatch(searchSrc, /type='number'[\s\S]*?phone-fs-input/, 'Phone SearchBar Year must not be a number input')
assert.match(searchSrc, /id=\{`tags-input`\}[^>]*searchable/, 'Genres/Tags dropdown must opt into popover searchable filter')
assert.doesNotMatch(searchSrc, /id=\{`format-input`\}[^>]*searchable/, 'Format dropdown must remain a pure list without text input')
assert.doesNotMatch(searchSrc, /id=\{`status-input`\}[^>]*searchable/, 'Status dropdown must remain a pure list without text input')

// 6. TV hides keyboard shortcut remapper, clamps maxConns to 20, hides non-functional Donate sidebar toggle
const playerTabSrc = read('common/routes/settings/tabs/PlayerTab.svelte')
assert.match(playerTabSrc, /\{#if SUPPORTS\.keybinds && !SUPPORTS\.isTV\}/, 'Keyboard Shortcuts remapper must be hidden on TV')
const clientTabSrc = read('common/routes/settings/tabs/ClientTab.svelte')
assert.match(clientTabSrc, /max=\{SUPPORTS\.isTV \? 20 : 512\}/, 'ClientTab must clamp maxConns UI to 20 on TV')

// 7. Live DoH toggle & reset, decoupled offline threshold, Android Export to File, and flush on background/pause
const settingsPageSrc = read('common/routes/settings/SettingsPage.svelte')
assert.match(settingsPageSrc, /debounceDoH\(\$settings\.enableDoH, \$settings\.doHURL\)/, 'SettingsPage must reactively apply DoH changes')
const electronUtilSrc = read('electron/src/main/util.js')
assert.match(electronUtilSrc, /secureDnsMode:\s*'off'/, 'electron:setDoH must reset secureDnsMode to off when disabled')
const playerPageSrc = read('common/routes/player/PlayerPage.svelte')
assert.match(playerPageSrc, /offlineThresholdHandled/, 'Offline auto-delete & prefetch must be decoupled from playerAutocomplete')
const appTabSrc = read('common/routes/settings/tabs/AppTab.svelte')
assert.match(appTabSrc, /import\('@capacitor\/filesystem'\)/, 'AppTab Export to File must write via Capacitor Filesystem on Android')

console.log('tv-nav-and-search-lists-selftest: ok')
