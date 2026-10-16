// Consolidate retained evidence without treating an offline component pass as fresh certification.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const same = (left, right) => JSON.stringify(left || []) === JSON.stringify(right || [])
const hash = value => String(value || '').toLowerCase()
const unique = values => [...new Set(values.filter(Boolean))]

function unresolvedMechanism (cases, delivery) {
  const warnings = unique(cases.flatMap(item => item.uncertainties || []))
  // The verifier's identity doubts since strict-title-v23: season / part numbering (incl. a
  // pack numbered past the entry's own count, and the path's season context), and the name a
  // line states being one another work answers to too (alias ownership, an unqualified
  // franchise head, a name qualifier, a bracket or folder naming a related work; since v26 a
  // bonus slot read as a continuous episode is a numbering doubt; since v28 a bare closing
  // numeral the target spells only as a season, and an extra or film line without its format
  // word whose name is no name of its own, are identity doubts too; since v31 a stated season
  // number counted on from the first season beside a sequel naming no season is a numbering
  // doubt, and a stated season a remake's own later season answers to an identity doubt; since
  // v32 an absolute number the next part's season-continuous count reaches too, and a line
  // stating a second episode number, are numbering doubts; since v33 a work-kind word standing
  // alone after the episode is an identity doubt). The retired names
  // (missing release season, bracketed title identity, work / path context identity) are no
  // family any more: the verifier no longer emits them.
  if (warnings.some(reason => /season_for_unsuffixed_target|part_restart_episode|pack_beyond_own_count|pack_numbering|grouping_folder|sibling_group_files|path_season_context|bonus_episode_number|season_continuous_number|sequel_season_number|stated_numbering/.test(reason))) return {
    unresolvedFamily: 'season_or_part_mapping_not_proven',
    nextAction: 'Compare the named release and selected parent/basename season or part with retained prequel/sequel relations; establish an independent local-versus-absolute episode index or retain the hash-bound catalog dependency.'
  }
  if (warnings.some(reason => /unproven_(?:alias_ownership|unqualified_head|title_qualifier|related_bracket|related_folder|numeral_name|extra_identity|extra_marker|sibling_title|remake_season|work_kind|closing_letter)/.test(reason))) return {
    unresolvedFamily: 'bracket_or_alias_identity_not_proven',
    nextAction: 'Compare the exact listing title, immutable root and selected basename against target aliases, the alias-ownership ledger and related-work qualifiers; a hash-bound catalog reference settles the work, otherwise add a grammar fixture only after an independent expected work and index are established.'
  }
  if (warnings.some(reason => /delivery_selected_no_files/.test(reason))) return {
    unresolvedFamily: 'requested_episode_has_no_selected_file',
    nextAction: 'Inventory the retained video paths and explicit episode numbers; distinguish an absent requested episode from a proven local/absolute-number parsing defect before changing mapping.'
  }
  if (warnings.some(reason => /title_year/.test(reason))) return {
    unresolvedFamily: 'release_year_or_work_edition_not_proven',
    nextAction: 'Compare immutable path years and target/related work years, then obtain an independent hash/work reference where the release edition remains ambiguous.'
  }
  return { unresolvedFamily: `selection_${delivery?.reason || 'evidence_missing'}`,
    nextAction: 'Inspect the retained candidate-pool gate inventory for this target and preserve each rejected hash and concrete title/episode/availability reason; acquire only the specific missing evidence identified there.' }
}

