/** Add independently reviewed semantic labels without rewriting frozen-procedure verdicts. */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const sha = value => createHash('sha256').update(value).digest('hex')
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const assert = (condition, message) => { if (!condition) throw new Error(message) }

function validateConflictArtifactBindings (value, id) {
  const bindings = []
  const visit = item => {
    if (!item || typeof item !== 'object') return
    if (Object.hasOwn(item, 'file') || Object.hasOwn(item, 'sha256')) {
      assert(typeof item.file === 'string' && /^[a-f0-9]{64}$/.test(item.sha256 || ''), `label_conflict_artifact_shape_invalid:${id}`)
      assert(sha(fs.readFileSync(item.file)) === item.sha256, `label_conflict_artifact_digest_mismatch:${id}`)
      bindings.push({ file: path.resolve(item.file), sha256: item.sha256 })
      return
    }
    for (const child of Object.values(item)) visit(child)
  }
  visit(value)
  return bindings
}

export function validateTvSemanticLabel (label, sourceBytes) {
  assert(sha(sourceBytes) === label.sourceSha256, `label_source_digest_mismatch:${label.id}`)
  const probe = JSON.parse(sourceBytes)
  assert(probe.id === label.id && probe.targetSnapshot?.format === 'TV' &&
    Number(probe.targetSnapshot?.nextEpisode) === label.requestedEpisode, `label_target_mismatch:${label.id}`)
  const attempts = probe.productionSelection?.deliverySelection?.attempts || [probe.productionSelection]
  const candidates = attempts.filter(attempt => attempt?.selected?.infoHash === label.candidateInfoHash &&
    attempt?.selectedFileVerification?.manifestSha256 === label.manifestSha256)
  assert(candidates.length === 1, `label_candidate_ambiguous_or_missing:${label.id}`)
  const record = candidates[0].selectedFileVerification
  assert(sha(JSON.stringify(record.manifest)) === label.manifestSha256, `label_manifest_digest_mismatch:${label.id}`)
  assert(record.manifest.infoHash === label.candidateInfoHash, `label_manifest_identity_mismatch:${label.id}`)
  for (const prefix of ['expected', 'forbidden']) {
    const indexes = label[`${prefix}Indexes`], paths = label[`${prefix}Paths`]
    assert(Array.isArray(indexes) && Array.isArray(paths) && indexes.length === paths.length && new Set(indexes).size === indexes.length &&
      indexes.every((index, i) => Number.isSafeInteger(index) && index >= 0 && record.manifest.files[index]?.path === paths[i]), `label_${prefix}_paths_mismatch:${label.id}`)
  }
  const savedIndexes = record.deliverySelectedFileIndexes
  assert(Array.isArray(savedIndexes) && savedIndexes.length > 0 && new Set(savedIndexes).size === savedIndexes.length &&
    savedIndexes.every(index => Number.isSafeInteger(index) && index >= 0 && index < record.manifest.files.length) &&
    same(savedIndexes, label.savedIndexes), `label_saved_indexes_mismatch:${label.id}`)
  const forbiddenSelected = savedIndexes.some(index => label.forbiddenIndexes.includes(index))
  const findingKind = label.findingKind || (forbiddenSelected ? 'wrong_episode_file' : 'correct_file_identity')
  assert(['correct_file_identity', 'wrong_episode_file', 'unproven_work_identity'].includes(findingKind), `label_finding_kind_invalid:${label.id}`)
  const accepted = probe.productionSelection
  const isFinalAcceptance = accepted?.ok === true && accepted.selected?.infoHash === label.candidateInfoHash &&
    accepted.selectedFileVerification?.manifestSha256 === label.manifestSha256 &&
    same(accepted.selectedFileVerification?.deliverySelectedFileIndexes, savedIndexes)
  if (findingKind !== 'correct_file_identity') assert(isFinalAcceptance, `label_unsafe_finding_not_final_acceptance:${label.id}`)
  const upstreamArtifactBindings = validateConflictArtifactBindings(label.upstreamCatalogConflict, label.id)
  if (findingKind === 'unproven_work_identity') {
    assert(label.expectedIndexes.length === 0 && label.forbiddenIndexes.length === 0 && upstreamArtifactBindings.length > 0,
      `label_unproven_identity_shape_invalid:${label.id}`)
  } else if (findingKind === 'wrong_episode_file') {
    assert(forbiddenSelected, `label_wrong_episode_selection_mismatch:${label.id}`)
  } else {
    assert(same(savedIndexes, label.expectedIndexes), `label_correct_selection_mismatch:${label.id}`)
  }
  if (label.supplementalReferenceFile || label.supplementalReferenceSha256) {
    validateConflictArtifactBindings({ file: label.supplementalReferenceFile, sha256: label.supplementalReferenceSha256 }, label.id)
  }
  return { id: label.id, title: label.title, partition: label.partition, sourceFile: label.sourceFile, sourceSha256: label.sourceSha256,
    candidateInfoHash: label.candidateInfoHash, manifestSha256: label.manifestSha256, requestedEpisode: label.requestedEpisode,
    savedIndexes, expectedIndexes: label.expectedIndexes, expectedPaths: label.expectedPaths, forbiddenIndexes: label.forbiddenIndexes,
    findingKind, isFinalAcceptance, outcome: findingKind === 'unproven_work_identity' ? 'known_unjustified_identity_acceptance'
      : forbiddenSelected ? 'known_wrong_saved_selection' : 'saved_selection_matches_label',
    ...(label.upstreamCatalogConflict ? { upstreamCatalogConflict: label.upstreamCatalogConflict, upstreamArtifactBindings } : {}),
    basis: label.labelBasis, scope: label.scope }
}

