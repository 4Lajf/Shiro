// Known groups by record (`knownGroupEvidence.json`, scripts/build-known-groups.mjs): the file's shape, and the owner's three
// cases (2026-11-02): re-encode groups and hobby Blu-ray encoders are known, one-off uploaders stay named.
import assert from 'node:assert/strict'
import evidence from './knownGroupEvidence.json' with { type: 'json' }
import { knownGroupSignals, isEvidenceKnownGroup, EVIDENCE_KNOWN_GROUP_COUNT, KNOWN_GROUP_THRESHOLDS } from './knownGroupEvidence.js'
import { isKnownGroup, groupStandingRank, groupCategory, GROUP_STANDING, foldGroupName, isNoNameGroup } from './knownGroup.js'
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

ok('a fansub is its own category, not known, and stands level with known (owner 2026-11-03)', () => {
  for (const g of ['Commie', 'Doki', 'Tsuki', 'GJM', 'Kaleido-subs', 'MTBB', 'MiniMTBB']) {
    assert.equal(groupCategory(g), 'fansub', g)
    assert.ok(!isKnownGroup(g), `${g} is a fansub, not a known group`)
    assert.equal(groupStandingRank({ releaseGroup: g }), GROUP_STANDING.known, g)
  }
  // Not on the fansub list: the rippers and the owner's list stay known.
  for (const g of ['HorribleSubs', 'SubsPlease', 'Erai-raws', 'Judas', 'VARYG']) assert.equal(groupCategory(g), 'known', g)
  assert.equal(GROUP_STANDING.fansub, GROUP_STANDING.known)
})

ok('a v94 replay (`withoutKnownEvidence`) ranks as v94 did: record-only groups named, fansubs and lists unchanged', () => {
  const v94 = (g) => ({ releaseGroup: g, withoutKnownEvidence: true })
  for (const g of ['NRN', 'Kawatare', 'QM']) assert.equal(groupStandingRank(v94(g)), GROUP_STANDING.named, g)
  // Rippers and the owner's list were known in v94 already.
  for (const g of ['ASW', 'EMBER', 'Orphan', 'Judas']) assert.equal(groupStandingRank(v94(g)), GROUP_STANDING.known, g)
  assert.equal(groupStandingRank(v94('Commie')), GROUP_STANDING.known)
  assert.equal(groupStandingRank(v94('Quillrip')), GROUP_STANDING.named)
  assert.equal(groupStandingRank(v94('Anonymous')), GROUP_STANDING.noName)
  // Every record-based group: known now, named under the v94 replay.
  for (const [, [name]] of Object.entries(evidence.groups)) {
    if (groupCategory(name, { withoutKnownEvidence: true }) === 'known') continue
    assert.equal(groupStandingRank({ releaseGroup: name }), GROUP_STANDING.known, name)
    assert.equal(groupStandingRank(v94(name)), GROUP_STANDING.named, name)
  }
})

// The picker end to end: the ledger's flag reaches every candidate, the result and the walk's re-rank rows.
globalThis.fetch = async () => { throw new Error('Offline fixture') }
const { pickAcceptableRelease } = await import('./pick.js')
const { rankRow, standingRow } = await import('./verifiedSelection.js')
const target = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0,
  latestAired: 12, episodes: 12, behind: 0, format: 'TV', duration: 24 }
const settings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard' }
const recordOnly = { title: '[NRN] Example Saga - 01 (1080p)', seeders: 20, trusted: true, size: 1.2e9, infoHash: 'c1'.repeat(20) }
const named = { title: '[Quillrip] Example Saga - 01 (1080p)', seeders: 90, trusted: true, size: 1.2e9, infoHash: 'c2'.repeat(20) }
const pickOf = (ledger) => pickAcceptableRelease([recordOnly, named].map((r) => ({ ...r })), target, settings, { sizeOrdersOnly: true, ...ledger })
const now = await pickOf({})
const replay = await pickOf({ withoutKnownEvidence: true })
ok('the picker: a record-known group stands above a named one; a v94 replay ranks them as v94 did', () => {
  assert.equal(now.item?.title, recordOnly.title)
  assert.equal(now.withoutKnownEvidence, undefined)
  assert.equal(replay.item?.title, named.title)
  assert.equal(replay.withoutKnownEvidence, true)
  assert.equal(rankRow(replay, target).withoutKnownEvidence, true)
  assert.equal(standingRow(replay, target).withoutKnownEvidence, true)
})

console.log(`known group evidence selftest: ${passed} passed`)
