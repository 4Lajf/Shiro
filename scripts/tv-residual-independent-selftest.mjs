import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const labelPath = path.resolve(process.argv[2] || '.local/tv-remediation-2026-09-09/residual-independent-file-labels-v1.json')
const labels = JSON.parse(fs.readFileSync(labelPath))
const workspace = process.argv[3] ? path.resolve(process.argv[3]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { inspectCandidateManifest } = await import(pathToFileURL(path.join(workspace, 'common/modules/seasonal/grab/candidateInspection.js')))
const { verifyBenchmarkTorrentManifest } = await import(pathToFileURL(path.join(workspace, 'common/modules/seasonal/grab/benchmarkVerifier.js')))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
assert.equal(sha(fs.readFileSync(labels.input.file)), labels.input.sha256)
let blocked = 0
const failures = []
const offline = async () => { blocked++; throw Error('Independent residual fixture may use only retained evidence') }
globalThis.fetch = offline
for (const label of labels.rows) {
  const bytes = fs.readFileSync(label.sourceFile)
  assert.equal(sha(bytes), label.sourceSha256)
  const probe = JSON.parse(bytes)
  const attempt = probe.productionSelection.deliverySelection.attempts.find(row => row.selected.infoHash === label.hash)
  assert.ok(attempt, `${label.id}: original candidate`)
  const saved = attempt.selectedFileVerification
  assert.equal(sha(saved.catalogReference.json), label.catalogReceiptSha256)
  const reference = JSON.parse(saved.catalogReference.json)
  assert.equal(reference.info_hash.toLowerCase(), label.hash)
  assert.equal(reference.anidb_aid, label.aid)
  // An ownership-free replay of an older snapshot is allowed here: this is an independent-label
  // check (label-replay policy in scripts/benchmark-stages.mjs replayTargetSnapshot).
  const target = structuredClone(probe.targetSnapshot)
  for (const mutation of probe.strictReplay.targetMutations || []) {
    const request = probe.strictReplay.transport.requests.find(row => row.id === mutation.sourceRequestId)
    assert.equal(mutation.field, 'anidbAid')
    assert.equal(request?.responseFacts?.anidbAid, mutation.after)
    target.anidbAid = mutation.after
  }
  assert.equal(target.anidbAid, label.aid)
  assert.deepEqual(label.expectedIndexes.map(index => saved.manifest.files[index].path), label.expectedPaths)
  assert.deepEqual(label.forbiddenIndexes.map(index => saved.manifest.files[index].path), label.forbiddenPaths)
  const result = await inspectCandidateManifest(attempt.selected, target, saved.manifest, {
    matchedEpisode: attempt.pick?.winner?.matchedEpisode, catalogReference: saved.catalogReference, fetchImpl: offline
  })
  try {
    assert.deepEqual(result.deliverySelectedFileIndexes, label.expectedIndexes, `${label.id}: independently labeled indexes`)
    assert.equal(result.verification.verdict, 'verified', `${label.id}: coherent full work/episode/catalog proof`)
    for (const index of label.forbiddenIndexes) {
      assert.notEqual(verifyBenchmarkTorrentManifest(attempt.selected, target, saved.manifest, {
        selectedFileIndexes: [index], catalogReference: saved.catalogReference
      }).verdict, 'verified', `${label.id}: extra or wrong episode ${index}`)
    }
    console.log(`PASS independently labeled residual ${label.id}: indexes ${label.expectedIndexes.join(',')}`)
  } catch (error) {
    failures.push({ id: label.id, message: error.message, verdict: result.verification.verdict,
      indexes: result.deliverySelectedFileIndexes, uncertainties: result.verification.uncertainties })
  }
}
assert.equal(blocked, 0, 'Coherent retained catalog/file evidence must not require new requests')
if (failures.length) console.log(JSON.stringify({ failures }, null, 2))
assert.equal(failures.length, 0, 'All independently reviewed residual fixtures must pass')
console.log(`${labels.rows.length} residual labels passed with adjacent episode and extra-file traps`)
