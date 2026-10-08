/** Independent, offline TV replay of a sealed two-segment continuation. Never writes to a source checkout. */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const readReceipts = new Map()
function read (file) {
  const absolute = path.resolve(file)
  const bytes = fs.readFileSync(absolute)
  const hash = digest(bytes)
  if (readReceipts.has(absolute) && readReceipts.get(absolute) !== hash) throw new Error(`input_changed:${absolute}`)
  readReceipts.set(absolute, hash)
  return bytes
}
const json = file => JSON.parse(read(file))
const assert = (condition, message) => { if (!condition) throw new Error(message) }
function inside (dir, relative) {
  assert(typeof relative === 'string' && relative.length > 0 && !path.isAbsolute(relative), 'invalid_relative_evidence_path')
  const resolved = path.resolve(dir, relative)
  assert(!path.relative(dir, resolved).startsWith('..'), 'evidence_path_escape')
  return resolved
}
function manifestFor (dir) {
  const manifest = json(path.join(dir, 'benchmark-manifest.json'))
  const { fingerprint, createdAt, ...immutable } = manifest
  assert(digest(JSON.stringify(immutable)) === fingerprint, 'manifest_fingerprint_mismatch')
  assert(manifest.version === 'benchmark-run-v9', 'unsupported_manifest_version')
  return manifest
}
function sourceRootFor (dir, manifest) {
  let sourceRoot = dir
  while (!fs.existsSync(path.join(sourceRoot, 'common/package.json'))) {
    const parent = path.dirname(sourceRoot)
    assert(parent !== sourceRoot, 'source_checkout_not_found')
    sourceRoot = parent
  }
  assert(Array.isArray(manifest.sources?.files) && manifest.sources.files.length > 50, 'source_inventory_missing')
  for (const source of manifest.sources.files) assert(digest(read(inside(sourceRoot, source.path))) === source.sha256, `frozen_source_mismatch:${source.path}`)
  assert(digest(JSON.stringify(manifest.sources.files)) === manifest.sources.sourceTreeSha256, 'source_tree_digest_mismatch')
  return sourceRoot
}
async function runWorker (segment, outDir, templatePath) {
  const workerRoot = path.join(outDir, segment.name)
  fs.mkdirSync(workerRoot, { recursive: true })
  const sourceScripts = path.join(segment.sourceRoot, 'scripts')
  // Adapt only the reporter's import roots and test bootstrap. Production modules stay
  // byte-identical to the source manifest; generated WASM glue lives in the working checkout.
  let bootstrap = read(path.join(sourceScripts, 'shiru-node-hooks.mjs')).toString()
  bootstrap = bootstrap.replace("'./ensure-anitomyscript-vendor.mjs'", JSON.stringify(pathToFileURL(path.join(root, 'scripts/ensure-anitomyscript-vendor.mjs')).href))
    .replace('const here = dirname(fileURLToPath(import.meta.url))', `const here = ${JSON.stringify(sourceScripts)}`)
  const bootstrapPath = path.join(workerRoot, 'bootstrap.mjs')
  fs.writeFileSync(bootstrapPath, bootstrap, { flag: 'wx' })
  const rebase = (source, sourceDir) => source.replace(/(from\s+|import\()(['"])(\.{1,2}\/[^'"]+)\2/g, (match, prefix, quote, specifier) => {
    let target = path.resolve(sourceDir, specifier)
    if (!fs.existsSync(target)) {
      target = path.resolve(root, path.relative(segment.sourceRoot, target))
      read(target)
    }
    return prefix + JSON.stringify(pathToFileURL(target).href)
  })
  // Keep the frozen loader's validations exact; adapt only its whole-journal read to
  // bounded iteration so the 2.8GB retained recovery journal is actually readable.
  const frozenRelationsPath = path.join(segment.sourceRoot, '.local/scripts/strict-relations-artifact.mjs')
  let relations = read(frozenRelationsPath).toString()
  const wholeJournal = "const lines = fs.readFileSync(entriesPath, 'utf8').split(/\\r?\\n/)"
  assert(relations.includes(wholeJournal), 'frozen_relations_adapter_pattern_mismatch')
  relations = relations.replace(wholeJournal, '').replace('return lines.some((line) => {', 'return someJournalLine(entriesPath, (line) => {')
  relations = `import { someJournalLine } from ${JSON.stringify(pathToFileURL(path.join(root, 'scripts/benchmark-streaming-io.mjs')).href)}\n` + rebase(relations, path.dirname(frozenRelationsPath))
  const relationsPath = path.join(workerRoot, 'relations-loader.mjs')
  fs.writeFileSync(relationsPath, relations, { flag: 'wx' })
  let reporter = read(templatePath).toString()
  reporter = reporter.replace(/(from\s+|import\()(['"])(\.{1,2}\/[^'"]+)\2/g, (match, prefix, quote, specifier) => {
    let target = specifier === './shiru-node-hooks.mjs' ? bootstrapPath : specifier === '../.local/scripts/strict-relations-artifact.mjs'
      ? relationsPath : path.resolve(sourceScripts, specifier)
    if (!fs.existsSync(target)) { target = path.resolve(root, 'scripts', specifier); read(target) }
    return prefix + JSON.stringify(pathToFileURL(target).href)
  })
  const reporterPath = path.join(workerRoot, 'reporter.mjs')
  fs.writeFileSync(reporterPath, reporter, { flag: 'wx' })
  const idsPath = path.join(workerRoot, 'ids.json')
  fs.writeFileSync(idsPath, JSON.stringify(segment.ids), { flag: 'wx' })
  const outPath = path.join(workerRoot, 'report.json')
  const args = ['--experimental-default-type=module', reporterPath, '--dir', segment.dir, '--library', segment.libraryPath,
    '--ids-file', idsPath, '--format', 'TV', '--read-only', '--allow-stale-source', '--out', outPath, '--require-mal-universe', '--expect', '10000']
  console.log(`Replaying ${segment.name}: ${segment.ids.length} TV targets at ${segment.manifest.sources.gitHead}`)
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: false })
    child.on('error', reject)
    child.on('exit', (code, signal) => signal ? reject(new Error(`report_worker_signal:${signal}`)) : resolve(code))
  })
  assert(exitCode === 0 || exitCode === 2, `report_worker_failed:${segment.name}:${exitCode}`)
  assert(fs.existsSync(outPath), `report_worker_output_missing:${segment.name}`)
  return { ...segment, report: json(outPath), exitCode, outPath, generatedReporterSha256: digest(reporter), bootstrapSha256: digest(bootstrap), relationsAdapterSha256: digest(relations) }
}

