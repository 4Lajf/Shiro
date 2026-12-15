/**
 * Keeps Shiru's Shared Design Canvas (`docs/design-canvas.md`), live UI Kit scene
 * (`DesignCanvasScene.svelte`), model discovery entrypoints, and token guardrails in sync.
 *
 * Run: node --experimental-default-type=module scripts/design-canvas-selftest.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NOTE_HUES } from '../common/modules/animeNotesCore.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

// 1. Canonical spec exists and names every live NOTE_HUES entry and core surface/accent token.
const canvas = read('docs/design-canvas.md')
for (const hue of NOTE_HUES) {
  assert.ok(canvas.includes(`\`${hue.name}\``), `docs/design-canvas.md missing NOTE_HUES name "${hue.name}"`)
  assert.ok(canvas.toLowerCase().includes(hue.hex.toLowerCase()), `docs/design-canvas.md missing NOTE_HUES hex "${hue.hex}"`)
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
  assert.ok(canvas.includes(token), `docs/design-canvas.md missing token "${token}"`)
}

// 2. Every cross-provider agent/repo discovery entrypoint points models to docs/design-canvas.md.
const DISCOVERY_FILES = [
  'CLAUDE.md',
  'AGENTS.md',
  '.github/copilot-instructions.md',
  'docs/foundation/README.md',
  'docs/README.md',
  'docs/foundation/handbook/claude-home/CLAUDE.md'
]
for (const rel of DISCOVERY_FILES) {
  assert.ok(existsSync(join(ROOT, rel)), `Missing discovery file: ${rel}`)
  const text = read(rel)
  assert.ok(
    text.includes('design-canvas.md'),
    `${rel} must reference docs/design-canvas.md so future models know the shared design canvas exists`
  )
}

// 3. Live UI Kit Design Canvas scene exists, imports real NOTE_HUES, and is wired into scenes.js + ShowcasePage.svelte.
const scenePath = 'common/routes/showcase/scenes/DesignCanvasScene.svelte'
assert.ok(existsSync(join(ROOT, scenePath)), `Missing UI Kit scene: ${scenePath}`)
const sceneSrc = read(scenePath)
assert.match(sceneSrc, /from ['"]@\/modules\/animeNotesCore\.js['"]/, 'DesignCanvasScene must import live NOTE_HUES')
assert.match(read('common/routes/showcase/scenes.js'), /\{ id: 'design-canvas', label: 'Design canvas', component: DesignCanvasScene \}/)
assert.match(read('common/routes/showcase/ShowcasePage.svelte'), /'design-canvas'/)

// 4. Guardrail: disallow Quartermoon default-blue, unthemed badge, and pill-button classes outside SettingsPage (and intentional shared helpers).
const ALLOWED_PRIMARY_FILES = new Set([
  'common/components/inputs/ConfirmButton.svelte',
  'common/components/localList/LocalListCard.svelte'
])
const PRIMARY_CLASS_RX = /(?:^|[\s'":])(btn-primary|badge-primary|badge-secondary|badge-success|badge-warning|badge-pill|bg-primary(?:-dim)?|bg-secondary|text-primary|border-primary|border-secondary|rounded-pill|text-white-50|text-white-80)(?:[\s'"=}]|$)/
const PRIMARY_VAR_RX = /--primary-color(?:-light|-dim|-very-dim|-hsl)?\b/

/** @param {string} dir @param {string[]} out */
function walkSvelte (dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkSvelte(full, out)
    else if (entry.name.endsWith('.svelte')) out.push(full)
  }
  return out
}

