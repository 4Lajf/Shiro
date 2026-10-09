// A later season inside a pack numbered continuously from its direct prequel.
//
// AniList 102351 (Tokyo Ghoul:re 2nd Season) was delivered from
// `[HorribleSubs] Tokyo Ghoul Re (01-24)`: files 01-12 are the first :re season and 13-24
// the second. The verifier and delivery plan picked `re - 01` (the prequel's episode 1)
// and only called it ambiguous. The file lists below are the real torrents.
import assert from 'node:assert/strict'
import { prequelContinuousPackMapping } from './episodeMapping.js'
import { verifyBenchmarkTorrentManifest, verifySeasonalRuntimeFileMapping } from './benchmarkVerifier.js'
import {
  seasonalManifestDeliverySelection,
  seasonalManifestIntentFileSelection,
  seasonalManifestTargetFileMappings,
  seasonalRuntimeProofForCandidate
} from './deliveryPlan.js'
import { animeLandReBatch, horribleSubsReBatch, manifestOf } from './fixtures/continuousPack.fixtures.mjs'

const reSeason1 = { id: 100240, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2018, titles: ['Tokyo Ghoul:re'] }
// The audit target the probe built for 102351 (trimmed to the fields the verifier reads).
// ani.zip had no row, and the franchise-wide absolute is 37, not 13.
const reSeason2 = {
  anilistId: 102351,
  idMal: 37799,
  title: 'Tokyo Ghoul:re 2',
  rawSearchTitles: ['Tokyo Ghoul:re 2'],
  titles: ['Tokyo Ghoul:re 2', 'tokyo ghoul re 2', 'Tokyo Ghoul:re Vol.2', 'Tokyo Ghoul:re Vol. 2',
    'Tokyo Ghoul:re Volume 2', 'tokyo ghoul re Vol.2', 'tokyo ghoul re Vol. 2', 'tokyo ghoul re Volume 2'],
  nativeTitles: ['東京喰種-トーキョーグール-:re 2'],
  format: 'TV',
  episodes: 12,
  latestAired: 12,
  nextEpisode: 1,
  mappedEpisode: null,
  absoluteEpisode: 37,
  allowedEpisodes: [1, 37],
  seasonHint: 2,
  year: 2018,
  relatedTitles: [reSeason1]
}
const episodeTarget = (episode, base = reSeason2) => ({ ...base, nextEpisode: episode,
  absoluteEpisode: base.absoluteEpisode ? base.absoluteEpisode - 1 + episode : null,
  allowedEpisodes: [episode, ...(base.absoluteEpisode ? [base.absoluteEpisode - 1 + episode] : [])] })

const horrible = manifestOf(horribleSubsReBatch)
const animeLand = manifestOf(animeLandReBatch)
const candidateOf = (manifest) => ({ title: manifest.name, infoHash: manifest.infoHash, isPack: true })
const paths = (manifest) => manifest.files.map(file => file.path)
const basename = (manifest, index) => manifest.files[index]?.path.split('/').at(-1)
const fileIndex = (manifest, episode) => manifest.files.findIndex((file, index) =>
  new RegExp(`(?:re - |EP )${String(episode).padStart(2, '0')}\\b`).test(basename(manifest, index)))
const verifyFile = (target, manifest, index, opts = {}) =>
  verifyBenchmarkTorrentManifest(candidateOf(manifest), target, manifest, { selectedFileIndexes: [index], ...opts })
const deliver = (target, manifest, opts = {}) => seasonalManifestDeliverySelection(target, manifest.name, manifest, opts)

// 1. The mapping itself, from relations and the file list alone.
assert.deepEqual(prequelContinuousPackMapping(reSeason2, paths(horrible), { headlines: [horrible.name] }), {
  status: 'mapped', prequelEpisodes: 12, episodes: 12, span: { lo: 1, hi: 24 }, localEpisode: 1, packEpisode: 13
})
assert.equal(prequelContinuousPackMapping(episodeTarget(12), paths(horrible), { headlines: [horrible.name] }).packEpisode, 24)

