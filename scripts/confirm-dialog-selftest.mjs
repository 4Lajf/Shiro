// node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/confirm-dialog-selftest.mjs
// Verifies that no native Electron/browser `window.confirm` remains in app code and that the custom
// in-app confirm dialog store (`confirmDialog.js`) queues, opens, resolves, and closes cleanly.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { register } from 'node:module'

const root = fileURLToPath(new URL('..', import.meta.url))
const SKIP = new Set(['node_modules', 'build', 'dist', '.git', '.local', '.claude', 'vendor'])

function * sourceFiles (dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) yield * sourceFiles(full)
    else if (/\.(js|mjs|ts|svelte)$/.test(name) && !name.endsWith('.selftest.mjs')) yield full
  }
}

// 1. Zero `window.confirm(` left anywhere in the app source.
const offenders = []
for (const base of ['common', 'electron/src', 'client', 'capacitor/src']) {
  for (const file of sourceFiles(join(root, base))) {
    const src = readFileSync(file, 'utf8')
    if (/\bwindow\.confirm\s*\(/.test(src)) offenders.push(relative(root, file))
  }
}
assert.deepEqual(offenders, [], `native window.confirm still used in: ${offenders.join(', ')}`)

// 2. App.svelte mounts ConfirmDialog and navigation.js defines CONFIRM_DIALOG.
const appSrc = readFileSync(join(root, 'common/App.svelte'), 'utf8')
assert.ok(appSrc.includes('<ConfirmDialog />'), 'App.svelte mounts ConfirmDialog')
const navSrc = readFileSync(join(root, 'common/modules/navigation.js'), 'utf8')
assert.ok(navSrc.includes('CONFIRM_DIALOG'), 'navigation.js registers CONFIRM_DIALOG')

// 3. Test confirmDialog store queueing and modal sync with a stubbed navigation module.
const modalCalls = []
const navStub = 'data:text/javascript,' + encodeURIComponent(`
export const modal = {
  CONFIRM_DIALOG: 'confirm_dialog',
  open: (id, data) => globalThis.__modalCalls.push(['open', id, data]),
  close: (id) => globalThis.__modalCalls.push(['close', id])
}
`)
globalThis.__modalCalls = modalCalls
const navGiven = {
  '@/modules/bridge.js': `const nothing = () => {}
export const COMMON = { onRequestPage: nothing, onRequestModal: nothing }
export const ELECTRON = { showAndFocus: nothing }
export const ANDROID = { onBackButton: (press) => { globalThis.__back = press }, toast: (text) => globalThis.__left.push(text), minimize: () => globalThis.__left.push('left') }`,
  '@/modules/settings.js': 'export const settings = { value: {} }',
  '@/modules/cache.js': 'export const cache = {}'
}
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve (specifier, context, next) {
  if (specifier.endsWith('/navigation.js') || specifier === '@/modules/navigation.js') {
    return { shortCircuit: true, url: ${JSON.stringify(navStub)} }
  }
  // The real one (section 4) without the app's stored data and the systems' bridges.
  const given = (context.parentURL || '').endsWith('/navigation.js?real') && ${JSON.stringify(navGiven)}[specifier]
  if (given) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(given) }
  return next(specifier, context)
}
`))

const { confirmDialog, askConfirm, resolveConfirm } = await import('../common/modules/confirmDialog.js')

const prevWindow = globalThis.window
try {
  // Headless (no window): resolves true immediately without opening a modal.
  delete globalThis.window
  assert.equal(await askConfirm({ title: 'Headless?' }), true)
  assert.equal(confirmDialog.value, null)
  assert.equal(modalCalls.length, 0)

  // Browser window present: queues prompts and resolves in order.
  globalThis.window = {}
  const p1 = askConfirm({ title: 'Delete show?', message: 'Files go.', confirmLabel: 'Delete', danger: true })
  const p2 = askConfirm({ title: 'Stop episode?', confirmLabel: 'Stop' })
  assert.equal(confirmDialog.value?.title, 'Delete show?')
  assert.equal(confirmDialog.value?.danger, true)
  assert.deepEqual(modalCalls[0], ['open', 'confirm_dialog', { title: 'Delete show?' }])

  resolveConfirm(true)
  assert.equal(await p1, true)
  assert.equal(confirmDialog.value?.title, 'Stop episode?', 'second queued prompt shows immediately after first')

  resolveConfirm(false)
  assert.equal(await p2, false)
  assert.equal(confirmDialog.value, null)
  assert.deepEqual(modalCalls.at(-1), ['close', 'confirm_dialog'])
} finally {
  if (prevWindow === undefined) delete globalThis.window
  else globalThis.window = prevWindow
}

// 4. Back on a phone: an open window closes first, any page goes Home, and Home asks once and is left. A TV goes back through its pages.
{
  const left = globalThis.__left = []
  globalThis.window = { addEventListener () {} }
  const hadDocument = globalThis.document
  globalThis.document = { fullscreenElement: null }
  const { SUPPORTS } = await import('@/modules/support.js')
  const { page, modal, enableHistory, destroyHistory, triggerBackButton, goBack, registerPlayerKeepAlive } = await import('../common/modules/navigation.js?real')
  const wait = () => new Promise((resolve) => setTimeout(resolve, 170)) // Back is deaf for a moment after each step
  enableHistory()
  SUPPORTS.isPhone = true
  for (const name of [page.SEARCH, page.SCHEDULE, page.SETTINGS]) page.navigateTo(name)
  modal.open(modal.PROFILE)
  assert.equal(triggerBackButton(), true)
  assert.deepEqual([page.value, modal.length], [page.SETTINGS, 0], 'the window closes, the page stays')
  await wait()
  assert.equal(triggerBackButton(), true)
  assert.equal(page.value, page.HOME)
  await wait()
  assert.equal(triggerBackButton(), false, 'Home is the last one')
  globalThis.__back()
  assert.equal(left.length, 1, 'the phone\'s own Back asks once')
  globalThis.__back()
  assert.deepEqual(left.splice(0).slice(1), ['left'], 'and then leaves the app')
  assert.equal(page.value, page.HOME)
  modal.open(modal.PROFILE)
  assert.equal(triggerBackButton(), true)
  assert.deepEqual([page.value, modal.length], [page.HOME, 0], 'a window over Home closes first')
  await wait()

  SUPPORTS.isPhone = false
  page.navigateTo(page.SEARCH)
  page.navigateTo(page.HOME)
  assert.equal(triggerBackButton(), true)
  assert.equal(page.value, page.SEARCH, 'elsewhere Back goes to the page before')

  // Full screen with a window over the player: Back closes the window and the player stays in full screen; the next Back leaves it.
  registerPlayerKeepAlive(() => true)
  page.navigateTo(page.PLAYER)
  let leftFullscreen = 0
  globalThis.document = { ...globalThis.document, fullscreenElement: {}, exitFullscreen: async () => { leftFullscreen++ } }
  for (const back of [triggerBackButton, goBack]) {
    modal.open(modal.ANIME_DETAILS, { id: 1 })
    await wait()
    back()
    assert.deepEqual([page.value, modal.length, leftFullscreen], [page.PLAYER, 0, 0], 'the window only')
  }
  await wait()
  goBack()
  assert.deepEqual([page.value, leftFullscreen], [page.PLAYER, 1])
  destroyHistory()
  if (hadDocument === undefined) delete globalThis.document
  else globalThis.document = hadDocument
  if (prevWindow === undefined) delete globalThis.window
  else globalThis.window = prevWindow
  assert.deepEqual(left, [])
}

console.log('confirm-dialog selftest: ok')
