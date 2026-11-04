/**
 * The web search holds no ranking, identity or view logic of its own (owner 2026-11-02: "no drift - used from the same codebase";
 * "the end goal is to have shared code that the shiru app can use and the website can use"). web/ is the page shell.
 *
 * It builds the web page (web/webpack.config.cjs) into a scratch folder and reads webpack's module list, then checks, against the
 * shared modules (SHARED: common/modules/seasonal/grab, the modal's components, the AniList fields, the release-name cleaner):
 *   graph     the modules the page lists an episode with (REQUIRED) are bundled from common itself;
 *   finder    no finder, judge or ranking module (scripts/finder-moved.json, port audit 6 G5) is bundled;
 *   hash      no bundled file outside common has the content of a shared module (whitespace ignored);
 *   name      no bundled file outside common is named like a shared module (web/src/rankedModal.js);
 *   names     no web/src file declares a function or constant named like a shared export;
 *   lines     no web/src file holds a run of LINE_RUN consecutive code lines of a shared module;
 *   shell     web/src holds only the page shell (SHELL);
 *   order     no web/src file sorts, reverses or compares ladder sections: the list's order and labels are common's.
 * Fault checks first: each check is shown a planted case and must report it, or this test cannot fail.
 *
 *   node scripts/web-search-drift-selftest.mjs                 (builds; about two minutes)
 *   node scripts/web-search-drift-selftest.mjs --stats <file>  (reads a stats file from `webpack --json`)
 * Exit 0 = clean, 1 = a finding or a broken run.
 */
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname, resolve, basename, relative, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const COMMON = join(root, 'common')
const GRAB = join(COMMON, 'modules', 'seasonal', 'grab')
const WEB_SRC = join(root, 'web', 'src')
const LINE_RUN = 6

/** The shared code the web must not copy: whole folders, and single files. */
const SHIRU_SOURCE = join(COMMON, 'modules', 'extensions', 'shiruSource.js')
const SHARED = [GRAB, join(COMMON, 'modals', 'torrent', 'components'), join(COMMON, 'modules', 'providers', 'anilist', 'mediaQuery.js'),
  join(COMMON, 'modules', 'anime', 'cleanFileName.js'), SHIRU_SOURCE]
/** What the page lists an episode with: the app's /rank request, its client, the modal's mapping of the answer, the AniList fields. */
const REQUIRED = ['rankPrefs.js', 'releaseIndexClient.js', 'rankedModal.js', 'modalView.js'].map((f) => join(GRAB, f))
  .concat([join(COMMON, 'modules', 'providers', 'anilist', 'mediaQuery.js')])
/** The finder, judge and ranking modules deleted from the app (owner 2026-11-03 "Finder only in the API"): never in the page. */
const FINDER = new Set(JSON.parse(readFileSync(join(here, 'finder-moved.json'), 'utf8')).files.map((f) => basename(f).toLowerCase()))
/** The page shell: all web/src may hold. */
const SHELL = ['main.js', 'App.svelte', 'ReleaseCard.svelte', 'pipeline.js', 'webSettings.js']

const norm = (p) => resolve(p).split(sep).join('/').toLowerCase()
const squash = (text) => text.replace(/\s+/g, '')
const sha = (text) => createHash('sha256').update(text).digest('hex')
const rel = (p) => relative(root, p).split(sep).join('/')

/** Lines that carry code: trimmed, no comments, imports or short punctuation. */
function codeLines (text) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 20 && !/^(\/\/|\/\*|\*|<!--|import\s|export\s+\{|\})/.test(l))
}

