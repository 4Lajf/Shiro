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
import {
  verifyBenchmarkAccepts,
  verifyBenchmarkCandidate,
  verifyBenchmarkTorrentManifest
} from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { seasonalManifestDeliverySelection } from '../common/modules/seasonal/grab/deliveryPlan.js'

const { default: parseTorrent } = await import('parse-torrent')

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const BENCHMARK_SCOPE = 'episode_one_modal_discovery_relaxed'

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

function exclusionStatus (record) {
  const status = String(record?.status || '').toLowerCase()
  const mediaStatus = String(record?.mediaStatus || '').toUpperCase()
  if (status === 'not_yet_released' || mediaStatus === 'NOT_YET_RELEASED') return 'not_yet_released'
  if (status === 'cancelled' || mediaStatus === 'CANCELLED') return 'cancelled'
  return null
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
const invalidLibraryEntries = entries
  .map((entry, index) => ({ entry, index }))
  .filter(({ entry }) => !Number.isFinite(Number(entry?.id)))
  .map(({ index }) => index)
const libraryIdCounts = new Map()
for (const entry of entries) {
  const id = Number(entry?.id)
  if (Number.isFinite(id)) libraryIdCounts.set(id, (libraryIdCounts.get(id) || 0) + 1)
}
const duplicateLibraryIds = [...libraryIdCounts.entries()]
  .filter(([, count]) => count > 1)
  .map(([id]) => id)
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
  schemaVersion: 4,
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
    scope: BENCHMARK_SCOPE,
    // Derived after the rows are replayed. This means the selected torrent metadata commits
    // to the exact files the client plans to fetch; it never claims media bytes were decoded.
    allPickerSelectionsFileManifestVerified: false
  },
  integrity: {
    invalidLibraryEntryIndexes: invalidLibraryEntries,
    duplicateLibraryIds,
    missingProbeIds: [],
    outOfCorpusProbeIds: [],
    malformedProbeFiles: malformed,
    rowIdMismatchIds: [],
    exclusionMismatchIds: [],
    legacyUnverifiedIds: [],
    missingTargetSnapshotIds: [],
    targetSnapshotMismatchIds: [],
    missingRawIdentityIds: [],
    missingAcceptedLedgerIds: [],
    acceptedLedgerCountMismatchIds: [],
    verificationReplayMismatchIds: [],
    queryPayloadMismatchIds: [],
    missingSelectionIds: [],
    selectionReplayMismatchIds: [],
    missingSelectedFileVerificationIds: [],
    selectedFileManifestHashMismatchIds: [],
    missingSelectedTorrentEvidenceIds: [],
    selectedTorrentEvidencePathInvalidIds: [],
    selectedTorrentEvidenceMissingIds: [],
    selectedTorrentEvidenceHashMismatchIds: [],
    selectedTorrentEvidenceSizeMismatchIds: [],
    selectedTorrentEvidenceParseFailureIds: [],
    selectedTorrentEvidenceManifestMismatchIds: [],
    selectedFileDeliveryPlanMismatchIds: [],
    selectedFileVerificationReplayMismatchIds: [],
    selectedFileTransportMismatchIds: [],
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
    selectedFileVerified: 0,
    selectedFileAmbiguous: 0,
    selectedFileContradicted: 0,
    selectedFileUnavailable: 0,
    selectedFileWholePackFallback: 0,
    matcherMiss: 0,
    officialUploadOnly: 0,
    indexEmpty: 0
  },
  byRank: {},
  strictReady: false
}

// A benchmark can continue across matcher and runtime changes. Rows are evaluated from their
// stored target, query ledger, and raw torrent evidence; a previous run manifest/fingerprint
// is only historical context and must not discard an entire long-running corpus. Rows outside
// the current library are reported but cannot affect this corpus's metrics.
for (const id of rows.keys()) if (!expectedIds.has(id)) summary.integrity.outOfCorpusProbeIds.push(id)

function sameJson (left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** Compare replayable evidence, not a release label that changed with the verifier code. */
function sameVerificationEvidence (left, right) {
  const withoutVersion = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const { version, ...evidence } = value
    return evidence
  }
  return sameJson(withoutVersion(left), withoutVersion(right))
}

function normalizeTorrentManifest (parsed) {
  const files = Array.isArray(parsed?.files)
    ? parsed.files.map((file) => ({
      path: String(file?.path || file?.name || '').replace(/\\/g, '/'),
      length: Number(file?.length)
    })).filter((file) => file.path)
    : []
  return {
    infoHash: String(parsed?.infoHash || '').trim().toLowerCase() || null,
    name: String(parsed?.name || '').trim() || null,
    files
  }
}

