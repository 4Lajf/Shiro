// Identity-audit step 2 (strict-title-v23 / strict-file-v30 / audit-target-v15): the
// uncertainty-only identity families (missing release season, work context, bracketed title
// identity, extra parent season, shared relation alias, corpus collision, remake identity) are
// replaced by canonical names, explicit markers and one alias-ownership check. Every accepting
// rule is paired with the negative it must keep refusing; fixtures are generic.
// Review round 1 (strict-title-v24 / strict-file-v31 / audit-target-v16): one ledger definition
// (`listAliasOwnershipIndex`: list entries and their relation nodes, no ani.zip titles), the
// punctuation run read before trailing qualifiers, letters of every script, and the doubts that
// do not depend on how complete the ledger is (unqualified head, name qualifier, related
// bracket, pack beyond the own count).
// Review round 2 (strict-title-v25 / strict-file-v32 / audit-target-v17): a mixed-script title
// answers to its Latin projection (ledger rows and strength), a direct serial prequel's
// numbering carried on into the target keeps it an owner, a part's own season-continuous
// number is not the next part's, the runtime proof carries the ledger rows, and the app's
// list query selects every field the ledger reads.
//   node --experimental-default-type=module common/modules/seasonal/grab/aliasOwnership.selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { aliasOwnershipIndex, aliasOwnersFor, canonicalTitle, competingOwners, latinProjection, listAliasOwnershipIndex, ownershipKey, prequelNumberingContinues, releaseTitlePrefix } from './aliasOwnership.js'
import { verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest } from './benchmarkVerifier.js'
import { normalizeSeasonalRuntimeProof, seasonalManifestDeliverySelection, seasonalRuntimeProofForCandidate } from './deliveryPlan.js'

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
    { id: 4, format: 'TV', episodes: 24, title: { romaji: 'Other Story' }, synonyms: ['Example Saga'] }
  ])
  const owners = aliasOwnersFor(1, ['Example Saga'], ledger)
  assert.deepEqual(owners.map((owner) => `${owner.key}@${owner.id}`).sort(),
    ['examplesaga|1|1@3', 'examplesaga|1|1@4', 'examplesaga|2|1@2'], 'every season of the base, every AniList title and synonym')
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