export function overlayTvLabels (reportPath, labelsPath, outPath) {
  assert(!fs.existsSync(outPath), 'overlay_output_already_exists')
  const reportBytes = fs.readFileSync(reportPath), labelBytes = fs.readFileSync(labelsPath)
  const report = JSON.parse(reportBytes), labels = JSON.parse(labelBytes)
  assert(report.version === 'tv-independent-continuation-report-v1' && ['independent-tv-labels-v2', 'independent-tv-labels-v3'].includes(labels.version), 'overlay_version_mismatch')
  assert(Array.isArray(labels.rows) && new Set(labels.rows.map(row => row.id)).size === labels.rows.length &&
    (labels.version !== 'independent-tv-labels-v3' || labels.rows.every(row => typeof row.findingKind === 'string')), 'overlay_label_inventory_invalid')
  const effectiveRows = report.reporterCorrections?.effectiveRows || report.rows
  const rows = labels.rows.map(label => {
    const observed = effectiveRows.find(row => row.id === label.id)
    assert(observed && observed.sha256 === label.sourceSha256 && path.resolve(observed.file) === path.resolve(label.sourceFile), `label_report_source_mismatch:${label.id}`)
    return { ...validateTvSemanticLabel(label, fs.readFileSync(label.sourceFile)), frozenProcedureVerdict: observed.independentVerdict }
  })
  const knownWrong = rows.filter(row => row.outcome === 'known_wrong_saved_selection')
  const unjustified = rows.filter(row => row.outcome === 'known_unjustified_identity_acceptance')
  const unsafe = [...knownWrong, ...unjustified]
  const output = { ...report, semanticReview: {
    version: 'tv-independent-semantic-overlay-v2', sourceReport: path.resolve(reportPath), sourceReportSha256: sha(reportBytes),
    labels: path.resolve(labelsPath), labelsSha256: sha(labelBytes), scope: labels.note,
    warning: 'Frozen-procedure verification is evidence consistency, not independent accuracy. These reviewed labels establish concrete errors; they do not estimate population accuracy.',
    reviewed: rows.length, knownWrongSelectionIds: knownWrong.map(row => row.id),
    knownWrongDespiteFrozenVerificationIds: knownWrong.filter(row => row.frozenProcedureVerdict === 'verified').map(row => row.id),
    knownUnjustifiedIdentityAcceptanceIds: unjustified.map(row => row.id),
    knownUnjustifiedDespiteFrozenVerificationIds: unjustified.filter(row => row.frozenProcedureVerdict === 'verified').map(row => row.id),
    knownUnsafeAcceptanceIds: unsafe.map(row => row.id), rows
  } }
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2), { flag: 'wx' })
  return output.semanticReview
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  assert(args.length === 6 && args[0] === '--report' && args[2] === '--labels' && args[4] === '--out', 'Usage: --report <combined-report.json> --labels <independent-tv-labels-v2.json> --out <new report.json>')
  console.log(JSON.stringify(overlayTvLabels(args[1], args[3], args[5]), null, 2))
}