// 2. Delivery picks file 13 for episode 1, never the prequel's 01.
for (const episode of [1, 5, 12]) {
  const target = episodeTarget(episode)
  const selection = deliver(target, horrible)
  assert.deepEqual(selection.selectedFileIndexes, [fileIndex(horrible, 12 + episode)],
    `episode ${episode}: ${selection.selectedFileIndexes.map(index => basename(horrible, index))}`)
  assert.equal(selection.wholePackFallback, false)
  const verification = verifyFile(target, horrible, selection.selectedFileIndexes[0])
  assert.notEqual(verification.verdict, 'contradicted', `episode ${episode}: ${verification.conflicts}`)
  // The offset comes from relation counts, not from the file: it is never certified on that.
  assert.notEqual(verification.verdict, 'verified')
  assert.ok(verification.uncertainties.includes('selected_file_continuous_pack_offset_unproven_by_file'))
  assert.equal(verification.continuousPack.packEpisode, 12 + episode)
}

// 3. The local-number file is the prequel's episode: wrong season, not merely ambiguous.
for (const episode of [1, 5, 12]) {
  const verification = verifyFile(episodeTarget(episode), horrible, fileIndex(horrible, episode))
  assert.equal(verification.verdict, 'contradicted', `episode ${episode}`)
  assert.ok(verification.conflicts.includes('selected_file_wrong_season'), verification.conflicts.join(','))
}
// Wrong episode inside the target's own run stays a contradiction.
assert.ok(verifyFile(episodeTarget(1), horrible, fileIndex(horrible, 14)).conflicts.includes('selected_file_wrong_episode'))
assert.ok(verifyFile(episodeTarget(5), horrible, fileIndex(horrible, 13)).conflicts.includes('selected_file_wrong_episode'))
// A junk absolute that lands inside the prequel's run does not reopen its file.
const junkAbsolute = { ...reSeason2, absoluteEpisode: 4, allowedEpisodes: [1, 4] }
assert.ok(verifyFile(junkAbsolute, horrible, fileIndex(horrible, 4)).conflicts.includes('selected_file_wrong_season'))
assert.deepEqual(deliver(junkAbsolute, horrible).selectedFileIndexes, [fileIndex(horrible, 13)])
// The runtime mapping oracle sees the same veto.
assert.equal(verifySeasonalRuntimeFileMapping(candidateOf(horrible), reSeason2, horrible, fileIndex(horrible, 1)).verdict, 'contradicted')
assert.notEqual(verifySeasonalRuntimeFileMapping(candidateOf(horrible), reSeason2, horrible, fileIndex(horrible, 13)).verdict, 'verified')

// 4. A provider path naming the prequel file is rejected and ordinary mapping takes over.
{
  const hinted = seasonalManifestIntentFileSelection(horrible, {
    wantedEpisodes: [1, 37], seasonHint: 2,
    fileIndexHints: [{ index: fileIndex(horrible, 1), path: horrible.files[fileIndex(horrible, 1)].path.split('/').slice(1).join('/'), source: 'torrentio' }]
  }, { target: reSeason2, candidate: candidateOf(horrible) })
  assert.deepEqual(hinted.selectedFileIndexes, [fileIndex(horrible, 13)])
  assert.equal(hinted.usedFileIndexHint, false)
}

// 5. A worker that already holds the prequel file cannot publish it as the target's episode.
{
  const proof = seasonalRuntimeProofForCandidate(reSeason2, candidateOf(horrible))
  const intent = { targetMediaId: 102351, targetEpisode: 1, wantedEpisodes: [1, 37], seasonHint: 2, runtimeProof: proof }
  const local = seasonalManifestTargetFileMappings(horrible, [intent], { selectedFileIndexes: [fileIndex(horrible, 1)] })
  assert.deepEqual(local.mappings, [])
  const offset = seasonalManifestTargetFileMappings(horrible, [intent], { selectedFileIndexes: [fileIndex(horrible, 13)] })
  // Unverified identity (the files name the prequel's title) keeps it unpublished, too.
  assert.ok(offset.mappings.every(mapping => mapping.fileIndex !== fileIndex(horrible, 1)))
}

