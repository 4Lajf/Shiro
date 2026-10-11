// Identity checks measured against hash-confirmed releases (step 1: strict-title-v22 /
// strict-file-v29 / audit-target-v14; carried into strict-title-v23 / strict-file-v30 /
// audit-target-v15, where alias ownership replaced the season-doubt and work-context
// families, into strict-title-v24 / strict-file-v31 / audit-target-v16 (review round 1),
// strict-title-v25 / strict-file-v32 / audit-target-v17 (review round 2),
// strict-title-v26 / strict-file-v33 / audit-target-v18 (review round 3),
// strict-title-v27 / strict-file-v34 / audit-target-v19 (review round 4) and
// strict-title-v28 / strict-file-v35 / audit-target-v20 (review round 5);
// see aliasOwnership.selftest.mjs). Each accepting rule is paired with the negative
// it must keep refusing.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/identityAudit.selftest.mjs
import assert from 'node:assert/strict'
import { verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest, BENCHMARK_VERIFIER_VERSION, BENCHMARK_FILE_VERIFIER_VERSION, BENCHMARK_TARGET_BUILDER_VERSION } from './benchmarkVerifier.js'
import { seasonalManifestDeliverySelection } from './deliveryPlan.js'
import { allowedSearchEpisodes, ownEpisodeRenumbering, resolveSeasonHint } from './episodeMapping.js'

assert.equal(BENCHMARK_VERIFIER_VERSION, 'strict-title-v28')
assert.equal(BENCHMARK_FILE_VERIFIER_VERSION, 'strict-file-v35')
assert.equal(BENCHMARK_TARGET_BUILDER_VERSION, 'audit-target-v20')

const hash = '0123456789abcdef0123456789abcdef01234567'
const tv = { anilistId: 1, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'], format: 'TV',
  seasonHint: 1, nextEpisode: 3, episodes: 12, latestAired: 12, year: 2011, relatedTitles: [] }
const listing = (title, target) => verifyBenchmarkCandidate({ title }, target)
const manifestProof = (title, target, manifest) => verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target, manifest,
  seasonalManifestDeliverySelection(target, title, manifest))

// A bracketed CRC32 is a checksum, never an `E6` episode label.
{
  const line = '[Grp] Example Saga - 03 [E6EB9AA8].mkv'
  assert.equal(listing(line, tv).verdict, 'verified')
  assert.ok(listing(line, { ...tv, nextEpisode: 6 }).conflicts.includes('wrong_episode'))
  assert.ok(listing('[Grp] Example Saga E06 [1080p].mkv', tv).conflicts.includes('wrong_episode'), 'a real E06 label still counts')
}

// ani.zip renumbering is evidence only where it cannot name another episode of the entry.
{
  const tvMedia = (episodes, edges = []) => ({ format: 'TV', episodes, relations: { edges } })
  const serial = (relationType) => ({ relationType, node: { format: 'TV' } })
  // A one-off drift (AniDB merges a double premiere TVDB splits) stays inside the run.
  assert.equal(ownEpisodeRenumbering(12, 13, tvMedia(24)), null)
  assert.equal(ownEpisodeRenumbering(14, 13, tvMedia(24)), null)
  assert.equal(ownEpisodeRenumbering(13, 13, tvMedia(24)), 13)
  // Continuous numbering past the entry's own count is this entry, after a prior part.
  assert.equal(ownEpisodeRenumbering(25, 1, tvMedia(12, [serial('PREQUEL')])), 25)
  assert.equal(ownEpisodeRenumbering(13, 1, tvMedia(12, [serial('PREQUEL'), serial('SEQUEL')])), 13)
  // ...but past a first part's end it is the sequel's numbering.
  assert.equal(ownEpisodeRenumbering(13, 12, tvMedia(12, [serial('SEQUEL')])), null)
  // An airing entry with no count yet: only numbers past the requested episode.
  assert.equal(ownEpisodeRenumbering(26, 1, tvMedia(null, [serial('PREQUEL')])), 26)
  assert.equal(ownEpisodeRenumbering(4, 5, tvMedia(null)), null)
  // A film's number is its installment index.
  assert.equal(ownEpisodeRenumbering(3, 1, { format: 'MOVIE', episodes: 1 }), 3)
  assert.equal(ownEpisodeRenumbering(null, 4, tvMedia(24)), null)
  const asked = { nextEpisode: 13, episodes: 24, mappedEpisode: ownEpisodeRenumbering(12, 13, tvMedia(24)) ?? undefined }
  assert.deepEqual(allowedSearchEpisodes(asked), [13], 'episode 12 is never offered for episode 13')
}