export async function combinedTvReport ({ dir, out, reuseOriginal = null }) {
  dir = path.resolve(dir)
  out = path.resolve(out)
  assert(!fs.existsSync(out), 'report_output_already_exists')
  const manifest = manifestFor(dir)
  const continuationPath = path.join(dir, 'continuation.json')
  const continuation = json(continuationPath)
  assert(continuation.version === 'benchmark-continuation-v1' && manifest.continuation?.version === continuation.version &&
    digest(read(continuationPath)) === manifest.continuation.sha256, 'continuation_seal_mismatch')
  const inheritedDir = path.resolve(continuation.directory)
  for (const sourceDir of [dir, inheritedDir]) {
    assert(path.relative(sourceDir, out).startsWith('..'), 'output_inside_historical_corpus')
    assert(!['benchmark-run.lock', 'benchmark-launch.lock'].some(name => fs.existsSync(path.join(sourceDir, name))), 'corpus_not_quiescent')
  }
  const libraryPath = path.join(dir, 'library-all.json')
  const library = json(libraryPath)
  assert(digest(read(libraryPath)) === continuation.librarySha256 && manifest.library.sha256 === continuation.librarySha256, 'continuation_library_mismatch')
  const inheritedManifest = manifestFor(inheritedDir)
  assert(digest(read(path.join(inheritedDir, 'benchmark-manifest.json'))) === continuation.manifestSha256, 'inherited_manifest_seal_mismatch')
  const inheritedLibraryPath = path.join(inheritedDir, inheritedManifest.library.path ? path.basename(inheritedManifest.library.path) : 'library-all.json')
  assert(digest(read(inheritedLibraryPath)) === continuation.librarySha256, 'inherited_library_mismatch')
  const entries = new Map(library.entries.map(entry => [Number(entry.id), entry]))
  const owned = new Map()
  const segments = [
    { name: 'original', dir: inheritedDir, libraryPath: inheritedLibraryPath, manifest: inheritedManifest, ids: [] },
    { name: 'recovery', dir, libraryPath, manifest, ids: [] }
  ]
  for (const segment of segments) segment.sourceRoot = sourceRootFor(segment.dir, segment.manifest)
  const accept = (segment, id, expectedHash) => {
    assert(Number.isSafeInteger(id) && id > 0 && entries.has(id) && !owned.has(id), `invalid_or_duplicate_checkpoint:${id}`)
    const file = path.join(segment.dir, `probe-${id}.json`)
    const bytes = read(file)
    assert(!expectedHash || digest(bytes) === expectedHash, `inherited_checkpoint_hash_mismatch:${id}`)
    const row = JSON.parse(bytes)
    assert(row.id === id && row.runManifestFingerprint === segment.manifest.fingerprint, `checkpoint_manifest_mismatch:${id}`)
    owned.set(id, { segment: segment.name, file, sha256: digest(bytes), status: row.status, selected: !!row.productionSelection?.ok })
    if (entries.get(id).format === 'TV') segment.ids.push(id)
  }
  for (const checkpoint of continuation.checkpoints) accept(segments[0], checkpoint.id, checkpoint.sha256)
  const recoveryNames = fs.readdirSync(dir).filter(name => /^probe-\d+\.json$/.test(name)).sort()
  for (const name of recoveryNames) accept(segments[1], Number(/^probe-(\d+)\.json$/.exec(name)[1]))
  assert(owned.size === entries.size && [...entries.keys()].every(id => owned.has(id)), 'combined_corpus_incomplete')
  fs.mkdirSync(out, { recursive: true })
  const templatePath = path.join(out, 'reporter-template.mjs')
  fs.writeFileSync(templatePath, fs.readFileSync(path.join(root, 'scripts/seasonal-benchmark-report.mjs')), { flag: 'wx' })
  const results = []
  for (const segment of segments) {
    if (segment.name === 'original' && reuseOriginal) {
      const outPath = path.resolve(reuseOriginal, 'report.json')
      const report = json(outPath)
      assert(report.run?.manifestFingerprint === segment.manifest.fingerprint && report.library?.sha256 === continuation.librarySha256 &&
        report.cohort?.format === 'TV' && report.counts.total === segment.ids.length && report.rows?.length === segment.ids.length &&
        new Set(report.rows.map(row => row.id)).size === segment.ids.length && report.rows.every(row => segment.ids.includes(row.id)), 'reused_report_scope_or_fingerprint_mismatch')
      const generatedReporterSha256 = digest(read(path.resolve(reuseOriginal, 'reporter.mjs')))
      const bootstrapSha256 = digest(read(path.resolve(reuseOriginal, 'bootstrap.mjs')))
      console.log(`Reusing completed original TV replay: ${digest(read(outPath))}`)
      results.push({ ...segment, report, outPath, exitCode: 2, generatedReporterSha256, bootstrapSha256, reused: true })
    } else results.push(await runWorker(segment, out, templatePath))
  }
  const rows = results.flatMap(result => result.report.rows.map(row => ({ ...row, ...owned.get(row.id) })))
  const totals = {}
  for (const result of results) for (const [key, value] of Object.entries(result.report.counts)) totals[key] = (totals[key] || 0) + value
  for (const file of readReceipts.keys()) read(file)
  assert(JSON.stringify(recoveryNames) === JSON.stringify(fs.readdirSync(dir).filter(name => /^probe-\d+\.json$/.test(name)).sort()), 'recovery_inventory_changed')
  const report = {
    version: 'tv-independent-continuation-report-v1', generatedAt: new Date().toISOString(), scope: 'TV_episode_one_historical_independent_replay',
    currentProductionCertificate: false, replayMode: 'source_manifest_pinned_production_modules',
    limitations: ['Search responses retain hashes, not bodies; provider health is trace evidence.', 'Liveness is measured at the saved observation, never current availability.', 'Selected-file proof checks torrent metadata and filenames, not audiovisual content.', 'No independently labeled accuracy claim.'],
    sourceUniverse: { mapped: entries.size, inherited: continuation.checkpoints.length, recovery: recoveryNames.length, tv: rows.length },
    stages: { traversed: rows.length, terminal: rows.filter(row => !['unproven_source_failure', 'unproven_metadata_failure'].includes(row.status)).length,
      retryable: rows.filter(row => ['unproven_source_failure', 'unproven_metadata_failure'].includes(row.status)).length,
      selectedObserved: rows.filter(row => row.selected).length, fileVerifiedIndependent: totals.selectedFileManifestVerified,
      measuredAvailabilityIndependent: results.reduce((sum, result) => sum + (result.report.counts.selectedAvailabilityVerified ??
        result.report.counts.selected - result.report.counts.selectedOperationalFinalityUnproven), 0), deliveryVerifiedIndependent: totals.certifiedSelections },
    totals, segments: results.map(result => ({ name: result.name, dir: result.dir, sourceRoot: result.sourceRoot,
      sourceRevision: result.manifest.sources.gitHead, sourceTreeSha256: result.manifest.sources.sourceTreeSha256,
      manifestFingerprint: result.manifest.fingerprint, entries: result.ids.length, report: result.outPath,
      generatedReporterSha256: result.generatedReporterSha256, bootstrapSha256: result.bootstrapSha256, relationsAdapterSha256: result.relationsAdapterSha256 || null,
      reused: !!result.reused, reportSha256: digest(read(result.outPath)), counts: result.report.counts, integrity: result.report.integrity })),
    rows, inputReceipts: [...readReceipts].map(([file, sha256]) => ({ file, sha256 }))
  }
  fs.writeFileSync(path.join(out, 'combined-report.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  console.log(JSON.stringify(report.stages, null, 2))
  return report
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  assert([4, 6].includes(args.length) && args[0] === '--dir' && args[2] === '--out' && (args.length === 4 || args[4] === '--reuse-original'), 'Usage: --dir <sealed recovery directory> --out <new report directory> [--reuse-original <completed original report directory>]')
  await combinedTvReport({ dir: args[1], out: args[3], reuseOriginal: args[5] || null })
}
