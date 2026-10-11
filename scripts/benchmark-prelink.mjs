/**
 * Prelinked module graph for offline replay children (benchmark-unresolved-run.mjs --boot prelink).
 *
 * Every replay child used to boot the stock loader hooks (a separate hooks thread) and resolve
 * the same ~120-module graph through them, once per ledger row. This builds that resolution
 * once per run instead:
 *
 *  1. A throwaway recorder child (benchmark-prelink-entry.mjs) imports the replay's entry
 *     modules, in the replay's order, under the stock hooks (plus SHIRU_BENCHMARK_STUBS=1) with
 *     a recording hook on top. It logs the final URL of every resolve and the format of every
 *     load, then also imports every literal dynamic import the entries never executed, until
 *     the graph is closed under them.
 *  2. Each ES module reached through an ES import is copied into the run's prelink directory
 *     with every import specifier replaced by the URL the hooks resolved it to (a copy's URL
 *     when the target is itself copied). `import.meta.url` is replaced by the original URL, so
 *     code that locates files next to itself (anitomyscript's WASM, createRequire) behaves
 *     exactly as before. CommonJS, JSON and builtin modules are never copied; they load from
 *     their original URLs with Node's own loader, as the hooks passed them through untouched.
 *  3. The result is refused rather than approximated when anything cannot be reproduced
 *     without hooks: a dynamic import with a non-literal specifier, any other `import.meta`
 *     use, a CommonJS require the native resolver would answer differently, or a module
 *     reached from both ES and CommonJS parents.
 *
 * The manifest records the source seal and a SHA-256 for every original and every copy;
 * verifyReplayPrelink() re-hashes all of them, and the runner calls it before the first row
 * and after the last, so a stale or edited copy can never be used silently.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createRequire, builtinModules } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const sha = value => createHash('sha256').update(value).digest('hex')
export const PRELINK_VERSION = 'replay-prelink-v1'

/**
 * The modules tv-selection-replay.mjs imports, in its import order. The replay looks each one
 * up by the same key (an absolute file URL, or the bare `@/` alias for settings).
 * @param {string} workspace
 */
export function replayPrelinkEntries (workspace) {
  const at = relative => pathToFileURL(path.join(workspace, relative)).href
  return [
    at('scripts/tv-retained-metadata-index.mjs'),
    at('common/modules/seasonal/grab/pick.js'),
    at('common/modules/seasonal/grab/verifiedSelection.js'),
    at('common/modules/seasonal/grab/nyaaExistence.js'),
    at('common/modules/seasonal/grab/candidateInspection.js'),
    at('common/modules/seasonal/grab/benchmarkVerifier.js'),
    at('common/modules/seasonal/grab/episodeMapping.js'),
    at('common/modules/seasonal/grab/seederScrape.js'),
    at('common/modules/seasonal/grab/relations.js'),
    at('common/modules/seasonal/grab/curatedSize.js'),
    '@/modules/settings.js'
  ]
}

const isBuiltin = url => url.startsWith('node:') || builtinModules.includes(url)

