// Every Svelte component compiles. No other selftest compiles a screen, so a parse error (a stray apostrophe in a toast, 2026-11-09)
// passed the suite and broke the app's build on master.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from 'svelte/compiler'

const root = fileURLToPath(new URL('..', import.meta.url))
const SKIP = new Set(['node_modules', 'build', 'dist', '.git', '.local', '.claude', 'vendor'])

function * svelteFiles (dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield * svelteFiles(path)
    else if (name.endsWith('.svelte')) yield path
  }
}

const failed = []
let count = 0
for (const base of ['common', 'electron/src', 'capacitor/src', 'web/src']) {
  let dir
  try { dir = statSync(join(root, base)).isDirectory() ? join(root, base) : null } catch { dir = null }
  if (!dir) continue
  for (const file of svelteFiles(dir)) {
    count++
    try {
      compile(readFileSync(file, 'utf8'), { filename: file, dev: true })
    } catch (error) {
      failed.push(`${relative(root, file)}: ${String(error?.message || error).split('\n')[0]}`)
    }
  }
}
assert.ok(count > 50, `found ${count} components`)
assert.deepEqual(failed, [], `components that do not compile:\n${failed.join('\n')}`)
console.log(`svelte-compile selftest: ${count} components compile`)