export function classifyRemediationEvidence (row) {
  const selector = row.components.selector
  const cases = row.components.files.attempts
  const delivery = selector?.delivery
  const attempts = delivery?.attempts || []
  const matching = cases.find(item => item.hash === hash(delivery?.hash) &&
    item.outcome === 'verified' && same(item.indexes, delivery?.indexes))
  if (delivery?.ok && matching) return {
    primaryDisposition: 'fixed_and_validated',
    primaryReason: 'Final offline selector and production file-verifier replay agree on the exact hash and indexes; change attribution separately states whether this batch added recovery.',
    nextAction: 'Run and join fresh independent integration evidence for this exact target, hash and file selection.'
  }
  const missing = unique(attempts.filter(item => item.missingRetainedManifest).map(item => item.hash))
  if (missing.length || (!attempts.length && cases.some(item => item.outcome === 'missing_manifest'))) return {
    primaryDisposition: 'external_availability_or_evidence_dependency',
    primaryReason: `Retained manifests are missing for ${missing.length || cases.filter(item => item.outcome === 'missing_manifest').length} candidate attempt(s); their file identity has not been evaluated.`,
    nextAction: 'Capture immutable torrent metadata for the named candidate hashes, then rerun selection and independent file verification.'
  }
  const warnings = unique(cases.flatMap(item => item.uncertainties || []))
  if (warnings.some(reason => /catalog_reference_(?:unavailable|invalid|ambiguous)/.test(reason))) return {
    primaryDisposition: 'external_availability_or_evidence_dependency',
    primaryReason: 'Retained work identity requires an unavailable or inconclusive hash-bound catalog reference; no work assignment is inferred.',
    nextAction: 'Obtain a bounded independent hash/work reference and preserve any contradictory catalog or filename evidence.'
  }
  const rejected = row.components.policy.filter(item => item.rejectedByCurrentPolicy && item.ceilingUnchanged &&
    Number.isFinite(item.ceilingBytes) && Number.isFinite(item.bytesPerEpisode) && item.bytesPerEpisode > item.ceilingBytes)
  if (delivery?.reason === 'over_size_band' && rejected.length && !attempts.some(item => item.decision === 'unproven')) return {
    primaryDisposition: 'blocked_by_configured_policy',
    primaryReason: `${rejected.length} documented candidate hash(es) exceed their unchanged configured byte ceiling.`,
    nextAction: 'Find a qualifying release within the existing policy; retain exact size arithmetic and other candidate refusals in the fresh report.'
  }
  if (attempts.length && attempts.every(attempt => attempt.decision === 'rejected' &&
      cases.some(item => item.hash === hash(attempt.hash) && item.outcome === 'contradicted' && item.conflicts.length))) return {
    primaryDisposition: 'correct_refusal',
    primaryReason: 'Every evaluated selector attempt has a matching definitive retained-file contradiction; this says nothing about unsearched releases.',
    nextAction: 'Keep these candidate hashes refused and obtain a different release with valid work/episode evidence.'
  }
  const provider = row.components.provider
  if (!selector?.release?.ok && selector?.release?.reason === 'no_seeders') return {
    primaryDisposition: 'external_availability_or_evidence_dependency',
    primaryReason: provider?.providerListingBodyEvidence === 'missing'
      ? 'The retained provider listing body is missing; normalized zero cannot be reconstructed as source zero versus unknown health.'
      : 'The retained selector stopped on availability evidence; this does not prove that the whole release pool is dead.',
    nextAction: 'Refresh the specific provider listings and bounded tracker receipts, preserving zero, unknown and missing-body states separately.'
  }
  if (delivery?.ok && !matching) return {
    primaryDisposition: 'still_unresolved', primaryReason: 'Selector success has no matching exact hash/index proof in the joined file evidence.',
    nextAction: 'Retain the selected manifest and independently verify its exact file indexes before calling the component fixed.'
  }
  return {
    primaryDisposition: 'still_unresolved',
    primaryReason: delivery?.reason === 'over_size_band' && !rejected.length
      ? 'A policy terminal reason lacks concrete current rejected-hash arithmetic; earlier identity failures remain separate.'
      : 'The retained evidence does not yet establish a valid delivery or a definitive refusal for every evaluated candidate.',
    ...unresolvedMechanism(cases, delivery)
  }
}

function csv (rows, columns) {
  const quote = value => '"' + String(value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : value).replaceAll('"', '""') + '"'
  return [columns.map(quote).join(','), ...rows.map(row => columns.map(column => quote(row[column])).join(','))].join('\r\n') + '\r\n'
}

