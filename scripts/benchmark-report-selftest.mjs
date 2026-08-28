/**
 * Regression cover for the seasonal benchmark report's integrity gate.
 *
 * The matcher selftest proves the verifier's verdicts. Nothing proved that the report still
 * refuses a corpus whose evidence no longer matches the code that produced it, which is the
 * only reason a coverage number may be quoted publicly. This builds throwaway corpora under
 * the OS temp directory and asserts the gate's answer; it never writes inside the repository.
 *
 * Usage: node scripts/benchmark-report-selftest.mjs
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BENCHMARK_PRODUCTION_SOURCE_ROOTS,
  BENCHMARK_RUNTIME_SOURCE_PATHS,
  sha256PathTree,
  sourcePathsSha256
} from './benchmark-source-digest.mjs'
import { BENCHMARK_VERIFIER_VERSION } from '../common/modules/seasonal/grab/benchmarkVerifier.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const reportPath = path.join(here, 'seasonal-benchmark-report.mjs')

let passed = 0
const failures = []

function check (name, condition) {
  if (condition) passed++
  else failures.push(name)
  console.log(`  ${condition ? '✓' : '✗'} ${name}`)
}

function sha256 (value) {
  return createHash('sha256').update(value).digest('hex')
}

function sha256File (file) {
  return sha256(fs.readFileSync(file))
}

/** The manifest the harness would write for this corpus at the current revision. */
function freshManifest (libraryPath, library) {
  const base = {
    schemaVersion: 1,
    scope: 'episode_one_modal_discovery_relaxed',
    targetBuilderVersion: 'audit-target-v2',
    verifierVersion: BENCHMARK_VERIFIER_VERSION,
    gitHead: null,
    node: process.version,
    library: {
      sha256: sha256File(libraryPath),
      entries: library.entries.length,
      entryIdsSha256: sha256(JSON.stringify(library.entries.map((entry) => ({
        id: Number(entry.id),
        malRank: Number(entry.malRank) || null
      }))))
    },
    sources: {
      auditSha256: sha256File(path.join(root, '.local', 'scripts', 'library-search-audit.mjs')),
      verifierSha256: sha256File(path.join(root, 'common', 'modules', 'seasonal', 'grab', 'benchmarkVerifier.js')),
      productionSourceTreeSha256: sourcePathsSha256(root, BENCHMARK_PRODUCTION_SOURCE_ROOTS),
      runtimeSourceTreeSha256: sourcePathsSha256(root, BENCHMARK_RUNTIME_SOURCE_PATHS),
      settingsSha256: sha256('{}'),
      packageJsonSha256: sha256File(path.join(root, 'package.json')),
      pnpmLockSha256: fs.existsSync(path.join(root, 'pnpm-lock.yaml'))
        ? sha256File(path.join(root, 'pnpm-lock.yaml'))
        : null
    },
    policy: {
      mode: 'modal_discovery_relaxed',
      allowUntrustedDownloads: true,
      allowRemake: true,
      probeEpisodePolicy: 'episode_one_only'
    }
  }
  return { ...base, fingerprint: sha256(JSON.stringify(base)) }
}

/** @param {(manifest: any) => void} [tamper] */
function reportIssues (tamper) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-benchmark-report-'))
  try {
    const library = { exportedAt: null, entries: [{ id: 1, malRank: 1 }] }
    const libraryPath = path.join(dir, 'library-selftest.json')
    fs.writeFileSync(libraryPath, JSON.stringify(library, null, 2))
    const manifest = freshManifest(libraryPath, library)
    if (tamper) tamper(manifest)
    fs.writeFileSync(path.join(dir, 'benchmark-manifest.json'), JSON.stringify(manifest, null, 2))
    const outPath = path.join(dir, 'report.json')
    execFileSync(process.execPath, [reportPath, '--dir', dir, '--out', outPath], { stdio: 'ignore' })
    return JSON.parse(fs.readFileSync(outPath, 'utf8')).integrity.manifestIssues
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

console.log('benchmark report integrity gate')

check('a corpus frozen at the current revision reports no manifest issue',
  reportIssues().length === 0)

check('a changed production matcher tree is refused', reportIssues((manifest) => {
  manifest.sources.productionSourceTreeSha256 = sha256('drifted')
  const { fingerprint, ...frozen } = manifest
  manifest.fingerprint = sha256(JSON.stringify(frozen))
}).includes('production_source_tree_sha256_mismatch'))

check('a changed harness runtime dependency is refused', reportIssues((manifest) => {
  manifest.sources.runtimeSourceTreeSha256 = sha256('drifted')
  const { fingerprint, ...frozen } = manifest
  manifest.fingerprint = sha256(JSON.stringify(frozen))
}).includes('runtime_source_tree_sha256_mismatch'))

check('a manifest predating the source freeze cannot pass by omitting the digests',
  (() => {
    const issues = reportIssues((manifest) => {
      delete manifest.sources.productionSourceTreeSha256
      delete manifest.sources.runtimeSourceTreeSha256
      const { fingerprint, ...frozen } = manifest
      manifest.fingerprint = sha256(JSON.stringify(frozen))
    })
    return issues.includes('production_source_tree_sha256_mismatch') &&
      issues.includes('runtime_source_tree_sha256_mismatch')
  })())

check('a hand-edited policy with a stale fingerprint is refused', reportIssues((manifest) => {
  manifest.policy.probeEpisodePolicy = 'whole_series'
}).includes('manifest_fingerprint_self_mismatch'))

check('a hand-edited scope with a stale fingerprint is refused', reportIssues((manifest) => {
  manifest.scope = 'episode_one_modal_discovery_relaxed'
  manifest.targetBuilderVersion = 'audit-target-v1'
}).includes('manifest_fingerprint_self_mismatch'))

console.log('source digest')

check('a missing path digests to null rather than to an empty tree',
  sha256PathTree(root, 'no/such/path') === null)

check('every frozen runtime path exists in this checkout',
  BENCHMARK_RUNTIME_SOURCE_PATHS.every((relative) => sha256PathTree(root, relative) !== null))

check('every frozen production root exists in this checkout',
  BENCHMARK_PRODUCTION_SOURCE_ROOTS.every((relative) => sha256PathTree(root, relative) !== null))

check('a file edit changes its containing tree digest', (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-tree-'))
  try {
    fs.mkdirSync(path.join(dir, 'nested'))
    fs.writeFileSync(path.join(dir, 'nested', 'a.js'), 'export const a = 1\n')
    const before = sha256PathTree(dir, 'nested')
    fs.writeFileSync(path.join(dir, 'nested', 'a.js'), 'export const a = 2\n')
    const after = sha256PathTree(dir, 'nested')
    fs.writeFileSync(path.join(dir, 'nested', 'b.js'), 'export const b = 1\n')
    return before !== after && after !== sha256PathTree(dir, 'nested')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})())

console.log(`\n${passed} assertions passed`)
if (failures.length) {
  console.error(`${failures.length} failed:\n  ${failures.join('\n  ')}`)
  process.exitCode = 1
}
