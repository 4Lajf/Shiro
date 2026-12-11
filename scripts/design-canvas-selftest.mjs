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
const PRIMARY_CLASS_RX = /(?:^|[\s'"])(btn-primary|badge-primary|badge-success|badge-warning|bg-primary(?:-dim)?|text-primary|border-primary|rounded-pill)(?:[\s'"]|$)/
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
  'common/components/Scoring.svelte',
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

console.log(`design-canvas selftest: ok (${NOTE_HUES.length} note hues, ${DISCOVERY_FILES.length} discovery files, ${NOTE_UI_FILES.length} note surfaces, zero stray primary-blue/badge/pill/phone-cta-downgrade tokens, zero UI em dashes)`)
