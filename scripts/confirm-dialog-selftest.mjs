// node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/confirm-dialog-selftest.mjs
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
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve (specifier, context, next) {
  if (specifier.endsWith('/navigation.js') || specifier === '@/modules/navigation.js') {
    return { shortCircuit: true, url: ${JSON.stringify(navStub)} }
  }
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

console.log('confirm-dialog selftest: ok')
