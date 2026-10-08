/** Offline diagnostic: inspect only exact raw-metadata-backed picks after a saved delivery cap. */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { readRetainedManifest } from './tv-retained-metadata-index.mjs'

const root = path.resolve(process.cwd())
const out = process.argv[2] && path.resolve(process.argv[2])
if (!out || fs.existsSync(out)) throw new Error('Usage: node --import scripts/shiru-node-hooks.mjs scripts/benchmark-top1000-post-cap-ab.mjs <new-report.json>')
const base = path.join(root, '.local/tv-remediation-2026-09-09')
const ledgerFile = path.join(base, 'full-mal-ledger-after-no-files-three-v1.json')
const indexFile = path.join(base, 'retained-raw-metadata-index-v1.json')
const priorMovieABFile = path.join(base, 'no-files-movie-supplement-ab-v1.json')
const sha = value => createHash('sha256').update(value).digest('hex')
const read = file => JSON.parse(fs.readFileSync(file))
let blockedRequests = 0
globalThis.fetch = async () => { blockedRequests++; throw new Error('offline_evidence_missing') }
const moduleAt = relative => import(pathToFileURL(path.join(root, relative)).href)
const { inspectCandidateManifest } = await moduleAt('common/modules/seasonal/grab/candidateInspection.js')
const { classifyDeliveryInspection } = await moduleAt('common/modules/seasonal/grab/verifiedSelection.js')
const { installRelationsSnapshotForReplay, resetRelationsCacheForTest } = await moduleAt('common/modules/seasonal/grab/relations.js')
const { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } = await moduleAt('common/modules/seasonal/grab/curatedSize.js')
const { settings: globalSettings } = await import('@/modules/settings.js')

const ledgerBytes = fs.readFileSync(ledgerFile)
const ledger = JSON.parse(ledgerBytes)
const indexBytes = fs.readFileSync(indexFile)
const index = JSON.parse(indexBytes)
const priorMovieAB = read(priorMovieABFile)
const sourceFiles = ['common/modules/seasonal/grab/candidateInspection.js', 'common/modules/seasonal/grab/benchmarkVerifier.js',
  'common/modules/seasonal/grab/deliveryPlan.js', 'common/modules/seasonal/grab/verifiedSelection.js']
const sourceSha = () => sha(JSON.stringify(sourceFiles.map(file => [file, sha(fs.readFileSync(path.join(root, file)))])))
const sourceBefore = sourceSha()
const attempts = probe => probe.productionSelection?.deliverySelection?.attempts?.length
  ? probe.productionSelection.deliverySelection.attempts
  : probe.productionSelection?.selected ? [probe.productionSelection] : []
