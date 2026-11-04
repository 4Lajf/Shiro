// Plain highlights only (owner 2026-11-02, owner-rules-checklist R6): a hovered or selected element gets a lighter fill or brighter
// text, never an underline. Fails on any `:hover` rule in the app's styles (common/**/*.svelte, *.css) that sets an underline.
// Run: node --experimental-default-type=module scripts/plain-highlights-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')

/** @param {string} dir @returns {string[]} */
function styleFiles (dir) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...styleFiles(p))
    else if (/\.(svelte|css)$/.test(e.name)) out.push(p)
  }
  return out
}

/**
 * The `:hover` rules of a stylesheet text that underline: each rule's selector and body, read up to the first `}` after its `{`.
 * @param {string} text @returns {string[]}
 */
export function hoverUnderlines (text) {
  const bad = []
  const rule = /([^{}]*:hover[^{}]*)\{([^{}]*)\}/g
  for (let m; (m = rule.exec(text));) {
    if (/text-decoration(-line)?\s*:\s*[^;]*underline/.test(m[2])) bad.push(m[1].trim())
  }
  return bad
}

// The detector itself: a hover underline is caught, a plain one and a non-hover underline are not.
assert.deepEqual(hoverUnderlines('.a:hover { text-decoration: underline; color: red }'), ['.a:hover'])
assert.deepEqual(hoverUnderlines('@media (hover: hover) { .x :global(a):hover {\n text-decoration-line: underline;\n} }'), ['.x :global(a):hover'])
assert.deepEqual(hoverUnderlines('.a:hover { color: var(--tertiary-color-light) } .b { text-decoration: underline }'), [])

const found = []
for (const f of styleFiles(join(root, 'common'))) {
  for (const sel of hoverUnderlines(readFileSync(f, 'utf8'))) found.push(`${relative(root, f).split(sep).join('/')}: ${sel}`)
}
assert.deepEqual(found, [], 'no hover state underlines (plain highlights only)')

// The UI library (quartermoon) underlines every `a:hover`; the app's own stylesheet, loaded after it, must take that back.
const appCss = readFileSync(join(root, 'common/css.css'), 'utf8')
assert.match(appCss, /(^|\})\s*(\/\*[\s\S]*?\*\/\s*)?a:hover\s*\{[^}]*text-decoration\s*:\s*none/m, 'common/css.css resets the library\'s a:hover underline')
console.log('plain-highlights selftest: ok')
