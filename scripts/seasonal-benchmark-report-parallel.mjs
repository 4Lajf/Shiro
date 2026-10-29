/**
 * Partitioned diagnostic replay for large offline TV corpora.
 *
 * This intentionally composes the normal report rather than duplicating its verifier. Every
 * worker is read-only, stale-source diagnostic mode, fast-read, and therefore non-certifying.
 * The merger only combines independent row/counter/integrity partitions; it never upgrades a
 * worker result to a current-production certificate.
 *
 * Usage:
 *   node scripts/seasonal-benchmark-report-parallel.mjs --dir <corpus> --out <report.json>
 *     --library <library.json> --format TV --require-mal-universe --expect 10000 --workers 2
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { formatHeadline, rowsVerdictHeadline } from './benchmark-verdict.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const reportScript = path.join(root, 'scripts', 'seasonal-benchmark-report.mjs')

function valueAfter (argv, index, flag) {
  if (index + 1 >= argv.length || String(argv[index + 1]).startsWith('--')) throw new Error(`${flag} requires a value`)
  return argv[index + 1]
}

function parseArgs (argv) {
  const out = { dir: '', library: '', out: '', format: 'TV', expect: null, idsFile: '', workers: 2, requireMalUniverse: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dir') { out.dir = path.resolve(valueAfter(argv, i, arg)); i++ }
    else if (arg === '--library') { out.library = path.resolve(valueAfter(argv, i, arg)); i++ }
    else if (arg === '--out') { out.out = path.resolve(valueAfter(argv, i, arg)); i++ }
    else if (arg === '--ids-file') { out.idsFile = path.resolve(valueAfter(argv, i, arg)); i++ }
    else if (arg === '--format') { out.format = valueAfter(argv, i, arg).toUpperCase(); i++ }
    else if (arg === '--expect') { out.expect = Number(valueAfter(argv, i, arg)); i++ }
    else if (arg === '--workers') { out.workers = Number(valueAfter(argv, i, arg)); i++ }
    else if (arg === '--require-mal-universe') out.requireMalUniverse = true
    else throw new Error(`Unknown argument: ${arg}`)
  }
  if (!out.dir || !out.library || !out.out) throw new Error('usage: --dir <corpus> --library <library.json> --out <report.json> [--format TV] [--expect N] [--workers 2] [--ids-file ids.json]')
  if (out.format !== 'TV') throw new Error('parallel diagnostic replay currently supports --format TV only')
  if (!Number.isSafeInteger(out.workers) || out.workers < 2 || out.workers > 2) throw new Error('--workers must be 2')
  if (out.expect != null && (!Number.isSafeInteger(out.expect) || out.expect <= 0)) throw new Error('--expect must be a positive integer')
  if (!path.resolve(out.out).startsWith(`${path.resolve(out.dir)}${path.sep}`) && path.resolve(out.out) !== path.resolve(out.dir)) return out
  throw new Error('parallel report output must be outside the corpus directory')
}

const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
  return value
}
const keyOf = value => JSON.stringify(canonical(value))

function mergePartitionValues (left, right, key = '') {
  if (Array.isArray(left) || Array.isArray(right)) {
    const values = [...(Array.isArray(left) ? left : []), ...(Array.isArray(right) ? right : [])]
    const unique = new Map(values.map(value => [keyOf(value), value]))
    return [...unique.values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b)))
  }
  if (left && typeof left === 'object' && right && typeof right === 'object') {
    const result = { ...left }
    for (const [child, value] of Object.entries(right)) {
      if (!Object.hasOwn(result, child)) result[child] = value
      else result[child] = mergePartitionValues(result[child], value, `${key}.${child}`)
    }
    return result
  }
  if (left === undefined) return right
  if (right === undefined || keyOf(left) === keyOf(right)) return left
  throw new Error(`partition_scalar_conflict:${key}`)
}

function readJson (file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function rate (numerator, denominator) {
  return { numerator, denominator, pct: denominator > 0 ? Number((100 * numerator / denominator).toFixed(3)) : null }
}

function mergeReports (reports, workerIds) {
  const first = reports[0]
  const rows = reports.flatMap(report => report.rows).sort((a, b) => Number(a.id) - Number(b.id))
  if (new Set(rows.map(row => Number(row.id))).size !== rows.length) throw new Error('parallel_duplicate_row_id')
  const counts = {}
  for (const report of reports) for (const [key, value] of Object.entries(report.counts)) counts[key] = (counts[key] || 0) + Number(value || 0)
  const byRank = {}
  for (const report of reports) for (const [band, values] of Object.entries(report.byRank)) {
    byRank[band] ||= {}
    for (const [key, value] of Object.entries(values)) byRank[band][key] = (byRank[band][key] || 0) + Number(value || 0)
  }
  const integrity = reports.slice(1).reduce((merged, report) => mergePartitionValues(merged, report.integrity, 'integrity'), reports[0].integrity)
  const diagnostics = reports.slice(1).reduce((merged, report) => mergePartitionValues(merged, report.diagnostics, 'diagnostics'), reports[0].diagnostics)
  // Recompute the binary headline from the merged rows; per-worker headlines cannot be summed
  // because unmapped MAL rows belong to the library, not to any partition.
  const headline = rowsVerdictHeadline(rows, {
    unmapped: first.library?.malRows != null && rows.length === Number(first.library?.entries)
      ? Number(first.library.noEquivalentMalRows || 0) + Number(first.library.ambiguousMalRows || 0)
      : 0
  })
  const merged = {
    ...first,
    generatedAt: new Date().toISOString(),
    counts,
    byRank,
    rows,
    diagnostics,
    integrity,
    cohort: { ...first.cohort, idsFile: null, entries: rows.length },
    run: {
      ...first.run,
      allPickerSelectionsFileManifestVerified: reports.every(report => report.run.allPickerSelectionsFileManifestVerified),
      allPickerSelectionsRuntimeFileMappingVerified: reports.every(report => report.run.allPickerSelectionsRuntimeFileMappingVerified),
      parallelReplay: { version: 'parallel-diagnostic-replay-v1', workers: reports.length, workerIds }
    },
    metrics: {
      ...first.metrics,
      eligibleTargetCoverage: rate(counts.eligible, first.library.malRows ?? first.library.entries),
      eligibleMappedTargetCoverage: rate(counts.eligible, rows.length),
      stressProfileSelectionCoverage: rate(counts.selected, counts.eligible),
      noSelectionCoverage: rate(counts.noSelection, counts.eligible),
      certifiedPickCoverage: rate(counts.certifiedSelections, counts.eligible),
      certifiedSelectionPrecision: rate(counts.certifiedSelections, counts.selected),
      passOfReachable: rate(headline.pass, headline.reachable)
    },
    unreachable: headline.unreachable,
    verdicts: {
      version: headline.version,
      pass: headline.pass,
      notPass: headline.notPass,
      reachable: headline.reachable,
      unreachableTotal: headline.unreachableTotal,
      unmappedMalRows: headline.unreachable.unmapped || 0,
      notPassByGroup: headline.notPassByGroup,
      possiblyInaccurate: headline.possiblyInaccurate,
      possiblyInaccurateByGroup: headline.possiblyInaccurateByGroup
    },
    possiblyInaccurateShows: reports.flatMap(report => report.possiblyInaccurateShows || []).sort((a, b) => Number(a.id) - Number(b.id)),
    // A worker can only preserve readiness if every worker did. The explicit fast-read marker
    // is already present in integrity.runManifestIssues, so this can never silently certify.
    frozenEvidenceReady: reports.every(report => report.frozenEvidenceReady),
    strictReady: false
  }
  return merged
}

async function runWorker (args, ids, tempDir, index) {
  const idsPath = path.join(tempDir, `ids-${index}.json`)
  const outPath = path.join(tempDir, `report-${index}.json`)
  fs.writeFileSync(idsPath, JSON.stringify(ids))
  const childArgs = [
    '--import', './scripts/shiru-node-hooks.mjs', '--experimental-default-type=module', reportScript,
    '--dir', args.dir, '--library', args.library, '--format', args.format,
    '--read-only', '--allow-stale-source', '--fast-read', '--ids-file', idsPath, '--out', outPath
  ]
  if (args.requireMalUniverse) childArgs.push('--require-mal-universe')
  if (args.expect != null) childArgs.push('--expect', String(args.expect))
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, childArgs, { cwd: root, stdio: 'inherit', windowsHide: false })
    child.on('error', reject)
    child.on('exit', (code, signal) => signal ? reject(new Error(`parallel_worker_signal:${signal}`)) : resolve(code))
  })
  if (exitCode !== 0 && exitCode !== 2) throw new Error(`parallel_worker_failed:${index}:${exitCode}`)
  if (!fs.existsSync(outPath)) throw new Error(`parallel_worker_report_missing:${index}`)
  return { report: readJson(outPath), outPath, exitCode }
}

const args = parseArgs(process.argv.slice(2))
const library = readJson(args.library)
const entries = Array.isArray(library.entries) ? library.entries : []
const sourceIds = args.idsFile ? readJson(args.idsFile) : entries.filter(entry => entry.format === args.format).map(entry => Number(entry.id))
if (!Array.isArray(sourceIds) || sourceIds.length === 0 || sourceIds.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('invalid_parallel_ids')
const uniqueIds = [...new Set(sourceIds)]
const partitions = [[], []]
uniqueIds.forEach((id, index) => partitions[index % partitions.length].push(id))
// Keep worker outputs on the checkout's volume. The report's read-only containment guard uses
// path.relative, which cannot express a parent path across Windows drive letters.
const tempDir = fs.mkdtempSync(path.join(root, '.local', 'shiru-parallel-report-'))
try {
  const results = await Promise.all(partitions.map((ids, index) => runWorker(args, ids, tempDir, index)))
  const merged = mergeReports(results.map(result => result.report), partitions.map(ids => ids.length))
  fs.mkdirSync(path.dirname(args.out), { recursive: true })
  const staged = `${args.out}.${process.pid}.tmp`
  fs.writeFileSync(staged, JSON.stringify(merged, null, 2))
  fs.renameSync(staged, args.out)
  console.log(`parallel diagnostic report written: ${args.out}`)
  for (const headlineLine of formatHeadline(rowsVerdictHeadline(merged.rows, { unmapped: merged.verdicts.unmappedMalRows }), { compact: true })) {
    console.log(headlineLine)
  }
  console.log(`rows: ${merged.rows.length}; workers: ${results.length}; strict certification: NOT READY`)
  process.exitCode = 2
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true })
}