const metadata = async hash => {
  const entries = Object.entries(index.partitions).flatMap(([partition, values]) => values[hash]
    ? [{ partition, record: values[hash] }] : [])
  if (!entries.length) return null
  if (entries.some(({ record }) => record.conflict || record.manifestSha256 !== entries[0].record.manifestSha256)) throw new Error('conflicting_exact_hash_manifest')
  const { partition, record } = entries[0]
  const source = record.sources[0]
  if (sha(fs.readFileSync(source.probePath)) !== source.probeSha256) throw new Error('owner_probe_changed')
  const owner = read(source.probePath)
  const saved = attempts(owner)[source.attempt - 1]?.selectedFileVerification
  const raw = await readRetainedManifest(source.sourceDirectory, saved, hash)
  if (raw.manifestSha256 !== record.manifestSha256 || JSON.stringify(raw.manifest) !== JSON.stringify(record.manifest)) throw new Error('index_raw_mismatch')
  const catalogReference = saved?.catalogReference
  if (catalogReference && (catalogReference.version !== 'animetosho-hash-anidb-v1' ||
    !String(catalogReference.url).includes(`hash=${hash}`) ||
    (catalogReference.json && sha(catalogReference.json) !== catalogReference.sha256))) throw new Error('catalog_reference_binding_invalid')
  return { partition, manifest: raw.manifest, manifestSha256: raw.manifestSha256,
    torrentSha256: raw.torrentSha256, catalogReference }
}
const applySnapshots = probe => {
  const dir = path.dirname(probe.__file)
  const rel = probe.strictReplay.runtimeCache.relations
  const relationFile = path.resolve(dir, rel.artifactPath)
  if (!relationFile.startsWith(dir + path.sep) || sha(fs.readFileSync(relationFile)) !== rel.artifactSha256) throw new Error('relations_snapshot_invalid')
  resetRelationsCacheForTest(); resetCuratedSizeCacheForTest()
  if (!installRelationsSnapshotForReplay(read(relationFile).snapshot).ok) throw new Error('relations_install_failed')
  const curated = probe.strictReplay.runtimeCache.curatedSize
  if (sha(JSON.stringify(curated.snapshot)) !== curated.snapshotSha256 || !installCuratedSizeCacheSnapshotForReplay(curated.snapshot).ok) throw new Error('size_snapshot_invalid')
  globalSettings.value = structuredClone(probe.benchmarkPolicy.globalSettings)
}
const inspect = async (ledgerRow, hash, cohort) => {
  const file = ledgerRow.baseline.probePath
  if (sha(fs.readFileSync(file)) !== ledgerRow.baseline.probeSha256) throw new Error('target_probe_changed')
  const probe = { ...read(file), __file: file }
  if (probe.id !== ledgerRow.anilistId) throw new Error('target_id_changed')
  applySnapshots(probe)
  const target = structuredClone(probe.targetSnapshot)
  for (const mutation of probe.strictReplay.targetMutations || []) {
    const request = probe.strictReplay.transport.requests.find(row => row.id === mutation.sourceRequestId)
    if (mutation.field !== 'anidbAid' || request?.responseFacts?.anidbAid !== mutation.after) throw new Error('unbound_target_mutation')
    target.anidbAid = mutation.after
  }
  const item = probe.strictReplay.cascade.candidatePool.find(x => x.infoHash?.toLowerCase() === hash)
    || attempts(probe).map(x => x.selected).find(x => x?.infoHash?.toLowerCase() === hash)
  if (!item) return { cohort, malId: ledgerRow.malId, rank: ledgerRow.rank, title: ledgerRow.title, hash, outcome: 'candidate_not_in_saved_pool' }
  const raw = await metadata(hash)
  if (!raw) return { cohort, malId: ledgerRow.malId, rank: ledgerRow.rank, title: ledgerRow.title, hash, outcome: 'exact_raw_metadata_missing' }
  const blockedStart = blockedRequests
  const result = await inspectCandidateManifest(item, target, raw.manifest, { matchedEpisode: item.matchedEpisode,
    catalogReference: raw.catalogReference, fetchImpl: globalThis.fetch })
  return { cohort, malId: ledgerRow.malId, rank: ledgerRow.rank, title: ledgerRow.title, format: ledgerRow.format,
    hash, candidateTitle: item.title, manifestSha256: raw.manifestSha256, torrentSha256: raw.torrentSha256,
    catalogReferenceRetained: !!raw.catalogReference,
    outcome: classifyDeliveryInspection(result), verifierVerdict: result.verification?.verdict,
    selectedIndexes: result.deliverySelectedFileIndexes, selectedFiles: (result.deliverySelectedFileIndexes || []).map(i => raw.manifest.files[i]),
    conflicts: result.verification?.conflicts || [], uncertainties: result.verification?.uncertainties || [],
    blockedRequests: blockedRequests - blockedStart }
}

const faulty = ledger.rows.filter(row => row.rank <= 1000 && ['unproven', 'no_selection'].includes(row.status) &&
  row.latestFaultyReplay?.reason === 'delivery_attempt_limit')
const rows = []
for (const row of faulty) {
  const replay = read(row.latestFaultyReplay.checkpointPath).replay
  const hash = replay.afterSavedAttempts?.hash?.toLowerCase()
  if (!replay.afterSavedAttempts?.ok || !hash) rows.push({ cohort: 'faulty', malId: row.malId, rank: row.rank,
    title: row.title, outcome: 'no_next_pick' })
  else rows.push(await inspect(row, hash, 'faulty'))
}
const controlIds = [38691, 25777, 5081]
for (const malId of controlIds) {
  const row = ledger.rows.find(r => r.malId === malId)
  if (!row || row.status !== 'verified_retained_evidence' || !row.runtimeMappingProof?.selectedHash) throw new Error('retained_control_invalid')
  rows.push(await inspect(row, row.runtimeMappingProof.selectedHash, 'retained_tv_control'))
}
const counts = {}
for (const row of rows) counts[`${row.cohort}_${row.outcome}`] = (counts[`${row.cohort}_${row.outcome}`] || 0) + 1
const report = { version: 'top1000-post-cap-cached-manifest-ab-v1', diagnosticOnly: true, offline: true,
  methodology: 'Before: saved six-attempt cap outcome. After: inspect exactly one saved next hash if its raw torrent metadata exists in the validated cross-row index. Current production verifier and file selector, unchanged; independent positive/negative TV controls re-evaluated. Saved movie-control A/B is cited but not rerun. No fresh liveness or certificate.',
  inputs: { ledgerSha256: sha(ledgerBytes), indexSha256: sha(indexBytes), priorMovieABSha256: sha(fs.readFileSync(priorMovieABFile)),
    sourceSha256: sourceBefore }, counts, movieControlProvenance: priorMovieAB.summary, rows,
  blockedRequests, sourceUnchanged: sourceSha() === sourceBefore }
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, JSON.stringify(report, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ output: out, counts, blockedRequests, sourceUnchanged: report.sourceUnchanged }))
