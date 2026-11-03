/**
 * The Electron app path cannot reach the benchmark egress pool (SPEC-CONCURRENCY.md C2).
 *
 * Walks the module graph of every app bundle entry (the webpack entries: electron main, preload,
 * background, and the renderer `common/main.js`) through static imports, re-exports, literal
 * dynamic `import()` and `require()`, resolving relative paths and the bundles' aliases (`@` ->
 * common, `@client` -> client, `webtorrent-client`). Packages under node_modules are not entered.
 * Then it asserts:
 * 1. no reachable file is a benchmark module: nothing under `.local/`, and none of the pool's
 *    files (`egress-pool.mjs`, `strict-egress.mjs`, `torrent-store.mjs`, `strict-seadex-database.mjs`,
 *    `strict-autograb-transport.mjs`, `strict-host-pacing.mjs`, the speed pass's multi-process
 *    coordinator `benchmark-processes.mjs`);
 * 2. no reachable file names the proxy (`decodo`, `credentials-dc`, `egress-pool`, `strict-egress`,
 *    `ProxyAgent`), or a benchmark-only flag (`--egress-pool`);
 * 3. the graph is real (each entry reaches a known app module), so an empty walk cannot pass.
 * Run: node --experimental-default-type=module scripts/egress-pool-app-isolation-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENTRIES = [
  'electron/src/main/main.js',
  'electron/src/preload/preload.js',
  'electron/src/background/background.js',
  'common/main.js'
]
const ALIASES = [
  ['@client/', 'client/'],
  ['@/', 'common/'],
  ['webtorrent-client', 'client/core/webtorrent.js']
]
const EXTENSIONS = ['', '.js', '.mjs', '.cjs', '.ts', '.svelte', '.json', '/index.js', '/index.mjs', '/index.ts']
const BENCHMARK_FILES = ['egress-pool.mjs', 'strict-egress.mjs', 'torrent-store.mjs', 'strict-seadex-database.mjs',
  'strict-autograb-transport.mjs', 'strict-host-pacing.mjs', 'benchmark-processes.mjs']
const FORBIDDEN_TEXT = [/decodo/i, /credentials-dc/i, /egress-pool/i, /strict-egress/i, /ProxyAgent/, /--egress-pool/]
const SPECIFIER = /(?:\bimport\s*(?:[\w*{}\s,$]+\s*from\s*)?|\bexport\s*(?:[\w*{}\s,$]+\s*)?from\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g

function resolveFile (base) {
  for (const extension of EXTENSIONS) {
    const candidate = base + extension
    try { if (fs.statSync(candidate).isFile()) return candidate } catch (_) {}
  }
  return null
}

/** @param {string} specifier @param {string} fromFile */
function resolveSpecifier (specifier, fromFile) {
  const clean = specifier.split('?')[0]
  if (clean.startsWith('.')) return resolveFile(path.resolve(path.dirname(fromFile), clean))
  for (const [alias, target] of ALIASES) {
    if (clean === alias || clean.startsWith(alias)) return resolveFile(path.join(root, target + clean.slice(alias.length)))
  }
  if (clean.startsWith('/')) return resolveFile(path.join(root, clean))
  return null // a package (node_modules) or a node builtin
}

function walk (entry) {
  const seen = new Set()
  const stack = [path.join(root, entry)]
  while (stack.length) {
    const file = stack.pop()
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.(m?js|cjs|ts|svelte)$/.test(file)) continue
    const text = fs.readFileSync(file, 'utf8')
    for (const match of text.matchAll(SPECIFIER)) {
      const resolved = resolveSpecifier(match[2], file)
      if (resolved && !resolved.includes(`${path.sep}node_modules${path.sep}`)) stack.push(resolved)
    }
  }
  return seen
}

const reached = new Set()
for (const entry of ENTRIES) {
  assert.ok(fs.existsSync(path.join(root, entry)), `app entry missing: ${entry}`)
  const files = walk(entry)
  assert.ok(files.size >= 1, `the walk from ${entry} reached nothing`)
  for (const file of files) reached.add(file)
}
const relative = [...reached].map(file => path.relative(root, file).split(path.sep).join('/')).sort()
// 3. the graph is real
for (const known of ['electron/src/main/seasonal/nyaa.js', 'common/modules/extensions/shiruSource.js', 'common/modules/seasonal/grab/releaseIndexClient.js']) {
  assert.ok(relative.includes(known), `the app graph does not reach ${known}; the walk is broken`)
}
// 1. no benchmark module
const benchmark = relative.filter(file => file.startsWith('.local/') || BENCHMARK_FILES.includes(path.posix.basename(file)))
assert.deepEqual(benchmark, [], `the app reaches benchmark modules: ${benchmark.join(', ')}`)
// 2. no proxy name in any reachable source
const leaks = []
for (const file of relative) {
  if (!/\.(m?js|cjs|ts|svelte)$/.test(file)) continue
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  for (const pattern of FORBIDDEN_TEXT) if (pattern.test(text)) leaks.push(`${file} ~ ${pattern}`)
}
assert.deepEqual(leaks, [], `app sources name the benchmark proxy: ${leaks.join('; ')}`)
// The pool itself refuses to be routed for any non-pool host, and the strict transport refuses an
// egress outside v11 (the benchmark's own mode): no default caller can turn it on by accident.
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs').catch(() => ({}))
if (createStrictAutoGrabTransport) {
  assert.throws(() => createStrictAutoGrabTransport({ fetchImpl: async () => new Response(''), egress: { route: () => 'dc-10001', fetch: async () => new Response('') } }),
    /strict_transport_egress_requires_v11/)
}
console.log(`ok the app graph (${relative.length} modules from ${ENTRIES.length} entries) reaches no benchmark egress code and names no proxy`)
console.log('egress pool app isolation self-test passed')
