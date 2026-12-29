/**
 * Cross-repo Design System parity check between Shiru (`common/styles/`) and
 * lycoris.cafe v2 (`src/lib/styles/`).
 *
 * Ensures both apps keep one shared surface, ink, hairline, status, AMOLED, toast,
 * overlay, and TV-focus token contract while allowing an explicit brand & platform delta.
 *
 * Run: node --experimental-default-type=module scripts/ui-parity-check.mjs [--lycoris <dir>] [--optional]
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SHIRU_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

function parseArgs (argv) {
  let lycorisDir = process.env.LYCORIS_V2_DIR || null
  let optional = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--optional') optional = true
    else if (a === '--lycoris' && argv[i + 1]) lycorisDir = argv[++i]
  }
  if (!lycorisDir) {
    const candidates = [
      join(homedir(), '.t3', 'projects', 'lycoris-cafe-v2'),
      resolve(SHIRU_ROOT, '..', 'lycoris-cafe-v2')
    ]
    lycorisDir = candidates.find((p) => existsSync(join(p, 'src/lib/styles/tokens.css'))) || null
  }
  return { lycorisDir, optional }
}

function stripComments (css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Parse CSS custom properties scoped by selector and enclosing at-rule. */
function parseCustomProps (css) {
  const clean = stripComments(css)
  const out = []
  const stack = []
  let buf = ''
  let inStr = null

  const emitDecl = (raw) => {
    const idx = raw.indexOf(':')
    if (idx === -1) return
    const prop = raw.slice(0, idx).trim()
    if (!prop.startsWith('--')) return
    const val = raw.slice(idx + 1).trim().replace(/\s+/g, ' ')
    out.push({
      at: stack.filter((s) => s.type === 'at').map((s) => s.header).join(' > '),
      selector: stack.filter((s) => s.type === 'rule').map((s) => s.header).join(' '),
      prop,
      val
    })
  }

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (inStr) {
      buf += ch
      if (ch === inStr && clean[i - 1] !== '\\') inStr = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inStr = ch
      buf += ch
      continue
    }
    if (ch === '{') {
      const header = buf.trim().replace(/\s+/g, ' ')
      stack.push({ type: header.startsWith('@') ? 'at' : 'rule', header })
      buf = ''
    } else if (ch === '}') {
      const trimmed = buf.trim()
      if (trimmed && trimmed.includes(':')) emitDecl(trimmed)
      stack.pop()
      buf = ''
    } else if (ch === ';') {
      const trimmed = buf.trim()
      if (trimmed && trimmed.includes(':') && !trimmed.startsWith('@')) emitDecl(trimmed)
      buf = ''
    } else {
      buf += ch
    }
  }
  return out
}

function collectMap (decls, predicate) {
  const map = new Map()
  for (const d of decls) {
    if (predicate(d)) map.set(d.prop, d.val)
  }
  return map
}

function normVal (val) {
  return String(val)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*,\s*/g, ', ')
    .replace(/0\.(\d+)/g, '.$1')
    .replace(/(\d)px\b/g, '$1px')
    .trim()
}

/** Resolve trivial var(--x) indirections within a scope so equivalent aliases match cleanly. */
function resolveVal (map, prop, depth = 0) {
  if (depth > 8) return normVal(map.get(prop) ?? '')
  const raw = map.get(prop)
  if (raw == null) return null
  let v = raw
  for (let pass = 0; pass < 6; pass++) {
    const next = v.replace(/var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)/g, (m, name, fb) => {
      const target = map.get(name)
      if (target != null) return target
      if (fb != null) return fb.trim()
      return m
    })
    if (next === v) break
    v = next
  }
  // Normalize 0deg / 0 and hex casing and rgba(0, 0, 0, a) vs hsla(0, 0%, 0%, a)
  return normVal(v)
    .replace(/\b(\d+)deg\b/g, '$1')
    .replace(/rgba\(\s*0,\s*0,\s*0,\s*([^)]+)\)/g, 'hsla(0, 0%, 0%, $1)')
}