const violations = []
for (const file of walkSvelte(join(ROOT, 'common'))) {
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  if (ALLOWED_PRIMARY_FILES.has(rel)) continue
  const inSettings = rel.startsWith('common/routes/settings/') || rel.startsWith('common/routes/seasonal/settings/')
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(PRIMARY_CLASS_RX)
    if (m) {
      // SettingsPage overrides .btn.btn-primary to quiet dark fill, but NEVER .badge-* / .bg-primary* / .text-primary / .border-primary / .rounded-pill.
      if (!(inSettings && m[1] === 'btn-primary')) {
        violations.push(`${rel}:${i + 1} (${m[1]})`)
      }
    }
    const vm = lines[i].match(PRIMARY_VAR_RX)
    if (vm) {
      violations.push(`${rel}:${i + 1} (${vm[0]})`)
    }
  }
}
assert.deepEqual(
  violations,
  [],
  `Default Quartermoon blue / unthemed badge / pill classes or vars found (read docs/design-canvas.md):\n  ${violations.join('\n  ')}`
)

// 5. Root Quartermoon token overrides in common/shiru.css prevent default blue and button hairlines globally.
const shiruCss = read('common/shiru.css')
assert.match(shiruCss, /--dm-button-border-color:\s*transparent;/, 'common/shiru.css must keep --dm-button-border-color: transparent')
assert.match(shiruCss, /--dm-badge-border-color:\s*transparent;/, 'common/shiru.css must keep --dm-badge-border-color: transparent')
assert.match(shiruCss, /\.text-danger\s*\{\s*color:\s*var\(--danger-ink\)\s*!important;\s*\}/, 'common/shiru.css must keep high-contrast .text-danger override for Dark + AMOLED')
assert.match(shiruCss, /\.text-success\s*\{\s*color:\s*var\(--completed-color\)\s*!important;\s*\}/, 'common/shiru.css must keep high-contrast .text-success override for Dark + AMOLED')
assert.match(shiruCss, /\.text-warning\s*\{\s*color:\s*var\(--warning-color\)\s*!important;\s*\}/, 'common/shiru.css must define .text-warning for Dark + AMOLED')
assert.match(shiruCss, /--dm-button-danger-bg-color:\s*var\(--danger-fill\);/, 'common/shiru.css must route .btn-danger to --danger-fill for Dark + AMOLED')
assert.match(shiruCss, /--dm-button-danger-bg-color-hover:\s*var\(--danger-fill-hover\);/, 'common/shiru.css must route .btn-danger:hover to --danger-fill-hover for Dark + AMOLED')
assert.match(shiruCss, /--dm-button-link-text-color:\s*hsla\(/, 'common/shiru.css must override Quartermoon blue --dm-button-link-text-color')
assert.match(shiruCss, /--dm-checkbox-bg-color-checked:\s*var\(--tertiary-color\);/, 'common/shiru.css must override Quartermoon blue --dm-checkbox-bg-color-checked')
assert.match(shiruCss, /--dm-checkbox-box-shadow-checked-focus:\s*none;/, 'common/shiru.css must disable Quartermoon checkbox click ring')

// 6. All note chip / badge surfaces share the canonical slate fallback from NOTE_HUES and stay borderless.
const slateHex = NOTE_HUES.find((h) => h.name === 'slate')?.hex?.toLowerCase()
assert.ok(slateHex, 'NOTE_HUES must include slate fallback hue')
const NOTE_UI_FILES = [
  'common/components/AnimeNoteBadge.svelte',
  'common/components/AnimeNoteModal.svelte',
  'common/components/NoteFilterChips.svelte',
  'common/routes/seasonal/components/WatchPlanModal.svelte'
]
for (const rel of NOTE_UI_FILES) {
  const src = read(rel).toLowerCase()
  assert.ok(src.includes(`--note-hue: ${slateHex}`), `${rel} must use canonical NOTE_HUES slate fallback (${slateHex})`)
}

// 7. General breakpoint guardrail: :root.phone rules must never downgrade primary CTAs to muted gray (--gray-color-light).
const phonePrimaryDowngrades = []
const PHONE_RULE_RX = /:root\.phone[^{]*\{[^}]*\}/g
for (const file of walkSvelte(join(ROOT, 'common'))) {
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  const src = readFileSync(file, 'utf8')
  for (const m of src.matchAll(PHONE_RULE_RX)) {
    const rule = m[0]
    const brace = rule.indexOf('{')
    const sel = rule.slice(0, brace)
    const body = rule.slice(brace)
    const strippedSel = sel.replace(/:not\([^)]*\)/g, '')
    if (/(?:^|[\s.>_-])primary\b/i.test(strippedSel) && !/:(active|hover|focus)/.test(strippedSel)) {
      if (/background(?:-color)?\s*:\s*var\(--gray-color-light\)/i.test(body)) {
        phonePrimaryDowngrades.push(rel)
      }
    }
  }
}
assert.deepEqual(
  phonePrimaryDowngrades,
  [],
  `Phone overrides must keep primary CTAs solid white (not var(--gray-color-light)):\n  ${phonePrimaryDowngrades.join('\n  ')}`
)

