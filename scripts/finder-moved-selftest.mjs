/**
 * The finder stays out of the app (port audit 6 G6; owner 2026-11-03 "Finder only in the API: the whole finder moves to the API and is
 * deleted from Shiru"; 2026-11-03 "No backwards compatibility"). scripts/finder-moved.json lists the finder, judge and ranking modules
 * deleted from Shiru and the functions that were their entry points. Over every source file in common/, electron/src, client/ and
 * web/src (node_modules and build output aside) this fails when:
 *   file      a listed module exists again;
 *   import    a file imports, re-exports, requires or loads a listed module (its specifier resolves to a listed path, or names a
 *             listed module by file name);
 *   name      a listed function name appears in code (comments and string literals aside, so a test may say what must not come back).
 * Fault checks first: a planted file, import and call must each be reported, or this test cannot fail.
 *
 *   node --experimental-default-type=module scripts/finder-moved-selftest.mjs
 * Exit 0 = clean, 1 = a finding.
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, dirname, resolve, relative, basename, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const LIST = JSON.parse(readFileSync(join(here, 'finder-moved.json'), 'utf8'))
const DIRS = ['common', 'electron/src', 'client', 'web/src']
const SKIP = /(?:^|\/)(?:node_modules|build|dist|public|android)(?:\/|$)/
const rel = (p) => relative(root, p).split(sep).join('/')
const FILES = new Set(LIST.files)
const NAMES = new Set(LIST.files.map((f) => basename(f)))
const ALIASES = [['@client/', 'client/'], ['@/', 'common/']]

/** The source files to check. */
function sources () {
  const out = []
  const walk = (dir) => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (SKIP.test(rel(p))) continue
      if (e.isDirectory()) walk(p)
      else if (/\.(m?js|cjs|svelte)$/.test(e.name)) out.push(rel(p))
    }
  }
  for (const d of DIRS) walk(join(root, d))
  return out
}

/** Code without comments, and with string and template literals emptied. @param {string} text */
function codeOnly (text) {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]
    const n = text[i + 1]
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue }
    if (c === '/' && n === '*') { const end = text.indexOf('*/', i + 2); i = end < 0 ? text.length : end + 2; continue }
    if (c === '<' && text.startsWith('<!--', i)) { const end = text.indexOf('-->', i + 4); i = end < 0 ? text.length : end + 3; continue }
    // A regex literal (a `/` where an expression starts): skipped whole, so a quote inside it opens no string.
    if (c === '/' && /(?:^|[(,=:[!&|?{};]|\breturn|\btypeof)\s*$/.test(out.slice(-12))) {
      let inClass = false
      i++
      while (i < text.length && text[i] !== '\n' && (inClass || text[i] !== '/')) {
        if (text[i] === '\\') i++
        else if (text[i] === '[') inClass = true
        else if (text[i] === ']') inClass = false
        i++
      }
      i++
      out += '/./'
      continue
    }
    if (c === '\'' || c === '"' || c === '`') {
      const q = c
      i++
      while (i < text.length && text[i] !== q) { if (text[i] === '\\') i++; i++ }
      i++
      out += q + q
      continue
    }
    out += c
    i++
  }
  return out
}

/** The module specifiers a file loads. @param {string} text */
function specifiers (text) {
  const re = /(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"`]([^'"`]+)['"`]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)|new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g
  const out = []
  let m
  while ((m = re.exec(text))) out.push(m[1] || m[2] || m[3] || m[4])
  return out
}

/** The repository path a specifier names, or null for a package. @param {string} from @param {string} spec */
function target (from, spec) {
  let base = null
  if (spec.startsWith('.')) base = rel(resolve(root, dirname(from), spec))
  else for (const [a, t] of ALIASES) if (spec.startsWith(a)) { base = t + spec.slice(a.length); break }
  if (!base) return null
  return base.split('?')[0].replace(/\.(js|mjs)$/, '') + '.js'
}

/**
 * Every finding over a set of files.
 * @param {Array<{ path: string, text: string }>} files @param {(p: string) => boolean} exists
 */
function findings (files, exists = (p) => existsSync(join(root, p))) {
  const out = []
  for (const f of LIST.files) if (exists(f)) out.push(`file: ${f} exists again`)
  const names = new RegExp(`\\b(?:${LIST.functions.join('|')})\\b`)
  for (const { path, text } of files) {
    for (const spec of specifiers(text)) {
      const t = target(path, spec)
      if ((t && FILES.has(t)) || (spec.includes('/') && NAMES.has(basename(spec.split('?')[0])) && /seasonal\/grab\/|client\/lib\/|main\/seasonal\/|anime\/(?:seadex|releaseLanguage)/.test(t || spec))) {
        out.push(`import: ${path} loads ${spec}`)
      }
    }
    const hit = names.exec(codeOnly(text))
    if (hit) out.push(`name: ${path} names ${hit[0]}`)
  }
  return out
}

let failed = false
const fail = (msg) => { failed = true; console.log(`FAIL ${msg}`) }

// Fault checks.
{
  const planted = findings([
    { path: 'common/modules/seasonal/grab/client.js', text: "import { pickAcceptableRelease } from './pick.js'" },
    { path: 'common/modals/torrent/components/X.svelte', text: "<script>const m = await import('@/modules/seasonal/grab/modalList.js')</script>" },
    { path: 'web/src/pipeline.js', text: 'const list = sortModalResults(rows) // planted call' },
    { path: 'common/modules/ok.js', text: "// pickAcceptableRelease is the server's now\nconst s = 'searchNyaa('" }
  ], (p) => p === 'common/modules/seasonal/grab/variety.js')
  const want = ['file: common/modules/seasonal/grab/variety.js', 'import: common/modules/seasonal/grab/client.js loads ./pick.js',
    'name: common/modules/seasonal/grab/client.js names pickAcceptableRelease', 'import: common/modals/torrent/components/X.svelte loads @/modules/seasonal/grab/modalList.js',
    'name: web/src/pipeline.js names sortModalResults']
  for (const w of want) if (!planted.some((f) => f.startsWith(w))) fail(`fault check: missed "${w}"`)
  if (planted.some((f) => f.includes('common/modules/ok.js'))) fail('fault check: a comment or a string was read as code')
  if (!failed) console.log(`fault checks: ${planted.length} planted findings reported, a comment and a string not`)
}

const files = sources().map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }))
if (files.length < 200) fail(`only ${files.length} source files read: the walk is broken`)
for (const f of findings(files)) fail(f)
console.log(failed ? 'finder-moved: FAIL' : `finder-moved: ok (${files.length} files in ${DIRS.join(', ')}; ${LIST.files.length} modules and ${LIST.functions.length} function names stay out)`)
process.exit(failed ? 1 : 0)
