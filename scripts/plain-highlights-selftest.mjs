// Plain highlights only (owner 2026-11-02, owner-rules-checklist R6): a hovered or selected element gets a lighter fill or brighter
// text, never an underline. Fails on any `:hover` rule in the app's styles (common/**/*.svelte, *.css) that sets an underline, and on
// any pressed state (`:active`, `.pressed`) that sets a pressed-in shadow (an inset shadow with an offset or blur; the full-box
// inset `0 0 0 100vmax` is the plain fill itself).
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

/**
 * The pressed-state rules (`:active`, `.pressed`) of a stylesheet text that set a pressed-in shadow: an `inset` box-shadow whose
 * offsets or blur are not all zero. `inset 0 0 0 <spread>` (a flat fill) and `none` are plain.
 * @param {string} text @returns {string[]}
 */
export function pressedShadows (text) {
  const bad = []
  const rule = /([^{}]*(?::active|\.pressed\b)[^{}]*)\{([^{}]*)\}/g
  for (let m; (m = rule.exec(text));) {
    const shadow = /box-shadow\s*:\s*([^;}]*)/.exec(m[2])?.[1] || ''
    for (const layer of shadow.split(/,(?![^(]*\))/)) {
      if (!/\binset\b/.test(layer)) continue
      const lengths = layer.replace(/\binset\b|!important/g, '').replace(/(rgba?|hsla?)\([^)]*\)|var\([^)]*\)/g, '').trim().split(/\s+/).slice(0, 3)
      if (lengths.some((v) => parseFloat(v) !== 0)) { bad.push(m[1].trim().replace(/\s+/g, ' ')); break }
    }
  }
  return bad
}

// The detector itself: a hover underline is caught, a plain one and a non-hover underline are not.
assert.deepEqual(hoverUnderlines('.a:hover { text-decoration: underline; color: red }'), ['.a:hover'])
assert.deepEqual(hoverUnderlines('@media (hover: hover) { .x :global(a):hover {\n text-decoration-line: underline;\n} }'), ['.x :global(a):hover'])
assert.deepEqual(hoverUnderlines('.a:hover { color: var(--tertiary-color-light) } .b { text-decoration: underline }'), [])
assert.deepEqual(pressedShadows('.bar:active, .bar.pressed { box-shadow: inset 0 0.12rem 0.5rem rgba(0, 0, 0, 0.22) !important }'), ['.bar:active, .bar.pressed'])
assert.deepEqual(pressedShadows('.a:active { box-shadow: inset 0 0 0 100vmax hsla(var(--white-color-hsl), 0.08) } .b.pressed { box-shadow: none }'), [])
assert.deepEqual(pressedShadows('.c:hover { box-shadow: inset 0 2px 4px #000 }'), [], 'a hover rule is not a pressed state')

const found = []
for (const f of styleFiles(join(root, 'common'))) {
  const text = readFileSync(f, 'utf8')
  for (const sel of hoverUnderlines(text)) found.push(`${relative(root, f).split(sep).join('/')}: ${sel}`)
  for (const sel of pressedShadows(text)) found.push(`${relative(root, f).split(sep).join('/')}: pressed-in shadow ${sel}`)
}
assert.deepEqual(found, [], 'no hover underlines and no pressed-in shadows (plain highlights only)')

// The UI library (quartermoon) underlines every `a:hover`; the app's own stylesheet, loaded after it, must take that back.
const appCss = readFileSync(join(root, 'common/css.css'), 'utf8')
assert.match(appCss, /(^|\})\s*(\/\*[\s\S]*?\*\/\s*)?a:hover\s*\{[^}]*text-decoration\s*:\s*none/m, 'common/css.css resets the library\'s a:hover underline')
console.log('plain-highlights selftest: ok')
