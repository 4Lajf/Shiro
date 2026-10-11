import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { inspectCandidateManifest } from '../common/modules/seasonal/grab/candidateInspection.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
const directory = path.resolve(process.argv[2] || '.local/tv-remediation-2026-09-09')
const roster = JSON.parse(fs.readFileSync(path.join(directory, 'corpus.json')))
const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'hunter-holdout-independent-reference.json')))
const sha = value => createHash('sha256').update(value).digest('hex')
function probeFor (id) {
  const row = roster.rows.find(row => row.id === id), bytes = fs.readFileSync(row.file)
  assert.equal(sha(bytes), row.sha256)
  // An ownership-free replay of an older snapshot is allowed here: this is an independent-label
  // check (label-replay policy in scripts/benchmark-stages.mjs replayTargetSnapshot).
  const probe = JSON.parse(bytes), target = structuredClone(probe.targetSnapshot)
  for (const mutation of probe.strictReplay.targetMutations || []) {
    const request = probe.strictReplay.transport.requests.find(row => row.id === mutation.sourceRequestId)
    assert.equal(mutation.field, 'anidbAid'); assert.equal(request?.responseFacts?.anidbAid, mutation.after)
    target.anidbAid = mutation.after
  }
  return { row, probe, target }
}
const wrong = probeFor(136), correct = probeFor(11061)
assert.equal(wrong.row.sha256, receipt.sourceSha256)
const selected = wrong.probe.productionSelection.selected
const manifest = wrong.probe.productionSelection.selectedFileVerification.manifest
const raw = JSON.parse(receipt.reference.json)
assert.equal(raw.info_hash.toLowerCase(), selected.infoHash.toLowerCase())
assert.equal(raw.info_hash.toLowerCase(), manifest.infoHash.toLowerCase())
assert.equal(raw.anidb_aid, 8565)
assert.equal(wrong.target.anidbAid, 132)
assert.equal(correct.target.anidbAid, 8550)
assert.equal(wrong.target.year, 1999); assert.equal(correct.target.year, 2011)
let blocked = 0
const offline = async () => { blocked++; throw Error('offline_label_requires_existing_receipt') }
globalThis.fetch = offline
const unbound = await inspectCandidateManifest(selected, wrong.target, manifest, { matchedEpisode: 1, fetchImpl: offline })
assert.notEqual(unbound.verification.verdict, 'verified', 'Yearless shared title must not certify the wrong adaptation')
assert.notEqual(verifyBenchmarkTorrentManifest(selected, wrong.target, manifest, { selectedFileIndexes: [0] }).verdict, 'verified')
const rejected = await inspectCandidateManifest(selected, wrong.target, manifest, { matchedEpisode: 1, catalogReference: receipt.reference, fetchImpl: offline })
assert.equal(rejected.verification.verdict, 'contradicted')
assert.ok(rejected.verification.conflicts.includes('catalog_reference_wrong_work'))
assert.deepEqual(rejected.deliverySelectedFileIndexes, [])
const conflicting = await inspectCandidateManifest(selected, correct.target, manifest, { matchedEpisode: 1, catalogReference: receipt.reference, fetchImpl: offline })
assert.equal(conflicting.verification.verdict, 'contradicted', 'The actual upstream receipt points to a pilot and cannot prove either TV adaptation')
assert.ok(conflicting.verification.conflicts.includes('catalog_reference_wrong_work'))
assert.ok(blocked <= 1, 'Only one bounded missing-evidence lookup is expected')
console.log('PASS independent remake ambiguity: unbound yearless title cannot prove the 1999 work; conflicting upstream pilot binding cannot prove either TV adaptation')