// 8. Global copy guardrail (R532): zero em dashes (— / &mdash;) in user-facing UI code across common/ and Electron main copy.
/** @param {string} dir @param {string[]} out */
function walkAppSource (dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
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
    // Ignore inline comments, debug() logs, and regex character classes normalizing external filenames (e.g. [-–—]).
    const codeOnly = raw.replace(/(?<!:)\/\/.*$/, '').replace(/<!--.*?-->/g, '')
    if (!/[\u2014]|&mdash;/i.test(codeOnly)) continue
    if (/^\s*debug\s*\(/.test(codeOnly)) continue
    if (/\[[^\]]*\u2014[^\]]*\]/.test(codeOnly)) continue
    emDashViolations.push(`${rel}:${i + 1}: ${trimmed.slice(0, 120)}`)
  }
}
assert.deepEqual(
  emDashViolations,
  [],
  `Em dashes (— / &mdash;) are forbidden in user-facing app copy (R532 / docs/design-canvas.md):\n  ${emDashViolations.join('\n  ')}`
)

// 9. Repo-wide AMOLED & WebView 80-110 CSS invariants (component-agnostic, prevents recurring UI audits).
const baseCss = read('common/base.css')
assert.match(baseCss, /^button\s*\{\s*color:\s*inherit;\s*\}/m, 'common/base.css must reset button { color: inherit; } so plain buttons inherit AMOLED softened white ink instead of UA ButtonText')
assert.match(shiruCss, /--danger-fill-hsl:\s*\d+,\s*\d+%,\s*\d+%;/, 'common/shiru.css must define --danger-fill-hsl')
assert.match(shiruCss, /--danger-fill:\s*hsl\(var\(--danger-fill-hsl\)\);/, 'common/shiru.css must define --danger-fill')

const cssInvariantViolations = []
const NAMED_COLOR_RX = /\b(?:color|background(?:-color)?|border(?:-(?:top|right|bottom|left))?-color|fill|stroke)\s*:\s*[^;]*(?<![-\w])(white|black|gray|grey|lightgray|lightgrey|darkgray|darkgrey|silver|red|green|blue|yellow|orange|pink|purple)(?![-\w])/i
const HEX_RX = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g
const RGB_RX = /\brgba?\s*\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)/gi
const ALLOWED_STYLE_HEX = new Set(['000', '000000', 'fff', 'ffffff', 'f4f6fb', '0e1015', 'e53953', slateHex.slice(1)])

function isNeutralDarkOrGreyRgb (r, g, b) {
  if (r === 14 && g === 16 && b === 21) return false // --tv-ink-focus (#0e1015) on solid-white TV focus surfaces
  const spread = Math.max(r, g, b) - Math.min(r, g, b)
  const lum = (r + g + b) / 3
  return spread <= 22 && lum >= 8 && lum <= 235
}

function isNeutralDarkOrGreyHex (hex) {
  const h = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return isNeutralDarkOrGreyRgb(r, g, b)
}

const UNUSED_UPSTREAM_SVELTE = new Set([
  'common/modals/torrent/components/TorrentResults.svelte',
  'common/modals/TrailerModal.svelte',
  'common/modals/notification/components/NotificationCard.svelte',
  'common/modals/notification/components/NotificationCardSk.svelte',
  'common/components/skeletons/NotificationCardSk.svelte',
  'common/routes/torrentManager/components/TorrentCard.svelte'
])

