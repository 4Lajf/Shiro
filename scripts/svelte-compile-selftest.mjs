// Every Svelte component compiles. No other selftest compiles a screen, so a parse error (a stray apostrophe in a toast, 2026-11-09)
// passed the suite and broke the app's build on master. And every name in it is declared somewhere: the compiler takes one that is not for
// something of the browser, and the button behind it fails when it is pressed (a lost import on the settings page, 2026-12-25).
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compile } from 'svelte/compiler'

// What the compiler itself reads code with.
const svelte = realpathSync(dirname(createRequire(import.meta.url).resolve('svelte/package.json')))
const { parse } = await import(pathToFileURL(createRequire(join(svelte, 'package.json')).resolve('acorn')).href)
const { analyze } = await import(pathToFileURL(join(dirname(svelte), 'periscopic/src/index.js')).href)
/** Of the browser, and not of Node as well. */
const OF_BROWSER = new Set(['CSS', 'DOMMatrix', 'Element', 'FileReader', 'Image', 'IntersectionObserver', 'KeyboardEvent', 'MediaMetadata', 'MouseEvent', 'MutationObserver', 'Node', 'ResizeObserver', 'cancelAnimationFrame', 'document', 'getComputedStyle', 'localStorage', 'location', 'matchMedia', 'queryLocalFonts', 'requestAnimationFrame', 'screen', 'self', 'sessionStorage', 'window', 'arguments'])
/** Names that are used in some code and declared nowhere in it. @param {string} code */
export function undeclared (code) {
  const ast = parse(code, { ecmaVersion: 'latest', sourceType: 'module' })
  // `export { a as b } from '...'` uses nothing here.
  ast.body = ast.body.filter((node) => !(node.type === 'ExportNamedDeclaration' && node.source))
  return [...analyze(ast).globals.keys()].filter((name) => !(name in globalThis) && !OF_BROWSER.has(name) && !/^(?:HTML|SVG)\w*Element$/.test(name))
}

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
for (const base of ['common', 'electron/src', 'capacitor/src']) {
  let dir
  try { dir = statSync(join(root, base)).isDirectory() ? join(root, base) : null } catch { dir = null }
  if (!dir) continue
  for (const file of svelteFiles(dir)) {
    count++
    try {
      const { js } = compile(readFileSync(file, 'utf8'), { filename: file, dev: true })
      for (const name of undeclared(js.code)) failed.push(`${relative(root, file)}: ${name} is declared nowhere`)
    } catch (error) {
      failed.push(`${relative(root, file)}: ${String(error?.message || error).split('\n')[0]}`)
    }
  }
}
assert.deepEqual(undeclared("import { a } from 'x'; export { c } from 'y'; const b = (d) => window.e + a + d + lost(b); b()"), ['lost'])
assert.ok(count > 50, `found ${count} components`)
assert.deepEqual(failed, [], `components that do not compile or miss something:\n${failed.join('\n')}`)
console.log(`svelte-compile selftest: ${count} components compile`)