// 6. Negatives: local numbering is correct, or the shape is not proven.
// A season-2-only pack numbered 01-12 keeps its local numbers.
{
  const season2Only = {
    infoHash: '1111111111111111111111111111111111111111',
    name: '[HorribleSubs] Tokyo Ghoul re 2 (01-12) [1080p] (Unofficial batch)',
    files: horrible.files.filter(file => /\.mkv$/.test(file.path)).slice(12).map((file, index) => ({
      path: `[HorribleSubs] Tokyo Ghoul re 2 (01-12) [1080p] (Unofficial batch)/[HorribleSubs] Tokyo Ghoul re 2 - ${String(index + 1).padStart(2, '0')} [1080p].mkv`,
      length: file.length
    }))
  }
  assert.equal(prequelContinuousPackMapping(reSeason2, paths(season2Only), { headlines: [season2Only.name] }), null)
  for (const episode of [1, 5, 12]) {
    const selection = deliver(episodeTarget(episode), season2Only)
    assert.deepEqual(selection.selectedFileIndexes, [episode - 1], `season-2-only episode ${episode}`)
    const verification = verifyFile(episodeTarget(episode), season2Only, episode - 1)
    assert.equal(verification.continuousPack, undefined)
    assert.ok(!verification.conflicts.includes('selected_file_wrong_season'))
  }
}
// The real 01~12 batch: local numbering is all a 12-file pack can mean; no offset applies.
assert.equal(prequelContinuousPackMapping(reSeason2, paths(animeLand), { headlines: [animeLand.name] }), null)
assert.deepEqual(deliver(reSeason2, animeLand).selectedFileIndexes, [fileIndex(animeLand, 1)])
assert.ok(!verifyFile(reSeason2, animeLand, fileIndex(animeLand, 1)).conflicts.includes('selected_file_wrong_season'))

// The first :re season against the same 01-24 batch: its own episode 1 *is* file 01. Its
// prequel (√A) and its sequel (:re 2) are both 12 episodes, so 1..24 reads equally as
// prequel + target and target + sequel. Nothing is remapped and nothing is vetoed as another
// season: the files' own title evidence decides, exactly as before.
{
  const reFirst = {
    anilistId: 100240, title: 'Tokyo Ghoul:re', rawSearchTitles: ['Tokyo Ghoul:re'],
    titles: ['Tokyo Ghoul:re', 'tokyo ghoul re'], format: 'TV', episodes: 12, latestAired: 12,
    nextEpisode: 1, allowedEpisodes: [1, 25], absoluteEpisode: 25, seasonHint: 1, year: 2018,
    relatedTitles: [
      { id: 27899, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2015, titles: ['Tokyo Ghoul √A'] },
      { id: 102351, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2018, titles: ['Tokyo Ghoul:re 2'] }
    ]
  }
  assert.equal(prequelContinuousPackMapping(reFirst, paths(horrible), { headlines: [horrible.name] }).status, 'ambiguous')
  assert.deepEqual(deliver(reFirst, horrible).selectedFileIndexes, [fileIndex(horrible, 1)])
  const local = verifyFile(reFirst, horrible, fileIndex(horrible, 1))
  assert.ok(!local.conflicts.includes('selected_file_wrong_season'))
  // `Tokyo Ghoul re - 01` literally names this season: it keeps its certification.
  assert.equal(local.verdict, 'verified', `${local.conflicts} ${local.uncertainties}`)
  assert.equal(local.continuousPack.status, 'ambiguous')
  // Its own episode 13 is the sequel's first episode: still a different episode.
  assert.equal(verifyFile(reFirst, horrible, fileIndex(horrible, 13)).verdict, 'contradicted')
  // A sequel of unknown length is the same doubt.
  const unknownSequel = { ...reSeason2, relatedTitles: [reSeason1, { id: 9, relationType: 'SEQUEL', format: 'TV', titles: ['Tokyo Ghoul:re 3'] }] }
  assert.equal(prequelContinuousPackMapping(unknownSequel, paths(horrible), { headlines: [horrible.name] }).status, 'ambiguous')
  assert.deepEqual(deliver(unknownSequel, horrible).selectedFileIndexes, [fileIndex(horrible, 1)])
  // A sequel of a different length cannot fill 1..24 with the target: the offset holds.
  const longSequel = { ...reSeason2, relatedTitles: [reSeason1, { id: 9, relationType: 'SEQUEL', format: 'TV', episodes: 24, titles: ['Tokyo Ghoul:re 3'] }] }
  assert.equal(prequelContinuousPackMapping(longSequel, paths(horrible), { headlines: [horrible.name] }).status, 'mapped')
}