// A single-file torrent's name is its file name; the package name of a multi-file torrent is
// a pack line, and only a folder inside it naming another kind of work vetoes the file.
{
  for (const file of ['[Grp] Example Saga 03.mkv', 'Example Saga - S01E03 - 720p WEB x264 -Grp (CR).mkv']) {
    const proof = manifestProof(file, tv, { infoHash: hash, name: file, files: [{ path: file, length: 7e8 }] })
    assert.equal(proof.verdict, 'verified', `${file}: ${proof.uncertainties.join(',')}`)
  }
  const file = '[Grp] Example Saga - 03 [1080p].mkv'
  const folder = '[Grp] Example Saga - Other Work'
  assert.equal(manifestProof(file, tv, { infoHash: hash, name: folder, files: [{ path: `${folder}/${file}`, length: 7e8 }] }).verdict,
    'verified', 'a package name no work answers to is not a veto')
  const inside = verifyBenchmarkTorrentManifest({ title: folder, infoHash: hash }, tv,
    { infoHash: hash, name: folder, files: [{ path: `${folder}/OVA/${file}`, length: 7e8 }] }, { selectedFileIndexes: [0] })
  assert.ok(inside.conflicts.includes('selected_file_work_kind_in_path'), 'an OVA folder inside the torrent holds the OVA')
}

// A release silent about its season is in doubt only when another work that could hold the
// episode answers to the name.
{
  const det = { anilistId: 3, rawSearchTitles: ['Example Detective'], titles: ['Example Detective'], format: 'TV',
    seasonHint: 4, nextEpisode: 850, latestAired: 900, year: 1996,
    relatedTitles: [{ id: 4, relationType: 'SIDE_STORY', format: 'MOVIE', titles: ['Example Detective: The Last Wizard'] }] }
  const line = '[Grp] Example Detective - 850 [720p].mkv'
  assert.equal(listing(line, det).verdict, 'verified')
  const owned = (target) => listing(line, target).uncertainties.includes('unproven_alias_ownership')
  assert.ok(owned({ ...det, aliasOwners: [{ key: 'exampledetective|1|1', id: 7, episodes: null, year: 2020, format: 'TV', spellings: ['0'] }] }),
    'the library ledger records another work of the name')
  assert.ok(!owned({ ...det, aliasOwners: [{ key: 'exampledetective|1|1', id: 7, episodes: 24, year: 2020, format: 'TV', spellings: ['0'], reach: 24, chain: [] }] }),
    'an owner whose numbering ends at 24 episodes cannot hold 850')
  assert.ok(owned({ ...det, aliasOwners: [{ key: 'exampledetective|1|1', id: 7, episodes: 24, year: 2020, format: 'TV', spellings: ['0'] }] }),
    'one whose sequel chain the ledger does not show may number on (round 3)')
  const rain = { ...det, nextEpisode: 1, title: 'Example Detective: Rain Arc', rawSearchTitles: ['Example Detective: Rain Arc', 'Example Detective'],
    titles: ['Example Detective: Rain Arc', 'Example Detective'],
    relatedTitles: [{ id: 6, relationType: 'PREQUEL', format: 'TV', titles: ['Example Detective: Train Arc'] }] }
  assert.ok(listing('[Grp] Example Detective - 01 [720p].mkv', rain).uncertainties.includes('unproven_alias_ownership'),
    'a franchise head the prequel\'s name starts with')
  assert.equal(listing('[Grp] Example Detective - Rain Arc - 01 [720p].mkv', rain).verdict, 'verified', 'the arc\'s own name')
}