/** Re-derive the persisted manifest from raw metadata instead of trusting a JSON projection. */
async function replayTorrentEvidence (progressDir, fileRecord) {
  const stored = String(fileRecord?.torrentEvidencePath || '').replace(/\\/g, '/')
  if (!stored) return { ok: false, issue: 'missing' }
  if (path.isAbsolute(stored) || stored.split('/').some((part) => !part || part === '.' || part === '..')) {
    return { ok: false, issue: 'path_invalid' }
  }
  const base = path.resolve(progressDir)
  const evidencePath = path.resolve(base, ...stored.split('/'))
  const relative = path.relative(base, evidencePath)
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return { ok: false, issue: 'path_invalid' }
  }
  if (!fs.existsSync(evidencePath)) return { ok: false, issue: 'missing_file' }
  const bytes = fs.readFileSync(evidencePath)
  if (!/^[a-f0-9]{64}$/i.test(String(fileRecord?.torrentSha256 || '')) || sha256(bytes) !== fileRecord.torrentSha256) {
    return { ok: false, issue: 'hash_mismatch' }
  }
  if (Number(fileRecord?.torrentBytes) !== bytes.byteLength) return { ok: false, issue: 'size_mismatch' }
  try {
    const manifest = normalizeTorrentManifest(await parseTorrent(bytes))
    if (!sameJson(manifest, fileRecord.manifest)) return { ok: false, issue: 'manifest_mismatch' }
  } catch (_) {
    return { ok: false, issue: 'parse_failure' }
  }
  return { ok: true }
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
  if (Number(row.id) !== id) summary.integrity.rowIdMismatchIds.push(id)
  const libraryExclusion = exclusionStatus(entry)
  const rowExclusion = exclusionStatus(row)
  if (libraryExclusion !== rowExclusion) summary.integrity.exclusionMismatchIds.push(id)
  if (row.torrentioSkipped) summary.integrity.skippedTransportIds.push(id)
  // The frozen MAL corpus, not mutable probe output, owns the denominator. Otherwise a
  // broken/edited row could turn a hard target into "cancelled" and quietly improve the rate.
  if (libraryExclusion) {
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
    Number(target.nextEpisode) !== Number(row.episode)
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
  if (row.benchmarkScope !== BENCHMARK_SCOPE) {
    summary.integrity.scopeMismatchIds.push(id)
  }
  if (!Array.isArray(row.queriesBudget) || row.queryPayloadSha256 !== sha256(JSON.stringify(row.queriesBudget))) {
    summary.integrity.queryPayloadMismatchIds.push(id)
  }
  if (!verification) {
    summary.integrity.legacyUnverifiedIds.push(id)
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
    !Array.isArray(row.queriesBudget) ||
    row.queryPayloadSha256 !== sha256(JSON.stringify(row.queriesBudget)) ||
    row.benchmarkScope !== BENCHMARK_SCOPE
  ) continue

  const nonSeadexLedgerCount = ledger.filter((candidate) => !candidate?.seadex).length
  if (Number(row.nonSeadexCount) !== nonSeadexLedgerCount || verification.candidates?.length !== ledger.length) {
    summary.integrity.acceptedLedgerCountMismatchIds.push(id)
    continue
  }
  const replayed = verifyBenchmarkAccepts(ledger, target)
  if (!sameVerificationEvidence(verification, replayed)) {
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

    const fileRecord = selection.selectedFileVerification
    if (!fileRecord) {
      summary.integrity.missingSelectedFileVerificationIds.push(id)
      continue
    }
    const manifestSha256 = fileRecord.manifest ? sha256(JSON.stringify(fileRecord.manifest)) : null
    if (fileRecord.manifestSha256 !== manifestSha256) {
      summary.integrity.selectedFileManifestHashMismatchIds.push(id)
      continue
    }
    if (
      (!!fileRecord.manifest && fileRecord.fetchStatus !== 'fetched') ||
      (!fileRecord.manifest && fileRecord.fetchStatus === 'fetched')
    ) {
      summary.integrity.selectedFileTransportMismatchIds.push(id)
      continue
    }
    if (fileRecord.manifest) {
      const evidenceReplay = await replayTorrentEvidence(args.dir, fileRecord)
      if (!evidenceReplay.ok) {
        const target = {
          missing: summary.integrity.missingSelectedTorrentEvidenceIds,
          path_invalid: summary.integrity.selectedTorrentEvidencePathInvalidIds,
          missing_file: summary.integrity.selectedTorrentEvidenceMissingIds,
          hash_mismatch: summary.integrity.selectedTorrentEvidenceHashMismatchIds,
          size_mismatch: summary.integrity.selectedTorrentEvidenceSizeMismatchIds,
          parse_failure: summary.integrity.selectedTorrentEvidenceParseFailureIds,
          manifest_mismatch: summary.integrity.selectedTorrentEvidenceManifestMismatchIds
        }[evidenceReplay.issue]
        if (target) target.push(id)
        else summary.integrity.selectedTorrentEvidenceParseFailureIds.push(id)
        continue
      }
    }
    const delivery = seasonalManifestDeliverySelection(target, selected.title || '', fileRecord.manifest, {
      resolvedEpisode: selected?.matchedEpisode
    })
    if (
      !sameJson(fileRecord.deliveryPlan, delivery.deliveryPlan) ||
      !sameJson(fileRecord.deliverySelectedFileIndexes, delivery.selectedFileIndexes) ||
      fileRecord.deliveryWholePackFallback !== delivery.wholePackFallback
    ) {
      summary.integrity.selectedFileDeliveryPlanMismatchIds.push(id)
      continue
    }
    const fileReplay = verifyBenchmarkTorrentManifest(selected, target, fileRecord.manifest, delivery)
    if (!sameVerificationEvidence(fileRecord.verification, fileReplay)) {
      summary.integrity.selectedFileVerificationReplayMismatchIds.push(id)
      continue
    }
    if (fileReplay.verdict === 'verified') summary.counts.selectedFileVerified++
    else if (fileReplay.verdict === 'contradicted') summary.counts.selectedFileContradicted++
    else if (fileReplay.verdict === 'unavailable') summary.counts.selectedFileUnavailable++
    else summary.counts.selectedFileAmbiguous++
    if (fileRecord.deliveryWholePackFallback) summary.counts.selectedFileWholePackFallback++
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
  // Metadata-only modal safety: every accepted tracker row has literal identity/episode proof.
  confirmedCleanPct: pct(summary.counts.confirmedClean, summary.counts.eligible),
  // A less strict availability signal: at least one proven candidate, even if other accepts
  // remain ambiguous. Never label this "all matches verified".
  verifiedAvailabilityPct: pct(summary.counts.verifiedAvailability, summary.counts.eligible),
  matcherAcceptedPct: pct(summary.counts.matcherAccepted, summary.counts.eligible),
  // Stronger than either title metric: the picker chose a hash-pinned torrent whose actual
  // selected video file(s) independently name the frozen target and episode.
  pickerFileVerifiedPct: pct(summary.counts.selectedFileVerified, summary.counts.eligible),
  pickerFileVerifiedOfSelectionsPct: pct(summary.counts.selectedFileVerified, summary.counts.selected)
}

summary.run.allPickerSelectionsFileManifestVerified =
  summary.counts.selected > 0 && summary.counts.selectedFileVerified === summary.counts.selected

const integrityFailures =
  summary.library.expected != null && summary.library.expected !== summary.library.entries ||
  summary.integrity.invalidLibraryEntryIndexes.length > 0 ||
  summary.integrity.duplicateLibraryIds.length > 0 ||
  summary.integrity.missingProbeIds.length > 0 ||
  summary.integrity.malformedProbeFiles.length > 0 ||
  summary.integrity.rowIdMismatchIds.length > 0 ||
  summary.integrity.exclusionMismatchIds.length > 0 ||
  summary.integrity.legacyUnverifiedIds.length > 0 ||
  summary.integrity.missingTargetSnapshotIds.length > 0 ||
  summary.integrity.targetSnapshotMismatchIds.length > 0 ||
  summary.integrity.missingRawIdentityIds.length > 0 ||
  summary.integrity.missingAcceptedLedgerIds.length > 0 ||
  summary.integrity.acceptedLedgerCountMismatchIds.length > 0 ||
  summary.integrity.verificationReplayMismatchIds.length > 0 ||
  summary.integrity.queryPayloadMismatchIds.length > 0 ||
  summary.integrity.missingSelectionIds.length > 0 ||
  summary.integrity.selectionReplayMismatchIds.length > 0 ||
  summary.integrity.missingSelectedFileVerificationIds.length > 0 ||
  summary.integrity.selectedFileManifestHashMismatchIds.length > 0 ||
  summary.integrity.missingSelectedTorrentEvidenceIds.length > 0 ||
  summary.integrity.selectedTorrentEvidencePathInvalidIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceMissingIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceHashMismatchIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceSizeMismatchIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceParseFailureIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceManifestMismatchIds.length > 0 ||
  summary.integrity.selectedFileDeliveryPlanMismatchIds.length > 0 ||
  summary.integrity.selectedFileVerificationReplayMismatchIds.length > 0 ||
  summary.integrity.selectedFileTransportMismatchIds.length > 0 ||
  summary.integrity.scopeMismatchIds.length > 0 ||
  summary.integrity.skippedTransportIds.length > 0
const truthFailures =
  summary.counts.unsafeAccept > 0 ||
  summary.counts.ambiguousOnly > 0 ||
  summary.counts.confirmedWithAmbiguous > 0 ||
  summary.counts.selectedFileAmbiguous > 0 ||
  summary.counts.selectedFileContradicted > 0 ||
  summary.counts.selectedFileUnavailable > 0
summary.strictReady = !integrityFailures && !truthFailures

const line = (label, value) => console.log(`${label.padEnd(31)} ${value}`)
console.log('Shiru seasonal benchmark verification')
line('corpus', summary.corpus)
line('library', `${summary.library.entries} entries · sha256 ${summary.library.sha256.slice(0, 12)}`)
line('scope', summary.run.scope || 'MISSING')
line('eligible torrent targets', summary.counts.eligible)
line('matcher accepted (not proof)', `${summary.counts.matcherAccepted} (${summary.metrics.matcherAcceptedPct}%)`)
line('metadata-clean modal coverage', `${summary.counts.confirmedClean} (${summary.metrics.confirmedCleanPct}%)`)
line('metadata-verified availability', `${summary.counts.verifiedAvailability} (${summary.metrics.verifiedAvailabilityPct}%)`)
line('picker selections', `${summary.counts.selectedVerified}/${summary.counts.selected} metadata-verified`)
line('ambiguous picker selections', summary.counts.selectedAmbiguous)
line('contradicted picker selections', summary.counts.selectedContradicted)
line('file-proven picker coverage', `${summary.counts.selectedFileVerified} (${summary.metrics.pickerFileVerifiedPct}%)`)
line('file-proven picker selections', `${summary.counts.selectedFileVerified}/${summary.counts.selected} (${summary.metrics.pickerFileVerifiedOfSelectionsPct}%)`)
line('ambiguous picker file proofs', summary.counts.selectedFileAmbiguous)
line('contradicted picker file proofs', summary.counts.selectedFileContradicted)
line('unavailable picker file proofs', summary.counts.selectedFileUnavailable)
line('whole-pack picker fallbacks', summary.counts.selectedFileWholePackFallback)
line('ambiguous accepted entries', summary.counts.ambiguousOnly + summary.counts.confirmedWithAmbiguous)
line('contradicted accepted entries', summary.counts.unsafeAccept)
line('official-upload-only entries', summary.counts.officialUploadOnly)
line('missing probe rows', summary.integrity.missingProbeIds.length)
line('out-of-corpus probe rows', summary.integrity.outOfCorpusProbeIds.length)
line('legacy unverified rows', summary.integrity.legacyUnverifiedIds.length)
line('library/row identity failures', summary.integrity.invalidLibraryEntryIndexes.length + summary.integrity.duplicateLibraryIds.length + summary.integrity.rowIdMismatchIds.length)
line('exclusion consistency failures', summary.integrity.exclusionMismatchIds.length)
line('identity snapshot failures', summary.integrity.missingRawIdentityIds.length + summary.integrity.targetSnapshotMismatchIds.length)
line('ledger/replay failures', summary.integrity.acceptedLedgerCountMismatchIds.length + summary.integrity.verificationReplayMismatchIds.length)
line('selection replay failures', summary.integrity.missingSelectionIds.length + summary.integrity.selectionReplayMismatchIds.length)
line(
  'file-proof replay failures',
  summary.integrity.missingSelectedFileVerificationIds.length +
    summary.integrity.selectedFileManifestHashMismatchIds.length +
    summary.integrity.missingSelectedTorrentEvidenceIds.length +
    summary.integrity.selectedTorrentEvidencePathInvalidIds.length +
    summary.integrity.selectedTorrentEvidenceMissingIds.length +
    summary.integrity.selectedTorrentEvidenceHashMismatchIds.length +
    summary.integrity.selectedTorrentEvidenceSizeMismatchIds.length +
    summary.integrity.selectedTorrentEvidenceParseFailureIds.length +
    summary.integrity.selectedTorrentEvidenceManifestMismatchIds.length +
    summary.integrity.selectedFileDeliveryPlanMismatchIds.length +
    summary.integrity.selectedFileVerificationReplayMismatchIds.length +
    summary.integrity.selectedFileTransportMismatchIds.length
)
line('query payload failures', summary.integrity.queryPayloadMismatchIds.length)
line('transport-skipped rows', summary.integrity.skippedTransportIds.length)
console.log(`strict certification: ${summary.strictReady ? 'READY' : 'NOT READY'}`)
if (!summary.strictReady) {
  console.log('Do not call this a verified user-delivery result. Resolve every integrity, ambiguity, and contradiction first.')
} else {
  console.log('This certifies stored row evidence for the first-episode relaxed-discovery scope and hash-pinned torrent file manifests for picker selections. It does not download or decode media bytes.')
}

if (args.out) fs.writeFileSync(args.out, JSON.stringify(summary, null, 2))
if (args.strict && !summary.strictReady) process.exitCode = 2