function selftest () {
  const base = { components: { selector: { release: { ok: true }, delivery: { ok: false, reason: 'delivery_attempt_limit', attempts: [] } },
    files: { attempts: [] }, policy: [], provider: null } }
  const withCase = (outcome, conflicts = [], uncertainties = []) => ({ ...structuredClone(base), components: {
    ...structuredClone(base.components), files: { attempts: [{ hash: 'abc', outcome, indexes: [2], conflicts, uncertainties }] } } })
  const success = withCase('verified')
  success.components.selector.delivery = { ok: true, hash: 'abc', indexes: [2] }
  assert.equal(classifyRemediationEvidence(success).primaryDisposition, 'fixed_and_validated')
  success.components.selector.delivery.indexes = [3]
  assert.equal(classifyRemediationEvidence(success).primaryDisposition, 'still_unresolved')
  const refusal = withCase('contradicted', ['wrong_episode'])
  refusal.components.selector.delivery.attempts = [{ hash: 'abc', decision: 'rejected' }]
  assert.equal(classifyRemediationEvidence(refusal).primaryDisposition, 'correct_refusal')
  refusal.components.selector.delivery.attempts.push({ hash: 'def', decision: 'unproven', missingRetainedManifest: true })
  assert.equal(classifyRemediationEvidence(refusal).primaryDisposition, 'external_availability_or_evidence_dependency')
  const zero = structuredClone(base)
  zero.components.selector.release = { ok: false, reason: 'no_seeders' }
  zero.components.provider = { providerListingBodyEvidence: 'missing', zeroCandidateCount: 20 }
  assert.equal(classifyRemediationEvidence(zero).primaryDisposition, 'external_availability_or_evidence_dependency')
  const policy = structuredClone(base)
  policy.components.selector.delivery.reason = 'over_size_band'
  assert.equal(classifyRemediationEvidence(policy).primaryDisposition, 'still_unresolved')
  policy.components.policy = [{ rejectedByCurrentPolicy: true, ceilingUnchanged: true, ceilingBytes: 100, bytesPerEpisode: 101 }]
  assert.equal(classifyRemediationEvidence(policy).primaryDisposition, 'blocked_by_configured_policy')
  policy.components.policy[0].ceilingUnchanged = false
  assert.equal(classifyRemediationEvidence(policy).primaryDisposition, 'still_unresolved')
  assert.equal(classifyRemediationEvidence(withCase('ambiguous', [], ['unproven_title_identity'])).primaryDisposition, 'still_unresolved')
  assert.equal(classifyRemediationEvidence(withCase('ambiguous', [], ['catalog_reference_unavailable'])).primaryDisposition, 'external_availability_or_evidence_dependency')
  // One fixture per identity doubt the verifier emits (strict-title-v23+), spelled the way
  // the candidate, manifest and selected-file tokens carry it.
  const identityFixtures = [
    ['candidate_unproven_alias_ownership', 'bracket_or_alias_identity_not_proven'],
    ['selected_file_unproven_unqualified_head', 'bracket_or_alias_identity_not_proven'],
    ['manifest_unproven_title_qualifier', 'bracket_or_alias_identity_not_proven'],
    ['candidate_unproven_related_bracket', 'bracket_or_alias_identity_not_proven'],
    ['manifest_pack_beyond_own_count', 'season_or_part_mapping_not_proven'],
    ['selected_file_unproven_pack_numbering', 'season_or_part_mapping_not_proven'],
    ['selected_file_unproven_grouping_folder', 'season_or_part_mapping_not_proven'],
    ['delivery_selected_sibling_group_files', 'season_or_part_mapping_not_proven'],
    ['selected_file_unproven_extra_marker', 'bracket_or_alias_identity_not_proven'],
    ['candidate_unproven_sibling_title', 'bracket_or_alias_identity_not_proven'],
    ['candidate_unproven_part_restart_episode', 'season_or_part_mapping_not_proven'],
    ['selected_file_unproven_related_folder', 'bracket_or_alias_identity_not_proven'],
    ['candidate_unproven_bonus_episode_number', 'season_or_part_mapping_not_proven'],
    ['manifest_unproven_numeral_name', 'bracket_or_alias_identity_not_proven'],
    ['selected_file_unproven_extra_identity', 'bracket_or_alias_identity_not_proven'],
    ['candidate_unproven_remake_season', 'bracket_or_alias_identity_not_proven'],
    ['candidate_unproven_closing_letter', 'bracket_or_alias_identity_not_proven'],
    ['candidate_unproven_season_continuous_number', 'season_or_part_mapping_not_proven']
  ]
  for (const [token, family] of identityFixtures) {
    const result = classifyRemediationEvidence(withCase('ambiguous', [], [token]))
    assert.equal(result.primaryDisposition, 'still_unresolved', token)
    assert.equal(result.unresolvedFamily, family, token)
  }
  // Retired names (strict-title-v22 and earlier) are no family of their own.
  const retiredNames = ['candidate_unproven_missing_release_season', 'manifest_unproven_bracketed_title_identity', 'unproven_corpus_alias_collision']
  for (const token of retiredNames) {
    assert.equal(classifyRemediationEvidence(withCase('ambiguous', [], [token])).unresolvedFamily, 'selection_delivery_attempt_limit', token)
  }
  assert.equal(csv([{ title: 'A,"B"' }], ['title']), '"title"\r\n"A,""B"""\r\n')
  console.log(`TV remediation ledger: 11 disposition/CSV assertions, ${identityFixtures.length} identity-family fixtures and ${retiredNames.length} retired names passed`)
}

