// The UI Kit's update window scene (R339): every state gives the app's own update window (UpdateModal.svelte) what it reads
// through its one seam, the `kit` input; the window reads its version, notes, platform and button state from that seam and nothing
// else; with `kit` set it opens nothing of the app's, closes nothing and installs nothing; the app's own path is unchanged; and
// the scene mounts the real window.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/ui-kit-update-window-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync as readRaw } from 'node:fs'
import { createRequire } from 'node:module'
import semver from 'semver'
import { UPDATE_WINDOW_STATES, updateWindowKit } from '../common/routes/showcase/updateWindow.js'

// Read with plain line endings: a Windows checkout (core.autocrlf) has CRLF (review-356).
/** @param {URL} url @param {'utf8'} enc */
const readFileSync = (url, enc) => readRaw(url, enc).replace(/\r\n/g, '\n')

const ids = UPDATE_WINDOW_STATES.map((s) => s.id)
assert.equal(new Set(ids).size, ids.length, 'each state once')
const settle = (p) => Promise.race([Promise.resolve(p).then((v) => ({ v })), new Promise((resolve) => setTimeout(() => resolve('pending'), 50))])

const shown = {}
for (const id of ids) {
  const kit = updateWindowKit(id)
  assert.ok(semver.valid(kit.version) && semver.valid(kit.current ?? '0.0.0'), `${id}: versions`)
  const got = await settle(kit.changelog)
  shown[id] = { kit, notes: got === 'pending' ? 'pending' : got.v }
}

// What each state makes the window show (the same tests the window's markup makes).
const lesser = ({ kit, notes }) => !!(notes?.preVersion && semver.lt(kit.current, notes.preVersion))
const nightly = ({ kit }) => !!semver.prerelease(kit.version)
assert.ok(!nightly(shown.stable) && !lesser(shown.stable) && shown.stable.notes.entry.body.trim(), 'stable: notes, no notice')
assert.ok(nightly(shown.nightly) && !semver.prerelease(shown.nightly.kit.current) && shown.nightly.notes.nightlies.length >= 1, 'nightly from a stable release, with nightly changes')
assert.ok(!nightly(shown.skipped) && lesser(shown.skipped), 'skipped versions: the upgrade notice')
assert.ok(shown.flatpak.kit.manualInstall && shown.flatpak.kit.platform.flatpak, 'flatpak: manual install')
assert.ok(shown.macos.kit.manualInstall && shown.macos.kit.platform.platform === 'darwin' && !shown.macos.kit.platform.flatpak, 'macOS: manual install')
assert.ok(shown.android.kit.android && !shown.android.kit.updating, 'android: Download')
assert.ok(shown['android-downloading'].kit.updating && shown['android-downloading'].kit.progress > 0, 'android: Downloading... with progress')
assert.equal(shown['android-aborted'].kit.state, 'aborted')
assert.ok(shown.updating.kit.updating && !shown.updating.kit.android && shown.updating.kit.progress > 0, 'desktop: Updating... with progress')
assert.equal(shown['no-notes'].notes.entry.body, '', 'no release notes: no "What\'s New"')
assert.equal(shown.loading.notes, 'pending', 'loading: the notes never come while the scene is open')
assert.equal(updateWindowKit('no-such-state').version, updateWindowKit(ids[0]).version, 'an unknown state is the first')

