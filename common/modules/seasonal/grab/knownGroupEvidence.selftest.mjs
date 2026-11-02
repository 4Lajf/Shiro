// Known groups by record (`knownGroupEvidence.json`, scripts/build-known-groups.mjs): the file's shape, and the owner's three
// cases (2026-11-02): re-encode groups and hobby Blu-ray encoders are known, one-off uploaders stay named.
import assert from 'node:assert/strict'
import evidence from './knownGroupEvidence.json' with { type: 'json' }
import { knownGroupSignals, isEvidenceKnownGroup, EVIDENCE_KNOWN_GROUP_COUNT, KNOWN_GROUP_THRESHOLDS } from './knownGroupEvidence.js'
import { isKnownGroup, groupStandingRank, foldGroupName, isNoNameGroup } from './knownGroup.js'
import { isFansubGroup } from './fansubTier.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`) }

ok('every entry is keyed by its folded name, with signal codes from S/T/R/E only', () => {
  assert.ok(EVIDENCE_KNOWN_GROUP_COUNT > 500, `only ${EVIDENCE_KNOWN_GROUP_COUNT} groups`)
  for (const [key, [name, signals]] of Object.entries(evidence.groups)) {
    assert.equal(foldGroupName(name), key, name)
    assert.match(signals, /^[STRE]+$/, name)
    assert.ok(!isNoNameGroup(name), `${name} is a no-name label`)
    assert.ok(!isFansubGroup(name), `${name} is on the fansub list already`)
  }
  assert.equal(KNOWN_GROUP_THRESHOLDS.seadexListings, 1)
})

ok('a streaming service, track list or format word is never a group', () => {
  for (const tag of ['CR', 'AMZN', 'NF', 'DSNP', 'HIDIVE', 'Muse', 'YT', 'BDMV', 'Multi-Audio', 'Multiple Subtitles', 'sub:eng,fre', 'HEVC-x265', 'EngDub', 'Movie']) {
    assert.ok(!isEvidenceKnownGroup(tag), tag)
  }
})

ok('re-encode groups count: the remake flag never vetoes', () => {
  // Nyaa flags most of these rows "remake"; they are known by record.
  for (const g of ['ASW', 'EMBER', 'DeadFish', 'Trix', 'YuiSubs', 'Cleo']) {
    assert.match(knownGroupSignals(g), /R/, g)
    assert.equal(groupStandingRank({ releaseGroup: g }), 2, g)
  }
})

ok('hobby Blu-ray encoders are known: through SeaDex, or a disc 10-bit/FLAC record', () => {
  for (const g of ['Headpatter', 'Kawatare', 'QM', 'Sylvar', 'CRUCiBLE']) assert.match(knownGroupSignals(g), /S/, g)
  // 11 releases over 10 shows, no SeaDex listing: the encoder record alone.
  assert.equal(knownGroupSignals('NRN'), 'E')
  assert.ok(isKnownGroup('NRN'))
})

ok('Nyaa-trusted uploaders are known', () => {
  for (const g of ['Orphan', 'CBM', 'Beatrice-Raws']) assert.match(knownGroupSignals(g), /T/, g)
})

ok('one-off uploaders and groups with many deletions stay named', () => {
  for (const g of ['Lilith-Raws', 'Quillrip', 'Sokudo', 'Maximus', 'HR']) {
    assert.equal(knownGroupSignals(g), '', g)
    assert.equal(groupStandingRank({ releaseGroup: g }), 1, g)
  }
  // The owner's list overrides the record: Judas loses 21% of its Nyaa uploads to deletion.
  assert.equal(knownGroupSignals('Judas'), '')
  assert.ok(isKnownGroup('Judas'))
})

console.log(`known group evidence selftest: ${passed} passed`)
