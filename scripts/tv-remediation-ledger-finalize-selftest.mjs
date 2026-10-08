import assert from 'node:assert/strict'
import { freshStatus, integrityIssuesForRow, validateScope, allResolved } from './tv-remediation-ledger-finalize.mjs'
const good = { independentVerdict: 'verified', issues: [], counts: Object.fromEntries(['eligible', 'selected', 'selectedAvailabilityVerified', 'selectedFileManifestVerified', 'selectedFileVerified', 'certifiedSelections'].map(key => [key, 1])) }
assert.equal(freshStatus(good), 'verified')
for (const key of Object.keys(good.counts)) {
  for (const bad of [0, null, undefined, '1', 2]) {
    assert.equal(freshStatus({ ...good, counts: { ...good.counts, [key]: bad } }), 'unproven')
  }
}
for (const issues of [undefined, {}, ['source_health_mismatch']]) assert.equal(freshStatus({ ...good, issues }), 'unproven')
assert.equal(freshStatus(good, ['sourceHealthMismatchIds']), 'unproven')
assert.equal(freshStatus({ independentVerdict: 'deferred' }), 'unproven')
assert.equal(freshStatus(null), 'missing')
assert.equal(freshStatus({ independentVerdict: 'excluded' }), 'excluded')
assert.equal(allResolved([{ finalResolved: true }, { finalResolved: false }]), false)
assert.equal(allResolved([]), false)
assert.equal(allResolved([{ finalResolved: true }]), true)
assert.deepEqual(integrityIssuesForRow({ sourceHealthMismatchIds: [1], runManifestIssues: [], strictReplayIssues: { 1: ['bad'] } }, 1), ['sourceHealthMismatchIds', 'strictReplayIssues'])
assert.deepEqual(integrityIssuesForRow({ sourceHealthMismatchIds: [1], strictReplayIssues: { 1: ['bad'] } }, 2), [])
assert.deepEqual(integrityIssuesForRow({ runManifestIssues: ['bad'], librarySchemaMismatch: true }, 2), ['runManifestIssues', 'librarySchemaMismatch'])
const hash = 'a'.repeat(64)
const library = { entries: Array.from({ length: 9655 }, (_, i) => ({ id: i + 1, format: i < 3869 ? 'TV' : 'MOVIE' })) }
const report = { schemaVersion: 12, run: { scope: 'episode_one_catalog_stress_replay_v1', deliveryScope: 'fresh_isolated_streamed_stage_v1', requireMalUniverse: true, requireCurrentSource: true, allowStaleSource: false, benchmarkRunLockPresent: false }, cohort: { format: 'TV', idsFile: null, entries: 3869, fullLibraryEntries: 9655 }, library: { sha256: hash }, rows: library.entries.slice(0, 3869) }
validateScope(report, library, hash)
for (const mutate of [r => { delete r.run.scope }, r => { r.run.allowStaleSource = true }, r => { r.run.benchmarkRunLockPresent = true }, r => { r.cohort.format = 'MOVIE' }, r => { r.cohort.idsFile = 'subset.json' }, r => { r.rows[0].id = 3870 }, r => { r.rows[0].id = 2 }, r => { r.rows[0].format = 'MOVIE' }, r => { r.rows.pop() }, r => { r.library.sha256 = 'b'.repeat(64) }]) {
  const changed = structuredClone(report); mutate(changed)
  assert.throws(() => validateScope(changed, library, hash))
}
console.log('TV ledger finalizer regression checks passed')
