/**
 * Keeps Shiro's Shared Design Canvas (`docs/03 - Design System/Design Canvas.md`), live UI Kit scene
 * (`DesignCanvasScene.svelte`), model discovery entrypoints, and all 8 permanent
 * design-system invariant groups (13 sub-assertions, Blueprint §4.1 / R531) in sync.
 *
 * Run: node --experimental-default-type=module scripts/design-canvas-selftest.mjs
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseSvelte } from 'svelte/compiler'
import { NOTE_HUES } from '../common/modules/animeNotesCore.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

// ---------------------------------------------------------------------------
// Shared CSS parser, specificity calculator, and Svelte AST walkers
// ---------------------------------------------------------------------------

/** Replaces CSS comment bodies with spaces/newlines so line numbers remain exact. */
function stripCssComments (css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/** Strips JS block and line comments (for checking active code in themes.js). */
function stripJsComments (js) {
  return js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')
}

/** Strips nested :not(...) clauses so classes mentioned only in negations are ignored. */
function stripNotClauses (sel) {
  let s = sel
  while (/:not\s*\([^()]*\)/.test(s)) s = s.replace(/:not\s*\([^()]*\)/g, '')
  return s
}

/** Extracts defined class names from CSS selectors (excluding classes only inside :not(...)). */
function extractDefinedClasses (css) {
  const out = new Set()
  for (const r of parseCssRules(css)) {
    for (const sel of r.selectors) {
      const posOnly = stripNotClauses(sel)
      for (const m of posOnly.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) out.add(m[1])
    }
  }
  return out
}

/** Splits a selector list on top-level commas (outside () and []). */
function splitTopLevelCommas (str) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < str.length; i++) {
    const ch = str[i]
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      const part = str.slice(start, i).trim()
      if (part) parts.push(part)
      start = i + 1
    }
  }
  const last = str.slice(start).trim()
  if (last) parts.push(last)
  return parts
}

/**
 * Parses a stylesheet into style rules with accurate 1-based line numbers,
 * enclosing `@media`/`@supports` stack, top-level selector list, and declarations.
 */
function parseCssRules (cssText, lineOffset = 0) {
  const clean = stripCssComments(cssText)
  const rules = []
  let i = 0
  const atStack = []

  function parseBlock (endAtBrace) {
    while (i < clean.length) {
      while (i < clean.length && /\s/.test(clean[i])) i++
      if (i >= clean.length) break
      if (clean[i] === '}') {
        i++
        if (endAtBrace) return
        continue
      }
      const start = i
      const line = lineOffset + clean.slice(0, start).split('\n').length
      let header = ''
      let paren = 0
      while (i < clean.length && (paren > 0 || (clean[i] !== '{' && clean[i] !== ';'))) {
        const ch = clean[i]
        if (ch === '(' || ch === '[') paren++
        else if (ch === ')' || ch === ']') paren = Math.max(0, paren - 1)
        header += ch
        i++
      }
      header = header.trim()
      if (clean[i] === ';') {
        i++
        continue
      }
      if (clean[i] === '{') {
        i++
        if (header.startsWith('@')) {
          if (/^@(?:media|supports|layer|container|document|scope)\b/i.test(header)) {
            atStack.push(header)
            parseBlock(true)
            atStack.pop()
          } else {
            let depth = 1
            while (i < clean.length && depth > 0) {
              if (clean[i] === '{') depth++
              else if (clean[i] === '}') depth--
              i++
            }
          }
        } else {
          let body = ''
          let depth = 1
          const bodyStart = i
          while (i < clean.length && depth > 0) {
            if (clean[i] === '{') depth++
            else if (clean[i] === '}') {
              depth--
              if (depth === 0) {
                i++
                break
              }
            }
            body += clean[i++]
          }
          const decls = []
          let cursor = 0
          for (const rawD of body.split(';')) {
            const idx = rawD.indexOf(':')
            if (idx >= 0) {
              const prop = rawD.slice(0, idx).trim()
              const valRaw = rawD.slice(idx + 1).trim()
              const important = /!\s*important\s*$/i.test(valRaw)
              const val = valRaw.replace(/!\s*important\s*$/i, '').trim()
              const declLine = lineOffset + clean.slice(0, bodyStart + cursor).split('\n').length
              if (prop) decls.push({ prop, val, valRaw, important, line: declLine })
            }
            cursor += rawD.length + 1
          }
          rules.push({
            selector: header,
            selectors: splitTopLevelCommas(header),
            body,
            decls,
            atStack: [...atStack],
            line
          })
        }
      }
    }
  }
  parseBlock(false)
  return rules
}

/** Compares two CSS specificity tuples [a, b, c]. */
function compareSpec (s1, s2) {
  if (s1[0] !== s2[0]) return s1[0] - s2[0]
  if (s1[1] !== s2[1]) return s1[1] - s2[1]
  return s1[2] - s2[2]
}

