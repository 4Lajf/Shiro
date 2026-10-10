import assert from 'node:assert/strict'
import { assertScopedSelectionParent, mappingSelectionContinuity } from './benchmark-targeted-ledger-reconcile.mjs'

const hashA = 'a'.repeat(40)
const hashB = 'b'.repeat(40)
const probe = (hash, index = 0, selectedPath = 'Show/Show - 01.mkv', length = 123) => ({
  productionSelection: {
    selected: { infoHash: hash },
    selectedFileVerification: {
      manifest: { infoHash: hash },
      verification: {
        verdict: 'verified', selectedFileIndexes: [index],
        selectedFiles: [{ index, path: selectedPath, length }]
      }
    }
  }
})
const baseline = probe(hashA)
assert.equal(mappingSelectionContinuity(baseline, probe(hashA)).ok, true)
assert.equal(mappingSelectionContinuity(baseline, probe(hashB)).reason, 'selected_hash_changed')
assert.equal(mappingSelectionContinuity(baseline, probe(hashA, 1)).reason, 'selected_file_or_index_changed')
assert.equal(mappingSelectionContinuity(baseline, probe(hashA, 0, 'Show/Show - 02.mkv')).reason, 'selected_file_or_index_changed')
assert.equal(mappingSelectionContinuity(baseline, probe(hashA, 0, 'Show/Show - 01.mkv', 124)).reason, 'selected_file_or_index_changed')
const unverified = probe(hashA)
unverified.productionSelection.selectedFileVerification.verification.verdict = 'ambiguous'
assert.equal(mappingSelectionContinuity(baseline, unverified).reason, 'current_selected_file_identity_unproven')
const forged = probe(hashA)
forged.productionSelection.selectedFileVerification.manifest.infoHash = hashB
assert.equal(mappingSelectionContinuity(baseline, forged).reason, 'current_selected_file_identity_unproven')

const ledger = rows => ({ diagnosticOnly: true, finalResolved: false, rows })
const row = (malId, anilistId) => ({ malId, anilistId, rank: malId,
  title: `Work ${malId}`, malType: 'TV', format: 'TV', status: 'unproven',
  queue: 'faulty_match_verification', latestStrictCheck: null })
const ancestor = ledger([row(1, 101), row(2, 102)])
const advanced = structuredClone(ancestor)
advanced.rows[1].latestStrictCheck = { reportSha256: 'b'.repeat(64) }
assert.doesNotThrow(() => assertScopedSelectionParent(advanced, ancestor, [101]),
  'an unrelated row can advance after the strict report')
const changedTarget = structuredClone(advanced)
changedTarget.rows[0].latestStrictCheck = { reportSha256: 'c'.repeat(64) }
assert.throws(() => assertScopedSelectionParent(changedTarget, ancestor, [101]),
  /targeted row changed since scoped report: 101/)
const changedUniverse = structuredClone(advanced)
changedUniverse.rows[1].malId = 3
assert.throws(() => assertScopedSelectionParent(changedUniverse, ancestor, [101]),
  /scope parent MAL universe changed/)
const changedMappedIdentity = structuredClone(advanced)
changedMappedIdentity.rows[1].anilistId = 103
assert.throws(() => assertScopedSelectionParent(changedMappedIdentity, ancestor, [101]),
  /scope parent MAL universe changed/)
console.log('7 mapping continuity and 4 scoped-parent ancestry checks passed')

// Every input the reconcile reads may come from Windows PowerShell 5.1, which writes UTF-8
// with a BOM. With all of them BOM-prefixed, parsing must succeed and the first semantic
// check (here: the parent ledger is not a diagnostic ledger) is what refuses.
{
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { reconcileTargetedLedger } = await import('./benchmark-targeted-ledger-reconcile.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-reconcile-bom-'))
  try {
    const bom = value => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(value))])
    const workspace = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
    const files = { parentLedger: { rows: [] }, report: {}, library: { entries: [] }, ids: [1],
      scope: { ids: [1] }, sourceReady: { workspace, gitHead: '0'.repeat(40) } }
    const config = { output: path.join(dir, 'out.json'), summaryOutput: path.join(dir, 'summary.json') }
    for (const [key, value] of Object.entries(files)) {
      config[key] = path.join(dir, `${key}.json`)
      fs.writeFileSync(config[key], bom(value))
    }
    await assert.rejects(reconcileTargetedLedger(config), /invalid parent ledger/)
    console.log('BOM-prefixed reconcile inputs parse')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
