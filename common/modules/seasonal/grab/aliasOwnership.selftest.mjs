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
// Review round 3 (strict-title-v26 / strict-file-v33 / audit-target-v18): a serial owner's count
// sets it aside only when its numbering cannot run on into a sequel of its own (ledger `reach` /
// `chain`; an unknown chain may), and no owner holds a range past its count; a stated `S01` and
// a `(TV)` qualifier no longer settle the unqualified-head doubts, `The Animation` qualifies like
// a title year, and a serial prequel counts only when it answers to the claimed name; a bonus
// 13th of an equal-length sequel named by its own name is doubted; a folder spelling a related
// title's residue claims that work.
// Review round 4 (strict-title-v27 / strict-file-v34 / audit-target-v19): a closing numeral may
// be the name's (`Example 1/2`, `Blade X`) and is read both ways; owners are keyed per work
// across all its spellings and a Roman `Part II` is a part; an extra answering to its
// franchise's head by a name the line only partly spells, and a mixed-script name matched by
// its Latin head, are doubted whatever the ledger holds; the stated episode closing a name is
// cut off it, and a bracketed gloss does not end it; a name closing in marks no target title
// carries is a qualifier. The identity negatives of the deleted bracket-grammar file are
// asserted again.
//   node --experimental-default-type=module common/modules/seasonal/grab/aliasOwnership.selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { aliasOwnershipIndex, aliasOwnersFor, canonicalTitle, claimKeys, closingSymbol, competingOwners, latinProjection, listAliasOwnershipIndex, mainTitle, nativeKey, ownerNumberingRunsOn, ownershipKey, ownershipReadings, premieredAfter, premiereStamp, prequelNumberingContinues, releaseTitlePrefix, sharedNameIndex, workOwnershipKeys } from './aliasOwnership.js'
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
  // The 24-episode series may number on into a sequel nobody listed: its count alone does not
  // set it aside. A ledger row showing where its numbering ends does.
  assert.deepEqual(competingOwners(target, k, { episode: 30 }), [3], 'an unknown chain may run on past 24')
  const ended = { ...target, aliasOwners: [{ key: 'examplesaga|9|1', id: 3, episodes: 24, year: 1990, format: 'TV', spellings: ['0'], reach: 24, chain: [] }] }
  assert.deepEqual(competingOwners(ended, k, { episode: 30 }), [], 'nobody else holds 30')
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
  // `END` closes the episode number (the entry's last episode; short of its count it is unproven).
  assert.equal(line('[Grp] Example Saga - 03 END [720p].mkv', { ...tv, episodes: 3, latestAired: 3 }).verdict, 'verified')
  assert.ok(line('[Grp] Example Saga - 03 END [720p].mkv', { ...tv, episodes: 12 }).uncertainties.includes('unproven_final_episode_number'))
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
  // Work-kind words: another kind of work for a series, unless listed with `+` in a package. Before
  // the episode the word names the work; after it, standing alone, it may name the extra sharing the
  // number; inside an episode title or a note it names nothing.
  for (const title of ['[Grp] Example Saga OVA - 03.mkv', '[Grp] Example Saga Recap - 03.mkv', '[Grp] Example Saga [Side Story] - 03.mkv']) {
    assert.ok(line(title).conflicts.includes('work_kind_for_series'), title)
  }
  for (const title of ['[Grp] Example Saga - 03 [Side Story].mkv', '[Grp] Example Saga - 03 [Movie].mkv', '[Grp] Example Saga - 03 - Special [720p].mkv',
    '[Grp] Example Saga - SP1 (1080p).mkv', 'Example Saga S01E03 OVA 1080p WEB-DL AAC2.0 H 264-GRP', '[Grp] Example Saga - 03 (720p) [2 Hours Special].mkv']) {
    const read = line(title)
    assert.ok(!read.conflicts.includes('work_kind_for_series') && read.uncertainties.includes('unproven_work_kind'), title)
  }
  for (const title of ['Example Saga S01E03 Special Training 1080p WEB-DL AAC2.0 H 264-GRP', '[Grp] Example Saga - 03 - A Preview Screening of Fate [720p].mkv', '[Grp] Example Saga EP3 - The Special Borscht [1080p].mkv']) {
    assert.equal(line(title).verdict, 'verified', title)
  }
  assert.ok(!line('[Grp] Example Saga S01 + OVA [Batch]').conflicts.includes('work_kind_for_series'), 'a package listing its extras')
  assert.ok(!line('[Grp] Example Saga (Season 01 to 03+Movies+Specials) [Batch]').conflicts.includes('work_kind_for_series'))
  assert.ok(line('[Grp] Example Saga - 03 [Disney+ Side Story].mkv').uncertainties.includes('unproven_work_kind'), '`Disney+` lists nothing')
  const titled = { ...tv, rawSearchTitles: ['Example Saga Gaiden'], titles: ['Example Saga Gaiden'] }
  assert.equal(line('[Grp] Example Saga Gaiden - 03.mkv', titled).verdict, 'verified', 'a work-kind word in the target\'s own name')
  // `(TV)` names the series, never its film or extra; `The Movie` names the film, not the OVA.
  const ova = { ...tv, format: 'OVA', episodes: 2, nextEpisode: 1, seasonHint: null, rawSearchTitles: ['Example Saga OVA'], titles: ['Example Saga OVA'] }
  assert.ok(line('[Grp] Example Saga (TV) - 01.mkv', ova).conflicts.includes('tv_for_non_tv_target'))
  const film = { id: 5, relationType: 'SIDE_STORY', format: 'MOVIE', episodes: 1, titles: ['Example Saga the Movie: Long Road'] }
  assert.ok(line('[Grp] Example Saga The Movie.mkv', { ...ova, episodes: 1, relatedTitles: [film] }).conflicts.includes('movie_for_extra_target'))
  assert.ok(!line('[Grp] Example Saga - Movie.mkv', { ...ova, episodes: 1 }).conflicts.includes('movie_for_extra_target'), 'no film of the name: the extra’s own naming')
  // The extra's own marker sets the same-named parent series aside; without it the parent keeps 01.
  const withParent = { ...ova, relatedTitles: [{ id: 2, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.ok(!line('[Grp] Example Saga OVA - 01.mkv', withParent).uncertainties.includes('unproven_alias_ownership'))
  // ... yet the parent's name and a format word is every OVA of the franchise's name (round 6:
  // `Hakuouki OVA` of 2011 and of 2021): only a name of the OVA's own proves it.
  assert.ok(line('[Grp] Example Saga OVA - 01.mkv', withParent).uncertainties.includes('unproven_extra_identity'))
  const ownNamed = { ...withParent, rawSearchTitles: ['Example Saga: Lost Chapter', 'Example Saga OVA'], titles: ['Example Saga: Lost Chapter', 'Example Saga OVA'] }
  assert.equal(line('[Grp] Example Saga - Lost Chapter - 01.mkv', ownNamed).verdict, 'verified')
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
  // The bare head: the year qualifies the title against the one-episode OVA, which can hold an
  // `01` but not an `03` (round 3: a known work the numbers set aside accounts for the year).
  assert.ok(line('[Grp] Example Saga - 01 [720p].mkv', { ...tvQualified, nextEpisode: 1 }).uncertainties.includes('unproven_alias_ownership'), 'the OVA holds 01')
  assert.equal(line('[Grp] Example Saga - 03 [720p].mkv', tvQualified).verdict, 'verified', 'the OVA cannot hold 03')
  assert.ok(line('[Grp] Example Saga - 03 [720p].mkv', { ...tvQualified, relatedTitles: [] }).uncertainties.includes('unproven_unqualified_head'),
    'with no known work of the name the year still asks for itself')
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
    // r12: the folder's numbering convention holds none of a 1-26 run for a 12-episode entry.
    assert.ok(pack.uncertainties.includes('selected_file_unproven_pack_numbering'))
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
  assert.equal(line('[Grp] Example Saga - 03 [Lantern].mkv', sideStory).verdict, 'verified', 'a whole related title alone is no claim since round 11')
  assert.equal(line('[Grp] Example Saga - 03 [Lantern 1080p].mkv', sideStory).verdict, 'verified', 'the title among other words is no claim')
  // Tracker packaging (`ep. 1-2 of 2`) names no other work (round 10 retired the packaging-total
  // doubt: it fired on no row of 2.3 million audit cases).
  const two = { ...tv, episodes: 2, nextEpisode: 1, allowedEpisodes: [1] }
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
  for (const name of ['[Grp] [BD][1080p][Especial] Example Saga 03 [3F54B67B].mkv', '[Grp] Example Saga - Especiales 03.mkv']) {
    assert.equal(line(name, bare).verdict, 'contradicted', name)
  }
  // After the episode, a bracket naming a kind of work leaves it unproven (a note on the episode, or
  // the extra sharing its number).
  for (const tag of ['Especiais', 'Side Story', 'EngSub Side Story', 'Movie']) {
    const read = line(`[Grp] Example Saga - 03 [${tag}].mkv`, bare)
    assert.ok(read.verdict === 'ambiguous' && read.uncertainties.includes('unproven_work_kind'), `work kind [${tag}]`)
  }
  const edition = (relatedTitle, relationType = 'ALTERNATIVE', format = 'TV') => ({ ...bare, relatedTitles: [{ id: 9, relationType, format, titles: [relatedTitle] }] })
  for (const [name, target] of [
    ['[Grp] Example Saga - 03 [HD Remaster].mkv', edition('Example Saga HD Remaster')],
    ['[Grp] Example Saga - 03 (HD Remaster).mkv', edition('Example Saga HD Remaster')],
    ['[HD Remaster] Example Saga - 03.mkv', edition('Example Saga HD Remaster')],
    ['[Grp] Example Saga - 03 [Weekly].mkv', edition('Example Saga Weekly', 'SIDE_STORY', 'SPECIAL')],
    ['[Grp] Example Saga (Other Arc) - 03.mkv', bare],
    ['[Grp] Example Saga [Other Work] - 03.mkv', bare]
  ]) assert.notEqual(line(name, target).verdict, 'verified', `${name} beside ${target.relatedTitles.map((r) => r.titles[0]).join('|') || 'no relation'}`)
  assert.ok(line('[Grp] Example Saga - 03 [R2 1080p].mkv', edition('Example Saga R2')).uncertainties.includes('unproven_related_bracket'))
  // A related work's whole title alone in a bracket is no claim (round 11: it read franchises' English names,
  // `(Spice and Wolf)`, and decided no negative in 2.4M audit cases).
  assert.equal(line('[Other] Example Saga - 03.mkv', edition('Other')).verdict, 'verified', 'a group slot spelling a related title')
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
  const sideStory = { ...sequel, relatedTitles: [{ ...prequel, relationType: 'SIDE_STORY' }] }
  assert.deepEqual(competingOwners({ ...sideStory, aliasOwners: [{ key: k, id: 41, episodes: 12, format: 'TV', spellings: ['0'], reach: 12, chain: [] }] }, k, { episode: 15 }), [],
    'a side story whose numbering ends at its own count is set aside')
  assert.deepEqual(competingOwners(sideStory, k, { episode: 15 }), [41], 'one whose chain is unknown may run on')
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
  // when it is not the target's own season-continuous number. The franchise absolute (round 8)
  // continues into a sequel part of the same season, counts on from the first season beside a
  // sequel naming a later season, and is open beside a sequel naming no season.
  const part1 = { ...tv, anilistId: 53, seasonHint: 2, nextEpisode: 8, episodes: 12, latestAired: 12, mappedEpisode: 8, absoluteEpisode: 20,
    rawSearchTitles: ['Example Saga Season 2'], titles: ['Example Saga Season 2'], relatedTitles: [{ ...sequelPart, episodes: 12 }] }
  const open = line('[Grp] Example Saga S2 - 20 [1080p].mkv', part1)
  assert.equal(open.verdict, 'ambiguous')
  assert.ok(open.uncertainties.includes('unproven_season_continuous_number'), open.uncertainties.join(','))
  const withSequel = (title) => ({ ...part1, relatedTitles: [{ ...sequelPart, episodes: 12, titles: [title] }] })
  const next = line('[Grp] Example Saga S2 - 20 [1080p].mkv', withSequel('Example Saga Season 2 Part 2'))
  assert.equal(next.verdict, 'contradicted', 'a sequel part of the same season holds it')
  assert.ok(next.conflicts.includes('wrong_episode'))
  assert.equal(line('[Grp] Example Saga S2 - 20 [1080p].mkv', withSequel('Example Saga Season 3')).verdict, 'verified', 'the sequel is the next season')
  assert.ok(line('[Grp] Example Saga S2 - 21 [1080p].mkv', withSequel('Example Saga Season 3')).conflicts.includes('wrong_episode'), 'not the target\'s number')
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

// ---- review round 3 (strict-title-v26 / strict-file-v33 / audit-target-v18) -------------------------
{
  // How far a serial owner's numbering runs: its SEQUEL chain as the ledger's loaded entries
  // show it, through their SEQUEL edges and their PREQUEL edges pointing back. A relation node
  // carries no edges, so its chain is unknown unless a loaded sequel names it.
  const node = (id, format, episodes, romaji) => ({ id, type: 'ANIME', format, episodes, title: { romaji }, synonyms: [] })
  const entry = (id, format, episodes, romaji, edges = []) => ({ ...node(id, format, episodes, romaji), relations: { edges } })
  const ledger = listAliasOwnershipIndex([
    entry(70, 'TV', 26, 'Example Saga', [{ relationType: 'ALTERNATIVE', node: node(71, 'TV', 25, 'Example Saga (2019)') }]),
    entry(72, 'TV', 25, 'Example Saga 2nd Season (2019)', [{ relationType: 'PREQUEL', node: node(71, 'TV', 25, 'Example Saga (2019)') },
      { relationType: 'SEQUEL', node: node(73, 'TV', 13, 'Example Saga The Final (2019)') }]),
    entry(73, 'TV', 13, 'Example Saga The Final (2019)', [{ relationType: 'PREQUEL', node: node(72, 'TV', 25, 'Example Saga 2nd Season (2019)') }]),
    entry(77, 'TV', 12, 'Open Saga', [{ relationType: 'SEQUEL', node: node(78, 'TV', 12, 'Open Saga Season 2') }]),
    entry(74, 'TV', 12, 'Other Saga', [{ relationType: 'SEQUEL', node: node(75, 'MOVIE', 1, 'Other Saga Movie') }]),
    node(76, 'TV', 10, 'Lone Saga')
  ])
  const row = (key, id) => ledger.get(key).find((owner) => owner.id === id)
  assert.deepEqual([row('examplesaga|1|1', 71).reach, row('examplesaga|1|1', 71).chain], [63, [72, 73]],
    'a relation node reached through its listed sequel, and on through that sequel\'s own')
  assert.deepEqual([row('examplesaga|1|1', 70).reach, row('examplesaga|1|1', 70).chain], [26, []], 'a loaded entry without a serial sequel ends at its count')
  assert.deepEqual([row('othersaga|1|1', 74).reach, row('othersaga|1|1', 74).chain], [12, []], 'a film sequel numbers nothing on')
  assert.equal(row('lonesaga|1|1', 76).reach, null, 'an entry without edges has an unknown end')
  assert.equal(row('examplesaga|1|1', 73), undefined)
  assert.equal(row('examplesagathefinal|1|1', 73).reach, 13)
  assert.deepEqual([row('opensaga|1|1', 77).reach, row('opensaga|1|1', 77).chain], [null, [78]], 'a chain ending in a relation node has an unknown end')

  // The original's number past the remake's own count is the remake's sequel numbered on.
  const original = { ...tv, anilistId: 70, nextEpisode: 26, episodes: 26, year: 2001, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'],
    relatedTitles: [{ id: 71, relationType: 'ALTERNATIVE', format: 'TV', episodes: 25, year: 2019, titles: ['Example Saga (2019)'] }] }
  for (const aliasOwners of [[], aliasOwnersFor(70, original.titles, ledger)]) {
    const result = line('[Grp] Example Saga - 26 [1080p].mkv', { ...original, aliasOwners })
    assert.equal(result.verdict, 'ambiguous', `ledger ${aliasOwners.length}`)
    assert.ok(result.uncertainties.includes('unproven_alias_ownership'), `ledger ${aliasOwners.length}`)
  }
  assert.equal(line('[Grp] Example Saga (2001) - 26 [1080p].mkv', original).verdict, 'verified', 'the original\'s own year settles it')
  // Past the remake's whole known chain only the original holds the number.
  const longRun = { ...original, nextEpisode: 70, episodes: 120, aliasOwners: aliasOwnersFor(70, original.titles, ledger) }
  assert.equal(line('[Grp] Example Saga - 70 [1080p].mkv', longRun).verdict, 'verified', 'the remake chain reaches 63')
  assert.notEqual(line('[Grp] Example Saga - 60 [1080p].mkv', { ...longRun, nextEpisode: 60 }).verdict, 'verified', 'inside the remake chain')
  // A work whose known chain runs through the target numbers into the target itself.
  assert.equal(ownerNumberingRunsOn({ anilistId: 72 }, { id: 71, format: 'TV', reach: 63, chain: [72, 73] }, 30), false)
  assert.equal(ownerNumberingRunsOn({ anilistId: 70 }, { id: 71, format: 'TV', reach: 63, chain: [72, 73] }, 30), true)
  assert.equal(ownerNumberingRunsOn({ anilistId: 70 }, { id: 71, format: 'TV', reach: 63, chain: [72, 73] }, 64), false)
  assert.equal(ownerNumberingRunsOn({ anilistId: 70 }, { id: 71, format: 'OVA' }, 30), false, 'only a serial work numbers on')
  assert.equal(ownerNumberingRunsOn({ anilistId: 70 }, { id: 71, format: 'TV', relationType: 'PREQUEL' }, 30), false,
    'the target\'s own prequel is read by prequelNumberingContinues')
  // The runtime proof keeps the facts, so the worker reads the same known end.
  const proof = seasonalRuntimeProofForCandidate(longRun, { title: '[Grp] Example Saga - 70 [1080p].mkv', infoHash: hash })
  assert.deepEqual(proof.target.aliasOwners.find((owner) => owner.id === 71), longRun.aliasOwners.find((owner) => owner.id === 71))
  assert.deepEqual(normalizeSeasonalRuntimeProof(JSON.parse(JSON.stringify(proof)), longRun).target.aliasOwners, proof.target.aliasOwners)
}
{
  // A range ending past a same-named extra's count is not that extra's: a one-episode OVA holds
  // no `1-12` pack, while its single episode stays in doubt beside the series' episode 1.
  const series = { ...tv, anilistId: 80, nextEpisode: 1, episodes: 12, year: 2003,
    rawSearchTitles: ['Example Saga', 'Example Saga (2003)'], titles: ['Example Saga'],
    relatedTitles: [{ id: 81, relationType: 'ALTERNATIVE', format: 'OVA', episodes: 1, year: 2002, titles: ['Example Saga OVA', 'Example Saga'] }] }
  assert.equal(line('[Grp] Example Saga 1-12 (Dual Audio)', series).verdict, 'verified', 'the OVA cannot hold the 12-episode range')
  for (const name of ['[Grp]_Example_Saga_Ep01_(ABCD1234).mkv', '[Grp] Example Saga - 01 [1080p].mkv']) {
    const result = line(name, series)
    assert.equal(result.verdict, 'ambiguous', name)
    assert.ok(result.uncertainties.includes('unproven_alias_ownership'), name)
  }
  assert.deepEqual(competingOwners(series, 'examplesaga|1|1', { episode: 1, lastEpisode: 12 }), [])
  // The target's own prequel may be packed with it: a franchise range keeps it an owner.
  const sequel = { ...series, anilistId: 82, seasonHint: 2, relatedTitles: [{ id: 83, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.deepEqual(competingOwners(sequel, 'examplesaga|1|1', { episode: 1, lastEpisode: 24 }), [83])
}
{
  // A stated `S01` does not settle a name the target's catalog title qualifies with a year:
  // the homonym's first season is `S01` too. Its own year, a later season, or a known work of
  // the name that the line's numbers set aside does.
  const original = { ...tv, anilistId: 90, nextEpisode: 5, episodes: 25, year: 1997,
    rawSearchTitles: ['Example Saga', 'Example Saga (1997)'], titles: ['Example Saga', 'Example Saga (1997)'] }
  for (const name of ['[Grp] Example Saga - 05 [1080p].mkv', '[Grp] Example Saga S01E05 [BD 1080p].mkv', 'Example.Saga.S01E05.1080p.BluRay.x264-GRP.mkv']) {
    const result = line(name, original)
    assert.equal(result.verdict, 'ambiguous', name)
    assert.ok(result.uncertainties.includes('unproven_unqualified_head'), name)
  }
  assert.equal(line('[Grp] Example Saga (1997) S01E05 [BD 1080p].mkv', original).verdict, 'verified')
  // `The Animation` on every own title of the name is the same kind of qualifier.
  const adaptation = { ...tv, anilistId: 91, nextEpisode: 5, episodes: 12, year: 2020,
    rawSearchTitles: ['Example Saga the Animation', 'Example Wars the Animation'], titles: ['Example Saga the Animation', 'Example Wars the Animation'] }
  assert.notEqual(line('[Grp] Example Wars - 05 [DVD].mkv', adaptation).verdict, 'verified', 'the bare work the adaptation adapts')
  assert.equal(line('[Grp] Example Wars the Animation - 05 [1080p].mkv', adaptation).verdict, 'verified')
  assert.equal(line('[Grp] Example Wars (2020) - 05 [1080p].mkv', adaptation).verdict, 'verified', 'its own year')
  // `(TV)` sets the series apart from a film of the name, not from an earlier TV season.
  const later = { ...tv, anilistId: 92, seasonHint: 3, nextEpisode: 5, episodes: 23, year: 2007,
    rawSearchTitles: ['Example Saga: Full Speed', 'Example Saga'], titles: ['Example Saga: Full Speed', 'Example Saga'],
    relatedTitles: [{ id: 93, relationType: 'PREQUEL', format: 'TV', episodes: 26, titles: ['Example Saga: Second Season'] }] }
  for (const name of ['[Grp] Example Saga (TV) - 05 [BD 1080p].mkv', '[Grp] Example Saga - 05 [BD 1080p].mkv']) {
    assert.ok(line(name, later).uncertainties.includes('unproven_unqualified_head'), name)
  }
  assert.equal(line('[Grp] Example Saga - Full Speed - 05 [BD 1080p].mkv', later).verdict, 'verified')
  // A serial prequel that carries the head only with a format word or a subtitle of its own
  // (`Show True Route`, `Show (ONA)`) leaves the first season two hops away.
  const afterOna = { ...tv, anilistId: 94, seasonHint: 2, nextEpisode: 5, episodes: 13, year: 2013,
    rawSearchTitles: ['Example Saga.', 'Example Saga 2'], titles: ['Example Saga.', 'Example Saga 2'],
    relatedTitles: [{ id: 95, relationType: 'PREQUEL', format: 'ONA', episodes: 4, titles: ['Example Saga True Route', 'Example Saga Specials'] }] }
  assert.ok(line('[Grp] Example Saga - 05 [BD 1080p].mkv', afterOna).uncertainties.includes('unproven_unqualified_head'))
  assert.equal(line('[Grp] Example Saga 2 - 05 [BD 1080p].mkv', afterOna).verdict, 'verified')
  // A prequel whose own name the target's extends says nothing about the target's own name.
  const ownName = { ...afterOna, rawSearchTitles: ['Example Saga Root'], titles: ['Example Saga Root'],
    relatedTitles: [{ id: 96, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.equal(line('[Grp] Example Saga Root - 05 [BD 1080p].mkv', ownName).verdict, 'verified')
}
{
  // A sequel as long as its prequel: `13` is its continuous episode 1 or its bonus 13th. A line
  // naming the installment by its own name numbers locally; one naming the head numbers on.
  const sequel = { ...tv, anilistId: 100, seasonHint: 2, nextEpisode: 1, episodes: 12, absoluteEpisode: 13, mappedEpisode: 1, year: 2010,
    rawSearchTitles: ['Example Saga Ni', 'Example Saga 2'], titles: ['Example Saga Ni', 'Example Saga 2'],
    relatedTitles: [{ id: 101, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  for (const name of ['[Grp] Example Saga Ni - 13 [720p].mkv', '[Grp] Example Saga 2 - 13 [720p].mkv']) {
    const result = line(name, sequel)
    assert.equal(result.verdict, 'ambiguous', name)
    assert.ok(result.uncertainties.includes('unproven_bonus_episode_number'), name)
  }
  assert.equal(line('[Grp] Example Saga Ni - 01 [720p].mkv', sequel).verdict, 'verified', 'its own episode 1')
  assert.ok(!line('[Grp] Example Saga - 13 [720p].mkv', sequel).uncertainties.includes('unproven_bonus_episode_number'),
    'the head numbers on')
  // The target's own season-continuous number (a Part 2's 13) is not doubted.
  assert.ok(!line('[Grp] Example Saga 2 - 13 [720p].mkv', { ...sequel, mappedEpisode: 13 }).uncertainties.includes('unproven_bonus_episode_number'))
}
{
  // A folder inside the torrent spelling what a related title adds to the name (`R2 BD/` beside
  // the related `Show R2`) holds that work's files, like the same words in a bracket.
  const first = { ...tv, anilistId: 110, nextEpisode: 1, episodes: 25, year: 2006,
    rawSearchTitles: ['Example Saga: Rebellion'], titles: ['Example Saga: Rebellion'],
    relatedTitles: [{ id: 111, relationType: 'SEQUEL', format: 'TV', episodes: 25, year: 2008, titles: ['Example Saga: Rebellion R2'] }] }
  const pack = (folder) => {
    const root = 'Example Saga - Rebellion [BD 1080p]'
    const files = Array.from({ length: 25 }, (_, index) => ({ path: `${root}/${folder ? folder + '/' : ''}Example Saga - Rebellion - ${String(index + 1).padStart(2, '0')}.mkv`, length: 1e9 }))
    return verifyBenchmarkTorrentManifest({ title: `[Grp] ${root}`, infoHash: hash, isPack: true }, first, { infoHash: hash, name: root, files }, { selectedFileIndexes: [0] })
  }
  const sequelFolder = pack('R2 BD')
  assert.notEqual(sequelFolder.verdict, 'verified')
  assert.ok(sequelFolder.uncertainties.includes('selected_file_unproven_path_context_identity'))
  assert.equal(pack('').verdict, 'verified', 'the same pack without the folder')
  assert.equal(pack('Disc 1').verdict, 'verified', 'a container folder names no work')
  assert.equal(pack('R2 + R1').verdict, 'verified', 'a folder listing a package\'s contents is left to its files')
}

// ---- review round 4 (strict-title-v27 / strict-file-v34 / audit-target-v19) -------------------------
{
  // A closing numeral may be the name's own: such a title answers both ways, and a claim carries
  // both readings with the season the line states, unless that season contradicts the numeral read as one.
  assert.deepEqual(ownershipReadings('Example 1/2').map(ownershipKey), ['example1|2|1', 'example12|1|1'])
  assert.deepEqual(ownershipReadings('Blade X').map(ownershipKey), ['blade|10|1', 'bladex|1|1'])
  assert.deepEqual(ownershipReadings('Example Saga Season 2').map(ownershipKey), ['examplesaga|2|1'], 'an explicit season has one reading')
  assert.deepEqual(claimKeys(canonicalTitle('Example 1/2'), { season: 1 }), ['example12|1|1'], 'S01 reads the numeral as part of the name')
  assert.deepEqual(claimKeys(canonicalTitle('Example 1/2'), { season: 2 }), ['example1|2|1', 'example12|2|1'])
  assert.equal(key('Example Saga 2: Part II'), 'examplesaga|2|2', 'a Roman part is a part')
  assert.equal(key('Example Saga 4th Season 2-nensei-hen'), 'examplesaga2nenseihen|4|1', 'the ordinal names the season, not the number after it')
  // A secondary title's closing numeral is no installment of the work; its primary title's is.
  assert.ok(!workOwnershipKeys(['Example Saga (2022)', 'Example Saga Seasons 1 & 2']).has('examplesaga|2|1'))
  assert.ok(workOwnershipKeys(['Example Saga 2', 'Example Saga']).has('examplesaga|2|1'))
  // The original and its remake share the numeral-named title; `S01` of it is either one's first season.
  const original = { ...tv, anilistId: 120, nextEpisode: 4, episodes: 18, year: 1989, rawSearchTitles: ['Example 1/2'], titles: ['Example 1/2'] }
  const remakeRow = (k) => ({ key: k, id: 121, episodes: 12, year: 2024, format: 'TV', spellings: ['0'] })
  const withRemake = { ...original, aliasOwners: aliasOwnersFor(120, ['Example 1/2'], aliasOwnershipIndex([
    { id: 121, format: 'TV', episodes: 12, startDate: { year: 2024 }, title: { romaji: 'Example 1/2 (2024)' }, synonyms: [] }])) }
  assert.deepEqual(withRemake.aliasOwners.map((row) => row.key).sort(), ['example12|1|1', 'example1|2|1'])
  for (const name of ['Example1-2.S01E04.Episode.Title.1080p.WEB-DL.mkv', '[Grp] Example 1/2 - S01E04 [1080p].mkv', '[Grp] Example 1-2 S01E04 1080p WEB-DL.mkv']) {
    assert.notEqual(line(name, withRemake).verdict, 'verified', `${name}: the remake's S01E04 too`)
  }
  assert.equal(line('[Grp] Example 1/2 (2024) - 04 [1080p].mkv', { ...withRemake, anilistId: 121, year: 2024, episodes: 12,
    rawSearchTitles: ['Example 1/2 (2024)'], titles: ['Example 1/2 (2024)'],
    aliasOwners: [{ ...remakeRow('example12|1|1'), id: 120, year: 1989, episodes: 18 }] }).verdict, 'verified', 'the remake by its year')
  const blade = { ...tv, anilistId: 122, nextEpisode: 5, episodes: 94, year: 1996, rawSearchTitles: ['Blade X'], titles: ['Blade X'],
    aliasOwners: [{ key: 'bladex|1|1', id: 123, episodes: 24, year: 2023, format: 'TV', spellings: ['0'] }, { key: 'blade|10|1', id: 123, episodes: 24, year: 2023, format: 'TV', spellings: ['0'] }] }
  assert.notEqual(line('[Grp] Blade X S01E05 [1080p].mkv', blade).verdict, 'verified', 'S01 of `Blade X` is the remake\'s too')
}
{
  // Ownership is the work's across all its spellings: the season-2 work spelled `Hoozuki Saga 2`
  // also answers to the bare `Hozuki Saga`, so it owns `Hozuki Saga S2`.
  assert.deepEqual([...workOwnershipKeys(['Hoozuki Saga 2', 'Hozuki Saga']).keys()].sort(), ['hozukisaga2|1|1', 'hozukisaga|1|1', 'hozukisaga|2|1'], 'both romanizations fold to one key')
  const seasonTwo = { id: 131, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2017, titles: ['Hoozuki Saga 2', 'Hozuki Saga'] }
  const partTwo = { ...tv, anilistId: 132, seasonHint: 2, partHint: 2, nextEpisode: 1, episodes: 13, year: 2018,
    rawSearchTitles: ['Hoozuki Saga 2: Part II', 'Hozuki Saga'], titles: ['Hoozuki Saga 2: Part II', 'Hozuki Saga'], relatedTitles: [seasonTwo] }
  assert.notEqual(line('[Grp] Hozuki Saga S2 - 01 [1080p].mkv', partTwo).verdict, 'verified', 'S2 - 01 is the first cour\'s')
  assert.ok(!line('[Grp] Hoozuki Saga 2 Part II - 01 [1080p].mkv', partTwo).uncertainties.includes('unproven_alias_ownership'), 'the part named')
  const viaLedger = { ...partTwo, relatedTitles: [], aliasOwners: aliasOwnersFor(132, partTwo.rawSearchTitles, aliasOwnershipIndex([
    { id: 131, format: 'TV', episodes: 13, title: { romaji: 'Hoozuki Saga 2' }, synonyms: ['Hozuki Saga'] }])) }
  assert.notEqual(line('[Grp] Hozuki Saga S2 - 01 [1080p].mkv', viaLedger).verdict, 'verified', 'the same through the ledger')
}
{
  // An extra answering to its franchise's bare head: `Show - 02` is the series' episode even when
  // the series is neither listed nor a direct relation of the extra.
  const special = { ...tv, anilistId: 140, format: 'SPECIAL', seasonHint: null, nextEpisode: 2, episodes: 2, year: 2024,
    rawSearchTitles: ['Example Saga *'], titles: ['Example Saga *'],
    relatedTitles: [{ id: 141, relationType: 'PREQUEL', format: 'MOVIE', episodes: 1, titles: ['Example Saga Movie'] },
      { id: 142, relationType: 'SEQUEL', format: 'TV', episodes: null, titles: ['Example Saga: Four Seasons'] }] }
  const head = line('[Grp] Example Saga - 02 [1080p].mkv', special)
  assert.notEqual(head.verdict, 'verified')
  assert.ok(head.uncertainties.includes('unproven_unqualified_head'), head.uncertainties.join(','))
  assert.equal(line('[Grp] Example Saga * - 02 [1080p].mkv', special).verdict, 'verified', 'its own closing mark')
  assert.ok(!line('[Grp] Example Saga Special - 02 [1080p].mkv', special).uncertainties.includes('unproven_unqualified_head'), 'its format word')
  // A film matched through a mixed-script title's Latin letters alone.
  const film = { ...tv, anilistId: 143, format: 'MOVIE', seasonHint: null, nextEpisode: 1, episodes: 1, year: 2021,
    rawSearchTitles: ['Example Saga: Licht', 'Example Saga: ไทย'], titles: ['Example Saga: Licht', 'Example Saga: ไทย'],
    relatedTitles: [{ id: 144, relationType: 'SEQUEL', format: 'TV', episodes: null, titles: ['Example Saga: Finale'] }] }
  assert.notEqual(line('[Grp] Example Saga - 01 (480p) [ABCD1234].mkv', film).verdict, 'verified')
}
{
  // A mixed-script name matched by its Latin letters: the line states the bare Latin head.
  const omega = { ...tv, anilistId: 150, nextEpisode: 60, episodes: 97, year: 2012,
    rawSearchTitles: ['Example Saga Omega', 'Example Saga Ω'], titles: ['Example Saga Omega', 'Example Saga Ω'] }
  assert.ok(line('[Grp] Example Saga - 60.mkv', omega).uncertainties.includes('unproven_unqualified_head'))
  assert.equal(line('[Grp] Example Saga Omega - 60.mkv', omega).verdict, 'verified')
  assert.equal(line('[Grp] Example Saga Ω - 60.mkv', omega).verdict, 'verified', 'the line spells the other script')
  // `Show 01 [720p]`: the stated episode closing the name is not part of it.
  assert.equal(releaseTitlePrefix('[Grp] Example Saga 01 [720p] [AT-X]', { episode: 1 }), 'Example Saga')
  assert.equal(releaseTitlePrefix('[Grp] Example Saga 01 [720p] [AT-X]'), 'Example Saga 01')
  assert.equal(releaseTitlePrefix('[Grp] Mobile Suit 0083 Stardust 02 [1080p]', { episode: 2 }), 'Mobile Suit 0083 Stardust')
  const sequelOmega = { ...omega, anilistId: 151, seasonHint: 2, nextEpisode: 1, episodes: 10, year: 2021,
    rawSearchTitles: ['Example Saga Ω', 'Example Saga 2'], titles: ['Example Saga Ω', 'Example Saga 2'],
    relatedTitles: [{ id: 152, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2018, titles: ['Example Saga'] }] }
  assert.notEqual(line('[Grp] Example Saga 01 [720p] [AT-X] [Uncensored]', sequelOmega).verdict, 'verified', 'the first season\'s 01')
}
{
  // A gloss in brackets does not end the name: the subtitle after it is still part of it.
  assert.equal(releaseTitlePrefix('[Grp] Example Saga - War Arc (千年) - Conflict (相剋) - 10 [1080p].mkv'), 'Example Saga - War Arc - Conflict')
  assert.equal(releaseTitlePrefix('[Grp] Example Saga (TV) - 10 [1080p].mkv'), 'Example Saga')
  assert.equal(releaseTitlePrefix('Example_Saga_2013_[1080p,BluRay,flac,x264]_-_GROUP'), 'Example Saga 2013', 'a tag bracket is no gloss')
  const partOne = { ...tv, anilistId: 160, nextEpisode: 10, episodes: 13, year: 2022,
    rawSearchTitles: ['Example Saga: War Arc'], titles: ['Example Saga: War Arc'],
    relatedTitles: [{ id: 161, relationType: 'SEQUEL', format: 'TV', episodes: 13, titles: ['Example Saga: War Arc - Parting'] }] }
  assert.notEqual(line('[Grp] Example Saga - War Arc (千年) - Conflict (相剋) - 10 [1080p].mkv', partOne).verdict, 'verified', 'a later part two hops away')
  assert.equal(line('[Grp] Example Saga - War Arc - 10 [1080p].mkv', partOne).verdict, 'verified', 'the part itself')
}
{
  // A name closing in marks no target title closes in spells another installment's name.
  assert.ok(line('[Grp] Example Saga* - 11 [720p].mkv').uncertainties.includes('unproven_title_qualifier'))
  const marked = { ...tv, rawSearchTitles: ['Example Saga!'], titles: ['Example Saga!'] }
  assert.ok(line('[Grp] Example Saga!+! - 03 [720p].mkv', marked).uncertainties.includes('unproven_title_qualifier'))
  assert.equal(line('[Grp] Example Saga! - 03 [720p].mkv', marked).verdict, 'verified')
  assert.equal(line('[Grp] Example Saga - 03 [720p].mkv', marked).verdict, 'verified', 'a dropped mark is not doubted')
}
{
  // Restored from benchmarkVerifierBrackets.selftest.mjs sections 5-6 (deleted in step 2), as
  // explicit assertions against the ownership check. Shapes of real catalog entries.
  const plain = (value, target) => verifyBenchmarkCandidate({ title: value }, target)
  const rejected = (value, target, message = value) => assert.notEqual(plain(value, target).verdict, 'verified', message)
  const verified = (value, target, message = value) => {
    const result = plain(value, target)
    assert.equal(result.verdict, 'verified', `${message}: ${result.uncertainties.join(',')} ${result.conflicts.join(',')}`)
  }
  const base = { anilistId: 1, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'], format: 'TV',
    seasonHint: 1, nextEpisode: 1, episodes: 12, allowedEpisodes: [1], year: 2011, relatedTitles: [] }
  // Dragon Ball Z: Kami to Kami (2013 film; PARENT TV `Dragon Ball Z`).
  const kamiToKami = { anilistId: 16498, format: 'MOVIE', year: 2013, episodes: 1, allowedEpisodes: [1], seasonHint: null, nextEpisode: 1,
    rawSearchTitles: ['Dragon Ball Z: Kami to Kami', 'Dragon Ball Z: Battle of Gods', 'Dragon Ball Z 2013', 'DBZ (2013)'],
    titles: ['Dragon Ball Z: Kami to Kami', 'Dragon Ball Z: Battle of Gods', 'Dragon Ball Z 2013', 'DBZ (2013)', 'Dragon Ball Z'],
    relatedTitles: [{ id: 813, relationType: 'PARENT', format: 'TV', year: 1989, titles: ['Dragon Ball Z', 'DBZ', 'Dragonball Z'] }] }
  for (const value of ['[MKV] Dragon Ball Z [PT-BR] [DVDRip] [x264] [AAC]', '[TekkenQ8] DRAGON BALL Z [Dual Audio] [BD 720p] [ English & Arabic Sub ]',
    '[Grp] Dragon Ball Z - 01 [EngSub] [1080p].mkv', '[MKV] Dragon Ball Z [DVDRip] [x264] [AAC]', '[Grp] Dragon Ball Z [Movie] [BD 1080p].mkv',
    '[Grp] DBZ [BD 1080p].mkv']) rejected(value, kamiToKami, `yearless parent title on the 2013 film: ${value}`)
  {
    const name = '[MKV] Dragon Ball Z [PT-BR] [DVDRip] [x264] [AAC]'
    const manifest = { infoHash: hash, name, files: [{ path: `${name}/Dragon Ball Z [PT-BR] - 01.mkv`, length: 400e6 }] }
    assert.notEqual(verifyBenchmarkTorrentManifest({ title: name, infoHash: hash }, kamiToKami, manifest, { selectedFileIndexes: [0] }).verdict,
      'verified', 'yearless parent title manifest on the 2013 film')
  }
  for (const value of ['[Grp] Dragon Ball Z 2013 [1080p].mkv', '[Grp] Dragon Ball Z (2013) [PT-BR] [1080p].mkv',
    '[Grp] Dragon Ball Z - Battle of Gods [1080p].mkv', '[Grp] Dragon Ball Z Kami to Kami [EngSub].mkv']) verified(value, kamiToKami, `film by its own title or year: ${value}`)
  // Lupin III (2019) film beside the PARENT TV `Lupin III`.
  const fujikoLie = { ...kamiToKami, anilistId: 104454, year: 2019, rawSearchTitles: ['LUPIN THE IIIRD: Mine Fujiko no Uso', 'Lupin III (2019)'],
    titles: ['LUPIN THE IIIRD: Mine Fujiko no Uso', 'Lupin III (2019)', 'Lupin III'],
    relatedTitles: [{ id: 1412, relationType: 'PARENT', format: 'TV', year: 1971, titles: ['Lupin III', 'Lupin the 3rd'] }] }
  rejected('[Grp] Lupin III [Movie] [BD 1080p].mkv', fujikoLie, 'own-format marker beside the parent title')
  rejected('[Grp] Lupin III [BD 1080p].mkv', fujikoLie, 'parent title on the 2019 film')
  verified('[Grp] Lupin III (2019) [BD 1080p].mkv', fujikoLie, 'parent title with the film year')
  // Piano no Mori (2007 film) beside the ALTERNATIVE TV `Piano no Mori (TV)`.
  const pianoFilm = { ...kamiToKami, anilistId: 2594, year: 2007, rawSearchTitles: ['Piano no Mori', 'pnm'], titles: ['Piano no Mori'],
    relatedTitles: [{ id: 100401, relationType: 'ALTERNATIVE', format: 'TV', year: 2018, titles: ['Piano no Mori (TV)', 'Forest of Piano'] }] }
  for (const value of ['[NoobSubs] Piano no Mori 01-24 (720p 8bit AAC MP4)', '[NoobSubs] Piano no Mori 01-11 (720p 8bit AAC MP4)',
    '[NoobSubs] Piano no Mori 01-24 (720p 8bit AAC)']) rejected(value, pianoFilm, `the series' pack on the film: ${value}`)
  verified('[Drag] Piano no Mori (2007) (BD 1080p x264 10-bit FLAC)', pianoFilm, 'film with its own year')
  {
    const film = (paths, message, expected = 'verified') => {
      const root = paths[0].split('/')[0]
      const result = verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, pianoFilm,
        { infoHash: hash, name: root, files: paths.map(path => ({ path, length: 9e9 })) }, { selectedFileIndexes: [0] })
      if (expected === 'verified') assert.equal(result.verdict, 'verified', `${message}: ${result.uncertainties.join(',')} ${result.conflicts.join(',')}`)
      else assert.notEqual(result.verdict, 'verified', message)
    }
    film(['[Drag] Piano no Mori (2007) (BD 1080p x264 10-bit FLAC)/[Drag] Piano no Mori (BD 1080p x264 10-bit FLAC) [5CDC73C1].mkv'], 'yearless film file inside its year-stated root')
    film(['[Drag] Piano no Mori (BD 1080p x264 10-bit FLAC)/[Drag] Piano no Mori (BD 1080p x264 10-bit FLAC) [5CDC73C1].mkv'], 'yearless film file inside a yearless root', 'rejected')
    film(['Piano no Mori (2018)/Piano no Mori.mkv'], 'root stating the series year', 'rejected')
    film(['Piano no Mori (2007) + TV (2018)/Piano no Mori.mkv', 'Piano no Mori (2007) + TV (2018)/Piano no Mori - 01.mkv'], 'root stating two years', 'rejected')
    film(['Piano no Mori (2007)/Piano no Mori (2018).mkv'], 'file stating another year inside the film root', 'rejected')
    film(['Piano no Mori (2007)/Piano no Mori - 05.mkv'], 'series episode number inside the film root', 'rejected')
    film(['Piano no Mori (2007)/Piano no Mori (TV) - 01.mkv'], 'series-qualified file inside the film root', 'rejected')
    film(['Piano no Mori (2007)/Extras/Piano no Mori (TV)/Piano no Mori - 01.mkv'], 'series folder below the film root', 'rejected')
  }
  // Ongaku Shoujo (2015 short film) beside `Ongaku Shoujo (TV)` (2018).
  const ongakuFilm = { ...kamiToKami, anilistId: 21402, year: 2015, rawSearchTitles: ['Ongaku Shoujo', 'Anime Mirai 2015'], titles: ['Ongaku Shoujo'],
    relatedTitles: [{ id: 100388, relationType: 'OTHER', format: 'TV', year: 2018, titles: ['Ongaku Shoujo (TV)', 'Music Girls'] }] }
  rejected('[HorribleSubs] Ongaku Shoujo - 01 [1080p].mkv', ongakuFilm, 'series simulcast episode on the same-named film')
  // Gurazeni 2nd Season beside its same-named prequel.
  const gurazeni2 = { ...base, anilistId: 101990, year: 2018, seasonHint: 2, rawSearchTitles: ['Gurazeni 2nd Season', 'Gurazeni (2018)'],
    titles: ['Gurazeni 2nd Season', 'Gurazeni (2018)', 'Gurazeni'],
    relatedTitles: [{ id: 100181, relationType: 'PREQUEL', format: 'TV', year: 2018, titles: ['Gurazeni', 'Gurazeni: Money Pitch'] }] }
  verified('[Erai-raws] Gurazeni 2nd Season - 01 [1080p].mkv', gurazeni2, 'sequel season stated beside the prequel title')
  rejected('[Grp] Gurazeni - 01 [1080p].mkv', gurazeni2, 'bare prequel title on the sequel season')
  // A series beside its qualified first film.
  verified('[Grp] One Piece - 01 [1080p].mkv', { ...base, rawSearchTitles: ['One Piece'], titles: ['One Piece'], episodes: null, year: 1999,
    relatedTitles: [{ id: 459, relationType: 'SIDE_STORY', format: 'MOVIE', year: 2000, titles: ['ONE PIECE (Movie)'] }] }, 'series beside its qualified first film')
  // Green Green (TV, 12) beside the ALTERNATIVE one-episode OVA `Green Green`: episode 01 is the
  // OVA's number too, so it is ambiguous now (strict-title-v23+); 02 and the 1-12 pack are not.
  const greenGreen = { ...base, anilistId: 133, year: 2003, rawSearchTitles: ['Green Green', 'GGTV', 'Green Green (2003)'], titles: ['Green Green'],
    relatedTitles: [{ id: 881, relationType: 'ALTERNATIVE', format: 'OVA', episodes: 1, year: 2002, titles: ['Green Green OVA', 'Green Green'] }] }
  verified('[Exiled-Destiny] Green Green 1-12 (Dual Audio)', greenGreen, 'the series pack beside the one-episode OVA')
  verified('[Grp] Green Green - 02 [1080p].mkv', { ...greenGreen, nextEpisode: 2, allowedEpisodes: [2] }, 'an episode the OVA cannot hold')
  for (const value of ['[Exiled-Destiny]_Green_Green_Ep01_(02B3658D).mkv', '[Grp] Green Green - 01 [1080p].mkv']) {
    assert.equal(plain(value, greenGreen).verdict, 'ambiguous', `01 is the OVA's number too: ${value}`)
  }
  for (const value of ['[Grp] Green Green OVA [1080p].mkv', '[Grp] Green Green [OVA] [1080p].mkv', '[Grp] Green Green (2002) [1080p].mkv']) {
    rejected(value, greenGreen, `OVA reading on the series: ${value}`)
  }
  assert.equal(plain('[Grp] Green Green - 13 [1080p].mkv', greenGreen).verdict, 'contradicted', 'episode beyond the series')
  // Kemurikusa (TV 2019) beside the same-named ONAs.
  const kemurikusa = { ...base, anilistId: 101123, year: 2019, rawSearchTitles: ['Kemurikusa', 'kemurikusa.', 'Kemurikusa (2019)'], titles: ['Kemurikusa'],
    relatedTitles: [{ id: 104156, relationType: 'PARENT', format: 'ONA', episodes: 2, year: 2012, titles: ['Kemurikusa'] },
      { id: 108937, relationType: 'PREQUEL', format: 'ONA', episodes: 7, year: 2018, titles: ['Kemurikusa (2018)'] }] }
  for (const value of ['[Erai-raws] Kemurikusa (TV) - 01 ~ 12 [1080p][Multiple Subtitle]', '[Erai-raws] Kemurikusa (TV) - 01 [1080p][Multiple Subtitle].mkv']) {
    verified(value, kemurikusa, `series beside same-named ONAs: ${value}`)
  }
  for (const value of ['[Grp] Kemurikusa (2018) - 01 [1080p].mkv', '[Grp] Kemurikusa (2012) - 01.mkv', '[Grp] Kemurikusa [ONA] - 01.mkv']) {
    rejected(value, kemurikusa, `ONA reading on the series: ${value}`)
  }
  // A same-format remake.
  const remakeSeries = { ...base, anilistId: 11061, year: 2011, episodes: 148, rawSearchTitles: ['Example Saga (2011)'], titles: ['Example Saga (2011)'],
    relatedTitles: [{ id: 136, relationType: 'ALTERNATIVE', format: 'TV', episodes: 62, year: 1999, titles: ['Example Saga'] }] }
  rejected('[Grp] Example Saga - 01 [1080p].mkv', remakeSeries, 'yearless title on a same-format remake')
  rejected('[Grp] Example Saga (1999) - 01.mkv', remakeSeries, 'original-series year on the remake')
  verified('[Grp] Example Saga (2011) - 01 [1080p].mkv', remakeSeries, 'remake with its own year')
  // Code Geass R2 has 25 episodes like the first season, so only the bracket separates them.
  const codeGeass = { ...base, anilistId: 1575, year: 2006, episodes: 25, allowedEpisodes: [1],
    rawSearchTitles: ['Code Geass: Hangyaku no Lelouch', 'Code Geass: Lelouch of the Rebellion'],
    titles: ['Code Geass: Hangyaku no Lelouch', 'Code Geass: Lelouch of the Rebellion'],
    relatedTitles: [{ id: 2904, relationType: 'SEQUEL', format: 'TV', episodes: 25, year: 2008,
      titles: ['Code Geass: Hangyaku no Lelouch R2', 'Code Geass: Lelouch of the Rebellion R2'] }] }
  for (const tag of ['[R2]', '[R2 1080p]', '[R2 BD 1080p]', '(R2 BDRip 1080p x264 FLAC)', '[R2JP DVD]', '[1080p R2]', '[DVD R2]', '[BD.R2.1080p]']) {
    rejected(`[Grp] Code Geass - Hangyaku no Lelouch - 01 ${tag}.mkv`, codeGeass, `sequel suffix ${tag}`)
    rejected(`[Grp] Code Geass - Lelouch of the Rebellion - 01 ${tag}.mkv`, codeGeass, `sequel suffix ${tag} on the English title`)
  }
  rejected('[R2] Code Geass - Hangyaku no Lelouch - 01 [1080p].mkv', codeGeass, 'sequel suffix in the group slot')
  rejected('[Grp] Code Geass - Hangyaku no Lelouch - 01 [R2 BD 1080p] [Grp].mkv', codeGeass, 'sequel suffix before a trailing group')
  for (const tag of ['[BD 1080p]', '[R1 DVD]', '[R1 US DVD]']) verified(`[Grp] Code Geass - Hangyaku no Lelouch - 01 ${tag}.mkv`, codeGeass, `first season ${tag}`)
  const withRelation = (title, relatedTitle) => ({ ...base, rawSearchTitles: [title], titles: [title],
    relatedTitles: [{ id: 9, relationType: 'SEQUEL', format: 'TV', titles: [relatedTitle] }] })
  rejected('[Grp] Dragon Ball Z - 01 [Kai BD 1080p].mkv', withRelation('Dragon Ball Z', 'Dragon Ball Z Kai'), 'Kai suffix')
  rejected('[Grp] Digimon Adventure - 01 [Tri 1080p].mkv', withRelation('Digimon Adventure', 'Digimon Adventure tri.'), 'tri suffix beside Tri audio')
  rejected('[Grp] Natsume Yuujinchou - 01 [Zoku 1080p].mkv', withRelation('Natsume Yuujinchou', 'Zoku Natsume Yuujinchou'), 'Zoku prefix')
  verified('[Grp] Digimon Adventure - 01 [Tri Audio 1080p].mkv', withRelation('Digimon Adventure', 'Digimon Adventure 02'), 'Tri audio without a tri relation')
  verified('[Grp] Example Saga - 01 [BD 1080p H.264 E-AC-3].mkv', withRelation('Example Saga', 'Example Saga H'), 'H.264 beside an `H` relation')
  rejected('[Grp] Example Saga - 01 [H 1080p].mkv', withRelation('Example Saga', 'Example Saga H'), 'one-letter residue')
  verified('[Grp] Example Saga - 01 [1080p AAC 2.0].mkv', withRelation('Example Saga', 'Example Saga 2'), 'numeric residue is not a bracket word')
}

// ---- review round 5 (strict-title-v28 / strict-file-v35 / audit-target-v20) -------------------------
{
  // A number closing a format word counts that kind of work; it is no season of the series.
  for (const [title, base] of [['Example Saga Specials 2', 'examplesagaspecial2'], ['Example Saga OVA 3', 'examplesagaova3'],
    ['Example Saga Movie 2', 'examplesagamovie2'], ['Example Saga the Movie II', 'examplesagamovie2']]) {
    const c = canonicalTitle(title)
    assert.deepEqual([c.base, c.season, c.formatted, c.numeral], [base, null, true, null], title)
    assert.notEqual(ownershipKey(c), 'examplesaga|2|1', title)
  }
  assert.equal(key('Example Saga 2'), 'examplesaga|2|1', 'a bare closing numeral still reads as the season')
  assert.equal(canonicalTitle('Gekijouban Example Saga 2').base, canonicalTitle('Example Saga Movie 2').base, 'the second film, however spelled')
  assert.notEqual(canonicalTitle('Example Saga OAD 01').base, canonicalTitle('Example Saga OVA 1').base, 'a zero-padded episode is no count of works')
  // The stated episode is cut off a name only where nothing else cut it: `Album 2 - 02` keeps its 2.
  assert.equal(releaseTitlePrefix('[Grp] Example Album 2 - 02 [720p].mkv', { episode: 2 }), 'Example Album 2')
  assert.equal(releaseTitlePrefix('[Grp] Example Album 02 [720p].mkv', { episode: 2 }), 'Example Album')

  // An extra with no competing owner in the ledger: the series of the name may be two relation
  // hops away (under the film) or an unrelated homonym, so a line without the extra's format
  // word does not prove it, unless it spells a name of the extra's own.
  const ova = { ...tv, anilistId: 150, format: 'OVA', seasonHint: null, nextEpisode: 1, episodes: 1, latestAired: 1, year: 2021,
    rawSearchTitles: ['Example Saga: Other Side', 'Example Saga OVA'], titles: ['Example Saga: Other Side', 'Example Saga OVA'],
    relatedTitles: [{ id: 151, relationType: 'PARENT', format: 'MOVIE', episodes: 1, titles: ['Example Saga Movie'] }] }
  const bare = line('[Grp] Example Saga - 01 [720p].mkv', ova)
  assert.notEqual(bare.verdict, 'verified', 'the series two hops away owns the bare head')
  assert.ok(bare.uncertainties.includes('unproven_extra_identity'), bare.uncertainties.join(','))
  assert.equal(line('[Grp] Example Saga OVA - 01 [720p].mkv', ova).verdict, 'verified', 'its format word')
  assert.equal(line('[Grp] Example Saga - Other Side - 01 [720p].mkv', ova).verdict, 'verified', 'a name of its own beside the film')
  // A manifest: the package name's format word counts for its files, a `+ OVA` listing does not.
  const pack = (name, file) => verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, ova,
    { infoHash: hash, name, files: [{ path: `${name}/${file}`, length: 400e6 }] }, { selectedFileIndexes: [0] })
  assert.equal(pack('[Grp] Example Saga OVA [BD 1080p]', '[Grp] Example Saga - 01 [BD 1080p].mkv').verdict, 'verified')
  assert.notEqual(pack('[Grp] Example Saga + OVA [BD 1080p]', '[Grp] Example Saga - 01 [BD 1080p].mkv').verdict, 'verified')
  // An unrelated homonym: the 2000 OVA `Example Saga` beside a series of the same name nobody listed, which the shipped
  // shared-name index still gives (round 28: with no work answering to the name, the OVA's bare name is its own).
  const homonym = { ...tv, anilistId: 152, format: 'OVA', seasonHint: null, nextEpisode: 3, episodes: 7, latestAired: 7, year: 2000,
    rawSearchTitles: ['Example Saga'], titles: ['Example Saga'], relatedTitles: [],
    aliasOwners: [{ key: 'examplesaga|1|1', id: 153, episodes: 26, year: 2004, format: 'TV', spellings: ['0'] }] }
  assert.notEqual(line('[Grp] Example Saga - 03 [720p].mkv', homonym).verdict, 'verified')
  assert.equal(line('[Grp] Example Saga - 03 [720p].mkv', { ...homonym, aliasOwners: [] }).verdict, 'verified', 'no work answers to the name')
  assert.equal(line('[Grp] Example Saga OVA - 03 [720p].mkv', homonym).verdict, 'verified')
  // `Show Specials 2` is the second set of specials, not the series' second season.
  const specials2 = { ...tv, anilistId: 153, format: 'SPECIAL', seasonHint: 2, nextEpisode: 1, episodes: 2, latestAired: 2, year: 2024,
    rawSearchTitles: ['Example Saga *', 'Example Saga Specials 2'], titles: ['Example Saga *', 'Example Saga Specials 2'],
    relatedTitles: [{ id: 154, relationType: 'PREQUEL', format: 'MOVIE', episodes: 1, titles: ['Example Saga Movie'] }] }
  for (const title of ['[Grp] Example Saga S2 - 01 (1080p).mkv', '[Grp] Example Saga 2 - 01 (1080p).mkv']) {
    assert.notEqual(line(title, specials2).verdict, 'verified', title)
  }
  assert.equal(line('[Grp] Example Saga Specials 2 - 01 (1080p).mkv', specials2).verdict, 'verified')
  // A film on a numbered line: `Example - 01` is the series' first episode.
  const film = { ...tv, anilistId: 155, format: 'MOVIE', seasonHint: null, nextEpisode: 1, episodes: 1, latestAired: 1, year: 2020,
    rawSearchTitles: ['Example Fleet Movie', 'Exafleet'], titles: ['Example Fleet Movie', 'Exafleet'],
    relatedTitles: [{ id: 156, relationType: 'PREQUEL', format: 'OVA', episodes: 2, titles: ['Example Fleet OVA'] }] }
  assert.ok(line('[Grp] Exafleet - 01 [720p].mkv', film).uncertainties.includes('unproven_extra_identity'))
  assert.equal(line('[Grp] Exafleet (2020) [BD 1080p].mkv', film).verdict, 'verified', 'a film line stating no episode')
  // A film named by a format-word spelling the line leaves out names the work it sets it apart from.
  const finalFilm = { ...film, anilistId: 157, rawSearchTitles: ['Example Saga: Kanketsu-hen', 'Example Saga the Final Movie'],
    titles: ['Example Saga: Kanketsu-hen', 'Example Saga the Final Movie'], relatedTitles: [{ id: 158, relationType: 'PARENT', format: 'TV', episodes: 201, titles: ['Example Saga'] }] }
  assert.ok(line('[Grp] Example Saga THE FINAL (BDRip 1080p)', finalFilm).uncertainties.includes('unproven_extra_identity'))
  // `Show the Final Movie` is what every last film of `Show` is called (Gintama's 2013 and 2021 films):
  // only the film's year settles which.
  assert.ok(line('[Grp] Example Saga the Final Movie (BDRip 1080p)', finalFilm).uncertainties.includes('unproven_extra_identity'))
  assert.equal(line('[Grp] Example Saga the Final Movie (2020) (BDRip 1080p)', finalFilm).verdict, 'verified')

  // A film's subtitle in parentheses names which film of the name it is.
  const duel = { ...film, anilistId: 160, rawSearchTitles: ['Example Duel: Bonds Beyond Time', 'Exduel'], titles: ['Example Duel: Bonds Beyond Time', 'Exduel'], relatedTitles: [] }
  const other = line('Exduel The Movie (Pyramid Of Light) [Widescreen] 23.976fps', duel)
  assert.ok(other.uncertainties.includes('unproven_title_qualifier'), other.uncertainties.join(','))
  const own = { ...duel, anilistId: 161, rawSearchTitles: ['Example Duel: Pyramid of Light', 'Exduel'], titles: ['Example Duel: Pyramid of Light', 'Exduel'] }
  assert.ok(!line('Exduel The Movie (Pyramid Of Light) [Widescreen] 23.976fps', own).uncertainties.includes('unproven_title_qualifier'))
  assert.ok(!line('Exduel - The Movie (Widescreen 23fps) [Grp].mkv', own).uncertainties.includes('unproven_title_qualifier'), 'a note on the picture')
  for (const title of ['Exduel The Movie (High Quality)(Dual Audio) [720p]', 'Exduel (1280x720 h264 BDv2 AAC) [39DCBBEF].mkv',
    'Exduel 2025 1080p NF WEB-DL DDP5.1 H 264-VARYG (Other Name, Dual-Audio)']) {
    assert.ok(!line(title, own).uncertainties.includes('unproven_title_qualifier'), title)
  }
  // A name sharing the franchise head with a sibling's and running on with words of its own.
  const sibling = { ...ova, anilistId: 190, nextEpisode: 2, episodes: 6, latestAired: 6,
    rawSearchTitles: ['Example Saga Ryouki Dai Go-ki'], titles: ['Example Saga Ryouki Dai Go-ki'],
    relatedTitles: [{ id: 191, relationType: 'PREQUEL', format: 'OVA', episodes: 4, titles: ['Example Saga Ryouki Dai Yon-ki'] }] }
  assert.equal(line('[Grp] Example Saga Ryouki Dai Go-ki - 02 [720p].mkv', sibling).verdict, 'verified')

  // A bare closing numeral the target spells only as an explicit season may be the name's own.
  const second = { ...tv, anilistId: 170, seasonHint: 2, nextEpisode: 2, episodes: 13, year: 2009,
    rawSearchTitles: ['Example Album 2nd Season'], titles: ['Example Album 2nd Season'],
    relatedTitles: [{ id: 171, relationType: 'PREQUEL', format: 'TV', episodes: 13, titles: ['Example Album'] }] }
  const numeral = line('[Grp] Example Album 2 - 02 [720p].mkv', second)
  assert.notEqual(numeral.verdict, 'verified')
  assert.ok(numeral.uncertainties.includes('unproven_numeral_name'), numeral.uncertainties.join(','))
  assert.equal(line('[Grp] Example Album 2nd Season - 02 [720p].mkv', second).verdict, 'verified')
  assert.equal(line('[Grp] Example Album S2 - 02 [720p].mkv', second).verdict, 'verified')
  assert.equal(line('[Grp] Example Album 2 - 02 [720p].mkv', { ...second, rawSearchTitles: ['Example Album 2nd Season', 'Example Album 2'] }).verdict, 'verified',
    'a catalog title spelling the numeral')
  // With the ledger the work named by the numeral is a competing owner.
  const ledgered = { ...second, aliasOwners: aliasOwnersFor(170, second.rawSearchTitles, aliasOwnershipIndex([
    { id: 172, format: 'TV', episodes: 13, title: { romaji: 'Example Album 2' } }])) }
  assert.ok(line('[Grp] Example Album 2 - 02 [720p].mkv', ledgered).uncertainties.includes('unproven_alias_ownership'))

  // A sibling extra the line's number sets aside does not account for an extra's year qualifier.
  const extraYear = { ...tv, anilistId: 180, format: 'OVA', seasonHint: null, nextEpisode: 7, episodes: 7, latestAired: 7, year: 2000,
    rawSearchTitles: ['Example Saga (2000)'], titles: ['Example Saga (2000)'],
    relatedTitles: [{ id: 181, relationType: 'SEQUEL', format: 'OVA', episodes: 6, year: 1993, titles: ['Example Saga'] }] }
  assert.ok(line('[Grp] Example Saga - 07 [720p].mkv', extraYear).uncertainties.includes('unproven_unqualified_head'))
}

// Round 9: a work that premiered after the torrent was published cannot be what it holds, and the
// target's own sequels cannot be while the target is still airing.
{
  const first = { ...tv, anilistId: 190, nextEpisode: 84, episodes: 175, year: 2009, followingAirDate: '2011-06-24T15:00:00.000Z',
    relatedTitles: [{ id: 191, relationType: 'SEQUEL', format: 'TV', episodes: 102, year: 2014, titles: ['Example Saga (2014)'] }] }
  assert.deepEqual(competingOwners(first, 'examplesaga|1|1', { episode: 84 }), [191])
  assert.deepEqual(competingOwners(first, 'examplesaga|1|1', { episode: 84, publishedAt: Date.parse('2011-06-18T12:00:00Z') }), [], 'the sequel premiered in 2014')
  assert.equal(verifyBenchmarkCandidate({ title: '[HorribleSubs] Example Saga - 84 [720p].mkv', pubDate: '2011-06-18T12:00:00Z' }, first).verdict, 'verified')
  assert.ok(line('[HorribleSubs] Example Saga - 84 [720p].mkv', first).uncertainties.includes('unproven_alias_ownership'), 'no date: the sequel holds 84 too')
  const sameYear = { ...first, relatedTitles: [{ ...first.relatedTitles[0], year: 2011, chain: [192] }] }
  assert.deepEqual(competingOwners(sameYear, 'examplesaga|1|1', { episode: 84, publishedAt: Date.parse('2011-06-18T12:00:00Z') }), [], 'the target was still airing')
  assert.deepEqual(competingOwners(sameYear, 'examplesaga|1|1', { episode: 84, publishedAt: Date.parse('2011-12-18T12:00:00Z') }), [191])
}
// A prequel's name spanning several seasons (`Show (2022) Seasons 1 & 2`) is no installment head.
{
  const second = { ...tv, anilistId: 195, seasonHint: 2, nextEpisode: 1, episodes: 23, year: 2024, title: 'Example Saga (2022) 2nd Season',
    rawSearchTitles: ['Example Saga (2022) 2nd Season', 'Example Saga (2022)'], titles: ['Example Saga (2022) 2nd Season', 'Example Saga (2022)'],
    relatedTitles: [{ id: 196, relationType: 'PREQUEL', format: 'TV', episodes: 23, year: 2022, titles: ['Example Saga (2022)', 'Example Saga (2022) Seasons 1 & 2'] }] }
  assert.ok(!line('[Erai-raws] Example Saga (2022) 2nd Season - 01 [720p].mkv', second).uncertainties.includes('unproven_alias_ownership'))
}

// Round 16 fix pass 3: romanized spellings fold to one key; a title's main name; the line's own cut.
{
  assert.equal(canonicalTitle('Mouretsu Pirates').base, canonicalTitle('Moretsu Pirates').base)
  assert.equal(canonicalTitle('Koi wo Suru').base, canonicalTitle('Koi o Suru').base)
  assert.equal(canonicalTitle('Hakuouki').base, canonicalTitle('Hakuoki').base)
  assert.notEqual(canonicalTitle('Hakuoki').base, canonicalTitle('Hakaoki').base)
  assert.equal(canonicalTitle('Show II').season, 2, 'roman numerals keep reading as seasons')
  assert.equal(mainTitle('Cross Ange: Tenshi to Ryuu no Rondo'), 'Cross Ange')
  assert.equal(mainTitle('Example Saga: Long Subtitle II'), 'Example Saga Season 2')
  assert.equal(mainTitle('Re:Zero kara Hajimeru Isekai Seikatsu'), null)
  assert.equal(mainTitle('Example Saga'), null)
  assert.equal(mainTitle('Example Saga Crystal: Seasons 1-2'), null, 'a season span names a package')
  assert.equal(releaseTitlePrefix('[Grp] Fairy Saga - 100 Years Quest - 01 (1080p).mkv'), 'Fairy Saga - 100 Years Quest')
  assert.equal(releaseTitlePrefix('[Grp] Meiji Saga - 1874 - 01 [1080p].mkv'), 'Meiji Saga - 1874')
  assert.equal(releaseTitlePrefix('[Grp] Example Saga - 05 - Episode Title - 2 [1080p].mkv'), 'Example Saga')
  assert.equal(releaseTitlePrefix('[Grp] Example Saga - S01E19v2 (WEB 1080p).mkv'), 'Example Saga')
  // The ledger rows of a target's main names are its owners too.
  const index = aliasOwnershipIndex([{ id: 1, title: { romaji: 'Cross Saga: Long Subtitle' } }, { id: 2, title: { romaji: 'Cross Saga' }, episodes: 12, format: 'TV' }])
  assert.deepEqual(aliasOwnersFor(1, ['Cross Saga: Long Subtitle'], index).map((row) => row.id), [2])
}
// A prequel's numbering carried on is not the reading of a release published while the target's episode of that number aired.
{
  const second = { ...tv, anilistId: 197, seasonHint: 2, nextEpisode: 1420, episodes: null, year: 1995, episodeAirDate: '2024-01-20T15:00:00.000Z',
    relatedTitles: [{ id: 198, relationType: 'PREQUEL', format: 'TV', episodes: 142, year: 1990, titles: ['Example Saga'] }] }
  assert.deepEqual(competingOwners(second, 'examplesaga|1|1', { episode: 1420, publishedAt: Date.parse('2024-01-22T00:00:00Z'), weekly: true }), [])
  assert.deepEqual(competingOwners(second, 'examplesaga|1|1', { episode: 1420, publishedAt: Date.parse('2026-01-22T00:00:00Z'), weekly: true }), [198])
}

{
  // Review round 17 fix pass 2: the catalog-wide shared-name index ships with the app and every list ledger
  // carries it, so a name unrelated works share stays shared whatever the list holds.
  const shared = sharedNameIndex()
  assert.ok(shared.size > 1000, 'the shipped index loads')
  for (const [k, owners] of [...shared].slice(0, 50)) {
    assert.ok(Object.isFrozen(owners) && owners.every(Object.isFrozen), k)
    assert.ok(owners.every((owner) => Number.isSafeInteger(owner.id) && owner.spellings.length), k)
  }
  const [sharedKey, sharedOwners] = [...shared].find(([, owners]) => owners.length >= 2)
  const listed = listAliasOwnershipIndex([])
  assert.deepEqual(listed.get(sharedKey).map((owner) => owner.id), sharedOwners.map((owner) => owner.id), 'an empty list still knows the shared name')
  assert.equal(listAliasOwnershipIndex([], { catalog: false }).size, 0)
  // A list entry's own facts win over the shipped copy; the other shipped owners stay.
  const own = sharedOwners[0]
  const entry = { id: own.id, type: 'ANIME', format: own.format, episodes: 999, title: { romaji: 'Listed Name Only' }, synonyms: [] }
  const merged = listAliasOwnershipIndex([entry])
  assert.equal(merged.get(sharedKey).filter((owner) => owner.id === own.id).length, 1)
  assert.equal(merged.get(sharedKey).find((owner) => owner.id === own.id).episodes, own.episodes, 'the entry does not answer to the key itself')
  assert.equal(merged.get('listednameonly|1|1')[0].episodes, 999)
  assert.ok(sharedOwners.every((owner) => merged.get(sharedKey).some((row) => row.id === owner.id)))

  // `main`: a work answering to the name only through its own main name (`X` kept as a synonym of
  // `X: Subtitle`) does not take the name from a target whose own title it is.
  const literal = { ...tv, anilistId: 300, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'], episodes: 24,
    aliasOwners: [{ key: 'examplesaga|1|1', id: 301, episodes: 1, year: 2017, format: 'MOVIE', spellings: ['0'], main: true }] }
  assert.deepEqual(competingOwners(literal, 'examplesaga|1|1', { episode: 1, literal: true }), [])
  assert.deepEqual(competingOwners(literal, 'examplesaga|1|1', { episode: 1 }), [301], 'a main name of the target meets it')
  assert.equal(line('[Grp] Example Saga - 01 [1080p].mkv', { ...literal, nextEpisode: 1 }).verdict, 'verified')

  // A derived main name (`Example Saga` of `Example Saga: Arc Name`) proves nothing while another work is
  // titled with it bare; the literal owner keeps it.
  const derived = { ...tv, anilistId: 310, rawSearchTitles: ['Example Saga: Arc Name'], titles: ['Example Saga: Arc Name'], episodes: 24 }
  assert.equal(line('[Grp] Example Saga - 03 [1080p].mkv', derived).verdict, 'verified', 'no other work answers to the main name')
  const homonym = { key: 'examplesaga|1|1', id: 311, episodes: 12, year: 2005, format: 'TV', spellings: ['0'] }
  const withHomonym = line('[Grp] Example Saga - 03 [1080p].mkv', { ...derived, aliasOwners: [homonym] })
  assert.equal(withHomonym.verdict, 'ambiguous')
  assert.ok(withHomonym.uncertainties.includes('unproven_alias_ownership'))
  assert.equal(line('[Grp] Example Saga - 03 [1080p].mkv', { ...tv, anilistId: 311, episodes: 12,
    aliasOwners: aliasOwnersFor(311, ['Example Saga'], aliasOwnershipIndex([{ id: 310, format: 'TV', episodes: 24, title: { romaji: 'Example Saga: Arc Name' } }])) }).verdict,
  'verified', 'the main name of another work does not take the literal title')

  // `native`: a line spelling the target's own native title beside the shared Latin name separates the target
  // from a same-name work of another native title, never from one of the same native title (`(2019)` aside).
  assert.equal(nativeKey('例のサーガ (2019)'), nativeKey('例のサーガ'))
  assert.notEqual(nativeKey('例のサーガ'), nativeKey('例のサーガ 第二期'))
  const nativeTarget = { ...tv, anilistId: 320, nativeTitles: ['例のサーガ'], nextEpisode: 1 }
  const other = { key: 'examplesaga|1|1', id: 321, episodes: 12, year: 2015, format: 'TV', spellings: ['0'], native: nativeKey('別のサーガ') }
  const remake = { ...other, id: 322, native: nativeKey('例のサーガ (2019)') }
  const result = (owners, name) => line(name, { ...nativeTarget, aliasOwners: owners }).verdict
  assert.equal(result([other], '[Grp] Example Saga 例のサーガ - 01 [1080p].mkv'), 'verified')
  assert.equal(result([other], '[Grp] Example Saga - 01 [1080p].mkv'), 'ambiguous', 'no native title: still shared')
  assert.equal(result([remake], '[Grp] Example Saga 例のサーガ - 01 [1080p].mkv'), 'ambiguous', 'the same native name')
  assert.equal(result([{ ...other, native: null }], '[Grp] Example Saga 例のサーガ - 01 [1080p].mkv'), 'ambiguous', 'an owner of unknown native title')
  assert.notEqual(result([other], '[Grp] Example Saga 別のサーガ - 01 [1080p].mkv'), 'verified', 'another native title')

  // `symbol`: a line stating the target's own closing symbol (`Example Saga° - 15`) names only works spelled with it.
  assert.equal(closingSymbol('Example Saga°'), '°')
  assert.equal(closingSymbol('Example Saga!!'), null, 'a punctuation run is read as `run`')
  assert.deepEqual(workOwnershipKeys(['Example Saga°']).get('examplesaga|1|1'), ['0~°'])
  const marked = { ...tv, anilistId: 330, rawSearchTitles: ['Example Saga°'], titles: ['Example Saga°'], nextEpisode: 15, episodes: 51 }
  const bare = { key: 'examplesaga|1|1', id: 331, episodes: 201, year: 2006, format: 'TV', spellings: ['0'] }
  assert.equal(line('[Grp] Example Saga° - 15 [720p].mkv', { ...marked, aliasOwners: [bare] }).verdict, 'verified')
  assert.equal(line('[Grp] Example Saga - 15 [720p].mkv', { ...marked, aliasOwners: [bare] }).verdict, 'ambiguous', 'the bare name is shared')
  assert.equal(line('[Grp] Example Saga° - 15 [720p].mkv', { ...marked, aliasOwners: [{ ...bare, spellings: ['0~°'] }] }).verdict, 'ambiguous')
  const proof = seasonalRuntimeProofForCandidate({ ...marked, aliasOwners: [{ ...bare, spellings: ['0~°', '0f'] }] }, { title: '[Grp] Example Saga° - 15 [720p].mkv', infoHash: hash })
  assert.deepEqual(proof.target.aliasOwners[0].spellings, ['0~°', '0f'], 'the runtime proof keeps the symbol')

  // `later` + `firstStated`: a work following another owner of the name (`Example Saga.` two hops after `Example
  // Saga`) is a later installment of it; a line stating the first season names the first installment only.
  const first = { ...tv, anilistId: 340, nextEpisode: 6, episodes: 12 }
  const later = { key: 'examplesaga|1|1', id: 341, episodes: 13, year: 2013, format: 'TV', spellings: ['0'], later: true }
  assert.equal(line('[Grp] Example Saga - 06 [1080p].mkv', { ...first, aliasOwners: [later] }).verdict, 'ambiguous')
  for (const name of ['[Grp] Example Saga S01E06 [1080p].mkv', '[Grp] Example Saga S1 - 06 [1080p].mkv']) {
    assert.equal(line(name, { ...first, aliasOwners: [later] }).verdict, 'verified', name)
    assert.equal(line(name, { ...first, aliasOwners: [{ ...later, later: undefined }] }).verdict, 'ambiguous', `${name}: a homonym's first season`)
  }
  {
    // A torrent stating the first season holds its files' first installment: `Example Saga S1 (BD)/Example Saga - 06.mkv`.
    const pack = { name: 'Example Saga S1 (BD 1080p)', files: [1, 2, 6].map((n) => ({ path: `Example Saga S1 (BD 1080p)/Example Saga - 0${n} (BD 1080p).mkv`, length: 400000000 })) }
    const verdict = (owners) => verifyBenchmarkTorrentManifest({ title: pack.name, infoHash: hash }, { ...first, aliasOwners: owners }, { infoHash: hash, ...pack }, { selectedFileIndexes: [2] }).verdict
    assert.equal(verdict([later]), 'verified')
    assert.equal(verdict([{ ...later, later: undefined }]), 'ambiguous', 'a first season of a homonym')
  }
  assert.equal(seasonalRuntimeProofForCandidate({ ...first, aliasOwners: [later] }, { title: '[Grp] Example Saga S01E06 [1080p].mkv', infoHash: hash })
    .target.aliasOwners[0].later, true, 'the runtime proof keeps `later`')
  // `headNamed`: a line naming no installment, published once a later serial installment's run was over, names the
  // first work of the name; while the later one airs, or for a work preceded by another of the name, it stays open.
  {
    const at = (date) => ({ title: '[Grp] Example Saga - 06 [1080p].mkv', infoHash: hash, pubDate: date })
    const sequel = { id: 342, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2013, premiered: 20130405, titles: ['Example Saga'] }
    const own = { ...first, year: 2011, relatedTitles: [sequel] }
    assert.equal(verifyBenchmarkCandidate(at('2020-01-01'), own).verdict, 'verified', 'the sequel ended years before')
    assert.equal(verifyBenchmarkCandidate(at('2013-05-01'), own).verdict, 'ambiguous', 'the sequel is airing')
    assert.equal(verifyBenchmarkCandidate(at('2020-01-01'), { ...own, aliasOwners: [{ ...later, id: 343, year: 2005, later: undefined }] }).verdict, 'ambiguous', 'an older work of the name')
    assert.equal(verifyBenchmarkCandidate({ ...at('2020-01-01'), title: '[Grp] Example Saga OVA - 06 [1080p].mkv' }, own).verdict === 'verified', false, 'a format word')
    assert.equal(verifyBenchmarkCandidate(at('2020-01-01'), { ...own, relatedTitles: [{ ...sequel, format: 'OVA' }] }).verdict, 'ambiguous', 'a later OVA keeps its claim')
    assert.equal(verifyBenchmarkCandidate(at('2020-01-01'), { ...own, format: 'OVA', episodes: 2, nextEpisode: 1 }).verdict === 'verified', false, 'an extra is no first series')
    // The line must spell a title of the target as written: `Example Saga?` is the sequel's own spelling.
    const marked = { ...own, relatedTitles: [{ ...sequel, titles: ['Example Saga?'] }], aliasOwners: [{ key: 'examplesaga|1|1', id: 342, episodes: 12, year: 2013, format: 'TV', spellings: ['0'] }] }
    assert.equal(verifyBenchmarkCandidate({ ...at('2020-01-01'), title: '[Grp] Example Saga? - 06 [1080p].mkv' }, marked).verdict === 'verified', false, 'the sequel spelled with its mark')
  }
  // A closing numeral a title of the target's own spells as its name (`Example Album 2`) is the name's on a line spelling
  // that title and stating no other season; a work answering to the numeral read as a season does not compete.
  {
    const album = { ...tv, anilistId: 350, rawSearchTitles: ['Example Album 2'], titles: ['Example Album 2'], nextEpisode: 5, episodes: 13, year: 2013,
      aliasOwners: [{ key: 'examplealbum|2|1', id: 351, episodes: 13, year: 2009, format: 'TV', spellings: ['0'] },
        { key: 'examplealbum|1|1', id: 352, episodes: 13, year: 2009, format: 'TV', spellings: ['0'] }] }
    assert.equal(line('[Grp] Example Album 2 - 05 [1080p].mkv', album).verdict, 'verified')
    assert.equal(line('[Grp] Example Album 2 - S01E05 [1080p].mkv', album).verdict, 'verified', 'S01 reads the numeral as the name')
    assert.equal(line('[Grp] Example Album 2 - 05 [1080p].mkv', { ...album, rawSearchTitles: ['Example Album 2nd Season'], titles: ['Example Album 2nd Season'] }).verdict,
      'ambiguous', 'a title stating the season in words owns no numeral')
  }
  // A related title stating its installment in words (`Example Saga!! Second Season`) carries the marks as the name's.
  {
    const marked = { ...tv, anilistId: 360, rawSearchTitles: ['Example Saga', 'Example Saga!!'], titles: ['Example Saga', 'Example Saga!!'], nextEpisode: 5 }
    const conflicts = (relation) => line('[Grp] Example Saga!! - 05 [1080p].mkv', { ...marked, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'],
      relatedTitles: [{ id: 361, relationType: 'SEQUEL', format: 'TV', episodes: 13, year: 2005, titles: [relation] }] }).conflicts
    assert.ok(!conflicts('Example Saga!! Second Season').includes('wrong_punctuation_season'))
    assert.ok(conflicts('Example Saga!!').includes('wrong_punctuation_season'), 'a sequel spelled by the marks alone')
  }
  // A work dated by its start month: a release published months before it premiered is not it.
  assert.equal(premiereStamp({ year: 2016, month: 10, day: 6 }), 20161006)
  assert.equal(premiereStamp({ year: 2016 }), null)
  assert.equal(premieredAfter({ year: 2016, premiered: 20161006 }, Date.parse('2016-06-01')), true)
  assert.equal(premieredAfter({ year: 2016 }, Date.parse('2016-06-01')), false, 'a year alone may be any month')
  assert.equal(premieredAfter({ year: 2016, premiered: 20161000 }, Date.parse('2016-09-15')), false, 'a month of grace')
  // The list ledger keeps how the catalog places a listed work under a shared name.
  const [laterKey, laterRows] = [...sharedNameIndex()].find(([k, rows]) => /^[a-z]+\|1\|1$/.test(k) && !/o[ou]|uu|wo/.test(k) && rows.some((row) => row.later))
  const laterRow = laterRows.find((row) => row.later)
  const listedLater = listAliasOwnershipIndex([{ id: laterRow.id, type: 'ANIME', format: laterRow.format, episodes: 77, title: { romaji: laterKey.split('|')[0] }, synonyms: [] }])
  const listedRow = listedLater.get(laterKey).find((row) => row.id === laterRow.id)
  assert.deepEqual([listedRow.episodes, listedRow.later], [77, true], 'the list facts, the catalog placement')
}

console.log('alias ownership selftests passed: canonical names, line prefix, ledger, owners, verifier rules, manifests, one-video selection, review rounds 1-5 and 9, restored bracket-file identity negatives')
