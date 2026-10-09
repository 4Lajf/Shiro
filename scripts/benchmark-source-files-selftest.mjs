// Every path the certified benchmark hashes into its source fingerprint must exist.
//
// `currentBenchmarkProvenance` in `.local/scripts/library-search-audit.mjs` throws
// "benchmark source missing: <path>" for an absent entry, and it only runs when a
// --probe-all / --probe-batch / --certified-probe-ids run starts or resumes. No other test
// reaches it, so deleting a listed file would otherwise pass `pnpm test` and only surface
// when the next certified run dies before probing.
//
// The lists are read as text rather than imported: importing the audit module would pull in
// its whole runtime, and the literals are all this check needs.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const auditPath = path.join(root, '.local/scripts/library-search-audit.mjs')
const source = fs.readFileSync(auditPath, 'utf8')

function block (startMarker, endMarker) {
  const start = source.indexOf(startMarker)
  if (start < 0) throw new Error(`marker not found in library-search-audit.mjs: ${startMarker}`)
  const end = source.indexOf(endMarker, start + startMarker.length)
  if (end < 0) throw new Error(`end marker not found after: ${startMarker}`)
  return source.slice(start, end)
}

function stringLiterals (text) {
  const withoutComments = text.replace(/^\s*\/\/.*$/gm, '')
  return [...withoutComments.matchAll(/'([^'\n]+)'/g)].map((m) => m[1])
}

const common = stringLiterals(block('const BENCHMARK_COMMON_SOURCE_FILES = [', '\n]'))
const corpusExtras = stringLiterals(block('function benchmarkCorpusSourceFiles', '\n}'))
const listed = [...new Set([...common, ...corpusExtras])]

// Guard against the parser silently matching nothing (a renamed constant or a reformatted
// list), which would make the existence check vacuous.
if (common.length < 50) throw new Error(`expected the common source list to have 50+ entries, parsed ${common.length}`)
for (const known of ['.local/scripts/library-search-audit.mjs', 'scripts/ui-stub.mjs', 'package.json']) {
  if (!common.includes(known)) throw new Error(`parsed source list is missing known entry ${known}`)
}
if (!corpusExtras.includes('.local/scripts/export-mal-user.mjs')) {
  throw new Error('parsed corpus extras are missing .local/scripts/export-mal-user.mjs')
}

const missing = listed.filter((rel) => !fs.existsSync(path.join(root, rel)))
if (missing.length) {
  console.error('benchmark source fingerprint lists files that do not exist:')
  for (const rel of missing) console.error(`  ${rel}`)
  console.error('Restore them, or remove the entries from library-search-audit.mjs between runs (never under a run that will resume).')
  process.exit(1)
}
console.log(`benchmark-source-files selftest: ok (${listed.length} fingerprinted paths exist)`)
