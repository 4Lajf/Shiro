// Identity checks measured against hash-confirmed releases (step 1: strict-title-v22 /
// strict-file-v29 / audit-target-v14; carried into strict-title-v23 / strict-file-v30 /
// audit-target-v15, where alias ownership replaced the season-doubt and work-context
// families, into strict-title-v24 / strict-file-v31 / audit-target-v16 (review round 1),
// strict-title-v25 / strict-file-v32 / audit-target-v17 (review round 2),
// strict-title-v26 / strict-file-v33 / audit-target-v18 (review round 3),
// strict-title-v27 / strict-file-v34 / audit-target-v19 (review round 4) and
// strict-title-v28 / strict-file-v35 / audit-target-v20 (review round 5),
// strict-title-v29 / strict-file-v36 / audit-target-v21 (review round 6) and
// strict-title-v30 / strict-file-v37 / audit-target-v22 (review round 7) and
// strict-title-v31 / strict-file-v38 / audit-target-v23 (review round 8) and
// strict-title-v32 / strict-file-v39 / audit-target-v24 (review round 9) and
// strict-title-v33 / strict-file-v40 / audit-target-v25 (review round 10) and
// strict-title-v34 / strict-file-v41 / audit-target-v26 (review round 11) and
// strict-title-v35 / strict-file-v42 / audit-target-v27 (review round 12),
// strict-title-v36 / strict-file-v43 / audit-target-v28 (review round 13) and
// strict-title-v37 / strict-file-v44 / audit-target-v29 (review round 14) and
// strict-title-v38 / strict-file-v45 / audit-target-v30 (review round 15) and
// strict-title-v39 / strict-file-v46 / audit-target-v31 (review round 16, fix pass 1) and
// strict-title-v40 / strict-file-v47 / audit-target-v32 (review round 16, fix pass 2) and
// strict-title-v41 / strict-file-v48 / audit-target-v33 (review round 16, fix pass 3) and
// strict-title-v42 / strict-file-v49 / audit-target-v33 (review round 17, fix pass 1) and
// strict-title-v43 / strict-file-v50 / audit-target-v34 (review round 17, fix pass 2) and
// strict-title-v44 / strict-file-v51 / audit-target-v35 (review round 17, fix pass 3) and
// strict-title-v45 / strict-file-v52 / audit-target-v35 (review round 18, fix pass 1) and
// strict-title-v46 / strict-file-v53 / audit-target-v36 (review round 18, fix pass 2) and
// strict-title-v47 / strict-file-v54 / audit-target-v37 (review round 19, fix pass 1) and
// strict-title-v48 / strict-file-v55 / audit-target-v37 (review round 19, fix pass 2) and
// strict-title-v49 / strict-file-v56 / audit-target-v37 (review round 19, fix pass 3) and
// strict-title-v50 / strict-file-v57 / audit-target-v37 (review round 19, fix pass 3, gate fixes) and
// strict-title-v51 / strict-file-v58 / audit-target-v38 (review round 20, fix pass 1) and
// strict-title-v52 / strict-file-v59 / audit-target-v38 (review round 20, fix pass 2) and
// strict-title-v53 / strict-file-v60 / audit-target-v38 (review round 20, fix pass 3) and
// strict-title-v54 / strict-file-v61 / audit-target-v39 (review round 21, fix pass 1),
// strict-title-v55 / strict-file-v62 / audit-target-v40 (review round 21, fix pass 2),
// strict-title-v56 / strict-file-v63 / audit-target-v41 (review round 21, fix pass 3),
// strict-title-v57 / strict-file-v64 / audit-target-v42 (review round 21, fix pass 3, counted-on numbers),
// strict-title-v59 / strict-file-v66 / audit-target-v42 (review round 21, fix pass 3, gate fixes),
// strict-title-v60 / strict-file-v67 / audit-target-v43 (review round 22, fix pass 1: chain counts, versioned extra numbers),
// strict-title-v61 / strict-file-v68 / audit-target-v43 (review round 22, fix pass 2: group listing zero files, titled padded numbers),
// strict-title-v62 / strict-file-v69 / audit-target-v43 (review round 22, fix pass 3: late chain counts, own-name seasons, particle ordinals, names after a bar),
// strict-title-v63 / strict-file-v70 / audit-target-v43 (review round 22, fix pass 3, gate fixes: dashed words, undeclared parts),
// strict-title-v64 / strict-file-v71 / audit-target-v43 (review round 22, fix pass 3, gate fixes narrowed: special words, parts before the number),
// strict-title-v65 / strict-file-v72 / audit-target-v43 (review round 23, fix pass 1: chain count doubts, group chain starts, extras words opening the phrase),
// strict-title-v66 / strict-file-v73 / audit-target-v43 (review round 23, fix pass 2: one extras-word rule after the number),
// strict-title-v67 / strict-file-v74 / audit-target-v43 (review round 23, fix pass 2: cut words alone, other names after a bar),
// strict-title-v68 / strict-file-v75 / audit-target-v43 (review round 23, fix pass 2: same-year openings across the catalog),
// strict-title-v69 / strict-file-v76 / audit-target-v43 (review round 23, fix pass 2: season words before a padded number),
// strict-title-v70 / strict-file-v77 / audit-target-v43 (review round 23, fix pass 2: a name's season 1 numbered on through its parts),
// strict-title-v71 / strict-file-v78 / audit-target-v43 (review round 23, fix pass 2: season words read before a padded number),
// strict-title-v72 / strict-file-v79 / audit-target-v43 (review round 23, fix pass 2: only an open bracket before a padded number),
// strict-title-v73 / strict-file-v80 / audit-target-v43 (review round 23, fix pass 2: an extras word alone needs most of the key title),
// strict-title-v74 / strict-file-v81 / audit-target-v43 (review round 23, fix pass 3: own numbers in their week, own parentheses),
// strict-title-v75 / strict-file-v82 / audit-target-v43 (review round 23, fix pass 3: TVDB's later numbers in the week, own catalog seasons),
// strict-title-v77 / strict-file-v84 / audit-target-v43 (review round 23, fix pass 3: only numbered own parentheses),
// strict-title-v78 / strict-file-v85 / audit-target-v43 (review round 24, fix pass 1: an older homonym's line, the sequel's week,
// the name's own season 1, a period before the first season),
// strict-title-v79 / strict-file-v86 / audit-target-v43 (review round 24, fix pass 1: homonyms out by then, sequel weeks by a name the
// sequel answers to, never a disc rip or the key's own episode title),
// strict-title-v80 / strict-file-v87 / audit-target-v43 (review round 24, fix pass 2: counted-on sequel weeks, TVDB's earlier season,
// arcs named without the arc word),
// strict-title-v81 / strict-file-v88 / audit-target-v43 (review round 24, fix pass 3: a name closing a prequel's title with a number),
// strict-title-v82 / strict-file-v89 / audit-target-v44 (review round 25, fix pass 1: sequels two parts on, runs past a count,
// numeral seasons, phrases before the number, related names after a bar),
// strict-title-v83 / strict-file-v90 / audit-target-v44 (review round 25, fix pass 2: a name glued to its installment),
// strict-title-v84 / strict-file-v91 / audit-target-v44 (review round 25, fix pass 3: one-episode own titles, split film titles),
// strict-title-v85 / strict-file-v92 / audit-target-v45 (review round 26, fix pass 1: the sequel chain apart, qualified namesakes, film
// numbers and parts, title notes, year gates, prologue last keys),
// strict-title-v86 / strict-file-v93 / audit-target-v45 (review round 26, fix pass 2: marked side works, drifted chain counts, extras
// named apart, recorded group listings),
// strict-title-v87 (review round 26, fix pass 3: simplification; the head doubt's closing-marks exemption dropped; unmarked names
// need the catalog name; the shared-alias gate keeps lines stating a part or cour),
// strict-title-v88 / strict-file-v94 / audit-target-v46 (review round 27, fix pass 1: episode-title parts, qualified-only names on
// numberless lines, film counts, groupless prologue last keys, run ends from AniList, dashed title notes),
// strict-title-v89 / strict-file-v95 / audit-target-v47 (review round 27, fix pass 2: own titles in another romanization or under a
// related work's other name, a key's other counts dated until a key numbered so aired),
// strict-title-v90 / strict-file-v96 / audit-target-v48 (review round 27, fix pass 3: consolidation; one count reading for the key,
// the last key's count open until a later part premiered; the target's later installments read from its sequel chain),
// strict-title-v91 / strict-file-v97 / audit-target-v49 (review round 28, fix pass 1: respellings romanize and never spell another
// work's name; one-episode works count on to nothing; own unmapped episodes; a film's specials-list number),
// strict-title-v92 / strict-file-v98 (review round 28, fix pass 2: extras' own names, ONA series under parents of another name,
// unrelated heads, film bundles, packs left to the manifest, native pack files, prequel season heads, synonyms in their era),
// strict-title-v93 / strict-file-v100 / audit-target-v50 (review round 28, fix pass 3: short file names of a proven one-video
// torrent; the chain count beside an absolute one ahead within a day of airing; packages named as a related work or closed by
// its count), strict-title-v94 / strict-file-v101 (review round 29, fix pass 1: short works' packs counting past their name, files
// naming a numbered sequel, kind-headed film runs, later-season packages of a sequel's count), strict-title-v95 / strict-file-v102
// (review round 29, fix pass 2: a second installment named by its prequel's title and a 2, season ties proven by one file, films
// beside their commercials, lone videos naming an extra, kind words on a parent's name, list places before a film's title, bonus
// runs one past the count, consonant typos), strict-title-v96 / strict-file-v103 / audit-target-v51 (review round 29, fix pass 3: a prequel's name
// counted on past AniList's whole chain, TV and streamed seasons in one chain, a letter's Japanese name, no respelling across a joiner),
// strict-title-v97 / strict-file-v104 / audit-target-v52 (review round 30, fix pass 1: list places of an episode run, a run one past
// the count shown to be the target's own, joined listings of an extra, chain counts out before the key aired or naming another
// serial, two seasons and one number, packages counting past an own title's season, count-closed packs one short),
// strict-title-v98 / strict-file-v105 / audit-target-v53 (review round 30, fix pass 2: own parentheses, bundles naming a related work,
// extras counted on past their parent, consecutive installments in one run, unplaced specials in a disc order),
// strict-title-v99 / strict-file-v106 (review round 30, fix pass 3: ordinal cours and pinyin seasons in one form, own main names and
// possessives in another spelling), strict-title-v100 / strict-file-v107 / audit-target-v54 (review round 30, finish: an extra's count
// past its parent is no number its own sequel or another extra of the parent reaches), strict-title-v101 / strict-file-v108 /
// audit-target-v55 (review round 31, fix pass 1: bracketed and quoted joiners, respelled package names, listed bundles, own-season
// runs, spanned seasons, no size proof, credits past the count, a narrower `ei` fold), strict-title-v102 / strict-file-v109 /
// audit-target-v56 (review round 31, fix pass 2: an extra's title crossed with another own head, own-subtitle files in a franchise box,
// own-season count runs, a film's place among its parent's films), strict-title-v103 / strict-file-v110 (review round 31, fix pass 3:
// an extra's own kind word only, a subtitle waiver for an extra's file alone, a related title joined by `&` is one work),
// strict-title-v104 / strict-file-v111 / audit-target-v57 (review round 32, fix pass 1: own-season runs of an own episode-length extra,
// listing folders, crossed spellings keeping their season, TVDB film slots, respelled stated seasons, note phrases and title parts,
// doubled kind words, a main name's part), strict-title-v105 / strict-file-v112 (review round 32, fix pass 2: installments told apart
// by closing marks, a first season numbered on into its sequel OVA run, an extra's kind word with its extras, one-work listings),
// strict-title-v106 / strict-file-v113 (review round 32, fix pass 3: a single closing mark beside the native title only, later works'
// season names, a prequel's franchise subtitle with the own numeral, catalog-declared seasons, an extra's own kind words),
// strict-title-v107 / strict-file-v114 (a native title a related work shares names neither), strict-title-v108 / strict-file-v115
// (review round 33, fix pass 1: one listing reader, listed works after a complete title, technical tags joined, short-key seasons),
// strict-title-v109 / strict-file-v116 (review round 33, fix pass 2: a counted catalog season on a pack, a torrent name as its videos'
// folder, a counted parent's year), strict-title-v110 / strict-file-v117 (review round 33, fix pass 3: a short-form file, a season
// its own names call the part), strict-title-v111 / strict-file-v118 (the gate fixes: the parent's year again a doubt, a part season
// by full titles only), strict-title-v112 / strict-file-v119 (review round 34, fix pass 1: rules later readings cover deleted; see
// aliasOwnership.selftest.mjs), strict-title-v113 / strict-file-v120 (review round 34, fix pass 2: an episode title opening with a
// number is no run, a counted alias claims its own season only, `Specials N` and pinyin seasons, a film's bare chain slot, a
// numbered extra's lone phrase), strict-title-v114 / strict-file-v121 (a marked or tagged run end, an extra's own format word),
// strict-title-v115 (a bare count between a whole own name and the episode), strict-title-v116 / strict-file-v122 (review round 34,
// fix pass 3: the target's native title in brackets is its own name), strict-title-v117 / strict-file-v123 (review round 35, fix pass
// 2: a season span's episode, a native title whole, a spaced run's title text, a qualifier past every separator), strict-title-v118 /
// strict-file-v124 (review round 35, fix pass 3: a codec spelled with a digit is copy), strict-title-v119 / strict-file-v125 (review round
// 36, fix pass 1: a non-hex hash bracket, a bare shared name for a shorter target, season zero in every spelling, a year further off),
// strict-title-v124 / strict-file-v130 (review round 37, fix pass 1: season 1 is a TVDB season-1 work's own as the first of its chain
// or with TVDB's number of the key, never by an owner chain lacking it; a joined SxxEaaEbb is one multi-episode file; a Season Pack is
// a pack), strict-title-v125 / strict-file-v131 (review round 37, fix pass 2: native words after the episode are its title, a count
// on an own native title is a word past one; a sole video of a one-work torrent; a bracket spelling an own title; an episode title
// closes no name; a recap's word is a film's kind), strict-title-v126 / strict-file-v132 (review round 37, fix pass 3: a bracketed
// year an own title is spelled across; a title running on from an own name spelled across a year; a subtitle after a year; a package
// counting another installment over files naming no work), strict-title-v127 / strict-file-v133 (review round 37 finish: a subtitle
// after a translation or copy bracket, and a title running on across one; a decimal season states none), strict-title-v128 /
// strict-file-v134 (review round 38, fix pass 1: a subtitle after any run of own-name copy brackets or a season bracket, a title
// running on across such a run letter for letter too), strict-title-v129 / strict-file-v135 (review round 38, fix pass 2: a line read
// as the name its bracket holds when a subtitle closes it into an own title; two names on one line owned only by works answering to
// both; notes and frame rates after a dashed number; a bracket glued to the name ends it; a compact range keeps its span; a slot's
// every key carries the slot's TVDB number; a catalog name's second season settles a stated first; a prequel's name counted on by
// its own count), strict-title-v130 / strict-file-v136 (review round 38, fix pass 3: a part named as its prequel's season while no
// sequel had premiered; a title of plain words opens before its last word; a bracket's remake word or relation qualifier is the
// verifier's to read), strict-title-v131 / strict-file-v137 (review round 38 finish: a line is read as its bracket's name only when
// the head it drops states no installment, is no related work's title but a prequel's or parent's and names no sibling; the line as
// written keeps its conflicts and doubts), strict-title-v132 / strict-file-v138 (review round 39, fix pass 1: the head the bracket
// name stands in for leaves no word past an own or prequel title it spells; a related title closed by marks no own title carries
// names its work), strict-title-v133 / strict-file-v139 (review round 39, fix pass 2: the subtitle a head spells by its initials
// is a name of the work; a one-episode work is none a line stating a run names; an own full title only later installments run on
// past is no shared opening), strict-title-v134 / strict-file-v140 (review round 40, fix pass 1: a SeaDex id pin settles no extra's
// name a line states without its kind word; an extra's exact-hash row filed under its own base work is set aside when its only video
// names the extra), strict-file-v141 (review round 40, fix pass 2: so is one filing a pack, when the pack's one selected file names
// the extra and every pack gate stays), strict-file-v142 (review round 40, fix pass 3: one base-work rule for a TV sequel and an
// extra alike; a sequel's pack of several seasons filed under its prequel is set aside when its one selected file states the season
// the sequel's own titles spell, the broad-pack collection proof it replaces deleted), strict-file-v143 (the same pass: the season
// a sequel's own title carries, `Show 2 - 01`, is a season it spells; its own title beside its season stated names it),
// strict-file-v144 (review round 40, fix pass 4: only an own catalog title carries a season, never a generated `<head> Season N`; for
// a later cour TVDB numbers on within a season, a season it shares names the earlier work and only its own primary title numbers it;
// a sequel's file doubted only by its folder, head or a bonus number is read bound to its native identity; a sole-TV-prequel sequel of
// any season fact is named by its own title).
// Each accepting rule is paired with the negative
// it must keep refusing.
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/identityAudit.selftest.mjs
import assert from 'node:assert/strict'
import { benchmarkRelatedTitleSnapshot, snapshotMediaIds, statedEpisode, catalogOwnSeason, groupListing, ownSpelling, packNumberingOffsets, releaseTypeset, seasonalTargetIsExtra, verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest, BENCHMARK_VERIFIER_VERSION, BENCHMARK_FILE_VERIFIER_VERSION, BENCHMARK_TARGET_BUILDER_VERSION } from './benchmarkVerifier.js'
import { seasonalManifestDeliverySelection } from './deliveryPlan.js'
import { absoluteFromMappings, allowedSearchEpisodes, aniListKeyedMappings, chainReadsOtherKey, countsOn, episodeRowAirDate, episodeTitleKeys, mappedEpisodeFromMappings, ownEpisodeRenumbering, ownMappedEpisode, resolveAbsoluteEpisodeForTarget, resolveSeasonHint, sceneNumberingFromMappings, sumPrequelEpisodes, targetCalendarFacts, weeklyReleaseFacts, zeroPrologueKey } from './episodeMapping.js'
import { competingOwners, countedKeyNumber, releaseTitlePrefix, explicitTitleYears, openingKey, ownTitleSeasonOne, nameSeasonOneCountsOn, ownerOffAirAt, publishedWhileAiring, runEnd, sameYearOpening, sharedOpening, titleOpeningCuts, weeklyAiringDoubt, yearNamesOwnLine } from './aliasOwnership.js'
import { extraSeriesEpisode, releaseEpisodeSpan, releaseMatchesTargetTitles, seasonTokenFromReleaseTitle, spelledOutTitle, titlesLooselyMatch } from './titleNormalize.js'
import { broadcastOrderEpisode, episodesFromFileName } from '../../anime/episodeFromName.js'

assert.equal(BENCHMARK_VERIFIER_VERSION, 'strict-title-v134')
assert.equal(BENCHMARK_FILE_VERIFIER_VERSION, 'strict-file-v144')
assert.equal(BENCHMARK_TARGET_BUILDER_VERSION, 'audit-target-v57')

const hash = '0123456789abcdef0123456789abcdef01234567'
const tv = { anilistId: 1, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'], format: 'TV',
  seasonHint: 1, nextEpisode: 3, episodes: 12, latestAired: 12, year: 2011, relatedTitles: [] }
const listing = (title, target) => verifyBenchmarkCandidate({ title }, target)
const manifestProof = (title, target, manifest) => verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target, manifest,
  seasonalManifestDeliverySelection(target, title, manifest))

// The target's native title in brackets beside its Latin name is its own name, in any case; another native name is not.
{
  const ova = { ...tv, rawSearchTitles: ['Example Saga the Animation'], titles: ['Example Saga the Animation'], nativeTitles: ['例題物語 the Animation'],
    format: 'OVA', nextEpisode: 1, episodes: 2, latestAired: 2 }
  assert.equal(listing('Example Saga The Animation (例題物語 THE ANIMATION) - 01.avi', ova).verdict, 'verified')
  assert.notEqual(listing('Example Saga The Animation (別作品 THE MOVIE) - 01.avi', ova).verdict, 'verified')
}

// A bracketed CRC32 is a checksum, never an `E6` episode label.
{
  const line = '[Grp] Example Saga - 03 [E6EB9AA8].mkv'
  assert.equal(listing(line, tv).verdict, 'verified')
  assert.ok(listing(line, { ...tv, nextEpisode: 6 }).conflicts.includes('wrong_episode'))
  assert.ok(listing('[Grp] Example Saga E06 [1080p].mkv', tv).conflicts.includes('wrong_episode'), 'a real E06 label still counts')
  // So is any other eight-character hash (`[E2PDGTEG]`): the line states its dashed episode 4, never `E2`.
  const hashed = '[Grp] Example Saga - 04 (1080p) [ESP - ENG] [E2PDGTEG].mkv'
  assert.equal(listing(hashed, { ...tv, nextEpisode: 2 }).statedEpisode, 4)
  assert.ok(listing(hashed, { ...tv, nextEpisode: 2 }).conflicts.includes('wrong_episode'))
  assert.equal(listing(hashed, { ...tv, nextEpisode: 4 }).verdict, 'verified')
}

// A bare title a longer work also owns names that work for a shorter target (the film), unless it is the target's own primary
// name: `Example Saga (BD 1080p)` is the 70-episode series' pack, not its film; the film's own name still verifies.
{
  const film = { anilistId: 2, title: 'Example Saga Movie', english: 'Example Saga: The Movie', rawSearchTitles: ['Example Saga Movie', 'Example Saga'],
    titles: ['Example Saga Movie', 'Example Saga'], format: 'MOVIE', seasonHint: null, nextEpisode: 1, episodes: 1, latestAired: 1, year: 1999,
    relatedTitles: [], aliasOwners: [{ key: 'examplesaga|1|1', id: 1, episodes: 70, year: 1998, format: 'TV', spellings: ['0'] }] }
  assert.equal(listing('[Grp] Example Saga (BD 1080p) (Dual-Audio)', film).verdict, 'ambiguous')
  assert.ok(listing('[Grp] Example Saga (BD 1080p) (Dual-Audio)', film).uncertainties.includes('unproven_alias_ownership'))
  assert.equal(listing('[Grp] Example Saga Movie [BD 1080p].mkv', film).verdict, 'verified')
  assert.equal(listing('[Grp] Example Saga [BD 1080p].mkv', { ...film, title: 'Example Saga' }).verdict, 'verified', 'its own primary name')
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
  assert.equal(manifestProof(file, tv, { infoHash: hash, name: '[Grp] Weekly Batch', files: [{ path: `[Grp] Weekly Batch/${file}`, length: 7e8 }] }).verdict,
    'verified', 'a package name no work answers to is not a veto')
  // Round 15: one running on from the head the file names with words the target lacks names another work of the franchise.
  assert.ok(manifestProof(file, tv, { infoHash: hash, name: folder, files: [{ path: `${folder}/${file}`, length: 7e8 }] })
    .uncertainties.includes('manifest_unproven_work_context_identity'), 'a package named as another work of the franchise')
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
  const ova = { anilistId: 5, rawSearchTitles: ['Example Saga: Lost Chapter', 'Example Saga OVA'], titles: ['Example Saga: Lost Chapter', 'Example Saga OVA'], format: 'OVA',
    nextEpisode: 1, episodes: 1, latestAired: 1, extrasParentSeasonHint: 1,
    relatedTitles: [{ id: 6, relationType: 'PARENT', format: 'TV', titles: ['Example Saga'] }] }
  const title = '[Grp]Example.Saga.Lost.Chapter.OVA(BD.1080p.FLAC)'
  const manifest = (names, name = title) => ({ infoHash: hash, name, files: names.map((file) => ({ path: `${name}/${file}`, length: 7e8 })) })
  const one = manifest([`${title}[A583D950].mkv`])
  const selection = seasonalManifestDeliverySelection(ova, title, one)
  assert.deepEqual(selection.selectedFileIndexes, [0])
  assert.equal(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, ova, one, selection).verdict, 'verified')
  // The parent's name and a format word is every OVA of the franchise's name (round 6: `Hakuouki
  // OVA` of 2011 and of 2021); only the OVA's own name proves it.
  const generic = '[Grp]Example.Saga.OVA(BD.1080p.FLAC)'
  const genericOne = manifest([`${generic}[A583D950].mkv`], generic)
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: generic, infoHash: hash }, ova, genericOne,
    seasonalManifestDeliverySelection(ova, generic, genericOne)).verdict, 'verified')
  // Of several videos, the one whose own name proves the extra (round 31: no number names it), never one of two such, nor one beside
  // a video naming no work of the franchise.
  assert.deepEqual(seasonalManifestDeliverySelection(ova, title, manifest([`${title}[A583D950].mkv`, 'NCOP.mkv'])).selectedFileIndexes, [])
  assert.deepEqual(seasonalManifestDeliverySelection(ova, title, manifest([`${title}[A583D950].mkv`, '[Grp] Example Saga OVA - Making.mkv'])).selectedFileIndexes, [0])
  assert.deepEqual(seasonalManifestDeliverySelection(ova, title, manifest([`${title}[A583D950].mkv`, `${title}[B583D950].mkv`])).selectedFileIndexes, [])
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
  // Owner spec E4: with no serial prequel the entry is AniList's first installment, so season 1 whatever its sequel is called; TVDB's
  // split (season 2 for episode 71) stays the target's `mappedSeason`, an accepted alternate. Until 7fa8ddbd these read TVDB's 2.
  assert.equal(resolveSeasonHint(media({ title: { romaji: 'Example Saga Zero' }, synonyms: [] }), mappings, 71), 1,
    'an unnumbered sequel: AniList\'s first installment')
  assert.equal(resolveSeasonHint(media({ title: { romaji: 'Example Saga Season 3' }, synonyms: [] }), mappings, 71), 1,
    'a sequel numbered above the hint: AniList\'s first installment')
  assert.equal(resolveSeasonHint(media({ title: { romaji: 'Other Story Season 2' }, synonyms: [] }), mappings, 71), 1,
    'another name: AniList\'s first installment')
  // With a serial prequel AniList's chain names no season, and TVDB's split stands as before.
  const followed = media({ title: { romaji: 'Example Saga Zero' }, synonyms: [] })
  followed.relations.edges.push({ relationType: 'PREQUEL', node: { id: 9, type: 'ANIME', format: 'TV', title: { romaji: 'Example Saga Origins' } } })
  assert.equal(resolveSeasonHint(followed, mappings, 71), 2, 'a serial prequel: TVDB\'s split stands')
}

// ---- review round 6 (strict-title-v29 / strict-file-v36 / audit-target-v21) ----------------------
// A first part has no earlier part to number on from: TVDB's specials-inclusive absolute past its
// own count is no number of it (`Ai Tenchi Muyo! - 51-55` for episodes 41-45).
{
  const tvMedia = (episodes, edges = []) => ({ format: 'TV_SHORT', episodes, relations: { edges } })
  assert.equal(ownEpisodeRenumbering(52, 42, tvMedia(50)), null)
  assert.equal(ownEpisodeRenumbering(52, 42, tvMedia(50, [{ relationType: 'OTHER', node: { format: 'TV' } }])), null)
}

// The calendar: a torrent published clearly before the target premiered, or before the target
// episode aired, is another work or another episode. One day's margin; unknown dates decide nothing.
{
  const dated = { ...tv, nextEpisode: 7, startAirDate: '2018-01-12T15:00:00.000Z', episodeAirDate: '2018-03-02T15:00:00.000Z' }
  const line = '[HorribleSubs] Example Saga - 07 [720p].mkv'
  const at = (pubDate) => verifyBenchmarkCandidate({ title: line, pubDate }, dated)
  assert.ok(at('2018-02-17T17:00:00.000Z').conflicts.includes('released_before_episode_aired'), 'the intermission release, two weeks early')
  assert.equal(at('2018-02-17T17:00:00.000Z').verdict, 'contradicted')
  assert.equal(at('2018-03-02T03:00:00.000Z').verdict, 'verified', 'half a day early is an early simulcast')
  assert.equal(at('2018-03-03T17:00:00.000Z').verdict, 'verified')
  assert.equal(at(undefined).verdict, 'verified', 'no date, no verdict from the calendar')
  assert.equal(verifyBenchmarkCandidate({ title: line, date: new Date('2018-02-17T17:00:00Z') }, dated).verdict, 'contradicted', 'the row date when it has no pubDate')
  assert.ok(at('2011-04-02T10:00:00.000Z').conflicts.includes('released_before_target_aired'), 'an older homonym release')
  assert.equal(listing(line, { ...dated, episodeAirDate: undefined, startAirDate: undefined }).verdict, 'verified')
  // AniList's broadcast instant outranks the ani.zip date, which can trail it by days.
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2018-02-27T17:00:00.000Z' }, { ...dated, airedAt: Date.parse('2018-02-27T15:00:00.000Z') }).verdict, 'verified')
  assert.equal(at('2018-02-27T17:00:00.000Z').verdict, 'contradicted')
  // Every reading of the torrent carries its date: the manifest's files too.
  const manifest = { infoHash: hash, name: line, files: [{ path: line, length: 400e6 }] }
  const proof = verifyBenchmarkTorrentManifest({ title: line, infoHash: hash, pubDate: '2018-02-17T17:00:00.000Z' }, dated, manifest,
    seasonalManifestDeliverySelection(dated, line, manifest))
  assert.equal(proof.verdict, 'contradicted')
  assert.ok(proof.conflicts.includes('candidate_released_before_episode_aired'))
}

// TVDB numbering behind AniList's (an `Episode 0` AniList counts): key 12 is `S01E11`, and TVDB's
// `- 12` is AniList's episode 13. A bare `- 12` is unproven unless it was published before episode
// 13 aired; so is `S01E12` (stream rips number by AniList in TVDB's syntax), which names episode 13
// only once that one had aired by the publication date (round 7).
{
  const offset = { ...tv, nextEpisode: 12, episodes: 13, latestAired: 13,
    sceneNumbering: { season: 1, episode: 11, sameNumberKey: 13, sameNumberSeason: 1, sameNumberAirDate: '2016-09-24T15:00:00.000Z', shift: 'special' } }
  const sxe = 'Example.Saga.S01E12.1080p.WEB-DL.AAC2.0.H.264-GRP.mkv'
  assert.ok(listing(sxe, offset).uncertainties.includes('unproven_scene_numbering'), 'no date: unproven, not another episode')
  assert.equal(listing(sxe, offset).verdict, 'ambiguous')
  assert.ok(verifyBenchmarkCandidate({ title: sxe, pubDate: '2016-09-25T17:00:00.000Z' }, offset).conflicts.includes('wrong_episode'), 'episode 13 had aired')
  assert.equal(verifyBenchmarkCandidate({ title: sxe, pubDate: '2016-09-18T17:00:00.000Z' }, offset).verdict, 'verified', 'a stream rip before episode 13 aired')
  assert.equal(listing('Example.Saga.S01E11.1080p.WEB-DL.AAC2.0.H.264-GRP.mkv', offset).verdict, 'verified', 'TVDB own number for it')
  assert.ok(listing('[Grp] Example Saga - 12 [720p].mkv', offset).uncertainties.includes('unproven_scene_numbering'))
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 12 [720p].mkv', pubDate: '2016-09-18T17:00:00.000Z' }, offset).verdict, 'verified',
    'published a week before episode 13 aired: AniList 12')
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 12 [720p].mkv', pubDate: '2016-09-25T17:00:00.000Z' }, offset).verdict, 'ambiguous')
  const last = { ...offset, nextEpisode: 13, sceneNumbering: { season: 1, episode: 12, sameNumberKey: null, sameNumberAirDate: null, shift: 'special' } }
  assert.equal(listing('[Grp] Example Saga - 13 [720p].mkv', last).verdict, 'verified', 'no later episode TVDB could call 13')
  assert.equal(listing('Example.Saga.S01E12.1080p.WEB-DL.AAC2.0.H.264-GRP.mkv', last).verdict, 'verified')
  // A special AniList counts shifts TVDB's numbering; two keys TVDB merges into one episode shift
  // it as well, but a stream may split them as AniList does: neither numbering proves the episode.
  const rows = (list) => ({ episodes: Object.fromEntries(list.map(([season, episode], i) => [String(i + 1), { seasonNumber: season, episodeNumber: episode }])) })
  assert.deepEqual(sceneNumberingFromMappings(rows([[0, 1], [1, 1], [1, 2], [1, 3]]), 3), { season: 1, episode: 2, sameNumberKey: 4, sameNumberSeason: 1, sameNumberAirDate: null, shift: 'special' })
  // Round 9: only TVDB numbering broadcast slots (most keys merged) shifts the numbers; a lone
  // double premiere TVDB lumps together (`Tensei Shitara Ken Deshita`) does not.
  assert.equal(sceneNumberingFromMappings(rows([[1, 1], [1, 1], [1, 2], [1, 3]]), 3), null, 'a lone merged pair')
  assert.equal(sceneNumberingFromMappings(rows([[1, 1], [1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7]]), 5), null, 'a double premiere')
  assert.deepEqual(sceneNumberingFromMappings(rows([[1, 1], [1, 1], [1, 2], [1, 2], [1, 3], [1, 3]]), 3), { season: 1, episode: 2, sameNumberKey: 5, sameNumberSeason: 1, sameNumberAirDate: null, shift: 'merge' },
    'half-episode pairs: TVDB\'s 3 is AniList\'s 5')
  // Round 14: TVDB numbers that run backwards within a season (`Gin no Guardian 2` 1, 2, 2, 4, 3), or keys sharing a
  // number later keys jump past (1, 1, 1, 4), are no numbering at all; weekly slots 1-N each bundling three or more
  // daily shorts (`Onipan!`, listed out of order) are the numbering releases use.
  const week = [1, 2, 3, 1, 1, 2, 2, 3, 3, 1, 2, 3, 1, 2, 3].map((n) => [1, n])
  assert.deepEqual(sceneNumberingFromMappings(rows(week), 2), { season: 1, episode: 2, sameNumberKey: 6, sameNumberSeason: 1, sameNumberAirDate: null, shift: 'merge' })
  assert.equal(sceneNumberingFromMappings(rows([[1, 1], [1, 2], [1, 3], [1, 1], [1, 1], [1, 6], [1, 7], [1, 8], [1, 2], [1, 2]]), 2), null)
  assert.equal(sceneNumberingFromMappings(rows([[1, 1], [1, 2], [1, 2], [1, 4], [1, 3], [1, 6], [1, 4]]), 2), null)
  assert.equal(sceneNumberingFromMappings(rows([[1, 1], [1, 1], [1, 1], [1, 4], [1, 5]]), 2), null)
  assert.equal(sceneNumberingFromMappings(rows([[1, 1], [1, 2], [2, 1], [2, 2]]), 3), null, 'a TVDB season split')
  assert.equal(sceneNumberingFromMappings(rows([[1, 1], [1, 2], [1, 3], [1, 3]]), 3), null, 'a merge after the episode does not shift it')
  // AniList counting one past the mapping (an `Episode 0` among its regular episodes).
  assert.deepEqual(sceneNumberingFromMappings(rows([[2, 1], [2, 2], [2, 3]]), 4), { season: 2, episode: 4, sameNumberKey: null, sameNumberSeason: null, sameNumberAirDate: null, shift: 'beyond' })
  assert.equal(sceneNumberingFromMappings(rows([[2, 1], [2, 2], [2, 3]]), 5), null, 'two past is no count of AniList\'s own')
  const beyond = { ...tv, nextEpisode: 13, episodes: 13, latestAired: 13, seasonHint: 2,
    sceneNumbering: { season: 2, episode: 13, sameNumberKey: null, sameNumberSeason: null, sameNumberAirDate: null, shift: 'beyond' } }
  assert.equal(listing('[Grp] Example Saga S2 - 13 (1080p).mkv', beyond).verdict, 'verified', 'no sequel: the number is the target\'s')
  const beyondSequel = { ...beyond, relatedTitles: [{ id: 9, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga Part 2'] }] }
  assert.ok(listing('[Grp] Example Saga S2 - 13 (1080p).mkv', beyondSequel).uncertainties.includes('unproven_scene_numbering'),
    'the sequel\'s first under TVDB\'s season-continuous count')
  // The same on a last key TVDB numbers one behind (a prologue it files as a special), once the
  // sequel premiered: `Fate/stay night: Unlimited Blade Works - 13`.
  const prologueLast = { ...tv, nextEpisode: 13, episodes: 13, latestAired: 13,
    sceneNumbering: { season: 1, episode: 12, sameNumberKey: null, sameNumberSeason: null, sameNumberAirDate: null, shift: 'special' },
    relatedTitles: [{ id: 9, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2015, titles: ['Example Saga 2nd Season'] }] }
  assert.ok(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 13 [720p].mkv', pubDate: '2015-04-05T12:00:00Z' }, prologueLast).uncertainties.includes('unproven_scene_numbering'))
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 13 [720p].mkv', pubDate: '2014-12-28T12:00:00Z' }, prologueLast).verdict, 'verified', 'before the sequel\'s year')
  const merged = { ...offset, nextEpisode: 5, episodes: 12, latestAired: 12,
    sceneNumbering: { season: 1, episode: 4, sameNumberKey: 6, sameNumberAirDate: '2021-10-29T15:00:00.000Z', shift: 'merge' } }
  assert.ok(listing('Example.Saga.S01E05.1080p.WEB-DL.AAC2.0.H.264-GRP.mkv', merged).uncertainties.includes('unproven_scene_numbering'))
  assert.ok(listing('[Grp] Example Saga - 05 [720p].mkv', merged).uncertainties.includes('unproven_scene_numbering'))
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 05 [720p].mkv', pubDate: '2021-10-23T17:00:00.000Z' }, merged).verdict, 'verified',
    'published before episode 6 aired: AniList 5')
  assert.notEqual(listing('Example.Saga.S01E04.1080p.WEB-DL.AAC2.0.H.264-GRP.mkv', merged).verdict, 'verified', 'TVDB\'s 4 may be the stream\'s 4')
}

// An END mark short of AniList's count: the group's numbering is not AniList's.
{
  assert.ok(listing('[Golumpa] Example Saga - 11 END [English Dub] [1080p].mkv', { ...tv, nextEpisode: 11 }).uncertainties.includes('unproven_final_episode_number'))
  assert.equal(listing('[Golumpa] Example Saga - 12 END [1080p].mkv', { ...tv, nextEpisode: 12 }).verdict, 'verified')
}

// A closing mark before the stated number is the name's (`Show+ 02`), and a series' own format
// word on the line may name a sibling of that format the franchise has (`Show - 02 - ONA`).
{
  const amagami = { ...tv, rawSearchTitles: ['Amagami SS'], titles: ['Amagami SS'], title: 'Amagami SS', nextEpisode: 2, episodes: 25,
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 13, titles: ['Amagami SS+ plus'] }] }
  assert.ok(listing('[Chihiro]_Amagami_SS+_02_[1280x720_H.264_AAC][B99C99D8].mkv', amagami).uncertainties.includes('unproven_title_qualifier'))
  assert.equal(listing('[Chihiro]_Amagami_SS_02_[1280x720_H.264_AAC][B99C99D8].mkv', amagami).verdict, 'verified')
  const shop = { ...tv, format: 'ONA', rawSearchTitles: ['Otona no Bouguya-san'], titles: ['Otona no Bouguya-san'], title: 'Otona no Bouguya-san',
    nextEpisode: 2, relatedTitles: [{ id: 3, relationType: 'OTHER', format: 'ONA', episodes: 3, titles: ['Otona no Bouguya-san (Rimen)'] }] }
  assert.ok(listing('[DeadFish] Otona no Bouguya-san - 02 - ONA [720p][AAC].mp4', shop).uncertainties.includes('unproven_format_sibling'))
  assert.equal(listing('[DeadFish] Otona no Bouguya-san - 02 [720p][AAC].mp4', shop).verdict, 'verified')
}

// A Greek letter keys by its name: the TV series `Saiki Kusuo no Ψ-nan` owns `Psi Nan` too.
{
  const ona = { anilistId: 19469, format: 'ONA', episodes: 1, nextEpisode: 1, latestAired: 1, year: 2013,
    rawSearchTitles: ['Saiki Kusuo no Ψ-nan (ONA)', 'Saiki Kusuo no Psi Nan'], titles: ['Saiki Kusuo no Psi Nan'], title: 'Saiki Kusuo no Ψ-nan (ONA)',
    relatedTitles: [{ id: 21804, relationType: 'ALTERNATIVE', format: 'TV_SHORT', episodes: 120, year: 2016, titles: ['Saiki Kusuo no Ψ-nan', 'The Disastrous Life of Saiki K.'] }] }
  assert.ok(listing('[HorribleSubs] Saiki Kusuo no Psi Nan - 01 [720p].mkv', ona).uncertainties.includes('unproven_alias_ownership'))
}

// A film named by its franchise head on a numberless line (`Show The Movie`) is any film of the
// name; a one-episode extra named `Show 10` answers to the series' episode 10 as well.
{
  const film = { anilistId: 6951, format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, year: 2010,
    title: 'Yu☆Gi☆Oh!: Chou Yuugou! Toki wo Koeta Kizuna', english: 'Yu-Gi-Oh! 3D: Bonds Beyond Time',
    rawSearchTitles: ['Yu☆Gi☆Oh!: Chou Yuugou! Toki wo Koeta Kizuna', 'Yu-Gi-Oh! 3D: Bonds Beyond Time', 'Yugioh'], titles: ['Yugioh'],
    relatedTitles: [{ id: 3972, relationType: 'PARENT', format: 'TV', episodes: 154, titles: ['Yu☆Gi☆Oh! 5Ds'] }] }
  // r12: the film's own synonym (`Yugioh`) sharing no word with its titles is the franchise's (`unproven_unqualified_head`).
  assert.ok(listing('[Grp] Yu-Gi-Oh! The Movie [BD 1080p].mkv', film).uncertainties.some((token) => ['unproven_extra_identity', 'unproven_unqualified_head'].includes(token)))
  const own = { ...film, anilistId: 2006, title: 'Yu☆Gi☆Oh! (Movie)', english: undefined, rawSearchTitles: ['Yu☆Gi☆Oh! (Movie)', 'Yugioh'], relatedTitles: [] }
  assert.equal(listing('[Grp] Yu-Gi-Oh! The Movie [BD 1080p].mkv', own).verdict, 'verified', 'the film titled by the name itself')
  // A catalog synonym `Yu-Gi-Oh!: The Movie` of a film whose own title runs on from that name
  // (`... The Movie: Pyramid of Light`) and which answers to the bare `Yu-Gi-Oh!` is every film's.
  const pyramid = { ...film, anilistId: 1894, title: 'Yu☆Gi☆Oh!: Hikari no Pyramid', english: 'Yu-Gi-Oh! The Movie: Pyramid of Light',
    rawSearchTitles: ['Yu☆Gi☆Oh!: Hikari no Pyramid', 'Yu-Gi-Oh! The Movie: Pyramid of Light', 'Yugioh', 'Yu-Gi-Oh!', 'Yu-Gi-Oh!: The Movie'],
    titles: ['Yu-Gi-Oh!: The Movie'], relatedTitles: [{ id: 481, relationType: 'PARENT', format: 'TV', episodes: 224, titles: ['Yu☆Gi☆Oh! Duel Monsters'] }] }
  assert.notEqual(listing('[Grp] Yu-Gi-Oh! The Movie [BD 1080p].mkv', pyramid).verdict, 'verified')
  assert.equal(listing('[Grp] Yu-Gi-Oh! The Movie - Pyramid of Light [BD 1080p].mkv', pyramid).verdict, 'verified', 'its own subtitle')
  const ova = { anilistId: 102090, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, year: 2019, title: 'Yuru Yuri,',
    rawSearchTitles: ['Yuru Yuri,', 'YuruYuri 10', 'Yuru Yuri Ten'], titles: ['Yuru Yuri,'],
    relatedTitles: [{ id: 21088, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Yuru Yuri San☆Hai!', 'YuruYuri Season 3'] }] }
  assert.notEqual(listing('[Coalgirls]_Yuru_Yuri_10_(1280x720_H.264_AAC)_[AABAB096].mkv', ova).verdict, 'verified')
}

// The earliest known air date decides: AniDB's stream date before TVDB's TV date (`Nozomanu Fushi
// no Boukensha`: 2024-01-05 vs 2024-01-08), AniList's broadcast or ani.zip's, whichever is first.
{
  assert.equal(episodeRowAirDate({ airDate: '2024-01-08', airDateUtc: '2024-01-08T00:30:00Z', airdate: '2024-01-05' }), '2024-01-04T15:00:00.000Z')
  assert.equal(episodeRowAirDate({ airDate: '2018-03-03', airDateUtc: '2018-03-02T16:45:00Z' }), '2018-03-02T15:00:00.000Z')
  assert.equal(episodeRowAirDate({}), null)
  const dated = { ...tv, nextEpisode: 1, episodeAirDate: '2024-01-04T15:00:00.000Z' }
  const line = '[ASW] Example Saga - 01 [1080p HEVC x265 10Bit][AAC]'
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2024-01-05T15:47:18.000Z' }, dated).verdict, 'verified')
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2024-01-05T15:47:18.000Z' }, { ...dated, airedAt: Date.parse('2024-01-08T00:30:00Z') }).verdict, 'verified',
    'a later AniList broadcast does not undo the earlier stream')
}

// An extra named only by its franchise's name and a format word (`Hakuouki OVA` beside the series
// `Hakuouki`, `Ah! My Goddess (OVA)` beside `Ah! My Goddess! (TV)`) is every such extra of the name.
{
  const hakuouki = { anilistId: 11663, format: 'OVA', episodes: 2, nextEpisode: 1, latestAired: 2, year: 2011, title: 'Hakuouki OVA',
    rawSearchTitles: ['Hakuouki OVA', 'Hakuoki OVA', 'Hakuouki Shinsengumi Kitan OVA'], titles: ['Hakuouki OVA'],
    relatedTitles: [{ id: 6895, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Hakuouki', 'Hakuoki', 'Hakuouki Shinsengumi Kitan'] }] }
  assert.ok(listing('[SubsPlease] Hakuouki OVA - 01 (720p) [61E269D4].mkv', hakuouki).uncertainties.includes('unproven_extra_identity'))
  const goddess = { anilistId: 49, format: 'OVA', episodes: 5, nextEpisode: 3, latestAired: 5, year: 1993, title: 'Aa! Megami-sama!',
    rawSearchTitles: ['Aa! Megami-sama!', 'Oh! My Goddess', 'Ah! My Goddess (OVA)'], titles: ['Aa! Megami-sama!'],
    relatedTitles: [{ id: 50, relationType: 'ALTERNATIVE', format: 'TV', episodes: 24, titles: ['Aa! Megami-sama! (TV)', 'Oh! My Goddess (TV)', 'Ah! My Goddess! (TV)'] }] }
  assert.notEqual(listing('[Hatsuyuki]_Ah!_My_Goddess!_OAD_-_3_[848x480][8259D4FD].avi', goddess).verdict, 'verified')
  // A count closing the name is a name of its own.
  assert.equal(listing('[Grp] Hakuouki OVA 2 - 01 [720p].mkv', { ...hakuouki, rawSearchTitles: ['Hakuouki OVA 2'], titles: ['Hakuouki OVA 2'], title: 'Hakuouki OVA 2' }).verdict, 'verified')
}

// ---- review round 7 (strict-title-v30 / strict-file-v37 / audit-target-v22) ----------------------
// Every key gets the `same number` reading: a prologue TVDB files as a special (`Tales of Zestiria
// the X` key 1 = S00E02, TVDB's S01E01 = key 2) and the second half of a merged pair (`NEET
// Kunoichi` keys 1-2 = S01E01, keys 3-4 = S01E02).
{
  const rows = (list) => ({ episodes: Object.fromEntries(list.map(([season, episode, airDate], i) => [String(i + 1), { seasonNumber: season, episodeNumber: episode, airDate }])) })
  const zestiria = rows([[0, 2, '2016-07-03'], [1, 1, '2016-07-10'], [1, 2, '2016-07-17']])
  assert.deepEqual(sceneNumberingFromMappings(zestiria, 1), { season: 0, episode: 2, sameNumberKey: 2, sameNumberSeason: 1, sameNumberAirDate: '2016-07-09T15:00:00.000Z', shift: 'special' })
  assert.equal(sceneNumberingFromMappings(rows([[0, 18], [4, 1], [4, 2]]), 1)?.sameNumberSeason, 4, 'TVDB resumes in its own season')
  assert.equal(sceneNumberingFromMappings(rows([[0, 1], [0, 2], [0, 3]]), 2), null, 'specials only')
  assert.equal(sceneNumberingFromMappings(rows([[0, 1], [2, 1], [2, 2]]), 1)?.sameNumberKey, 2, 'S00E01 beside S02E01 (`Seitokai no Ichizon Lv.2`)')
  assert.equal(sceneNumberingFromMappings(rows([[0, 5], [0, 6]]), 1), null, 'no regular key carries its number')
  const neet = rows([[1, 1, '2025-01-05'], [1, 1, '2025-01-05'], [1, 2, '2025-01-12'], [1, 2, '2025-01-12'], [1, 3, '2025-01-19']])
  assert.deepEqual(sceneNumberingFromMappings(neet, 2), { season: 1, episode: 1, sameNumberKey: 3, sameNumberSeason: 1, sameNumberAirDate: '2025-01-11T15:00:00.000Z', shift: 'merge' })
  assert.equal(sceneNumberingFromMappings(neet, 1), null, 'TVDB numbers the first half as AniList does')
  const prologue = { ...tv, nextEpisode: 1, episodes: 13, latestAired: 13, sceneNumbering: sceneNumberingFromMappings(zestiria, 1) }
  const line = '[Commie] Example Saga - 01 [16AE06F9].mkv'
  assert.ok(listing(line, prologue).uncertainties.includes('unproven_scene_numbering'))
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2016-07-10T16:00:00.000Z' }, prologue).verdict, 'ambiguous', 'TVDB 01, out after key 2 aired')
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2016-07-04T16:00:00.000Z' }, prologue).verdict, 'verified', 'out before key 2 aired')
  assert.ok(verifyBenchmarkCandidate({ title: 'Example.Saga.S01E01.1080p.WEB.H264-GRP.mkv', pubDate: '2016-07-11T16:00:00.000Z' }, prologue).conflicts.includes('wrong_episode'),
    'TVDB own S01E01 once key 2 had aired')
  const half = { ...tv, nextEpisode: 2, episodes: 24, latestAired: 24, sceneNumbering: sceneNumberingFromMappings(neet, 2) }
  assert.equal(verifyBenchmarkCandidate({ title: '[SubsPlease] Example Saga - 02 (1080p) [60451D13].mkv', pubDate: '2025-01-12T16:00:00.000Z' }, half).verdict, 'ambiguous')
  assert.equal(verifyBenchmarkCandidate({ title: '[SubsPlease] Example Saga - 02 (1080p) [60451D13].mkv', pubDate: '2025-01-05T16:00:00.000Z' }, half).verdict, 'verified')
  assert.notEqual(verifyBenchmarkCandidate({ title: 'Example.Saga.S01E02.1080p.WEB.H264-GRP.mkv', pubDate: '2025-01-12T16:00:00.000Z' }, half).verdict, 'verified', 'merge: no syntax proves it')
  // A run stated with its season is read in that season (round 36 finish: SubsPlus+ `S01E01-E02` at NEET Kunoichi 174654:3): the
  // key's merged slot alone inside it proves neither reading; the key inside it does; an absolute count is no number of the season.
  const pairs = (nextEpisode, mappedEpisode) => ({ ...tv, nextEpisode, episodes: 24, latestAired: 24, mappedSeason: 1, mappedEpisode,
    sceneNumbering: sceneNumberingFromMappings(neet, nextEpisode) })
  const first = '[Grp] Example Saga - S01E01-E02 (WEB 1080p AVC AAC)'
  assert.equal(listing(first, pairs(1, 1)).verdict, 'verified')
  assert.ok(listing(first, pairs(3, 2)).uncertainties.includes('unproven_scene_numbering'), 'the slot of key 3 alone')
  assert.equal(listing('[Grp] Example Saga - S01E03-E04 (WEB 1080p AVC AAC)', pairs(3, 2)).verdict, 'verified')
  const second = { ...tv, seasonHint: 2, nextEpisode: 1, episodes: 12, latestAired: 12, mappedSeason: 2, mappedEpisode: 1, absoluteEpisode: 14 }
  assert.ok(listing('[Grp] Example Saga S02E13-E24 (WEB 1080p)', second).conflicts.includes('wrong_episode_span'), 'absolute 14 of key 1')
  assert.ok(!listing('[Grp] Example Saga Season 2 (14-25) [1080p]', second).conflicts.includes('wrong_episode_span'), 'a season word beside an absolute run')
}

// An episode streamed before the premiere AniList records is out when it aired: the entry's
// startDate refuses only what came before both.
{
  const advance = { ...tv, nextEpisode: 1, startAirDate: '2024-07-05T15:00:00.000Z', episodeAirDate: '2024-06-28T15:00:00.000Z' }
  const line = '[Grp] Example Saga - 01 [1080p].mkv'
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2024-06-29T12:00:00.000Z' }, advance).verdict, 'verified')
  assert.ok(verifyBenchmarkCandidate({ title: line, pubDate: '2024-06-01T12:00:00.000Z' }, advance).conflicts.includes('released_before_target_aired'))
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2024-06-29T12:00:00.000Z' }, { ...advance, episodeAirDate: undefined, airedAt: Date.parse('2024-06-28T15:00:00Z') }).verdict, 'verified',
    'the AniList broadcast instant counts too')
}

// A number stated in the days right after the following episode came out, a month or more after
// the target (OVAs): the group's numbering may be one behind (`Kiss x Sis OVA - 06` two days after
// AniDB's seventh OVA). Weekly episodes are never in question.
{
  const ova = { ...tv, format: 'OVA', nextEpisode: 6, episodes: 12, latestAired: 12, episodeAirDate: '2011-06-21T15:00:00.000Z', followingAirDate: '2011-11-29T15:00:00.000Z' }
  const line = '[Grp] Example Saga OVA - 06 [DVD 848x480 x264 AAC][B64CFD74].mkv'
  const at = (pubDate, target = ova) => verifyBenchmarkCandidate({ title: line, pubDate }, target)
  assert.ok(at('2011-12-02T11:16:00.000Z').uncertainties.includes('unproven_release_window'))
  assert.equal(at('2011-07-02T11:16:00.000Z').verdict, 'verified', 'out before the next OVA')
  assert.equal(at('2013-01-02T11:16:00.000Z').verdict, 'verified', 'a later backlog release')
  assert.equal(at(undefined).verdict, 'verified')
  const weekly = { ...ova, followingAirDate: '2011-06-28T15:00:00.000Z' }
  assert.equal(at('2011-06-30T11:16:00.000Z', weekly).verdict, 'verified', 'a late release of a weekly extra')
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 06 [720p].mkv', pubDate: '2011-12-02T11:16:00.000Z' }, { ...ova, format: 'TV' }).verdict, 'verified', 'a delayed series episode')
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga OVA - 01 [DVD].mkv', pubDate: '2011-12-02T11:16:00.000Z' }, { ...ova, nextEpisode: 1 }).verdict, 'verified',
    'a first episode premiered ahead of the rest')
}

// ---- review round 8 (strict-title-v31 / strict-file-v38 / audit-target-v23) ----------------------
// A count closing the line's name that the matched name lacks is a claimed installment, any count
// (`Yami Shibai 13 - 01`, `Haikyuu!! 4 - 05` for the first season): never silently dropped.
{
  const first = { ...tv, nextEpisode: 1, relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga 2'] }] }
  for (const name of ['[SubsPlease] Example Saga 13 - 01 (1080p) [EB19FA69].mkv', '[Grp] Example Saga 4 - 01 [1080p].mkv', '[Grp] Example Saga 2 - 01 [1080p].mkv', '[Grp] Example Saga III - 01 [1080p].mkv']) {
    assert.notEqual(listing(name, first).verdict, 'verified', name)
  }
  assert.ok(listing('[Grp] Example Saga 13 - 01 [1080p].mkv', first).uncertainties.includes('unproven_numeral_name'))
  assert.equal(listing('[Grp] Example Saga - 01 [1080p].mkv', first).verdict, 'verified')
  const thirteenth = { ...tv, nextEpisode: 1, seasonHint: 13, rawSearchTitles: ['Example Saga 13'], titles: ['Example Saga 13'],
    relatedTitles: [{ id: 3, relationType: 'PREQUEL', format: 'TV', episodes: 13, titles: ['Example Saga 12'] }] }
  assert.equal(listing('[Grp] Example Saga 13 - 01 [1080p].mkv', thirteenth).verdict, 'verified', 'its own numbered name')
}

// `Show S2 - 27` for a long series TVDB splits, beside a remake of the name: the remake's own second
// season answers to it too. The line's own year settles it.
{
  const original = { ...tv, year: 1983, seasonHint: 2, nextEpisode: 27, episodes: 128, latestAired: 128, absoluteEpisode: 27,
    relatedTitles: [{ id: 5, relationType: 'ALTERNATIVE', format: 'TV', episodes: 52, year: 2018, titles: ['Example Saga (2018)'] }] }
  const line = '[SubsPlease] Example Saga S2 - 27 (1080p) [3B403AFF].mkv'
  assert.ok(listing(line, original).uncertainties.includes('unproven_remake_season'))
  assert.ok(!listing('[Grp] Example Saga (1983) S2 - 27 [DVD].mkv', original).uncertainties.includes('unproven_remake_season'), 'its own year')
  assert.equal(listing(line, { ...original, relatedTitles: [] }).verdict, 'verified', 'no other series of the name')
}

// The prequel-extra doubt reads only a head of the target's own name: a whole own name, the only
// name of a long series beside a film or one-episode ONA prequel, its own closing mark and an arc
// word (`-hen`) name the target.
{
  const film = [{ id: 6, relationType: 'PREQUEL', format: 'MOVIE', episodes: 1, titles: ['Example Saga Movie: Zero'] }]
  const named = { ...tv, seasonHint: 2, nextEpisode: 5, rawSearchTitles: ['Example Saga: Road', 'Example Saga'], titles: ['Example Saga: Road', 'Example Saga'], relatedTitles: film }
  assert.equal(listing('[SubsPlease] Example Saga - Road - 05 (1080p).mkv', named).verdict, 'verified', 'the whole own name')
  assert.ok(listing('[SubsPlease] Example Saga - 05 (1080p).mkv', named).uncertainties.includes('unproven_unqualified_head'), 'the head of it')
  const longRunner = { ...tv, seasonHint: 3, nextEpisode: 37, episodes: null, latestAired: 900, absoluteEpisode: 37,
    relatedTitles: [{ id: 7, relationType: 'PREQUEL', format: 'ONA', episodes: 1, titles: ['Monsters of Example'] }] }
  assert.equal(listing('[HorribleSubs] Example Saga - 37 [480p].mkv', longRunner).verdict, 'verified', 'a long series beside a one-episode prequel')
  const arc = { ...tv, seasonHint: 4, nextEpisode: 1, rawSearchTitles: ['Example Saga: Clear Road-hen', 'Example Saga: Clear Road'], titles: ['Example Saga: Clear Road-hen', 'Example Saga: Clear Road'],
    relatedTitles: [{ id: 8, relationType: 'PREQUEL', format: 'OVA', episodes: 1, titles: ['Example Saga: Clear Road-hen - Prologue'] }] }
  assert.equal(listing('[HorribleSubs] Example Saga Clear Road - 01 [480p].mkv', arc).verdict, 'verified', 'an arc word is no other name')
  const marked = { ...tv, seasonHint: 2, nextEpisode: 11, rawSearchTitles: ['Example Saga＊', 'Example Saga Season 2', 'Example Saga*'], titles: ['Example Saga＊', 'Example Saga Season 2', 'Example Saga*'],
    relatedTitles: [{ id: 9, relationType: 'PREQUEL', format: 'OVA', episodes: 8, titles: ['Example Saga OVA'] }] }
  assert.equal(listing('[DeadFish] Example Saga* - 11 [720p][AAC].mp4', marked).verdict, 'verified', 'its own closing mark, full-width in the catalog')
  assert.notEqual(listing('[DeadFish] Example Saga - 11 [720p][AAC].mp4', marked).verdict, 'verified')
}

// A bracket holding a qualifier the target's own names carry too (`(2019)` of `Show (2019) 2`,
// `(Spirit Road)` of `Show: Spirit Road Season 2`) names no sibling; a related title's own
// residue (`[Kai]`) still does. A related title in another script that folds to a bare year is no
// name at all.
{
  const second = { ...tv, seasonHint: 2, nextEpisode: 9, episodes: 25, absoluteEpisode: 34, mappedEpisode: 9, year: 2020,
    rawSearchTitles: ['Example Saga: 2nd Season', 'Example Saga Season 2', 'Example Saga (2019) 2'], titles: ['Example Saga: 2nd Season', 'Example Saga Season 2', 'Example Saga (2019) 2'],
    relatedTitles: [{ id: 10, relationType: 'PREQUEL', format: 'TV', episodes: 25, year: 2019, titles: ['Example Saga: 1st Season', 'Example Saga (2019)'] }] }
  assert.equal(listing('[HorribleSubs] Example Saga S2 (2019) - 09 [720p].mkv', second).verdict, 'verified')
  assert.notEqual(listing('[HorribleSubs] Example Saga (2019) - 09 [720p].mkv', second).verdict, 'verified', 'the first season, by its name')
  const spirit = { ...tv, seasonHint: 2, nextEpisode: 1, rawSearchTitles: ['Example Saga 2', 'Example Saga: Spirit Road Season 2'], titles: ['Example Saga 2', 'Example Saga: Spirit Road Season 2', 'Example Saga'],
    relatedTitles: [{ id: 11, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga', 'Example Saga: Spirit Road'] }] }
  assert.equal(listing('[Judas] Example Saga (Spirit Road) - S02E01 [1080p][HEVC x265 10bit][Multi-Subs] (Weekly)', spirit).verdict, 'verified')
  assert.ok(listing('[Kai] Example Saga - 03 [720p].mkv', { ...tv, relatedTitles: [{ id: 12, relationType: 'ALTERNATIVE', format: 'TV', episodes: 98, titles: ['Example Saga Kai'] }] })
    .conflicts.some((c) => c.startsWith('wrong_sibling')), 'a residue of the related title')
  const remade = { ...tv, nextEpisode: 1, year: 2018, rawSearchTitles: ['Example Saga (2018)', 'Example Saga'], titles: ['Example Saga (2018)', 'Example Saga'],
    relatedTitles: [{ id: 13, relationType: 'CHARACTER', format: 'SPECIAL', episodes: 3, year: 2018, titles: ['例の物語 (2018)'] }] }
  assert.equal(listing('[HorribleSubs] Example Saga (2018) - 01 [480p].mkv', remade).verdict, 'verified')
}

// A stated season numbered on from the first (`Show S2 - 15` for S2E3 after twelve): the target's
// own absolute, unless its sequel is a later part of the same season.
{
  const second = { ...tv, seasonHint: 2, nextEpisode: 3, episodes: 12, absoluteEpisode: 15, mappedEpisode: 3, rawSearchTitles: ['Example Saga Season 2'], titles: ['Example Saga Season 2'],
    relatedTitles: [{ id: 14, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] },
      { id: 15, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga Season 3'] }] }
  assert.equal(listing('[PAS] Example Saga S2 - 15 (WEB 1080p AAC) [A200700B].mkv', second).verdict, 'verified')
  assert.equal(listing('[PAS] Example Saga S2 - 03 (WEB 1080p AAC).mkv', second).verdict, 'verified')
  const parted = { ...second, relatedTitles: [second.relatedTitles[0], { id: 16, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga Season 2 Part 2'] }] }
  assert.ok(listing('[PAS] Example Saga S2 - 15 (WEB 1080p AAC).mkv', parted).conflicts.includes('wrong_episode'), 'Part 2 of the same season holds S2 - 15')
}

// A stream a broadcast week ahead of the channel ani.zip dates (AniList's premiere before key 1's
// date) runs as far ahead on every episode; a pre-premiere screening weeks ahead moves nothing.
{
  const media = { startDate: { year: 2022, month: 4, day: 2 } }
  const keys = (first) => ({ episodes: { 1: { seasonNumber: 1, episodeNumber: 1, airDate: first }, 5: { seasonNumber: 1, episodeNumber: 5, airDate: '2022-05-06' } } })
  const ahead = targetCalendarFacts(media, keys('2022-04-08'), 5)
  assert.equal(ahead.episodeAirDate, '2022-04-29T15:00:00.000Z', 'six days ahead')
  assert.equal(targetCalendarFacts(media, keys('2022-04-02'), 5).episodeAirDate, '2022-05-05T15:00:00.000Z', 'no lead')
  assert.equal(targetCalendarFacts({ startDate: { year: 2022, month: 3, day: 1 } }, keys('2022-04-08'), 5).episodeAirDate, '2022-05-05T15:00:00.000Z', 'a screening a month ahead')
  const weekly = { ...tv, nextEpisode: 5, ...ahead }
  const line = 'Example Saga - S01E05 - 1080p WEB x264 -NanDesuKa (CR).mkv'
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2022-04-29T18:05:41.000Z' }, weekly).verdict, 'verified')
  assert.ok(verifyBenchmarkCandidate({ title: line, pubDate: '2022-04-22T18:05:41.000Z' }, weekly).conflicts.includes('released_before_episode_aired'), 'a week before the stream')
}

// A franchise head's `Complete` pack for a sequel whose direct prequel is an OVA: a first-season
// file stays unproven; the pack's own second-season folder proves the sequel's file.
{
  const sequel = { ...tv, anilistId: 2, seasonHint: 2, nextEpisode: 9, year: 2013, rawSearchTitles: ['Example Saga 2', 'ES2'], titles: ['Example Saga 2', 'ES2'],
    relatedTitles: [{ id: 3, relationType: 'PREQUEL', format: 'OVA', episodes: 1, titles: ['Example Saga Encore', 'Example Saga OVA'] }] }
  const title = '[NoobSubs] Example Saga Complete (720p Blu-ray 8bit AAC MP4)'
  const pad = (n) => String(n).padStart(2, '0')
  const s1 = Array.from({ length: 12 }, (_, i) => ({ path: `${title}/1. Example Saga/[NoobSubs] Example Saga ${pad(i + 1)} (720p Blu-ray 8bit AAC).mp4`, length: 4e8 }))
  const s2 = Array.from({ length: 12 }, (_, i) => ({ path: `${title}/2. Example Saga 2/[NoobSubs] Example Saga 2 ${pad(i + 1)} (720p Blu-ray 8bit AAC).mp4`, length: 4e8 }))
  assert.notEqual(manifestProof(title, sequel, { name: title, infoHash: hash, files: s1 }).verdict, 'verified', 'a first-season file')
  const both = manifestProof(title, sequel, { name: title, infoHash: hash, files: [...s1, ...s2] })
  assert.equal(both.verdict, 'verified')
  assert.deepEqual(both.selectedFileIndexes, [20])
}

// ---- review round 9 (strict-title-v32 / strict-file-v39 / audit-target-v24) ----------------------
// A parenthesis stating a second episode number (`Arc Episode 1 (Show EP51)`): two numberings.
{
  const long = { ...tv, nextEpisode: 3, episodes: 56, latestAired: 56 }
  assert.ok(listing('[Grp] Example Saga Episode 3 (Example Saga EP23) [1080p]', long).uncertainties.includes('unproven_stated_numbering'))
  assert.ok(listing('[Grp] Example Saga Episode 3 (Real Episode 2) [1080p]', long).uncertainties.includes('unproven_stated_numbering'))
  assert.equal(listing('[Grp] Example Saga Episode 3 (Example Saga EP23) [1080p]', { ...long, absoluteEpisode: 23 }).verdict, 'verified', 'its own absolute')
  assert.equal(listing('[Grp] Example Saga Episode 3 (Episode 3) [1080p]', long).verdict, 'verified')
}
// `Show 14` for a later part whose TVDB season restarts at it (absolute 14): also the next part's
// season-continuous number, once that part premiered.
{
  const part = { ...tv, anilistId: 20, nextEpisode: 1, episodes: 12, latestAired: 12, seasonHint: 2, absoluteEpisode: 14, mappedEpisode: 1, year: 2022,
    title: 'Example Saga!!', rawSearchTitles: ['Example Saga!!'], titles: ['Example Saga!!'],
    relatedTitles: [{ id: 19, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2018, titles: ['Example Saga!'] },
      { id: 21, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2023, titles: ['Example Saga!! 2nd Season'] }] }
  const line = '[Grp] Example Saga!! 14 [1080p Hi10P AAC][77463E2F].mkv'
  assert.ok(verifyBenchmarkCandidate({ title: line, pubDate: '2023-08-14T12:00:00.000Z' }, part).uncertainties.includes('unproven_sequel_season_number'))
  assert.ok(!verifyBenchmarkCandidate({ title: line, pubDate: '2022-07-14T12:00:00.000Z' }, part).uncertainties.includes('unproven_sequel_season_number'),
    'before the next part premiered')
  assert.ok(!verifyBenchmarkCandidate({ title: line, pubDate: '2023-08-14T12:00:00.000Z' }, { ...part, mappedEpisode: 14 }).uncertainties.includes('unproven_sequel_season_number'),
    'TVDB numbers the part on from the first season')
}
// Release notes in braces, a two-letter tag and a full-width closing mark are no name qualifiers.
{
  assert.equal(listing('[Anime Chap] Example Saga S01E03 [WEB 1080p] {OP & ED Lyrics} - Episode 3', tv).verdict, 'verified')
  assert.equal(listing('[Erai-raws] Example Saga (CA) - 03 [1080p][Multiple Subtitle]', tv).verdict, 'verified')
  assert.ok(listing('[Grp] Example Saga (Zoku-hen) - 03 [720p].mkv', tv).uncertainties.includes('unproven_title_qualifier'))
  const asking = { ...tv, title: 'Example Saga?', rawSearchTitles: ['Example Saga?'], titles: ['Example Saga?'] }
  assert.equal(listing('[Grp]_Example_Saga？_-_03_[720p_Hi10P_AAC][56298581].mkv', asking).verdict, 'verified')
}
// A year a catalog title qualifies the name with asks nothing of a release published in the
// episode's own broadcast week; a later release still states it.
{
  const original = { ...tv, nextEpisode: 5, episodes: 13, year: 2016, followingAirDate: '2016-02-12T15:00:00.000Z',
    rawSearchTitles: ['Example Saga', 'Example Saga (2016)'], titles: ['Example Saga', 'Example Saga (2016)'] }
  const line = '[Grp] Example Saga - 05 [720p].mkv'
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2016-02-06T12:00:00.000Z' }, original).verdict, 'verified')
  assert.ok(verifyBenchmarkCandidate({ title: line, pubDate: '2017-06-06T12:00:00.000Z' }, original).uncertainties.includes('unproven_unqualified_head'))
}
// A film's own catalog title spelled whole names it; a related film answering to the head does not.
{
  const film = { ...tv, anilistId: 30, format: 'MOVIE', nextEpisode: 1, episodes: 1, latestAired: 1, title: 'Example Saga the Movie',
    rawSearchTitles: ['Example Saga the Movie'], titles: ['Example Saga the Movie'],
    relatedTitles: [{ id: 31, relationType: 'PREQUEL', format: 'TV', episodes: 24, titles: ['Example Saga'] }] }
  assert.equal(listing('[MTBB] Example Saga the Movie [813D3107].mkv', film).verdict, 'verified')
  const twin = { ...film, relatedTitles: [...film.relatedTitles, { id: 32, relationType: 'SEQUEL', format: 'MOVIE', episodes: 1, titles: ['Example Saga Movie'] }] }
  assert.notEqual(listing('[MTBB] Example Saga the Movie [813D3107].mkv', twin).verdict, 'verified')
}
// A continuous `- 13` published before the sequel's second episode aired is no bonus 13th.
{
  const sequel = { ...tv, anilistId: 40, nextEpisode: 1, episodes: 12, latestAired: 12, absoluteEpisode: 13, seasonHint: 2,
    followingAirDate: '2023-01-14T15:00:00.000Z', title: 'Example Saga - Code White', rawSearchTitles: ['Example Saga - Code White'], titles: ['Example Saga - Code White'],
    relatedTitles: [{ id: 41, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga - Code Black'] }] }
  const line = '[SubsPlease] Example Saga - Code White - 13 (720p) [9AD1EA6F].mkv'
  assert.ok(listing(line, sequel).uncertainties.includes('unproven_bonus_episode_number'))
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2023-01-07T16:00:00.000Z' }, sequel).verdict, 'verified')
}

// ---- review round 10 (strict-title-v33 / strict-file-v40 / audit-target-v25) ---------------------
// A line spelling another key's ani.zip title numbers by another count (`[OZC] Gundam E37 'Char and
// Sayla'` is key 38); its own title, a generic or repeated title, or the work's name prove nothing.
{
  const mapping = { episodes: {
    37: { seasonNumber: 1, episodeNumber: 37, title: { en: 'The Duel In Texas' } },
    38: { seasonNumber: 1, episodeNumber: 38, title: { en: 'Char And Sayla' } },
    39: { seasonNumber: 1, episodeNumber: 39, title: { en: 'Part 1' } },
    40: { seasonNumber: 1, episodeNumber: 40, title: { en: 'Part 1' } },
    S1: { title: { en: 'Hot Springs Planet Tenrei / Escape' } } } }
  const titles = targetCalendarFacts({ format: 'TV', episodes: 43 }, mapping, 37).episodeTitles
  assert.deepEqual(titles, { own: ['theduelintexas'], other: ['charandsayla', 'hotspringsplanettenrei'], extras: [1], through: 40 })
  const box = { ...tv, nextEpisode: 37, episodes: 43, latestAired: 43, episodeTitles: titles }
  const line = (name) => listing(`[OZC]Example Saga Blu-ray Box E37 '${name}' [1080p].mkv`, box)
  assert.ok(line('Char and Sayla').uncertainties.includes('unproven_stated_numbering'), 'key 38\'s title')
  assert.ok(line('Hot Springs Planet Tenrei').uncertainties.includes('unproven_stated_numbering'), 'a special\'s title')
  assert.equal(line('The Duel in Texas').verdict, 'verified', 'its own title')
  assert.equal(line('Part 1').verdict, 'verified', 'a title two keys share')
}
// TVDB numbering one of AniDB's specials among the regular episodes at the target's number
// (`counted`): the number is unproven unless the release came out before the special aired.
{
  const mapping = { episodes: {
    22: { seasonNumber: 1, episodeNumber: 24, airDate: '1998-06-12' }, 23: { seasonNumber: 1, episodeNumber: 25, airDate: '1998-06-19' },
    S1: { seasonNumber: 1, episodeNumber: 16, airDate: '1998-12-18' }, S2: { seasonNumber: 1, episodeNumber: 23, airDate: '1999-04-25' } } }
  const scene = sceneNumberingFromMappings(mapping, 23)
  assert.equal(scene.shift, 'counted')
  const target = { ...tv, nextEpisode: 23, episodes: 24, latestAired: 24, year: 1998, sceneNumbering: scene }
  assert.ok(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 23 [1080p].mkv', pubDate: '2014-01-01T00:00:00.000Z' }, target).uncertainties.includes('unproven_scene_numbering'))
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 23 [1080p].mkv', pubDate: '1998-06-20T00:00:00.000Z' }, target).verdict, 'verified')
  assert.equal(sceneNumberingFromMappings(mapping, 22), null, 'no special at its number')
  // Extras TVDB files beside the episodes they came with are not counted among them.
  const beside = { episodes: { 5: { seasonNumber: 1, episodeNumber: 5 }, 6: { seasonNumber: 1, episodeNumber: 7 }, S1: { seasonNumber: 1, episodeNumber: 6 }, S2: { seasonNumber: 1, episodeNumber: 3 } } }
  assert.equal(sceneNumberingFromMappings(beside, 6), null)
}
// `S03E17.5` / `Episode 12.5` is a half episode, never the whole number.
{
  const target = { ...tv, nextEpisode: 12, episodes: 24, latestAired: 24 }
  for (const line of ['[Grp] Example Saga - S01E12.5 [1080p]', '[Grp] Example Saga Episode 12.5 (1080p) [ABCD1234].mkv', '[Grp] Example Saga - S01E12.5.mkv']) {
    assert.notEqual(listing(line, target).verdict, 'verified', line)
    assert.equal(listing(line, target).statedEpisode, null, line)
  }
  assert.equal(listing('Example.Saga.S01E12.1080p.WEB-DL.AAC2.0.H.264-GRP.mkv', target).statedEpisode, 12, 'a scene dot before the resolution')
  assert.equal(listing('Example.Saga.S01E12.5.1080p.WEB-DL.AAC2.0.H.264-GRP.mkv', target).statedEpisode, 12, 'a scene-dotted episode title `5`')
}
// A later season whose only prequel is an extra keeps its season-continuous numbers.
{
  const media = (title) => ({ format: 'TV', episodes: 12, title: { romaji: title }, relations: { edges: [{ relationType: 'PREQUEL', node: { format: 'OVA' } }] } })
  assert.equal(ownEpisodeRenumbering(14, 2, media('Example Saga season 2')), 14)
  assert.equal(ownEpisodeRenumbering(14, 2, media('Example Saga')), null, 'a first part beside an extra')
}
// A season-continuous number past the named sibling's own count is no episode of the sibling, and an
// extra numbered on from its series with its own format word is unproven, not another episode.
{
  const second = { ...tv, anilistId: 50, nextEpisode: 2, episodes: 13, absoluteEpisode: 15, seasonHint: 2, rawSearchTitles: ['Example Saga 2nd Season'], titles: ['Example Saga 2nd Season'],
    relatedTitles: [{ id: 51, relationType: 'PREQUEL', format: 'TV', episodes: 13, titles: ['Example Saga (TV)'] }] }
  const read = listing('[Grp] Example Saga (TV) - 15 [720p].mkv', second)
  assert.ok(!read.conflicts.some((c) => c.startsWith('wrong_sibling')), JSON.stringify(read))
  assert.ok(listing('[Grp] Example Saga (TV) - 05 [720p].mkv', second).conflicts.some((c) => c.startsWith('wrong_sibling')))
  const ova = { ...tv, anilistId: 52, format: 'OVA', nextEpisode: 1, episodes: 1, latestAired: 1, seasonHint: null, rawSearchTitles: ['Example Saga OVA'], titles: ['Example Saga OVA'],
    relatedTitles: [{ id: 53, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  const onward = listing('[Grp] Example Saga - 13 - OVA [BD 720p].mkv', ova)
  assert.ok(!onward.conflicts.includes('wrong_episode') && onward.uncertainties.includes('unproven_season_continuous_number'), JSON.stringify(onward))
  assert.ok(listing('[Grp] Example Saga - 14 - OVA [BD 720p].mkv', ova).conflicts.includes('wrong_episode'))
}

// ---- review round 11 (strict-title-v34 / strict-file-v41 / audit-target-v26) ---------------------
// A numeral the target's own name closes on is no range start, and a single video the filename reader
// read another episode in is never selected by the one-video fallback (`White Album 2 - 07` for 4).
{
  const numbered = { ...tv, rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'], nextEpisode: 4 }
  const name = '[Grp] Example Saga 2 - 07 [720p].mkv'
  assert.equal(listing(name, numbered).episodeSpan, null)
  assert.ok(listing(name, numbered).conflicts.includes('wrong_episode'))
  assert.equal(listing(name, { ...numbered, nextEpisode: 7 }).verdict, 'verified')
  assert.deepEqual(listing('[Grp] Example Saga - 02 - 07 [720p]', tv).episodeSpan, { lo: 2, hi: 7 }, 'a range after a name closing on no numeral')
  const selection = seasonalManifestDeliverySelection(numbered, name, { infoHash: hash, name, files: [{ path: name, length: 4e8 }] })
  assert.deepEqual(selection.selectedFileIndexes, [])
}
// `Show OVA 3 Ep03`: the count names the extras series, the marker the episode.
{
  assert.deepEqual(extraSeriesEpisode('[Grp]_Example_Saga_OVA_3_Ep03v2_(ABCDEF01).mkv'), { installment: 3, episode: 3 })
  assert.deepEqual(extraSeriesEpisode('[Grp] Example Saga OVA4 - 01 (BD 1080p)'), { installment: 4, episode: 1 })
  assert.equal(extraSeriesEpisode('[Grp] Example Saga OVA 2-3 [BD]'), null, 'a range of OVAs')
  const first = { ...tv, anilistId: 60, format: 'OVA', nextEpisode: 3, episodes: 6, latestAired: 6, rawSearchTitles: ['Example Saga', 'Example Saga OVA 1'], titles: ['Example Saga', 'Example Saga OVA 1'],
    relatedTitles: [{ id: 61, relationType: 'SEQUEL', format: 'OVA', episodes: 6, titles: ['Example Saga OVA 2'] }] }
  assert.ok(listing('[Grp]_Example_Saga_OVA_2_Ep03_(ABCDEF01).mkv', first).conflicts.includes('wrong_sibling:61'))
  assert.ok(listing('[Grp] Example Saga OVA 4 Episode 3 [ABCDEF01].mkv', first).uncertainties.includes('unproven_numeral_name'))
  assert.ok(!listing('[Grp] Example Saga OVA 1 Episode 3 [ABCDEF01].mkv', first).uncertainties.includes('unproven_numeral_name'), 'its own installment')
}
// A lettered or half episode states its number; a numberless line is no long-runner's episode 1.
{
  const runner = { ...tv, nextEpisode: 1, episodes: null, latestAired: 1, airing: true, followingAirDate: '1992-04-19T15:00:00.000Z' }
  assert.ok(listing('Example Saga - 395b - English subtitles [ATTKC].mkv', runner).conflicts.includes('wrong_episode'))
  assert.ok(listing('[Grp] Example Saga - 395.5 [720p].mkv', runner).conflicts.includes('wrong_episode'))
  assert.ok(listing('Example Saga - 395b - English subtitles [ATTKC].mkv', { ...runner, nextEpisode: 395 }).uncertainties.includes('unproven_stated_numbering'))
  assert.notEqual(listing('[Grp] Example Saga [720p].mkv', runner).verdict, 'verified')
}
// A number that is one of the target's own keys too, read as its absolute, TVDB or season-continuous
// number, is unproven unless it came out before the next key aired; marked END at the own count, it is that key.
{
  const dub = { ...tv, nextEpisode: 14, episodes: null, latestAired: 14, absoluteEpisode: 16, followingAirDate: '2005-08-05T00:00:00.000Z' }
  assert.ok(verifyBenchmarkCandidate({ title: 'Example Saga - 016 [720p].mkv', pubDate: '2016-01-01T00:00:00.000Z' }, dub).uncertainties.includes('unproven_scene_numbering'))
  assert.equal(verifyBenchmarkCandidate({ title: 'Example Saga - 016 [720p].mkv', pubDate: '2005-07-30T00:00:00.000Z' }, dub).verdict, 'verified')
  const part = { ...tv, nextEpisode: 2, episodes: 13, absoluteEpisode: 13, followingAirDate: '2021-04-18T00:00:00.000Z' }
  assert.ok(listing('[Grp] Example Saga - 13 END [1080p].mkv', part).conflicts.includes('wrong_episode'))
  assert.ok(listing('[Grp] Example Saga - 13 [1080p].mkv', part).uncertainties.includes('unproven_scene_numbering'))
  assert.ok(!listing('[Grp] Example Saga - 14 [1080p].mkv', { ...part, absoluteEpisode: 14, episodes: 12 }).uncertainties.includes('unproven_scene_numbering'), 'past the own count')
}
// An entry AniList counts a prologue special of as its episode 1 (aired on its premiere, a week before key 1) is keyed as
// AniList numbers it: its episode N reads ani.zip's key N-1, and a group numbering the prologue `00` states N-1 for it.
{
  const day = (n) => `2015-01-${String(9 + 7 * n).padStart(2, '0')}`
  const regular = Object.fromEntries(Array.from({ length: 3 }, (_, i) => [i + 1, { seasonNumber: 1, episodeNumber: i + 1, airDate: day(i + 1), anidbEid: 100 + i + 1 }]))
  const mapping = { specialCount: 1, episodeCount: 3, episodes: { ...regular, S1: { seasonNumber: 0, episodeNumber: 1, airDate: day(0), anidbEid: 100 } } }
  const media = { format: 'TV', episodes: 4, startDate: { year: 2015, month: 1, day: 9 } }
  assert.equal(zeroPrologueKey(media, mapping), 'S1')
  assert.equal(zeroPrologueKey({ ...media, episodes: 3 }, mapping), null, 'AniList counts no prologue')
  assert.equal(zeroPrologueKey({ ...media, startDate: { year: 2015, month: 1, day: 16 } }, mapping), null, 'a special before the premiere is no prologue')
  assert.equal(zeroPrologueKey({ ...media, episodes: null, nextAiringEpisode: { episode: 3, airingAt: Date.parse('2015-01-23T00:00:00Z') / 1000 } }, mapping), 'S1', 'the schedule airs AniList 3 with key 2')
  assert.equal(zeroPrologueKey({ ...media, nextAiringEpisode: { episode: 2, airingAt: Date.parse('2015-01-23T00:00:00Z') / 1000 } }, mapping), 'S1',
    'one node short of the count vetoes nothing')
  const keyed = aniListKeyedMappings(media, mapping)
  assert.equal(keyed.episodes[1].anidbEid, 100)
  assert.equal(keyed.episodes[3].anidbEid, 102)
  assert.equal(aniListKeyedMappings({ ...media, episodes: 3 }, mapping), mapping)
  const target = (episode) => ({ ...tv, nextEpisode: episode, episodes: 4, latestAired: 4, mappedEpisode: ownMappedEpisode(keyed, episode, media) ?? undefined,
    anidbEid: keyed.episodes[episode].anidbEid, ...targetCalendarFacts(media, keyed, episode) })
  assert.equal(target(3).mappedEpisode, 2)
  const late = (title, episode = 3) => verifyBenchmarkCandidate({ title, pubDate: '2015-06-01T00:00:00.000Z' }, target(episode))
  const inWeek = (title, episode = 3) => verifyBenchmarkCandidate({ title, pubDate: '2015-01-24T00:00:00.000Z' }, target(episode))
  assert.equal(inWeek('[Grp] Example Saga - 02 [1080p].mkv').verdict, 'verified', 'the 00-based count, out in the key\'s week')
  assert.equal(inWeek('Example Saga S01E02 1080p WEB-DL.mkv').verdict, 'verified', 'TVDB numbering, out in the key\'s week')
  // Out later, the number is as much AniList's episode 2 (a stream keeping AniList's count, `S01E02`).
  assert.ok(late('[Grp] Example Saga - 02 [1080p].mkv').uncertainties.includes('unproven_scene_numbering'), 'late: either count')
  assert.ok(late('Example Saga S01E02 1080p WEB-DL.mkv').uncertainties.includes('unproven_scene_numbering'), 'late TVDB syntax: either count')
  // The group's own `00` under the same name in the search listing (`groupListing`) says it numbers from the prologue.
  const listed = (title, rows, episode = 3) => verifyBenchmarkCandidate({ title, pubDate: '2015-06-01T00:00:00.000Z', groupListing: groupListing(title, rows) }, target(episode))
  assert.equal(listed('[Grp] Example Saga - 02 [1080p].mkv', ['[Grp] Example Saga - 00 [1080p].mkv']).verdict, 'verified', 'late: the group numbers from 00')
  assert.equal(listed('Example Saga S01E02 1080p WEB-DL-GRP.mkv', ['Example Saga S01E00 1080p WEB-DL-GRP.mkv']).verdict, 'verified', 'late TVDB syntax: from E00')
  for (const [row, why] of [['[Other] Example Saga - 00 [1080p].mkv', 'another group'], ['[Grp] Example Saga Another - 00 [1080p].mkv', 'another name'],
    ['[Grp] Example Saga - 00-03 [1080p].mkv', 'a batch range'], ['[Grp] Example Saga - 01 [1080p].mkv', 'no 00']]) {
    assert.ok(listed('[Grp] Example Saga - 02 [1080p].mkv', [row]).uncertainties.includes('unproven_scene_numbering'), why)
  }
  assert.notEqual(listed('[Grp] Example Saga - 02 [1080p].mkv', ['[Grp] Example Saga - 00 [1080p].mkv'], 2).verdict, 'verified', 'the shifted key')
  assert.deepEqual(groupListing('[Grp] Example Saga - 02 [1080p].mkv', ['[Grp] Example Saga - 05.mkv', '[Grp] Example Saga - 00 [1080p].mkv', '[Grp] Other Show - 00.mkv',
    '[Other] Example Saga - 00.mkv', '[Grp] Example Saga - 05 [720p].mkv']), ['[Grp] Example Saga - 00 [1080p].mkv', '[Grp] Example Saga - 05.mkv'], 'own group and name, a row per number, lowest first')
  const single = '[Grp] Example Saga - 02 [1080p].mkv'
  const singleManifest = { infoHash: hash, name: single, files: [{ path: single, length: 4e8 }] }
  const rows = groupListing(single, ['[Grp] Example Saga - 00 [1080p].mkv'])
  assert.deepEqual(seasonalManifestDeliverySelection(target(3), single, singleManifest, { resolvedEpisode: 3, pubDate: '2015-06-01T00:00:00.000Z', groupListing: rows }).selectedFileIndexes, [0])
  assert.deepEqual(seasonalManifestDeliverySelection(target(3), single, singleManifest, { resolvedEpisode: 3, pubDate: '2015-06-01T00:00:00.000Z' }).selectedFileIndexes, [])
  const titled = { ...target(3), episodeTitles: { own: ['thepromiseofthewind'], other: [] } }
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 02 - The Promise of the Wind [1080p].mkv', pubDate: '2015-06-01T00:00:00.000Z' }, titled).verdict,
    'verified', 'the key\'s own episode title settles the count')
  assert.notEqual(late('[Grp] Example Saga - 03 [1080p].mkv').verdict, 'verified', 'the next key under the 00-based count')
  assert.notEqual(late('[Grp] Example Saga - 02 [1080p].mkv', 2).verdict, 'verified')
  assert.equal(late('[Grp] Example Saga - 00 [1080p].mkv', 1).verdict, 'verified', 'the prologue')
  assert.notEqual(late('[Grp] Example Saga - 01 [1080p].mkv', 1).verdict, 'verified')
  // A pack numbering the prologue 00 delivers the file one below AniList's number.
  const name = '[Grp] Example Saga [BD 1080p]'
  const files = ['00', '01', '02', '03'].map((n) => ({ path: `${name}/[Grp] Example Saga - ${n} [BD 1080p].mkv`, length: 4e8 }))
  const delivered = (episode) => seasonalManifestDeliverySelection(target(episode), name, { infoHash: hash, name, files }, { resolvedEpisode: episode }).selectedFileIndexes
  assert.deepEqual(delivered(3), [2])
  // A pack numbering past TVDB's season (`S01E04` of a 3-episode TVDB season) counts as AniList does: its TVDB-number file is
  // no key of the target.
  const sxeName = 'Example Saga S01 1080p'
  const sxe = ['01', '02', '03', '04'].map((n) => ({ path: `${sxeName}/Example Saga - S01E${n} - 1080p WEB.mkv`, length: 4e8 }))
  const sxeDelivered = (episode) => seasonalManifestDeliverySelection(target(episode), sxeName, { infoHash: hash, name: sxeName, files: sxe }, { resolvedEpisode: episode }).selectedFileIndexes
  assert.ok(!sxeDelivered(3).includes(1), 'not the TVDB-number file')
  // A schedule stopping short of AniList's count vetoes nothing; a special under half key 1's runtime is no prologue.
  const scheduled = { ...media, airingSchedule: { nodes: [{ episode: 2, airingAt: Date.parse('2015-01-23T00:00:00Z') / 1000 }] } }
  assert.equal(zeroPrologueKey(scheduled, mapping), 'S1', 'two of four scheduled')
  assert.equal(zeroPrologueKey({ ...scheduled, airingSchedule: { nodes: [2, 3, 4].map((episode) => ({ episode, airingAt: Date.parse('2015-01-09T00:00:00Z') / 1000 + episode * 7 * 86400 })) } }, mapping), null,
    'the whole schedule numbers keys as ani.zip')
  const timed = (minutes) => ({ ...mapping, episodes: { ...Object.fromEntries(Object.entries(regular).map(([key, row]) => [key, { ...row, runtime: 10 }])), S1: { ...mapping.episodes.S1, runtime: minutes } } })
  assert.equal(zeroPrologueKey(media, timed(4)), null, 'a 4-minute pilot beside 10-minute episodes')
  assert.equal(zeroPrologueKey(media, timed(5)), 'S1')
}
// Pack folders: a trailing group tag or stray extension is no qualifier, a folder naming the target names
// its `Episode NN.mkv` files, and TVDB's own season syntax settles a formulaic episode title.
{
  const pack = (folder, file) => verifyBenchmarkTorrentManifest({ title: folder, infoHash: hash, isPack: true }, tv,
    { infoHash: hash, name: folder, files: [{ path: `${folder}/${file}`, length: 4e8 }] }, { selectedFileIndexes: [0] }).verdict
  assert.equal(pack('Example Saga [Exiled-Destiny]', '[Exiled-Destiny]_Example_Saga_Ep03_(ABCDEF01).mkv'), 'verified')
  assert.equal(pack('[Grp] Example Saga [720p].Mkv', '[Grp] Example Saga - 03 [720p].mkv'), 'verified')
  assert.equal(pack('[Grp] Example Saga (BD, 720p)', 'Episode 03.mkv'), 'verified')
  assert.notEqual(pack('[Grp] Example Saga (BD, 720p)', 'Episode 04.mkv'), 'verified')
  const titled = { ...tv, nextEpisode: 10, episodes: 12, episodeTitles: { own: ['thattimeyouwenttomyplaceand'], other: ['thattimeiwenttoyourplaceand'] } }
  assert.equal(listing('Example.Saga.S01E10.That.Time.I.Went.to.Your.Place.and.1080p.WEB-DL.mkv', titled).verdict, 'verified')
  assert.ok(listing('Example.Saga.E10.That.Time.I.Went.to.Your.Place.and.1080p.WEB-DL.mkv', titled).uncertainties.includes('unproven_stated_numbering'))
}

// ---- review round 12 (strict-title-v35 / strict-file-v42 / audit-target-v27) ---------------------
// A pack folder's numbering convention is solved for the whole folder: local, prequel-sum continuous
// or ani.zip absolute, the one that holds every file in the target's run. A number two conventions
// read apart, or none holds, proves no key.
{
  const s2 = { ...tv, anilistId: 70, seasonHint: 2, episodes: 25, nextEpisode: 14, absoluteEpisode: 27, mappedEpisode: 14,
    relatedTitles: [{ id: 69, relationType: 'PREQUEL', format: 'TV', episodes: 13, titles: ['Example Saga'] }] }
  const name = '[Grp] Example Saga (S2) [720p]'
  const continuous = { infoHash: hash, name, files: Array.from({ length: 25 }, (_, i) => ({ path: `${name}/[Grp] Example Saga (S2) - ${i + 14} [ABCDEF01].mkv`, length: 4e8 })) }
  const file = (n) => continuous.files.findIndex((f) => f.path.includes(` - ${n} [`))
  const proof = (target, n) => verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, target, continuous, { selectedFileIndexes: [file(n)] })
  assert.ok(proof(s2, 14).conflicts.includes('selected_file_wrong_episode'), '`- 14` is the season\'s first episode here')
  assert.equal(proof(s2, 27).verdict, 'verified')
  const selection = seasonalManifestDeliverySelection(s2, name, continuous, { resolvedEpisode: 14 })
  assert.deepEqual(selection.selectedFileIndexes, [file(27)])
  // `Show 3 - 51..75` beside an absolute starting at 53 (TVDB counted two specials): no convention holds it.
  const s3 = { ...s2, anilistId: 71, seasonHint: 3, nextEpisode: 1, absoluteEpisode: 53, mappedEpisode: 1,
    relatedTitles: [{ id: 70, relationType: 'PREQUEL', format: 'TV', episodes: 25, titles: ['Example Saga 2nd Season'] }] }
  const third = { infoHash: hash, name, files: Array.from({ length: 25 }, (_, i) => ({ path: `${name}/[Grp] Example Saga 3 - ${i + 51} [720p].mkv`, length: 4e8 })) }
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, s3, third, { selectedFileIndexes: [2] }).verdict, 'verified')
  // A single line past the own count: the prequel sum and ani.zip's absolute name different keys.
  const second = { ...s2, nextEpisode: 2, episodes: 25, absoluteEpisode: 28, mappedEpisode: 2, rawSearchTitles: ['Example Saga 2nd Season', 'Example Saga 2'], titles: ['Example Saga 2'],
    relatedTitles: [{ id: 69, relationType: 'PREQUEL', format: 'TV', episodes: 25, titles: ['Example Saga'] }] }
  for (const n of [27, 28]) assert.ok(listing(`[Grp] Example Saga 2 - ${n} [720p].mkv`, second).uncertainties.includes('unproven_scene_numbering'), String(n))
  // A season of its own in season syntax (`S02E01..E12`) beside a TVDB numbering that runs the target on
  // in season 1 (`S01E13`): local.
  const onward = { ...s2, nextEpisode: 10, episodes: 12, absoluteEpisode: 22, mappedEpisode: 22, mappedSeason: 1 }
  const own = { infoHash: hash, name, files: Array.from({ length: 12 }, (_, i) => ({ path: `${name}/[Grp] Example Saga - S02E${String(i + 1).padStart(2, '0')}.mkv`, length: 4e8 })) }
  assert.equal(verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, onward, own, { selectedFileIndexes: [9] }).verdict, 'verified')
  // r13: the same files where TVDB runs the target on in season 2 itself (`S02E13`: Fafner EXODUS 2, Tokyo Ghoul:re 2,
  // Regenesis 2): a pack of the season's first part holds the earlier entry's episodes, never the target's, nor
  // does a single `S02E03` name the target's third.
  const partTwo = { ...onward, nextEpisode: 1, absoluteEpisode: 13, mappedEpisode: 13, mappedSeason: 2 }
  for (const index of [0, 1, 11]) {
    assert.notEqual(verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, { ...partTwo, nextEpisode: index + 1, mappedEpisode: index + 13 }, own,
      { selectedFileIndexes: [index] }).verdict, 'verified', String(index))
  }
  assert.ok(listing('[Grp] Example Saga - S02E03 [1080p].mkv', { ...partTwo, nextEpisode: 3, mappedEpisode: 15 }).uncertainties.includes('unproven_scene_numbering'))
  assert.equal(listing('[Grp] Example Saga - S02E15 [1080p].mkv', { ...partTwo, nextEpisode: 3, mappedEpisode: 15 }).verdict, 'verified')
}
// A numbered grouping folder holds its part; two files of one number from sibling folders are two episodes.
{
  const root = '[Grp] Example Saga (Complete) [BD 1080p]'
  const files = ['Part 1', 'Part 2'].flatMap((part) => [1, 2, 3].map((n) => ({ path: `${root}/${part}/[Grp] Example Saga - 0${n} [BD 1080p].mkv`, length: 4e8 })))
  const manifest = { infoHash: hash, name: root, files }
  assert.ok(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, tv, manifest, { selectedFileIndexes: [5] }).uncertainties
    .includes('selected_file_unproven_grouping_folder'))
  assert.ok(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, tv, manifest, { selectedFileIndexes: [2, 5] }).uncertainties
    .includes('delivery_selected_sibling_group_files'))
  assert.deepEqual(seasonalManifestDeliverySelection(tv, root, manifest).selectedFileIndexes, [2])
}
// A count after a bracket closing the name (`Show (2021) 2 - 02`, `Show (Own Alias) 3 - 03`) names another installment.
{
  const dated = { ...tv, nextEpisode: 2, rawSearchTitles: ['Example Saga (2021)', 'Example Tale'], titles: ['Example Saga (2021)', 'Example Tale'], year: 2021 }
  for (const line of ['[Grp] Example Saga (2021) 2 - 02 [1080p].mkv', '[Grp] Example Saga (Example Tale) 2 - 02 [1080p].mkv', 'Example Saga (2021) 2 [BD 1080p] - 2.mkv']) {
    assert.notEqual(listing(line, dated).verdict, 'verified', line)
  }
  assert.equal(listing('[Grp] Example Saga (2021) - 02 [1080p].mkv', dated).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga (2021) 2 - 02 [1080p].mkv', { ...dated, seasonHint: 2 }).uncertainties.includes('unproven_numeral_name'), true, 'its own season')
}
// Keys split into `Part 1:` / `Part 2:` halves (or a long run of ` / ` stories) leave a group's bare number open.
{
  const halves = { ...tv, nextEpisode: 4, episodes: 20, episodeTitles: { own: [], other: [], split: 'parts' } }
  assert.ok(listing('[Grp] Example Saga - 04 [720p].mkv', halves).uncertainties.includes('unproven_stated_numbering'))
  assert.equal(listing('[Grp] Example Saga S01E04 [720p].mkv', halves).verdict, 'verified')
  const stories = { ...tv, nextEpisode: 105, episodes: 330, followingAirDate: '2004-08-26T15:00:00.000Z', episodeTitles: { own: [], other: [], split: 'segments' } }
  assert.ok(verifyBenchmarkCandidate({ title: 'Example Saga Episode 105 [WEB]', pubDate: '2014-01-01T00:00:00.000Z' }, stories).uncertainties.includes('unproven_stated_numbering'))
  assert.equal(verifyBenchmarkCandidate({ title: 'Example Saga Episode 105 [WEB]', pubDate: '2004-08-27T00:00:00.000Z' }, stories).verdict, 'verified', 'in its broadcast year')
  const rows = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [i + 1, { title: { en: `Story ${i}a / Story ${i}b` } }]))
  assert.equal(targetCalendarFacts({ format: 'TV', episodes: 120 }, { episodes: rows }, 3).episodeTitles.split, 'segments')
}
// A synonym that is a translation, or a franchise head with a format word, proves no later installment or extra.
{
  const s2 = { ...tv, title: 'Example Saga 2nd Season', seasonHint: 2, nextEpisode: 1, rawSearchTitles: ['Example Saga 2nd Season', 'Mi Boda Feliz'],
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.ok(listing('[Grp] Mi Boda Feliz - 01 [1080p].mkv', s2).uncertainties.includes('unproven_unqualified_head'))
  const ova = { ...tv, anilistId: 3, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, title: 'Example Saga: Betsubara', rawSearchTitles: ['Example Saga: Betsubara', 'Example Saga OVA'],
    relatedTitles: [{ id: 4, relationType: 'PARENT', format: 'TV', episodes: 13, titles: ['Example Saga 3rd Season'] }] }
  assert.ok(listing('[Grp] Example Saga OVA - 01 [1080p].mkv', ova).uncertainties.includes('unproven_unqualified_head'))
}
// Only video files deliver, and a file marked as the number's extra gives way to the plain one.
{
  const root = '[Grp] Example Saga [BD]'
  const files = ['[Grp] Example Saga - 03 Commentary.m4a', '[Grp] Example Saga - Ep 03 Epilogue [BD].mkv', '[Grp] Example Saga - 03 [BD].mkv']
    .map((path) => ({ path: `${root}/${path}`, length: 4e8 }))
  assert.deepEqual(seasonalManifestDeliverySelection(tv, root, { infoHash: hash, name: root, files }).selectedFileIndexes, [2])
  assert.ok(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, tv, { infoHash: hash, name: root, files }, { selectedFileIndexes: [1] })
    .uncertainties.includes('selected_file_unproven_extra_marker'))
  assert.ok(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, tv, { infoHash: hash, name: root, files }, { selectedFileIndexes: [0] })
    .conflicts.includes('delivery_selected_non_video_file'))
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 12 - Epilogue [BD].mkv' }, { ...tv, nextEpisode: 12 }).verdict, 'verified', 'an episode titled so')
  // Where ani.zip titles the key none, a lone phrase ending in a kind of cut is the extra's (round 21: `- 05 - Uncut Scene`).
  for (const note of ['Uncut Scene', 'Bonus Episode', 'Mini Episode', 'Extra']) {
    assert.notEqual(verifyBenchmarkCandidate({ title: `[Grp] Example Saga - 05 - ${note} [BD].mkv` }, { ...tv, nextEpisode: 5 }).verdict, 'verified', note)
  }
}
// Folder residue (`(1-13) 720p`, `(Complete) v2`) qualifies no work; a season after the name's own
// qualifier, or after `Season`, is a season; a dashed season numeral is no episode.
{
  const pack = (folder, file) => verifyBenchmarkTorrentManifest({ title: folder, infoHash: hash, isPack: true }, tv,
    { infoHash: hash, name: folder, files: [{ path: `${folder}/${file}`, length: 4e8 }, { path: `${folder}/[Grp] Example Saga - 04.mkv`, length: 4e8 }] }, { selectedFileIndexes: [0] }).verdict
  assert.equal(pack('Example Saga (1-13) 720p', '[Grp] Example Saga - 03 [720p].mkv'), 'verified')
  assert.equal(pack('[Grp] Example Saga 01-12 (Complete) v2', '[Grp] Example Saga - 03.mkv'), 'verified')
  const third = { ...tv, seasonHint: 3, nextEpisode: 20, episodes: 24, year: 2022 }
  assert.equal(listing('[Grp] Example Saga (TV) S03 - 20 [720p].mkv', third).verdict, 'verified')
  assert.ok(!listing('[Grp] Example Saga - 3 - 20.mkv', third).conflicts.includes('wrong_episode'))
  assert.ok(!listing('Example Saga - The Final Season 4 S04 - 1080p WEBRip', { ...tv, seasonHint: 4, nextEpisode: 1 }).conflicts.includes('wrong_episode'))
}
// Films: a count the film's own title closes in, beside a film of the head, is its index; a one-episode
// side story is no sibling of a line stating episode 2.
{
  const film = { ...tv, format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, title: 'Example Blade 2: Parting', english: 'Example Blade 2',
    rawSearchTitles: ['Example Blade 2: Parting', 'Example Blade 2'], titles: ['Example Blade 2'],
    relatedTitles: [{ id: 5, relationType: 'PREQUEL', format: 'MOVIE', episodes: 1, titles: ['Example Blade'] }, { id: 6, relationType: 'ALTERNATIVE', format: 'TV', episodes: 12, titles: ['Example Blade'] }] }
  assert.equal(listing('[Grp] Example Blade 2 [BD 1080p].mkv', film).verdict, 'verified')
  const series = { ...tv, nextEpisode: 5, relatedTitles: [{ id: 7, relationType: 'SIDE_STORY', format: 'MOVIE', episodes: 1, year: 2011, titles: ['Example Saga (2011)'] }] }
  assert.equal(listing('[Grp] Example Saga (2011) - 05 [1080p].mkv', series).verdict, 'verified')
}

// ---- review round 13 (strict-title-v36 / strict-file-v43 / audit-target-v28) ---------------------
// Two numbers on each file (`514_(DP045)`): the key is the one both conventions give, none when they part.
{
  const dp = { ...tv, nextEpisode: 42, episodes: 191, absoluteEpisode: 511, mappedEpisode: 42 }
  const root = '[Grp] Example Saga 011-093'
  const files = Array.from({ length: 83 }, (_, i) => ({ path: `${root}/[Grp]Example_Saga_${483 + i}_(ES0${String(i + 11).padStart(2, '0')})_Title.mkv`, length: 4e8 }))
  for (const index of files.keys()) {
    assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, dp, { infoHash: hash, name: root, files }, { selectedFileIndexes: [index] }).verdict, 'verified', String(index))
  }
  const batch = '[Grp] Example Saga [Batch]'
  const plain = Array.from({ length: 12 }, (_, i) => ({ path: `${batch}/[Grp] Example Saga - ${String(i + 1).padStart(2, '0')} [MP4][720].mp4`, length: 4e8 }))
  assert.equal(verifyBenchmarkTorrentManifest({ title: batch, infoHash: hash, isPack: true }, tv, { infoHash: hash, name: batch, files: plain }, { selectedFileIndexes: [2] }).verdict, 'verified', 'tags are no second number')
}
// One number in two folders (`Disc 1/`, `Disc 2/`; two works) is two episodes; `720p/` and `1080p/` copies are one.
{
  const root = '[Grp] Example Saga BD-BOX'
  const discs = ['Disc 1', 'Disc 2'].flatMap((disc) => [1, 2].map((n) => ({ path: `${root}/${disc}/[Grp] Example Saga - 0${n}.mkv`, length: 4e8 })))
  assert.ok(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, { ...tv, nextEpisode: 2 }, { infoHash: hash, name: root, files: discs }, { selectedFileIndexes: [1, 3] })
    .uncertainties.includes('delivery_selected_sibling_group_files'))
  const copies = ['720p', '1080p'].map((q) => ({ path: `${root}/Example Saga [${q}]/[Grp] Example Saga - 02.mkv`, length: 4e8 }))
  assert.ok(!verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, { ...tv, nextEpisode: 2 }, { infoHash: hash, name: root, files: copies }, { selectedFileIndexes: [0, 1] })
    .uncertainties.includes('delivery_selected_sibling_group_files'))
}
// A catalog year on a synonym (`Example Saga (2020)` for `Example Saga Gou`) is not settled by a whole-run pack another work
// of the name could hold (`countClosedPack`).
{
  const gou = { ...tv, title: 'Example Saga Gou', nextEpisode: 1, episodes: 3, rawSearchTitles: ['Example Saga Gou', 'Example Saga (2020)'], titles: ['Example Saga Gou', 'Example Saga (2020)'], year: 2020,
    aliasOwners: [{ key: 'examplesaga|1|1', id: 9, format: 'TV', episodes: 26, year: 1996 }] }
  const root = '[Grp] Example Saga [Batch]'
  const files = [1, 2, 3].map((n) => ({ path: `${root}/[Grp] Example Saga - 0${n}.mkv`, length: 4e8 }))
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, gou, { infoHash: hash, name: root, files }, { selectedFileIndexes: [0] }).verdict, 'verified')
  const own = { ...gou, aliasOwners: [], title: 'Example Saga', rawSearchTitles: ['Example Saga', 'Example Saga (2020)'], titles: ['Example Saga', 'Example Saga (2020)'] }
  assert.equal(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, own, { infoHash: hash, name: root, files }, { selectedFileIndexes: [0] }).verdict, 'verified', 'its primary name')
}
// A name closed in a period the target's titles lack (`Example Saga. - 01`) is another installment's.
assert.ok(listing('[Grp] Example Saga. - 03 (BD 720p).mkv', tv).uncertainties.includes('unproven_title_qualifier'))
assert.equal(listing('[Grp] Example Saga - 03 (BD 720p).mkv', tv).verdict, 'verified')
// A count before the episode marker after any bracket names an installment (`(English Dub) 2 - 03`, `(Alias) II - 03`).
{
  const second = { ...tv, seasonHint: 2, nextEpisode: 3, rawSearchTitles: ['Example Saga 2nd Season'], titles: ['Example Saga 2nd Season'],
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  for (const line of ['[Grp] Example Saga (English Dub) 2 - 03 [1080p].mkv', '[Grp] Example Saga (Example Tale) II - 03 [1080p].mkv']) {
    assert.ok(listing(line, tv).uncertainties.includes('unproven_numeral_name'), line)
  }
  assert.ok(!listing('[Grp] Example Saga (English Dub) 2 - 03 [1080p].mkv', second).uncertainties.includes('unproven_numeral_name'), 'its own season')
}
// `S00E02` and `SP/` hold specials: never a regular key; a spin-off word (`Mini`) names another work.
{
  const root = '[Grp] Example Saga BD Complete'
  const files = ['SP/Example_Saga_S00E02.mp4', 'Season_01/Example_Saga_S01E02.m4v', 'SPs/Example Saga - 02.mkv'].map((path) => ({ path: `${root}/${path}`, length: 4e8 }))
  assert.deepEqual(seasonalManifestDeliverySelection({ ...tv, nextEpisode: 2 }, root, { infoHash: hash, name: root, files }).selectedFileIndexes, [1])
  assert.ok(listing('[Grp] Example Saga Mini - 03 [BD].mkv', tv).conflicts.includes('work_kind_for_series'))
}
// A stated own year names an extra unless an AniDB special or other episode carries the same number (`- 01` beside `O1`).
{
  const ova = { ...tv, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, title: 'Example Saga (2022)', rawSearchTitles: ['Example Saga (2022)'], titles: ['Example Saga (2022)'], year: 2022,
    relatedTitles: [{ id: 9, relationType: 'PREQUEL', format: 'OVA', episodes: 1, year: 2019, titles: ['Example Saga'] }] }
  assert.notEqual(listing('[Grp] Example Saga (2022) - 01 [1080p].mkv', { ...ova, episodeTitles: { own: [], other: [], extras: [1, 2, 3] } }).verdict, 'verified')
  assert.equal(targetCalendarFacts({ format: 'OVA', episodes: 1 }, { episodes: { 1: { title: { en: 'OAD' } }, O1: {}, S2: {} } }, 1).episodeTitles.extras.join(), '1,2')
}

// ---- review round 14 (strict-title-v37 / strict-file-v44 / audit-target-v29) ---------------------
// One work-kind vocabulary: a group's note after the number (`[Bonus]`, `(Unaired)`, a bare `[SP]`), an extra word before an
// episode label (`- Special Episode 1`), a Japanese or Chinese extra word (`総集編`); a note set off as a title stays a title.
{
  for (const line of ['[Grp] Example Saga - 03 [Bonus] [1080p].mkv', '[Grp] Example Saga - 03 (Unaired) [1080p].mkv', '[Grp] Example Saga - 03 [SP] [1080p].mkv']) {
    assert.ok(listing(line, tv).uncertainties.includes('unproven_work_kind'), line)
  }
  assert.ok(listing('[Grp] Example Saga 2 - Special Episode 3 [1080p].mkv', { ...tv, rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'] }).conflicts.includes('work_kind_for_series'))
  assert.ok(listing('[Grp] Example Saga 総集編 - 03 [1080p].mkv', tv).conflicts.includes('work_kind_for_series'))
  assert.equal(listing('[Grp] Example Saga - 03 - Pilot [1080p].mkv', tv).verdict, 'verified', 'an episode titled so')
  assert.equal(listing('[Grp] Example Saga - 03 [Dual Audio main+AAC commentary].mkv', tv).verdict, 'verified', 'a track listing')
  // In a batch the plain file wins; the noted one alone proves nothing.
  const root = '[Grp] Example Saga [BD 1080p]'
  const files = ['- 03 [Bonus]', '- 03', '- 04'].map((n) => ({ path: `${root}/[Grp] Example Saga ${n} [BD 1080p].mkv`, length: 4e8 }))
  assert.deepEqual(seasonalManifestDeliverySelection(tv, root, { infoHash: hash, name: root, files }).selectedFileIndexes, [1])
  assert.notEqual(manifestProof(root, tv, { infoHash: hash, name: root, files: [files[0], files[2]] }).verdict, 'verified')
}
// A folder that names neither the target nor nothing (`Shorts/`, a sequel's `Example Saga 2/`) settles no file; beside the
// target's own folder its duplicate is dropped. Copies (`BD/` and `TV/`, `[GroupA] X/` and `[GroupB] X/`) are one episode.
{
  const s1 = { ...tv, relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga 2'] }] }
  const root = '[Grp] Example Saga Complete [BD 1080p]'
  const file = (folder, n) => ({ path: `${root}/${folder}/[Grp] Example Saga - 0${n} [BD 1080p].mkv`, length: 4e8 })
  for (const folder of ['Shorts', 'Theater', 'Example Saga 2']) {
    assert.notEqual(manifestProof(root, s1, { infoHash: hash, name: root, files: [file('Example Saga', 2), file(folder, 3)] }).verdict, 'verified', folder)
    const both = { infoHash: hash, name: root, files: [file('Example Saga', 3), file(folder, 3)] }
    assert.deepEqual(seasonalManifestDeliverySelection(s1, root, both).selectedFileIndexes, [0], folder)
    assert.equal(manifestProof(root, s1, both).verdict, 'verified', folder)
  }
  for (const [a, b] of [['BD', 'TV'], ['[GroupA] Example Saga', '[GroupB] Example Saga']]) {
    assert.ok(!verifyBenchmarkTorrentManifest({ title: root, infoHash: hash, isPack: true }, s1, { infoHash: hash, name: root, files: [file(a, 3), file(b, 3)] }, { selectedFileIndexes: [0, 1] })
      .uncertainties.includes('delivery_selected_sibling_group_files'), a)
  }
  // `Episode 02.mkv` / `Ep 02.mkv` / `E02.mkv` under the target's folder: the folder names it, no `Example Saga 2`.
  for (const name of ['Episode 0', 'Ep 0', 'E0']) {
    const files = [1, 2, 3].map((n) => ({ path: `Example Saga - Batch/${name}${n}.mkv`, length: 4e8 }))
    assert.equal(manifestProof('Example Saga - Batch', { ...s1, nextEpisode: 2 }, { infoHash: hash, name: 'Example Saga - Batch', files }).verdict, 'verified', name)
  }
}
// A constant tag after the number (`(TV 2)`) is no second numbering.
{
  const root = '[Grp] Example Saga [1080p]'
  const files = [1, 2, 3, 4].map((n) => ({ path: `${root}/[Grp] Example Saga - 0${n} (TV 2)[1080p].mkv`, length: 4e8 }))
  assert.equal(manifestProof(root, tv, { infoHash: hash, name: root, files }).verdict, 'verified')
}
// `Season 1 - 15` states a season and an episode, not a run 1-15; `Example Saga 1 - 01` is the first installment.
{
  const part2 = { ...tv, nextEpisode: 3, mappedEpisode: 15, mappedSeason: 1, rawSearchTitles: ['Example Saga Part 2'], titles: ['Example Saga Part 2'], partHint: 2,
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.equal(listing('[Grp] Example Saga Part 2 Season 1 - 15 [1080p].mkv', part2).episodeSpan, null)
  const second = { ...tv, seasonHint: 2, nextEpisode: 1, rawSearchTitles: ['Example Saga 2nd Season'], titles: ['Example Saga 2nd Season'],
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.ok(listing('[Grp] Example Saga 1 - 01 [1080p].mkv', second).conflicts.includes('wrong_season'))
}
// `(Alias) S2 - 05` is the target's season on a head of its chain (the part before `:`); not on a head naming an installment.
{
  const second = { ...tv, seasonHint: 2, nextEpisode: 5, title: 'Example Saga: Long Subtitle 2nd Season', rawSearchTitles: ['Example Saga: Long Subtitle 2nd Season', 'Example Saga 2nd Season'], titles: ['Example Saga: Long Subtitle 2nd Season', 'Example Saga 2nd Season'],
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga: Long Subtitle'] }] }
  assert.equal(listing('[Grp] Example Saga (Long Subtitle) S2 - 05 [1080p].mkv', second).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga 1st Season (Long Subtitle) S2 - 05 [1080p].mkv', second).verdict, 'verified')
}
// A key TVDB splits into several episodes (key 2 = E2-E4, key 3 at E5) has no TVDB number of its own; a special between is no split.
{
  const rows = { episodes: { 1: { seasonNumber: 1, episodeNumber: 1 }, 2: { seasonNumber: 1, episodeNumber: 2 }, 3: { seasonNumber: 1, episodeNumber: 5 } } }
  assert.equal(mappedEpisodeFromMappings(rows, 2), null)
  assert.equal(mappedEpisodeFromMappings(rows, 1), 1)
  assert.equal(mappedEpisodeFromMappings({ episodes: { ...rows.episodes, 3: { seasonNumber: 1, episodeNumber: 4 }, S1: { seasonNumber: 1, episodeNumber: 3 } } }, 2), 2)
}
// An OVA's whole catalog title proves it on a release of its own era, beside no related extra of the name.
{
  const ova = { ...tv, format: 'OVA', episodes: 2, nextEpisode: 1, latestAired: 2, year: 2015, startAirDate: '2015-09-17T15:00:00.000Z', seasonHint: null,
    title: 'Example Saga OVA', rawSearchTitles: ['Example Saga OVA'], titles: ['Example Saga OVA'],
    relatedTitles: [{ id: 6, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  const line = '[Grp] Example Saga OVA - 01 [1080p].mkv'
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2016-03-01T00:00:00Z' }, ova).verdict, 'verified')
  assert.notEqual(verifyBenchmarkCandidate({ title: line, pubDate: '2021-03-01T00:00:00Z' }, ova).verdict, 'verified', 'years later: a later OVA of the name')
  assert.notEqual(verifyBenchmarkCandidate({ title: line, pubDate: '2016-03-01T00:00:00Z' }, { ...ova, relatedTitles: [...ova.relatedTitles, { id: 7, relationType: 'SEQUEL', format: 'OVA', episodes: 1, titles: ['Example Saga OVA (2021)'] }] }).verdict, 'verified')
}

// ---- review round 15 (strict-title-v38 / strict-file-v45 / audit-target-v30) ---------------------
// ani.zip numbers it gives two keys (a merged pair, a Netflix part filed as one episode) are no key's, and the entry's
// list does not follow AniList's: no absolute or TVDB number is evidence; the prequel-chain count takes the absolute's place.
{
  const merged = { episodes: { 1: { seasonNumber: 2, episodeNumber: 1, absoluteEpisodeNumber: 13 }, 2: { seasonNumber: 2, episodeNumber: 1, absoluteEpisodeNumber: 13 },
    3: { seasonNumber: 2, episodeNumber: 2, absoluteEpisodeNumber: 14 } } }
  // Round 16: the lowest of the sharers keeps the number; only the later sharer loses it.
  assert.equal(mappedEpisodeFromMappings(merged, 1), 1)
  assert.equal(mappedEpisodeFromMappings(merged, 2), null)
  assert.equal(mappedEpisodeFromMappings(merged, 3), null, 'after the pair too')
  assert.equal(absoluteFromMappings(merged, 3), null)
  assert.equal(resolveAbsoluteEpisodeForTarget({ mappings: merged, episode: 3, format: 'TV', episodes: 12, priorPartEpisodes: 12, seasonHint: 2 }), 15)
  assert.equal(resolveAbsoluteEpisodeForTarget({ mappings: merged, episode: 3, format: 'ONA', episodes: 2, priorPartEpisodes: 12, seasonHint: 2 }), null,
    'an extra-format entry ani.zip numbers past its count stays unnumbered')
}
// A pack numbering seasons counts the target's serial prequels before it: a sequel TVDB files in season 1 is not its `Season 1/`.
{
  const sequel = { ...tv, anilistId: 21, nextEpisode: 1, title: 'Example Saga 2', rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'], mappedEpisode: 13, mappedSeason: 1,
    relatedTitles: [{ id: 20, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  const root = '[Grp] Example Saga (Season 1+2) [BD 1080p]'
  const files = ['Season 1/Example Saga - 01.mkv', 'Season 1/Example Saga - 02.mkv', 'Season 2/Example Saga - 01.mkv', 'Season 2/Example Saga - 02.mkv']
    .map((p) => ({ path: `${root}/${p}`, length: 4e8 }))
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, sequel, { infoHash: hash, name: root, files }, { selectedFileIndexes: [0] }).verdict, 'verified')
  // The span is the pack's, not a sibling's name (`Season 1+2` read as `Example Saga 2`).
  const first = { ...tv, nextEpisode: 1, relatedTitles: [{ id: 21, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga 2'] }] }
  assert.ok(!listing(root, first).conflicts.some((c) => c.startsWith('wrong_sibling')))
}
// A folder or package naming an installment by a count or words the target lacks (`Example Saga 3/`, `Example Saga San/`) holds
// that installment; one naming the target's own season settles its head-only files.
{
  const root = '[Grp] Example Saga [BD 1080p]'
  const files = ['Example Saga/Example Saga - 03.mkv', 'Example Saga 3/Example Saga - 03.mkv'].map((p) => ({ path: `${root}/${p}`, length: 4e8 }))
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, tv, { infoHash: hash, name: root, files }, { selectedFileIndexes: [1] }).verdict, 'verified')
  assert.deepEqual(seasonalManifestDeliverySelection(tv, root, { infoHash: hash, name: root, files }).selectedFileIndexes, [0])
  const third = ['01', '02', '03'].map((n) => ({ path: `Example Saga San/Example Saga - ${n}.mkv`, length: 4e8 }))
  assert.ok(manifestProof('Example Saga San', tv, { infoHash: hash, name: 'Example Saga San', files: third }).uncertainties.includes('manifest_unproven_work_context_identity'))
  const second = { ...tv, anilistId: 22, seasonHint: 2, title: 'Example Saga 2nd Season', rawSearchTitles: ['Example Saga 2nd Season'], titles: ['Example Saga 2nd Season'],
    relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  const own = ['01', '02', '03'].map((n) => ({ path: `Example Saga 2nd Season/Example Saga - ${n}.mkv`, length: 4e8 }))
  assert.equal(manifestProof('Example Saga 2nd Season', second, { infoHash: hash, name: 'Example Saga 2nd Season', files: own }).verdict, 'verified')
}
// An extra's catalog title proves it in its era only spelled whole: another kind's word beside it (`Movie Special`) names another work.
{
  const specials = { ...tv, format: 'SPECIAL', episodes: 2, nextEpisode: 1, latestAired: 2, year: 2015, startAirDate: '2015-09-17T15:00:00.000Z', seasonHint: null,
    title: 'Example Saga Specials', rawSearchTitles: ['Example Saga Specials'], titles: ['Example Saga Specials'],
    relatedTitles: [{ id: 6, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga Specials - 01 [1080p].mkv', pubDate: '2016-03-01T00:00:00Z' }, specials).verdict, 'verified')
  for (const line of ['[Grp] Example Saga Movie Special - 01 [1080p].mkv', '[Grp] Example Saga OVA Specials - 01 [1080p].mkv']) {
    assert.notEqual(verifyBenchmarkCandidate({ title: line, pubDate: '2016-03-01T00:00:00Z' }, specials).verdict, 'verified', line)
  }
}
// A name matched by its Latin letters whose other letters state a season names the target only beside a stated season.
{
  const third = { ...tv, seasonHint: 3, title: 'Example Saga: New Arc', rawSearchTitles: ['Example Saga: New Arc', 'Example Saga 新石紀（第三季）'], titles: ['Example Saga: New Arc', 'Example Saga 新石紀（第三季）'] }
  assert.ok(listing('[Grp] Example Saga - 03 [1080p].mkv', third).uncertainties.includes('unproven_missing_release_season'))
}
// The extras vocabulary covers storyboards, credits sequences, music and promotional cuts; a version of the episode is none.
{
  for (const word of ['Storyboard', 'Textless', 'Opening', 'Karaoke', 'Music Video', 'Yokoku']) {
    assert.notEqual(listing(`[Grp] Example Saga - 03 (${word}) [1080p].mkv`, tv).verdict, 'verified', word)
  }
  assert.equal(listing('[Grp] Example Saga - 03 (Uncut) [1080p].mkv', tv).verdict, 'verified')
}
// An extra in its franchise's pack: its own named file settles the pack line, and delivery takes it over the series' file.
{
  const ova = { ...tv, anilistId: 30, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, extrasParentSeasonHint: 1, year: 2015, startAirDate: '2015-09-17T15:00:00.000Z',
    title: 'Example Saga OVA', rawSearchTitles: ['Example Saga OVA'], titles: ['Example Saga OVA'],
    relatedTitles: [{ id: 1, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  for (const name of ['[Grp] Example Saga [BD 1080p]', '[Grp] Example Saga + OVA [BD 1080p]']) {
    const files = ['Example Saga/[Grp] Example Saga - 01.mkv', 'Example Saga/[Grp] Example Saga - 02.mkv', 'Extras/[Grp] Example Saga OVA - 01.mkv']
      .map((p) => ({ path: `${name}/${p}`, length: 4e8 }))
    const manifest = { infoHash: hash, name, files }
    assert.deepEqual(seasonalManifestDeliverySelection(ova, name, manifest).selectedFileIndexes, [2], name)
    assert.equal(verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, pubDate: '2016-03-01T00:00:00Z' }, ova, manifest,
      seasonalManifestDeliverySelection(ova, name, manifest)).verdict, 'verified', name)
  }
}
// `(Alias) S<k>` on a sequel's own counted title; a second number no convention reads is a tag; `[YYYY]` of the target's year.
{
  const second = { ...tv, anilistId: 23, seasonHint: 2, title: 'Example Saga II', english: 'Example Story II', rawSearchTitles: ['Example Saga II', 'Example Story II'],
    titles: ['Example Saga II', 'Example Story II'], relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.equal(listing('[Grp] Example Saga II (Example Story II) S2 - 03 [1080p].mkv', second).verdict, 'verified')
  const root = '[Grp] Example Saga [BD 1080p]'
  const files = Array.from({ length: 12 }, (_, i) => ({ path: `${root}/Example Saga - ${String(i + 1).padStart(2, '0')} (${i + 25}) [1080p].mkv`, length: 4e8 }))
  // r17: for a first installment (no prequel shown) a count past its own run is a later installment's, not a tag.
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, tv, { infoHash: hash, name: root, files }, { selectedFileIndexes: [2] }).verdict, 'verified')
  const remake = { ...tv, relatedTitles: [{ id: 9, relationType: 'ALTERNATIVE', format: 'TV', episodes: 24, year: 1980, titles: ['Example Saga'] }] }
  assert.notEqual(listing('[Grp] Example Saga - 03 [1080p].mkv', remake).verdict, 'verified')
  assert.equal(listing('[Grp] Example Saga [2011] - 03 [1080p].mkv', remake).verdict, 'verified')
}
// A film's counted synonym (`Example Saga Movie 2`) is its own name when the count is its installment.
{
  const film = { ...tv, format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, absoluteEpisode: 2,
    title: 'Example Saga: Second Chapter', rawSearchTitles: ['Example Saga: Second Chapter', 'Example Saga Movie 2'], titles: ['Example Saga: Second Chapter', 'Example Saga Movie 2'],
    relatedTitles: [{ id: 40, relationType: 'PREQUEL', format: 'MOVIE', episodes: 1, titles: ['Example Saga: First Chapter'] }] }
  assert.equal(listing('[Grp] Example Saga Movie 2 [BD 1080p].mkv', film).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga Movie 3 [BD 1080p].mkv', film).verdict, 'verified')
}
// ---- review round 16 (strict-title-v39 / strict-file-v46 / audit-target-v31) ---------------------
// A folder repeating the file's name (`Show 1-3 (BDRip)/Show - 02`) settles the head only: a file naming a related work's whole
// title keeps its alias doubt for the sequel that title is part of.
{
  const brotherhood = { ...tv, anilistId: 31, nextEpisode: 2, title: 'Example Saga: Brotherhood', rawSearchTitles: ['Example Saga: Brotherhood', 'Example Saga'],
    titles: ['Example Saga: Brotherhood', 'Example Saga'], relatedTitles: [{ id: 30, relationType: 'ALTERNATIVE', format: 'TV', episodes: 51, titles: ['Example Saga'] }] }
  const root = '[Grp] Example Saga 1-3 (BDRip 960x720 HEVC 10bit FLAC)'
  const files = ['02', '01v2', '03'].map((n) => ({ path: `${root}/[Grp] Example Saga - ${n} (BDRip 960x720 HEVC 10bit FLAC) [00288082].mkv`, length: 4e8 }))
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, brotherhood, { infoHash: hash, name: root, files }, { selectedFileIndexes: [0] }).verdict, 'verified')
}
// An extra's file noted as something beside its episode (`(Making)`, `Interview`) gives way to its plain episode file.
{
  const ova = { ...tv, format: 'OVA', episodes: 2, nextEpisode: 1, latestAired: 2, seasonHint: null, title: 'Example Saga OVA', rawSearchTitles: ['Example Saga OVA'],
    titles: ['Example Saga OVA'], relatedTitles: [{ id: 1, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  const name = '[Grp] Example Saga OVA [BD 1080p]'
  const files = ['Example Saga OVA - 01 (Making).mkv', 'Example Saga OVA - 01.mkv', 'Example Saga OVA - 01 (Interview).mkv'].map((p) => ({ path: `${name}/${p}`, length: 4e8 }))
  assert.deepEqual(seasonalManifestDeliverySelection(ova, name, { infoHash: hash, name, files }).selectedFileIndexes, [1])
}
// A second number running on by the target's whole count (or with a direct sequel's) is the later installment's: no key.
// The target's own continuous number (after its prequel) is its own.
{
  const first = { ...tv, nextEpisode: 3, relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga 2'] }] }
  assert.notEqual(listing('[Grp] Example Saga - 03 (15) [1080p].mkv', first).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga - 03 (27) [1080p].mkv', first).verdict, 'verified')
  const root = '[Grp] Example Saga [BD 1080p]'
  const files = ['01 (13)', '02 (14)', '03 (15)'].map((n) => ({ path: `${root}/Example Saga - ${n}.mkv`, length: 4e8 }))
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, first, { infoHash: hash, name: root, files }, { selectedFileIndexes: [2] }).verdict, 'verified')
  const second = { ...tv, anilistId: 2, seasonHint: 2, nextEpisode: 1, absoluteEpisode: 13, title: 'Example Saga 2', rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'],
    relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.equal(listing('[Grp] Example Saga S2 - 01 (13) [1080p].mkv', second).verdict, 'verified')
}
// A key TVDB numbers ahead of AniList (segment numbering) has no TVDB number a release states; a lone merged premiere keeps AniList's.
{
  const segments = { episodes: { 1: { seasonNumber: 1, episodeNumber: 1 }, 2: { seasonNumber: 1, episodeNumber: 4 }, 3: { seasonNumber: 1, episodeNumber: 7 } } }
  assert.equal(sceneNumberingFromMappings(segments, 3)?.shift, 'drift')
  const premiere = { episodes: { 1: { seasonNumber: 1, episodeNumber: 1 }, 2: { seasonNumber: 1, episodeNumber: 1 }, 3: { seasonNumber: 1, episodeNumber: 2 } } }
  assert.notEqual(sceneNumberingFromMappings(premiere, 2)?.shift, 'drift')
  const target = { ...tv, nextEpisode: 3, sceneNumbering: sceneNumberingFromMappings(segments, 3) }
  assert.notEqual(listing('[Grp] Example Saga - S01E03 [1080p].mkv', target).verdict, 'verified')
  assert.ok(!listing('[Grp] Example Saga - S01E07 [1080p].mkv', target).conflicts.includes('wrong_episode'))
}
// Package names: a bracketed part or cour count, an own title in brackets, a `+`/`&` listing of other installments only.
{
  const files = (name) => ['01', '02', '03'].map((n) => ({ path: `${name}/Example Saga - ${n}.mkv`, length: 4e8 }))
  for (const name of ['Example Saga (Part 2)', 'Example Saga (Cour 2)', 'Example Saga 2&3', 'Example Saga 2+OVA']) {
    assert.notEqual(manifestProof(name, tv, { infoHash: hash, name, files: files(name) }).verdict, 'verified', name)
  }
  const bracketed = { ...tv, title: '[Example Saga]', rawSearchTitles: ['[Example Saga]', 'Example Saga'], titles: ['[Example Saga]', 'Example Saga'] }
  const name = '[Grp] [Example Saga] III [BD 1080p]'
  assert.notEqual(manifestProof(name, bracketed, { infoHash: hash, name, files: files(name) }).verdict, 'verified')
  assert.equal(manifestProof('Example Saga S1 & S2', tv, { infoHash: hash, name: 'Example Saga S1 & S2', files: files('Example Saga S1 & S2') }).verdict, 'verified')
}
// A Latin title followed by words in another script none of the target's titles spell names another work of the franchise.
{
  const native = { ...tv, nativeTitles: ['エグザンプル'] }
  assert.notEqual(listing('[Grp] Example Saga 劇場版 エグザンプル - 01 [1080p].mkv', native).verdict, 'verified')
  assert.equal(listing('[Grp] Example Saga エグザンプル - 03 [1080p].mkv', native).verdict, 'verified')
}
// ---- review round 16 fix pass 2 (strict-title-v40 / strict-file-v47 / audit-target-v32) ---------------------
// A year equal to the target's own premiere year, a release published while the target's episode aired, and a
// year naming the target's own line on a line that places it settle a shared name; another version's year does not.
{
  const remake = { ...tv, anilistId: 60, title: 'Example Saga (2014)', rawSearchTitles: ['Example Saga (2014)', 'Example Saga'], titles: ['Example Saga (2014)', 'Example Saga'],
    year: 2014, relatedTitles: [{ id: 61, relationType: 'ALTERNATIVE', format: 'TV', episodes: 48, year: 2001, titles: ['Example Saga'] }] }
  assert.equal(yearNamesOwnLine(remake, 2001, { season: 2 }), false, 'an alternative version is no prequel')
  assert.ok(explicitTitleYears('Example Saga (2014) - 03').includes(2014))
  const aired = { ...remake, episodeAirDate: '2014-04-12T15:00:00.000Z' }
  assert.equal(publishedWhileAiring(aired, Date.parse('2014-04-14T00:00:00Z')), true)
  assert.equal(publishedWhileAiring(aired, Date.parse('2016-04-14T00:00:00Z')), false)
  assert.equal(ownerOffAirAt({ year: 2001, episodes: 48, format: 'TV', relationType: 'ALTERNATIVE' }, Date.parse('2014-04-14T00:00:00Z')), true)
  assert.equal(ownerOffAirAt({ year: 2001, episodes: 48, format: 'TV', relationType: 'PREQUEL' }, Date.parse('2014-04-14T00:00:00Z')), false, 'never the own chain')
  const sequel = { ...tv, anilistId: 62, year: 2021, seasonHint: 3, nextEpisode: 1, absoluteEpisode: 51,
    relatedTitles: [{ id: 63, relationType: 'PREQUEL', format: 'TV', episodes: 25, year: 2020, titles: ['Example Saga 2nd Season'] }] }
  assert.equal(yearNamesOwnLine(sequel, 2019, { season: 3 }), true)
  assert.equal(yearNamesOwnLine(sequel, 2019, { season: 2 }), false, 'a season other than the target own')
  assert.equal(yearNamesOwnLine(sequel, 2001, { season: 3 }), false, 'a generation before the prequel')
  assert.equal(yearNamesOwnLine(sequel, 2019, { episode: 51 }), true, 'the continuous number past the prequel')
}
// `Show (2019) 011`: the number right after the name's year bracket is the episode.
{
  const dated = { ...tv, title: 'Example Saga (2019)', rawSearchTitles: ['Example Saga (2019)'], titles: ['Example Saga (2019)'], year: 2019, nextEpisode: 11, episodes: 147 }
  assert.equal(listing('[Grp] Example Saga (2019) 011 (720p) [C58DAF18].mkv', dated).verdict, 'verified')
  assert.ok(listing('[Grp] Example Saga (2019) 012 (720p) [C58DAF18].mkv', dated).conflicts.includes('wrong_episode'))
}
// Keys sharing an ani.zip number: the lowest keeps it, the later sharers lose it; a broadcast slot's lowest key carries the slot's
// (round 38 fix pass 3: every key of a slot carrying it delivered every weekly slot release at the slot's later key, 120 real gate rows).
{
  const slots = { episodes: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, { seasonNumber: 1, episodeNumber: Math.floor(i / 2) + 1, absoluteEpisodeNumber: Math.floor(i / 2) + 1 }])) }
  const media = { format: 'ONA', episodes: 8, relations: { edges: [] } }
  assert.equal(ownMappedEpisode(slots, 3, media), 2)
  assert.equal(ownMappedEpisode(slots, 4, media), null)
  const premiere = { episodes: { 1: { seasonNumber: 1, episodeNumber: 1 }, 2: { seasonNumber: 1, episodeNumber: 1 }, 3: { seasonNumber: 1, episodeNumber: 2 } } }
  assert.equal(mappedEpisodeFromMappings(premiere, 1), 1)
  assert.equal(mappedEpisodeFromMappings(premiere, 2), null)
  assert.equal(ownMappedEpisode(premiere, 3, { format: 'TV', episodes: 3, relations: { edges: [] } }), null, 'a lone merged premiere keeps AniList numbers')
  // Numbers running backwards or skipping are no broadcast slots (`1, 2, 3, 4, 2, 2, 2, 2, 5, 5, 5, 5`).
  const garbage = { episodes: Object.fromEntries([1, 2, 3, 4, 2, 2, 2, 2, 5, 5, 5, 5].map((n, i) => [i + 1, { seasonNumber: 1, episodeNumber: n }])) }
  assert.equal(ownMappedEpisode(garbage, 9, { format: 'TV', episodes: 12, relations: { edges: [] } }), null)
  // A run of numbers pairs AniList's keys: the slot's number is none of them.
  const neet = { ...tv, format: 'ONA', nextEpisode: 13, episodes: 24, mappedEpisode: 7 }
  assert.notEqual(listing('[Grp] Example Saga S01E07-E08 1080p WEB-DL.mkv', neet).verdict, 'verified')
}
// ---- review round 16 fix pass 3 (strict-title-v41 / strict-file-v48 / audit-target-v33) ---------------------
// One romanized name with and without its long vowels, and either spelling of the object particle.
{
  const pirates = { ...tv, rawSearchTitles: ['Mouretsu Pirates'], titles: ['Mouretsu Pirates'] }
  assert.equal(listing('[Grp] Moretsu Pirates - 03 [720p].mkv', pirates).verdict, 'verified')
  const particle = { ...tv, rawSearchTitles: ['Koi wo Suru Saga'], titles: ['Koi wo Suru Saga'] }
  assert.equal(listing('[Grp] Koi o Suru Saga - 03 [720p].mkv', particle).verdict, 'verified')
  assert.notEqual(listing('[Grp] Moretsu Pilots - 03 [720p].mkv', pirates).verdict, 'verified', 'another word is no spelling')
}
// A long title's main name before its subtitle colon names the target, unless a related work answers to it.
{
  const long = { ...tv, rawSearchTitles: ['Example Saga: The Long Subtitle of It'], titles: ['Example Saga: The Long Subtitle of It'] }
  assert.equal(listing('[Grp] Example Saga - 03 [1080p].mkv', long).verdict, 'verified')
  const franchise = { ...long, relatedTitles: [{ id: 70, relationType: 'SIDE_STORY', format: 'TV', episodes: 12, year: 2010, titles: ['Example Saga'] }] }
  assert.notEqual(listing('[Grp] Example Saga - 03 [1080p].mkv', franchise).verdict, 'verified', 'the franchise name of another work')
  const later = { ...long, seasonHint: 2, relatedTitles: [{ id: 71, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2010, titles: ['Example Saga: First Arc'] }] }
  assert.notEqual(listing('[Grp] Example Saga - 03 [1080p].mkv', later).verdict, 'verified', 'a sequel bare main name is the first season')
  assert.equal(listing('[Grp] Example Saga S2 - 03 [1080p].mkv', later).verdict, 'verified', 'its own season of the main name')
}
// A film's subtitle is its name, so its head is no main name of its own; nor is a related work's subtitle an episode title.
{
  const film = { ...tv, format: 'MOVIE', nextEpisode: 1, episodes: 1, rawSearchTitles: ['Example Saga: Harmony'], titles: ['Example Saga: Harmony'] }
  assert.notEqual(listing('Example.Saga.1080p.BluRay.x264-GRP.mkv', film).verdict, 'verified')
  const parade = { ...tv, nextEpisode: 2, episodes: 25, relatedTitles: [{ id: 73, relationType: 'SIDE_STORY', format: 'MOVIE', episodes: 1, year: 2015, titles: ['Example Saga: The Enchanted Parade'] }] }
  assert.notEqual(listing('[Grp] Example Saga 2 - The Enchanted Parade [BD 1080p].mkv', parade).verdict, 'verified', 'the second film')
  assert.equal(listing('[Grp] Example Saga 02 - A New Day [BD 1080p].mkv', parade).verdict, 'verified')
}
// Two names of the target one after the other; a number closing the name before an episode title; a spaced version.
{
  const bilingual = { ...tv, rawSearchTitles: ['Shinsekai Saga', 'From the New Saga'], titles: ['Shinsekai Saga', 'From the New Saga'] }
  assert.equal(listing('[Grp] Shinsekai Saga - From the New Saga - 03 [1080p].mkv', bilingual).verdict, 'verified')
  assert.notEqual(listing('[Grp] Shinsekai Saga - Another Saga - 03 [1080p].mkv', bilingual).verdict, 'verified')
  assert.equal(listing('[Grp] Example Saga 03 SUB - The Episode Title (480p).mkv', tv).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga 0083 - Stardust - 03 (480p).mkv', tv).verdict, 'verified', 'a number past the count is the name')
  assert.ok(listing('[Grp] Example Saga - 03 & 04 - Batch [720p].mkv', tv).conflicts.length === 0, 'a listing is no name closed by its last number')
  assert.equal(listing('[Grp] Example Saga - 03 v2 (WEB 1080p) [5BDAC4A3].mkv', tv).verdict, 'verified')
  assert.equal(listing('[Grp] Example Saga 03[VFR-HD] [608C0E53].mkv', tv).verdict, 'verified')
}
// A first key TVDB files as a special before its S01E01 is the episode a group numbers 00.
{
  const prologue = { ...tv, nextEpisode: 1, sceneNumbering: { season: 0, episode: 1, sameNumberKey: 2, sameNumberSeason: 1, sameNumberAirDate: '2017-10-13T15:00:00.000Z', shift: 'special' } }
  assert.equal(listing('[Grp] Example Saga - 00 [480p].mkv', prologue).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga - 00 [480p].mkv', { ...tv, nextEpisode: 1 }).verdict, 'verified', 'no prologue key')
}
// A part named by a title of its own: no restart of the prior cour.
{
  const arc = { ...tv, rawSearchTitles: ['Example Saga Part 5: Golden Arc', 'Example Saga: Golden Arc'], titles: ['Example Saga Part 5: Golden Arc', 'Example Saga: Golden Arc'],
    nextEpisode: 39, episodes: 39, relatedTitles: [{ id: 72, relationType: 'PREQUEL', format: 'TV', episodes: 39, year: 2016, titles: ['Example Saga Part 4: Diamond Arc'] }] }
  assert.equal(listing('[Grp] Example Saga - Golden Arc - 39 [1080p].mkv', arc).verdict, 'verified')
  assert.ok(listing('[Grp] Example Saga - 39 [1080p].mkv', arc).uncertainties.includes('unproven_part_restart_episode'))
}
// ---- review round 17 fix pass 1 (strict-title-v42 / strict-file-v49 / audit-target-v33) ---------------------
// `<Name> N - <words>`: a season numeral, another work's name with its number, or a label or kind word after the dash
// is no episode title; a padded number with an episode's own title still is.
{
  const sequel = { ...tv, nextEpisode: 2, relatedTitles: [{ id: 80, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2013, titles: ['Example Saga 2'] }] }
  assert.notEqual(listing('[Grp] Example Saga 2 - World Purge OVA [BD 720p].mkv', sequel).verdict, 'verified', 'the sequel OVA')
  assert.notEqual(listing('[FFF] Example Saga 2 - ED01 [BD][1080p-FLAC][11B530AC].mkv', sequel).verdict, 'verified', 'a creditless ending')
  assert.notEqual(listing('Example Saga 3 - First Arc S01E02 1080p WEB.mkv', { ...tv, nextEpisode: 3 }).verdict, 'verified', 'an episode label after the dash')
  assert.equal(listing('[Grp] Example Saga 02 - The Dew God Shrine [1080p].mkv', sequel).verdict, 'verified', 'a padded episode with its title')
  const numbered = { ...tv, nextEpisode: 2, relatedTitles: [{ id: 81, relationType: 'SPIN_OFF', format: 'TV', episodes: 50, year: 2000, titles: ['Example Saga 02'] }] }
  assert.notEqual(listing('[Grp] Example Saga 02 - The Beginning [1080p].mkv', numbered).verdict, 'verified', 'another work named with the number')
}
// A disc's bonus features are notes beside an extra's feature (`Documentary`, `Easter Egg`, `Menu`), never its episode.
{
  const ova = { ...tv, format: 'OVA', nextEpisode: 1, episodes: 1, year: 1987, rawSearchTitles: ['Example Saga OVA'], titles: ['Example Saga OVA'] }
  const files = ['Example Saga OVA (1987) - DVD Easter Egg (BD 480p).mkv', 'Example Saga OVA (1987) (BD 1080p).mkv',
    'Example Saga OVA (1987) - Weapons Documentary (BD 480p).mkv', 'Example Saga OVA (1987) - Menu (BD 1080p).mkv']
  const manifest = { files: files.map((path, i) => ({ path, length: i === 1 ? 2e9 : 1e8 })) }
  assert.deepEqual(seasonalManifestDeliverySelection(ova, 'Example Saga OVA (1987) (BD 1080p)', manifest).selectedFileIndexes, [1])
}
// A disc rip's date places no airing; a first installment's second count past its own run is a later installment's.
{
  const aired = { ...tv, episodeAirDate: '2014-04-12T15:00:00.000Z' }
  assert.equal(publishedWhileAiring(aired, Date.parse('2014-04-14T00:00:00Z'), '[Grp] Example Saga - 03 [BD 1080p].mkv'), false, 'a disc rip')
  assert.equal(publishedWhileAiring(aired, Date.parse('2014-04-14T00:00:00Z'), '[Grp] Example Saga - 03 (DVD 480p).mkv'), false, 'a DVD rip')
  assert.equal(publishedWhileAiring(aired, Date.parse('2014-04-14T00:00:00Z'), '[Grp] Example Saga - 03 [1080p].mkv'), true)
  assert.ok(listing('[Grp] Example Saga - 03 (25) [1080p].mkv', tv).uncertainties.includes('unproven_stated_numbering'), 'no chain shown')
  const later = { ...tv, seasonHint: 2, relatedTitles: [{ id: 82, relationType: 'PREQUEL', format: 'SPECIAL', episodes: 1, year: 2010, titles: ['Example Saga Special'] }] }
  assert.ok(!listing('[Grp] Example Saga - 03 (40) [1080p].mkv', later).uncertainties.includes('unproven_stated_numbering'), 'a later installment: a tag')
}
// The romanized fold reads a spelling, never past a related work titled with the line's name as written.
{
  const folded = { ...tv, rawSearchTitles: ['Saiyuki Saga'], titles: ['Saiyuki Saga'],
    relatedTitles: [{ id: 83, relationType: 'SIDE_STORY', format: 'OVA', episodes: 2, year: 1999, titles: ['Saiyuuki Saga'] }] }
  assert.ok(listing('[Grp] Saiyuuki Saga - 02 [1080p].mkv', { ...folded, nextEpisode: 2 }).uncertainties.includes('unproven_alias_ownership'))
  assert.equal(listing('[Grp] Saiyuki Saga - 03 [1080p].mkv', folded).verdict, 'verified')
}
// A film's supplements by their own names (`- Documentary`, `[Menu]`) give way to its one feature.
{
  const film = { ...tv, format: 'MOVIE', nextEpisode: 1, episodes: 1, latestAired: 1, year: 2002, rawSearchTitles: ['Example Saga the Movie'], titles: ['Example Saga the Movie'] }
  const name = 'Example Saga the Movie (2002) (BD 1080p)'
  const files = ['Example Saga the Movie (2002) - DVD Easter Egg (BD 480p).mkv', 'Example Saga the Movie (2002) (BD 1080p).mkv',
    'Example Saga the Movie (2002) - Weapons Documentary (BD 480p).mkv'].map((p, i) => ({ path: `${name}/${p}`, length: i === 1 ? 2e9 : 1e8 }))
  assert.deepEqual(seasonalManifestDeliverySelection(film, name, { infoHash: hash, name, files }, { candidate: { title: name, infoHash: hash } }).selectedFileIndexes, [1])
}
// The airing fingerprint: a weekly release of a later season, by its key or its count on from the prequel, published the
// week the key aired, is that episode; not a disc rip, not once the next key aired, not while a series of the name airs.
{
  const rows = {}
  for (let k = 1; k <= 12; k++) {
    rows[k] = { airDate: new Date(Date.UTC(2017, 9, 7) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10), absoluteEpisodeNumber: 22 + k, seasonNumber: 2, episodeNumber: k }
  }
  const facts = weeklyReleaseFacts({ episodes: rows }, 4)
  assert.deepEqual(facts.numbers, [4, 26])
  assert.equal(facts.until, new Date(Date.parse(episodeRowAirDate(rows[5])) - 864e5).toISOString(), 'a day before the next key')
  assert.equal(weeklyReleaseFacts({ episodes: { ...rows, 4: { ...rows[4], airdate: '2017-11-20' } } }, 4), null, 'the sources disagree on its date')
  assert.deepEqual(weeklyReleaseFacts({ episodes: { ...rows, 26: { airDate: '2018-04-01' } } }, 4).numbers, [4], 'a key carrying the count on')
  const s2 = { ...tv, anilistId: 2, nextEpisode: 4, seasonHint: 2, mappedSeason: 2, absoluteEpisode: 26, year: 2017, episodes: 12,
    episodeAirDate: episodeRowAirDate(rows[4]), weeklyRelease: facts,
    relatedTitles: [{ id: 3, relationType: 'PREQUEL', format: 'TV', episodes: 22, year: 2016, titles: ['Example Saga'] }] }
  const week = Date.parse(rows[4].airDate) + 864e5
  const doubt = (line, episode, at = week, target = s2) => weeklyAiringDoubt(target, { lines: [line], episode, season: null }, at)
  assert.equal(doubt('[Grp] Example Saga - 26 [1080p].mkv', 26), null, 'its count on from the prequel')
  assert.equal(doubt('[Grp] Example Saga - 04 [1080p].mkv', 4), null, 'its key')
  assert.equal(doubt('[Grp] Example Saga - 04 [BD 1080p].mkv', 4), 'not_weekly')
  assert.equal(doubt('[Grp] Example Saga - 04 [1080p].mkv', 4, week + 7 * 864e5), 'window', 'the next key had aired')
  assert.equal(doubt('[Grp] Example Saga - 05 [1080p].mkv', 5), 'number_shared')
  assert.equal(doubt('[Grp] Example Saga (2009) - 04 [1080p].mkv', 4), 'year')
  const shorts = { ...s2, aliasOwners: [{ key: 'examplesaga|1|1', id: 4, format: 'ONA', episodes: 12, year: 2017 }] }
  assert.equal(doubt('[Grp] Example Saga - 26 [1080p].mkv', 26, week, shorts), 'on_air', 'a series of the name may count on too')
  assert.equal(doubt('[Grp] Example Saga - 04 [1080p].mkv', 4, week, shorts), 'on_air')
  // The second season answering to its prequel's name: `- 04` is no proof of which season by the name alone.
  const file = '[Grp] Example Saga - 04 [1080p].mkv'
  const manifest = { infoHash: hash, name: file, files: [{ path: file, length: 5e8 }] }
  const proof = (at) => verifyBenchmarkTorrentManifest({ title: file, infoHash: hash, pubDate: new Date(at).toISOString() }, s2, manifest, { selectedFileIndexes: [0] })
  assert.equal(proof(week).verdict, 'verified')
  assert.equal(proof(week).settled.by, 'airing')
  assert.notEqual(proof(week + 30 * 864e5).verdict, 'verified', 'a late release')
  // A file named for another work, listed under the target's name, is that work's whatever week it went out.
  const other = 'Other Show S02E04 1080p WEB-DL-GRP.mkv'
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: `${other} (Example Saga)`, infoHash: hash, pubDate: new Date(week).toISOString() }, s2,
    { infoHash: hash, name: other, files: [{ path: other, length: 5e8 }] }, { selectedFileIndexes: [0] }).verdict, 'verified', 'a file named for another work')
  // A file named in another script, or repeating a listing no reading matched to a name and naming nothing else of the
  // target's, names no other work.
  const named = (title, path) => verifyBenchmarkTorrentManifest({ title, infoHash: hash, pubDate: new Date(week).toISOString() }, s2,
    { infoHash: hash, name: path, files: [{ path, length: 5e8 }] }, { selectedFileIndexes: [0] })
  assert.equal(named('[Grp] 示例传奇 / Example Saga - 04 [1080p]', '[Grp] 示例传奇 - 04 [1080p].mkv').settled?.by, 'airing', 'another script')
  assert.equal(named('[Grp] Exemplar Sagas - 04 [1080p] [Multi-Subs]', '[Grp] Exemplar Sagas - 04 [1080p].mkv').settled?.by, 'airing', 'the listing repeated')
  assert.notEqual(named('[Grp] Exemplar Sagas - 04 [1080p] (Example Saga)', '[Grp] Exemplar Sagas - 04 [1080p].mkv').verdict, 'verified', 'the listing names the target beside')
}
// A part's name: a synonym closing a primary name by a count no season or part of the target is (`Show 3` beside `Show`),
// or a member's name of an anthology (as many names sharing no word with its own as it has episodes): a number after it
// counts that part's episodes, never the target's.
{
  const parts = { ...tv, anilistId: 7, format: 'ONA', seasonHint: null, title: 'Fastening Saga', rawSearchTitles: ['Fastening Saga', 'Fastening Saga 3'], titles: ['Fastening Saga', 'Fastening Saga 3'], nextEpisode: 1, episodes: 8 }
  assert.ok(listing('[Grp] Fastening Saga 3 - 01 [1080p].mkv', parts).uncertainties.includes('unproven_part_name_episode'))
  assert.equal(listing('[Grp] Fastening Saga - 01 [1080p].mkv', parts).verdict, 'verified', 'the primary name')
  const members = ['Dragon Dentist', 'Hill Climb Girl', 'Carnage', 'Robot on the Road']
  const showcase = { ...tv, anilistId: 8, format: 'ONA', title: 'Animator Expo', rawSearchTitles: ['Animator Expo', ...members], titles: ['Animator Expo', ...members], nextEpisode: 1, episodes: 4 }
  assert.ok(listing('[Grp] Carnage - 01 [1080p].mkv', showcase).uncertainties.includes('unproven_part_name_episode'))
  assert.equal(listing('[Grp] Carnage - 01 [1080p].mkv', { ...showcase, episodes: 12 }).verdict, 'verified', 'names of a longer work')
}
// Of several files proving the key, the one stating it alone and named by the target is delivered: not a range clip, nor
// a file named for another title proven only by its folder.
{
  const name = '[Grp] Example Saga [BD]'
  const files = ['[Grp] Example Saga - 03 [BD].mkv', '[Grp] Example Saga - 01-12 [BD].mkv', '[Grp] Example Saga - 01 [BD].mkv'].map((p, i) => ({ path: `${name}/${p}`, length: i === 1 ? 1e7 : 1e9 }))
  assert.deepEqual(seasonalManifestDeliverySelection(tv, name, { infoHash: hash, name, files }, { candidate: { title: name, infoHash: hash } }).selectedFileIndexes, [0])
}
// A key's own episode title beside its number names it, whenever it went out; another key's never does.
{
  const titled = { ...tv, nextEpisode: 2, episodeTitles: { own: ['amessagefromtheunknown'], other: ['awomanwhoburnslikepaper'] } }
  const proof = (title, target = titled) => verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target,
    { infoHash: hash, name: title, files: [{ path: title, length: 5e8 }] }, { selectedFileIndexes: [0] })
  const own = '[Grp] 02 - A Message from the Unknown [480p].mkv'
  assert.notEqual(proof(own, { ...titled, episodeTitles: null }).verdict, 'verified')
  assert.equal(proof(own).verdict, 'verified')
  assert.equal(proof(own).settled.by, 'title')
  assert.notEqual(proof('[Grp] 02 - A Message from the Unknown & A Woman Who Burns Like Paper.mkv').verdict, 'verified', 'another key titled too')
  assert.notEqual(proof('[Grp] 03 - A Message from the Unknown [480p].mkv').verdict, 'verified', 'not its number')
  assert.notEqual(proof('[Grp] 02 - Another Tale of A Message from the Unknown Kind [480p].mkv').verdict, 'verified', 'a longer title holding it')
  assert.notEqual(proof('[Grp] Space Saga 2 - A Message from the Unknown [480p].mkv').verdict, 'verified', 'a bare digit closing the name')
  assert.notEqual(proof('[Grp] Space Saga - 02 - A Message from the Unknown [480p].mkv').verdict, 'verified', 'a file named for another work')
}
// A pack closed by its count: twelve episode files 1..12 (named by their number alone) of a twelve-episode series no other
// work of the name could hold.
{
  const name = '[Grp] Example Saga (BD 1080p)'
  const files = Array.from({ length: 12 }, (_, i) => ({ path: `${name}/[Grp] ${String(i + 1).padStart(2, '0')} (BD 1080p).mkv`, length: 1e9 }))
  files.push({ path: `${name}/Extras/[Grp] Example Saga - NCOP (BD 1080p).mkv`, length: 1e8 })
  const owned = { ...tv, aliasOwners: [{ key: 'examplesaga|1|1', id: 5, format: 'OVA', episodes: 6, year: 2012 }] }
  const pack = (target, list = files) => verifyBenchmarkTorrentManifest({ title: name, infoHash: hash }, target, { infoHash: hash, name, files: list }, { selectedFileIndexes: [2] })
  assert.equal(pack(owned).verdict, 'verified', 'a six-episode OVA cannot hold the run')
  assert.equal(pack(owned).settled.by, 'count')
  assert.notEqual(pack({ ...owned, aliasOwners: [{ ...owned.aliasOwners[0], format: 'TV', episodes: 13 }] }).verdict, 'verified', 'a longer series of the name')
  assert.notEqual(pack(owned, files.slice(1)).verdict, 'verified', 'a run missing an episode')
  assert.notEqual(pack({ ...owned, airing: true }).verdict, 'verified', 'a series still airing')
  // Every counted file is named by the target, or by no title: files named for another work (or by an abbreviation the
  // target does not answer to) are that work's, however they count.
  const renamed = (as) => files.map((file) => ({ ...file, path: file.path.replace('/[Grp] ', `/[Grp] ${as}`) }))
  assert.notEqual(pack(owned, renamed('Other Show - ')).verdict, 'verified', 'files named by another name')
  assert.equal(pack(owned, renamed('Examples Saga - ')).settled?.by, 'count', 'its name one letter off')
  // Numbers in an episode's title (`- 06 - 9 Centimeters`) are no second order.
  const titled = files.map((file, i) => ({ ...file, path: file.path.replace(/ \(BD 1080p\)\.mkv$/, i % 4 ? ' - Day One (BD 1080p).mkv' : ` - Part ${i + 1} (BD 1080p).mkv`) }))
  assert.equal(pack(owned, titled).settled?.by, 'count', 'numbers in titles')
  // A file stating two counts in the pack's range (a chronological and a broadcast order) says nothing of which the key follows.
  const orders = files.map((file, i) => ({ ...file, path: file.path.replace(/ \(BD 1080p\)\.mkv$/, ` (Ch ${String(12 - i).padStart(2, '0')}) (BD 1080p).mkv`) }))
  assert.notEqual(pack(owned, orders).verdict, 'verified', 'two orders')
  // One of them marked as the broadcast order is the order the key follows: key 3 is the file aired third.
  const aired = files.map((file, i) => ({ ...file, path: file.path.replace(/ \(BD 1080p\)\.mkv$/, ` (TV ${String(12 - i).padStart(2, '0')}) (BD 1080p).mkv`) }))
  assert.equal(verifyBenchmarkTorrentManifest({ title: name, infoHash: hash }, owned, { infoHash: hash, name, files: aired }, { selectedFileIndexes: [9] }).settled?.by, 'count', 'the broadcast order')
  assert.notEqual(pack(owned, aired).verdict, 'verified', 'the other order')
  const runOn = files.map((file, i) => ({ ...file, path: file.path.replace(/ \(BD 1080p\)\.mkv$/, ` (${i + 13}) (BD 1080p).mkv`) }))
  assert.equal(pack(owned, runOn).settled?.by, 'count', 'one order numbered on from the first')
}
// A broadcast-order mark opens a part of the name or follows the file's own count, and states a count: not a resolution,
// ordinal, date or a word of the name.
{
  for (const [name, n] of [['[Grp] Show - 03 (TV 07).mkv', 7], ['Show_Chronological_Order_Ep08_Broadcast_Order_Ep15.mkv', 15], ['Show Story 03 - Aired 07.mkv', 7],
    ['[Grp] Show - 05 (Aired 01.05.12) [720p].mkv', null], ['[Grp] Show - 05 [On Air 720p].mkv', null], ['[Grp] Show - 05 [TV 480].mkv', null],
    ['[Grp] Show - 08 - The Day It Aired 2 [720p].mkv', null], ['[Grp] Show - 1088 - Broadcast 30th [1080p].mkv', null],
    ['[Grp] Show (TV 01) - 05 [BD 720p].mkv', null], ['[Grp] Show - Kotobuki Broadcast 1 (US BD, 1080p).mkv', null]]) assert.equal(broadcastOrderEpisode(name), n, name)
  assert.equal(releaseEpisodeSpan('[Grp] Show - 07 [aired 03-05] [720p].mkv'), null, 'an airing date')
  // An episode and its title opening with a number (spaced joiner, words after it), a season episode's absolute, a pair the name spells.
  for (const name of ['[Grp] Show - 05 - 12 Days Later [1080p].mkv', 'Show - S01E05 - 12 Days Later [1080p].mkv', '[Grp] Show - 05 - 10 Seconds to Midnight (1080p).mkv',
    '[Vanilla] Show - S06E14 - 127 (WEB-DL 1080p) [Dual-Audio]']) assert.equal(releaseEpisodeSpan(name), null, name)
  assert.equal(releaseEpisodeSpan('[ToonsHub] Ranma 1-2 2024 S01E01 1080p NF WEB-DL', ['Ranma 1/2 (2024)']), null, 'the name spells 1-2')
  assert.equal(releaseEpisodeSpan('[Grp] Show 2 - 12 END [1080p].mkv', ['Show 2']), null, 'an own numeral before a closing tag')
  for (const [name, span] of [['[Grp] Show - 01 - 12 END [1080p].mkv', { lo: 1, hi: 12 }], ['[Grp] Show - 16-20 Super Cut ENG SUB (720p)', { lo: 16, hi: 20 }],
    ['Show - S01E01-02 [1080p]', { lo: 1, hi: 2 }], ['Show - S01E01 - E03 [1080p]', { lo: 1, hi: 3 }], ['Show S01 E06 - E10 Dual Audio 720P', { lo: 6, hi: 10 }],
    ['[Grp] Show 01 - 12 Full Batch (BDRip 720p)', { lo: 1, hi: 12 }], ['Show (1995) Ep. 21 - 24 DC [1080p]', { lo: 21, hi: 24 }]]) assert.deepEqual(releaseEpisodeSpan(name), span, name)
  // A pinyin season is a season; a name counting its own season claims that one only; `Specials 3` is no season 3.
  assert.deepEqual(listing('[Grp] Example Saga Di Er Ji - 03 [1080p].mkv', tv).conflicts, ['wrong_season'])
  const counted = { ...tv, seasonHint: 2, rawSearchTitles: ['Example Saga: Willow Season 2', 'Example Saga: Overlord Season 4'], titles: ['Example Saga: Willow Season 2', 'Example Saga: Overlord Season 4'] }
  assert.notEqual(listing('[Grp] Example Saga: Overlord S2 - 03 [1080p].mkv', counted).verdict, 'verified', 'another count of seasons')
  assert.equal(listing('[Grp] Example Saga: Willow S2 - 03 [1080p].mkv', counted).verdict, 'verified', 'its own count')
  // ...unless no other own name states the target's season (TVDB's season 4 of a work also called `Season 2`).
  const tvdb4 = { ...tv, seasonHint: 4, rawSearchTitles: ['Example Saga Darkness 2nd', 'Example Saga Season 2'], titles: ['Example Saga Darkness 2nd', 'Example Saga Season 2'] }
  assert.equal(listing('[Grp] Example Saga S4 - 03 [1080p].mkv', tvdb4).verdict, 'verified', 'no other name states season 4')
  assert.equal(resolveSeasonHint({ format: 'ONA', episodes: 13, title: { romaji: 'Example Saga: Three Years' }, synonyms: ['Example Saga Specials 3'] }, null, 1), null)
  // A numbered extra's lone phrase after its number (`Song Ver`) is a bonus cut sharing it, not its episode.
  const ova = { ...tv, format: 'OVA', episodes: 6, nextEpisode: 5, episodeTitles: { own: ['songofthebugs'], other: [] } }
  assert.ok(listing('[Grp] Example Saga - 05 - Song Ver [1080p].mkv', ova).uncertainties.includes('unproven_work_kind'))
  assert.ok(!listing('[Grp] Example Saga - 05 - Song of the Bugs [1080p].mkv', ova).uncertainties.includes('unproven_work_kind'))
  assert.ok(!listing('[Grp] Example Saga - 05 - OVA [1080p].mkv', ova).uncertainties.includes('unproven_work_kind'), 'its own format word')
  // A bare count between the whole own name and the episode is an installment: none of the target's (`Black Jack Specials ... 2 - 02`).
  const walk = { ...tv, rawSearchTitles: ['Example Saga: Night Walk'], titles: ['Example Saga: Night Walk'], seasonHint: null, nextEpisode: 2, episodes: 4 }
  assert.ok(listing('[Grp] Example Saga Night Walk 2 - 02 [1080p].mkv', walk).uncertainties.includes('unproven_title_qualifier'))
  assert.equal(listing('[Grp] Example Saga Night Walk - 02 [1080p].mkv', walk).verdict, 'verified')
  assert.equal(listing('[Grp] Example Saga Night Walk 1 - 02 [1080p].mkv', walk).verdict, 'verified', 'a first work is its own first installment')
  assert.ok(!listing('[Grp] Example Saga Night Walk (BD) 2 - 02 [1080p].mkv', walk).uncertainties.includes('unproven_title_qualifier'), 'a disc count')
  assert.ok(!listing('Example Saga Night Walk - 02 - 720p.mp4', walk).uncertainties.includes('unproven_title_qualifier'), 'a dashed episode before a resolution')
  assert.ok(!listing('[Grp] Example Saga Night Walk 2 - 02 [1080p].mkv', { ...walk, seasonHint: 2 }).uncertainties.includes('unproven_title_qualifier'), 'its own season')
  assert.equal(listing('[Grp] Example Saga - 03 [TV 480].mkv', tv).verdict, 'verified', 'a resolution')
}
// A tenth-size clip named as the key beside the episode named with words after it: the episode is delivered.
{
  const name = '[Grp] Example Saga - 03 [1080p]'
  const files = ['[Grp] Example Saga - 03 - Reunion [1080p].mkv', '[Grp] Example Saga - 03 [1080p].mkv'].map((path, i) => ({ path: `${name}/${path}`, length: i ? 1e7 : 9e8 }))
  assert.deepEqual(seasonalManifestDeliverySelection(tv, name, { infoHash: hash, name, files }, { candidate: { title: name, infoHash: hash } }).selectedFileIndexes, [0])
}
// Credits and promotional cuts after the number, spelled in words or spaced, mark the extra; an episode title holding
// such a word does not.
{
  for (const tail of ['- NC ED 1', '- Clean Ending', '- OP 2', '(ED 01)', '- TV Spot', '- Making Of', '- Staff Commentary', '- Opening Theme', '- Character PV', '- Textless OP']) {
    assert.notEqual(listing(`[Grp] Example Saga - 03 ${tail} [BD 1080p].mkv`, tv).verdict, 'verified', tail)
  }
  assert.notEqual(listing('[Grp] Example Saga 03 - NC OP [BD 1080p].mkv', tv).verdict, 'verified', 'titled form')
  for (const title of ['Example.Saga.S01E03.Clean.Water.1080p.WEB-DL.mkv', 'Example.Saga.S01E03.Im.Opening.a.Shop.1080p.WEB-DL.mkv']) {
    assert.equal(listing(title, tv).verdict, 'verified', title)
  }
}
// A pack's file named as another one with words after it is that file's bonus cut: the plain one is delivered.
{
  const name = '[Grp] Example Saga - 03 [1080p]'
  const files = ['[Grp] Example Saga - 03 - Rehearsal [1080p].mkv', '[Grp] Example Saga - 03 [1080p].mkv'].map((path) => ({ path: `${name}/${path}`, length: 400000000 }))
  assert.deepEqual(seasonalManifestDeliverySelection(tv, name, { infoHash: hash, name, files }).selectedFileIndexes, [1])
  const versions = ['[Grp] Example Saga - 03 [1080p].mkv', '[Grp] Example Saga - 03v2 [1080p].mkv'].map((path) => ({ path: `${name}/${path}`, length: 400000000 }))
  assert.deepEqual(seasonalManifestDeliverySelection(tv, name, { infoHash: hash, name, files: versions }).selectedFileIndexes.length, 2, 'a version mark adds no words')
}
// `<Name> N - Title` in a franchise naming its installments by a closing count (`Example Saga 2` beside the target) names an
// installment; a padded or versioned number is an episode.
{
  const counted = { ...tv, nextEpisode: 10, episodes: 13, relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 13, year: 2012, titles: ['Example Saga 2'] }] }
  assert.notEqual(listing('[Grp] Example Saga 10 - A Long Night [1080p].mkv', counted).verdict, 'verified')
  assert.equal(listing('[Grp] Example Saga 10 - A Long Night [1080p].mkv', { ...counted, relatedTitles: [] }).verdict, 'verified', 'no counted installment')
}
// A Greek letter closing the written name (`Example Saga Δ`) that no own title spells names the work spelled with it.
{
  assert.notEqual(listing('[Grp] Example Saga Δ - 03 [1080p].mkv', tv).verdict, 'verified')
  assert.equal(listing('[Grp] Example Saga Δ - 03 [1080p].mkv', { ...tv, rawSearchTitles: ['Example Saga Δ'], titles: ['Example Saga Δ', 'Example Saga Delta'] }).verdict, 'verified', 'its own letter')
}
// A bonus cut named after the number (`Episode 2 EXTRA SCENE`, `- 05 (TV Size OP)`) is no episode, unless the episode's own
// title spells the words.
{
  for (const title of ['[anon] Example Saga - Episode 3 EXTRA SCENE.mkv', '[Grp] Example Saga - 03 (TV Size OP) [1080p].mkv', '[Grp] Example Saga - 03 - Staff Talk [1080p].mkv',
    '[Grp] Example Saga - 03 - Yokoku [1080p].mkv', '[anon] Example Saga - Episode 3 Song.mkv']) assert.notEqual(listing(title, tv).verdict, 'verified', title)
  assert.equal(listing('[Grp] Example Saga - 03 - Insert Song [1080p].mkv', { ...tv, episodeTitles: { own: ['insertsong'], other: [] } }).verdict, 'verified', 'its own title')
  assert.equal(listing('[Grp] Example Saga - 03 (Non Telop Version) [1080p].mkv', tv).verdict, 'verified', 'a version of the episode')
  assert.equal(listing('[Grp] Example Saga - 03 - The Last Song of Summer [1080p].mkv', tv).verdict, 'verified', 'a title')
}
// A lone phrase after the key's own number that is not the key's own title names the extra sharing the number, however it
// is set off; a word of the title is no waiver unless the phrase names the title; a title spelled otherwise still titles.
{
  const titled = { ...tv, episodeTitles: { own: ['thelastsongofsummer'], other: [] } }
  for (const title of ['[Grp] Example Saga - 03 - Commentary [1080p].mkv', '[Grp] Example Saga - 03 - Uncut Scene [1080p].mkv',
    '[Grp] Example Saga - 03 - Mini Episode [1080p].mkv', '[Grp] Example Saga - 03 (Theater) [1080p].mkv', '[Grp] Example Saga - 03 - OP [1080p].mkv',
    '[Grp] Example Saga - 03 - Song [1080p].mkv']) assert.notEqual(listing(title, titled).verdict, 'verified', title)
  for (const title of ['[Grp] Example Saga - 03 - The Last Song of Summer [1080p].mkv', '[Grp] Example Saga - 03 - Last Song of Summer [1080p].mkv',
    '[Grp] Example Saga - 03 - Remastered [1080p].mkv', '[Grp] Example Saga - 03 - Summer Rain [1080p].mkv'
  ]) assert.equal(listing(title, titled).verdict, 'verified', title)
  // Round 21: with no title to tell it from, the lone note is the extra's too.
  assert.notEqual(listing('[Grp] Example Saga - 05 - Commentary [1080p].mkv', { ...titled, nextEpisode: 5, episodeTitles: null }).verdict, 'verified',
    'no title to tell it from')
}
// A plain episode beside its twin named with words after it is delivered whatever their sizes.
{
  const name = '[Grp] Example Saga - 03 [Mixed]'
  const files = [['[Grp] Example Saga - 03 [480p].mkv', 8e7], ['[Grp] Example Saga - 03 - Making [1080p].mkv', 1.2e9]]
    .map(([path, length]) => ({ path: `${name}/${path}`, length }))
  assert.deepEqual(seasonalManifestDeliverySelection(tv, name, { infoHash: hash, name, files }).selectedFileIndexes, [0])
}
// An extra's kind-word folder in a pack whose own episodes are a series of the extra's name the extra is not related to
// is that series' extras folder.
{
  const ova = { ...tv, anilistId: 9, format: 'OVA', nextEpisode: 1, episodes: 1, latestAired: 1, rawSearchTitles: ['Example Saga'], titles: ['Example Saga'] }
  const name = '[Grp] Example Saga [BD 1080p]'
  const files = ['Example Saga OVA/[Grp] Example Saga OVA - 01 [BD 1080p].mkv', 'Example Saga/[Grp] Example Saga - 01 [BD 1080p].mkv', 'Example Saga/[Grp] Example Saga - 02 [BD 1080p].mkv']
    .map((path) => ({ path: `${name}/${path}`, length: 4e8 }))
  const proof = (target) => verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, target, { infoHash: hash, name, files }, { selectedFileIndexes: [0] }).verdict
  assert.notEqual(proof(ova), 'verified')
  assert.equal(proof({ ...ova, relatedTitles: [{ id: 1, relationType: 'PARENT', format: 'TV', episodes: 12, year: 2011, titles: ['Example Saga'] }] }), 'verified', 'its own series')
  // Bare-numbered videos outnumbering the extra's episodes are a series' run, whatever names them.
  const bare = ['01.mkv', '02.mkv', '03.mkv'].map((path) => ({ path: `${name}/Example Saga/${path}`, length: 4e8 }))
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, ova, { infoHash: hash, name, files: bare },
    { selectedFileIndexes: [0] }).verdict, 'verified')
}
// A film's line naming a film names no OVA or special of the name; `TV Movie` names either.
{
  const film = { ...tv, anilistId: 20, format: 'MOVIE', nextEpisode: 1, episodes: 1, latestAired: 1, rawSearchTitles: ['Example Saga Movie'],
    titles: ['Example Saga Movie'], aliasOwners: [{ key: 'examplesaga|1|1', id: 21, format: 'OVA', episodes: 1, year: 2010, spellings: ['0'] }] }
  assert.equal(listing('[Grp] Example Saga Movie [BD 1080p].mkv', film).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga TV Movie [BD 1080p].mkv', film).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga Movie [BD 1080p].mkv', { ...film, aliasOwners: [{ ...film.aliasOwners[0], format: 'MOVIE' }] }).verdict, 'verified', 'another film')
}
// The episode's own title excuses no bracketed tag, nor a word the fold empties (`特典`) or shortens to a crumb (`SP`).
{
  const titled = { ...tv, episodeTitles: { own: ['garlicwithextravegetables'], other: [] } }
  assert.notEqual(listing('[Grp] Example Saga - 03 [Extra] [1080p].mkv', titled).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga - 03 [特典] [1080p].mkv', titled).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga - 03 [SP] [1080p].mkv', titled).verdict, 'verified')
}
// One numbering written three ways.
assert.ok(titlesLooselyMatch('Lupin III Part V', 'Lupin III: PART 5'))
assert.ok(titlesLooselyMatch('Lupin the Third Part 5', 'Lupin the 3rd Part V'))
assert.ok(!titlesLooselyMatch('Lupin III Part IV', 'Lupin III: PART 5'))
// A part opening its own subtitle is a story part: the part-free own name is enough; a cour closing the name is not.
{
  const opts = { partHint: 4, wantedEpisodes: [3], seasonalEpisode: 3 }
  const own = ['Bizarre Saga: Diamond Road', 'Bizarre Saga Part 4: Diamond Road']
  assert.ok(releaseMatchesTargetTitles('Bizarre Saga - Diamond Road', [...own, 'bizarre saga diamond road Part 4'], { ...opts, ownTitles: own }))
  const cour = ['Bizarre Saga: Diamond Road', 'Bizarre Saga: Diamond Road Part 4']
  assert.ok(!releaseMatchesTargetTitles('Bizarre Saga - Diamond Road', cour, { ...opts, ownTitles: cour }))
}
// A line named, as written, by a related work's title (and none of the entry's) names that work, no cour of this one; a
// later part's TVDB number past its own count is its count numbered on.
{
  const own = ['Example Saga: Alicization Part 2']
  const titles = [...own, 'example saga alicization', 'example saga']
  const opts = { partHint: 2, wantedEpisodes: [3], seasonalEpisode: 3, ownTitles: own, relatedTitles: ['Example Saga: Alicization'] }
  assert.ok(!releaseMatchesTargetTitles('Example Saga - Alicization - 03', titles, opts), 'the first part\'s own line')
  assert.ok(releaseMatchesTargetTitles('Example Saga - Alicization - 15', titles, { ...opts, wantedEpisodes: [3, 15] }), 'numbered on past the first part')
}
// Disc episodes AniDB places between regular ones (`Episode 10.4`, released after the run): a disc rip's later number may
// count them, and a pack numbering past the count reads no file after the first of them.
{
  const regular = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i + 1, { seasonNumber: 1, episodeNumber: i + 1, airDate: `2004-0${7 + Math.floor(i / 5)}-0${1 + (i % 5)}` }]))
  const specials = { S1: { airdate: '2004-12-10', title: { en: 'Feelings - Episode 10.4' } }, S2: { airdate: '2004-12-10', title: { en: 'Doubts - Episode 10.8' } } }
  const facts = (episode) => targetCalendarFacts({ format: 'TV', episodes: 13 }, { episodes: { ...regular, ...specials } }, episode)
  assert.deepEqual(facts(12).episodeTitles.inserted, { at: [10.4, 10.8], disc: [10.4, 10.8] })
  const disc = (episode) => ({ ...tv, nextEpisode: episode, episodes: 13, latestAired: 13, episodeTitles: facts(episode).episodeTitles })
  assert.ok(listing('[Grp] Example Saga - 12 (DVD) [1EC72E27].mkv', disc(12)).uncertainties.includes('unproven_scene_numbering'), 'the disc may count 10.4')
  assert.equal(listing('[Grp] Example Saga - 09 (DVD) [1EC72E27].mkv', disc(9)).verdict, 'verified', 'before the first disc episode')
  assert.equal(listing('[Grp] Example Saga - 12 [1080p].mkv', disc(12)).verdict, 'verified', 'no disc rip')
  const name = '[Grp] Example Saga 01-15 (DVD)'
  const files = Array.from({ length: 15 }, (_, i) => ({ path: `${name}/[Grp] Example Saga - ${String(i + 1).padStart(2, '0')} (DVD).mkv`, length: 4e8 }))
  const delivered = (episode) => seasonalManifestDeliverySelection(disc(episode), name, { infoHash: hash, name, files }, { resolvedEpisode: episode }).selectedFileIndexes
  const proof = (episode) => verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, isPack: true }, disc(episode), { infoHash: hash, name, files }, { selectedFileIndexes: delivered(episode) }).verdict
  assert.equal(proof(5), 'verified')
  assert.notEqual(proof(12), 'verified', 'past the first inserted special')
}
// ---- review round 21 (strict-title-v54 / strict-file-v61 / audit-target-v39) ---------------------
// ani.zip's absolute counting a special TVDB keeps out of its first season (a prologue `00`, `Tales of Zestiria the X`): the
// season's own number is the continuous one, so one stated number never names two keys. A whole earlier series counted on is
// no such special (`D.Gray-man Hallow` at 104).
{
  const rows = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i + 1, { seasonNumber: 1, episodeNumber: 13 + i, absoluteEpisodeNumber: 14 + i }]))
  assert.equal(absoluteFromMappings({ episodes: rows }, 2), 14, 'TVDB S01E14, absolute 15')
  const hallow = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i + 1, { seasonNumber: 1, episodeNumber: 1 + i, absoluteEpisodeNumber: 104 + i }]))
  assert.equal(absoluteFromMappings({ episodes: hallow }, 2), 105)
  // The two readings less than the run apart (an absolute counting a special beside a later TVDB season's number): neither proves.
  const sequel = { ...tv, anilistId: 31, nextEpisode: 1, episodes: 12, latestAired: 12, seasonHint: 2, mappedSeason: 2, mappedEpisode: 13, absoluteEpisode: 19,
    title: 'Example Saga 2', rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'], relatedTitles: [{ id: 30, relationType: 'PREQUEL', format: 'TV', episodes: 6, titles: ['Example Saga'] }] }
  for (const n of ['13', '19']) assert.ok(listing(`[Grp] Example Saga 2 - ${n} [1080p].mkv`, sequel).uncertainties.includes('unproven_scene_numbering'), `- ${n}`)
  assert.equal(listing('[Grp] Example Saga 2 - 13 [1080p].mkv', { ...sequel, absoluteEpisode: 13 }).verdict, 'verified', 'readings agreeing')
}
// TVDB's slots each holding two keys (`merge`): a key's number no slot carries is past TVDB's season, the special a group counting
// slots numbers after them. Only a release out in the key's airing week is the key's own.
{
  const merged = { ...tv, nextEpisode: 13, episodes: 24, latestAired: 24, format: 'ONA', mappedEpisode: 7, mappedSeason: 1, episodeAirDate: '2025-02-15T15:00:00.000Z',
    followingAirDate: '2025-02-15T15:00:00.000Z', sceneNumbering: { season: 1, episode: 7, sameNumberKey: null, sameNumberSeason: null, sameNumberAirDate: null, shift: 'merge' } }
  const line = '[Grp] Example Saga - 13 [1080p].mkv'
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2025-02-16T10:00:00Z' }, merged).verdict, 'verified', 'in the key\'s week')
  assert.ok(verifyBenchmarkCandidate({ title: line, pubDate: '2025-03-29T16:00:00Z' }, merged).uncertainties.includes('unproven_scene_numbering'), 'after the run: the slot special')
}
// A streamer's season 1 of an own title: not of one set apart from the franchise's name only by a year the line leaves out,
// nor of a name an installment the target numbers on from answers to.
{
  const own = { ...tv, anilistId: 41, seasonHint: 2, nextEpisode: 1, rawSearchTitles: ['Example Saga (2023)'], titles: ['Example Saga (2023)'], relatedTitles: [] }
  assert.equal(ownTitleSeasonOne(own, '[Grp] Example Saga (2023) S01E01 [1080p].mkv'), true, 'the year stated')
  assert.equal(ownTitleSeasonOne(own, '[Grp] Example Saga S01E01 [1080p].mkv'), false, 'the franchise name')
  assert.equal(ownTitleSeasonOne({ ...own, relatedTitles: [{ id: 40, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga Part 2'] }] },
    '[Grp] Example Saga (2023) S01E01 [1080p].mkv'), false, 'a prequel of the name')
  assert.equal(ownTitleSeasonOne({ ...own, aliasOwners: [{ key: 'examplesaga|2|1', id: 39, chain: [40, 41] }] }, '[Grp] Example Saga (2023) S01E01 [1080p].mkv'), false,
    'an owner numbering on into the target')
  assert.equal(ownTitleSeasonOne({ ...own, aliasOwners: [{ key: 'examplesaga|2|1', id: 39, chain: [] }] }, '[Grp] Example Saga (2023) S01E01 [1080p].mkv'), true,
    'a later season of the name off the chain')
}
// ---- review round 21, fix pass 2 (strict-title-v55 / strict-file-v62 / audit-target-v40) ----------------------------
// A weekly release's numbers count TVDB's number for the key in a regular season (a later part numbered on in season 1:
// `- 15` for key 4 after 11), and ani.zip's absolute as groups count it.
{
  const day = (k) => new Date(Date.UTC(2021, 3, 4) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 1, episodeNumber: 12 + i, absoluteEpisodeNumber: 13 + i }]))
  const facts = weeklyReleaseFacts({ episodes: rows }, 4)
  assert.deepEqual(facts.numbers, [4, 15], 'the key and TVDB S01E15')
  const part2 = { ...tv, anilistId: 51, nextEpisode: 4, episodes: 12, seasonHint: 1, mappedSeason: 1, mappedEpisode: 15, absoluteEpisode: 15, year: 2021,
    episodeAirDate: episodeRowAirDate(rows[4]), weeklyRelease: facts, title: 'Example Saga Part 2', rawSearchTitles: ['Example Saga Part 2'], titles: ['Example Saga Part 2'],
    relatedTitles: [{ id: 50, relationType: 'PREQUEL', format: 'TV', episodes: 11, year: 2020, titles: ['Example Saga'] }] }
  const week = Date.parse(rows[4].airDate) + 864e5
  const doubt = (line, episode, season = null, target = part2, at = week, opts) => weeklyAiringDoubt(target, { lines: [line], episode, season }, at, opts)
  assert.equal(doubt('[Grp] Example Saga - 15 [1080p].mkv', 15), null, 'TVDB number counted on')
  assert.equal(doubt('Example Saga S01E15 1080p WEB-DL', 15, 1), null, 'TVDB own season syntax')
  assert.equal(doubt('[Grp] Example Saga - 16 [1080p].mkv', 16), 'number_shared', 'another key number')
  // Out after its week, the number counted on alone places it (`late`): never the key's own number, nor a number another work of
  // the name could hold.
  const late = week + 90 * 864e5
  assert.equal(doubt('[Grp] Example Saga - 15 [1080p].mkv', 15, null, part2, late), 'window')
  assert.equal(doubt('[Grp] Example Saga - 15 [1080p].mkv', 15, null, part2, late, { late: true }), null, 'counted on')
  assert.equal(doubt('[Grp] Example Saga - 04 [1080p].mkv', 4, null, part2, late, { late: true }), 'key', 'the key itself proves nothing late')
  const remade = { ...part2, aliasOwners: [{ key: 'examplesaga|1|1', id: 60, format: 'TV', episodes: 26, year: 2010 }] }
  assert.equal(doubt('[Grp] Example Saga - 15 [1080p].mkv', 15, null, remade, late, { late: true }), 'reach', 'a remake of the name holds 15')
  assert.equal(doubt('[Grp] Example Saga (2020) - 15 [1080p].mkv', 15, null, remade, late, { late: true }), null, 'the year of the line sets the remake apart')
}
// Where AniList relates a later season to an extra only, the serial first season of its own name gives the count it numbers on from.
{
  const day = (k) => new Date(Date.UTC(2021, 0, 11) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 2, episodeNumber: i + 1, absoluteEpisodeNumber: 25 + i }]))
  const s2 = { ...tv, anilistId: 52, nextEpisode: 2, episodes: 12, seasonHint: 2, mappedSeason: 2, mappedEpisode: 2, absoluteEpisode: 26, year: 2021,
    episodeAirDate: episodeRowAirDate(rows[2]), weeklyRelease: weeklyReleaseFacts({ episodes: rows }, 2), title: 'Example Saga 2nd Season',
    rawSearchTitles: ['Example Saga 2nd Season'], titles: ['Example Saga 2nd Season'], relatedTitles: [{ id: 53, relationType: 'PREQUEL', format: 'OVA', episodes: 3, year: 2023, titles: ['Example Saga: Dream'] }],
    aliasOwners: [{ key: 'examplesaga|1|1', id: 54, format: 'TV', episodes: 24, year: 2018 }] }
  const at = Date.parse(rows[2].airDate) + 864e5
  assert.equal(weeklyAiringDoubt(s2, { lines: ['[Grp] Example Saga - 26 [1080p].mkv'], episode: 26, season: null }, at), null, 'counted on from the first season')
  assert.equal(weeklyAiringDoubt({ ...s2, aliasOwners: [] }, { lines: ['[Grp] Example Saga - 26 [1080p].mkv'], episode: 26, season: null }, at), 'count', 'no first season known')
  // A torrent named `S02E02` holding `- 26.mkv`: two numbers, both the key's, each read on its own lines.
  const name = '[Grp] Example Saga S02E02 [1080p]'
  const files = [{ path: '[Grp] Example Saga - 26.mkv', length: 1e9 }]
  const proof = verifyBenchmarkTorrentManifest({ title: name, infoHash: hash, pubDate: new Date(at).toISOString() }, s2, { infoHash: hash, name: files[0].path, files }, { selectedFileIndexes: [0] })
  assert.equal(proof.verdict, 'verified')
  assert.equal(proof.settled?.by, 'airing')
}
// A title's openings: cut at its own comma or dash where it has one, else never after a function word; none two works open with.
{
  assert.deepEqual(titleOpeningCuts('Shinmai Ossan Bouken-sha, Saikyou Party ni Shinu hodo Kitaerarete Muteki ni Naru'), ['Shinmai Ossan Bouken sha'])
  const gorilla = titleOpeningCuts('Gorilla no Kami kara Kago sareta Reijou wa Ouritsu Kishidan de Kawaigarareru')
  assert.ok(gorilla.includes('Gorilla no Kami') && !gorilla.includes('Gorilla no Kami kara'), 'not after kara')
  assert.ok(!titleOpeningCuts('Priestesses of the Sun Kingdom Saga').includes('Priestesses of'), 'not after of')
  assert.equal(openingKey('My Love Story'), openingKey('my love story!!'))
  assert.equal(sharedOpening('My Love Story'), true, 'Ore Monogatari!! and Yamada-kun to Lv999 no Koi wo Suru')
  // Two catalog works opening so that premiered the same year (`sameYearOpening`): the year beside the opening names neither.
  assert.equal(sameYearOpening('Meitantei Conan', 2022), true, 'Conan 2022 works')
  assert.equal(sameYearOpening('Cardfight!! Vanguard', 2019), true, 'Vanguard 2019 works')
  assert.equal(sameYearOpening('Kino no Tabi', 2017), false, 'one Kino work in 2017')
}
// Season 1 of a name a direct prequel holds as its later part, numbered on to the key as TVDB numbers it in a later season
// (`nameSeasonOneCountsOn`: a streamer's `Example Saga Blood War S01E30` for the third part's key 4, TVDB S17E30).
{
  const third = { ...tv, anilistId: 3, nextEpisode: 4, episodes: 14, latestAired: 14, seasonHint: 17, mappedSeason: 17, mappedEpisode: 30, absoluteEpisode: 396,
    title: 'Example Saga: Blood War - The Conflict', rawSearchTitles: ['Example Saga: Blood War - The Conflict'], titles: ['Example Saga: Blood War - The Conflict'],
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2023, titles: ['Example Saga: Blood War - The Separation', 'Example Saga: Blood War Part 2'] }] }
  assert.equal(nameSeasonOneCountsOn(third, 'Example.Saga.Blood.War.S01E30.1080p.WEB-DL-GRP.mkv', 30), true, 'the run numbered on')
  assert.equal(nameSeasonOneCountsOn(third, 'Example.Saga.Blood.War.S01E04.1080p.WEB-DL-GRP.mkv', 4), false, 'the key alone is no count')
  assert.equal(nameSeasonOneCountsOn(third, 'Example.Saga.S01E30.1080p.WEB-DL-GRP.mkv', 30), false, 'the franchise name is the first series')
  assert.equal(nameSeasonOneCountsOn({ ...third, mappedEpisode: 31 }, 'Example.Saga.Blood.War.S01E30.1080p.WEB-DL-GRP.mkv', 30), false, 'TVDB counts otherwise')
}
// A file name led by two of the target's words names another work when most of its words the target never spells
// (`Chikyuu Bouei Kigyou Dai-Guard` beside `Binan Koukou Chikyuu Bouei-bu`); half of them still name the target (a subtitle
// the catalog does not spell).
{
  const titled = { ...tv, nextEpisode: 2, episodeTitles: { own: ['amessagefromtheunknown'], other: [] } }
  const proof = (title) => verifyBenchmarkTorrentManifest({ title, infoHash: hash }, titled, { infoHash: hash, name: title, files: [{ path: title, length: 5e8 }] }, { selectedFileIndexes: [0] })
  assert.notEqual(proof('[Grp] Example Saga Kigyou Dai Guard - 02 - A Message from the Unknown [480p].mkv').verdict, 'verified', 'another work led by two own words')
  assert.equal(proof('[Grp] Example Saga - Sengoku Otogi - 02 - A Message from the Unknown [480p].mkv').verdict, 'verified', 'an unspelled subtitle')
}
// ---- review round 21, fix pass 3 (strict-title-v56 / strict-file-v63 / audit-target-v41) ----------------------------
// A title's closing roman numeral is a season only in capitals and within one of TVDB's season for the key.
{
  const media = (romaji, format = 'TV') => ({ format, episodes: 24, title: { romaji }, relations: { edges: [] } })
  const mapped = (season) => ({ episodes: { 1: { seasonNumber: season, episodeNumber: 1 } } })
  assert.equal(resolveSeasonHint(media('Example Hero X'), mapped(1), 1), 1, 'X is the name')
  assert.equal(resolveSeasonHint(media('Example Hero X'), mapped(3), 1), 3, 'TVDB season 3, not 10')
  assert.equal(resolveSeasonHint(media('Example Saga II'), mapped(1), 1), 2, 'II within one of TVDB')
  assert.equal(resolveSeasonHint(media('Example Saga ga Ii'), mapped(1), 1), 1, 'a lowercase word, no numeral')
  assert.equal(resolveSeasonHint(media('Example Saga Season 5'), mapped(3), 1), 5, 'a worded season stands')
}
// A closing numeral that is not the target's season is its own title's name: `Example Hero X S01E05` names the third season
// AniList titles `Example Hero X`, never the related `Example Hero`.
{
  const hero = { ...tv, anilistId: 70, seasonHint: 3, rawSearchTitles: ['Example Hero X', 'Example Hero 3'], titles: ['Example Hero X'],
    relatedTitles: [{ id: 71, relationType: 'OTHER', format: 'ONA', episodes: 12, titles: ['Example Hero'] }] }
  assert.equal(ownTitleSeasonOne(hero, '[Grp] Example Hero X - S01E05 [1080p]'), true)
  assert.equal(ownTitleSeasonOne(hero, '[Grp] Example Hero S01E05 [1080p]'), false, 'the related work name')
  assert.equal(ownTitleSeasonOne({ ...hero, seasonHint: 10 }, '[Grp] Example Hero X - S01E05 [1080p]'), false, 'X is the season there')
}
// `Show S01E13` for the second season's key 1 (absolute 13): season 1 numbered on past its end, in the listing and the file.
{
  const second = { ...tv, anilistId: 72, seasonHint: 2, nextEpisode: 1, absoluteEpisode: 13, mappedSeason: 1, mappedEpisode: 13, episodes: 12, title: 'Example Saga 2nd Season',
    rawSearchTitles: ['Example Saga 2nd Season', 'Example Saga'], titles: ['Example Saga 2nd Season', 'Example Saga'],
    relatedTitles: [{ id: 73, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.ok(!listing('[Grp] Example Saga S01E13 [1080p].mkv', second).conflicts.includes('wrong_season'), 'numbered on')
  assert.ok(listing('[Grp] Example Saga S01E01 [1080p].mkv', second).conflicts.includes('wrong_season'), 'season 1 itself')
  assert.ok(listing('[Grp] Example Saga Season 1 - 13 [1080p].mkv', { ...second, mappedSeason: 2, mappedEpisode: 1 }).conflicts.includes('wrong_season'), 'TVDB numbers the key S02E01')
  const pack = ['Example Saga S01E13.mkv', 'Example Saga S02E01.mkv']
  assert.deepEqual(seasonalManifestDeliverySelection(second, 'Example Saga S01E13', { infoHash: hash, name: pack[0], files: [{ path: pack[0], length: 1e9 }] }).selectedFileIndexes, [0])
  assert.deepEqual(seasonalManifestDeliverySelection(second, 'Example Saga S01-S02', { infoHash: hash, name: 'Example Saga', files: pack.map((path) => ({ path: `Example Saga/${path}`, length: 1e9 })) }).selectedFileIndexes, [1],
    'a file stating the season wins')
}
// The first season's count numbered on to a second season's key (`- 23` for key 10 after 13), the entry's own key 23 too: within
// the key's week no later key had aired, so it is the key's (`weekly.later`); a week on, or for another key, it proves nothing.
{
  const day = (k) => new Date(Date.UTC(2017, 3, 1) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 2, episodeNumber: i + 1, absoluteEpisodeNumber: 14 + i }]))
  const facts = weeklyReleaseFacts({ episodes: rows }, 10)
  assert.deepEqual(facts.later, [23], 'only key 23, a later key, carries 23')
  assert.equal(weeklyReleaseFacts({ episodes: rows }, 20).later, undefined, '33 is no key of 25')
  const s2 = { ...tv, anilistId: 74, nextEpisode: 10, episodes: 25, seasonHint: 2, mappedSeason: 2, mappedEpisode: 10, absoluteEpisode: null, year: 2017,
    episodeAirDate: episodeRowAirDate(rows[10]), followingAirDate: episodeRowAirDate(rows[11]), weeklyRelease: facts, title: 'Example Saga 2',
    rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'], relatedTitles: [{ id: 75, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2016, titles: ['Example Saga'] }] }
  const inWeek = new Date(Date.parse(rows[10].airDate) + 864e5).toISOString()
  const line = '[Grp] Example Saga - 23 [720p].mkv'
  const files = [{ path: line, length: 3e8 }]
  const proof = (target, pubDate) => verifyBenchmarkTorrentManifest({ title: line, infoHash: hash, pubDate }, target, { infoHash: hash, name: line, files },
    seasonalManifestDeliverySelection(target, line, { infoHash: hash, name: line, files }, { pubDate }))
  assert.equal(proof(s2, inWeek).verdict, 'verified', 'in the key week')
  assert.notEqual(proof(s2, new Date(Date.parse(rows[12].airDate) + 864e5).toISOString()).verdict, 'verified', 'once key 11 aired')
  assert.notEqual(proof({ ...s2, nextEpisode: 9, episodeAirDate: episodeRowAirDate(rows[9]), followingAirDate: episodeRowAirDate(rows[10]), weeklyRelease: weeklyReleaseFacts({ episodes: rows }, 9) },
    new Date(Date.parse(rows[9].airDate) + 864e5).toISOString()).verdict, 'verified', 'another key')
}
// Season words only inside an own name the line spells whole are the name's (`Monogatari Series Second Season`, TVDB's season 3).
{
  const third = { ...tv, anilistId: 76, seasonHint: 3, nextEpisode: 5, episodes: 26, title: 'Example Saga Second Season', rawSearchTitles: ['Example Saga Second Season', 'Example Saga: Second Season'],
    titles: ['Example Saga Second Season'], relatedTitles: [{ id: 77, relationType: 'PREQUEL', format: 'TV', episodes: 11, titles: ['Example Saga Two'] }] }
  assert.ok(!listing('[Grp] Example Saga Second Season - 05 [720p].mkv', third).conflicts.includes('wrong_season'), 'the name says second')
  assert.ok(listing('[Grp] Example Saga Second Season S02E05 [720p].mkv', third).conflicts.includes('wrong_season'), 'the line says S02 too')
  assert.ok(listing('[Grp] Example Saga S2 - 05 [720p].mkv', third).conflicts.includes('wrong_season'), 'no own name spelled')
}
// `Show (Web) - 31`: the web edition is no key of the broadcast series.
assert.ok(listing('[Grp] Example Saga (Web) - 03 [720p].mkv', tv).uncertainties.includes('unproven_extra_identity'))
assert.equal(listing('[Grp] Example Saga - 03 [WEB 720p].mkv', tv).verdict, 'verified', 'a WEB source tag')
// A year stands apart from letters and digits: a checksum is none.
assert.deepEqual(explicitTitleYears('[Grp] Example Saga - 12 [1966CC3D].mkv'), [])
assert.deepEqual(explicitTitleYears('[Grp] Example Saga - 12 [D72B2090].mkv'), [])
assert.deepEqual(explicitTitleYears('[Grp] Example Saga (2014) - 12.mkv'), [2014])
// ---- review round 22, fix pass 1 (strict-title-v60 / strict-file-v67 / audit-target-v43) ----------------------------
// An absolute AniList's chain count reads as another key (`chainReadsOtherKey`) names neither: `- 28` is key 1's absolute
// (three specials counted) and key 4 after a 24-episode chain; a late release is placed by it no more.
{
  const day = (k) => new Date(Date.UTC(2015, 3, 4) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 3, episodeNumber: i + 1, absoluteEpisodeNumber: 28 + i }]))
  const born = { ...tv, anilistId: 90, nextEpisode: 1, episodes: 12, seasonHint: 3, mappedSeason: 3, mappedEpisode: 1, absoluteEpisode: 28, chainEpisodes: 24, year: 2015,
    episodeAirDate: episodeRowAirDate(rows[1]), followingAirDate: episodeRowAirDate(rows[2]), weeklyRelease: weeklyReleaseFacts({ episodes: rows }, 1),
    title: 'Example Saga BorN', rawSearchTitles: ['Example Saga BorN'], titles: ['Example Saga BorN'],
    relatedTitles: [{ id: 91, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2013, titles: ['Example Saga New'] }] }
  assert.equal(chainReadsOtherKey(born, 28), true, 'key 4 by the chain')
  assert.equal(chainReadsOtherKey(born, 25), false, 'the key itself by the chain')
  assert.equal(chainReadsOtherKey({ ...born, chainEpisodes: 217 }, 28), false, 'a chain count reaching no key')
  assert.equal(chainReadsOtherKey({ ...born, chainEpisodes: undefined }, 28), false, 'no chain known')
  assert.ok(listing('[Grp] Example Saga BorN - 28 [720p].mkv', born).uncertainties.includes('unproven_scene_numbering'), 'the absolute alone')
  assert.notEqual(listing('[Grp] Example Saga BorN - 28 [720p].mkv', { ...born, chainEpisodes: 27 }).verdict, 'contradicted', 'the absolute on the chain')
  assert.ok(!listing('[Grp] Example Saga BorN - 28 [720p].mkv', { ...born, chainEpisodes: 27 }).uncertainties.includes('unproven_scene_numbering'), 'the absolute on the chain')
  assert.ok(!listing('[Grp] Example Saga BorN - 28 (01) [720p].mkv', born).uncertainties.includes('unproven_scene_numbering'), 'the key stated beside it')
  const late = Date.parse(rows[1].airDate) + 200 * 864e5
  assert.equal(weeklyAiringDoubt(born, { lines: ['[Grp] Example Saga BorN - 28 [720p].mkv'], episode: 28, season: null }, late, { late: true }), 'count', 'late: the chain reads key 4')
  assert.equal(weeklyAiringDoubt({ ...born, chainEpisodes: 27 }, { lines: ['[Grp] Example Saga BorN - 28 [720p].mkv'], episode: 28, season: null }, late, { late: true }), null, 'late: on the chain')
}
// `- OVA - 04v2` is the extra's number as `- OVA - 04` is; `ODA` in capitals marks it too.
assert.ok(listing('[Grp] Example Saga - OVA - 03v2 [720p].mkv', tv).uncertainties.includes('unproven_work_kind'), 'a versioned extra number')
assert.ok(listing('[Grp] Example Saga - OVA - 03 [720p].mkv', tv).uncertainties.includes('unproven_work_kind'), 'the plain extra number')
assert.ok(listing('[Grp] Example Saga - ODA - 03v2 [720p].mkv', tv).conflicts.includes('work_kind_for_series'), 'an original DVD animation')
assert.equal(listing('[Grp] Example Saga - 03v2 [720p].mkv', tv).verdict, 'verified', 'a versioned episode')
// A roman numeral a hyphen joins to the next word is a name (`II-sei`), never a season.
assert.equal(resolveSeasonHint({ format: 'TV', episodes: 13, title: { romaji: 'Lord Example II-sei no Jikenbo' } }, null, 1), null)
assert.equal(resolveSeasonHint({ format: 'TV', episodes: 13, title: { romaji: 'Example Saga II' } }, null, 1), 2)
// An opening other works' titles open with too names the target on a line stating its own start year.
{
  const kino = { ...tv, anilistId: 92, year: 2017, title: 'Example Journey: The Beautiful World - The Animated Series',
    rawSearchTitles: ['Example Journey: The Beautiful World - The Animated Series'], titles: ['Example Journey: The Beautiful World - The Animated Series'],
    relatedTitles: [{ id: 93, relationType: 'ALTERNATIVE', format: 'TV', episodes: 13, year: 2003, titles: ['Example Journey: The Beautiful World'] }] }
  assert.equal(listing('[Grp] Example Journey - The Beautiful World (2017) - 03 [720p].mkv', kino).verdict, 'verified', 'the own year')
  assert.notEqual(listing('[Grp] Example Journey - The Beautiful World (2003) - 03 [720p].mkv', kino).verdict, 'verified', 'the other version\'s year')
  assert.notEqual(listing('[Grp] Example Journey - The Beautiful World - 03 [720p].mkv', kino).verdict, 'verified', 'no year')
}
// ---- review round 22, fix pass 2 (strict-title-v61 / strict-file-v68 / audit-target-v43) ----------------------------
// A group whose own run counts on from AniList's chain (`- 25` under the name: key 1 after 24, no key by the absolute) numbers
// the key so: `- 28` is key 4, never key 1's absolute; a run the chain cannot place (`- 14`) proves nothing.
{
  const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { airDate: `2015-04-${String(4 + i).padStart(2, '0')}`, seasonNumber: 3, episodeNumber: i + 1, absoluteEpisodeNumber: 28 + i }]))
  const key = (k) => ({ ...tv, anilistId: 94, nextEpisode: k, episodes: 12, seasonHint: 3, mappedSeason: 3, mappedEpisode: k, absoluteEpisode: 27 + k, chainEpisodes: 24, year: 2015,
    title: 'Example Saga BorN', rawSearchTitles: ['Example Saga BorN'], titles: ['Example Saga BorN'], weeklyRelease: weeklyReleaseFacts({ episodes: rows }, k, 24, 12),
    relatedTitles: [{ id: 95, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2013, titles: ['Example Saga New'] }] })
  const line = '[Grp] Example Saga BorN - 28 [720p].mkv'
  const run = (pool, k = 4) => verifyBenchmarkCandidate({ title: line, groupListing: groupListing(line, pool) }, key(k))
  const own = ['[Grp] Example Saga BorN - 25 [720p].mkv', '[Grp] Example Saga BorN - 26 [720p].mkv']
  assert.ok(run([]).uncertainties.includes('unproven_scene_numbering'), 'no run: either count')
  assert.equal(run(own).verdict, 'verified', 'the group counts on from the chain')
  assert.notEqual(run(own, 1).verdict, 'verified', 'never key 1 by its absolute')
  assert.notEqual(run([...own, '[Grp] Example Saga BorN - 14 [720p].mkv']).verdict, 'verified', 'a number the chain cannot place')
  assert.notEqual(run(['[Grp] Example Saga BorN - 30 [720p].mkv']).verdict, 'verified', 'a number both counts place')
  assert.notEqual(run(['[Other] Example Saga BorN - 25 [720p].mkv']).verdict, 'verified', 'another group\'s run')
  const manifest = { infoHash: hash, name: line, files: [{ path: line, length: 4e8 }] }
  assert.deepEqual(seasonalManifestDeliverySelection(key(4), line, manifest, { resolvedEpisode: 4, groupListing: groupListing(line, own) }).selectedFileIndexes, [0], 'delivered')
}
// A padded or three-digit number before an episode title needs no dash (`[PM]Pocket_Monsters_XY_020_The_Battle...`).
assert.equal(listing('[Grp]Example_Saga_003_The_Battle_Begins![720p].mkv', tv).verdict, 'verified', 'padded, titled')
assert.ok(listing('[Grp]Example_Saga_004_The_Battle_Begins![720p].mkv', tv).conflicts.includes('wrong_episode'), 'padded, another key')
assert.equal(listing('[Grp]Example_Saga_103_The_Battle_Begins![720p].mkv', { ...tv, nextEpisode: 103, episodes: 150, latestAired: 150 }).verdict, 'verified', 'three digits, titled')
assert.notEqual(listing('[Grp] Example Saga 3 The Battle Begins [720p].mkv', tv).verdict, 'verified', 'an unpadded numeral may be a name\'s')
// ---- review round 22, fix pass 3 (strict-title-v62 / strict-file-v69 / audit-target-v43) ----------------------------
// AniList's whole chain count numbered on to the key past the entry's own count (`- 29`: key 5 after 24), out whenever:
// the key's, where TVDB maps the key and no other count reads the number apart, nor a sequel's own run could reach it.
{
  const key = (k, extra = {}) => ({ ...tv, anilistId: 96, nextEpisode: k, episodes: 12, latestAired: 12, seasonHint: 2, mappedSeason: 2, mappedEpisode: k,
    absoluteEpisode: null, chainEpisodes: 24, year: 2015, title: 'Example Saga X2', rawSearchTitles: ['Example Saga X2'], titles: ['Example Saga X2'],
    relatedTitles: [{ id: 97, relationType: 'PREQUEL', format: 'TV', episodes: 24, year: 2010, titles: ['Example Saga'] }], ...extra })
  const late = (title, target) => verifyBenchmarkCandidate({ title, pubDate: '2019-06-01T00:00:00.000Z' }, target)
  assert.equal(late('[Grp] Example Saga X2 - 29 [720p].mkv', key(5)).verdict, 'verified', 'chain count, late')
  assert.notEqual(late('[Grp] Example Saga X2 - 29 [720p].mkv', key(4)).verdict, 'verified', 'another key')
  assert.notEqual(late('[Grp] Example Saga X2 - 29 [720p].mkv', key(5, { absoluteEpisode: 30 })).verdict, 'verified', 'an absolute reads it apart')
  assert.notEqual(late('[Grp] Example Saga X2 - 29 [720p].mkv', key(5, { mappedEpisode: null, mappedSeason: null })).verdict, 'verified', 'TVDB maps no key')
  assert.notEqual(late('[Grp] Example Saga X2 - 29 (04) [720p].mkv', key(5)).verdict, 'verified', 'a second number')
  const sequel = (episodes, year) => key(5, { relatedTitles: [...key(5).relatedTitles, { id: 98, relationType: 'SEQUEL', format: 'TV', episodes, year, titles: ['Example Saga X3'] }] })
  assert.notEqual(late('[Grp] Example Saga X2 - 29 [720p].mkv', sequel(36, 2018)).verdict, 'verified', 'a sequel run reaching it')
  assert.notEqual(late('[Grp] Example Saga X2 - 29 [720p].mkv', sequel(null, 2018)).verdict, 'verified', 'a premiered sequel of unknown length')
  assert.equal(late('[Grp] Example Saga X2 - 29 [720p].mkv', sequel(null, 2027)).verdict, 'verified', 'a sequel not yet out')
}
// ---- review round 23, fix pass 1 (strict-title-v65 / strict-file-v72) ------------------------------------------------
// The chain count is doubted (`chainCountDoubt`) once a later serial part premiered (its run may continue a sub-franchise's
// numbering: `Durarara!! X2 - 29` posted in the third part's weeks) or where ani.zip counts the key's neighbour off the chain,
// unless the release went out while the key aired; a "sequel" older than the target is no later part.
{
  const key = (extra = {}) => ({ ...tv, anilistId: 96, nextEpisode: 5, episodes: 12, latestAired: 12, seasonHint: 2, mappedSeason: 2, mappedEpisode: 5,
    absoluteEpisode: null, chainEpisodes: 24, year: 2015, startAirDate: '2015-01-09T15:00:00.000Z', episodeAirDate: '2015-02-06T15:00:00.000Z',
    followingAirDate: '2015-02-13T15:00:00.000Z', title: 'Example Saga X2', rawSearchTitles: ['Example Saga X2'], titles: ['Example Saga X2'],
    relatedTitles: [{ id: 97, relationType: 'PREQUEL', format: 'TV', episodes: 24, year: 2010, titles: ['Example Saga'] },
      { id: 98, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2015, premiered: 20150704, titles: ['Example Saga X2 Next'] }], ...extra })
  const at = (pubDate, target) => verifyBenchmarkCandidate({ title: '[Grp] Example Saga X2 - 29 [720p].mkv', pubDate }, target)
  assert.notEqual(at('2016-02-06T12:00:00.000Z', key()).verdict, 'verified', 'out after a later part premiered')
  assert.equal(at('2015-02-07T12:00:00.000Z', key()).verdict, 'verified', 'out while the key aired')
  assert.equal(at('2015-05-01T12:00:00.000Z', key()).verdict, 'verified', 'out before the later part premiered')
  assert.notEqual(at('2015-05-01T12:00:00.000Z', key({ absoluteEpisodePrior: 30 })).verdict, 'verified', 'ani.zip counts the neighbour off the chain')
  assert.equal(at('2015-02-07T12:00:00.000Z', key({ absoluteEpisodePrior: 30 })).verdict, 'verified', 'off the chain, but while the key aired')
  assert.equal(at('2015-05-01T12:00:00.000Z', key({ absoluteEpisodePrior: 28 })).verdict, 'verified', 'the neighbour on the chain')
  const older = key({ relatedTitles: [key().relatedTitles[0], { id: 99, relationType: 'SEQUEL', format: 'TV', episodes: 24, year: 2006, premiered: 20060107, titles: ['Example Saga Night'] }] })
  assert.equal(at('2016-02-06T12:00:00.000Z', older).verdict, 'verified', 'a sequel older than the target')
}
// A group's chain-counted run (`groupChain`) needs ani.zip's absolute, a run from the chain's start (`chain + 1`) and no later
// sequel of any format out by then (`Chaos;Child - 14`: the film sequel's second part, numbered on).
{
  const key = (extra = {}) => ({ ...tv, anilistId: 94, nextEpisode: 4, episodes: 12, seasonHint: 3, mappedSeason: 3, mappedEpisode: 4, absoluteEpisode: 31, chainEpisodes: 24, year: 2015,
    startAirDate: '2015-04-04T15:00:00.000Z', title: 'Example Saga BorN', rawSearchTitles: ['Example Saga BorN'], titles: ['Example Saga BorN'],
    relatedTitles: [{ id: 95, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2013, titles: ['Example Saga New'] }], ...extra })
  const line = '[Grp] Example Saga BorN - 28 [720p].mkv'
  const run = (pool, target, pubDate) => verifyBenchmarkCandidate({ title: line, groupListing: groupListing(line, pool), ...(pubDate ? { pubDate } : {}) }, target)
  const own = ['[Grp] Example Saga BorN - 25 [720p].mkv', '[Grp] Example Saga BorN - 26 [720p].mkv']
  assert.equal(run(own, key(), '2016-01-01T00:00:00.000Z').verdict, 'verified', 'the group counts on from the chain')
  assert.notEqual(run(own, key({ absoluteEpisode: null, mappedEpisode: null, mappedSeason: null }), '2016-01-01T00:00:00.000Z').verdict, 'verified', 'no absolute to read it apart')
  assert.notEqual(run(['[Grp] Example Saga BorN - 26 [720p].mkv', '[Grp] Example Saga BorN - 27 [720p].mkv'], key(), '2016-01-01T00:00:00.000Z').verdict, 'verified', 'a run not from the chain start')
  const film = key({ relatedTitles: [...key().relatedTitles, { id: 96, relationType: 'SEQUEL', format: 'MOVIE', episodes: 1, year: 2015, premiered: 20150901, titles: ['Example Saga BorN Movie'] }] })
  assert.notEqual(run(own, film, '2016-01-01T00:00:00.000Z').verdict, 'verified', 'a film sequel out by then')
  assert.equal(run(own, film, '2015-07-01T00:00:00.000Z').verdict, 'verified', 'before the film sequel')
}
// An extras word opening the phrase after the key's number where ani.zip titles the key otherwise is the cut's name
// (`- 12 - Special Announcement`), not a title; one the key's own title holds is its own.
{
  const titled = { ...tv, episodeTitles: { own: ['thepromiseofthewind'], other: [] } }
  assert.notEqual(listing('[Grp] Example Saga - 03 - Special Announcement [720p].mkv', titled).verdict, 'verified', 'a notice opening the phrase')
  assert.notEqual(listing('[Grp] Example Saga - 03 - Announcement [720p].mkv', titled).verdict, 'verified', 'an announcement')
  assert.equal(listing('[Grp] Example Saga - 03 - Special Training [720p].mkv', { ...tv, episodeTitles: { own: ['specialtraining'], other: [] } }).verdict, 'verified', 'the own title of the key')
  assert.equal(listing('[Grp] Example Saga - 03 - The Promise of the Wind [720p].mkv', titled).verdict, 'verified', 'the title')
  // One rule for the dashed, set-off and padded forms (`extrasPhraseOpening`): a cut, performance or version word opening the phrase.
  for (const line of ['- 03 - Special Edition', '- 03 Soundtrack', '- 03 Live', '003 Theatrical Version', '003 Summary', '- 03 - Compilation', '- 03 Staff Credits']) {
    assert.notEqual(listing(`[Grp] Example Saga ${line} [720p].mkv`, titled).verdict, 'verified', `extras word opening: ${line}`)
  }
  assert.notEqual(listing('[Grp] Example Saga Theater - 03 [720p].mkv', titled).verdict, 'verified', 'a theater spin-off before the number')
  assert.equal(listing('[Grp] Example Saga - 03 Live with the Wind [720p].mkv', { ...tv, episodeTitles: { own: ['livewiththewind'], other: [] } }).verdict, 'verified', 'the key title opens with it')
  assert.notEqual(listing('[Grp] Example Saga - 03 Song [720p].mkv', { ...tv, episodeTitles: { own: ['songofthebugs'], other: [] } }).verdict, 'verified', 'the word alone is no longer title')
  assert.notEqual(listing('[Grp] Example Saga - 03 Behind The Scenes [720p].mkv', { ...tv, episodeTitles: { own: ['revelationsfrombehindthescenes'], other: [] } }).verdict, 'verified', 'a few words of a longer title')
  assert.equal(listing('[Grp] Example Saga - 03 Event [720p].mkv', { ...tv, episodeTitles: { own: ['event'], other: [] } }).verdict, 'verified', 'the key title itself')
  assert.equal(listing('[Grp] Example Saga 003 The Day Everything Changed [720p].mkv', titled).verdict, 'verified', 'a padded title')
  // A padded number after a season word or inside an open bracket is no titled episode (`(Show Season 03 Blu ray)`).
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga S03 (BD 1080p) (Example Saga Season 03 Blu ray)' }, { ...tv, nextEpisode: 10 }).statedEpisode, null, 'a season number before words')
  assert.equal(listing('[Grp] Example Saga - 03 - Pilot [720p].mkv', tv).verdict, 'verified', 'a story part, ani.zip titling none')
}
// A season the target's own catalog name declares (`Example Saga S2`) is the target on a line stating it (`Season 2 - 02`) with one of its keys,
// where TVDB numbers the target on in season 1; not when a related serial work answers to a name of that season.
{
  const s2 = (extra = {}) => ({ ...tv, anilistId: 99, nextEpisode: 2, episodes: 12, latestAired: 12, seasonHint: 1, mappedSeason: 1, mappedEpisode: 14,
    absoluteEpisode: 14, chainEpisodes: 12, year: 2015, title: 'Example Saga S2', rawSearchTitles: ['Example Saga S2'], titles: ['Example Saga S2'],
    relatedTitles: [{ id: 100, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2015, titles: ['Example Saga'] }], ...extra })
  assert.equal(listing('[Grp] Example Saga Season 2 - 02 [720p].mkv', s2()).verdict, 'verified', 'the own name season')
  assert.ok(listing('[Grp] Example Saga Season 3 - 02 [720p].mkv', s2()).conflicts.includes('wrong_season'), 'another season')
  assert.notEqual(listing('[Grp] Example Saga Season 2 - 02 [720p].mkv', s2({ relatedTitles: [...s2().relatedTitles,
    { id: 101, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2017, titles: ['Example Saga Season 2'] }] })).verdict, 'verified', 'a related work of that season')
  assert.notEqual(listing('[Grp] Example Saga Season 2 - 02 [720p].mkv', s2({ relatedTitles: [] })).verdict, 'verified', 'no serial prequel')
}
// A particle before an ordinal is no episode label (`Kyoushitsu e 2nd Season - 04`); a bilingual name may follow the
// dashed number after a bar (`- 03 | Other Name [English Dub]`).
{
  const ko2 = { ...tv, anilistId: 5, seasonHint: 2, mappedSeason: 2, mappedEpisode: 3, rawSearchTitles: ['Kyoukai e 2nd Season', 'Road to the Border II'],
    titles: ['Kyoukai e 2nd Season', 'Road to the Border II'], relatedTitles: [{ id: 6, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2009, titles: ['Kyoukai e'] }] }
  assert.equal(listing('[Grp] Kyoukai e 2nd Season - 03 [English Dub] [1080p]', ko2).verdict, 'verified', 'particle before an ordinal')
  assert.ok(listing('[Grp] Kyoukai e 2nd Season - 04 [English Dub] [1080p]', ko2).conflicts.includes('wrong_episode'), 'particle line, another key')
  assert.equal(listing('[Grp] Example Saga - 03 | Example Saga [English Dub] [1080p]', tv).verdict, 'verified', 'a name after a bar')
  assert.ok(listing('[Grp] Example Saga - 03 | Example Saga [English Dub] [1080p]', { ...tv, nextEpisode: 4 }).conflicts.includes('wrong_episode'), 'bar line, another key')
  // A related work's name after the bar leaves the number to neither (`Overlord - 04 | Overlord II`); the franchise head is fine.
  const withSequel = { ...tv, relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2018, titles: ['Example Saga II'] }] }
  assert.notEqual(listing('[Grp] Example Saga - 03 | Example Saga II [English Dub] [1080p]', withSequel).verdict, 'verified', 'a sequel named after the bar')
  const second = { ...tv, anilistId: 2, rawSearchTitles: ['Example Saga II'], titles: ['Example Saga II'],
    relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2015, titles: ['Example Saga'] }] }
  assert.equal(listing('[Grp] Example Saga II - 03 | Example Saga [English Dub] [1080p]', second).verdict, 'verified', 'the franchise head after the bar')
}
// A dashed number followed by words is read by the dash rules, not as a padded titled number (`- 01 Special Edition`); a later
// part of a target declaring none restarts its count (`Part 2 - 03` of a two-cour entry names no key).
assert.notEqual(listing('[Grp]_Example_Saga_-_03_Special Edition_[BD][720p].mp4', tv).verdict, 'verified', 'dashed number, words after it')
assert.ok(listing('[Grp] Example Saga Part 2 - 03 [1080p].mkv', { ...tv, episodes: 25, latestAired: 25 }).uncertainties.includes('unproven_part_restart_episode'), 'an undeclared later part')
assert.equal(listing('[Grp] Example Saga - 03 [1080p].mkv', { ...tv, episodes: 25, latestAired: 25 }).verdict, 'verified', 'no part stated')
assert.equal(listing('[Grp] Example Saga - 03 - The Mystery Tour (Part 2) [1080p].mkv', { ...tv, episodes: 25, latestAired: 25 }).verdict, 'verified', 'a story part after the number')
assert.equal(listing('[Grp] Example Saga - 03 Provisional Title [1080p]', tv).verdict, 'verified', 'dashed number, an episode title after it')
// ---- review round 23, fix pass 3 (strict-title-v74 / strict-file-v81 / audit-target-v43) ----------------------------
// A second cour numbered 1-22 after a 13-episode first: key 14's own number is key 1's count on too (`weeklyRelease.earlier`, key 1
// aired three months before), so in key 14's week it is key 14's; the count on (`- 14`) in key 1's week is key 1's, ani.zip's
// absolute dropped or not (`later`). Out of the week neither reading is placed.
{
  const day = (k) => new Date(Date.UTC(2024, 6, 10) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 2, episodeNumber: i + 1, absoluteEpisodeNumber: 14 + i }]))
  assert.deepEqual(weeklyReleaseFacts({ episodes: rows }, 14).earlier, [14], 'key 1 counts on to 14, three months before')
  assert.deepEqual(weeklyReleaseFacts({ episodes: rows }, 1).later, [14], 'key 14 carries 14 later')
  assert.equal(weeklyReleaseFacts({ episodes: rows }, 3).earlier, undefined, 'no key counts on to 3')
  const near = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 1, episodeNumber: i + 1, absoluteEpisodeNumber: 2 + i }]))
  assert.equal(weeklyReleaseFacts({ episodes: near }, 2).earlier, undefined, 'the key counting on to 2 aired a week before')
  const at = (k) => ({ nextEpisode: k, mappedEpisode: k, episodeAirDate: episodeRowAirDate(rows[k]), followingAirDate: episodeRowAirDate(rows[k + 1]), weeklyRelease: weeklyReleaseFacts({ episodes: rows }, k) })
  const cour = { ...tv, anilistId: 78, episodes: 22, latestAired: 22, seasonHint: 2, chainEpisodes: 13, mappedSeason: 2, year: 2024, title: 'Example Saga (2024)',
    rawSearchTitles: ['Example Saga (2024)'], titles: ['Example Saga (2024)'], relatedTitles: [{ id: 79, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2024, titles: ['Example Saga'] }] }
  const week = (k, days = 1) => new Date(Date.parse(rows[k].airDate) + days * 864e5).toISOString()
  const line = '[Grp] Example Saga - 14 [720p].mkv'
  assert.equal(weeklyAiringDoubt({ ...cour, ...at(14), absoluteEpisode: 27 }, { lines: [line], episode: 14, season: null }, Date.parse(week(14))), null, 'key 14 in its week')
  assert.equal(weeklyAiringDoubt({ ...cour, ...at(14), absoluteEpisode: 27 }, { lines: [line], episode: 14, season: null }, Date.parse(week(14, 40))), 'window', 'a month on')
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: week(1) }, { ...cour, ...at(1), absoluteEpisode: null }).verdict, 'verified', 'counted on in key 1 week')
  // Round 27: the count on is the key's while nearer key 1 than key 14 (`countedKeyNumber`), not only until key 2 aired.
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: week(1, 10) }, { ...cour, ...at(1), absoluteEpisode: null }).verdict, 'verified', 'counted on, before key 14 aired')
  assert.ok(verifyBenchmarkCandidate({ title: line, pubDate: week(14) }, { ...cour, ...at(1), absoluteEpisode: null }).conflicts.includes('wrong_episode'), 'counted on, after key 14 aired')
  assert.notEqual(verifyBenchmarkCandidate({ title: line, pubDate: week(1) }, { ...cour, ...at(14), absoluteEpisode: 27 }).verdict, 'verified', 'key 14 before it aired')
}
// A parenthesis one of the target's own names carries is its name (`Kaiko sareta Ankoku Heishi (30-dai) no Slow na Second Life`).
{
  const paren = { ...tv, anilistId: 80, title: 'Example (30-dai) no Saga', rawSearchTitles: ['Example (30-dai) no Saga'], titles: ['Example (30-dai) no Saga'] }
  assert.equal(listing('[Grp] Example (30-dai) no Saga - 03 [720p].mkv', paren).verdict, 'verified', 'the own parenthesis')
  assert.notEqual(listing('[Grp] Example (40-dai) no Saga - 03 [720p].mkv', paren).verdict, 'verified', 'another parenthesis')
  const worded = { ...paren, title: 'Example (Kari) no Saga', rawSearchTitles: ['Example (Kari) no Saga'], titles: ['Example (Kari) no Saga'] }
  // Round 30: a parenthesis of words the target's own title carries is its name too (`Girlfriend (Kari)`), and so is one closing an
  // own title the line spells up to it (`Girl Friend (Beta)` for `Girl Friend BETA`); a kind word stays a qualifier.
  assert.equal(listing('[Grp] Example (Kari) no Saga - 03 [720p].mkv', worded).verdict, 'verified', 'an own parenthesis of words')
  const closing = { ...paren, title: 'Example Saga BETA', rawSearchTitles: ['Example Saga BETA'], titles: ['Example Saga BETA'] }
  assert.equal(listing('[Grp] Example Saga (Beta) 03 [720p].mkv', closing).verdict, 'verified', 'a parenthesis closing an own title')
  assert.notEqual(listing('[Grp] Example Saga (Gamma) 03 [720p].mkv', closing).verdict, 'verified', 'another closing word')
}
// The key's own number TVDB gives a later key in a later season (`later`) is the key's within its week; a season the target's
// own catalog names declare is its own (`catalogOwnSeason`: `Fairy Tail S2 - 05` for TVDB's season 5).
{
  const day = (k) => new Date(Date.UTC(2014, 3, 5) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: i < 12 ? 5 : 6, episodeNumber: (i % 12) + 1, absoluteEpisodeNumber: 176 + i }]))
  assert.deepEqual(weeklyReleaseFacts({ episodes: rows }, 5).later, [5], 'key 17 is TVDB S6E05, a later key')
  assert.equal(weeklyReleaseFacts({ episodes: rows }, 17).later, undefined, 'no other key carries 17')
  const ft = { ...tv, anilistId: 82, nextEpisode: 5, episodes: 102, seasonHint: 5, year: 2014, title: 'Example Saga (2014)',
    rawSearchTitles: ['Example Saga (2014)', 'Example Saga Season 2'], titles: ['Example Saga (2014)', 'Example Saga Season 2'],
    relatedTitles: [{ id: 83, relationType: 'PREQUEL', format: 'TV', episodes: 175, year: 2009, titles: ['Example Saga'] }] }
  assert.equal(catalogOwnSeason(ft, 2, 5), true, 'the catalog name declares season 2')
  assert.equal(catalogOwnSeason(ft, 3, 5), false, 'no name declares season 3')
  assert.equal(catalogOwnSeason({ ...ft, relatedTitles: [...ft.relatedTitles, { id: 84, relationType: 'SEQUEL', format: 'TV', episodes: 51, year: 2018, titles: ['Example Saga Season 2'] }] }, 2, 5), false,
    'a related serial work of that season')
}
// ---- review round 24, fix pass 1 (strict-title-v78 / strict-file-v85 / audit-target-v43) ----------------------------
// A line named, word for word, as a work off the target's chain that holds the number is that work's, whatever week it went out
// (`[CR] Sailor Moon - 006`, the 1992 series, in `Sailor Moon Crystal` key 6's week); the target's own name is placed by the week.
{
  const day = (k) => new Date(Date.UTC(2014, 6, 5) + (k - 1) * 14 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 1, episodeNumber: i + 1, absoluteEpisodeNumber: i + 1 }]))
  const crystal = { ...tv, anilistId: 90, nextEpisode: 6, mappedEpisode: 6, absoluteEpisode: 6, episodes: 12, year: 2014, title: 'Example Saga Crystal',
    rawSearchTitles: ['Example Saga Crystal'], titles: ['Example Saga Crystal'], episodeAirDate: episodeRowAirDate(rows[6]), weeklyRelease: weeklyReleaseFacts({ episodes: rows }, 6),
    relatedTitles: [{ id: 91, relationType: 'ALTERNATIVE', format: 'TV', episodes: 46, year: 1992, premiered: 19920307, titles: ['Example Saga'] }] }
  const posted = Date.parse(rows[6].airDate) + 864e5
  assert.equal(weeklyAiringDoubt(crystal, { lines: ['[Grp] Example Saga - 006 [720p].mkv'], episode: 6, season: null }, posted), 'homonym', 'the older work named whole')
  assert.equal(weeklyAiringDoubt(crystal, { lines: ['[Grp] Example Saga Crystal - 06 [720p].mkv'], episode: 6, season: null }, posted), null, 'the own name')
  assert.equal(weeklyAiringDoubt({ ...crystal, relatedTitles: [{ ...crystal.relatedTitles[0], episodes: 4 }] },
    { lines: ['[Grp] Example Saga - 006 [720p].mkv'], episode: 6, season: null }, posted), null, 'an older work short of the number')
  assert.equal(weeklyAiringDoubt({ ...crystal, relatedTitles: [{ ...crystal.relatedTitles[0], year: 2015, premiered: 20150101 }] },
    { lines: ['[Grp] Example Saga - 006 [720p].mkv'], episode: 6, season: null }, posted), null, 'a work not out yet')
}
// A weekly line of the key's number posted in a serial sequel's key week, not while the target's key aired, is the sequel's: name
// and year shared (`[CameEsp] Mononogatari (2023) - 02`), or a season only the sequel's titles state.
{
  const first = { ...tv, anilistId: 92, nextEpisode: 2, episodes: 12, year: 2023, title: 'Example Saga', episodeAirDate: '2023-01-16T15:00:00.000Z', followingAirDate: '2023-01-23T15:00:00.000Z',
    startAirDate: '2023-01-09', relatedTitles: [{ id: 93, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2023, premiered: 20230703, titles: ['Example Saga 2nd Season', 'Example Saga (2023)'] }] }
  const line = '[Grp] Example Saga (2023) - 02 [720p].mkv'
  assert.ok(verifyBenchmarkCandidate({ title: line, pubDate: '2023-07-10T16:00:00.000Z' }, first).uncertainties.includes('unproven_sequel_week'), 'in the sequel key 2 week')
  assert.ok(!verifyBenchmarkCandidate({ title: line, pubDate: '2023-01-17T16:00:00.000Z' }, first).uncertainties.includes('unproven_sequel_week'), 'in its own key 2 week')
  assert.ok(!verifyBenchmarkCandidate({ title: line, pubDate: '2023-08-20T16:00:00.000Z' }, first).uncertainties.includes('unproven_sequel_week'), 'out of either week')
  assert.ok(!verifyBenchmarkCandidate({ title: '[Grp] Example Saga S1 - 02 [720p].mkv', pubDate: '2023-07-10T16:00:00.000Z' }, first).uncertainties.includes('unproven_sequel_week'),
    'a season the sequel is not')
  assert.ok(!verifyBenchmarkCandidate({ title: '[Grp] Example Saga (2023) - 02 [BD 1080p].mkv', pubDate: '2023-07-10T16:00:00.000Z' }, first).uncertainties.includes('unproven_sequel_week'), 'a disc rip')
  const named = { ...first, title: 'Example Saga S', rawSearchTitles: ['Example Saga S'], titles: ['Example Saga S'],
    relatedTitles: [{ ...first.relatedTitles[0], titles: ['Example Saga SuperS'] }] }
  assert.ok(!verifyBenchmarkCandidate({ title: '[Grp] Example Saga S - 02 [720p].mkv', pubDate: '2023-07-10T16:00:00.000Z' }, named).uncertainties.includes('unproven_sequel_week'),
    'a name the sequel does not answer to')
}
// Season 1 of a name counts on through its parts only where the prequel is a later part or season of the season the line's name
// states, or its own title as spelled: `Example Saga S01E13` beside a prequel `Example Saga 2nd Season` is the first season's.
{
  const part2 = { ...tv, anilistId: 94, nextEpisode: 1, mappedSeason: 2, mappedEpisode: 13, episodes: 12, seasonHint: 2,
    rawSearchTitles: ['Example Saga 2nd Season Part 2'], titles: ['Example Saga 2nd Season Part 2'],
    relatedTitles: [{ id: 95, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2022, titles: ['Example Saga!!', 'Example Saga 2nd Season'] }] }
  assert.equal(nameSeasonOneCountsOn(part2, '[Grp] Example Saga S01E13 [1080p].mkv', 13), false, 'the first season of the name')
  assert.equal(nameSeasonOneCountsOn(part2, '[Grp] Example Saga!! S01E13 [1080p].mkv', 13), true, 'the prequel spelled as titled')
  assert.equal(nameSeasonOneCountsOn(part2, '[Grp] Example Saga 2nd Season S01E13 [1080p].mkv', 13), true, 'the season the name states')
}
// A period closing the name right before the first season the target is stops the sentence (`... Second Life. S01 (KuroUma)`).
{
  const life = { ...tv, anilistId: 96, title: 'Example Saga Second Life', rawSearchTitles: ['Example Saga Second Life'], titles: ['Example Saga Second Life'] }
  assert.ok(!listing('Example Saga Second Life. S01 (Grp) (BD-1080p HEVC)', { ...life, nextEpisode: null }).uncertainties.includes('unproven_title_qualifier'), 'a period before S01')
  assert.ok(listing('[Grp] Example Saga Second Life. - 03 [720p].mkv', life).uncertainties.includes('unproven_title_qualifier'), 'a period closing the name')
  assert.ok(listing('Example Saga Second Life. S01 (Grp) (BD-1080p HEVC)', { ...life, nextEpisode: null, relatedTitles: [{ id: 97, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2015, titles: ['Example Saga Second Life.'] }] })
    .uncertainties.includes('unproven_title_qualifier'), 'a related work titled so')
}
// ---- review round 24, fix pass 2 (strict-title-v80 / strict-file-v87 / audit-target-v43) ----------------------------
// A number counted on past the target's own count (ani.zip's absolute), posted in a serial sequel's week of the key it counts on
// to, is the sequel's (`Golden Kamuy 2nd Season - 14` in the third season's key-2 week), the target's own season stated too; and a
// season TVDB files the target before (`Bungou Stray Dogs S02E05` for AniList's second season, TVDB's first) may be the sequel's.
{
  const second = { ...tv, anilistId: 98, nextEpisode: 2, episodes: 12, seasonHint: 2, absoluteEpisode: 14, chainEpisodes: 12, mappedSeason: 1, mappedEpisode: 14, year: 2018,
    title: 'Example Saga 2nd Season', rawSearchTitles: ['Example Saga 2nd Season'], titles: ['Example Saga 2nd Season'],
    episodeAirDate: '2018-10-15T15:00:00.000Z', followingAirDate: '2018-10-22T15:00:00.000Z', startAirDate: '2018-10-08',
    relatedTitles: [{ id: 99, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2020, premiered: 20201005, titles: ['Example Saga 3rd Season'] }] }
  const week = (title, pubDate) => verifyBenchmarkCandidate({ title, pubDate }, second).uncertainties.includes('unproven_sequel_week')
  assert.ok(week('[Grp] Example Saga 2nd Season - 14 [1080p].mkv', '2020-10-12T16:00:00.000Z'), 'counted on in the sequel\'s key-2 week')
  assert.ok(!week('[Grp] Example Saga 2nd Season - 14 [1080p].mkv', '2018-10-16T16:00:00.000Z'), 'in its own key week')
  assert.ok(!week('[Grp] Example Saga 2nd Season - 14 [1080p].mkv', '2020-11-20T16:00:00.000Z'), 'out of the sequel\'s week')
  const fifth = { ...second, nextEpisode: 5, absoluteEpisode: 17, mappedEpisode: 17, episodeAirDate: '2018-11-05T15:00:00.000Z', followingAirDate: '2018-11-12T15:00:00.000Z' }
  const tvdb = (title, target = fifth) => verifyBenchmarkCandidate({ title, pubDate: '2020-11-02T16:00:00.000Z' }, target).uncertainties.includes('unproven_sequel_week')
  assert.ok(tvdb('[Grp] Example Saga S02E05 [1080p].mkv'), 'a season TVDB files the target before')
  assert.ok(!tvdb('[Grp] Example Saga S02E05 [1080p].mkv', { ...fifth, mappedSeason: 2, mappedEpisode: 5 }), 'TVDB\'s own season of the target')
}
// ---- review round 24, fix pass 3 (strict-title-v81 / strict-file-v88 / audit-target-v43) ----------------------------
// A catalog name closing a serial prequel's whole title with a number declares that season (`Haikyuu!! TO THE TOP 2` after
// `Haikyuu!! TO THE TOP`: `… To the Top 2nd Season`).
{
  const top2 = { ...tv, anilistId: 101, nextEpisode: 1, episodes: 12, seasonHint: 4, title: 'Example Volley TO THE TOP 2', rawSearchTitles: ['Example Volley TO THE TOP 2'],
    titles: ['Example Volley TO THE TOP 2'], relatedTitles: [{ id: 102, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2020, titles: ['Example Volley TO THE TOP', 'Example Volley Season 4'] }] }
  assert.equal(catalogOwnSeason(top2, 2, 1), true)
  assert.equal(catalogOwnSeason(top2, 3, 1), false, 'another number')
  assert.equal(catalogOwnSeason({ ...top2, relatedTitles: [{ ...top2.relatedTitles[0], titles: ['Example Volley'] }] }, 2, 1), false, 'no prequel of that title')
  assert.equal(catalogOwnSeason({ ...top2, relatedTitles: [...top2.relatedTitles, { id: 103, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Volley Season 2'] }] }, 2, 1), false,
    'a related series of that season')
}
// ---- review round 25, fix pass 1 (strict-title-v82 / strict-file-v89 / audit-target-v44) ----------------------------
// The relation snapshot adds a serial sequel's own serial sequels (resolved through the library): a weekly line posted in their
// weeks is theirs (`Future Card Buddyfight - 27` in Buddyfight DDD's), as is one the sequel answers to by the franchise stem the
// target's own title closes with a word of its own (`Anime de Training! XX` for `Anime De Training Ex - 3`). The line's own group
// numbering its run past the sequel's count (`- 09` beside `- 02`, eight keys in the sequel) runs the target's count.
{
  const node = (id, format, episodes, startDate, title, edges = []) => ({ id, type: 'ANIME', format, episodes, startDate, title: { romaji: title }, synonyms: [], relations: { edges } })
  const third = node(203, 'TV', 50, { year: 2016, month: 4, day: 2 }, 'Example Saga DDD')
  const second = node(202, 'TV', 50, { year: 2015, month: 4, day: 11 }, 'Example Saga 100', [{ relationType: 'SEQUEL', node: third }])
  const first = node(201, 'TV', 64, { year: 2014, month: 1, day: 4 }, 'Example Saga', [{ relationType: 'SEQUEL', node: second }, { relationType: 'SEQUEL', node: node(204, 'MOVIE', 1, null, 'Example Saga Film') }])
  // Round 26: the later parts are the target's `sequelChain`, apart from its direct relations (which every alias, pack and owner
  // gate reads alone); only the sequel-week reading weighs them.
  const { relatedTitles: snapshot, sequelChain: chain } = benchmarkRelatedTitleSnapshot(first, (id) => ({ 202: second }[id] || null))
  assert.deepEqual(snapshot.map((relation) => relation.id), [202, 204], 'the direct relations')
  assert.deepEqual(chain.map((relation) => [relation.id, relation.relationType]), [[203, 'SEQUEL']], 'the serial sequel of a sequel is the chain')
  assert.deepEqual(benchmarkRelatedTitleSnapshot(first).sequelChain, [], 'nothing resolved, no chain')
  const target = { ...tv, anilistId: 201, nextEpisode: 27, episodes: 64, year: 2014, title: 'Example Saga', episodeAirDate: '2014-07-11T15:00:00.000Z', relatedTitles: snapshot, sequelChain: chain }
  const week = (title, pubDate, listing = null, t = target) => verifyBenchmarkCandidate({ title, pubDate, groupListing: listing }, t).uncertainties.includes('unproven_sequel_week')
  assert.ok(week('[Grp] Example Saga - 27 [720p].mkv', '2016-10-01T12:00:00.000Z'), 'two parts on')
  assert.ok(!week('[Grp] Example Saga - 27 [720p].mkv', '2016-10-01T12:00:00.000Z', null, { ...target, sequelChain: [] }), 'the direct sequel alone')
  const ex = { ...tv, anilistId: 210, nextEpisode: 3, episodes: 12, year: 2015, title: 'Anime De Training! EX', rawSearchTitles: ['Anime De Training! EX'], titles: ['Anime De Training! EX'],
    episodeAirDate: '2015-10-26T15:00:00.000Z', relatedTitles: [{ id: 211, relationType: 'SEQUEL', format: 'TV_SHORT', episodes: 12, year: 2016, premiered: 20161005, titles: ['Anime de Training! XX'] }] }
  assert.ok(week('[Grp] Anime De Training Ex - 3 [720p].mkv', '2016-10-20T12:00:00.000Z', null, ex), 'the stem the own title closes')
  const valk = { ...tv, anilistId: 220, nextEpisode: 2, episodes: 10, year: 2019, episodeAirDate: '2019-07-04T15:00:00.000Z',
    relatedTitles: [{ id: 221, relationType: 'SEQUEL', format: 'ONA', episodes: 8, year: 2020, premiered: 20200716, titles: ['Example Saga II'] }] }
  const line = '[Grp] Example Saga - 02 [1080p].mkv'
  assert.ok(week(line, '2020-07-24T12:00:00.000Z', null, valk), 'in the sequel\'s key-2 week')
  assert.ok(!week(line, '2020-07-24T12:00:00.000Z', ['[Grp] Example Saga - 01 [1080p].mkv', '[Grp] Example Saga - 09 [1080p].mkv'], valk), 'a run past the sequel\'s eight')
  assert.ok(week(line, '2020-07-24T12:00:00.000Z', ['[Grp] Example Saga\'\' - 09 [1080p].mkv'], valk), 'a run under another name as written')
  assert.ok(week('[Grp] Example Saga 02.mkv', '2020-07-24T12:00:00.000Z', ['[Grp] Example Saga 2020 01.mkv'], valk), 'a year is no run number')
  assert.ok(!week(line, '2020-07-17T12:00:00.000Z', null, valk), 'before the sequel\'s key 2 aired')
  // The group listing keeps where a run ends; a resolution is no run number.
  const rows = Array.from({ length: 24 }, (_, i) => `[Grp] Example Saga - ${String(i).padStart(2, '0')} [1080p].mkv`)
  assert.equal(groupListing('[Grp] Example Saga - 10 [1080p].mkv', [...rows, '[Grp] Example Saga [1080p][Batch]']).at(-1), rows[23])
}
// A season the own catalog name states only by its numeral, which a serial sequel's titles state as a season (`D.C.II S02E05`), names
// neither; a phrase opening with an extra's word right before the number names the extra (`Show - Prologue - 02`); a related work
// titled with the name after a bar is that work's (`- 04 | BAKI`), though an own synonym opens with it.
{
  const dc = { ...tv, anilistId: 240, nextEpisode: 5, seasonHint: 2, mappedSeason: 1, mappedEpisode: 5, title: 'Example Saga II', rawSearchTitles: ['Example Saga II'],
    titles: ['Example Saga II', 'Example Saga 2nd Season'], relatedTitles: [{ id: 241, relationType: 'PREQUEL', format: 'TV', episodes: 26, titles: ['Example Saga S.S.'] },
      { id: 242, relationType: 'SEQUEL', format: 'TV', episodes: 13, titles: ['Example Saga II Second Season'] }] }
  assert.ok(listing('[Grp] Example Saga II S02E05 [1080p].mkv', dc).uncertainties.includes('unproven_numeral_season'))
  assert.ok(!listing('[Grp] Example Saga II S02E05 [1080p].mkv', { ...dc, relatedTitles: dc.relatedTitles.slice(0, 1) }).uncertainties.includes('unproven_numeral_season'), 'no sequel of that season')
  assert.notEqual(listing('[Grp] Example Saga - Prologue - 03 [1080p].mkv', tv).verdict, 'verified', 'a phrase before the number')
  assert.notEqual(listing('[Grp] [Example Saga] - Bonus - 03 [1080p].mkv', { ...tv, rawSearchTitles: ['[Example Saga]'], titles: ['[Example Saga]'] }).verdict, 'verified', 'a bracketed name')
  const baki = { ...tv, anilistId: 250, nextEpisode: 4, rawSearchTitles: ['Example Saga: Maximum', 'SAGA the Example II'], titles: ['Example Saga: Maximum', 'saga'],
    relatedTitles: [{ id: 251, relationType: 'SEQUEL', format: 'ONA', episodes: 26, titles: ['Saga'] }] }
  assert.notEqual(listing('[Grp] Example Saga: Maximum - 04 | SAGA [English Dub] [1080p].mkv', baki).verdict, 'verified', 'a related work titled with the name')
  assert.equal(listing('[Grp] Example Saga: Maximum - 04 | SAGA [English Dub] [1080p].mkv', { ...baki, relatedTitles: [{ ...baki.relatedTitles[0], relationType: 'PREQUEL' }] }).verdict, 'verified',
    'the prequel titled with the name: the franchise head')
}
// ---- review round 25, fix pass 2 (strict-title-v83 / strict-file-v90 / audit-target-v44) ----------------------------
// A name glued to the installment it closes (`danmachi5 - 07`) is the name and the number apart, when the letters are an own name
// without its season words and the number is the target's own installment.
{
  const fifth = { ...tv, anilistId: 260, nextEpisode: 7, allowedEpisodes: [7], seasonHint: 5, mappedSeason: 5, mappedEpisode: 7, title: 'Example Saga V',
    rawSearchTitles: ['Example Saga V', 'ExSaga V'], titles: ['Example Saga V', 'exsaga s5', 'exsaga', 'ExSaga V'] }
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] exsaga5 - 07 [1080p].mkv', infoHash: hash }, fifth).verdict, 'verified')
  assert.notEqual(verifyBenchmarkCandidate({ title: '[Grp] exsaga4 - 07 [1080p].mkv', infoHash: hash }, fifth).verdict, 'verified', 'another installment')
  assert.notEqual(verifyBenchmarkCandidate({ title: '[Grp] exsagas5 - 07 [1080p].mkv', infoHash: hash }, fifth).verdict, 'verified', 'letters no own name')
}
// ---- review round 25, fix pass 3 (strict-title-v84 / strict-file-v91 / audit-target-v44) ----------------------------
// A one-episode extra named by its own subtitled title is that work whatever extras number ani.zip files it under; `Show OVA`
// is not. A film's line splitting its own title with its film word (`Show Movie 3 - Subtitle`) names the film.
{
  const parent = { id: 270, relationType: 'PARENT', format: 'TV', episodes: 12, year: 2011, titles: ['Example Saga'] }
  const extra = { ...tv, anilistId: 271, format: 'OVA', episodes: 1, latestAired: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null,
    mappedEpisode: 3, title: 'Example Saga: Winter Lantern', rawSearchTitles: ['Example Saga: Winter Lantern'], titles: ['Example Saga: Winter Lantern'],
    relatedTitles: [parent] }
  assert.equal(listing('[Grp] Example Saga: Winter Lantern - OVA [BD 720p].mkv', extra).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga - OVA [BD 720p].mkv', extra).verdict, 'verified', 'the franchise name names no one extra')
  const generic = { ...extra, title: 'Example Saga OVA', rawSearchTitles: ['Example Saga OVA'], titles: ['Example Saga OVA'] }
  assert.notEqual(listing('[Grp] Example Saga OVA [BD 720p].mkv', generic).verdict, 'verified', 'an own title of the format word only')
  assert.notEqual(listing('[Grp] Example Saga: Winter Lantern - OVA [BD 720p].mkv', { ...extra, relatedTitles: [] }).verdict, 'verified',
    'no related name to run on from')
  const film = { ...tv, anilistId: 272, format: 'MOVIE', episodes: 1, latestAired: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null, year: 2016,
    title: 'Example Saga: The Last Gate', rawSearchTitles: ['Example Saga: The Last Gate', 'Example Saga Movie 3'],
    titles: ['Example Saga: The Last Gate', 'Example Saga Movie 3'], relatedTitles: [parent] }
  assert.equal(listing('[Grp] Example Saga Movie 3 - The Last Gate [BD 1080p].mkv', film).verdict, 'verified')
  assert.equal(listing('[Grp] Eiga Example Saga - The Last Gate - Movie [1080p].mkv', film).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga Movie 2 - The Last Gate [BD 1080p].mkv', film).verdict, 'verified', 'another film number')
  assert.notEqual(listing('[Grp] Example Saga Movie 3 - The Lost Gate [BD 1080p].mkv', film).verdict, 'verified', 'another subtitle')
}
// ---- review round 26, fix pass 1 (strict-title-v85 / strict-file-v92 / audit-target-v45) ----------------------------
// A same-named work told apart only by the catalog's trailing format qualifier (`Show (OVA)`) answers to a line naming no number;
// a film number closing a bare own name counts another film; a numbered-part own title is read as written; a note set off after a
// one-episode work's name is the note's; with no date known the entry's year gates what is out before it; a prologue-counting
// entry's last key by AniList's number is unproven late, unless the group's run ends at the count.
{
  const pv = { ...tv, anilistId: 301, format: 'MUSIC', episodes: 1, latestAired: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null, year: 2008,
    title: 'Example Ballad', rawSearchTitles: ['Example Ballad'], titles: ['Example Ballad'],
    relatedTitles: [{ id: 302, relationType: 'CHARACTER', format: 'OVA', episodes: 1, year: 2010, premiered: 20100724, titles: ['Example Ballad (OVA)'] }] }
  assert.notEqual(listing('[Grp] Example Ballad (1920x1080 FLAC) [C4C0FFF3].mkv', pv).verdict, 'verified', 'the qualified namesake')
  assert.equal(listing('[Grp] Example Ballad (1920x1080 FLAC) [C4C0FFF3].mkv', { ...pv, relatedTitles: [{ ...pv.relatedTitles[0], titles: ['Example Ballad OVA'] }] }).verdict, 'verified',
    'a namesake by its format word')
  const film = { ...tv, anilistId: 303, format: 'MOVIE', episodes: 1, latestAired: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null, year: 2016,
    title: 'Lantern Ledger', rawSearchTitles: ['Lantern Ledger'], titles: ['Lantern Ledger'], relatedTitles: [] }
  assert.equal(listing('[Grp] Lantern Ledger Movie [BD 1080p].mkv', film).verdict, 'verified')
  assert.notEqual(listing('[Grp] Lantern Ledger Movie 2 [BD 1080p].mkv', film).verdict, 'verified', 'another film of the name')
  const subtitled = { ...film, title: 'Example Saga: The Last Gate', rawSearchTitles: ['Example Saga: The Last Gate'], titles: ['Example Saga: The Last Gate'] }
  assert.notEqual(listing('[Grp] Example Saga - The Last Gate - Movie 2 [BD 1080p].mkv', subtitled).verdict, 'verified', 'a franchise number nothing gives the film')
  assert.equal(listing('[Grp] Example Saga - The Last Gate - Movie 2 [BD 1080p].mkv', { ...subtitled, absoluteEpisode: 2 }).verdict, 'verified', 'the franchise number ani.zip gives it')
  assert.notEqual(listing('[Grp] Example Saga - The Last Gate (Movie 2) [BD 1080p].mkv', subtitled).verdict, 'verified', 'a bracketed franchise number')
  const exclaimed = { ...film, title: 'Example Saga! Lantern Night!', rawSearchTitles: ['Example Saga! Lantern Night!'], titles: ['Example Saga! Lantern Night!'] }
  assert.equal(listing('[Grp] Example Saga! Movie: Lantern Night! [BD][720p][AAC].mp4', exclaimed).verdict, 'verified', 'the line keeps its own closing mark')
  assert.notEqual(listing('[Grp] Lantern Ledger [Interview] [1080p].mkv', film).verdict, 'verified', 'a note after the film\'s name')
  assert.notEqual(listing('[Grp] Lantern Ledger (Soundtrack) [1080p].mkv', film).verdict, 'verified', 'its soundtrack')
  const extra = { ...film, format: 'OVA', title: 'Example Saga: Winter Lantern', rawSearchTitles: ['Example Saga: Winter Lantern'], titles: ['Example Saga: Winter Lantern'],
    relatedTitles: [{ id: 304, relationType: 'PARENT', format: 'TV', episodes: 12, year: 2011, titles: ['Example Saga'] }] }
  assert.notEqual(listing('[Grp] Example Saga: Winter Lantern (Recap) [1080p].mkv', extra).verdict, 'verified', 'a note after the extra\'s name')
  assert.notEqual(listing('[Grp] Example Saga: Winter Lantern [Bonus] [1080p].mkv', extra).verdict, 'verified', 'a bonus note')
  const future = { ...film, year: 2027 }
  assert.notEqual(verifyBenchmarkCandidate({ title: '[Grp] Lantern Ledger Movie [1080p].mkv', pubDate: '2025-01-01T00:00:00.000Z' }, future).verdict, 'verified', 'a year before its year')
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Lantern Ledger Movie [1080p].mkv', pubDate: '2027-03-01T00:00:00.000Z' }, future).verdict, 'verified')
  const prologue = { ...tv, anilistId: 305, nextEpisode: 13, episodes: 13, latestAired: 13, allowedEpisodes: [13], mappedEpisode: 12, mappedSeason: 1,
    sceneNumbering: { season: 1, episode: 12, shift: 'special' }, startAirDate: '2017-01-10T15:00:00.000Z', episodeAirDate: '2017-03-28T15:00:00.000Z', year: 2017 }
  const last = (pubDate, groupListing = null) => verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 13 [1080p].mkv', pubDate, groupListing }, prologue).verdict
  assert.notEqual(last('2017-09-29T08:00:00.000Z', ['[Grp] Example Saga - 12 [1080p].mkv', '[Grp] Example Saga - 14 [1080p].mkv']), 'verified', 'late, beside a 14')
  assert.equal(last('2017-09-29T08:00:00.000Z'), 'verified', 'late, no run past the count')
  assert.equal(last('2017-09-29T08:00:00.000Z', ['[Grp] Example Saga - 01 [1080p].mkv', '[Grp] Example Saga - 12 [1080p].mkv']), 'verified', 'a run ending at the count')
  const chained = { ...tv, sequelChain: [{ id: 306, relationType: 'SEQUEL', format: 'TV', episodes: 6, titles: ['Example Saga: Lantern Arc', 'Example Saga S'] }] }
  assert.ok(listing('[Grp] Example Saga: Lantern Arc - 03 [1080p].mkv', chained).conflicts.includes('wrong_sibling:306'), 'the title of a later part spelled whole')
  assert.equal(listing('[Grp] Example Saga Season 1 - 03 [1080p].mkv', chained).verdict, 'verified', 'the title of a later part only word for word')
}
// ---- review round 26, fix pass 2 (strict-title-v86 / strict-file-v93 / audit-target-v45) ----------------------------
// A line spelling the target's own unmarked title names no side work whose name closes in marks; AniList's chain count of a key TVDB
// numbers lower names it in its airing week, not after; an extra's name no related title opens as is its own.
{
  const shorts = { id: 311, relationType: 'SPIN_OFF', format: 'ONA', episodes: 24, year: 2011, premiered: 20110405, titles: ['Example Saga!'] }
  const series = { ...tv, episodes: 24, relatedTitles: [shorts] }
  assert.equal(listing('[Grp] Example Saga - 03 [1080p].mkv', series).verdict, 'verified', 'not the marked spin-off')
  assert.notEqual(listing('[Grp] Example Saga - 03 [1080p].mkv', { ...series, relatedTitles: [{ ...shorts, relationType: 'SEQUEL', year: 2013, premiered: 20130405 }] }).verdict,
    'verified', 'a marked sequel keeps its claim')
  assert.notEqual(listing('[Grp] Example Saga - 03 [1080p].mkv', { ...series, anilistId: 311, format: 'ONA', title: 'Example Saga!', rawSearchTitles: ['Example Saga!'],
    titles: ['Example Saga!'], relatedTitles: [{ ...shorts, id: 1, relationType: 'PARENT', format: 'TV', titles: ['Example Saga'] }] }).verdict, 'verified', 'the spin-off unspelled')
  const part2 = { ...tv, anilistId: 312, title: 'Example Saga Part 2', rawSearchTitles: ['Example Saga Part 2', 'Example Saga'], titles: ['Example Saga Part 2', 'Example Saga'],
    seasonHint: null, nextEpisode: 5, episodes: 11, latestAired: 11, chainEpisodes: 11, mappedSeason: 1, sceneNumbering: { season: 1, episode: 15, shift: 'drift' },
    episodeAirDate: '2025-08-04T15:00:00.000Z', followingAirDate: '2025-08-11T15:00:00.000Z', startAirDate: '2025-07-14T15:00:00.000Z', year: 2025,
    // The chain count 16 (`countedKeyNumber`) until halfway to key 6, TVDB's S01E16.
    weeklyRelease: { numbers: [5], until: '2025-08-11T15:00:00.000Z', counted: [{ number: 16, until: '2025-08-08T03:00:00.000Z' }] },
    relatedTitles: [{ id: 313, relationType: 'PREQUEL', format: 'ONA', episodes: 11, year: 2025, premiered: 20250111, titles: ['Example Saga'] }] }
  const drift = (title, pubDate) => verifyBenchmarkCandidate({ title, pubDate }, part2).verdict
  assert.equal(drift('Example Saga S01E16 1080p WEB-DL.mkv', '2025-08-05T10:00:00.000Z'), 'verified', 'the chain count in the week of the key')
  assert.notEqual(drift('Example Saga S01E16 1080p WEB-DL.mkv', '2025-08-13T10:00:00.000Z'), 'verified', 'once the next key aired')
  assert.notEqual(drift('Example Saga S01E15 1080p WEB-DL.mkv', '2025-08-05T10:00:00.000Z'), 'verified', 'the drifted TVDB number')
  const ova = { ...tv, anilistId: 314, format: 'OVA', title: 'Lantern Requiem: REBEL3199', rawSearchTitles: ['Lantern Requiem: REBEL3199', 'Lantern Requiem: Rebel 3199'],
    titles: ['Lantern Requiem: REBEL3199', 'Lantern Requiem: Rebel 3199'], episodes: 26, nextEpisode: 6, latestAired: 26, seasonHint: null, year: 2024,
    relatedTitles: [{ id: 315, relationType: 'PREQUEL', format: 'OVA', episodes: 8, year: 2021, premiered: 20211008, titles: ['Space Lantern 2205'] }] }
  assert.equal(listing('[Grp] Lantern Requiem - Rebel 3199 - 06 [1080p].mkv', ova).verdict, 'verified', 'no related title opens as the name of the extra')
  // Round 28 fix pass 2: an extra filed with no series is named by its own name too, unless another work answers to it.
  assert.equal(listing('[Grp] Lantern Requiem - Rebel 3199 - 06 [1080p].mkv', { ...ova, relatedTitles: [] }).verdict, 'verified', 'no relation known')
  assert.notEqual(listing('[Grp] Lantern Requiem - Rebel 3199 - 06 [1080p].mkv', { ...ova, relatedTitles: [], aliasOwners: [{ key: 'lanternrequiemrebel3199|1|1',
    id: 316, episodes: 26, year: 2023, format: 'TV', spellings: ['0'] }] }).verdict, 'verified', 'another work answers to the name')
}
// ---- review round 26, fix pass 3 (strict-title-v87) -------------------------------------------------------------------------
// The unmarked-title reading needs the target's own catalog name: a bare synonym (`Negima` of `Mahou Sensei Negima!`) may as well be
// the marked related work's (`Negima!?`), whose relation node carries no synonyms.
{
  const alt = { id: 316, relationType: 'ALTERNATIVE', format: 'TV', episodes: 26, year: 2006, premiered: 20061004, titles: ['Negima!?'] }
  const negima = { ...tv, anilistId: 317, title: 'Mahou Sensei Negima!', rawSearchTitles: ['Mahou Sensei Negima!', 'Negima'], titles: ['Mahou Sensei Negima!', 'Negima'],
    episodes: 26, latestAired: 26, year: 2005, relatedTitles: [alt] }
  assert.notEqual(listing('[Grp] Negima - 03 [1080p].mkv', negima).verdict, 'verified', 'a bare synonym the marked related work may answer to')
  assert.equal(listing('[Grp] Mahou Sensei Negima - 03 [1080p].mkv', negima).verdict, 'verified', 'the catalog name spelled without its mark')
}
// ---- review round 27, fix pass 1 (strict-title-v88 / strict-file-v94 / audit-target-v46) ----------------------------
// A part closing an episode title is the story's; a numberless line names a work answering to the bare name as much as a target
// every own title of which qualifies it; a film count nothing gives the film is another's, bracketed too; a groupless line shows no
// run for a prologue-counting last key; a sequel on a break airs on past its estimated end; a dashed note after a film's name.
{
  const sequel = { id: 321, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2013, premiered: 20130405, titles: ['Example Saga'] }
  const shared = { ...tv, anilistId: 320, nextEpisode: 2, relatedTitles: [sequel] }
  assert.notEqual(listing('[Grp] Example Saga - 02 - The Long Night, Part 2 [1080p].mkv', shared).verdict, 'verified', 'a part in the episode title')
  const qualified = { ...tv, anilistId: 323, format: 'MOVIE', episodes: 1, latestAired: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null, year: 2016,
    title: 'Lantern Ledger (Movie)', rawSearchTitles: ['Lantern Ledger (Movie)'], titles: ['Lantern Ledger (Movie)'],
    relatedTitles: [{ id: 322, relationType: 'PARENT', format: 'TV', episodes: 24, year: 2014, titles: ['Lantern Ledger'] }] }
  assert.notEqual(listing('[Grp] Lantern Ledger [1080p].mkv', qualified).verdict, 'verified', 'the series answers to the bare name')
  assert.equal(listing('[Grp] Lantern Ledger (Movie) [1080p].mkv', qualified).verdict, 'verified', 'the qualifier stated')
  const dated = { ...qualified, title: 'Lantern Ledger (2016)', rawSearchTitles: ['Lantern Ledger (2016)'], titles: ['Lantern Ledger (2016)'] }
  assert.notEqual(listing('[Grp] Lantern Ledger [1080p].mkv', dated).verdict, 'verified', 'a year-qualified name')
  assert.equal(listing('[Grp] Lantern Ledger (2016) [1080p].mkv', dated).verdict, 'verified', 'the year stated')
  const later = { id: 325, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2014, premiered: 20140105, titles: ['Example Saga'] }
  const prequel = { ...tv, anilistId: 324, nextEpisode: 7, relatedTitles: [later] }
  const week = (relation) => verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 07 [1080p].mkv', pubDate: '2015-05-20T00:00:00.000Z' }, { ...prequel, relatedTitles: [relation] }).verdict
  assert.equal(week(later), 'verified', 'a sequel run over by its premiere and count')
  assert.notEqual(week({ ...later, ended: 20150620 }), 'verified', 'a sequel AniList ends later')
  assert.notEqual(week({ ...later, unended: true }), 'verified', 'a sequel on a break')
  assert.deepEqual([runEnd({ status: 'HIATUS' }), runEnd({ mediaStatus: 'FINISHED', endDate: { year: 2015, month: 6, day: 20 } }), runEnd({ status: 'FINISHED' })],
    [{ unended: true }, { ended: 20150620 }, {}])
  const snapshot = benchmarkRelatedTitleSnapshot({ id: 1, relations: { edges: [{ relationType: 'SEQUEL', node: { id: 2, type: 'ANIME', format: 'TV', episodes: 12,
    startDate: { year: 2014, month: 1, day: 5 }, title: { romaji: 'Example Saga 2' } } }] } },
  (id) => id === 2 ? { id: 2, mediaStatus: 'FINISHED', endDate: { year: 2015, month: 6, day: 20 }, relations: { edges: [] } } : null)
  assert.equal(snapshot.relatedTitles[0].ended, 20150620, 'a direct serial sequel dated by its media')
  const prologue = { ...tv, anilistId: 305, nextEpisode: 13, episodes: 13, latestAired: 13, allowedEpisodes: [13], mappedEpisode: 12, mappedSeason: 1,
    sceneNumbering: { season: 1, episode: 12, shift: 'special' }, startAirDate: '2017-01-10T15:00:00.000Z', episodeAirDate: '2017-03-28T15:00:00.000Z', year: 2017 }
  assert.notEqual(verifyBenchmarkCandidate({ title: 'Example Saga - 13 (1280x720 HEVC2 AAC).mkv', pubDate: '2017-09-29T08:00:00.000Z' }, prologue).verdict, 'verified',
    'no group to show its run')
  const film = { ...tv, anilistId: 303, format: 'MOVIE', episodes: 1, latestAired: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null, year: 2016,
    title: 'Lantern Ledger', rawSearchTitles: ['Lantern Ledger'], titles: ['Lantern Ledger'], relatedTitles: [] }
  assert.notEqual(listing('[Grp] Lantern Ledger - Zenpen [1080p].mkv', film).verdict, 'verified', 'a dashed note after the film\'s name')
}
// ---- review round 27, fix pass 2 (strict-title-v89 / strict-file-v95 / audit-target-v47) ----------------------------
// An own title in another romanization, or under another name of the related work its head is, is that title; not where a related
// work's title covers as much of the line, a season tag reads as a count or a Roman numeral differs. A key's other counts (ani.zip's
// absolute counting specials, AniList's chain count) are the key's from its air date until a key numbered so aired.
{
  const own = (titles, relatedTitles = []) => ({ ...tv, anilistId: 330, rawSearchTitles: titles, titles, relatedTitles })
  assert.equal(ownSpelling('[Grp] Lantern Ledger - Fundo no Shinpan - 05 [1080p].mkv', own(['Lantern Ledger: Funnu no Shinpan'])),
    '[Grp] Lantern Ledger: Funnu no Shinpan - 05 [1080p].mkv', 'one word respelled')
  assert.equal(ownSpelling('[Grp]_Example_Prisma_Ilya_-_10_[720p].mkv', own(['Example Prisma Illya'])), '[Grp]_Example_Prisma_Illya_-_10_[720p].mkv',
    'a doubled letter, in the line\'s separator')
  assert.equal(ownSpelling('[Grp] SK8 - 07 [1080p].mkv', own(['SK∞', 'SK Eight'])), '[Grp] SK Eight - 07 [1080p].mkv', 'a number word')
  assert.equal(ownSpelling('[Grp] Yes! Pretty Cure 5 GoGo! - 36 [1080p].mkv', own(['Yes! Precure 5 GoGo!'])), '[Grp] Yes! Precure 5 GoGo! - 36 [1080p].mkv',
    'two words respelled as one')
  assert.equal(ownSpelling('[Grp] Example Case Files R - 10 [720p].mkv', own(['Example Shounen no Jikenbo R'],
    [{ id: 331, relationType: 'PREQUEL', format: 'TV', episodes: 148, titles: ['Example Shounen no Jikenbo (TV)', 'Example Case Files'] }])),
  '[Grp] Example Shounen no Jikenbo R - 10 [720p].mkv', 'the related head\'s other name')
  for (const [line, titles, related, why] of [
    ['[Grp] Sword Art Online - 05 [1080p].mkv', ['Sword Art Offline'], [{ id: 332, relationType: 'PARENT', titles: ['Sword Art Online'] }], 'a related title covers as much'],
    ['(Grp)_Example_Days_S3_(720p)', ['Example Days 3'], [], 'a season tag is no count'],
    ['[Grp] Example Saga III - 01 [1080p].mkv', ['Example Saga II'], [], 'a Roman numeral'],
    ['[Grp] Example Love Comedy wa Machigatteiru - 08 [1080p].mkv', ['Example Love Come wa Machigatteiru'], [], 'a short word'],
    ['[Grp] Lantern Ledger [BD][1080p].mkv', ['Lantern Ledger (Re+)'], [], 'a tag'],
    ['[Grp] Example Oshaberi Shiyou ka [BD 1080p].mkv', ['Example Oshaberi Shiyokka'], [], 'words run together otherwise, the name running on'],
    ['[Grp] Comic Party Revelation - 01 [1080p].mkv', ['Comic Party Revolution'], [], 'two letters of a word as long'],
    ['[Commie] Teekyuu 9', ['Teekyu 9'], [], 'a closing bare number']
  ]) assert.equal(ownSpelling(line, own(titles, related)), line, why)
  assert.equal(listing('[Grp] Lantern Ledger - Fundo no Shinpan - 05 [1080p].mkv', { ...own(['Lantern Ledger: Funnu no Shinpan']), nextEpisode: 5 }).verdict, 'verified')
  const rows = {}
  for (let k = 1; k <= 12; k++) {
    rows[k] = { airDate: new Date(Date.UTC(2014, 9, 6) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10), absoluteEpisodeNumber: k < 3 ? k : k + 2, seasonNumber: 1, episodeNumber: k }
  }
  const facts = weeklyReleaseFacts({ episodes: rows }, 5)
  assert.deepEqual(facts.counted, [{ number: 7, until: new Date((Date.parse(episodeRowAirDate(rows[5])) + Date.parse(episodeRowAirDate(rows[7]))) / 2).toISOString() }],
    'the absolute counting two specials, while nearer key 5 than key 7')
  const counted = { ...tv, nextEpisode: 5, episodeAirDate: episodeRowAirDate(rows[5]), weeklyRelease: facts }
  const at = (days) => Date.parse(episodeRowAirDate(rows[5])) + days * 864e5
  assert.deepEqual([countedKeyNumber(counted, 7, at(1)), countedKeyNumber(counted, 7, at(6)), countedKeyNumber(counted, 7, at(8)), countedKeyNumber(counted, 6, at(1))],
    [true, true, false, false], 'out nearer key 5 than key 7')
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 07 [1080p].mkv', pubDate: new Date(at(1)).toISOString() }, counted).verdict, 'verified')
  assert.notEqual(verifyBenchmarkCandidate({ title: '[Grp] Example Saga - 07 [1080p].mkv', pubDate: new Date(at(10)).toISOString() }, counted).verdict, 'verified',
    'nearer key 7, out three days after')
  const chained = {}
  for (let k = 1; k <= 12; k++) chained[k] = { ...rows[k], absoluteEpisodeNumber: 13 + k }
  assert.deepEqual(weeklyReleaseFacts({ episodes: chained }, 3, 12).counted, [{ number: 15, until: new Date(Date.parse(episodeRowAirDate(rows[3])) + 864e5).toISOString(), overAbsolute: true }],
    'the chain count 15 is key 2\'s absolute, and the absolute 16 key 4\'s chain count: the chain count is the groups\', within a day of the airing')
  for (let k = 1; k <= 12; k++) chained[k] = { ...rows[k], episodeNumber: 11 + k, absoluteEpisodeNumber: k === 1 ? 13 : 13 + k }
  assert.deepEqual(weeklyReleaseFacts({ episodes: chained }, 2, 11).counted.map((count) => count.number), [13], 'key 2 by the chain count over key 1 by the absolute')
  assert.deepEqual(weeklyReleaseFacts({ episodes: rows }, 2, 24).counted, [{ number: 26, until: new Date(Date.parse(episodeRowAirDate(rows[2])) + 7 * 864e5).toISOString() }],
    'the chain count, a week where no key is numbered so')
}
// ---- review round 27, fix pass 3 (strict-title-v90 / strict-file-v96 / audit-target-v48) ----------------------------
// The last key's count no other key carries stays open (`until` null) until a serial sequel premiered (`countedKeyNumber`); the
// drifted TVDB season syntax and the chain count read one count of the key; the target's later installments come from its sequel chain.
{
  const rows = {}
  for (let k = 1; k <= 11; k++) rows[k] = { airDate: new Date(Date.UTC(2025, 6, 14) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10), absoluteEpisodeNumber: k, seasonNumber: 1, episodeNumber: k }
  const facts = weeklyReleaseFacts({ episodes: rows }, 11, 11)
  assert.deepEqual(facts.counted, [{ number: 22, until: null }], 'the last key: no later key counts to 22')
  assert.deepEqual(weeklyReleaseFacts({ episodes: rows }, 10, 11).counted.map((count) => count.until != null), [true], 'a key before the last: a week')
  const aired = Date.parse(episodeRowAirDate(rows[11]))
  const last = { ...tv, nextEpisode: 11, episodes: 11, episodeAirDate: episodeRowAirDate(rows[11]), weeklyRelease: facts, relatedTitles: [] }
  const sequel = { id: 330, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2026, premiered: 20260110, titles: ['Example Saga 2'] }
  assert.equal(countedKeyNumber(last, 22, aired + 30 * 864e5), true, 'a month on, no later part')
  assert.equal(countedKeyNumber({ ...last, relatedTitles: [sequel] }, 22, Date.UTC(2026, 1, 1)), false, 'once a serial sequel premiered')
  assert.equal(countedKeyNumber({ ...last, relatedTitles: [sequel] }, 22, aired + 30 * 864e5), true, 'before the sequel premiered')
  const owners = { ...tv, nextEpisode: 3, episodeAirDate: '2025-07-28T15:00:00.000Z', followingAirDate: '2025-08-04T15:00:00.000Z',
    relatedTitles: [], sequelChain: [{ id: 331, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2027, premiered: 20270105, titles: ['Example Saga'] }],
    aliasOwners: [{ key: 'examplesaga|1|1', id: 331, episodes: 12, year: 2027, premiered: 20270105, format: 'TV', spellings: ['0'] }] }
  assert.deepEqual(competingOwners(owners, 'examplesaga|1|1', { publishedAt: Date.parse('2025-07-29T10:00:00.000Z') }), [], 'a part past the sequel, in the week of the key')
  assert.deepEqual(competingOwners(owners, 'examplesaga|1|1', { publishedAt: Date.parse('2027-03-01T10:00:00.000Z') }), [331], 'long after')
}
// ---- review round 28, fix pass 1 (strict-title-v91 / strict-file-v97 / audit-target-v49) ----------------------------
// A respelling is a romanization (a letter dropped or added, a vowel for a vowel, a consonant voiced or not) and never a name another
// work answers to as written; a one-episode work counts on to nothing; a number within the entry's count past ani.zip's last key is
// the entry's own unmapped episode; a film's number among a series' specials counts it only where the films before it agree.
{
  const own = (titles) => ({ ...tv, anilistId: 340, rawSearchTitles: titles, titles, relatedTitles: [] })
  assert.equal(ownSpelling('[Grp] Lantern Slayer - 05 [1080p].mkv', own(['Lantern Slave'])), '[Grp] Lantern Slayer - 05 [1080p].mkv', 'a consonant for another')
  assert.equal(ownSpelling('[Grp] Lantern Ledger Kamigakushi - 05 [1080p].mkv', own(['Lantern Ledger Kamikakushi'])),
    '[Grp] Lantern Ledger Kamikakushi - 05 [1080p].mkv', 'a consonant voiced')
  assert.equal(ownSpelling('[Grp] Lantern Slayer - 05 [1080p].mkv', own(['Lantern Sloyer'])), '[Grp] Lantern Sloyer - 05 [1080p].mkv', 'a vowel for a vowel')
  assert.equal(ownSpelling('[Grp] Demon Slayer - 05 [1080p].mkv', own(['Demon Sloyer'])), '[Grp] Demon Slayer - 05 [1080p].mkv',
    'a name the shipped index gives another work')
  const rows = {}
  for (let k = 1; k <= 12; k++) rows[k] = { airDate: new Date(Date.UTC(2008, 0, 9) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10), absoluteEpisodeNumber: k < 7 ? k : k + 1 }
  assert.deepEqual(weeklyReleaseFacts({ episodes: rows }, 12, null, null).counted, [{ number: 13, until: null }], 'a count past an unknown length')
  assert.equal(weeklyReleaseFacts({ episodes: rows }, 12, null, 13).counted, undefined, 'the own unmapped episode 13')
  const one = { 1: { airDate: '2020-05-01', absoluteEpisodeNumber: 1 } }
  assert.deepEqual(weeklyReleaseFacts({ episodes: one }, 1, 1, null).counted, [{ number: 2, until: null }])
  assert.equal(weeklyReleaseFacts({ episodes: one }, 1, 1, 1).counted, undefined, 'a one-episode work counts on to nothing')
  assert.equal(countsOn({ chainEpisodes: 1, episodes: 1 }), null)
  assert.equal(countsOn({ chainEpisodes: 24, episodes: 12 }), 24)
  const film = { ...tv, anilistId: 341, format: 'MOVIE', episodes: 1, latestAired: 1, nextEpisode: 1, allowedEpisodes: [1], seasonHint: null, year: 2016,
    title: 'Lantern Ledger: Winter Gate', rawSearchTitles: ['Lantern Ledger: Winter Gate'], titles: ['Lantern Ledger: Winter Gate'], relatedTitles: [], mappedEpisode: 2 }
  assert.notEqual(listing('[Grp] Lantern Ledger - Winter Gate - Movie 2 [BD 1080p].mkv', film).verdict, 'verified', 'a specials-list number alone')
  assert.equal(listing('[Grp] Lantern Ledger - Winter Gate - Movie 2 [BD 1080p].mkv', { ...film, chainEpisodes: 1 }).verdict, 'verified', 'one film before it')
  // Round 32: TVDB's place of the film in a numbered season (`S08E02` among a series' TV episodes) is a count only where the films
  // before it agree, as in the specials.
  assert.notEqual(listing('[Grp] Lantern Ledger - Winter Gate - Movie 2 [BD 1080p].mkv', { ...film, mappedSeason: 1 }).verdict, 'verified', 'a numbered season alone')
  assert.equal(listing('[Grp] Lantern Ledger - Winter Gate - Movie 2 [BD 1080p].mkv', { ...film, mappedSeason: 1, chainEpisodes: 1 }).verdict, 'verified', 'a numbered film season')
  assert.ok(listing('[Grp] Lantern Ledger Winter Gate 2 [1080p].mkv', film).conflicts.includes('wrong_episode'), 'closing bare on a specials-list number')
  assert.ok(listing('[Grp] Lantern Ledger Winter Gate 2 [1080p].mkv', { ...film, mappedSeason: 1 }).conflicts.includes('wrong_episode'), 'a numbered season slot alone')
  // Round 34: a bare closing number counts the film only where an own title states it (`Movie 2` above reads the chain count).
  assert.ok(listing('[Grp] Lantern Ledger Winter Gate 2 [1080p].mkv', { ...film, mappedSeason: 1, chainEpisodes: 1 }).conflicts.includes('wrong_episode'))
  assert.ok(!listing('[Grp] Lantern Ledger Winter Gate 2 [1080p].mkv', { ...film, mappedSeason: 1, chainEpisodes: 1, rawSearchTitles: [...film.rawSearchTitles, 'Lantern Ledger Movie 2'] }).conflicts.includes('wrong_episode'))
}
// ---- review round 28, fix pass 2 (strict-title-v92 / strict-file-v98) -------------------------------------------------
// An extra's name no related work opens with (or its primary title whole beside one-off extensions no longer than it) is its
// own; an ONA under a parent of another name is a series; a head no related title opens with is the target's main name; a film
// added to the series' run is a bundle; a native file name no own title spells settles no count; a prequel's season head
// with the target's season names it; a synonym of the parent's name and the kind, spelled whole in the extra's era, names it.
{
  const ova = { ...tv, anilistId: 350, format: 'OVA', episodes: 4, nextEpisode: 1, latestAired: 4, seasonHint: null, year: 2020,
    title: 'Lantern Bud no Oku', rawSearchTitles: ['Lantern Bud no Oku'], titles: ['Lantern Bud no Oku'], relatedTitles: [] }
  assert.equal(listing('[Grp] Lantern Bud no Oku - 01 [720p].mkv', ova).verdict, 'verified', 'an OVA filed with no series')
  assert.notEqual(listing('[Grp] Lantern Bud no Oku - 01 - Music Video [720p].mkv', ova).verdict, 'verified', 'another kind of work')
  assert.notEqual(listing('[Grp] Lantern Bud no Oku - 01 [720p].mkv', { ...ova, aliasOwners: [{ key: 'lanternbudnooku|1|1', id: 351, episodes: 12, year: 2021,
    format: 'TV', spellings: ['0'] }] }).verdict, 'verified', 'a homonym answers to the name')
  const carnival = { ...ova, anilistId: 352, episodes: 12, title: 'Lantern Carnival', rawSearchTitles: ['Lantern Carnival'], titles: ['Lantern Carnival'],
    relatedTitles: [{ id: 353, relationType: 'SIDE_STORY', format: 'OVA', episodes: 1, year: 2021, titles: ['Lantern Carnival EX Season'] }] }
  assert.equal(listing('[Grp] Lantern Carnival - 07 [720p].mkv', { ...carnival, nextEpisode: 7 }).verdict, 'verified', 'one-off extensions')
  assert.notEqual(listing('[Grp] Lantern Carnival - 07 [720p].mkv', { ...carnival, nextEpisode: 7, relatedTitles: [{ id: 354, relationType: 'PARENT',
    format: 'TV', episodes: 24, year: 2019, titles: ['Lantern Carnival Days'] }] }).verdict, 'verified', 'a series runs on from the name')
  const ona = { ...tv, anilistId: 355, format: 'ONA', episodes: 10, title: 'Lantern Liner', rawSearchTitles: ['Lantern Liner'], titles: ['Lantern Liner'] }
  assert.equal(seasonalTargetIsExtra({ ...ona, relatedTitles: [{ id: 356, relationType: 'PARENT', format: 'TV', episodes: 24, titles: ['Example Saga'] }] }), false,
    'a parent of another name')
  assert.equal(seasonalTargetIsExtra({ ...ona, titles: ['Example Saga Mini'], relatedTitles: [{ id: 356, relationType: 'PARENT', format: 'TV', episodes: 24,
    titles: ['Example Saga'] }] }), true, 'a parent it shares its name with')
  const saga = { ...tv, anilistId: 357, format: 'OVA', episodes: 6, nextEpisode: 1, seasonHint: null, title: 'Lantern Saga: Nibelung', rawSearchTitles: ['Lantern Saga: Nibelung'],
    titles: ['Lantern Saga: Nibelung'], relatedTitles: [{ id: 358, relationType: 'PREQUEL', format: 'TV', episodes: 42, year: 1978, titles: ['Captain Lantern'] }] }
  assert.equal(listing('[Grp] Lantern Saga - 01 [480p].mkv', saga).verdict, 'verified', 'a head no related title opens with')
  assert.notEqual(listing('[Grp] Lantern Saga - 01 [480p].mkv', { ...saga, relatedTitles: [{ id: 358, relationType: 'PREQUEL', format: 'TV', episodes: 42, year: 1978,
    titles: ['Lantern Saga'] }] }).verdict, 'verified', 'the head is a related title')
  const long = { ...tv, episodes: 50, nextEpisode: 1 }
  assert.ok(!listing('[Grp] Example Saga 01-50 & Movie [h264]', long).conflicts.includes('movie_for_tv_target'), 'the film added to the run')
  assert.ok(listing('[Grp] Example Saga Movie [BD 1080p]', long).conflicts.includes('movie_for_tv_target'))
  const mile = { ...tv, anilistId: 359, seasonHint: 2, nextEpisode: 1, title: 'Lantern Mile 2nd Season -Touch down-', rawSearchTitles: ['Lantern Mile 2nd Season -Touch down-'],
    titles: ['Lantern Mile 2nd Season -Touch down-'], relatedTitles: [{ id: 360, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2007, titles: ['Lantern Mile 1st Season -Lift off-'] }] }
  assert.equal(listing('[Grp] Lantern Mile S2 - 01 [720p].mkv', mile).verdict, 'verified', 'a prequel\'s season head with the target\'s season')
  assert.notEqual(listing('[Grp] Lantern Mile S3 - 01 [720p].mkv', mile).verdict, 'verified')
  const toys = { ...tv, anilistId: 361, format: 'OVA', episodes: 1, nextEpisode: 1, seasonHint: null, year: 2011, startAirDate: '2011-07-27T15:00:00.000Z',
    title: 'Lantern Toys: Shoumetsu', rawSearchTitles: ['Lantern Toys: Shoumetsu', 'Lantern Toys OVA'], titles: ['Lantern Toys: Shoumetsu', 'Lantern Toys OVA'],
    relatedTitles: [{ id: 362, relationType: 'PARENT', format: 'TV', episodes: 12, year: 2011, titles: ['Lantern Toys'] }] }
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Lantern Toys - OVA [BD 720p].mkv', pubDate: '2011-10-04T00:00:00.000Z' }, toys).verdict, 'verified', 'in its era')
  assert.notEqual(verifyBenchmarkCandidate({ title: '[Grp] Lantern Toys - OVA [BD 720p].mkv', pubDate: '2016-10-04T00:00:00.000Z' }, toys).verdict, 'verified', 'years on')
  const files = Array.from({ length: 12 }, (_, i) => ({ path: `Example Saga [1080p]/[Grp] 別の作品の名前 - ${String(i + 1).padStart(2, '0')} [1080p].mkv`, length: 4e8 }))
  const shared = { ...tv, nextEpisode: 5, aliasOwners: [{ key: 'examplesaga|1|1', id: 363, episodes: 4, year: 2009, format: 'ONA', spellings: ['0'] }] }
  assert.notEqual(manifestProof('[Grp] Example Saga [1080p]', shared, { infoHash: hash, name: 'Example Saga [1080p]', files }).verdict, 'verified',
    'files named by another native title')
}
// ---- review round 28, fix pass 3 (strict-title-v93 / strict-file-v99, strict-file-v100 / audit-target-v50) ----------------------------
// A one-video torrent whose name proves the key, its file named short by the target's own words, is that key; AniList's chain count
// an earlier key holds by ani.zip's absolute alone is the key's within a day of its airing.
{
  const long = { ...tv, anilistId: 370, nextEpisode: 8, title: 'Lantern Party wo Tsuihou sareta Shiro Madoushi', rawSearchTitles: ['Lantern Party wo Tsuihou sareta Shiro Madoushi',
    'Tsuiho Shiromadoshi'], titles: ['Lantern Party wo Tsuihou sareta Shiro Madoushi', 'Tsuiho Shiromadoshi'] }
  const name = '[Grp] Lantern Party wo Tsuihou sareta Shiro Madoushi - 08 [1080p][85603243]'
  const one = (file) => ({ infoHash: hash, name: file, files: [{ path: file, length: 4e8 }] })
  assert.equal(manifestProof(name, long, one('[Grp] tsuiho - 08 [1080p][85603243].mkv')).verdict, 'verified', "a short name of the target's own words")
  assert.notEqual(manifestProof(name, long, one('[Grp] tsuiho - 07 [1080p][85603243].mkv')).verdict, 'verified', 'another episode')
  assert.notEqual(manifestProof(name, long, one('[Grp] kanojo - 08 [1080p][85603243].mkv')).verdict, 'verified', 'words of no own name')
  assert.notEqual(manifestProof(name, long, one('[Grp] 08 [1080p][85603243].mkv')).verdict, 'verified', 'a file naming nothing')
  assert.notEqual(manifestProof(name, long, one('[Grp] tsuiho S2 - 08 [1080p][85603243].mkv')).verdict, 'verified', 'a season of its own')
  const rows = {}
  for (let k = 1; k <= 13; k++) rows[k] = { airDate: new Date(Date.UTC(2024, 0, 6) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10), seasonNumber: 2, episodeNumber: k, absoluteEpisodeNumber: 13 + k }
  const counted = weeklyReleaseFacts({ episodes: rows }, 5, 12, 13).counted
  assert.deepEqual(counted.map((c) => [c.number, !!c.overAbsolute]), [[17, true]], 'the chain count beside an absolute one ahead')
  const s2 = { ...tv, nextEpisode: 5, chainEpisodes: 12, episodes: 13, episodeAirDate: episodeRowAirDate(rows[5]), weeklyRelease: weeklyReleaseFacts({ episodes: rows }, 5, 12, 13) }
  const at = (k, hours) => Date.parse(episodeRowAirDate(rows[k])) + hours * 3600e3
  assert.equal(countedKeyNumber(s2, 17, at(5, 3), [1, 2, 25]), true, "within a day of the key's airing, the group's run closing at 25")
  assert.equal(countedKeyNumber(s2, 17, at(5, 30), [1, 2, 25]), false, "past it: the earlier key's absolute")
  assert.equal(countedKeyNumber(s2, 17, at(5, 3), [14, 15, 26]), false, 'a run to 26 counts by the absolute')
  assert.equal(countedKeyNumber(s2, 17, at(5, 3)), false, 'no run of the group')
}
// A package named as a related work, as written (`Lantern Day/` holding `Lantern Day ZERO - 08`), holds that work unless it lists
// a span of seasons the target's is in; a pack its count closes for another work answering to the name holds that work.
{
  const zero = { ...tv, anilistId: 380, nextEpisode: 8, episodes: 19, title: 'Lantern Day ZERO', rawSearchTitles: ['Lantern Day ZERO'], titles: ['Lantern Day ZERO'],
    relatedTitles: [{ id: 381, relationType: 'SEQUEL', format: 'ONA', episodes: 10, year: 2019, titles: ['Lantern Day'] }] }
  const files = (root, n) => Array.from({ length: n }, (_, i) => ({ path: `${root}/[Grp] Lantern Day ZERO - ${String(i + 1).padStart(2, '0')} [BD 1080p].mkv`, length: 4e8 }))
  assert.notEqual(manifestProof('[Grp] Lantern Day [BD 1080p]', zero, { infoHash: hash, name: '[Grp] Lantern Day [BD 1080p]', files: files('[Grp] Lantern Day [BD 1080p]', 10) }).verdict,
    'verified', 'a package named as the related work')
  assert.equal(manifestProof('[Grp] Lantern Day ZERO [BD 1080p]', zero, { infoHash: hash, name: '[Grp] Lantern Day ZERO [BD 1080p]', files: files('[Grp] Lantern Day ZERO [BD 1080p]', 19) }).verdict,
    'verified', 'its own name')
  const beast = { ...tv, anilistId: 382, nextEpisode: 1, episodes: 25, title: 'Lantern Beast', rawSearchTitles: ['Lantern Beast'], titles: ['Lantern Beast'],
    relatedTitles: [{ id: 383, relationType: 'SEQUEL', format: 'TV', episodes: 26, year: 2012, titles: ['Lantern Beast+'] }] }
  const run = (n) => Array.from({ length: n }, (_, i) => ({ path: `[Grp] Lantern Beast [BD]/[Grp] Lantern Beast - ${String(i + 1).padStart(2, '0')} [BD].mkv`, length: 4e8 }))
  const doubt = (n) => manifestProof('[Grp] Lantern Beast [BD]', beast, { infoHash: hash, name: '[Grp] Lantern Beast [BD]', files: run(n) }).uncertainties
    .includes('manifest_unproven_work_context_identity')
  assert.deepEqual([doubt(26), doubt(25)], [true, false], 'a run of 26, the related work\'s count; its own count')
}
// ---- review round 29, fix pass 1 (strict-title-v94 / strict-file-v101) ----------------------------------------------------
// A short work's pack whose same-named files count past every count the name holds is another work's run; a one-video
// torrent's file naming a numbered sequel is not the target's; a film run a kind word heads is no series bundle; a package
// stating another installment whose count is a sequel's holds the sequel.
{
  const ova = { ...tv, anilistId: 390, format: 'OVA', episodes: 4, nextEpisode: 1, latestAired: 4, seasonHint: null, year: 2020,
    title: 'Lantern Bud no Oku', rawSearchTitles: ['Lantern Bud no Oku'], titles: ['Lantern Bud no Oku'], relatedTitles: [] }
  const pack = (n, target = ova) => manifestProof('[Grp] Lantern Bud no Oku [BD 1080p]', target, { infoHash: hash, name: '[Grp] Lantern Bud no Oku [BD 1080p]',
    files: Array.from({ length: n }, (_, i) => ({ path: `[Grp] Lantern Bud no Oku [BD 1080p]/[Grp] Lantern Bud no Oku - ${String(i + 1).padStart(2, '0')} [1080p].mkv`, length: 4e8 + i })) })
  assert.equal(pack(4).verdict, 'verified', 'its own pack')
  assert.ok(pack(12).uncertainties.includes('manifest_unproven_work_context_identity'), 'twelve files of the name')
  assert.ok(!pack(8, { ...ova, relatedTitles: [{ id: 391, relationType: 'SEQUEL', format: 'OVA', episodes: 4, year: 2020, titles: ['Lantern Bud no Oku 2'] }] }).uncertainties
    .includes('manifest_unproven_work_context_identity'), 'a short sequel of the name counts on')
  // The parent series is the run's owner: none of its plain numbers is delivered as the extra's (`extraParentPack`).
  const parentRun = pack(12, { ...ova, relatedTitles: [{ id: 392, relationType: 'PARENT', format: 'ONA', episodes: 24, year: 2019, titles: ['Lantern Bud no Oku'] }] })
  assert.notEqual(parentRun.verdict, 'verified', 'the parent series is the run\'s owner')
  assert.deepEqual(parentRun.selectedFileIndexes, [], 'the parent series is the run\'s owner')
  const long = { ...tv, anilistId: 370, nextEpisode: 8, title: 'Lantern Party wo Tsuihou sareta Shiro Madoushi', rawSearchTitles: ['Lantern Party wo Tsuihou sareta Shiro Madoushi',
    'Tsuiho Shiromadoshi'], titles: ['Lantern Party wo Tsuihou sareta Shiro Madoushi', 'Tsuiho Shiromadoshi'] }
  const name = '[Grp] Lantern Party wo Tsuihou sareta Shiro Madoushi - 08 [1080p][85603243]'
  const one = (file) => ({ infoHash: hash, name: file, files: [{ path: file, length: 4e8 }] })
  assert.equal(manifestProof(name, long, one('[Grp] tsuiho - 08 [1080p][85603243].mkv')).verdict, 'verified', "a short name of the target's own words")
  for (const file of ['[Grp] tsuiho 2 - 08 [1080p][85603243].mkv', '[Grp] tsuiho II - 08 [1080p][85603243].mkv', '[Grp] tsuiho T - 08 [1080p][85603243].mkv']) {
    assert.notEqual(manifestProof(name, long, one(file)).verdict, 'verified', `a numbered installment: ${file}`)
  }
  const plus = { ...tv, anilistId: 393, episodes: 50, nextEpisode: 1, title: 'Lantern+', rawSearchTitles: ['Lantern+'], titles: ['Lantern+'] }
  assert.ok(listing('[Grp] Lantern+ Gekijouban 01-03 + Movie [BD 1080p]', plus).conflicts.includes('movie_for_tv_target'), 'films counted by a kind word')
  assert.ok(listing('[Grp] Lantern+ Gekijouban - 01 [BD 1080p].mkv', plus).conflicts.includes('movie_for_tv_target'), 'a theatrical cut')
  assert.ok(!listing('[Grp] Lantern+ 01-50 & Movie [h264]', plus).conflicts.includes('movie_for_tv_target'), 'the film added to the run')
  const beast = { ...tv, anilistId: 394, nextEpisode: 3, episodes: 25, title: 'Lantern Beast', rawSearchTitles: ['Lantern Beast'], titles: ['Lantern Beast'],
    relatedTitles: [{ id: 395, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2012, titles: ['Lantern Beast: Second Hunt'] }] }
  const doubt = (root) => manifestProof(`[Grp] ${root} [BD]`, beast, { infoHash: hash, name: `[Grp] ${root} [BD]`, files: Array.from({ length: 12 }, (_, i) =>
    ({ path: `[Grp] ${root} [BD]/[Grp] Lantern Beast - ${String(i + 1).padStart(2, '0')} [BD].mkv`, length: 4e8 + i })) }).uncertainties.includes('manifest_unproven_work_context_identity')
  assert.deepEqual([doubt('Lantern Beast Season 2'), doubt('Lantern Beast')], [true, false], 'a later season of the sequel\'s count; its own name')
}
// ---- review round 29, fix pass 2 (strict-title-v95 / strict-file-v102) ----------------------------------------------------
// A second installment no frozen season names, titled as its one serial prequel closed by a 2 (`Lantern 2` after `Lantern`), is
// season 2: `S02E01` and a `Season 1 + 2` span state it, `S01E01` / `S03E01` do not; in a pack of both seasons the one file the
// oracle proves on its own is delivered.
{
  const second = { ...tv, anilistId: 400, seasonHint: null, nextEpisode: 1, episodes: 13, latestAired: 13, chainEpisodes: 13, absoluteEpisode: 14, year: 2004,
    title: 'Lantern 2', rawSearchTitles: ['Lantern 2', 'Lantern: Second Stage'], titles: ['Lantern 2', 'Lantern: Second Stage'],
    relatedTitles: [{ id: 401, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2004, titles: ['Lantern'] }] }
  assert.equal(listing('Lantern (2004) - S02E01 (Bluray-1080p).mkv', second).verdict, 'verified', 'S02 of the numbered title')
  assert.notEqual(listing('Lantern (2004) - S01E01 (Bluray-1080p).mkv', second).verdict, 'verified', "the prequel's season")
  assert.notEqual(listing('Lantern (2004) - S03E01 (Bluray-1080p).mkv', second).verdict, 'verified', 'a later season')
  assert.ok(!listing('Lantern (2004) - Season 1 + 2 Complete [BD]', second).uncertainties.includes('unproven_season_for_unsuffixed_target'), 'a span holding it')
  const seasons = ['Season 1', 'Season 2'].flatMap((folder, s) => Array.from({ length: 13 }, (_, i) =>
    ({ path: `Lantern (2004)/${folder}/Lantern (2004) - S0${s + 1}E${String(i + 1).padStart(2, '0')} (Bluray-1080p).mkv`, length: 4e8 + i })))
  const box = { infoHash: hash, name: 'Lantern (2004)', files: seasons }
  assert.deepEqual(seasonalManifestDeliverySelection(second, 'Lantern (2004) [BD]', box).selectedFileIndexes, [13], 'the S02 file of the tie')
  assert.deepEqual(seasonalManifestDeliverySelection({ ...second, title: 'Lantern Second', rawSearchTitles: ['Lantern Second'], titles: ['Lantern Second'] },
    'Lantern (2004) [BD]', box).selectedFileIndexes, [], 'no file proves a target of no season')
  // A copy tag of the audio track (`DTS-HDMA`) adds no work to a scene folder.
  const scene = 'Lantern.S02.1080p.BluRay.H264.DTS-HDMA-R9/Lantern.S02E01.Goodbye.1080p.BluRay.H264.DTS-HDMA-R9.mkv'
  assert.equal(manifestProof('Lantern - Season 1 + 2 Complete [BD]', second, { infoHash: hash, name: 'Lantern.S01-S02.1080p.BluRay-R9',
    files: [{ path: `Lantern.S01-S02.1080p.BluRay-R9/${scene}`, length: 4e8 }] }).verdict, 'verified', 'the HDMA folder')
}
// A digit inside the target's title spelled whole is the name's, not an episode: the numberless pack is the target's to prove.
{
  const titled = { ...tv, titles: ['Lantern Survivor 2: The Animation', 'Lantern Survivor 2 The Animation'],
    rawSearchTitles: ['Lantern Survivor 2: The Animation', 'Lantern Survivor 2 The Animation'] }
  assert.equal(listing('[Grp] Lantern Survivor 2 the Animation (BD 720p) [Dual Audio]', titled).statedEpisode ?? null, null, "the title's digit")
  assert.equal(listing('[Grp] Lantern Survivor 2 the Animation 05 [720p]', titled).statedEpisode, 5, 'an episode after it')
}
// A film's package with commercials and a special in folders of their own: the one video the oracle proves is the feature.
{
  const film = { ...tv, anilistId: 402, format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 2001,
    title: 'Lantern: Hoshi no Tabi', rawSearchTitles: ['Lantern: Hoshi no Tabi'], titles: ['Lantern: Hoshi no Tabi'], relatedTitles: [] }
  const root = '[Grp] Lantern - Hoshi no Tabi (movie + special)'
  const files = [...Array.from({ length: 4 }, (_, i) => ({ path: `${root}/CMs/[Grp] Lantern Card Game CM ${i + 1}.mkv`, length: 1e7 + i })),
    { path: `${root}/Special/[Grp] Kuchi kara Bazooka.mkv`, length: 2e8 }, { path: `${root}/[Grp] Lantern - Hoshi no Tabi.mkv`, length: 5e8 }]
  assert.deepEqual(seasonalManifestDeliverySelection(film, root, { infoHash: hash, name: root, files }).selectedFileIndexes, [5], 'the feature')
  assert.deepEqual(seasonalManifestDeliverySelection(film, root, { infoHash: hash, name: root, files: files.slice(0, 5) }).selectedFileIndexes, [],
    'no video names the film')
  // Its place in the package before its full title (`02. Lantern: Hoshi no Tabi`) is no episode, beside the series' numbered files.
  const series = Array.from({ length: 3 }, (_, i) => ({ path: `[Grp] Lantern Complete/01. Series/0${i + 1} - Part ${i + 1}.mkv`, length: 3e8 + i }))
  const placed = (name) => manifestProof('[Grp] Lantern Complete', film, { infoHash: hash, name: '[Grp] Lantern Complete',
    files: [...series, { path: `[Grp] Lantern Complete/02. Movies/${name}`, length: 1.3e9 }] }).verdict
  assert.deepEqual([placed('02. Lantern ~Hoshi no Tabi~ (Grp).mkv'), placed('02. Lantern ~Umi no Tabi~ (Grp).mkv')], ['verified', 'ambiguous'], 'the place; another title')
}
// A torrent's only video proving an extra by its own name settles the torrent's name; a parent's name with the extra's kind word
// reads as the extra's synonym so spelled (`MGX OVA` for `Lantern Kanojo X OVA`); a related title's longer first word is no lead.
{
  const chair = { ...tv, anilistId: 403, format: 'ONA', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 2015,
    title: 'Poretto no Lantern', rawSearchTitles: ['Poretto no Lantern', 'Paulette no Lantern'], titles: ['Poretto no Lantern', 'Paulette no Lantern'], relatedTitles: [] }
  const one = (name, file) => manifestProof(name, chair, { infoHash: hash, name: file, files: [{ path: file, length: 1e8 }] }).verdict
  assert.equal(one('[Grp] Paulette no Lantern [BD][720p] [7C73087B].mkv (Spanish subs)', '[Grp] Paulette no Lantern [BD][720p] [7C73087B].mkv'), 'verified', 'the lone video')
  assert.notEqual(one('[Grp] Paulette no Lantern [BD][720p] [7C73087B].mkv (Spanish subs)', '[Grp] Lantern Rouge [BD][720p] [7C73087B].mkv'), 'verified', 'another name')
  const parent = { id: 404, relationType: 'PARENT', format: 'TV', episodes: 13, year: 2012, titles: ['Lantern Kanojo X', 'MLX'] }
  const ova = { ...tv, anilistId: 405, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 2012, episodeAirDate: '2012-08-20T00:00:00Z',
    title: 'Lantern Kanojo X: Natsu Matsuri', rawSearchTitles: ['Lantern Kanojo X: Natsu Matsuri', 'mlx ova'], titles: ['Lantern Kanojo X: Natsu Matsuri', 'mlx ova'],
    relatedTitles: [parent] }
  assert.equal(ownSpelling('[Grp] Lantern Kanojo X OVA [DVD].mkv', ova), '[Grp] mlx ova [DVD].mkv', "the synonym on the parent's other name")
  assert.equal(ownSpelling('[Grp] Lantern Kanojo X OVA [DVD].mkv', { ...ova, rawSearchTitles: ova.rawSearchTitles.slice(0, 1), titles: ova.titles.slice(0, 1) }),
    '[Grp] Lantern Kanojo X OVA [DVD].mkv', 'no synonym so spelled')
  const club = { ...tv, anilistId: 406, format: 'OVA', episodes: 2, nextEpisode: 1, latestAired: 2, seasonHint: null, year: 2014,
    title: 'Lanternbu!', rawSearchTitles: ['Lanternbu!', 'Lantern Club'], titles: ['Lanternbu!', 'Lantern Club'],
    relatedTitles: [{ id: 407, relationType: 'SEQUEL', format: 'OVA', episodes: 2, year: 2015, premiered: 20150220, titles: ['Lanternbu!!'] }],
    aliasOwners: [{ key: 'lanternclub|1|1', id: 410, episodes: 1, year: 2015, premiered: 20150626, format: 'OVA', spellings: ['0'] }] }
  const dated = (target, pubDate) => verifyBenchmarkCandidate({ title: '[Grp] Lantern Club - 01 (DVD 480p) [CB7622B2].mkv', pubDate }, target).verdict
  assert.equal(dated(club, '2014-11-16T04:04:00Z'), 'verified', 'the sequel opens with another word, the homonym not out yet')
  assert.notEqual(dated(club, '2015-08-01T00:00:00Z'), 'verified', 'the homonym out')
  assert.notEqual(dated({ ...club, relatedTitles: [{ ...club.relatedTitles[0], titles: ['Lantern Club Next'] }] }, '2014-11-16T04:04:00Z'), 'verified',
    'a related title opening with the lead word')
}
// A run one past the target's count (its BD's bonus episode) is its own where its closing file shows it (round 30: the catalogue
// counting the target to it, a note; round 31: no size), unless a sequel of that count answers to the package's name.
{
  const own = { ...tv, anilistId: 408, nextEpisode: 8, episodes: 23, latestAired: 23, title: 'Lanternad', rawSearchTitles: ['Lanternad'], titles: ['Lanternad'],
    episodeTitles: { own: [], other: [], through: 24 },
    relatedTitles: [{ id: 409, relationType: 'SEQUEL', format: 'TV', episodes: 24, year: 2008, titles: ['Lanternad: After Story'] }] }
  const pack = (target, last = '', size = 4e8 + 23) => manifestProof('Lanternad (Sub) [1080p]', target, { infoHash: hash, name: 'Lanternad (Sub) [1080p]', files: Array.from({ length: 24 }, (_, i) =>
    ({ path: `Lanternad (Sub) [1080p]/[Grp] Lanternad - ${String(i + 1).padStart(2, '0')}${i === 23 ? last : ''} [1080p].mp4`, length: i === 23 ? size : 4e8 + i })) })
    .uncertainties.includes('manifest_unproven_work_context_identity')
  assert.deepEqual([pack(own), pack({ ...own, relatedTitles: [{ ...own.relatedTitles[0], titles: ['Lanternad+'] }] })], [false, true], 'its bonus; the sequel of the name')
  const bare = { ...own, episodeTitles: undefined }
  assert.deepEqual([pack(bare), pack(bare, ' (OVA)'), pack(bare, '', 1e8)], [true, false, true], 'nothing shows it; a note; a quarter of the size shows nothing (round 31)')
}
// The closing marks of a title spelled without its space or with `×` for its `x` are the title's; one consonant typed for another
// in a long word of a longer name is the name.
{
  const marks = { ...tv, title: 'Lantern Sketch x ☆☆☆', rawSearchTitles: ['Lantern Sketch x ☆☆☆'], titles: ['Lantern Sketch x ☆☆☆'], nextEpisode: 1 }
  assert.ok(!listing('[Grp]_Lantern_Sketch_×☆☆☆_-_01_[27DCE80A].mkv', marks).uncertainties.includes('unproven_title_qualifier'), 'the marks')
  assert.ok(listing('[Grp]_Lantern_Sketch_×★★_-_01_[27DCE80A].mkv', marks).uncertainties.includes('unproven_title_qualifier'), 'other marks')
  const bells = { ...tv, title: 'Shukufuku no Lanternella', rawSearchTitles: ['Shukufuku no Lanternella'], titles: ['Shukufuku no Lanternella'], nextEpisode: 2 }
  assert.equal(ownSpelling('[Grp] Skukufuku no Lanternella - 02 [BD].mkv', bells), '[Grp] Shukufuku no Lanternella - 02 [BD].mkv', 'a typo')
  assert.equal(ownSpelling('[Grp] Skukufuku - 02 [BD].mkv', { ...bells, title: 'Shukufuku', rawSearchTitles: ['Shukufuku'], titles: ['Shukufuku'] }),
    '[Grp] Skukufuku - 02 [BD].mkv', 'a one-word name')
}
// ---- review round 29, fix pass 3 (strict-title-v96 / strict-file-v103 / audit-target-v51) --------------------------------
// A serial prequel's own name numbered past AniList's whole chain on to the key (`Kanojo, Lantern - 37`, the fourth season's key 1 after
// 36) names the key: a number of a prequel's run, the season's own local number or another key's count does not.
{
  const fourth = { ...tv, anilistId: 420, format: 'ONA', seasonHint: 4, mappedSeason: 4, nextEpisode: 1, mappedEpisode: 1, episodes: 12, latestAired: 12,
    chainEpisodes: 36, year: 2025, title: 'Kanojo, Lantern 4th Season', rawSearchTitles: ['Kanojo, Lantern 4th Season', 'Kanojo Lantern Season 4'], titles: ['Kanojo, Lantern 4th Season', 'Kanojo Lantern Season 4'],
    relatedTitles: [{ id: 421, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2023, titles: ['Kanojo, Lantern 3rd Season', 'Kanojo Lantern Season 3'] }] }
  assert.equal(listing('[Grp] Kanojo, Lantern - 37 (1080p) [457BA01C].mkv', fourth).verdict, 'verified', 'the chain counted on')
  assert.notEqual(listing('[Grp] Kanojo, Lantern - 38 (1080p) [457BA01C].mkv', fourth).verdict, 'verified', "another key's count")
  assert.notEqual(listing('[Grp] Kanojo, Lantern - 25 (1080p) [457BA01C].mkv', fourth).verdict, 'verified', "the prequel's run")
  assert.notEqual(listing('[Grp] Kanojo, Lantern - 01 (1080p) [457BA01C].mkv', fourth).verdict, 'verified', 'a local number under the bare name')
  assert.notEqual(listing('[Grp] Kanojo, Lantern - 37 (1080p) [457BA01C].mkv', { ...fourth, relatedTitles: [{ ...fourth.relatedTitles[0], titles: ['Kanojo, Rouge'] }] }).verdict,
    'verified', 'no prequel of the name')
  const file = '[Grp] Kanojo, Lantern - 37 (1080p) [457BA01C].mkv'
  assert.deepEqual(seasonalManifestDeliverySelection(fourth, file, { infoHash: hash, name: file, files: [{ path: file, length: 7e8 }] }).selectedFileIndexes, [0],
    'the one file by its chain count')
}
// A TV series and a streamed one count on as one chain where the walk finds no prequel of its own format: not through a
// one-episode prologue, nor for an entry of no known count.
{
  const node = (id, format, episodes, prequel) => ({ id, format, episodes, relations: { edges: prequel ? [{ relationType: 'PREQUEL', node: prequel }] : [] } })
  const first = node(430, 'TV', 12); const second = node(431, 'TV', 12, first); const fourth = node(432, 'ONA', 12, second)
  const byId = new Map([first, second, fourth].map((media) => [media.id, media]))
  assert.deepEqual(sumPrequelEpisodes(fourth, { resolveMedia: (id) => byId.get(id) }), { episodes: 24, complete: true, depth: 2 }, 'TV seasons before a streamed one')
  const prologue = node(433, 'ONA', 1); const long = { ...node(434, 'TV', null, prologue), episodes: null }
  assert.equal(sumPrequelEpisodes(long, { resolveMedia: (id) => (id === 433 ? prologue : null) }).episodes, null, 'no count of its own')
  assert.equal(sumPrequelEpisodes(node(435, 'TV', 24, prologue), { resolveMedia: (id) => (id === 433 ? prologue : null) }).episodes, null, 'a one-episode prologue')
}
// A letter's Japanese name is the letter (`Lantern to P-chan` for `Lantern to Pii-chan`); a word of the letter and more is not.
{
  const pii = { ...tv, title: 'Lantern to Pii-chan', rawSearchTitles: ['Lantern to Pii-chan'], titles: ['Lantern to Pii-chan'], nextEpisode: 4 }
  assert.equal(ownSpelling('[Grp] Lantern to P-chan - 04 [1080p].mkv', pii), '[Grp] Lantern to Pii-chan - 04 [1080p].mkv', 'the letter')
  assert.equal(ownSpelling('[Grp] Lantern to Pa-chan - 04 [1080p].mkv', pii), '[Grp] Lantern to Pa-chan - 04 [1080p].mkv', 'another word')
}
// An extra's line joining its parent's name and its kind word (`Lantern Kanojo X + OVA - 01`: the series and its OVA as one run), with
// any joiner on the NFKC form, proves no numbered file of the extra (round 30: one rule for every joiner, read as written).
{
  const parent = { id: 436, relationType: 'PARENT', format: 'TV', episodes: 13, year: 2012, titles: ['Lantern Kanojo X', 'MLX'] }
  const ova = { ...tv, anilistId: 437, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 2012,
    title: 'Lantern Kanojo X: Natsu Matsuri', rawSearchTitles: ['Lantern Kanojo X: Natsu Matsuri', 'mlx ova'], titles: ['Lantern Kanojo X: Natsu Matsuri', 'mlx ova'],
    relatedTitles: [parent] }
  for (const joined of ['Lantern Kanojo X + OVA', 'Lantern Kanojo X ＋ OVA', 'Lantern Kanojo X ﹠ OVA', 'Lantern Kanojo X, OVA', 'Lantern Kanojo X ｜ OVA',
    'Lantern Kanojo X / OVA', 'Lantern Kanojo X (TV+OVA)', 'MLX+OVA']) {
    assert.ok(listing(`[Grp] ${joined} - 01 [1080p].mkv`, ova).uncertainties.includes('unproven_joined_listing'), joined)
  }
  assert.ok(!listing('[Grp] Lantern Kanojo X: Natsu Matsuri + Specials - 01 [1080p].mkv', ova).uncertainties.includes('unproven_joined_listing'), "the extra's own name")
  assert.ok(!listing('[Grp] Lantern Kanojo X + OVA [BD]', ova).uncertainties.includes('unproven_joined_listing'), 'a package, no number')
  assert.equal(ownSpelling('[Grp] Lantern Kanojo X OVA [DVD].mkv', ova), '[Grp] mlx ova [DVD].mkv', 'the OVA alone')
}
// ---- review round 30, fix pass 1 (strict-title-v97 / strict-file-v104 / audit-target-v52) --------------------------------
// List places number one title's episodes where another video of the folder shares the name after them (`01. Lantern Blade`,
// `02. Lantern Blade`): a film of the name is none of them.
{
  const film = { ...tv, anilistId: 450, format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 2010,
    title: 'Lantern Blade', rawSearchTitles: ['Lantern Blade'], titles: ['Lantern Blade'], relatedTitles: [] }
  const root = '[Grp] Lantern Blade [BD 1080p]'
  const files = Array.from({ length: 12 }, (_, i) => ({ path: `${root}/${String(i + 1).padStart(2, '0')}. Lantern Blade [1080p].mkv`, length: 1e9 }))
  assert.notEqual(manifestProof(root, film, { infoHash: hash, name: root, files }).verdict, 'verified', 'an episode run')
  assert.notEqual(verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, film, { infoHash: hash, name: root, files }, { selectedFileIndexes: [0] }).verdict,
    'verified', 'its first file')
}
// A count of the key on past its run (AniList's chain, ani.zip's absolute) out before the key aired (key 1 screened weeks ahead: before
// the entry premiered) counts no key.
{
  const fourth = { ...tv, anilistId: 451, format: 'TV', seasonHint: 4, mappedSeason: 4, nextEpisode: 1, mappedEpisode: 1, episodes: 12, latestAired: 12,
    chainEpisodes: 36, year: 2025, title: 'Kanojo, Lantern 4th Season', rawSearchTitles: ['Kanojo, Lantern 4th Season', 'Kanojo Lantern Season 4'],
    titles: ['Kanojo, Lantern 4th Season', 'Kanojo Lantern Season 4'], episodeAirDate: '2025-07-04T15:00:00.000Z', startAirDate: '2025-07-04T15:00:00.000Z',
    relatedTitles: [{ id: 452, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2023, titles: ['Kanojo, Lantern 3rd Season', 'Kanojo Lantern Season 3'] }] }
  const at = (pubDate) => verifyBenchmarkCandidate({ title: '[Grp] Kanojo, Lantern - 37 (1080p) [457BA01C].mkv', pubDate }, fourth).verdict
  assert.deepEqual([at('2025-07-05T16:00:00.000Z'), at('2025-07-02T16:00:00.000Z') === 'verified'], ['verified', false], 'after the key aired; before')
  assert.notEqual(verifyBenchmarkCandidate({ title: '[Grp] Kanojo, Lantern - 37 (1080p) [457BA01C].mkv', pubDate: '2025-06-29T16:00:00.000Z' },
    { ...fourth, episodeAirDate: '2025-06-20T15:00:00.000Z' }).verdict, 'verified', 'a key screened weeks before the premiere')
}
// Two seasons and one number after them say of neither which one it numbers.
{
  const second = { ...tv, seasonHint: 2, mappedSeason: 2, nextEpisode: 3, mappedEpisode: 3, title: 'Example Saga 2', rawSearchTitles: ['Example Saga 2'], titles: ['Example Saga 2'] }
  for (const line of ['[Grp] Example Saga Season 1 + 2 - 03 [1080p].mkv', '[Grp] Example Saga S1+S2 - 03 [1080p].mkv']) {
    assert.notEqual(listing(line, second).verdict, 'verified', line)
  }
}
// A package closing an own title stating a season in another count (`Lantern 2nd Season 3/` holding `Lantern 2nd Season - 03`) is
// that installment's.
{
  const second = { ...tv, anilistId: 453, seasonHint: 2, mappedSeason: 2, nextEpisode: 3, mappedEpisode: 3, episodes: 13, latestAired: 13,
    title: 'Lantern Dream! 2nd Season', rawSearchTitles: ['Lantern Dream! 2nd Season'], titles: ['Lantern Dream! 2nd Season', 'Lantern Dream!'] }
  const pack = (root) => manifestProof(root, second, { infoHash: hash, name: root, files: Array.from({ length: 13 }, (_, i) =>
    ({ path: `${root}/[Grp] Lantern Dream! 2nd Season - ${String(i + 1).padStart(2, '0')} [BD 1080p].mkv`, length: 1e9 + i })) })
    .uncertainties.includes('manifest_unproven_work_context_identity')
  assert.deepEqual([pack('[Grp] Lantern Dream! 2nd Season 3 [BD 1080p]'), pack('[Grp] Lantern Dream! 2nd Season III [BD 1080p]'),
    pack('[Grp] Lantern Dream! 2nd Season [BD 1080p]')], [true, true, false], 'a third count; roman; the own name')
}
// The last number the catalogue counts an entry to: its regular keys and the specials it numbers on from its first key.
{
  const rows = Object.fromEntries(Array.from({ length: 22 }, (_, i) => [String(i + 1), { absoluteEpisodeNumber: i + 1, title: { en: `Lantern Episode Title ${i + 1}` } }]))
  rows.S1 = { absoluteEpisodeNumber: 23, title: { en: 'Summer Vacation Lantern' } }
  rows.S2 = { absoluteEpisodeNumber: 24, title: { en: 'Another World Lantern' } }
  assert.equal(episodeTitleKeys({ episodes: rows }, 3)?.through, 24, 'its specials')
  assert.equal(episodeTitleKeys({ episodes: { 1: rows['1'], 2: rows['2'] } }, 1)?.through, 2, 'its keys')
}
// ---- review round 30, fix pass 2 (strict-title-v98 / strict-file-v105 / audit-target-v53) --------------------------------
// An extra numbered on past its one serial parent's run (`Show - 13`, the OVA after a 12-episode series, its BD's thirteenth
// episode), out once the extra premiered, under a name the parent alone answers to (the shipped shared-name index).
{
  const parent = { id: 13367, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2012, premiered: 20120706, titles: ['Kono Naka ni Hitori, Imouto ga Iru!'], extras: [] }
  const name = 'Kono Naka ni Hitori, Imouto ga Iru!: Ani, Imouto, Koibito'
  const ova = { ...tv, anilistId: 15609, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 2013,
    title: name, rawSearchTitles: [name], titles: [name], startAirDate: '2013-03-26T15:00:00.000Z', relatedTitles: [parent] }
  const at = (n, pubDate) => verifyBenchmarkCandidate({ title: `[Grp] Kono Naka ni Hitori, Imouto ga Iru! - ${n} [BD 720p].mkv`, pubDate }, ova).verdict
  assert.deepEqual([at('13', '2013-07-05T00:00:00.000Z'), at('13', '2012-10-05T00:00:00.000Z') === 'verified', at('14', '2013-07-05T00:00:00.000Z') === 'verified',
    at('01', '2013-07-05T00:00:00.000Z') === 'verified'], ['verified', false, false, false], 'counted on; before it premiered; past it; the parent\'s key')
}
// ---- review round 30, finish (strict-title-v100 / strict-file-v107 / audit-target-v54) ------------------------------------------
// The count past the parent is the extra's alone: under the extra's own name its own serial sequel's count past its run (`Show ONA
// - 14 (01)`, 13 episodes and a 13-episode sequel ONA: the sequel's first), or another extra of the parent out by the line, reaches it
// too; an own title stating the number (`Show Episode 14`) still names it. A parent whose media was not resolved lists no extras.
{
  const parent = { id: 97765, relationType: 'PARENT', format: 'TV_SHORT', episodes: 13, year: 2017, premiered: 20170404, titles: ['Lantern Gekijou'], extras: [] }
  const sequel = { id: 100225, relationType: 'SEQUEL', format: 'ONA', episodes: 13, year: 2017, premiered: 20171003, titles: ['Lantern Gekijou Kayou Theater 2nd Season'] }
  const name = 'Lantern Gekijou Kayou Theater'
  const ona = { ...tv, anilistId: 98556, format: 'ONA', episodes: 13, nextEpisode: 1, latestAired: 13, seasonHint: null, extrasParentSeasonHint: 1, year: 2017,
    title: name, rawSearchTitles: [name], titles: [name], startAirDate: '2017-04-03T15:00:00.000Z', relatedTitles: [parent, sequel] }
  const at = (target, pubDate = '2026-09-21T00:00:00.000Z') => verifyBenchmarkCandidate({ title: `[Grp] ${name} - 14 (01) [720p].mkv`, pubDate }, target).verdict === 'verified'
  assert.equal(at(ona), false, "the sequel's first")
  assert.equal(at({ ...ona, relatedTitles: [parent] }), true, 'no sequel')
  assert.equal(at(ona, '2017-06-01T00:00:00.000Z'), true, 'the sequel not out yet')
  const sibling = (premiered) => ({ ...ona, relatedTitles: [{ ...parent, extras: [{ id: 122205, year: Math.floor(premiered / 10000), premiered }] }] })
  assert.equal(at(sibling(20170628)), false, 'another extra of the parent out by the line')
  assert.equal(at(sibling(20270101)), true, 'one out after it')
  assert.equal(at({ ...sibling(20170628), rawSearchTitles: [name, `${name} Episode 14`], titles: [name, `${name} Episode 14`] }), true, 'an own title states the number')
  assert.equal(at({ ...ona, relatedTitles: [{ ...parent, extras: undefined }] }), false, "the parent's extras unknown")
  const media = { id: 98556, format: 'ONA', relations: { edges: [
    { relationType: 'PARENT', node: { id: 97765, type: 'ANIME', format: 'TV_SHORT', episodes: 13, startDate: { year: 2017, month: 4, day: 4 }, title: { romaji: 'Lantern Gekijou' } } }] } }
  const parentMedia = { id: 97765, relations: { edges: [
    { relationType: 'SIDE_STORY', node: { id: 98556, type: 'ANIME', format: 'ONA' } },
    { relationType: 'SIDE_STORY', node: { id: 122205, type: 'ANIME', format: 'SPECIAL', startDate: { year: 2017, month: 6, day: 28 } } },
    { relationType: 'SEQUEL', node: { id: 99742, type: 'ANIME', format: 'TV_SHORT' } },
    { relationType: 'SOURCE', node: { id: 102184, type: 'MANGA', format: 'MANGA' } }] } }
  assert.deepEqual(benchmarkRelatedTitleSnapshot(media, (id) => (id === 97765 ? parentMedia : null)).relatedTitles[0].extras, [{ id: 122205, year: 2017, premiered: 20170628 }],
    "the parent's other extras")
  assert.equal(benchmarkRelatedTitleSnapshot(media, () => null).relatedTitles[0].extras, undefined, 'a parent not resolved')
  assert.deepEqual(snapshotMediaIds(media), [97765], "an extra's serial parent is resolved")
  assert.deepEqual(snapshotMediaIds({ ...media, format: 'TV' }), [], "a series' parent is not")
}
// A folder numbering two consecutive installments on as one run (`Show - 01..26`: 13 episodes and their 13-episode sequel) reads the
// target's stretch when its files carry the prequel's name; files carrying the target's own keep their local numbers.
{
  const second = { ...tv, anilistId: 454, nextEpisode: 1, episodes: 13, latestAired: 13, seasonHint: 2, title: 'Lantern Saga 2', rawSearchTitles: ['Lantern Saga 2'],
    titles: ['Lantern Saga 2'], relatedTitles: [{ id: 455, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2010, titles: ['Lantern Saga'] }] }
  const run = (name) => Array.from({ length: 26 }, (_, i) => `[Grp] Lantern Saga/[Grp] ${name} - ${String(i + 1).padStart(2, '0')} [DVD].mkv`)
  assert.deepEqual(packNumberingOffsets(second, run('Lantern Saga'), run('Lantern Saga')[13]), [13], "the prequel's name")
  assert.notDeepEqual(packNumberingOffsets(second, run('Lantern Saga 2'), run('Lantern Saga 2')[13]), [13], "the target's own name")
  const first = { ...tv, anilistId: 455, nextEpisode: 1, episodes: 13, latestAired: 13, title: 'Lantern Saga', rawSearchTitles: ['Lantern Saga'], titles: ['Lantern Saga'],
    relatedTitles: [{ id: 454, relationType: 'SEQUEL', format: 'TV', episodes: 13, year: 2011, titles: ['Lantern Saga 2'] }] }
  assert.deepEqual(packNumberingOffsets(first, run('Lantern Saga'), run('Lantern Saga')[0]), [0], 'the first installment')
}
// A run ending past the count by exactly the specials AniDB keeps unplaced (a disc order counting three never-aired episodes in
// among 23): no number of it reads a key.
{
  const remi = { ...tv, anilistId: 456, nextEpisode: 16, episodes: 23, latestAired: 23, episodeTitles: { own: [], other: [], extras: [1, 2, 3], unplaced: 3 } }
  const run = (n) => Array.from({ length: n }, (_, i) => `[Grp] Example Saga/[Grp] Example Saga - ${String(i + 1).padStart(2, '0')} [DVD].mkv`)
  assert.deepEqual(packNumberingOffsets(remi, run(26), run(26)[15]), [], 'every special counted in')
  assert.notDeepEqual(packNumberingOffsets(remi, run(24), run(24)[15]), [], 'one past the count')
  const rows = Object.fromEntries(Array.from({ length: 3 }, (_, i) => [String(i + 1), { airdate: `1996-09-0${i + 1}`, title: { en: `Lantern Episode Title ${i + 1}` } }]))
  assert.equal(episodeTitleKeys({ episodes: { ...rows, S1: { title: { en: 'A Cat and the Lantern' } }, S2: { title: { en: 'The Lantern Family' } } } }, 1)?.unplaced, 2, 'never aired, no place')
  assert.equal(episodeTitleKeys({ episodes: { ...rows, S1: { airdate: '1997-04-01', title: { en: 'A Cat and the Lantern' } } } }, 1)?.unplaced, undefined, 'aired')
}
// A one-episode work's count is its place among the works before it, not their episodes; a bracket closing the film word counts too.
{
  const liberator = { ...tv, anilistId: 457, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, mappedEpisode: 1, chainEpisodes: 2,
    title: 'Lantern Liberator', rawSearchTitles: ['Lantern Liberator'], titles: ['Lantern Liberator'],
    weeklyRelease: { numbers: [1, 3], counted: [{ number: 3, until: null }] }, relatedTitles: [{ id: 458, relationType: 'PREQUEL', format: 'OVA', episodes: 2, year: 1998, titles: ['A Lantern'] }] }
  assert.notEqual(listing('[Grp] Lantern Liberator 3 [1080p].mkv', liberator).verdict, 'verified', 'two episodes of one work before it')
  const film = { ...tv, anilistId: 459, format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, mappedEpisode: 4,
    title: 'Lantern Pedal (Movie)', rawSearchTitles: ['Lantern Pedal (Movie)'], titles: ['Lantern Pedal (Movie)'] }
  assert.ok(listing('[Grp] Lantern Pedal (Movie) 4 [1080p].mkv', film).uncertainties.includes('unproven_stated_numbering'), 'a specials slot')
}
// A pack naming the target and a related work joined after it bundles both: a file proving the target's season and episode settles it.
{
  const kari = { ...tv, anilistId: 460, nextEpisode: 1, title: 'Lanternfriend (Kari)', rawSearchTitles: ['Lanternfriend (Kari)'], titles: ['Lanternfriend (Kari)'],
    relatedTitles: [{ id: 461, relationType: 'OTHER', format: 'ONA', episodes: 3, year: 2015, titles: ['Lanternfriend (Note)'] }] }
  const root = '[Grp] Lanternfriend (Kari) [BD 1080p] + Lanternfriend (Note)'
  const files = [...Array.from({ length: 12 }, (_, i) => ({ path: `${root}/Season 1/Lanternfriend (Kari) - S01E${String(i + 1).padStart(2, '0')} - Title.mkv`, length: 1e9 + i })),
    { path: `${root}/Specials/Lanternfriend (Kari) - S00E01 - Lanternfriend (Note) 1.mkv`, length: 1e8 }]
  const proof = (index) => verifyBenchmarkTorrentManifest({ title: root, infoHash: hash }, kari, { infoHash: hash, name: root, files }, { selectedFileIndexes: [index] }).verdict
  assert.deepEqual([proof(0), proof(12) === 'verified'], ['verified', false], 'its own file; the related work\'s')
}
// ---- review round 30, fix pass 3 (strict-title-v99 / strict-file-v106) --------------------------------------------------------
// Installment words in one form: an ordinal cour is the cour, a pinyin season the season; not words an own title spells.
{
  assert.equal(releaseTypeset('[Grp] Lantern Carte 2nd Cour - 01 [1080p].mkv', tv), '[Grp] Lantern Carte Cour 2 - 01 [1080p].mkv')
  assert.equal(releaseTypeset('[Grp] Lantern Ci Fu Di Er Ji - 01 [1080p]', tv), '[Grp] Lantern Ci Fu Season 2 - 01 [1080p]')
  const own = { ...tv, title: 'Lantern Di Er Ji', rawSearchTitles: ['Lantern Di Er Ji'], titles: ['Lantern Di Er Ji'] }
  assert.equal(releaseTypeset('[Grp] Lantern Di Er Ji - 01', own), '[Grp] Lantern Di Er Ji - 01', 'an own title spells it')
  // An own title spelling the words after another spelling of the name does not keep them (gate 135136: the catalog alias `Vanitas no
  // Carte 2nd Cour` left `Vanitas no Karte 2nd Cour - 01` matching nothing); one spelling them after the line's own word does.
  const alias = { ...tv, titles: [...(tv.titles || []), 'Lantern Carte 2nd Cour'] }
  assert.equal(releaseTypeset('[Grp] Lantern Karte 2nd Cour - 01 [1080p].mkv', alias), '[Grp] Lantern Karte Cour 2 - 01 [1080p].mkv', 'another spelling of the name')
  assert.equal(releaseTypeset('[Grp] Lantern Carte 2nd Cour - 01 [1080p].mkv', alias), '[Grp] Lantern Carte 2nd Cour - 01 [1080p].mkv', 'the own title as written')
  assert.equal(releaseTypeset('[Grp] Lantern_Di_Er_Ji_-_01', own), '[Grp] Lantern_Di_Er_Ji_-_01', 'an own title spells it, underscored')
}
// An own title's main name, and a possessive left off, spell that title (long vowels as written, `ei` as `e`).
{
  const files = { ...tv, anilistId: 462, title: "Lord Lanternlight II's Case Files: Rail Lanternway", rawSearchTitles: ["Lord Lanternlight II's Case Files: Rail Lanternway"],
    titles: ["Lord Lanternlight II's Case Files: Rail Lanternway"] }
  assert.equal(ownSpelling('[Grp] Lord Lanternlight II Case Files - 01 [1080p].mkv', files), "[Grp] Lord Lanternlight II's Case Files - 01 [1080p].mkv")
  const bouei = { ...tv, anilistId: 463, title: 'Okiraku Lanternlord no Tanoshii Bouei: Seisan-kei Lanternwork', rawSearchTitles: ['Okiraku Lanternlord no Tanoshii Bouei: Seisan-kei Lanternwork'],
    titles: ['Okiraku Lanternlord no Tanoshii Bouei: Seisan-kei Lanternwork'] }
  assert.equal(ownSpelling('[Grp] Okiraku Lanternlord no Tanoshii Boue - 01 [1080p]', bouei), '[Grp] Okiraku Lanternlord no Tanoshii Bouei - 01 [1080p]')
  assert.equal(ownSpelling('[Grp] Okiraku Lanternlord no Tanoshii Boue Words - 01', bouei), '[Grp] Okiraku Lanternlord no Tanoshii Boue Words - 01', 'the name runs on')
}
// ---- review round 31, fix pass 1 (strict-title-v101 / strict-file-v108 / audit-target-v55) ------------------------------------------
// An extra's joined listing with its kind word bracketed or quoted (`+ (OVA)`, `+ [OVA]`, `+ "OVA"`), joined by `・` (halfwidth too),
// `;` or a spaced `~`, or naming `Extras`; not a tilde closing the extra's own subtitle.
{
  const parent = { id: 436, relationType: 'PARENT', format: 'TV', episodes: 13, year: 2012, titles: ['Lantern Kanojo X', 'MLX'] }
  const ova = { ...tv, anilistId: 437, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 2012,
    title: 'Lantern Kanojo X: Natsu Matsuri', rawSearchTitles: ['Lantern Kanojo X: Natsu Matsuri', 'mlx ova'], titles: ['Lantern Kanojo X: Natsu Matsuri', 'mlx ova'],
    relatedTitles: [parent] }
  for (const joined of ['Lantern Kanojo X + (OVA)', 'Lantern Kanojo X + [OVA]', 'Lantern Kanojo X + "OVA"', 'Lantern Kanojo X & (Specials)', 'Lantern Kanojo X・OVA',
    'Lantern Kanojo X･OVA', 'Lantern Kanojo X ・ (OVA)', 'Lantern Kanojo X + 「OVA」', 'Lantern Kanojo X; OVA', 'Lantern Kanojo X ~ OVA', 'Lantern Kanojo X + Extras']) {
    assert.ok(listing(`[Grp] ${joined} - 01 [1080p].mkv`, ova).uncertainties.includes('unproven_joined_listing'), joined)
  }
  const subtitled = { ...ova, title: 'Lantern Kanojo X ~Natsu Matsuri~ OVA', rawSearchTitles: ['Lantern Kanojo X ~Natsu Matsuri~ OVA'], titles: ['Lantern Kanojo X ~Natsu Matsuri~ OVA'] }
  assert.ok(!listing('[Grp] Lantern Kanojo X ~Natsu Matsuri~ OVA - 01 [1080p].mkv', subtitled).uncertainties.includes('unproven_joined_listing'), 'a closing tilde')
}
// A package named in another romanization of an own title (`Lanternyu Kaisen 2&3/`) is read with the own title too: its work context
// is the one the title as written gives.
{
  const own = { ...tv, title: 'Lanternyuu Kaisen', rawSearchTitles: ['Lanternyuu Kaisen'], titles: ['Lanternyuu Kaisen'] }
  const files = (name, file) => ['01', '02', '03'].map((n) => ({ path: `${name}/${file} - ${n}.mkv`, length: 4e8 }))
  const doubt = (name, file) => manifestProof(name, own, { infoHash: hash, name, files: files(name, file) }).uncertainties.includes('manifest_unproven_work_context_identity')
  assert.deepEqual([doubt('Lanternyuu Kaisen 2&3', 'Lanternyuu Kaisen'), doubt('Lanternyu Kaisen 2&3', 'Lanternyu Kaisen'), doubt('Lanternyu Kaisen', 'Lanternyu Kaisen')],
    [true, true, false], 'as written; respelled; the own name alone')
}
// A folder listing works by their names (`Lantern Saga 2 [BD] + Lantern Saga [BD]/`) lends its files no work: the first season's
// `Lantern Saga - 03` is no key 3 of the second.
{
  const second = { ...tv, anilistId: 464, nextEpisode: 3, episodes: 12, latestAired: 12, seasonHint: 2, title: 'Lantern Saga 2', rawSearchTitles: ['Lantern Saga 2'],
    titles: ['Lantern Saga 2'], relatedTitles: [{ id: 465, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2010, titles: ['Lantern Saga'] }] }
  const root = '[Grp] Lantern Saga 2 [BD 1080p] + Lantern Saga [BD 1080p]'
  const files = Array.from({ length: 12 }, (_, i) => ({ path: `${root}/[Grp] Lantern Saga - ${String(i + 1).padStart(2, '0')} [BD 1080p].mkv`, length: 1e9 + i }))
  assert.notEqual(manifestProof(root, second, { infoHash: hash, name: root, files }).verdict, 'verified', 'the bundle')
  const named = files.map((file) => ({ ...file, path: file.path.replace('Lantern Saga - ', 'Lantern Saga 2 - ') }))
  assert.equal(manifestProof(root, second, { infoHash: hash, name: root, files: named }).verdict, 'verified', 'files naming the target')
}
// A package stating the target's own season by its titles and TVDB's, no sequel's, holds the target's run and the one side story of
// the target its surplus fills (`Lantern School Season 3/` of 13: 12 episodes and the OVA), not a sequel of that count.
{
  const third = { ...tv, anilistId: 466, nextEpisode: 6, episodes: 12, latestAired: 12, seasonHint: 3, mappedSeason: 3, title: 'Lantern School BorN',
    rawSearchTitles: ['Lantern School BorN', 'Lantern School 3'], titles: ['Lantern School BorN', 'Lantern School 3'],
    relatedTitles: [{ id: 467, relationType: 'SEQUEL', format: 'TV', episodes: 13, year: 2018, titles: ['Lantern School HERO', 'Lantern School 4'] },
      { id: 468, relationType: 'SIDE_STORY', format: 'OVA', episodes: 1, year: 2015, titles: ['Lantern School BorN: Fushichou'], parents: [466], duration: 23 }] }
  const root = '[Grp] Lantern School Season 3 (BD 1080p)'
  const files = Array.from({ length: 13 }, (_, i) => ({ path: `${root}/[Grp] Lantern School - ${String(i + 1).padStart(2, '0')}.mkv`, length: 3e8 + i }))
  const doubt = (target) => manifestProof(root, target, { infoHash: hash, name: root, files }).uncertainties.includes('manifest_unproven_work_context_identity')
  assert.equal(doubt(third), false, 'its run and its OVA')
  assert.equal(doubt({ ...third, relatedTitles: third.relatedTitles.slice(0, 1) }), true, 'no side story fills it')
  assert.equal(doubt({ ...third, mappedSeason: 2 }), true, "TVDB's season is another")
  // Round 32: only an extra of the target alone, an episode long, fills the run; files stating another season state no own run.
  const extra = (more) => ({ ...third, relatedTitles: [third.relatedTitles[0], { ...third.relatedTitles[1], ...more }] })
  assert.equal(doubt(extra({ parents: [466, 469] })), true, 'an extra of two serial parents')
  assert.equal(doubt(extra({ duration: 11 })), true, 'a short extra')
  assert.equal(doubt(extra({ parents: undefined })), true, 'an extra whose parents are not known')
  const seasonFiles = files.map((file) => ({ ...file, path: file.path.replace('Lantern School - ', 'Lantern School S4 - ') }))
  assert.ok(manifestProof(root, third, { infoHash: hash, name: root, files: seasonFiles }).verdict !== 'verified', 'files stating another season')
}
// An entry whose own title spans two seasons numbers each apart: `Season 2 - 01` is no key 1, which TVDB numbers `S01E01`.
{
  const span = { ...tv, nextEpisode: 1, episodes: 26, seasonHint: 2, mappedSeason: 1, mappedEpisode: 1, title: 'Lantern Moon Crystal',
    rawSearchTitles: ['Lantern Moon Crystal', 'Lantern Moon Crystal: Seasons 1-2'], titles: ['Lantern Moon Crystal', 'Lantern Moon Crystal: Seasons 1-2'] }
  for (const line of ['Lantern Moon Crystal Season 2 - 01', 'Lantern Moon Crystal Di Er Ji - 01']) {
    assert.ok(listing(`[Grp] ${line} [1080p].mkv`, span).uncertainties.includes('unproven_season_numbering'), line)
  }
  assert.ok(!listing('[Grp] Lantern Moon Crystal Season 2 - 01 [1080p].mkv', { ...span, nextEpisode: 15, mappedSeason: 2, mappedEpisode: 1 }).uncertainties
    .includes('unproven_season_numbering'), "the second season's first")
}
// The catalogue's count through its specials skips credits sequences and specials far shorter than the episodes; `ei` folds to
// `e` only past a word's first syllable (`Rei` is no `Re`).
{
  const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), { absoluteEpisodeNumber: 12 + i, length: 24, title: { en: `Lantern ${i + 1}` } }]))
  const through = (specials) => episodeTitleKeys({ episodes: { ...rows, ...specials } }, 1)?.through
  assert.equal(through({ S1: { absoluteEpisodeNumber: 24, length: 3, title: { en: 'Episode 12 Ending' } } }), 12, 'an ending')
  assert.equal(through({ S1: { absoluteEpisodeNumber: 24, length: 4, title: { en: 'Lantern Short' } } }), 12, 'a short')
  assert.equal(through({ S1: { absoluteEpisodeNumber: 24, length: 24, title: { en: 'Lantern Extra Episode' } } }), 13, 'an episode-length special')
  const rei = { ...tv, title: 'Rei Lanternspace', rawSearchTitles: ['Rei Lanternspace'], titles: ['Rei Lanternspace'] }
  assert.equal(ownSpelling('[Grp] Re Lanternspace - 01 [1080p].mkv', rei), '[Grp] Re Lanternspace - 01 [1080p].mkv')
}
// ---- review round 31, fix pass 2 (strict-title-v102 / strict-file-v109 / audit-target-v56) ------------------------------------------
// An extra's own title `Head: Subtitle` spelled with another own title's head and the extra's kind word between (`Lantern no Basket
// OVA Would You Like To Chat` for `Lantern's Basketball: Would You Like To Chat`); in a franchise box, under the parent's `OVA/`
// folder beside a sibling special, the file stating that subtitle is the extra's, its unnumbered name selected. Not a spelling a
// related work's name runs into past the head (`Lantern CODE White`, the film `Lantern CODE: White`).
{
  const sibling = { id: 491, relationType: 'PREQUEL', format: 'SPECIAL', episodes: 1, year: 2012, titles: ['Lantern no Basket: Oshaberi Shiyokka', 'Lantern no Basket Special'] }
  const parent = { id: 492, relationType: 'PARENT', format: 'TV', episodes: 25, year: 2013, titles: ['Lantern no Basket 2nd Season', "Lantern's Basketball 2"], extras: [] }
  const names = ['Lantern no Basket: Oshaberi Demo Shimasen ka', "Lantern's Basketball: Would You Like To Chat"]
  const chat = { ...tv, anilistId: 493, format: 'OVA', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 2015,
    title: names[0], rawSearchTitles: names, titles: names, relatedTitles: [sibling, parent] }
  for (const line of ['[Grp] Lantern no Basket OVA Would You Like To Chat.mkv', '[Grp] Lantern no Basket Would You Like To Chat [1080p].mkv']) {
    assert.equal(listing(line, chat).verdict, 'verified', line)
  }
  assert.notEqual(listing('[Grp] Lantern no Basket OVA Would You Like To Chat.mkv', { ...chat, format: 'TV' }).verdict, 'verified', "a series' name takes no kind word")
  // Round 32 ruling: the kind word the extra's own titles carry beside its own subtitle names it (a special also titled `… OVA 2`
  // spelled with `OVA`; round 32 pass 3: no other kind word), unless the words are a sibling's own name; two kind words in a row
  // name neither (`OVA Special`).
  const ovaTitled = { ...chat, format: 'SPECIAL', rawSearchTitles: [...names, "Lantern's Basketball: OVA 2"], titles: [...names, "Lantern's Basketball: OVA 2"] }
  assert.equal(listing('[Grp] Lantern no Basket OVA Would You Like To Chat.mkv', ovaTitled).verdict, 'verified', 'an own OVA kind word for a special')
  assert.notEqual(listing('[Grp] Lantern no Basket OVA Would You Like To Chat.mkv', { ...chat, format: 'SPECIAL' }).verdict, 'verified', 'another kind word')
  assert.notEqual(listing('[Grp] Lantern no Basket Special Would You Like To Chat.mkv', chat).verdict, 'verified', "the sibling special's own name (`Lantern no Basket Special`)")
  for (const line of ['[Grp] Lantern no Basket OVA Special Would You Like To Chat.mkv', '[Grp] Lantern no Basket: Oshaberi Demo Shimasen ka (OVA Special) - 01 [1080p].mkv']) {
    assert.ok(listing(line, chat).uncertainties.includes('unproven_work_kind'), line)
  }
  // `TV` before the kind word says whose extra it is (the real `ISUCA - TV OAD`, ruled verify in round 29).
  assert.ok(!listing('[Grp] Lantern no Basket TV OVA Would You Like To Chat.mkv', chat).uncertainties.includes('unproven_work_kind'), 'TV OVA')
  const root = "[Grp] Lantern no Basket Complete Series (S01+S02+Movies+OVAs) (Lantern's Basketball)"
  const files = ["[Grp] Lantern no Basket OVA/[Grp] Lantern no Basket OVA Let's Chat.mkv", '[Grp] Lantern no Basket OVA/[Grp] Lantern no Basket OVA Would You Like To Chat.mkv',
    ...['01', '02', '03'].map((n) => `[Grp] Lantern no Basket Season 01/[Grp] Lantern no Basket - ${n}.mkv`)].map((path, i) => ({ path: `${root}/${path}`, length: 2e8 + i }))
  const proof = manifestProof(root, chat, { infoHash: hash, name: root, files })
  assert.equal(proof.verdict, 'verified', proof.uncertainties.join(','))
  assert.deepEqual(proof.selectedFileIndexes, [1])
  const film = { id: 494, relationType: 'CHARACTER', format: 'MOVIE', episodes: 1, year: 2023, titles: ['Lantern CODE: White'] }
  const collab = ['Fighter 6 × Lantern CODE: White', 'Lantern CODE: White × F6']
  const line = '[Grp] Lantern CODE: White - Special [1080p].mkv'
  assert.equal(ownSpelling(line, { ...chat, anilistId: 495, title: collab[0], rawSearchTitles: collab, titles: collab, relatedTitles: [film] }), line)
}
// ---- review round 31, fix pass 3 (strict-title-v103 / strict-file-v110): the gate's packs ------------------------------------------------
// A series' subtitle is its whole name: under a folder naming no work of it (`Side Episodes/`, `SPs/`), a file stating it is no
// more the series' than its folder says, nor an extra's whose package's other folders state an own subtitle too. And a folder
// spelled as a related work's title joined by `&` (`Lantern Sensen & Beyond`, the sequel) names that work, not a list of two.
{
  const stage = { ...tv, anilistId: 496, title: 'Lantern Drive: Fourth Stage', rawSearchTitles: ['Lantern Drive: Fourth Stage'], titles: ['Lantern Drive: Fourth Stage'],
    nextEpisode: 5, episodes: 24, latestAired: 24 }
  const root = '[Grp] Lantern Drive Fourth Stage Complete [BD 1080p]'
  const files = [...['01', '02', '03', '04', '06'].map((n) => `Lantern Drive Fourth Stage/[Grp] Lantern Drive Fourth Stage - ${n} [BD 1080p].mkv`),
    'Side Episodes/[Grp] Lantern Drive Fourth Stage - 05 [BD 1080p].mkv'].map((path, i) => ({ path: `${root}/${path}`, length: 4e8 + i }))
  assert.notEqual(manifestProof(root, stage, { infoHash: hash, name: root, files }).verdict, 'verified', 'a series subtitle under Side Episodes/')
  const sensen = { ...tv, anilistId: 497, title: 'Lantern Sensen', rawSearchTitles: ['Lantern Sensen'], titles: ['Lantern Sensen'],
    relatedTitles: [{ id: 498, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2017, titles: ['Lantern Sensen & Beyond'] }] }
  const box = '[Grp] Lantern Sensen [BD 1080p]'
  const twelve = Array.from({ length: 12 }, (_, i) => ({ path: `${box}/Lantern Sensen & BEYOND/[Grp] Lantern Sensen - ${String(i + 1).padStart(2, '0')} [1080p].mkv`, length: 4e8 + i }))
  assert.notEqual(manifestProof(box, sensen, { infoHash: hash, name: box, files: twelve }).verdict, 'verified', 'the sequel folder joined by &')
}
// A film's place among its serial parent's films by premiere (`films`) is a count it answers to: `Lantern Ball Z - Kono Yo de
// Ichiban - Movie 2`. Not where a film's premiere day is unknown, nor another count.
{
  const film = (id, premiered) => ({ id, year: Math.floor(premiered / 10000), premiered })
  const films = [film(901, 19890715), film(902, 19900310), film(903, 19900707)]
  const parent = { id: 900, relationType: 'PARENT', format: 'TV', episodes: 291, year: 1989, titles: ['Lantern Ball Z'], films }
  const second = { ...tv, anilistId: 902, format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, seasonHint: null, year: 1990,
    title: 'Lantern Ball Z: Kono Yo de Ichiban', rawSearchTitles: ['Lantern Ball Z: Kono Yo de Ichiban'], titles: ['Lantern Ball Z: Kono Yo de Ichiban'], relatedTitles: [parent] }
  const line = '[Grp] Lantern Ball Z - Kono Yo de Ichiban - Movie 2 [1080p]'
  assert.equal(listing(line, second).verdict, 'verified')
  assert.notEqual(listing(line.replace('Movie 2', 'Movie 3'), second).verdict, 'verified', 'another count')
  assert.notEqual(listing(line, { ...second, relatedTitles: [{ ...parent, films: [film(901, 19890700), ...films.slice(1)] }] }).verdict, 'verified', 'a premiere day unknown')
  const node = (id, format, startDate, relationType = 'SIDE_STORY') => ({ relationType, node: { id, type: 'ANIME', format, startDate, title: { romaji: `Lantern ${id}` } } })
  const parentMedia = { id: 900, relations: { edges: [node(901, 'MOVIE', { year: 1989, month: 7, day: 15 }), node(902, 'MOVIE', { year: 1990, month: 3, day: 10 }),
    node(904, 'MOVIE', { year: 1999, month: 3, day: 1 }, 'CHARACTER'), node(905, 'SPECIAL', { year: 1990, month: 1, day: 1 })] } }
  const media = { id: 902, format: 'MOVIE', relations: { edges: [node(900, 'TV', { year: 1989, month: 4, day: 26 }, 'PARENT')] } }
  assert.deepEqual(benchmarkRelatedTitleSnapshot(media, (id) => (id === 900 ? parentMedia : null)).relatedTitles[0].films.map((one) => one.id), [901, 902], "the parent's own films")
  assert.deepEqual(snapshotMediaIds(media), [900], "a film's serial parent is resolved")
}
console.log('identity audit selftests passed: CRC32, own-count renumbering, single-file context, alias ownership, one-video extras, TVDB season contradiction, calendar, TVDB numbering offset, END mark, closing mark, format sibling, Greek letters, film and numbered heads, earliest air date, franchise format names, same-number readings for every key, advance streams, release window, installment counts, remake seasons, own-name heads, own qualifiers in brackets, continuous season numbers, stream lead, head-named packs, second stated numbers, sequel season numbers, release notes and tags, airing-week qualifiers, film catalog names, dated bonus slots, other episode titles, counted specials, half episodes, seasons after an extra, continuous numbers past a sibling, own-name numerals, extras series counts, lettered episodes, own-key numbers, episode 0 entries, pack folder residue, pack numbering conventions, grouping folders, bracket-closed counts, split keys, synonym heads, extra markers, folder and season residue, film counts, TVDB season-mapped packs, second file numbers, sibling folders, synonym years in packs, closing periods, counts after brackets, season-0 specials, own-year extras, one work-kind vocabulary, unsettled folders, constant tags, season counts, chain heads, split keys, OVA catalog titles, merged ani.zip numbers, prequel seasons in packs, counted and named folders, whole catalog titles, dropped-script seasons, extras vocabulary, extras in franchise packs, own counted aliases, tag numbers, bracket years, film counts, folder-repeated names, extra notes, run-on second numbers, segment numbering, package counts and listings, native qualifiers, own and own-line years, airing windows, numbers after a year bracket, shared ani.zip numbers, romanized spellings, main names, bilingual names, titled bare numbers, prologue zero, own-named parts, titled names and labels, disc bonus notes, disc-rip dates, first-installment run-on counts, literal owners past the fold, film supplements, airing fingerprint, own episode titles, count-closed packs, checksum years, files named for another work, two counts, part names, delivered file preference, credit phrases, plain twins, counted franchise names, closing Greek letters, counted prologues, bonus cuts after the number, homonym pack folders, names of no other work, broadcast marks, film lines, written numberings, story parts, prologue counts the release settles, related works\' own lines, disc episodes in sequence, lone phrases after the number, cut-named twins, bare-numbered series runs, prologue-counting absolutes, slot specials, year-set own titles, TVDB numbers counted on, own first seasons, late counted-on numbers, title opening cuts, names led by own words, roman title names, season one numbered on, first seasons counted on before the next key, season words of own names, web editions, chain counts, versioned extra numbers, hyphen-joined numerals, year-set openings, group listing zero files, group chain runs, titled padded numbers, late chain counts, own-name seasons, particle ordinals, names after a bar, dashed words, undeclared parts, chain count doubts, group chain starts, extras words opening the phrase, cut words alone, other names after a bar, same-year openings, season words before a padded number, names counted on through their parts, own numbers in their week, own parentheses, own catalog seasons, older homonyms by the week, sequel weeks, season 1 of the line name, a period before the first season, counted-on sequel weeks, earlier TVDB seasons, arcs named without the arc word, names closing a prequel\'s title, sequels two parts on, runs past a count, numeral seasons, phrases before the number, related names after a bar, names glued to their installment, one-episode own titles, split film titles, qualified namesakes, closing film numbers, title notes, year gates, prologue last keys, marked side works, drifted chain counts, extras named apart, synonym-only unmarked names, episode-title parts, qualified-only names, bracketed film counts, groupless prologue last keys, sequels on a break, dashed title notes, own titles respelled, related heads under other names, dated other counts, open last-key counts, romanized respellings, one-episode counts, own unmapped episodes, specials-list film numbers, extras\' own names, ONA series, unrelated heads, film bundles, native pack files, prequel season heads, synonyms in their era, short file names, chain counts beside an absolute ahead, packages named as a related work, packs closed by another count, short-work packs past their name, numbered sequel files, kind-headed film runs, later-season sequel counts, numbered second installments, season ties, film commercials, lone extra videos, kind words on a parent\'s name, film list places, bonus runs, consonant typos, prequel names counted on past the chain, TV and streamed chains, letter names, joined works, list places of a run, chain counts before the key aired, two seasons and one number, package counts past an own season, catalogue reach, extras counted past a parent, consecutive installments in one run, unplaced specials, one-episode counts by works, named bundles, ordinal cours, pinyin seasons, main names and possessives respelled, counts past a parent its sequel or another extra reaches, bracketed joiners, respelled packages, listed bundles, own-season runs, spanned seasons, credits past the count, crossed own heads, own-subtitle files, a film place among its parent films')
// ---- review round 32, fix pass 1 (strict-title-v104 / strict-file-v111 / audit-target-v57) -------------------------------------------
// The relation snapshot records a serial work's side-story extra's own serial parents and length (`parents`, `duration`).
{
  const node = (id, format, type = 'ANIME') => ({ id, type, format, episodes: 1, title: { romaji: `Lantern Camp ${id}` }, startDate: { year: 2020, month: 1, day: 1 } })
  const media = { id: 600, type: 'ANIME', format: 'TV', relations: { edges: [{ relationType: 'SIDE_STORY', node: node(601, 'OVA') }] } }
  const extra = { ...node(601, 'OVA'), duration: 11, relations: { edges: [{ relationType: 'PARENT', node: node(600, 'TV') }, { relationType: 'PARENT', node: node(602, 'TV_SHORT') },
    { relationType: 'PREQUEL', node: node(600, 'TV') }] } }
  const { relatedTitles } = benchmarkRelatedTitleSnapshot(media, (id) => id === 601 ? extra : null)
  assert.deepEqual([relatedTitles[0].parents, relatedTitles[0].duration], [[600, 602], 11])
  assert.deepEqual(snapshotMediaIds(media), [601])
}
// A folder inside a package listing several works (`Lantern Saga After + Lantern Saga Specials/`), one not the target, holding files of
// one name (`Lantern Saga - 03`) says no work of them; files naming each member (`- 03` beside `After - 03`) are each their own.
{
  const first = { ...tv, anilistId: 610, nextEpisode: 3, episodes: 22, latestAired: 22, title: 'Lantern Saga', rawSearchTitles: ['Lantern Saga'], titles: ['Lantern Saga'],
    relatedTitles: [{ id: 611, relationType: 'SEQUEL', format: 'TV', episodes: 24, year: 2009, titles: ['Lantern Saga After'] }] }
  const root = '[Grp] Lantern Saga Collection [BD 1080p]'
  const files = (folder, names) => names.map((name, i) => ({ path: `${root}/${folder}/[Grp] ${name} [BD 1080p].mkv`, length: 1e9 + i }))
  const one = files('Lantern Saga After + Lantern Saga Specials', Array.from({ length: 24 }, (_, i) => `Lantern Saga - ${String(i + 1).padStart(2, '0')}`))
  assert.notEqual(manifestProof(root, first, { infoHash: hash, name: root, files: one }).verdict, 'verified', 'one name in a listing folder')
  const both = files('[Grp] Lantern Saga After [BD] + Lantern Saga [BD]', ['Lantern Saga - 01', 'Lantern Saga - 02', 'Lantern Saga - 03', 'Lantern Saga After - 01', 'Lantern Saga After - 02'])
  assert.equal(manifestProof(root, first, { infoHash: hash, name: root, files: both }).verdict, 'verified', 'files naming each member')
  // A year a listing folder or root states names no single work: `Lantern Saga (2014) + Lantern Saga/` lends `(2014)` to no file.
  const later = { ...tv, anilistId: 612, nextEpisode: 3, title: 'Lantern Saga (2014)', rawSearchTitles: ['Lantern Saga (2014)'], titles: ['Lantern Saga (2014)'], year: 2014,
    relatedTitles: [{ id: 610, relationType: 'PREQUEL', format: 'TV', episodes: 22, year: 2009, titles: ['Lantern Saga'] }] }
  const box = '[Grp] Lantern Saga (2014) [BD 1080p] + Lantern Saga [BD 1080p]'
  const old = Array.from({ length: 22 }, (_, i) => ({ path: `${box}/[Grp] Lantern Saga - ${String(i + 1).padStart(2, '0')} [BD 1080p].mkv`, length: 1e9 + i }))
  assert.notEqual(manifestProof(box, later, { infoHash: hash, name: box, files: old }).verdict, 'verified', "the prequel's files under a listing root")
}
// A head crossed with another own title's subtitle keeps the season either title states, where another work's title carries that
// subtitle without it (`Lantern of Evolution: Before Season 2` and `Shin Lantern no Mi: Shiranai` give no `Lantern of Evolution
// Shiranai`, the first season's crossed name); nor is a crossed name the target's that a related work's own titles cross to.
{
  const s1 = { id: 621, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2021,
    titles: ['Lantern no Mi: Shiranai Uchi ni Kachigumi', 'The Lantern of Evolution: Before I Knew It, My Life Had It Made'] }
  const s2Titles = ['Shin Lantern no Mi: Shiranai Uchi ni Kachigumi', 'The Lantern of Evolution: Before I Knew It, My Life Had It Made Season 2']
  const s2 = { ...tv, anilistId: 620, nextEpisode: 2, seasonHint: 2, title: s2Titles[0], rawSearchTitles: s2Titles, titles: s2Titles, relatedTitles: [s1] }
  const line = '[Grp] The Lantern of Evolution Shiranai Uchi ni Kachigumi - 02 [1080p].mkv'
  assert.equal(ownSpelling(line, s2), line, "the first season's crossed name")
  const first = { ...tv, anilistId: 621, nextEpisode: 2, title: s1.titles[0], rawSearchTitles: s1.titles, titles: s1.titles,
    relatedTitles: [{ id: 620, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2023, titles: s2Titles }] }
  assert.equal(ownSpelling(line, first), '[Grp] Lantern no Mi: Shiranai Uchi ni Kachigumi - 02 [1080p].mkv', "the first season's own crossing")
  // The same with a numeral season (`Maou Lantern: Maou II` beside `The Misfit of Lantern Academy II: History`).
  const m1 = { id: 631, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2020,
    titles: ['Maou Lantern no Futekigousha: Shijou Saikyou no Maou', "The Misfit of Lantern Academy: History's Strongest Demon King"] }
  const m2Titles = ['Maou Lantern no Futekigousha: Shijou Saikyou no Maou II', "The Misfit of Lantern Academy II: History's Strongest Demon King"]
  const m2 = { ...tv, anilistId: 630, nextEpisode: 2, seasonHint: 2, title: m2Titles[0], rawSearchTitles: m2Titles, titles: m2Titles, relatedTitles: [m1] }
  const misfit = "[Grp] Maou Lantern no Futekigousha History's Strongest Demon King - 02 [1080p].mkv"
  assert.equal(ownSpelling(misfit, m2), misfit, 'a numeral season left out')
}
// A line respelling an own title states the season the words after it state (`Aggressive Lanterno Season 3 S04`: S04).
{
  const ret = { ...tv, anilistId: 640, nextEpisode: 3, seasonHint: 3, mappedSeason: 3, title: 'Aggressive Lantern Season 3', rawSearchTitles: ['Aggressive Lantern Season 3'],
    titles: ['Aggressive Lantern Season 3'] }
  assert.equal(listing('[Grp] Aggressive Lanterno Season 3 S04 - 03 [1080p].mkv', ret).verdict, 'contradicted', 'respelled, S04')
}
// A note's words alone after the number name the episode only as the whole of its title or a part its punctuation sets off; inside a
// longer title, or with a version word after them, they mark the extra sharing the number. On an extra's file a bonus cut marks it too.
{
  const titled = (own, parts) => ({ ...tv, nextEpisode: 5, episodeTitles: { own, ...(parts ? { parts } : {}), other: [] } })
  assert.equal(listing('[Grp] Example Saga - 05 - Side Story [1080p].mkv', titled(['sidestoryichigoandthelamp'], ['sidestory', 'ichigoandthelamp'])).verdict, 'verified', 'a part')
  assert.notEqual(listing('[Grp] Example Saga - 05 - Side Story Ver [1080p].mkv', titled(['sidestory'])).verdict, 'verified', 'a version word')
  assert.notEqual(listing('[Grp] Example Saga - 05 - Behind The Scenes [1080p].mkv', titled(['battlebehindthescenes'])).verdict, 'verified', 'inside a longer title')
  assert.notEqual(listing('[Grp] Example Saga - 05 - Song [1080p].mkv', titled(['songofthebugs'])).verdict, 'verified', 'a title opening')
  assert.equal(listing('[Grp] Example Saga - 05 - Special [1080p].mkv', titled(['tvspecial'])).verdict, 'verified', 'a TV word')
  assert.equal(listing('[Grp] Example Saga - 05 - Song of the Bugs [1080p].mkv', titled(['songofthebugs'])).verdict, 'verified', 'the whole title')
  const ona = { ...tv, format: 'ONA', nextEpisode: 5, episodes: 24 }
  const file = (name) => manifestProof(name, ona, { infoHash: hash, name, files: [{ path: name, length: 4e8 }] }).verdict
  assert.notEqual(file('[Grp] Example Saga - 05 - Song [1080p].mkv'), 'verified', "a bonus cut on an extra's file")
}
// A main name carries the season its title states, not a part of the installment its subtitle names (`Lantern: The Final Season
// Part 2` gives no `Lantern Part 2`).
{
  const titles = ['Lantern Kyojin: The Final Season Part 2']
  const part = { ...tv, anilistId: 650, nextEpisode: 1, title: titles[0], rawSearchTitles: titles, titles }
  assert.notEqual(listing('[Grp] Lantern Kyojin Part 2 - 01 [1080p].mkv', part).verdict, 'verified', "the subtitle's part")
  // A head stating its season keeps the part (`Lantern Tensei II: Isekai Part 2` is `Lantern Tensei II Part 2`).
  const titled = ['Lantern Tensei II: Isekai Ittara Part 2']
  const second = { ...tv, anilistId: 651, nextEpisode: 1, seasonHint: 2, title: titled[0], rawSearchTitles: titled, titles: titled }
  assert.equal(listing('[Grp] Lantern Tensei II Part 2 - 01 [1080p].mkv', second).verdict, 'verified', "the head's season and its part")
}
// ---- review round 32, fix pass 2 (strict-title-v105 / strict-file-v112) --------------------------------------------------------------
// A franchise telling installments apart by closing marks (`Lantern!`, then `Lantern!!`): a line closing an own title in its own run, a
// single mark too, names that installment; a related title closed in the target's run (`Lamp Club!!`) names the target.
{
  const first = { ...tv, anilistId: 660, format: 'OVA', episodes: 2, nextEpisode: 1, title: 'Lanternbu!', rawSearchTitles: ['Lanternbu!', 'Lamp Club'],
    titles: ['Lanternbu!', 'Lamp Club'], relatedTitles: [{ id: 661, relationType: 'SEQUEL', format: 'OVA', episodes: 2, year: 2015, titles: ['Lanternbu!!'] }] }
  const second = { ...tv, anilistId: 661, format: 'OVA', episodes: 2, nextEpisode: 1, title: 'Lanternbu!!', rawSearchTitles: ['Lanternbu!!'], titles: ['Lanternbu!!'],
    relatedTitles: [{ id: 660, relationType: 'PREQUEL', format: 'OVA', episodes: 2, year: 2014, titles: ['Lanternbu!', 'Lamp Club'] }] }
  // One mark only beside the native title closed so too: a group drops a run's second mark as often (pass 3).
  const native = { ...first, nativeTitles: ['ランタン部!'] }
  assert.ok(!listing('ランタン部! - Lanternbu! Ep._1 [Subbed].mp4', native).uncertainties.includes('unproven_alias_ownership'), 'one mark, the first')
  assert.ok(listing('[Grp] Lanternbu! - 01 [1080p].mkv', native).uncertainties.includes('unproven_alias_ownership'), 'one mark alone')
  assert.ok(listing('[Grp] Lanternbu ランタン部! - 01 [1080p].mkv', native).uncertainties.includes('unproven_alias_ownership'), 'the native name mark')
  assert.ok(!listing('[Grp] Lanternbu!! (Lamp Club!!) - 01 [DVD].mkv', second).conflicts.some((c) => c.startsWith('wrong_sibling')), 'Lamp Club!!')
  assert.ok(listing('[Grp] Lanternbu!! - 01 [DVD].mkv', first).conflicts.includes('wrong_punctuation_season'), 'the second, refused')
}
// A first season's pack numbering on into its one sequel, an OVA run AniDB keeps as its specials (`- 01..20`, 13 and 7): its own files.
{
  const own = { ...tv, anilistId: 670, episodes: 13, nextEpisode: 13, episodeTitles: { own: [], other: [], unplaced: 7 },
    relatedTitles: [{ id: 671, relationType: 'SEQUEL', format: 'OVA', episodes: 7, year: 2004, titles: ['Example Saga OVA'] }] }
  const files = Array.from({ length: 20 }, (_, i) => ({ path: `[Grp] Example Saga/[Grp] Example Saga Ep${String(i + 1).padStart(2, '0')}.mkv`, length: 3e8 }))
  const proof = manifestProof('[Grp] Example Saga [DVD]', own, { infoHash: hash, name: '[Grp] Example Saga', files })
  assert.deepEqual([proof.verdict, proof.selectedFileIndexes], ['verified', [12]])
}
// An extra's own kind word with its bonus cuts joined (`Show (2010) - OVA + EXTRAS`) lists no other work; a listing's members naming the
// target each (`Show (Season 02) + NC OP & NC ED + OST ... Own Romaji`), its bonus and soundtrack aside, are one work; `&` for the title's `and`.
{
  const ova = { ...tv, anilistId: 680, format: 'OVA', episodes: 2, nextEpisode: 1, year: 2010, title: 'LANTERN PISTOLS', rawSearchTitles: ['LANTERN PISTOLS'], titles: ['LANTERN PISTOLS'] }
  const files = [{ path: '[Grp] Lantern Pistols (2010) - OVA + EXTRAS/[Grp] Lantern Pistols - 01 (DVD).mkv', length: 3e8 },
    { path: '[Grp] Lantern Pistols (2010) - OVA + EXTRAS/[Grp] Lantern Pistols - 02 (DVD).mkv', length: 3e8 },
    { path: '[Grp] Lantern Pistols (2010) - OVA + EXTRAS/[Grp] Lantern Pistols - NCOP (DVD).mkv', length: 3e7 }]
  assert.equal(manifestProof('[Grp] Lantern Pistols (2010) - OVA + EXTRAS', ova, { infoHash: hash, name: '[Grp] Lantern Pistols (2010) - OVA + EXTRAS', files }).verdict, 'verified')
  const anded = { ...tv, anilistId: 681, nextEpisode: 4, title: 'Lamp and Wick: Summon', rawSearchTitles: ['Lamp and Wick: Summon'], titles: ['Lamp and Wick: Summon'] }
  const bare = Array.from({ length: 12 }, (_, i) => ({ path: `[Grp] Lamp & Wick: Summon S1 (1080p)/${i + 1}.mkv`, length: 3e8 }))
  assert.equal(manifestProof('[Grp] Lamp & Wick: Summon S1 (1080p)', anded, { infoHash: hash, name: '[Grp] Lamp & Wick: Summon S1 (1080p)', files: bare }).verdict, 'verified', '& for and')
}
console.log('identity audit round 32 pass 2: closing-mark installments, a first season numbered on into its OVA run, own kind word with extras, one-work listings')

// ---- review round 32, fix pass 3 (strict-title-v106 / strict-file-v113) --------------------------------------------------------------
// A later work's season name (`Show 2nd Season`) posted years before that work premiered names no sibling: the target, the second part,
// aired then; a later work's own subtitle stays its name.
{
  const part2 = { ...tv, anilistId: 690, episodes: 12, nextEpisode: 3, seasonHint: 1, year: 2021, title: 'Lamp Saga: Rebirth Part 2',
    rawSearchTitles: ['Lamp Saga: Rebirth Part 2'], titles: ['Lamp Saga: Rebirth Part 2'],
    relatedTitles: [{ id: 691, relationType: 'SEQUEL', format: 'TV', episodes: 13, year: 2023, premiered: 20230703, titles: ['Lamp Saga: Rebirth 2nd Season', 'Lamp Saga II: Rebirth'] },
      { id: 692, relationType: 'SIDE_STORY', format: 'TV', episodes: 12, year: 2023, premiered: 20230703, titles: ['Lamp Saga: Rebirth Wick Chronicle'] }] }
  const at = (title, date) => verifyBenchmarkCandidate({ title, pubDate: date }, part2)
  assert.ok(!at('[Grp] Lamp Saga - Rebirth 2nd Season - 03 [1080p].mkv', '2021-10-18T00:00:00Z').conflicts.some((c) => c.startsWith('wrong_sibling')), 'before it premiered')
  assert.ok(at('[Grp] Lamp Saga - Rebirth 2nd Season - 03 [1080p].mkv', '2023-07-18T00:00:00Z').conflicts.some((c) => c.startsWith('wrong_sibling')), 'once it aired')
  assert.ok(at('[Grp] Lamp Saga - Rebirth Wick Chronicle - 03 [1080p].mkv', '2021-10-18T00:00:00Z').conflicts.some((c) => c.startsWith('wrong_sibling')), 'a subtitle')
}
// A serial prequel numbering the franchise under a subtitle of its own (`Show: Familia Tale III`): that subtitle with the target's own
// numeral (`Show - Familia Tale IV - 01`) names the target; with the prequel's numeral, the prequel.
{
  const four = { ...tv, anilistId: 700, episodes: 11, nextEpisode: 1, seasonHint: 4, year: 2022, title: 'Lamp Saga IV: Deep Halls',
    rawSearchTitles: ['Lamp Saga IV: Deep Halls', 'Lamp Saga IV'], titles: ['Lamp Saga IV: Deep Halls', 'Lamp Saga IV'],
    relatedTitles: [{ id: 701, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2020, titles: ['Lamp Saga III', 'Lamp Saga: Familia Tale III'] }] }
  assert.notEqual(ownSpelling('[Grp] Lamp Saga - Familia Tale IV - 01 [1080p].mkv', four), '[Grp] Lamp Saga - Familia Tale IV - 01 [1080p].mkv', 'own numeral')
  assert.equal(ownSpelling('[Grp] Lamp Saga - Familia Tale III - 01 [1080p].mkv', four), '[Grp] Lamp Saga - Familia Tale III - 01 [1080p].mkv', 'the prequel numeral')
}
// A title stating a season in season words (`Show Season 2`, the entry TVDB numbers on in its season 1) passes the season gate for a
// line stating it; a season read off a generated `Show 2nd Season 4` or a bare number does not.
{
  assert.ok(releaseMatchesTargetTitles('[Grp] Lamp Saga Season 2 - 11 [1080p].mp4', ['Lamp Saga Season 2'], { seasonHint: 1 }), 'season words')
  assert.ok(!releaseMatchesTargetTitles('[Grp] Lamp Saga Darkness 2 - 01 [1080p].mkv', ['lamp saga darkness 2nd Season 4'], { seasonHint: 4 }), 'two seasons')
}
// An extra crossed with another kind word than its own (`Show OVA Special Moves` for the special `Show: Special Moves`) names another
// work; the kind word its own titles carry names it (`Show OVA Would You Chat` for the special also titled `Show: OVA 2`).
{
  const special = { ...tv, anilistId: 710, format: 'SPECIAL', episodes: 1, nextEpisode: 1, year: 1997, title: 'Lamp Saga: Special Moves',
    rawSearchTitles: ['Lamp Saga: Special Moves', 'Lamp Saga Meiji: Special Moves'], titles: ['Lamp Saga: Special Moves', 'Lamp Saga Meiji: Special Moves'],
    relatedTitles: [{ id: 711, relationType: 'PARENT', format: 'TV', episodes: 94, year: 1996, titles: ['Lamp Saga Meiji', 'Lamp Saga'] }] }
  assert.notEqual(listing('[Grp] Lamp Saga OVA Special Moves - 01 [1080p]', special).verdict, 'verified', 'another kind word')
}
console.log('identity audit round 32 pass 3: single marks beside the native title, later season names, franchise subtitles, season words, own kind words')
// An extra's native title beside its name names it only where no related work its name leads to shares that native title (the OVA
// `超神伝説 うろつき童子` and its summary film, the shipped index's 2359, alike).
{
  const ova = { ...tv, anilistId: 720, format: 'OVA', episodes: 3, nextEpisode: 1, year: 1987, title: 'Lamp Densetsu Urotsukidouji',
    rawSearchTitles: ['Lamp Densetsu Urotsukidouji'], titles: ['Lamp Densetsu Urotsukidouji'], nativeTitles: ['超神伝説 うろつき童子'],
    relatedTitles: [{ id: 2359, relationType: 'SUMMARY', format: 'MOVIE', episodes: 1, year: 1989, titles: ['Lamp Densetsu Urotsukidouji Movie'] }] }
  assert.notEqual(listing('[Grp] Lamp Densetsu Urotsukidouji 超神伝説うろつき童子 - 01 [1080p].mkv', ova).verdict, 'verified', 'a shared native title')
}
console.log('identity audit round 32 pass 3: a shared native title')

// ---- review round 33, fix pass 1 (strict-title-v108 / strict-file-v115) --------------------------------------------------------------
// One listing reader (`readListing`): a joiner after a complete title of its own lists two works (`Lamp + Second`, the first season and
// the second), whatever title spells the two across it: files all of the first's name prove no key of the second, while beside the
// second's own files the first's are its own. Technical tags joined (`Dub[EN] & Sub[EN]`) list no work.
{
  const first = { ...tv, anilistId: 730, title: 'Lampyre', rawSearchTitles: ['Lampyre'], titles: ['Lampyre'], nextEpisode: 2,
    relatedTitles: [{ id: 731, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2012, titles: ['Lampyre Second'] }] }
  const second = { ...tv, anilistId: 731, title: 'Lampyre Second', rawSearchTitles: ['Lampyre Second'], titles: ['Lampyre Second'], nextEpisode: 2, seasonHint: 2,
    year: 2012, relatedTitles: [{ id: 730, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2011, titles: ['Lampyre'] }] }
  const root = '[Grp] Lampyre Collection [BD 1080p]'
  const ep = (name, n) => ({ path: `${root}/[Grp] Lampyre + Second [BD 1080p]/[Grp] ${name} - ${String(n).padStart(2, '0')} [BD 1080p].mkv`, length: 4e8 })
  const firstOnly = Array.from({ length: 12 }, (_, i) => ep('Lampyre', i + 1))
  assert.notEqual(manifestProof(root, second, { infoHash: hash, name: root, files: firstOnly }).verdict, 'verified', "the first's files at the second")
  const both = [...firstOnly, ...Array.from({ length: 12 }, (_, i) => ep('Lampyre Second', i + 1))]
  const proof = manifestProof(root, first, { infoHash: hash, name: root, files: both })
  assert.deepEqual([proof.verdict, proof.selectedFileIndexes], ['verified', [1]], "the first's own file beside the second's")
  const dub = '[Grp] Lantern Cast - Dub[EN,JP] & Sub[EN,ES]'
  const cast = { ...tv, anilistId: 732, title: 'Lantern Cast', rawSearchTitles: ['Lantern Cast'], titles: ['Lantern Cast'], episodes: 4, nextEpisode: 2 }
  const files = Array.from({ length: 4 }, (_, i) => ({ path: `${dub}/[Grp] Lantern Cast - 0${i + 1}.mkv`, length: 3e8 }))
  assert.equal(manifestProof(dub, cast, { infoHash: hash, name: dub, files }).verdict, 'verified', 'dub and sub tags')
}
// A short key's season (`lampfist s3`, AniDB's count) beside names declaring TVDB's season of the target is none of the target's; a
// title stating it (`Lamp Fist Season 3`) is.
{
  const fist = (titles) => ({ ...tv, anilistId: 733, nextEpisode: 1, seasonHint: 2, mappedSeason: 2, title: titles[0], rawSearchTitles: titles, titles,
    relatedTitles: [{ id: 734, relationType: 'PREQUEL', format: 'ONA', episodes: 12, year: 2019, titles: ['Lamp Fist Part 2'] }] })
  assert.ok(!catalogOwnSeason(fist(['Lamp Fist Season 2', 'lampfist s3']), 3, 1), 'a short key')
  assert.ok(catalogOwnSeason(fist(['Lamp Fist Season 2', 'Lamp Fist Season 3']), 3, 1), 'a title')
}
// A count closing an own title that states a part of its own (`Lamp Saga Part 3: Wick 2 - 02`) is no installment the catalog gives the
// target, unless it restates the target's own part (`Lamp Saga Part 2 2 - 02` for the second part).
{
  const titles = ['Lamp Saga Part 3: Wick Crusaders']
  const third = { ...tv, anilistId: 735, nextEpisode: 2, title: titles[0], rawSearchTitles: titles, titles }
  assert.notEqual(listing('[Grp] Lamp Saga Part 3 Wick Crusaders 2 - 02 [1080p].mkv', third).verdict, 'verified', 'an appended count')
  assert.equal(listing('[Grp] Lamp Saga Part 3 Wick Crusaders - 02 [1080p].mkv', third).verdict, 'verified', 'the own title')
}
console.log('identity audit round 33 pass 1: listed works after a complete title, technical tags joined, short-key seasons, appended counts')

// ---- review round 33, fix pass 2 (strict-title-v109 / strict-file-v116) --------------------------------------------------------------
// A catalog name closing its one serial prequel's title with a 2 (`LANTERN 2` after `LANTERN`) states its season for a pack stating no
// episode too, and the videos of a torrent listed without its folder sit in the folder its name is (`S02E01 - Title.mkv` in `Lantern
// [HQ]`): the second season's key 1 is the S02E01 file, the first season's S01E01 is not the second's.
{
  const prequel = { id: 741, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2004, titles: ['LANTERN'] }
  const second = { ...tv, seasonHint: undefined, anilistId: 740, title: 'LANTERN 2', rawSearchTitles: ['LANTERN 2'], titles: ['LANTERN 2'], episodes: 13, nextEpisode: 1,
    chainEpisodes: 13, absoluteEpisode: 14, year: 2004, relatedTitles: [prequel] }
  assert.ok(catalogOwnSeason(second, 2, null), 'a pack stating the season')
  assert.ok(!catalogOwnSeason(second, 3, null), 'another season')
  const name = 'Lantern [HQ][5.1][Dual-Audio]'
  const files = [1, 2].flatMap((season) => Array.from({ length: 13 }, (_, i) => ({ path: `S0${season}E${String(i + 1).padStart(2, '0')} - Title ${season}-${i + 1}.mkv`, length: 3e8 })))
  const proof = manifestProof(name, second, { infoHash: hash, name, files })
  assert.deepEqual([proof.verdict, proof.selectedFileIndexes], ['verified', [13]], 'the S02E01 file')
  const forced = verifyBenchmarkTorrentManifest({ title: name, infoHash: hash }, second, { infoHash: hash, name, files }, { selectedFileIndexes: [0], rejectedFileIndexes: [] })
  assert.notEqual(forced.verdict, 'verified', 'the S01E01 file')
}
// The premiere year of the one serial parent an extra is numbered on from (`Lamp Sister (2012) [BD]`, the 2012 series' disc pack holding
// the 2013 OVA as its `- 13`) names the parent's pack: the v2 benchmark files such packs as the parent's (gate neg:pk_rel), so the
// year stays a doubt for the extra (round 33 fix pass 3 withdrew pass 2's `countedParentYear`).
{
  const ova = { ...tv, seasonHint: undefined, anilistId: 743, format: 'OVA', episodes: 1, nextEpisode: 1, year: 2013, startAirDate: '2013-03-27T00:00:00.000Z',
    title: 'Lamp Sister: Ani, Koibito', rawSearchTitles: ['Lamp Sister: Ani, Koibito'], titles: ['Lamp Sister: Ani, Koibito'],
    relatedTitles: [{ id: 744, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2012, titles: ['Lamp Sister'], extras: [] }] }
  const year = (name) => listing(name, ova).uncertainties.includes('unproven_title_year')
  assert.ok(year('Lamp Sister (2012) [Doki][1920x1080 BD FLAC]'), "the parent's year on its pack")
  assert.ok(year('Lamp Sister (2014) [Doki][1920x1080 BD FLAC]'), 'another year')
  assert.ok(listing('Lamp Sister (2009) [Doki][1920x1080 BD FLAC]', ova).conflicts.includes('release_year_mismatch'), 'a year further off')
  assert.ok(year('Lamp Sister (2012) - 05 [Doki][1920x1080 BD FLAC]'), "the parent's year on its own episode")
}
console.log('identity audit round 33 pass 2: a counted catalog season on a pack, a torrent name as the folder, a counted parent year')
// ---- review round 33, fix pass 3 (strict-title-v110 / strict-file-v117) --------------------------------------------------------------
// A torrent's sole video filed under a short form of the name it verified by (`[Grp] Lantern - S02E04.mkv` in `[Grp] Lantern Road
// (The Lantern) - S02E04 [1080p]`) is that name's video; a file stating another number or another head is not.
{
  const second = { ...tv, anilistId: 751, rawSearchTitles: ['Lantern Road 2nd Season'], titles: ['Lantern Road 2nd Season'], seasonHint: 2, mappedSeason: 2,
    nextEpisode: 4, mappedEpisode: 4, relatedTitles: [{ id: 752, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2010, titles: ['Lantern Road'] }] }
  const name = '[Grp] Lantern Road 2nd Season (The Lantern) - S02E04 [1080p][HEVC x265 10bit][Multi-Subs]'
  const proof = (file) => manifestProof(name, second, { infoHash: hash, name: file, files: [{ path: file, length: 4e8 }] }).verdict
  assert.equal(proof('[Grp] Lantern - S02E04.mkv'), 'verified', 'the short form')
  assert.notEqual(proof('[Grp] Lantern - S02E05.mkv'), 'verified', 'another number')
  assert.notEqual(proof('[Grp] Beacon - S02E04.mkv'), 'verified', 'another head')
}
// An entry its own names call both Part 2 and Season 2 (`Lantern Part 2`, `Lantern Season 2`): `Lantern S2 - 11` names the part.
{
  const part = { ...tv, anilistId: 753, rawSearchTitles: ['Lantern 2', 'Lantern Part 2', 'Lantern Season 2'], titles: ['Lantern 2', 'Lantern Part 2', 'Lantern Season 2'],
    seasonHint: 1, mappedSeason: 1, nextEpisode: 11, episodes: 12, relatedTitles: [{ id: 754, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2010, titles: ['Lantern'] }] }
  assert.ok(!listing('[Grp] Lantern S2 - 11.mkv', part).uncertainties.includes('unproven_part_restart_episode'), 'the season its names call it')
  assert.ok(listing('[Grp] Lantern - 11.mkv', part).uncertainties.includes('unproven_part_restart_episode'), 'no part stated')
}
// A codec spelled with a digit (`HEVC2`, `AVC2`) is copy in a bracket of copy (`(1280x720 HEVC2 AAC)`); words beside it are a name's.
{
  const saga = { ...tv, anilistId: 755, nextEpisode: 4, episodes: 12 }
  assert.equal(listing('Example Saga (1280x720 HEVC2 AAC) - 04.mkv', saga).verdict, 'verified', 'a bracket of copy')
  assert.ok(listing('Example Saga (Other Tale HEVC2) - 04.mkv', saga).uncertainties.includes('unproven_title_qualifier'), 'words of a name beside it')
}
console.log('identity audit round 33 pass 3: a short-form file, a season its names call the part')

// ---- review round 36, fix pass 2 (strict-title-v120 / strict-file-v126) --------------------------------------------------------------
// A work TVDB numbers on as season 1 is the season its place in the chain of a name it answers to makes it (`Lantern Gate S02E13` of the
// one sequel `Lantern Gate` runs on into), unless a serial sequel follows it.
{
  const prequel = { id: 761, relationType: 'PREQUEL', format: 'TV', episodes: 24, year: 2020, titles: ['Lantern Gate'] }
  const act = { ...tv, anilistId: 760, title: 'Lantern Gate: Second Act', rawSearchTitles: ['Lantern Gate: Second Act'], titles: ['Lantern Gate: Second Act'],
    seasonHint: 1, mappedSeason: 1, nextEpisode: 13, episodes: 24, year: 2021, relatedTitles: [prequel],
    aliasOwners: [{ key: 'lanterngate|1|1', id: 761, episodes: 24, year: 2020, format: 'TV', spellings: ['0'], reach: 48, chain: [760] }] }
  assert.ok(catalogOwnSeason(act, 2, 13), 'its place in the chain')
  assert.ok(!catalogOwnSeason(act, 3, 13), 'another season')
  assert.ok(!catalogOwnSeason({ ...act, relatedTitles: [prequel, { id: 762, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2023, titles: ['Lantern Gate: Third Act'] }] }, 2, 13),
    'a serial sequel after it')
}
// A torrent's only video too small for a titled run of three or more episodes states no run (`- 05 - 12 | Sub` at 1.4 GB is episode 5).
{
  const bird = { ...tv, rawSearchTitles: ['Lantern Bird', 'Phoenix Lamp'], titles: ['Lantern Bird', 'Phoenix Lamp'], nextEpisode: 12, episodes: 13, duration: 24 }
  const run = (name, bytes) => manifestProof(name, bird, { infoHash: hash, name: `${name}.mkv`, files: [{ path: `${name}.mkv`, length: bytes }] }).verdict
  assert.notEqual(run('[Grp] Lantern Bird - 05 - 12 | Phoenix Lamp [1080p]', 1.4e9), 'verified', 'too small for eight episodes')
  assert.equal(run('[Grp] Lantern Bird - 05 - 12 | Phoenix Lamp [1080p]', 9e9), 'verified', 'room for the run')
  // A run closed by tags alone is a joined run, whatever its bytes.
  assert.equal(run('[Grp] Lantern Bird - 01 - 12 [720p]', 1.4e9), 'verified', 'a joined run')
}
// A file its own name proves nothing of, named by a head of its folder's own name (`Lantern Black/[Grp] Lantern - 02.mkv`), is the folder's.
{
  const black = { ...tv, anilistId: 763, rawSearchTitles: ['Lantern (Kuro)', 'Lantern Black'], titles: ['Lantern (Kuro)', 'Lantern Black'], nextEpisode: 2, episodes: 4 }
  const name = '[Grp] Lantern Black [BD 1080p]'
  const files = [1, 2, 3, 4].map((n) => ({ path: `${name}/[Grp] Lantern - 0${n} [BD 1080p].mkv`, length: 4e8 }))
  const proof = manifestProof(name, black, { infoHash: hash, name, files })
  assert.deepEqual([proof.verdict, proof.selectedFileIndexes], ['verified', [1]], 'the head of the folder name')
  const other = manifestProof('[Grp] Lantern White [BD 1080p]', black, { infoHash: hash, name: '[Grp] Lantern White [BD 1080p]',
    files: files.map((file) => ({ ...file, path: file.path.replace(name, '[Grp] Lantern White [BD 1080p]') })) })
  assert.notEqual(other.verdict, 'verified', 'a folder naming another work')
}
// Native words after the episode in brackets read as the name's: another installment's (`(例題物語2)`, `[例題物語 第2期]`) qualifies it;
// the own native title, or a bracket of packaging (`[合集]`), does not.
{
  const saga = { ...tv, nextEpisode: 5, nativeTitles: ['例題物語'] }
  const qualified = (title) => listing(title, saga).uncertainties.includes('unproven_title_qualifier')
  assert.ok(qualified('[Grp] Example Saga - 05 (例題物語2) [1080p].mkv'), 'a count closing the native title')
  assert.ok(qualified('[Grp] Example Saga - 05 [例題物語 第2期] [1080p].mkv'), 'a native season')
  assert.ok(!qualified('[Grp] Example Saga - 05 (例題物語) [1080p].mkv'), 'the own native title')
  assert.ok(!qualified('[Grp] Example Saga - 05 [合集] [1080p].mkv'), 'packaging')
}
console.log('identity audit round 36 pass 2: a chain place season, a sole video too small for a run, a file named by its folder, native qualifiers')
// ---- review round 36, fix pass 3 (strict-title-v122 / strict-file-v128) ----------------------------------------------------------
// A count closing the name with no dash before it is the name's: beside the one-episode film `Example Saga 2` it names the film, as
// a dashed count before a pack word (`- 2 - Batch`) names the sequel `Example Saga 2`; `- 02` stays the episode. `S05E05v2` states
// season 5.
{
  const filmed = { ...tv, nextEpisode: 2, relatedTitles: [{ id: 7, relationType: 'ALTERNATIVE', format: 'MOVIE', episodes: 1, titles: ['Example Saga 2'] }] }
  assert.ok(listing('[Grp] Example Saga 2 [BDRip 1080p].mkv', filmed).conflicts.includes('wrong_sibling:7'), 'the film by its name')
  assert.equal(listing('[Grp] Example Saga - 02 [BD].mkv', filmed).verdict, 'verified', 'the dashed episode')
  const sequeled = { ...tv, nextEpisode: 2, relatedTitles: [{ id: 8, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga 2'] }] }
  assert.ok(listing('Example Saga - 2 - Batch', sequeled).conflicts.includes('wrong_sibling:8'), 'the sequel before a pack word')
  assert.equal(listing('[Grp] Example Saga - 2 [720p]', sequeled).verdict, 'verified', 'a dashed count closing the line')
  assert.ok(listing('[Grp] Example Saga - S05E05v2 (WEB 1080p)', { ...tv, nextEpisode: 5 }).conflicts.includes('wrong_season'), 'a versioned SxxEyy')
}
console.log('identity audit round 36 pass 3: a count closing the name names a sibling titled so, a versioned SxxEyy states its season')
// ---- review round 37, fix pass 1 (strict-title-v124 / strict-file-v130) ----------------------------------------------------------
// TVDB's season 1 is a work's own as the first of its own chain (no serial prequel) or with TVDB's own number of the key, never
// because an alias owner's chain lacks it. A joined SxxEaaEbb names one file of two episodes; a Season Pack is a pack.
{
  const first = { ...tv, seasonHint: null, anilistId: 41, nextEpisode: 3, mappedSeason: 1, mappedEpisode: 3, aliasOwners: [{ id: 42, chain: [] }] }
  assert.equal(catalogOwnSeason(first, 1, 3), true, 'the first of its own chain')
  const part2 = { ...first, mappedEpisode: 15, relatedTitles: [{ id: 43, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Example Saga'] }] }
  assert.equal(catalogOwnSeason(part2, 1, 3), false, 'an owner chain lacking the target names no season')
  assert.equal(catalogOwnSeason(part2, 1, 15), true, "TVDB's own number of the key")
  assert.equal(catalogOwnSeason({ ...part2, aliasOwners: [{ id: 43, chain: [41] }] }, 2, 3), true, 'its place in the owner chain')
  assert.deepEqual(listing('Example Saga S01E03E04 1080p WEB-DL', first).statedEpisodes, [3, 4])
  assert.equal(listing('[Grp] Example Saga - 03 (Season Pack)', first).isPack, true)
}
console.log('identity audit round 37 pass 1: season 1 by the chain or TVDB, a joined SxxEaaEbb, a season pack')
// ---- review round 37, fix pass 2 (strict-title-v125 / strict-file-v131) ----------------------------------------------------------
// Native words after the episode: a wave-dash subtitle there is the episode's title unless a related work is titled on from an own
// title; a count is one set on the own native title as a word (not a resolution, a year, a bit depth or the stated episode), or one
// with no space; the target's own season count is no other's. A bracket spelling an own title's letters is its translation; an
// episode title after the number closes no name. A one-work torrent's sole video under a name spelling a word of its title is the work.
{
  const ova = { ...tv, format: 'OVA', episodes: 4, latestAired: 4, nextEpisode: 1, seasonHint: null, nativeTitles: ['例題物語'] }
  const qualified = (title, target = ova) => listing(title, target).uncertainties.includes('unproven_title_qualifier')
  assert.ok(!qualified('[Grp] Example Saga - 01 (例題物語 ～はじまりの夜～) - English Softsubs'), 'an episode subtitle')
  assert.ok(!qualified('[Grp] Example Saga - 01 (例題物語 1～はじまり～) - English Softsubs'), 'the stated episode')
  const titledOn = { ...ova, relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'OVA', episodes: 2, titles: ['Example Saga: Eien no Yoru'] }] }
  assert.ok(qualified('[Grp] Example Saga - 01 (例題物語 ～永遠の夜～) [1080p]', titledOn), "a related work titled on from the own title")
  assert.ok(qualified('[Grp] Example Saga - 01 (例題物語 渋谷事変) [1080p]'), 'native words past the own title')
  assert.ok(qualified('[Grp] Example Saga - 01 (例題物語 0) [1080p]'), 'a count other than the episode')
  assert.ok(qualified('[Grp] Example Saga - 01 (例題物語 2期) [1080p]'), 'a season count')
  assert.ok(qualified('[Grp] Example Saga - 01 (例題物語2THE MOVIE) [1080p]'), 'a count set on it')
  assert.ok(!qualified('[Grp] Example Saga | 例題物語 480p BDRip (VF) - 1.mkv'), 'a resolution')
  assert.ok(!qualified('[Grp] Example Saga / 例題物語 10-bit 1080p BDRip'), 'a bit depth')
  assert.ok(!qualified('[Grp] Example Saga - 例題物語 (2021) - 01 [1080p]'), 'a year')
  const s4 = { ...tv, seasonHint: 4, nativeTitles: ['例題物語4', '例題物語 第四季'], titles: ['Example Saga 4'], rawSearchTitles: ['Example Saga 4'] }
  assert.ok(!qualified('[Grp] Example Saga 4 - 03 [1080p] (例題物語 第4季)', s4), 'its own season count')
  assert.ok(qualified('[Grp] Example Saga 4 - 03 [1080p] (例題物語 第5季)', s4), "another season's count")
  const english = { ...tv, titles: ['Example Saga', 'Days with My Stepsister'], rawSearchTitles: ['Example Saga'] }
  assert.ok(!qualified('[Grp] Example Saga (Days with my Step Sister) - S01E03 [1080p]', english), 'an own title split otherwise')
  assert.ok(qualified('[Grp] Example Saga (Nights with my Step Brother) - S01E03 [1080p]', english), 'other words')
  assert.ok(!qualified('[Grp] Example Saga 03 - Shoot for the Finals!! (1080p).mkv'), 'an episode title closing in marks')
  assert.ok(qualified('[Grp] Example Saga!! - 03 (1080p).mkv'), 'marks closing the name')
  const film = { ...tv, format: 'MOVIE', episodes: 1, latestAired: 1, nextEpisode: 1, seasonHint: null, year: 2012, titles: ['Lantern Tokyo Fish Attack'], rawSearchTitles: ['Lantern Tokyo Fish Attack'] }
  const filmFiles = (paths) => verifyBenchmarkTorrentManifest({ title: 'Lantern.Tokyo.Fish.Attack.2012.1080p.BD.x264-PFa', infoHash: hash }, film,
    { infoHash: hash, name: 'Lantern Tokyo Fish', files: paths.map((path) => ({ path, length: path.endsWith('.mkv') ? 3000000000 : 1000 })) }, { selectedFileIndexes: [0] })
  assert.equal(filmFiles(['Lantern Tokyo Fish/pfa-lantern.tfa.1080p.mkv', 'Lantern Tokyo Fish/pfa-lantern.tfa.1080p.nfo']).verdict, 'verified', 'the sole video')
  assert.notEqual(filmFiles(['Lantern Tokyo Fish/pfa-other.1080p.mkv', 'Lantern Tokyo Fish/pfa.nfo']).verdict, 'verified', 'a name spelling no word of its title')
  assert.notEqual(filmFiles(['Lantern Tokyo Fish/Lantern Trailer.mkv', 'Lantern Tokyo Fish/pfa.nfo']).verdict, 'verified', "an extra's mark")
}
// A recap's word (`Soushuuhen`) is a film's kind, never a series episode's.
{
  const recap = { ...tv, format: 'MOVIE', episodes: 1, latestAired: 1, nextEpisode: 1, seasonHint: null, titles: ['Example Saga!! Sainou to Sense'], rawSearchTitles: ['Example Saga!! Sainou to Sense'] }
  assert.equal(listing('[Grp] Gekijouban Soushuuhen Example Saga!! - Sainou to Sense [1080p].mkv', recap).verdict, 'verified')
  assert.notEqual(listing('[Grp] Example Saga Soushuuhen - 03 [1080p].mkv', tv).verdict, 'verified')
}
console.log('identity audit round 37 pass 2: native episode titles and counts, an own title respelled, an episode title, a sole film video, a recap')

// ---- review round 37, fix pass 3 (strict-title-v126 / strict-file-v132) ----------------------------------------------------------
// A bracketed year an own title is spelled across (`Show (2019) - The Final Season - 04` of `Show The Final Season`) dates the head;
// beside the first season the same line names the later work its chain runs on to. A subtitle a separator sets after a year is a
// qualifier. A package counting another installment (`Show 2 [BD]/`) numbers its files naming no work in that installment.
{
  const final = { ...tv, anilistId: 690, year: 2021, nextEpisode: 4, episodes: 13, latestAired: 13, titles: ['Example Basket: The Final', 'Example Basket The Final Season'],
    rawSearchTitles: ['Example Basket: The Final', 'Example Basket The Final Season'] }
  assert.equal(listing('[Grp] Example Basket (2019) - The Final Season - 04 [1080p].mkv', final).verdict, 'verified', 'the head dated across the own title')
  assert.notEqual(listing('[Grp] Example Basket (2019) - Another Season - 04 [1080p].mkv', final).verdict, 'verified', 'no own title across it')
  const first = { ...tv, anilistId: 691, year: 2019, episodes: 25, latestAired: 25, nextEpisode: 4, titles: ['Example Basket (2019)', 'Example Basket'],
    rawSearchTitles: ['Example Basket (2019)', 'Example Basket'], sequelChain: [{ id: 690, titles: ['Example Basket: The Final', 'Example Basket The Final Season'] }] }
  assert.ok(listing('[Grp] Example Basket (2019) - The Final Season - 04 [1080p].mkv', first).conflicts.includes('wrong_sibling:690'), 'the later work')
  assert.equal(listing('[Grp] Example Basket (2019) - 04 [1080p].mkv', first).verdict, 'verified', 'its own line')
  assert.notEqual(listing('[Grp] Example Basket (2019) - Holiday Arc - 04 [1080p].mkv', first).verdict, 'verified', 'a subtitle after the year')
  assert.equal(listing('[Grp] Example Basket (2019) - Dual Audio - 04 [1080p].mkv', first).verdict, 'verified', 'copy after the year')
  const counted = (root) => manifestProof(root, { ...tv, nextEpisode: 2 }, { infoHash: hash, name: root, files: [1, 2, 3].map((n) => ({ path: `${root}/Episode ${n}.mkv`, length: 4e8 })) }).verdict
  assert.notEqual(counted('[Grp] Example Saga 2 [BD 1080p]'), 'verified', 'another installment counted')
  assert.equal(counted('[Grp] Example Saga [BD 1080p]'), 'verified', 'the own name')
}
console.log('identity audit round 37 pass 3: a year across an own title, a subtitle after a year, a counted package')

// ---- review round 37 finish (strict-title-v127 / strict-file-v133) ----------------------------------------------------------------
// A subtitle a separator sets after a translation or copy bracket is a qualifier (`Show (English Title) - Arc - 04`), its arc word aside
// when an own title holds the arc; a title running on from an own name is spelled across such a bracket (the sibling it names). A decimal
// season (`[Season 1,75]`) states no integer season: the subtitle after it is a bare name's, and copy after the subtitle is no name.
{
  const titles = ['Example Saga', 'Example Legend Story']
  const saga = { ...tv, nextEpisode: 4, episodes: 26, latestAired: 26, titles, rawSearchTitles: titles, sequelChain: [{ id: 693, titles: ['Example Saga: Holiday-hen'] }] }
  assert.equal(listing('[Grp] Example Saga (Example Legend Story) - 04 [1080p].mkv', saga).verdict, 'verified', 'the translation alone')
  assert.notEqual(listing('[Grp] Example Saga (Example Legend Story) - Train Arc - 04 [1080p].mkv', saga).verdict, 'verified', 'a subtitle after the translation')
  assert.notEqual(listing('[Grp] Example Saga (BD) - Train Arc - 04 [1080p].mkv', saga).verdict, 'verified', 'a subtitle after copy')
  assert.ok(listing('[Grp] Example Saga (Example Legend Story) - Holiday-hen - 04 [1080p].mkv', saga).conflicts.includes('wrong_sibling:693'), 'the sibling across it')
  assert.equal(listing('[Grp] Example Saga (Example Legend Story) - Dual Audio - 04 [1080p].mkv', saga).verdict, 'verified', 'copy after the translation')
  const arc = { ...saga, titles: [...titles, 'Example Saga: Goddesses'], rawSearchTitles: [...titles, 'Example Saga: Goddesses'] }
  assert.equal(listing('[Grp] Example Saga (Example Legend Story) - Goddesses Arc - 04 [1080p].mkv', arc).verdict, 'verified', 'an own arc')
  assert.equal(seasonTokenFromReleaseTitle('Example Saga [Season 1,75] - Other Tale'), null)
  assert.equal(seasonTokenFromReleaseTitle('Example Saga [Season 1] - Other Tale'), 1)
  const second = { ...saga, nextEpisode: 2 }
  assert.notEqual(listing('[Grp] Example Saga [Season 1,75] - Other Tale (BD, 720p) - 02.mkv', second).verdict, 'verified', 'a decimal season and its subtitle')
  const pack = (root) => manifestProof(root, second, { infoHash: hash, name: root, files: ['01 - First Night', '02 - Second Night', '03 - Third Night'].map((n) => ({ path: `${root}/${n}.mkv`, length: 4e8 })) }).verdict
  assert.notEqual(pack('[Grp] Example Saga [Season 1,75] - Other Tale (BD, 720p)'), 'verified', 'a decimal season package')
  assert.notEqual(listing('[Grp] Example Saga [Season 1] - Other Tale (BD, 720p) - 02.mkv', second).verdict, 'verified', 'a subtitle after the own season')
  assert.equal(listing('[Grp] Example Saga [Season 1] - Part 1 (BD, 720p) - 02.mkv', second).verdict, 'verified', 'a part label after the own season')
  // Copy closing a volume's name is no subtitle (`Show (English Title) Vol.2 (BD)/Show - 04.mkv`), nor is a volume after another
  // bracket (`Show (Arc Name) - Vol.2 [BD]`); a title running on across a bracket does so word for word (`Show (English Dub) - S01E04`
  // spells no sibling `Show S`).
  const volume = (root) => manifestProof(root, saga, { infoHash: hash, name: root, files: [3, 4].map((n) => ({ path: `${root}/[Grp] Example Saga - 0${n} (BD 1080p).mkv`, length: 4e8 })) }).verdict
  assert.equal(volume('[Grp] Example Saga (Example Legend Story) Vol.2 (BD 1080p)'), 'verified', 'a volume after the translation')
  assert.equal(volume('[Grp] Example Saga (Harbor Town) - Vol.2 [BD][1080p]'), 'verified', 'a volume after another bracket')
  const lettered = { ...saga, relatedTitles: [{ id: 694, relationType: 'SEQUEL', format: 'TV', titles: ['Example Saga S'] }] }
  assert.ok(!listing('[Grp] Example Saga (English Dub) - S01E04 [1080p].mkv', lettered).conflicts.some((c) => c.startsWith('wrong_sibling')), 'no sibling across the copy')
}
console.log('identity audit round 37 finish: a subtitle after a translation or copy, a title across it, a decimal season')

// ---- review round 38, fix pass 1 (strict-title-v128 / strict-file-v134) ----------------------------------------------------------
// A subtitle a separator sets after ANY run of brackets each only qualifying the own name (a year, a decimal season, release copy, an
// own title's translation, own words or an own title's initials) or stating a season is a qualifier, a season's part or cour label
// aside; a title running on from an own name is spelled across such a run, word for word and letter for letter.
{
  const titles = ['Example Saga', 'Example Legend Story']
  const saga = { ...tv, nextEpisode: 4, episodes: 26, latestAired: 26, titles, rawSearchTitles: titles, sequelChain: [{ id: 693, titles: ['Example Saga: Holiday-hen'] }] }
  for (const line of ['(2019) (Example Legend Story) - Train Arc', '(Example Legend Story) (Dub) - Train Arc', '(Example Legend Story) [Dual Audio] - Harbor District Arc',
    '(ELS) - Train Arc', '(Season 1) - Train Arc', '(TV) - Harbor District Arc', '(Saga) - Train Arc', '(Example Legend Story) (TV) - Harbor District Arc',
    '(Example Legend Story) [BD] [1080p] - Smith Village Arc', '(Example Legend Story) (Dub) - The Final Season', '(Season 1) - The Final Season',
    '(Example Legend Story) (Dub) - Heroes Rising', '(Season 1) - Vigilantes', '(Saga) - Ultra Romantic']) {
    assert.notEqual(listing(`[Grp] Example Saga ${line} - 04 [1080p].mkv`, saga).verdict, 'verified', `a subtitle after ${line}`)
  }
  for (const line of ['(Example Legend Story) (Dub)', '(Example Legend Story) [BD] [1080p]', '(Season 1) - Part 1', '(Season 1) - Legend Story', '(ELS) (Dub) - Dual Audio']) {
    assert.equal(listing(`[Grp] Example Saga ${line} - 04 [1080p].mkv`, saga).verdict, 'verified', `no subtitle after ${line}`)
  }
  assert.ok(listing('[Grp] Example Saga (Example Legend Story) (Dub) - Holiday-hen - 04 [1080p].mkv', saga).conflicts.includes('wrong_sibling:693'), 'the sibling across a run')
  // `Example Mahou Club` spells `Example: Maho Club` word for word (long vowels single), not letter for letter: no sibling.
  const club = { ...tv, nextEpisode: 3, episodes: 13, latestAired: 13, titles: ['Example Mahou Club 2', 'Example 2'], rawSearchTitles: ['Example Mahou Club 2', 'Example 2'],
    relatedTitles: [{ id: 695, relationType: 'PREQUEL', format: 'TV', titles: ['Example Mahou Club', 'Example: Maho Club'] }] }
  assert.ok(!listing('[Grp] Example Mahou Club (Dual Audio) 2 - 03 [1080p].mkv', club).conflicts.some((c) => c.startsWith('wrong_sibling')), 'no sibling by a long vowel')
}
console.log('identity audit round 38 pass 1: a subtitle after a bracket run, a title across it letter for letter')

// ---- review round 38, fix pass 2 (strict-title-v129 / strict-file-v135) ----------------------------------------------------------
// A line no own name opens whose bracket holds a name a subtitle after it closes into an own title (`Blue Exorcist (Ao no Exorcist) -
// Shimane Illuminati Hen - 01`) is read as that name; the prequel the bracket names stays refused by its sibling. Release notes and
// a frame rate after a dashed number (`- 01 x265 10bit 1080p 143.8561fps.mkv`) leave it the episode.
{
  const arc = { ...tv, anilistId: 2, nextEpisode: 4, episodes: 12, latestAired: 12, titles: ['Example Saga: Harbor-hen', 'Example Legend: Harbor Saga'],
    rawSearchTitles: ['Example Saga: Harbor-hen', 'Example Legend: Harbor Saga'], relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 25, titles: ['Example Saga', 'Example Legend'] }] }
  const first = { ...tv, nextEpisode: 4, episodes: 25, latestAired: 25, titles: ['Example Saga', 'Example Legend'], rawSearchTitles: ['Example Saga', 'Example Legend'],
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga: Harbor-hen', 'Example Legend: Harbor Saga'] }] }
  const line = '[Grp] Example Legend (Example Saga) - Harbor Hen - 04 x265 10bit 1080p 143.8561fps.mkv'
  assert.equal(listing(line, arc).verdict, 'verified', 'the bracket name closed by the subtitle')
  assert.notEqual(listing(line, first).verdict, 'verified', 'the prequel the bracket names')
  assert.equal(statedEpisode('[Grp] Example Saga - 03 x265 10bit 1080p 143.8561fps.mkv', tv), 3)
  assert.deepEqual(episodesFromFileName('[Grp] Example Saga - 03 x265 10bit 1080p 143.8561fps.mkv'), [3])
  // A bracket glued to the name ends it (`example_shell[1856x1004.h10p]`).
  assert.equal(releaseTitlePrefix('example_shell[1856x1004.h10p.flac][grp].mkv'), 'example shell')
}
// A compact range a sole video states (`- 176-178 Remastered`) is its span, whatever its size; `Show - 03 - 12 - Batch` closes no
// count `2` onto the name.
{
  const long = { ...tv, nextEpisode: 178, episodes: 1000, latestAired: 1000 }
  assert.ok(verifyBenchmarkCandidate({ title: 'Example Saga - 176-178 Remastered [Grp][720p].mkv' }, long, { soleVideoBytes: 511835147 }).evidence.includes('span_covers_target'))
  const wan = { ...tv, nextEpisode: 10, relatedTitles: [{ id: 3, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga 2'] }] }
  assert.ok(!listing('[Grp] Example Saga - 03 - 12 - Batch [720p][MP4][AAC]', wan).conflicts.some((c) => c.startsWith('wrong_sibling')), 'a run closing in 12')
  assert.ok(listing('[Grp] Example Saga - 2 - Batch [720p]', wan).conflicts.includes('wrong_sibling:3'), 'a count before a pack word')
}
// A line naming the target by two of its names is owned only by a work answering to both: a film of the first name alone is no owner.
{
  const two = { ...tv, nextEpisode: 1, episodes: 52, latestAired: 52, year: 1965, titles: ['Example Saga', 'Example Legend'], rawSearchTitles: ['Example Saga', 'Example Legend'],
    aliasOwners: [{ key: 'examplesaga|1|1', id: 9, episodes: 1, year: 1966, format: 'MOVIE', spellings: ['0'] }] }
  assert.ok(listing('[Grp] Example Saga (Dub)', { ...two, isPack: true }).uncertainties.includes('unproven_alias_ownership'), 'one name')
  assert.ok(!listing('[Grp] Example Saga - Example Legend (Dub)', two).uncertainties.includes('unproven_alias_ownership'), 'both names')
}
// A stated first season on a synonym of an entry whose sequel is a catalog name's second season (`Example Saga 2`) is the entry's.
{
  const syn = { ...tv, seasonHint: undefined, nextEpisode: 1, episodes: 40, latestAired: 40, title: 'Example Saga', titles: ['Example Saga', 'Example Legend'],
    rawSearchTitles: ['Example Saga', 'Example Legend'], relatedTitles: [{ id: 4, relationType: 'SEQUEL', format: 'ONA', episodes: 40, titles: ['Example Saga 2'] }] }
  const line = 'Example Legend Season 1 Ep1 - Ep40 Eng Sub 1080p'
  assert.ok(!listing(line, { ...syn, isPack: true }).uncertainties.includes('unproven_season_for_unsuffixed_target'), 'its catalog name numbers the sequel 2')
  assert.ok(listing(line, { ...syn, relatedTitles: [] }).uncertainties.includes('unproven_season_for_unsuffixed_target'), 'no sequel')
}
console.log('identity audit round 38 pass 2: a bracket name closed by a subtitle, notes and frame rates after the number, glued brackets, compact ranges, two names')
// ---- review round 38, fix pass 3 (strict-title-v130 / strict-file-v136) ----------------------------------------------------------
// A second part's prequel named with its part as a season (`Example Saga 2nd Season - 05` for `Example Saga Part 2`) names the part
// while no serial sequel had premiered; once the sequel stating that season is out, it names the sequel.
{
  const part = { ...tv, anilistId: 20, nextEpisode: 5, episodes: 12, latestAired: 12, seasonHint: 1, title: 'Example Saga Part 2', titles: ['Example Saga Part 2'],
    rawSearchTitles: ['Example Saga Part 2'], relatedTitles: [{ id: 21, relationType: 'PREQUEL', format: 'TV', episodes: 11, year: 2021, titles: ['Example Saga'] },
      { id: 22, relationType: 'SEQUEL', format: 'TV', episodes: 12, year: 2023, premiered: 20230702, titles: ['Example Saga Season 2'] }] }
  const line = '[Grp] Example Saga 2nd Season - 05 [1080p].mkv'
  assert.equal(verifyBenchmarkCandidate({ title: line, pubDate: '2021-11-03T00:00:00Z' }, part).verdict, 'verified', 'out before the sequel')
  assert.notEqual(verifyBenchmarkCandidate({ title: line, pubDate: '2023-08-03T00:00:00Z' }, part).verdict, 'verified', 'out with the sequel')
}
// A title of plain words opens before its last one too (`Example Long Saga Words` of `Example Long Saga Words Seikatsu`); a title
// its own punctuation cuts only before two more.
assert.ok(titleOpeningCuts('Example Long Saga Words Seikatsu').includes('Example Long Saga Words'))
assert.ok(!titleOpeningCuts('Example Long Saga Words: Seikatsu').includes('Example Long Saga Words'))
// Nor before a work kind's word (`… OVA`: the parent's name) or in a title with a bracket (`Example Long Saga [Words]`).
assert.ok(!titleOpeningCuts('Example Long Saga Words OVA').includes('Example Long Saga Words'))
assert.ok(!titleOpeningCuts('Example Long Saga [Words]').includes('Example Long Saga'))
assert.ok(!titleOpeningCuts('Example Long Saga 1st Season').includes('Example Long Saga 1st'))
console.log('identity audit round 38 pass 3: a part named as its prequel\'s season, a title opening before its last word')

// ---- review round 38, finish (strict-title-v131 / strict-file-v137) --------------------------------------------------------------
// A line is read as the name its bracket holds only when the head it drops states no installment (a season, a part, a closing count
// or roman numeral, closing marks: `Danmachi IV (Danmachi) - 04`, `3-gatsu no Lion 2 (March comes in like a lion) - 04`), is no
// related work's title or a prequel's or parent's too (`Symphogear G (Symphogear) - 05`) and names no sibling (`Kyoto Fujouou-hen (Blue
// Exorcist) - 05`); the line as written keeps its conflicts and doubts. The bracket name a franchise head opens stays read.
{
  const titles = ['Example Saga', 'Example Legend']
  const first = { ...tv, nextEpisode: 4, episodes: 25, latestAired: 25, titles, rawSearchTitles: titles,
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga: Harbor-hen', 'Example Legend: Harbor Saga', 'Example Saga G'] }] }
  for (const head of ['Example Saga IV', 'Example Saga II', 'Example Saga 2', 'Example Saga 2nd Season', 'Example Saga Part 2', 'Example Saga S2', 'Example Saga!!',
    'Example Saga: Harbor-hen', 'Example Legend: Harbor Saga', 'Example Saga G', 'Example Saga Harbor-hen']) {
    assert.notEqual(listing(`[Grp] ${head} (Example Legend) - 04 [1080p].mkv`, first).verdict, 'verified', `a later installment's head: ${head}`)
  }
  assert.notEqual(listing('3-gatsu Example 2 (Example Legend) - 04 vostfr (1920x1080 x264 8bit AAC)', first).verdict, 'verified', 'a count closing the head')
  assert.ok(listing('[Grp] Example Saga G (Example Legend) - 04 [1080p].mkv', first).conflicts.includes('wrong_sibling:2'), 'the sequel the head names')
  const arc = { ...tv, anilistId: 2, nextEpisode: 4, episodes: 12, latestAired: 12, titles: ['Example Saga: Harbor-hen', 'Example Legend: Harbor Saga'],
    rawSearchTitles: ['Example Saga: Harbor-hen', 'Example Legend: Harbor Saga'], relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 25, titles }] }
  assert.equal(listing('[Grp] Example Legends (Example Saga) - Harbor Hen - 04 [1080p].mkv', arc).verdict, 'verified', 'a franchise head spelled loosely')
  assert.notEqual(listing('[Grp] Example Legend 2 (Example Saga) - Harbor Hen - 04 [1080p].mkv', arc).verdict, 'verified', 'a head stating a count')
  // A head only a sequel is titled is that sequel's name (`Yeonae Haru Jeon (A Day Before Us ZERO)`); one a prequel shares is the
  // franchise's (`Kimetsu no Yaiba (Demon Slayer) - Entertainment District Arc`).
  const sequel = { id: 3, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Legend: Village-hen', 'Example Legend'] }
  const line = '[Grp] Example Legend (Example Saga) - Harbor Hen - 04 [1080p].mkv'
  assert.notEqual(listing(line, { ...arc, relatedTitles: [{ ...arc.relatedTitles[0], titles: ['Example Saga'] }, sequel] }).verdict, 'verified', 'a head a sequel alone is titled')
  assert.equal(listing(line, { ...arc, relatedTitles: [...arc.relatedTitles, sequel] }).verdict, 'verified', 'a head the prequel is titled too')
}
console.log('identity audit round 38 finish: the bracket name read only past a head stating no installment')

// ---- review round 39, fix pass 1 (strict-title-v132 / strict-file-v138) ----------------------------------------------------------
// The bracket name is read only when the head leaves no word past an own title or a prequel's or parent's title it spells, but a plural
// `s` or a word an own title spells opening alike: any installment word refuses, before or after the name. A head spelling no such
// title (another romanization) still states no installment. A related title closed by marks no own title carries (`Show°` beside the
// target's `Show'`) names its work wherever the line closes those letters so.
{
  const titles = ['Example Saga', 'Example Legend']
  const first = { ...tv, nextEpisode: 4, episodes: 25, latestAired: 25, titles, rawSearchTitles: titles,
    relatedTitles: [{ id: 2, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Example Saga: Harbor-hen'] }] }
  for (const head of ['Example Saga Zoku', 'Example Saga Season Two', 'Shin Example Saga', 'Example Saga Kan', 'Example Saga Final', 'Example Saga 2nd Stage',
    'Example Saga Dai 2 Ki', 'Example Saga Ni no Shou', 'Example Saga Third', 'Example Saga Next Generation', 'Zoku Example Saga']) {
    assert.notEqual(listing(`[Grp] ${head} (Example Legend) - 04 [1080p].mkv`, first).verdict, 'verified', `an installment word: ${head}`)
  }
  assert.equal(listing('[Grp] Exampel Sagga (Example Legend) - 04 [1080p].mkv', first).verdict, 'verified', 'a head spelled another way')
  // The prequel's name a head shares (`Kimetsu no Yaiba (Demon Slayer) - Entertainment District Arc`) stays read; a word past it does not.
  const arc = { ...tv, anilistId: 2, nextEpisode: 4, episodes: 12, latestAired: 12, titles: ['Example Saga: Harbor-hen', 'Example Legend: Harbor District Arc'],
    rawSearchTitles: ['Example Saga: Harbor-hen', 'Example Legend: Harbor District Arc'], relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 25, titles }] }
  assert.equal(listing('[Grp] Example Saga (Example Legend) - Harbor District Arc - 04 [1080p].mkv', arc).verdict, 'verified', 'the prequel head')
  assert.equal(listing('[Grp] Example Saga Harbour (Example Legend) - Harbor District Arc - 04 [1080p].mkv', arc).verdict, 'verified', 'an own word past it')
  for (const head of ['Example Saga Zoku', 'Example Saga Next Generation', 'Shin Example Saga']) {
    assert.notEqual(listing(`[Grp] ${head} (Example Legend) - Harbor District Arc - 04 [1080p].mkv`, arc).verdict, 'verified', `past the prequel: ${head}`)
  }
  const dash = { ...tv, nextEpisode: 4, episodes: 25, latestAired: 25, titles: ["Example Saga'"], rawSearchTitles: ["Example Saga'"],
    sequelChain: [{ id: 9, titles: ['Example Saga°'] }] }
  assert.ok(listing('[Grp] Example Saga° - Harbor Arc - 01 [480p].mkv', dash).conflicts.includes('wrong_sibling:9'), 'a sibling closed by its marks')
  assert.ok(!listing('[Grp] Example Saga° - Harbor Arc - 01 [480p].mkv', { ...dash, titles: ['Example Saga°'], rawSearchTitles: ['Example Saga°'] })
    .conflicts.some((c) => c.startsWith('wrong_sibling')), 'the marks the target carries')
  const side = { ...tv, format: 'OVA', nextEpisode: 1, episodes: 2, latestAired: 2, titles: ['Example Sagaº: Harbor Arc'], rawSearchTitles: ['Example Sagaº: Harbor Arc'],
    relatedTitles: [{ id: 9, relationType: 'PARENT', format: 'TV', episodes: 49, titles: ['Example Saga°'] }] }
  assert.ok(!listing('[Grp] Example Saga° Harbor Arc - 01 [480p].mkv', side).conflicts.some((c) => c.startsWith('wrong_sibling')), 'the parent\'s marks')
}
console.log('identity audit round 39 pass 1: no word past the head\'s own or prequel name, a sibling closed by its marks')

// ---- review round 39, fix pass 2 (strict-title-v133 / strict-file-v139) ----------------------------------------------------------
// The subtitle a head spells by its initials (`Da Capo III` of `D.C.III: Da Capo III`) names the work, unless a related work's title
// runs on past it (`Giant Robo THE ANIMATION: ...` beside `GR: Giant Robo`). A one-episode related work (a pilot) is none a line
// stating a run of episodes names (`- 001-100 + Pilot`); a single episode stays its. An own full title only later installments run on
// past by one word or a season of their own is no shared opening (sharedNames.json, scripts/build-shared-names.mjs).
{
  assert.equal(spelledOutTitle('D.C.III: Da Capo III'), 'Da Capo III')
  assert.equal(spelledOutTitle('RDG: Red Data Girl'), 'Red Data Girl')
  assert.equal(spelledOutTitle('K: Return of Kings'), null)
  assert.equal(spelledOutTitle('Example Saga: Harbor-hen'), null)
  const acr = { ...tv, nextEpisode: 4, episodes: 13, latestAired: 13, titles: ['E.S.III: Example Saga III'], rawSearchTitles: ['E.S.III: Example Saga III'], relatedTitles: [] }
  assert.equal(listing('[Grp] Example Saga III - 04 [720p].mkv', acr).verdict, 'verified', 'the subtitle the head spells')
  assert.notEqual(listing('[Grp] Example Saga III - 04 [720p].mkv', { ...acr, relatedTitles: [{ id: 5, relationType: 'ALTERNATIVE', format: 'OVA', episodes: 7,
    titles: ['Example Saga III THE ANIMATION: Harbor Day'] }] }).verdict, 'verified', 'a related title running on past it')
  const star = { ...tv, nextEpisode: 1, episodes: 100, latestAired: 100, titles: ['Example Star'], rawSearchTitles: ['Example Star'],
    relatedTitles: [{ id: 7, relationType: 'ALTERNATIVE', format: 'SPECIAL', episodes: 1, titles: ['Example Star Pilot', 'Exampuru Star'] }] }
  assert.ok(!listing('[Grp] Exampuru Star (Example Star) - 001-100 + Pilot', star).conflicts.includes('wrong_sibling:7'), 'a run is no one-episode work')
  assert.ok(listing('[Grp] Exampuru Star - 01 [480p].mkv', star).conflicts.includes('wrong_sibling:7'), 'one episode stays the pilot\'s')
  assert.equal(sharedOpening('Kuma Kuma Kuma Bear'), false, 'a full title only its sequel runs on past')
  assert.equal(sharedOpening('Super Robot Wars OG'), true, 'an opening other works share')
}
console.log('identity audit round 39 pass 2: a head spelled out, a run is no pilot, an own title no sequel shares')
