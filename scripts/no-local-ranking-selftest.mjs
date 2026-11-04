// The app ranks no release itself (port audit G1/G2; owner 2026-11-02 "App relies only on the index API", 2026-11-03 "Finder only in
// the API", "No backwards compatibility"): the torrent modal lists POST /rank's sections and AutoGrab takes the served answer or
// /rank's pick. A grep over imports, static and dynamic:
//   modal     the modal's files and the modules that build its list and cards (MODAL_PATH, followed from the components through
//             `@/` and relative imports) import none of the app's own finder or ranking modules (FORBIDDEN). App-wide modules they
//             also load (settings, the torrent client, AutoGrab's queue store) are not the modal's list and are not followed.
//   autograb  grab/client.js and servedDelivery.js import none of them directly, and client.js carries no `G1-local-until-rank` path.
// Fault checks first: a planted import of each kind must be reported, or this test cannot fail.
// Run: node scripts/no-local-ranking-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve, join, relative, basename, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const COMMON = join(root, 'common')
/** The finder and ranking modules phase 2 deletes; nothing on these paths may load them. */
const FORBIDDEN = ['modalList.js', 'rankCandidates.js', 'sortEngine.js', 'modalJudge.js', 'modalSearch.js', 'torrentSearch.js', 'pick.js', 'verifiedSelection.js', 'candidatePool.js']
const MODAL = ['common/modals/torrent/TorrentModal.svelte', 'common/modals/torrent/components/TorrentResults.svelte', 'common/modals/torrent/components/TorrentCard.svelte',
  'common/modules/extensions/handler.js']
/** The modules the modal's list and cards are built with: followed when the modal imports them. */
const MODAL_PATH = new Set([...MODAL, 'common/modules/extensions/extensionResults.js', 'common/modules/seasonal/grab/rankedModal.js', 'common/modules/seasonal/grab/rankPrefs.js',
  'common/modules/seasonal/grab/modalCard.js', 'common/modules/seasonal/grab/modalView.js', 'common/modules/seasonal/grab/seedTier.js', 'common/modules/seasonal/grab/releaseIndexClient.js'])
const AUTOGRAB = ['common/modules/seasonal/grab/client.js', 'common/modules/seasonal/grab/servedDelivery.js']

/** Every module specifier a source imports (static, re-export, dynamic), in source order. @param {string} src */
export function importsOf (src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const re = /\bimport\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]|\bexport\s+[^'"()]*?\s+from\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  return [...code.matchAll(re)].map((m) => m[1] || m[2] || m[3])
}

/** A local specifier as a repo-relative file, or null (a package, or nothing there). @param {string} spec @param {string} fromRel */
function resolveLocal (spec, fromRel) {
  let base = null
  if (spec.startsWith('@/')) base = join(COMMON, spec.slice(2))
  else if (spec.startsWith('.')) base = resolve(dirname(join(root, fromRel)), spec)
  if (!base) return null
  for (const f of [base, `${base}.js`, `${base}.mjs`, join(base, 'index.js')]) {
    try { readFileSync(f); return relative(root, f).split(sep).join('/') } catch {}
  }
  return null
}

/** Whether a specifier names one of the FORBIDDEN modules. @param {string} spec */
const forbidden = (spec) => {
  const name = basename(spec.split('?')[0])
  return FORBIDDEN.includes(/\.m?js$/.test(name) ? name : `${name}.js`)
}

/**
 * Each forbidden import reachable from `entries`, with the chain that reaches it.
 * @param {string[]} entries @param {(rel: string) => string} [read] @param {(spec: string, fromRel: string) => string | null} [resolveFn]
 */
export function reachableForbidden (entries, read = (rel) => readFileSync(join(root, rel), 'utf8'), resolveFn = resolveLocal, follow = MODAL_PATH) {
  const found = []
  const seen = new Set()
  const queue = entries.map((rel) => ({ rel, chain: [rel] }))
  while (queue.length) {
    const { rel, chain } = /** @type {any} */ (queue.shift())
    if (seen.has(rel)) continue
    seen.add(rel)
    let src
    try { src = read(rel) } catch { continue }
    for (const spec of importsOf(src)) {
      if (forbidden(spec)) { found.push(`${chain.join(' -> ')} imports ${spec}`); continue }
      const next = resolveFn(spec, rel)
      if (!next || !follow.has(next)) continue
      queue.push({ rel: next, chain: [...chain, next] })
    }
  }
  return found
}

// Fault checks: the scanner reports each kind of import it must catch.
{
  assert.deepEqual(importsOf(`import { a } from './modalList.js'\nimport x from "@/modules/seasonal/grab/pick.js"\nconst m = await import('./sortEngine.js')\nexport { y } from './rankCandidates.js'`),
    ['./modalList.js', '@/modules/seasonal/grab/pick.js', './sortEngine.js', './rankCandidates.js'])
  assert.deepEqual(importsOf(`// import { a } from './modalList.js'\n/* import('./pick.js') */`), [], 'commented imports are not imports')
  const planted = { 'a.svelte': `import { b } from './b.js'`, 'b.js': `const v = await import('./verifiedSelection.js')` }
  const read = (rel) => { if (!(rel in planted)) throw new Error('no such file'); return planted[rel] }
  const toB = (spec) => (spec === './b.js' ? 'b.js' : null)
  assert.deepEqual(reachableForbidden(['a.svelte'], read, toB, new Set(['b.js'])), ['a.svelte -> b.js imports ./verifiedSelection.js'], 'found through a modal module')
  assert.deepEqual(reachableForbidden(['a.svelte'], read, toB, new Set()), [], 'an app-wide module is not followed')
  assert.deepEqual(reachableForbidden(['x.js'], () => `import { sortModalResults } from '@/modules/seasonal/grab/modalList.js'`), ['x.js imports @/modules/seasonal/grab/modalList.js'])
  assert.ok(forbidden('./candidatePool.js') && forbidden('@/modules/seasonal/grab/modalJudge') && !forbidden('./modalView.js') && !forbidden('./rankedModal.js'))
}

// The modal, followed through its local imports.
{
  const hits = reachableForbidden(MODAL)
  assert.deepEqual(hits, [], `the modal loads the app's own ranking:\n${hits.join('\n')}`)
  const results = readFileSync(join(root, MODAL[1]), 'utf8')
  assert.match(results, /loadRankedModal\(\{/, 'the Shiru source\'s list is POST /rank\'s')
  assert.doesNotMatch(results, /sortModalResults|unrankedModalResults|holdSections|getBest\(/, 'no local sort, hold or best pick')
  assert.doesNotMatch(readFileSync(join(root, MODAL[3]), 'utf8'), /searchShiruTorrentResults|SHIRU_SOURCE_KEY/, 'the extension handler asks no Shiru search')
}

// AutoGrab's client: no direct import of a finder or ranking module, no local path left.
{
  for (const rel of AUTOGRAB) {
    const bad = importsOf(readFileSync(join(root, rel), 'utf8')).filter(forbidden)
    assert.deepEqual(bad, [], `${rel} imports ${bad.join(', ')}`)
  }
  const client = readFileSync(join(root, AUTOGRAB[0]), 'utf8')
  assert.doesNotMatch(client, /G1-local-until-rank/, 'no local pick or walk left in AutoGrab')
  assert.match(client, /await indexClient\.rank\(target, prefs\)/, 'AutoGrab asks POST /rank')
}

console.log('no-local-ranking selftest: ok')