async function main () {
  const args = process.argv.slice(2)
  if (args.includes('--selftest')) { selftest(); return }
  const options = Object.fromEntries(args.filter((_, index) => index % 2 === 0).map((key, index) => [key.replace(/^--/, ''), args[index * 2 + 1]]))
  if (!options.base || !options.output || args.length % 2) throw Error('Usage: --base <evidence-directory> --output <new-output-prefix> [--selector <file>]')
  const base = path.resolve(options.base)
  const output = path.resolve(options.output)
  const suffixes = ['.json', '.csv', '-passes.json', '-passes.csv', '-summary.json']
  assert(suffixes.every(suffix => !fs.existsSync(output + suffix)), 'Choose an unused output prefix')
  const inputs = []
  function read (name, optional = false) {
    const file = path.resolve(base, name)
    if (optional && !fs.existsSync(file)) return null
    const bytes = fs.readFileSync(file)
    const reference = { file, sha256: createHash('sha256').update(bytes).digest('hex') }
    inputs.push(reference)
    return { value: JSON.parse(bytes), reference }
  }
  const corpusInput = read('corpus.json')
  const corpus = corpusInput.value
  assert.deepEqual(corpus.counts, { certified: 2591, unproven: 908, failed: 233, skipped: 137 })
  const dev = read('files-development-candidate-v3-composite.json')
  const firstReserved = read('files-holdout-v2.json')
  const reserved = read('files-reserved-regression-v3.json')
  const selectorInput = read(options.selector || 'selection-final-v3-composite.json', true)
  const beforeSelectorInputs = [1, 2, 3].map(part => read(`selection-before-v3-part${part}.json`))
  for (const input of beforeSelectorInputs) assert(input.value.workspace.endsWith('source-before\\workspace'), 'Before selector must use starting source')
  const beforeFileInputs = ['files-development-before.json', 'files-holdout-before.json'].map(name => read(name))
  const policyReviewInput = read('selection-policy-review-ledger.json')
  assert.equal(policyReviewInput.value.ceilingChanged, false)
  const policyStopInputs = [1, 2, 3].map(part => read(`selection-size-stops-v3-v2-part${part}.json`))
  for (const input of policyStopInputs) assert.equal(input.value.finalReportSha256, selectorInput.reference.sha256)
  const providerInput = read('provider-no-seeders-ledger-input.json')
  const beforeSize = read('selection-size-before-v1-changes.json')
  const afterSize = read('selection-size-after-v1-changes.json')
  const labelsInput = read('independent-tv-labels-v3.json')
  const fixedLabelsInput = read('newly-verified-v1-independent-labels.json')
  const devSupplement = read('supplemental-dev-remakes-v3.json')
  const reservedSupplement = read('reserved-supplemental-evidence-v3.json')
  const correctedSupplement = read('supplemental-corrected-episode-8630-v3.json')
  const canonicalHidan = read('hidan-supplemental-catalog-reference.json')
  const files = new Map([...dev.value.rows.map(row => [row.id, { row, reference: dev.reference }]),
    ...firstReserved.value.rows.map(row => [row.id, { row, reference: firstReserved.reference }]),
    ...reserved.value.rows.map(row => [row.id, { row, reference: reserved.reference }])])
  const selectors = new Map((selectorInput?.value.rows || []).map(row => [row.id, row]))
  const beforeSelectors = new Map(beforeSelectorInputs.flatMap(input => input.value.rows.map(row => [row.id, { row, reference: input.reference,
    workspace: input.value.workspace, sourceManifestSha256: input.value.sourceManifestSha256 }])))
  const beforeFiles = new Map(beforeFileInputs.flatMap(input => input.value.rows.map(row => [row.id, { row, reference: input.reference }])))
  const policyStops = new Map(policyStopInputs.flatMap(input => input.value.rows.map(row => [row.id, { row, reference: input.reference }])))
  const providers = new Map(providerInput.value.rows.map(row => [row.id, row]))
  const beforeSizes = new Map(beforeSize.value.rows.map(row => [`${row.id}:${hash(row.hash)}`, row]))
  const labelMap = new Map(labelsInput.value.rows.map(row => [row.id, row]))
  const supplements = new Map()
  for (const row of devSupplement.value.rows) supplements.set(row.id, { hash: hash(row.candidate.infoHash),
    sourceSha256: row.sourceSha256, outcome: row.supplementalVerdict, indexes: row.indexes,
    conflicts: row.conflicts, uncertainties: row.uncertainties, reference: devSupplement.reference })
  for (const row of reservedSupplement.value.rows) supplements.set(row.id, { hash: hash(row.hash),
    sourceSha256: row.sourceSha256, outcome: row.result.verdict, indexes: row.result.indexes,
    conflicts: row.result.conflicts, uncertainties: row.result.uncertainties, reference: reservedSupplement.reference })
  const hidan = correctedSupplement.value
  supplements.set(hidan.id, { hash: hash(hidan.candidateHash), sourceSha256: hidan.sourceSha256,
    outcome: hidan.correctVerdict, indexes: hidan.indexes, conflicts: hidan.correctConflicts,
    uncertainties: hidan.correctUncertainties, reference: canonicalHidan.reference, validationReference: correctedSupplement.reference })
  const ledger = []
  const passes = []
  for (const source of corpus.rows.filter(row => row.outcome !== 'skipped')) {
    const fileInput = files.get(source.id)
    assert.equal(fileInput?.row.sha256, source.sha256, `File evidence provenance mismatch: ${source.id}`)
    const selector = selectors.get(source.id)
    if (selector) assert.equal(selector.sourceSha256, source.sha256)
    const beforeSelector = beforeSelectors.get(source.id)
    assert.equal(beforeSelector?.row.sourceSha256, source.sha256)
    const beforeFile = beforeFiles.get(source.id)
    assert.equal(beforeFile?.row.sha256, source.sha256)
    const provider = providers.get(source.id)
    if (provider) assert.equal(provider.sourceSha256, source.sha256)
    const supplement = supplements.get(source.id)
    if (supplement) assert.equal(supplement.sourceSha256, source.sha256)
    const attempts = fileInput.row.cases.map(item => ({ attempt: item.attempt, hash: hash(item.hash), title: item.title, outcome: item.outcome,
      indexes: item.indexes || [], paths: item.paths || [], conflicts: item.conflicts || [], uncertainties: item.uncertainties || [],
      inputSha256: item.inputSha256, savedVerdict: item.savedVerdict, savedIndexes: item.savedIndexes || [] }))
    const policies = afterSize.value.rows.filter(row => row.id === source.id).map(row => {
      assert.equal(row.sourceSha256, source.sha256)
      const before = beforeSizes.get(`${source.id}:${hash(row.hash)}`)
      return { hash: hash(row.hash), bytes: row.bytes, denominator: row.episodesCovered, bytesPerEpisode: row.bytesPerEpisode,
        ceilingBytes: row.ceilingBytes, disposition: row.disposition,
        ceilingUnchanged: !!before && before.ceilingBytes === row.ceilingBytes,
        rejectedByCurrentPolicy: false, evidenceKind: 'numeric_before_after_audit',
        before: before ? { bytes: before.bytes, denominator: before.episodesCovered, bytesPerEpisode: before.bytesPerEpisode,
          ceilingBytes: before.ceilingBytes, disposition: before.disposition, reference: beforeSize.reference } : null,
        reference: afterSize.reference }
    })
    const policyStop = policyStops.get(source.id)
    if (policyStop) {
      assert.equal(policyStop.row.sourceSha256, source.sha256)
      for (const state of policyStop.row.states) for (const rejected of state.rejected) policies.push({ ...rejected,
        hash: hash(rejected.hash), denominator: rejected.episodesCovered, disposition: 'exceeds',
        rejectedByCurrentPolicy: state.state === 'final_delivery_exclusions',
        ceilingUnchanged: policyReviewInput.value.ceilingChanged === false,
        state: state.state, excludedHashes: state.excludedHashes, reason: state.reason,
        evidenceKind: 'actual_frozen_picker_rejected_hash', reference: policyStop.reference,
        unchangedPolicyReference: policyReviewInput.reference })
    }
    const label = labelMap.get(source.id)
    if (label) assert.equal(label.sourceSha256, source.sha256)
    const fixedLabels = fixedLabelsInput.value.rows.filter(row => row.id === source.id)
    for (const row of fixedLabels) assert.equal(row.sourceSha256, source.sha256)
    const row = { id: source.id, title: source.title, partition: source.partition, baselineOutcome: source.outcome,
      sourceFile: source.file, probeSha256: source.sha256, baselineReasons: source.reasons,
      baselineFamily: source.categories?.family || null, format: source.format, year: source.year, episodes: source.episodes,
      components: { files: { reference: fileInput.reference, attempts, supplemental: supplement || null },
        beforeFiles: { reference: beforeFile.reference, attempts: beforeFile.row.cases.map(item => ({ attempt: item.attempt,
          hash: hash(item.hash), outcome: item.outcome, indexes: item.indexes, paths: item.paths,
          conflicts: item.conflicts, uncertainties: item.uncertainties, inputSha256: item.inputSha256 })) },
        beforeSelector: { reference: beforeSelector.reference, release: beforeSelector.row.release,
          delivery: beforeSelector.row.delivery, workspace: beforeSelector.workspace,
          sourceManifestSha256: beforeSelector.sourceManifestSha256 },
        selector: selector ? { reference: selectorInput.reference, release: selector.release, delivery: selector.delivery,
          afterSavedAttempts: selector.afterSavedAttempts, broaderSizeDiagnostic: selector.broaderSizeDiagnostic,
          executionSource: selector.executionSource } : null,
        availability: selector?.availability || null,
        provider: provider ? { ...provider, reference: providerInput.reference } : null, policy: policies },
      independentLabels: [...(label ? [{ reference: labelsInput.reference, ...label }] : []),
        ...fixedLabels.map(label => ({ reference: fixedLabelsInput.reference, ...label }))],
      freshIntegration: 'pending', finalResolved: false,
      requiredFreshJoin: 'A later independently derived fresh report must join target ID, work identity, exact selected hash/indexes, retained metadata and current availability; offline results alone cannot close this row.' }
    const beforeDelivery = beforeSelector.row.delivery
    const afterDelivery = selector?.delivery
    const afterFile = attempts.find(item => item.hash === hash(afterDelivery?.hash))
    const earlierFile = beforeFile.row.cases.find(item => hash(item.hash) === hash(afterDelivery?.hash))
    row.beforeSelectorSelection = { ok: !!beforeDelivery?.ok, hash: hash(beforeDelivery?.hash) || null,
      indexes: beforeDelivery?.indexes || [], reason: beforeDelivery?.reason || null }
    row.changeAttribution = afterDelivery?.ok
      ? beforeDelivery?.ok
        ? hash(beforeDelivery.hash) === hash(afterDelivery.hash) && same(beforeDelivery.indexes, afterDelivery.indexes)
          ? 'already_recoverable_on_starting_source_same_selection' : 'already_recoverable_on_starting_source_ordering_or_selection_changed'
        : earlierFile?.outcome !== 'verified' && afterFile?.outcome === 'verified'
          ? 'new_offline_delivery_with_file_verification_change' : 'new_offline_delivery_with_selection_change'
      : beforeDelivery?.ok ? 'starting_source_delivery_no_longer_reproduced' : 'no_offline_delivery_before_or_after'
    row.changeEvidence = { beforeSelector: row.beforeSelectorSelection,
      afterSelector: { ok: !!afterDelivery?.ok, hash: hash(afterDelivery?.hash) || null, indexes: afterDelivery?.indexes || [], reason: afterDelivery?.reason || null },
      finalHashFileBefore: earlierFile ? { outcome: earlierFile.outcome, indexes: earlierFile.indexes, inputSha256: earlierFile.inputSha256 } : null,
      finalHashFileAfter: afterFile ? { outcome: afterFile.outcome, indexes: afterFile.indexes, inputSha256: afterFile.inputSha256 } : null }
    row.evidenceBasis = row.independentLabels.length
      ? 'Sealed production component replays plus separately reviewed literal path or catalog-bound expected-index/refusal labels; label scope is retained per candidate.'
      : 'Sealed selector and production file-verifier component replay consistency; no independent per-ID expected-index label is joined.'
    if (source.outcome !== 'certified') {
      Object.assign(row, classifyRemediationEvidence(row))
      ledger.push(row)
      continue
    }
    const originals = attempts.filter(item => item.savedVerdict === 'verified')
    assert.equal(originals.length, 1, `Ambiguous historical winning attempt: ${source.id}`)
    const original = originals[0]
    const delivery = selector?.delivery
    const selectedProof = attempts.find(item => delivery?.ok && item.hash === hash(delivery.hash) && item.outcome === 'verified' && same(item.indexes, delivery.indexes))
    const supplemented = supplement?.outcome === 'verified' && supplement.hash === original.hash
    const semanticCorrection = label?.findingKind === 'wrong_episode_file'
    const unsupportedIdentity = label?.findingKind === 'unproven_work_identity'
    let status = 'unresolved_regression'
    let reason = 'The final selector has no exact matching validated delivery; component evidence and remaining dependencies require review.'
    let validated = selectedProof ? { hash: selectedProof.hash, indexes: selectedProof.indexes, proof: 'production_component_replay_agreement' } : null
    if (semanticCorrection) {
      status = supplemented ? 'historical_wrong_episode_corrected_and_supplemented' : 'historical_wrong_episode_corrected_pending_identity'
      reason = label.labelBasis
      if (supplemented) validated = { hash: supplement.hash, indexes: supplement.indexes, proof: 'supplemental_catalog_and_independent_episode_label' }
    } else if (unsupportedIdentity) {
      status = 'historical_work_identity_unproven'
      reason = label.labelBasis
    } else if (selectedProof) {
      status = selectedProof.hash === original.hash && same(selectedProof.indexes, original.savedIndexes)
        ? 'same_hash_indexes_validated' : 'alternate_delivery_validated'
      reason = 'Final offline selector and production file-verifier replay agree on exact hash/indexes; original accepted-hash evidence and starting-source attribution are retained separately.'
    } else if (supplemented && same(supplement.indexes, original.savedIndexes)) {
      status = 'same_hash_indexes_restored_by_supplemental_evidence'
      reason = 'A separately retained matching native work/hash reference restores the original file selection; fresh integration remains pending.'
      validated = { hash: supplement.hash, indexes: supplement.indexes, proof: 'supplemental_catalog_reference' }
    } else if (policies.some(item => item.hash === original.hash && item.before?.disposition === 'within' &&
        item.disposition === 'exceeds' && item.ceilingUnchanged) && delivery?.attempts?.some(item => item.missingRetainedManifest)) {
      status = 'explained_policy_correction_and_missing_alternative_metadata'
      reason = 'The original accepted hash crosses its unchanged ceiling after the documented denominator correction; alternative hashes lack retained manifests. This is a policy restriction plus external metadata dependency, not an unexplained identity regression.'
    }
    passes.push({ ...row, regressionStatus: status, regressionReason: reason,
      originalSelection: { hash: original.hash, indexes: original.savedIndexes, inputSha256: original.inputSha256 },
      currentOriginalFileProof: { outcome: original.outcome, indexes: original.indexes, conflicts: original.conflicts, uncertainties: original.uncertainties },
      startingOriginalFileProof: beforeFile.row.cases.filter(item => hash(item.hash) === original.hash).map(item => ({ outcome: item.outcome, indexes: item.indexes,
        conflicts: item.conflicts, uncertainties: item.uncertainties, inputSha256: item.inputSha256 })),
      originalSelectionStillSupported: original.outcome === 'verified' && same(original.indexes, original.savedIndexes),
      finalSelectorSelection: { ok: !!delivery?.ok, hash: hash(delivery?.hash) || null, indexes: delivery?.indexes || [], reason: delivery?.reason || null },
      validatedSelection: validated,
      hashChanged: validated ? validated.hash !== original.hash : null,
      indexesChanged: validated ? !same(validated.indexes, original.savedIndexes) : null })
  }
  assert.equal(ledger.length, 1141)
  assert.equal(passes.length, 2591)
  assert.equal(new Set([...ledger, ...passes].map(row => row.id)).size, 3732)
  const tally = (rows, key) => rows.reduce((counts, row) => { counts[row[key]] = (counts[row[key]] || 0) + 1; return counts }, {})
  const common = { version: 'tv-remediation-ledger-draft-v2', generatedAt: new Date().toISOString(), diagnosticOnly: true,
    draft: true, inputs, freshIntegration: 'pending', finalResolved: false,
    provenance: 'Every per-ID probe SHA matches the sealed corpus, file replay, final selector and joined supplements. Those source runs hash-checked immutable probes; consolidation does not replace raw provider bodies or create new certification.',
    limitations: ['A terminal reason is not a single inferred root cause.', 'Zero on some hashes never proves the entire candidate pool is dead.',
      'First reserved assessment is preserved; later reserved runs are regression evidence after the finding was consumed.',
      'Policy facts apply only to documented hashes and unchanged ceilings.', 'Fresh independent integration evidence must be joined before final resolution.'] }
  const summary = { ...common, fixedExclusionRows: ledger.length, originalPassRows: passes.length,
    dispositions: tally(ledger, 'primaryDisposition'), passAccounting: tally(passes, 'regressionStatus'),
    exclusionChangeAttribution: tally(ledger, 'changeAttribution'), passChangeAttribution: tally(passes, 'changeAttribution'),
    unresolvedFamilies: tally(ledger.filter(row => row.primaryDisposition === 'still_unresolved'), 'unresolvedFamily'),
    selectorInputPresent: !!selectorInput, freshResolvedRows: 0 }
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output + '.json', JSON.stringify({ ...common, counts: summary.dispositions, rows: ledger }, null, 2), { flag: 'wx' })
  fs.writeFileSync(output + '-passes.json', JSON.stringify({ ...common, counts: summary.passAccounting, rows: passes }, null, 2), { flag: 'wx' })
  const flatten = row => ({ ...row, selectorHash: row.components.selector?.delivery?.hash,
    selectorIndexes: row.components.selector?.delivery?.indexes, selectorReason: row.components.selector?.delivery?.reason,
    fileOutcomes: row.components.files.attempts.map(item => ({ hash: item.hash, outcome: item.outcome, indexes: item.indexes, conflicts: item.conflicts, uncertainties: item.uncertainties })),
    providerListingBodyEvidence: row.components.provider?.providerListingBodyEvidence, policyFacts: row.components.policy,
    evidence: { fileReport: row.components.files.reference, selectorReport: row.components.selector?.reference,
      availability: row.components.availability, provider: row.components.provider, independentLabels: row.independentLabels } })
  const identity = ['id', 'title', 'partition', 'baselineOutcome', 'sourceFile', 'probeSha256']
  const components = ['beforeSelectorSelection', 'changeAttribution', 'changeEvidence', 'evidenceBasis', 'selectorHash', 'selectorIndexes', 'selectorReason', 'fileOutcomes', 'providerListingBodyEvidence', 'policyFacts', 'evidence', 'freshIntegration', 'finalResolved']
  fs.writeFileSync(output + '.csv', csv(ledger.map(flatten), [...identity, 'primaryDisposition', 'primaryReason', 'nextAction', ...components]), { flag: 'wx' })
  fs.writeFileSync(output + '-passes.csv', csv(passes.map(flatten), [...identity, 'regressionStatus', 'regressionReason', 'originalSelection', 'validatedSelection', 'hashChanged', 'indexesChanged', ...components]), { flag: 'wx' })
  fs.writeFileSync(output + '-summary.json', JSON.stringify(summary, null, 2), { flag: 'wx' })
  console.log(JSON.stringify({ output, dispositions: summary.dispositions, passAccounting: summary.passAccounting,
    rows: ledger.length, originalPassRows: passes.length, freshIntegration: 'pending', freshResolvedRows: 0 }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main()