const win = readFileSync(new URL('../common/modals/UpdateModal.svelte', import.meta.url), 'utf8')
const [script, markup] = [win.slice(0, win.indexOf('<SoftModal')), win.slice(win.indexOf('<SoftModal'))]
assert.match(script, /export let kit = null/)
// The seam: the app's own values when `kit` is unset.
assert.match(script, /: \{ version: \$updateVersion, current: version, android: SUPPORTS\.isAndroid, manualInstall, platform: platformInfo, state: \$updateState, updating, progress: \$updateProgress \}/)
assert.match(script, /const notesOf = \(v\) => \(kit \? Promise\.resolve\(kit\.changelog\) : getChangelog\(v\)\)/)
// With `kit` set, nothing of the app's is touched.
assert.match(script, /\$: !kit && \$updateState === 'ready' && modal\.open\(modal\.UPDATE_PROMPT\)/)
assert.match(script, /\$: !kit && \(\$updateState === 'up-to-date' \|\| \$updateState === 'downloading'\) && close\(\)/)
assert.match(script, /function close\(ignored = false\) \{\n\s+if \(updating \|\| kit\) return/)
assert.match(script, /function confirm\(\) \{\n\s+if \(updating \|\| kit\) return/)
assert.match(script, /\$: if \(!kit && \$updateRefused\)/)
assert.match(script, /if \(!kit\) COMMON\.onUpdateAborted\(/)
// The window's markup reads only the seam.
for (const left of ['$updateVersion', '$updateState', '$updateProgress', 'SUPPORTS.isAndroid', 'platformInfo', 'getChangelog(']) {
  assert.ok(!markup.includes(left), `the markup reads ${left} past the seam`)
}
for (const name of ['manualInstall', 'updating']) {
  assert.ok(!new RegExp(`(?<![\\w.])${name}\\b`).test(markup), `the markup reads ${name} past the seam`)
}
assert.match(markup, /showModal=\{kit \? true : \$modal\[modal\.UPDATE_PROMPT\]\}/)
assert.equal((markup.match(/\{#await notesOf\(notesVersion\)\}/g) || []).length, 2)
assert.match(script, /\$: notesVersion = kit \? kit\.version : \$updateVersion/)
// Compiled: both notes blocks are asked again only when the version changes (review-355: keyed on `view`, every progress event of
// an update and the Update press put the loading skeleton back and asked GitHub again).
const { compile } = createRequire(import.meta.url)('svelte/compiler')
const js = compile(win, { filename: 'UpdateModal.svelte', generate: 'dom' }).js.code
const asks = [...js.matchAll(/dirty & \/\*([^*]*)\*\/ \d+ && (promise\w*) !== \(\2 = \/\*notesOf\*\/ /g)].map((m) => m[1])
assert.ok(asks.length === 2 && asks.every((deps) => deps === 'notesVersion'), `the notes are asked again on: ${asks.join(' | ') || '(nothing found)'}`)
const versionDeps = /if \(\$\$self\.\$\$\.dirty & \/\*([^*]*)\*\/ \d+\) \{(?:\s|\/\/[^\n]*)*\$: \$\$invalidate\(\d+, notesVersion =/.exec(js)
assert.ok(versionDeps && /\$updateVersion/.test(versionDeps[1]) && !/updating|\$updateProgress|\$updateState/.test(versionDeps[1]), `notesVersion follows: ${versionDeps?.[1]}`)

const scene = readFileSync(new URL('../common/routes/showcase/scenes/UpdateWindowScene.svelte', import.meta.url), 'utf8')
assert.match(scene, /import UpdateModal from '@\/modals\/UpdateModal\.svelte'/)
assert.match(scene, /<UpdateModal \{kit\} \/>/, 'the scene mounts the real window')
const scenes = readFileSync(new URL('../common/routes/showcase/scenes.js', import.meta.url), 'utf8')
assert.match(scenes, /\{ id: 'update', label: 'Update window', component: UpdateWindowScene \}/)

// "Not now", pressed in the app's own window: the version is saved with the settings (their subscribers are told), so the next start
// does not offer it again. Nothing is drawn.
{
  const internal = await import('svelte/internal')
  const { writable } = await import('simple-store-svelte')
  const told = {}
  const settings = writable({ systemNotify: false })
  const COMMON = new Proxy({}, { get: (_, name) => (name === 'getPlatformInfo' ? () => ({}) : (fn) => { told[name] = fn }) })
  const modal = Object.assign(writable({}), { UPDATE_PROMPT: 'update', open () {}, close () {} })
  const module = { COMMON, modal, settings, writable, semver, default: class {}, version: '1.0.0', latestVersion: '2.0.0', updateChannel: writable('stable'), changeLog: writable([]), SUPPORTS: {}, page: { value: 'home' }, toast: {}, createDeferred: () => ({}), uniqueStore: () => ({ subscribe () {} }) }
  const given = (from) => from === 'svelte/internal' ? internal : from === 'semver' ? { default: semver } : module
  const code = compile(win, { filename: 'UpdateModal.svelte', generate: 'dom', css: 'none' }).js.code
    .replace(/^import\s+(\w+) from ["']([^"']+)["'];?$/gm, 'const { default: $1 } = given("$2");')
    .replace(/^import\s+(\w+),\s*\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, one, names, from) => `const { default: ${one}, ${names.replace(/ as /g, ': ')}} = given("${from}");`)
    .replace(/^import\s+\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = given("${from}");`)
    .replace(/^import ["'][^"']+["'];?$/gm, '')
    .replace(/^export (?:const (?=\w)|\{[^}]*\};?$)/gm, (all) => (all.includes('{') ? '' : 'const '))
    .replace('export default', 'return')
  const hadDocument = globalThis.document
  globalThis.document = { fullscreenElement: null }
  const later = [globalThis.setTimeout, globalThis.setInterval]
  globalThis.setTimeout = globalThis.setInterval = () => ({})
  const UpdateModal = new Function('given', code)(given)
  ;[globalThis.setTimeout, globalThis.setInterval] = later
  internal.set_current_component({ $$: { root: {}, context: new Map() } }) // as if inside another component: it does not draw itself
  const offered = new UpdateModal({ props: {} })
  offered.$$.fragment = { p () {} }
  // A download that failed before anybody pressed Update now: the app no longer says that it is on its way.
  told.onUpdateAvailable('2.0.0')
  assert.ok(offered.$$.ctx.includes('downloading'))
  told.onUpdateAborted()
  assert.ok(!offered.$$.ctx.includes('downloading'))
  told.onUpdateDownloaded('2.0.0')
  let saved = null
  const stop = settings.subscribe((value) => { saved = JSON.parse(JSON.stringify(value)) })
  offered.$$.ctx.find((value) => typeof value === 'function' && value.name === 'close')(true)
  assert.equal(saved.updateVersion, '2.0.0')
  stop()
  if (hadDocument === undefined) delete globalThis.document
  else globalThis.document = hadDocument
}

console.log(`ui-kit update window selftest: ok (${ids.length} states)`)