/** One recorder child, and the ES-module set its events imply. */
function recordGraph ({ workspace, dir, entryUrl, specifiers, timeoutMs }) {
  const record = path.join(dir, 'record.ndjson')
  const child = spawnSync(process.execPath, ['--import', pathToFileURL(path.join(here, 'shiru-node-hooks.mjs')).href,
    '--experimental-default-type=module', fileURLToPath(entryUrl), ...specifiers], {
    cwd: workspace, windowsHide: true, encoding: 'utf8', timeout: timeoutMs,
    env: { ...process.env, SHIRU_BENCHMARK_STUBS: '1', SHIRU_PRELINK_RECORD: record }
  })
  if (child.status !== 0) throw new Error('prelink_record_failed:' + String(child.error?.message || child.stderr || child.status).slice(-1000))
  if (child.stderr) throw new Error('prelink_record_stderr:' + child.stderr.slice(-1000))
  const events = fs.readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line))

  /** @type {Map<string, string>} */ const formats = new Map()
  /** @type {Map<string, string>} parent \0 specifier -> url */ const resolved = new Map()
  /** @type {[string, string][]} */ const closure = []
  for (const event of events) {
    if (event.event === 'closure') closure.push([event.parent, event.specifier])
    else if (event.event === 'load') {
      const prior = formats.get(event.url)
      if (prior && prior !== event.format) throw new Error('prelink_format_conflict:' + event.url)
      formats.set(event.url, event.format)
    } else if (event.event === 'resolve') {
      const key = event.parent + '\0' + event.specifier
      const prior = resolved.get(key)
      if (prior && prior !== event.url) throw new Error('prelink_resolution_conflict:' + key)
      resolved.set(key, event.url)
    } else throw new Error('prelink_unknown_event:' + event.event)
  }

  // Walk ES edges. A CJS parent's requires stay with Node's own loader: check that the native
  // resolver gives the hooks' answer, and that no CJS-reached module is also an ES import
  // target (that would split one module into an original and a copy).
  /** @type {Set<string>} */ const esTargets = new Set()
  /** @type {Set<string>} */ const cjsTargets = new Set()
  /** @type {Record<string, string>} */ const entryTargets = {}
  for (const specifier of specifiers) {
    const url = resolved.get(entryUrl + '\0' + specifier)
    if (!url) throw new Error('prelink_entry_unresolved:' + specifier)
    entryTargets[specifier] = url
    esTargets.add(url)
  }
  for (const [key, url] of resolved) {
    const [parent, specifier] = key.split('\0')
    if (parent === entryUrl || isBuiltin(url)) continue
    const parentFormat = formats.get(parent)
    if (parentFormat === 'commonjs') {
      let native
      // Under the hooks, a require() from a hook-loaded CJS module may arrive already resolved
      // to a file URL; Node's own require receives the original relative path for that file.
      try {
        native = createRequire(fileURLToPath(parent)).resolve(specifier.startsWith('file:') ? fileURLToPath(specifier) : specifier)
      } catch (error) { throw new Error('prelink_cjs_unresolvable:' + key + ':' + error.message) }
      if (pathToFileURL(native).href !== url) throw new Error('prelink_cjs_resolution_differs:' + key + ' -> ' + url + ' vs ' + native)
      cjsTargets.add(url)
    } else if (parentFormat === 'module') esTargets.add(url)
    else throw new Error('prelink_unknown_parent_format:' + parent + ':' + parentFormat)
  }
  /** @type {Set<string>} */ const copied = new Set()
  for (const url of esTargets) {
    if (cjsTargets.has(url)) throw new Error('prelink_mixed_parent_module:' + url)
    if (isBuiltin(url) || formats.get(url) !== 'module') continue
    if (!url.startsWith('file:')) throw new Error('prelink_non_file_module:' + url)
    copied.add(url)
  }
  return { formats, resolved, copied, entryTargets, closure }
}

/**
 * @param {{ workspace: string, dir: string, sealSha256: string, timeoutMs?: number }} options
 * @returns {Promise<{ file: string, manifest: any }>}
 */