// 1. Exact value-aligned core tokens (top-level :root Dark theme)
const SHARED_ROOT_EXACT = [
  '--dark-color-base-hue',
  '--dark-color-base-saturation',
  '--dark-color-hsl',
  '--dark-color-light-hsl',
  '--dark-color-very-light-hsl',
  '--dark-color-dim-hsl',
  '--dark-color-very-dim-hsl',
  '--gray-color-light-hsl',
  '--white-color-hue',
  '--white-color-saturation',
  '--black-color-hsl',
  '--surface-canvas',
  '--surface-rail',
  '--surface-card',
  '--surface-control',
  '--surface-hover',
  '--surface-subtle',
  '--surface-subtle-hover',
  '--surface-scrim',
  '--ink-strong',
  '--ink-body',
  '--ink-control',
  '--ink-muted',
  '--ink-placeholder',
  '--ink-on-light',
  '--cta-ink',
  '--nav-inactive-color',
  '--hairline-subtle',
  '--hairline-control',
  '--hairline-focus',
  '--media-radius',
  '--radius-card',
  '--radius-panel',
  '--radius-modal',
  '--overlay-radius',
  '--overlay-shadow',
  '--modal-backdrop-bg',
  '--sheet-backdrop-bg',
  '--sheet-handle-bg',
  '--toast-edge',
  '--toast-shadow-alpha',
  '--danger-ink',
  '--danger-fill-hsl',
  '--danger-fill',
  '--danger-fill-hover',
  '--danger-fill-soft',
  '--danger-fill-soft-hover',
  '--danger-border',
  '--danger-surface-hsl',
  '--danger-surface',
  '--danger-surface-border',
  '--danger-surface-strong',
  '--danger-focus-fill',
  '--current-color',
  '--planning-color',
  '--completed-color',
  '--paused-color',
  '--repeating-color',
  '--dropped-color',
  '--warning-color',
  '--success-ink',
  '--success-fill',
  '--green-color-very-dim',
  '--blue-color-very-dim',
  '--myanimelist-color',
  '--myanimelist-color-light',
  '--anilist-color',
  '--anilist-color-light'
]

// 2. Shared TV focus & safe-area tokens (:root.tv)
const SHARED_TV_EXACT = [
  '--default-html-font-size',
  '--default-html-font-size-1600',
  '--default-html-font-size-1920',
  '--tv-ease',
  '--tv-ease-out',
  '--tv-in',
  '--tv-out',
  '--tv-color-dur',
  '--tv-scale-poster',
  '--tv-scale-full',
  '--tv-scale-cta',
  '--tv-scale-btn',
  '--tv-scale-icon',
  '--tv-surface-focus',
  '--tv-ink-focus',
  '--tv-ink-focus-muted',
  '--tv-ink-focus-faint',
  '--tv-chip-on-focus-bg',
  '--tv-primary-rest-bg',
  '--tv-fill-row',
  '--tv-fill-focus-fallback',
  '--tv-input-focus-bg',
  '--tv-input-focus-placeholder',
  '--tv-dim-text',
  '--tv-lit-text',
  '--tv-z-focus',
  '--tv-safe-x',
  '--tv-safe-y',
  '--tv-row-edge',
  '--tv-shadow-card',
  '--tv-shadow-pill',
  '--tv-shadow-disc'
]

// 3. Shared AMOLED theme tokens (desktop AMOLED)
const SHARED_AMOLED_EXACT = [
  '--white-color-hsl',
  '--dark-color-light-hsl',
  '--dark-color-very-light-hsl',
  '--gray-color-light-hsl',
  '--dm-dropdown-menu-bg-color',
  '--tip-border',
  '--skeleton-swipe-background',
  '--toast-edge',
  '--toast-shadow-alpha'
]

// 4. Intentional brand & platform deltas (must exist in BOTH repos so contract stays intact)
const INTENTIONAL_DELTAS = [
  { prop: '--cta-bg', reason: 'Shiru uses solid white CTAs; lycoris uses brand coral' },
  { prop: '--cta-bg-hover', reason: 'Shiru dims white CTAs; lycoris hovers to sky blue' },
  { prop: '--accent-color', reason: 'Shiru #e5204c vs lycoris #ee8585' },
  { prop: '--tertiary-color', reason: 'Shiru blue hsl(217,77%,54%) vs lycoris sky #8ec3f4' },
  { prop: '--touch-target', reason: 'Shiru fixed 44px vs lycoris scale-aware max(44px*min(1,scale), 4.4rem)' }
]

