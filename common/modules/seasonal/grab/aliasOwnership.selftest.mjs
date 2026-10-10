// Identity-audit step 2 (strict-title-v23 / strict-file-v30 / audit-target-v15): the
// uncertainty-only identity families (missing release season, work context, bracketed title
// identity, extra parent season, shared relation alias, corpus collision, remake identity) are
// replaced by canonical names, explicit markers and one alias-ownership check. Every accepting
// rule is paired with the negative it must keep refusing; fixtures are generic.
//   node --experimental-default-type=module common/modules/seasonal/grab/aliasOwnership.selftest.mjs
import assert from 'node:assert/strict'
import { aliasOwnershipIndex, aliasOwnersFor, canonicalTitle, competingOwners, ownershipKey, releaseTitlePrefix } from './aliasOwnership.js'
import { verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'
import { seasonalManifestDeliverySelection } from './deliveryPlan.js'

const hash = '0123456789abcdef0123456789abcdef01234567'
const key = (title) => ownershipKey(canonicalTitle(title))

// ---- canonical names -------------------------------------------------------------------
for (const title of ['Example Saga Season 2', 'Example Saga 2nd Season', 'Example Saga Second Season', 'Example Saga S2', 'Example Saga II', 'Example Saga 2']) {
  assert.equal(key(title), 'examplesaga|2|1', title)
}
assert.equal(key('Example Saga Part 2'), 'examplesaga|1|2')
assert.equal(key('Example Saga 2nd Cour'), 'examplesaga|1|2')
assert.equal(key('Example Saga (2014)'), 'examplesaga|1|1', 'a title year is not part of the name')
assert.equal(canonicalTitle('Example Saga (2014)').year, 2014)
assert.equal(key('Mobile Suit 0083 Stardust'), 'mobilesuit0083stardust|1|1', 'a number inside the name stays')
// Format words: an extra's word marks the spelling `formatted`; `(TV)` and `The Animation` do not.
assert.deepEqual([canonicalTitle('Example Saga OVA').base, canonicalTitle('Example Saga OVA').formatted], ['examplesaga', true])
assert.deepEqual([canonicalTitle('Gekijouban Example Saga').base, canonicalTitle('Gekijouban Example Saga').formatted], ['examplesaga', true])
assert.deepEqual([canonicalTitle('Example Saga (TV)').base, canonicalTitle('Example Saga (TV)').formatted], ['examplesaga', false])
assert.equal(canonicalTitle('Example Saga HD Remaster').base, 'examplesaga')
// A run of two or more closing marks numbers a season; one is part of the name.
assert.equal(canonicalTitle('Example Saga!!').marks, 2)
assert.equal(canonicalTitle('Example Saga!').marks, 0)

// ---- the line's leading work name -----------------------------------------------------------
for (const [line, name] of [
  ['[Grp] Example Saga - 05 (640x480 DivX mp3) [ABCD1234].mkv', 'Example Saga'],
  ['[Grp]_Example_Saga_HD_Remaster_-_11_[720p].mkv', 'Example Saga HD Remaster'],
  ['Example.Saga.S01E05.Episode.Title.1080p.WEB-DL.mkv', 'Example Saga'],
  ['[Grp] Example Saga S01E05 1080p WEB-DL (Original Name, Multi-Subs)', 'Example Saga'],
  ['(Grp) Example Saga 116 [ABCD1234]', 'Example Saga 116'],
  ['[Grp] Mobile Suit 0083 Stardust BD Box E02 [1080p]', 'Mobile Suit 0083 Stardust']
]) assert.equal(releaseTitlePrefix(line), name, line)

// ---- the library ledger -----------------------------------------------------------------------
{
  const ledger = aliasOwnershipIndex([
    { id: 1, format: 'TV', episodes: 12, title: { romaji: 'Example Saga' }, synonyms: [] },
    { id: 2, format: 'TV', episodes: 12, title: { romaji: 'Example Saga 2nd Season' }, synonyms: [] },
    { id: 3, format: 'OVA', episodes: 1, title: { romaji: 'Example Saga OVA' }, synonyms: [] },
    { id: 4, format: 'TV', episodes: 24, title: { romaji: 'Other Story' }, synonyms: [] }
  ], (media) => media.id === 4 ? ['Example Saga'] : [])
  const owners = aliasOwnersFor(1, ['Example Saga'], ledger)
  assert.deepEqual(owners.map((owner) => `${owner.key}@${owner.id}`).sort(),
    ['examplesaga|1|1@3', 'examplesaga|1|1@4', 'examplesaga|2|1@2'], 'every season of the base, every library spelling, ani.zip titles included')
  assert.deepEqual(owners.find((owner) => owner.id === 3).spellings, ['0f'], 'the OVA answers only through its format word')
  assert.deepEqual(aliasOwnersFor(1, ['Example Saga'], null), [])
}

// ---- who could hold what the line states ------------------------------------------------------
{
  const target = { anilistId: 1, format: 'TV', year: 2011, relatedTitles: [
    { id: 2, relationType: 'SIDE_STORY', format: 'OVA', episodes: 2, year: 2012, titles: ['Example Saga OVA'] },
    { id: 3, relationType: 'ALTERNATIVE', format: 'TV', episodes: 24, year: 1990, titles: ['Example Saga (TV)'] }
  ] }
  const k = 'examplesaga|1|1'
  assert.deepEqual(competingOwners(target, k, { episode: 5 }), [3], 'the OVA cannot hold 05; the OVA spelling needs its format word')
  assert.deepEqual(competingOwners(target, k, { episode: 1, formatted: true }), [2, 3], 'a line with a format word names the OVA spelling too')
  assert.deepEqual(competingOwners(target, k, { episode: 30 }), [], 'nobody else holds 30')
  assert.deepEqual(competingOwners(target, k, { episode: 5, years: [2011] }), [], 'the stated own year sets the 1990 series aside')
  assert.deepEqual(competingOwners(target, k, { episode: null, numberless: true }), [], 'a numberless line is no series episode')
  assert.deepEqual(competingOwners({ ...target, format: 'OVA' }, k, { episode: 1, formatted: true, formatMarked: true }), [2],
    'the extra\'s own marker sets other formats aside')
  assert.deepEqual(competingOwners(target, k, { episode: 30, installmentIndex: true }), [3], 'an installment index is no episode count for a series')
  const sequel = { anilistId: 5, relatedTitles: [{ id: 6, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga the Beginning'] }] }
  assert.deepEqual(competingOwners(sequel, k, { episode: 3 }), [])
  assert.deepEqual(competingOwners(sequel, k, { episode: 3, headPresumed: true }), [6], 'the prequel owns the head its name starts with')
  const marked = { anilistId: 7, relatedTitles: [{ id: 8, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga!!'] }] }
  assert.deepEqual(competingOwners(marked, k, { episode: 3, marks: 0 }), [8])
  assert.deepEqual(competingOwners(marked, k, { episode: 3, marks: 3 }), [], 'a `!!!` line is not the `!!` entry')
}

// ---- the verifier ---------------------------------------------------------------------------------
const tv = { anilistId: 1, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'], format: 'TV',
  seasonHint: 1, nextEpisode: 3, episodes: 12, latestAired: 12, year: 2011, relatedTitles: [] }
const line = (title, target = tv) => verifyBenchmarkCandidate({ title, infoHash: hash }, target)
{
  // A short name proves identity when nothing else answers to it.
  const short = { ...tv, rawSearchTitles: ['Kiri'], titles: ['Kiri'] }
  assert.equal(line('[Grp] Kiri - 03 [1080p].mkv', short).verdict, 'verified')
  const owned = line('[Grp] Kiri - 03 [1080p].mkv', { ...short, aliasOwners: [{ key: 'kiri|1|1', id: 9, episodes: 26, year: 1999, format: 'TV', spellings: ['0'] }] })
  assert.equal(owned.verdict, 'ambiguous')
  assert.ok(owned.uncertainties.includes('unproven_alias_ownership'))
  // A season-qualified alias read canonically.
  const s2 = { ...tv, seasonHint: 2, rawSearchTitles: ['Example Saga 2nd Season'], titles: ['Example Saga 2nd Season'] }
  assert.equal(line('[Grp] Example Saga S2 - 03 [1080p].mkv', s2).verdict, 'verified')
  assert.equal(line('[Grp] Example Saga Second Season - 03 [1080p].mkv', s2).verdict, 'verified')
  assert.notEqual(line('[Grp] Example Saga - 03 [1080p].mkv', s2).verdict, 'verified', 'the bare name is not the season-2 entry\'s')
  assert.equal(line('[Grp] Example Saga S3 - 03 [1080p].mkv', s2).verdict, 'contradicted')
  // The season this entry is: 1 with no prequel, so a later stated season contradicts it.
  assert.ok(line('[Grp] Example Saga S02E03 [1080p].mkv', { ...tv, seasonHint: null }).conflicts.includes('wrong_season'))
  // `Nth Season` is how releases spell a part-numbered entry's `Part N`.
  const part = { ...tv, seasonHint: 4, partHint: 2, rawSearchTitles: ['Example Saga: Final Chapter Part 2'], titles: ['Example Saga: Final Chapter Part 2'] }
  assert.equal(line('[Grp] Example Saga - Final Chapter 2nd Season - 03 [1080p].mkv', part).verdict, 'verified')
  assert.notEqual(line('[Grp] Example Saga - Final Chapter 3rd Season - 03 [1080p].mkv', part).verdict, 'verified')
  // ...unless another work answers to that season of the name: then S02 is that work's.
  const cour = { ...tv, seasonHint: 1, partHint: 2, rawSearchTitles: ['Example Saga Part 2'], titles: ['Example Saga Part 2'] }
  assert.equal(line('[Grp] Example Saga 2nd Season - 03 [1080p].mkv', cour).verdict, 'verified')
  assert.notEqual(line('[Grp] Example Saga S02E03 [1080p].mkv', { ...cour,
    relatedTitles: [{ id: 7, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga Season 2'] }] }).verdict, 'verified')
  assert.ok(line('[Grp] Example Saga - Final Chapter - 03 [1080p].mkv', { ...part, nextEpisode: 3 }).uncertainties.includes('unproven_part_restart_episode'))
}
{
  // Episode readings: a bare number after the full name, `END`, four digits; not a sequel's name.
  assert.equal(line('[Grp] Example Saga 03 (BD 720p) [ABCD1234]').statedEpisode, 3)
  assert.equal(line('[Grp] Example Saga - 03 END [720p].mkv').verdict, 'verified')
  assert.equal(line('[Grp] Example Saga - 1086 (1080p).mkv', { ...tv, nextEpisode: 1086, episodes: null }).verdict, 'verified')
  assert.equal(line('[Grp] Example Saga - 2019 [1080p].mkv', { ...tv, nextEpisode: 2019, episodes: null }).statedEpisode, null, 'a year is not episode 2019')
  const withSequel = { ...tv, nextEpisode: 2, relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga 2'] }] }
  assert.notEqual(line('[Grp] Example Saga 2 [BD 1080p]', withSequel).verdict, 'verified', '`Example Saga 2` is the sequel, not episode 2')
  // A stated season numbers continuously into the sequel part past this part's own count.
  const partOne = { ...tv, seasonHint: 2, nextEpisode: 8, episodes: 13, allowedEpisodes: [8, 21], absoluteEpisode: 21,
    rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'],
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 13, titles: ['Example Saga 2: Part II'] }] }
  assert.ok(line('[Grp] Example Saga S2 - 21 [720p].mkv', partOne).conflicts.includes('wrong_episode'))
  // An unnumbered release is a standalone work's only episode, never its second.
  const film = { ...tv, format: 'MOVIE', episodes: 3, nextEpisode: 2, seasonHint: null }
  assert.equal(line('[Grp] Example Saga (BD 1080p)', { ...film, nextEpisode: 1 }).verdict, 'verified')
  assert.notEqual(line('[Grp] Example Saga (BD 1080p)', film).verdict, 'verified')
}
{
  // Work-kind words: another kind of work for a series, unless listed with `+` in a package.
  for (const title of ['[Grp] Example Saga OVA - 03.mkv', '[Grp] Example Saga - 03 [Side Story].mkv', '[Grp] Example Saga Recap - 03.mkv',
    '[Grp] Example Saga - 03 [Movie].mkv']) {
    assert.ok(line(title).conflicts.includes('work_kind_for_series'), title)
  }
  assert.ok(!line('[Grp] Example Saga S01 + OVA [Batch]').conflicts.includes('work_kind_for_series'), 'a package listing its extras')
  assert.ok(!line('[Grp] Example Saga (Season 01 to 03+Movies+Specials) [Batch]').conflicts.includes('work_kind_for_series'))
  assert.ok(line('[Grp] Example Saga - 03 [Disney+ Side Story].mkv').conflicts.includes('work_kind_for_series'), '`Disney+` lists nothing')
  const titled = { ...tv, rawSearchTitles: ['Example Saga Gaiden'], titles: ['Example Saga Gaiden'] }
  assert.equal(line('[Grp] Example Saga Gaiden - 03.mkv', titled).verdict, 'verified', 'a work-kind word in the target\'s own name')
  // `(TV)` names the series, never its film or extra; `The Movie` names the film, not the OVA.
  const ova = { ...tv, format: 'OVA', episodes: 2, nextEpisode: 1, seasonHint: null, rawSearchTitles: ['Example Saga OVA'], titles: ['Example Saga OVA'] }
  assert.ok(line('[Grp] Example Saga (TV) - 01.mkv', ova).conflicts.includes('tv_for_non_tv_target'))
  assert.ok(line('[Grp] Example Saga The Movie.mkv', { ...ova, episodes: 1 }).conflicts.includes('movie_for_extra_target'))
  // The extra's own marker sets the same-named parent series aside; without it the parent keeps 01.
  const withParent = { ...ova, relatedTitles: [{ id: 2, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.equal(line('[Grp] Example Saga OVA - 01.mkv', withParent).verdict, 'verified')
  assert.ok(line('[Grp] Example Saga - 01.mkv', withParent).uncertainties.includes('unproven_alias_ownership'))
  assert.ok(line('[Grp] Example Saga S2 - 01.mkv', withParent).uncertainties.includes('unproven_alias_ownership'),
    'the parent owns every season the line states of its name')
  // A bracket holding exactly what a related title adds to the name names that work.
  const kai = { ...tv, relatedTitles: [{ id: 2, relationType: 'ALTERNATIVE', format: 'TV', titles: ['Example Saga Kai'] }] }
  assert.ok(line('[Kai] Example Saga - 03 [1080p].mkv', kai).conflicts.includes('wrong_sibling:2'))
  assert.equal(line('[Kai] Example Saga - 03 [1080p].mkv').verdict, 'verified', 'a group named Kai with no such relation')
  // A run of marks naming a related installment the target is not spelled with.
  const marked = { ...tv, rawSearchTitles: ['examplesaga', 'Example Saga!: Subtitle'], titles: ['Example Saga!: Subtitle'],
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga!!: Second Subtitle'] }] }
  assert.ok(line('[Grp] Example Saga!! - 03 [360p].mkv', marked).conflicts.includes('wrong_punctuation_season'))
  assert.equal(line('[Grp] Example Saga - 03 [360p].mkv', marked).verdict, 'verified')
  // A year in a square bracket is a group's or an encode's, not the work's.
  const remake = { ...tv, year: 1999, aliasOwners: [{ key: 'examplesaga|1|1', id: 9, episodes: 148, year: 2011, format: 'TV', spellings: ['0'] }] }
  assert.equal(line('[Grp] Example Saga (1999) - 03 [1080p].mkv', remake).verdict, 'verified')
  assert.notEqual(line('[Grp 1999] Example Saga - 03 [1080p].mkv', remake).verdict, 'verified')
}
{
  // Torrent manifests: the package name is a pack line; files prove their own work.
  const pack = (target, name, paths, selected = 0) => verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, target,
    { infoHash: hash, name, files: paths.map((path) => ({ path: `${name}/${path}`, length: 7e8 })) }, { selectedFileIndexes: [selected] })
  assert.equal(pack(tv, 'Unrelated Collection', ['Example Saga - 03.mkv']).verdict, 'verified')
  assert.ok(pack(tv, 'Example Saga [BD]', ['Specials/Example Saga - 03.mkv']).conflicts.includes('selected_file_work_kind_in_path'))
  // No folder name is identity, but `..` is no folder of the torrent at all.
  assert.ok(pack(tv, 'Example Saga [BD]', ['../Example Saga - 03.mkv']).conflicts.includes('selected_file_unsafe_path_segment'))
  // A pack line several works answer to (`Example Saga` names the series and, with its word,
  // the OVA) is settled by a selected file that proves its own work.
  const bundle = { ...tv, relatedTitles: [{ id: 2, relationType: 'SIDE_STORY', format: 'OVA', episodes: 2, titles: ['Example Saga OVA'] }] }
  const files = ['Example Saga S01E03.mkv', 'OVA/Example Saga OVA - 01.mkv']
  assert.equal(pack(bundle, 'Example Saga S01 + OVA', files).verdict, 'verified')
  assert.notEqual(pack(bundle, 'Example Saga S01 + OVA', files, 1).verdict, 'verified')
  // Without a season the pack line names the OVA beside the series, and nothing resolves it.
  assert.equal(pack(bundle, 'Example Saga + OVA', ['Example Saga - 03.mkv', 'OVA/Example Saga OVA - 01.mkv']).verdict, 'contradicted')
}
{
  // A torrent holding one video selects it when the oracle proves it, whatever the filename reader sees.
  const long = { ...tv, nextEpisode: 1086, episodes: null, latestAired: 1100 }
  const name = '[Grp] Example Saga - 1086 (1080p) [ABCD1234].mkv'
  const manifest = { infoHash: hash, name, files: [{ path: name, length: 7e8 }] }
  assert.deepEqual(seasonalManifestDeliverySelection(long, name, manifest, { candidate: { title: name, infoHash: hash } }).selectedFileIndexes, [0])
  assert.deepEqual(seasonalManifestDeliverySelection({ ...long, nextEpisode: 1087 }, name, manifest, { candidate: { title: name, infoHash: hash } }).selectedFileIndexes, [])
}

console.log('alias ownership selftests passed: canonical names, line prefix, ledger, owners, verifier rules, manifests, one-video selection')