// A one-episode entry whose torrent holds one video selects it; a pack still needs a match.
{
  const ova = { anilistId: 5, rawSearchTitles: ['Example Saga OVA'], titles: ['Example Saga OVA'], format: 'OVA',
    nextEpisode: 1, episodes: 1, latestAired: 1, extrasParentSeasonHint: 1,
    relatedTitles: [{ id: 6, relationType: 'PARENT', format: 'TV', titles: ['Example Saga'] }] }
  const title = '[Grp]Example.Saga.OVA(BD.1080p.FLAC)'
  const manifest = (names) => ({ infoHash: hash, name: title, files: names.map((name) => ({ path: `${title}/${name}`, length: 7e8 })) })
  const one = manifest([`${title}[A583D950].mkv`])
  const selection = seasonalManifestDeliverySelection(ova, title, one)
  assert.deepEqual(selection.selectedFileIndexes, [0])
  assert.equal(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, ova, one, selection).verdict, 'verified')
  assert.deepEqual(seasonalManifestDeliverySelection(ova, title, manifest([`${title}[A583D950].mkv`, 'NCOP.mkv'])).selectedFileIndexes, [])
  assert.deepEqual(seasonalManifestDeliverySelection({ ...ova, episodes: 2 }, title, one).selectedFileIndexes, [],
    'a multi-episode extra keeps the veto')
  const parentEpisode = manifest(['[Grp] Example Saga - 01 [1080p].mkv'])
  assert.notEqual(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, ova, parentEpisode,
    seasonalManifestDeliverySelection(ova, title, parentEpisode)).verdict, 'verified', 'the parent\'s lone episode is not the extra')
  const unmarked = manifest(['[Grp] Example Saga [1080p].mkv'])
  assert.deepEqual(seasonalManifestDeliverySelection(ova, title, unmarked).selectedFileIndexes, [], 'an unmarked parent file is not selected')
}

// TVDB's season split yields to AniList titles that put that season on a direct sequel.
{
  const mappings = { episodes: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i + 1),
    { seasonNumber: i < 48 ? 1 : 2, episodeNumber: i < 48 ? i + 1 : i - 47, absoluteEpisodeNumber: i + 1 }])) }
  const media = (sequel) => ({ id: 10, format: 'TV', episodes: 100, status: 'FINISHED',
    title: { romaji: 'Example Saga', english: 'Example Saga' },
    relations: { edges: [{ relationType: 'SEQUEL', node: { id: 11, format: 'TV', ...sequel } }] } })
  const named = media({ title: { romaji: 'Example Saga (2014)', english: 'Example Saga Series 2' }, synonyms: ['Example Saga Season 2'] })
  assert.notEqual(resolveSeasonHint(named, mappings, 71), 2)
  assert.equal(resolveSeasonHint(named, mappings, 3), 1)
  assert.equal(resolveSeasonHint(media({ title: { romaji: 'Example Saga Zero' }, synonyms: [] }), mappings, 71), 2,
    'an unnumbered sequel does not contradict TVDB')
  assert.equal(resolveSeasonHint(media({ title: { romaji: 'Example Saga Season 3' }, synonyms: [] }), mappings, 71), 2,
    'a sequel numbered above the hint does not contradict it')
  assert.equal(resolveSeasonHint(media({ title: { romaji: 'Other Story Season 2' }, synonyms: [] }), mappings, 71), 2,
    'another name does not contradict it')
}

console.log('identity audit selftests passed: CRC32, own-count renumbering, single-file context, alias ownership, one-video extras, TVDB season contradiction')
