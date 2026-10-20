import assert from 'node:assert/strict'
import { benchmarkRelease, benchmarkFiles, replayTargetSnapshot } from './benchmark-stages.mjs'
import { corpusAliasOwnership, upgradeTargetSnapshot } from './target-snapshot-upgrade.mjs'
import { aliasOwnersFor, listAliasOwnershipIndex } from '../common/modules/seasonal/grab/aliasOwnership.js'
import { allowedSearchEpisodes, ownEpisodeRenumbering, targetCalendarFacts, mappedEpisodeFromMappings, absoluteFromMappings, ownMappedEpisode } from '../common/modules/seasonal/grab/episodeMapping.js'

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
  const current = { targetSnapshot: { builderVersion: 'audit-target-v36', anilistId: 1, aliasOwners: [] } }
  const copy = replayTargetSnapshot(current, 'audit-target-v36')
  assert.deepEqual(copy, current.targetSnapshot)
  assert.notEqual(copy, current.targetSnapshot, 'a copy, so replay mutations stay local')
  for (const stale of [{ targetSnapshot: { builderVersion: 'audit-target-v13', collidedAliasKeys: ['examplesaga'] } }, { targetSnapshot: { anilistId: 1 } }, {}]) {
    assert.throws(() => replayTargetSnapshot(stale, 'audit-target-v36'), /target_snapshot_builder_version_mismatch/)
  }
}
// `--upgrade-target-snapshots`: an older builder's snapshot (audit-target-v13+) is upgraded offline
// from its own evidence and the corpus library: own-count renumbering, ledger rows, allowed episodes.
{
  const media = { id: 7, format: 'TV', episodes: 12, title: { romaji: 'Example Saga 2' },
    relations: { edges: [{ relationType: 'PREQUEL', node: { id: 6, type: 'ANIME', format: 'TV', episodes: 12, title: { romaji: 'Example Saga' } } }] } }
  const library = [media, { id: 8, format: 'TV', episodes: 24, title: { romaji: 'Example Saga' }, synonyms: [] }]
  const old = { builderVersion: 'audit-target-v13', anilistId: 7, nextEpisode: 1, episodes: 12, format: 'TV', seasonHint: 2,
    rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'], collidedAliasKeys: ['examplesaga'],
    absoluteEpisode: 13, mappedEpisode: 1, absoluteEpisodePrior: null, allowedEpisodes: [1, 13], targetEvidence: { media } }
  const deps = { aliasOwnership: listAliasOwnershipIndex(library), aliasOwnersFor, ownEpisodeRenumbering, allowedSearchEpisodes, targetCalendarFacts, mappedEpisodeFromMappings, absoluteFromMappings, ownMappedEpisode }
  const upgraded = replayTargetSnapshot({ targetSnapshot: old }, 'audit-target-v36', deps)
  assert.equal(upgraded.builderVersion, 'audit-target-v36')
  assert.equal(upgraded.upgradedFrom, 'audit-target-v13')
  assert.equal(Object.hasOwn(upgraded, 'collidedAliasKeys'), false)
  assert.deepEqual(upgraded.aliasOwners, aliasOwnersFor(7, ['Example Saga 2'], deps.aliasOwnership))
  assert.ok(upgraded.aliasOwners.some(row => row.id === 8), 'the homonym from the corpus library')
  assert.equal(upgraded.absoluteEpisode, 13, 'a sequel numbered on keeps its absolute')
  assert.deepEqual(upgraded.allowedEpisodes, allowedSearchEpisodes(upgraded))
  assert.equal(old.builderVersion, 'audit-target-v13', 'the probe stays untouched')
  // The first part of a split series does not number past its own count (v14 renumbering).
  const first = { ...media, id: 9, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 10, type: 'ANIME', format: 'TV', episodes: 12 } }] } }
  const firstOld = { ...old, anilistId: 9, absoluteEpisode: 25, targetEvidence: { media: first } }
  assert.equal(upgradeTargetSnapshot(firstOld, { ...deps, builderVersion: 'audit-target-v36' }).target.absoluteEpisode, null)
  for (const stale of [{ ...old, builderVersion: 'audit-target-v12' }, { ...old, builderVersion: 'audit-target-v37' }, { ...old, targetEvidence: {} }]) {
    assert.throws(() => replayTargetSnapshot({ targetSnapshot: stale }, 'audit-target-v36', deps), /target_snapshot_(builder_version_mismatch|upgrade_media_missing)/)
  }
  assert.throws(() => upgradeTargetSnapshot(old, { ...deps, aliasOwnership: null, builderVersion: 'audit-target-v36' }), /target_snapshot_upgrade_ledger_missing/)
  // v21/v22: the calendar facts are read again from the frozen ani.zip mapping and media evidence.
  const mapping = { episodes: { 1: { seasonNumber: 0, episodeNumber: 1, airDate: '2020-01-05' }, 2: { seasonNumber: 1, episodeNumber: 1, airDate: '2020-01-12' }, 3: { seasonNumber: 1, episodeNumber: 2, airDate: '2020-01-19' } } }
  const dated = upgradeTargetSnapshot({ ...old, nextEpisode: 2, targetEvidence: { media: { ...media, startDate: { year: 2020, month: 1, day: 5 } }, aniZipMapping: mapping } }, { ...deps, builderVersion: 'audit-target-v36' }).target
  assert.equal(dated.episodeAirDate, '2020-01-11T15:00:00.000Z', 'the JST broadcast date, at midnight JST')
  assert.equal(dated.startAirDate, '2020-01-04T15:00:00.000Z')
  assert.deepEqual(dated.sceneNumbering, { season: 1, episode: 1, sameNumberKey: 3, sameNumberSeason: 1, sameNumberAirDate: '2020-01-18T15:00:00.000Z', shift: 'special' })
  // v22: when the following key aired, and a v21 snapshot is read again.
  assert.equal(dated.followingAirDate, '2020-01-18T15:00:00.000Z')
  // v28: the TVDB season ani.zip files the key under.
  assert.equal(dated.mappedSeason, 1)
  // v29: a key TVDB splits into several episodes (key 1 = E1-E2, key 2 at E3) keeps no mapped number.
  const split = { episodes: { 1: { seasonNumber: 1, episodeNumber: 1 }, 2: { seasonNumber: 1, episodeNumber: 3 } } }
  assert.equal(upgradeTargetSnapshot({ ...old, builderVersion: 'audit-target-v28', mappedEpisode: 1, targetEvidence: { media, aniZipMapping: split } }, { ...deps, builderVersion: 'audit-target-v36' }).target.mappedEpisode, null)
  // v30: an entry whose absolutes ani.zip gives two keys (a merged pair) keeps none of ani.zip's absolutes or TVDB numbers.
  const merged = { episodes: { 1: { seasonNumber: 1, episodeNumber: 13, absoluteEpisodeNumber: 13 }, 2: { seasonNumber: 1, episodeNumber: 13, absoluteEpisodeNumber: 13 },
    3: { seasonNumber: 1, episodeNumber: 14, absoluteEpisodeNumber: 14 } } }
  const v29 = upgradeTargetSnapshot({ ...old, builderVersion: 'audit-target-v29', nextEpisode: 3, absoluteEpisode: 14, mappedEpisode: 14, absoluteEpisodePrior: 13,
    targetEvidence: { media, aniZipMapping: merged } }, { ...deps, builderVersion: 'audit-target-v36' }).target
  assert.deepEqual([v29.absoluteEpisode, v29.mappedEpisode, v29.absoluteEpisodePrior], [null, null, null])
  assert.throws(() => upgradeTargetSnapshot({ ...old, builderVersion: 'audit-target-v29', targetEvidence: { media, aniZipMapping: merged } },
    { ...deps, absoluteFromMappings: null, builderVersion: 'audit-target-v36' }), /target_snapshot_upgrade_mapping_missing/)
  const v21 = upgradeTargetSnapshot({ ...old, builderVersion: 'audit-target-v21', nextEpisode: 1, targetEvidence: { media, aniZipMapping: mapping } }, { ...deps, builderVersion: 'audit-target-v36' }).target
  assert.deepEqual(v21.sceneNumbering, { season: 0, episode: 1, sameNumberKey: 2, sameNumberSeason: 1, sameNumberAirDate: '2020-01-11T15:00:00.000Z', shift: 'special' }, 'the prologue TVDB files as a special')
  assert.throws(() => upgradeTargetSnapshot(old, { ...deps, targetCalendarFacts: null, builderVersion: 'audit-target-v36' }), /target_snapshot_upgrade_calendar_missing/)
  // v23: a v22 snapshot's episode date moves by the stream's lead (AniList premiere four days
  // before key 1's ani.zip date).
  const v22 = upgradeTargetSnapshot({ ...old, builderVersion: 'audit-target-v22', nextEpisode: 2, episodeAirDate: '2020-01-11T15:00:00.000Z',
    targetEvidence: { media: { ...media, startDate: { year: 2020, month: 1, day: 1 } }, aniZipMapping: mapping } }, { ...deps, builderVersion: 'audit-target-v36' }).target
  assert.equal(v22.episodeAirDate, '2020-01-07T15:00:00.000Z')
  // v24: a v23 snapshot reads `sceneNumbering` again; a lone double premiere TVDB lumps together
  // is no shift any more.
  const lumped = { episodes: { 1: { seasonNumber: 1, episodeNumber: 1, airDate: '2020-01-05' }, 2: { seasonNumber: 1, episodeNumber: 1, airDate: '2020-01-05' },
    3: { seasonNumber: 1, episodeNumber: 2, airDate: '2020-01-12' }, 4: { seasonNumber: 1, episodeNumber: 3, airDate: '2020-01-19' } } }
  const v23 = upgradeTargetSnapshot({ ...old, builderVersion: 'audit-target-v23', nextEpisode: 3,
    sceneNumbering: { season: 1, episode: 2, sameNumberKey: 4, sameNumberSeason: 1, sameNumberAirDate: '2020-01-18T15:00:00.000Z', shift: 'merge' },
    targetEvidence: { media, aniZipMapping: lumped } }, { ...deps, builderVersion: 'audit-target-v36' }).target
  assert.equal(v23.sceneNumbering, null)
  // v25: a later season whose only prequel is an extra keeps ani.zip's number past its own count,
  // and the episode titles around the key are read.
  const afterOva = { ...media, id: 11, title: { romaji: 'Example Saga Season 2' },
    relations: { edges: [{ relationType: 'PREQUEL', node: { id: 12, type: 'ANIME', format: 'OVA', episodes: 1 } }] } }
  const titled = { episodes: {
    1: { seasonNumber: 2, episodeNumber: 1, absoluteEpisodeNumber: 13, airDate: '2020-01-05', title: { en: 'The Second Beginning' } },
    2: { seasonNumber: 2, episodeNumber: 2, absoluteEpisodeNumber: 14, airDate: '2020-01-12', title: { en: 'Another Long Journey' } } } }
  const v24 = upgradeTargetSnapshot({ ...old, builderVersion: 'audit-target-v24', anilistId: 11, absoluteEpisode: null,
    targetEvidence: { media: afterOva, aniZipMapping: titled } }, { ...deps, builderVersion: 'audit-target-v36' }).target
  assert.equal(v24.absoluteEpisode, 13)
  assert.deepEqual(v24.episodeTitles, { own: ['thesecondbeginning'], other: ['anotherlongjourney'], through: 2 })
  const io = { existsSync: file => file === 'corpus/library-all.json', readFileSync: () => JSON.stringify({ entries: library }), join: (a, b) => `${a}/${b}` }
  assert.ok(corpusAliasOwnership('corpus', listAliasOwnershipIndex, io) instanceof Map)
  assert.throws(() => corpusAliasOwnership('elsewhere', listAliasOwnershipIndex, io), /target_snapshot_upgrade_library_missing/)
}
console.log('PASS separate stages: one release pick, no file feedback, fixed file candidate, rejected cases retained, missing evidence, immutable inputs, current-builder snapshots, offline snapshot upgrade')
