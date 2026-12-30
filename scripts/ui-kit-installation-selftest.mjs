// The UI Kit's installation screens scene (R339): every installation, first-launch, folder, sign-in, extension-approval,
// and update-install screen mounts the app's own real component through its zero-side-effect `kit` seam and supports
// fullscreen inspection.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/ui-kit-installation-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync as readRaw } from 'node:fs'
import { INSTALLATION_SCREENS, installationScreen } from '../common/routes/showcase/installationScreens.js'

const readFileSync = (url, enc) => readRaw(url, enc).replace(/\r\n/g, '\n')

const ids = INSTALLATION_SCREENS.map((s) => s.id)
const labels = INSTALLATION_SCREENS.map((s) => s.label)
assert.equal(new Set(ids).size, ids.length, 'each installation screen id is unique')
assert.equal(new Set(labels).size, labels.length, 'each installation screen label is unique')
assert.ok(INSTALLATION_SCREENS.length >= 15, `expected at least 15 installation screens, got ${INSTALLATION_SCREENS.length}`)

const kinds = new Set()
for (const entry of INSTALLATION_SCREENS) {
  assert.ok(entry.group && entry.title && entry.when, `${entry.id}: metadata present`)
  kinds.add(entry.component)
  const kit = entry.kit()
  assert.ok(kit && typeof kit === 'object', `${entry.id}: kit object`)
  if (entry.component === 'first-launch') {
    assert.ok(typeof kit.showFolderRow === 'boolean' && typeof kit.showAutoGrabRow === 'boolean', `${entry.id}: first-launch row flags`)
  } else if (entry.component === 'download-folder') {
    assert.ok('temporaryFolder' in kit && typeof kit.busy === 'boolean', `${entry.id}: download-folder fields`)
  } else if (entry.component === 'sign-in') {
    assert.equal(kit.showSignInButtons, true, `${entry.id}: sign-in buttons shown`)
  } else if (entry.component === 'extension-approval') {
    assert.ok(Array.isArray(kit.questions) && kit.questions.length === 3, `${entry.id}: all 3 extension approval kinds`)
    assert.deepEqual(kit.questions.map((q) => q.kind), ['loads', 'update', 'changed'])
  } else if (entry.component === 'update') {
    assert.ok(kit.version && kit.changelog, `${entry.id}: update kit fields`)
  }
}

assert.deepEqual([...kinds].sort(), ['download-folder', 'extension-approval', 'first-launch', 'sign-in', 'update'])
assert.equal(installationScreen('no-such-screen').id, INSTALLATION_SCREENS[0].id, 'unknown id falls back to first screen')

// Verify each real component exposes its zero-side-effect `kit` seam without breaking the normal app path.
for (const file of [
  '../common/components/FirstLaunchSetupModal.svelte',
  '../common/components/DownloadFolderDialog.svelte',
  '../common/modals/ProfilesModal.svelte',
  '../common/components/localList/LocalListSignInWarning.svelte',
  '../common/routes/settings/components/ExtensionQuestions.svelte'
]) {
  const src = readFileSync(new URL(file, import.meta.url), 'utf8')
  assert.match(src, /export let kit = null/, `${file} exposes kit seam`)
}

// Verify the scene mounts every real component and supports fullscreen inspection.
const scene = readFileSync(new URL('../common/routes/showcase/scenes/InstallationScene.svelte', import.meta.url), 'utf8')
for (const comp of ['FirstLaunchSetupModal', 'DownloadFolderDialog', 'ProfilesModal', 'ExtensionQuestions', 'UpdateModal']) {
  assert.match(scene, new RegExp(`<${comp}\\b[^>]*kit=\\{`), `InstallationScene mounts real ${comp} via kit`)
}
assert.match(scene, /class:fullscreen/, 'InstallationScene supports fullscreen mode')
assert.match(scene, /use:portalWhen=\{fullscreen\}/, 'fullscreen portals above parent stacking contexts')
assert.match(scene, /e\.key === 'Escape'/, 'Escape exits fullscreen')

const scenes = readFileSync(new URL('../common/routes/showcase/scenes.js', import.meta.url), 'utf8')
assert.match(scenes, /\{ id: 'installation', label: 'Installation screens', component: InstallationScene \}/)
const showcase = readFileSync(new URL('../common/routes/showcase/ShowcasePage.svelte', import.meta.url), 'utf8')
assert.match(showcase, /'installation'/, 'ShowcasePage groups installation scene')

console.log(`ui-kit installation selftest: ok (${ids.length} screens across ${kinds.size} real components)`)