const { lycorisDir, optional } = parseArgs(process.argv.slice(2))
if (!lycorisDir || !existsSync(join(lycorisDir, 'src/lib/styles/tokens.css'))) {
  if (optional) {
    console.log('ui-parity-check: skipped (lycoris-cafe-v2 checkout not found)')
    process.exit(0)
  }
  console.error('ui-parity-check: could not locate lycoris-cafe-v2 (pass --lycoris <dir> or set LYCORIS_V2_DIR)')
  process.exit(1)
}

const shiruTokens = parseCustomProps(readFileSync(join(SHIRU_ROOT, 'common/styles/tokens.css'), 'utf8'))
const shiruThemes = parseCustomProps(readFileSync(join(SHIRU_ROOT, 'common/styles/themes.css'), 'utf8'))
const lycTokens = parseCustomProps(readFileSync(join(lycorisDir, 'src/lib/styles/tokens.css'), 'utf8'))
const lycThemes = parseCustomProps(readFileSync(join(lycorisDir, 'src/lib/styles/themes.css'), 'utf8'))

const isTopRoot = (d) => d.at === '' && d.selector.split(',').map((s) => s.trim()).includes(':root')
const isTvRoot = (d) => d.at === '' && d.selector.split(',').map((s) => s.trim()).includes(':root.tv')

const shiruRootMap = collectMap(shiruTokens, isTopRoot)
const lycRootMap = collectMap(lycTokens, isTopRoot)
// Include --base-border-width fallback for Shiru's --overlay-border / --tip-border resolution
if (!shiruRootMap.has('--base-border-width')) shiruRootMap.set('--base-border-width', '1px')
if (!shiruRootMap.has('--dropdown-menu-border-width')) shiruRootMap.set('--dropdown-menu-border-width', '1px')

const shiruTvMap = new Map([...shiruRootMap, ...collectMap(shiruThemes, (d) => d.at === '' && d.selector.split(',').map((s) => s.trim()).some((s) => s === ':root.tv'))])
const lycTvMap = new Map([...lycRootMap, ...collectMap(lycTokens, isTvRoot)])

const shiruAmoledMap = new Map([
  ...shiruRootMap,
  ...collectMap(shiruThemes, (d) => d.at === '' && d.selector.includes("data-theme='default-amoled'") && !d.selector.includes('.phone') && !d.selector.includes('.tv'))
])
const lycAmoledMap = new Map([
  ...lycRootMap,
  ...collectMap(lycThemes, (d) => d.at === '' && d.selector.includes("data-theme='amoled'") && !d.selector.includes('.tv'))
])

const drifts = []

function compareSet (label, props, sMap, lMap) {
  for (const prop of props) {
    const sv = resolveVal(sMap, prop)
    const lv = resolveVal(lMap, prop)
    if (sv === null) drifts.push(`[${label}] ${prop}: missing in Shiru`)
    else if (lv === null) drifts.push(`[${label}] ${prop}: missing in lycoris-cafe-v2`)
    else if (sv !== lv) drifts.push(`[${label}] ${prop}: Shiru="${sv}" != lycoris="${lv}"`)
  }
}

compareSet('root', SHARED_ROOT_EXACT, shiruRootMap, lycRootMap)
compareSet('tv', SHARED_TV_EXACT, shiruTvMap, lycTvMap)
compareSet('amoled', SHARED_AMOLED_EXACT, shiruAmoledMap, lycAmoledMap)

for (const { prop } of INTENTIONAL_DELTAS) {
  if (!shiruRootMap.has(prop)) drifts.push(`[delta-contract] ${prop}: missing in Shiru`)
  if (!lycRootMap.has(prop)) drifts.push(`[delta-contract] ${prop}: missing in lycoris-cafe-v2`)
}

assert.deepEqual(
  drifts,
  [],
  `UI token parity drift detected between Shiru and lycoris-cafe-v2:\n  ${drifts.join('\n  ')}`
)

console.log(
  `ui-parity-check: ok (${SHARED_ROOT_EXACT.length} root, ${SHARED_TV_EXACT.length} TV, ${SHARED_AMOLED_EXACT.length} AMOLED shared tokens aligned; ${INTENTIONAL_DELTAS.length} intentional brand/platform deltas verified)`
)
