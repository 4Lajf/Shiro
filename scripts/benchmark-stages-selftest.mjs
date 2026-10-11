import assert from 'node:assert/strict'
import { benchmarkRelease, benchmarkFiles, replayTargetSnapshot } from './benchmark-stages.mjs'

const target = { nextEpisode: 1 }
const candidate = { infoHash: 'a'.repeat(40), title: 'Example S01E01' }
const record = { manifest: { files: [{ path: 'Example S01E01.mkv' }] }, deliverySelectedFileIndexes: [0] }
const probe = {
  strictReplay: { cascade: { candidatePool: [candidate], pick: { winner: { hash: candidate.infoHash } } } },
  benchmarkPolicy: { settings: {} },
  productionSelection: { deliverySelection: { attempts: [
    { selected: candidate, selectedFileVerification: record, reason: 'contradicted_delivery' },
    { selected: { ...candidate, infoHash: 'b'.repeat(40) }, selectedFileVerification: {} }
  ] } }
}
const original = JSON.stringify(probe)
let picks = 0
const release = await benchmarkRelease(probe, target, {
  pick: async pool => { picks++; pool[0].title = 'Changed copy'; return { ok: true, item: candidate } },
  verifyTitle: () => ({ verdict: 'ambiguous' })
})
assert.equal(picks, 1, 'release benchmark must stop after one pick, regardless of file failure')
assert.equal(release.outcome, 'picked')
assert.equal(release.listingVerdict, 'ambiguous', 'coverage must not become title correctness')
assert.equal(JSON.stringify(probe), original, 'picker cannot mutate saved pool')
let inspections = 0
const files = await benchmarkFiles(probe, target, {
  inspect: async (item, requested, manifest) => {
    inspections++
    assert.equal(item.infoHash, candidate.infoHash)
    assert.equal(requested.nextEpisode, 1)
    assert.equal(manifest, record.manifest)
    return { verification: { verdict: 'contradicted', conflicts: ['wrong_episode'] }, deliverySelectedFileIndexes: [] }
  }
})
assert.equal(inspections, 1)
assert.deepEqual(files.map(row => row.outcome), ['contradicted', 'missing_manifest'])
assert.equal(files[0].hash, candidate.infoHash, 'file failure must not switch torrents')
assert.equal(JSON.stringify(probe), original)
const noPick = await benchmarkRelease(probe, target, {
  pick: async () => ({ ok: false, reason: 'no_match' }),
  verifyTitle: () => { throw new Error('No winner to verify') }
})
assert.equal(noPick.outcome, 'no_pick')
// Replay reads only snapshots of the current target builder: an older snapshot carries other
// evidence fields (collidedAliasKeys, absolutes without own-count renumbering).
{
  const current = { targetSnapshot: { builderVersion: 'audit-target-v16', anilistId: 1, aliasOwners: [] } }
  const copy = replayTargetSnapshot(current, 'audit-target-v16')
  assert.deepEqual(copy, current.targetSnapshot)
  assert.notEqual(copy, current.targetSnapshot, 'a copy, so replay mutations stay local')
  for (const stale of [{ targetSnapshot: { builderVersion: 'audit-target-v13', collidedAliasKeys: ['examplesaga'] } }, { targetSnapshot: { anilistId: 1 } }, {}]) {
    assert.throws(() => replayTargetSnapshot(stale, 'audit-target-v16'), /target_snapshot_builder_version_mismatch/)
  }
}
console.log('PASS separate stages: one release pick, no file feedback, fixed file candidate, rejected cases retained, missing evidence, immutable inputs, current-builder snapshots only')
