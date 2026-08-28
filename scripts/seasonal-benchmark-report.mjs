/**
 * Produce a conservative, auditable report for a seasonal coverage corpus.
 *
 * This is intentionally separate from the live progress display. Progress may say how far a
 * sweep has got; this report says whether its accepted rows are independently verified enough
 * to make a public coverage claim.
 *
 * Usage:
 *   node scripts/seasonal-benchmark-report.mjs --dir .local/downloads/mal-top-1000 --expect 1000 --strict
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BENCHMARK_VERIFIER_VERSION, verifyBenchmarkAccepts, verifyBenchmarkCandidate } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import {
  BENCHMARK_PRODUCTION_SOURCE_ROOTS,
  BENCHMARK_RUNTIME_SOURCE_PATHS,
  sourcePathsSha256
} from './benchmark-source-digest.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const verifierSourcePath = path.join(root, 'common', 'modules', 'seasonal', 'grab', 'benchmarkVerifier.js')
const auditSourcePath = path.join(root, '.local', 'scripts', 'library-search-audit.mjs')
const packageJsonPath = path.join(root, 'package.json')
const pnpmLockPath = path.join(root, 'pnpm-lock.yaml')

function parseArgs (argv) {
  const out = { dir: '', library: '', expect: 0, out: '', strict: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dir') out.dir = path.resolve(argv[++i] || '')
    else if (arg === '--library') out.library = path.resolve(argv[++i] || '')
    else if (arg === '--expect') out.expect = Math.max(0, Number(argv[++i]) || 0)
    else if (arg === '--out') out.out = path.resolve(argv[++i] || '')
    else if (arg === '--strict') out.strict = true
  }
  if (!out.dir) throw new Error('usage: --dir <benchmark directory> [--library <path>] [--expect N] [--strict]')
  return out
}

function sha256File (file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function sha256 (value) {
  return createHash('sha256').update(value).digest('hex')
}

function resolveLibrary (dir, supplied) {
  if (supplied) return supplied
  const candidates = fs.readdirSync(dir)
    .filter((file) => /^library-.*\.json$/i.test(file))
    .map((file) => path.join(dir, file))
  if (candidates.length !== 1) {
    throw new Error(`expected exactly one library-*.json under ${dir}; pass --library explicitly`)
  }
  return candidates[0]
}

function readJson (file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function pct (n, d) {
  return d > 0 ? Number((100 * n / d).toFixed(3)) : null
}

function isExcluded (row) {
  const mediaStatus = String(row?.mediaStatus || '').toUpperCase()
  return row?.status === 'not_yet_released' || row?.status === 'cancelled' ||
    mediaStatus === 'NOT_YET_RELEASED' || mediaStatus === 'CANCELLED'
}

function rankBand (rank) {
  if (!Number.isFinite(rank)) return 'unranked'
  if (rank <= 100) return '1-100'
  if (rank <= 500) return '101-500'
  if (rank <= 1000) return '501-1000'
  return '1001+'
}

const args = parseArgs(process.argv.slice(2))
const libraryPath = resolveLibrary(args.dir, args.library)
const library = readJson(libraryPath)
const entries = Array.isArray(library.entries) ? library.entries : []
if (!entries.length) throw new Error(`library has no entries: ${libraryPath}`)
const librarySha256 = sha256File(libraryPath)
const manifestPath = path.join(args.dir, 'benchmark-manifest.json')
let manifest = null
let manifestReadError = null
if (fs.existsSync(manifestPath)) {
  try {
    manifest = readJson(manifestPath)
  } catch (error) {
    manifestReadError = String(error?.message || error)
  }
}

const expectedIds = new Set(entries.map((entry) => Number(entry.id)).filter(Number.isFinite))
const rows = new Map()
const malformed = []
for (const file of fs.readdirSync(args.dir)) {
  const match = /^probe-(\d+)\.json$/i.exec(file)
  if (!match) continue
  const id = Number(match[1])
  try {
    const row = readJson(path.join(args.dir, file))
    rows.set(id, row)
  } catch (error) {
    malformed.push({ file, error: String(error?.message || error) })
  }
}

const summary = {
  schemaVersion: 1,
  verifierVersion: BENCHMARK_VERIFIER_VERSION,
  generatedAt: new Date().toISOString(),
  corpus: path.basename(args.dir),
  library: {
    path: path.relative(root, libraryPath) || libraryPath,
    sha256: librarySha256,
    entries: entries.length,
    expected: args.expect || null,
    sourceExportedAt: library.exportedAt || null
  },
  run: {
    scope: manifest?.scope || null,
    manifestFingerprint: manifest?.fingerprint || null,
    // This verifier proves frozen metadata identity and stated episode/pack range. It does
    // not inspect torrent bytes or the downloader's selected files, which remain a separate
    // delivery-verification layer.
    deliveryFilesVerified: false
  },
  integrity: {
    missingManifest: !manifest,
    manifestReadError,
    manifestIssues: [],
    missingProbeIds: [],
    unknownProbeIds: [],
    malformedProbeFiles: malformed,
    legacyUnverifiedIds: [],
    verifierVersionMismatchIds: [],
    manifestMismatchIds: [],
    missingTargetSnapshotIds: [],
    targetSnapshotMismatchIds: [],
    missingRawIdentityIds: [],
    missingAcceptedLedgerIds: [],
    acceptedLedgerCountMismatchIds: [],
    verificationReplayMismatchIds: [],
    queryPayloadMismatchIds: [],
    missingSelectionIds: [],
    selectionReplayMismatchIds: [],
    scopeMismatchIds: [],
    skippedTransportIds: []
  },
  counts: {
    total: entries.length,
    excluded: 0,
    eligible: 0,
    matcherAccepted: 0,
    confirmedClean: 0,
    verifiedAvailability: 0,
    confirmedWithAmbiguous: 0,
    ambiguousOnly: 0,
    unsafeAccept: 0,
    noTorrentAccept: 0,
    selected: 0,
    selectedVerified: 0,
    selectedAmbiguous: 0,
    selectedContradicted: 0,
    matcherMiss: 0,
    officialUploadOnly: 0,
    indexEmpty: 0
  },
  byRank: {},
  strictReady: false
}

if (manifest) {
  if (!manifest.fingerprint) summary.integrity.manifestIssues.push('missing_fingerprint')
  // The harness derives `fingerprint` from the manifest's own frozen fields. Re-deriving it
  // here is what makes the rest of the manifest evidence rather than an assertion: without
  // it, editing `policy` or `targetBuilderVersion` by hand and keeping the old fingerprint
  // would leave every per-row fingerprint check still passing.
  else {
    const { fingerprint, createdAt, ...frozen } = manifest
    if (sha256(JSON.stringify(frozen)) !== fingerprint) {
      summary.integrity.manifestIssues.push('manifest_fingerprint_self_mismatch')
    }
  }
  if (manifest.library?.sha256 !== librarySha256) summary.integrity.manifestIssues.push('library_sha256_mismatch')
  if (Number(manifest.library?.entries) !== entries.length) summary.integrity.manifestIssues.push('library_entry_count_mismatch')
  if (manifest.verifierVersion !== BENCHMARK_VERIFIER_VERSION) summary.integrity.manifestIssues.push('verifier_version_mismatch')
  if (manifest.scope !== 'episode_one_modal_discovery_relaxed') summary.integrity.manifestIssues.push('unexpected_or_missing_scope')
  if (manifest.sources?.verifierSha256 !== sha256File(verifierSourcePath)) summary.integrity.manifestIssues.push('verifier_source_sha256_mismatch')
  if (!fs.existsSync(auditSourcePath) || manifest.sources?.auditSha256 !== sha256File(auditSourcePath)) {
    summary.integrity.manifestIssues.push('audit_source_sha256_mismatch')
  }
  if (manifest.sources?.packageJsonSha256 !== sha256File(packageJsonPath)) {
    summary.integrity.manifestIssues.push('package_json_sha256_mismatch')
  }
  const currentLockSha256 = fs.existsSync(pnpmLockPath) ? sha256File(pnpmLockPath) : null
  if (manifest.sources?.pnpmLockSha256 !== currentLockSha256) {
    summary.integrity.manifestIssues.push('pnpm_lock_sha256_mismatch')
  }
  // The harness records what the matcher, parsers and host mappers looked like while it ran.
  // Recording it is only half the guarantee: without re-checking here, a report generated
  // after an edit would certify rows produced by code that no longer exists. A digest the
  // harness never wrote is treated as a mismatch too, so a pre-freeze manifest cannot pass by
  // simply omitting the field.
  if (manifest.sources?.productionSourceTreeSha256 !== sourcePathsSha256(root, BENCHMARK_PRODUCTION_SOURCE_ROOTS)) {
    summary.integrity.manifestIssues.push('production_source_tree_sha256_mismatch')
  }
  if (manifest.sources?.runtimeSourceTreeSha256 !== sourcePathsSha256(root, BENCHMARK_RUNTIME_SOURCE_PATHS)) {
    summary.integrity.manifestIssues.push('runtime_source_tree_sha256_mismatch')
  }
}

for (const id of rows.keys()) if (!expectedIds.has(id)) summary.integrity.unknownProbeIds.push(id)

function sameJson (left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

for (const entry of entries) {
  const id = Number(entry.id)
  const row = rows.get(id)
  const rank = Number(entry.malRank)
  const band = rankBand(rank)
  summary.byRank[band] ||= { eligible: 0, confirmedClean: 0, verifiedAvailability: 0, ambiguous: 0, unsafe: 0, miss: 0 }
  if (!row) {
    summary.integrity.missingProbeIds.push(id)
    continue
  }
  if (row.torrentioSkipped) summary.integrity.skippedTransportIds.push(id)
  if (isExcluded(row)) {
    summary.counts.excluded++
    continue
  }

  summary.counts.eligible++
  summary.byRank[band].eligible++
  const verification = row.verification
  const target = row.targetSnapshot
  const ledger = Array.isArray(row.acceptedLedger) ? row.acceptedLedger : null
  const selection = row.productionSelection
  if (!target) summary.integrity.missingTargetSnapshotIds.push(id)
  else if (
    Number(target.anilistId) !== id ||
    Number(target.nextEpisode) !== Number(row.episode) ||
    target.builderVersion !== manifest?.targetBuilderVersion
  ) {
    summary.integrity.targetSnapshotMismatchIds.push(id)
  }
  if (!Array.isArray(target?.rawSearchTitles) || target.rawSearchTitles.length === 0) {
    summary.integrity.missingRawIdentityIds.push(id)
  }
  if (!selection || selection.picker !== 'pickAcceptableRelease') {
    summary.integrity.missingSelectionIds.push(id)
  }
  if (!ledger) summary.integrity.missingAcceptedLedgerIds.push(id)
  if (manifest && row.runManifestFingerprint !== manifest.fingerprint) {
    summary.integrity.manifestMismatchIds.push(id)
  }
  if (row.benchmarkScope !== manifest?.scope || row.benchmarkScope !== 'episode_one_modal_discovery_relaxed') {
    summary.integrity.scopeMismatchIds.push(id)
  }
  if (!Array.isArray(row.queriesBudget) || row.queryPayloadSha256 !== sha256(JSON.stringify(row.queriesBudget))) {
    summary.integrity.queryPayloadMismatchIds.push(id)
  }
  if (!verification) {
    summary.integrity.legacyUnverifiedIds.push(id)
    continue
  }
  if (verification.version !== BENCHMARK_VERIFIER_VERSION) {
    summary.integrity.verifierVersionMismatchIds.push(id)
    continue
  }
  if (
    !target ||
    !ledger ||
    !selection ||
    !Array.isArray(target.rawSearchTitles) ||
    target.rawSearchTitles.length === 0 ||
    Number(target.anilistId) !== id ||
    Number(target.nextEpisode) !== Number(row.episode) ||
    (manifest && row.runManifestFingerprint !== manifest.fingerprint) ||
    !Array.isArray(row.queriesBudget) ||
    row.queryPayloadSha256 !== sha256(JSON.stringify(row.queriesBudget)) ||
    row.benchmarkScope !== manifest?.scope ||
    row.benchmarkScope !== 'episode_one_modal_discovery_relaxed'
  ) continue

  const nonSeadexLedgerCount = ledger.filter((candidate) => !candidate?.seadex).length
  if (Number(row.nonSeadexCount) !== nonSeadexLedgerCount || verification.candidates?.length !== ledger.length) {
    summary.integrity.acceptedLedgerCountMismatchIds.push(id)
    continue
  }
  const replayed = verifyBenchmarkAccepts(ledger, target)
  if (!sameJson(verification, replayed)) {
    summary.integrity.verificationReplayMismatchIds.push(id)
    continue
  }

  if (selection.ok) {
    const selected = selection.selected
    const selectionReplay = selected ? verifyBenchmarkCandidate(selected, target) : null
    if (!selected || !sameJson(selection.verification, selectionReplay)) {
      summary.integrity.selectionReplayMismatchIds.push(id)
      continue
    }
    summary.counts.selected++
    if (selectionReplay.verdict === 'verified') summary.counts.selectedVerified++
    else if (selectionReplay.verdict === 'contradicted') summary.counts.selectedContradicted++
    else summary.counts.selectedAmbiguous++
  }

  if (nonSeadexLedgerCount > 0) summary.counts.matcherAccepted++

  const verdict = replayed.entryVerdict
  if (verdict === 'confirmed_clean') {
    summary.counts.confirmedClean++
    summary.counts.verifiedAvailability++
    summary.byRank[band].confirmedClean++
    summary.byRank[band].verifiedAvailability++
  } else if (verdict === 'confirmed_with_ambiguous') {
    summary.counts.confirmedWithAmbiguous++
    summary.counts.verifiedAvailability++
    summary.byRank[band].verifiedAvailability++
    summary.byRank[band].ambiguous++
  } else if (verdict === 'ambiguous_only') {
    summary.counts.ambiguousOnly++
    summary.byRank[band].ambiguous++
  } else if (verdict === 'unsafe_accept') {
    summary.counts.unsafeAccept++
    summary.byRank[band].unsafe++
  } else {
    summary.counts.noTorrentAccept++
    if (row.status === 'official_upload') summary.counts.officialUploadOnly++
    else if (row.status === 'index_empty') summary.counts.indexEmpty++
    else if (row.status === 'miss') {
      summary.counts.matcherMiss++
      summary.byRank[band].miss++
    }
  }
}

summary.metrics = {
  // The number safe to describe as confirmed torrent coverage. It excludes official uploads,
  // unresolved candidates, and entries whose matcher accepted even one contradicted release.
  confirmedCleanPct: pct(summary.counts.confirmedClean, summary.counts.eligible),
  // A less strict availability signal: at least one proven candidate, even if other accepts
  // remain ambiguous. Never label this "all matches verified".
  verifiedAvailabilityPct: pct(summary.counts.verifiedAvailability, summary.counts.eligible),
  matcherAcceptedPct: pct(summary.counts.matcherAccepted, summary.counts.eligible)
}

const integrityFailures =
  summary.library.expected != null && summary.library.expected !== summary.library.entries ||
  summary.integrity.missingManifest ||
  summary.integrity.manifestReadError != null ||
  summary.integrity.manifestIssues.length > 0 ||
  summary.integrity.missingProbeIds.length > 0 ||
  summary.integrity.unknownProbeIds.length > 0 ||
  summary.integrity.malformedProbeFiles.length > 0 ||
  summary.integrity.legacyUnverifiedIds.length > 0 ||
  summary.integrity.verifierVersionMismatchIds.length > 0 ||
  summary.integrity.manifestMismatchIds.length > 0 ||
  summary.integrity.missingTargetSnapshotIds.length > 0 ||
  summary.integrity.targetSnapshotMismatchIds.length > 0 ||
  summary.integrity.missingRawIdentityIds.length > 0 ||
  summary.integrity.missingAcceptedLedgerIds.length > 0 ||
  summary.integrity.acceptedLedgerCountMismatchIds.length > 0 ||
  summary.integrity.verificationReplayMismatchIds.length > 0 ||
  summary.integrity.queryPayloadMismatchIds.length > 0 ||
  summary.integrity.missingSelectionIds.length > 0 ||
  summary.integrity.selectionReplayMismatchIds.length > 0 ||
  summary.integrity.scopeMismatchIds.length > 0 ||
  summary.integrity.skippedTransportIds.length > 0
const truthFailures =
  summary.counts.unsafeAccept > 0 ||
  summary.counts.ambiguousOnly > 0 ||
  summary.counts.confirmedWithAmbiguous > 0 ||
  summary.counts.selectedAmbiguous > 0 ||
  summary.counts.selectedContradicted > 0
summary.strictReady = !integrityFailures && !truthFailures

const line = (label, value) => console.log(`${label.padEnd(31)} ${value}`)
console.log('Shiru seasonal benchmark verification')
line('corpus', summary.corpus)
line('library', `${summary.library.entries} entries · sha256 ${summary.library.sha256.slice(0, 12)}`)
line('scope', summary.run.scope || 'MISSING')
line('run manifest', summary.run.manifestFingerprint ? summary.run.manifestFingerprint.slice(0, 12) : 'MISSING')
line('eligible torrent targets', summary.counts.eligible)
line('matcher accepted (not proof)', `${summary.counts.matcherAccepted} (${summary.metrics.matcherAcceptedPct}%)`)
line('metadata-confirmed coverage', `${summary.counts.confirmedClean} (${summary.metrics.confirmedCleanPct}%)`)
line('metadata-verified availability', `${summary.counts.verifiedAvailability} (${summary.metrics.verifiedAvailabilityPct}%)`)
line('picker selections', `${summary.counts.selectedVerified}/${summary.counts.selected} metadata-verified`)
line('ambiguous picker selections', summary.counts.selectedAmbiguous)
line('contradicted picker selections', summary.counts.selectedContradicted)
line('ambiguous accepted entries', summary.counts.ambiguousOnly + summary.counts.confirmedWithAmbiguous)
line('contradicted accepted entries', summary.counts.unsafeAccept)
line('official-upload-only entries', summary.counts.officialUploadOnly)
line('missing probe rows', summary.integrity.missingProbeIds.length)
line('legacy unverified rows', summary.integrity.legacyUnverifiedIds.length)
line('identity snapshot failures', summary.integrity.missingRawIdentityIds.length + summary.integrity.targetSnapshotMismatchIds.length)
line('ledger/replay failures', summary.integrity.acceptedLedgerCountMismatchIds.length + summary.integrity.verificationReplayMismatchIds.length)
line('selection replay failures', summary.integrity.missingSelectionIds.length + summary.integrity.selectionReplayMismatchIds.length)
line('query payload failures', summary.integrity.queryPayloadMismatchIds.length)
line('transport-skipped rows', summary.integrity.skippedTransportIds.length)
line('manifest/source freeze', summary.integrity.manifestIssues.length ? summary.integrity.manifestIssues.join(', ') : 'intact')
console.log(`strict certification: ${summary.strictReady ? 'READY' : 'NOT READY'}`)
if (!summary.strictReady) {
  console.log('Do not call this a verified user-delivery result. Resolve every integrity, ambiguity, and contradiction first.')
} else {
  console.log('This certifies frozen metadata identity for the first-episode relaxed-discovery scope only; it does not certify torrent file contents.')
}

if (args.out) fs.writeFileSync(args.out, JSON.stringify(summary, null, 2))
if (args.strict && !summary.strictReady) process.exitCode = 2