// ---- review round 1 ----------------------------------------------------------------------------
{
  // Letters of every script: a Cyrillic title keeps its name instead of collapsing to `2`.
  assert.deepEqual([canonicalTitle('Мой брак 2').base, canonicalTitle('Мой брак 2').season], ['моибрак', 2])
  const cyrillic = { ...tv, seasonHint: 2, rawSearchTitles: ['Example Saga 2nd Season', 'Мой брак 2'], titles: ['Example Saga 2nd Season', 'Мой брак 2'] }
  assert.notEqual(line('[Grp] Другая история 2 - 03 [1080p].mkv', cyrillic).verdict, 'verified', 'another Cyrillic name with the same digit')
  assert.equal(line('[Grp] Мой брак 2 - 03 [1080p].mkv', cyrillic).verdict, 'verified', 'the Cyrillic name itself')
}
{
  // A mixed-script alias matched by its Latin part: the name the line states is checked too.
  const titles = ['Example Saga: Village Arc', 'Истребитель демонов: Example Saga. Деревня кузнецов']
  const arc = { ...tv, seasonHint: 4, nextEpisode: 3, allowedEpisodes: [3], episodes: 11, rawSearchTitles: titles, titles,
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'TV', episodes: 11, titles: ['Example Saga: District Arc'] }],
    aliasOwners: [{ key: 'examplesaga|1|1', id: 7, episodes: 26, year: 2019, format: 'TV', spellings: ['0'] }] }
  const head = line('[Grp] Example Saga - 03 [720p].mkv', arc)
  assert.ok(head.uncertainties.includes('unproven_alias_ownership'), head.uncertainties.join(','))
  assert.equal(line('[Grp] Example Saga - Village Arc - 03 [720p].mkv', arc).verdict, 'verified', 'the arc name stated')
}
{
  // The punctuation run is read before trailing qualifiers; an owner never spelled with marks
  // still competes; only an owner spelled solely with another run is set aside.
  assert.equal(canonicalTitle('Example Saga!! (TV)').run, 2)
  assert.equal(canonicalTitle('Example Saga!! (2021)').marks, 2)
  assert.equal(canonicalTitle('Example Saga!').run, 1)
  const k = 'examplesaga|1|1'
  const ownerSpelled = (spellings) => ({ anilistId: 1, aliasOwners: [{ key: k, id: 9, episodes: 12, year: null, format: 'TV', spellings }] })
  assert.deepEqual(competingOwners(ownerSpelled(['0']), k, { episode: 3, marks: 2 }), [9], 'no recorded run is not a different run')
  assert.deepEqual(competingOwners(ownerSpelled(['1']), k, { episode: 3, marks: 2 }), [], '`Show!` is not `Show!!`')
  assert.deepEqual(competingOwners(ownerSpelled(['1', '2']), k, { episode: 3, marks: 2 }), [9])
  // A film trilogy beside a TV series of the same `!!` name: the series' episode 03 is not part 3.
  const trilogy = { ...tv, format: 'MOVIE', episodes: 3, nextEpisode: 3, seasonHint: null, rawSearchTitles: ['Example Saga!! Wave!!'], titles: ['Example Saga!! Wave!!'],
    relatedTitles: [{ id: 2, relationType: 'ALTERNATIVE', format: 'TV', episodes: 12, year: 2021, titles: ['Example Saga!! Wave!! (TV)'] }] }
  const series = line('[Grp] Example Saga!! Wave!! - 03 [1080p][Multiple Subtitle].mkv', trilogy)
  assert.notEqual(series.verdict, 'verified')
  assert.ok(series.uncertainties.includes('unproven_alias_ownership'), series.uncertainties.join(','))
}
{
  // One ledger definition: list entries, then the anime relation nodes they carry.
  const listed = listAliasOwnershipIndex([
    { id: 1, format: 'TV', episodes: 13, title: { romaji: 'Example Saga 2nd Season' }, synonyms: ['Example Saga (2025)'], relations: { edges: [
      { relationType: 'PREQUEL', node: { id: 2, type: 'ANIME', format: 'OVA', episodes: 1, title: { romaji: 'Example Saga Bridge' }, synonyms: [] } },
      { relationType: 'OTHER', node: { id: 3, type: 'ANIME', format: 'TV', episodes: 12, startDate: { year: 2023 }, title: { romaji: 'Example Saga' }, synonyms: [] } },
      { relationType: 'SOURCE', node: { id: 4, type: 'MANGA', format: 'MANGA', title: { romaji: 'Example Saga' }, synonyms: [] } }
    ] } }
  ])
  assert.deepEqual(aliasOwnersFor(1, ['Example Saga 2nd Season', 'Example Saga (2025)'], listed).map((owner) => `${owner.key}@${owner.id}:${owner.year}`),
    ['examplesaga|1|1@3:2023'], 'a relation node owns the bare head; a manga never does')
  assert.equal(aliasOwnershipIndex.length, 1, 'the index takes no extra title source (no ani.zip titles)')
}
{
  // The unqualified head: whatever the ledger holds, a line naming only a head the target
  // answers to through a year or a later installment does not prove the target.
  const sequel = { ...tv, seasonHint: 2, year: 2025, nextEpisode: 1, episodes: 13,
    rawSearchTitles: ['Example Saga 2nd Season', 'Example Saga (2025)'], titles: ['Example Saga 2nd Season', 'Example Saga (2025)'],
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'OVA', episodes: 1, titles: ['Example Saga Bridge'] }] }
  const bare = line('[Grp] Example Saga - 01 (1080p) [AABBCCDD].mkv', sequel)
  assert.equal(bare.verdict, 'ambiguous')
  assert.ok(bare.uncertainties.includes('unproven_unqualified_head'), bare.uncertainties.join(','))
  assert.equal(line('[Grp] Example Saga (2025) - 01 (1080p).mkv', sequel).verdict, 'verified', 'the alias year stated')
  assert.equal(line('[Grp] Example Saga S2 - 01 (1080p).mkv', sequel).verdict, 'verified', 'the season stated')
  // A one-episode ONA bridging the seasons is an extra too.
  const onaBridge = { ...tv, format: 'ONA', seasonHint: 2, year: 2020, nextEpisode: 5, episodes: 11, rawSearchTitles: ['Example Saga’', 'Example Saga 2'], titles: ['Example Saga’', 'Example Saga 2'],
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'ONA', episodes: 1, titles: ['Example Saga Episode 12'] },
      { id: 3, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga X'] }] }
  assert.ok(line('[Grp] Example Saga - 05 [720p].mkv', onaBridge).uncertainties.includes('unproven_unqualified_head'))
  assert.equal(line('[Grp] Example Saga 2 - 05 [720p].mkv', onaBridge).verdict, 'verified', 'the season stated')
  // A remake's year-qualified primary title.
  const remake = { ...tv, year: 2014, rawSearchTitles: ['Example Saga (2014)', 'Example Saga'], titles: ['Example Saga (2014)', 'Example Saga'] }
  assert.ok(line('[Grp] Example Saga - 03 [BD 1080p].mkv', remake).uncertainties.includes('unproven_unqualified_head'))
  assert.equal(line('[Grp] Example Saga (2014) - 03 [BD 1080p].mkv', remake).verdict, 'verified')
  // A remake with no relation to its original, known by a year-qualified synonym and a bare English title.
  const later = { ...tv, seasonHint: 8, year: 2001, nextEpisode: 40, episodes: 52, absoluteEpisode: 215,
    rawSearchTitles: ['Example Saga: Road', 'Example Saga', 'Example Saga (2001)'], titles: ['Example Saga: Road', 'Example Saga', 'Example Saga (2001)'], relatedTitles: [] }
  assert.ok(line('[Grp] Example Saga - 40 [DVD].mkv', later).uncertainties.includes('unproven_unqualified_head'))
  assert.ok(!line('[Grp] Example Saga - 215 [DVD].mkv', later).uncertainties.includes('unproven_unqualified_head'),
    'a number only the continuous numbering reaches')
  // A long-runner TVDB files as season 4 is still its franchise's first entry: no doubt.
  const longRunner = { ...tv, seasonHint: 4, nextEpisode: 850, episodes: null, latestAired: 900, relatedTitles: [] }
  assert.equal(line('[Grp] Example Saga - 850 [720p].mkv', longRunner).verdict, 'verified')
  // A serial prequel in the relations is evidence either way: the ownership check decides.
  const knownPrequel = { ...sequel, rawSearchTitles: ['Example Saga 2nd Season', 'Example Saga'], titles: ['Example Saga 2nd Season', 'Example Saga'],
    relatedTitles: [{ id: 3, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga: Before'] }] }
  assert.ok(!line('[Grp] Example Saga - 01 [720p].mkv', knownPrequel).uncertainties.includes('unproven_unqualified_head'))
  assert.equal(line('[Grp] Example Saga - 03 [BD 1080p].mkv').verdict, 'verified', 'a first season named by its own head')
  // The target's own `(TV)` qualifier settles a year-spelled head: the other owner is an OVA.
  const tvQualified = { ...tv, year: 2024, rawSearchTitles: ['Example Saga (TV)', 'Example Saga (2024)'], titles: ['Example Saga (TV)', 'Example Saga (2024)'],
    relatedTitles: [{ id: 2, relationType: 'ALTERNATIVE', format: 'OVA', episodes: 1, year: 2018, titles: ['Example Saga'] }] }
  assert.equal(line('[Grp] Example Saga (TV) - 03 [720p].mkv', tvQualified).verdict, 'verified', '(TV) states the qualifier')
  assert.ok(line('[Grp] Example Saga - 03 [720p].mkv', tvQualified).uncertainties.includes('unproven_unqualified_head'), 'the bare head does not')
  // A name closing in a symbol mark the line omits, beside a parent series whose title opens
  // with the bare head (`Example Saga: Long Subtitle`): the line names the parent.
  const marked = { ...tv, format: 'TV_SHORT', nextEpisode: 2, allowedEpisodes: [2], rawSearchTitles: ['Example Saga▽'], titles: ['Example Saga▽'],
    relatedTitles: [{ id: 2, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Ureshii Example Monogatari', 'Example Saga: Would You Love a Long Subtitle'] }] }
  assert.ok(line('[Grp] Example Saga - 02 [720p].mkv', marked).uncertainties.includes('unproven_unqualified_head'))
  assert.equal(line('[Grp] Example Saga▽ - 02 [720p].mkv', marked).verdict, 'verified', 'the mark stated')
  // A parent with another head (`Other Camp△`) does not answer to the bare name.
  assert.equal(line('[Grp] Example Saga - 02 [720p].mkv', { ...marked, relatedTitles: [{ id: 2, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Other Camp△'] }] }).verdict,
    'verified', 'the mark alone is no doubt')
}
{
  // A bracketed qualifier in the name position that no target title explains.
  const qualified = line('[Grp] Example Saga (Zoku-hen) - 03 [720p][Multiple Subtitle].mkv')
  assert.equal(qualified.verdict, 'ambiguous')
  assert.ok(qualified.uncertainties.includes('unproven_title_qualifier'))
  const english = { ...tv, rawSearchTitles: ['Example Saga', 'My Example Story'], titles: ['Example Saga', 'My Example Story'] }
  assert.equal(line('[Grp] Example Saga (My Example Story) - 03 [ABCD1234].mkv', english).verdict, 'verified', 'the English title the target owns')
  assert.equal(line('[Grp] Example Saga (Dual Audio) - 03.mkv').verdict, 'verified', 'release copy')
  assert.equal(line('[Grp] Example Saga (TV) - 03.mkv').verdict, 'verified', 'a format word')
  assert.equal(line('[Grp] Example Saga - 03 (Zoku-hen).mkv').verdict, 'verified', 'not in the name position')
}
{
  // A bracket that carries what a direct relation's title adds to the target's.
  const kai = { ...tv, relatedTitles: [{ id: 2, relationType: 'ALTERNATIVE', format: 'TV', titles: ['Example Saga Kai'] }] }
  assert.ok(line('[Grp] Example Saga - 03 [Kai 1080p].mkv', kai).uncertainties.includes('unproven_related_bracket'))
  assert.equal(line('[Grp] Example Saga - 03 [1080p].mkv', kai).verdict, 'verified')
  assert.ok(!line('[Grp] Example Saga (S01 + Kai) [Batch]', kai).uncertainties.includes('unproven_related_bracket'), 'a package listing')
}
{
  // Packaging past the entry's own count is a longer work's (the original beside a remake).
  const twelve = { ...tv, nextEpisode: 1, allowedEpisodes: [1] }
  for (const name of ['Example Saga (Ep.1-26) [DVDRip]', 'Example Saga (Ep.1-24) [BD 1080p]']) {
    assert.ok(line(name, twelve).uncertainties.includes('unproven_pack_beyond_own_count'), name)
  }
  assert.ok(!line('Example Saga 001-24 (Seasons 1-2) [1080p]', twelve).uncertainties.includes('unproven_pack_beyond_own_count'), 'a stated season span')
  const files = (root, count) => Array.from({ length: count }, (_, index) => ({ path: `${root}/Example Saga - ${String(index + 1).padStart(2, '0')}.mkv`, length: 4e8 }))
  const proof = (root, count, target = twelve) => verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, target,
    { infoHash: hash, name: root, files: files(root, count) }, { selectedFileIndexes: [0] })
  for (const count of [26, 24]) {
    const pack = proof('Example Saga [DVDRip]', count)
    assert.notEqual(pack.verdict, 'verified', `${count} numbered files for a 12-episode entry`)
    assert.ok(pack.uncertainties.includes('manifest_pack_beyond_own_count'))
  }
  assert.equal(proof('Example Saga [BD]', 12).verdict, 'verified')
  assert.equal(proof('Example Saga [BD]', 14).verdict, 'verified', 'two extras numbered on')
  assert.equal(proof('Example Saga [BD]', 26, { ...twelve, episodes: 26 }).verdict, 'verified')
}

{
  // `(TV)` in the line sets a film, OVA or ONA of the name aside.
  const k = 'examplesaga|1|1'
  const withOna = { anilistId: 1, format: 'TV', relatedTitles: [{ id: 2, relationType: 'PARENT', format: 'ONA', episodes: 2, titles: ['Example Saga'] }] }
  assert.deepEqual(competingOwners(withOna, k, { episode: 1 }), [2])
  assert.deepEqual(competingOwners(withOna, k, { episode: 1, tvMarked: true }), [])
  // Title text resumed after an inner bracket is part of the name; a separated subtitle is not.
  assert.ok(line('[Grp] Example Saga [Grp2] Other Work - 03.mkv').uncertainties.includes('unproven_title_qualifier'))
  assert.equal(line('[Grp] Example Saga [Grp2] - 03.mkv').verdict, 'ambiguous', 'a bracket in the name position')
  // A bracket spelling a related work's whole title.
  // (A long one is already a sibling conflict; a short one is too weak to be read in the line.)
  const sideStory = { ...tv, relatedTitles: [{ id: 2, relationType: 'SIDE_STORY', format: 'OVA', titles: ['Lantern'] }] }
  assert.ok(line('[Grp] Example Saga - 03 [Lantern].mkv', sideStory).uncertainties.includes('unproven_related_bracket'))
  assert.equal(line('[Grp] Example Saga - 03 [Lantern 1080p].mkv', sideStory).verdict, 'verified', 'the title among other words is no claim')
  // Tracker packaging with a total other than the own count, or a range the total cannot hold.
  const two = { ...tv, episodes: 2, nextEpisode: 1, allowedEpisodes: [1] }
  for (const packaging of ['ep. 1-2 of 12', 'ep. 1-3 of 2', 'ep. 0-2 of 2']) {
    assert.ok(line(`[Grp] Example Saga - 01 (${packaging}).mkv`, two).uncertainties.includes('unproven_stated_packaging'), packaging)
  }
  assert.equal(line('[Grp] Example Saga - 01 (ep. 1-2 of 2).mkv', two).verdict, 'verified')
}

{
  // benchmarkVerifierBrackets.selftest.mjs (master, strict-title-v21) was deleted with the
  // bracketed-title family in step 2. Its negatives, re-asserted with the current expectation:
  // a bracket no catalogued work answers to is not identity (the 2026-10-10 audit measured the
  // family at ~400 true releases per half for 23-46 false positives the ownership check also
  // stops), while a bracket naming a related work, or the words its title adds, still is.
  const bare = { ...tv, year: 2011, relatedTitles: [] }
  for (const tag of ['Other-Work-2', 'Remastered Other Work', 'Kuro', '21st', '10th', 'HD Remaster', 'US Cut', 'R2 1080p', 'Weekly Shonen Sunday', 'Remake', 'Wrong Work']) {
    assert.equal(line(`[Grp] Example Saga - 03 [${tag}].mkv`, bare).verdict, 'verified', `uncatalogued [${tag}]`)
  }
  // `Especial` is `Special` in Spanish and Portuguese releases (`[Grp] [BD][Especial] Show 02`).
  for (const name of ['[Grp] [BD][1080p][Especial] Example Saga 03 [3F54B67B].mkv', '[Grp] Example Saga - Especiales 03.mkv', '[Grp] Example Saga - 03 [Especiais].mkv']) {
    assert.equal(line(name, bare).verdict, 'contradicted', name)
  }
  for (const tag of ['Side Story', 'EngSub Side Story', 'Movie']) {
    assert.equal(line(`[Grp] Example Saga - 03 [${tag}].mkv`, bare).verdict, 'contradicted', `work kind [${tag}]`)
  }
  const edition = (relatedTitle, relationType = 'ALTERNATIVE', format = 'TV') => ({ ...bare, relatedTitles: [{ id: 9, relationType, format, titles: [relatedTitle] }] })
  for (const [name, target] of [
    ['[Grp] Example Saga - 03 [HD Remaster].mkv', edition('Example Saga HD Remaster')],
    ['[Grp] Example Saga - 03 (HD Remaster).mkv', edition('Example Saga HD Remaster')],
    ['[HD Remaster] Example Saga - 03.mkv', edition('Example Saga HD Remaster')],
    ['[Grp] Example Saga - 03 [Weekly].mkv', edition('Example Saga Weekly', 'SIDE_STORY', 'SPECIAL')],
    ['[Grp] Example Saga - 03 [R2 1080p].mkv', edition('Example Saga R2')],
    ['[Other] Example Saga - 03.mkv', edition('Other')],
    ['[Grp] Example Saga (Other Arc) - 03.mkv', bare],
    ['[Grp] Example Saga [Other Work] - 03.mkv', bare]
  ]) assert.notEqual(line(name, target).verdict, 'verified', `${name} beside ${target.relatedTitles.map((r) => r.titles[0]).join('|') || 'no relation'}`)
}
// ---- review round 2 (strict-title-v25 / strict-file-v32 / audit-target-v17) -------------------------
{
  // A mixed-script title is matched by its Latin letters alone, so it answers to that
  // projection too: the ledger rows of the projected name compete for the line.
  assert.equal(latinProjection('Starfall Δ'), 'Starfall')
  assert.equal(latinProjection('Pokémon Saga'), null, 'accented Latin is Latin')
  assert.equal(latinProjection('Example Saga: ไทย'), 'Example Saga:', 'combining marks of another script go too')
  const ledger = aliasOwnershipIndex([
    { id: 30, format: 'TV', episodes: 36, title: { romaji: 'Starfall' }, synonyms: [] },
    { id: 31, format: 'TV', episodes: 100, title: { romaji: 'Example Saga' }, synonyms: [] },
    { id: 32, format: 'TV', episodes: 26, title: { romaji: 'Starfall Δ' }, synonyms: ['Starfall Delta'] },
    { id: 33, format: 'TV', episodes: 97, title: { romaji: 'Example Saga Ω' }, synonyms: ['Example Saga Omega'] }
  ])
  assert.deepEqual(aliasOwnersFor(32, ['Starfall Δ', 'Starfall Delta'], ledger).map((owner) => owner.id), [30],
    'the projected base attaches the work owning it')
  assert.deepEqual(aliasOwnersFor(30, ['Starfall'], ledger).map((owner) => owner.id), [],
    'a Latin title does not attach works that answer to it only through dropped letters')
  // A weak projection (one short word) is no identity at all, whatever the ledger holds.
  const delta = { ...tv, anilistId: 32, nextEpisode: 5, episodes: 26, rawSearchTitles: ['Starfall Δ', 'Starfall Delta'], titles: ['Starfall Δ', 'Starfall Delta'] }
  for (const aliasOwners of [[], aliasOwnersFor(32, delta.rawSearchTitles, ledger)]) {
    assert.notEqual(line('[Grp] Starfall - 05 [BD 1080p].mkv', { ...delta, aliasOwners }).verdict, 'verified', `weak projection, ledger ${aliasOwners.length}`)
    assert.equal(line('[Grp] Starfall Delta - 05 [BD 1080p].mkv', { ...delta, aliasOwners }).verdict, 'verified', `full name, ledger ${aliasOwners.length}`)
  }
  // ...unless another, all-Latin title of the target spells the same name.
  assert.equal(line('[Grp] Starfall - 05.mkv', { ...delta, rawSearchTitles: ['Starfall Δ', 'Starfall'], titles: ['Starfall Δ', 'Starfall'] }).verdict, 'verified')
  // A strong projection is identity, and the work owning the projected name competes.
  const omega = { ...tv, anilistId: 33, nextEpisode: 5, episodes: 97, rawSearchTitles: ['Example Saga Ω', 'Example Saga Omega'], titles: ['Example Saga Ω', 'Example Saga Omega'] }
  omega.aliasOwners = aliasOwnersFor(33, omega.rawSearchTitles, ledger)
  for (const episode of [5, 60]) {
    const result = line(`[Grp] Example Saga - ${episode}.mkv`, { ...omega, nextEpisode: episode })
    assert.equal(result.verdict, 'ambiguous', `episode ${episode}`)
    assert.ok(result.uncertainties.includes('unproven_alias_ownership'), `episode ${episode}`)
  }
  assert.equal(line('[Grp] Example Saga Omega - 05.mkv', omega).verdict, 'verified')
}
{
  // A direct serial prequel's numbering may carry on into the target: `Show - 15` after its
  // 12 episodes is the 24-episode sequel's episode 3 to a continuous group, its 15 to a local
  // one. The prequel stays an owner until a number past the target's own count settles it.
  const prequel = { id: 41, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }
  const sequel = { ...tv, anilistId: 42, seasonHint: 2, nextEpisode: 15, episodes: 24, latestAired: 24,
    rawSearchTitles: ['Example Saga 2nd Season', 'Example Saga'], titles: ['Example Saga 2nd Season', 'Example Saga'], relatedTitles: [prequel] }
  assert.equal(prequelNumberingContinues(sequel, prequel, 15), true)
  assert.equal(prequelNumberingContinues(sequel, prequel, 12), false, 'the prequel holds 12 itself')
  assert.equal(prequelNumberingContinues(sequel, prequel, 25), false, 'past the target own count only the continuous reading is left')
  assert.equal(prequelNumberingContinues({ ...sequel, episodes: undefined }, prequel, 40), true, 'a target of unknown length leaves it open')
  assert.equal(prequelNumberingContinues(sequel, { ...prequel, relationType: 'SIDE_STORY' }, 15), false, 'only a direct prequel numbers on into the target')
  assert.equal(prequelNumberingContinues(sequel, { ...prequel, format: 'OVA' }, 15), false, 'only a serial prequel')
  assert.equal(prequelNumberingContinues(sequel, prequel, 15, 2), false, 'a stated season the prequel is not numbers within that season')
  assert.equal(prequelNumberingContinues(sequel, prequel, 15, 1), true, 'the prequel own season keeps the doubt')
  assert.equal(prequelNumberingContinues(sequel, { ...prequel, titles: ['Example Saga Season 3'] }, 15, 3), true,
    'a season split into parts numbers on from its first part')
  const k = 'examplesaga|1|1'
  assert.deepEqual(competingOwners(sequel, k, { episode: 15 }), [41])
  assert.deepEqual(competingOwners(sequel, k, { episode: 25 }), [])
  assert.deepEqual(competingOwners({ ...sequel, relatedTitles: [{ ...prequel, relationType: 'SIDE_STORY' }] }, k, { episode: 15 }), [],
    'a side story too short for the number is still set aside')
  const continued = line('[Grp] Example Saga - 15 [1080p].mkv', sequel)
  assert.equal(continued.verdict, 'ambiguous')
  assert.ok(continued.uncertainties.includes('unproven_alias_ownership'))
  assert.equal(line('[Grp] Example Saga 2nd Season - 15 [1080p].mkv', sequel).verdict, 'verified', 'the sequel own name settles it')
  assert.equal(line('[Grp] Example Saga S2 - 15 [1080p].mkv', sequel).verdict, 'verified', 'so does its season')
  // The continuous number past the target's own count is the target's: nothing else holds it.
  const late = { ...sequel, nextEpisode: 13, absoluteEpisode: 25, episodes: 24 }
  assert.equal(line('[Grp] Example Saga - 25 [1080p].mkv', late).verdict, 'verified')
}
{
  // `S3 - 13` is Part 2's first episode after a 12-episode Part 1 (its own season-continuous
  // number), not the next part's: the next-part rule fires only past the target itself.
  const sequelPart = { id: 52, relationType: 'SEQUEL', format: 'TV', episodes: 16, titles: ['Other Arc'] }
  const part2 = { ...tv, anilistId: 51, seasonHint: 3, nextEpisode: 1, episodes: 10, latestAired: 10, mappedEpisode: 13, absoluteEpisode: 50,
    rawSearchTitles: ['Example Saga Season 3 Part 2'], titles: ['Example Saga Season 3 Part 2'], relatedTitles: [sequelPart] }
  for (const name of ['[Grp] Example Saga S3 - 13 [1080p].mkv', '[Grp] Example Saga S03E13 [1080p].mkv']) {
    assert.equal(line(name, part2).verdict, 'verified', name)
  }
  assert.equal(line('[Grp] Example Saga S3 - 14 [1080p].mkv', part2).verdict, 'contradicted', 'another number of the season is another episode')
  // Past a part's own count, a stated season's number still continues into its sequel part
  // when it is not the target's own season-continuous number (a franchise absolute is not).
  const part1 = { ...tv, anilistId: 53, seasonHint: 2, nextEpisode: 8, episodes: 12, latestAired: 12, mappedEpisode: 8, absoluteEpisode: 20,
    rawSearchTitles: ['Example Saga Season 2'], titles: ['Example Saga Season 2'], relatedTitles: [{ ...sequelPart, episodes: 12 }] }
  const next = line('[Grp] Example Saga S2 - 20 [1080p].mkv', part1)
  assert.equal(next.verdict, 'contradicted')
  assert.ok(next.conflicts.includes('wrong_episode'))
}
{
  // The runtime proof the WebTorrent window verifies with carries the ledger rows, so the
  // renderer and the worker reach one verdict on an ownership-ambiguous torrent.
  const target = { ...tv, nextEpisode: 3, aliasOwners: [{ key: 'examplesaga|1|1', id: 9, episodes: 62, year: 1999, format: 'TV', spellings: ['0'] }] }
  const candidate = { title: '[Grp] Example Saga - 03 [1080p].mkv', infoHash: hash }
  const files = { infoHash: hash, name: candidate.title, files: [{ path: candidate.title, length: 400e6 }] }
  const renderer = verifyBenchmarkTorrentManifest(candidate, target, files)
  assert.equal(renderer.verdict, 'ambiguous')
  const proof = seasonalRuntimeProofForCandidate(target, candidate)
  assert.deepEqual(proof.target.aliasOwners, target.aliasOwners)
  const crossed = normalizeSeasonalRuntimeProof(JSON.parse(JSON.stringify(proof)), target)
  for (const runtimeTarget of [proof.target, crossed.target]) {
    const runtime = verifyBenchmarkTorrentManifest(proof.candidate, runtimeTarget, files)
    assert.equal(runtime.verdict, renderer.verdict)
    assert.deepEqual(runtime.uncertainties, renderer.uncertainties)
  }
  // Malformed rows are dropped; a target without a ledger keeps none.
  const noisy = seasonalRuntimeProofForCandidate({ ...target, aliasOwners: [...target.aliasOwners, { key: 'nobar', id: 4 }, { key: 'a|1|1', id: -1 }, null] }, candidate)
  assert.deepEqual(noisy.target.aliasOwners, target.aliasOwners)
  assert.ok(!('aliasOwners' in seasonalRuntimeProofForCandidate(tv, candidate).target))
}
{
  // The app's ledger is built from the bulk list payload (`queryListObjects`); every field
  // the ledger reads must be in that query, or the app's ledger is not the benchmark's.
  const source = fs.readFileSync(new URL('../../providers/anilist/anilist.js', import.meta.url), 'utf8')
  const query = /const queryListObjects = \/\* js \*\/`([\s\S]*?)`/.exec(source)[1]
  // Top-level fields: the depth-0 names of the selection set.
  const topLevel = new Set()
  let depth = 0
  for (const token of query.match(/[{}]|[A-Za-z_]\w*(?:\([^)]*\))?/g)) {
    if (token === '{') depth++
    else if (token === '}') depth--
    else if (depth === 0) topLevel.add(token.replace(/\(.*$/, ''))
  }
  const fullMedia = (id, romaji, synonyms, relationNode = null) => ({ id, format: 'TV', episodes: 12, seasonYear: 2011, startDate: { year: 2011 },
    title: { romaji, english: null, userPreferred: romaji }, synonyms,
    relations: { edges: relationNode ? [{ relationType: 'PREQUEL', node: relationNode }] : [] } })
  const library = [
    fullMedia(61, 'Example Saga', ['Saga of Examples']),
    fullMedia(62, 'Example Saga 2nd Season', ['Saga of Examples 2'],
      { id: 61, type: 'ANIME', format: 'TV', episodes: 12, startDate: { year: 2011 }, title: { romaji: 'Example Saga' }, synonyms: ['Saga of Examples'] }),
    fullMedia(63, 'Other Story', ['Example Saga'])
  ]
  const asListed = library.map((media) => Object.fromEntries(Object.entries(media).filter(([field]) => topLevel.has(field))))
  const flat = (index) => JSON.stringify([...index].sort(([a], [b]) => a.localeCompare(b)))
  assert.ok(topLevel.has('synonyms'), 'the list query selects synonyms')
  assert.ok(!topLevel.has('romaji'), 'nested fields are not top-level')
  assert.equal(flat(listAliasOwnershipIndex(asListed)), flat(listAliasOwnershipIndex(library)),
    'the ledger over the list payload equals the ledger over full media')
}
{
  // One ledger definition in every builder: the app's work queue, the benchmark probe and the
  // report's replay all call `listAliasOwnershipIndex` over AniList media and nothing else, so
  // a homonym known only by its ani.zip titles is in no builder's ledger (asserted on the
  // fixture in the probe's own selftest). Read the sources: none passes an extra title source.
  const source = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8')
  for (const [file, text] of [
    ['workQueue.js', source('./workQueue.js')],
    ['library-search-audit.mjs', source('../../../../.local/scripts/library-search-audit.mjs')],
    ['seasonal-benchmark-report.mjs', source('../../../../scripts/seasonal-benchmark-report.mjs')]
  ]) {
    assert.ok(/=\s*listAliasOwnershipIndex\(/.test(text), `${file} builds its ledger with listAliasOwnershipIndex`)
    assert.ok(!/=\s*aliasOwnershipIndex\(/.test(text), `${file} does not build a ledger of its own shape`)
    assert.ok(!/mappingTitlesById/.test(text), `${file} keeps no per-pass ani.zip titles for the ledger`)
  }
  assert.equal(listAliasOwnershipIndex.length, 1, 'the list ledger takes the media and nothing else')
}

console.log('alias ownership selftests passed: canonical names, line prefix, ledger, owners, verifier rules, manifests, one-video selection, review rounds 1-2')