/** The shared modules: path, content hash, exported names, code lines. */
function sharedModules () {
  const files = []
  for (const p of SHARED) {
    if (!existsSync(p)) continue
    if (p.endsWith('.js')) { files.push(p); continue }
    for (const f of readdirSync(p)) if (/\.(js|mjs|json|svelte)$/.test(f) && !/selftest|\.fixture/.test(f)) files.push(join(p, f))
  }
  return files.map((p) => {
    const text = readFileSync(p, 'utf8')
    // A component's exports are its module script's (indented); `export let` in the instance script is a prop, not shared code.
    const exportText = p.endsWith('.svelte') ? (/<script context=['"]module['"]>([\s\S]*?)<\/script>/.exec(text)?.[1] || '') : text
    const exports = [...exportText.matchAll(/^\s*export\s+(?:async\s+)?(?:function\s*\*?\s*|const\s+|let\s+|class\s+)([A-Za-z_$][\w$]*)/gm)].map((m) => m[1])
    return { file: rel(p), path: norm(p), hash: sha(squash(text)), exports, lines: codeLines(text) }
  })
}

/** The bundled modules' files, from a webpack stats object (concatenated modules opened up). */
function bundledFiles (stats) {
  const out = new Set()
  const walk = (mods) => {
    for (const m of mods || []) {
      // `javascript/esm|D:\...\modalList.js|<hash>`, or a loader chain ending in the file.
      const file = String(m.identifier || '').split('!').pop().split('|').find((p) => /^[a-z]:[\\/]|^\//i.test(p)) || ''
      if (file && existsSync(file)) out.add(norm(file))
      walk(m.modules)
    }
  }
  walk(stats.modules)
  for (const c of stats.children || []) walk(c.modules)
  return [...out]
}

/**
 * Every finding of the checks.
 * @param {{ files: string[], webSources: Array<{ path: string, text: string }>, shared: ReturnType<typeof sharedModules> }} o
 */
function findings ({ files, webSources, shared }) {
  const out = []
  const commonDir = norm(COMMON) + '/'
  const inGraph = new Set(files)
  for (const p of REQUIRED) if (!inGraph.has(norm(p))) out.push(`graph: ${rel(p)} is not bundled from common`)
  for (const file of files) if (FINDER.has(basename(file).toLowerCase())) out.push(`finder: ${file} is bundled`)
  const byHash = new Map(shared.filter((s) => s.lines.length).map((s) => [s.hash, s.file]))
  const byName = new Map(shared.map((s) => [basename(s.file).toLowerCase(), s.file]))
  for (const file of files) {
    if (file.startsWith(commonDir) || file.includes('/node_modules/')) continue
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    const twin = byHash.get(sha(squash(text)))
    if (twin) out.push(`hash: ${file} has the content of ${twin}`)
    const named = byName.get(basename(file).toLowerCase())
    if (named) out.push(`name: ${file} is named like ${named}`)
  }
  const exported = new Map()
  for (const s of shared) for (const e of s.exports) if (e.length > 3) exported.set(e, s.file)
  const runs = new Map()
  for (const s of shared) for (let i = 0; i + LINE_RUN <= s.lines.length; i++) runs.set(s.lines.slice(i, i + LINE_RUN).join('\n'), s.file)
  for (const { path, text } of webSources) {
    const inSrc = path.startsWith('web/src/') ? path.slice('web/src/'.length) : path
    if (!SHELL.includes(inSrc)) out.push(`shell: ${path} is not the page shell`)
    for (const m of text.matchAll(/(?:^|[\s;{(])(?:async\s+)?(?:function\s*\*?\s*|const\s+|let\s+|var\s+|class\s+)([A-Za-z_$][\w$]*)/g)) {
      const from = exported.get(m[1])
      if (from) out.push(`names: ${path} declares ${m[1]}, which ${from} exports`)
    }
    const lines = codeLines(text)
    for (let i = 0; i + LINE_RUN <= lines.length; i++) {
      const from = runs.get(lines.slice(i, i + LINE_RUN).join('\n'))
      if (from) { out.push(`lines: ${path} repeats ${LINE_RUN} lines of ${from} from "${lines[i].slice(0, 60)}"`); break }
    }
    const order = /\.(?:sort|reverse|toSorted|toReversed)\s*\(|ladderSection\s*[!=]==|seeders\s*[<>]/.exec(text)
    if (order) out.push(`order: ${path} orders or labels rows itself ("${order[0]}")`)
  }
  return out
}

/** web/src's own files. */
function webSources () {
  const out = []
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(js|mjs|cjs|svelte)$/.test(e.name)) out.push({ path: rel(p), text: readFileSync(p, 'utf8') })
    }
  }
  walk(WEB_SRC)
  return out
}

async function buildStats () {
  const at = process.argv.indexOf('--stats')
  if (at > 0) return JSON.parse(readFileSync(process.argv[at + 1], 'utf8'))
  process.env.NODE_ENV = 'production'
  const require = createRequire(import.meta.url)
  const webpack = require(join(root, 'node_modules', 'webpack'))
  const config = require(join(root, 'web', 'webpack.config.cjs'))
  const out = mkdtempSync(join(tmpdir(), 'shiru-web-drift-'))
  try {
    const stats = await new Promise((resolve, reject) => webpack({ ...config, devtool: false, output: { ...config.output, path: out } }, (err, s) => err ? reject(err) : resolve(s)))
    const json = stats.toJson({ all: false, modules: true, nestedModules: true, errors: true, ids: false })
    if (json.errors?.length) throw new Error(`web build failed: ${json.errors[0].message.slice(0, 400)}`)
    return json
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

let failed = false
const fail = (msg) => { failed = true; console.log(`FAIL ${msg}`) }
const shared = sharedModules()

// Fault checks: a planted case must be reported by each check.
{
  const scratch = mkdtempSync(join(tmpdir(), 'shiru-web-drift-fault-'))
  try {
    const copy = join(scratch, 'rankedModal.js')
    writeFileSync(copy, readFileSync(join(GRAB, 'rankedModal.js'), 'utf8').replace(/\n/g, '\n  '))
    const rankPrefs = codeLines(readFileSync(join(GRAB, 'rankPrefs.js'), 'utf8'))
    const planted = findings({
      files: [...REQUIRED.map(norm).filter((f) => !f.endsWith('/rankprefs.js')), norm(copy), norm(join(scratch, 'sortEngine.js'))],
      webSources: [
        { path: 'web/src/pipeline.js', text: 'export function rankedModalView (rows) { return rows }' },
        { path: 'web/src/App.svelte', text: rankPrefs.slice(10, 10 + LINE_RUN + 2).join('\n') },
        { path: 'web/src/ranking.js', text: 'export const top = (rows) => rows' },
        { path: 'web/src/ReleaseCard.svelte', text: '$: show = result.ladderSection !== "seadex"' }
      ],
      shared
    })
    for (const kind of ['graph', 'finder', 'hash', 'name', 'names', 'lines', 'shell', 'order']) {
      if (!planted.some((f) => f.startsWith(`${kind}:`))) fail(`fault check: the ${kind} check missed a planted case`)
    }
    if (!failed) console.log(`fault checks: ${planted.length} planted cases reported (graph, finder, hash, name, names, lines, shell, order)`)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const stats = await buildStats()
const files = bundledFiles(stats)
const fromGrab = files.filter((f) => f.startsWith(norm(GRAB) + '/'))
const fromWeb = files.filter((f) => f.startsWith(norm(WEB_SRC) + '/'))
console.log(`bundled files ${files.length}: ${fromGrab.length} from common/modules/seasonal/grab, ${fromWeb.length} from web/src (${fromWeb.map((f) => f.slice(norm(WEB_SRC).length + 1)).join(', ')})`)
if (fromGrab.length < 4) fail(`only ${fromGrab.length} grab modules bundled: the module list was not read`)
for (const f of findings({ files, webSources: webSources(), shared })) fail(f)
console.log(failed ? 'web-search drift: FAIL' : `web-search drift: ok (${shared.length} shared modules checked, ${REQUIRED.length} required in the graph, web/src = shell)`)
process.exit(failed ? 1 : 0)
