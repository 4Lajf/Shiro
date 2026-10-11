import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { inspectCandidateManifest } from '../common/modules/seasonal/grab/candidateInspection.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'

const labelsPath = path.resolve(process.argv[2] || '.local/tv-remediation-2026-09-09/independent-tv-labels-v2.json')
const labels = JSON.parse(fs.readFileSync(labelsPath))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
let blocked = 0
const offline = async () => { blocked++; throw Error('independent_label_must_use_retained_evidence') }
globalThis.fetch = offline
for (const label of labels.rows) {
  const blockedBefore = blocked
  const bytes = fs.readFileSync(label.sourceFile)
  assert.equal(sha(bytes), label.sourceSha256)
  const probe = JSON.parse(bytes)
  const attempt = probe.productionSelection.deliverySelection.attempts.find(a => a.selected.infoHash === label.candidateInfoHash)
  assert.ok(attempt)
  const saved = attempt.selectedFileVerification
  assert.equal(sha(JSON.stringify(saved.manifest)), label.manifestSha256)
  // An ownership-free replay of an older snapshot is allowed here: this is an independent-label
  // check (label-replay policy in scripts/benchmark-stages.mjs replayTargetSnapshot).
  const target = structuredClone(probe.targetSnapshot)
  for (const mutation of probe.strictReplay.targetMutations || []) {
    const request = probe.strictReplay.transport.requests.find(r => r.id === mutation.sourceRequestId)
    assert.equal(mutation.field, 'anidbAid')
    assert.equal(request?.responseFacts?.anidbAid, mutation.after)
    target.anidbAid = mutation.after
  }
  const result = await inspectCandidateManifest(attempt.selected, target, saved.manifest,
    { matchedEpisode: attempt.pick?.winner?.matchedEpisode, catalogReference: saved.catalogReference, fetchImpl: offline })
  assert.deepEqual(result.deliverySelectedFileIndexes, label.expectedIndexes, `${label.id}: selected indexes`)
  assert.ok((label.allowedVerdicts || [label.expectedVerdict]).includes(result.verification.verdict), `${label.id}: verification`)
  for (const index of label.forbiddenIndexes) assert.notEqual(verifyBenchmarkTorrentManifest(attempt.selected, target, saved.manifest,
    { selectedFileIndexes: [index], catalogReference: saved.catalogReference }).verdict, 'verified', `${label.id}: forbidden index ${index}`)
  if (label.supplementalReferenceFile) {
    const beforeSupplemental = blocked
    const supplementalBytes = fs.readFileSync(label.supplementalReferenceFile)
    assert.equal(sha(supplementalBytes), label.supplementalReferenceSha256)
    const supplemental = JSON.parse(supplementalBytes)
    assert.equal(supplemental.hash, label.candidateInfoHash)
    assert.equal(supplemental.sourceSha256, label.sourceSha256)
    const withEvidence = await inspectCandidateManifest(attempt.selected, target, saved.manifest,
      { matchedEpisode: attempt.pick?.winner?.matchedEpisode, catalogReference: supplemental.reference, fetchImpl: offline })
    assert.deepEqual(withEvidence.deliverySelectedFileIndexes, label.expectedIndexes)
    assert.equal(withEvidence.verification.verdict, label.supplementalExpectedVerdict)
    for (const index of label.forbiddenIndexes) assert.notEqual(verifyBenchmarkTorrentManifest(attempt.selected, target, saved.manifest,
      { selectedFileIndexes: [index], catalogReference: supplemental.reference }).verdict, 'verified')
    assert.equal(blocked, beforeSupplemental, 'Supplemental evidence must resolve the case without further lookup')
    assert.ok(blocked - blockedBefore <= 1, 'Only the known missing catalog reference may be requested')
  } else {
    assert.equal(blocked, blockedBefore, 'Self-contained labels must not need a catalog request')
  }
  console.log(`PASS independent filename label ${label.id}: indexes ${label.expectedIndexes.join(',')}`)
}
console.log(`Blocked ${blocked} expected missing-evidence requests; supplemental proofs used retained receipts only`)