export async function buildReplayPrelink ({ workspace, dir, sealSha256, timeoutMs = 300000 }) {
  workspace = path.resolve(workspace)
  if (fs.existsSync(dir)) throw new Error('prelink_dir_exists:' + dir)
  const modulesDir = path.join(dir, 'modules')
  fs.mkdirSync(modulesDir, { recursive: true })
  const entries = replayPrelinkEntries(workspace)
  const entryUrl = pathToFileURL(path.join(here, 'benchmark-prelink-entry.mjs')).href
  const lexer = await import(pathToFileURL(createRequire(path.join(workspace, 'package.json')).resolve('es-module-lexer')).href)
  await lexer.init
  /** @type {Map<string, { bytes: Buffer, source: string, imports: any[] }>} */ const lexed = new Map()
  const lex = url => {
    if (!lexed.has(url)) {
      const bytes = fs.readFileSync(fileURLToPath(url))
      const source = bytes.toString('utf8')
      if (!Buffer.from(source, 'utf8').equals(bytes)) throw new Error('prelink_non_utf8_source:' + url)
      lexed.set(url, { bytes, source, imports: lexer.parse(source, fileURLToPath(url))[0] })
    }
    return lexed.get(url)
  }

  const { formats, resolved, copied, entryTargets, closure } = recordGraph({ workspace, dir, entryUrl, timeoutMs, specifiers: entries })
  for (const url of copied) {
    for (const entry of lex(url).imports) {
      if (entry.d > -1 && entry.n !== undefined && !resolved.has(url + '\0' + entry.n)) throw new Error('prelink_dynamic_closure_incomplete:' + url + ':' + entry.n)
    }
  }

  const copyName = url => {
    const base = path.basename(fileURLToPath(url)).replace(/\.[cm]?js$/, '').replace(/[^\w.-]/g, '_')
    return path.join(modulesDir, sha(url).slice(0, 16) + '-' + base + '.mjs')
  }
  const copyUrl = url => pathToFileURL(copyName(url)).href
  const target = url => copied.has(url) ? copyUrl(url) : url
  const sources = []
  const copies = []
  for (const url of [...copied].sort()) {
    const { bytes, source, imports } = lex(url)
    const edits = []
    for (const entry of imports) {
      if (entry.d === -2) {
        // import.meta: only `.url` is reproducible without hooks, as the original URL string.
        if (source.slice(entry.e, entry.e + 4) !== '.url' || /[\w$]/.test(source[entry.e + 4] || '')) throw new Error('prelink_import_meta_unsupported:' + url + '@' + entry.s)
        edits.push([entry.s, entry.e + 4, JSON.stringify(url)])
        continue
      }
      if (entry.n === undefined) throw new Error('prelink_dynamic_import_unsupported:' + url + '@' + entry.s)
      const resolvedUrl = resolved.get(url + '\0' + entry.n)
      if (!resolvedUrl) throw new Error('prelink_unrecorded_import:' + url + ':' + entry.n)
      const text = source.slice(entry.s, entry.e)
      if (entry.d > -1) {
        // Dynamic import of a string literal: s..e spans the literal including its quotes.
        if (!/^(['"])[^'"\\]*\1$/.test(text)) throw new Error('prelink_dynamic_import_unsupported:' + url + '@' + entry.s)
        edits.push([entry.s, entry.e, JSON.stringify(target(resolvedUrl))])
      } else {
        const quote = source[entry.s - 1]
        if ((quote !== '"' && quote !== "'") || source[entry.e] !== quote || text !== entry.n) throw new Error('prelink_unexpected_specifier:' + url + '@' + entry.s)
        edits.push([entry.s, entry.e, target(resolvedUrl)])
      }
    }
    edits.sort((a, b) => b[0] - a[0])
    let out = source
    let last = Infinity
    for (const [s, e, text] of edits) {
      if (e > last) throw new Error('prelink_overlapping_edit:' + url)
      out = out.slice(0, s) + text + out.slice(e)
      last = s
    }
    fs.writeFileSync(copyName(url), out, { flag: 'wx' })
    sources.push([url, sha(bytes)])
    copies.push([copyUrl(url), sha(out)])
  }
  // CommonJS / JSON files the graph still loads from their original location are bound too.
  const external = [...formats].filter(([url, format]) => !copied.has(url) && url.startsWith('file:') && format !== 'builtin')
    .map(([url]) => [url, sha(fs.readFileSync(fileURLToPath(url)))]).sort((a, b) => a[0].localeCompare(b[0]))
  const manifest = {
    version: PRELINK_VERSION, sealSha256, workspace, node: process.version,
    entries: Object.fromEntries(Object.entries(entryTargets).map(([specifier, url]) => [specifier, target(url)])),
    dynamicClosure: closure, sources, external, copies
  }
  manifest.manifestSha256 = sha(JSON.stringify(manifest))
  const file = path.join(dir, 'prelink.json')
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2), { flag: 'wx' })
  return { file, manifest }
}

/**
 * Re-hash everything the manifest binds. Throws on any difference.
 * @param {string} file
 * @param {string} sealSha256
 */
export function verifyReplayPrelink (file, sealSha256) {
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
  const { manifestSha256, ...body } = manifest
  if (manifest.version !== PRELINK_VERSION || manifestSha256 !== sha(JSON.stringify(body))) throw new Error('prelink_manifest_invalid')
  if (manifest.sealSha256 !== sealSha256) throw new Error('prelink_seal_mismatch')
  if (manifest.node !== process.version) throw new Error('prelink_node_version_mismatch')
  for (const [url, digest] of [...manifest.sources, ...manifest.external, ...manifest.copies]) {
    if (sha(fs.readFileSync(fileURLToPath(url))) !== digest) throw new Error('prelink_file_changed:' + url)
  }
  return manifest
}