/** Computes CSS Selectors Level 4 specificity [a, b, c] for a single selector. */
function computeSpecificity (sel) {
  let s = sel.trim()
  while (/:global\s*\(/.test(s)) {
    const idx = s.search(/:global\s*\(/)
    const open = s.indexOf('(', idx)
    let depth = 1
    let j = open + 1
    while (j < s.length && depth > 0) {
      if (s[j] === '(') depth++
      else if (s[j] === ')') depth--
      j++
    }
    s = s.slice(0, idx) + s.slice(open + 1, j - 1) + s.slice(j)
  }
  let a = 0
  let b = 0
  let c = 0
  let i = 0
  while (i < s.length) {
    const ch = s[i]
    if (/\s|[>+~*]/.test(ch)) { i++; continue }
    if (ch === '#') {
      a++
      i++
      while (i < s.length && /[a-zA-Z0-9_-]/.test(s[i])) i++
      continue
    }
    if (ch === '.') {
      b++
      i++
      while (i < s.length && /[a-zA-Z0-9_-]/.test(s[i])) i++
      continue
    }
    if (ch === '[') {
      b++
      let depth = 1
      i++
      while (i < s.length && depth > 0) {
        if (s[i] === '[') depth++
        else if (s[i] === ']') depth--
        i++
      }
      continue
    }
    if (ch === ':') {
      const isPseudoEl = s[i + 1] === ':'
      i += isPseudoEl ? 2 : 1
      let name = ''
      while (i < s.length && /[a-zA-Z0-9_-]/.test(s[i])) name += s[i++]
      let arg = null
      if (s[i] === '(') {
        let depth = 1
        const start = ++i
        while (i < s.length && depth > 0) {
          if (s[i] === '(') depth++
          else if (s[i] === ')') depth--
          i++
        }
        arg = s.slice(start, i - 1)
      }
      const ln = name.toLowerCase()
      if (isPseudoEl || ln === 'before' || ln === 'after' || ln === 'first-line' || ln === 'first-letter') {
        c++
      } else if (ln === 'where') {
        // :where() always contributes (0, 0, 0)
      } else if (ln === 'not' || ln === 'is' || ln === 'has') {
        if (arg) {
          let best = [0, 0, 0]
          for (const part of splitTopLevelCommas(arg)) {
            const sp = computeSpecificity(part)
            if (compareSpec(sp, best) > 0) best = sp
          }
          a += best[0]
          b += best[1]
          c += best[2]
        }
      } else {
        b++
      }
      continue
    }
    if (/[a-zA-Z_-]/.test(ch)) {
      c++
      while (i < s.length && /[a-zA-Z0-9_-]/.test(s[i])) i++
      continue
    }
    i++
  }
  return [a, b, c]
}

/** Returns the final compound selector (subject) after the last top-level combinator. */
function subjectCompound (sel) {
  let s = sel.trim()
  while (/:global\s*\(/.test(s)) {
    const idx = s.search(/:global\s*\(/)
    const open = s.indexOf('(', idx)
    let depth = 1
    let j = open + 1
    while (j < s.length && depth > 0) {
      if (s[j] === '(') depth++
      else if (s[j] === ')') depth--
      j++
    }
    s = s.slice(0, idx) + s.slice(open + 1, j - 1) + s.slice(j)
  }
  let depth = 0
  let lastBreak = -1
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (depth === 0 && /[\s>+~]/.test(ch)) lastBreak = i
  }
  return s.slice(lastBreak + 1).trim()
}

function walkAst (node, fn) {
  if (!node || typeof node !== 'object') return
  fn(node)
  for (const key of Object.keys(node)) {
    if (key === 'start' || key === 'end' || key === 'loc') continue
    const val = node[key]
    if (Array.isArray(val)) {
      for (const item of val) walkAst(item, fn)
    } else if (val && typeof val === 'object') {
      walkAst(val, fn)
    }
  }
}

function collectExprStrings (node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (node.type === 'Literal' && typeof node.value === 'string') {
    out.push(node.value)
    return out
  }
  if (node.type === 'TemplateLiteral') {
    for (let i = 0; i < node.quasis.length; i++) {
      let str = node.quasis[i].value.cooked ?? node.quasis[i].value.raw
      if (i > 0) str = str.replace(/^\S+/, '')
      if (i < node.quasis.length - 1) str = str.replace(/\S+$/, '')
      if (str.trim()) out.push(str)
    }
    for (const ex of node.expressions) collectExprStrings(ex, out)
    return out
  }
  for (const key of Object.keys(node)) {
    if (key === 'start' || key === 'end' || key === 'loc') continue
    const val = node[key]
    if (Array.isArray(val)) {
      for (const item of val) collectExprStrings(item, out)
    } else if (val && typeof val === 'object') {
      collectExprStrings(val, out)
    }
  }
  return out
}

function extractSvelteAttrTokens (attr) {
  if (!attr || !Array.isArray(attr.value)) return []
  const strs = []
  for (let i = 0; i < attr.value.length; i++) {
    const part = attr.value[i]
    if (part.type === 'Text') {
      let s = part.data
      if (i > 0 && attr.value[i - 1].type === 'MustacheTag') s = s.replace(/^\S+/, '')
      if (i < attr.value.length - 1 && attr.value[i + 1].type === 'MustacheTag') s = s.replace(/\S+$/, '')
      strs.push(s)
    } else if (part.type === 'MustacheTag') {
      const gluedLeft = i > 0 && attr.value[i - 1].type === 'Text' && /\S$/.test(attr.value[i - 1].data)
      const gluedRight = i < attr.value.length - 1 && attr.value[i + 1].type === 'Text' && /^\S/.test(attr.value[i + 1].data)
      if (!gluedLeft && !gluedRight) collectExprStrings(part.expression, strs)
    }
  }
  const tokens = []
  for (const s of strs) {
    for (const tok of s.split(/\s+/)) {
      if (tok) tokens.push(tok)
    }
  }
  return tokens
}

/** @param {string} dir @param {string[]} out */
function walkSvelte (dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkSvelte(full, out)
    else if (entry.isFile() && entry.name.endsWith('.svelte')) out.push(full)
  }
  return out
}

const UNUSED_UPSTREAM_SVELTE = new Set([
  'common/modals/torrent/components/TorrentResults.svelte',
  'common/modals/TrailerModal.svelte',
  'common/modals/notification/components/NotificationCard.svelte',
  'common/components/skeletons/NotificationCardSk.svelte',
  'common/routes/torrentManager/components/TorrentCard.svelte'
])

// Dynamically discover all stylesheets in common/styles/ so no extra stylesheet can bypass guardrails.
const stylesDirFiles = readdirSync(join(ROOT, 'common/styles'))
  .filter((f) => f.endsWith('.css'))
  .sort()
  .map((f) => `common/styles/${f}`)

const EXPECTED_STYLES_DIR_FILES = [
  'common/styles/platforms.css',
  'common/styles/primitives.css',
  'common/styles/themes.css',
  'common/styles/tokens.css'
]
assert.deepEqual(
  stylesDirFiles,
  EXPECTED_STYLES_DIR_FILES,
  `common/styles/ must contain only the 4 canonical layer files (${EXPECTED_STYLES_DIR_FILES.join(', ')}), got: ${stylesDirFiles.join(', ')}`
)

const ACTIVE_CSS_FILES = [
  'common/base.css',
  'common/css.css',
  'common/typography.css',
  ...stylesDirFiles,
  'common/shiru.css'
]

const SHIRU_PALETTE_FILES = new Set([
  ...stylesDirFiles.filter((f) => f !== 'common/styles/tokens.css' && f !== 'common/styles/themes.css'),
  'common/shiru.css',
  'common/typography.css'
])

const allActiveSvelteFiles = walkSvelte(join(ROOT, 'common')).filter(
  (f) => !UNUSED_UPSTREAM_SVELTE.has(relative(ROOT, f).replace(/\\/g, '/'))
)
const parsedSvelteCache = new Map()
for (const file of allActiveSvelteFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  const raw = readFileSync(file, 'utf8')
  parsedSvelteCache.set(rel, { rel, raw, ast: parseSvelte(raw, { filename: rel }) })
}

// ---------------------------------------------------------------------------
// 1. Canonical spec exists and names every live NOTE_HUES entry (row-aligned) & core tokens
// ---------------------------------------------------------------------------
const DESIGN_CANVAS_DOC = 'docs/03 - Design System/Design Canvas.md'
const canvas = read(DESIGN_CANVAS_DOC)
const canvasLines = canvas.split(/\r?\n/)
for (const hue of NOTE_HUES) {
  assert.ok(canvas.includes(`\`${hue.name}\``), `${DESIGN_CANVAS_DOC} missing NOTE_HUES name "${hue.name}"`)
  assert.ok(canvas.toLowerCase().includes(hue.hex.toLowerCase()), `${DESIGN_CANVAS_DOC} missing NOTE_HUES hex "${hue.hex}"`)
  const rowMatch = canvasLines.some(
    (line) => line.includes(`\`${hue.name}\``) && line.toLowerCase().includes(hue.hex.toLowerCase())
  )
  assert.ok(rowMatch, `${DESIGN_CANVAS_DOC} must pair NOTE_HUES "${hue.name}" with ${hue.hex} on the same table row`)
}
for (const token of [
  '--dark-color',
  '--dark-color-light',
  '--dark-color-very-light',
  '--gray-color-light',
  '--base-border-radius',
  '--tertiary-color',
  '--danger-ink',
  '--tv-primary-rest-bg',
  '--tv-surface-focus',
  '--phone-touch-min'
]) {
  assert.ok(canvas.includes(token), `${DESIGN_CANVAS_DOC} missing token "${token}"`)
}

// ---------------------------------------------------------------------------
// 2. Every cross-provider discovery entrypoint points models to Design Canvas
// ---------------------------------------------------------------------------
const DISCOVERY_FILES = [
  'CLAUDE.md',
  'AGENTS.md',
  '.github/copilot-instructions.md',
  'docs/00 - Start/Shiro Wiki.md',
  'docs/05 - Rules & State/Active Owner Rules.md'
]
for (const rel of DISCOVERY_FILES) {
  assert.ok(existsSync(join(ROOT, rel)), `Missing discovery file: ${rel}`)
  const text = read(rel)
  assert.ok(
    text.includes('Design Canvas.md') || text.includes('[[Design Canvas]]'),
    `${rel} must reference ${DESIGN_CANVAS_DOC} (or [[Design Canvas]]) so future models know the shared design canvas exists`
  )
}

// ---------------------------------------------------------------------------
// 3. Live UI Kit Design Canvas scene exists, imports NOTE_HUES, and is wired
// ---------------------------------------------------------------------------
const scenePath = 'common/routes/showcase/scenes/DesignCanvasScene.svelte'
assert.ok(existsSync(join(ROOT, scenePath)), `Missing UI Kit scene: ${scenePath}`)
const sceneSrc = read(scenePath)
assert.match(sceneSrc, /from ['"]@\/modules\/animeNotesCore\.js['"]/, 'DesignCanvasScene must import live NOTE_HUES')
assert.match(read('common/routes/showcase/scenes.js'), /\{ id: 'design-canvas', label: 'Design canvas', component: DesignCanvasScene \}/)
assert.match(read('common/routes/showcase/ShowcasePage.svelte'), /'design-canvas'/)

// ---------------------------------------------------------------------------
// 4. Disallow Quartermoon default-blue, unthemed badge, and pill-button classes
// ---------------------------------------------------------------------------
const ALLOWED_PRIMARY_FILES = new Set([
  'common/components/inputs/ConfirmButton.svelte'
])
const PRIMARY_CLASS_RX = /(?:^|[\s'":])(btn-primary|badge-primary|badge-secondary|badge-success|badge-warning|badge-pill|bg-primary(?:-dim)?|bg-secondary|text-primary|border-primary|border-secondary|rounded-pill|text-white-50|text-white-80)(?:[\s'"=}]|$)/
const PRIMARY_VAR_RX = /--primary-color(?:-light|-dim|-very-dim|-hsl)?\b/

const primaryViolations = []
for (const { rel, raw } of parsedSvelteCache.values()) {
  if (ALLOWED_PRIMARY_FILES.has(rel)) continue
  const inSettings = rel.startsWith('common/routes/settings/') || rel.startsWith('common/routes/seasonal/settings/')
  const lines = raw.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(PRIMARY_CLASS_RX)
    if (m && !(inSettings && m[1] === 'btn-primary')) {
      primaryViolations.push(`${rel}:${i + 1} (${m[1]})`)
    }
    const vm = lines[i].match(PRIMARY_VAR_RX)
    if (vm) primaryViolations.push(`${rel}:${i + 1} (${vm[0]})`)
  }
}
assert.deepEqual(
  primaryViolations,
  [],
  `Default Quartermoon blue / unthemed badge / pill classes or vars found (read ${DESIGN_CANVAS_DOC}):\n  ${primaryViolations.join('\n  ')}`
)

// ---------------------------------------------------------------------------
// 5. Permanent Guardrails #1a, #1b, #2, #6 (Token Single-Owner, Closure, Hash, NOTE_HUES)
// ---------------------------------------------------------------------------
const tokensCss = read('common/styles/tokens.css')
const themesCss = read('common/styles/themes.css')
const baseCss = read('common/base.css')
const shiruCss = read('common/shiru.css')
const platformsCss = read('common/styles/platforms.css')
const mainJs = read('common/main.js')

assert.match(baseCss, /^button\s*\{\s*color:\s*inherit;\s*\}/m, 'common/base.css must reset button { color: inherit; } so plain buttons inherit AMOLED softened white ink instead of UA ButtonText')
assert.match(tokensCss, /--dm-button-border-color:\s*transparent;/, 'common/styles/tokens.css must keep --dm-button-border-color: transparent')
assert.match(tokensCss, /--dm-badge-border-color:\s*transparent;/, 'common/styles/tokens.css must keep --dm-badge-border-color: transparent')
assert.match(baseCss, /\.text-danger\s*\{\s*color:\s*var\(--danger-ink\)\s*!important;\s*\}/, 'common/base.css must keep high-contrast .text-danger override for Dark + AMOLED')
assert.match(baseCss, /\.text-success\s*\{\s*color:\s*var\(--success-ink\)\s*!important;\s*\}/, 'common/base.css must keep high-contrast .text-success override for Dark + AMOLED')
assert.match(baseCss, /\.text-warning\s*\{\s*color:\s*var\(--warning-color\)\s*!important;\s*\}/, 'common/base.css must define .text-warning for Dark + AMOLED')
assert.match(tokensCss, /--danger-fill-hsl:\s*\d+,\s*\d+%,\s*\d+%;/, 'common/styles/tokens.css must define --danger-fill-hsl')
assert.match(tokensCss, /--danger-fill:\s*hsl\(var\(--danger-fill-hsl\)\);/, 'common/styles/tokens.css must define --danger-fill')
assert.match(tokensCss, /--dm-button-danger-bg-color:\s*var\(--danger-fill\);/, 'common/styles/tokens.css must route .btn-danger to --danger-fill for Dark + AMOLED')
assert.match(tokensCss, /--dm-button-danger-bg-color-hover:\s*var\(--danger-fill-hover\);/, 'common/styles/tokens.css must route .btn-danger:hover to --danger-fill-hover for Dark + AMOLED')
assert.match(tokensCss, /--dm-button-link-text-color:\s*hsla\(/, 'common/styles/tokens.css must override Quartermoon blue --dm-button-link-text-color')
assert.match(tokensCss, /--dm-checkbox-bg-color-checked:\s*var\(--tertiary-color\);/, 'common/styles/tokens.css must override Quartermoon blue --dm-checkbox-bg-color-checked')
assert.match(tokensCss, /--dm-checkbox-box-shadow-checked-focus:\s*none;/, 'common/styles/tokens.css must disable Quartermoon checkbox click ring')
assert.match(tokensCss, /--dm-dropdown-menu-bg-color:\s*var\(--dark-color\);/, 'common/styles/tokens.css must keep Dark theme --dm-dropdown-menu-bg-color: var(--dark-color) (scope AMOLED elevation to themes.css)')
assert.match(tokensCss, /--tip-border:\s*var\(--dropdown-menu-border-width,\s*1px\)\s+solid\s+var\(--dm-dropdown-divider-bg-color\);/, 'common/styles/tokens.css must keep Dark theme soft --tip-border (scope AMOLED --hairline-control edge to themes.css)')
assert.match(tokensCss, /--dm-sidebar-border-color:\s*hsla\(var\(--black-color-hsl\),\s*0\.2\);/, 'common/styles/tokens.css must keep Dark theme --dm-sidebar-border-color (scope AMOLED --hairline-subtle to themes.css)')
assert.match(tokensCss, /--dm-navbar-border-color:\s*hsla\(var\(--black-color-hsl\),\s*0\.2\);/, 'common/styles/tokens.css must keep Dark theme --dm-navbar-border-color (scope AMOLED --hairline-subtle to themes.css)')
assert.match(tokensCss, /--dm-card-border-color:\s*hsla\(var\(--black-color-hsl\),\s*0\.2\);/, 'common/styles/tokens.css must keep Dark theme --dm-card-border-color (scope AMOLED --hairline-subtle to themes.css)')
assert.match(themesCss, /:root\[data-theme='default-amoled'\][\s\S]*?--dm-dropdown-menu-bg-color:\s*var\(--dark-color-light\);/, 'common/styles/themes.css must elevate --dm-dropdown-menu-bg-color strictly on AMOLED')
assert.match(themesCss, /:root\[data-theme='default-amoled'\][\s\S]*?--tip-border:\s*var\(--dropdown-menu-border-width,\s*1px\)\s+solid\s+var\(--hairline-control\);/, 'common/styles/themes.css must set visible --tip-border strictly on AMOLED')
assert.match(themesCss, /:root\[data-theme='default-amoled'\][\s\S]*?--dm-card-border-color:\s*var\(--hairline-subtle\);/, 'common/styles/themes.css must set visible --dm-card-border-color strictly on AMOLED')
const settingsPageSvelte = read('common/routes/settings/SettingsPage.svelte')
const primitivesCss = read('common/styles/primitives.css')
const appCss = read('common/css.css')
assert.match(baseCss, /--input-border-width:\s*0;/, 'common/base.css must keep --input-border-width: 0 for borderless inputs')
assert.match(settingsPageSvelte, /\.page\s+:global\(\.form-control\),[\s\S]*?border:\s*0\s*!important;/, 'SettingsPage.svelte must keep Settings inputs and selects borderless (border: 0 !important)')
assert.match(primitivesCss, /\.ui-input,\s*\.ui-textarea\s*\{[\s\S]*?border:\s*0;/, 'common/styles/primitives.css must keep .ui-input / .ui-textarea borderless at rest (border: 0)')
assert.match(appCss, /\[data-sonner-toaster\]\[data-theme='dark'\][\s\S]*?--normal-bg:\s*var\(--surface-card\);[\s\S]*?--normal-border:\s*none;/, 'common/css.css must keep Dark theme Sonner toasts borderless (--normal-border: none) on elevated --surface-card')
assert.doesNotMatch(stripCssComments(appCss), /\[data-sonner-toast\](?:\[[^\]]+\])*\s*\{[^}]*border:\s*1px\s+solid/i, 'common/css.css must not add a 1px border frame around [data-sonner-toast]')
for (const level of ['success', 'error', 'warning', 'info']) {
  const plainRx = new RegExp(`\\[data-sonner-toast\\]\\[data-styled='true'\\]\\[data-type='${level}'\\]\\s*\\{[^}]*background:\\s*var\\(--[a-z0-9-]+\\)\\s*!important;`)
  const supportsRx = new RegExp(`@supports\\s*\\(color:\\s*color-mix\\([^)]*\\)\\)\\s*\\{[\\s\\S]*?\\[data-sonner-toast\\]\\[data-styled='true'\\]\\[data-type='${level}'\\]\\s*\\{[^}]*background:\\s*color-mix\\(`)
  const plainMatch = stripCssComments(appCss).match(plainRx)
  const supportsMatch = stripCssComments(appCss).match(supportsRx)
  assert.ok(plainMatch, `common/css.css must define a plain token fallback background for ${level} toasts before @supports`)
  assert.ok(supportsMatch && plainMatch.index < supportsMatch.index, `common/css.css must guard ${level} toast color-mix() background inside @supports after its plain fallback`)
}
assert.doesNotMatch(stripCssComments(appCss), /\[data-sonner-toast\]\s*>\s*button\[data-button\]\s*\{[\s\S]*?background:\s*var\(--white-color/i, 'common/css.css must keep quiet dark action buttons on toasts instead of loud solid white blocks')
assert.match(appCss, /\[data-sonner-toast\]\s*>\s*button\[data-button\]\s*\+\s*button\[data-button\]\s*\{[\s\S]*?margin-left:\s*0\s*!important;/, 'common/css.css must reset margin-left: 0 on paired toast buttons so cancel and action stay grouped together')
assert.doesNotMatch(stripCssComments(platformsCss), /#ffffff\b/i, 'common/styles/platforms.css must use var(--white-color) instead of hardcoded #ffffff so TV/Gamepad focus honors AMOLED 90% white softening')
assert.match(themesCss, /:root\[data-theme='default-amoled'\]\.tv[\s\S]*--tv-surface-focus:\s*var\(--white-color\);/, 'common/styles/themes.css must soften --tv-surface-focus on AMOLED TV/Gamepad')

// Guardrail #1a: LF-normalized pinned SHA-256 of untouched upstream common/themes.css (R182) + exact CSS import list & layer order.
const upstreamThemesLf = read('common/themes.css').replace(/\r\n/g, '\n')
const upstreamThemesHash = createHash('sha256').update(upstreamThemesLf, 'utf8').digest('hex')
assert.equal(
  upstreamThemesHash,
  '4758c1825da3c4909bd9388217508dda2daa143a2a20872c45e5321ec7d42f0a',
  'upstream common/themes.css changed: port changes into common/styles/themes.css and update pinned LF hash'
)
assert.doesNotMatch(mainJs, /['"]@\/themes\.css['"]/, 'common/main.js must not import unimported upstream common/themes.css')

const expectedLayerImports = [
  '@/base.css',
  '@/css.css',
  '@/typography.css',
  '@/styles/tokens.css',
  '@/styles/themes.css',
  '@/styles/primitives.css',
  '@/styles/platforms.css',
  '@/shiru.css'
]
const mainCssImports = [...stripJsComments(mainJs).matchAll(/import\s+['"]([^'"]+\.css)['"]/g)].map((m) => m[1])
assert.deepEqual(
  mainCssImports,
  expectedLayerImports,
  `common/main.js CSS imports must match exact canonical 8-layer order:\n  expected: ${expectedLayerImports.join(', ')}\n  actual:   ${mainCssImports.join(', ')}`
)

// Forbid any .css import/require outside common/main.js so no component or module can bypass the 8-layer load order.
function walkCodeFiles (dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'build' || entry.name === 'dist') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkCodeFiles(full, out)
    else if (entry.isFile() && /\.(?:svelte|js|mjs|cjs)$/.test(entry.name) && !entry.name.endsWith('.selftest.mjs')) out.push(full)
  }
  return out
}
const strayCssImportViolations = []
const CSS_IMPORT_RX = /(?:^|[^\w$])(?:import\s+(?:[^'"\n;]{0,120}\bfrom\s+)?|import\s*\(\s*|require\s*\(\s*)['"]([^'"\n]+\.css)['"]/gm
for (const rootDir of ['common', 'electron/src', 'capacitor/src']) {
  for (const file of walkCodeFiles(join(ROOT, rootDir))) {
    const rel = relative(ROOT, file).replace(/\\/g, '/')
    if (rel === 'common/main.js') continue
    const raw = readFileSync(file, 'utf8')
    if (!raw.includes('.css')) continue
    const stripped = stripJsComments(raw)
    for (const m of stripped.matchAll(CSS_IMPORT_RX)) {
      strayCssImportViolations.push(`${rel} (${m[1]})`)
    }
  }
}
assert.deepEqual(
  strayCssImportViolations,
  [],
  `Stylesheet imports outside common/main.js are forbidden (bypass canonical 8-layer CSS load order):\n  ${strayCssImportViolations.join('\n  ')}`
)
assert.doesNotMatch(shiruCss, /^\s*:root\s*\{/m, 'common/shiru.css must not declare :root tokens (owned by common/styles/tokens.css)')

// Guardrail #1a (cont.): FULL Blueprint §4.1 #1a single-owner token enforcement across ALL active CSS and Svelte <style> blocks.
const GUARDED_COLOR_TOKEN_RX = /^(?:--(?:dark-color|white-color|black-color|gray-color|base-white-color|base-black-color|dark-ink-text-color|dark-border-color|light-border-color|border-color-sp|sidebar-overlay-bg-color|accent-color|highlight-color|blue-color|green-color|yellow-color|red-color|primary-color|secondary-color|tertiary-color|quaternary-color|quinary-color|senary-color|septenary-color|octonary-color|denary-color|undenary-color|duodenary-color|quattuordenary-color|danger-|error-|success-|warning-|completed-|current-color|planning-color|paused-color|repeating-color|dropped-color|notify-color|disk-color|myanimelist-|anilist-|surface-|ink-|hairline-|note-hue-|tv-|phone-|tip-|ctx-menu-|skeleton-|text-color-on-|theme-color|dm-)|--[a-z0-9-]+-gradient$)/
const GUARDED_LAYOUT_TOKEN_RX = /^--(?:button-height|input-height|navbar-height|bottombar-height|default-bottombar-height|nav-button-size|sidebar-width|sidebar-minimised|default-html-font-size(?:-1600|-1920)?|ui-scale|titlebar-height|titlebar-clearance|safe-area-(?:top|bottom|left|right|navigation-bottom|gesture-bottom))$/

const tokensRules = parseCssRules(tokensCss)
const themesRules = parseCssRules(themesCss)
const ownedByTokensOrThemes = new Set()
for (const r of [...tokensRules, ...themesRules]) {
  for (const d of r.decls) {
    if (d.prop.startsWith('--')) ownedByTokensOrThemes.add(d.prop)
  }
}

// Compute active consumers of custom properties across common/ (to verify zero-consumer exemptions in untouched common/css.css).
const activeCssConsumerText = [
  ...ACTIVE_CSS_FILES.filter((f) => f !== 'common/css.css').map((f) => stripCssComments(read(f))),
  ...[...parsedSvelteCache.values()].map((s) => s.raw)
].join('\n')

function targetsRootHtmlBodyOrPreview (selectors) {
  return selectors.some((sel) => {
    const subj = subjectCompound(sel)
    return /^(?::root|html|body)\b/i.test(subj) || /\[data-theme-preview\b/.test(subj)
  })
}

const singleOwnerViolations = []
for (const rel of ACTIVE_CSS_FILES) {
  if (rel === 'common/styles/tokens.css' || rel === 'common/styles/themes.css') continue
  const rules = parseCssRules(read(rel))
  for (const r of rules) {
    if (!targetsRootHtmlBodyOrPreview(r.selectors)) continue
    for (const d of r.decls) {
      if (!d.prop.startsWith('--')) continue
      const isColor = GUARDED_COLOR_TOKEN_RX.test(d.prop)
      const isLayout = GUARDED_LAYOUT_TOKEN_RX.test(d.prop)
      if (!isColor && !isLayout) continue
      if (rel === 'common/css.css') {
        // Untouched upstream common/css.css is exempt for tokens shadowed by tokens.css/themes.css, runtime --ui-scale,
        // initial 0px --safe-area-* defaults, or tokens with zero active consumers outside css.css.
        if (ownedByTokensOrThemes.has(d.prop)) continue
        if (d.prop === '--ui-scale' || (r.atStack.length === 0 && r.selectors.length === 1 && r.selectors[0] === ':root' && /^--safe-area-/.test(d.prop))) continue
        const hasConsumer = new RegExp(`var\\(\\s*${d.prop}\\b`).test(activeCssConsumerText)
        if (!hasConsumer) continue
        singleOwnerViolations.push(`${rel}:${d.line} (${d.prop} unshadowed in common/css.css with active consumer)`)
        continue
      }
      if (isColor) {
        singleOwnerViolations.push(`${rel}:${d.line} (guarded color/palette/status token ${d.prop} declared outside tokens.css/themes.css)`)
      } else if (isLayout) {
        // common/base.css Layer 1 owns only the 4 base structural default tokens (--button-height, --input-height, --navbar-height, --sidebar-width).
        const BASE_STRUCTURAL_DEFAULTS = new Set(['--button-height', '--input-height', '--navbar-height', '--sidebar-width'])
        if (!(rel === 'common/base.css' && BASE_STRUCTURAL_DEFAULTS.has(d.prop))) {
          singleOwnerViolations.push(`${rel}:${d.line} (:root/html/body layout token ${d.prop} declared outside tokens.css/themes.css)`)
        }
      }
    }
  }
}
for (const { rel, raw, ast } of parsedSvelteCache.values()) {
  if (!ast.css) continue
  const styleRaw = raw.slice(ast.css.content.start, ast.css.content.end)
  const lineOffset = raw.slice(0, ast.css.content.start).split('\n').length - 1
  for (const r of parseCssRules(styleRaw, lineOffset)) {
    if (!targetsRootHtmlBodyOrPreview(r.selectors)) continue
    for (const d of r.decls) {
      if (GUARDED_COLOR_TOKEN_RX.test(d.prop) || GUARDED_LAYOUT_TOKEN_RX.test(d.prop)) {
        singleOwnerViolations.push(`${rel}:${d.line} (:root/html/body/[data-theme-preview] token ${d.prop} must live in common/styles/tokens.css or themes.css)`)
      }
    }
  }
}
assert.deepEqual(
  singleOwnerViolations,
  [],
  `Guardrail #1a single-owner token violations:\n  ${singleOwnerViolations.join('\n  ')}`
)

// Guardrail #1b: Theme seed parity + repo-wide transitive closure in Block B + zero platform overrides of Block B tokens.
function extractExactRuleProps (rules, predicate, label) {
  const matched = rules.filter(predicate)
  assert.ok(matched.length === 1, `Expected exactly 1 rule for ${label}, found ${matched.length}`)
  return [...new Set(matched[0].decls.filter((d) => d.prop.startsWith('--')).map((d) => d.prop))].sort()
}
const darkSeeds = extractExactRuleProps(
  themesRules,
  (r) => r.atStack.length === 0 && r.selectors.includes(":root[data-theme='default-dark']") && r.selectors.includes("[data-theme-preview='default-dark']"),
  'Desktop Dark seeds'
)
const amoledSeeds = extractExactRuleProps(
  themesRules,
  (r) => r.atStack.length === 0 && r.selectors.includes(":root[data-theme='default-amoled']") && r.selectors.includes("[data-theme-preview='default-amoled']"),
  'Desktop AMOLED seeds'
)
assert.deepEqual(darkSeeds, amoledSeeds, 'Dark and AMOLED theme seed sets in common/styles/themes.css must match identically')

const phoneDarkSeeds = extractExactRuleProps(
  themesRules,
  (r) => r.atStack.length === 0 && r.selectors.includes(':root.phone:not(.tv)') && r.selectors.includes(":root.phone:not(.tv) [data-theme-preview='default-dark']"),
  'Phone Dark preview-twin seeds'
)
const phoneAmoledSeeds = extractExactRuleProps(
  themesRules,
  (r) => r.atStack.length === 0 && r.selectors.includes(":root[data-theme='default-amoled'].phone:not(.tv)") && r.selectors.includes(":root.phone:not(.tv) [data-theme-preview='default-amoled']"),
  'Phone AMOLED preview-twin seeds'
)
assert.deepEqual(phoneDarkSeeds, phoneAmoledSeeds, 'Phone Dark and Phone AMOLED preview-twin seed sets must match identically')

const allThemeSeeds = new Set([...darkSeeds, ...amoledSeeds, ...phoneDarkSeeds, ...phoneAmoledSeeds])
const rootVarDefs = new Map()
for (const rel of ['common/base.css', 'common/css.css', 'common/styles/tokens.css', 'common/shiru.css']) {
  for (const r of parseCssRules(read(rel))) {
    // Include both top-level and @media :root/html/body/[data-theme-preview] declarations so media-wrapped derived tokens cannot escape closure.
    if (targetsRootHtmlBodyOrPreview(r.selectors)) {
      for (const d of r.decls) {
        if (d.prop.startsWith('--')) rootVarDefs.set(d.prop, { val: d.val, rel })
      }
    }
  }
}
const derivedClosure = new Set(allThemeSeeds)
let closureChanged = true
while (closureChanged) {
  closureChanged = false
  for (const [prop, { val }] of rootVarDefs) {
    if (derivedClosure.has(prop)) continue
    for (const m of val.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)) {
      if (derivedClosure.has(m[1])) {
        derivedClosure.add(prop)
        closureChanged = true
        break
      }
    }
  }
}
const blockBRules = tokensRules.filter((r) => r.atStack.length === 0 && r.selectors.includes(':root') && r.selectors.includes('[data-theme-preview]'))
assert.equal(blockBRules.length, 1, 'common/styles/tokens.css must define exactly one Block B (:root, [data-theme-preview]) rule')
const blockBProps = new Set(blockBRules[0].decls.filter((d) => d.prop.startsWith('--')).map((d) => d.prop))
const missingFromBlockB = [...derivedClosure].filter((p) => !allThemeSeeds.has(p) && !blockBProps.has(p)).sort()
assert.deepEqual(
  missingFromBlockB,
  [],
  `Guardrail #1b: theme-derived tokens missing from Block B (:root, [data-theme-preview]) in common/styles/tokens.css:\n  ${missingFromBlockB.join('\n  ')}`
)
const nonDerivedInBlockB = [...blockBProps].filter((p) => !derivedClosure.has(p)).sort()
assert.deepEqual(
  nonDerivedInBlockB,
  [],
  `Guardrail #1b: non-theme-derived tokens should live in Block A (:root), not Block B:\n  ${nonDerivedInBlockB.join('\n  ')}`
)

// Platform-root selector matcher (covers attribute-qualified :root[data-theme=...].phone, :root:not(.phone).gamepad-nav, etc.).
const PLATFORM_ROOT_RX = /:root[^\s>+~]*\.(?:tv|phone|gamepad-nav)\b/

// Assert ZERO Block B derived tokens are overridden under :root.tv / :root.phone / :root.gamepad-nav.
const platformBlockBViolations = []
for (const [rel, rules] of [['common/styles/themes.css', themesRules], ['common/styles/platforms.css', parseCssRules(platformsCss)]]) {
  for (const r of rules) {
    const isPlatformRule = r.selectors.some((s) => PLATFORM_ROOT_RX.test(stripNotClauses(s)))
    if (!isPlatformRule) continue
    for (const d of r.decls) {
      if (blockBProps.has(d.prop) && !allThemeSeeds.has(d.prop)) {
        platformBlockBViolations.push(`${rel}:${d.line} (${d.prop} in ${r.selector})`)
      }
    }
  }
}
assert.deepEqual(
  platformBlockBViolations,
  [],
  `Guardrail #1b: platform rules must not shadow Block B derived tokens (breaks [data-theme-preview] parity):\n  ${platformBlockBViolations.join('\n  ')}`
)

// Guardrail #6: 3-way NOTE_HUES exact 1:1 sync (animeNotesCore.js <-> tokens.css --note-hue-* <-> Design Canvas.md) & zero hardcoded slate fallback.
const slateHex = NOTE_HUES.find((h) => h.name === 'slate')?.hex?.toLowerCase()
assert.ok(slateHex, 'NOTE_HUES must include slate fallback hue')
const expectedNoteHueTokens = NOTE_HUES.map((h) => `--note-hue-${h.name}`).sort()
const declaredNoteHueTokens = [...new Set(
  tokensRules.flatMap((r) => r.decls.map((d) => d.prop).filter((p) => p.startsWith('--note-hue-') && p !== '--note-hue-default'))
)].sort()
assert.deepEqual(
  declaredNoteHueTokens,
  expectedNoteHueTokens,
  `common/styles/tokens.css --note-hue-* tokens must match NOTE_HUES 1:1 (got ${declaredNoteHueTokens.join(', ')})`
)
for (const hue of NOTE_HUES) {
  const tokenRx = new RegExp(`--note-hue-${hue.name}:\\s*${hue.hex}\\b`, 'i')
  assert.match(tokensCss, tokenRx, `common/styles/tokens.css must define --note-hue-${hue.name}: ${hue.hex}`)
}
assert.match(tokensCss, /--note-hue-default:\s*var\(--note-hue-slate\);/, 'common/styles/tokens.css must alias --note-hue-default to var(--note-hue-slate)')
const NOTE_UI_FILES = [
  'common/components/AnimeNoteBadge.svelte',
  'common/components/AnimeNoteModal.svelte',
  'common/components/NoteFilterChips.svelte',
  'common/routes/seasonal/components/WatchPlanModal.svelte'
]
for (const rel of NOTE_UI_FILES) {
  const src = read(rel).toLowerCase()
  assert.ok(
    src.includes('ui-note-chip') || src.includes('var(--note-hue-default)'),
    `${rel} must use canonical .ui-note-chip or var(--note-hue-default)`
  )
  assert.ok(!src.includes(slateHex), `${rel} must not hardcode slate fallback hex ${slateHex}`)
}

// ---------------------------------------------------------------------------
// 7. General breakpoint guardrail: :root.phone rules must never downgrade primary CTAs to muted gray
// ---------------------------------------------------------------------------
const phonePrimaryDowngrades = []
for (const { rel, raw, ast } of parsedSvelteCache.values()) {
  if (!ast.css) continue
  const styleRaw = raw.slice(ast.css.content.start, ast.css.content.end)
  const lineOffset = raw.slice(0, ast.css.content.start).split('\n').length - 1
  for (const r of parseCssRules(styleRaw, lineOffset)) {
    for (const sel of r.selectors) {
      if (!/:root[^\s>+~]*\.phone\b/.test(stripNotClauses(sel))) continue
      const strippedSel = stripNotClauses(sel)
      if (/(?:^|[\s.>_-])primary\b/i.test(strippedSel) && !/:(active|hover|focus)/.test(strippedSel)) {
        if (r.decls.some((d) => /^background(?:-color)?$/.test(d.prop) && /var\(--gray-color-light\)/i.test(d.val))) {
          phonePrimaryDowngrades.push(`${rel}:${r.line}`)
        }
      }
    }
  }
}
assert.deepEqual(
  phonePrimaryDowngrades,
  [],
  `Phone overrides must keep primary CTAs solid white (not var(--gray-color-light)):\n  ${phonePrimaryDowngrades.join('\n  ')}`
)

// ---------------------------------------------------------------------------
// 8. Global copy guardrail (R532): zero em dashes (— / &mdash;) in user-facing UI code
// ---------------------------------------------------------------------------
function walkAppSource (dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkAppSource(full, out)
    else if (entry.isFile() && /\.(svelte|js)$/.test(entry.name) && !entry.name.includes('.selftest.')) out.push(full)
  }
  return out
}

const emDashViolations = []
const EM_DASH_UI_FILES = [
  ...walkAppSource(join(ROOT, 'common')),
  join(ROOT, 'electron/src/main/remoteHost/wol.js'),
  join(ROOT, 'watch-worker/src/index.js')
]
for (const file of EM_DASH_UI_FILES) {
  if (!existsSync(file)) continue
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  let inBlockComment = false
  let inHtmlComment = false
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (trimmed.startsWith('/*')) inBlockComment = true
    if (trimmed.startsWith('<!--')) inHtmlComment = true
    const isComment = inBlockComment || inHtmlComment || trimmed.startsWith('//') || trimmed.startsWith('*')
    if (trimmed.includes('*/')) inBlockComment = false
    if (trimmed.includes('-->')) inHtmlComment = false
    if (isComment) continue
    const codeOnly = raw.replace(/(?<!:)\/\/.*$/, '').replace(/<!--.*?-->/g, '')
    if (!/[\u2014]|&mdash;/i.test(codeOnly)) continue
    if (/^\s*debug\s*\(/.test(codeOnly)) continue
    // Allow regex character classes normalizing external filenames (e.g. /[-–—]/ or new RegExp('...[-–—]...')), never JS arrays like ['Sub — Dub'].
    if (/\/[^/\n]*\[[^\]]*\u2014[^\]]*\][^/\n]*\/|\bnew\s+RegExp\s*\([^\n]*\[[^\]]*\u2014[^\]]*\]/.test(codeOnly)) continue
    emDashViolations.push(`${rel}:${i + 1}: ${trimmed.slice(0, 120)}`)
  }
}
assert.deepEqual(
  emDashViolations,
  [],
  `Em dashes (— / &mdash;) are forbidden in user-facing app copy (R532 / ${DESIGN_CANVAS_DOC}):\n  ${emDashViolations.join('\n  ')}`
)

// ---------------------------------------------------------------------------
// 9. Repo-wide AMOLED, Palette, Custom-Prop !important (#2), Contrast (#4),
//    and WebView 80-110 Compat (#5a, #5b, #5c) across ALL CSS + active Svelte
// ---------------------------------------------------------------------------
const cssInvariantViolations = []
const NAMED_COLOR_RX = /\b(?:color|background(?:-color)?|border(?:-(?:top|right|bottom|left))?(?:-color)?|box-shadow|fill|stroke)\s*:\s*[^;]*(?<![-\w])(white|black|gray|grey|lightgray|lightgrey|darkgray|darkgrey|silver|red|green|blue|yellow|orange|pink|purple)(?![-\w])/i
const HEX_RX = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g
const RGB_RX = /\brgba?\s*\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*[\d.%]+)?\s*\)/gi
const ALLOWED_STYLE_HEX = new Set(['000', '000000', 'fff', 'ffffff'])
const FORBIDDEN_PALETTE_HEX = new Set(['e53953', 'd92b48', 'f4f6fb', '0e1015', ...NOTE_HUES.map((h) => h.hex.slice(1).toLowerCase())])

function isNeutralDarkOrGreyRgb (r, g, b) {
  const spread = Math.max(r, g, b) - Math.min(r, g, b)
  const lum = (r + g + b) / 3
  return spread <= 22 && lum >= 8 && lum <= 235
}

function isNeutralDarkOrGreyHex (hex) {
  const base = hex.length === 8 ? hex.slice(0, 6) : hex
  const h = base.length === 3 ? base.split('').map((c) => c + c).join('') : base
  return isNeutralDarkOrGreyRgb(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16))
}

function auditCssRuleset (rel, cssText, lineOffset = 0) {
  const clean = stripCssComments(cssText)
  const rules = parseCssRules(cssText, lineOffset)
  const isTokenOwner = rel === 'common/styles/tokens.css' || rel === 'common/styles/themes.css'
  const checkPalette = rel.endsWith('.svelte') || SHIRU_PALETTE_FILES.has(rel)

  const cleanLines = clean.split('\n')
  for (let i = 0; i < cleanLines.length; i++) {
    if (/@supports\s+not\s+selector\s*\(\s*:has\s*\(/i.test(cleanLines[i])) {
      cssInvariantViolations.push(`${rel}:${lineOffset + i + 1} (@supports not selector(:has(*)) leaks to WebView 80-104)`)
    }
  }

  for (const r of rules) {
    const insideSupportsHas = r.atStack.some((at) => /@supports\s+selector\s*\(\s*:has\s*\(/i.test(at))
    const insideSupportsColorMix = r.atStack.some((at) => /@supports\b[^{]*color-mix/i.test(at))
    const insideSupportsDvh = r.atStack.some((at) => /@supports\b[^{]*[dsl]vh/i.test(at))

    // Guardrail #5b: mixed :focus-visible + non-hover selector list drops entire rule on WebView 80-85.
    if (r.selectors.length > 1) {
      const hasFv = r.selectors.some((p) => /:focus-visible\b/.test(p))
      const hasNonFvNonHover = r.selectors.some((p) => !/:focus-visible\b/.test(p) && !/:hover\b/.test(p))
      if (hasFv && hasNonFvNonHover) {
        cssInvariantViolations.push(`${rel}:${r.line} (mixed :focus-visible + non-hover selector list drops entire rule on WebView 80-85)`)
      }
    }

    let isPlatformRule = false
    for (const sel of r.selectors) {
      if (PLATFORM_ROOT_RX.test(stripNotClauses(sel))) isPlatformRule = true
      if (/:is\s*\(/.test(sel)) {
        cssInvariantViolations.push(`${rel}:${r.line} (:is() unsupported in Android WebView 80-87)`)
      }
      if (/:not\([^)]*,[^)]*\)/.test(sel)) {
        cssInvariantViolations.push(`${rel}:${r.line} (Level-4 :not(a, b) unsupported in Android WebView 80-87)`)
      }
      if (/:where\s*\(/.test(sel)) {
        const isDesktopOnly = /:root(?::root)*:not\(\.tv\):not\(\.phone\):not\(\.gamepad-nav\)/.test(sel)
        const isAllowedPlatformsTier0 = rel === 'common/styles/platforms.css' && /:where\s*\(\s*:root\.gamepad-nav/.test(sel)
        if (!isDesktopOnly && !isAllowedPlatformsTier0) {
          cssInvariantViolations.push(`${rel}:${r.line} (:where() unsupported in Android WebView 80-87)`)
        }
      }
      if (/:has\s*\(/.test(sel) && !insideSupportsHas) {
        cssInvariantViolations.push(`${rel}:${r.line} (unguarded :has() outside @supports selector(:has(*)) fails in WebView 80-104)`)
      }
      if (/:root[^\s>+~]*\.tv\b/.test(stripNotClauses(sel)) && /:focus-visible\b/.test(sel)) {
        cssInvariantViolations.push(`${rel}:${r.line} (:focus-visible inside :root.tv rule)`)
      }
      // Guardrail #5b: standalone :not(:focus-visible) without preceding :focus is forbidden outside Desktop-only rules.
      if (/:not\(\s*:focus-visible\s*\)/.test(sel) && !/:focus:not\(\s*:focus-visible\s*\)/.test(sel)) {
        const isDesktopOnly = /:root(?::root)*:not\(\.tv\):not\(\.phone\):not\(\.gamepad-nav\)/.test(sel)
        if (!isDesktopOnly) {
          cssInvariantViolations.push(`${rel}:${r.line} (standalone :not(:focus-visible) without :focus fails on WebView 80-85; chain :focus:not(:focus-visible) or scope Desktop-only)`)
        }
      }
    }

    const seenProps = new Map()
    for (const d of r.decls) {
      // Guardrail #2: ZERO !important on CSS custom properties across ALL active stylesheets and Svelte <style> blocks.
      if (d.prop.startsWith('--') && d.important) {
        cssInvariantViolations.push(`${rel}:${d.line} (!important on CSS custom property ${d.prop} breaks cascade overrides)`)
      }
      // Guardrail #5a: inset shorthand & standalone translate/rotate
      if (d.prop === 'inset') {
        cssInvariantViolations.push(`${rel}:${d.line} (inset shorthand unsupported in Android WebView 80-86)`)
      }
      if (d.prop === 'translate' || d.prop === 'rotate') {
        cssInvariantViolations.push(`${rel}:${d.line} (standalone ${d.prop}: unsupported in Android WebView < 104; use transform:)`)
      }
      // Guardrail #5c: standalone scale:/translate:/rotate: inside :root.tv / :root.phone / :root.gamepad-nav
      if (isPlatformRule && (d.prop === 'scale' || d.prop === 'translate' || d.prop === 'rotate')) {
        cssInvariantViolations.push(`${rel}:${d.line} (standalone ${d.prop}: inside :root.tv/.phone/.gamepad-nav breaks WebView 80-103; use transform:)`)
      }
      // Guardrail #4: --danger-color-light & --ink-placeholder usage
      if (/var\(--danger-color-light(?:-hsl)?\b/.test(d.val)) {
        cssInvariantViolations.push(`${rel}:${d.line} (--danger-color-light has low contrast in Dark and neon red in AMOLED; use var(--tv-danger-focus) on TV focus or --danger-fill/--danger-ink)`)
      }
      if (d.prop === 'color' && /var\(--danger-color\)/.test(d.val) && rel.endsWith('.svelte')) {
        cssInvariantViolations.push(`${rel}:${d.line} (color: var(--danger-color) drops to 2.5:1 on AMOLED; use var(--danger-ink))`)
      }
      if (!isTokenOwner && /var\(--ink-placeholder\b/.test(d.val)) {
        const allAllowedPlaceholder = r.selectors.every((s) => /::placeholder|:disabled|\.disabled|\[disabled|\[aria-disabled/i.test(s))
        if (!allAllowedPlaceholder) {
          cssInvariantViolations.push(`${rel}:${d.line} (--ink-placeholder is 0.42 opacity and allowed only on ::placeholder or disabled controls)`)
        }
      }
      // Guardrail #5a: dvh/svh/lvh must be inside @supports or preceded by a vh fallback for the same property in the same rule.
      if (/\b\d+(?:\.\d+)?[dsl]vh\b/.test(d.val) && !insideSupportsDvh) {
        const prevVals = seenProps.get(d.prop) || []
        const hasPrevVh = prevVals.some((v) => /\b\d+(?:\.\d+)?vh\b/.test(v))
        if (!hasPrevVh) {
          cssInvariantViolations.push(`${rel}:${d.line} (${d.prop} uses dvh/svh/lvh without WebView < 108 vh fallback)`)
        }
      }
      // Guardrail #5a: color-mix() must be inside @supports or preceded by a fallback for the same property in the same rule.
      if (/color-mix\s*\(/.test(d.val) && !insideSupportsColorMix) {
        const prevVals = seenProps.get(d.prop) || []
        const hasPrevFallback = prevVals.some((v) => !/color-mix\s*\(/.test(v))
        if (!hasPrevFallback) {
          cssInvariantViolations.push(`${rel}:${d.line} (color-mix without WebView < 111 fallback for ${d.prop})`)
        }
      }
      // Guardrail #4: named colors + hardcoded palette/neutral hex (3/6/8-digit) + comma/space rgb(a)
      const valNoDataUrl = d.val.replace(/url\(["']?data:[^)]+\)/gi, 'url(DATA)')
      const declLineText = `${d.prop}: ${valNoDataUrl}`
      if (rel !== 'common/css.css' && !isTokenOwner && NAMED_COLOR_RX.test(declLineText)) {
        cssInvariantViolations.push(`${rel}:${d.line} (hardcoded named CSS color: ${declLineText.slice(0, 80)})`)
      }
      if (checkPalette) {
        const noGrad = !/(?:linear|radial)-gradient\(/i.test(valNoDataUrl)
        for (const hm of valNoDataUrl.matchAll(HEX_RX)) {
          const rawHex = hm[1].toLowerCase()
          const hex6 = rawHex.length === 8 ? rawHex.slice(0, 6) : rawHex
          if (FORBIDDEN_PALETTE_HEX.has(hex6)) {
            cssInvariantViolations.push(`${rel}:${d.line} (forbidden hardcoded palette hex #${rawHex}; use canonical token from common/styles/tokens.css)`)
            continue
          }
          if (ALLOWED_STYLE_HEX.has(hex6) && rawHex.length !== 8) continue
          if (noGrad && isNeutralDarkOrGreyHex(rawHex)) {
            cssInvariantViolations.push(`${rel}:${d.line} (hardcoded dark/grey hex #${rawHex} breaks AMOLED; use theme token)`)
          }
        }
        if (noGrad) {
          for (const rm of valNoDataUrl.matchAll(RGB_RX)) {
            const rVal = Number(rm[1])
            const gVal = Number(rm[2])
            const bVal = Number(rm[3])
            const hasAlpha = /^rgba\s*\(/i.test(rm[0]) || rm[0].includes('/')
            if (rVal === 255 && gVal === 255 && bVal === 255 && hasAlpha) {
              cssInvariantViolations.push(`${rel}:${d.line} (hardcoded ${rm[0]}; use hsla(var(--white-color-hsl), ...) or semantic token)`)
            } else if (isNeutralDarkOrGreyRgb(rVal, gVal, bVal)) {
              cssInvariantViolations.push(`${rel}:${d.line} (hardcoded dark/grey ${rm[0]} breaks AMOLED; use theme token)`)
            }
          }
        }
      }
      if (!seenProps.has(d.prop)) seenProps.set(d.prop, [])
      seenProps.get(d.prop).push(d.val)
    }
  }
}

for (const rel of ACTIVE_CSS_FILES) {
  auditCssRuleset(rel, read(rel), 0)
}
for (const { rel, raw, ast } of parsedSvelteCache.values()) {
  const inSettings = rel.startsWith('common/routes/settings/') || rel.startsWith('common/routes/seasonal/settings/')
  walkAst(ast.html, (node) => {
    if (node.type !== 'Element' && node.type !== 'InlineComponent') return
    const attrs = node.attributes || []
    const classAttr = attrs.find((a) => a.type === 'Attribute' && a.name === 'class')
    const classDirTokens = attrs.filter((a) => a.type === 'Class').map((a) => a.name)
    const clsTokens = [...extractSvelteAttrTokens(classAttr), ...classDirTokens]
    const lineNum = raw.slice(0, node.start).split('\n').length

    if ((node.name === 'button' || node.name === 'TorrentButton') && clsTokens.includes('bd-highlight')) {
      cssInvariantViolations.push(`${rel}:${lineNum} (.bd-highlight draws a 1px hover border on a button)`)
    }

    if (!inSettings && node.name === 'button' && (clsTokens.includes('btn-secondary') || clsTokens.includes('ui-btn-primary'))) {
      const innerRaw = raw.slice(node.start, node.end).replace(/^<button\b[^>]*>/i, '').replace(/<\/button>$/i, '')
      const innerText = innerRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      if (/^(cancel|close|dismiss|back|skip|no)$/i.test(innerText)) {
        const hitCls = clsTokens.includes('ui-btn-primary') ? 'ui-btn-primary' : 'btn-secondary'
        cssInvariantViolations.push(`${rel}:${lineNum} (${hitCls} used on "${innerText}" outside SettingsPage)`)
      }
    }

    // Guardrail #8b (AST, ALL element tags): legacy .btn* must never wear data-focus-tier='pill'|'flat'|'cta', nor non-square .btn* wear 'danger'.
    const tierAttr = attrs.find((a) => a.type === 'Attribute' && a.name === 'data-focus-tier')
    if (tierAttr) {
      const tiers = extractSvelteAttrTokens(tierAttr)
      const hasLegacyBtn = clsTokens.some((c) => c === 'btn' || c === 'btn-secondary' || c === 'btn-primary')
      const hasBtnSquare = clsTokens.includes('btn-square')
      for (const tier of tiers) {
        if ((hasLegacyBtn || hasBtnSquare) && (tier === 'pill' || tier === 'flat' || tier === 'cta')) {
          cssInvariantViolations.push(`${rel}:${lineNum} (legacy .btn* on <${node.name}> must not carry data-focus-tier='${tier}')`)
        }
        if (hasLegacyBtn && !hasBtnSquare && tier === 'danger') {
          cssInvariantViolations.push(`${rel}:${lineNum} (non-square legacy .btn* on <${node.name}> must not carry data-focus-tier='danger')`)
        }
      }
    }
  })

  if (ast.css) {
    const styleRaw = raw.slice(ast.css.content.start, ast.css.content.end)
    const lineOffset = raw.slice(0, ast.css.content.start).split('\n').length - 1
    if (/backdrop-filter\s*:\s*(?!none)/i.test(styleRaw) && !/:root\.tv[\s\S]*backdrop-filter\s*:\s*none/i.test(styleRaw)) {
      cssInvariantViolations.push(`${rel}:${lineOffset + 1} (backdrop-filter without :root.tv backdrop-filter: none guard)`)
    }
    auditCssRuleset(rel, styleRaw, lineOffset)
  }
}
assert.deepEqual(
  cssInvariantViolations,
  [],
  `AMOLED / WebView / Design Canvas CSS invariant violations:\n  ${cssInvariantViolations.join('\n  ')}`
)

// ---------------------------------------------------------------------------
// 10. Permanent Guardrails #7a/#7b (themes.css Specificity + Reduced-Motion + themes.js)
//     and #8a/#8b (platforms.css Real Tier Order, Uniqueness, 4 Specificity Invariants, Strict .tv-focus-* Purity)
// ---------------------------------------------------------------------------
const themesJsCode = stripJsComments(read('common/modules/themes.js'))
const wrapperSelMatch = themesJsCode.match(/style\.textContent\s*=\s*`([^{]+)\{/)
assert.ok(wrapperSelMatch, 'common/modules/themes.js must write a wrapped customCSS rule to style.textContent')
const wrapperSpec = computeSpecificity(wrapperSelMatch[1].replace(/\$\{[^}]+\}/g, 'default-dark'))
assert.deepEqual(wrapperSpec, [0, 5, 0], `common/modules/themes.js user customCSS wrapper must have specificity (0,5,0), got (${wrapperSpec.join(',')})`)
assert.match(themesJsCode, /\.replace\(\s*\/\[{}\]\//, 'common/modules/themes.js must strip braces ({}) from user customCSS')
assert.match(themesJsCode, /\.replace\(\s*\/!\\s\*important\\b\/gi/, 'common/modules/themes.js must strip !important from user customCSS')
assert.ok(themesJsCode.indexOf('style.textContent') < themesJsCode.indexOf("getPropertyValue('--theme-color')"), 'common/modules/themes.js must read --theme-color AFTER writing style.textContent')

// Guardrail #7a: verify EVERY protected block in common/styles/themes.css exists, is non-empty, declares required tokens, and has specificity >= (0,6,0) > (0,5,0).
const protectedThemeChecks = [
  {
    name: 'Phone touch-floor & bottombar',
    match: (r) => r.atStack.length === 0 && r.decls.some((d) => d.prop === '--phone-touch-min'),
    requiredProps: ['--phone-touch-min', '--button-height', '--input-height', '--bottombar-height']
  },
  { name: 'Narrow-desktop safe-area reset', match: (r) => r.selectors.some((s) => /\.phone\.desktop-window/.test(s)), requiredProps: ['--safe-area-top'] },
  { name: 'Tablet phone override', match: (r) => r.atStack.some((a) => /min-width:\s*769px/.test(a)) && r.selectors.some((s) => /\.phone/.test(s)) },
  { name: 'Short-landscape phone override', match: (r) => r.atStack.some((a) => /max-height:\s*500px/.test(a)) && r.selectors.some((s) => /\.phone/.test(s)) },
  { name: 'IME-open / phone-hide-bottombar', match: (r) => r.selectors.some((s) => /\.ime-open/.test(s)) && r.selectors.some((s) => /\.phone-hide-bottombar/.test(s)), requiredProps: ['--bottombar-height'] },
  { name: 'TV fast-nav', match: (r) => r.selectors.some((s) => /\.tv\.tv-fast-nav/.test(s)), requiredProps: ['--tv-in', '--tv-out', '--tv-color-dur'] },
  { name: 'Gamepad fast-nav', match: (r) => r.selectors.some((s) => /\.gamepad-nav:not\(\.tv\)\.tv-fast-nav/.test(s)), requiredProps: ['--tv-in', '--tv-out', '--tv-color-dur'] },
  { name: 'Reduced-motion TV', match: (r) => r.atStack.some((a) => /prefers-reduced-motion:\s*reduce/.test(a)) && r.selectors.some((s) => /\.tv\b/.test(s) && !/gamepad-nav/.test(s)) },
  { name: 'Reduced-motion Gamepad', match: (r) => r.atStack.some((a) => /prefers-reduced-motion:\s*reduce/.test(a)) && r.selectors.some((s) => /\.gamepad-nav/.test(s)) },
  { name: 'Reduced-motion Phone', match: (r) => r.atStack.some((a) => /prefers-reduced-motion:\s*reduce/.test(a)) && r.selectors.some((s) => /\.phone/.test(s)) }
]
for (const chk of protectedThemeChecks) {
  const matched = themesRules.filter(chk.match)
  assert.ok(matched.length >= 1, `Guardrail #7a: missing protected block in common/styles/themes.css: ${chk.name}`)
  for (const r of matched) {
    assert.ok(r.decls.length >= 1, `Guardrail #7a: protected block "${chk.name}" must not be empty`)
    if (chk.requiredProps) {
      for (const reqProp of chk.requiredProps) {
        assert.ok(r.decls.some((d) => d.prop === reqProp), `Guardrail #7a: protected block "${chk.name}" must declare ${reqProp}`)
      }
    }
    for (const sel of r.selectors) {
      const sp = computeSpecificity(sel)
      assert.ok(
        compareSpec(sp, [0, 6, 0]) >= 0 && compareSpec(sp, wrapperSpec) > 0,
        `Guardrail #7a: protected block "${chk.name}" (${sel}) must have specificity >= (0,6,0) above themes.js (${wrapperSpec.join(',')}), got (${sp.join(',')})`
      )
    }
  }
}

// Guardrail #7a ordering & actual reduced-motion token resets
const tabletPhoneRule = themesRules.find((r) => r.atStack.some((a) => /min-width:\s*769px/.test(a)) && r.selectors.some((s) => /\.phone/.test(s)))
const shortLandPhoneRule = themesRules.find((r) => r.atStack.some((a) => /max-height:\s*500px/.test(a)) && r.selectors.some((s) => /\.phone/.test(s)))
assert.ok(shortLandPhoneRule.line > tabletPhoneRule.line, 'Short-landscape Phone override must appear strictly after Tablet override in themes.css')

const fastNavMaxLine = Math.max(...themesRules.filter((r) => r.selectors.some((s) => /\.tv-fast-nav/.test(s))).map((r) => r.line))
const rmRules = themesRules.filter((r) => r.atStack.some((a) => /prefers-reduced-motion:\s*reduce/.test(a)))
assert.ok(rmRules.length === 3, `Expected 3 reduced-motion rules (TV, Gamepad, Phone) in themes.css, got ${rmRules.length}`)
for (const r of rmRules) {
  assert.ok(r.line > fastNavMaxLine, `Reduced-motion rule at L${r.line} must appear strictly AFTER .tv-fast-nav (L${fastNavMaxLine})`)
}
const rmTvRule = rmRules.find((r) => r.selectors.some((s) => /\.tv\b/.test(s) && !/gamepad-nav/.test(s)))
const rmGpRule = rmRules.find((r) => r.selectors.some((s) => /\.gamepad-nav/.test(s)))
const rmPhoneRule = rmRules.find((r) => r.selectors.some((s) => /\.phone/.test(s)))
for (const tvTok of ['--tv-in', '--tv-out', '--tv-color-dur', '--tv-rail-dur']) {
  assert.ok(rmTvRule.decls.some((d) => d.prop === tvTok && /^0m?s$/.test(d.val)), `Reduced-motion TV rule must reset ${tvTok} to 0ms`)
  assert.ok(rmGpRule.decls.some((d) => d.prop === tvTok && /^0m?s$/.test(d.val)), `Reduced-motion Gamepad rule must reset ${tvTok} to 0ms`)
}
for (const tvScaleTok of ['--tv-scale-poster', '--tv-scale-full', '--tv-scale-cta', '--tv-scale-btn', '--tv-scale-icon']) {
  assert.ok(rmTvRule.decls.some((d) => d.prop === tvScaleTok && d.val === '1'), `Reduced-motion TV rule must reset ${tvScaleTok} to 1`)
  assert.ok(rmGpRule.decls.some((d) => d.prop === tvScaleTok && d.val === '1'), `Reduced-motion Gamepad rule must reset ${tvScaleTok} to 1`)
}
for (const phTok of ['--phone-in', '--phone-out', '--phone-tap']) {
  assert.ok(rmPhoneRule.decls.some((d) => d.prop === phTok && /^0m?s$/.test(d.val)), `Reduced-motion Phone rule must reset ${phTok} to 0ms`)
}

// Guardrail #8a: platforms.css exact-once monotonic tier anchors, non-empty rule presence, non-!important flat transforms,
// danger token check, real placement checks, and all 4 specificity invariants.
const tierAnchors = [
  '/* @tier 0 */',
  '/* @tier-rest 4 */',
  '/* @tier-base 1a */',
  '/* @tier-base 1b */',
  '/* @tier-legacy 1b */',
  '/* @tier-base 1c */',
  '/* @tier-legacy 1c */',
  '/* @tier 3 */',
  '/* @tier-base 4 */',
  '/* @tier-legacy 4 */',
  '/* @tier-compound 4-icon */',
  '/* @tier-base 2 */',
  '/* @tier-compound 2 */',
  '/* @tier-muted 4b */',
  '/* @tier-base 5a */',
  '/* @tier-compound 5b */',
  '/* @tier-compound 5c */',
  '/* @tier-suppressor 5d */',
  '/* @tier-modal 5d */',
  '/* @tier 6 */',
  '/* @tier-quiet */'
]
const tierPositions = []
const tierRulesMap = new Map()
for (let idx = 0; idx < tierAnchors.length; idx++) {
  const anchor = tierAnchors[idx]
  const occurrences = platformsCss.split(anchor).length - 1
  assert.equal(occurrences, 1, `common/styles/platforms.css must contain tier anchor ${anchor} exactly once (found ${occurrences})`)
  const pos = platformsCss.indexOf(anchor)
  if (idx > 0) {
    assert.ok(pos > tierPositions[idx - 1], `common/styles/platforms.css tier anchor out of monotonic order: ${anchor}`)
  }
  tierPositions.push(pos)
}
for (let idx = 0; idx < tierAnchors.length; idx++) {
  const start = tierPositions[idx]
  const end = idx + 1 < tierAnchors.length ? tierPositions[idx + 1] : platformsCss.length
  const lineOffset = platformsCss.slice(0, start).split('\n').length - 1
  const rules = parseCssRules(platformsCss.slice(start, end), lineOffset)
  assert.ok(rules.length >= 1, `common/styles/platforms.css tier "${tierAnchors[idx]}" must contain at least 1 real CSS rule`)
  tierRulesMap.set(tierAnchors[idx], rules)
}

// Verify danger tier uses canonical var(--tv-danger-focus) and flat-danger compounds are not misplaced into earlier tiers.
const danger5aUsesCanonical = tierRulesMap.get('/* @tier-base 5a */').some(
  (r) => r.decls.some((d) => /^background(?:-color)?$/.test(d.prop) && /var\(--tv-danger-focus\)/.test(d.val))
)
assert.ok(danger5aUsesCanonical, '@tier-base 5a must use var(--tv-danger-focus) (#d92b48, 4.78:1 AA)')
for (const earlyAnchor of ['/* @tier 0 */', '/* @tier-base 1a */', '/* @tier-base 1b */', '/* @tier-base 1c */', '/* @tier-base 4 */', '/* @tier-base 2 */']) {
  for (const r of tierRulesMap.get(earlyAnchor)) {
    const hasMisplacedDangerFlat = r.selectors.some((s) => /\.tv-focus-danger\.tv-focus-flat\b|\.tv-focus-flat\.tv-focus-danger\b/.test(stripNotClauses(s)))
    assert.ok(!hasMisplacedDangerFlat, `${earlyAnchor} (L${r.line}) must not contain @tier-compound 5c danger+flat rules`)
  }
}

// Flat tiers must NEVER set transform: none !important (so .tv-pressed wins).
for (const flatAnchor of ['/* @tier-base 2 */', '/* @tier-compound 2 */', '/* @tier-compound 5c */']) {
  for (const r of tierRulesMap.get(flatAnchor)) {
    for (const d of r.decls) {
      assert.ok(
        !(d.prop === 'transform' && d.val === 'none' && d.important),
        `${flatAnchor} (L${d.line}) must never set transform: none !important (blocks .tv-pressed)`
      )
    }
  }
}

const maxSpecOf = (rules, selPred = () => true) => {
  const specs = rules.flatMap((r) => r.selectors.filter(selPred).map(computeSpecificity))
  assert.ok(specs.length > 0, 'Expected matching selectors for specificity check')
  return specs.reduce((best, sp) => (compareSpec(sp, best) > 0 ? sp : best), [0, 0, 0])
}
const minSpecOf = (rules, selPred = () => true) => {
  const specs = rules.flatMap((r) => r.selectors.filter(selPred).map(computeSpecificity))
  assert.ok(specs.length > 0, 'Expected matching selectors for specificity check')
  return specs.reduce((best, sp) => (compareSpec(sp, best) < 0 ? sp : best), [999, 999, 999])
}

// Specificity Invariant 1: @tier-base 1b container focus <= @tier-base 5a danger focus (danger appears later & beats base leaf).
const base1bContainerMax = maxSpecOf(tierRulesMap.get('/* @tier-base 1b */'), (s) => /:focus$/.test(s))
const danger5aContainerMin = minSpecOf(tierRulesMap.get('/* @tier-base 5a */'), (s) => /:focus$/.test(s))
assert.ok(
  compareSpec(base1bContainerMax, danger5aContainerMin) <= 0,
  `Guardrail #8a Invariant 1: @tier-base 1b max (${base1bContainerMax}) must be <= @tier-base 5a min (${danger5aContainerMin})`
)

// Specificity Invariant 2: @tier-base 5a danger .text-muted strictly > @tier-muted 4b .text-muted.
const muted4bMax = maxSpecOf(tierRulesMap.get('/* @tier-muted 4b */'), (s) => /\.text-muted\b/.test(s))
const danger5aMutedMin = minSpecOf(tierRulesMap.get('/* @tier-base 5a */'), (s) => /\.text-muted\b/.test(s))
assert.ok(
  compareSpec(danger5aMutedMin, muted4bMax) > 0,
  `Guardrail #8a Invariant 2: @tier-base 5a .text-muted (${danger5aMutedMin}) must strictly exceed @tier-muted 4b (${muted4bMax})`
)

// Specificity Invariant 3: @tier-suppressor 5d >= (0,10,0) AND @tier-modal 5d .ui-scrim:focus > @tier-suppressor 5d min.
const suppressor5dMin = minSpecOf(tierRulesMap.get('/* @tier-suppressor 5d */'))
assert.ok(
  compareSpec(suppressor5dMin, [0, 10, 0]) >= 0,
  `Guardrail #8a Invariant 3: @tier-suppressor 5d min (${suppressor5dMin}) must be >= (0,10,0)`
)
const uiScrimFocusMin = minSpecOf(tierRulesMap.get('/* @tier-modal 5d */'), (s) => /\.ui-scrim:focus\b/.test(s))
assert.ok(
  compareSpec(uiScrimFocusMin, suppressor5dMin) > 0,
  `Guardrail #8a Invariant 3: @tier-modal 5d .ui-scrim:focus (${uiScrimFocusMin}) must strictly exceed @tier-suppressor 5d (${suppressor5dMin})`
)

// Specificity Invariant 4: @tier-quiet beats @tier-rest 4 (container & child), @tier-legacy 4, and @tier-legacy 1c (square icon).
const rest4UiPrimaryContainerMax = maxSpecOf(
  tierRulesMap.get('/* @tier-rest 4 */'),
  (s) => /\.ui-btn-primary\b/.test(s) && /:not\(:focus\)$/.test(s)
)
const quietUiPrimaryRestMin = minSpecOf(
  tierRulesMap.get('/* @tier-quiet */'),
  (s) => /\.ui-quiet-scope\s+\.ui-btn\.ui-btn-primary:not\(:focus\)$/.test(s)
)
assert.ok(
  compareSpec(quietUiPrimaryRestMin, rest4UiPrimaryContainerMax) > 0,
  `Guardrail #8a Invariant 4a: @tier-quiet .ui-btn-primary rest (${quietUiPrimaryRestMin}) must beat @tier-rest 4 (${rest4UiPrimaryContainerMax})`
)
const rest4UiPrimaryChildMax = maxSpecOf(
  tierRulesMap.get('/* @tier-rest 4 */'),
  (s) => /\.ui-btn-primary\b/.test(s) && /span:not\(\.badge\)/.test(s)
)
const quietUiPrimaryChildMin = minSpecOf(
  tierRulesMap.get('/* @tier-quiet */'),
  (s) => /\.ui-quiet-scope\s+\.ui-btn\.ui-btn-primary:not\(:focus\)\s+span:not\(\.badge\)/.test(s)
)
assert.ok(
  compareSpec(quietUiPrimaryChildMin, rest4UiPrimaryChildMax) > 0,
  `Guardrail #8a Invariant 4b: @tier-quiet .ui-btn-primary child ink (${quietUiPrimaryChildMin}) must beat @tier-rest 4 child (${rest4UiPrimaryChildMax})`
)
const legacy4BtnFocusMax = maxSpecOf(
  tierRulesMap.get('/* @tier-legacy 4 */'),
  (s) => /(?:^|[\s.>])(?:\.btn)?\.btn-(?:primary|secondary)\b/.test(stripNotClauses(s)) && /:focus$/.test(s)
)
const quietLegacyBtnFocusMin = minSpecOf(
  tierRulesMap.get('/* @tier-quiet */'),
  (s) => /\.ui-quiet-scope\s+\.btn\.btn-(?:primary|secondary)\b/.test(stripNotClauses(s)) && /:focus$/.test(s)
)
assert.ok(
  compareSpec(quietLegacyBtnFocusMin, legacy4BtnFocusMax) >= 0,
  `Guardrail #8a Invariant 4c: @tier-quiet legacy .btn focus (${quietLegacyBtnFocusMin}) must be >= @tier-legacy 4 (${legacy4BtnFocusMax}) and appears later in source order`
)
const legacy1cSquareMax = maxSpecOf(
  tierRulesMap.get('/* @tier-legacy 1c */'),
  (s) => /\.btn-square\b/.test(stripNotClauses(s)) && /:focus$/.test(s)
)
const quietSquareFocusMin = minSpecOf(
  tierRulesMap.get('/* @tier-quiet */'),
  (s) => /\.ui-quiet-scope\s+\.btn\.btn-square\.btn-(?:primary|secondary)\b/.test(stripNotClauses(s)) && /:focus$/.test(s)
)
assert.ok(
  compareSpec(quietSquareFocusMin, legacy1cSquareMax) > 0,
  `Guardrail #8a Invariant 4d: @tier-quiet square icon focus (${quietSquareFocusMin}) must strictly exceed @tier-legacy 1c (${legacy1cSquareMax})`
)

// Guardrail #8b: STRICT standalone .tv-focus-* property purity (Blueprint §4.1 #8b).
// Container: ONLY outline, background, background-color, color, border-color, box-shadow (+ opacity ONLY on .tv-focus-cta; transform: none ONLY on .tv-focus-flat).
// Child svg: ONLY color. Excludes :not(.tv-focus-*), [tabindex='-1'] suppressors, and compound .ui-*/.btn*/.card-menu-item rules.
const TV_FOCUS_CLASS_RX = /\.tv-focus-(?:pill|flat|cta|danger|input)\b/
const STRICT_TV_FOCUS_PROPS = new Set(['outline', 'background', 'background-color', 'color', 'border-color', 'box-shadow'])
const STRICT_TV_FOCUS_SVG_PROPS = new Set(['color'])
const tvFocusPurityViolations = []

for (const r of parseCssRules(platformsCss)) {
  const standaloneContainerSels = []
  const standaloneSvgSels = []
  for (const sel of r.selectors) {
    const posSel = stripNotClauses(sel)
    if (!TV_FOCUS_CLASS_RX.test(posSel)) continue
    if (/\[tabindex=['"]?-1['"]?\]/.test(posSel)) continue
    const subj = subjectCompound(posSel)
    const isCompoundWithOtherBase = /\.(?:ui-|btn\b|btn-|card-menu-item|dialog-btn|prompt-btn|cta\b)/.test(posSel)
    if (isCompoundWithOtherBase) continue
    if (TV_FOCUS_CLASS_RX.test(subj)) {
      standaloneContainerSels.push(posSel)
    } else if (/^svg\b/i.test(subj)) {
      standaloneSvgSels.push(posSel)
    }
  }
  if (standaloneContainerSels.length > 0) {
    const allCta = standaloneContainerSels.every((s) => /\.tv-focus-cta\b/.test(s))
    const allFlat = standaloneContainerSels.every((s) => /\.tv-focus-flat\b/.test(s))
    for (const d of r.decls) {
      if (STRICT_TV_FOCUS_PROPS.has(d.prop)) continue
      if (d.prop === 'opacity' && allCta) continue
      if (d.prop === 'transform' && d.val === 'none' && !d.important && allFlat) continue
      tvFocusPurityViolations.push(`common/styles/platforms.css:${d.line} (standalone .tv-focus-* rule declares disallowed property "${d.prop}: ${d.val}")`)
    }
  }
  if (standaloneSvgSels.length > 0 && standaloneContainerSels.length === 0) {
    for (const d of r.decls) {
      if (!STRICT_TV_FOCUS_SVG_PROPS.has(d.prop)) {
        tvFocusPurityViolations.push(`common/styles/platforms.css:${d.line} (standalone .tv-focus-* svg rule must declare color only, found "${d.prop}: ${d.val}")`)
      }
    }
  }
}
assert.deepEqual(
  tvFocusPurityViolations,
  [],
  `Guardrail #8b standalone .tv-focus-* property purity violations:\n  ${tvFocusPurityViolations.join('\n  ')}`
)

// ---------------------------------------------------------------------------
// 11. Guardrail #3: AST utility-class cross-reference via svelte/compiler parse()
//     Checks class + confirmClass/cancelClass/actionClass/primaryClass + responsive/position prefixes,
//     ignoring classes mentioned only inside :not(...) in CSS.
// ---------------------------------------------------------------------------
const definedGlobalClasses = new Set()
for (const cssRel of ACTIVE_CSS_FILES) {
  if (!existsSync(join(ROOT, cssRel))) continue
  for (const c of extractDefinedClasses(read(cssRel))) definedGlobalClasses.add(c)
}
const UTIL_CLASS_PREFIX_RX = /^(?:(?:text|bg|btn|border|badge|rounded|ui|tv-focus)-|hover-fill|(?:font-size|font-scale|gap|p[trblxy]?|m[trblxy]?|[wh]|mw|wm|z|top|right|bottom|left)(?:-(?:sm|md|lg|xl))?--?\d)/
const CLASS_PROP_ATTRS = new Set(['class', 'confirmClass', 'cancelClass', 'actionClass', 'primaryClass'])
const undefinedUtilityClasses = []

for (const { rel, raw, ast } of parsedSvelteCache.values()) {
  const localClasses = new Set(definedGlobalClasses)
  if (ast.css) {
    const cssText = raw.slice(ast.css.content.start, ast.css.content.end)
    for (const c of extractDefinedClasses(cssText)) localClasses.add(c)
  }
  walkAst(ast.html, (node) => {
    if (node.type === 'Attribute' && CLASS_PROP_ATTRS.has(node.name)) {
      const lineNum = raw.slice(0, node.start).split('\n').length
      for (const tok of extractSvelteAttrTokens(node)) {
        if (tok && UTIL_CLASS_PREFIX_RX.test(tok) && !localClasses.has(tok) && !tok.endsWith('-')) {
          undefinedUtilityClasses.push(`${rel}:${lineNum} (${node.name}: .${tok})`)
        }
      }
    } else if (node.type === 'Class') {
      const tok = node.name
      if (UTIL_CLASS_PREFIX_RX.test(tok) && !localClasses.has(tok)) {
        undefinedUtilityClasses.push(`${rel}:${raw.slice(0, node.start).split('\n').length} (class:${tok})`)
      }
    }
  })
}
assert.deepEqual(
  undefinedUtilityClasses,
  [],
  `Undefined utility classes referenced in active Svelte markup (define them in common/base.css or common/styles/primitives.css, or replace with existing tokens):\n  ${undefinedUtilityClasses.join('\n  ')}`
)

// ---------------------------------------------------------------------------
// 12. Guardrail #9: AST interactive-control discipline (ported from lycoris-cafe-v2)
//     Inspects classes attached directly to <button>, [role="button"|"tab"|"option"]
//     to catch bespoke pill-shaped buttons or unguarded desktop :focus-visible ring erasure.
// ---------------------------------------------------------------------------
const PILL_RADIUS_RX = /(?<![0-9.])(?:(?:[2-9]\d|\d{3,})px|(?:1\.[5-9]|[2-9]|\d{2,})(?:\.\d+)?rem)\b|(?:^|\s)(?:50%|100%)(?:\s|;|$)/i
// Explicitly allowlist Design Canvas §1 Rule 3 circular button exceptions (avatars, circular TV remote D-pad keys, hue swatches, drag handles).
const ALLOWED_CIRCULAR_BUTTON_RX = /(?:avatar|rm-dir|rm-ok|rm-key|dpad|swatch|hue-dot|color-dot|grip|handle|dot|circle|indicator)/i
const FOCUS_RING_ERASE_SUBJECT_RX = /(?:^|[\s,+>~])\.ui-btn(?:-[a-z-]+)?(?=$|[\s.:[#>,+~])/

const astButtonPillViolations = []
const astFocusRingEraseViolations = []

for (const { rel, raw, ast } of parsedSvelteCache.values()) {
  if (!ast.css) continue
  const interactiveClasses = new Set()
  walkAst(ast.html, (node) => {
    if (node.type !== 'Element') return
    const roleAttr = (node.attributes || []).find((a) => a.type === 'Attribute' && a.name === 'role')
    const roleVal = roleAttr ? extractSvelteAttrTokens(roleAttr).join(' ') : ''
    const isControl = node.name === 'button' || roleVal === 'button' || roleVal === 'tab' || roleVal === 'option'
    if (!isControl) return
    for (const attr of node.attributes || []) {
      if (attr.type === 'Attribute' && attr.name === 'class') {
        for (const tok of extractSvelteAttrTokens(attr)) if (tok) interactiveClasses.add(tok)
      } else if (attr.type === 'Class' && attr.name) {
        interactiveClasses.add(attr.name)
      }
    }
  })
  if (interactiveClasses.size === 0) continue

  const styleRaw = raw.slice(ast.css.content.start, ast.css.content.end)
  const lineOffset = raw.slice(0, ast.css.content.start).split('\n').length - 1
  for (const r of parseCssRules(styleRaw, lineOffset)) {
    for (const d of r.decls) {
      if (d.prop === 'border-radius' && PILL_RADIUS_RX.test(d.val)) {
        for (const sel of r.selectors) {
          const subj = subjectCompound(stripNotClauses(sel))
          if (/::(?:before|after)/.test(subj)) continue
          const classes = [...subj.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((m) => m[1])
          const isAstBtn = classes.some((c) => interactiveClasses.has(c))
          if (isAstBtn && !ALLOWED_CIRCULAR_BUTTON_RX.test(subj)) {
            astButtonPillViolations.push(`${rel}:${d.line} [${sel}] border-radius: ${d.val}`)
          }
        }
      }
      if (d.prop === 'box-shadow' && /^none$/i.test(d.val.trim())) {
        for (const sel of r.selectors) {
          if (/:focus\b|:disabled\b|:root[^\s>+~]*\.(?:phone|tv|gamepad-nav)\b/.test(sel)) continue
          if (FOCUS_RING_ERASE_SUBJECT_RX.test(subjectCompound(stripNotClauses(sel)))) {
            astFocusRingEraseViolations.push(`${rel}:${d.line} [${sel}] erases .ui-btn :focus-visible ring via box-shadow: none`)
          }
        }
      }
    }
  }
}
assert.deepEqual(
  astButtonPillViolations,
  [],
  `Guardrail #9: bespoke interactive buttons must use var(--base-border-radius, 0.4rem), not pill/circle radius:\n  ${astButtonPillViolations.join('\n  ')}`
)
assert.deepEqual(
  astFocusRingEraseViolations,
  [],
  `Guardrail #9: Svelte styles must not erase desktop .ui-btn :focus-visible ring with unguarded box-shadow: none:\n  ${astFocusRingEraseViolations.join('\n  ')}`
)

console.log(`design-canvas selftest: ok (9 permanent invariant groups / 15 sub-assertions, ${NOTE_HUES.length} note hues, ${DISCOVERY_FILES.length} discovery files, ${blockBProps.size} Block B derived tokens, ${parsedSvelteCache.size} AST-verified Svelte files)`)