// Shapes that do not prove continuous numbering leave the existing behavior alone.
const mapping = (target, manifest, headlines = [manifest.name]) => prequelContinuousPackMapping(target, paths(manifest), { headlines })
const withoutFile = (episode) => ({ ...horrible, files: horrible.files.filter((_, index) => index !== fileIndex(horrible, episode)) })
for (const [label, target, manifest, headlines] of [
  ['no relation record', { ...reSeason2, relatedTitles: undefined }, horrible],
  ['prequel length unknown', { ...reSeason2, relatedTitles: [{ ...reSeason1, episodes: null }] }, horrible],
  ['prequel length disagrees', { ...reSeason2, relatedTitles: [{ ...reSeason1, episodes: 13 }] }, horrible],
  ['own length unknown', { ...reSeason2, episodes: null }, horrible],
  ['two serial prequels', { ...reSeason2, relatedTitles: [reSeason1, { ...reSeason1, id: 5, titles: ['Tokyo Ghoul √A'] }] }, horrible],
  ['alternative version or remake, not a prequel', { ...reSeason2, relatedTitles: [{ ...reSeason1, relationType: 'ALTERNATIVE' }] }, horrible],
  ['prequel is a film',{ ...reSeason2, relatedTitles: [{ ...reSeason1, format: 'MOVIE' }] }, horrible],
  ['prequel too short to tell from bonus numbers', { ...reSeason2, episodes: 21, relatedTitles: [{ ...reSeason1, episodes: 3 }] }, horrible],
  ['movie target', { ...reSeason2, format: 'MOVIE' }, horrible],
  ['OVA target', { ...reSeason2, format: 'OVA' }, horrible],
  ['an episode is missing from the run', reSeason2, withoutFile(7)],
  ['the run ends early', reSeason2, withoutFile(24)],
  ['headline states a season', reSeason2, horrible, ['[HorribleSubs] Tokyo Ghoul Re S2 (01-24) [1080p]']],
  ['headline states a season span', reSeason2, horrible, ['[HorribleSubs] Tokyo Ghoul Re S1-S2 (01-24) [1080p]']],
  ['headline span disagrees with the files', reSeason2, horrible, ['[HorribleSubs] Tokyo Ghoul Re (01-12) [1080p]']],
  ['requested episode beyond the season', { ...reSeason2, nextEpisode: 13 }, horrible]
]) {
  assert.equal(mapping(target, manifest, headlines), null, label)
}
// Season-stated basenames (S02E13) are a season's own numbering, not this shape.
{
  const tagged = { ...horrible, files: horrible.files.map(file => ({ ...file,
    path: file.path.replace(/re - (\d\d)/, (_, n) => `re S0${Number(n) > 12 ? 2 : 1}E${n}`) })) }
  assert.equal(mapping(reSeason2, tagged), null)
}

// 7. Identity is untouched: a different work's 01-24 batch with the same relation counts
// still never verifies, and a whole-pack fallback is not re-read.
{
  const otherWork = {
    infoHash: '2222222222222222222222222222222222222222',
    name: '[HorribleSubs] Tokyo Ghoul (01-24) [1080p] (Unofficial batch)',
    files: horrible.files.map(file => ({ ...file,
      path: file.path.replace(/Tokyo Ghoul Re \(01-24\)/, 'Tokyo Ghoul (01-24)').replace(/Tokyo Ghoul re - /, 'Tokyo Ghoul - ') }))
  }
  const selection = deliver(reSeason2, otherWork)
  for (const index of selection.selectedFileIndexes) {
    assert.notEqual(verifyFile(reSeason2, otherWork, index).verdict, 'verified', basename(otherWork, index))
  }
  for (let index = 0; index < otherWork.files.length; index++) {
    if (!/\.mkv$/.test(otherWork.files[index].path)) continue
    assert.notEqual(verifyFile(reSeason2, otherWork, index).verdict, 'verified', basename(otherWork, index))
  }
  const whole = verifyBenchmarkTorrentManifest(candidateOf(horrible), reSeason2, horrible,
    { selectedFileIndexes: horrible.files.flatMap((file, index) => /\.mkv$/.test(file.path) ? [index] : []), wholePackFallback: true })
  assert.equal(whole.continuousPack, undefined)
  assert.notEqual(whole.verdict, 'verified')
}

console.log('prequel-continuous pack episode mapping regressions passed')