const STYLE_AUDIT_FILES = [
  ...walkSvelte(join(ROOT, 'common')),
  join(ROOT, 'common/shiru.css'),
  join(ROOT, 'common/css.css')
]
for (const file of STYLE_AUDIT_FILES) {
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  if (UNUSED_UPSTREAM_SVELTE.has(rel)) continue
  const raw = readFileSync(file, 'utf8')
  const lines = raw.split(/\r?\n/)
  let styleStart = 0
  let styleEnd = lines.length
  if (rel.endsWith('.svelte')) {
    const sIdx = lines.findIndex((l) => /<style\b/.test(l))
    if (sIdx >= 0) {
      styleStart = sIdx + 1
      const eIdx = lines.findIndex((l, idx) => idx > sIdx && /<\/style>/.test(l))
      styleEnd = eIdx >= 0 ? eIdx : lines.length
    } else {
      styleStart = lines.length
    }
    // Check accidental solid-white .btn-secondary on Cancel/Close/Dismiss/Back/Skip buttons outside SettingsPage.
    if (!rel.startsWith('common/routes/settings/') && !rel.startsWith('common/routes/seasonal/settings/')) {
      for (const m of raw.matchAll(/<button\b[^>]*\bclass=['"][^'"]*(?<![-\w])btn-secondary(?![-\w])[^'"]*['"][^>]*>([\s\S]*?)<\/button>/gi)) {
        const inner = m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        if (/^(cancel|close|dismiss|back|skip|no)$/i.test(inner)) {
          const lineNum = raw.slice(0, m.index).split(/\r?\n/).length
          cssInvariantViolations.push(`${rel}:${lineNum} (btn-secondary used on "${inner}" outside SettingsPage)`)
        }
      }
    }
    // Check accidental 1px hover border utility `.bd-highlight` on interactive button markup, and low-contrast AMOLED `color: var(--danger-color)`.
    for (let i = 0; i < lines.length; i++) {
      if (i < styleStart && /<(?:button|TorrentButton)\b[^>]*\bbd-highlight\b/.test(lines[i])) {
        cssInvariantViolations.push(`${rel}:${i + 1} (.bd-highlight draws a 1px hover border on a button)`)
      }
      if (/(?<![-\w])color\s*:\s*var\(--danger-color\)/.test(lines[i])) {
        cssInvariantViolations.push(`${rel}:${i + 1} (color: var(--danger-color) drops to 2.5:1 on AMOLED; use var(--danger-ink))`)
      }
    }
    // Check backdrop-filter blur has a :root.tv disable in the same component.
    if (styleStart < styleEnd) {
      const styleBlock = lines.slice(styleStart, styleEnd).join('\n')
      if (/backdrop-filter\s*:\s*(?!none)/i.test(styleBlock) && !/:root\.tv[\s\S]*backdrop-filter\s*:\s*none/i.test(styleBlock)) {
        cssInvariantViolations.push(`${rel}:${styleStart + 1} (backdrop-filter without :root.tv backdrop-filter: none guard)`)
      }
    }
  }

  let inComment = false
  let supportsDepth = 0
  let supportsDvhDepth = 0
  for (let i = styleStart; i < styleEnd; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (trimmed.startsWith('/*')) inComment = true
    const isComment = inComment || trimmed.startsWith('*')
    if (trimmed.includes('*/')) inComment = false
    if (isComment) continue

    const code = line.replace(/\/\*.*?\*\//g, '')
    if (/@supports\b[^{]*color-mix/.test(code)) {
      supportsDepth += (code.match(/\{/g) || []).length || 1
      continue
    }
    if (supportsDepth > 0) {
      supportsDepth += (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length
      if (supportsDepth < 0) supportsDepth = 0
    }
    if (/@supports\b[^{]*[dsl]vh/.test(code)) {
      supportsDvhDepth += (code.match(/\{/g) || []).length || 1
      continue
    }
    if (supportsDvhDepth > 0) {
      supportsDvhDepth += (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length
      if (supportsDvhDepth < 0) supportsDvhDepth = 0
    }

    // WebView 80-106 compat: no :not(a, b), no inset shorthand, no standalone translate:/rotate:, no :focus-visible in :root.tv selector lists.
    if (rel !== 'common/css.css' && /:not\([^)]*,[^)]*\)/.test(code)) cssInvariantViolations.push(`${rel}:${i + 1} (Level-4 :not(a, b) unsupported in Android WebView 80-87)`)
    if (/(?:^|[\s{;])inset\s*:/.test(code)) cssInvariantViolations.push(`${rel}:${i + 1} (inset shorthand unsupported in Android WebView 80-86)`)
    if (/^\s*(?:translate|rotate)\s*:/.test(code)) cssInvariantViolations.push(`${rel}:${i + 1} (standalone translate:/rotate: unsupported in Android WebView < 104; use transform:)`)
    if (/:root\.tv[^\n{]*:focus-visible/.test(code)) cssInvariantViolations.push(`${rel}:${i + 1} (:focus-visible inside :root.tv rule)`)
    if (/var\(--danger-color-light(?:-hsl)?\b/.test(code)) cssInvariantViolations.push(`${rel}:${i + 1} (--danger-color-light has low contrast in Dark and neon red in AMOLED; use #e53953 on TV focus or --danger-fill/--danger-ink)`)

    // WebView 80-107 compat: dvh/svh/lvh must be inside @supports or preceded by a vh fallback for the same property.
    if (/\b\d+(?:\.\d+)?[dsl]vh\b/.test(code) && supportsDvhDepth === 0) {
      const prop = (code.match(/(?:^|[\s{;])([a-z0-9-]+)\s*:[^;]*[dsl]vh/) || [])[1]
      const prev1 = (lines[i - 1] || '').trim()
      const prev2 = (lines[i - 2] || '').trim()
      const hasPrevVh = prop && ((prev1.startsWith(`${prop}:`) && /\dvh\b/.test(prev1)) || (prev2.startsWith(`${prop}:`) && /\dvh\b/.test(prev2)))
      if (!hasPrevVh) {
        cssInvariantViolations.push(`${rel}:${i + 1} (${prop || 'property'} uses dvh/svh/lvh without WebView < 108 vh fallback)`)
      }
    }

    // WebView < 111 compat: every color-mix() must be inside @supports or preceded by a fallback for the same property.
    if (/color-mix\s*\(/.test(code) && supportsDepth === 0) {
      const prop = (code.match(/(?:^|[\s{;])([a-z-]+)\s*:[^;]*color-mix\s*\(/) || [])[1]
      const sameLineFallback = prop && new RegExp(`\\b${prop}\\s*:[^;]*;[^;]*\\b${prop}\\s*:[^;]*color-mix\\s*\\(`).test(code)
      const prev1 = (lines[i - 1] || '').trim()
      const prev2 = (lines[i - 2] || '').trim()
      const hasPrevFallback = prop && (prev1.startsWith(`${prop}:`) || prev2.startsWith(`${prop}:`))
      if (!sameLineFallback && !hasPrevFallback) {
        cssInvariantViolations.push(`${rel}:${i + 1} (color-mix without WebView < 111 fallback for ${prop || 'property'})`)
      }
    }

    // Named CSS color keywords in styles (use theme tokens; skip upstream css.css :root / legacy utility rules).
    if (rel !== 'common/css.css' && !/@supports\b/.test(code) && NAMED_COLOR_RX.test(code)) {
      cssInvariantViolations.push(`${rel}:${i + 1} (hardcoded named CSS color: ${trimmed.slice(0, 80)})`)
    }

    // Hardcoded neutral dark/grey surface or ink hexes/rgb(a) in .svelte styles and shiru.css break AMOLED.
    if ((rel.endsWith('.svelte') || rel === 'common/shiru.css') && !/linear-gradient\(/.test(code)) {
      for (const hm of code.matchAll(HEX_RX)) {
        const hex = hm[1].toLowerCase()
        if (ALLOWED_STYLE_HEX.has(hex)) continue
        if (isNeutralDarkOrGreyHex(hex)) {
          cssInvariantViolations.push(`${rel}:${i + 1} (hardcoded dark/grey hex #${hex} breaks AMOLED; use theme token)`)
        }
      }
      for (const rm of code.matchAll(RGB_RX)) {
        const r = Number(rm[1])
        const g = Number(rm[2])
        const b = Number(rm[3])
        if (isNeutralDarkOrGreyRgb(r, g, b)) {
          cssInvariantViolations.push(`${rel}:${i + 1} (hardcoded dark/grey ${rm[0]} breaks AMOLED; use theme token)`)
        }
      }
    }
  }
}
assert.deepEqual(
  cssInvariantViolations,
  [],
  `AMOLED / WebView / Design Canvas CSS invariant violations:\n  ${cssInvariantViolations.join('\n  ')}`
)

// 10. Mechanical utility-class cross-reference: every text-*/bg-*/btn-*/border-*/badge-*/rounded-* class used in active Svelte markup must be defined in global CSS or the component's own <style>.
const definedGlobalClasses = new Set()
for (const cssRel of ['common/base.css', 'common/css.css', 'common/shiru.css', 'common/themes.css', 'common/typography.css']) {
  if (!existsSync(join(ROOT, cssRel))) continue
  const cleanedCss = read(cssRel).replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of cleanedCss.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) definedGlobalClasses.add(m[1])
}
const UTIL_CLASS_PREFIX_RX = /^(?:text|bg|btn|border|badge|rounded)-/
const undefinedUtilityClasses = []
for (const file of walkSvelte(join(ROOT, 'common'))) {
  const rel = relative(ROOT, file).replace(/\\/g, '/')
  if (UNUSED_UPSTREAM_SVELTE.has(rel)) continue
  const raw = readFileSync(file, 'utf8')
  const sm = raw.match(/<style\b[^>]*>([\s\S]*?)<\/style>/i)
  const localClasses = new Set(definedGlobalClasses)
  if (sm) {
    for (const m of sm[1].replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
      localClasses.add(m[1])
    }
  }
  const markupLines = (sm ? raw.slice(0, sm.index) : raw).split(/\r?\n/)
  for (let i = 0; i < markupLines.length; i++) {
    const line = markupLines[i]
    for (const m of line.matchAll(/\bclass\s*=\s*['"]([^'"]+)['"]/g)) {
      for (const tok of m[1].replace(/\{[^}]*\}/g, ' ').split(/\s+/)) {
        if (tok && UTIL_CLASS_PREFIX_RX.test(tok) && !localClasses.has(tok)) {
          undefinedUtilityClasses.push(`${rel}:${i + 1} (.${tok})`)
        }
      }
    }
    for (const m of line.matchAll(/\bclass:([a-zA-Z0-9_-]+)/g)) {
      const tok = m[1]
      if (UTIL_CLASS_PREFIX_RX.test(tok) && !localClasses.has(tok)) {
        undefinedUtilityClasses.push(`${rel}:${i + 1} (class:${tok})`)
      }
    }
  }
}
assert.deepEqual(
  undefinedUtilityClasses,
  [],
  `Undefined utility classes referenced in active Svelte markup (define them in common/base.css or common/shiru.css, or replace with existing tokens):\n  ${undefinedUtilityClasses.join('\n  ')}`
)

console.log(`design-canvas selftest: ok (${NOTE_HUES.length} note hues, ${DISCOVERY_FILES.length} discovery files, ${NOTE_UI_FILES.length} note surfaces, zero stray primary-blue/badge/pill/phone-cta-downgrade/AMOLED-hex/WebView-compat/undefined-utility violations, zero UI em dashes)`)
