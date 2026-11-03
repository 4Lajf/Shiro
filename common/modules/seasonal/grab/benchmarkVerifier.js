/**
 * Conservative, evidence-only verifier for seasonal-search benchmarks.
 *
 * This deliberately does not call `resolveReleaseToTarget`: the benchmark needs an
 * independent check on rows that the resolver already accepted. Its vocabulary is smaller
 * than production's on purpose. A row without enough literal evidence is `ambiguous`, never
 * promoted to a confirmed match merely because it looks plausible.
 */
import {
  extraSeriesEpisode,
  foldAlnum,
  namedInstallments,
  partSplitNumber,
  punctuationSeasonMismatch,
  releaseEpisodeSpan,
  releaseSeasonSpan,
  releaseStatedPartAnyForm,
  seasonTokenFromReleaseTitle,
  seasonWordsOnlyInOwnName,
  spelledOutTitle,
  stripReleaseNoise,
  stripSeasonWords
} from './titleNormalize.js'
import { AIRDATE_MARGIN_MS, STREAM_LEAD_MAX_MS, allowedSearchEpisodes, countsOn, isMultiEpisode, serialFormat, chainReadsOtherKey, prequelContinuousPackMapping, prologueFirstKey, prologueOutsideCount, formatOf, relatedOf, serialPrequel, titlesOf, serialSequel, namesOnlyAKind } from './episodeMapping.js'
import { canonicalTitle, claimKeys, ownTitleList, seasonPartPriorEpisodes, ownTitleWithOwnSubtitle, closingSymbol, competingOwners, countedKeyNumber, discSourced, sharedNameIndex, explicitTitleYears, latinProjection, mainTitle, nameSeasonOneCountsOn, titleOpenings, titleOpeningCuts, ownTitleSeasonOne, nativeKey, ownershipKey, ownershipReadings, workNativeKey, premieredAfter, premiereStamp, premiereWindow, runEnd, publishedWhileAiring, releaseTitlePrefix, sameYearOpening, statesOwnSeason, weeklyAiringDoubt, workOwnershipKeys, yearNamesOwnLine, leafName, spacedLeaf } from './aliasOwnership.js'
import { isVideoFilePath as isPlayableFilePath } from '../../anime/videoFiles.js'
import { broadcastOrderEpisode, episodesFromFileName, isJunkExtraTitle } from '../../anime/episodeFromName.js'
import { maskLiteralTargetTitles } from '../../anime/titleOwnedTokens.js'
import { hashProvenFileIndex } from './releaseIndexProof.js'
import { dangerousTorrentFileIndexes, findDangerousTorrentFiles } from '../../torrentSafety.js'
import { catalogReferenceTarget, readCatalogReference, readPrequelBaseMapping, ANIMETOSHO_CATALOG_REFERENCE_VERSION } from './catalogReference.js'
import { extrasParentTitles } from './baselineOrSearch.js'
import { sizeBandCeilingBytes, episodeMinutesForSize } from './variety.js'
import { inspectionEra } from './inspectionEra.js'

/** A title that names a work: not one that is only a kind word (`Specials`), where the era has it (inspectionEra.js `kindWordNoName`). */
const namesAWork = (title) => !(inspectionEra().kindWordNoName && namesOnlyAKind(title))

/** A video file, not an audio track the player also opens (`Commentary.m4a`): no episode is delivered as one. */
export const isDeliveryVideoPath = (path) => isPlayableFilePath(path) && !/\.m4[abpr]$/i.test(String(path || ''))
const isVideoFilePath = isDeliveryVideoPath
/** `line` with its underscores read as spaces. */
const spacedLine = (line) => String(line || '').replace(/_/g, ' ')
/** Whether one of `work`'s titles passes `test`; whether one of the target's related works does. */
const titleAny = (work, test) => titlesOf(work).some(test)
const relatedAny = (target, test) => relatedOf(target).some(test)
/** The folders a path's file sits in, outermost first. */
const foldersOf = (path) => String(path || '').split('/').slice(0, -1)
const DAY_MS = 86400000

// Only validated, exact-hash source evidence can grant these alias readings. A
// serializable target flag cannot manufacture this privilege during report replay.
const sourceBoundTargets = new WeakSet()
const sourceBoundOriginalTargets = new WeakMap()

function bindNativeIdentity (originalTarget, resolvedTarget = originalTarget) {
  const target = { ...resolvedTarget }
  sourceBoundTargets.add(target)
  const sharedAliases = sharedRelatedAliasKeys(originalTarget)
  for (const relation of originalTarget.relatedTitles || []) {
    for (const title of relation.titles || []) {
      const normalized = normalizeSeasonOrdinals(title)
      sharedAliases.add(foldAlnum(normalized))
      if (relation.relationType === 'PREQUEL') sharedAliases.add(foldAlnum(stripSeasonWords(normalized).body || normalized))
    }
  }
  sourceBoundOriginalTargets.set(target, { sharedAliases })
  return target
}

export const BENCHMARK_VERIFIER_VERSION = 'strict-title-v134'
/** Proof derived from the immutable `info` dictionary and its actual file list. */
export const BENCHMARK_FILE_VERIFIER_VERSION = 'strict-file-v144'
/**
 * The benchmark target builder (`buildTarget` in the probe, its replay in the report) whose
 * snapshots this verifier reads. A snapshot from another builder carries other evidence
 * fields (`collidedAliasKeys` before `aliasOwners`, absolute numbers built without
 * `ownEpisodeRenumbering`, owner rows without their numbering `reach` / `chain`, an `episodeTitles.through` counting
 * credits sequences before audit-target-v55), so measurement replays refuse it instead of verifying against it.
 */
export const BENCHMARK_TARGET_BUILDER_VERSION = 'audit-target-v57'
/**
 * The target's relation snapshot: its direct relations (`relatedTitles`, hashed as `relationSnapshotSha256`) and apart from
 * them the franchise's next parts past them (`sequelChain`). The one builder both the probe (`library-search-audit.mjs`) and
 * the strict report's replay call, so the report recomputes exactly what the probe froze and a field added to one side
 * cannot silently fail every dated row on the other (audit-target-v36 added `premiered` to the probe only, and 267 of 360
 * rows read as target-identity mismatches).
 *
 * As the app's builder (`workQueue.js`): only an ANIME relation node (source manga/novels share titles but cannot identify
 * a torrent sibling; an untyped node from an old export contributes nothing), never the target itself or a repeated id,
 * never a node with no literal title, and `premiered` (`premiereStamp`) only when the start month is known. The benchmark
 * record also names `nodeType`.
 *
 * The sequel chain: each serial SEQUEL of a direct serial SEQUEL (its media from `resolveMedia`, when that resolves it),
 * recorded as a SEQUEL. Only the sequel-week reading weighs it (a weekly line of the target's name posted in its weeks is
 * that part's: `Future Card Buddyfight - 27` in Buddyfight DDD's weeks, two parts on); every alias, pack and owner gate
 * reads the direct relations alone (audit-target-v45).
 *
 * An extra's serial parent (its PREQUEL or PARENT TV, TV_SHORT or ONA, its media from `resolveMedia`) lists the parent's other
 * extras (`extras`: each OVA, ONA or SPECIAL its media relates, dated as a relation is), which compete for the numbers counted on
 * past the parent's run (`parentCountedExtra`); a parent the resolver cannot return lists none (audit-target-v54). A film's serial
 * parent lists its films (`films`: each MOVIE the parent relates as its own, the film too), by which the film's place among them is a
 * count it answers to (`parentFilmPlace`: `Movie 2`) (audit-target-v56). A serial work's side-story extra (an OVA, ONA or SPECIAL,
 * its media from `resolveMedia`) records its own serial parents (`parents`: its PREQUEL and PARENT ids) and its episode length
 * (`duration`), by which a pack's surplus file is the target's own extra only (`ownSeasonRun`) (audit-target-v57).
 * @param {any} media frozen AniList media with `relations.edges`
 * @param {((id: number) => any) | null} [resolveMedia] the library's resolver (probe, app) or the frozen sequel graph's (report)
 * @returns {{ relatedTitles: any[], sequelChain: any[] }}
 */
export function benchmarkRelatedTitleSnapshot (media, resolveMedia = null) {
  const seen = new Set([Number(media?.id)])
  const resolve = typeof resolveMedia === 'function'
  const relatedTitles = (media?.relations?.edges || []).map((edge) => {
    const record = relationRecord(edge, edge?.relationType || null, seen, resolve && serialSequelEdge(edge) ? resolveMedia(Number(edge.node.id)) : null)
    if (record && resolve && sideExtraEdge(media, edge)) {
      const extra = resolveMedia(record.id)
      return extra ? { ...record, parents: serialParentIds(extra), ...(Number(extra.duration) > 0 ? { duration: Number(extra.duration) } : {}) } : record
    }
    const parent = record && resolve && extrasParentEdge(media, edge) ? resolveMedia(record.id) : null
    return !parent ? record : extrasFormat(media) ? { ...record, extras: parentExtras(parent, media) } : { ...record, films: parentFilms(parent) }
  }).filter(Boolean)
  const sequelChain = typeof resolveMedia !== 'function' ? [] : serialSequelIds(media)
    .flatMap((id) => serialSequelEdges(resolveMedia(id)).map((edge) => relationRecord(edge, 'SEQUEL', seen))).filter(Boolean)
  return { relatedTitles, sequelChain }
}
/**
 * A relation's record. The media a direct serial sequel resolves to (frozen in the probe's sequel graph, so the report replays it)
 * dates its run's end (`runEnd`): a sequel on a break airs on long past its premiere and count.
 */
function relationRecord (edge, relationType, seen, media = null) {
  const node = edge?.node || {}
  const id = Number(node.id)
  if (String(node.type || '').toUpperCase() !== 'ANIME' || !Number.isFinite(id) || seen.has(id)) return null
  const titles = [...new Set([
    node.title?.romaji,
    node.title?.english,
    node.title?.userPreferred,
    ...(node.synonyms || [])
  ].map((value) => String(value || '').trim()).filter((value) => value.length > 1))]
  if (!titles.length) return null
  seen.add(id)
  const premiered = premiereStamp(node.startDate)
  return {
    id,
    nodeType: 'ANIME',
    relationType,
    format: node.format || null,
    episodes: Number(node.episodes) || null,
    year: Number(node.startDate?.year) || Number(node.seasonYear) || null,
    ...(premiered ? { premiered } : {}),
    ...runEnd(media || node),
    titles
  }
}
const serialSequelEdge = (edge) => edge?.relationType === 'SEQUEL' && String(edge?.node?.type || '').toUpperCase() === 'ANIME' && serialFormat(edge.node)
const serialSequelEdges = (media) => (media?.relations?.edges || []).filter(serialSequelEdge)
/** The ids of a media's direct serial SEQUELs, whose own serial sequels make the sequel chain. */
export const serialSequelIds = (media) => [...new Set(serialSequelEdges(media).map((edge) => Number(edge.node.id)).filter(Number.isFinite))]
const extrasFormat = (work) => ['OVA', 'ONA', 'SPECIAL'].includes(formatOf(work))
const extrasParentEdge = (media, edge) => (extrasFormat(media) ? ['PREQUEL', 'PARENT'].includes(edge?.relationType)
  : formatOf(media) === 'MOVIE' && edge?.relationType === 'PARENT') &&
  String(edge?.node?.type || '').toUpperCase() === 'ANIME' && serialFormat(edge.node)
/** A serial work's side-story extra (an OVA, ONA or SPECIAL it relates as SIDE_STORY), whose own serial parents and length the snapshot records. */
const sideExtraEdge = (media, edge) => serialFormat(media) && edge?.relationType === 'SIDE_STORY' &&
  String(edge?.node?.type || '').toUpperCase() === 'ANIME' && extrasFormat(edge.node)
/** A work's serial PREQUEL / PARENT ids, each once (`parents`). */
const serialParentIds = (work) => [...new Set((work?.relations?.edges || []).filter((edge) => ['PREQUEL', 'PARENT'].includes(edge?.relationType) &&
  String(edge?.node?.type || '').toUpperCase() === 'ANIME' && serialFormat(edge.node)).map((edge) => Number(edge.node.id)).filter(Number.isFinite))].sort((a, b) => a - b)
/** The works a parent relates that `keep` takes, by id and premiere, each once. */
const parentWorks = (parent, keep) => (parent?.relations?.edges || []).filter((edge) => String(edge?.node?.type || '').toUpperCase() === 'ANIME' &&
  Number.isFinite(Number(edge.node.id)) && keep(edge, edge.node))
  .map(({ node }) => ({ id: Number(node.id), year: Number(node.startDate?.year) || Number(node.seasonYear) || null, ...(premiereStamp(node.startDate) ? { premiered: premiereStamp(node.startDate) } : {}) }))
  .filter((work, index, all) => all.findIndex((other) => other.id === work.id) === index).sort((a, b) => a.id - b.id)
/** The other extras an extra's parent relates (`extras`). */
const parentExtras = (parent, media) => parentWorks(parent, (edge, node) => extrasFormat(node) && Number(node.id) !== Number(media?.id))
/** A film's serial PARENT's films (`films`: each MOVIE the parent relates as its side story, the film itself too). */
const parentFilms = (parent) => parentWorks(parent, (edge, node) => edge.relationType === 'SIDE_STORY' && formatOf(node) === 'MOVIE')
/**
 * A film's place among its serial parent's films by premiere (`Dragon Ball Z - Kono Yo de Ichiban Tsuyoi Yatsu - Movie 2`, the
 * series' second film): only among three or more, every one of them premiered on a known day, none on the film's own day, the film
 * listed. (A parent relating its films as summaries, sequels or spin-offs counts no film series of its own: `KING OF PRISM` is no
 * second film of `Pretty Rhythm: Rainbow Live`.)
 */
function parentFilmPlace (target) {
  const places = relatedOf(target).filter((relation) => Array.isArray(relation?.films)).map((relation) => {
    const films = relation.films
    const own = films.find((film) => Number(film.id) === Number(target?.anilistId))
    if (!own || films.length < 3 || films.some((film) => !(Number(film.premiered) % 100 > 0)) ||
      films.some((film) => film !== own && Number(film.premiered) === Number(own.premiered))) return null
    return films.filter((film) => Number(film.premiered) < Number(own.premiered)).length + 1
  })
  return places.length === 1 ? places[0] : null
}
/** The media a relation snapshot resolves: the direct serial sequels (the sequel chain), an extra's or a film's serial parents (`extras`, `films`). */
export const snapshotMediaIds = (media) => [...new Set([...serialSequelIds(media),
  ...(media?.relations?.edges || []).filter((edge) => extrasParentEdge(media, edge) || sideExtraEdge(media, edge)).map((edge) => Number(edge.node.id)).filter(Number.isFinite)])]
/** Raw `.torrent` evidence is retained so reports can re-derive the saved file manifest. */
export const BENCHMARK_TORRENT_EVIDENCE_VERSION = 'torrent-evidence-v1'

// A word saying how a work was released; an owner known only by such a word (`Show Specials`) is not named by a line without one.
// `Especial` / `Especiales` / `Especiais` is the same word in Spanish and Portuguese releases.
const FORMAT_WORD = /\b(?:ova|oad|oav|ona|specials?|especial(?:es)?|especiais|movie|gekijou?ban)\b/i

// The one vocabulary of words naming another kind of work than a series episode or a film, read by every
// reader (a line's name, a file beside its number, a folder): format words, extras, side stories, recaps,
// credits, promotional cuts, short spin-off series (`Show Mini`, `Show Chibi`, `Show Petit`), the same
// in Japanese and Chinese (no word boundaries there: `総集編`, `番外編`, `特別編`, `特典`, `外伝`), and a
// group's notes on a bonus file (`[Bonus]`, `[Unaired]`, `[Making Of]`, `[Audio Commentary]`, `(Storyboard)`, `[Opening]`,
// `(Karaoke)`, `[Music Video]`, a bare `[SP]`, a disc's `Documentary` / `Easter Egg` / `Menu`). Words for a version of the episode itself (`Uncut`, `TV Edit`) are none.
// Credits and promotional cuts spelled in words or spaced (`NC ED 1`, `Clean Ending`, `Non-Credit Opening`, `OP 2`, `CM 1`,
// `Character PV`, `TV Spot`, `Making Of`, `Staff Commentary`, `Opening Theme`, `Next Episode Preview`, `Music Video`, `Mini
// Drama`): read before their single words, so the whole phrase is the extra's mark, however set off after the number.
const CREDIT_LATIN = String.raw`(?:nc|non[\s-]*credit(?:ed)?|clean|creditless|textless)[\s-]*(?:op|ed|opening|ending)s?(?:[\s-]*\d{1,2})?|(?:op|ed|cm|pv)[\s-]+\d{1,2}|(?:opening|ending)[\s-]+(?:themes?|songs?|movies?|animations?)|(?:character|teaser|promo(?:tional)?)[\s-]+pvs?\d{0,2}|tv[\s-]+(?:spots?|cms?)|next[\s-]+episode[\s-]+previews?|making[\s-]+of|(?:cast|staff)[\s-]+commentar(?:y|ies)|commentary[\s-]+tracks?|music[\s-]+(?:videos?|clips?)|mini[\s-]+dramas?`
const KIND_LATIN = String.raw`${CREDIT_LATIN}|ova|oad|oav|ona|specials?(?!\s+edition\b)|especial(?:es)?|especiais|sp\d{0,2}|movies?|gekijou?(?:ban)?|films?|side[\s-]*story|spin[\s-]*off|gaiden|recaps?|soushuu?hen|theat(?:er|re)s?|picture\s+drama|(?:nc)?(?:op|ed)\d{1,2}|ncop|nced|pv\d{0,2}|cm\d{1,2}|creditless|textless|trailers?|previews?|teasers?|omake|mini(?![\s-]*batch\b)|chibi|petit|puchi`
// A note is an episode's title as often as an extra's: after the number, only standing alone (in its own bracket, or followed by copy
// tags alone) does it mark the extra (`- 12 - Epilogue`, `S01E19 Epilogue 1080p CR WEB-DL` title an episode).
const NOTE_LATIN = String.raw`bonus(?:es)?|extras?|unaired|pilot|interviews?|promo(?:tional)?s?|behind[\s-]+the[\s-]+scenes|live[\s-]*action|drama[\s-]*cds?|(?:audio[\s-]*)?commentar(?:y|ies)|epilogue|ncavant|storyboards?|e-?konte|animatics?|openings?|endings?|karaoke|lyrics|sing[\s-]*along|character[\s-]+songs?|audio[\s-]+dramas?|radio|digest|making|events?|yokoku|shorts?|documentar(?:y|ies)|easter[\s-]*eggs?|featurettes?|deleted[\s-]+scenes?|outtakes?|bloopers?|menus?|(?:image|art|photo)[\s-]*galler(?:y|ies)`
const KIND_CJK = String.raw`総集[編篇]|总集[编篇]|番外[編篇编]?|特[別别][編篇编]|スペシャル|映像特典|特典|未放送|外[伝传]|おまけ|ミニアニメ|ミニ(?![\p{Script=Katakana}ー])`
const WORK_KIND = new RegExp(String.raw`\b(?:${KIND_LATIN}|${NOTE_LATIN})\b|${KIND_CJK}`, 'giu')
// `ODA` (original DVD animation) in capitals only: a family name otherwise (`Oda Nobuna`).
const DVD_ANIMATION = /\bODA\b/g
const WORK_KIND_WORD = new RegExp(String.raw`^(?:${KIND_LATIN}|${NOTE_LATIN}|${KIND_CJK})$`, 'iu')
const NOTE_WORD = new RegExp(String.raw`^(?:${NOTE_LATIN}|mini|chibi|petit|puchi)$`, 'i')
const OWN_WORK_KIND = { MOVIE: /^(?:movies?|films?|gekijou?ban|soushuu?hen)$/i, ONA: /^ona$/i }
// A bonus cut named after an episode's number (`Episode 2 EXTRA SCENE`, `- 05 (TV Size OP)`, `05 - Staff Talk`): a scene,
// talk, song, drama or footage, a broadcast's telop-free, TV-size or full-length cut, an eyecatch or end card. Words
// ordinary names and titles carry too, so never a work's name, and nothing where the episode's own title spells it.
const BONUS_LATIN = String.raw`(?:extra|unaired|deleted|bonus|special)[\s-]+(?:scenes?|footage|clips?)|(?:cast|staff|directors?'?|seiyuu?|voice[\s-]+actors?)[\s-]+(?:interviews?|talks?|commentar(?:y|ies))|after[\s-]*talks?|(?:insert|image|character|theme)[\s-]+songs?|(?:non|no)[\s-]*telop(?![\s-]*ver(?:sion)?\b)(?:[\s-]+(?:op|ed|opening|ending)s?)?|telop[\s-]*(?:free|less)(?![\s-]*ver(?:sion)?\b)|tv[\s-]*size(?:[\s-]+(?:op|ed|opening|ending))?|(?:(?:op|ed|opening|ending)[\s-]+)?full[\s-]*ver(?:sion)?|eye[\s-]*catch(?:es)?|end[\s-]*cards?|(?:picture|audio)[\s-]+dramas?|promotion(?:al)?[\s-]+videos?|web[\s-]+cms?|(?:next[\s-]+time|episode|early)[\s-]+previews?|lyric[\s-]+videos?|line[\s-]*art|storyboard[\s-]+comparisons?|opening[\s-]+credits|karaoke[\s-]+(?:op|ed)|chibi[\s-]+theat(?:er|re)|mini[\s-]+anime|(?:opening|ending)[\s-]+themes?[\s-]+(?:songs?|movies?|animations?)|yokoku|digest|animatics?|storyboards?|behind[\s-]+the[\s-]+scenes|songs?|talks?|dramas?|footage`
const BONUS_KIND = new RegExp(String.raw`\b(?:${BONUS_LATIN})\b`, 'gi')
// What marks an extra's file as something beside its episode: a note (`(Making)`, `[Interview]`, `- Radio`), credits or
// a promotional cut. Format words (`OVA`, `Special`, `Recap`) may label the extra itself; ownership judges those.
const EXTRA_NOTE_WORD = new RegExp(String.raw`^(?:${CREDIT_LATIN}|${NOTE_LATIN}|(?:nc)?(?:op|ed)\d{1,2}|ncop|nced|pv\d{0,2}|cm\d{1,2}|creditless|textless|trailers?|previews?|teasers?|omake|映像特典|特典|未放送|おまけ)$`, 'iu')
// A note set off after a one-episode work's name naming what else the file is: a recap or digest of it, its soundtrack, a half of
// it, a stage greeting, a picture drama.
const TITLE_NOTE = /^(?:recaps?|digest|soundtracks?|osts?|kouhen|zenpen|butai[\s-]*aisatsu|stage[\s-]+greetings?|picture[\s-]+dramas?)$/i
// An extra's own format word: the one a line carries to name it rather than its parent.
const OWN_FORMAT_WORD = { OVA: /\b(?:ova|oad|oav)\b/i, ONA: /\bona\b/i, SPECIAL: /\b(?:specials?|especial(?:es)?|especiais|sp\d{1,2})\b/i }
// Where a line's work name ends and its episode begins.
const EPISODE_MARKER = /\s[-–—~]\s*(?:\d|(?=(?:sp\d{1,2}|specials?|ova|oad)\b))|\bS\d{1,2}E\d|\b(?:EP?|Episode|Ep\.)\s*\d|\s#\d|\s\d{1,4}(?:v\d+)?(?=\s*(?:[-–—[(]|$))/i

// An item a package lists beside another (`S1`, `Season 2`, `2nd Season`, `TV Series`, `Movies`, `OVAs`, `Specials`, `SP`, `Extras`).
const LIST_ITEM = String.raw`(?:S\d{1,2}(?:\s*[-~]\s*S?\d{1,2})?|seasons?\s*\d{1,2}(?:\s*[-~]\s*\d{1,2})?|\d{1,2}(?:st|nd|rd|th)\s+seasons?|tv(?:\s+series)?|series|movies?|films?|ova[sv]?|oads?|onas?|specials?|sps?|extras?|bonus(?:es)?)`
const LIST_ITEM_AFTER = new RegExp(String.raw`^\s*(?:[+&,]|and\b)\s*${LIST_ITEM}(?![\p{L}\d])`, 'iu')
const LIST_ITEM_BEFORE = new RegExp(String.raw`(?<![\p{L}\d])${LIST_ITEM}\s*(?:,|\band)\s*$`, 'iu')
/**
 * Whether the word at `index` (`length` long) of `line` is an item of an enumerated list, what a package holds rather than the
 * work it names: joined on with `+` / `&` (`Show S01 + OVA`, `S01-09+Movies`, `main+AAC commentary`), joined to a list item after
 * it (`(Special + S1-S2 + OVA)`, `Movie+OVA`) or before or after it by a comma or `and` (`Complete Movie, OVA, TV Series`,
 * `Movies and Specials`).
 * A `+` closing a word is part of a name (`Disney+`, `DD+`).
 */
function listedItem (line, index, length) {
  const before = line.slice(0, index)
  return /[+&]$/.test(before) || /(?:^|[^A-Za-z])[+&]\s*(?:\S+\s+){0,3}$|[+&](?=[^\s+&])\S*\s+(?:\S+\s+){0,2}$/.test(before) ||
    LIST_ITEM_AFTER.test(line.slice(index + length)) || LIST_ITEM_BEFORE.test(before)
}

/**
 * A work-kind word in `line` a series or film target neither is nor is named with, else null.
 * Extras are judged by ownership. A word that is an item of a list (`listedItem`: `Show S01 + OVA`, `(Special + S1-S2 + OVA)`,
 * `Movie, OVA, TV Series`) lists what else a package holds; the files it selects are judged on their own.
 * - `named`: the word names the work, before the episode (`Show OVA - 03`, `[Side Story] Show S02E01`);
 * - `alone`: after the episode, in a bracket (`Show - 03 [Side Story]`, `- 01 [2 Hours Special]`) or
 *   standing alone, only numbers and tags beside it (`Show S02E01 OVA`, `Show - 01 - Special`): the
 *   extra sharing the number, or the group's note on this episode. Inside an episode title
 *   (`S01E07 Special Training`, `- 453 - A Preview Screening`) it names nothing.
 *
 * With `extraNotes` (an extra's file) only the notes beside an episode count (`EXTRA_NOTE_WORD`). After the episode, a bonus
 * cut's name (`BONUS_LATIN`) marks the extra as a credit does; no word the episode's own title spells marks anything.
 *
 * @returns {'named' | 'alone' | null}
 */
function unownedWorkKind (line, target, extraNotes = false) {
  const plain = spacedLine(line).replace(/\.(?:mkv|mp4|m4v|avi|webm)$/i, '')
  const masked = maskLiteralTargetTitles(plain, target)
  // An extra is judged by ownership, except that a line of a one-episode extra stating no number holds the extra itself or a note
  // beside it (`Show OVA (Interview)`, `[Bonus]`) when it names the extra: only the notes count there, as on an extra's file.
  // A numbered extra's line is read only for a lone phrase after its number (`- 05 - Song Ver`: a bonus cut of an ONA's 5).
  const afterOnly = targetIsExtra(target) && !extraNotes && Number(target?.episodes) !== 1
  if (targetIsExtra(target) && !extraNotes && !afterOnly) {
    if (masked === plain || EPISODE_MARKER.test(masked)) return null
    extraNotes = true
  }
  // A numbered extra's own format word names it (`- 18 - OVA`).
  const own = OWN_WORK_KIND[formatOf(target)] || (afterOnly ? OWN_FORMAT_WORD[formatOf(target)] : undefined)
  // A word the target's own names hold (`Show Gaiden: Subtitle` spelled with other particles) is
  // its own; a word of another script, any own name holding it (`<native title>外伝`).
  const titles = allTargetTitles(target)
  const named = titles.join(' ').toLowerCase().match(/\p{L}+/gu) || []
  const ownWord = (word) => named.includes(word.toLowerCase()) ||
    (!/\p{Script=Latin}/u.test(word) && [...titles, ...(target?.nativeTitles || [])].some((title) => String(title).includes(word)))
  // A spin-off word or a note inside the leading group tag (`[Chibi-Subs]`) is the group's name. An own name's word
  // is its own only in the name, not after the episode (`Show: Special Unit - 01 [Special Episode]`). A bracket the masked
  // name opened (`[Oshi no Ko]`) is no tag, nor a note right after a name the mask took out (`[Grp] Film [Interview]`): the
  // leading tags are as many as the line as written opens with.
  const leading = (text) => /^(?:\s*\[[^\][]*\])*/.exec(text)[0].match(/\s*\[[^\][]*\]/g) || []
  const lead = leading(masked).slice(0, leading(plain).length).join('').length
  const marker = EPISODE_MARKER.exec(masked)
  // A line of a one-episode work stating no number, with a note of its own set off after the name (`Film (Soundtrack)`, `OVA
  // [Recap]`, `Film ~Butai Aisatsu~`, `Film (Kouhen)`, `Film - Zenpen`, a half of it): the note's, not the work's, unless an own
  // name holds it.
  if (!marker && masked !== plain && Number(target?.episodes) === 1 &&
    [...masked.slice(lead).matchAll(/[[(~]\s*([^\][()~]+?)\s*[\])~]|\s[-–—]\s+([^\][()~\-–—]+?)\s*(?=[[(]|$)/g)]
      .some((m) => TITLE_NOTE.test(m[1] ?? m[2]) && !(m[1] ?? m[2]).split(/\s+/).every(ownWord))) return 'named'
  // Right before an episode label (`Show 2 - Special Episode 1`, `Show - OVA Ep01`) the word names the work the
  // episode is of, an own name's word too.
  const labels = (m) => /^\s*(?:ep(?:isode)?\.?\s*[-–—]?\s*\d|#\s*\d)/i.test(masked.slice(m.index + m[0].length))
  // The phrase after the episode's number (`episodePhrase`). When it is the key's own title (ani.zip `episodeTitles.own`),
  // a word of that title in it is its title, no mark; a word the fold empties (`特典`) or shortens to a crumb (`SP`) never,
  // nor a bracketed note (`(Side Story)`).
  const phrase = marker ? episodePhrase(masked, marker) : null
  const ownTitles = (target?.episodeTitles?.own || []).filter((title) => title.length >= 4 && !/^(?:episode|ep)\d+$/.test(title))
  // A title in parts (`Beef Stew / Breakfast Special`) is named by its parts together too.
  const titledPhrase = !!phrase && [...ownTitles, ...(ownTitles.length > 1 ? [ownTitles.join('')] : [])].some((title) => phraseNamesTitle(phrase, title, target?.episodeTitles?.parts))
  const titled = (m) => titledPhrase && m.index >= phrase.start && m.index < phrase.end && foldAlnum(m[0]).length >= 4 &&
    !/[[(][^\])]*$/.test(masked.slice(0, m.index)) && ownTitles.some((title) => title.includes(foldAlnum(m[0])))
  const bonus = !marker ? [] : [...masked.matchAll(BONUS_KIND)].filter((m) => m.index > marker.index && !listedItem(masked, m.index, m[0].length))
  const kinds = [...masked.matchAll(WORK_KIND), ...masked.matchAll(DVD_ANIMATION), ...bonus].filter(m => (!extraNotes || EXTRA_NOTE_WORD.test(m[0]) || bonus.includes(m)) && !own?.test(m[0]) && !listedItem(masked, m.index, m[0].length) &&
    !(ownWord(m[0]) && !(marker && m.index >= marker.index) && !labels(m)) && !(m.index < lead && NOTE_WORD.test(m[0])) && !titled(m))
  if (!afterOnly && kinds.some((m) => !bonus.includes(m) && (!marker || m.index < marker.index || labels(m)))) return 'named'
  const words = (text) => text.split(/[\s\-–—~:,.]+/).filter(Boolean)
  // A phrase set off right before the number opening with an extra's or a cut's word (`Show - Prologue - 02`, `[Oshi no Ko] 2nd
  // Season - Bonus - 02`) names the work the number is of, no episode title, unless the target's own names hold its words.
  const setOff = !extraNotes && marker ? /\s[-–—~]\s+([^-–—~[\]()]+?)\s*$/.exec(masked.slice(lead, marker.index))?.[1] : null
  const opening = setOff && (EXTRAS_OPENING.exec(setOff) || CUT_ALONE.exec(setOff))
  if (!afterOnly && opening && !own?.test(opening[0]) && !words(setOff).every(ownWord)) return 'named'
  // A lone phrase after the key's own number (a few words before the first tag) ending in such a word or a cut's noun, and
  // not the key's own title, is the extra sharing the number however it is set off (`- 05 - Commentary`, `- 05 - Uncut
  // Scene`, `Episode 5 Live Event`, `- 05 - Mini Episode`). Where ani.zip titles the key a short title (`- 12 - Epilogue`) is
  // told from a note by it; where it titles none, nothing tells such a phrase from the note, unless it is a story's own part
  // standing alone (`- 03 - Pilot`, `- 12 - Epilogue`): an episode's title as often.
  if (!extraNotes && phrase?.lone && !titledPhrase && [target?.nextEpisode, target?.mappedEpisode,
    target?.absoluteEpisode, target?.tvSlotEpisode].map(Number).includes(phrase.number)) {
    const marks = [...kinds, ...masked.matchAll(LONE_EXTRA_NOUN)].filter((m) => m.index >= phrase.start && m.index < phrase.end)
    if (extrasPhraseOpening(masked.slice(phrase.start, phrase.end), target, own)) return 'alone'
    const last = marks.sort((a, b) => a.index - b.index).at(-1)
    if (last && (ownTitles.length || !(phrase.words.length === 1 && STORY_PART.test(last[0]))) &&
      words(masked.slice(last.index + last[0].length, phrase.end)).every((word) => copyWord(word) || EXTRA_NAME_TAIL.test(word))) return 'alone'
  }
  // A versioned number (`- OVA - 04v2`) is the number still.
  const tag = (word) => !word || /^\d+(?:v\d+)?$/i.test(word) || TECHNICAL_BRACKET_TOKEN.test(word) || EDITION_BRACKET_TOKEN.test(word) || WORK_KIND_WORD.test(word)
  // A bracket after the episode is a note the word may be all of; outside one, only the words right
  // beside it tell an episode title from a bare marker; a note (`Epilogue`, `Pilot`) only with nothing
  // but tags after it, never set off by a dash (`- 12 - Epilogue` titles the episode).
  return !afterOnly && kinds.some((m) => {
    if (/[[(][^\])]*$/.test(masked.slice(0, m.index))) return true
    const after = words(masked.slice(m.index + m[0].length).replace(/[[(][^]*$/, ''))
    return tag(words(masked.slice(marker.index + marker[0].length, m.index).replace(/^[^]*[\])]/, '')).at(-1)) &&
      (NOTE_WORD.test(m[0]) && !bonus.includes(m) ? after.every(tag) && !/\s[-–—]\s+$/.test(masked.slice(0, m.index)) : tag(after[0]))
  }) ? 'alone' : null
}

// A story's own part, which titles an episode as often as it notes an extra.
const STORY_PART = /^(?:pilot|prologue|epilogue)$/i
// Where an episode's words end: its first bracket or copy tag (`[1080p]`, `(CR 720p)`, `.1080p.WEB-DL`).
const EPISODE_TAIL_TAGS = /[\s.]*(?:[[(【（]|(?<![A-Za-z0-9])(?:\d{3,4}p|WEB(?:-?DL|-?Rip)?|BD(?:Rip)?|Blu-?ray|HEVC|x26[45]|H\.?26[45]|AAC|CR|NF|AMZN|DSNP|REPACK|PROPER)(?![A-Za-z0-9]))[^]*$/i
// Words saying how a copy of the episode was made, never what else it is (`Directors Cut`, `Remastered`, `TV Version`, `END`).
const COPY_WORD = /^(?:directors?'?s?|cut|uncut|edit(?:ed)?|editions?|versions?|ver|remaster(?:ed)?|extended|final|end|fin|part|raw|tv|hd)$/i

/**
 * The phrase after an episode's number up to its first tag (`Summary` of `- 05 - Summary [1080p]`, `Sneak Peek` of
 * `Episode 5 Sneak Peek`, `Theater` of `- 05 (Theater)`), none for a range (`- 05-06`). `keys`: the phrase folded, and with the round
 * bracket that may close a title (`Pilot (Sister Rosette)`); `lone`: a few words, not all of them copy tags.
 * @returns {{ number: number, keys: string[], words: string[], start: number, end: number, lone: boolean } | null}
 */
function episodePhrase (masked, marker) {
  if (!/\d$/.test(marker[0])) return null
  let start = marker.index + marker[0].length
  const number = Number(marker[0].slice(-1) + /^\d*/.exec(masked.slice(start))[0])
  start += /^\d*(?:v\d+)?/.exec(masked.slice(start))[0].length
  // None for a range or a list (`- 05-06`, `S01E05-E06`, `- 01+OP+ED`, `Episode 01 and NCOP`): the words after it are not
  // this episode's.
  if (/^\s*(?:[-–—~,]\s*E?\d|[&+]|and\b)/i.test(masked.slice(start))) return null
  start += /^[\s.]*(?:[-–—~:]\s*)?/.exec(masked.slice(start))[0].length
  // A round bracket right after the number is its phrase (`- 05 (Theater) [BD]`).
  const paren = /^\(([^()[\]]*)\)/.exec(masked.slice(start))
  if (paren) start += 1
  let text = paren ? paren[1] : masked.slice(start).replace(EPISODE_TAIL_TAGS, '')
  if (!paren && !/\p{L}/u.test(text)) {
    // A title opening with a copy tag's word (`- 03 - Web Radio`): the words before the first bracket, less the tags closing them.
    const before = masked.slice(start).replace(/[\s.]*[[(【（][^]*$/, '').split(/[\s.]+/)
    while (before.length && copyWord(before.at(-1))) before.pop()
    text = before.join(' ')
  }
  const words = text.split(/[\s.\-–—~:,!?]+/).filter((word) => /\p{L}/u.test(word))
  if (!words.length) return null
  const closed = masked.slice(start).replace(/\s*\(([^)]*\p{L}[^)]*)\)/u, ' $1 ').replace(EPISODE_TAIL_TAGS, '')
  return { number, keys: [...new Set([text, closed].map(foldAlnum))], words, start, end: start + text.length,
    lone: words.length <= 4 && !words.every(copyWord) }
}

const copyWord = (word) => COPY_WORD.test(word) || TECHNICAL_BRACKET_TOKEN.test(word) || EDITION_BRACKET_TOKEN.test(word) ||
  /\d|sub(?:s|bed|titled)?$/i.test(word)

/**
 * A phrase naming an episode title (folded): most of the phrase is the title, most of the title is the phrase, or two or more
 * of its words are all the title's (`Song of Love` of `Song of Love: Goddess and Child`, `Singing a Love Song` of `I Will Sing
 * Love's Song`), a long word by its stem. A phrase of an extra's or a note's words alone (`Behind the Scenes`, `Side Story Ver`,
 * `Song`) names only a title it is the whole of, or a part the title sets off (`Side Story! Ichigo and the Magic Lamp`; `parts`),
 * but for an article, a `TV` or a count (`The Documentary`, `TV Special`, `Movie 2`): inside a longer title (`Song of the Bugs`,
 * `Battle Behind the Scenes`) or with a version word after it, it marks the extra sharing the number.
 */
function phraseNamesTitle (phrase, title, parts = []) {
  const content = phrase.words.filter((word) => !copyWord(word)).map(foldAlnum).filter((word) => word.length >= 4)
    .map((word) => word.length >= 6 ? word.replace(/(?:ing|ed|es|s)$/, '') : word)
  const names = phrase.keys.some((key) => (key.includes(title) && title.length * 4 >= key.length * 3) || (title.includes(key) && key.length * 4 >= title.length * 3)) ||
    (content.length >= 2 && content.every((word) => title.includes(word)))
  const rest = phrase.words.join(' ').replace(WORK_KIND, ' ').replace(BONUS_KIND, ' ').replace(LONE_EXTRA_NOUN, ' ')
  if (!names || !rest.split(/\s+/).every((word) => !word || copyWord(word) || /^(?:the|an?)$/i.test(word))) return names
  const bare = (text) => text.replace(/^(?:the|tv)(?=\w{4})/, '').replace(/\d+$/, '')
  return phrase.keys.some((key) => [title, ...parts].some((part) => bare(part) === bare(key)))
}

// Nouns for a cut beside an episode that only a lone phrase after its number names (`- 05 - Uncut Scene`, `Episode 5 Summary`):
// in a longer phrase or a bracket they title episodes as often (`(Rush to the Scene)`, `Fire.Force.S03E04.Scene.04`).
const LONE_EXTRA_LATIN = String.raw`scenes?(?![\s.]*\d)|clips?|summar(?:y|ies)|highlights?|greetings?|announcements?|sneak[\s-]+peeks?|amvs?|commercials?|talk[\s-]+shows?|op|ed|cm|pv|tokuten`
const LONE_EXTRA_NOUN = new RegExp(String.raw`\b(?:${LONE_EXTRA_LATIN})\b`, 'gi')
const EXTRAS_OPENING = new RegExp(String.raw`^[\s\-–—~:.]*(?:\b(?:${KIND_LATIN}|${NOTE_LATIN}|${BONUS_LATIN}|${LONE_EXTRA_LATIN})\b|${KIND_CJK})`, 'iu')
// Words naming a cut, a performance or a version beside the episode where they are the whole phrase after its number (`- 05
// Soundtrack`, `- 01 Live`, `005 Theatrical Version`, `- 05 - Special Edition`, `- 05 Staff Credits`); opening, inside or
// closing a longer phrase they title the episode (`18 - Stage of Dreams`, `- 05 - On Stage`).
const CUT_ALONE = new RegExp(String.raw`^[\s\-–—~:.]*\b(?:compilations?|prologue|theatrical|special[\s-]+edition|soundtracks?|ost|concerts?|live|music|stage|songs?|rehearsals?|recording(?:[\s-]+sessions?)?|galler(?:y|ies)|spots?|(?:staff[\s-]+)?credits|character[\s-]+videos?)\b`, 'i')

/**
 * Whether the phrase after an episode's number (`text`, up to its first tag) opens with a word naming another kind of work,
 * or a cut, performance or version word standing alone (`CUT_ALONE`: `- 05 Soundtrack`, `005 Theatrical Version`): the extra
 * sharing the number, no episode title, padded or dashed alike (`- 12 - Special Announcement`). Not the target's own kind (`- 05
 * - ONA` of an ONA); not where ani.zip's own title of the key holds the word and the phrase says more than it or is most of
 * that title (`- 07 - Special Training`, `- 05 Event` for `Event`; `- 05 Song` is no `Song of the Bugs`, `- 09 Behind The Scenes`
 * no `Revelations from Behind the Scenes`); where ani.zip titles none, only the word alone, never a story's part (`- 03 - Pilot`).
 */
function extrasPhraseOpening (text, target, ownKind = OWN_WORK_KIND[formatOf(target)]) {
  const line = spacedLine(text)
  const kind = EXTRAS_OPENING.exec(line)
  const opening = kind || CUT_ALONE.exec(line)
  if (!opening || ownKind?.test(opening[0].replace(/^[\s\-–—~:.]+/, ''))) return false
  const more = line.slice(opening.index + opening[0].length).split(/[\s.\-–—~:,!?]+/).some((w) => /\p{L}/u.test(w) && !copyWord(w) && !EXTRA_NAME_TAIL.test(w))
  if (!kind && more) return false
  const word = foldAlnum(opening[0])
  const own = (target?.episodeTitles?.own || []).filter((title) => title.length >= 4 && !/^(?:episode|ep)\d+$/.test(title))
  const phrase = foldAlnum(line.split(/[\s.\-–—~:,!?]+/).filter((w) => /\p{L}/u.test(w) && !copyWord(w)).join(''))
  if (word && own.some((title) => title.includes(word) && (more || (title.includes(phrase) && phrase.length * 4 >= title.length * 3)))) return false
  // Where ani.zip titles none, only the word standing alone tells the cut from a title it opens (`S01E07 Special Training`).
  return own.length > 0 || (!more && !STORY_PART.test(foldAlnum(line)))
}

/** Whether words set off after an episode's name (a twin's tail: `Making`, `Uncut Scene`, `Clean ED`) name a kind of cut or work. */
export function wordsNameExtraKind (text) {
  const words = String(text || '')
  return [WORK_KIND, BONUS_KIND, LONE_EXTRA_NOUN].some((re) => { re.lastIndex = 0; return re.test(words) })
}
// Words that may follow the cut's word in its name (`Mini Episode`, `Short Anime`, `Preview Video`).
const EXTRA_NAME_TAIL = /^(?:anime|episodes?|videos?|ver(?:sion)?)$/i

/**
 * A file marked as another kind of work beside its episode number (`- 01 [Bonus]`, `Ep 13 Epilogue`,
 * `EP13 Commentary 1`, `46 (Extra Epilogue)`, `NCAVANT - EP13`): the bonus cut or track that shares
 * the number, never the episode (`unownedWorkKind` on its name).
 */
export function extraMarkedPath (path, target) {
  return !!unownedWorkKind(String(path || '').split(/[\\/]/).at(-1), target)
}

/**
 * Whether a path holds an extra's file by its own kind beside its titles: its format word or the kind its titles end in
 * (`OVA/`, `Show Specials - 01`, `Show Recap`). Another kind's word (`Movie`, a `(Making)` note) does not.
 */
// One stand-in per target, so the mask's per-target pattern cache holds across calls.
const relatedMaskTargets = new WeakMap()
function relatedMaskTarget (target) {
  const titles = relatedTitleList(target)
  const prior = target && typeof target === 'object' ? relatedMaskTargets.get(target) : null
  if (prior && prior.rawSearchTitles.length === titles.length && prior.rawSearchTitles.every((title, i) => title === titles[i])) return prior
  const related = { rawSearchTitles: titles }
  if (target && typeof target === 'object') relatedMaskTargets.set(target, related)
  return related
}
export function pathNamesOwnExtraKind (path, target, extrasKind = null) {
  // The extra's own titles carry its kind (`Show OVA - 01`); a related work's title using the word does not (`Special A - 01`).
  const text = maskLiteralTargetTitles(spacedLine(path), relatedMaskTarget(target))
  const kind = extrasKind && new RegExp(String.raw`\b${String(extrasKind).replace(/_/g, '[\\s-]*')}s?\b`, 'i')
  return !!(OWN_FORMAT_WORD[formatOf(target)]?.test(text) || kind?.test(text))
}

/**
 * How an extra's file is noted as something beside its episode: `name` by its own name (`Show OVA - 01 (Making)`, `Show
 * (1987) - Staff Interview`), `folder` by a folder holding notes (`Bonus/`, `Extras/`, `Show Radio/`), else null. No note
 * proves an extra's episode; a folder's note gives way to a name stating the extra's own kind (`Extras/Show OVA - 01`).
 * `path`: below the torrent's root.
 * @returns {'name' | 'folder' | null}
 */
export function extraNotedPath (path, target) {
  const segments = String(path || '').split(/[\\/]/)
  if (unownedWorkKind(segments.at(-1), target, true)) return 'name'
  return segments.slice(0, -1).some((segment) => !!unownedWorkKind(segment, target, true)) ? 'folder' : null
}

// An extra's kind as groups write it in a franchise's pack, whichever of them AniList files the extra as (`OVA`, `OAD`, `SP01`, `(SP)`,
// `Specials/`, `Extra Edition`); credits and previews (`NCOP`, `PV`, `Menu`) are no extra's episode.
const PACK_EXTRA_KIND = /\b(?:ova|oad|oav|ona)s?(?:\s*\d{1,3})?\b|\b(?:specials?|sps?)(?:\s*\d{1,3})?\b|\bextra\s+edition\b/i
const PACK_EXTRA_JUNK = /\b(?:nc(?:op|ed)?|op|ed|cm|pv|trailers?|teasers?|previews?|menus?|creditless|samples?)(?:\s*\d{1,3})?\b/i

/**
 * An extra's file in a pack of its serial parent's episodes (`extraParentPack`): the pack numbers more plain files than the extra has
 * episodes, and past its count (`Show - 01..24` beside `Show - OVA`). Those plain numbers are the parent's; the extra's file is one the
 * pack marks as its own, by tiers: a name or folder stating an extra's kind (`OVA`, `SP01`, `(SP)`, `Specials/`, `Extra Edition`; the
 * related works' titles masked), a season-zero number (`S00E01`), a half number (`06.5`), a number past the pack's plain run counted on
 * from the extra's one serial parent (`- 25` after 24 episodes). Of the first tier holding any (`tier`): its one file for a one-episode
 * extra, else its files stating the wanted number in the extra's reading (`chosen`; none when none does).
 * @param {string[]} paths the torrent's file paths
 * @param {(index: number) => string} below a path read under the torrent's root
 * @param {number[]} wanted the extra's wanted numbers
 * @returns {{ marked: Set<number>, tier: number[], chosen: number[], plain: number[], plainMax: number, kindNamed: (index: number) => boolean } | null}
 *   null when the torrent is no such pack
 */
export function extraParentPack (paths, below, wanted, target) {
  const count = Math.max(1, Number(target?.episodes) || 1)
  const keys = (wanted || []).map(Number).filter((episode) => Number.isInteger(episode) && episode > 0)
  if (!keys.length) return null
  const leaf = (index) => below(index).split(/[\\/]/).pop() || ''
  const spaced = (index) => maskLiteralTargetTitles(below(index).replace(/[_.[\]()]/g, ' '), relatedMaskTarget(target))
  const videos = paths.flatMap((path, index) => isDeliveryVideoPath(path) && !PACK_EXTRA_JUNK.test(below(index).replace(/[_.[\]()]/g, ' ')) ? [index] : [])
  const seasonZero = (index) => /\bS00E\d{1,3}\b/i.test(below(index))
  const kindNamed = (index) => PACK_EXTRA_KIND.test(spaced(index).replace(/\bS00E\d{1,3}\b/gi, ' '))
  const half = (index) => /(?:^|[\s_.(-])\d{1,3}\.5(?=$|[\s_.)\]v-])/.test(leaf(index))
  const plainNumbers = (index) => kindNamed(index) || seasonZero(index) || half(index) ? [] : episodesFromFileName(leaf(index))
  const plain = videos.filter((index) => plainNumbers(index).length)
  const numbers = new Set(plain.flatMap(plainNumbers))
  const plainMax = Math.max(0, ...numbers)
  const parents = relatedOf(target).filter((relation) => ['PREQUEL', 'PARENT'].includes(relation?.relationType) && serialFormat(relation))
  if (parents.length !== 1 || numbers.size <= count || plainMax <= count) return null
  // The pack's plain run is the name most of its plain files bear before their numbers (`packFileBase`). A run bearing one of the extra's
  // own names and none of its parent's is the extra's own run (`Youkoso Japari Park - 01..36`), no parent's pack.
  const baseCounts = new Map()
  for (const index of plain) baseCounts.set(packFileBase(paths[index]), (baseCounts.get(packFileBase(paths[index])) || 0) + 1)
  const runName = [...baseCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ''
  const ownNames = [...new Set(ownTitleList(target).map(foldAlnum))].filter((name) => name.length >= 4)
  const parentNames = new Set((parents[0].titles || []).map(foldAlnum))
  // (Its names may also spell an own title's subtitle, `namesOwnSubtitle`: `Saiki Kusuo no Psi-nan Kanketsu-hen - 01..02`.)
  const runFile = plain.find((index) => packFileBase(paths[index]) === runName)
  if (runName && !parentNames.has(runName) && (ownNames.includes(runName) || (runFile != null && namesOwnSubtitle(leafName(paths[runFile]), target)))) return null
  // A file named past the run's name by one of the extra's own names or its own subtitle (`Princess Lover! Magical Knight Maria-chan -
  // 01`, `Black Lagoon - Omake - 01` beside `Black Lagoon - 01..12`, `Hatsukoi Limited - Limited Girl 01`) is the extra's, its number the
  // extra's own; a file named past it otherwise (`- 27 Omake Dayo`) is another work's, whatever number it states.
  const inRun = (index) => packFileBase(paths[index]) === runName
  // A related work's title is never the extra's own name (`Black Lagoon - 01`, the first season's, beside `Black Lagoon Omake`).
  const relatedNames = new Set(relatedTitleList(target).map(foldAlnum))
  // Own titles read like file names (`packFileBase`): their kind words dropped (`... Picture Drama Specials` for `... Picture Drama 1`).
  const ownFileNames = [...new Set(ownTitleList(target).map((title) => foldAlnum(String(title).replace(new RegExp(PACK_EXTRA_KIND.source, 'gi'), ' '))))]
    .filter((name) => name.length >= 4 && !parentNames.has(name) && !relatedNames.has(name))
  const ownNamed = (index) => {
    const name = packFileBase(paths[index])
    return !!name && name !== runName && !parentNames.has(name) && !relatedNames.has(name) && (namesOwnSubtitle(leafName(paths[index]), target) ||
      ownFileNames.some((own) => name.includes(own)))
  }
  const run = Number(parents[0].episodes) > 0 ? Number(parents[0].episodes) : null
  // Counted on past the pack's plain run: the parent's count plus the key, the pack numbering nothing past it.
  const counted = run && plainMax <= run + count ? keys.map((episode) => run + episode) : []
  const pastRun = (index) => { const stated = plainNumbers(index); return stated.length === 1 && counted.includes(stated[0]) && (inRun(index) || ownNamed(index)) }
  const tiers = [kindNamed, seasonZero, half, pastRun].map((test) => videos.filter(test))
  const tier = tiers.find((files) => files.length) || []
  const statesWanted = (index) => pastRun(index) || episodesFromFileName(leaf(index), { allowContentExtras: true }).some((episode) => keys.includes(episode))
  const chosen = count === 1 && tier.length === 1 ? tier : tier.filter(statesWanted)
  return { marked: new Set(tiers.flat()), tier, tierKind: tiers.indexOf(tier), chosen, plain, plainNumbers, ownNamed }
}

// A film's own word in a file name (`Movie 05`, `Film 1-6`, `Gekijouban`, `劇場版`).
const FILM_WORD = /\b(?:movies?|films?|gekijou?ban)\b|劇場版/i
// A number a file states as the film's part (`Hashire Melos (1992) - Part 1 (LD)`).
const FILM_PART_NUMBER = /\b(?:part|pt)\.?\s*(\d{1,2})\b/i

/**
 * Whether file `index` of a film target's torrent is an episode of a series run: it states one plain number, and the torrent's videos
 * of the same name (`packFileBase`) state two numbers or more, none naming itself a film (`[Xrip][Little_Witch_Academia][BDrip][01]`
 * beside `[02]` and `[03]`: the TV series' first BD volume, not the 2013 film). A file naming the film by a word of its kind or by an own
 * title's subtitle (`namesOwnSubtitle`), or in a torrent calling itself films (`Digimon Adventure Tri {Film 1-6 Batch}`), stays the film's.
 * So does a number the film's own count holds, for a film AniList counts in parts (`Byousoku 5 Centimeter - 02` of its 3), and one
 * the file states only as its part (`Hashire Melos (1992) - Part 1 (LD)`).
 * @param {string[]} paths the torrent's file paths
 * @param {number} index
 * @param {any} target
 * @param {string} [packName] the torrent's name: one calling itself films (`{Film 1-6 Batch}`) is a film collection
 */
export function seriesRunFileForFilm (paths, index, target, packName = '') {
  if (formatOf(target) !== 'MOVIE' || FILM_WORD.test(String(packName).replace(/[_.]/g, ' '))) return false
  const leaf = leafName(paths[index] || '')
  if (FILM_WORD.test(leaf.replace(/[_.]/g, ' ')) || namesOwnSubtitle(leaf, target)) return false
  const stated = (path) => episodesFromFileName(leafName(path))
  const own = stated(paths[index])
  if (own.length !== 1) return false
  const parts = Number(target?.episodes) || 0
  if (parts >= 2 && own[0] >= 1 && own[0] <= parts) return false
  const spaced = leaf.replace(/[_.]/g, ' ')
  const part = spaced.match(FILM_PART_NUMBER)
  if (part && Number(part[1]) === own[0] && episodesFromFileName(spaced.replace(FILM_PART_NUMBER, ' ')).length === 0) return false
  const base = packFileBase(paths[index])
  const run = paths.filter((path) => isDeliveryVideoPath(path) && packFileBase(path) === base && !FILM_WORD.test(leafName(path).replace(/[_.]/g, ' ')))
  return new Set(run.flatMap(stated)).size >= 2
}

/**
 * A file's name before its number, its leading group tags and an extra's kind words dropped (`[Grp] Show - 01`, `(Grp)_Show_-_01`,
 * `Show S01e25`, `Show.v3.SP01`).
 */
function packFileBase (path) {
  return foldAlnum(leafName(path).replace(/^[\s_]*(?:(?:\[[^\]]*\]|\([^)]*\))[\s_]*)+/, '').replace(/[_.]/g, ' ')
    .split(/\s(?:-\s*)?(?:S\d{1,2}E|EP?|Episode\s*|#)?\d{1,3}(?=v\d|[\s[(_.-]|$)|[[(]/i)[0].replace(new RegExp(PACK_EXTRA_KIND.source, 'gi'), ' '))
}

// The doubts a parent's pack settles for its lone extra's file (`parentPackLoneExtra`): whose name it bears and which extra it is.
const PARENT_PACK_SETTLES = new Set(['unproven_alias_ownership', 'unproven_extra_identity', 'unproven_unqualified_head'])

/**
 * The one selected video of a pack of a one-episode extra's serial parent (`extraParentPack`), the pack's lone file its first marking tier
 * holds (`Show - 01..24` beside `Show - OVA`, `Show - 06.5 (SP)`, `Show S01e25`), when the parent has no other extra out by the
 * torrent (`extras`, known): the pack is the parent's (its plain files all bear one name, the parent's or the file's own), the file
 * names the franchise, and the only number it states is the extra's (none, `1` by its kind or season zero, a half number, or one past
 * the pack's plain run). Its doubts of whose name it bears and which extra it is (`PARENT_PACK_SETTLES`), and the parent's numbering
 * read against it (`wrong_episode`), are settled; any other conflict or doubt stays. Never when the parent has another extra out by
 * then, nor when the pack marks two files alike (`Special 01` beside `Special 02`). Returns the settled verification, else null.
 */
function parentPackLoneExtra (target, verification, index, paths, published) {
  if (!verification || !targetIsExtra(target) || Number(target?.episodes) !== 1 || Number(target?.nextEpisode) !== 1) return null
  const parents = relatedOf(target).filter((relation) => ['PREQUEL', 'PARENT'].includes(relation?.relationType) && serialFormat(relation))
  if (parents.length !== 1 || !Array.isArray(parents[0].extras)) return null
  const root = torrentRootFolder(paths)
  const below = (at) => root && paths[at].startsWith(`${root}/`) ? paths[at].slice(root.length + 1) : paths[at]
  const pack = extraParentPack(paths, below, [1], target)
  if (!pack || pack.tier.length !== 1 || pack.tier[0] !== index) return null
  // The parent's other extras out by the torrent compete for its lone marked file. A number counted on past the parent's run states no
  // kind and no which: it is the extra's only when the parent has no other extra at all (a pack may hold a later extra and not the
  // first: `Kaichou wa Maid-sama! - 27 Omake Dayo` for the LaLa Special, `Koi to Senkyo to Chocolate - 13` the OVA, not the drama).
  const rivals = parents[0].extras.filter((extra) => Number(extra?.id) !== Number(target?.anilistId))
  if (pack.tierKind === 3 ? rivals.length > 0 : rivals.some((extra) => !premieredAfter(extra, published))) return null
  const base = packFileBase
  // The parent's run: its plain files, those its names note as another kind beside their number set aside (`Show Recap 01`).
  const recap = (at) => /\s(?:recaps?|summary|digest|omake)\s*\d/i.test(leafName(paths[at]).replace(/[_.]/g, ' '))
  const run = pack.plain.filter((at) => at !== index && extraNotedPath(below(at), target) !== 'name' && !recap(at))
  const runNames = new Set(run.map((at) => base(paths[at])))
  const runName = [...runNames][0]
  const own = base(paths[index])
  // The run names the parent, by one of its titles (edition words after it: `Show v3`), never a head of it (`Sekirei - 01` beside the
  // parent `Sekirei: Pure Engagement`: that run is the first season's).
  const parentNames = (parents[0].titles || []).filter(namesAWork).map(foldAlnum).filter((name) => name.length >= 3)
  if (runNames.size !== 1 || !runName || !parentNames.some((name) => runName.startsWith(name) &&
    /^(?:v\d|tv|bd|dvd|hd|remaster(?:ed)?)*$/.test(runName.slice(name.length)))) return null
  const others = run.flatMap(pack.plainNumbers)
  const stated = episodesFromFileName(leafName(paths[index]), { allowContentExtras: true })
  const half = /(?:^|[\s_.(-])\d{1,3}\.5(?=$|[\s_.)\]v-])/.test(leafName(paths[index]))
  // The extra's own titles placing it inside the parent's run (`Gakuen Utopia Manabi Straight! Episode 6.5`: `tvSlotEpisode` 6 of 12)
  // say a disc order numbers it in sequence: a number counted on past the run is then the run's last episode (`Manabi Straight! 13
  // END`), not the extra. One its titles place past the run is read as before (`Sekai Seifuku Bouryaku no Zvezda 13 [END]` for the
  // special titled `Episode 13`).
  const slot = Number(target?.tvSlotEpisode)
  if (!half && slot > 0 && slot < Math.max(0, ...others) && stated.some((episode) => episode > Math.max(0, ...others))) return null
  if (!half && !stated.every((episode) => episode === 1 || (pack.tierKind !== 1 && episode > Math.max(0, ...others)))) return null
  const readings = [verification.pathVerification, verification.basenameVerification, verification.contextualVerification].filter(Boolean)
  const settles = (doubt) => PARENT_PACK_SETTLES.has(doubt) || (doubt === 'unproven_extra_marker' && pack.tierKind === 0)
  // The file names the franchise: a reading matches a name of the target's, or the file bears the run's name.
  if (![verification, ...readings].every((item) => (item.conflicts || []).every((conflict) => conflict === 'wrong_episode') &&
    (item.uncertainties || []).every(settles)) || !(readings.some((reading) => reading.matchedAlias) || own === runName)) return null
  const settle = (reading) => reading && { ...reading, verdict: 'verified', conflicts: [], uncertainties: [],
    evidence: [...(reading.evidence || []).filter((value) => value !== 'missing_explicit_episode'), 'parent_pack_lone_extra'] }
  return { ...verification, verdict: 'verified', conflicts: [], uncertainties: [], pathVerification: settle(verification.pathVerification),
    basenameVerification: settle(verification.basenameVerification), contextualVerification: settle(verification.contextualVerification) }
}


/**
 * The one selected video of a pack of a several-episode extra's serial parent (`extraParentPack`), in the pack's tier its names or
 * season zero mark as an extra's (`Show - Special 01..09`, `Show - SP1..SP7`, `Show - S00E01..S00E02`), when that tier holds exactly the
 * extra's count of files, all bearing one name, the parent having no other extra out by the torrent (`extras`, known): the tier is the
 * extra's run, and the file stating the wanted number in it is the wanted episode (`Pandora Hearts - Special 01` of `Pandora Hearts
 * Specials`, 9 episodes, in the parent's 25 + 9 pack). The run beside it bears the parent's name (`parentPackLoneExtra`). Its doubts of
 * whose name it bears and which extra it is (`PARENT_PACK_SETTLES`, an extra's marker), an episode its reading leaves unstated by the
 * marker's number, and the parent's numbering read against it (`wrong_episode`) are settled; any other conflict or doubt stays.
 * Returns the settled verification, else null.
 */
function parentPackKindTier (target, verification, index, paths, published) {
  const count = Number(target?.episodes)
  const wanted = Number(target?.nextEpisode)
  if (!verification || !targetIsExtra(target) || !(count > 1) || !(wanted >= 1 && wanted <= count)) return null
  const parents = relatedOf(target).filter((relation) => ['PREQUEL', 'PARENT'].includes(relation?.relationType) && serialFormat(relation))
  if (parents.length !== 1 || !Array.isArray(parents[0].extras)) return null
  if (parents[0].extras.some((extra) => Number(extra?.id) !== Number(target?.anilistId) && !premieredAfter(extra, published))) return null
  const root = torrentRootFolder(paths)
  const below = (at) => root && paths[at].startsWith(`${root}/`) ? paths[at].slice(root.length + 1) : paths[at]
  const pack = extraParentPack(paths, below, [wanted], target)
  if (!pack || pack.tierKind > 1 || pack.tier.length !== count || pack.chosen.length !== 1 || pack.chosen[0] !== index) return null
  if (new Set(pack.tier.map((at) => packFileBase(paths[at]))).size !== 1) return null
  const run = pack.plain.filter((at) => !pack.tier.includes(at) && extraNotedPath(below(at), target) !== 'name')
  const runNames = new Set(run.map((at) => packFileBase(paths[at])))
  const runName = [...runNames][0]
  const parentNames = (parents[0].titles || []).filter(namesAWork).map(foldAlnum).filter((name) => name.length >= 3)
  if (runNames.size !== 1 || !runName || !parentNames.some((name) => runName.startsWith(name) &&
    /^(?:v\d|tv|bd|dvd|hd|remaster(?:ed)?)*$/.test(runName.slice(name.length)))) return null
  const readings = [verification.pathVerification, verification.basenameVerification, verification.contextualVerification].filter(Boolean)
  const settles = (doubt) => PARENT_PACK_SETTLES.has(doubt) || doubt === 'unproven_extra_marker'
  if (![verification, ...readings].every((item) => (item.conflicts || []).every((conflict) => conflict === 'wrong_episode') &&
    (item.uncertainties || []).every(settles)) || !(readings.some((reading) => reading.matchedAlias) || packFileBase(paths[index]) === runName ||
    [verification, ...readings].some((item) => item?.matchedAlias))) return null
  const settle = (reading) => reading && { ...reading, verdict: 'verified', conflicts: [], uncertainties: [],
    evidence: [...(reading.evidence || []).filter((value) => value !== 'missing_explicit_episode'), 'parent_pack_kind_tier'] }
  return { ...verification, verdict: 'verified', conflicts: [], uncertainties: [], pathVerification: settle(verification.pathVerification),
    basenameVerification: settle(verification.basenameVerification), contextualVerification: settle(verification.contextualVerification) }
}

/**
 * The one selected video of a torrent filed in the extra's place among its parent's TVDB specials (`parentSlotFileIndex`: `True Tears -
 * S00E09` for the Raigomaru special): the slot says which extra it is. Its doubts of whose name it bears and which extra it is
 * (`PARENT_PACK_SETTLES`, an extra's marker), and the slot's number read as the extra's episode (`wrong_episode`), are settled; any other
 * conflict or doubt stays. Where another doubt stays, the slot's number still names no other episode: the file is unproven, not
 * contradicted. Returns the settled (or unproven) verification, else null.
 */
function parentPackSlot (target, verification, index, paths, packNames = []) {
  if (!verification || parentSlotFileIndex(target, paths, packNames) !== index) return null
  const readings = [verification.pathVerification, verification.basenameVerification, verification.contextualVerification].filter(Boolean)
  if (![verification, ...readings].every((item) => (item.conflicts || []).every((conflict) => conflict === 'wrong_episode'))) return null
  const settles = (doubt) => PARENT_PACK_SETTLES.has(doubt) || doubt === 'unproven_extra_marker'
  if (![verification, ...readings].every((item) => (item.uncertainties || []).every(settles))) {
    const open = (reading) => reading && { ...reading, conflicts: [], verdict: reading.verdict === 'contradicted' ? 'ambiguous' : reading.verdict }
    return { ...open(verification), pathVerification: open(verification.pathVerification), basenameVerification: open(verification.basenameVerification),
      contextualVerification: open(verification.contextualVerification) }
  }
  const settle = (reading) => reading && { ...reading, verdict: 'verified', conflicts: [], uncertainties: [],
    evidence: [...(reading.evidence || []).filter((value) => value !== 'missing_explicit_episode'), 'parent_tvdb_slot'] }
  return { ...verification, verdict: 'verified', conflicts: [], uncertainties: [], parentSlot: true,
    pathVerification: settle(verification.pathVerification), basenameVerification: settle(verification.basenameVerification),
    contextualVerification: settle(verification.contextualVerification) }
}

const GENERIC_TITLE_WORDS = new Set([
  'a', 'an', 'the', 'anime', 'animation', 'episode', 'episodes', 'film', 'movie',
  'ova', 'oad', 'ona', 'part', 'season', 'series', 'special', 'specials', 'tv'
])

function normalizeReleaseBrackets (value) {
  return String(value || '').replace(/[「『]/g, '[').replace(/[」』]/g, ']')
}
const PINYIN_DIGITS = ['yi', 'er', 'san', 'si', 'wu', 'liu', 'qi', 'ba', 'jiu', 'shi']
/**
 * A release's installment words in the one form every reader reads (resolve's too): a cour by its ordinal (`Show 2nd Cour - 01` is
 * `Show Cour 2 - 01`), a season in pinyin (`Di Er Ji`, 第二季, is `Season 2`); not words an own title spells after the line's own word
 * before them (`Lantern Di Er Ji` keeps them; `Vanitas no Karte 2nd Cour` is typeset though a catalog alias spells `Vanitas no Carte 2nd
 * Cour`: that title is another spelling of the name, and as written the line would match neither).
 */
export function releaseTypeset (value, target) {
  const line = String(value || '')
  if (!/cour|\bdi\b/i.test(line)) return line
  const own = allTargetTitles(target).map(foldAlnum)
  const kept = (/** @type {string} */ words, /** @type {number} */ offset) => {
    const before = /([\p{L}\p{N}]+)[\s._-]*$/u.exec(line.slice(0, offset))?.[1] || ''
    return own.some((title) => title.includes(foldAlnum(`${before}${words}`)))
  }
  return line.replace(/\b(\d{1,2})(?:st|nd|rd|th)([\s._-]+)cour\b/gi, (words, n, gap, offset) => kept(words, offset) ? words : `Cour${gap}${n}`)
    .replace(/\bdi([\s._-]+)(yi|er|san|si|wu|liu|qi|ba|jiu|shi)[\s._-]+ji\b/gi, (words, gap, n, offset) => kept(words, offset) ? words : `Season${gap}${PINYIN_DIGITS.indexOf(n.toLowerCase()) + 1}`)
}

const SEASON_ORDINALS = { first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th' }
function normalizeSeasonOrdinals (value) {
  return String(value || '').replace(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?=\s+season\b)/gi,
    word => SEASON_ORDINALS[word.toLowerCase()])
}
/**
 * A name glued to the installment it closes (`danmachi5 - 07`) spells the name and the number apart (`danmachi 5`): only when
 * the letters are an own title's whole name without its season words and the number is the target's own installment.
 */
function splitGluedInstallment (title, target) {
  const installment = benchmarkSeasonHint(target)
  if (!(installment >= 2)) return title
  return title.replace(/(^|[\s\])])([A-Za-z]{4,})0*(\d{1,2})(?=\s+[-–—]\s+\d)/g, (whole, lead, name, number) =>
    Number(number) === installment && allTargetTitles(target).some((alias) => foldAlnum(stripSeasonWords(alias).body) === foldAlnum(name))
      ? `${lead}${name} ${number}` : whole)
}

// A film's line setting its film word apart from a title of its own (`Show Movie 20 - Subtitle` for `Show: Subtitle`, `Eiga
// Show - Movie`): the word is the format's. A film number other than the one its own titles state, or a film word joined to
// other contents (`Show Movie + OVA`), is left alone.
const FILM_PIECE = String.raw`(?:(?:the\s+)?movie(?:\s+0*\d{1,2})?|\(\s*movie\s*\))`
// Per target, as `ownSpelling`: every reader of a release's names typesets the same lines again.
const filmTypographyCache = new WeakMap()
export function filmTypography (title, target) {
  if (formatOf(target) !== 'MOVIE' || !/\b(?:movie|eiga|gekijou?ban)\b/i.test(title)) return title
  let cache = filmTypographyCache.get(target)
  if (!cache) filmTypographyCache.set(target, cache = new Map())
  if (!cache.has(title)) {
    if (cache.size >= 4000) cache.clear()
    cache.set(title, filmTypographyUncached(title, target))
  }
  return cache.get(title)
}
function filmTypographyUncached (title, target) {
  // Literal own titles only, none a head a related work's name runs on from (`Show` of the series `Show: Subtitle`).
  const owns = literalTitles(target)
  const related = relatedTitleList(target).map(foldAlnum)
  const numbers = owns.flatMap((own) => { const n = /\bmovie\s+0*(\d{1,2})\b/i.exec(own)?.[1]; return n ? [Number(n)] : [] })
  const gap = String.raw`(?:[^\p{L}\p{N}]+|[^\p{L}\p{N}]+${FILM_PIECE}[^\p{L}\p{N}]+)`
  for (const own of owns) {
    // Nor one holding a film word or a numbered part of its own (`Fate/stay night [Heaven's Feel] III. spring song`): its lines
    // spell the part as they please, and are read as written.
    const words = /\b(?:movie|eiga|gekijou?ban)\b/i.test(own) || NUMBERED_PART.test(own) || !isStrongAlias(own) || related.some((title) => title.startsWith(foldAlnum(own)))
      ? null : own.match(/[\p{L}\p{N}]+/gu)
    if (!words || words.length < 2) continue
    const re = new RegExp(String.raw`^((?:\s*\[[^\]]*\])*\s*)((?:eiga|gekijou?ban)\s+)?${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(gap)}` +
      String.raw`(\s*[-–—:]?\s*${FILM_PIECE})?(?![\p{L}\p{N}])(?!\s*[+&])`, 'iu')
    const match = re.exec(title)
    // A film word only leading the line (`Gekijouban Show`) leaves the title as written: nothing to set apart.
    const spelled = match?.[0].slice(match[1].length + (match[2] || '').length)
    // Nor one spelling another work's literal title as written (`Gintama the Final Movie`, a title of the 2013 film).
    if (!spelled || !/\bmovie\b/i.test(spelled) || related.includes(foldAlnum(spelled))) continue
    const number = /\bmovie\s+0*(\d{1,2})\b/i.exec(spelled)?.[1]
    if (number && numbers.length && !numbers.includes(Number(number))) continue
    // A film number closing an own title (`Twilight AXIS Movie 2`, `Dragon Ball Z - Kono Yo de Ichiban Tsuyoi Yatsu - Movie 2`)
    // counts the films of the name or of the franchise: one the film does not answer to (`ownMovieCounts`) is another film's.
    const closing = /\bmovie\s+0*(\d{1,2})\b/i.exec(match[3] || '')?.[1]
    if (closing && !ownMovieCounts(target).includes(Number(closing))) continue
    // The line keeps its own closing punctuation (`Smile Precure! Movie: ... Chiguhagu! [BD]`): the own title's is not added to it.
    return match[1] + own.replace(/[^\p{L}\p{N}]+$/u, '') + title.slice(match[0].length)
  }
  return title
}
const FILM_COUNT = /\bmovie\)?\s*0*(\d{1,2})\b(?!\s*[-~&+,]\s*\d)/gi
const filmCounts = (text) => [...String(text || '').matchAll(FILM_COUNT)].map((m) => Number(m[1]))
/**
 * The film counts a film answers to: those its own titles state, ani.zip's absolute and TVDB's number of it (`Movie 2`, S01E02).
 * TVDB's number is the film's place in a season (Takagi-san's film is `S00E02`; a series' film filed as `S08E01` among its TV
 * episodes), a count only where the films before it (`chainEpisodes`) agree (`Movie 3` after two films, S00E03). A film placed
 * among its serial parent's films (`parentFilmPlace`) counts by that place: the catalogue's own numbers of it are another order's.
 */
const ownFilmCounts = (target) => [...literalTitles(target).flatMap(filmCounts), ...(parentFilmPlace(target) ? [] : [Number(target?.absoluteEpisode),
  Number(target?.mappedEpisode) === Number(target?.chainEpisodes) + 1 ? Number(target?.mappedEpisode) : null])]
  .filter((n) => n > 0)
/** The film counts a `Movie N` line may state for a film: its own (`ownFilmCounts`) and its place among its serial parent's films. */
const ownMovieCounts = (target) => [...ownFilmCounts(target), parentFilmPlace(target)].filter((n) => n > 0)
const NUMBERED_PART = /(?:^|[\s\]])(?:[IVX]{1,4}|\d{1,2})\.(?=\s|$)|\b(?:part|chapter|vol(?:ume)?)\s*(?:\d{1,2}|[ivx]{1,4})\b/i

/**
 * Romanized spellings of one word (`Illya`/`Ilya`, `Kyoujin`/`Kyojin`, `shi`/`si`, `SK Eight`/`SK8`): marks off, a number word as
 * its digit, a letter's name as the letter, Hepburn as Kunrei, `m` before a labial as `n`, `ou` as `o`, `ei` past a word's first syllable as
 * `e` (`Bouei`/`Boue`; `Rei` is no `Re`) and every doubled letter single.
 */
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
// A letter's Japanese name is the letter (`Pii-chan` for `P-chan`).
const romanizedWordUncached = (word) => NUMBER_WORDS.includes(word) ? String(NUMBER_WORDS.indexOf(word)) : word === 'wo' ? 'o' : /^[bdpt]ii$/.test(word) ? word[0] : word
  .replace(/tsu/g, 'tu').replace(/shi/g, 'si').replace(/chi/g, 'ti').replace(/sh/g, 'sy').replace(/ch/g, 'ty').replace(/fu/g, 'hu')
  .replace(/ji/g, 'zi').replace(/j/g, 'zy').replace(/m(?=[bpm])/g, 'n').replace(/ou/g, 'o').replace(/(?<=\p{L}{2})ei/gu, 'e').replace(/([a-z])\1+/g, '$1')
// A pure function of the word, asked for the same words of a line and a name over and over (`spellingAlignment`).
const romanizedWordCache = new Map()
const romanizedWord = (word) => {
  let folded = romanizedWordCache.get(word)
  if (folded === undefined) {
    if (romanizedWordCache.size >= 50000) romanizedWordCache.clear()
    romanizedWordCache.set(word, folded = romanizedWordUncached(word))
  }
  return folded
}
/** Each word romanized on its own (`Days S3` is no `Days 3`), run together. */
const romanizedFold = (words) => words.map(romanizedWord).join('')
const spellingWords = (text) => [...String(text || '').matchAll(/[\p{L}\p{N}]+/gu)]
  .map((m) => ({ word: m[0].normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US'), start: m.index, end: m.index + m[0].length,
    tagged: /\[[^\]]*$/.test(String(text).slice(0, m.index)) }))
const ROMAN_WORD = /^[ivx]+$/
const SPELLING_FIXED_WORD = /^(?:season|part|cour|movie|film|special|specials|ova|oad|ona|final|recap|tv|shin|zoku|kan|hen)$/
/**
 * The romanization distance of two words, 3 standing for anything more than 2: a letter dropped, added or set for a vowel counts
 * one (`Russia`/`Rossiya`, `Fundo`/`Funnu`), and so does a consonant voiced or unvoiced (`Kamigakushi`/`Kamikakushi`); a consonant
 * for another is no romanization (`Slayer` is no `Slave`).
 */
const VOWEL = /[aeiou]/
/** One consonant typed for another inside a word of six letters or more (`Skukufuku` for `Shukufuku`), its ends as written. */
const consonantTypo = (a, b) => a.length === b.length && a.length >= 6 && a[0] === b[0] && a.at(-1) === b.at(-1) &&
  [...a].filter((letter, i) => letter !== b[i]).length === 1 && [...a].every((letter, i) => letter === b[i] || (/[a-z]/.test(letter + b[i]) && !VOWEL.test(letter + b[i])))
const VOICED = new Set(['kg', 'gk', 'sz', 'zs', 'td', 'dt', 'hb', 'bh', 'hp', 'ph', 'bp', 'pb'])
function editDistanceUpTo2 (a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : VOWEL.test(a[i - 1] + b[j - 1]) || VOICED.has(a[i - 1] + b[j - 1]) ? 1 : 2))
    }
    if (Math.min(...next) > 2) return 3
    row = next
  }
  return Math.min(row[b.length], 3)
}

/**
 * How a line's leading words spell a name's words: each run of one to three words the same letters (`Go Go` for `GoGo`), or
 * the same romanized (`romanizedFold`; numbers and Roman numerals as written), and at most one run of one or two words a
 * respelling of the name's (`Fundo`/`Funnu`, `Russia`/`Rossiya`, `Pretty Cure`/`Precure`): five letters or more each, opening
 * alike, two edits apart romanized (one where as long: `Revelation` is no `Revolution`), of words of three letters or more, none shared at its ends, none a number, an installment
 * or format word, in a tag or a word the target's titles spell as written, the name's other words no shorter. Returns how many
 * of the line's words the name covers and whether it was spelled other than as written, or null.
 * @param {Array<{word: string}>} line
 * @param {string[]} name
 * @param {Set<string>} [spelled] the words the target's titles spell
 */
function spellingAlignment (line, name, spelled = new Set()) {
  const fixed = (words) => words.some((word) => ROMAN_WORD.test(word) || /\d/.test(word) || NUMBER_WORDS.includes(word) || SPELLING_FIXED_WORD.test(word) || GENERIC_TITLE_WORDS.has(word))
  const digits = (words) => romanizedFold(words).replace(/\D+/g, ' ').trim()
  const numbered = (words) => words.map((word) => NUMBER_WORDS.includes(word) ? String(NUMBER_WORDS.indexOf(word)) : word).join('')
  const failed = new Set()
  const walk = (i, j, edited, respelled) => {
    if (j === name.length) return { length: i, respelled }
    if (failed.has(`${i} ${j} ${edited}`)) return null
    const steps = []
    for (let a = 1; a <= 3 && i + a <= line.length; a++) {
      for (let b = 1; b <= 3 && j + b <= name.length; b++) {
        const ours = line.slice(i, i + a).map((w) => w.word); const theirs = name.slice(j, j + b)
        const same = ours.join('') === theirs.join('')
        const x = romanizedFold(ours); const y = romanizedFold(theirs)
        // Run apart differently, only by a number word (`SK8` for `SK Eight`): `Shiyou ka` is no `Shiyokka`.
        const folded = !same && x === y && digits(ours) === digits(theirs) && !ours.concat(theirs).some((word) => ROMAN_WORD.test(word)) &&
          (a === b || numbered(ours) === numbered(theirs))
        const edit = !same && !folded && !edited && a <= 2 && b <= 2 && !fixed(ours) && !fixed(theirs) && !line.slice(i, i + a).some((w) => w.tagged) &&
          !ours.some((word) => spelled.has(word)) &&
          ours.join('').length >= 5 && theirs.join('').length >= 5 && ours.concat(theirs).every((word) => word.length >= 3) && ours[0] !== theirs[0] && ours.at(-1) !== theirs.at(-1) && x[0] === y[0] &&
          (editDistanceUpTo2(x, y) <= (x.length === y.length ? 1 : 2) || (a === 1 && b === 1 && name.length >= 3 && consonantTypo(x, y))) &&
          name.filter((_, k) => k < j || k >= j + b).join('').length >= theirs.join('').length
        if (same || folded || edit) steps.push({ a, b, same, edit })
      }
    }
    // Words spelled alike first, a respelling last.
    for (const { a, b, same, edit } of steps.sort((p, q) => p.edit - q.edit)) {
      const rest = walk(i + a, j + b, edited || edit, respelled || !same)
      if (rest) return rest
    }
    failed.add(`${i} ${j} ${edited}`)
    return null
  }
  return walk(0, 0, false, false)
}

const ownSpellingCache = new WeakMap()
/**
 * A line naming an own title in another romanization (`Fate Kaleid Liner Prisma Ilya - 10`, `Nanatsu no Taizai - Fundo no
 * Shinpan - 05`, `Yes! Pretty Cure 5 GoGo! 36`, `SK8 - 07` for `SK Eight`) spells that title: the line is read with the own
 * title in its place, as one whose head a related work's other name spells (`Kindaichi Case Files R`). Not when a related
 * work's title covers as much of the line (`Sword Art Online` beside `Sword Art Offline`).
 */
export function ownSpelling (title, target) {
  if (!target || typeof target !== 'object') return title
  let cache = ownSpellingCache.get(target)
  if (!cache) ownSpellingCache.set(target, cache = new Map())
  if (!cache.has(title)) cache.set(title, respelledOwnTitle(title, target))
  return cache.get(title)
}
/** The names `ownSpelling` reads a line against: the target's own (`as` the title to write) and its related works'. */
const spellingNameCache = new WeakMap()
function spellingNames (target) {
  if (spellingNameCache.has(target)) return spellingNameCache.get(target)
  const latin = (name) => latinProjection(name) == null && spellingWords(name).length > 0
  const words = (name) => spellingWords(name).map((w) => w.word)
  const owns = literalTitles(target).filter(latin)
  // An own title opening with a related work's name, spelled with another name of that work (`Kindaichi Case Files R` for
  // `Kindaichi Shounen no Jikenbo R`, the series' `Kindaichi Shounen no Jikenbo (TV)` being `Kindaichi Case Files` too).
  // Words past a head that name a work of their own (`R`), not only a year, count or kind (`(2023)`, `Movie`).
  const namesWork = (rest) => words(rest.replace(/\([^()]*\)/g, ' ')).some((word) => /^\p{L}+$/u.test(word) && !ROMAN_WORD.test(word) &&
    !SPELLING_FIXED_WORD.test(word) && !GENERIC_TITLE_WORDS.has(word))
  const headed = relatedOf(target).flatMap((relation) => {
    const names = [...new Set(titlesOf(relation).filter(latin).map((name) => String(name).replace(/\s*\([^()]*\)\s*$/, '').trim()).filter(latin))]
    return owns.flatMap((own) => names.flatMap((head) => {
      const ownWords = spellingWords(own); const headWords = words(head)
      if (headWords.length >= ownWords.length || !headWords.every((w, k) => ownWords[k].word === w)) return []
      const rest = own.slice(ownWords[headWords.length].start)
      // The own title's words past the head name a work of their own (`R`), not only a year, count or kind (`(2023)`, `Movie`); or
      // they are only the extra's own kind word on a parent's name (`MGX OVA` for the OVA of `MGX` = `Nazo no Kanojo X`), whose
      // era and ownership the extra's name checks (`franchiseFormatName`) weigh as they do the synonym's.
      const ownKindOnly = relation?.relationType === 'PARENT' && OWN_FORMAT_WORD[formatOf(target)] &&
        words(rest).length === 1 && OWN_FORMAT_WORD[String(target.format).toUpperCase()].test(rest)
      if (!ownKindOnly && !namesWork(rest)) return []
      return names.filter((other) => words(other).join(' ') !== headWords.join(' '))
        .map((other) => ({ words: words(`${other} ${rest}`), as: own, headed: true, ...(ownKindOnly ? { kindOf: Number(relation.id) } : {}) }))
    }))
  })
  // An own title `Head: Subtitle` spelled with the head of another own title (`Kuroko no Basket Would You Like To Chat` for
  // `Kuroko's Basketball: Would You Like To Chat`, the extra being `Kuroko no Basket: Oshaberi Demo Shimasen ka` too), an extra's
  // with a kind word put between (`Kuroko no Basket Special Would You Like To Chat`); the subtitle a name of its own, as above.
  const split = (own) => /^(.*?\p{L}.*?)\s*[:：]\s+(?=\S)/u.exec(own)
  // Each `Head: Subtitle` title cut at its colon: its head and what the head leaves out.
  const cuts = (titles) => titles.map((title) => ({ title, m: split(title) })).filter(({ title, m }) => m && latin(m[1].trim()) && words(m[1]).join('').length >= 4)
    .map(({ title, m }) => ({ head: m[1].trim(), rest: title.slice(m[0].length) }))
  const heads = cuts(owns)
  // An extra's own kind word, or one its own titles carry (`Kuroko no Basket OVA Would You Like To Chat` for the special also
  // titled `Kuroko's Basketball: OVA 2`): the subtitle names the work; another kind word names another work (`Show OVA Subtitle`
  // for the special `Show: Subtitle`), two in a row none (`unproven_work_kind`).
  const format = formatOf(target)
  const kinds = ['OVA', 'SPECIAL'].includes(format)
    ? ['', ...['ova', 'oad', 'special'].filter((kind) => (format === 'SPECIAL' ? kind === 'special' : kind !== 'special') || owns.some((own) => words(own).includes(kind)))]
    : ['']
  const relatedWords = relatedTitleList(target).filter(latin).map(words)
  // A numeral or a season word naming the season (`II`, `Season 2`, `S2`).
  const installmentWords = (text) => words(text).filter((word) => /^(?:ii|iii|iv|vi|vii|viii|ix|season|s\d{1,2})$/.test(word))
  // One head crossed with another title's subtitle, unless that leaves out a season the head's title or the other one states while
  // another work's title carries that subtitle without it (`Show: Sub Season 2` and `Show 2: Arc` give no `Show Arc` beside the
  // first season's `Show: Arc`).
  const crossings = (cut, titles, others) => titles.flatMap(({ head, rest }) => {
    const sub = words(rest)
    const lost = installmentWords(`${cut.rest} ${head}`).filter((word) => others.some((title) => sub.every((w) => title.includes(w)) && !title.includes(word)))
    return kinds.map((kind) => words(`${cut.head} ${kind} ${rest}`)).filter((name) => !lost.some((word) => !name.includes(word)))
  })
  // A related work's own names crossed so (`Show: Arc` and `Show Alt: Subtitle`, as `Show Arc`): that work's spelling, never the target's.
  const ownWords = owns.map(words)
  const relatedCrossed = new Set(relatedOf(target).flatMap((relation) => {
    const own = cuts(titlesOf(relation).filter(latin))
    return own.flatMap((cut) => crossings(cut, own, ownWords).map((name) => name.join(' ')))
  }))
  const crossed = owns.flatMap((own) => {
    const m = split(own)
    const rest = m && own.slice(m[0].length)
    if (!rest || !namesWork(rest)) return []
    // Not a spelling a related work's name runs into past the head (`SPY×FAMILY CODE White` of the film `SPY×FAMILY CODE: White`), nor
    // one a related work's own names cross to.
    return heads.flatMap((cut) => crossings(cut, [{ head: m[1], rest }], relatedWords).map((name) => ({ words: name, as: own, headed: true, head: words(cut.head).length })))
      .filter((name) => name.words.join(' ') !== words(own).join(' ') && !relatedCrossed.has(name.words.join(' ')) &&
        !relatedWords.some((other) => other.length > name.head && other.length <= name.words.length && other.every((word, k) => name.words[k] === word)))
      .map(({ head, ...name }) => name)
  })
  // A serial prequel numbering the franchise under a subtitle no title of the target carries (`Show: Familia Myth III`): that
  // subtitle with the target's own numeral after its head (`Show - Familia Myth IV` for `Show IV: Arc`) names the target.
  const numeralOf = (text) => /\s([ivx]{1,4}|\d{1,2})\s*$/i.exec(String(text))?.[1]
  const franchised = relatedOf(target).filter(serialPrequel)
    .flatMap((relation) => titlesOf(relation).filter(latin)).flatMap((title) => {
      const m = split(title)
      const rest = m ? title.slice(m[0].length).trim() : ''
      const numeral = numeralOf(` ${rest}`)
      const sub = numeral ? rest.slice(0, -numeral.length).trim() : ''
      if (!sub || !(canonicalTitle(title).season > 1) || owns.some((own) => ` ${words(own).join(' ')} `.includes(` ${words(sub).join(' ')} `))) return []
      return owns.flatMap((own) => {
        const head = (split(own)?.[1] || own).trim()
        const ownNumeral = numeralOf(head)
        return ownNumeral && canonicalTitle(head).season === benchmarkSeasonHint(target) && canonicalTitle(head).season > canonicalTitle(title).season
          ? [{ words: words(`${head.slice(0, -ownNumeral.length)} ${sub} ${ownNumeral}`), as: own, headed: true }] : []
      })
    })
  // Every spelling the target answers to as written (its search titles too) is read first: a line spelling one is not respelled.
  const written = allTargetTitles(target).filter(latin).map((name) => ({ words: words(name), as: null }))
  // A title's main name (`mainTitle`: `Show` of `Show: Subtitle`) is a name of it too, one only respelled; and a name is spelled
  // with its possessive left off (`Lord El-Melloi II Case Files` for `Lord El-Melloi II's Case Files`), a respelling of it.
  const withHeads = (list) => [...list.map((name) => ({ name })), ...list.map(mainTitle).filter((name) => name && latin(name)).map((name) => ({ name, head: true }))]
  const unpossessive = (name) => String(name).replace(/(\p{L})['’`]s(?![\p{L}\p{N}])/gu, '$1')
  const readings = ({ name, head }, as) => [{ words: words(name), as, head }, ...(unpossessive(name) !== name ? [{ words: words(unpossessive(name)), as: as ?? name, respell: true }] : [])]
  const names = { own: [...withHeads(owns).flatMap((x) => readings(x, x.name)), ...written, ...headed, ...crossed, ...franchised], spelled: new Set(written.flatMap((name) => name.words)),
    related: withHeads(relatedTitleList(target).filter(latin)).flatMap((x) => readings(x, null)) }
  spellingNameCache.set(target, names)
  return names
}
/**
 * `loose` (a package's name, read for the work it holds, not for an episode): the own title may close on a number and the name
 * run on past it in words (`Mob Psychou 100 2&3/`, `Tate no Yusha no Nariagari Season 3 IV/`).
 */
function respelledOwnTitle (title, target, loose = false) {
  const lead = /^(?:\s*\[[^\]]*\]|\s*\([^)]*\))*[\s._-]*/.exec(title)[0]
  const line = spellingWords(title.slice(lead.length)).slice(0, 24)
  if (!line.length) return title
  const names = spellingNames(target)
  // The name covering most of the line, one spelled as written before one respelled.
  const best = (list) => list.map((name) => ({ ...name, at: spellingAlignment(line, name.words, names.spelled) }))
    .filter((x) => x.at && !(x.head && !x.at.respelled)).sort((p, q) => q.at.length - p.at.length || (p.at.respelled || !!p.headed || !!p.respell) - (q.at.respelled || !!q.headed || !!q.respell))[0] || null
  const own = best(names.own)
  if (!own?.as || (!own.at.respelled && !own.headed && !own.respell)) return title
  // A related work's name of the same words is the name the line spells either way.
  const rival = best(names.related.filter((name) => name.words.join(' ') !== own.words.join(' ')))
  if (rival && rival.at.length >= own.at.length) return title
  // Nor a name closing on a bare number (`Teekyuu 9`, of `Teekyu 9`): the number may be the line's episode.
  if (!loose && /^\d+$/.test(line[own.at.length - 1].word)) return title
  const end = lead.length + line[own.at.length - 1].end
  // Nor one the line's name runs on past in words (`Oshaberi Shiyou ka` is no `Oshaberi Shiyokka`); a file's extension is none.
  if (!loose && /^[\s._]*\p{L}/u.test(title.slice(end).replace(/^\.(?:mkv|mp4|avi|m4v|webm|wmv|ts|ogm)$/i, ''))) return title
  // In the line's own word separator (`Yes.Pretty.Cure.5.Go.Go!.36`, `Prisma_Ilya_-_10`).
  const spelled = title.slice(lead.length + line[0].start, end)
  // Nor a name another work answers to as written (`Demon Slayer`): the line names that work.
  // (The parent a kind word is put on, `MGX OVA`, answers to its name without that word.)
  if (ownershipReadings(spelled).some((c) => (sharedNameIndex().get(ownershipKey(c)) || []).some((row) => row.id !== Number(target.anilistId) &&
    !(own.kindOf && row.id === own.kindOf)))) return title
  const separator = !/\s/.test(spelled) && /^[._]/.exec(spelled.replace(/^[\p{L}\p{N}]+/u, ''))?.[0]
  const name = own.as.replace(/[^\p{L}\p{N}]+$/u, '')
  return title.slice(0, lead.length) + (separator ? name.replace(/\s+/g, separator) : name) + title.slice(end)
}

function sourceReleaseTypography (value, target, respell = true) {
  const typed = filmTypography(splitGluedInstallment(normalizeReleaseBrackets(releaseTypeset(value, target)), target), target)
  const title = respell ? ownSpelling(typed, target) : typed
  return sourceBoundTargets.has(target) ? normalizeSeasonOrdinals(title.replace(/_/g, ' ')) : title
}

function titleWords (title) {
  return String(title || '')
    .toLocaleLowerCase('en-US')
    .match(/[\p{L}\p{N}]+/gu)?.filter((word) => !GENERIC_TITLE_WORDS.has(word)) || []
}

/** A literal alias is strong enough to be identity evidence, not merely a search stem. */
function isStrongAlias (title) {
  const key = foldAlnum(title)
  const words = titleWords(title)
  const informative = words.filter((word) => /[\p{L}]/u.test(word) && word.length >= 3)
  return key.length >= 12 || (key.length >= 8 && (informative.length >= 2 ||
    words.filter((word) => /[\p{L}]/u.test(word) && word.length >= 2).length >= 3))
}

// The list alias-ownership ledger the target builders attach as `aliasOwners`.
export { aliasOwnershipIndex, aliasOwnersFor, listAliasOwnershipIndex } from './aliasOwnership.js'

function targetAliases (target) {
  const raw = literalTitles(target)
  const seen = new Set()
  const out = []
  // A title mixing scripts matches a line through its Latin letters alone (`Macross Δ` as `Macross`, `<kanji> KINGDOM` as `Kingdom`).
  // That projection is identity only when it is a strong name on its own or another all-Latin title of the target spells it too; a
  // short one-word fold is the name of other works far more often than of this one.
  const latinKeys = new Set([...raw, ...titlesOf(target)].filter((value) => latinProjection(value) == null)
    .map(foldAlnum).filter(Boolean))
  for (const value of raw) {
    const title = String(value || '').trim()
    const key = foldAlnum(title)
    if (!key || seen.has(key)) continue
    const projected = latinProjection(title) != null
    const proves = (text, folded) => folded.length >= 2 && (!projected || latinKeys.has(folded) || isStrongAlias(text))
    seen.add(key)
    let body = stripSeasonWords(title).body || title
    // A bare sequel digit is season syntax only with a frozen season fact and
    // another literal catalog alias spelling that season explicitly.
    const season = Number(target?.seasonHint)
    if (body === title && season > 1 && raw.some(value => stripSeasonWords(value).season === season)) {
      body = title.replace(new RegExp(`\\s+${season}$`), '').trim()
    }
    const bodyKey = foldAlnum(body)
    // Any name of two or more characters proves identity; whether another work answers to
    // it too is the ownership check's question, not the name's length (but see `proves`).
    out.push({ title, key, body, bodyKey, strong: proves(title, key), bodyStrong: proves(body, bodyKey) })
  }
  // The subtitle a head spells out (`Da Capo III` of `D.C.III: Da Capo III`), unless a related work's title runs on past it or is it
  // without a kind word (`Giant Robo` of `GR: Giant Robo` beside `Giant Robo THE ANIMATION: ...`).
  const spelled = raw.map(spelledOutTitle).filter((name) => name && !relatedTitleList(target).some((title) => {
    const [r, c] = [canonicalTitle(title), canonicalTitle(name)]
    return r.base.startsWith(c.base) && (r.base !== c.base || (r.season === c.season && !r.formatted))
  }))
  for (const title of [...ownMainTitles(target), ...titleOpenings(target), ...spelled, ...(inspectionEra().identityFixes ? ampersandSpellings(raw) : [])]) {
    const key = foldAlnum(title)
    if (key.length < 4 || seen.has(key)) continue
    seen.add(key)
    const body = stripSeasonWords(title).body || title
    out.push({ title, key, body, bodyKey: foldAlnum(body), strong: true, bodyStrong: foldAlnum(body).length >= 4, derived: true })
  }
  return out
}

/**
 * An own title with a word another own title glues with `&` (`XY&Z` of `Pocket Monsters XY&Z`) written joined (`Pokémon XYZ`),
 * spelled with the glyph (`Pokémon XY&Z`): the same name, which folds apart because `&` reads `and`.
 * @param {string[]} titles
 */
function ampersandSpellings (titles) {
  const glued = new Map()
  for (const title of titles) {
    for (const m of String(title || '').matchAll(/(?<![\p{L}\p{N}])([\p{L}\p{N}]+)&([\p{L}\p{N}]+)(?![\p{L}\p{N}&])/gu)) glued.set(foldAlnum(m[1] + m[2]), m[0])
  }
  if (!glued.size) return []
  return titles.map((title) => String(title || '').replace(/[\p{L}\p{N}]+/gu, (word) => glued.get(foldAlnum(word)) ?? word))
    .filter((spelled, i) => spelled !== String(titles[i] || ''))
}

/**
 * The names of a later season's direct serial prequel that name the target with the target's season stated beside them
 * (`Ijiranaide, Nagatoro-san S2` for `Ijiranaide, Nagatoro-san 2nd Attack`, TVDB's season 2): those stating no season of their
 * own and that one of the target's own names runs on from, when no related work's title states that season of them, and a
 * year only when the line states it. Alone they name the prequel.
 */
export function prequelSeasonNames (target, line, season = Number(target?.seasonHint), published = null) {
  if (!(season > 1) || targetIsExtra(target) || !serialFormat(target)) return []
  // Not by a work that premiered after the line went out.
  const claimed = new Set(relatedOf(target).filter((relation) => !premieredAfter(relation, published)).flatMap((relation) => relation?.titles || []).map(canonicalTitle)
    .filter((c) => c.season === season).map((c) => c.base))
  // A prequel's title stating its own season before a subtitle names the franchise by what leads its season words
  // (`MOONLIGHT MILE` of `MOONLIGHT MILE 1st Season -Lift off-`).
  const lead = (title) => canonicalTitle(title).season != null ? /^(.+?)\s+(?:\d+(?:st|nd|rd|th)\s+season|season\s*\d+)\s*[-:~]\s*\S/i.exec(title)?.[1] || title : title
  // One the target's own names run on from (`Ijiranaide, Nagatoro-san` of `… 2nd Attack`), or another name of such a prequel
  // (`Komi-san wa, Comyushou desu.` beside `Komi-san wa, Komyushou desu.`); not a franchise word inside another name
  // (`Monogatari` beside `Nisemonogatari`).
  const runsOn = (title) => (target.rawSearchTitles || []).some((own) => canonicalTitle(own).base.startsWith(canonicalTitle(title).base))
  // The head a prequel's name and an own name share, each closing in one installment word of its own (`My Teen Romantic Comedy
  // SNAFU` of `... SNAFU TOO!` and `... SNAFU Climax!`, `Yahari ... Machigatteiru.` of `... Zoku` and `... Kan`): the franchise's
  // name, two words or more.
  const tokens = (title) => String(title || '').trim().split(/\s+/)
  const owns = [...(target.rawSearchTitles || []), ...literalTitles(target)].map(tokens)
  const sharedHeads = (title) => {
    const words = tokens(title), head = words.slice(0, -1), key = foldAlnum(head.join(' '))
    return head.length >= 2 && key.length >= 8 && owns.some((own) => own.length === words.length &&
      foldAlnum(own.slice(0, -1).join(' ')) === key && foldAlnum(own.at(-1)) && foldAlnum(own.at(-1)) !== foldAlnum(words.at(-1))) ? [head.join(' ')] : []
  }
  return relatedOf(target).filter(serialPrequel)
    .flatMap((relation) => {
      const names = titlesOf(relation).filter((title) => latinProjection(title) == null).flatMap((title) => [title, ...sharedHeads(title)]).map(lead)
        .filter((title) => { const c = canonicalTitle(title); return c.season == null && c.part == null && !claimed.has(c.base) })
        // A name its year sets apart (`Show (2020)`) names that version only beside the year.
        .filter((title) => explicitTitleYears(title).every((year) => explicitTitleYears(line).includes(year)))
      // Not the subtitled title (`Show: Prequel Subtitle`) the target's names do not run on from of a prequel itself a later season.
      const later = titleAny(relation, (title) => canonicalTitle(title).season > 1)
      return names.some(runsOn) ? names.filter((title) => !later || runsOn(title) || mainTitle(title) == null) : []
    })
}

/**
 * A line naming the target by a serial prequel's name (`titleEvidence`): with the target's own season stated (`prequelSeasonNames`,
 * by the line's identity or its leading base), or, no season stated, numbered past AniList's whole chain on to the key (`Kanojo,
 * Okarishimasu - 37`, the fourth season's key 1 after 36) under the base the target's own titles and the prequel's share (no prequel
 * runs that far under it; the number reading, `chainCounted`, weighs the count), or past the run of the one prequel it names alone
 * where ani.zip's absolute counts the key so too (`Hanyou no Yashahime - 25`, `Ni no Shou` key 1 after 24). Returns the alias read, or null.
 */
function prequelNamedLine (releaseTitle, target, identityKey, statedSeason, published) {
  const leadBase = canonicalTitle(releaseTitlePrefix(releaseTitle)).base
  const wantSeason = benchmarkSeasonHint(target)
  // The target's season, or one its own catalog names declare (`catalogOwnSeason`: `Komi Can't Communicate Season 2`, TVDB's
  // season 1 numbered on).
  if ((Number.isFinite(wantSeason) && wantSeason > 0 && statedSeason === wantSeason) || ownDeclaredSeason(target, statedSeason) || partSeason(target, statedSeason, published)) {
    const name = prequelSeasonNames(target, releaseTitle, statedSeason, published).find((title) => (identityKey && identityKeyForTarget(title, target) === identityKey) ||
      (leadBase && canonicalTitle(title).base === leadBase))
    return name ? { alias: name, aliasKey: foldAlnum(name) } : null
  }
  const counted = /(?:\s[-–—]\s*|\s(?:ep(?:isode)?\.?\s*))0*(\d{1,4})(?:v\d+)?(?=[\s.[(]|$)/i.exec(releaseTitle.replace(/_/g, ' '))
  const n = Number(counted?.[1]) - Number(target.nextEpisode)
  if (!counted || statedSeason != null || !(Number(counted[1]) > Number(target.episodes)) || !chainCountOpen(target, releaseTitle, Number(counted[1]), published)) return null
  const based = (titles) => (titles || []).some((title) => latinProjection(title) == null && canonicalTitle(title).base === leadBase)
  const prequel = leadBase && relatedOf(target).find((relation) => serialPrequel(relation) && based(relation.titles) &&
    ((countsOn(target) && n === Number(target.chainEpisodes) && based(target.rawSearchTitles)) ||
      (n === Number(relation.episodes) && (n === Number(target.absoluteEpisode) - Number(target.nextEpisode) || prequelCountedInTvdbSeason(target, n)))))
  return prequel ? { alias: leadBase, aliasKey: leadBase } : null
}

/**
 * TVDB numbers a serial target's key on within one season, just past a prequel run of `count` episodes (`Tokyo Ghoul:re 2` key 1
 * is S03E13 after the 12 of `Tokyo Ghoul:re`): the count a line naming that prequel numbers on by, where ani.zip's absolute counts
 * the whole franchise instead (37). Not an extra's (TVDB numbers it in season 0), nor a slot TVDB shares between keys.
 */
/**
 * The season an own catalog title states beside its name (`Tokyo Ghoul:re 2`: 2) where TVDB files the target under another season
 * (3), when `text` (a release's name, one folder of its files) names the target by that name and season (`Tokyo Ghoul re 2nd
 * Season`, `Tokyo Ghoul Re Season 2`): the sub-series' own numbering. Else null; null too where a related work's title states that
 * name and season, for an extra or an entry with no serial prequel, for TVDB's own syntax (`S02E05`), and for a bare season token
 * after the name (`Show S2`), which spells no own title.
 * @param {string} text
 * @param {any} target
 * @returns {number | null}
 */
export function ownTitleSeasonNamed (text, target) {
  const tvdb = benchmarkSeasonHint(target)
  // TVDB's own syntax (`S02E05`) states TVDB's season, whatever name precedes it.
  // A later season is a sequel: an entry with no serial prequel names no season of its own so (as `catalogOwnSeason`).
  if (targetIsExtra(target) || !(tvdb > 0) || !relatedAny(target, serialPrequel) ||
    /(?:^|[^A-Za-z0-9])S\d{1,2}[ ._-]?E\d/i.test(String(text || '').replace(/_/g, ' '))) return null
  // A bare season token (`Fairy Tail S2 - 01`) is cut from the prefix: it spells no own title, and may count TVDB's seasons.
  const prefix = canonicalTitle(releaseTitlePrefix(String(text || '')))
  const season = prefix.season
  if (!prefix.base || !(season > 1) || season === tvdb || prefix.part != null) return null
  const same = (title) => { const c = canonicalTitle(title); return c.base === prefix.base && c.season === season }
  return literalTitles(target).some(same) && !relatedOf(target).some((relation) => titleAny(relation, same)) ? season : null
}

const prequelCountedInTvdbSeason = (target, count) => serialFormat(target) && !targetIsExtra(target) && !target?.sceneNumbering &&
  Number(target?.mappedSeason) > 0 && count > 0 && Number(target?.mappedEpisode) - Number(target?.nextEpisode) === count

/** The target's own part stated as a season (`Show 2nd Season` for `Show Part 2`) out before any serial sequel had premiered. */
export const partSeason = (target, season, published) => season > 1 && season === targetPart(target) &&
  !relatedAny(target, (relation) => relation?.relationType === 'SEQUEL' && serialFormat(relation) && !premieredAfter(relation, published))

/** A later season the target's own catalog names declare where TVDB numbers it on (`catalogOwnSeason`), at its next key. */
export const ownDeclaredSeason = (target, season) => season > 1 && season !== benchmarkSeasonHint(target) && catalogOwnSeason(target, season, Number(target?.nextEpisode))

/** The target's catalog spellings: its aliases less the main names derived from them (`ownMainTitles`). */
const catalogAliases = (target) => targetAliases(target).filter((alias) => !alias.derived)

/**
 * The main names (`mainTitle`: `Cross Ange` of `Cross Ange: Tenshi to Ryuu no Rondo`) the target answers to as
 * well: a Latin title's, when no related work answers to that installment of it by a title or by its own main
 * name. `Show` of `Show: Arc-hen` is the franchise's name when the first season is called `Show`.
 */
const ownMainTitleCache = new WeakMap()
function ownMainTitles (target) {
  // A film's subtitle is its name (`Project Itoh: Harmony`): the head is a franchise's.
  if (!target || typeof target !== 'object' || formatOf(target) === 'MOVIE') return []
  let names = ownMainTitleCache.get(target)
  if (names) return names
  const related = new Set(relatedOf(target).flatMap((relation) => {
    const titles = titlesOf(relation).filter(Boolean)
    return [...workOwnershipKeys([...titles, ...titles.map(mainTitle).filter(Boolean)]).keys()]
  }))
  // A head no related work's title opens with (`Harlock Saga` of `Harlock Saga: Nibelung no Yubiwa` beside `Uchuu Kaizoku
  // Captain Harlock`, `Lovely Day` beside `Houkago Nyannyan`) names no franchise the target is filed with.
  const opensRelated = (name) => { const base = canonicalTitle(name).base; return relatedTitleList(target).some((title) => canonicalTitle(title).base.startsWith(base)) }
  // An extra's or a one-episode work's head is its own only so.
  const serial = serialFormat(target) && (Number(target.episodes) > 1 || target.episodes == null)
  // A later season's subtitle names that season: its main name is the franchise's, spelled with the season. A
  // sequel's bare main name its prequels' titles open with is its franchise's first work's (`Show` of `Show: Arc-hen`
  // after `Show: Other Arc`), whether or not that work is a direct relation.
  const season = !targetIsExtra(target) && Number(target.seasonHint) > 1 ? Number(target.seasonHint) : null
  const sequel = !!season || relatedAny(target, (relation) => relation?.relationType === 'PREQUEL')
  names = [...new Set(allTargetTitles(target).filter((title) => latinProjection(title) == null).map(mainTitle).filter(Boolean)
    .flatMap((name) => {
      const c = canonicalTitle(name)
      if (!serial) return c.season == null && c.part == null && !opensRelated(name) ? [name] : []
      if (c.season != null || c.part != null) return [name]
      return season ? [`${name} Season ${season}`] : sequel && opensRelated(name) ? [] : [name]
    }))]
    .filter((name) => ownershipReadings(name).every((c) => !related.has(ownershipKey(c))))
  ownMainTitleCache.set(target, names)
  return names
}

/**
 * A raw search alias can be a franchise head shared with a directly related entry. It remains
 * useful for discovery, but it cannot by itself be literal identity proof for a certificate:
 * `Example Saga` is not enough to decide between `Example Saga` and `Example Saga: Side
 * Story` when the target carries both spellings. Keep this relation-derived set exact rather
 * than using containment; a longer, target-specific title is positive evidence on its own.
 */
function sharedRelatedAliasKeys (target) {
  const related = new Set()
  for (const relation of Array.isArray(target?.relatedTitles) ? target.relatedTitles : []) {
    for (const title of Array.isArray(relation?.titles) ? relation.titles : []) {
      const key = foldAlnum(title)
      if (key) related.add(key)
    }
  }
  if (!related.size) return new Set()
  return new Set(targetAliases(target)
    .map((alias) => alias.key)
    .filter((key) => related.has(key)))
}

/** Every title of the target's direct relations. */
const relatedTitleList = (target) => relatedOf(target).flatMap((relation) => relation?.titles || [])
/** The target's catalog names: its primary titles, its first search title and its native titles. */
const catalogNameList = (target) => [target?.title, target?.english, target?.displayTitle, target?.rawSearchTitles?.[0], ...(target?.nativeTitles || [])].filter(Boolean)
/** The target's catalog titles as the catalog spells them (`rawSearchTitles`, else `titles`), no spelling derived from them. */
const literalTitles = (target) => Array.isArray(target?.rawSearchTitles) && target.rawSearchTitles.length ? target.rawSearchTitles : target?.titles || []

function allTargetTitles (target) {
  return [...new Set([
    ...(Array.isArray(target?.rawSearchTitles) ? target.rawSearchTitles : []),
    ...(Array.isArray(target?.titles) ? target.titles : [])
  ].map((title) => String(title || '').trim()).filter(Boolean))]
}

/**
 * Reduce a release headline to the part that identifies the work. This intentionally leaves
 * ordinary title words intact: a sibling subtitle such as "Side Story" must make the identity
 * differ from its parent series rather than being discarded as release noise.
 */
function releaseIdentityHeadline (releaseTitle) {
  // Remove complete episode ranges before the general noise stripper consumes only
  // their leading episode and leaves a fake subtitle such as `~13` behind.
  return stripReleaseNoise(normalizeReleaseBrackets(releaseTitle)
    .replace(/\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i, '')
    .replace(/\(((?:19|20)\d{2})\)/g, '$1')
    // Consume the label together with its delimiter before generic noise
    // stripping removes only the number and leaves a false "Ep-" subtitle.
    .replace(/\b(?:EP?|Episode)\.?\s*[-–—]\s*\d{1,3}\b/gi, ' ')
    // Joined episode markers enumerate one video's episodes. Remove the whole
    // literal token before noise stripping can leave an apparent work subtitle.
    .replace(/\b(S\d{1,2})E\d{1,3}(?:E\d{1,3}|-E?\d{1,3})+\b/gi, '$1')
    .replace(/\s+\d{1,3}[-~–—]\d{1,3}(?:v\d+)?(?=\s*(?:[[(]|$|complete\b|batch\b))/gi, ' ')
    .replace(/\s[-–—]\s*\d{1,3}\s*[-~–—]\s*\d{1,3}(?:v\d+)?\b/gi, ' '))
    .replace(/\bv\d+\s*$/i, ' ')
    // A span of seasons (`Season 1+2`, `S1-S2`) whole: its closing count is no name's (`Show 2`).
    .replace(/\b(?:seasons?|saison|stagione|temporada|staffel|S)\s*\d{1,2}\s*(?:[-–—+&~]|to|and)\s*(?:(?:seasons?|S)\s*)?\d{1,2}\b/gi, ' ')
    .replace(/\bS\d{1,2}(?:E\d{1,3})?\b/gi, ' ')
    .replace(/\b(?:seasons?|saison|stagione|temporada|staffel)\s*\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/gi, ' ')
    .replace(/\b(?:EP?|Episode)\.?\s*\d{1,3}\b/gi, ' ')
    .replace(/\b\d{1,2}x\d{1,3}\b/gi, ' ')
    .replace(/\s[-–—]\s*\d{1,3}(?:v\d+)?\b/gi, ' ')
    .replace(/\b(?:batch|complete(?:\s+(?:series|collection))?|all\s+episodes?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * An expected OVA/ONA/Special marker is a format fact, not a separately named sibling for
 * that same target. Remove only that target-owned marker from the literal identity comparison;
 * whether the parent series of the same name could own the line is the ownership check's
 * question, and all other work markers remain in the key to veto parent/sibling leakage.
 */
function stripExpectedExtraMarker (value, target) {
  const format = formatOf(target)
  const title = String(value || '')
  if (format === 'OVA') return title.replace(/\b(?:ova|oad)\b/gi, ' ')
  if (format === 'ONA') return title.replace(/\bona\b/gi, ' ')
  if (format === 'SPECIAL') {
    return title.replace(/\b(?:specials?|ncop|nced|promo(?:tional)?|trailer|preview)\b/gi, ' ')
  }
  return title
}

function identityKeyForTarget (value, target) {
  // Preserve title-owned years (remake identity), normalize their parentheses, and
  // allow a matching metadata year beside an otherwise yearless literal alias.
  let title = String(value || '').replace(/\(((?:19|20)\d{2})\)/g, '$1')
  if (sourceBoundTargets.has(target)) title = normalizeSeasonOrdinals(title)
  // Exact source binding also permits the standard wo/o romanization of the
  // Japanese particle; the rest of the literal title must still match.
  if (sourceBoundTargets.has(target)) title = title.replace(/\b(?:ven|vosten|vostfr)\b/gi, ' ').replace(/\bwo\b/gi, 'o')
  const year = Number(target?.year)
  if (year >= 1900 && year <= 2100) {
    const withoutYear = title.replace(new RegExp(`\\b${year}\\b`, 'g'), ' ')
    // Another catalog synonym may own the year. That must not prevent a full,
    // separately listed yearless alias from carrying the matching metadata year.
    const matchesYearlessAlias = withoutYear !== title && allTargetTitles(target).some(alias =>
      !new RegExp(`\\b${year}\\b`).test(alias) && foldAlnum(alias) === foldAlnum(withoutYear))
    if (!targetTitleOwnsYear(year, target) || matchesYearlessAlias) title = withoutYear
  }
  return foldAlnum(targetIsExtra(target) ? stripExpectedExtraMarker(title, target) : title)
}

function sourceSceneIdentity (value, target) {
  const title = String(value || '')
  if (!sourceBoundTargets.has(target)) return title
  const stem = title.replace(/\.(?:mkv|mp4|webm)$/i, '')
  const scene = /^(.*?)\.(S\d{1,2}(?:E\d{1,3})?)\.(.+)-([A-Za-z0-9]+)$/i.exec(stem)
  // Join dotted codec names and separate audio channel suffixes before the scene separators are tokenized (H.265, Opus2.0, FLAC2.0).
  let technical = scene?.[3].replace(/\bH\.(26[45])\b/gi, 'h$1')
    .replace(/\b(Opus|FLAC|AAC|AC3|EAC3|DDP)(\d)/gi, '$1 $2').replace(/\./g, ' ')
  if (scene && technical && !isTechnicalBracketContent(technical, target)) {
    // Scene files sometimes repeat their complete series title after S01E01. Consume that repetition only when the pre-episode work is
    // independently the target and the remaining suffix consists solely of encode metadata.
    const ownerKeys = new Set(targetAliases(target).filter(alias => alias.strong)
      .map(alias => identityKeyForTarget(alias.title, target)))
    if (ownerKeys.has(identityKeyForTarget(scene[1].replace(/\./g, ' '), target))) {
      for (const boundary of technical.matchAll(/\s+/g)) {
        const repeated = identityKeyForTarget(technical.slice(0, boundary.index), target)
        const suffix = technical.slice(boundary.index).trim()
        if (ownerKeys.has(repeated) && isTechnicalBracketContent(suffix, target)) {
          technical = suffix
          break
        }
      }
    }
  }
  if (!scene || bracketNamesSeparateWork(scene[4]) || bracketMatchesRelatedTitle(scene[4], target) ||
      !isTechnicalBracketContent(technical, target)) return title
  return scene[1].replace(/\./g, ' ') + ' ' + scene[2]
}

/**
 * A parenthesis one of the target's own titles carries (`Kaiko sareta Ankoku Heishi (30-dai) no Slow na Second Life`, `Girlfriend
 * (Kari)`), or one closing an own title the line spells up to it (`Girl Friend (Beta)` for `Girl Friend BETA`), is part of its name,
 * not the tag the noise stripper drops. A year is read as one already; a kind or copy word (`(TV)`, `(OVA)`, `(BD)`) stays a
 * qualifier the line's other evidence must settle.
 */
function ownParenthesesOpened (title, target) {
  const text = String(title || '')
  if (!text.includes('(')) return text
  const names = allTargetTitles(target)
  const keys = names.map(foldAlnum).filter((key) => key.length >= 4)
  const own = new Set(names.flatMap((name) => [...name.matchAll(/[(（]([^()（）]{1,40})[)）]/g)].map((m) => foldAlnum(m[1]))))
  return text.replace(/\(([^()]{1,40})\)/g, (all, inner, at) => {
    const key = foldAlnum(inner)
    if (key.length < 2 || /^(?:19|20)\d{2}$/.test(key) || FORMAT_WORD.test(inner) || /\btv\b/i.test(inner) || isTechnicalBracketContent(inner, target)) return all
    const before = foldAlnum(text.slice(0, at))
    // A closing word only (`(Beta)`), not a phrase that reads as numbering once opened (`(The Final Season) 60-75`).
    const closes = /^\s*\p{L}+\s*$/u.test(inner) && keys.some((name) => name.length > key.length && name.endsWith(key) && before.endsWith(name.slice(0, -key.length)))
    return own.has(key) || closes ? ` ${inner} ` : all
  })
}

function releaseIdentityKeyForTarget (releaseTitle, target) {
  const headline = releaseIdentityHeadline(sourceSceneIdentity(ownParenthesesOpened(sourceReleaseTypography(releaseTitle, target, false), target), target))
  const key = identityKeyForTarget(headline, target)
  if (sourceBoundTargets.has(target)) {
    const binding = sourceBoundOriginalTargets.get(target)
    const ownKeys = binding.identityKeys ||= new Set(targetAliases(target).filter(alias => alias.strong).map(alias => identityKeyForTarget(alias.title, target)))
    if (ownKeys.has(key)) return key
    for (const boundary of headline.matchAll(/\s+/g)) {
      const prefix = identityKeyForTarget(headline.slice(0, boundary.index), target)
      if (!ownKeys.has(prefix)) continue
      const suffix = headline.slice(boundary.index).trim()
      // Two-letter language codes (`de`, `es`, `fr`) are copy tags only inside a bracket. Unbracketed they read as title particles as
      // often as tags, so they never make a suffix technical here: `Yuusha no Rokkotsu de -` keeps its own identity instead of
      // shrinking to the alias `Yuusha no Rokkotsu`.
      const words = suffix.match(/[\p{L}\p{N}]+/gu) || []
      if (suffix.split(/\s+/).length < 2 ||
          words.some(word => /^\p{L}{2}$/u.test(word) && EDITION_BRACKET_TOKEN.test(word)) ||
          !isTechnicalBracketContent(suffix, target)) continue
      return prefix
    }
  }
  // A scene file's name closes in its copy tags and group (`Saga.of.Tanya.the.Evil.S00E17.Operation.Desert.Pasta.1080p.CR.WEB-DL.DUAL
  // .AAC2.0.H.264.MSubs-ToonsHub.mkv`), which the noise stripper leaves words of (`MSubs`, `ToonsHub`): the words before its source or
  // resolution are the name, where they spell an own title whole. A tail stating a kind, season or part (`.1080p.WEB-DL.OVA-GRP`) says
  // what the file is, never cut.
  const scene = SCENE_COPY_TAIL.exec(String(releaseTitle || '').trim())
  if (scene && !ownIdentityKeys(target).has(key) && !SCENE_TAIL_NAMES.test(String(releaseTitle).slice(scene[1].length).replace(/[._-]/g, ' '))) {
    const cut = identityKeyForTarget(releaseIdentityHeadline(scene[1].replace(/\./g, ' ')), target)
    if (ownIdentityKeys(target).has(cut)) return cut
  }
  return key
}
// A dotted scene name up to its copy tags: its source or resolution, any tags, and the closing `-GROUP`.
const SCENE_COPY_TAIL = /^([^\s/\\]+?)\.(?:(?:REPACK|PROPER)\d*\.)?(?:\d{3,4}p|2160p|4K|WEB(?:-?DL|Rip)?|Blu-?Ray|BDRip|DVDRip|HDTV)\.[^\s/\\]*-[A-Za-z0-9]+(?:\.(?:mkv|mp4|avi|webm))?$/i
const SCENE_TAIL_NAMES = /\b(?:movies?|films?|ova|oad|ona|specials?|sp|tv|seasons?|s\d{1,2}|part|cour|extras?|bonus|recap)\b/i
const ownIdentityKeyCache = new WeakMap()
/** The identity keys of the target's strong own titles. */
function ownIdentityKeys (target) {
  let keys = ownIdentityKeyCache.get(target)
  if (!keys) ownIdentityKeyCache.set(target, keys = new Set(targetAliases(target).filter(alias => alias.strong).map(alias => identityKeyForTarget(alias.title, target))))
  return keys
}

const TECHNICAL_BRACKET_TOKEN = /^(?:\d{3,4}p|\d{1,2}bit|\d+(?:\.\d+)?|bd|bdrip|bluray|web|webrip|webdl|dl|dvd|dvdrip|remux|complete|batch|collection|v\d+|x26[45]|h\.?(?:26[45])|hevc\d?|av1|avc\d?|aac|ac3|eac3|dts|flac|opus|mp3|dual|multi|multiple|audio|eng|english|jpn|japanese|ita|italian|spa|spanish|ger|german|fre|french|por|ara|rus|sub(?:title)?s?|subbed|dub(?:bed)?|lossless|hi10|hdr|dv|10bit|8bit|cc|uncensored|censored|proper|repack|fix|crc)$/i
/**
 * Release-copy vocabulary (strict-title-v20). These words say how a copy of a work was
 * packaged, never which work it is: subtitle and language tags (`EngSub`, `Sub only`,
 * `SOFTSUBS ENG`, `EN,JP`, `PT-BR`, `Sub Español & English`), censorship (`UNCEN`), the
 * `Weekly` cadence tag and a few more encode spellings (`ACC`, `QAAC`, `TrueHD`, `VP9`,
 * `DVDR`, `rerip`).
 * Deliberately absent: `Anniversary` (catalogued anniversary specials are separate works),
 * `Remaster`/`Remastered` and the video-grade words `HD`/`FHD`/`UHD`/`4K` (HD remasters are
 * often catalogued as separate works, and neither the frozen snapshot nor the catalog export
 * reliably records that relation, e.g. Gundam SEED Destiny HD Remaster, so `[HD 1080p]`
 * cannot be told from an edition claim; a bare 2-letter `[HD]` is still ignored by the
 * key-length rule as before), and bare region words `US`/`UK` and DVD regions `R1`-`R6`/`R2JP`
 * (a regional release can be a different cut, and `R2` is also a sequel suffix, `Code Geass
 * R2`; a region is copy provenance only directly beside its disc, `US BD`/`UK.BD`/`R2JP DVD`,
 * see `regionBesideDisc`). Whatever the vocabulary says, a bracket word that distinguishes a
 * frozen related title from the target is identity (`bracketClaimsRelatedResidue`).
 * The edition words that are present (`Weekly`, `[20th]`) are neutral only on a target with
 * no separately catalogued edition; see `bracketEditionIdentity`.
 */
const EDITION_BRACKET_TOKEN = /^(?:uncen|uncensor|weekly|acc|qaac|truehd|hdma|vp9|mp4|mkv|dvdr|rerip|encode[ds]?|rev\d|\d\.?\d?ch|tri|triple|soft|hard|softsubs?|hardsubs?|hardsubbed|softsubbed|en|jp|ja|pt|es|fr|de|ru|pl|chi|chs|cht|cn|esp|español|espanol|latino|castellano|portuguese|brazilian|russian|polish|chinese|arabic|vostfr|vf)$/iu
/**
 * Is a bracket pure release-copy metadata? With a `target`, a bracket that carries the words
 * distinguishing one of its frozen related titles (`[R2 BD 1080p]` on Code Geass) never is.
 */
function isTechnicalBracketContent (value, target = null) {
  if (target && bracketClaimsRelatedResidue(value, target)) return false
  const text = String(value || '').trim()
    // Scene separators may join technical tokens; retain decimal points such as H.264 and 5.1 while separating H264.AAC or DVDRip.480p.
    .replace(/_/g, ' ')
    .replace(/\.(?=[A-Za-z])/g, ' ')
    .replace(/(?<=[A-Za-z])\.(?=\d{3,4}p\b)/gi, ' ')
    // Joined subtitle/language spellings: EngSub, Eng-Subs, English Softsubs, Sub only.
    .replace(/\b(?:Eng?|English)[\s-]?(?:Soft|Hard)?[\s-]?Sub(?:s|bed|titles?|titled)?\b/gi, 'eng sub')
    .replace(/\b(subs?|subtitles?|subbed|raws?|dub(?:bed)?)\s+only\b/gi, '$1')
    .replace(/\bPT[-\s]?BR\b/gi, 'por')
    .replace(/\bDual[-\s]?Audio\b/gi, 'dual audio')
    .replace(/\bOptional\s+(?=(?:dual|multi)\s+audio\b)/gi, ' ')
    .replace(/\bMini[-\s]?Batch\b/gi, 'batch')
    .replace(/\bX\.(26[45])\b/gi, 'x$1')
    // Track multiplicity suffixes (`AC3x2`, `2.0x2`, `FLACx2`).
    .replace(/\b(AAC|FLAC|OPUS|AC3|EAC3|DTS|TrueHD)x\d\b/gi, '$1')
    .replace(/\b(\d\.\d)x\d\b/g, '$1')
    .replace(/\b\d{2,3}\s*fps\b/gi, ' ')
    // Exact distribution metadata, not arbitrary text containing a service name.
    // Keep the plus in Disney+ meaningful: plain Disney can name a collection.
    .replace(/\bDisney\+(?=$|[\s,;])/gi, 'dsnp')
    // A source-qualified distributor tag is technical metadata. The provider
    // name alone, or additional unrecognized words, still carries identity.
    .replace(/\b(?:FUNi|Funimation)-DL\b/gi, 'Funimation webdl')
    .replace(/\bMulti[-\s]?Subs?\b/gi, 'multi subs')
    .replace(/\bPOR-BR\b/gi, 'por')
    .replace(/\bSPA-LA\b/gi, 'spa')
    .replace(/\b(\d{3,4})\s*[x×]\s*(\d{3,4})p?\b/gi, '$1x$2')
    .replace(/\b(BD|WEB)(\d{3,4}p)\b/gi, '$1 $2')
    .replace(/\b(HEVC|AVC)(8|10|12)\b/gi, '$1 $2bit')
    .replace(/\b(AAC|FLAC|OPUS|AC3|EAC3)([127]\.\d)\b/gi, '$1 $2')
    .replace(/\b(?:AI\s*)?Upscal(?:e|ed|ing)\b/gi, ' ')
    .replace(/\bDTS[-\s]*HD(?:[-\s]*MA)?\b/gi, 'dts')
    .replace(/\b(\d{1,2})[\s-]*bits?\b/gi, '$1bit')
    .replace(/\bE[-\s]*AC[-\s]*3\b/gi, 'eac3')
    .replace(/\bDD\+|\bDDP\b/gi, 'eac3')
    .replace(/\bHi10P\b/gi, 'hi10')
    .replace(/\bBlu-ray\b/gi, 'bluray')
    .replace(/\bMa10P\b/gi, '10bit')
    .replace(/\bDD\b/gi, 'ac3')
  if (!text.trim()) return true
  // Scene file names commonly end with an eight-character CRC (`[AB5B4E86]`). It commits to neither show nor season, so treating it as
  // a hidden work title made a manifest's exact `Show S01E01` path needlessly ambiguous.
  if (/^(?:nvenc(?:\s+h\.26[45])?|\d{1,3}(?:\.\d+)?fps|unofficial\s+batch|(?:complete\s+series|episodes?|eps?)\s+\d{1,4}\s*[-~–—]\s*\d{1,4}|[a-f0-9]{8})$/i.test(text)) return true
  const tokens = text.match(/[\p{L}\p{N}.]+/gu) || []
  const serviceToken = /^(?:DSNP|SHAHID|Netflix|NF|AMZN|CR|Hulu|Funimation|YT)$/i
  // A distributor name alone can be identity-bearing. Require accompanying
  // resolution/source/codec evidence before treating it as technical metadata.
  if (tokens.some(token => serviceToken.test(token)) && !tokens.some(token =>
    /^(?:\d{3,4}p|web|webdl|webrip|bd|bdrip|bluray|hevc|avc|av1|x26[45]|aac|flac)$/i.test(token))) return false
  return tokens.length > 0 && tokens.every((token, index) => TECHNICAL_BRACKET_TOKEN.test(token) ||
    EDITION_BRACKET_TOKEN.test(token) ||
    // A region names the disc a copy came from (`US BD`, `UK.BD`, `R2JP DVD`, `R1 US DVD`) only directly beside that disc; alone or
    // elsewhere (`[US]`, `US version`, `[R2 1080p]`) it can name a different cut or a sequel (`Code Geass R2`).
    (REGION_BRACKET_TOKEN.test(token) && regionBesideDisc(tokens, index)) ||
    serviceToken.test(token) || /^\d{3,4}x\d{3,4}$/i.test(token) || /^jap$/i.test(token))
}

const REGION_BRACKET_TOKEN = /^(?:us|uk|r[1-6](?:jp|us|uk|eu)?)$/i
const DISC_BRACKET_TOKEN = /^(?:bd|bdrip|bluray|dvd|dvdrip|dvdr|remux|vhs|vhsrip|ld|ldrip|laserdisc)$/i
/** A bracketed primed number (`Ep13(09')`): an inserted special counted after episode 9, whatever the line's other number says. */
const PRIMED_NUMBER = /[([]\s*\d{1,3}['’′]\s*[)\]]/u
/** A disc rip's mark anywhere on a line (`(DVD)`, `[BD 1080p]`, `Blu-ray`, `.BDRip.`). */
const DISC_MARK = /(?<![A-Za-z0-9])(?:BD|BDRip|BD-?Remux|Blu-?ray|DVD|DVDRip|DVD-?R|LD|LaserDisc)(?![A-Za-z])/i
/** Is the region token at `index` part of an unbroken run of region tokens that touches a disc word? */
function regionBesideDisc (tokens, index) {
  for (const step of [-1, 1]) {
    let at = index + step
    while (at >= 0 && at < tokens.length && REGION_BRACKET_TOKEN.test(tokens[at])) at += step
    if (at >= 0 && at < tokens.length && DISC_BRACKET_TOKEN.test(tokens[at])) return true
  }
  return false
}

/** A leading group bracket must not hide an explicit alternate-work marker. */
function bracketNamesSeparateWork (value) {
  return /\b(?:ova|oad|ona|specials?|side[\s-]*story|spin[\s-]*off|gaiden|recap|movie|film|remakes?|reboots?|reimagining|reimagined)\b/i.test(String(value || '')) ||
    /\b(?:part|cour)\s*\d{1,2}\b/i.test(String(value || ''))
}

// Dotted and hyphenated codec names stay one word (`H.264`, `E-AC-3`), so their letters cannot
// pose as a one-letter residue (`Dragon Ball` + `Z`).
const bracketWords = value => String(value || '').normalize('NFKC')
  .replace(/\b([hx])\.(26[45])\b/gi, '$1$2').replace(/\bE[-\s]*AC[-\s]*3\b/gi, 'eac3').replace(/[_.]/g, ' ')
  .toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) || []
const DVD_REGION_TOKEN = /^r([1-6])(?:jp|us|uk|eu)?$/i
const relatedResidueCache = new WeakMap()

/**
 * The words that distinguish a frozen related work from the target when the related title is
 * one of the target's own titles plus extra words, after (`Code Geass: Hangyaku no Lelouch` +
 * `R2`, `Dragon Ball Z` + `Kai`, `Digimon Adventure` + `tri`) or before it (`Zoku` + `Natsume
 * Yuujinchou`). A residue without a letter (`2`, `2019`) is left to the numeric season/year gates:
 * as a bracket word it would collide with `AAC 2.0` or a stated year.
 */
function relatedTitleResidues (target) {
  if (!target || typeof target !== 'object') return []
  if (relatedResidueCache.has(target)) return relatedResidueCache.get(target)
  const own = allTargetTitles(target).map(bracketWords).filter(words => words.length)
  // Words a target title carries itself (`Spirit Chronicles` of `Seirei Gensouki: Spirit
  // Chronicles Season 2`) are the target's name as much as the related work's.
  const ownPhrases = own.map(words => ` ${words.join(' ')} `)
  const seen = new Set()
  const out = []
  for (const relation of Array.isArray(target.relatedTitles) ? target.relatedTitles : []) {
    for (const title of relation?.titles || []) {
      const related = bracketWords(title)
      for (const base of own) {
        if (related.length <= base.length) continue
        const after = related.slice(0, base.length).join(' ') === base.join(' ') ? related.slice(base.length) : null
        const before = related.slice(-base.length).join(' ') === base.join(' ') ? related.slice(0, -base.length) : null
        for (const residue of [after, before]) {
          if (!residue?.length || !residue.some(word => /\p{L}/u.test(word))) continue
          const key = residue.join(' ')
          if (ownPhrases.some(phrase => phrase.includes(` ${key} `))) continue
          if (!seen.has(key)) { seen.add(key); out.push(residue) }
        }
      }
    }
  }
  relatedResidueCache.set(target, out)
  return out
}

/**
 * A bracket that carries, as whole words in any company and any bracket position, the words
 * that distinguish a frozen related title from the target (`[R2 BD 1080p]`, `[R2JP DVD]`,
 * `[Kai 1080p]`, `(Tri. BDRip)`) claims that related work. The copy grammar must never absorb
 * it: a DVD-region code and a sequel suffix are spelled the same. A region code with a
 * country (`R2JP`) is compared by its region (`R2`).
 */
function bracketClaimsRelatedResidue (value, target) {
  const residues = relatedTitleResidues(target)
  if (!residues.length) return false
  const words = bracketWords(value)
  const variants = words.map(word => {
    const region = DVD_REGION_TOKEN.exec(word)
    return region ? [word, `r${region[1]}`] : [word]
  })
  return residues.some(residue => {
    for (let start = 0; start + residue.length <= words.length; start++) {
      if (residue.every((word, offset) => variants[start + offset].includes(word))) return true
    }
    return false
  })
}

/**
 * A relation can be printed in a short leading bracket (`[Side Story] Parent Title`). It is
 * not safe to assume that text is a fansub group when it is a meaningful suffix of a frozen
 * related title; the full release line may put the same words in a different order.
 */
function bracketMatchesRelatedTitle (value, target) {
  return bracketClaimsRelatedResidue(value, target) || bracketPhraseMatchesRelatedTitle(value, target)
}

/** The whole-phrase half of `bracketMatchesRelatedTitle`, without the residue-word claim. */
function bracketPhraseMatchesRelatedTitle (value, target) {
  const key = foldAlnum(value)
  // Numeric metadata (notably premiere years) is checked independently; it is
  // not a sibling title merely because a related entry contains the same year.
  if (!key || !/[\p{L}]/u.test(String(value))) return false
  const targetKeys = targetAliases(target)
    .flatMap((alias) => [alias.key, alias.bodyKey])
    .filter(Boolean)
  const words = text => String(text || '').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu)?.join(' ') || ''
  const phrase = words(value)
  // "Dual Audio" is one technical phrase. A separately catalogued work called "Dual" does not make every dual-audio torrent a sibling
  // claim; the complete phrase or an exact franchise suffix still does. Distributor names keep their ordinary collision veto even
  // beside a resolution/codec.
  const technicalPhrase = /^(?:dual|multi|multiple) audio$/.test(phrase)
  for (const related of Array.isArray(target?.relatedTitles) ? target.relatedTitles : []) {
    for (const title of related?.titles || []) {
      const relatedKey = foldAlnum(title)
      if (!relatedKey) continue
      const relatedPhrase = words(title)
      const exactResidue = targetKeys.some(targetKey => relatedKey === `${targetKey}${key}` || relatedKey === `${key}${targetKey}`)
      if (key.length >= 4 && relatedKey.length >= 4 && (relatedKey === key || exactResidue ||
          (!technicalPhrase && (` ${relatedPhrase} `.includes(` ${phrase} `) || ` ${phrase} `.includes(` ${relatedPhrase} `))))) return true
      // A short qualifier can still be decisive when it is exactly the residue between the target and a direct relation (`Dragon Ball
      // Z` + `[Kai]`). Do not lower the broad substring threshold: that would make ordinary three-letter group tags match random
      // syllables inside a sibling title.
      if (key.length >= 3 && targetKeys.some((targetKey) =>
        relatedKey === `${targetKey}${key}` || relatedKey === `${key}${targetKey}`
      )) return true
    }
  }
  return false
}

function targetTitleOwnsYear (year, target) {
  const token = String(Number(year))
  if (!/^(?:19|20)\d{2}$/.test(token)) return false
  const re = new RegExp(`(?:^|[^0-9])${token}(?:[^0-9]|$)`)
  return allTargetTitles(target).some((title) => re.test(title))
}

function aliasDeclaresSeason (alias, season) {
  const text = String(alias || '')
  const n = Number(season)
  if (!Number.isFinite(n) || n < 1) return false
  return new RegExp(
    `\\b(?:S0*${n}(?:E\\d{1,3})?|Season\\s*0*${n}|0*${n}(?:st|nd|rd|th)\\s+Season)\\b`,
    'i'
  ).test(text)
}

function sourceBoundOwnInstallment (alias, target) {
  if (!sourceBoundTargets.has(target)) return false
  const binding = sourceBoundOriginalTargets.get(target)
  // Exact native work identity plus a nonshared literal catalog name identifies the entry. Installments need not repeat the name of
  // their prequel. Original shared names and season-stripped franchise heads remain insufficient.
  return !!binding && !binding.sharedAliases.has(foldAlnum(normalizeSeasonOrdinals(alias)))
}

/** @param {number | null} [published] epoch ms: the line's publication, for the readings counted on (`chainCountOpen`) */
/** The season a name states in words (`Season 4`, `4th Season`), else null. */
const seasonWorded = (title) => { const m = /\bseason\s*0*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i.exec(title); return m ? Number(m[1] || m[2]) : null }
/** A literal-alias reading of `alias` (a `targetAliases` row), bound to the source's own installment when `bound`. */
const literalAlias = (alias, bound = false) => ({ kind: 'literal_alias', alias: alias.title, aliasKey: alias.key, ...(bound ? { sourceBoundInstallment: true } : {}) })
const PART_NUMERALS = /** @type {Record<string, number>} */ ({ i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10 })
/**
 * A part written in roman numerals read as its number (`Show S02 Part II` is `Show S02 Part 2`, as `canonicalTitle` reads it).
 * @param {string} title
 */
const romanPartAsNumber = (title) => String(title || '')
  .replace(/\b(part|cour)\s+(x|ix|viii|vii|vi|iv|v|iii|ii|i)\b/gi, (_, word, numeral) => `${word} ${PART_NUMERALS[numeral.toLowerCase()]}`)
function titleEvidence (releaseTitle, target, published = null) {
  releaseTitle = ownParenthesesOpened(sourceReleaseTypography(inspectionEra().identityFixes ? romanPartAsNumber(releaseTitle) : releaseTitle, target, false), target)
  const aliases = targetAliases(target)
  const identityKey = releaseIdentityKeyForTarget(releaseTitle, target)
  // Scene film headings sometimes put an installment label between the series name and the film's own subtitle: `Series - Movie 01
  // (Subtitle)`. Treat that grammar as the complete target title only when removing the label produces an exact, unshared movie alias.
  // All other work and file guards still run against the original, unmodified release title.
  if (formatOf(target) === 'MOVIE') {
    const installment = /\b(?:movie|film)\s*0*[1-9]\d{0,2}\s*\(([^()]{3,100})\)/i.exec(releaseTitle)
    if (installment) {
      const normalized = releaseTitle.slice(0, installment.index) + installment[1] +
        releaseTitle.slice(installment.index + installment[0].length)
      const headline = releaseIdentityHeadline(sourceSceneIdentity(normalized, target))
      const key = identityKeyForTarget(headline, target)
      const alias = aliases.find(alias => alias.strong && key === identityKeyForTarget(alias.title, target))
      if (alias) return literalAlias(alias, sourceBoundOwnInstallment(alias.title, target))
    }
  }
  if (sourceBoundTargets.has(target)) {
    // A native hash/work binding permits equivalent ordinal syntax only when the complete remaining work name agrees with an unshared
    // raw catalog alias. Scene season S2 and a catalog's "Season 2" name the same installment; a separately numbered Part 5 may belong
    // to scene Season 4. Neither fact turns a generic franchise head or another part's subtitle into the target.
    const ordinalClaim = line => {
      if (/[\\/]/.test(line)) return null
      const headline = releaseIdentityHeadline(line)
      const season = seasonTokenFromReleaseTitle(line)
      const part = partSplitNumber(line)
      const wantSeason = benchmarkSeasonHint(target)
      const wantPart = targetPart(target)
      const own = aliases.filter(alias => alias.strong && sourceBoundOwnInstallment(alias.title, target) &&
        (target.rawSearchTitles || []).some(raw => foldAlnum(raw) === alias.key))
      if (Number.isInteger(season) && season > 0 && season === wantSeason) {
        const alias = own.find(alias => aliasDeclaresSeason(alias.title, season) &&
          identityKeyForTarget(releaseIdentityHeadline(alias.title), target) === identityKeyForTarget(headline, target))
        if (alias) return literalAlias(alias, true)
      }
      if (Number.isInteger(part) && part > 1 && part === wantPart) {
        const partLabel = new RegExp(`\\b(?:part|cour)\\s*${part}\\b`, 'gi')
        const body = identityKeyForTarget(headline.replace(partLabel, ' '), target)
        const alias = own.find(alias => {
          let title = alias.title.replace(partLabel, ' ')
          // Some native primary titles use the same part number without a label. This is consulted only after an explicit release Part
          // N matches the independently stored target Part N, never for arbitrary trailing digits.
          title = title.replace(new RegExp(`\\s+${part}$`), ' ')
          return body && body === identityKeyForTarget(releaseIdentityHeadline(title), target)
        })
        if (alias) return literalAlias(alias, true)
      }
      return null
    }
    const ordinalClaims = releaseTitle.split('|').map(ordinalClaim)
    if (ordinalClaims.every(Boolean)) return ordinalClaims[0]
    // Episode subtitles are descriptive only after the complete, unshared raw
    // catalog title and explicit episode label have independently identified the file.
    const titledEpisode = !/[\\/]/.test(releaseTitle) && /\.(?:mkv|mp4|webm)$/i.test(releaseTitle) &&
      /^(.*?)\s+[-–—]\s*(\d{1,3})(?:v\d+)?\s+[-–—]\s+(.+)$/.exec(releaseTitle)
    if (titledEpisode && !bracketNamesSeparateWork(titledEpisode[3]) && !bracketMatchesRelatedTitle(titledEpisode[3], target)) {
      const rawKey = foldAlnum(releaseIdentityHeadline(titledEpisode[1]))
      const own = aliases.find(alias => alias.strong && sourceBoundOwnInstallment(alias.title, target) &&
        (target.rawSearchTitles || []).some(raw => foldAlnum(raw) === alias.key) && rawKey === alias.key)
      if (own) return literalAlias(own, true)
    }
    const bilingual = releaseTitle.split('|')
    if (bilingual.length > 1) {
      const claims = bilingual.map(segment => {
        const key = releaseIdentityKeyForTarget(segment, target)
        return aliases.find(alias => alias.strong && key === identityKeyForTarget(alias.title, target) && sourceBoundOwnInstallment(alias.title, target))
      })
      if (claims.every(Boolean)) return literalAlias(claims[0], true)
    }
    // Fully bracketed release headings can carry the literal work in one segment. Require no unbracketed subtitle; the independent
    // bracket guard still vetoes every unexplained work marker beside that identity.
    if (!releaseTitle.replace(/\[[^\]]*\]/g, '').trim()) {
      for (const match of releaseTitle.matchAll(/\[([^\]]+)\]/g)) {
        const key = identityKeyForTarget(releaseIdentityHeadline(match[1]), target)
        const own = aliases.find(alias => alias.strong && key === identityKeyForTarget(alias.title, target))
        if (own) return literalAlias(own, sourceBoundOwnInstallment(own.title, target))
      }
    }
    // The source establishes the work ID; a substantial literal prefix still ties
    // an abbreviated filename to the frozen title. Never accept arbitrary names.
    const sourceLine = spacedLine(releaseTitle)
    const named = /^(.*?)\s[-–—]\s*\d{1,3}\s*[-–—]\s+.+\.(?:mkv|mp4|webm)$/i.exec(sourceLine)
    const headline = releaseIdentityHeadline(named ? named[1] : sourceLine)
    const prefix = headline.replace(/\s*[-–—]\s*\d{1,3}\s*[-–—]\s*.+$/, '').trim()
    const key = identityKeyForTarget(prefix, target)
    // A prefix that is itself a related entry's name names that entry, and a later installment does not own its franchise's bare head.
    const prefixBase = canonicalTitle(prefix).base
    const relatedPrefix = Number(target.seasonHint) > 1 || relatedAny(target, relation => relation.relationType === 'PREQUEL' ||
      titleAny(relation, title => canonicalTitle(title).base === prefixBase))
    if (key.length >= 8 && titleWords(prefix).length >= 2) {
      const words = titleWords(prefix)
      const alias = !relatedPrefix && aliases.find(alias => alias.key.startsWith(key) && alias.key !== key &&
        titleWords(alias.title).slice(0, words.length).join(' ') === words.join(' '))
      if (alias) return literalAlias(alias)
      const installment = /^(.*?)\s+(R\d{1,2})$/i.exec(prefix)
      if (installment && titleWords(installment[1]).length >= 2) {
        const head = foldAlnum(installment[1])
        const tail = foldAlnum(installment[2])
        const owned = aliases.find(alias => alias.key.startsWith(head) && alias.key.endsWith(tail) &&
          titleWords(alias.title).slice(0, titleWords(installment[1]).length).join(' ') === titleWords(installment[1]).join(' '))
        if (owned) return literalAlias(owned, sourceBoundOwnInstallment(owned.title, target))
      }
    }
  }
  for (const alias of aliases) {
    if (!alias.strong) continue
    // A raw title occurring as a prefix of a longer headline is only a search match. Exact work identity is required here; otherwise
    // `Franchise: Side Story` certifies itself through a generic `Franchise` synonym.
    if (identityKey && identityKey === identityKeyForTarget(alias.title, target)) {
      return literalAlias(alias, sourceBoundOwnInstallment(alias.title, target))
    }
  }

  const wantSeason = benchmarkSeasonHint(target)
  const statedSeason = seasonTokenFromReleaseTitle(releaseTitle)
  if (Number.isFinite(wantSeason) && wantSeason > 0 && statedSeason === wantSeason) {
    for (const alias of aliases) {
      const aliasKey = identityKeyForTarget(alias.title, target)
      const aliasBodyKey = identityKeyForTarget(alias.body, target)
      // `Target Show Season 2` can reduce to the shared `Target Show` base here. The stated S02 is useful search/selection context, but
      // it is not an independent work identity once a directly related entry explicitly owns that base too. A full, literal `Target
      // Show Season 2` spelling remains the target-specific proof.
      // A name counting another season in words (`overDress Season 4` of `will+Dress Season 2`) claims the target's season only
      // where no other own name states it (`To Loveru Season 2` of TVDB's season 4 does); a closing numeral is the name's.
      if (!alias.bodyStrong || aliasBodyKey === aliasKey || (![null, wantSeason].includes(seasonWorded(alias.title)) &&
        aliases.some((other) => other.bodyKey !== alias.bodyKey && seasonWorded(other.title) === wantSeason))) continue
      // `Example Saga: Side Story S02E01` contains its parent's base and correct season, but its identity is not `Example Saga`.
      // Containment is search evidence; exact residual identity is verification evidence.
      if (identityKey && identityKey === aliasBodyKey) {
        return { kind: 'literal_base_plus_season', alias: alias.body, aliasKey: alias.bodyKey }
      }
    }
  }
  const prequelName = prequelNamedLine(releaseTitle, target, identityKey, statedSeason, published)
  if (prequelName) return { kind: 'literal_base_plus_season', ...prequelName }
  // The line's leading work name, read the way a release parser reads it (cut at the first episode, season, bracket or source tag),
  // against each name's canonical form: `Show 2nd Season`, `Show S2` and `Show Season 2` are one name; so are `Show!` and `SHOW`.
  const lead = canonicalTitle(releaseTitlePrefix(releaseTitle))
  if (lead.base) {
    const season = lead.season ?? seasonTokenFromReleaseTitle(releaseTitle)
    const part = lead.part ?? partSplitNumber(releaseTitle)
    const own = aliases.find((alias) => {
      const c = canonicalAlias(alias.title)
      // A part-numbered name with no season of its own: `2nd Season` spells its `Part 2`,
      // unless another work answers to that season of the name.
      const asPart = c.part > 1 && c.season == null && part == null && season === c.part &&
        !competingOwners(target, `${lead.base}|${season}|1`).length
      return c.base === lead.base && (c.part ?? 1) === (asPart ? season : part ?? 1) &&
        (asPart || (c.season ?? 1) === (season ?? 1) || (c.season == null && season != null && season === benchmarkSeasonHint(target)))
    })
    if (own) return literalAlias(own)
  }
  // An opening of the target's own title that another work's title opens with too (`Kino's Journey - The Beautiful World`, the 2017
  // series' and the 2003 one's), on a line stating the target's own start year: the year names this version, unless a work related
  // to it or answering to its names, or two catalog works opening so (`sameYearOpening`), premiered that year too.
  const year = Number(target?.year)
  if (lead.base && year > 0 && explicitTitleYears(releaseTitle).includes(year)) {
    const opening = ownTitleList(target).flatMap((title) => titleOpeningCuts(title))
      .find((cut) => canonicalTitle(cut).base === lead.base)
    const opens = (name) => String(canonicalTitle(name).base || '').startsWith(lead.base)
    if (opening && !sameYearOpening(opening, year) && !relatedAny(target, (relation) => Number(relation?.year) === year && titleAny(relation, opens)) &&
        !(target?.aliasOwners || []).some((owner) => Number(owner?.year) === year && Number(owner?.id) !== Number(target?.anilistId) && opens(String(owner.key || '').split('|')[0]))) {
      return { kind: 'literal_alias', alias: opening, aliasKey: foldAlnum(opening) }
    }
  }
  // `Shinsekai Yori - From the New World - 09`: two names of the target, one after the other.
  const names = releaseTitlePrefix(releaseTitle).split(/\s+[-–—]\s+/)
  if (names.length === 2) {
    const claims = names.map((name) => titleEvidence(name, target))
    if (claims.every((claim) => claim?.kind === 'literal_alias')) return claims[0]
    // Or an own title and another own title's closing words (`One Piece Movie 04 - Dead End Adventure`, `ownTitleWithOwnSubtitle`).
    if (claims[0]?.kind === 'literal_alias' && ownTitleWithOwnSubtitle(names.join(' - '), target)) return claims[0]
  }
  return null
}

const canonicalAliasCache = new Map()
function canonicalAlias (title) {
  let c = canonicalAliasCache.get(title)
  if (!c) {
    if (canonicalAliasCache.size > 50000) canonicalAliasCache.clear()
    c = canonicalTitle(title)
    canonicalAliasCache.set(title, c)
  }
  return c
}

/**
 * `Show!! - 04` names the installment a run of marks numbers (`Show!!: Subtitle` beside
 * `Show!: Subtitle`) when a related entry is spelled with that run and the target is not. A
 * related title stating its installment in words besides (`Show!! Second Season`) carries the
 * run as the franchise's name, not as its installment.
 */
function relatedPunctuationInstallment (headline, target) {
  const marked = /[!?♪]{2,}$/.test(String(headline || '').trim()) && markedKey(headline)
  if (!marked) return false
  const spells = (titles, numbering = false) => (titles || []).some((title) => markedKey(title).startsWith(marked) &&
    !(numbering && (canonicalAlias(title).season > 1 || canonicalAlias(title).part > 1)))
  return !spells(allTargetTitles(target)) && relatedAny(target, (relation) => spells(relation.titles, true))
}
const markedKey = (value) => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}!?♪]+/gu, '')

/**
 * A line's name closing in an own title's marks short of a question mark (`Why the Hell are You Here, Teacher!` for `... Teacher!?`,
 * `Mama Puri!` for `Mama Puri!?`): the title spelled short, no other installment. The marks that number seasons repeat one mark
 * (`Hataraku Maou-sama!!`); none is dropped here. Not where a related work is titled with the line's marks.
 */
function questionMarkDropped (headline, target) {
  const closing = (text) => /([!?]+)\s*$/.exec(String(text || '').trim())?.[1] || ''
  const marks = closing(headline), key = foldAlnum(headline)
  if (!marks || !key) return false
  if (relatedAny(target, (relation) => titleAny(relation, (title) => foldAlnum(title) === key && closing(title) === marks))) return false
  return allTargetTitles(target).some((title) => {
    const own = closing(title)
    return foldAlnum(title) === key && own.length > marks.length && own.startsWith(marks) && own.slice(marks.length).includes('?')
  })
}

/** A separately named sibling in a release is affirmative evidence against this target. */
/**
 * A related work's title that is one of the target's own names and the target's own kind word (`Show Special` beside the special
 * `Show`), the work having premiered after the line went out: the line naming it so names the target, the only work of the name then.
 */
function ownNameKindAfterLine (title, target, relation, published) {
  const ownKind = OWN_FORMAT_WORD[formatOf(target)]
  if (!ownKind || !premieredAfter(relation, published)) return false
  const bare = foldAlnum(String(title).replace(new RegExp(ownKind.source, 'gi'), ' '))
  return bare !== foldAlnum(title) && literalTitles(target).some((own) => foldAlnum(own) === bare)
}

function siblingEvidence (releaseTitle, target, published = null) {
  const related = Array.isArray(target?.relatedTitles) ? target.relatedTitles : []
  // A later part's own title spelled whole names that part as much (`Shiguang Dailiren: Yingdu Pian`, two parts on).
  const named = [...related, ...(Array.isArray(target?.sequelChain) ? target.sequelChain : [])]
  if (!named.length) return null
  const forms = [foldAlnum(releaseTitle), foldAlnum(stripReleaseNoise(releaseTitle))].filter(Boolean)
  const targetKeys = targetAliases(target).flatMap((alias) => [alias.key, alias.bodyKey]).filter(Boolean)
  // A bracket only qualifying the own name it closes (`ownNameCopy`: `Fruits Basket (2019) - The Final Season`, `Kimetsu no Yaiba
  // (Demon Slayer) (Dub) - Yuukaku-hen`): a title running on from an own name is spelled across it.
  const unyeared = String(releaseTitle).replace(/\s*[([]([^()[\]]+)[)\]]/g, (group, text) => ownNameCopy(text.trim(), target) ? ' ' : group)
  // A prequel's name beside the target's own season stated names the target (`prequelSeasonNames`).
  const stated = seasonTokenFromReleaseTitle(releaseTitle)
  const prequelNamesTarget = new Set(stated > 1 && (stated === benchmarkSeasonHint(target) || ownDeclaredSeason(target, stated))
    ? prequelSeasonNames(target, releaseTitle, stated).map(foldAlnum) : [])
  // A franchise telling its installments apart by a closing run of marks (`Futabu!`, then `Futabu!!`) spells the target's
  // other names so too: a related title the line closes in the target's own run, its own being another (`Futa Club!!`
  // beside the prequel's `Futa Club`), names the target.
  const runOf = (title) => /([!?]+)\s*$/.exec(String(title || '').trim())?.[1] || ''
  const ownRuns = [...new Set(allTargetTitles(target).filter((own) => runOf(own) && related.some((relation) => titlesOf(relation)
    .some((title) => foldAlnum(title) === foldAlnum(own) && runOf(title) !== runOf(own)))).map(runOf))]
  // A one-episode work (a pilot, a film) is none a line stating a run of episodes names (`Show - 001-100 + Pilot`).
  const span = releaseEpisodeSpan(releaseTitle, allTargetTitles(target))
  for (const relatedTarget of named.filter((relation) => !(Number(relation?.episodes) === 1 && span?.lo >= 1 && span.hi > span.lo))) {
    // A name stating a season in words of a work that premiered after the line went out is none the line names (`Show 2nd Season
    // - 01` posted while the target, the second part, aired, years before the second season).
    const later = premieredAfter(relatedTarget, published)
    for (const value of relatedTarget?.titles || []) {
      const alias = String(value || '').trim()
      const key = foldAlnum(alias)
      // A title closed by marks no own title carries (`Gintama°` beside the target's `Gintama'`) names its work where the line closes
      // its letters so; a parent's names its side story's lines too (`Gintama° Love Potion Arc` for the OVA).
      const run = CLOSING_MARK_RUN.exec(alias)?.[1]
      if (key.length >= 4 && run && !/^[!?]$/.test(run) && !later && relatedTarget.relationType !== 'PARENT' && !allTargetTitles(target).some((own) => own.includes(run)) &&
        namesClosedBy(releaseTitle, key, run)) return { id: Number(relatedTarget.id) || null, alias }
      if (!key || !isStrongAlias(alias) || prequelNamesTarget.has(key) || ownNameKindAfterLine(alias, target, relatedTarget, published) ||
        (later && /\bseasons?\b/i.test(alias) && canonicalTitle(alias).season > 1)) continue
      if (ownRuns.some((run) => runOf(alias) !== run && namesClosedBy(releaseTitle, key, run))) continue
      // A common franchise head is not a sibling identity. Only a title that adds information beyond every target alias can disqualify
      // the candidate. Skip a relation alias that is only the target's shared head. A relation title that extends the target with its
      // own subtitle is precisely the positive sibling evidence.
      if (targetKeys.some((targetKey) => targetKey.includes(key))) continue
      // A sequel digit must not match the prefix of a year or a larger number:
      // `Stone 2` is not literal sibling evidence in `Stone (2019)`.
      const pattern = new RegExp(`${/^\d/.test(key) ? '(?<![0-9])' : ''}${key}${/\d$/.test(key) ? '(?![0-9])' : ''}`)
      // Nor is a title closing in a count spelled by a name and the episode set off after it (`Show - 2`,
      // a folder's `Show` joined to a file's `Episode 02`): the count must be the name's own.
      // A later part's title only word for word (`Sailor Moon S` is not spelled by `Sailor Moon Season 01`).
      // A count closing the name, word for word, with no dash before it is the name's (`Show 2 [BD]`), as one before a pack word
      // (`Show - 2 - Batch`); the name runs up to the first bracket after the group's.
      // (Across a bracket, word for word and letter for letter: `Show (English Dub) - S03E03` spells no `Show S`, `Show☆Mahou` no `Show:
      // Maho`.)
      const spelled = (line) => ` ${latinWords(line).join(' ')} `.includes(` ${latinWords(alias).join(' ')} `)
      const across = (line) => pattern.test(foldAlnum(line)) && spelled(line)
      const closed = /\d$/.test(key) && spelled(leafName(releaseTitle).replace(/^(?:\s*[[(][^\])]*[\])])+/, '').split(/[[(]/)[0]
        .replace(/\s[-–—~]\s*\d+(?!\d|\s*[-–—]\s*(?:batch|complete)\b)/gi, ' '))
      if ((closed || (/\d$/.test(key) ? [foldAlnum(releaseIdentityHeadline(releaseTitle))] : forms).some((form) => pattern.test(form)) ||
        (targetKeys.some((own) => key.length > own.length && key.startsWith(own)) && across(/\d$/.test(key) ? releaseIdentityHeadline(unyeared) : unyeared))) &&
        (related.includes(relatedTarget) || [releaseTitle, unyeared].some(spelled))) {
        return { id: Number(relatedTarget.id) || null, alias }
      }
    }
  }
  // `[Kai] Show - 01` beside the related `Show Kai`: a bracket holding exactly what a related
  // title adds to this target's name names that work.
  const brackets = [...String(releaseTitle || '').matchAll(/\[([^\]]+)\]|\(([^)]+)\)/g)]
    .map((m) => foldAlnum(m[1] ?? m[2])).filter((key) => key.length >= 2)
  for (const relatedTarget of brackets.length ? related : []) {
    for (const value of relatedTarget?.titles || []) {
      const key = foldAlnum(value)
      // A related title the target's own names spell too (`Fruits Basket (2019)` inside the sequel's `Fruits Basket (2019) 2`, `Show:
      // Subtitle` inside `Show: Subtitle Season 2`) is the franchise's name, not a sibling's: a bracket holding its qualifier says
      // nothing against the target.
      if (!key || prequelNamesTarget.has(key) || targetKeys.some((targetKey) => targetKey.includes(key))) continue
      // The line spelling a fuller own name than the shared head (`Appleseed Alpha (Movie)` beside
      // `Appleseed` + `Movie`) names the target, its bracket only the format.
      if (targetKeys.some((targetKey) => key.length > targetKey.length && key.startsWith(targetKey) &&
          !targetKeys.some((own) => own.length > targetKey.length && own.startsWith(targetKey) && forms.some((form) => form.includes(own))) &&
          brackets.includes(key.slice(targetKey.length)))) return { id: Number(relatedTarget.id) || null, alias: String(value) }
    }
  }
  return null
}

/**
 * The run of marks the line closes a title of the target's own in, a single one too (`Futabu! Ep._1` for `Futabu!` beside
 * the sequel `Futabu!!`, `Futa-bu!! 02 END` for `Futabu!!`): the installment the line spells by marks. 0 for none.
 */
function ownMarkRun (line, target) {
  // A single closing mark is the line's only beside the target's native title closed so too (`ふた部! - Futabu! Ep._1-5`): a group
  // drops a run's second mark as often (`Hataraku Maou-sama! - 01` may be `Hataraku Maou-sama!!`).
  const nativeClosed = (mark) => (target?.nativeTitles || []).some((title) => {
    const native = String(title || '').trim().normalize('NFKC')
    return native.endsWith(mark) && !/[!?]$/.test(native.slice(0, -1)) && String(line).normalize('NFKC').includes(native)
  })
  return Math.max(0, ...allTargetTitles(target).map((own) => {
    const run = /([!?]+)\s*$/.exec(String(own).trim())?.[1]
    return run && foldAlnum(own).length >= 4 && (run.length > 1 || nativeClosed(run)) && namesClosedBy(line, foldAlnum(own), run) ? run.length : 0
  }))
}

/** The line spells a name whose letters are `base` closed by `run` (`Show. - 01`, not `Show.S01E01`). */
function namesClosedBy (releaseTitle, base, run) {
  const line = spacedLine(releaseTitle)
  // A name spelled with spaces, the mark followed by a space, a bracket or nothing (not `Show.-.S01` scene dots).
  for (let at = line.indexOf(run); at > 0; at = line.indexOf(run, at + 1)) {
    // The name's own letters close on the mark: no other script between (`Show 名前! - 01` closes the native name).
    if (/^(?:\s|[\])]|$)/.test(line.slice(at + run.length)) && /[\p{L}\p{N}]/u.test(line[at - 1]) && / /.test(line.slice(0, at)) &&
      line.slice(0, at).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').endsWith(base)) return true
  }
  return false
}

/**
 * The line closes a whole own name in a period while none of the target's titles closes in a mark at
 * all (`Show. - 01` for `Show`; `Show? ` spelled `Show.` is the target's own mark): catalogs set
 * installments apart so (`Show.` the second season of `Show`), and the work so named may be beyond the
 * target's direct relations.
 */
const unownedClosingPeriod = (line, target) => {
  // Latin-script names only: a translated title's own punctuation (`...可爱！`) is no mark of the romaji name.
  const latin = allTargetTitles(target).filter((title) => !/[^\p{Script=Latin}\P{L}]/u.test(title))
  // A period before the first season the target is (`... Second Life. S01 (Group)`) stops the sentence, where no other work
  // related to the target or answering to its names is titled so.
  const self = Number(target?.anilistId)
  const others = [...relatedTitleList(target).map((title) => canonicalTitle(title).base),
    ...(target?.aliasOwners || []).filter((owner) => Number(owner?.id) !== self).map((owner) => String(owner?.key || '').split('|')[0])]
  const firstStop = (title) => (Number(target?.seasonHint) || 1) === 1 && !others.includes(canonicalTitle(title).base)
  return !latin.some((title) => /[^\p{L}\p{N}\s)\]]\s*$/u.test(title)) && latin.some((title) => foldAlnum(title).length >= 8 &&
    namesClosedBy(firstStop(title) ? String(line || '').replace(/\.(?=[\s_]+(?:S0*1(?:E\d|(?![\p{L}\p{N}]))|Season[\s_]*0*1(?!\d)))/giu, '') : line, foldAlnum(title), '.'))
}

/** Strictly literal episode syntax; parser guesses are not benchmark proof. */
function numberedFileClaim (title, target) {
  const basename = leafName(title)
  const match = /^(.*?)\s+0*(\d{1,3})(?:v\d+)?\s*\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i.exec(basename)
  if (match) return { title: match[1], episode: Number(match[2]) }
  if (!sourceBoundTargets.has(target)) return null
  // A padded filename episode before technical tags is equally literal, but only an exact native-bound work prefix may claim it. Read
  // each entire tag; a hidden sibling subtitle, year or title-owned trailing digit is not noise.
  const tagged = /^(.*?)\s+(\d{2,3})(?:v\d+)?\s*((?:(?:\[[^\]]*\]|\([^)]*\))\s*)+)\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i.exec(basename)
  if (!tagged || !Number(tagged[2])) return null
  const tags = [...tagged[3].matchAll(/\[([^\]]*)\]|\(([^)]*)\)/g)].map(match => match[1] ?? match[2])
  if (!tags.length || tags.some(tag => !isTechnicalBracketContent(tag, target) || /\b(?:19|20)\d{2}\b/.test(tag))) return null
  const prefixKey = releaseIdentityKeyForTarget(tagged[1], target)
  if (!(target.rawSearchTitles || []).some(alias => sourceBoundOwnInstallment(alias, target) &&
      prefixKey === identityKeyForTarget(alias, target))) return null
  return { title: tagged[1], episode: Number(tagged[2]) }
}

/** A claim `read` makes of the match `pattern` finds in a file's name, else null. */
const fileNameClaim = (pattern, read) => (title) => { const match = pattern.exec(leafName(title)); return match ? read(match) : null }
/** A file's explicit season followed by an episode and technical delimiter. */
const seasonNumberedFileClaim = fileNameClaim(/^(.*?\bS\d{1,2})\s+0*(\d{1,3})(?=\s*[(\[])(.*\.(?:mkv|mp4|webm))$/i,
  (match) => ({ title: match[1] + match[3], episode: Number(match[2]) }))
const seasonEpisodeNamedFileClaim = fileNameClaim(/^(.*?\bS\d{1,2}E\d{1,3})\s*[-–—]\s*.+\.(?:mkv|mp4|webm)$/i,
  (match) => ({ title: match[1] }))
const prefixNumberedFileClaim = fileNameClaim(/^0*(\d{1,3})\.\s+(.+\.(?:mkv|mp4|webm))$/i,
  (match) => ({ title: match[2], episode: Number(match[1]) }))

// The words an OVA's and a special's own files label their numbers with.
const KIND_LABEL = { OVA: '(?:OVA|OAD|OAV)', SPECIAL: '(?:Specials?|SP)' }

/**
 * An OVA's or a special's file numbered by its own kind (`Residence OVA 01 -Inside a Twisted Mind-`, `Angel's Feather - OVA #1 - Omen`,
 * `Rakugo Shinjuu OAD 第01話`, `Samurai After - Special 01`): the number its format's word labels is its episode, at most its count,
 * when the name before the word is an own literal title (`titleEvidence`), no related work's title, and no own title spells that label
 * (`Sono OVA 2`). A parent's head before it (`High School DxD BorN - SP01`, `ACCA 13-ku Kansatsu-ka - SP01`) is no own title: which of
 * the parent's extras it is stays open. The name is the claim's title, the alias the reading's evidence may match.
 */
function kindNumberedFileClaim (line, target) {
  const label = KIND_LABEL[formatOf(target)]
  const count = Number(target?.episodes)
  if (!label || !/\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i.test(line)) return null
  const leaf = leafName(line).replace(/^(?:\s*\[[^\]]*\]\s*)+/, '')
  const match = new RegExp(`^(.*?)[\\s_.-]+${label}[\\s_.-]*(?:#|第)?\\s*0*(\\d{1,3})(?:v\\d)?(?:話)?(?=[\\s_.\\])[(-]|$)`, 'i').exec(leaf)
  const episode = Number(match?.[2])
  const name = match?.[1].replace(/[\s_.-]+$/, '')
  // Words after the number naming another video of it (`Angel's Feather - OVA 1 Digest Video`, a recap, a trailer) are no episode.
  const rest = match ? leaf.slice(match.index + match[0].length).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/[_.]/g, ' ') : ''
  if (!match || !(episode >= 1) || (count > 0 && episode > count) || PACK_EXTRA_JUNK.test(rest) ||
    /\b(?:digests?|recaps?|summary|making|omake|bonus|commentary)\b/i.test(rest) || titleEvidence(name, target)?.kind !== 'literal_alias' ||
    relatedTitleList(target).some((title) => foldAlnum(title) === foldAlnum(name))) return null
  const spelled = new RegExp(`${label}[\\s_.-]*0*${episode}(?!\\d)`, 'i')
  return literalTitles(target).some((title) => spelled.test(String(title))) ? null : { title: name, episode }
}

// The words any extra's file labels its number with (`OVA 01`, `OAD`, `SP1`, `Special 01`, `ONA 2`).
const EXTRA_KIND_LABEL = '(?:OVA|OAD|OAV|ONA|Specials?|SP)'
// Each kind's words in a title, plurals too (`Kuma Miko OVAs`).
const KIND_WORD = { OVA: /\bo(?:va|ad|av)s?\b/i, ONA: /\bonas?\b/i, SPECIAL: /\b(?:specials?|sps?)\b/i }

/**
 * An extra's one selected video named by its one serial parent's whole title and an extra's kind word, the extra's wanted number after
 * the word or none for a one-episode extra (`[H&D-HAS] Sansha Sanyou - SP01` of `Sansha Sanyou Specials`, `Kuma Miko - OVA 1` of
 * `Kuma Miko OVAs`, `Danchigai - OVA`), where that parent relates no other extra out by the torrent (`extras`, known): what
 * `parentPackLoneExtra` reads in the parent's pack, read in any torrent. Nothing else answers to the parent's name: no other related
 * work bears it, and the shared-name index has no work for it but the parent and the extra. No words after the number name another
 * video of it or another work's episode: only tags follow (`Kurokami Special 黒神 The Animation - 01` is no special's file). The word is
 * the target's kind: its format's, or one its own titles carry (`Kuma Miko OVAs`, a special); another kind is another extra's (`Ika
 * Musume OVA - 01` beside the Specials). The torrent's videos so named are the extra's run: a one-episode extra's alone, a longer one's
 * numbering within its count (`Special 01` beside `Special 02` and `03` is no one-episode special; `Special 01..09` no 8-episode
 * run). Its doubts of whose name it bears and which extra it is (`PARENT_PACK_SETTLES`) are settled; an extra's marker (a `Bonus/`,
 * `Menu/` or `Events/` folder, an `[Event]` tag: a bonus video under the episode's name), any conflict or other doubt stays. Returns the
 * settled verification, else null.
 */
function parentHeadKindFile (target, verification, path, published, paths = [path]) {
  const count = Number(target?.episodes)
  const wanted = Number(target?.nextEpisode)
  if (!verification || !targetIsExtra(target) || !(wanted >= 1 && wanted <= count)) return null
  const parents = relatedOf(target).filter((relation) => ['PREQUEL', 'PARENT'].includes(relation?.relationType) && serialFormat(relation))
  if (parents.length !== 1 || !Array.isArray(parents[0].extras)) return null
  if (parents[0].extras.some((extra) => Number(extra?.id) !== Number(target?.anilistId) && !premieredAfter(extra, published))) return null
  const start = instantMs(target?.startAirDate)
  if (start != null && published != null && published < start - DAY_MS) return null
  const labelled = (file) => new RegExp(`^(.*?)[\\s_.-]+(${EXTRA_KIND_LABEL})(?:[\\s_.-]*#?\\s*0*(\\d{1,3})(?:v\\d)?)?(?=[\\s_.\\])[(-]|$)`, 'i')
    .exec(leafName(file).replace(/^(?:\s*\[[^\]]*\]\s*)+/, ''))
  const leaf = leafName(path).replace(/^(?:\s*\[[^\]]*\]\s*)+/, '')
  const match = labelled(path)
  if (!match) return null
  // The torrent's videos named so: the extra's run, within its count.
  const run = paths.filter((other) => isDeliveryVideoPath(other)).map(labelled)
    .filter((other) => other && foldAlnum(other[1].replace(/[\s_.-]+$/, '')) === foldAlnum(match[1].replace(/[\s_.-]+$/, '')))
  if (count === 1 ? run.length > 1 : run.some((other) => other[3] != null && Number(other[3]) > count) || run.length > count) return null
  const kind = /^o(?:va|ad|av)$/i.test(match[2]) ? 'OVA' : /^ona$/i.test(match[2]) ? 'ONA' : 'SPECIAL'
  if (kind !== formatOf(target) && !literalTitles(target).some((title) => KIND_WORD[kind].test(title))) return null
  const stated = match[3] == null ? null : Number(match[3])
  if (stated == null ? count !== 1 : stated !== wanted) return null
  const rest = leaf.slice(match.index + match[0].length).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
  if (/[\p{L}\p{N}]/u.test(rest)) return null
  const name = match[1].replace(/[\s_.-]+$/, '')
  const key = foldAlnum(name)
  if (key.length < 3 || !(parents[0].titles || []).some((title) => foldAlnum(title) === key) ||
    relatedOf(target).some((relation) => relation !== parents[0] && titleAny(relation, (title) => foldAlnum(title) === key))) return null
  const owners = ownershipReadings(name).flatMap((reading) => sharedNameIndex().get(ownershipKey(reading)) || [])
  if (!owners.every((row) => [Number(target?.anilistId), Number(parents[0].id)].includes(Number(row.id)))) return null
  const readings = [verification.pathVerification, verification.basenameVerification, verification.contextualVerification].filter(Boolean)
  if (![verification, ...readings].every((item) => !(item.conflicts || []).length &&
    (item.uncertainties || []).every((doubt) => PARENT_PACK_SETTLES.has(doubt)))) return null
  const settle = (reading) => reading && { ...reading, verdict: 'verified', conflicts: [], uncertainties: [],
    evidence: [...(reading.evidence || []).filter((value) => value !== 'missing_explicit_episode'), 'parent_head_kind_file'] }
  return { ...verification, verdict: 'verified', conflicts: [], uncertainties: [], pathVerification: settle(verification.pathVerification),
    basenameVerification: settle(verification.basenameVerification), contextualVerification: settle(verification.contextualVerification) }
}

/**
 * Whether the target is the only work answering to a name of its own: no related work bears it or is a serial work (a franchise's
 * seasons), no alias owner but the target holds it, and the shared-name index has no other work for it.
 */
function soleNamedWork (target, alias) {
  const base = canonicalAlias(alias).base
  const self = Number(target?.anilistId)
  if (!base || base.length < 4 || relatedOf(target).some((relation) => serialFormat(relation) ||
    titleAny(relation, (title) => canonicalAlias(title).base === base))) return false
  if ((target?.aliasOwners || []).some((owner) => Number(owner?.id) !== self && String(owner?.key || '').split('|')[0] === base)) return false
  return ownershipReadings(alias).flatMap((reading) => sharedNameIndex().get(ownershipKey(reading)) || []).every((row) => Number(row.id) === self)
}

/** Literal episode membership for one multi-episode video, independent of the selector: a joined `SxxEaaEbb` names one file whatever
 * follows it; a dashed run only on a video file name (on a listing it is the release's span). */
function statedFileEpisodes (title) {
  const basename = leafName(title)
  const run = /(?:^|[^A-Za-z0-9])S\d{1,2}E(\d{1,3})((?:E\d{1,3}|-E?\d{1,3})+)(?=$|[^A-Za-z0-9])/i.exec(basename) ||
    /(?:^|[^A-Za-z0-9])\d{1,2}x(\d{1,3})((?:-\d{1,3})+)(?=$|[^A-Za-z0-9])/i.exec(basename)
  if (!run || Number(run[1]) < 1 || (!/^E/i.test(run[2]) && !/\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i.test(basename))) return null
  const episodes = [Number(run[1])]
  for (const next of run[2].matchAll(/(-?E?)(\d{1,3})/gi)) {
    const episode = Number(next[2])
    const previous = episodes.at(-1)
    if (episode <= previous || episode - previous > 12) break
    if (next[1].startsWith('-')) {
      for (let included = previous + 1; included < episode; included++) episodes.push(included)
    }
    episodes.push(episode)
  }
  return episodes
}

/** A bracketed CRC32 (`[E6EB9AA8]`) or another eight-character hash (`[E2PDGTEG]`): a checksum, never an `E6` episode label. */
const CHECKSUM_BRACKET = /[[(](?:[0-9A-Fa-f]{8}|(?=[A-Z]*\d)[0-9A-Z]{8})[\])]/g

export function statedEpisode (title, target, bare = true) {
  const line = spacedLine(title).replace(CHECKSUM_BRACKET, ' ')
  // A file numbered in two orders is its broadcast order's episode (`- 03 (TV 07)`: 7).
  const aired = broadcastOrderEpisode(line)
  if (aired) return aired
  // A complete literal work name followed by "- 05 - Episode Title 1" states episode five. This is a contradiction check even without a
  // native catalog reference: the subtitle's last digit cannot certify episode one instead.
  const named = /^(.*?)\s[-–—]\s*0*(\d{1,3})(?:v\d+)?\s*[-–—]\s+(?!\d).+\.(?:mkv|mp4|webm)$/i.exec(line)
  if (named && titleEvidence(named[1], target) &&
      (sourceBoundTargets.has(target) || !allowedSearchEpisodes(target).includes(Number(named[2])))) return Number(named[2])
  // `S03E17.5` / `Episode 12.5` is a half episode (a recap between two), never the whole number.
  const sxe = /(?:^|[^A-Za-z0-9])S\d{1,2}E(\d{1,3})(?![0-9]|[.,]5(?![0-9]|\.(?!(?:mkv|mp4|m4v|avi|webm)\b)))/i.exec(line)
  if (sxe) return Number(sxe[1])
  const seasonFile = seasonNumberedFileClaim(line)
  if (seasonFile && titleEvidence(seasonFile.title, target)) return seasonFile.episode
  const prefixFile = prefixNumberedFileClaim(line)
  if (prefixFile && titleEvidence(prefixFile.title, target)) return prefixFile.episode
  const kindFile = kindNumberedFileClaim(line, target)
  if (kindFile) return kindFile.episode
  // An ordinal is no label's number (`Kyoushitsu e 2nd Season`: the particle, then a season).
  const labelled = /(?:^|[^A-Za-z0-9])(?:EP?|Episode)\.?\s*[-–—]?\s*0*(\d{1,3})(?![0-9]|[.,]5(?![0-9]|\.(?!(?:mkv|mp4|m4v|avi|webm)\b))|(?:st|nd|rd|th)\b)/i.exec(line)
  // A label an own title spells is the title's (`Koroshiya 1 The Animation Episode 0`, `X OVA: Episode 0`): it states no episode.
  if (labelled && !ownLabelNumbers(target).has(Number(labelled[1]))) return Number(labelled[1])
  // Require a real, positive season on the left. Release groups such as `[0x539]` are common and look superficially like `01x02`;
  // treating their suffix as an episode turns a clean pack into a fabricated contradiction in the independent oracle.
  const xNotation = /(?:^|[^A-Za-z0-9])0*(\d{1,2})x0*(\d{1,3})(?![0-9]|[.,]5(?![0-9]|\.(?!(?:mkv|mp4|m4v|avi|webm)\b)))/i.exec(line)
  if (xNotation && Number(xNotation[1]) > 0) return Number(xNotation[2])
  // A torrent file has a real video extension instead of the release-title `[1080p]` delimiter. Accept that shape explicitly; a loose
  // `- 1080` would otherwise turn a resolution suffix into an episode, so the extension is part of the proof. `Show - 3 - 06`: a small
  // number set off by dashes before the episode is a season's, not the episode. Release notes may follow the number (`- 124 VOSTFR HD
  // (720p)`, `- 201 RAW (TX)`, `- 08 ENG SUBS.mp4`), and a bilingual name after a bar (`- 04 | Classroom of the Elite II [English
  // Dub]`).
  const pair = seasonDashPair(line)
  if (pair) return pair.episode
  const dash = /\s[-–—]\s*0*(\d{1,3}|(?!19\d\d|20[0-4]\d)\d{4}(?!\s+[-–—]\s*\d))(?:\s?v\d+)?(?:\s+(?:END|FINAL|FIN|RAW|VOSTFR|VOSTA|ENG(?:\s+SUBS?)?|HD|x26[45]|HEVC|AV1|10bit|\d{3,4}p|\d{2,3}(?:\.\d+)?fps)\b)*(?=\s*(?:[[(]|$|[-–—]\s|\|\s|\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)\b))/i.exec(line)
  // The name after the bar is the work's other name, or the franchise head its own names open with (`Overlord II - 04 | Overlord`);
  // one naming another related work instead (`Overlord - 04 | Overlord II`) leaves the number to neither.
  const barName = dash && /^\s*\|\s*([^[(|]*[^[(|\s.])/.exec(line.slice(dash.index + dash[0].length).replace(/\.(?:mkv|mp4|m4v|avi|mov|webm)$/i, ''))?.[1]
  // A related work other than a prequel titled with the name itself (`Grappler Baki: Saidai Tournament-hen - 04 | BAKI`, the 2018
  // `Baki`) is that work's name, though the target's own names open with it (`BAKI the Grappler II`).
  const barKey = barName ? foldAlnum(barName) : ''
  const barOther = !!barName && bracketPhraseMatchesRelatedTitle(barName, target) &&
    ((!titleEvidence(barName, target) && !allTargetTitles(target).some((title) => foldAlnum(title).startsWith(barKey))) ||
      (relatedAny(target, (relation) => !['PREQUEL', 'PARENT'].includes(relation?.relationType) && titleAny(relation, (title) => foldAlnum(title) === barKey)) &&
        !(target?.rawSearchTitles || allTargetTitles(target)).some((title) => foldAlnum(title) === barKey)))
  if (dash) return barOther ? null : Number(dash[1])
  // `Show #01 - Title`, `Show #1 [360p]`: the count after a number sign, the name before it a literal target name.
  const sign = /^(.*?)\s*#\s*0*(\d{1,3})(?:v\d+)?(?=\s*(?:[-–—[(]|$|\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)\b))/i.exec(line)
  if (sign && Number(sign[2]) > 0 && titleEvidence(sign[1], target)) return Number(sign[2])
  if (!bare) return null
  // Real files commonly use "Death Note 01 .mkv". Accept the terminal number only when removing it leaves a literal target alias; a
  // title numeral or arbitrary tail cannot become episode evidence. This rule is deliberately unavailable for tracker headlines.
  const terminal = numberedFileClaim(line, target)
  if (terminal && target && titleEvidence(terminal.title, target)) return terminal.episode
  return bareNumberClaim(line, target)?.episode ?? null
}

/** The numbers an own literal title labels as an episode (`Koroshiya 1 The Animation: Episode 0`: 0), none the target's own keys. */
function ownLabelNumbers (target) {
  if (!target) return new Set()
  const keys = new Set(allowedSearchEpisodes(target).map(Number))
  return new Set(literalTitles(target).flatMap((title) => [...String(title).matchAll(/(?:^|[^A-Za-z0-9])(?:EP?|Episode)\.?\s*[-–—]?\s*0*(\d{1,3})(?!\d)/gi)]
    .map((m) => Number(m[1]))).filter((n) => !keys.has(n)))
}

/**
 * `Show - 3 - 06`, `Show (2022) - 2 - 01v2`: a season numeral (2-19, written unpadded) and the episode after it, each set off by
 * spaced dashes (`- 01 - 12` is a range, `- 05 - 12 (Title)` an episode and its title).
 */
function seasonDashPair (line) {
  const m = /\s[-–—]\s*([2-9]|1\d)\s+[-–—]\s+0*(\d{1,4})(?:v\d+)?(?=\s*(?:[[(]|$|\.(?:mkv|mp4|m4v|avi|mov|webm)\b))/i.exec(String(line || ''))
  return m && Number(m[2]) > 0 && Number(m[1]) !== Number(m[2]) ? { season: Number(m[1]), episode: Number(m[2]) } : null
}

/**
 * `Show 17 (BD 720p)`: a bare number right after a complete target name is its episode. Not
 * when the whole line is itself a name (`Show 2`) that this target or another work answers to.
 */
function bareNumberClaim (title, target) {
  // `Show 548[VFR-HD]`: a bracket closing the number ends the name as a spaced one does.
  const headline = releaseTitlePrefix(String(title || '').replace(/(\d)(?=[[(])/g, '$1 ')).replace(/\s+(?:END|FINAL|FIN)$/i, '')
  const line = leafName(title).replace(/\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv|ogm)$/i, '')
    .replace(/_/g, ' ').replace(/^(?:\s*\[[^\]]*\])+/, '').trim()
  // `Show (2019) 011 (720p)`: the name ends in its year bracket, and the number right after it is the episode.
  const dated = /^(.+?[([](?:19|20)\d{2}[)\]])\s+0*(\d{1,4})(?:\s?v\d+)?(?=\s*(?:[[(]|$))/i.exec(line)
  if (dated && target && titleEvidence(dated[1], target)) return { title: dated[1], episode: Number(dated[2]) }
  // `Show 28 SUB - Episode Title (480p)`: a number closing a complete target name, then the episode's own title (no
  // number of its own) after a dash. A number the target's count cannot hold is no episode of it (`Gundam 0083 - ...`).
  // Padded or three digits wide, the number needs no dash before the title (`Show_020_Episode_Title`, `Show_210_Title`): a
  // name's own numeral is neither (one that is, `Cyborg 009`, is a name the checks below know). The title opens as one does, a
  // capital before small letters (`The_Battle`), not a tag (`984_VOSTFR`).
  const titled = /^(.*\S)\s+0*(\d{1,4})(?:\s?v\d+)?(?:\s+(?:SUB|DUB|RAW))?\s+[-–—]\s+(?=\p{L})(?!.*[-–—]\s*\d)(.*)$/iu.exec(line) ||
    /^(.*?\S)\s+(0\d{1,3}|[1-9]\d{2})(?:\s?v\d+)?\s+(?=\p{Lu}\p{Ll}|[AI]\s)(?!.*[-–—]\s*\d)(.*)$/u.exec(line)
  const count = Number(target?.episodes)
  // The name runs up to the number: no dashed number and no listing (`Show - 20 & 21 - Batch`) before it, and no bracket left
  // open (`Show S03 (BD) (Show Season 03 Blu ray)`: the number inside is the bracket's, a season).
  // Nor a related work's subtitle after it (`Show 2 - The Enchanted Parade` is the second film).
  const words = String(titled?.[3] || '').replace(/[[(].*$/, '')
  const rest = foldAlnum(words)
  const relatedSubtitle = rest.length >= 6 && relatedAny(target, (relation) => titleAny(relation, (title) => foldAlnum(title).includes(rest)))
  if (titled && target && !relatedSubtitle && !/\s[-–—~]\s*\d|[&+,~]$|[([【][^)\]】]*$/.test(titled[1]) && Number(titled[2]) > 0 && (!(count > 0) || Number(titled[2]) <= count) && titleEvidence(titled[1], target)) {
    // Nor when `<Name> N` reads as a name: a season numeral (`Infinite Stratos 2 - World Purge OVA`, `Psycho-Pass 3 - First
    // Inspector`; an episode is padded, `Natsume Yuujinchou 02 - Shigure and the Girl`), the target's or another
    // work's name as spelled (`Digimon Adventure 02 - ...`), a name of the target's ledger or of the shipped catalog index. Nor when the words after the dash are no episode's title:
    // an episode, season or volume label (`S01E02`, `Vol.01`), a format word or counted kind (`OVA`, `ED01`), or an extras word
    // opening them (`extrasPhraseOpening`: `Opening`, `Special Edition`, `Soundtrack`); inside an episode's title a word is its
    // own (`Collection of Key Animation Films`).
    const work = line.slice(0, line.indexOf(titled[2], titled[1].length) + titled[2].length).trim()
    const labelled = /\bS\d{1,2}(?:E\d|\b)|\b(?:EP?|Episode|Vol(?:ume)?)\.?\s*\d|\b\d{1,2}x\d/i.test(words)
    const named = canonicalTitle(work)
    // A franchise naming its installments by a closing count (`Yami Shibai 2` beside `Yami Shibai`) names one by any unpadded,
    // unversioned count after the name (`Yami Shibai 10 - ...`, not `Show 15v2 - ...`).
    const head = canonicalTitle(titled[1]).base
    const countedFranchise = !/\s0\d*$/.test(work) && !/^\s?v\d/i.test(line.slice(work.length)) && Number(titled[2]) >= 2 && relatedAny(target, (relation) =>
      titleAny(relation, (title) => { const c = canonicalTitle(title); return !!c.numeral && c.base === head }))
    if (named.numeral || countedFranchise || workOwnershipKeys(allTargetTitles(target)).has(ownershipKey(named)) || competingOwners(target, ownershipKey(named)).length ||
        (sharedNameIndex().get(ownershipKey(named)) || []).some((row) => row.id !== Number(target?.anilistId)) ||
        labelled || extrasPhraseOpening(words, target) || [...words.matchAll(WORK_KIND)].some((m) => FORMAT_WORD.test(m[0]) || /\d$/.test(m[0]))) return null
    return { title: titled[1], episode: Number(titled[2]) }
  }
  const match = /^(.*\S)\s+0*(\d{1,4})(?:\s?v\d+)?$/i.exec(headline)
  if (!match || !target || !titleEvidence(match[1], target) || titleEvidence(headline, target)) return null
  // `The Final Season 4 S04`: a number after `Season` that a season token restates is the season.
  if (/\bseason$/i.test(match[1]) && new RegExp(`\\bS0*${Number(match[2])}(?:E\\d|\\b)`, 'i').test(title)) return null
  const whole = canonicalTitle(headline)
  if (whole.season != null && competingOwners(target, ownershipKey(whole), { episode: Number(match[2]) }).length) return null
  return { title: match[1], episode: Number(match[2]) }
}

/** `- 395b`, `- 561a`, `- 395.5`, `S03E17.5`, `Episode 12.5`: a segment or a half of episode N. */
function segmentEpisode (title) {
  const m = /(?:\s[-–—]\s*|(?:^|[^A-Za-z0-9])(?:S\d{1,2}E|EP?\.?\s*|Episode\s*))0*(\d{1,4})(?:[abc]|[.,]5)(?=$|[\s_)\]([-]|\.(?:mkv|mp4|m4v|avi|webm)\b)/i
    .exec(spacedLine(title).replace(CHECKSUM_BRACKET, ' '))
  return m ? Number(m[1]) : null
}

function statedSeasonFromXNotation (title) {
  const match = /(?:^|[^A-Za-z0-9])0*(\d{1,2})x0*\d{1,3}(?![0-9])/i.exec(String(title || ''))
  return match ? Number(match[1]) : null
}

/**
 * Whether a stated episode number reads the same under local and absolute numbering. With
 * a prior-episode offset (`absoluteEpisode - nextEpisode`, 13 after a 13-episode S1), a
 * number above the offset is also an absolute number: `- 14` is S2E01 to an absolute group
 * and S2E14 to a local one. A named installment settles only a requested local number at
 * or below the offset, or an absolute alternative beyond the entry's own episode count.
 */
function installmentNumberingSettled (target, episode, fileEpisodes, span) {
  const wanted = Number(target?.nextEpisode)
  const count = Number(target?.episodes)
  const absolute = Number(target?.absoluteEpisode)
  const offset = Number.isFinite(absolute) && Number.isFinite(wanted) && absolute > wanted ? absolute - wanted : 0
  const localOnly = value => offset === 0 || value <= offset
  const beyondLocal = value => Number.isInteger(count) && count > 0 && value > count
  if (fileEpisodes) {
    return (fileEpisodes.includes(wanted) && fileEpisodes.every(localOnly)) || fileEpisodes.every(beyondLocal)
  }
  if (span) return (wanted >= span.lo && wanted <= span.hi && localOnly(span.lo)) || beyondLocal(span.lo)
  return episode == null || (episode === wanted && localOnly(episode)) || beyondLocal(episode)
}

function hasNonDefaultExternalEpisodeIdentity (target) {
  return [target?.tvSlotEpisode, target?.mappedEpisode, target?.absoluteEpisode]
    .map(Number)
    .some((episode) => Number.isFinite(episode) && episode > 1)
}

function isStandaloneTarget (target) {
  const format = formatOf(target)
  const episodes = Number(target?.episodes)
  const latest = Number(target?.latestAired)
  // AniZip can number a film inside a franchise's external episode sequence. That number does not turn the film itself into a
  // serialized episode: an unnumbered, exact-title whole-film release can still identify its bytes. Explicit release episode numbers
  // and multi-film component checks remain subject to their own verification below.
  if (format === 'MOVIE' && targetPart(target) <= 1) return true
  // `nextEpisode: 1` is a placeholder for many OVA/Special entries. If ani.zip/TVDB carries a non-default identity (Special 14, OVA
  // mapped to 13), an unnumbered generic release cannot prove which sibling it is.
  if (hasNonDefaultExternalEpisodeIdentity(target) || targetPart(target) > 1) return false
  // A count AniList does not know is one episode only for an extra that is not airing and has
  // no ani.zip episode after it: a series of unknown length (`Sazae-san`) is no single work.
  return format === 'MOVIE' || episodes === 1 || (latest === 1 && !(episodes > 1) && !target?.followingAirDate &&
    !target?.airing && !['TV', 'TV_SHORT'].includes(format))
}

// A one-episode work named by a literal title of its own, with no format word, that shares a word with a related work's name
// and adds words of its own no related name holds (`Natsume Yuujinchou: Itsuka Yuki no Hi ni`, not `Show OVA`), while no
// related work's name says as much: the name is the work, whatever number ani.zip files it under.
function ownOneEpisodeWorkNamed (target, evidence) {
  if (evidence?.kind !== 'literal_alias' || Number(target?.episodes) !== 1 || targetPart(target) > 1 || FORMAT_WORD.test(evidence.alias)) return false
  const bare = (name) => foldAlnum(String(name).replace(/\b(?:the|ova|oad|oav|ona|specials?|movie|gekijou?ban)\b|\d+/gi, ' '))
  const own = bare(evidence.alias)
  // A related work titled under the name with words of its own (`Show: Subtitle` beside `Show`, a side story under the special's
  // name) answers to its own words, not to the name alone.
  const spelled = (text) => String(text || '').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) || []
  const named = spelled(evidence.alias)
  const related = relatedTitleList(target).filter((title) => { const opening = spelled(title); return !(opening.length > named.length && named.every((word, at) => opening[at] === word)) })
  const relatedWords = new Set(related.flatMap(titleWords))
  const words = titleWords(evidence.alias).filter((word) => /\p{L}/u.test(word))
  return words.some((word) => word.length >= 3 && relatedWords.has(word)) &&
    words.filter((word) => !relatedWords.has(word)).join('').length >= 4 &&
    !related.map(bare).some((other) => other && (own === other || other.startsWith(own) || (own.startsWith(other) && own.length - other.length < 4)))
}

export function seasonalTargetIsExtra (target) {
  const format = formatOf(target)
  if (format === 'OVA' || format === 'SPECIAL') return true
  if (format !== 'ONA') return false
  // ONA describes distribution, not necessarily an extra. A multi-episode ONA without a frozen parent association is an independently
  // numbered series. Parent-bound shorts and one-off specials still need extra identity proof.
  const episodes = Number(target?.episodes)
  if (!Number.isInteger(episodes) || episodes < 2) return true
  if (Number(target?.extrasParentSeasonHint) > 0) return true
  if (extrasParentTitles(target?.titles || []).length > 0) return true
  // A parent it shares its name with (`Show Mini` under `Show`); one of another name is its franchise's (`Fate/kaleid liner
  // Prisma☆Illya` under `Fate/stay night`), and the ONA a series of its own.
  const bases = titlesOf(target).map((title) => canonicalTitle(title).base).filter((base) => base.length >= 3)
  return relatedAny(target, relation =>
    relation.relationType === 'PARENT' &&
    ['TV', 'TV_SHORT', 'ONA', 'OVA', 'SPECIAL', 'MOVIE'].includes(String(relation.format).toUpperCase()) &&
    titleAny(relation, (title) => { const base = canonicalTitle(title).base; return base.length >= 3 && bases.some((own) => own.startsWith(base) || base.startsWith(own)) }))
}

const targetIsExtra = seasonalTargetIsExtra

/** The frozen parent association is evidence for an otherwise seasonless one-entry extra. */
function benchmarkSeasonHint (target) {
  const direct = Number(target?.seasonHint)
  if (Number.isFinite(direct) && direct > 0) return direct
  const parent = Number(target?.extrasParentSeasonHint)
  return targetIsExtra(target) && Number.isFinite(parent) && parent > 0 ? parent : null
}

/**
 * The season this entry is: its frozen season, or 1 for a series with no serial prequel, or 2 for one whose catalog name is its one
 * serial prequel's title closed by a 2 (`GANTZ 2` after `GANTZ`), that prequel the whole chain before it.
 */
export function targetInstallment (target) {
  const hint = benchmarkSeasonHint(target)
  if (hint != null || targetIsExtra(target)) return hint
  const prequels = relatedOf(target).filter(serialPrequel)
  if (!prequels.length) return 1
  const names = new Set((prequels[0].titles || []).map(foldAlnum).filter(Boolean))
  return prequels.length === 1 && Number(prequels[0].episodes) > 0 && Number(target?.chainEpisodes) === Number(prequels[0].episodes) &&
    catalogAliases(target).some((alias) => { const m = /^(.*\S)\s+0*2$/.exec(String(alias.title).trim()); return !!m && names.has(foldAlnum(m[1])) }) ? 2 : null
}

/**
 * An OVA run's direct prequel that is an OVA run itself (`Top wo Nerae! GunBuster`, six episodes, before the six of `Top wo Nerae 2!
 * DIEBUSTER`): the series the run is the next season of, as a TV prequel is a TV sequel's.
 */
const ovaRunPrequel = (target, relation) => relation?.relationType === 'PREQUEL' && formatOf(target) === 'OVA' && formatOf(relation) === 'OVA' &&
  Number(target?.episodes) > 1 && Number(relation?.episodes) > 1

/**
 * Whether a season a line states is one the target's own catalog names declare (`Fairy Tail Season 2` of `FAIRY TAIL (2014)`,
 * TVDB's season 5) and, where the target's season is known, the target's own (`ownNameSeason`). A name closing a serial
 * prequel's whole title with the number declares it too (`Haikyuu!! TO THE TOP 2` after `Haikyuu!! TO THE TOP`), and is the
 * target's own on those terms alone; a line stating no episode (`GANTZ Season 2`, a pack) is left to its files.
 * @param {any} target
 * @param {number} season
 * @param {number | null} episode
 */
export function catalogOwnSeason (target, season, episode) {
  const prequelNames = new Set(relatedOf(target).filter((relation) => serialPrequel(relation) || ovaRunPrequel(target, relation))
    .flatMap((relation) => relation.titles || []).map(foldAlnum).filter(Boolean))
  const closesPrequel = (title) => { const m = /^(.*\S)\s+0*([2-9]|[1-9]\d)$/.exec(String(title).trim()); return !!m && Number(m[2]) === Number(season) && prequelNames.has(foldAlnum(m[1])) }
  const aliases = catalogAliases(target)
  // A short key's season (`showname s3`, AniDB's count) beside names declaring TVDB's own season of the target (`Show Season 2`)
  // is no season of the target's.
  const mapped = Number(target?.mappedSeason)
  if (mapped >= 1 && mapped !== Number(season) && aliases.some((alias) => aliasDeclaresSeason(alias.title, mapped)) &&
    aliases.some((alias) => aliasDeclaresSeason(alias.title, season)) &&
    aliases.every((alias) => !aliasDeclaresSeason(alias.title, season) || /^[a-z0-9]+ s\d+$/.test(alias.title))) return false
  // A work TVDB numbers on as season 1, with no serial sequel, is the season its place in a numbering chain makes it: season 1 as the
  // first of its own (no serial prequel: `NEET Kunoichi S01E03-E04`) or with TVDB's own number of the key (`Synduality: Noir S01E18`
  // of Part 2), else its place in the chain of a work whose name it answers to (`Hanyou no Yashahime S02E13` of `Hanyou no Yashahime:
  // Ni no Shou`, the one sequel `Hanyou no Yashahime` runs on into).
  const secondOfChain = mapped === 1 && !relatedAny(target, serialSequel) && ((season === 1 &&
    (!relatedAny(target, serialPrequel) || episode === Number(target?.mappedEpisode))) ||
    (target?.aliasOwners || []).some((owner) => Number(owner?.chain?.[season - 2]) === Number(target?.anilistId)))
  return ((aliases.some((alias) => aliasDeclaresSeason(alias.title, season)) || secondOfChain) && (benchmarkSeasonHint(target) == null || ownNameSeason(target, season, episode))) ||
    (aliases.some((alias) => closesPrequel(alias.title)) && ownNameSeason(target, season, episode ?? Number(target?.nextEpisode)))
}

/**
 * Whether a season the target's own catalog name declares (`Seraph of the End S2`, `The Asterisk War 2nd Season`) is the target
 * on a line stating it with one of its own keys, where TVDB files the target under another season (season 1 numbered on): a
 * sequel with a serial prequel, no related serial work answering to a name of that season.
 * @param {any} target
 * @param {number} season
 * @param {number | null} episode
 */
function ownNameSeason (target, season, episode) {
  const related = target?.relatedTitles || []
  return Number(episode) >= 1 && Number(episode) <= Number(target?.episodes) &&
    related.some((relation) => serialPrequel(relation) || ovaRunPrequel(target, relation)) &&
    !related.some((relation) => serialFormat(relation) && titleAny(relation, (title) => aliasDeclaresSeason(title, season)))
}

const anthologyMembers = new WeakMap()
/**
 * Whether a name the target answers to names one of its parts rather than the target: a catalog synonym spelling one of
 * its primary names closed by a count that is no season or part the target is (`FASTENING DAYS 3` beside `FASTENING
 * DAYS`), or one member's name of an anthology (a work of several episodes answering to at least as many names sharing no
 * word with its primary names, each one member's title: `The Ultraman` of an animators' showcase).
 * @param {string} alias
 * @param {any} target
 * @param {string[]} primary the target's primary names
 */
function partName (alias, target, primary) {
  const key = foldAlnum(alias)
  if (!key || primary.some((name) => foldAlnum(name) === key)) return false
  const counted = /^(.*\S)\s+0*([2-9]|[1-9]\d)$/.exec(String(alias).trim())
  if (counted && primary.some((name) => foldAlnum(name) === foldAlnum(counted[1])) &&
    ![benchmarkSeasonHint(target), targetPart(target)].includes(Number(counted[2]))) return true
  if (!anthologyMembers.has(target)) {
    const own = new Set(primary.flatMap(titleWords).filter((word) => word.length >= 3))
    const members = catalogAliases(target).filter((name) => !titleWords(name.title).some((word) => own.has(word))).map((name) => name.key)
    anthologyMembers.set(target, Number(target?.episodes) >= 3 && members.length >= Number(target.episodes) ? new Set(members) : new Set())
  }
  return anthologyMembers.get(target).has(key)
}

function targetPart (target, exactOwnEntry = false) {
  const explicit = Number(target?.partHint)
  if (Number.isFinite(explicit) && explicit > 0) return explicit
  const primaryHasPart = [target?.title, target?.english, target?.displayTitle, target?.rawSearchTitles?.[0]]
    .some(title => partSplitNumber(title || '') > 0)
  // Only independently source-bound, unique literal entry identity can supersede
  // an arc ordinal found exclusively in secondary aliases. Explicit cour facts win.
  if (!primaryHasPart && exactOwnEntry) return null
  for (const alias of targetAliases(target)) {
    const part = partSplitNumber(alias.title)
    // A secondary story-arc ordinal shared by multiple catalog installments is
    // not evidence that this entry starts at the Nth cour. Keep primary/explicit parts.
    if (!primaryHasPart && part > 0 && relatedAny(target, relation =>
      titleAny(relation, title => partSplitNumber(title) === part))) continue
    if (Number.isFinite(part) && part > 0) return part
  }
  return null
}

/**
 * A film's own counted name (`Show Movie 2`, `Show Part 1` for the film that installment is), no related work
 * answering to it: a name of the film's own, not its franchise's head.
 */
function filmOwnCount (target, alias) {
  const count = /\b(?:movie|film|part|chapter)\s*0*(\d{1,2})$/i.exec(String(alias).trim())
  return formatOf(target) === 'MOVIE' && !!count && Number(count[1]) === Number(target?.absoluteEpisode) &&
    !relatedAny(target, (relation) => titleAny(relation, (title) => foldAlnum(title) === foldAlnum(alias)))
}

/**
 * The line names the target only by a head it shares with an earlier or homonymous work that
 * the ownership ledger may not hold. The ledger is the user's list (plus its relation nodes),
 * so an empty owner set is not evidence that nobody else answers to the name. Two shapes say
 * that somebody does, whatever the ledger holds:
 * - one of the target's own names spells the line's key with a title year (`Show (2025)`,
 *   `Show (2001)`) that the line does not state: the catalog wrote the year because another
 *   work is called `Show`. Likewise when every own name of that key carries `The Animation`
 *   and the line does not;
 * - the target is a later installment (a frozen season or part above 1) whose PREQUEL among
 *   its direct relations is only an extra (an OVA, or a one-episode ONA, bridging two seasons), matched by a
 *   season-free name while the line states no season or part: the earlier season the bare
 *   head names first is two hops away, outside the evidence the target carries. A serial
 *   prequel answering to the claimed name on an unformatted line is evidence either way (the
 *   ownership check reads it); one that carries the claimed head only in another shape (a
 *   multi-episode `Show (ONA)`, `Show: Second Season`) is not, so the doubt stays. An entry
 *   with no prequel at all is a franchise's first entry, whatever season TVDB files it under
 *   (a long-runner's `S04`).
 * - the matched name closes in a symbol mark (`Show▽`, `Show☆`) the line omits, and a parent or
 *   prequel series among the direct relations has a title opening with the bare head
 *   (`Show: Long Subtitle`): the mark is what sets this entry apart from that series, which
 *   fansubs name by the head alone.
 * The line settles it by stating the target's own year, that alias year, its own punctuation
 * run, a later season or part, or a number that only the target's season-continuous numbering
 * reaches. A stated `S01` settles nothing (a homonym's first season is spelled so too), and a
 * `(TV)` qualifier sets the target apart only from a film or extra of the name (the year and
 * `The Animation` shapes), never from an earlier TV season. A known work of the name that the
 * line's numbers set aside (`setAsideByNumber`: a one-episode OVA beside a `1-12` pack, a shorter
 * work beside a pack folder numbering past its count) accounts for the year or `The Animation` the
 * target's catalog title carries against it.
 *
 * @returns {boolean | 'name'} 'name' when the doubt is the name's own (a synonym of another work, a
 *   catalog year or `The Animation` the line leaves out): no pack or folder context settles that one.
 */
function unqualifiedHeadClaim (target, claim, { years, statedNumber, alias = '', headline = '', tvMarked = false, setAsideByNumber = false, formatted = false, statedBase = '', published = null, wholeRun = false, weekly = null, line = '' }) {
  // A stated later season or part names an installment; a stated `S01` does not: a homonym's
  // or a remake's first season is spelled `S01` too (`Show S01E05`).
  if ((claim.season != null && claim.season !== 1) || claim.part != null || filmOwnCount(target, alias)) return false
  // An extra's catalog title spelled whole with its own kind word, numbered within its own count (`Show OVA (01-05)`
  // for the five-episode `Show OVA`), is qualified by that title already, whatever its era.
  const count = Number(target?.episodes)
  if (targetIsExtra(target) && [target?.title, target?.english, target?.displayTitle].some((title) => title && foldAlnum(title) === foldAlnum(alias)) &&
    namesOwnKind(headline, target) && Number.isFinite(statedNumber) && statedNumber >= 1 && (!(count > 0) || statedNumber <= count) &&
    spellsWholeExtraName(headline, alias)) return false
  const mark = CLOSING_SYMBOL_MARK.exec(String(alias).trim())?.[1]
  if (mark && !String(headline).includes(mark) && relatedAny(target, (relation) =>
    ['PARENT', 'PREQUEL'].includes(relation?.relationType) && serialFormat(relation) &&
    titleAny(relation, (title) => {
      const head = String(title).split(/\s*[:：]\s+|\s+[-–—]\s+/)[0]
      return head !== String(title) && canonicalAlias(head).base === claim.base
    }))) return true
  const ownYear = Number(target?.year)
  if (ownYear > 0 && years.includes(ownYear)) return false
  if (extraNamedByFranchiseHead(target, { statedNumber, formatted, mark, alias, aliasFormatted: !!claim.formatted, headline, bases: [claim.base, statedBase] })) return true
  if (projectedHeadClaim(target, claim, { alias, headline, statedBase })) return true
  const absolute = Number(target?.absoluteEpisode)
  if (Number.isFinite(statedNumber) && absolute === statedNumber && absolute !== Number(target?.nextEpisode)) return false
  // Nor AniList's whole chain counted on to the key past the target's own count: no earlier season of the head runs that far.
  if (countsOn(target) && statedNumber - Number(target.chainEpisodes) === Number(target?.nextEpisode) && statedNumber > count &&
    chainCountOpen(target, line || headline, statedNumber, published)) return false
  if (synonymHeadClaim(target, claim, alias, published, line)) return 'name'
  const key = ownershipKey(claim)
  const yearSpellings = allTargetTitles(target).map(canonicalAlias)
    .filter((c) => c.year != null && ownershipKey(c) === key).map((c) => c.year)
  // A qualifier against a known work the line's numbers already set aside proves nothing more. An extra's qualifier is not accounted
  // for so: a sibling extra the numbers set aside is not the series of the name, which numbers on past any one extra and which the
  // evidence need not hold (`Show (2000)` OVA beside the 1993 OVA and the 2012 series of the name). Nor does a qualifier against a work
  // of another year say anything about a release published in the target episode's own broadcast week (before the next episode aired):
  // the work of the name airing then is the target, not a remake or original years apart. A disc rip was not made from that broadcast.
  const following = instantMs(target?.followingAirDate)
  const airingWeek = (published != null && following != null && published < following + AIRDATE_MARGIN_MS && !discSourced(line)) ||
    (weekly != null && publishedWhileAiring(target, published, weekly))
  // A pack folder numbering the whole run of a work whose primary catalog name is the line's name holds
  // that work: a homonym the target is only a synonym of (`Show (2020)` for `Show Gou`) is not settled so.
  const primaryRun = wholeRun && [target?.title, target?.english].some((title) => title && ownershipKey(canonicalAlias(title)) === key &&
    canonicalAlias(title).year == null && !ANIMATION_QUALIFIER.test(title))
  const qualifierOpen = !tvMarked && !airingWeek && !primaryRun && (!setAsideByNumber || targetIsExtra(target))
  if (qualifierOpen && yearSpellings.length && !yearSpellings.some((year) => years.includes(year))) return 'name'
  // `The Animation` sets an adaptation apart from the work it adapts and from other adaptations of it (`Show the Animation` beside the
  // earlier `Show` series): when every own title answering to the claimed name carries it, a line without it names the bare work.
  const keyTitles = allTargetTitles(target).filter((title) => ownershipKey(canonicalAlias(title)) === key)
  if (qualifierOpen && keyTitles.length && keyTitles.every((title) => ANIMATION_QUALIFIER.test(title)) && !ANIMATION_QUALIFIER.test(headline)) return 'name'
  if (targetIsExtra(target) || !(benchmarkSeasonHint(target) > 1 || targetPart(target) > 1)) return false
  const prequels = relatedOf(target).filter((relation) => relation?.relationType === 'PREQUEL')
  // A one-episode ONA between two seasons is an extra, not the earlier season.
  const serialPrequels = prequels.filter((relation) => serialFormat(relation) &&
    Number(relation.episodes) !== 1)
  // Only a head of the target's own name is in question: one the target's other names run on from with a subtitle or a later
  // installment (`Show` beside `Show 2nd Season`). A line spelling a whole name of the target's own (`Show: Subtitle`), or the only
  // name a long series has (TVDB's season split of one entry beside a film or a one-episode ONA prequel), names it.
  if (!serialPrequels.length) return prequels.length > 0 && !ownClosingMarkStated(alias, headline) && headOfOwnName(target, claim)
  // A serial prequel is evidence only when it answers to the claimed name on an unformatted line, so the ownership check has read it.
  // One that carries the claimed head only in another shape (`Show (ONA)`, `Show: Second Season`, `Show True Route`) leaves the first
  // season the bare head names two hops away, outside the evidence; one with a name of its own (`Other Story` before `Show`, `Show`
  // before `Show Root A`) says nothing about it.
  const spellings = (relation) => titlesOf(relation).map(canonicalAlias).filter((c) => c.base)
  const answers = serialPrequels.some((relation) => spellings(relation).some((c) => !c.formatted && ownershipKey(c) === key))
  return !answers && serialPrequels.some((relation) => spellings(relation).some((c) => c.base.startsWith(claim.base)))
}

// `The Animation` or `TV` closing every own name of the key: the catalog sets the target apart from the bare work.
const ANIMATION_QUALIFIER = /\b(?:animation|tv)\b/i

/**
 * A name the target answers to only as a synonym (none of its romaji, English or native titles reads
 * so), on a line stating no later season, part or own year. Relation nodes carry no synonyms, so
 * whether another work of the franchise answers to it too is beyond the evidence:
 * - for an extra or a film whose name holds no word beyond what its related works' titles spell
 *   (`Minami-ke OVA`, `Gochiusa OVA` beside `Gochiusa 2`): every extra or film of the franchise
 *   answers to such a name;
 * - for a translation or abbreviation sharing no word with the target's own titles (`Mi feliz
 *   matrimonio`, `End Tale`), once a work of the same kind precedes or accompanies it (a later
 *   series: a prequel, a later season or part; an extra or a film beside a related one of its kind).
 */
function synonymHeadClaim (target, claim, alias, published = null, line = '') {
  const catalog = [target?.title, target?.english, target?.displayTitle, ...(target?.nativeTitles || [])].filter(Boolean)
  if (!alias || !claim.base || !catalog.length || catalog.some((title) => canonicalAlias(title).base === claim.base)) return false
  const related = target?.relatedTitles || []
  const words = titleWords(alias).filter((word) => !FORMAT_WORD.test(word))
  const catalogWords = new Set(catalog.flatMap(titleWords))
  const relatedWords = new Set(related.flatMap((relation) => titlesOf(relation).flatMap(titleWords)))
  // A word glued to its own title's (`nisekoi2`) is that title's.
  const translated = !words.some((word) => [...catalogWords].some((own) => word === own || (own.length >= 4 && word.startsWith(own))))
  const film = formatOf(target) === 'MOVIE'
  if (targetIsExtra(target) || film) {
    // A work of its kind out only after the release was published is not named by it.
    const kin = related.some((relation) => (film ? String(relation.format).toUpperCase() === 'MOVIE' : ['OVA', 'SPECIAL'].includes(String(relation.format).toUpperCase())) &&
      !premieredAfter(relation, published))
    // A name holding only the franchise's words (`Show Movie`) is the franchise's for every work of its kind
    // once there is another one, or when it leaves out the words the catalog title adds (`Show: Subtitle`), unless
    // the line spells it whole in the work's own era (`inOwnEra`), before a later work of its kind, and no work but the series
    // it is filed under answers to it (`ownedOnlyByParent`);
    // a translation, only beside another work of its kind.
    const franchiseOnly = words.every((word) => relatedWords.has(word))
    const ownWords = [...catalogWords].filter((word) => !relatedWords.has(word) && !FORMAT_WORD.test(word))
    return kin ? franchiseOnly || translated : franchiseOnly && ownWords.length > 0 && !words.some((word) => ownWords.includes(word)) &&
      !(inOwnEra(target, published) && spellsWholeExtraName(line, alias) && ownedOnlyByParent(target, ownershipKey(claim)))
  }
  return translated && (benchmarkSeasonHint(target) > 1 || targetPart(target) > 1 || related.some((relation) => relation?.relationType === 'PREQUEL'))
}

/**
 * `Show S2 - 27` for a long series (`Show`, 1983) that has no serial prequel: the stated season
 * is only TVDB's split of that one entry's run, and when another series of the name sits beside
 * it outside its own chain (a remake, an alternative version: `Show (2018)`), that series' own
 * second season answers to `Show S2` as well. That season is a relation hop further away, often
 * outside the ledger, so neither the owners found nor the season match settle it; the target's
 * own year on the line does.
 *
 * @param {any} target
 * @param {ReturnType<typeof canonicalTitle>} claim the claimed name with the stated season
 * @param {number | null} statedSeason the season the line states
 * @param {number[]} years the years the line states
 */
function remakeSeasonOpen (target, claim, statedSeason, years) {
  if (!(Number(statedSeason) > 1) || targetIsExtra(target) || !claim.base) return false
  const ownYear = Number(target?.year)
  if (ownYear > 0 && years.includes(ownYear)) return false
  const related = target?.relatedTitles || []
  // A serial prequel makes the stated season the franchise's own count, read by the season gates.
  if (related.some(serialPrequel)) return false
  return related.some((relation) => !['PREQUEL', 'SEQUEL', 'PARENT'].includes(relation?.relationType) && serialFormat(relation) &&
    Number(relation.episodes) !== 1 && titleAny(relation, (title) => canonicalAlias(title).base === claim.base))
}

/**
 * The claimed name is a head of another of the target's own names: one runs on from it with
 * words of its own (`Show` of `Show: Subtitle`) or names a later installment of it (`Show` of
 * `Show 2nd Season`, `Show 2`).
 *
 * @param {any} target
 * @param {ReturnType<typeof canonicalTitle>} claim
 */
function headOfOwnName (target, claim) {
  if (!claim.base) return false
  const installment = `${claim.season ?? 1}|${claim.part ?? 1}`
  // The catalog's own names: the expanded search titles also carry season spellings generated
  // from the season hint (`Show 3rd Season` for a long series TVDB splits), no name of its own.
  return [...literalTitles(target), target?.title, target?.english].filter(Boolean).some((title) => ownershipReadings(title).some((c) => c.base.startsWith(claim.base) &&
    // An arc word alone (`Show: Subtitle-hen` beside `Show: Subtitle`) runs on into no other name.
    ((c.base.length > claim.base.length && !ARC_WORD_ONLY.test(c.base.slice(claim.base.length))) ||
      (c.base === claim.base && `${c.season ?? 1}|${c.part ?? 1}` !== installment))))
}
const ARC_WORD_ONLY = /^(?:hen|arc)$/

/** The matched name's own closing mark (`Show*`, `Show▽`), spelled on the line. */
function ownClosingMarkStated (alias, headline) {
  // A full-width mark (`＊`) is the one a line spells in ASCII (`*`).
  const mark = CLOSING_MARK_RUN.exec(String(alias).normalize('NFKC').replace(TRAILING_BRACKETS, '').trim())?.[1]?.trim()
  return !!mark && !/^[!?]$/.test(mark) && String(headline).normalize('NFKC').includes(mark)
}

/**
 * A mixed-script name matched through its Latin letters alone (`Show Ω`, `Show: <Thai words>`)
 * on a line that spells none of its other letters: the line states the bare Latin head. Unless
 * an all-Latin title of the target answers to that head at the installment claimed, the head is
 * another work's name as much as this one's (`Show` beside the original `Show`), whatever the
 * ledger holds.
 */
function projectedHeadClaim (target, claim, { alias, headline, statedBase }) {
  if (!droppedForeignLetters(alias, headline) || !statedBase || canonicalAlias(latinProjection(alias)).base !== statedBase) return false
  // Only a closing letter or two of another script (`Ω`, `Δ`) numbers an installment; a whole
  // subtitle in another script (`Show <Japanese subtitle>`) is a gloss of the same name.
  const foreignTail = /((?:[^\p{Script=Latin}\P{L}]\p{M}*)+)[^\p{L}\p{N}]*$/u.exec(String(alias).trim())?.[1] || ''
  if (!foreignTail || [...foreignTail.replace(/\p{M}/gu, '')].length > 2) return false
  const own = workOwnershipKeys(allTargetTitles(target).filter((title) => latinProjection(title) == null))
  return !own.has(`${statedBase}|${claim.season ?? 1}|${claim.part ?? 1}`)
}

/** The alias's letters of another script, when the line spells none of them. */
function droppedForeignLetters (alias, headline) {
  const foreign = [...String(alias)].filter((ch) => /\p{L}/u.test(ch) && !/\p{Script=Latin}/u.test(ch))
  return foreign.length > 0 && !foreign.some((ch) => String(headline).includes(ch))
}

/**
 * An extra (an OVA, a special, a film, a parent-bound ONA) answering to its franchise's bare
 * head, on a numbered line that states neither the extra's format word nor its own closing
 * mark: `Show - 02` beside the special `Show *` (or a film whose title only adds a script the
 * line drops) is the series' second episode. The series need not be on the list or a direct
 * relation of the extra (the ledger then holds no owner of the head; the competing-owner
 * check's `headPresumed` reads only direct prequels and parents): a direct serial relation
 * whose name begins with the head the line states shows that the head is a series' name.
 */
function extraNamedByFranchiseHead (target, { statedNumber, formatted, mark, alias, aliasFormatted, headline, bases }) {
  const format = formatOf(target)
  if (!(targetIsExtra(target) || format === 'MOVIE') || formatted || !Number.isFinite(statedNumber)) return false
  // Only a line that drops part of the extra's own name: its format word (`Show Specials`), its closing mark (`Show *`), or its letters
  // of another script. A line spelling the extra's whole name (an OVA series titled by the head alone) is left to the ownership check.
  const closing = CLOSING_MARK_RUN.exec(String(alias).replace(TRAILING_BRACKETS, '').trim())?.[1] || mark
  const dropsMark = !!closing && !/^[!?]$/.test(closing.trim()) && !String(headline).includes(closing.trim())
  if (!aliasFormatted && !dropsMark && !droppedForeignLetters(alias, headline)) return false
  const heads = bases.filter((base) => base && base.length >= 3)
  return heads.length > 0 && relatedAny(target, (relation) =>
    serialFormat(relation) && Number(relation.episodes) !== 1 &&
    titleAny(relation, (title) => {
      const base = canonicalAlias(title).base
      return heads.some((head) => base.startsWith(head))
    }))
}

// An extra's or a film's own format word on a line: the line claims that kind of work, not the series sharing its name.
const OWN_KIND_MARKER = {
  // `OVA1`, `ONA2`: the kind word with the extra's own count run on.
  OVA: /\b(?:ova|oad|oav)(?:s\b|\b|(?=\d{1,2}\b))/i,
  ONA: /\bona(?:s\b|\b|(?=\d{1,2}\b))/i,
  SPECIAL: /\b(?:specials?|especial(?:es)?|especiais|sp\d{1,2}|ncop|nced|promo(?:tional)?|trailers?|previews?)\b/i,
  MOVIE: /\b(?:movies?|films?|gekijou?ban|soushuu?hen)\b/i
}
function namesOwnKind (line, target) {
  const marker = OWN_KIND_MARKER[formatOf(target)]
  return !!marker && marker.test(spacedLine(line))
}
/**
 * Plain numbered episodes a torrent holds beside an extra's selected files under a name of the extra's own that no
 * related work of the extra answers to (`Himegoto/Himegoto - 01` beside `Himegoto OVA/`, for the unrelated 2001 OVA the
 * name also belongs to): the pack holds another work of that name, and its extras folder is that work's, whatever kind
 * word the folder carries.
 */
function unrelatedPackSeries (target, files, selected) {
  if (!targetIsExtra(target)) return false
  const base = (title) => canonicalAlias(title).base
  const own = new Set(allTargetTitles(target).map(base).filter(Boolean))
  const related = new Set(relatedTitleList(target).map(base))
  // The pack's numbered videos naming no kind of work, the selected ones too.
  const plain = files.flatMap((file, index) => {
    const name = leafName(file?.path)
    return !isDeliveryVideoPath(name) || pathNamesOwnExtraKind(file.path, target) || extraMarkedPath(name, target) ||
      !episodesFromFileName(name, { target }).some((episode) => episode > 0) ? [] : [{ name, index }]
  })
  // Bare-numbered ones (`01.mkv`, `[Grp] 02 [1080p].mkv`) outnumbering the extra's episodes are a series' run too.
  const bare = plain.filter(({ name }) => !/\p{L}/u.test(name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(?:ep(?:isode)?|e)\b\.?/gi, ' ')))
  if (Number(target?.episodes) > 0 && bare.length > Number(target.episodes)) return true
  // Ones named by the extra's own name in another folder than the selected files (the extra's own episodes sit beside them).
  const folder = (index) => foldersOf(files[index]?.path).join('/')
  const folders = new Set(selected.map(folder))
  return plain.some(({ name, index }) => {
    if (selected.includes(index) || folders.has(folder(index))) return false
    const work = base(releaseIdentityHeadline(name))
    return own.has(work) && !related.has(work)
  })
}

/**
 * A short work's pack whose files named as its selected ones (`Show OVA - NN` beside `Show OVA - 01`, in one folder) state
 * numbers past every count that name holds, more than one past (`Show - 01..12` for the 2-episode OVA `Show`, beside a
 * 2-episode `Show 2`; a closing bonus or second part numbered on is no run): the run is a series' of that name. The short works sharing its name before the torrent (`Show Part 2`
 * beside `Show`: `Show S01E01..10` is both parts) count on; a series sharing it, its parent's too, is the run's owner.
 * @param {any} target
 * @param {Array<{ path: string }>} files the torrent's files
 * @param {Array<{ path: string }>} selected the selected videos
 * @param {number | null} published epoch ms
 */
/**
 * The one serial parent an extra is numbered on from (`Show - 13`, `Show - 13 (OVA)`: the OVA after a 12-episode `Show`, its BD's
 * thirteenth episode): the line states the parent's count plus the extra's key, no season, under a name of the parent's or the extra's
 * own, and went out once the extra had premiered. Nothing else numbers that far under the name: each work the shared-name index has
 * answering to it is the extra, or the parent with its numbering closing at its own run (no chain counting on from it). The count is
 * the extra's alone: under its own name its own serial sequel's count past its run reaches no such number (`Show ONA - 14 (01)` for a
 * 13-episode ONA with a 13-episode sequel: the sequel's first), and no other extra of the parent (`extras`), out by the line, competes
 * for the numbers past the parent's run, unless an own title states the number (`Show Episode 13`). The parent (the extra's only
 * PREQUEL or PARENT serial), else null.
 */
function parentCountedExtra (target, line, episode, published) {
  if (!targetIsExtra(target) || !Number.isInteger(episode) || published == null) return null
  const parents = relatedOf(target).filter((relation) => ['PREQUEL', 'PARENT'].includes(relation?.relationType) && serialFormat(relation))
  const parent = parents.length === 1 ? parents[0] : null
  const own = Number(parent?.episodes)
  if (!(own > 0) || own + Number(target?.nextEpisode) !== episode) return null
  const start = instantMs(target?.startAirDate)
  if (start == null || published < start - DAY_MS) return null
  const prefix = releaseTitlePrefix(spacedLeaf(line))
  const lead = canonicalTitle(prefix)
  if (!lead.base || lead.season != null || lead.part != null) return null
  const named = (titles) => (titles || []).some((title) => canonicalTitle(title).base === lead.base)
  const parentNamed = named(parent.titles)
  const ownNamed = named(literalTitles(target))
  if (!parentNamed && !ownNamed) return null
  // Under its own name, the count past the extra's own run is its serial sequel's, out by the line.
  const count = Number(target?.episodes)
  if (ownNamed && relatedAny(target, (relation) => serialSequel(relation) && !premieredAfter(relation, published) &&
    !(count > 0 && (episode <= count || episode - count > (Number(relation.episodes) || Infinity))))) return null
  // The parent's other extras out by the line (`extras`; unknown when its media was not resolved) compete for the numbers past its run.
  const rivals = Array.isArray(parent.extras) ? parent.extras.filter((extra) => !premieredAfter(extra, published)) : null
  if ((!rivals || rivals.length) && !literalTitles(target).some((title) => new RegExp(String.raw`\bEpisode\s*0*${episode}\b`, 'i').test(title))) return null
  const owners = ownershipReadings(prefix).flatMap((reading) => sharedNameIndex().get(ownershipKey(reading)) || [])
  const closes = (row) => Number(row.id) === Number(parent.id) && Number(row.reach || row.episodes) === own && !(row.chain || []).length
  return (!parentNamed || owners.some(closes)) && owners.every((row) => Number(row.id) === Number(target?.anilistId) || closes(row)) ? parent : null
}

function extraRunOutrunsName (target, files, selected, published) {
  const count = Number(target?.episodes)
  if (!targetIsExtra(target) || !(count > 0) || !selected.length) return false
  const folder = (path) => foldersOf(path).join('/')
  const name = (path) => foldAlnum(releaseIdentityHeadline(leafName(path)))
  const runs = new Set(selected.map((file) => `${folder(file.path)}|${name(file.path)}`))
  const numbers = new Set(files.filter((file) => isDeliveryVideoPath(file.path) && runs.has(`${folder(file.path)}|${name(file.path)}`))
    .flatMap((file) => episodesFromFileName(leafName(file.path), { target, allowContentExtras: true }).filter((n) => n > 0)))
  if (!(numbers.size > count + 1)) return false
  // The parent's run with the extra counted on after it (`Show - 01..13`, the OVA thirteenth): the selected files state the counted keys.
  const parentRun = selected.every((file) => parentCountedExtra(target, file.path, episodesFromFileName(leafName(file.path), { target, allowContentExtras: true })[0], published))
  if (parentRun && [...numbers].every((n) => n >= 1 && n <= numbers.size) && numbers.size === Number(selected.map((file) => parentCountedExtra(target, file.path,
    episodesFromFileName(leafName(file.path), { target, allowContentExtras: true })[0], published))[0]?.episodes) + count) return false
  const base = (title) => canonicalAlias(title).base
  const own = new Set(allTargetTitles(target).map(base).filter(Boolean))
  // Files stating a part (`Show Part 2 - 01..12`) share their name only with works of that part.
  const part = canonicalAlias(releaseIdentityHeadline(leafName(selected[0].path))).part
  const sharing = relatedOf(target).filter((relation) => relation?.relationType !== 'PARENT' && ['OVA', 'ONA', 'SPECIAL'].includes(formatOf(relation)) &&
    Number(relation.episodes) > 0 && !premieredAfter(relation, published) &&
    titleAny(relation, (title) => own.has(base(title)) && (part == null || canonicalAlias(title).part === part)))
  return numbers.size > count + 1 + sharing.reduce((sum, relation) => sum + Number(relation.episodes), 0)
}

/** The kinds of work a text's format words name (`Show Movie Specials`: a film and specials). */
const formatKinds = (text) => new Set([...spacedLine(text)
  .matchAll(/\b(movies?|films?|gekijou?ban|ova|oad|oav|ona|specials?)(?:\b|(?=\d{1,2}\b))/gi)]
  .map((m) => /^(?:movie|film|gekijou?ban)/i.test(m[1]) ? 'movie' : /^o(?:va|ad|av)$/i.test(m[1]) ? 'ova' : /^ona$/i.test(m[1]) ? 'ona' : 'special'))

/**
 * An extra (an OVA, a special, a parent-bound ONA) or a film named only by a name other works
 * may answer to as well, on a line without its format word. The ownership check decides
 * between the works it knows; when it knows no other owner, that is no proof: the ledger is
 * the user's list, and a series two relation hops away (`Show - 01` beside the OVA under the
 * film of `Show`) or an unrelated homonym (`Show` 2000 OVA beside the `Show` series) is
 * outside it. So, as before the ownership rules, such a line does not prove the extra:
 * - a name the target answers to only with its format words (`Show OVA`, `Show Specials`,
 *   `Show the Final Movie`) names, on a line leaving one of them out, the work that word sets
 *   it apart from, the film's included (`Show Specials` is not `Show Movie Specials`);
 * - an extra, or a film on a numbered line (`Show - 01`), named otherwise than by a name of its
 *   own (`extraOwnName`).
 * The torrent's own package name counts as the line's when it carries the word, unless it only
 * lists it among the package's contents (`Show S1 + OVA`): each file then shows its own.
 *
 * @param {any} target
 * @param {ReturnType<typeof canonicalTitle>} named the matched alias's canonical name
 * @param {{ line: string, episode: number | null | undefined, alias?: string, headline?: string, manifestName?: string | null }} context
 */
function extraIdentityUnproven (target, named, { line, episode, alias = '', headline = '', manifestName = null, published = null, numberless = false, installment = false, lone = false }) {
  const extra = targetIsExtra(target)
  if ((!extra && formatOf(target) !== 'MOVIE') || filmOwnCount(target, alias)) return false
  const root = manifestName ? String(manifestName).replace(/[+&]\s*\S+/g, ' ') : ''
  const spellings = workOwnershipKeys(literalTitles(target)).get(ownershipKey(named)) || []
  const formattedOnly = named.formatted && !spellings.some((s) => !s.endsWith('f'))
  // A numberless line naming the target by a name each of its own titles qualifies (`Show (Movie)`, `Show (1977)`, `Show: The
  // Movie`), stating none of those qualifiers, names as much the work, a series included, answering to the bare name.
  const keyTitles = numberless ? literalTitles(target).filter((own) => ownershipKey(canonicalTitle(own)) === ownershipKey(named)) : []
  if (keyTitles.length && keyTitles.every((own) => canonicalTitle(own).formatted || canonicalTitle(own).year != null) &&
    !keyTitles.some((own) => explicitTitleYears(line).includes(canonicalTitle(own).year) ||
      [...formatKinds(own)].some((kind) => formatKinds(line).has(kind) || formatKinds(root).has(kind))) &&
    competingOwners(target, ownershipKey(named)).length) return true
  if (!extra && !Number.isFinite(episode) && filmNamedByFranchiseHead(target, named, alias)) return true
  // An extra called by another kind's word (`Show OVA` for the ONA `Show`, `Show Movie Special` for `Show Specials`) that
  // none of its titles carries; a film's word only beside the extra's own (a line may name an extra by its film).
  const ownKind = { OVA: 'ova', ONA: 'ona', SPECIAL: 'special' }[formatOf(target)]
  const stated = formatKinds(String(line).replace(/[+&]\s*\S+/g, ' '))
  if (extra && ownKind && [...stated].some((kind) => kind !== ownKind && (kind !== 'movie' || stated.has(ownKind)) &&
    !formatKinds(allTargetTitles(target).join(' ')).has(kind))) return true
  if (numberedNameReadsAsEpisode(target, alias, line)) return true
  if (formattedOnly) {
    const stated = new Set([...formatKinds(line), ...formatKinds(root)])
    if ([...formatKinds(alias)].some((kind) => !stated.has(kind))) return true
  }
  if (franchiseFormatName(target, named, alias, line, published)) return true
  if (namesOwnKind(line, target) || (root && namesOwnKind(root, target))) return false
  if (formattedOnly) return true
  // A film line stating no single episode names the film by its title (`Akira (1988)`), or a
  // package of its parts (`Show (01-04) Batch`) whose files show their own names.
  if (!extra && !Number.isFinite(episode)) return false
  // The closing mark the extra's name carries and its series' does not (`Show *`), spelled
  // on the line, is a name of the extra's own as much as a subtitle is.
  const mark = CLOSING_MARK_RUN.exec(String(alias).replace(TRAILING_BRACKETS, '').trim())?.[1]?.trim()
  if (mark && !/^[!?]$/.test(mark) && String(headline).includes(mark)) return false
  // The work's own year stated, no related work of its kind from that year: the year names it.
  const year = Number(target?.year)
  const kind = (format) => format === 'MOVIE' ? 'film' : 'extra'
  // Not for a number AniDB's specials or other episodes of the entry carry too (`- 01` beside `O1`).
  if (year > 0 && explicitTitleYears(line).includes(year) && !(target?.episodeTitles?.extras || []).includes(episode) &&
      !relatedAny(target, (relation) => Number(relation.year) === year &&
      ['MOVIE', 'OVA', 'SPECIAL', 'ONA'].includes(formatOf(relation)) &&
      kind(String(relation.format).toUpperCase()) === kind(formatOf(target)))) return false
  // An extra's name no other work answers to (the shipped shared-name index reaches homonyms off the list), on a line stating
  // no later season or part, no kind of work or bonus (an `OVA` word sets it apart from a series of its name), naming an
  // episode or a single video (a pack's name is left to its files, `unrelatedPackSeries`), is the extra's alone when
  // no related work's title opens with its lead word (`Yamato yo Towa ni: REBEL3199` beside its prequel `Uchuu Senkan Yamato
  // 2205`, `Lovely Day` beside `Houkago Nyannyan`, an OVA filed with no series at all), or when the line spells the extra's
  // primary title whole and the related works opening so are one-offs no longer than it (`Carnival Phantasm - 07`, twelve
  // episodes, beside `Carnival Phantasm EX Season`).
  // A title opens with the lead word as a word (`Futabu!!` does not open with the `Futa` of `Futa Club`).
  // On a lone video, a related title opens with the extra's name only with all of its words (`Grisaia no Kajitsu` does not open
  // with `Grisaia no Meikyuu`); a package's name is weighed by its lead word.
  const lead = canonicalAlias(String(alias).trim().split(/\s+/)[0]).base
  const words = (text) => String(text).trim().split(/\s+/).map(foldAlnum).filter(Boolean)
  const name = words(alias)
  const leading = relatedOf(target).filter((relation) => titleAny(relation, (title) => lone
    ? name.length > 0 && name.every((word, at) => words(title)[at] === word)
    : canonicalAlias(title).base.startsWith(lead) && canonicalAlias(String(title).trim().split(/\s+/)[0]).base.length <= lead.length))
  // The line's name, the target's own native title beside it left out (`ふた部! - Futabu!`), where no related work the name leads to
  // shares that native title (`超神伝説うろつき童子`, the OVA's and its summary film's alike) but by its closing marks.
  const prefix = releaseTitlePrefix(line)
  const nativeRun = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}][^\p{Script=Latin}]*/gu
  const nativePart = (prefix.match(nativeRun) || []).join(' ')
  const spelledName = nativePart && /\p{Script=Latin}{2}/u.test(prefix) && (target?.nativeTitles || []).some((own) => nativeKey(own) === nativeKey(nativePart)) &&
    (/[!?！？][\s\p{P}]*$/u.test(nativePart.replace(/[\s\-–—~|]+$/u, '')) || !leading.some((relation) => workNativeKey(relation.id) === nativeKey(nativePart)))
    ? prefix.replace(nativeRun, ' ') : prefix
  if ((extra || Number(target?.episodes) > 1) && lead && !installment && !(numberless && !isPlayableFilePath(line)) && (!leading.length || (catalogNameList(target).includes(alias) && canonicalAlias(spelledName).base === named.base &&
      leading.every((relation) => !serialFormat(relation) && Number(relation.episodes) > 0 && Number(relation.episodes) <= Number(target?.episodes)))) &&
    maskLiteralTargetTitles(String(line), target).search(WORK_KIND) < 0 && String(line).search(BONUS_KIND) < 0 &&
    !competingOwners(target, ownershipKey(named), { episode: Number.isFinite(episode) ? episode : null, publishedAt: published,
      marks: canonicalTitle(headline).marks || ownMarkRun(line, target) }).length) return false
  return !extraOwnName(named, target, alias)
}

/**
 * Whether a line's name spells the alias whole, adding no word or kind (`Show Movie Special`, `Show TV OVA` are
 * not `Show Specials`, `Show OVA`). The extra's own count or range after its kind word (`Show - OAD 1`,
 * `Show_OVA_02`, `Show OVA (01-05)`) is its episodes, no word of the name; a title year is none either.
 */
function spellsWholeExtraName (line, alias) {
  const unformatted = (text) => foldAlnum(String(text).replace(new RegExp(FORMAT_WORD.source, 'gi'), ' ').replace(/\b(?:19|20)\d{2}\b/g, ' '))
  const stated = releaseTitlePrefix(line)
    .replace(/(\b(?:OVA|OAD|OAV|ONA|Specials?)s?\b)\s*[-–—#]?\s*0*\d{1,2}(?:\s*[-~–]\s*0*\d{1,2})?(?:v\d)?\s*$/i, '$1')
  return unformatted(stated) === unformatted(alias) && [...formatKinds(line)].every((kind) => formatKinds(alias).has(kind))
}

/**
 * An extra or a film named only by its franchise's name and a format word: the name every work of
 * that kind in the franchise answers to. The franchise's name is a related work's (`Hakuouki OVA`
 * beside the series `Hakuouki`, `Ah! My Goddess (OVA)` beside `Ah! My Goddess! (TV)`), or a bare
 * synonym of the work's own that its own title runs on from (`Yu-Gi-Oh!: The Movie` for the film
 * `Yu-Gi-Oh! The Movie: Pyramid of Light`, which also answers to `Yu-Gi-Oh!`). The 2011 OVA and
 * the 2021 one, the first film and the third, are alike by it; such siblings are often two
 * relation hops away or not related at all, absent from a small ledger, so the name proves none
 * of them. A count closing the name (`Show OVA 2`) is a name of its own, and so is a film's own
 * catalog title spelled whole (`Shirobako the Movie`, `Time of Eve: The Movie`) when no related
 * film answers to the head: a franchise's later films carry a subtitle or a count in their
 * catalog titles. An OVA's does not prove it so (`Hakuouki OVA` is the 2011 OVA's catalog title,
 * and the 2021 OVA's release name).
 *
 * @param {any} target
 * @param {ReturnType<typeof canonicalTitle>} named the matched alias's canonical name
 * @param {string} [alias] the matched alias as the target spells it
 */
function franchiseFormatName (target, named, alias = '', line = '', published = null) {
  if (!named.formatted || !named.base || named.season != null || named.part != null || named.numeral) return false
  const film = formatOf(target) === 'MOVIE'
  // The catalog's own title, not a synonym, with no related work of its kind answering to the head. An
  // extra's proves it only on a release of the extra's own era (published within ten months of the episode's
  // premiere, an OVA series' third volume a year after its first): a later extra of the name is years away from it.
  const extraKind = (relation) => ['OVA', 'SPECIAL', 'ONA'].includes(formatOf(relation))
  // An extra's line spells that title whole, adding no word or kind (`Show Movie Special`, `Show TV OVA` are not `Show
  // Specials`, `Show OVA`), and no work of the same kind the ledger knows answers to the base (two OVAs of the name a year apart).
  // A work of another extra kind than the line states (the `Show Special` beside `Show OVA - 01`) is not the same kind.
  const lineKinds = formatKinds(line)
  const kind = (format) => film ? String(format || '').toUpperCase() === 'MOVIE'
    : extraKind({ format }) && !(lineKinds.size && !lineKinds.has(String(format || '').toLowerCase()))
  const whole = spellsWholeExtraName(line, alias)
  // A synonym of its own no work but its series answers to (`Show OVA`), spelled whole, proves it on a release of its era too.
  const catalogTitle = [target?.title, target?.english, target?.displayTitle].includes(alias)
  if ((catalogTitle || (literalTitles(target).includes(alias) && ownedOnlyByParent(target, ownershipKey(named)))) && ((film && catalogTitle) || (inOwnEra(target, published) && whole)) &&
    ![...relatedOf(target).flatMap((relation) => kind(relation.format) ? relation.titles || [] : []),
      ...(target?.aliasOwners || []).filter((owner) => kind(owner.format)).map((owner) => String(owner.key).split('|')[0])]
      .some((title) => canonicalTitle(title).base === named.base)) return false
  // A work answering to exactly the bare name: `Show Season 2` is no name of the head. A finale's word is none of a name either (`Show
  // the Final Movie`: every last film of `Show` is called so), unless the line states the target's year.
  const heads = new Set([named.base, !explicitTitleYears(line).includes(Number(target?.year)) && canonicalTitle(String(alias).replace(/\b(?:the\s+)?(?:final|last)\b/gi, ' ')).base])
  const bare = (title) => { const c = canonicalTitle(title); return !c.formatted && heads.has(c.base) && c.season == null && c.part == null && !c.numeral }
  if (relatedAny(target, (relation) => titleAny(relation, bare))) return true
  const longer = [target?.title, target?.english].filter(Boolean).some((title) => {
    const base = canonicalTitle(title).base
    return base.length > named.base.length && base.startsWith(named.base)
  })
  return longer && literalTitles(target).some(bare)
}

/**
 * A film named on a numberless line only by a bare synonym (no format word: the franchise's
 * name) its own titles run on from with a subtitle or an installment (`Show` / `Show The Movie`
 * for `Show: Subtitle`, `Show 3D: Bonds`):
 * the line names the franchise head, which every film of the name answers to. A film whose own
 * title is that name (`Show (Movie)`) is named by it.
 *
 * @param {any} target
 * @param {ReturnType<typeof canonicalTitle>} named the matched alias's canonical name
 * @param {string} alias
 */
function filmNamedByFranchiseHead (target, named, alias) {
  // A synonym naming the film as a film (`Show Movie`) is the catalog's name for this one.
  // A counted name (`Show 2`) is no bare head either.
  if (formatOf(target) !== 'MOVIE' || !named.base || named.formatted || named.numeral) return false
  const primary = [target?.title, target?.english, target?.displayTitle].filter(Boolean).map(String)
  if (!primary.length || primary.includes(String(alias))) return false
  const bases = primary.map((title) => canonicalTitle(title).base).filter(Boolean)
  return !bases.includes(named.base) && bases.some((base) => base.length > named.base.length && base.startsWith(named.base))
}

/**
 * A one-episode extra or film answering to a name that closes in a count (`Show 10` for the
 * `Show, ten.` OVA), on a line with no format word of its own: the count reads as an episode of
 * the series named by the head (`Show - 10`) as well, when a direct serial relation is named by
 * that head and runs that far.
 *
 * @param {any} target
 * @param {string} alias the matched title as spelled
 * @param {string} line
 */
function numberedNameReadsAsEpisode (target, alias, line) {
  const format = formatOf(target)
  if (!(targetIsExtra(target) || format === 'MOVIE') || Number(target?.episodes) > 1 || namesOwnKind(line, target)) return false
  const m = /^(.*\S)\s+0*(\d{1,3})$/.exec(String(alias).trim())
  const count = Number(m?.[2])
  const head = m ? canonicalTitle(m[1]).base : ''
  if (!(count >= 2) || head.length < 3) return false
  // A film whose own catalog title closes in the count, beside a film of the head that lacks it
  // (`Broken Blade 2` after `Broken Blade`): the franchise numbers its films, the count is the film's.
  const films = relatedOf(target).filter((relation) => formatOf(relation) === 'MOVIE')
  const named = foldAlnum(alias)
  if (format === 'MOVIE' && [target?.title, target?.english].some((title) => foldAlnum(title).startsWith(named)) &&
    films.some((relation) => titleAny(relation, (title) => foldAlnum(title).startsWith(foldAlnum(m[1])) && !foldAlnum(title).startsWith(named)))) return false
  return relatedAny(target, (relation) =>
    serialFormat(relation) && Number(relation.episodes) !== 1 &&
    !(Number(relation.episodes) > 0 && count > Number(relation.episodes)) &&
    titleAny(relation, (title) => canonicalTitle(title).base.startsWith(head)))
}

/**
 * A series (not an extra) whose catalog never names it with a format word, on a line carrying
 * its own format word (`Show - 02 - ONA` for the ONA series `Show`): the word sets apart a work
 * of that format the franchise has beside it (`Show (Other Cut)`, an ONA of three episodes),
 * which a direct relation of the same format, named by the line's head, shows.
 *
 * @param {string} line
 * @param {any} target
 * @param {ReturnType<typeof canonicalTitle>} named the matched alias's canonical name
 */
function formatWordNamesSibling (line, target, named) {
  const format = formatOf(target)
  if (!serialFormat(target) || targetIsExtra(target) || !named.base || !OWN_KIND_MARKER[format] || !namesOwnKind(line, target)) return false
  if (allTargetTitles(target).some((title) => OWN_KIND_MARKER[format].test(title))) return false
  return relatedAny(target, (relation) => formatOf(relation) === format &&
    titleAny(relation, (title) => canonicalTitle(title).base.startsWith(named.base)))
}

/**
 * The extra's own name: the franchise head it shares with a related title (a leading run of that
 * title's words: `Show` of `Show` or of `Show: Other Story`, `Show Saga` of `Show Saga Dai
 * Yon-ki`), run on with words of its own (`Show: Side Story`, `Show Ultimate`, `Show Saga Dai
 * Go-ki`), which no related work answers to or runs on from without a format word (the line
 * carries none). A related work's name (`Show`) or the head other related works run on from is no
 * name of the extra's own.
 *
 * @param {ReturnType<typeof canonicalTitle>} named
 * @param {any} target
 * @param {string} alias the matched title as spelled
 */
function extraOwnName (named, target, alias) {
  const base = named.base
  if (!base) return false
  const prefixes = (title) => {
    const words = String(title).trim().split(/\s+/)
    return words.slice(0, -1).map((_, i) => canonicalAlias(words.slice(0, i + 1).join(' ')).base)
  }
  const own = new Set(prefixes(alias).filter((value) => value.length >= 4 && value.length < base.length && base.startsWith(value)))
  if (!own.size) return false
  const titles = relatedTitleList(target).map(String)
  const names = titles.map(canonicalAlias).filter((c) => !c.formatted && c.base).map((c) => c.base)
  if (names.some((value) => value.startsWith(base))) return false
  // The related title showing the head must not itself run on into this name (`Show Movie` is
  // the film of the head `Show`, not of `Show *`).
  return titles.some((title) => !canonicalAlias(title).base.startsWith(base) &&
    (own.has(canonicalAlias(title).base) || prefixes(title).some((value) => own.has(value))))
}

/**
 * `White Album 2 - 02` for `WHITE ALBUM 2nd Season`: the line closes its name in a bare numeral
 * the target spells only as an explicit season. The numeral may as well be the name's own
 * (`WHITE ALBUM 2`, a work of its own): a target none of whose catalog titles answers to the
 * name with its numeral has no proof the line means its season.
 *
 * The same holds for a count the line closes a name with that the matched name does not carry
 * at all (`Yami Shibai 13 - 01`, `Haikyuu!! 4 - 05`, `Show 3 - 05` against the first season,
 * matched by its bare name): the line claims that installment of the name, whatever the ledger
 * holds, and a count is never silently dropped. Any count from 2 to 99 is read so, not only the
 * numerals the canonical reading takes as a season (`2`-`9`, `II`-`X`).
 *
 * @param {any} target
 * @param {ReturnType<typeof canonicalTitle>} named the matched alias's canonical name
 * @param {ReturnType<typeof canonicalTitle>} stated the name the line leads with
 */
function numeralNameOpen (target, named, stated) {
  const count = statedNameCount(named, stated)
  if (!count) return false
  return !workOwnershipKeys(literalTitles(target)).has(`${named.base}${count}|1|1`)
}

/**
 * A count standing right before the episode marker after a bracket (`Show (2021) 2 - 02`, `Show (TV) 2 -
 * Batch/`, `Show (Own Alias) II - 03`, `Show (English Dub) 2 - 03`): whatever the bracket holds (a
 * qualifier, an alias, a language or audio tag), the count after it names an installment of the name:
 * another installment than the target's, unless a title of the target's own spells the bracket and the
 * count together, or the count is the target's own season or part counted on the franchise's name (the
 * name its prequels answer to, `In/Spectre (Dub) 2` for the second season), not on a name that is
 * already an installment's (`Show Season 2 (Dub) 2`, `Show: Subtitle (Dub) 2` beside the prequel `Show`).
 * An explicit season (`(Love is War) S2`) is the target's own (its season, TVDB season or part) on any name of
 * its chain that names no installment itself: a title of its own or of a prequel, or the part of one before
 * `:` / `~` (`Kaguya-sama wa Kokurasetai` of `...: Tensai-tachi no Renai Zunousen`).
 */
function bracketClosedCount (line, target) {
  // The whole line: a name can hold a slash (`Ranma 1/2 (2024) II - 03`), and a folder can close in the count.
  const text = spacedLine(line)
  const m = BRACKET_CLOSED_COUNT.exec(text)
  const count = m && romanCount(m[3])
  if (!count || allTargetTitles(target).some((title) => title.includes(`${m[1].trim()} ${m[3]}`))) return false
  const head = canonicalAlias(releaseTitlePrefix(text.slice(0, m.index + 1)))
  const prequels = relatedOf(target).filter((relation) => relation?.relationType === 'PREQUEL')
  // A head naming an installment is an anchor only as one of the target's own names beside another (`Show II (Alias II) S2 - 01`,
  // not `Show II (English Dub) S2 - 01`).
  const own = (name) => allTargetTitles(target).some((title) => ownershipKey(canonicalAlias(title)) === ownershipKey(canonicalAlias(name)))
  if ((head.season != null || head.numeral) && !(m[2] && own(releaseTitlePrefix(text.slice(0, m.index + 1))) && own(m[1].trim().replace(/^[[(]|[)\]]$/g, '')))) return true
  if (m[2]) {
    const chain = [...allTargetTitles(target), ...prequels.flatMap((relation) => relation.titles || [])]
    return ![benchmarkSeasonHint(target), Number(target?.mappedSeason) || null, targetPart(target)].includes(count) ||
      !chain.some((title) => [title, String(title).split(/\s*[:：~～]\s*/)[0]].some((name) => canonicalAlias(name).base === head.base))
  }
  const franchiseName = !prequels.length || prequels.some((relation) => titleAny(relation, (title) => canonicalAlias(title).base === head.base))
  return !(franchiseName && [benchmarkSeasonHint(target), targetPart(target)].includes(count))
}
const ROMAN_COUNT = { ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9 }
const romanCount = (word) => Number(word) || ROMAN_COUNT[String(word || '').toLowerCase()] || null
// Name text, one or more brackets (one level nested: `(Show (2019))`), a 2-99, II-IX or `S2` count, tags, then an episode or pack word.
const BRACKET_CLOSED_COUNT = /[^\s[\](){}]\s*((?:(?:\((?:[^()]|\([^()]*\))+\)|\[[^\]]+\])\s*)+?)\s*(S0*)?0*([2-9]|[1-9]\d|iii?|iv|vi{1,3}|ix)(?:\s*\[[^\]]*\])*\s+[-–—~]\s+(?:\d|batch\b|complete\b)/i

/**
 * The count closing the name a line leads with that the matched name lacks, as spelled (`2`,
 * `iii`, `13`), or null. A matched name stating the same installment explicitly (`2nd Season`
 * for `Show 2`) or none at all (`Show` for `Show 13`) leaves the count to the line.
 *
 * @param {ReturnType<typeof canonicalTitle>} named
 * @param {ReturnType<typeof canonicalTitle>} stated
 */
function statedNameCount (named, stated) {
  if (named.numeral || !named.base || !stated.base) return null
  if (stated.numeral) {
    return named.base === stated.base && (named.season === stated.season || named.season == null) ? stated.numeral : null
  }
  // A two-digit count the canonical reading leaves in the name (`yamishibai13`).
  const rest = stated.base.startsWith(named.base) ? stated.base.slice(named.base.length) : ''
  return /^[1-9]\d$/.test(rest) && stated.season == null && stated.part == null && named.season == null && named.part == null ? rest : null
}

/**
 * A number one past the target's own count that is also its continuous episode 1 (a sequel
 * as long as its prequel: 13 after 12 + 12) reads two ways: the season's bonus 13th, or its
 * first episode numbered on from the prequel. A group numbering on names the franchise head
 * (`Show - 13`); a line naming this installment itself numbers locally, so its 13 is the bonus:
 * by a season or part it states (`Show S2 - 13`, `Show 2 - 13`), or by a name of its own that
 * no serial prequel answers to (`Show Ni - 13` after `Show`). The target's own
 * season-continuous number (`mappedEpisode`) is not doubted.
 *
 * @param {any} target
 * @param {string} line
 * @param {number | null} statedSeason
 * @param {number | null | undefined} number the single number the line states
 */
function bonusEpisodeSlot (target, line, statedSeason, number) {
  const own = Number(target?.episodes)
  // Only the continuous number of the installment's first episode sits in the bonus slot.
  if (!(own > 0) || Number(target?.nextEpisode) !== 1 || !Number.isFinite(number) || number !== own + 1 ||
      number !== Number(target?.absoluteEpisode) || number === Number(target?.mappedEpisode)) return false
  const stated = canonicalAlias(releaseTitlePrefix(line))
  if (!stated.base) return false
  if (Number(statedSeason) > 1 || Number(stated.season) > 1 || Number(stated.part) > 1) return true
  const prequels = relatedOf(target).filter((relation) => relation?.relationType === 'PREQUEL' &&
    serialFormat(relation))
  return prequels.length > 0 && !prequels.some((relation) => titleAny(relation, (title) => canonicalAlias(title).base === stated.base))
}

// A closing run of symbols that are not letters, digits or ordinary punctuation (`▽`, `☆`, `♪`).
const CLOSING_SYMBOL_MARK = /([^\p{L}\p{N}\p{M}\s!?.,:;'"()[\]\-–—~&+/]+)\s*$/u

const PACKAGING_WORD = /^(?:of|ep|eps|epi|vol|vols|volume|volumes|disc|discs|disk|cd|dvd\d*|bd\d*|box|set|batch|complete|unofficial|end|fin|v\d+)$/i

/**
 * A bracketed qualifier between the work name and the episode number (`Show (Zoku-hen) - 03`)
 * whose words no target title carries. Release copy (`(Dual Audio)`), a season or part the
 * season gates read (`(Season 2)`), a year, a format word and a translated title the target
 * owns (`Show (English Title) - 03`) are not qualifiers; anything else names an installment
 * or edition the target's names do not explain.
 */
function unexplainedNameQualifier (line, target, packaged = false) {
  const basename = spacedLeaf(line).normalize('NFKC')
  // Braces hold a release's notes (`{OP & ED Lyrics}`, `{Finale}`), never a name. The target's native title written whole beside its
  // Latin one, up to a bracket, a dash or the end (`Show (<native> THE ANIMATION) - 01`), is its own name too; not one a count or a
  // mark runs on (`(<native> 2)`, `(<native>!)` for `<native>`), a sequel's name.
  const s = (target?.nativeTitles || []).filter((title) => String(title).trim()).reduce((rest, title) => rest.replace(new RegExp(String.raw`(?<=^|[\s([【])` +
    normalizeReleaseBrackets(title).normalize('NFKC').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + String.raw`(?=\s*(?:$|[)\]】]|[-–—~]))`, 'giu'), ' '),
  basename.replace(/^(?:\s*(?:\[[^\]]*\]|【[^】]*】))+/, '').replace(/\{[^{}]*\}/g, ' ').replace(KANA_GLOSS, ''))
  // One bracket, or several in a row of which only those in native script are read (`Show (2016) (<native> 2) - 05`; Latin ones among
  // several are a group's or copy: `Show [Simuldub] [Funi-DL] - 10`); several after a name that states its episode already are its copy
  // (`Show - S02E09 (BD) (Dual Audio) | Other - 09`).
  // (Brackets after a subtitle a separator sets are its copy: `Show [Season 1,75] - Sub (BD, 720p) - 02`.)
  const m = /^\s*([^[(（【\]]+?)((?:\s*[(（[][^()（）[\]]+[)）\]])+)([^[(（【\]]*?)((?<=[)）\]]\s*[-–—~:|][^[(（【\])）]*)(?:\s*[(（[][^()（）[\]]*[)）\]])+)?\s*(?:[-–—~]\s*\d(?!\d*-\p{L})|#\d|\b(?:EP?|Episode|Ep\.)\s*\d|S\d{1,2}E\d)/iu.exec(s)
  const own = new Set(allTargetTitles(target).flatMap(titleWords))
  if (!m) return unownedFilmSubtitle(s, target, own)
  const several = /[(（[][^(（[]*[(（[]/.test(m[2])
  if (several && /\bS\d{1,2}E\d|\s[-–—~]\s*\d/i.test(m[1])) return null
  // Title text resumed after the bracket (`Show [Tag] Other Work - 01`) is part of the name, as is a subtitle a separator sets after
  // brackets closing in a year (`Show (2014) - Arc - 03`, `Show (TV) (2015) ~ Arc 2 ~ - 03`, a number opening a word: `- 100-nen Quest -
  // 03`) or after a run of brackets each only qualifying the own name (`ownNameCopy`: `Show (English Title) (Dub) - Arc - 03`, `Show
  // (KnY) - Arc - 03`, `Show [Season 1,75] - Sub`: an installment between two) or stating a season, whose part or cour label is no
  // subtitle (`Show (Season 1) - Part 2 - 05`; a package's name lists its contents there: `Show (Season 1) - Zero/`), copy and listings aside (`- Dual Audio - 05`, `- OVA + EXTRAS`); after another
  // bracket it is a subtitle the other gates read (`Show (Arc Name) - Vol.09`).
  // A season marker after it (`Show (TV) S03 - 20`, `Show (2022) 1st Season - 23`) is the season gates' to read.
  const seasonal = (text) => seasonTokenFromReleaseTitle(text) != null || !!releaseSeasonSpan(text)
  const brackets = [...m[2].matchAll(/[(（[]([^()（）[\]]+)[)）\]]/g)].map((group) => group[1].trim())
  const rest = m[3].replace(/\b(?:S\d{1,2}|\d{1,2}(?:st|nd|rd|th)\s+season|season\s*\d{1,2})\b/gi, ' ')
    .replace(brackets.some(seasonal) ? /\b(?:(?:part|cour)\s*\d{1,2}|\d{1,2}(?:st|nd|rd|th)\s+(?:part|cour))\b/gi : /$^/, ' ')
  const after = rest.replace(/^\s*[-–—~:|]\s*/, '')
  // (Several after a name stating its season are a package's copy, the names after them its other names: `Show S02 (BD) [Multi Subs] -
  // Other Title - VOSTFR`.)
  const set = after !== rest && (/^(?:19|20)\d{2}$/.test(brackets.at(-1)) || (!(several && seasonal(m[1])) && brackets.every((text) => ownNameCopy(text, target) || (!packaged && seasonal(text)))))
  const resumed = (several && !set) || (after !== rest && (!set || /\+/.test(m[3]) || isTechnicalBracketContent(after, target) ||
    titleWords(after).every((word) => !/\p{L}/u.test(word) || PACKAGING_WORD.test(word)))) ? []
    : titleWords(rest).filter((word) => /\p{L}/u.test(word) || (set && /^[2-9]$/.test(word)))
  // (An arc's word closes an own name as much: `Show (Other Name) - Goddesses Arc - 03` of `Show: Goddesses`.)
  if (resumed.some((word) => !own.has(word) && !/^(?:arc|hen)$/i.test(word))) return m[3].trim()
  if (m[4]) return null
  return [...m[2].matchAll(/[(（[]([^()（）[\]]+)[)）\]]/g)].map((group) => group[1].trim()).find((text) => {
    if (several && !HAS_CJK.test(text)) return false
    // `(S01 + S02 + Movie)` lists a package's contents, not a name; a two-letter capital code
    // (`(CA)`, `(JP)`) is a group's language or region tag.
    if (!/\p{L}/u.test(text) || /\s[+&]|[+&]\s*\d/.test(text) || /^[A-Z]{2}$/.test(text) || isTechnicalBracketContent(text)) return false
    if (seasonal(text) || partSplitNumber(text) > 0) return false
    // Packaging (`(ep. 1-2 of 2)`, `(Vol. 3)`) counts nothing but files.
    if (ownTranslation(text, target)) return false
    const words = titleWords(text).filter((word) => /\p{L}/u.test(word) && !PACKAGING_WORD.test(word))
    // Own words in native script that no title of the target's spells whole (`(バクマン。2)`, `(けいおん!!)`): a sequel's name.
    return words.length > 0 && (!words.every((word) => own.has(word)) || (HAS_CJK.test(text) &&
      ![...allTargetTitles(target), ...(target?.nativeTitles || [])].some((title) => wholeNative(title) === wholeNative(text))))
  }) ?? null
}

/** An own title's letters, its words split otherwise (`(Days with my Step Sister)` of `Days with My Stepsister`): its translation. */
const ownTranslation = (text, target) => foldAlnum(text).length >= 8 && allTargetTitles(target).some((title) => foldAlnum(title).includes(foldAlnum(text)))
/**
 * A bracket that only qualifies the own name it closes: a year, a decimal season, release copy (`(TV)`, `(Dub)`, `[BD]`), an own
 * title's translation, or up to three own words or one run of an own title's initials (`(Kimetsu)`, `(KnY)`).
 */
function ownNameCopy (text, target) {
  if (/^(?:19|20)\d{2}$|\d[.,]\d|^TV$/i.test(text) || ownTranslation(text, target) || isTechnicalBracketContent(text, target)) return true
  const words = titleWords(text).filter((word) => /\p{L}/u.test(word))
  const titles = allTargetTitles(target)
  return words.length > 0 && words.length <= 3 && (words.every((word) => titles.some((title) => titleWords(title).includes(word))) ||
    (words.length === 1 && words[0].length >= 2 && titles.some((title) => latinWords(title).map((word) => word[0]).join('').includes(words[0]))))
}
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const HAS_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
/**
 * A line naming the target by a Latin title and going on in another script with words none of the target's titles
 * spell (`Slayers 劇場版 スレイヤーズ`, `Toradora とらドラ！ 弁当の極意`): the native text is a name of its own (a film's, a
 * special's), the Latin title only its franchise's. The target's own native titles spelled there are its name.
 */
function unownedNativeQualifier (line, target) {
  const name = nameBeforeEpisode(line)
  // The name, and the native text a line stating an episode brackets after it (`Show - 05 (<native> 2)`, `Show - 05 [<native> <season>]`).
  const base = spacedLeaf(line)
  const after = base.includes(name) && /\s[-–—~]\s*\d|\s(?:S\d{1,2}E\d|EP?\s*\d)/i.test(base) ? base.slice(base.indexOf(name) + name.length) : ''
  // (Not a bracket of packaging: `[01-50 + 合集]`, `[简繁内封字幕]`. A kana reading glossed in angle brackets is no word.) A subtitle a
  // wave dash sets off there is the episode's title (`- 01 (<native> ～<subtitle>～)`) when no related work is titled on from an own
  // title (`Show: Subtitle`, whose native name it may be).
  const own = allTargetTitles(target).map(foldAlnum).filter((title) => title.length >= 4)
  const titledOn = relatedOf(target).flatMap(titlesOf).map(foldAlnum).some((title) => own.some((key) => title.length > key.length && title.startsWith(key)))
  const brackets = [...after.matchAll(/[([（【]([^)\]）】]*)[)\]）】]/g)].map((group) => titledOn ? group[1] : group[1].replace(/\s*[～〜~].*$/u, ''))
    .filter((group) => HAS_CJK.test(group) && !group.match(CJK_CHAR).every((char) => '合集全话話字幕简繁体體中日英双语語内封外挂嵌原盘盤'.includes(char)))
  const text = [name, ...brackets].join(' ').replace(KANA_GLOSS, '')
  if (!/\p{Script=Latin}{2}/u.test(name) || !(text.match(CJK_CHAR)?.length >= 1)) return false
  // Read with its spaces (`spaced`) or without (`fold`), each own native title marked where it stands.
  const spaced = (value) => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, '').replace(/\s+/g, ' ')
  // Folded, a native season count reads as its number (`第4季`, `第四季` as `4`).
  const fold = (value) => spaced(value).replace(/\s/g, '').replace(/第([0-9]{1,2}|[一二三四五六七八九十])(?:期|季|部|シーズン)/gu, (count, n) => String(Number(n) || '一二三四五六七八九十'.indexOf(n) + 1))
  const owned = (read) => [...allTargetTitles(target), ...(target?.nativeTitles || [])].map(read).filter((title) => title.match(CJK_CHAR))
    .sort((a, b) => b.length - a.length).reduce((rest, title) => rest.split(title).join('\u0000'), read(text))
  // Native words no own title spells, or a count on an own native title, as a word: an installment's past one (`<native> 第2期`,
  // `<native> 2期`, `<native> パート2`), a bare one other than the stated episode (`<native>2`, `<native> 0`; not `<native> 1080p`,
  // `(2021)`, `10-bit`, `Season 1`, `<native> 1` of `- 01`, the target's own `<native> 第4期`); one set on it with no space is a count
  // (`<native>2THE MOTION PICTURE`).
  const COUNT = /(第|シーズン|パート|season ?|part ?)? ?([0-9]{1,2}|[一二三四五六七八九十]|ii|iii|iv)( ?(?:期|季|部|式|シーズン|章)|(?![\p{L}\p{N}]))/gu
  if ((owned(fold).replace(COUNT, (count, pre, n, post) => pre || post ? '' : count).match(CJK_CHAR)?.length || 0) >= 2 || /\u0000[0-9]/.test(owned(spaced))) return true
  const stated = statedEpisode(line, target)
  return [...owned(spaced).matchAll(new RegExp(String.raw`\u0000 ?${COUNT.source}`, 'gu'))].some(([, pre, n, post]) => {
    const v = Number(n) || '一二三四五六七八九十'.indexOf(n) + 1 || ROMAN_COUNT[n] || 0
    return pre || post ? v >= 2 && v !== targetInstallment(target) : v !== stated
  })
}

/** The whole name before the episode label, past a season token too (`Show S1 <native> - 01`). */
function nameBeforeEpisode (line) {
  const base = spacedLeaf(line).replace(/^(?:\s*(?:\[[^\]]*\]|【[^】]*】))+/, '')
  const cut = /\s[-–—~]\s*\d|\s(?:S\d{1,2}E\d|EP?\s*\d)/i.exec(base)
  return cut ? base.slice(0, cut.index) : releaseTitlePrefix(line)
}

/**
 * The `nativeKey` of the target's own native title when the line's name spells it whole beside the Latin name
 * it is matched by (`Show <native> - 01`) and no other native-script words: the line separates the target from
 * same-name works of another native title.
 */
function ownNativeNamed (line, target) {
  const name = nameBeforeEpisode(line)
  if (!/\p{Script=Latin}{2}/u.test(name) || !(name.match(CJK_CHAR)?.length >= 2)) return null
  const native = nativeKey(name.replace(/\p{Script=Latin}+/gu, ' '))
  return native && (target?.nativeTitles || []).some((title) => wholeNative(title) === wholeNative(name)) ? native : null
}
/** A native title whole, as NFKC writes it: a count or a repeated mark it does not end in (`バクマン。2`, `けいおん!!`) names a sequel; a
 * kana reading glossed in angle brackets (`新妹魔王の契約者〈テスタメント〉`) is no word of it. */
const KANA_GLOSS = /[〈《][\p{Script=Katakana}\p{Script=Hiragana}ー・]+[〉》]/gu
const wholeNative = (text) => String(text).normalize('NFKC').replace(KANA_GLOSS, '').replace(/[([]\s*(?:19|20)\d{2}\s*[)\]]|\p{Script=Latin}+|[\s()[\]{}【】「」『』・:\-–—~.,、。'"/]+/gu, '')

// Notes on a film's cut or picture, not its name: `(Widescreen)`, `(Director's Cut)`.
const FILM_COPY_WORD = /^(?:widescreen|fullscreen|full|screen|letterbox(?:ed)?|uncut|cut|directors?|theatrical|extended|version|edition|remaster(?:ed)?|restored|digital|dubbed|subbed|original|japanese|english|audio|high|quality|hq)$/i

/**
 * A film line stating no episode whose name runs on in parentheses (`Show The Movie (Subtitle)
 * [BD]`): the parentheses hold the film's subtitle, which says which film of the name it is.
 * Words of it that no target title carries name another film (`(Pyramid of Light)` is not the
 * name of the franchise's other films). Copy notes, a year, a season or a package listing are
 * no subtitle.
 *
 * @param {string} s the line, its leading group brackets dropped
 * @param {any} target
 * @param {Set<string>} own the target titles' words
 */
function unownedFilmSubtitle (s, target, own) {
  if (formatOf(target) !== 'MOVIE') return null
  // The parentheses close the line's own name: no resolution or source tag before them.
  const m = /^\s*([^[(（【\]]+?)\s*[(（]([^()（）]+)[)）]\s*(?=$|[[(（【])/.exec(s)
  if (!m || /\b\d{3,4}p\b|\b(?:BD|BDRip|Blu-?ray|WEB(?:-?DL|-?Rip)?|DVD(?:Rip)?|HDTV)\b/i.test(m[1])) return null
  const text = m[2].trim()
  // A subtitle is words: no digits, list punctuation or release-copy token.
  if (/[\d+&,;]/.test(text) || isTechnicalBracketContent(text) || seasonTokenFromReleaseTitle(text) != null || partSplitNumber(text) > 0) return null
  const tokens = text.match(/[\p{L}\p{N}.]+/gu) || []
  if (tokens.some((token) => TECHNICAL_BRACKET_TOKEN.test(token) || EDITION_BRACKET_TOKEN.test(token) || DISC_BRACKET_TOKEN.test(token))) return null
  const words = titleWords(text).filter((word) => /\p{L}/u.test(word) && !PACKAGING_WORD.test(word) && !FILM_COPY_WORD.test(word))
  return words.length >= 2 && words.some((word) => !own.has(word)) ? text : null
}

// A closing run of marks on a name (`*`, `!+!`, `'`, `♪♪`, `∬`), read up to any trailing bracket.
const CLOSING_MARK_RUN = /([^\p{L}\p{N}\p{M}\s()[\]（）【】\-–—~.,:;"/|_]+)$/u
const TRAILING_BRACKETS = /(?:\s*(?:\([^()]*\)|\[[^\]]*\]|（[^（）]*）))+\s*$/

/**
 * The line's name closes in marks no target title carries (`Show* - 11` for `Show`, `Show!+!`
 * for `Show!`): franchises name later installments with such marks, so the line spells another
 * work's name. A line that drops marks (`Show` or `Show!` for `Show!!`) is not doubted here.
 */
function unownedClosingMark (line, target, episode = null) {
  // The name ends where the stated episode starts: `Show+ 02 [720p]` closes `Show+` in `+`.
  // A full-width mark (`？`, `！`) is the same mark: some groups write every name so.
  // An episode title after the stated number and a dash (`Show 30 - Shoot for the Finals!!`) is no part of the name.
  const named = releaseTitlePrefix(line, { episode })
  const run = CLOSING_MARK_RUN.exec(episode == null ? named : named.replace(new RegExp(String.raw`\s0*${episode}(?:v\d+)?\s+[-–—]\s.*$`), ''))?.[1]?.normalize('NFKC')
  // A single `!` or `?` is how fansubs spell many names a catalog writes without it.
  if (!run || /^[!?]$/.test(run)) return null
  // Spaced or not, and `×` written for the letter `x` (`Show ×☆☆☆` for `Show x ☆☆☆`), the marks are the title's.
  const marks = (text) => text.normalize('NFKC').replace(/\s+/g, '').replace(/[×✕]/g, 'x')
  return allTargetTitles(target).some((title) => marks(title).includes(marks(run))) ? null : run
}

/**
 * A bracket anywhere in the line carrying the words that set a direct relation's title apart from
 * the target's (`[R2 1080p]` beside the related `Show R2`): the release says it is that related work.
 * A bracket listing a package's contents with `+` / `&` is left to the files it selects. (A related
 * work's whole title alone in a bracket is no claim since round 11: it was a franchise's English
 * name, `(Spice and Wolf)`, far more often than another work.)
 */
function relatedBracketClaim (line, target) {
  return [...String(line || '').matchAll(/\[([^\]]+)\]|\(([^)]+)\)|【([^】]+)】/g)].map((m) => m[1] ?? m[2] ?? m[3])
    .some((text) => !/[+&]/.test(text) && bracketClaimsRelatedResidue(text, target))
}

/**
 * Where a series' own numbering ends: its episode count, moved on by the prior parts when the
 * target numbers continuously (`absoluteEpisode` past `nextEpisode`). Null when unknown or for
 * an extra.
 */
function ownNumberingEnd (target) {
  const own = Number(target?.episodes)
  if (!(own > 1) || targetIsExtra(target) || formatOf(target) === 'MOVIE') return null
  const offset = Number(target?.absoluteEpisode) - Number(target?.nextEpisode)
  return own + (Number.isFinite(offset) && offset > 0 ? offset : 0)
}

/**
 * How far past its own numbering a pack must run before it reads as a longer work: half the
 * entry again (at least three). A bonus episode or two specials numbered on (`13`, `13-14` after
 * twelve) are this entry's extras, not another version.
 */
const packExcess = (end) => Math.max(3, Math.ceil(end / 2))

/**
 * The key's numbers counted on, each a file a delivery may try (or null): from its one plain first season (`continuousPriorEpisodes`),
 * and through AniList's whole chain (`countsOn`).
 */
export const countedOnNumbers = (target) => [continuousPriorEpisodes(target), countsOn(target)].map((prior) => prior > 0 ? prior + Number(target?.nextEpisode) : null)

/**
 * The prequels' episode total a later season numbers on from, where the target's evidence holds
 * it: the second season's first cour (its frozen season hint; no part of its own, TVDB not numbering
 * on within the season) after one serial prequel of known length, at least half its own, that names
 * no season, part or numeral of its own. Null for a chain the target's direct relations do not reach
 * the start of (`Show 3rd Season` after `Show 2nd Season`, a season after `Show Part 2` or after a
 * four-episode prologue series).
 */
function continuousPriorEpisodes (target) {
  const prequels = relatedOf(target).filter(serialPrequel)
  const count = Number(prequels[0]?.episodes)
  const first = (prequels[0]?.titles || []).every((title) => { const c = canonicalAlias(title); return c.season == null && c.part == null && !c.numeral })
  return prequels.length === 1 && count > 0 && !(count * 2 < Number(target?.episodes)) && first && Number(target?.seasonHint) === 2 && !targetIsExtra(target) && !(targetPart(target) > 1) &&
    !(Number(target?.mappedEpisode) > Number(target?.nextEpisode)) ? count : null
}

/**
 * The run past a target's own numbering a pack may hold without leaving it: a bonus episode or two
 * (`packExcess`, local numbering), or, after the target's whole run, a sequel's episodes numbered on
 * (a two-cour `Complete` pack, a series and its OVAs, bonus episodes after them), unless another series of the name
 * beside the chain (a remake) could number that far itself.
 */
function overflowIsOwnRun (target, overflow, { local = true, whole = true } = {}) {
  if (local && overflow < packExcess(Number(target?.episodes))) return true
  if (!whole) return false
  const related = target?.relatedTitles || []
  const base = canonicalAlias(target?.title || target?.rawSearchTitles?.[0] || '').base
  const sameName = (title) => { const c = canonicalAlias(title); return c.base === base && c.season == null && c.part == null }
  // The sequel's run, with a bonus episode or two of its own after it.
  return related.some((relation) => relation?.relationType === 'SEQUEL' && formatOf(relation) !== 'MOVIE' &&
    Number(relation.episodes) > 0 && overflow >= Number(relation.episodes) && overflow < Number(relation.episodes) + packExcess(Number(relation.episodes))) &&
    !related.some((relation) => !['PREQUEL', 'SEQUEL', 'PARENT'].includes(relation?.relationType) && serialFormat(relation) &&
      Number(relation.episodes) !== 1 && titleAny(relation, sameName))
}

/**
 * The numbering conventions a pack folder's episode files follow, solved for the folder as a whole:
 * each offset (file number minus key) among local (0), the prequel-sum continuous count and ani.zip's
 * absolute and season-mapped numbers under which every numbered file is the target's (its whole run
 * or a contiguous part of it), or a run after it the target may hold (`overflowIsOwnRun`). One that
 * holds every file in the target's run outranks one that does not. A file's number is a key only
 * through the folder's convention: never through an absolute that would put the folder's first files
 * before the target's first episode (`Show 3 - 51..75` where ani.zip's absolute starts at 53), and not
 * at all when two conventions read it as different keys. The folder is the file's own, its files the
 * ones stating the same season as it (`S01 - 01` beside `S02 - 13` numbers two seasons).
 *
 * A second number the files state beside their first (`514_(DP045)`, `- 20 (33)`) is a second
 * convention, solved the same way: the file's key is the one both readings give, none when they read
 * it apart (an absolute never proves a key the file's own local number contradicts); a second number no
 * convention reads as a key of the target's run is a tag.
 *
 * TVDB's own season syntax (`S01E13`) for a target TVDB numbers on within its season (`mappedSeason`,
 * `mappedEpisode`) is that numbering, the season's earlier entries before it, unless the file names a
 * part of its own (`Part 2 S01E01` restarts) or a season other than the one TVDB files the target
 * under (`S02E01..E12` for a sequel TVDB numbers on in season 1 numbers a season of its own). Null when
 * the folder states fewer than two numbers, or for an extra or a film.
 *
 * @param {any} target
 * @param {string[]} paths every path in the torrent
 * @param {string} path the file whose folder is solved
 * @returns {number[] | null}
 */
export function packNumberingOffsets (target, paths, path) {
  const format = formatOf(target)
  const wanted = Number(target?.nextEpisode)
  if (targetIsExtra(target) || format === 'MOVIE' || !(wanted > 0)) return null
  const { numbers, alt, zero } = folderNumbers(target, paths, path)
  if (numbers.length < 2) return null
  // A folder numbering past the entry's count where AniDB places specials between the regular episodes (`episodeTitles.
  // inserted`: Wind's `01-17`, 13 episodes and 4 specials): past the first of those no count reads a file.
  const inserted = target?.episodeTitles?.inserted?.at || []
  if (inserted.length && numbers.some((n) => n > Number(target?.episodes)) && inserted[0] < fileNumberOf(target, path)) return []
  // Nor one numbering past the count by no more than the specials AniDB keeps unplaced (`unplacedRun`): no count reads any of its files.
  if (unplacedRun(target, numbers)) return []
  const mapped = Number(target?.mappedEpisode) - wanted
  const base = leafName(path)
  const sxe = /(?:^|[^A-Za-z0-9])S(\d{1,2})E\d/i.exec(base)
  if (mapped > 0 && sxe && !(partSplitNumber(base) > 0) &&
      (numbers.some((n) => n > mapped) || !(Number(target?.mappedSeason) > 0) || Number(sxe[1]) === Number(target.mappedSeason))) return [mapped]
  const run = consecutiveRunOffset(target, numbers, paths.filter((p) => isVideoFilePath(p) && packGroup(p) === packGroup(path) && fileNumberOf(target, p) != null))
  if (run != null) return [run]
  const offsets = solvePackNumbers(target, numbers, wanted, zero)
  const n = fileNumberOf(target, path)
  const second = alt.get(n)
  if (second == null) return offsets
  // A second count running the same distance below the first on every file, in a folder stating the later
  // TVDB season the target is filed under (`Show S2/Show - 025 (05)`), numbers that season: it reads no other key.
  const seasons = new Set(path.split('/').flatMap(explicitSegmentSeasons))
  const shifts = new Set([...alt].map(([first, value]) => first - value))
  if (Number(target?.mappedSeason) > 1 && seasons.size === 1 && seasons.has(Number(target.mappedSeason)) && shifts.size === 1 && [...shifts][0] > 0) return offsets
  // One running on from the first by the target's whole numbering on every file (`Vandread - 03 (16)` beside the
  // 13-episode first season) counts the next installment on: the file stating it is that installment's, no key here.
  if (shifts.size === 1 && runsOnPastOwn(target, n, secondFileNumber(path, n))) return []
  // A file stating a second number: its key is the one both conventions give it.
  // One no convention reads as a key of the target's run (`Show - 03 (27)` for a 13-episode work) is a tag.
  const own = Number(target?.episodes) > 0 ? Number(target.episodes) : Infinity
  const altKeys = solvePackNumbers(target, [...alt.values()], wanted).map((offset) => second - offset).filter((key) => key >= 1 && key <= own)
  if (!altKeys.length) return offsets
  const keys = [...new Set([...offsets.map((offset) => n - offset), ...altKeys])]
  const agreed = keys.length === 1 && offsets.length > 0
  return agreed ? offsets : keys.length > 1 ? keys.map((key) => n - key) : []
}

/**
 * A run of numbers ending past the entry's count by exactly the specials AniDB keeps with no place, number or air date, two at least,
 * where it places none (`episodeTitles.unplaced`: Remy's DVD order 1-26, its 23 episodes and three never-aired ones counted in among
 * them): where those specials sit is unknown, so no number of the run says which key it is. Not where a sequel runs that many
 * episodes on (`consecutiveRunOffset`: the run is the two installments').
 */
function unplacedRun (target, numbers) {
  const own = Number(target?.episodes)
  const unplaced = Number(target?.episodeTitles?.unplaced)
  return own > 1 && serialFormat(target) && unplaced >= 2 && !target?.episodeTitles?.inserted && Math.max(0, ...numbers) === own + unplaced &&
    !relatedAny(target, (relation) => relation?.relationType === 'SEQUEL' && Number(relation.episodes) === unplaced)
}

/**
 * A second number `second` beside `first` that is `first` counted on by the target's whole numbering, or by it and a
 * direct serial sequel's run (`- 03 (16)` for a 13-episode first season, `- 03 (51)` after two 24-episode seasons): a
 * later installment's continuous number. For a first installment (no prequel, no later season) any count past its own run is one:
 * its chain may run through works the target does not show (`Date A Live - 03 (25)`, the second season after an OVA).
 * Not the target's own continuous count (`S2 - 01 (26)` after 25 episodes); for a later installment any other
 * distance is a tag (`- 03 (48)`).
 */
function runsOnPastOwn (target, first, second) {
  const end = ownNumberingEnd(target)
  if (second == null || end == null) return false
  const shift = second - first
  const prior = Number(target?.absoluteEpisode) - Number(target?.nextEpisode)
  if (shift === prior || shift === continuousPriorEpisodes(target)) return false
  const sequels = relatedOf(target).filter((relation) => serialSequel(relation) && Number(relation.episodes) > 0)
  const opening = !(Number(target?.seasonHint) > 1) && !relatedAny(target, (relation) => relation?.relationType === 'PREQUEL')
  return [end, Number(target?.episodes), ...sequels.map((relation) => end + Number(relation.episodes))].includes(shift) || (opening && second > end)
}

/**
 * A folder numbering two consecutive installments on as one run, every number from 1 to their joint count and none past it
 * (`Show - 01..26`: a 13-episode first season and its 13-episode second): the target's keys are its own stretch of it. For a later
 * part, its one serial prequel's count on (offset P), unless a serial sequel as long as the prequel (or of unknown length) could
 * read the run as the target and that sequel; for a first part (no serial prequel) with one serial sequel, its own numbers (offset 0).
 * Each counts at least four episodes: a short neighbour is indistinguishable from bonus numbers.
 */
function consecutiveRunOffset (target, numbers, paths) {
  const own = Number(target?.episodes)
  if (!(own >= 4) || numbers.length < 8) return null
  const serial = (type) => relatedOf(target).filter((relation) => relation?.relationType === type && serialFormat(relation))
  const prequels = serial('PREQUEL')
  const sequels = serial('SEQUEL')
  const whole = (count) => numbers.length === count && new Set(numbers).size === count && numbers.every((n) => n >= 1 && n <= count)
  const prior = Number(prequels[0]?.episodes)
  // The files carry the prequel's name and none the target's own, its bracketed qualifier off too: a target's own run numbering its
  // extras on (`Show (2020) - 01..16`, 12 episodes and four BD extras beside a four-episode prequel `Show`) keeps its local numbers.
  const named = (titles, name) => (titles || []).some((title) => [title, String(title).replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')].some((form) => foldAlnum(form) === name))
  const prequelNamed = paths.every((p) => { const name = foldAlnum(releaseTitlePrefix(spacedLeaf(p).replace(/^\s*(?:\[[^\]]*\]\s*)+/, '')))
    return named(prequels[0]?.titles, name) && !named(allTargetTitles(target), name) })
  if (prequels.length === 1 && prior >= 4 && whole(prior + own) && prequelNamed &&
    !sequels.some((relation) => !(Number(relation.episodes) > 0) || Number(relation.episodes) === prior)) return prior
  // A first part's sequel of any kind (an OVA run AniDB keeps as the series' specials: `Show - 14..20`) numbers on after it.
  const after = relatedOf(target).filter((relation) => relation?.relationType === 'SEQUEL' && Number(relation.episodes) > 0)
  const next = Number((sequels.length === 1 ? sequels : after.length === 1 ? after : [])[0]?.episodes)
  if (!prequels.length && next >= 4 && whole(own + next)) return 0
  return null
}

/**
 * The offsets under which `numbers` are the target's run (`packNumberingOffsets`), a later part's season numbering on from the
 * earlier part (`seasonPartPriorEpisodes`) among them. Where AniList counts a prologue TVDB
 * files as a special (`prologueNumbered`), groups number from that prologue's `00`, one below AniList: a folder
 * holding a `00` file numbers so, and one that fits both counts is read so too.
 */
function solvePackNumbers (target, numbers, wanted, zero = false) {
  const own = Number(target?.episodes) > 0 ? Number(target.episodes) : Infinity
  const prologue = prologueNumbered(target)
  const offsets = new Set([...(prologue ? [-1] : []), 0, continuousPriorEpisodes(target), seasonPartPriorEpisodes(target),
    ...[target?.absoluteEpisode, target?.mappedEpisode].map((value) => Number(value) - wanted)].filter((offset) => Number.isInteger(offset) && offset >= (prologue ? -1 : 0)))
  const fits = [...offsets].filter((offset) => !numbers.some((n) => n <= offset) && !(prologue && zero && offset >= 0)).map((offset) => {
    const above = numbers.filter((n) => n > offset + own).length
    const inside = numbers.length - above
    return inside > 0 && (!above || overflowIsOwnRun(target, above, { local: offset === 0, whole: inside === own })) && { offset, exact: !above }
  }).filter(Boolean)
  if (prologue && fits.some((fit) => fit.exact && fit.offset === -1)) return [-1]
  return (fits.some((fit) => fit.exact) ? fits.filter((fit) => fit.exact) : fits).map((fit) => fit.offset)
}

/**
 * Whether the target's AniList count starts with a prologue TVDB files as a special (`prologueNumberedZero`): the
 * prologue itself (`prologueFirstKey`), or a later key whose TVDB number, one behind, the target carries.
 */
function prologueNumbered (target) {
  const scene = target?.sceneNumbering
  return prologueFirstKey(target) || (scene?.shift === 'special' && Number(scene.season) >= 1 &&
    Number(target?.mappedEpisode) === Number(target?.nextEpisode) - 1 && Number(scene.episode) === Number(target.mappedEpisode))
}

/**
 * Whether a single release stating TVDB's number for a later key of a prologue-counting entry (`prologueNumbered`: `- 04`
 * or `S01E04` for AniList 5) says it numbers so. Groups number either way, the prologue `00` (the number is TVDB's, the
 * target) or as AniList does (a stream's `S01E04` is AniList 4), so the number alone proves neither. Published in the
 * target's airing week (once it aired, before the next key airs, or within the week where none airs later) it is the
 * target's; so is one naming the target's own episode title.
 */
function prologueNumberSettled (line, target, published, episode, listing, groupLine) {
  const aired = instantMs(target?.episodeAirDate)
  // The next key aired the same day (a double episode, the last key): the week after.
  const next = instantMs(target?.followingAirDate)
  const following = next > aired + AIRDATE_MARGIN_MS ? next : aired + 7 * AIRDATE_MARGIN_MS
  return (published != null && aired != null && !publishedBefore(published, aired) && published < following) ||
    namesOwnEpisodeTitle(line, target) || groupNumbersFromZero(groupLine || line, episode, listing)
}

/** The release group a line names: its leading bracket (`[Grp] Show - 03`), else a scene name's trailing tag (`Show.S01E03-GRP`). */
function lineGroup (line) {
  const base = leafName(line)
  const tag = /^\s*[[(【]([^\])】]+)[\])】]/.exec(base)?.[1] ?? /-([A-Za-z0-9]+)(?:\s*\([^)]*\))*(?:\.[A-Za-z0-9]{2,4})?\s*$/.exec(base)?.[1]
  return foldAlnum(tag || '')
}
/**
 * The lone numbers a line states, each with the folded text before it (`[Grp] Show - ` for `[Grp] Show - 03`); a range (`00-12`)
 * states none, nor a number a letter closes (`[1080p]`, `01A`).
 */
function statedNumbersWithText (line) {
  const base = spacedLeaf(line)
  // After a separator, or after an episode mark (`S02E04`, `E04`, `EP04`).
  const re = /(?:(?<![0-9A-Za-z])|(?<=(?:^|[^A-Za-z0-9])(?:S\d{1,2})?(?:E|EP|Ep)))(\d{1,4})(?:v\d+)?(?![0-9A-Za-z]|\s*[-~]\s*\d|\.\d)/g
  return [...base.matchAll(re)].map((m) => ({ number: Number(m[1]), text: foldAlnum(base.slice(0, m.index)),
    written: base.slice(0, m.index).toLowerCase().replace(/\s+/g, ' ').trim() })).filter((reading) => reading.text.length >= 4)
}
/**
 * The numbers the rows of the line's own group (`groupListing`) state under the name the line states `episode` with; `written`,
 * under that name as written, its marks too (`Dog Days'' - 13` is not the third season's `Dog Days'' - 02`'s run).
 */
function groupRunNumbers (line, episode, listing, written = false) {
  const own = statedNumbersWithText(line).filter((reading) => reading.number === episode)
  const group = lineGroup(line)
  if (!own.length || !group || !Array.isArray(listing)) return []
  const names = new Set(own.map((reading) => written ? reading.written : reading.text))
  return listing.filter((row) => lineGroup(row) === group)
    .flatMap((row) => statedNumbersWithText(row).filter((reading) => names.has(written ? reading.written : reading.text)).map((reading) => reading.number))
}
/**
 * The numbers the line's own group runs under the name the line states `episode` with, as written: whose count the run is. A year
 * is no number of the run (`Bakuten Shoot Beyblade 2002 01` beside `Bakuten Shoot Beyblade 12`).
 */
const ownRunNumbers = (line, episode, listing) => groupRunNumbers(line, episode, listing, true).filter((n) => n < 1900 || n > 2099)
/**
 * The rows of a search listing (`titles`) a group-run reading of `title` rests on: the same group's other rows under a name the
 * line opens with, the longest such name first, one row per number, lowest first (a `00`, where a run starts), and the highest
 * number under the longest name (where the run ends). At most twelve, for the inspection and runtime proof to carry.
 */
export function groupListing (title, titles) {
  const group = lineGroup(title)
  if (!group || !Array.isArray(titles)) return []
  const line = foldAlnum(spacedLeaf(title))
  const rows = []
  for (const row of new Set(titles.map(String))) {
    if (row === title || lineGroup(row) !== group) continue
    const named = statedNumbersWithText(row).filter((reading) => line.startsWith(reading.text)).sort((a, b) => b.text.length - a.text.length)[0]
    if (named) rows.push({ row, ...named })
  }
  const seen = new Set()
  const unique = rows.sort((a, b) => b.text.length - a.text.length || a.number - b.number)
    .filter(({ text, number }) => !seen.has(`${text}|${number}`) && !!seen.add(`${text}|${number}`))
  // Where the run ends too (the name most rows state a number under): a count past another work's says whose run it is.
  const size = new Map(); for (const { text } of unique) size.set(text, (size.get(text) || 0) + 1)
  const runText = [...size].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0]
  const last = unique.filter(({ text }) => text === runText).at(-1)
  const kept = unique.slice(0, 12)
  if (last && !kept.includes(last)) kept[11] = last
  return kept.map(({ row }) => row)
}
/**
 * Whether the line's own group numbers the work from the prologue's `00`: a row of its listing (`groupListing`) states `00`
 * where the line states `episode`, under the same name, so the line's number is one behind AniList's.
 */
function groupNumbersFromZero (line, episode, listing) {
  return episode > 0 && groupRunNumbers(line, episode, listing).includes(0)
}
/**
 * Whether the line's own group counts the target's keys on from AniList's chain (`chainEpisodes`): a row of its listing under the
 * name the line states `episode` with states a number the chain reads as a key and ani.zip's absolute as none (`Show 2 - 26`, key 1
 * after 25, where key 1's absolute is 27), and none states a number the chain cannot place (`Show 2 - 14`: a count of its own).
 */
function groupCountsOnChain (line, episode, target, listing) {
  const chain = Number(countsOn(target))
  const own = Number(target?.episodes)
  const absoluteOffset = Number(target?.absoluteEpisode) - Number(target?.nextEpisode)
  // ani.zip's absolute must read the key apart for the group's run to be the evidence; without one the chain count stands alone.
  if (!(chain > 0) || !(own > 0) || !(Number(target?.absoluteEpisode) > 0)) return false
  const numbers = groupRunNumbers(line, episode, listing).filter((n) => n > 0 && n !== episode)
  const key = (k) => k >= 1 && k <= own
  // The run starts where the chain does (`chain + 1`, key 1's reading): a run of later numbers alone may be another work's.
  return [episode, ...numbers].includes(chain + 1) && numbers.some((n) => key(n - chain) && !key(n - absoluteOffset)) &&
    !numbers.some((n) => n - chain < 1)
}

/** `n`, on a line stating no season, counts the key on from before the target (ani.zip's absolute, AniList's chain count). */
const countedOnKey = (target, n, season = null) => !Number.isFinite(season) && n !== Number(target?.nextEpisode) &&
  (n === Number(target?.absoluteEpisode) || (Number(countsOn(target)) > 0 && n - Number(target.chainEpisodes) === Number(target?.nextEpisode)))
/**
 * Whether a line may count the key on past the target's run (`countedOnKey`) at all, for every such reading (the number's,
 * `titleEvidence`'s prequel name counted on, `unqualifiedHeadClaim`'s count past the head, the airing-week settle): it went out
 * once the key had aired (a line out before then counts something already out), and its bare name names no serial of the
 * catalogue outside the target's chain that runs to the number and had premiered by then (`Kidou Senshi Gundam - 26` is the 1979
 * series' for the 2008 sequel's key 1; `Urusei Yatsura - 24` the 1981 one's).
 */
function chainCountOpen (target, line, number, published = null) {
  // A key-1 row dated more than a stream's lead before AniList's premiere is a screening (`Shiny Colors` key 1 months before): the
  // key aired at the premiere, a day either way.
  const aired = instantMs(target?.episodeAirDate)
  const start = Number(target?.nextEpisode) === 1 ? instantMs(target?.startAirDate) : null
  if (published != null && (published < (aired ?? -Infinity) || (start - aired > STREAM_LEAD_MAX_MS && publishedBefore(published, start)))) return false
  // The target's chain: its prequels, sequels and parent (a remake, `ALTERNATIVE`, is outside it).
  const relations = relatedOf(target).filter((relation) => ['PREQUEL', 'SEQUEL', 'PARENT'].includes(relation?.relationType))
  const chain = new Set([Number(target?.anilistId), ...relations.map((relation) => Number(relation?.id))])
  const day = published != null ? Number(new Date(published).toISOString().slice(0, 10).replace(/-/g, '')) : null
  // The line's last path segment, and the line with a slash between digits read as a fraction (`Ranma 1/2 - 13`).
  const names = [...new Set([leafName(line), String(line || '').replace(/(\d)\/(\d)/g, '$1⁄$2')].map((name) => name.replace(/_/g, ' ')))]
  const prefixes = names.map((name) => releaseTitlePrefix(name))
  // A name a work of the chain is titled by as written (`Berserk`, the 2016 season) is the chain's as much as any homonym's: only a
  // name the chain holds with a qualifier alone (`Urusei Yatsura (2022)`, `Fruits Basket: 1st Season`) is the homonym's.
  const spelled = new Set(prefixes.map(foldAlnum))
  if ([...literalTitles(target), ...relations.flatMap((relation) => relation.titles || [])].some((title) => spelled.has(foldAlnum(title)))) return true
  // A year the line states sets apart a work of another year (`Urusei Yatsura (2022) - 24`).
  const years = explicitTitleYears(names[0])
  return !prefixes.flatMap((prefix) => ownershipReadings(prefix)).some((reading) => (sharedNameIndex().get(ownershipKey(reading)) || []).some((row) =>
    serialFormat(row) && !chain.has(row.id) && !(row.chain || []).some((member) => chain.has(member)) && !(years.length && !years.includes(row.year)) &&
    Number(row.reach || row.episodes) >= number && !(day != null && Number(row.premiered) > day)))
}

/**
 * Whether AniList's chain count numbered on to the key (`chainEpisodes + key`, the reading `chainCounted` and `groupChain` settle)
 * may count something else, unless the release went out while the key aired (`publishedWhileAiring`):
 * - a later sequel had premiered by the publication date (a serial one: its own run continues a sub-franchise's numbering,
 *   `Durarara!! X2 - 29` for the third part's key 5; `anySequel`: any format, a film's parts numbered on as well), or, with no
 *   date, a later serial sequel's run reaches the number (the target's count plus its own; one of unknown length may);
 * - ani.zip numbers the key's neighbour by an absolute that does not run on to the number (production dropped the key's own as
 *   inconsistent): ani.zip counts the chain another way.
 */
function chainCountDoubt (target, episode, published, line, anySequel = false) {
  if (publishedWhileAiring(target, published, line)) return false
  const prior = Number(target?.absoluteEpisodePrior)
  if (!(Number(target?.absoluteEpisode) > 0) && prior > 0 && prior + 1 !== episode) return true
  const own = Number(target?.episodes)
  const start = instantMs(target?.startAirDate) ?? premiereWindow(target)?.[0]
  return relatedAny(target, (relation) => {
    if (relation?.relationType !== 'SEQUEL' || !(anySequel || serialFormat(relation))) return false
    const window = premiereWindow(relation)
    // A "sequel" that premiered before the target did is an older work of the franchise, no later part.
    if (window && start != null && window[1] <= start) return false
    if (published == null) return serialFormat(relation) && !(own + Number(relation.episodes) < episode)
    return !window || published >= window[0]
  })
}

/**
 * The serial sequel a weekly line of the target's key belongs to by its week (`chainCountDoubt` for the key's own number): one
 * posted from a day before to eight days after the sequel's key of the number aired (its premiere day and a week per key on, a week
 * later per eight keys for breaks),
 * and not while the target's own key aired (`publishedWhileAiring`), stating no season but one the sequel's own titles state,
 * naming the target by a name of its own the sequel answers to too, and no episode title of the key's (no disc rip either).
 * Neither the target's name nor a year both share says otherwise (`[CameEsp] Mononogatari (2023) - 02`, posted the week the
 * second season, titled `Mononogatari (2023)` too, aired its key 2; `Komi-san wa Komyushou Desu 02 - 01`). A number counted on
 * to the key past its own count is the sequel's key counted on from the target's run, the target's own season stated with it
 * too (`Golden Kamuy 2nd Season - 14` in the third season's key-2 week); a season past the one TVDB files the target under may
 * be TVDB's for the sequel (`Bungou Stray Dogs S02E05` for AniList's second season, TVDB's first). The sequel answers to
 * the name when one of its titles is it, runs on from it, or runs on from its franchise stem where the target's own title
 * closes the stem with a word of its own (`Anime de Training! XX` for `Anime De Training Ex - 3`). The line's own group
 * numbering its run under the name past the sequel's count (`Cooking with Valkyries (JP dub) - 09` beside `- 02`, eight keys
 * in the sequel; `WIND BREAKER - 13` beside `- 03`, twelve) runs another count than the sequel's: a re-run or a batch of the
 * target's. Null when none.
 * @param {any} target
 * @param {number | null} episode
 * @param {number | null} published epoch ms
 * @param {string} line
 * @param {number | null} season the season the line states
 * @param {string[] | null} [listing] the line's group listing (`groupListing`)
 * @param {string | null} [groupLine] the line the listing was read for, when `line` is a file of it
 */
function sequelWeekOwner (target, episode, published, line, season, listing = null, groupLine = null) {
  // The key's own number is the sequel's key of the number; one counted on to the key past the target's own count (ani.zip's
  // absolute or AniList's chain count, `Golden Kamuy 2nd Season - 14` for key 2) is the sequel's key counted on from the
  // target's run, the target's own season stated with it as well.
  const own = Number(target?.episodes)
  const countedOn = own > 0 && episode > own && Number(target?.nextEpisode) >= 1 &&
    (episode === Number(target?.absoluteEpisode) || episode - Number(target?.chainEpisodes) === Number(target?.nextEpisode))
  const key = countedOn ? episode - own : episode
  // A disc rip is no weekly line: the sequel's discs are not out the week its key airs.
  if (!(published > 0) || !(Number(episode) >= 1) || (!countedOn && Number(episode) !== Number(target?.nextEpisode)) || !serialFormat(target) || discSourced(line) ||
    publishedWhileAiring(target, published, line)) return null
  // The line names the target by a name of its own (a base of its titles), and states no year the sequel is not of, and no
  // episode title of the key's own.
  const ownBases = new Set(allTargetTitles(target).map((title) => canonicalTitle(title).base).filter(Boolean))
  let lineBase = canonicalTitle(releaseTitlePrefix(line)).base
  // A numeral closing an own name right before the number is a season (`Komi-san wa Komyushou Desu 02 - 01`).
  const numeral = !ownBases.has(lineBase) && /^(.*\D)0*([2-9])$/.exec(lineBase)
  if (numeral && ownBases.has(numeral[1]) && season == null) [lineBase, season] = [numeral[1], Number(numeral[2])]
  const years = explicitTitleYears(line)
  if (!ownBases.has(lineBase) || namesOwnEpisodeTitle(line, target)) return null
  // The sequel answers to the name: one of its titles is it, or runs on from it word for word (`Active Raid: ... 2nd` from `Active
  // Raid`; `Sailor Moon SuperS` does not run on from `Sailor Moon S`).
  const words = (text) => latinWords(text).join(' ')
  const name = words(numeral ? releaseTitlePrefix(line).replace(/\s*0*\d\s*$/, '') : releaseTitlePrefix(line))
  const leads = (title) => !!name && words(title).startsWith(`${name} `)
  // The franchise stem the target's own title closes with a word of its own (`Anime De Training` of `Anime De Training! EX`); a
  // lone closing letter is the name's own spelling (`Sailor Moon S`, which `Sailor Moon SuperS` does not run on from).
  const stem = name.split(' ').slice(0, -1).join(' ')
  const ownStem = stem.split(' ').length >= 2 && name.length - stem.length > 2 && allTargetTitles(target).some((title) => words(title) === name)
  const stemLeads = (title) => ownStem && words(title).startsWith(`${stem} `)
  const run = ownRunNumbers(groupLine || line, episode, listing)
  const start = instantMs(target?.startAirDate) ?? premiereWindow(target)?.[0]
  // A season TVDB files the target before (`Bungou Stray Dogs S02E05` for AniList's second season, TVDB's season 1) may be
  // TVDB's for the sequel.
  const tvdbOtherSeason = season != null && Number(target?.mappedSeason) > 0 && season > Number(target.mappedSeason)
  // The direct relations, then the franchise's later parts past them (`sequelChain`).
  return [...relatedOf(target), ...(target?.sequelChain || [])].find((relation) => {
    if (!titleAny(relation, (title) => canonicalTitle(title).base === lineBase || leads(title) || stemLeads(title)) ||
      years.some((year) => year !== Number(relation.year) && !titleAny(relation, (title) => explicitTitleYears(title).includes(year)))) return false
    const window = serialSequel(relation) ? premiereWindow(relation) : null
    // Dated to the day, and after the target premiered (an older work AniList relates so is no later part).
    if (!window || window[1] - window[0] > DAY_MS || (start != null && window[1] <= start)) return false
    if ((Number(relation.episodes) > 0 && (Number(relation.episodes) < key || run.some((n) => n - (countedOn ? own : 0) > Number(relation.episodes)))) ||
      (season != null && !(countedOn && season === targetInstallment(target)) && !tvdbOtherSeason &&
        !titleAny(relation, (title) => canonicalTitle(title).season === season))) return false
    // A break week a cour or so (one per eight keys) only puts the key later.
    const aired = window[0] + (key - 1) * 7 * DAY_MS
    return published >= aired - DAY_MS && published <= aired + (8 + 7 * Math.floor((key - 1) / 8)) * DAY_MS
  }) || null
}

const packGroupCache = new WeakMap()
const packGroup = (p) => {
  // A run's closing mark (`13 [S1 End]`) states where a season ends, not a season of its own beside the run.
  const base = spacedLeaf(p).replace(/[[(]\s*S\d{1,2}\s*(?:end|final|fin)\s*[\])]/gi, ' ')
  return `${p.slice(0, p.lastIndexOf('/') + 1)}|${Number(/(?:^|[^A-Za-z0-9])S(\d{1,2})E\d/i.exec(base)?.[1] ?? seasonTokenFromReleaseTitle(base) ?? 0)}`
}
const fileNumberOf = (target, p) => {
  const list = episodesFromFileName(p, targetIsExtra(target) ? { allowContentExtras: true } : { target })
  return list.length === 1 && list[0] > 0 ? list[0] : null
}
/** A second number a file states in a bracket right after its first (`514 (DP045)`, `- 20 (33)`), else null. */
function secondFileNumber (p, first) {
  // A bare count or one with a short letter prefix (`(33)`, `(DP045)`), not a resolution, codec or disc (`[720]`, `[TV 480]`, `(h264)`, `(BD2)`).
  // Nor a checksum (`07 [EAE00133]`).
  const m = new RegExp(String.raw`(?:^|[^0-9A-Za-z])0*${first}(?:v\d+)?\s*[([]\s*(([A-Za-z]{2,3})?\s*0*(\d{1,3}))\s*[)\]]`).exec(spacedLeaf(p))
  return m && !/^[0-9a-f]{8}$/i.test(m[1]) && !(m[2] && (isTechnicalBracketContent(m[2] + m[3]) || /^(?:cd|bd|ch|vol|dvd)$/i.test(m[2]))) &&
    ![240, 360, 480, 540, 576, 720].includes(Number(m[3])) &&
    Number(m[3]) > 0 ? Number(m[3]) : null
}
/**
 * The second number a line states beside `first`: bracketed (`secondFileNumber`), or glued to a short capital prefix after it
 * (`467_AG191`, `473_DP004`: the season's own count beside the franchise's). Null when it states none.
 */
function statedSecondNumber (line, first) {
  const bracketed = secondFileNumber(line, first)
  if (bracketed != null) return bracketed
  const m = new RegExp(String.raw`(?:^|[^0-9A-Za-z])0*${first}(?:v\d+)?\s+([A-Z]{2,3})0*(\d{1,4})(?![0-9A-Za-z])`).exec(spacedLeaf(line))
  return m && !isTechnicalBracketContent(m[1] + m[2]) && !/^(?:CD|BD|CH|VOL|DVD|EP|SP|OVA|OAD)$/.test(m[1]) && Number(m[2]) > 0 ? Number(m[2]) : null
}
/** The distinct single episode numbers the video files of a file's folder (and stated season) state, and the second number each states beside it, read once per file list. */
function folderNumbers (target, paths, path) {
  let groups = packGroupCache.get(paths)?.get(target)
  if (!groups) {
    groups = new Map()
    for (const p of paths.filter(isVideoFilePath)) {
      const n = fileNumberOf(target, p)
      // A file numbered 0 (a prologue's `00`) says where the folder's count starts.
      if (n == null && episodesFromFileName(p, { target }).join() === '0') groups.set(packGroup(p), { numbers: [], alt: new Map(), ...groups.get(packGroup(p)), zero: true })
      if (n == null) continue
      const g = groups.get(packGroup(p)) || { numbers: [], alt: new Map() }
      if (!g.numbers.includes(n)) g.numbers.push(n)
      const second = secondFileNumber(p, n)
      if (second != null && second !== n) g.alt.set(n, second)
      groups.set(packGroup(p), g)
    }
    // The same second number on every file is a tag (`(TV 2)`, `[CR1]`), not a numbering.
    for (const g of groups.values()) if (new Set(g.alt.values()).size < 2) g.alt.clear()
    if (!packGroupCache.has(paths)) packGroupCache.set(paths, new WeakMap())
    packGroupCache.get(paths).set(target, groups)
  }
  return groups.get(packGroup(path)) || { numbers: [], alt: new Map() }
}

/** An instant as epoch ms (ISO string, `Date`, epoch ms or seconds), or null. */
function instantMs (value) {
  if (value == null || value === '') return null
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? (value < 1e11 ? value * 1000 : value) : null
  const ms = Date.parse(String(value))
  return Number.isFinite(ms) ? ms : null
}

/**
 * When the release was published: the listing row's `pubDate`, else its `date` (the
 * production precedence), else a date the caller carries for a reading of the same torrent
 * (a manifest name or a file path, `opts.publishedAt`).
 */
export function releasePublishedAt (candidate, opts = {}) {
  return instantMs(candidate?.pubDate) ?? instantMs(candidate?.date) ?? instantMs(opts?.publishedAt)
}

/** Published clearly before `aired`: more than the margin a timezone or an early simulcast explains. */
const publishedBefore = (published, aired) => published != null && aired != null && published < aired - AIRDATE_MARGIN_MS

/**
 * A torrent is immutable from the moment it is published: one published clearly before the
 * target entry premiered is another work (an older homonym, the original of a remake), and one
 * published clearly before the target episode aired is another episode (a group numbering an
 * intermission or a prologue AniList does not count, an earlier episode). Unknown dates
 * decide nothing.
 *
 * @returns {string | null} the conflict
 */
function releaseCalendarConflict (published, target) {
  // The earliest the episode is known to have aired: AniList's broadcast instant (`airedAt`) or
  // the ani.zip date, whichever comes first. Either can trail the other by days (a regional
  // channel's date; a stream premiering ahead of the TV broadcast AniList schedules).
  const aired = [instantMs(target?.airedAt), instantMs(target?.episodeAirDate)].filter((value) => value != null)
  const episodeAired = aired.length ? Math.min(...aired) : null
  // An episode streamed before the premiere AniList records (an advance stream, a pre-premiere
  // screening of the first episodes) aired when it aired: the entry is out no later than that.
  const premiere = [instantMs(target?.startAirDate), episodeAired].filter((value) => value != null)
  // With no date of it known, the year the entry is of: nothing of it is out a season before that year begins.
  if (!premiere.length && instantMs(target?.followingAirDate) == null && Number(target?.year) > 1900) premiere.push(Date.UTC(Number(target.year), 0, 1) - 90 * DAY_MS)
  if (publishedBefore(published, premiere.length ? Math.min(...premiere) : null)) return 'released_before_target_aired'
  if (publishedBefore(published, episodeAired)) return 'released_before_episode_aired'
  return null
}

/**
 * Where AniList counts an episode TVDB files as a special (`Episode 0`, an intermission) or
 * splits one TVDB episode in two, the two numberings of one episode differ (`sceneNumbering`:
 * AniList's episode 12 is TVDB's `S01E11`; a prologue AniList counts as episode 1 is TVDB's
 * special, and TVDB's `S01E01` is AniList's 2). A line in TVDB's season syntax stating TVDB's
 * number for the target (`S01E11`) names it. A number equal to the target's AniList number
 * may be TVDB's name for a later episode (`sameNumberKey`): a publication date before that
 * episode aired settles it as AniList's. In TVDB's own season syntax (`S01E12` for AniList's
 * 12 where TVDB's `S01E12` is AniList's 13) it names the later episode only once that one had
 * aired by the publication date: stream rips number by AniList (or the streamer) in the same
 * syntax, so before that, or with no date, it is unproven rather than another episode.
 *
 * @returns {{ sceneSyntax: boolean, matches: boolean, unproven: boolean, laterAired?: boolean, dropped?: boolean } | null}
 */
function sceneNumberingReading (line, episode, target, published) {
  const scene = target?.sceneNumbering
  // A prologue the mapping keys outside AniList's count (`prologueOutsideCount`) shifts no number of the entry's own.
  if (!scene || !Number.isFinite(episode) || prologueOutsideCount(target)) return null
  // AniList's last number where TVDB's count of the entry runs one short of it (`beyond`: a key past the mapping; a special shift on
  // the last key, no later key of its own carrying the number: `Fate/stay night: Unlimited Blade Works - 13`) is the serial sequel's
  // first under TVDB's season-continuous count as much as the target's own, once the sequel premiered.
  const lastShort = scene.shift === 'beyond' || (scene.shift === 'special' && !(Number(scene.sameNumberKey) > episode) &&
    Number(scene.episode) < episode && episode === Number(target?.episodes))
  if (lastShort && episode === Number(target?.nextEpisode)) {
    const sequel = relatedOf(target).find((relation) => relation?.relationType === 'SEQUEL' &&
      serialFormat(relation))
    const year = Number(sequel?.year)
    if (sequel && (!(year > 0) || published == null || new Date(published).getUTCFullYear() >= year)) return { sceneSyntax: false, matches: true, unproven: true }
  }
  if (scene.shift === 'beyond') return null
  // A special TVDB numbers among the regular episodes at the target's number (`counted`) is what
  // that number names to a group counting by TVDB, unless the release came out before it aired.
  if (scene.shift === 'counted') {
    return episode === Number(target?.nextEpisode) && !publishedBefore(published, instantMs(scene.sameNumberAirDate))
      ? { sceneSyntax: false, matches: true, unproven: true } : null
  }
  const sxe = /(?:^|[^A-Za-z0-9])S0*(\d{1,2})E0*(\d{1,3})(?![0-9]|[.,]5(?![0-9]|\.(?!(?:mkv|mp4|m4v|avi|webm)\b)))/i.exec(spacedLine(line))
  // TVDB's season syntax in the season of a key whose slot left the season's step (`drift`) names no key: not this one
  // by its number, nor another; save another count of the key out while nearer it than a key so numbered (`countedKeyNumber`), which names it.
  if (scene.shift === 'drift') {
    if (!sxe || Number(sxe[1]) !== Number(scene.season)) return null
    return countedKeyNumber(target, Number(sxe[2]), published) ? { sceneSyntax: true, matches: true, unproven: false }
      : { sceneSyntax: false, matches: true, unproven: true, dropped: true }
  }
  // Where TVDB merges two of AniList's episodes, a stream may split them as AniList does: its
  // season syntax is then no more TVDB's than a bare number is (`sceneNumberingFromMappings`).
  if (scene.shift === 'special' && sxe && Number(sxe[1]) === Number(scene.season) && Number(sxe[2]) === episode &&
      episode === Number(scene.episode)) {
    return { sceneSyntax: true, matches: true, unproven: false }
  }
  const later = Number(scene.sameNumberKey)
  // Where TVDB's slots each hold several of AniList's keys (`merge`), a key's number no slot carries is past TVDB's season:
  // to a group counting slots it is the special after them (`NEET Kunoichi - 13`, out after twelve slots), no key of the
  // run. Only a release out in the key's own airing week is its own.
  if (scene.shift === 'merge' && episode === Number(target?.nextEpisode) && !(later > 0) && episode > Number(scene.episode) &&
      instantMs(target?.episodeAirDate) != null && !publishedBefore(published, instantMs(target.episodeAirDate) + OFFSET_WINDOW_MS + AIRDATE_MARGIN_MS)) {
    return { sceneSyntax: false, matches: true, unproven: true }
  }
  if (episode !== Number(target?.nextEpisode) || !(later > episode)) return null
  const laterAirDate = instantMs(scene.sameNumberAirDate)
  if (publishedBefore(published, laterAirDate)) return { sceneSyntax: false, matches: true, unproven: false }
  // TVDB's own season syntax for the later key, published once that key had aired.
  const laterSeason = Number(scene.sameNumberSeason ?? (Number(scene.season) >= 1 ? scene.season : NaN))
  const laterAired = scene.shift === 'special' && !!sxe && Number(sxe[1]) === laterSeason && Number(sxe[2]) === episode &&
    published != null && laterAirDate != null && published >= laterAirDate
  return { sceneSyntax: false, matches: !laterAired, unproven: true, laterAired }
}

/**
 * An OVA's or special's number stated in the days right after the next one came out, a month or
 * more after the target: a fresh release is the newer extra under the group's own count (one
 * behind AniDB's and AniList's where they count an extra the group does not: `Kiss x Sis OVA -
 * 06` published two days after AniDB's seventh OVA, five months after its sixth) as often as it
 * is a late release of the target. Extras only, past the first: a series' delayed episode, or a
 * first episode premiered weeks ahead of the rest, is released in that window by every group
 * under its own number. Weekly releases are never in question: the gap must be four weeks or more.
 */
const OFFSET_WINDOW_GAP_MS = 28 * AIRDATE_MARGIN_MS
const OFFSET_WINDOW_MS = 7 * AIRDATE_MARGIN_MS
function releasedInFollowingWindow (published, target) {
  const aired = [instantMs(target?.airedAt), instantMs(target?.episodeAirDate)].filter((value) => value != null)
  const following = instantMs(target?.followingAirDate)
  if (published == null || !aired.length || following == null) return false
  if (!['OVA', 'SPECIAL'].includes(formatOf(target)) || !(Number(target?.nextEpisode) > 1)) return false
  return following - Math.min(...aired) >= OFFSET_WINDOW_GAP_MS &&
    published >= following - AIRDATE_MARGIN_MS && published <= following + OFFSET_WINDOW_MS
}

/**
 * A parenthesis stating another episode number than the line's (`Show Arc Episode 1 (Show EP51)`,
 * `Episode 10 (Real Episode 9)`): the line numbers the episode two ways, and only one of them is
 * the target's. A number the target answers to (its absolute) is no other numbering.
 *
 * @param {string} line
 * @param {number} episode the stated episode
 * @param {Set<number>} allowed the numbers the target answers to
 */
function otherStatedEpisode (line, episode, allowed) {
  for (const m of spacedLine(line).matchAll(/\(([^()]*)\)/g)) {
    const n = /(?:^|[^A-Za-z0-9])(?:EP|Episode|Ep\.)\s*0*(\d{1,4})(?![0-9])(?!\s*(?:[-~–]|of\b)\s*\d)/i.exec(m[1])
    if (n && Number(n[1]) !== episode && !allowed.has(Number(n[1]))) return true
  }
  return false
}

/**
 * After its episode the line spells the ani.zip title of another episode (or special) than the
 * target, and not the target's own (`[OZC] Gundam E37 'Char and Sayla'`, key 38's title; `Doraemon -
 * 006 - The Dictator Switch`, key 2's): it numbers by another count than AniList's, whatever number
 * it states. The work's own names are no episode title.
 */
function namesOtherEpisodeTitle (line, target) {
  const titles = target?.episodeTitles
  const text = spacedLine(line)
  const marker = titles?.other?.length && EPISODE_MARKER.exec(text)
  if (!marker) return false
  // The work's own names (a parenthesised English title after the number) are no episode title.
  const names = allTargetTitles(target).map(foldAlnum).filter((name) => name.length >= 4)
  const key = names.reduce((rest, name) => rest.split(name).join(' '), foldAlnum(text.slice(marker.index)))
  return !(titles.own || []).some((title) => title.length >= 4 && key.includes(title)) &&
    titles.other.some((title) => key.includes(title) && !names.some((name) => name.includes(title)))
}

/**
 * The episode's own titles that prove it by themselves (`episodeTitleProof`): ani.zip titles of the key, eight folded letters or more,
 * that no other key of the record carries and that are no work's name (the target's own, a related work's).
 */
function provingEpisodeTitles (target) {
  const titles = target?.episodeTitles
  if (!titles?.own?.length) return []
  const names = [...allTargetTitles(target), ...relatedTitleList(target)].map(foldAlnum).filter((name) => name.length >= 4)
  return titles.own.filter((title) => title.length >= 8 && !(titles.other || []).some((other) => other.includes(title) || title.includes(other)) &&
    !names.some((name) => name.includes(title) || title.includes(name)))
}

// TVDB's season-0 number in a file name (`S00E10`, `S0E3`).
const SEASON_ZERO_EPISODE = /(?:^|[^A-Za-z0-9])S0*0\s*E(\d{1,3})(?!\d)/gi
// A note naming a season-0 file as a bonus beside the specials (credits, a music clip, a disc's tokuten).
const SEASON_ZERO_NOTE = new RegExp(String.raw`\b(?:${CREDIT_LATIN}|${NOTE_LATIN}|${BONUS_LATIN}|tokuten)\b|特典`, 'i')
/**
 * Whether a torrent's season 0 numbers the franchise's specials rather than the target's keys: its videos state more season-0
 * numbers than the target has episodes (`Specials/Ah! My Goddess - S00E01..E12` beside the 3-episode 2011 OVA, which is S00E10-E12).
 * There `S00E01` is the first special of the franchise, whichever work it belongs to. A bonus filed in season 0 by its note (`S00E07 -
 * Tokuten Disc Music Clip` beside the six `Special N` of `Ladies versus Butlers! Specials`) is no work of its own and counts nothing.
 * @param {any} target
 * @param {string[]} paths every path in the torrent
 */
export function specialsRunOutrunsTarget (target, paths) {
  const own = Number(target?.episodes)
  if (!(own > 0)) return false
  const numbers = new Set((paths || []).filter((path) => isDeliveryVideoPath(path)).flatMap((path) => {
    const leaf = leafName(path).replace(/_/g, ' ')
    return [...leaf.matchAll(SEASON_ZERO_EPISODE)].filter((m) => !SEASON_ZERO_NOTE.test(leaf.slice(m.index + m[0].length))).map((m) => Number(m[1]))
  }))
  return numbers.size > own
}

/**
 * The season-0 numbers a file name states (`S00E09`, `S0E07`, `(S00E02)`), a bonus filed in season 0 by its note (`S00E07 - Tokuten
 * Disc Music Clip`) stating none, and a span (`S00E01-E02`) stating both ends.
 * @param {string} path
 */
function seasonZeroNumbers (path) {
  const leaf = leafName(path).replace(/_/g, ' ')
  return [...leaf.matchAll(SEASON_ZERO_EPISODE)].filter((m) => !SEASON_ZERO_NOTE.test(leaf.slice(m.index + m[0].length))).flatMap((m) => {
    const span = /^\s*[-~&+]\s*E?(\d{1,3})(?!\d)/i.exec(leaf.slice(m.index + m[0].length))
    return span ? [Number(m[1]), Number(span[1])] : [Number(m[1])]
  })
}

/**
 * The one video of a torrent filed in the extra's place among its parent's TVDB specials (`parentSpecialSlot`), or -1. Its name states
 * season zero and the slot's number alone (`True Tears - S00E09`), no other video states that number, and the season 0 of its folder
 * numbers the parent's specials as TVDB does: it holds every number TVDB gives them (a franchise's whole season 0 may hold more), or part
 * of them closing where TVDB's close. A group numbering otherwise counts its own list: `Symphogear (2017) - S00E07..E10` are the four
 * AXZ shorts TVDB files at 8..11 after a live digest at 7, so its `S00E08` is the second short, not the first. The agreement needs a
 * second number the folder and TVDB share: a lone `S00E03` says nothing of whose list counts it (`[Gecko] KONOSUBA - S00E03 - Red Stream
 * Explosion!` is Bonus Stage's first episode, TVDB's S0E6, not the OAD at TVDB's 3). A torrent whose only video it is, named by a whole
 * own title of the extra no related work shares (`Yuru Yuri - S00E01` listed as `... Doushite☆Tomaranai☆...☆Eternal`), says which
 * itself. A name spelling another episode's title (`episodeTitles.other`) is that episode's.
 * @param {any} target
 * @param {string[]} paths every path in the torrent
 * @param {string | string[]} [packNames] the torrent's name and its listing's title
 */
export function parentSlotFileIndex (target, paths, packNames = []) {
  const slot = Number(target?.parentSpecialSlot?.slot)
  const known = new Set((target?.parentSpecialSlot?.known || []).map(Number))
  if (!(slot > 0) || !known.has(slot) || !targetIsExtra(target)) return -1
  const videos = (paths || []).flatMap((path, index) => isDeliveryVideoPath(path) ? [index] : [])
  const stating = videos.filter((index) => seasonZeroNumbers(paths[index]).includes(slot))
  if (stating.length !== 1) return -1
  const index = stating[0]
  const stated = seasonZeroNumbers(paths[index])
  if (stated.length !== 1) return -1
  const folder = (path) => path.slice(0, path.lastIndexOf('/') + 1)
  const listed = new Set(videos.filter((at) => folder(paths[at]) === folder(paths[index])).flatMap((at) => seasonZeroNumbers(paths[at])))
  const holdsAll = [...known].every((n) => listed.has(n))
  const closesWithTvdb = [...listed].every((n) => known.has(n)) && Math.max(...listed) === Math.max(...known)
  if (!holdsAll && !closesWithTvdb) return -1
  const key = foldAlnum(spacedLine(leafName(paths[index])))
  if ((target?.episodeTitles?.other || []).some((title) => title.length >= 8 && key.includes(title))) return -1
  // The path or the torrent names the parent or the extra by a whole title (`True Tears [BD]/Specials/...`): another series' season 0 is
  // another list. A title that is only a kind word (`Specials`) names neither (`[nekotan] Kobato. S00E01-E08 Specials` for Usagi Drop's).
  const parents = relatedOf(target).filter((relation) => relation?.relationType === 'PARENT')
  const names = [...parents.flatMap((relation) => relation.titles || []), ...allTargetTitles(target)].filter(namesAWork).map(foldAlnum).filter((name) => name.length >= 5)
  const parts = [...String(paths[index]).split('/'), ...[].concat(packNames)].filter(Boolean).map((part) => foldAlnum(ownSpelling(part, target)))
  if (!parts.some((part) => names.some((name) => part.includes(name)))) return -1
  if ([...listed].filter((n) => known.has(n)).length >= 2) return index
  const related = relatedTitleList(target).map(foldAlnum)
  const ownNames = literalTitles(target).filter(namesAWork).map(foldAlnum).filter((name) => name.length >= 10 && !related.some((title) => title.includes(name)))
  return videos.length === 1 && parts.some((part) => ownNames.some((name) => part.includes(name))) ? index : -1
}

/**
 * Whether a file name proves the target's episode by its own title: it decides between the key's own numberings (`Mushoku Tensei
 * S01E12 - The Woman with the Demon Eyes` is Part 2's episode 1 by its absolute number), never against them. The name spells one of
 * the episode's proving titles (`provingEpisodeTitles`) and no other key's title; it states no number but the key's own (its key, its
 * absolute or TVDB number) and no season zero, and no kind word of another work (`unownedWorkKind`: a special reusing the episode's
 * title, `S02E00 Kataomoi`, `S00E24`); the franchise is named by the file, a folder above it or the torrent (`namesFranchise`).
 * An extra's `S00Exx` is TVDB's place for it among the series' specials, no number of the extra's own: it is read past
 * (`S00E10 - Always Together`, the 2011 OVA's first in a pack of the franchise's twelve specials).
 * @param {string} line a file path or a one-file release's title
 * @param {any} target
 * @param {string} [packName] the torrent's name
 */
export function episodeTitleProof (line, target, packName = '') {
  const proving = provingEpisodeTitles(target)
  if (!proving.length) return false
  const named = leafName(line)
  const key = foldAlnum(spacedLine(named))
  if (!proving.some((title) => key.includes(title)) || (target?.episodeTitles?.other || []).some((title) => title.length >= 8 && key.includes(title))) return false
  const leaf = targetIsExtra(target) ? named.replace(/_/g, ' ').replace(SEASON_ZERO_EPISODE, ' ') : named
  const own = [target?.nextEpisode, target?.absoluteEpisode, target?.mappedEpisode, ...(target?.weeklyRelease?.numbers || [])].map(Number).filter((n) => n > 0)
  const untagged = leaf.replace(/[[(][^\])]*[\])]/g, ' ')
  // The number in the title's slot counts too when the reader skips it: a long run's four digits (`Pokémon XYZ - 0913 - ...`).
  const slot = untagged.match(/(?:^|\s[-–—]\s)(?:E|EP|#)?(\d{1,4})(?:v\d+)?\s+[-–—]\s/i)
  const stated = [...episodesFromFileName(leaf), ...(slot ? [Number(slot[1])] : [])]
  if (stated.some((n) => !own.includes(Number(n))) || /\bS0*0\s*E\d|(?:\bS\d{1,2}|\b)E0+(?!\d)|(?:^|[\s_.-])0+(?=$|[\s_.v-])/i.test(untagged)) return false
  if (!targetIsExtra(target) && unownedWorkKind(leaf, target)) return false
  return [...String(line).replace(/\\/g, '/').split('/'), packName].some((part) => part && namesFranchise(part, target))
}

/** The video files of a torrent that prove the target's episode by its own title (`episodeTitleProof`). */
export function episodeTitleProofIndexes (paths, target, packName = '') {
  if (!provingEpisodeTitles(target).length) return []
  return paths.flatMap((path, index) => isDeliveryVideoPath(path) && episodeTitleProof(path, target, packName) ? [index] : [])
}

/**
 * The files SeaDex's own listing names as the key, or []. SeaDex curates releases per AniList entry, and its lookup is pinned to the
 * target's id (`sourceAnilistId`, the row's `seadex` flag): the torrents it lists there (`sourceFiles`, by their video files, a private
 * tracker's by its list alone) hold the entry. One of them holding exactly as many episode videos as the entry has episodes (not
 * credits, menus or trailers), one number each and no number twice, is the entry's run: its file at the key's place in that numbering
 * (its one video, for a one-episode work) is the key, whatever season or count the names state (`Gintama.S08E01` for `Gintama.`, TVDB's
 * eighth season; `S00E07` for an OVA's first; `14` past its parent's run). A torrent listed for the entry that holds more (the parent's
 * pack the extra sits in) or fewer (one part of several) videos names no key: SeaDex proves the work is in it, not which file.
 * @param {any} candidate a search row
 * @param {any} target
 * @returns {Array<{ name: string, length: number }>}
 */
export function seadexKeyFiles (candidate, target) {
  const pinned = Number(candidate?.sourceAnilistId)
  if (!candidate?.seadex || !Number.isSafeInteger(pinned) || pinned <= 0 || pinned !== Number(target?.anilistId)) return []
  const episodes = Number(target?.episodes)
  const key = Number(target?.nextEpisode)
  if (!(episodes >= 1) || !(key >= 1 && key <= episodes)) return []
  const named = new Map()
  // Another key's title that is no name of the work or a related one (`Hibike! Euphonium`, the first episode's, is the franchise's).
  const workNames = [...allTargetTitles(target), ...(target?.relatedTitles || []).flatMap((related) => related?.titles || [])].map((title) => foldAlnum(spacedLine(title)))
  const otherTitles = (target?.episodeTitles?.other || []).filter((title) => title.length >= 8 && !workNames.some((work) => work.includes(title)))
  // The work's own family: an entry of as many episodes there is as much the run SeaDex listed (its parent's pack listed for it).
  const family = (target?.relatedTitles || []).filter((related) => ['PARENT', 'PREQUEL', 'SEQUEL', 'SIDE_STORY', 'SPIN_OFF'].includes(related?.relationType) &&
    Number(related?.episodes) === episodes && String(related?.format || '').toUpperCase() !== formatOf(target))
  for (const torrent of Array.isArray(candidate.sourceFiles) ? candidate.sourceFiles : []) {
    if (torrent?.source !== 'seadex' || !Array.isArray(torrent.files)) continue
    const videos = torrent.files.filter((file) => isDeliveryVideoPath(file?.name) && !isJunkExtraTitle(leafName(String(file.name))))
    if (videos.length !== episodes) continue
    const numbers = videos.map((file) => episodesFromFileName(leafName(String(file.name)), { allowContentExtras: true }))
    if (episodes > 1 && (!numbers.every((n) => n.length === 1) || new Set(numbers.map((n) => n[0])).size !== episodes)) continue
    const file = episodes === 1 ? videos[0] : videos.map((video, i) => [numbers[i][0], video]).sort((a, b) => a[0] - b[0])[key - 1][1]
    const name = leafName(String(file.name))
    // Numbers that are not the entry's order (a story's own, `Episode 02 - Mutsukabe Hill` before `Episode 05 - Millionaire
    // Village`) put another key there: a file spelling another key's title is not the key.
    const folded = foldAlnum(spacedLine(name))
    if (otherTitles.some((title) => folded.includes(title))) continue
    // A file naming such a family entry's kind and not the target's is that entry's (`Kanokon - OVA 1`, the parent OVA's torrent
    // listed for its Specials).
    const kind = (format) => (format === 'MOVIE' ? /\b(?:movie|film|gekijouban)\b/i : OWN_FORMAT_WORD[format])?.test(spacedLine(name))
    if (!kind(formatOf(target)) && family.some((related) => kind(String(related.format).toUpperCase()))) continue
    named.set(`${name}|${Number(file.length) || 0}`, { name, length: Number(file.length) || 0 })
  }
  return [...named.values()]
}

/**
 * The index of the one video in `files` that is a file SeaDex's listing names as the key (`seadexKeyFiles`): the same file name, and
 * the same size where both are known. -1 when none, or when two are.
 * @param {any} candidate
 * @param {any} target
 * @param {Array<{ path?: string, name?: string, length?: number }>} files
 */
export function seadexProvenFileIndex (candidate, target, files) {
  const keys = seadexKeyFiles(candidate, target)
  if (!keys.length) return -1
  const hits = (files || []).flatMap((file, index) => {
    const path = String(file?.path || file?.name || '')
    const length = Number(file?.length) || 0
    return isDeliveryVideoPath(path) && keys.some((key) => key.name === leafName(path) && (!(key.length > 0) || !(length > 0) || key.length === length)) ? [index] : []
  })
  return hits.length === 1 ? hits[0] : -1
}

/** Whether SeaDex's listing names the key as a file of this very row's torrent (its own listed files, bound by its hash). */
export function seadexProvenRow (candidate, target) {
  const hash = normalizedInfoHash(candidate?.infoHash)
  const own = hash && (Array.isArray(candidate?.sourceFiles) ? candidate.sourceFiles : []).find((torrent) => torrent?.source === 'seadex' && torrent.infoHash === hash)
  return !!own && seadexProvenFileIndex(candidate, target, own.files) >= 0
}

/**
 * The line names the key's own episode title after its number (`episodeTitles.own`, eight letters or more, at least three
 * quarters of the words there), and no other key's: with a number of the key's own (its key, absolute or TVDB number) it
 * says which episode the file is.
 */
function namesOwnEpisodeTitle (line, target) {
  const titles = target?.episodeTitles
  const text = spacedLine(line)
  const marker = titles?.own?.length && EPISODE_MARKER.exec(text)
  if (!marker) return false
  const names = allTargetTitles(target).map(foldAlnum).filter((name) => name.length >= 4)
  // The words after the number up to the first tag (`[1080p]`, `(CR 720p)`, `.1080p.WEB-DL`).
  const tail = text.slice(marker.index + marker[0].length).replace(/^\d*(?:v\d+)?[\s.]*(?:[-–—~:]\s*)?/, '')
    .replace(EPISODE_TAIL_TAGS, '')
  const key = names.reduce((rest, name) => rest.split(name).join(''), foldAlnum(tail))
  // The title is most of those words: a longer episode title holding it (`The Other Demon in the Misfit Class`) is another.
  return titles.own.some((title) => title.length >= 8 && key.includes(title) && title.length * 4 >= key.length * 3 && !names.some((name) => name.includes(title))) &&
    !(titles.other || []).some((title) => key.includes(title))
}

/**
 * A bare number on an entry whose keys divide what a group may number as one (`episodeTitles.split`):
 * `Part 1:` / `Part 2:` halves of one episode, where a group's `- 04` is the fourth whole episode
 * (keys 7-8); or several ` / ` stories per key of a long run, where a group may number the stories
 * (`Episode 105` for key 53). A release within a year of the broadcast numbers the broadcast; a later
 * one, or one of unknown date, may number either way. Season syntax (`S01E04`) numbers the keys.
 */
const SPLIT_LATE_MS = 365 * AIRDATE_MARGIN_MS
const EXTRA_ERA_MS = 300 * AIRDATE_MARGIN_MS
/** No work answers to the key but the series the target is filed under (its parent or prequel). */
const ownedOnlyByParent = (target, key) => competingOwners(target, key).every((id) => relatedOf(target)
  .some((relation) => ['PARENT', 'PREQUEL'].includes(relation?.relationType) && Number(relation.id) === Number(id)))
/**
 * Published in the extra's own era: within ten months of the episode's premiere (an OVA series' third volume a year after its
 * first). A later extra of the name is years away from it.
 */
function inOwnEra (target, published) {
  const start = Math.max(instantMs(target?.episodeAirDate) ?? -Infinity, instantMs(target?.startAirDate) ??
    (Number(target?.year) > 0 ? Date.UTC(Number(target.year), 0, 1) : -Infinity))
  return published != null && Number.isFinite(start) && published <= start + EXTRA_ERA_MS
}
function splitNumbering (line, episode, target, published) {
  const split = target?.episodeTitles?.split
  if (!split || /(?:^|[^A-Za-z0-9])S\d{1,2}E\d/i.test(String(line || ''))) return false
  if (split === 'parts') return episode >= 2
  // The last key has no following one: its own broadcast dates it.
  const aired = instantMs(target?.followingAirDate) ?? instantMs(target?.episodeAirDate) ?? instantMs(target?.airedAt)
  return published == null || aired == null || published > aired + SPLIT_LATE_MS
}

/**
 * `Show - 11 END` for a series AniList counts twelve episodes of: the group's numbering ends
 * where AniList's does not, so its numbers are not AniList's (an `Episode 0` it counts, an
 * episode it splits). A series only; a number at or past the entry's own count is its end.
 */
function finalMarkerBeforeOwnCount (line, episode, target) {
  const own = Number(target?.episodes)
  if (!Number.isFinite(episode) || !(own > episode) || targetIsExtra(target) ||
      formatOf(target) === 'MOVIE') return false
  return finalMarker(line, episode)
}
/**
 * The line with the episode title it states after its number cut off (`Show - 06 - Song, Part 2 [1080p]` reads `Show - 06
 * [1080p]`): the words after `NN -` up to the first square tag, when words other than a part mark lead them (`- 06 (Part 2)` and
 * `- 06 - Part 2` keep theirs).
 */
function withoutEpisodeTitle (line, episode) {
  if (!(Number(episode) >= 0)) return line
  const m = new RegExp(String.raw`(\s[-–—]\s*0*${Number(episode)}(?:v\d+)?)(\s+[-–—:]\s+[^[\]]+?)(?=\s*\[|\.[A-Za-z0-9]{2,4}$|$)`, 'u').exec(line)
  if (!m || !/\p{L}{3}/u.test(m[2].replace(/\b(?:part|cour)\s*(?:\d+|[ivx]+)\b|\([^)]*\)/gi, ' '))) return line
  return line.slice(0, m.index) + m[1] + line.slice(m.index + m[0].length)
}
const finalMarker = (line, episode) =>
  new RegExp(`(?:^|[^0-9])0*${episode}(?:v\\d+)?\\s*(?:[-–—]\\s*)?\\b(?:END|FINAL|FIN)\\b`, 'i').test(spacedLine(line))

/**
 * Verify one accepted candidate without relying on the production resolver.
 *
 * @param {{ title?: string, isPack?: boolean, seadex?: boolean, host?: string, infoHash?: string, guid?: string }} candidate
 * @param {import('./types.js').GrabTarget & { rawSearchTitles?: string[], episodes?: number, partHint?: number }} target
 */
/**
 * A one-episode work's file named with its place in the package before its full title (`02. Show: Film.mkv` in `Movies/`, as
 * a package orders its folders: `1. Show/`) is named by that title: the place counts the package's files, not the work's.
 * Places label different titles only: a file whose name after its place another video of its folder shares (`01. Show.mkv`,
 * `02. Show.mkv`) is numbered by it (`placesNumberEpisodes`).
 */
function listPositionDropped (line, target, opts = {}) {
  if (opts.placeRun || !(formatOf(target) === 'MOVIE' || Number(target?.episodes) === 1)) return line
  const cut = line.lastIndexOf('/') + 1
  const place = /^(\d{1,2})[.)]\s+(?=\S)/.exec(line.slice(cut))
  if (!place) return line
  const rest = line.slice(0, cut) + line.slice(cut + place[0].length)
  return titleEvidence(rest.slice(cut), target)?.kind === 'literal_alias' ? rest : line
}
const LIST_PLACE = /^\d{1,2}[.)]\s+(?=\S)/
/** The file's name after its leading place is another video's of its folder too: the places number one title's episodes. */
function placesNumberEpisodes (paths, path) {
  const cut = path.lastIndexOf('/') + 1
  const own = path.slice(cut)
  if (!LIST_PLACE.test(own)) return false
  const rest = own.replace(LIST_PLACE, '').toLowerCase()
  return paths.some((other) => other !== path && isVideoFilePath(other) && other.lastIndexOf('/') + 1 === cut && other.startsWith(path.slice(0, cut)) &&
    LIST_PLACE.test(other.slice(cut)) && other.slice(cut).replace(LIST_PLACE, '').toLowerCase() === rest)
}

/**
 * The year of a bracket an own title is spelled across, its words after the year (`Fruits Basket (2019) - The Final Season - 04` of
 * `Fruits Basket The Final Season`): it dates the name's head, not the work. Null for none.
 */
function yearAcrossOwnName (line, target) {
  const m = /^(.*?\p{L}.*?)\s*[([]((?:19|20)\d{2})[)\]]\s*[-–—:~]?\s*(\p{L}[^[(]*?)\s*(?:[-–—]\s*\d|[[(]|$)/u.exec(leafName(line).replace(/^(?:\s*\[[^\]]*\])+\s*/, ''))
  return m && allTargetTitles(target).some((own) => foldAlnum(own) === foldAlnum(m[1] + m[3])) ? Number(m[2]) : null
}

// The words a release adds to a name that name no work: its packaging, language and copy (`Show | Show Batch`, `Show | Show Dub`).
const ALTERNATIVE_NOISE = /^(?:batch|complete|collection|trilogy|duology|anthology|box|boxset|set|pack|uncut|uncensored|remaster(?:ed)?|dub(?:bed)?|subs?|subbed|eng(?:lish)?|multi|dual|audio|raw|repack|proper|fixed|v\d)$/

/**
 * A release listing names side by side (`[Dyna] Higurashi When They Cry S01 (BD 1080p) | Higurashi Gou`, the 2020 series) names its
 * work in each: a name reading as none of the target's, an own title's opening words (`Higurashi`) and one word more no own title
 * holds (`Gou`), names another installment of a franchise the target shares (a related work's title opens on that head, or another
 * work answers to one of the target's names), whatever the other name reads as. A head alone (`| Higurashi`), a season or count after
 * it, and a kind, plain or packaging word (`| Show Batch`, `Show the Movie Trilogy`) name nothing else; a bar inside brackets
 * (`[x265 HEVC | Opus]`) lists no name, and a release joining works (`Horimiya + Horimiya: The Missing Pieces`) holds each it names.
 */
/**
 * A file named by one of the target's own titles whole and words after it no title of the target's holds (`Rurouni Kenshin - Kyoto
 * Douran - 01` for the 1996 `Rurouni Kenshin`, `Cardfight!! Vanguard - Divinez - 01` for the 2011 series): the name runs on into
 * another installment's subtitle, so it is no spelling of the target's own. Tags, format and packaging words, particles and counts
 * after the name are no subtitle.
 */
function ownTitleRunsOn (path, target) {
  const tokens = subtitleWords(releaseIdentityHeadline(leafName(path))).filter((word) => !SUBTITLE_TECH_WORD.test(word))
  const owns = allTargetTitles(target).map(subtitleWords).filter((words) => words.length)
  const ownWords = new Set(owns.flat())
  return owns.some((own) => own.every((word, at) => tokens[at] === word) && tokens.slice(own.length).some((word) =>
    /^\p{L}{3,}$/u.test(word) && !ownWords.has(word) && !SUBTITLE_PLAIN_WORDS.has(word) && !ALTERNATIVE_NOISE.test(word) && !formatKinds(word).size))
}

/**
 * The related series answering to one of the target's own names (`workOwnershipKeys`) that AnimeTosho's filing cannot set aside: the
 * catalog files a torrent under the AniDB entry its name matches, so it files a name two works share under one of them either way.
 * Such a series stays in play when the release reads as its own:
 * - a run past the target's own count that the series' count holds (`DD Hokuto no Ken (01-13)`: the 2013 series' 13, not the 2011
 *   shorts' 12);
 * - or a release out while the series ran, a series that premiered after the target's episode aired (`[HorribleSubs] Ongaku Shoujo -
 *   01` of July 2018: the 2018 series' premiere week, three years after the 2015 short), unless the release states the target's
 *   own season or a span holding it (`Battle Through The Heavens - Season 3` for the third season, out while the fifth aired).
 * The series are the related serial works answering to an own name and the alias owners (works answering to one) that are serial.
 * A release dated or counted none of these ways is left to the filing.
 */
function catalogContestedNamesakes (target, candidate) {
  const ownKeys = new Set(workOwnershipKeys(allTargetTitles(target)).keys())
  const own = Number(target?.episodes)
  const title = String(candidate?.title || '')
  const span = releaseEpisodeSpan(title, allTargetTitles(target))
  const published = releasePublishedAt(candidate)
  const ownAired = instantMs(target?.episodeAirDate) ?? instantMs(target?.startAirDate)
  // A series stating no season of its own is the first when no serial prequel comes before it (`Wu Geng Ji` in `S01 + S02`); a film
  // or other one-off work has none (the WAVE!! film is no `S01E01`).
  const firstSeries = serialFormat(target) && !relatedOf(target).some((relation) => relation?.relationType === 'PREQUEL' && serialFormat(relation))
  const ownSeason = benchmarkSeasonHint(target) || (firstSeries && 1) || null
  const seasons = releaseSeasonSpan(title)
  const statesOwnSeason = ownSeason >= 1 && (seasonTokenFromReleaseTitle(title) === ownSeason || (seasons && seasons.lo <= ownSeason && ownSeason <= seasons.hi))
  const namesakes = [
    ...relatedOf(target).filter((relation) => serialFormat(relation) &&
      [...workOwnershipKeys(relation.titles || []).keys()].some((key) => ownKeys.has(key))),
    ...(Array.isArray(target?.aliasOwners) ? target.aliasOwners : []).filter((owner) => serialFormat(owner) &&
      Number(owner?.id) !== Number(target?.anilistId))
  ]
  return [...new Set(namesakes.filter((work) => {
    const count = Number(work.episodes)
    if (span && own > 0 && span.hi > own && count >= span.hi) return true
    const window = premiereWindow(work)
    if (statesOwnSeason || published == null || ownAired == null || !window || !(ownAired < window[0])) return false
    const end = runEnd(work)
    let last = null
    if (end.unended) last = Infinity
    else if (Number(end.ended) > 19000100) last = premiereWindow({ premiered: end.ended })[1]
    else if (count > 0) last = window[1] + count * 7 * DAY_MS
    return last != null && published >= window[0] - AIRDATE_MARGIN_MS && published <= last + 31 * DAY_MS
  }).map((work) => Number(work.id)))]
}

function alternativeNamesOtherWork (title, target, published) {
  const line = String(title || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\[[^\]]*\]|【[^】]*】|\([^)]*\)|\{[^}]*\}/g, ' ')
  const names = line.split(/\s+\|\s+/)
  if (names.length < 2 || /\s\+\s/.test(line)) return false
  const heads = allTargetTitles(target).map(subtitleWords).filter((words) => words.length)
  const ownWords = new Set(heads.flat())
  const related = relatedTitleList(target).map(subtitleWords)
  const shared = (word) => related.some((words) => words[0] === word) ||
    (Array.isArray(target?.aliasOwners) && target.aliasOwners.some((owner) => Number(owner?.id) !== Number(target?.anilistId)))
  return names.some((name) => {
    const tokens = subtitleWords(name)
    const cut = tokens.findIndex((word) => SUBTITLE_TECH_WORD.test(word) || /^(?:s\d{1,2}(?:e\d+)?|season|part|cour|\d+)$/.test(word))
    const words = cut >= 0 ? tokens.slice(0, cut) : tokens
    const last = words.at(-1), head = words.slice(0, -1)
    if (!head.length || !/^\p{L}{3,}$/u.test(last) || ownWords.has(last) || SUBTITLE_PLAIN_WORDS.has(last) || ALTERNATIVE_NOISE.test(last) || formatKinds(last).size) return false
    if (SUBTITLE_PLAIN_WORDS.has(head[0]) || !heads.some((own) => head.every((word, at) => own[at] === word))) return false
    return shared(head[0]) && !titleEvidence(name, target, published)
  })
}

/**
 * A release listing names side by side whose first names the target only by a head other works answer to (`[JOHNTiTOR] Elfen Lied
 * S00E01 v3 (BD 1080p) | Elfen Lied OVA | Elfen Lied: Just How Did the Young Girl Arrive at Those Feelings?`, the OVA beside its
 * parent series `Elfen Lied`): a listed name that is one of the target's own titles whole, opens on the words of the head the first
 * name states and goes on past them, and verifies the target read alone, says which work the head means. It settles only the
 * head's which-work doubts (`SUBTITLE_SETTLES`); a conflict or any other doubt of the first name leaves the read as it is. Null for none.
 */
function listedOwnTitle (title, target, read, verify) {
  if (read.verdict !== 'ambiguous' || read.conflicts.length || !read.uncertainties.length ||
    !read.uncertainties.every((doubt) => SUBTITLE_SETTLES.has(doubt))) return null
  const [first, ...listed] = String(title || '').split(/\s+\|\s+/)
  if (!listed.length || /\s\+\s/.test(String(title))) return null
  const head = subtitleWords(releaseTitlePrefix(first))
  if (!head.length) return null
  const own = new Set(literalTitles(target).map(foldAlnum).filter(Boolean))
  return listed.map((name) => name.replace(/\[[^\]]*\]|【[^】]*】|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()).find((name) => {
    const words = subtitleWords(name)
    return own.has(foldAlnum(name)) && words.length > head.length && head.every((word, at) => words[at] === word) &&
      verify(name).verdict === 'verified'
  }) || null
}

export function verifyBenchmarkCandidate (candidate, target, opts = {}) {
  // A release whose names side by side name another work besides the target is that work's (`alternativeNamesOtherWork`); one listing
  // an own title whole past the head its first name states is the target's (`listedOwnTitle`).
  if (!opts.alternativesRead && /\s\|\s/.test(String(candidate?.title || ''))) {
    const read = verifyBenchmarkCandidate(candidate, target, { ...opts, alternativesRead: true })
    if (alternativeNamesOtherWork(candidate.title, target, releasePublishedAt(candidate, opts))) {
      return { ...read, verdict: 'contradicted', conflicts: [...read.conflicts, 'alternative_names_other_work'] }
    }
    const listed = listedOwnTitle(candidate.title, target, read, (name) =>
      verifyBenchmarkCandidate({ ...candidate, title: name }, target, { ...opts, alternativesRead: true }))
    return listed ? { ...read, verdict: 'verified', uncertainties: [], evidence: [...read.evidence, 'listed_own_title'], listedOwnTitle: listed } : read
  }
  // A one-episode extra named by an own title the line spells across TVDB's season-0 place of it (`Toradora! S00E05 - OVA - Bentou
  // Battle` for `Toradora!: Bento Battle`): the number is its place among its series' specials, no key, and the title says which work
  // it is. The line is read without it, where that reading names the target by a literal own title with no conflict or doubt (a pack's
  // name leaves its episodes to the files) and the words before the number (`Toradora!`, the parent's name) do not so name it alone. Not
  // where ani.zip's TVDB number of the extra is another.
  if (!opts.seasonZeroRead && targetIsExtra(target) && Number(target?.episodes) === 1) {
    const line = String(candidate?.title || '')
    const zero = /^(.*?[\p{L}\p{N}!?][^\p{L}\p{N}]*?)\bS0*0[\s._]*E(\d{1,3})(?!\d)(.*\p{L}.*)$/iu.exec(line)
    const mapped = Number(target?.mappedEpisode)
    const once = { ...opts, seasonZeroRead: true }
    const names = (read) => read.evidence?.includes('literal_alias') && !read.conflicts.length && !read.uncertainties.length &&
      (read.verdict === 'verified' || (!!candidate?.isPack && read.verdict === 'ambiguous'))
    if (zero && Number(zero[2]) !== 1 && !(mapped > 0 && mapped !== Number(zero[2])) && !/[\\/]/.test(zero[1]) &&
        !names(verifyBenchmarkCandidate({ ...candidate, title: zero[1] }, target, once))) {
      const read = verifyBenchmarkCandidate({ ...candidate, title: `${zero[1].trimEnd()} ${zero[3].trimStart()}` }, target, once)
      if (names(read)) return { ...read, seasonZeroPlace: Number(zero[2]) }
    }
  }
  // A line respelled (`ownSpelling`) is read as written first: the own title stands in only for a reading that does not verify.
  if (!opts.spellingRead) {
    const typed = sourceReleaseTypography(candidate?.title, target, false)
    if (ownSpelling(typed, target) !== typed) {
      const written = verifyBenchmarkCandidate(candidate, target, { ...opts, spellingRead: 'written' })
      if (written.verdict === 'verified') return written
      opts = { ...opts, spellingRead: 'respelled' }
    }
  }
  // A line no own name opens whose bracket holds one the subtitle after it closes into another own name (`Blue Exorcist (Ao no
  // Exorcist) - Shimane Illuminati Hen - 01`) is read as that name, when the head it drops leaves no word beside an own title or a
  // prequel's or parent's it spells that no own title spells opening alike (`Saikyou wo Mezashimasu` for `... Mezasu`; not `Show Zoku`,
  // `Shin Show`, `Show Season Two`, `Show IV`), a head spelling none (another romanization, a translation: `Attack on Titans`) states
  // no installment (`Show 2nd Season`, `Show 2`), it closes in no marks (`Show!!`), is no related work's title or a prequel's or
  // parent's too (`Symphogear G (Symphogear)`: a sequel's alone) and names no sibling; the line as written keeps its conflicts and
  // doubts. A tag joined to the group's bracket (`[Grp]-JT`) is no word.
  const renamed = !opts.renamed && /^((?:\s*\[[^\]]*\])*)([^([/\\]+)\(([^()]+)\)(\s*[-–—~:].*)$/.exec(String(candidate?.title))
  if (renamed) {
    const own = renamed[1] + renamed[3] + renamed[4], once = { ...opts, renamed: true }, stated = canonicalTitle(renamed[2])
    const spelled = (title) => ` ${latinWords(title).join(' ')} `, head = spelled(renamed[2].replace(/^-\S+/, ''))
    const franchise = (relation) => ['PREQUEL', 'PARENT'].includes(relation?.relationType), opening = (word) => word.slice(0, 5)
    const holders = relatedOf(target).filter((relation) => titleAny(relation, (title) => foldAlnum(title) === foldAlnum(renamed[2])))
    const ownWords = new Set(literalTitles(target).flatMap(latinWords).map(opening))
    const cuts = [...allTargetTitles(target), ...relatedOf(target).filter(franchise).flatMap(titlesOf)].map(spelled).filter((cut) => cut.trim() && head.includes(cut))
    if (ownTranslation(renamed[3], target) && !titleEvidence(candidate.title, target) && !stated.marks && (cuts.length
      ? !cuts.some((cut) => latinWords(head.replace(cut, ' ')).some((word) => !ownWords.has(opening(word))))
      : stated.season == null && stated.part == null && seasonTokenFromReleaseTitle(renamed[2]) == null && !/(?:\d|\b[IVX]+)\s*$/.test(renamed[2])) &&
        (!holders.length || holders.some(franchise)) &&
        !siblingEvidence(candidate.title, target, releasePublishedAt(candidate, opts)) && titleEvidence(own, target)?.kind === 'literal_alias') {
      const line = verifyBenchmarkCandidate(candidate, target, once), read = verifyBenchmarkCandidate({ ...candidate, title: own }, target, once)
      const conflicts = read.conflicts.concat(line.conflicts), uncertainties = read.uncertainties.concat(line.uncertainties)
      return { ...read, conflicts, uncertainties, verdict: conflicts.length ? 'contradicted' : uncertainties.length ? 'ambiguous' : read.verdict }
    }
  }
  const rawTitle = ownParenthesesOpened(sourceReleaseTypography(candidate?.title, target, opts.spellingRead !== 'written'), target)
  const title = listPositionDropped(sourceBoundTargets.has(target) ? rawTitle.replace(/_/g, ' ') : rawTitle, target, opts)
  const spaced = title.replace(/_/g, ' ')
  const format = formatOf(target)
  // The target's facts every reading below weighs: its key and TVDB's and ani.zip's numbers of it, its own titles and relations.
  const published = releasePublishedAt(candidate, opts), isExtra = targetIsExtra(target), ownTitles = allTargetTitles(target)
  const wanted = Number(target?.nextEpisode), mappedNo = Number(target?.mappedEpisode), absNo = Number(target?.absoluteEpisode)
  const tvdbSeason = Number(target?.mappedSeason), relations = relatedOf(target)
  const conflicts = []
  const uncertainties = []
  const fileClaim = numberedFileClaim(title, target) || seasonNumberedFileClaim(title) || seasonEpisodeNamedFileClaim(title) || prefixNumberedFileClaim(title) || kindNumberedFileClaim(title, target) || bareNumberClaim(title, target)
  const contextYears = Array.isArray(opts.contextTitleYears) ? opts.contextTitleYears : []
  const yearAcross = yearAcrossOwnName(title, target)
  let evidence = titleEvidence(title, target, published) || (fileClaim ? titleEvidence(fileClaim.title, target, published) : null) ||
    (yearAcross ? titleEvidence(title.replace(/\s*[([](?:19|20)\d{2}[)\]]/, ''), target, published) : null)
  const sibling = siblingEvidence(title, target, published)
  const allowed = new Set(allowedSearchEpisodes(target).filter((n) => Number.isFinite(n) && n >= 0))
  const fileEpisodes = statedFileEpisodes(title)
  const statedSpan = fileEpisodes ? null : releaseEpisodeSpan(title, ownTitles)
  // A torrent's only video holds a run of three or more episodes closed by a title (`Show - 05 - 12 | Sub`, `Ep 05 - 12 (Days Later)`)
  // only if its bytes can, each at least the smallest band's ceiling for the target's runtime: else it is the first number's episode,
  // its title opening on a number. A run closed by tags alone is a joined run (`Show - 01 - 05 [720p].mp4`).
  const titled = statedSpan && new RegExp(String.raw`\s[-–—~]\s+0*${statedSpan.hi}(?:v\d+)?(?!\d)(.*)$`).exec(leafName(title))?.[1]
    .replace(/\[[^\]]*\]|\.(?:mkv|mp4|avi)$|\b\d{3,4}(?:x\d{3,4}|p)\b/gi, ' ')
  const span = statedSpan && !(opts.soleVideoBytes > 0 && statedSpan.hi - statedSpan.lo >= 2 && /\p{L}{2}/u.test(titled || '') &&
    opts.soleVideoBytes < (statedSpan.hi - statedSpan.lo + 1) * sizeBandCeilingBytes('tiny', episodeMinutesForSize(target))) ? statedSpan : null
  const pack = !!candidate?.isPack || !!span || !!releaseSeasonSpan(title) || /\b(?:batch|season\s+pack|complete(?:\s+(?:series|collection))?|all\s+episodes?)\b/i.test(title) || /\+\s*(?:OVAs?|OADs?|specials?)\b/i.test(title)
  const episode = statedEpisode(title, target)
  const targetStandalone = isStandaloneTarget(target)
  const wantedSeason = benchmarkSeasonHint(target)
  const fileSeason = fileEpisodes && /(?:^|[^A-Za-z0-9])S(\d{1,2})E\d{1,3}(?:E\d{1,3}|-E?\d{1,3})+(?=$|[^A-Za-z0-9])/i.exec(leafName(title))?.[1]
  // `Show 1 - 01`: a count of one closing a name no own title ends in, right before the episode, is the first
  // installment, not a run `1 - 01`.
  const firstCount = /[\p{L}!?.)\]]\s+0*1\s+[-–—]\s+0*\d/u.test(leafName(spaced)) &&
    !ownTitles.some((alias) => /(?:^|\D)1$/.test(alias.trim())) ? 1 : null
  // The season words of an own name the line spells (`(Show Seasons 1 & 2) Season 2 - 03`) are the name's, not the line's; so are
  // those of an own name it spells in another romanization, whatever runs on past it (`Shou Season 3 S04` for `Show Season 3`).
  const ownLine = respelledOwnTitle(spaced, target, true)
  const ownMasked = maskLiteralTargetTitles(ownLine, target)
  let statedSeason = seasonTokenFromReleaseTitle(spaced) ?? (fileSeason ? Number(fileSeason) : null) ?? statedSeasonFromXNotation(title) ?? firstCount ??
    seasonTokenFromReleaseTitle(ownMasked)
  // Season words only inside an own name the line spells whole are the name's: the line states no season of its own.
  if (Number.isFinite(statedSeason) && statedSeason !== targetInstallment(target) && seasonWordsOnlyInOwnName(ownLine, ownMasked)) statedSeason = null
  // Season 1 of a name another installment holds, numbered on through its installments to the key (`BLEACH Thousand-Year
  // Blood War S01E37` for the third part's key 11): a streamer filing the parts as one series names the target so.
  const countedName = !evidence && statedSeason === 1 && nameSeasonOneCountsOn(target, title, episode)
  if (countedName) evidence = { kind: 'counted_name' }
  // An extra numbered on past its one serial parent's run (`Show - 13 (OVA)` after a 12-episode `Show`): the count names it.
  const parentCount = !Number.isFinite(statedSeason) && !fileEpisodes && parentCountedExtra(target, title, episode, published)
  if (parentCount && (!evidence || evidence.kind === 'literal_alias')) evidence = { kind: 'counted_name', alias: evidence?.alias ?? parentCount.titles?.[0] ?? null }
  const seasonSpan = releaseSeasonSpan(title)
  // A part closing the episode's title after the number (`Dororo - 06 - The Story of the Moriko Song, Part 2`) is the story's, no
  // installment the release states.
  let releasePart = partSplitNumber(withoutEpisodeTitle(title, episode))
  const wantedPart = targetPart(target, !Number.isFinite(releasePart) && evidence?.sourceBoundInstallment === true)
  if (wantedPart > 1 && statedSeason === wantedPart && !Number.isFinite(releasePart) &&
      !catalogAliases(target).some((alias) => stripSeasonWords(alias.title).season != null)) {
    // A part-numbered entry with no season of its own: `2nd Season` is how releases spell its `Part 2`.
    releasePart = statedSeason
    statedSeason = null
  }
  // TVDB's season 0 holds specials, never a regular key, in every spelling (`S00E03`, `S00EP03`, `Season 0(0) Episode 3`, `0x03`,
  // `0th Season`; not a `[0x539]` tag nor `AC3 2.0x2`).
  const seasonZero = /\bS0*0(?:EP?\d{1,3}|\b)|\bseason\s*0+(?!\d)|(?<![[\w.])0+x\d{1,3}(?![\w\]])|\b0th\s+season\b/i.test(spaced)
  const hasPositiveSeasonEpisode = /\bS(?:0?[1-9]|[1-9]\d)\s*(?:E|[-–—:]\s*(?:E(?:P(?:ISODE)?)?\.?\s*)?)\d{1,3}\b/i.test(spaced)
  const workKind = unownedWorkKind(title.split(/[\\/]/).at(-1), target)
  const identityHeadline = releaseIdentityHeadline(title.split('|')[0])
  const ordinaryTv = ['TV', 'TV_SHORT'].includes(format)
  // A run of the series' episodes the film is added to (`Show 01-50 & Movie`, `Show 01-49 + Movie`) is a bundle holding the series;
  // not a run a kind word heads (`Show Gekijouban 01-03 + Movie` counts films, `BLOOD+` being a title's own sign).
  const added = span && wanted >= span.lo && wanted <= span.hi &&
    /\d\s*[+&]\s*(?:the\s+)?(?:movies?|films?)\b/i.exec(spaced)
  const filmAdded = !!added && maskLiteralTargetTitles(spaced.slice(0, added.index), target).search(WORK_KIND) < 0
  if (ordinaryTv && /\b(?:movies?|films?|gekijou?ban)\b/i.test(identityHeadline) &&
      !ownTitles.some((alias) => /\b(?:movies?|films?|gekijou?ban)\b/i.test(alias)) &&
      !seasonSpan && !filmAdded && !/\b(?:complete\s+series|TV\s*\+|episodes?\s*\d)/i.test(title)) {
    conflicts.push('movie_for_tv_target')
  }
  // A film count the line states, bracketed too (`Show: Subtitle (Movie 2)`), that the film does not answer to (`ownMovieCounts`)
  // counts another film of the name (`filmTypography` reads the unbracketed ones so).
  if (format === 'MOVIE' && filmCounts(leafName(title)).some((n) => !ownMovieCounts(target).includes(n))) uncertainties.push('unproven_stated_numbering')
  const tvWord = ['MOVIE', 'OVA', 'SPECIAL'].includes(format) && !ownTitles.some((alias) => /\bTV\b/i.test(alias)) &&
    /\(\s*TV\s*\)|\bTV\s+series\b/i.exec(title)
  // A `(TV)` qualifier names the series, never its film or extra; `TV Series` as one item of a package's list (`Complete Movie, OVA,
  // TV Series`) says what else it holds, left to the files.
  if (tvWord && listedItem(title, tvWord.index, tvWord[0].length)) uncertainties.push('unproven_work_kind')
  else if (tvWord) conflicts.push('tv_for_non_tv_target')
  // An extra's or a film's line stating two kinds of work in a row beyond its own names (`Show OVA Special`, `Show Movie Special
  // Edition`): which of the two works it holds is not said. (`TV` before a kind word says whose extra it is: `Show - TV OAD`.)
  if (['MOVIE', 'OVA', 'ONA', 'SPECIAL'].includes(format) &&
    /\b(?:ova|oad|ona|movie|film|specials?)[\s-]+(?:ova|oad|ona|movie|film|specials?)\b/i.test(leafName(ownMasked).replace(/[()]/g, ' ')) &&
    ![...ownTitles, ...(target?.nativeTitles || [])].some((alias) => /\b(?:ova|oad|ona|movie|film|specials?)[\s-]+(?:ova|oad|ona|movie|film|specials?)\b/i.test(alias))) {
    uncertainties.push('unproven_work_kind')
  }
  const wantedYear = Number(target?.year)
  const releaseYears = explicitTitleYears(title)
  const candidateIsSeadex = !!candidate?.seadex
  const sourceAnilistId = Number(candidate?.sourceAnilistId)
  const targetAnilistId = Number(target?.anilistId)
  const sourceIdPinned = candidateIsSeadex &&
    Number.isSafeInteger(sourceAnilistId) && sourceAnilistId > 0 &&
    Number.isSafeInteger(targetAnilistId) && targetAnilistId > 0 &&
    sourceAnilistId === targetAnilistId

  // SeaDex deliberately relaxes several title/episode gates because its request is keyed by AniList ID. That exception is safe only
  // when the candidate retains the exact ID used for this target-specific lookup; a bare `seadex: true` flag is not provenance.
  if (candidateIsSeadex && !sourceIdPinned) uncertainties.push('unproven_source_id_binding')

  // The target's season-continuous number past the sibling's own count is no episode of the sibling
  // (`Show (TV) - 14` for the second season after a 13-episode first named by the first's name).
  const siblingRelation = sibling && relations.find((relation) => Number(relation.id) === Number(sibling.id))
  const siblingCount = Number(siblingRelation?.episodes)
  // A one-episode work (a film, a special) holds no episode 2 the line labels apart from its name (not `Show 2 [BD]` beside the
  // film `Show 2`), nor is it the series of the series' own year.
  const singleSibling = siblingCount === 1 && !isExtra && format !== 'MOVIE' &&
    ((episode >= 2 && statedEpisode(title, target, false) != null) || explicitTitleYears(title).includes(Number(target?.year)))
  if (siblingCount > 0 && episode > siblingCount && episode === absNo && episode !== wanted) {
    uncertainties.push('unproven_season_continuous_number')
  } else if (singleSibling) {
    if (!(episode >= 2)) uncertainties.push('unproven_sibling_title')
  } else if (sibling) conflicts.push(`wrong_sibling${sibling.id ? `:${sibling.id}` : ''}`)
  // `Show OVA 3 Ep03`: the count names the extras series. A related extras series answering to that installment holds it; a target
  // naming another installment, or with an extras sequel the count can name, does not own it.
  const extraSeries = extraSeriesEpisode(spaced)
  if (extraSeries && !namedInstallments(ownTitles, true).has(extraSeries.installment)) {
    const extrasRelations = relations.filter((relation) => ['SEQUEL', 'PREQUEL'].includes(relation?.relationType) &&
      ['OVA', 'ONA', 'SPECIAL'].includes(formatOf(relation)))
    const holder = extrasRelations.find((relation) => namedInstallments(relation.titles).has(extraSeries.installment))
    if (holder) conflicts.push(`wrong_sibling:${Number(holder.id) || ''}`)
    else if (namedInstallments(ownTitles).size || extrasRelations.some((relation) => relation.relationType === 'SEQUEL')) {
      uncertainties.push('unproven_numeral_name')
    }
  }
  // The rows of the search listing the line's own group posted (`groupListing`), and the line they were read for.
  const listing = opts.groupListing ?? candidate?.groupListing
  // Read as the group wrote it: its listing rows spell the name so (`ownSpelling` aside).
  const groupLine = opts.groupLine || sourceReleaseTypography(candidate?.title, target, false)
  const calendarConflict = releaseCalendarConflict(published, target)
  if (calendarConflict) conflicts.push(calendarConflict)
  if (!pack && !opts.multiVideo && sequelWeekOwner(target, episode, published, title, Number.isFinite(statedSeason) ? statedSeason : null,
    listing, groupLine)) uncertainties.push('unproven_sequel_week')
  if (!seasonSpan && ((punctuationSeasonMismatch(releaseIdentityHeadline(title), ownTitles) && !questionMarkDropped(releaseIdentityHeadline(title), target)) ||
      relatedPunctuationInstallment(identityHeadline, target))) {
    conflicts.push('wrong_punctuation_season')
  }

  // The season this entry is: its frozen season, or 1 for a series with no TV-ish prequel.
  const installment = targetInstallment(target)
  if (
    Number.isFinite(installment) && installment > 0 &&
    Number.isFinite(statedSeason) && statedSeason > 0 && statedSeason !== installment &&
    !(releaseSeasonSpan(ownMasked) && installment >= releaseSeasonSpan(ownMasked).lo && installment <= releaseSeasonSpan(ownMasked).hi) &&
    !catalogOwnSeason(target, statedSeason, episode) &&
    // The line names the target by an own title stating that season (`Monogatari Series Second Season`, `Fairy Tail S2` of `Fairy
    // Tail Season 2`), which TVDB files under another (`ownTitleSeasonNamed`): the sub-series' own numbering, no other season.
    ownTitleSeasonNamed(title, target) !== statedSeason &&
    !(statedSeason === 1 && (ownTitleSeasonOne(target, title) || nameSeasonOneCountsOn(target, title, episode))) &&
    // `Show S01E13` for the second season's key 1 where TVDB numbers it S01E13: season 1 numbered on, TVDB's own reading
    // of the key (`Bungou Stray Dogs Season 1 - 13` is no key of a second season TVDB numbers from S02E01).
    // A slot TVDB shares between keys (`sceneNumbering`) names neither.
    !(statedSeason === 1 && installment > 1 && tvdbSeason === 1 && episode === mappedNo && episode !== wanted &&
      !target?.sceneNumbering)
  ) {
    conflicts.push('wrong_season')
  }
  // An entry whose own title spans seasons (`Show: Seasons 1-2`) numbers each season's keys apart: `Season 2 - 01` (`Di Er Ji - 01`)
  // is the second season's first episode, not key 1, which TVDB numbers `S01E01`.
  const ownSpan = ownTitleList(target).map((name) => releaseSeasonSpan(name)).find((range) => range && range.lo <= statedSeason && statedSeason <= range.hi)
  if (ownSpan && tvdbSeason > 0 && statedSeason !== tvdbSeason && episode != null && Number(episode) === mappedNo) {
    uncertainties.push('unproven_season_numbering')
  }
  // The season the target's own catalog name states only by its closing numeral (`D.C.II: Da Capo II`, TVDB's season 1) is the one
  // a direct serial sequel's titles state as a season (`D.C.II S.S.: Da Capo II Second Season`): `D.C.II S02E05` names neither.
  if (Number.isFinite(statedSeason) && statedSeason === installment && tvdbSeason > 0 && tvdbSeason < statedSeason &&
      !(target?.rawSearchTitles || target?.titles || []).some((title) => { const c = canonicalTitle(title); return c.season === statedSeason && !c.numeral }) &&
      relations.some((relation) => serialSequel(relation) &&
        titleAny(relation, (title) => canonicalTitle(title).season === statedSeason))) {
    uncertainties.push('unproven_numeral_season')
  }
  // A single line stating two seasons (`Show 1st Season - S2 - 03`) besides its own names', no span of them, states
  // none the season reader can settle: one of them not the target's leaves the line open. A span of seasons and one number
  // after it (`Show S1+S2 - 03`) says of neither which one it numbers (a folder's seasons joined to its file's number are left
  // to the folder's reading).
  const lineSeasons = explicitSegmentSeasons(leafName(ownMasked))
  const lineSpan = releaseSeasonSpan(leafName(ownMasked))
  if (episode != null && !span && !fileEpisodes && (lineSpan ? lineSpan.lo < lineSpan.hi && !opts.contextualReading
    : !releaseSeasonSpan(ownMasked) && !Number.isFinite(statedSeason) && Number.isFinite(installment) && lineSeasons.length > 1 &&
      lineSeasons.some((season) => season !== installment))) {
    uncertainties.push(lineSpan ? 'unproven_season_span_episode' : 'unproven_stated_numbering')
  }
  if (
    Number.isFinite(wantedPart) && wantedPart > 0 &&
    Number.isFinite(releasePart) && releasePart > 0 && releasePart !== wantedPart
  ) {
    conflicts.push('wrong_part')
  }
  // A later part of a target that declares none, named right before the number in any spelling (`Show 1st Season Part 2 - 03`,
  // `Show S2 2nd Cour - 01` for a two-cour entry): the number may restart in that part, so it names no key on its own. A story's
  // part after it is the episode's (`- 237 - The Mystery Tour (Part 2)`).
  const partBefore = episode != null ? releaseStatedPartAnyForm(new RegExp(String.raw`^(.*?)\s[-–—]\s*0*${episode}(?!\d)`).exec(leafName(spaced))?.[1] || '') : null
  if (!Number.isFinite(wantedPart) && partBefore > 1 && !span && !isExtra &&
      !ownTitles.some((alias) => (partSplitNumber(alias) ?? releaseStatedPartAnyForm(alias)) === partBefore)) {
    uncertainties.push('unproven_part_restart_episode')
  }
  if (seasonZero && !hasPositiveSeasonEpisode && !isExtra) {
    conflicts.push('season_zero_for_non_extra')
  }
  // `Show OVA - 03` names the extra, not the episode; `Show S02E01 OVA` may name the extra sharing
  // the episode's number. A mixed batch is left to the file it selects.
  if (workKind === 'named') conflicts.push('work_kind_for_series')
  else if (workKind) uncertainties.push('unproven_work_kind')
  // `Show (Web) - 31`: the web edition, which AniDB files apart from the broadcast series (as its specials or a work of its own).
  if (ordinaryTv && /\(\s*web\s*\)\s*(?:[-–—]\s*)?\d/i.test(title.split(/[\\/]/).at(-1)) && !ownTitles.some((alias) => /\bweb\b/i.test(alias))) {
    uncertainties.push('unproven_extra_identity')
  }
  // Read as written: a respelling (`ownSpelling`) takes the joiner out with the name.
  if (Number.isFinite(episode) && readListing(candidate?.title, target).kindJoined) uncertainties.push('unproven_joined_listing')
  const filmWord = ['OVA', 'SPECIAL'].includes(format) &&
    /\b(?:movies?|films?|gekijou?ban)\b/i.test(maskLiteralTargetTitles(identityHeadline, target)) &&
    /^(.*?)\b(?:movies?|films?|gekijou?ban)\b(.*)$/i.exec(identityHeadline)
  // `Show The Movie` names the film, not the OVA or special sharing its name, when a film answers to
  // that name; with none, the word is how the release names the extra itself.
  const filmHead = filmWord && (foldAlnum(filmWord[1]) || foldAlnum(filmWord[2]))
  if (filmHead && filmHead.length >= 4 && [...relations.flatMap((relation) => String(relation.format).toUpperCase() === 'MOVIE' ? relation.titles || [] : []),
    ...(target?.aliasOwners || []).filter((owner) => String(owner.format).toUpperCase() === 'MOVIE').map((owner) => String(owner.key).split('|')[0])]
    .some((title) => { const key = foldAlnum(title); return key.length >= 4 && (key.startsWith(filmHead) || filmHead.startsWith(key)) })) {
    // As one item of a package's list (`Show Movie+OVA`, `S1+S2+S3+Movies+OVAs`, `Movies and Specials`) the word says what else it
    // holds, left to the files.
    if (listedItem(identityHeadline, filmWord[1].length, identityHeadline.length - filmWord[1].length - filmWord[2].length)) uncertainties.push('unproven_work_kind')
    else conflicts.push('movie_for_extra_target')
  }
  // Nor is a first season read off an entry with no season fact of its own (`installment` 1 by default)
  // on a line naming it only by a synonym: that name may be another work's, whose first season it states.
  const catalogNames = catalogNameList(target)
  // (Not where the second season of the synonym or of a catalog name is the target's own serial sequel and nothing precedes it: `Show
  // S01E08` of `Show`, its sequel `Show 2`, states the target's season.)
  const firstOfName = Number(statedSeason) === 1 && !!evidence && !relations.some(serialPrequel) &&
    relations.some((relation) => serialSequel(relation) && titleAny(relation, (title) => {
      const c = canonicalAlias(title)
      return c.season === 2 && [evidence.alias, ...catalogNames].some((name) => c.base === canonicalAlias(name).base)
    }))
  const synonymOnly = !!evidence && catalogNames.length > 0 && !firstOfName && !catalogNames.some((name) => name === evidence.alias || mainTitle(name) === evidence.alias)
  // TVDB's season of the key stated with another count of it, out while nearer it than a key so numbered (`countedKeyNumber`), is the key's.
  if (Number.isFinite(statedSeason) && statedSeason > 0 && (installment == null || (wantedSeason == null && synonymOnly)) &&
      !catalogAliases(target).some((alias) => aliasDeclaresSeason(alias.title, statedSeason)) && !catalogOwnSeason(target, statedSeason, episode) &&
      // A span of seasons (`Season 1 + 2`) holding one the target's catalog names own states that one too.
      !(seasonSpan && Array.from({ length: Math.max(0, seasonSpan.hi - seasonSpan.lo + 1) }, (_, at) => seasonSpan.lo + at)
        .some((season) => catalogOwnSeason(target, season, episode ?? wanted))) &&
      !(statedSeason === tvdbSeason && countedKeyNumber(target, episode, published)) &&
      // The first season of a primary catalog name only the target answers to (`Amazing.Nuts!.S01E01` of the OVA `Amazing Nuts!`: a
      // scene release stamping `S01` on every work) is its own (`soleNamedWork`); a synonym may still be an unlisted work's name.
      !(statedSeason === 1 && !!evidence && !synonymOnly && soleNamedWork(target, evidence.alias))) {
    // A stated season on an entry whose own season is unknown (a sequel without a frozen
    // season) is not evidence for any season, S01 included.
    uncertainties.push('unproven_season_for_unsuffixed_target')
  }
  // A name matched by its Latin letters alone whose other letters state a season (`Show 新石紀（第三季）`) names the
  // target only on a line stating a season itself: a bare `Show - 03` is the head's.
  if (evidence && latinProjection(evidence.alias) != null && /第?[0-9０-９一二三四五六七八九十]+\s*[季期]/u.test(evidence.alias) &&
      !Number.isFinite(statedSeason)) uncertainties.push('unproven_missing_release_season')
  // A number after the name of one of the target's parts counts that part's episodes, not the target's.
  if (evidence && (episode != null || fileEpisodes || span) && partName(evidence.alias, target, catalogNames)) uncertainties.push('unproven_part_name_episode')
  // Ownership: the matched name must not also be the name of another work that could hold what this line states. A work-specific source
  // binding (exact hash, or SeaDex's id-pinned listing) settles it, except for an extra named only by a related series' name (no
  // OVA/special/movie word): a catalog tags a fresh release by its name, SeaDex lists the series' batch holding the extra.
  const bound = sourceBoundTargets.has(target) || sourceIdPinned
  let headDoubt = false
  // A name counted on through its installments to the key (`countedName`) is settled by that count: no owner reading applies.
  if (evidence && !countedName && !parentCount && (!bound || (isExtra && !FORMAT_WORD.test(spaced)))) {
    const named = canonicalTitle(evidence.alias)
    const stating = { season: Number.isFinite(statedSeason) && statedSeason > 0 ? statedSeason : null, part: Number.isFinite(releasePart) && releasePart > 0 ? releasePart : null }
    const claim = { ...named, ...(stating.season ? { season: stating.season } : {}), ...(stating.part ? { part: stating.part } : {}) }
    const statedNumber = fileEpisodes ? fileEpisodes[0] : span ? span.lo : episode
    // The name the line itself leads with, its stated episode number cut off (`Show 01 [720p]`). A file under a folder stating a range
    // (`Show - Episodes 01-19/Show_19_(CRC).mkv`) names itself with its own number, cut off as well.
    const basename = leafName(title)
    const nameEpisode = fileEpisodes || span ? (basename !== title && !releaseEpisodeSpan(basename, ownTitles) ? statedEpisode(basename, target) : null) : statedNumber
    const statedName = canonicalTitle(releaseTitlePrefix(title, { episode: nameEpisode }))
    // A year in a square bracket is a group's or an encode's, unless it stands alone there as the target's own after the
    // name or right after the group's tag (`Show [2001] - 01`, `[Grp] [2001] Show - 01`); a single year stated by the directories
    // holding a file counts when the file states none.
    const leadingTags = /^(?:\s*\[[^\]]*\])*/.exec(title)[0].length
    // The year of the target's own line, on a line placing the target (`yearNamesOwnLine`), states the target.
    const years = (releaseYears.length
      ? explicitTitleYears(title.replace(/\[([^\]]*)\]/g, (all, inner, at) => (at >= leadingTags || /^\s*\[[^\]]*\]\s*$/.test(title.slice(0, at))) &&
        inner.trim() === String(target?.year) ? `(${inner.trim()})` : ' '))
      : contextYears).map((year) => yearNamesOwnLine(target, year, { season: statedSeason, episode: statedNumber }) ? Number(target.year) : year)
    const marks = canonicalTitle(identityHeadline).marks
    // `Show (TV)` on a series target: the line states the target's own format qualifier.
    const tvMarked = ['TV', 'TV_SHORT'].includes(format) && /\(\s*TV\s*\)/i.test(title)
    // The line can match an alias without spelling it (a mixed-script alias such as `<Cyrillic words>: Show. <Cyrillic words>` is
    // matched by its Latin part): the name the line does state is then a name other works can share too, and its owners compete as
    // well. Each reading of the claimed name (a closing numeral may be the name's: `Ranma 1/2 S01`). A closing numeral a title of the
    // target's own spells as part of its name (`White Album 2`, not `WHITE ALBUM 2nd Season`), on a line spelling that title as written
    // and stating no season, is the name's: works answering to it read as a season are not named by it (the reverse of
    // `numeralNameOpen`). The name the line leads with as written, its stated episode cut off.
    const writtenName = releaseTitlePrefix(title, { episode: nameEpisode })
    const spelled = foldAlnum(writtenName)
    const ownNumeral = named.numeral && !stating.season && literalTitles(target).some((own) => canonicalTitle(own).numeral && foldAlnum(own) === spelled)
    const keys = claimKeys(ownNumeral ? { ...named, base: named.base + named.numeral, season: null, numeral: null } : named, stating)
    // A bare closing numeral the target spells only as an explicit season may be the name's own (`White Album 2` beside `WHITE ALBUM
    // 2nd Season`), past a part or season the own title states too (`Show Part 3: Sub 2`; not its own part restated): its works compete.
    const counted = [null, named.season].includes(stating.season) && [null, named.part].includes(stating.part) && numeralNameOpen(target, named, statedName) &&
      !((stating.season || stating.part) && [targetPart(target), benchmarkSeasonHint(target)].includes(romanCount(statedNameCount(named, statedName))))
    const numeralName = counted || bracketClosedCount(title, target)
    if (counted || (claim.base && !canonicalTitle(identityHeadline).base.includes(claim.base) && statedName.base)) {
      keys.push(...claimKeys(statedName, stating))
    }
    const ownSymbol = closingSymbol(evidence.alias)
    // The line's name before its episode, its bracketed tags dropped (`[Movie]` is a tag, `Show Movie` a name).
    const filmName = spaced.split(EPISODE_MARKER)[0].replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    const ownerLine = {
      episode: statedNumber,
      // The last number a range or a multi-episode file states: an owner too short for it cannot hold the range. A pack folder
      // numbering up to N (`packLast`) holds no work shorter than N either.
      lastEpisode: (fileEpisodes ? Math.max(...fileEpisodes) : span ? span.hi : null) ?? (Number(opts.packLast) > 0 ? Number(opts.packLast) : null),
      // A line with a number this reader could not place is not a line that states none.
      numberless: statedNumber == null && !/(?:^|[\s_.([-])\d{1,4}(?:v\d)?(?=$|[\s_.)\]-])/.test(releaseTitlePrefix(title) + ' ' +
        title.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\b(?:19|20)\d{2}\b|\b\d{3,4}p\b|\.(?:mkv|mp4|avi|webm)$/gi, ' ')),
      // An extra, or a sequel matched by a name other than its primary title, does not own its franchise's bare head: a line naming
      // only that head is presumed to be the earlier or parent work.
      headPresumed: !bound && (isExtra || (![target?.title, target?.english, target?.displayTitle, target?.rawSearchTitles?.[0]]
        .includes(evidence.alias) && relations.some((relation) => relation?.relationType === 'PREQUEL' &&
        serialFormat(relation)))),
      // A film's or one-episode entry's number other than 1 is an installment index; a
      // series answering to the same name numbers continuously past its own count.
      installmentIndex: Number.isFinite(statedNumber) && statedNumber !== wanted &&
        (format === 'MOVIE' || Number(target?.episodes) === 1 || isExtra),
      years,
      // Its run of marks; a single one too where the line closes an own title in it (`ownMarkRun`).
      marks: marks || ownMarkRun(title, target),
      formatted: FORMAT_WORD.test(spaced),
      formatMarked: isExtra && OWN_FORMAT_WORD[format]?.test(spaced),
      tvMarked,
      // A film target's line naming a film (`Strike Witches Movie`): no series, OVA or special of the name is it.
      movieMarked: format === 'MOVIE' && /\b(?:movies?|gekijou?ban)\b/i.test(filmName) && !/\bTV\b/i.test(filmName),
      // A work that premiered after the torrent was published cannot be what it holds; a single release published while
      // the target's episode aired holds no same-name work then off the air (its name: its source sets that window).
      publishedAt: published,
      weekly: !pack && !opts.multiVideo ? title : null,
      // The numbers the line's own group states under the name it states the number with (`ownRunNumbers`).
      run: !pack && !opts.multiVideo && statedNumber != null ? ownRunNumbers(groupLine, statedNumber, listing) : [],
      // The name is one of the target's own titles, not only a main name derived from one.
      literal: !targetAliases(target).some((alias) => alias.derived && (alias.title === evidence.alias || alias.body === evidence.alias)),
      native: !HAS_CJK.test(evidence.alias) ? ownNativeNamed(title, target) : null,
      // The line states the name's own closing symbol (`Gintama° - 15`).
      symbol: ownSymbol && identityHeadline.normalize('NFKC').includes(ownSymbol) ? ownSymbol : null,
      // The line, or the torrent holding the file (`Show S1 (BD)/Show - 06.mkv`), states the first season.
      firstStated: stating.season === 1 || (!stating.season && opts.firstSeasonPack === true),
      // The line spells a title of the target's own: its canonical name and its closing marks (`Show?` is not `Show`).
      ownSpelled: ownTitles.some((own) => canonicalAlias(own).base === canonicalAlias(writtenName).base &&
        /[!?♪]*$/u.exec(String(own).trim())[0] === /[!?♪]*$/u.exec(String(writtenName).trim())[0]),
      // The line's name closes in no punctuation run (`Show - 03`, not `Show! - 03`), and it is one of the target's primary catalog
      // names as written (`catalogNameList`): a synonym (`Negima`) may as well be a related work's own, whose relation node carries none.
      unmarked: statedName.run === 0 && catalogNames.some((own) => canonicalAlias(own).base === canonicalAlias(writtenName).base &&
        canonicalAlias(own).run === 0),
      // The line's name is one of those names as written, whole (`Cardcaptor Sakura` is not `Cardcaptor Sakura Movie`), or the line
      // as written states a format word (`Show (Movie)`): it is no bare shared name.
      primary: catalogNames.some((own) => foldAlnum(own) === foldAlnum(writtenName)) || FORMAT_WORD.test(String(candidate?.title)),
      // The line names an episode and no installment of the name: no season, part or year, nor a native title other than
      // the target's; in a pack, one whose own name states its episodes (`Show (01-12)`, not `Show [BD]` of numbered files).
      headNamed: statedNumber != null && !stating.season && !stating.part && !years.length &&
        (!opts.multiVideo || !!releaseEpisodeSpan(String(opts.manifestName || ''), ownTitles)) &&
        (!HAS_CJK.test(title) || (!HAS_CJK.test(evidence.alias) && ownNativeNamed(title, target) != null))
    }
    // A line naming the target by two of its names (`Jungle Taitei - Kimba the White Lion`, `Show - 01 | Other Name`) names a work
    // answering to both.
    const twoNames = [releaseTitlePrefix(title).split(/\s+[-–—]\s+/), title.split('|').map((part) => releaseTitlePrefix(part))]
      .find((names) => names.length === 2 && names.every((name) => titleEvidence(name, target)?.kind === 'literal_alias'))
    const owners = [...new Set(keys.flatMap((key) => competingOwners(target, key, ownerLine)))].filter((id) => !twoNames ||
      twoNames.every((name) => competingOwners(target, ownershipKey(canonicalAlias(name)), ownerLine).includes(id)))
    const series = (id) => relations.some((relation, index) => (Number(relation.id) || `related:${index}`) === id &&
      ['TV', 'TV_SHORT'].includes(String(relation.format).toUpperCase()))
    // Works that answer to the name but were set aside only by the numbers the line states (a one-episode OVA beside a `1-12` pack):
    // the qualifier the target's catalog title carries against them is accounted for.
    const setAsideByNumber = !owners.length && keys.some((key) =>
      competingOwners(target, key, { ...ownerLine, episode: null, lastEpisode: null, numberless: false, run: [] }).length)
    // A name the target answers to only through the romanized fold (`Saiyuuki` for `Saiyuki`) while a related work is
    // titled with it as written (the `Saiyuuki` OVA) is that work's: the fold reads a spelling, never past a literal owner.
    const written = foldAlnum(writtenName)
    const romanized = (name) => foldAlnum(name).replace(/o[ou]/g, 'o').replace(/uu/g, 'u')
    // The literal owner must still be able to hold the line: not of another year it states, not short of its number; a line
    // stating its season or part is left to the installment readings.
    const foldedOnly = written.length >= 4 && !stating.season && !stating.part && foldAlnum(evidence.alias) !== written &&
      romanized(evidence.alias) === romanized(writtenName) && !ownTitles.some((name) => foldAlnum(name) === written) &&
      relations.some((relation) => titleAny(relation, (name) => foldAlnum(name) === written) &&
        !(years.length && Number(relation.year) > 0 && !years.includes(Number(relation.year))) &&
        !(Number(relation.episodes) > 0 && Number(statedNumber) > Number(relation.episodes)))
    // A file under its own season's folder in a pack of several seasons (`Season 1/`, `S2/` beside each other)
    // names the target's installment of the franchise those seasons number, whatever else answers to the name.
    // A Greek letter closing the written name (`Macross Δ`, read `Macross Delta`) that no title of the target's own spells names
    // the work spelled with it: the alias matcher reads Latin letters only and drops it.
    const lettered = canonicalTitle(writtenName).base
    if (/\p{Script=Latin}[^\p{L}]*\p{Script=Greek}[^\p{L}]*$/u.test(writtenName.normalize('NFKC')) && lettered !== named.base &&
        !ownTitles.some((own) => canonicalTitle(own).base === lettered)) uncertainties.push('unproven_closing_letter')
    if (!opts.ownSeasonFolder && ((bound ? owners.some(series) : owners.length) || foldedOnly)) uncertainties.push('unproven_alias_ownership')
    else if (!bound && (headDoubt = unqualifiedHeadClaim(target, claim, { years, statedNumber, alias: evidence.alias, headline: identityHeadline, tvMarked, setAsideByNumber, formatted: ownerLine.formatted, statedBase: statedName.base, published, wholeRun: !!opts.packWhole, weekly: ownerLine.weekly, line: title }))) {
      uncertainties.push('unproven_unqualified_head')
    } else if (!bound && numeralName) {
      uncertainties.push('unproven_numeral_name')
    } else if (!bound && remakeSeasonOpen(target, claim, stating.season, years)) {
      uncertainties.push('unproven_remake_season')
    // (An OVA run's own season under its OVA-run prequel's name, `Gunbuster - S02E01` of `Gunbuster 2`, is no later installment of it.)
    } else if (!bound && extraIdentityUnproven(target, named, { line: title, episode: fileEpisodes || span ? null : episode, alias: evidence.alias, headline: identityHeadline, manifestName: opts.manifestName, published, numberless: ownerLine.numberless,
      installment: (stating.season > 1 && !(relations.some((relation) => ovaRunPrequel(target, relation)) && catalogOwnSeason(target, stating.season, episode))) || stating.part > 1,
      lone: !pack && !opts.multiVideo })) {
      uncertainties.push('unproven_extra_identity')
    }
    // A season digit closing the name can read as a range start (`Show 2 - 13` as 2-13); the stated episode is the number the line ends
    // on. A reading that joins a folder's season to a file's number (`Show S02/Show - 25.mkv`) states no installment of its own: the
    // file names the head and numbers on. Published before the target's second episode aired, the number is no bonus episode after its
    // last.
    if (!opts.contextualReading && !publishedBefore(published, instantMs(target?.followingAirDate)) &&
        bonusEpisodeSlot(target, title, statedSeason, fileEpisodes ? (fileEpisodes.length === 1 ? fileEpisodes[0] : null) : episode)) {
      uncertainties.push('unproven_bonus_episode_number')
    }
  }
  if (evidence && !bound) {
    if (unexplainedNameQualifier(title, target, opts.contextualReading) || unownedClosingMark(title, target, fileEpisodes || span ? null : episode) ||
      unownedClosingPeriod(title, target) || unownedNativeQualifier(title, target)) uncertainties.push('unproven_title_qualifier')
    if (formatWordNamesSibling(title, target, canonicalTitle(evidence.alias))) uncertainties.push('unproven_format_sibling')
    if (!sibling && relatedBracketClaim(title, target)) uncertainties.push('unproven_related_bracket')
    // A bare count between a whole own name and the episode (`Black Jack Specials ... 2 - 02`, `Show Season 3 2 - 02`) counts the
    // installment: the one the name states, else the target's own, unless an own title spells the name with it. After a bracket it
    // counts discs (`Show (BD) 1 - 01`); after a dash it is the episode (`Show - 11 - 720p`). A folder-and-file reading states none.
    // So does one after an ordinal season (`Show Third Season 2 Episode 05`): the season is the ordinal's; a 1 there opens its run (`Show
    // 2nd Season 1 - 12`).
    const counted = !span && !opts.contextualReading && /^(.*[^\s\-–—])\s+([1-9]\d?)\s+(?:[-–—]\s*|(?:Episode|Ep\.?)\s*)\d{1,4}(?:v\d+)?(?![\dp])/i.exec(leafName(title).replace(/^(?:\s*\[[^\]]*\])+\s*/, ''))
    if (counted && !/(?<!\b(?:\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|final)\s+)\b(?:seasons?|parts?|cours?|vol(?:ume)?|ep(?:isode)?|s)\.?$|[)\]]$/i.test(counted[1]) &&
      !(counted[2] === '1' && /\bseasons?$/i.test(counted[1]) && /\s[-–—]/.test(counted[0].slice(counted[1].length))) && ['literal_alias', 'literal_base_plus_season'].includes(titleEvidence(counted[1], target)?.kind) &&
      !ownTitles.some((own) => foldAlnum(own) === foldAlnum(`${counted[1]} ${counted[2]}`))) {
      const stated = seasonTokenFromReleaseTitle(counted[1]) ?? partSplitNumber(counted[1])
      if (stated != null ? Number(counted[2]) !== stated : ![targetInstallment(target), targetPart(target)].includes(Number(counted[2]))) uncertainties.push('unproven_title_qualifier')
    }
  }
  const numberingEnd = ownNumberingEnd(target)
  if (numberingEnd && span && !seasonSpan && span.lo <= wanted && span.hi > numberingEnd && !overflowIsOwnRun(target, span.hi - numberingEnd)) {
    // `Show (Ep.1-26)` for a 12-episode entry is a longer work's packaging (the original beside a remake, or a run continuing into the
    // next season), not this entry's. A pack that says which seasons it numbers through (`001-24 (Seasons 1-2)`) is left to its files.
    uncertainties.push('unproven_pack_beyond_own_count')
  }
  // A target of unknown year is no older than the prequels it follows.
  const prequelYear = Math.max(0, ...relations.filter((relation) => relation?.relationType === 'PREQUEL').map((relation) => Number(relation.year) || 0))
  // The year the target's own episode aired (`.hack//Quantum (2010)`: its first OVA out in November 2010, the catalogue's start being
  // January 2011), when no work answering to its names or related to it premiered that year, is its own.
  const airedYear = new Date(Date.parse(String(target?.episodeAirDate || ''))).getUTCFullYear()
  const ownAiredYear = (year) => year === airedYear && Math.abs(year - wantedYear) === 1 &&
    !relations.some((relation) => Number(relation?.year) === year) &&
    !(target?.aliasOwners || []).some((owner) => Number(owner?.year) === year && Number(owner?.id) !== Number(target?.anilistId))
  // An extra's line numbering season 0 (`Show (2004) S00E01`) numbers its parent's specials: the parent's premiere year dates the parent.
  const parentSpecialsYear = (year) => seasonZero && isExtra && relations.some((relation) => relation?.relationType === 'PARENT' && Number(relation.year) === year)
  const otherYears = Number.isFinite(wantedYear) && wantedYear >= 1900 && wantedYear <= 2100 ? releaseYears.filter((year) => year !== wantedYear &&
    !targetTitleOwnsYear(year, target) && year !== yearAcross && !ownAiredYear(year) && !parentSpecialsYear(year) &&
    !yearNamesOwnLine(target, year, { season: statedSeason, episode: fileEpisodes ? fileEpisodes[0] : span ? span.lo : episode })) : []
  // A release title's year within two of the target's can be a re-encode's or a broadcast's straddling New Year: too strong a remake
  // signal to certify, no contradiction. One further off is another production (`Doraemon (2005) Episode 926` for the 1973 series),
  // unless the line states a year near the target's too (`(2006-2012)`) or numbers the target's franchise-absolute episode (a continuous
  // cour stamped with its own year).
  const continues = absNo > 1 && (fileEpisodes ? fileEpisodes.includes(absNo) : span ? span.lo <= absNo && absNo <= span.hi : episode === absNo)
  if (otherYears.length && releaseYears.every((year) => Math.abs(year - wantedYear) > 2) && !continues) conflicts.push('release_year_mismatch')
  else if (otherYears.length || (!(wantedYear > 0) && releaseYears.some((year) => year < prequelYear))) uncertainties.push('unproven_title_year')

  let episodeEvidence = null
  // A run in TVDB's season syntax (`S01E07-E08`, `S02E13-E24`) numbers that season alone: the key, or TVDB's number of it in that
  // season, never a franchise-absolute count (a season word beside a run, `Season 2 (26-38)`, counts on as often). Where TVDB's slot
  // holds several keys, the slot alone inside the run (`S01E01-E02` for key 3, TVDB's S01E02) is no key of it either: the run pairs
  // AniList's halves as often.
  const seasonRun = fileEpisodes || (span && /(?:^|[^A-Za-z0-9])S\d{1,2}E\d{1,3}(?:E\d{1,3}|\s*[-~–]\s*(?:S\d{1,2})?E?\d{1,3})(?!\d)/i.test(leafName(spaced)) ? span : null)
  // A run may also state a later part's numbers within its season (`seasonPartPriorEpisodes`: `S01E14-E25` for BAKI-DOU Part 2).
  const partPrior = seasonPartPriorEpisodes(target)
  const runAllowed = partPrior && Number.isFinite(wanted) ? new Set([...allowed, partPrior + wanted]) : allowed
  if (seasonRun) {
    const holds = (n) => fileEpisodes ? fileEpisodes.includes(n) : n >= span.lo && n <= span.hi
    const slot = !Number.isFinite(statedSeason) || statedSeason === tvdbSeason ? mappedNo : NaN
    if (runAllowed.size && ![...runAllowed].some((n) => holds(n) && (n === wanted || n === slot || (n !== absNo && n !== mappedNo)))) {
      conflicts.push(fileEpisodes ? 'wrong_episode' : 'wrong_episode_span')
    } else if (!holds(wanted) && holds(slot) && slot < wanted) uncertainties.push('unproven_scene_numbering')
    else episodeEvidence = fileEpisodes ? 'stated_episode_set' : 'span_covers_target'
  } else if (span) {
    const covers = [...runAllowed].some((want) => want >= span.lo && want <= span.hi)
    if (!covers) conflicts.push('wrong_episode_span')
    else episodeEvidence = 'span_covers_target'
  } else if (episode === 0 && prologueFirstKey(target)) {
    // `Show - 00` for a first key TVDB files as a special before its S01E01: the prologue a group numbers 0.
    episodeEvidence = 'stated_episode'
  } else if (episode != null) {
    const own = Number(target?.episodes)
    const sequel = relations.find((relation) => relation?.relationType === 'SEQUEL' &&
      serialFormat(relation) && Number(relation.episodes) > 0)
    // With a stated season, a number past this part's own count continues into its sequel part (`S2 - 21` after a 13-episode part),
    // whatever an absolute mapping says. Not when it is this part's own season-continuous number: `S3 - 13` is Part 2's first episode
    // after a 12-episode Part 1 (`mappedEpisode`), not the next part's third.
    const seasonContinuous = mappedNo === episode && episode !== wanted
    // Nor when it is the target's number counted on from the first season (`Show S2 - 15` for the second season's third episode after a
    // 12-episode first) and the sequel names another season: a stated season numbers within itself only into a later part of that
    // season. A sequel naming no season leaves both readings open.
    const absolute = episode === absNo && episode !== wanted &&
      Number.isFinite(statedSeason) && statedSeason === installment
    const sequelSeasons = titlesOf(sequel).map((title) => canonicalAlias(title).season).filter((season) => season != null)
    const absoluteContinuous = absolute && sequelSeasons.length > 0 && !sequelSeasons.includes(statedSeason)
    const absoluteOpen = absolute && !sequelSeasons.length
    const nextPart = Number.isFinite(statedSeason) && own > 0 && episode > own && sequel && episode <= own + Number(sequel.episodes) &&
      !seasonContinuous && !absoluteContinuous && !absoluteOpen
    if (absoluteOpen && !seasonContinuous && sequel && own > 0 && episode > own && episode <= own + Number(sequel.episodes)) {
      uncertainties.push('unproven_season_continuous_number')
    }
    // A pack folder's file is read through the folder's numbering convention (`packNumberingOffsets`):
    // it is the key that convention gives it, and none when two conventions read it apart.
    const packKeys = Array.isArray(opts.packOffsets) ? [...new Set(opts.packOffsets.map((offset) => episode - offset))] : null
    const packKey = packKeys?.length === 1 ? packKeys[0] : null
    // Past the own count on a line stating no season, a number reads as ani.zip's absolute and as the prequels' sum numbered on
    // (`continuousPriorEpisodes`): where those name different keys, one of them the target's (`Show 2 - 27`), or the sum is unknown and
    // the absolute names another key, the line proves neither.
    const prior = continuousPriorEpisodes(target)
    const absoluteOffset = absNo - wanted
    // A one-episode work's count is its place among the works before it, not their episodes (`Kite Liberator 3` after the two-part
    // `A Kite` is the second work): a count of the chain's episodes reads it only after one-episode works.
    const worksCounted = isMultiEpisode(target) || relations.filter((relation) => relation?.relationType === 'PREQUEL')
      .every((relation) => Number(relation.episodes) === 1)
    // AniList's chain count numbered on to the key by a group whose own run counts so (`groupCountsOnChain`): the key's.
    const groupChain = worksCounted && !packKeys && !Number.isFinite(statedSeason) && countsOn(target) &&
      episode - Number(target.chainEpisodes) === wanted && groupCountsOnChain(groupLine, episode, target, listing) &&
      !chainCountDoubt(target, episode, published, title, true)
    // Another count of the key out while nearer it than a key so numbered (`countedKeyNumber`) names the key.
    const countedNow = worksCounted && !allowed.has(episode) && !packKeys && !Number.isFinite(statedSeason) && countedKeyNumber(target, episode, published, groupRunNumbers(groupLine, episode, listing)) &&
      statedSecondNumber(title, episode) == null
    const readingsDiffer = !packKeys && !groupChain && !countedNow && !Number.isFinite(statedSeason) && own > 0 && episode > own && absoluteOffset > 0 && !seasonContinuous &&
      (prior == null ? episode !== absNo : prior !== absoluteOffset && [episode - prior, episode - absoluteOffset].includes(wanted))
    // ani.zip's absolute and TVDB's season-continuous number in a regular season, less than the run apart, read one number as two of the
    // target's keys (`- 19` the absolute of key 1 and the season's number of key 7): the line proves neither.
    const seasonNumber = mappedNo
    const continuationGap = absNo - seasonNumber
    const continuationsDiffer = !packKeys && !Number.isFinite(statedSeason) && tvdbSeason >= 1 && seasonNumber > wanted && absoluteOffset > 0 && continuationGap !== 0 && Math.abs(continuationGap) < own &&
      [seasonNumber, absNo].includes(episode)
    // ani.zip's absolute that AniList's chain count reads as another key (`chainReadsOtherKey`: `High School DxD BorN - 28`, the
    // absolute of key 1 and the chain count of key 4) proves neither, unless TVDB numbers the key so too or the line states the
    // key beside it (`Show - 52 (01)`).
    const absoluteOnly = !packKeys && episode === absNo && episode !== wanted && episode !== mappedNo &&
      chainReadsOtherKey(target, episode) && statedSecondNumber(title, episode) !== wanted
    const scene = sceneNumberingReading(title, episode, target, published)
    // The first season's count numbered on to the key (`Show - 23` for the second season's key 10 after 13), the entry's own
    // key 23 as well, out from the key's air date before the next key aired: no later key had aired, so it is the key's. Another
    // count of the key (AniList's chain count: `Sengoku Youko - 14`, the second cour's key 1; ani.zip's absolute counting the
    // specials: `Ai Tenchi Muyo! - 37` for key 30) out before a key numbered so aired (`countedKeyNumber`) is the key's too.
    const countedOnBeforeNext = countedNow || (!allowed.has(episode) && !packKeys && !Number.isFinite(statedSeason) &&
      (prior > 0 && episode - prior === wanted && (target?.absoluteEpisode == null || absNo === episode) && !target?.sceneNumbering &&
      published != null && !publishedBefore(published, instantMs(target?.episodeAirDate)) && publishedBefore(published, instantMs(target?.followingAirDate))))
    // AniList's whole chain count numbered on to the key (`Kuroko's Basketball 2 - 27`, the second season's key 2 after 25), past
    // the entry's own count: TVDB maps the key and no other count of it (ani.zip's absolute) reads it apart, the line states no
    // season and no second number, and nothing else could count so (`chainCountDoubt`: a later serial part out by then, ani.zip
    // counting the chain another way), unless it went out while the key aired.
    const chainCounted = !allowed.has(episode) && !packKeys && !Number.isFinite(statedSeason) && countsOn(target) &&
      episode - Number(target.chainEpisodes) === wanted && own > 0 && episode > own && !target?.sceneNumbering && mappedNo > 0 &&
      (target?.absoluteEpisode == null || absNo === episode) && statedSecondNumber(title, episode) == null &&
      !chainCountDoubt(target, episode, published, title) && worksCounted
    // A one-episode work's TVDB number among a series' specials (season 0) is its place in that list, no count of the work
    // nor its chain count: a line closing on it bare (`<film> 3`) names another part unless an own title states it (`HxH Movie 2`);
    // TVDB's syntax or a dash reads it (`- 03`).
    const specialsSlot = !packKeys && !isMultiEpisode(target) && episode === mappedNo && !literalTitles(target).flatMap(filmCounts).includes(episode) &&
      ![wanted, Number(target?.tvSlotEpisode)].includes(episode) && statedEpisode(title, target, false) == null
    // A single release stating TVDB's number for a prologue-counting entry's key must say which count it numbers by
    // (`prologueNumberSettled`); a pack file is read by its folder's convention.
    const prologueOpen = !packKeys && prologueNumbered(target) && episode === wanted - 1 && episode === mappedNo &&
      !prologueNumberSettled(title, target, published, episode, listing, groupLine)
    // An extra numbered on from its series (`Show - 13 - OVA` after a 12-episode series), its own
    // format word stated: the number counts the series' episodes first.
    const parentContinuous = isExtra && OWN_FORMAT_WORD[format]?.test(spaced) &&
      relations.some((relation) => ['PREQUEL', 'PARENT'].includes(relation?.relationType) &&
        serialFormat(relation) && Number(relation.episodes) + wanted === episode)
    if (parentContinuous && !allowed.has(episode) && !parentCount) {
      uncertainties.push('unproven_season_continuous_number')
    } else if (scene?.sceneSyntax) {
      // `S01E11` in the season TVDB files the target under is TVDB's number for it, unless the file's pack folder numbers
      // it as another key (`S01E01`-`S01E12` for an 11-episode TVDB season).
      if (scene.matches && !nextPart && prologueOpen) uncertainties.push('unproven_scene_numbering')
      else if (scene.matches && !nextPart && !(packKey != null && packKey !== wanted)) episodeEvidence = 'stated_scene_episode'
      else conflicts.push('wrong_episode')
    } else if (readingsDiffer || continuationsDiffer || absoluteOnly || scene?.dropped ||
      // A single release whose own group's run under its name (its listing rows) counts past the entry by the specials AniDB keeps unplaced.
      (!pack && !packKeys && ownRunNumbers(groupLine, episode, listing).length > 1 && unplacedRun(target, ownRunNumbers(groupLine, episode, listing)))) {
      uncertainties.push('unproven_scene_numbering')
    } else if ((packKey != null ? packKey !== wanted : allowed.size && !allowed.has(episode) && !countedOnBeforeNext && !groupChain && !chainCounted && !parentCount) || (nextPart && packKey == null) || scene?.laterAired || specialsSlot) {
      conflicts.push('wrong_episode')
    } else {
      episodeEvidence = 'stated_episode'
      if (packKeys && packKey == null) uncertainties.push('unproven_pack_numbering')
      // `Show 14` for a later part whose TVDB season restarts at it (`S2E01`, absolute 14): the number is its count on from the first
      // season, and the season-continuous number of its serial sequel, which TVDB files on in the same season (`S2E14`, the sequel's
      // second). Only once the sequel premiered can a release mean it.
      const sequelYear = Number(sequel?.year)
      if (!Number.isFinite(statedSeason) && sequel && own > 0 && episode > own && episode - own <= Number(sequel.episodes) &&
          episode === absNo && episode !== wanted &&
          mappedNo !== episode && sequelYear > 0 &&
          (published == null || new Date(published).getUTCFullYear() >= sequelYear)) {
        uncertainties.push('unproven_sequel_season_number')
      }
      // TVDB's own season syntax stating the target's key where TVDB numbers as AniList does settles
      // which episode a formulaic episode title belongs to.
      const tvdbStated = episode === wanted && !target?.sceneNumbering && statedSeason === installment &&
        /(?:^|[^A-Za-z0-9])S\d{1,2}E\d/i.test(title)
      if (otherStatedEpisode(title, episode, allowed) || (!tvdbStated && namesOtherEpisodeTitle(title, target)) ||
          (!opts.contextualReading && splitNumbering(title, episode, target, published)) || seasonDashPair(title) ||
          (!pack && runsOnPastOwn(target, episode, secondFileNumber(title, episode)))) uncertainties.push('unproven_stated_numbering')
      // Another reading of a number that is one of the target's own keys too (at most its count; any
      // number of a series whose count AniList does not know): an absolute, TVDB or season-continuous
      // `- 13` for key 2 is key 13's own number as much. Published before key k+1 aired, or another count of the key before
      // a key numbered so aired (`countedKeyNumber`), it cannot be a later key's; marked as the end of a run as long as the target's, it is that last key.
      // A broadcast slot's number for its lowest key (`ownMappedEpisode`: `- 02` for key 3 where TVDB's slot 2 holds keys 3
      // and 4), published once that slot aired, is the slot's: AniList's key of the number aired with the slot before.
      const slotLead = episode < wanted && episode === mappedNo && published != null &&
        !publishedBefore(published, instantMs(target?.episodeAirDate)) && !prologueOpen
      const ownKey = packKey == null && episode !== wanted && !slotLead && (own > 0 ? episode <= own : !isExtra)
      // The season TVDB files the target under, stated with a number at or below the earlier entries
      // TVDB numbers before it in that season (`Show S03E03` for the sequel TVDB numbers on from
      // `S03E13`): under that season's own numbering the number is the earlier entry's.
      const mappedOffset = mappedNo - wanted
      const earlierInSeason = packKey == null && mappedOffset > 0 && episode <= mappedOffset && tvdbSeason > 0 &&
        statedSeason === tvdbSeason && !(releasePart > 0)
      // A disc rip's number past a disc episode AniDB places between the regular ones (`episodeTitles.inserted.disc`: `Wind -
      // 12 (DVD)` is `Episode 10.4`): the discs may number their episodes in sequence. Not a file its folder reads.
      const discSequence = !packKeys && DISC_MARK.test(title) && (target?.episodeTitles?.inserted?.disc || []).some((at) => at < episode)
      // A prologue-counting entry's last key by AniList's own number (`ChaoS;Child - 13` for AniList 13, TVDB's 12), where the
      // line's own group runs the name past the count (`- 14` beside it): the group counts past the series, so its number may be
      // what came after it (a film's halves posted as `- 13` and `- 14`); a line naming no group cannot show its count either.
      // Settled as TVDB's number is (`prologueNumberSettled`), save by a `00` of the group's.
      const lastByAniList = !packKeys && episode === wanted && episode === own && prologueNumbered(target) && (() => {
        return (!lineGroup(groupLine) || ownRunNumbers(groupLine, episode, listing).some((n) => n > own)) &&
          !(prologueNumberSettled(title, target, published, episode, listing, groupLine) && !groupNumbersFromZero(groupLine, episode, listing))
      })()
      if (ownKey && episode === own && finalMarker(title, episode)) {
        conflicts.push('wrong_episode')
      } else if (scene?.unproven || earlierInSeason || discSequence || lastByAniList || PRIMED_NUMBER.test(title) || (ownKey && !(episode > wanted && (publishedBefore(published, instantMs(target?.followingAirDate)) || countedKeyNumber(target, episode, published))))) {
        uncertainties.push('unproven_scene_numbering')
      } else if (episode === wanted && releasedInFollowingWindow(published, target)) {
        uncertainties.push('unproven_release_window')
      }
      if (finalMarkerBeforeOwnCount(title, episode, target)) uncertainties.push('unproven_final_episode_number')
    }
  } else if (segmentEpisode(title) != null) {
    // A segment or half of episode N states N: never the target's other keys, nor nothing.
    if (allowed.has(segmentEpisode(title))) uncertainties.push('unproven_stated_numbering')
    else conflicts.push('wrong_episode')
  } else if ((!(targetStandalone || ownOneEpisodeWorkNamed(target, evidence)) || wanted > 1) && !pack) {
    // An unnumbered release is a standalone work's only episode, never its second one.
    episodeEvidence = 'missing_explicit_episode'
  } else if (pack) {
    episodeEvidence = 'pack_without_parseable_span'
  } else {
    episodeEvidence = 'standalone_target'
  }

  // The part named by a name of its own (`JoJo's Bizarre Adventure - Golden Wind - 39`, `Bleach - Sennen Kessen Hen -
  // Soukoku Tan - 14`): a literal title of the target no related work's title shares the name of.
  const namesOwnPart = evidence?.kind === 'literal_alias' && !(partSplitNumber(evidence.alias) > 0) &&
    !relations.some((relation) => titleAny(relation, (title) => canonicalAlias(title).base === canonicalAlias(evidence.alias).base))
  if (wantedPart > 1 && !Number.isFinite(releasePart) && episode != null && Number(episode) === wanted && !namesOwnPart &&
    !(statedSeason === wantedPart && catalogOwnSeason(target, statedSeason, episode) &&
      catalogAliases(target).some((alias) => aliasDeclaresSeason(alias.title, statedSeason) && !/^[a-z0-9]+ s\d+$/.test(alias.title)))) {
    // A Part 2 entry's plain `- 01` is the prior cour's restart unless the line names the part (or the season its own names call it
    // too, a full title rather than a short catalog key: `Komi-san S2 - 11` of `Komi Can't Communicate Part 2` / `Season 2`) or numbers
    // on from the prior cour.
    uncertainties.push('unproven_part_restart_episode')
  }

  let verdict = 'ambiguous'
  if (conflicts.length) {
    verdict = 'contradicted'
  } else if (
    evidence &&
    uncertainties.length === 0 &&
    episodeEvidence !== 'missing_explicit_episode' &&
    episodeEvidence !== 'pack_without_parseable_span'
  ) {
    verdict = 'verified'
  }

  return {
    key: String(candidate?.infoHash || candidate?.guid || title),
    title,
    host: candidate?.host || null,
    seadex: candidateIsSeadex,
    sourceAnilistId: Number.isSafeInteger(sourceAnilistId) && sourceAnilistId > 0 ? sourceAnilistId : null,
    isPack: pack,
    verdict,
    // SeaDex's query is pinned to the AniList id, but the benchmark has not yet captured the
    // exact selected file. It is supporting provenance, never sufficient proof by itself.
    evidence: [
      sourceIdPinned ? 'source_id_pinned' : null,
      evidence?.kind,
      episodeEvidence
    ].filter(Boolean),
    matchedAlias: evidence?.alias || null,
    siblingAlias: sibling?.alias || null,
    statedTitleYears: releaseYears,
    statedSeason: Number.isFinite(statedSeason) ? statedSeason : null,
    statedEpisode: Number.isFinite(episode) ? episode : null,
    ...(fileEpisodes ? { statedEpisodes: fileEpisodes } : {}),
    episodeSpan: span || null,
    seasonSpan: seasonSpan || null,
    conflicts,
    uncertainties,
    // The head doubt is the name's own (`unqualifiedHeadClaim`): no pack or folder context settles it.
    ...(headDoubt === 'name' ? { nameDoubt: true } : {})
  }
}

export function normalizedInfoHash (value) {
  const hash = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40,64}$/i.test(hash) ? hash : null
}

function normalizedManifestFiles (manifest) {
  if (!Array.isArray(manifest?.files)) return []
  return manifest.files.map((file) => ({
    path: String(file?.path || file?.name || '').replace(/\\/g, '/'),
    length: Number(file?.length)
  }))
}

/**
 * The one listing reader. `works`: the work names a listing of several works lists, each as written, or null: each by its own name and
 * tags, joined by a spaced `+` or `&` outside any bracket (`[Grp] Show 2 [BD] + Show [BD]`, `Show (2014) & Show`; not `Show Collection
 * (S1 + S2 + Movie)`). A joiner a title, own or a related work's, is spelled whole across joins no works (`Kekkai Sensen & Beyond`, `Baka
 * & Test` for `Baka and Test`, `I''S + Pure`), unless the title has no joiner there and the text before it is a complete title itself
 * (`Shakugan no Shana + Second`). Kind words (`Show + OVA`), technical tags (`Dub[EN] & Sub[EN]`), bonus contents (`+ OST [MP3] ...`)
 * or credits alone are no work. `kindJoined`: an extra's line joining a name and a kind word (`Show X + OVA - 01`, `Show (TV+OVA) - 01`,
 * `Show, OVA - 01`, `Show ｜ SPECIAL - 01`, `Show・OVA - 01`: any of `+ & | , / ; ・` or a spaced `~`, the kind word bracketed or quoted
 * too) lists the name's work and its extras as one run, unless the name is the extra's own and no related work's (`Extra + Specials`).
 */
function readListing (segment, target) {
  const text = String(segment || '')
  const titles = [...allTargetTitles(target), ...relatedTitleList(target)]
  const complete = new Set(titles.map(listedWorkName))
  const whole = (member) => complete.has(listedWorkName(member)) || sharedNameIndex().has(`${foldAlnum(member)}|1|1`)
  const titleWords = titles.flatMap((title) => [[title, /\s[+&]\s/.test(title)], [String(title).replace(/\band\b/gi, ' '), /\band\b/i.test(title)]])
    .map(([title, joined]) => ({ joined, words: String(title).split(/[\s+&]+/).map(foldAlnum).filter(Boolean) }))
    .filter(({ words }) => words.length >= 2 && words.join('').length >= 5)
  const inTitle = (member, after) => titleWords.some(({ joined, words }) => (joined || !whole(member)) &&
    words.some((word, at) => at && foldAlnum(member).endsWith(words.slice(0, at).join('')) && after.startsWith(words.slice(at).join(''))))
  const chars = [...text.replace(/^\s*(?:\[[^\]]*\]\s*)+/, '')]
  const members = ['']
  let depth = 0
  for (const [i, char] of chars.entries()) {
    depth = Math.max(0, depth + ('([（【'.includes(char) ? 1 : ')]）】'.includes(char) ? -1 : 0))
    if (!depth && /[+&]/.test(char) && /\s/.test(chars[i - 1] || '') && /\s/.test(chars[i + 1] || '') &&
      !inTitle(members.at(-1), foldAlnum(chars.slice(i + 1).join('')))) members.push('')
    else members[members.length - 1] += char
  }
  const bare = (member) => member.replace(/\[[^\]]*\]/g, ' ')
  const lead = (member) => /^[^\p{L}]*(\p{L}+)/u.exec(bare(member))?.[1] || ''
  const names = [...new Set(members.filter((member) => !(NOTE_WORD.test(lead(member)) || PACKAGE_CONTENT_WORD.test(lead(member)) ||
    LEADING_CREDIT.test(bare(member).trim()) || (bare(member).match(/\p{L}+/gu) || []).every((word) => TECHNICAL_BRACKET_TOKEN.test(word))))
    .map(listedWorkName).filter((name) => /\p{L}{3}/u.test(name)))]
  // A path's folders end at a bare `/`; a spaced one joins. Bonus extras joined to the name with the extra's own kind word (`Show
  // (2010) - OVA + EXTRAS`) list the extra and its bonus cuts.
  const m = targetIsExtra(target) && /^((?:\s*\[[^\]]*\])*)(.*?)(?:\s*[+&|,/;・]|\s+~(?=\s))\s*[(["'“‘「『【〈《]?\s*(ova|oad|oav|ona|specials?|sp|extras?)s?\b/iu
    .exec(text.normalize('NFKC').replace(/_/g, ' ').split(/(?<!\s)\/(?!\s)/).at(-1))
  const ownKind = /^extras?$/i.test(m?.[3] || '') && OWN_FORMAT_WORD[formatOf(target)]
  const name = m ? m[2].replace(ownKind ? new RegExp(String.raw`[\s-]*${ownKind.source}\s*$`, 'i') : /$^/, '')
    .replace(ownKind ? /\s*\((?:19|20)\d{2}\)\s*$/ : /$^/, '').replace(/[\s([]*\bTV\s*$|[\s([]+$/iu, '').trim() : ''
  const written = (value) => writtenAs(value).replace(/\p{S}+/gu, '')
  const named = (list) => (list || []).some((title) => written(title) === written(name))
  return { works: names.length >= 2 ? names : null,
    kindJoined: /\p{L}/u.test(name) && (!named(allTargetTitles(target)) || relatedAny(target, (relation) => named(relation?.titles))),
    // A content listing (`2+OVA`, `S1 & S2`, the target's own titles masked out) says nothing of its folder's work (`neutral`) when a member
    // is the target's installment or own kind, nothing beyond its name, or anything else; `other` when each member is another
    // installment's count or another kind of work; null when nothing is listed.
    get listed () {
      const masked = maskLiteralTargetTitles(text, target)
      if (!/[+&]/.test(masked)) return null
      const ownKind = targetIsExtra(target) ? OWN_KIND_MARKER[formatOf(target)] : null
      return masked.split(/[+&]/).some((member) => {
        const words = member.replace(/[([]\s*(?:19|20)\d{2}\s*[)\]]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
        const count = /^(?:s|seasons?\s*|part\s*|cour\s*)?0*([1-9]\d?)(?:st|nd|rd|th)?(?:\s*seasons?)?$/i.exec(words)
        const numeral = /^(ii|iii|iv|v|vi)$/i.exec(words)
        if (count || numeral) {
          const value = count ? Number(count[1]) : ['ii', 'iii', 'iv', 'v', 'vi'].indexOf(numeral[1].toLowerCase()) + 2
          return value === (targetPart(target) && /part|cour/i.test(words) ? targetPart(target) : targetInstallment(target))
        }
        const kinds = bracketWords(words)
        return !(kinds.length && kinds.every((word) => WORK_KIND_WORD.test(word))) || (!!ownKind && kinds.every((word) => ownKind.test(word)))
      }) ? 'neutral' : 'other'
    } }
}
/** A listed work's name, or a file's name before its number, as written, without tags or kind words, plural ones too (`Show OVA [BD]`,
 * `Show OVAs` -> `show`). */
const listedWorkName = (name) => writtenAs(String(name).replace(/\[[^\]]*\]/g, ' ').replace(WORK_KIND, ' ').replace(BONUS_KIND, ' ')
  .replace(/\p{L}+/gu, (word) => WORK_KIND_WORD.test(word.replace(/s$/i, '')) || PACKAGE_CONTENT_WORD.test(word) ? ' ' : word))
// What a package holds beside its works: a soundtrack, scans, an artbook (`Show + NC OP & NC ED + OST [MP3]`).
const PACKAGE_CONTENT_WORD = /^(?:ost|osts|soundtracks?|bgm|mp3|flac|scans?|artbooks?|booklets?|cds?|fonts?|wallpapers?|illustrations?|music)$/i
const LEADING_CREDIT = new RegExp(String.raw`^(?:${CREDIT_LATIN}|ncop|nced|creditless|textless)\b`, 'i')
/**
 * A folder's work name without what trails it (`Show [Group]`, `Show BD [Group]`, `Show - Batch`,
 * `[Group] Show [720p].Mkv`, `Show (1-13) 720p`, `Show (Complete) v2`, `Show (Own Alias)`): a group
 * tag, encode words, a revision, a range or a stray extension qualify no work. An encode bracket
 * stays (the line reads it as such), as does one holding a year or what a related title adds.
 */
function folderWorkName (segment, target) {
  let name = String(segment || '').replace(/\.(?:mkv|mp4|avi|webm)$/i, '').trim()
  const own = new Set(allTargetTitles(target).map(foldAlnum))
  for (let previous; previous !== name;) {
    previous = name
    name = name.replace(/\s*\[([^[\]]*)\]$/, (all, inner) => /\b(?:19|20)\d{2}\b/.test(inner) || isTechnicalBracketContent(inner, target) ||
      bracketClaimsRelatedResidue(inner, target) ? all : '')
      // A parenthesis holding packaging (`(Complete)`, `(1-13)`) or an own alias names nothing more.
      .replace(/\s*\(([^()]*)\)$/, (all, inner) => /^\s*(?:complete|batch|\d{1,4}\s*[-~–]\s*\d{1,4})\s*$/i.test(inner) || own.has(foldAlnum(inner)) ? '' : all)
      .replace(/(?:\s+|\s*[-–—]\s*|(?<=[\])]))(?:batch|complete|bd(?:rip)?|blu-?ray|dvd(?:rip)?|v\d+|\d{3,4}p|hevc|av1|[hx]\.?26[45]|\d{1,3}\s*[-~–]\s*\d{1,3})$/i, '')
      // A group's signature after the tags (`[BluRay 1080p]~HR-DR`).
      .replace(/(?<=[\])])\s*~[A-Z][A-Za-z0-9+-]*$/, '').trim()
  }
  return name || String(segment || '')
}

// Words a folder holds that name no work: copy, source and encode words, seasons, parts, discs, volumes, counts.
const FOLDER_COPY_WORD = /^(?:\d+(?:st|nd|rd|th)?|s\d{1,2}|tv|raws?|videos?|subs?|subtitles?|episodes?|eps?|seasons?|part|cour|disc|disk|volumes?|vols?|4k|uhd|fhd|\d{3,4}p)$/i
// Copy and edition words a package name adds (`Show DC`, `Show Remastered`, `Show Complete - AVI`, `Show 1-24 unofficial batch`).
const PACKAGE_COPY_WORD = /^(?:dc|directors?|cut|remaster(?:ed)?|hd|sd|br|avi|ogm|xvid|divx|unofficial|official|incomplete|translated|aka|edition|dubbed|series|vol\d+(?:v\d)?|\d+v\d)$/i
const folderStandingCache = new WeakMap()
/**
 * What a folder inside a torrent (below its root) says of its files' work: `own` when it names the
 * target (`Show/`, `[Group] Show S2 [BD]/`); `neutral` when it names no work (copy words, a season,
 * part, disc or volume: `BD/`, `Season 2/`, `Disc 1/`), or only a head the target's own names run on
 * from that no related entry is titled; `other` for anything else: a related entry's title (`Show 2/`
 * beside the first season), a work of its own (`Shorts/`, `Theater/`), a name the target does not
 * answer to. An `other` folder never settles which work its files are, whatever words it uses.
 *
 * @returns {'own' | 'neutral' | 'other'}
 */
function folderStanding (segment, target, withBase = false) {
  let cache = folderStandingCache.get(target)
  if (!cache) folderStandingCache.set(target, cache = new Map())
  if (cache.has(segment)) return withBase ? cache.get(segment) : cache.get(segment).standing
  // A leading group tag, a scene name's closing group (`Show.S01.1080p.x265-GROUP`), the package's order (`1. Show/`,
  // `2. Show 2/`) or copy brackets (`(Unofficial Batch)`) name nothing.
  const named = folderWorkName(dropGroupTags(normalizeSeasonOrdinals(segment), target).replace(/^\s*\d{1,2}[.)]\s+/, '')
    .replace(/^([^\s]+\.[^\s]+)-[A-Za-z0-9]+$/, '$1'), target)
  const name = named
    .replace(/\s*[[(]([^\])]*)[\])]/g, (all, inner) => isTechnicalBracketContent(inner, target) ? ' ' : all).trim()
  const format = formatOf(target)
  // An extra's or a film's own kind of folder (`OVA/`, `Specials/`, `Extras/`, `Movies/`) holds it.
  const ownKind = targetIsExtra(target) ? WORK_KIND_WORD : OWN_KIND_MARKER[format]
  const words = bracketWords(name).filter((word) => !(FOLDER_COPY_WORD.test(word) || TECHNICAL_BRACKET_TOKEN.test(word) ||
    EDITION_BRACKET_TOKEN.test(word) || PACKAGING_WORD.test(word) || ownKind?.test(word)))
  const c = canonicalAlias(name)
  const titles = allTargetTitles(target)
  // A related entry's name that none of the target's catalog titles spells (`Show Season 2/` beside `Show Part 2`,
  // a synonym of whose is `Show S2`) is that entry's.
  const catalog = catalogNameList(target)
  const relatedName = !!c.base && !catalog.some((title) => ownershipKey(canonicalAlias(title)) === ownershipKey(c)) &&
    relatedAny(target, (relation) => titleAny(relation, (title) => ownershipKey(canonicalAlias(title)) === ownershipKey(c)))
  // (An extra's own kind word after the head names no other work: `Show OVA/` holds the OVAs of the head the extra's names run on from.)
  const h = targetIsExtra(target) ? canonicalAlias(bracketWords(name).filter((word) => !WORK_KIND_WORD.test(word)).join(' ')) : c
  const head = h.base.length >= 3 && h.season == null && h.part == null && !h.numeral && titles.some((title) => canonicalAlias(title).base.startsWith(h.base))
  // Named by the target, every word its own (`Show Web Shorts/` is another work's, whatever the name it starts with).
  const own = new Set([...titles, ...(target?.nativeTitles || [])].flatMap(titleWords))
  // What the folder adds to the target's own names, its season, part, disc or volume: nothing but copy tags
  // (`Arbor.S01.1080p.Blu-Ray.10-Bit.Opus2.0.H.265`) adds no work.
  const rest = maskLiteralTargetTitles(name, target).replace(/\b(?:S\d{1,2}|seasons?\s*\d{1,2}|\d{1,2}(?:st|nd|rd|th)\s+season|(?:part|cour|dis[ck]|vol(?:ume)?\.?)\s*\d{1,3})\b/gi, ' ')
    .replace(/\b([hx])\.(26[45])\b/gi, '$1$2').replace(/\b(Opus|FLAC|AAC|AC3|EAC3|DDP)(\d)/gi, '$1 $2')
    .replace(/\.(?!\d)|(?<!\d)\./g, ' ').replace(/(?:^|\s)[_-]+|[_-]+(?=\s|$)/g, ' ')
  const copyOnly = !/[\p{L}\p{N}]/u.test(rest) || isTechnicalBracketContent(rest, target)
  // A folder listing a package's contents (`R2 + R1/`, `S1 & S2/`) leaves them to their files. Under an exact-hash
  // binding of the work, a folder labelling the target's own season names it, whatever arc it describes (`Season 01 - Arc/`).
  const ownSeason = sourceBoundTargets.has(target) && String(explicitSegmentSeasons(name)) === String(benchmarkSeasonHint(target))
  // A count closing a head of the target's names (`Show 3/`, `Show 02/`, `Show 2nd Season/`) names that installment of the
  // franchise: the target's own only when it is the target's season or part, or an own title ends in it. Not an episode
  // label set off by a dash (`Show - 02/`, a single episode's folder).
  // So does one closing an own title stating a season of its own (`Show 2nd Season 3/`, `Show Season 3 IV/`).
  const count = /^(.*?[^\s\-–—])[\s._]+(0*[1-9]\d?|ii|iii|iv|vi|vii|viii|ix)$/i.exec(name)
  const closing = count && ((c.season == null && c.part == null && /\d/.test(count[2])) ||
    (!/[+&,~]$/.test(count[1]) && titles.some((title) => foldAlnum(title) === foldAlnum(count[1])))) ? count : null
  const n = closing ? { ...canonicalAlias(closing[1]), season: romanCount(closing[2]) } : c
  // A first part stating no season is the target's own unless the target is a later season of the name (`Show Part 1`
  // beside the second season `Show.`, whose name folds to the first's).
  const firstPartOther = n.part === 1 && n.season == null && targetPart(target) == null && targetInstallment(target) > 1
  // A volume's or disc's number (`Show Vol 5/`, `Show - Disc 2/`) counts a copy, not an installment.
  const counted = (n.season != null || n.part != null) && !/\b(?:vol(?:ume)?s?|dis[ck]s?|cd|dvd|bd)\.?\s*0*\d{1,3}(?:v\d)?$/i.test(name) && titles.some((title) => canonicalAlias(title).base === n.base) &&
    !(n.part != null ? n.part === (targetPart(target) ?? 1) && !firstPartOther : n.season === targetInstallment(target)) &&
    !titles.some((title) => { const t = canonicalAlias(title); return t.base === n.base && t.season === n.season && t.part === n.part })
  // A folder listing a package's contents (`R2 + R1/`, `S1 & S2/`) leaves them to its files, unless every member it counts
  // or kinds is another installment or another kind of work (`Show 2+OVA/` beside the first season, `Show 2&3/`).
  // (Read before encode brackets go: a title's own year bracket is part of its literal name.)
  const listed = readListing(named, target).listed
  const standing = relatedName || counted || listed === 'other' ? 'other'
    : ownSeason || (titleEvidence(name, target) && (copyOnly || words.every((word) => own.has(word) || GENERIC_TITLE_WORDS.has(word)))) ? 'own'
      : !words.length || copyOnly || head || listed ? 'neutral' : 'other'
  // A word beyond the target's own names makes the name another work's, unless it is copy or edition vocabulary (`DC`, `Remastered`,
  // `AVI`, `unofficial`) or a spelling of the target's own name (`Konnani` for `Konna ni`) no related work's title carries.
  const related = new Set(relatedTitleList(target).flatMap(titleWords))
  const ownRun = titles.map(foldAlnum).join('|')
  cache.set(segment, { standing, base: n.base, relatedName, counted: counted || listed === 'other', count: counted ? n.season ?? n.part : null,
    foreign: words.some((word) => !own.has(word) && !GENERIC_TITLE_WORDS.has(word) && !PACKAGE_COPY_WORD.test(word) && !DVD_REGION_TOKEN.test(word) &&
      (related.has(word) || !ownRun.includes(word))) })
  return withBase ? cache.get(segment) : standing
}

/** A name without its leading group tags (`[Group] Show`), an own title in brackets kept as the name (`[Oshi no Ko] 2`). */
function dropGroupTags (text, target) {
  const own = new Set(allTargetTitles(target).map(foldAlnum))
  return String(text || '').replace(/^(?:\s*(?:\[[^\]]*\]|【[^】]*】))+/, (lead) =>
    lead.replace(/\[([^\]]*)\]|【([^】]*)】/g, (all, a, b) => own.has(foldAlnum(a ?? b)) ? ` ${a ?? b} ` : '')).trim()
}

/**
 * A package's work name (its root folder or torrent name) read as a release name (`Show - 01-12 [BD]` names `Show`, the
 * first spelling where it lists several: `Show | Alias`), keeping what that reading would cut from the target's names: a
 * literal own title (`Fumetsu no Anata e 03` is no episode `e 03`), an own title in brackets (`[Oshi no Ko] III` is no
 * group tag) and a bracketed part or cour count after the name (`Show (Part 2)`, `Show [Cour 2]`).
 */
function packageWorkName (packageName, target) {
  const kept = []
  // An episode range the package states (`Show 01 - 05 [720p]`, `Show - Ep. 01 - 11`) is its contents, not part of its name.
  let text = dropGroupTags(spacedLine(packageName), target).replace(/\s*[[(]\s*((?:part|cour)\s*\d{1,2})\s*[)\]]/gi, ' $1')
    .replace(/(?:\s+[-–—])?(?:\s+(?:ep(?:isodes?|s)?\.?))?\s+\d{1,4}\s+[-~–]\s+\d{1,4}(?=$|\s*[[(]|\s+(?:END|FIN|Batch)\b)/i, ' ')
  for (const title of allTargetTitles(target).sort((a, b) => b.length - a.length)) {
    const words = title.match(/[\p{L}\p{N}]+/gu)
    if (!words || kept.length >= 20) continue
    text = text.replace(new RegExp(String.raw`(^|[^\p{L}\p{N}])(${words.join(String.raw`[^\p{L}\p{N}]+`)})(?=$|[^\p{L}\p{N}])`, 'iu'),
      (all, lead, name) => `${lead}Ownname${String.fromCharCode(97 + kept.push(name) - 1)}x`)
  }
  return releaseTitlePrefix(text).split(/\s+\|\s+/)[0].replace(/Ownname([a-t])x/g, (all, at) => kept[at.charCodeAt(0) - 97])
}

/**
 * The folder inside a torrent that leaves a file's work open (`folderStanding` 'other'), read from the
 * file outwards: a folder naming the target, or one stating the target's own season, settles every
 * folder above it (`Show/Season 2/`); a neutral one passes the question on. A folder repeating the release
 * group the file or the package leads with (`Lost Years/[Lost Years] Show - 01`) is the group's. Null when settled.
 *
 * @param {string} path the file's path below the torrent's root folder
 * @param {string | null} [packageName] the torrent's name
 */
export function unsettledFolder (path, target, packageName = null) {
  const season = benchmarkSeasonHint(target)
  const groups = [leafName(path), packageName].map((name) => foldAlnum(/^\s*\[([^\]]+)\]/.exec(String(name || ''))?.[1] || '')).filter(Boolean)
  for (const segment of foldersOf(path).reverse()) {
    const standing = groups.includes(foldAlnum(segment)) ? 'neutral' : folderStanding(segment, target)
    if (standing === 'other') return segment
    if (standing === 'own' || (season > 0 && String(explicitSegmentSeasons(segment)) === String(season))) return null
  }
  return null
}

/**
 * The line states, in its own spelling of the target's names (`ownSpelling`), the subtitle of an own title `Head: Subtitle` (eight
 * letters or more) that no related work's title holds.
 */
function namesOwnSubtitle (line, target) {
  const key = foldAlnum(ownSpelling(String(line || ''), target))
  const related = relatedTitleList(target).map(foldAlnum)
  return literalTitles(target).some((title) => {
    const m = /^(.*?\p{L}.*?)\s*[:：]\s+(?=\S)/u.exec(String(title))
    const subtitle = m && foldAlnum(String(title).slice(m[0].length))
    return !!subtitle && subtitle.length >= 8 && key.includes(subtitle) && !related.some((name) => name.includes(subtitle))
  })
}

// Words a subtitle needs more than to name a work of its own: articles, joiners and particles, and the words of a kind, a count or a cut.
const SUBTITLE_PLAIN_WORDS = new Set([...GENERIC_TITLE_WORDS, 'and', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'to', 'no', 'wo', 'wa',
  'ga', 'ni', 'de', 'e', 'oav', 'sp', 'picture', 'drama', 'chapter', 'edition', 'final', 'recap', 'omake', 'bonus', 'extra', 'extras',
  'mini', 'theater', 'theatre', 'gekijouban', 'gekijoban', 'tokubetsu', 'hen', 'prologue', 'epilogue', 'short', 'shorts', 'case', 'vol',
  'volume', 'act', 'story', 'stories'])
// The plain words that name a release made from another one (`Recap Special` is no `Special`, an `Omake` rides on its volume): a
// name states one only where an own title does. The forms a special itself takes (`Wedding Picture Drama` of `IS: Infinite Stratos 2
// - Infinite Wedding`, a short, a prologue) stay plain.
const SUBTITLE_KIND_WORDS = new Set(['recap', 'omake', 'bonus', 'extra', 'extras'])
// A release's first encode or source tag: the words after it are its copy's, no name's.
const SUBTITLE_TECH_WORD = /^(?:\d{3,4}[pi]|\d{3,4}x\d{3,4}|x26[45]|h26[45]|hevc|avc|aac\d*|flac|ac3|eac3|opus|dts|blu|bluray|bdrip|brrip|bdremux|bd|dvd|dvdrip|web|webrip|webdl|hdtv|remux|10bit|8bit|hi10p?|dual|multi|uncensored|censored|raw|raws)$/i
/** A title's words, folded and stemmed: lower case, a possessive or a plural `s` dropped (`Kingdom's`, `Miracles`). */
const subtitleWords = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/[’'`´]s\b/g, '').replace(/[’'`´]/g, '')
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((word) => /^\p{L}{4,}s$/u.test(word) && !/ss$/.test(word) ? word.slice(0, -1) : word)
// The separators cutting a title into its head and subtitles (`Head: Sub`, `Head - Sub`, `Head ~Sub~`, `Head (Sub)`).
const SUBTITLE_CUT = /\s*[:：]\s+|\s+[-–—~]\s*|\s*[~〜]\s*|\s*[(（)）]\s*/u
// The names one title lists side by side (`Show: Sub/ Other Name`, `Name | Other`): each a title of its own.
const TITLE_ALTERNATIVES = /\s+\/\s*|\s*\/\s+|\s*\|\s*/
// The words a subtitle may leave out or spell otherwise: articles, conjunctions, prepositions and particles.
const SUBTITLE_JOINERS = new Set(['a', 'an', 'the', 'and', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'to', 'no', 'wo', 'o', 'wa', 'ga', 'ni', 'de', 'e'])
// The doubts of a file's own name an own subtitle stated with its head settles: which work answers to the name it matched.
const SUBTITLE_SETTLES = new Set(['unproven_unqualified_head', 'unproven_alias_ownership'])

/**
 * The file name states a one-work target by its own title's subtitle (`Kara no Kyoukai 8 - Shuushou` of `Kara no Kyoukai: Shuushou`,
 * `Lupin III Fujiko's Unlucky Days (1999)` of `Lupin III: Ai no Da Capo - Fujiko's Unlucky Days`, `Digimon Adventure Tri - 01 - Reunion`
 * of `Digimon Adventure tri. Chapter 1: Reunion`): read in the target's own spelling (`ownSpelling`), up to its first encode or source
 * tag, square-bracketed tags and technical parentheses dropped,
 * - every word it states is a word of the target's own titles, past a joiner, a kind word fitting the target (`Special` of an OVA, `Movie` of a
 *   film) and a number one of its own titles states (`Chapter 8`, `Movie 32`), the target's absolute number, or 1;
 * - a year it states is the target's own;
 * - it states every word but the joiners of one own title's subtitle, its last part (`Fujiko's Unlucky Days`, not `Ai no Da Capo`;
 *   `New Testament Recap` with its `Recap`), eight letters or more past its plain words (five where the line states the number that
 *   title's head counts), and a distinctive word of a head;
 * - no related work's title holds that subtitle's words.
 * `context` (the file's folders and the torrent's name) may state the head the file leaves to them (`Mushoku Tensei S01P02+SP .../S01E24
 * [OVA]-Eris the Goblin Slayer` of `Mushoku Tensei: Jobless Reincarnation Cour 2 - Eris the Goblin Slayer`); the subtitle stays the
 * file's own. Under `anyNumber` a season-episode slot (`S01E24`) is one more number the file states.
 * A head and a kind word alone (`Show - Movie`), a subtitle of plain words (`Picture Drama`, `Mini Anime`), a word of no own title
 * (`Macross Delta - Passionate Walkure Picture Drama` for another picture drama), or a part before the last one (`ef - A Tale of
 * Melodies 01` of `ef ~ A Tale of Melodies - Recollections`: the series the special recalls) prove nothing.
 */
export function ownSubtitleNamed (path, target, { anyNumber = false, context = '' } = {}) {
  if (!target || !(formatOf(target) === 'MOVIE' || Number(target?.episodes) === 1) || Number(target?.nextEpisode) !== 1) return false
  const leaf = ownSpelling(spacedLine(leafName(path)).replace(/\.[a-z0-9]{2,4}$/i, ''), target)
  // A bracket's year stays (`(2005)`, `[1999]`): it states a version.
  const yearOnly = (inner) => /^\s*(?:19|20)\d{2}\s*$/.test(inner)
  const line = leaf.replace(/\[([^\]]*)\]|【([^】]*)】/g, (all, a, b) => yearOnly(a ?? b) ? ` ${a ?? b} ` : ' ')
    .replace(/[(（]([^()（）]*)[)）]/g, (all, inner) => !yearOnly(inner) && isTechnicalBracketContent(inner, target) ? ' ' : ` ${inner} `)
  const tokens = subtitleWords(line.replace(/\./g, ' '))
  const cut = tokens.findIndex((word) => SUBTITLE_TECH_WORD.test(word))
  const words = cut >= 0 ? tokens.slice(0, cut) : tokens
  if (!words.length) return false
  const own = allTargetTitles(target)
  // A plural kind word names several works (`Bakuretsu Tenshi Infinity Specials` of `Bakuretsu Tenshi: Infinity Specials`, beside the
  // one OVA `Bakuretsu Tenshi: Infinity`): never the one work, unless an own title states it so.
  const PLURAL_KIND = /(?:^|[^\p{L}])(specials|ovas|oads|onas|movies|films)(?![\p{L}])/iu
  const plural = PLURAL_KIND.exec(line)
  if (plural && !own.some((title) => new RegExp(`(?:^|[^\\p{L}])${plural[1]}(?![\\p{L}])`, 'iu').test(title))) return false
  const ownWords = new Set(own.flatMap(subtitleWords))
  const ownNumbers = new Set([1, Number(target?.absoluteEpisode), ...own.flatMap((title) => subtitleWords(title).filter((word) => /^\d+$/.test(word)).map(Number))])
  const kinds = { MOVIE: ['movie'], OVA: ['ova', 'special'], SPECIAL: ['ova', 'special'], ONA: ['ona', 'special'] }[formatOf(target)] || []
  const ownKinds = formatKinds(own.join(' '))
  const year = Number(target?.year)
  const numbers = []
  for (const word of words) {
    const number = /^(\d{1,4})(?:v\d)?$/.exec(word) || (anyNumber ? /^s\d{1,2}e(\d{1,4})(?:v\d)?$/.exec(word) : null)
    if (number) {
      const n = Number(number[1])
      if (number[1].length === 4 && n >= 1900 && n <= 2099) { if (n !== year) return false; continue }
      if (!ownNumbers.has(n) && !anyNumber) return false
      numbers.push(n)
      continue
    }
    const kind = formatKinds(word)
    if (kind.size) { if ([...kind].some((k) => !kinds.includes(k) && !ownKinds.has(k))) return false; continue }
    if (!ownWords.has(word) && (!SUBTITLE_PLAIN_WORDS.has(word) || SUBTITLE_KIND_WORDS.has(word))) return false
  }
  const stated = new Set(words)
  const headStated = new Set([...words, ...subtitleWords(ownSpelling(spacedLine(String(context || '')), target).replace(/\./g, ' '))])
  const distinctive = (text) => subtitleWords(text).filter((word) => !SUBTITLE_PLAIN_WORDS.has(word) && !/^\d+$/.test(word) && !formatKinds(word).size)
  const related = relatedTitleList(target).map((title) => new Set(subtitleWords(title)))
  // The catalog's titles as it spells them (`literalTitles`): a derived spelling cut short (`ef ~ A Tale of Melodies` of `... - Recollections`)
  // has no last part of its own.
  const cuts = literalTitles(target).flatMap((title) => String(title).split(TITLE_ALTERNATIVES)).map((title) => title.split(SUBTITLE_CUT).filter((part) => part.trim()))
  // A head the line states: of any own title (`Chuunibyou demo Koi ga Shitai! Ren` beside the English title's `The Rikka Wars`).
  if (!cuts.some((parts) => parts.length > 1 && distinctive(parts[0]).some((word) => headStated.has(word)))) return false
  return cuts.some((parts) => {
    if (parts.length < 2) return false
    const head = distinctive(parts[0])
    const headNumbers = subtitleWords(parts[0]).filter((word) => /^\d+$/.test(word)).map(Number)
    const least = numbers.some((n) => headNumbers.includes(n)) ? 5 : 8
    const last = parts.at(-1)
    const sub = distinctive(last).filter((word) => !head.includes(word))
    return sub.length > 0 && sub.join('').length >= least &&
      subtitleWords(last).every((word) => SUBTITLE_JOINERS.has(word) || /^\d+$/.test(word) || stated.has(word)) &&
      !related.some((words) => sub.every((word) => words.has(word)))
  })
}

/** Whether a listing and a file name each state one `SxxEyy` slot, the same one (`S00E01` and `.S00E01.`). */
function sameSeasonEpisodeSlot (listing, path) {
  const slots = (text) => [...String(text || '').replace(/_/g, ' ').matchAll(/(?:^|[^A-Za-z0-9])S(\d{1,2})\s*E(\d{1,3})(?!\d|-?E\d)/gi)]
    .map((m) => `${Number(m[1])}x${Number(m[2])}`)
  const listed = [...new Set(slots(String(listing || '').split(/\s+\|\s+/)[0]))]
  const named = [...new Set(slots(leafName(path)))]
  return listed.length === 1 && named.length === 1 && listed[0] === named[0]
}

/** The one video of a torrent's paths whose own name states the target's own subtitle (`ownSubtitleNamed`), else null: two videos
 * stating it, under any numbers (`anyNumber`), are the parts or copies of one work (`Unato Kessen - 01..03`, a film aired in three),
 * no single file of it. */
function soleOwnSubtitleVideo (paths, target) {
  const named = paths.filter((path) => isDeliveryVideoPath(path) && ownSubtitleNamed(path, target, { anyNumber: true }))
  // v80's film place, where the row's era has it (inspectionEra.js).
  return named.length === 1 && (ownSubtitleNamed(named[0], target) ||
    (inspectionEra().extraFileProof && ownSubtitleNamed(filmPlaceDropped(named[0], target), target))) ? named[0] : null
}

/**
 * A film's place among its franchise's films, its kind word before it (`Attack on Titan Movie 02 - Jiyuu no Tsubasa` among `Movie 01..04`
 * of a series box): no episode of the film's.
 */
export const FILM_PLACE = /(?:^|[^\p{L}\d])(?:movie|film|gekijouban)[\s.-]*0*\d{1,2}(?!\d)/iu

/** A film target's file path with its leaf's film place (`FILM_PLACE`) cut out, else the path as it is. */
export function filmPlaceDropped (path, target) {
  if (formatOf(target) !== 'MOVIE') return path
  const parts = String(path).split('/')
  const leaf = parts.at(-1).replace(/_/g, ' ')
  return FILM_PLACE.test(leaf) ? [...parts.slice(0, -1), leaf.replace(FILM_PLACE, ' ')].join('/') : path
}

/**
 * A file name naming the target's franchise: a head of an own or a related work's title (`Show` of `Show: Subtitle`, eight letters
 * or more folded) or such a title whole. A video beside an extra's own file naming none is no work of the package's (`Opaque.mkv`).
 */
export function namesFranchise (line, target) {
  const key = foldAlnum(ownSpelling(leafName(line), target))
  return [...allTargetTitles(target), ...relatedTitleList(target)].flatMap((title) => [title, /^(.*?\p{L}.*?)\s*[:：]\s+(?=\S)/u.exec(String(title))?.[1]])
    .map(foldAlnum).some((name) => name && name.length >= 8 && key.includes(name))
}

/** The root folder every path of a torrent's file list shares, else null. */
export function torrentRootFolder (paths) {
  const roots = new Set(paths.map((path) => String(path).includes('/') ? String(path).split('/')[0] : null))
  return roots.size === 1 && !roots.has(null) ? [...roots][0] : null
}

/** A season folder's work name, with a trailing run of encode tags after its `Sxx` dropped. */
function seasonFolderIdentity (value, target = null) {
  let title = String(value || '')
  const tail = /^(.*?\bS\d{1,2}\b)\s+(.+)$/i.exec(title)
  if (tail && isTechnicalBracketContent(tail[2], target)) title = tail[1]
  return title
}

/**
 * Read explicit season declarations from one file-path segment. This deliberately excludes
 * plain numbers and broad multi-season roots: only a nearest *single* directory label may
 * veto the selected file's season. That preserves valid `S01 + S02/Show S01E01` packs while
 * refusing the contradictory `S01 + S02/Season 02/Show S01E01` shape. `Season 1 & 2`, `Season 01 to 09`
 * (an archival pack root's spelling, which `releaseSeasonSpan` need not own) are one broad container.
 */
export function explicitSegmentSeasons (value) {
  const text = String(value || '')
  const seasons = new Set()
  const addSeason = (value) => {
    const season = Number(value)
    if (Number.isInteger(season) && season > 0 && season <= 99) seasons.add(season)
  }
  const addRange = (loValue, hiValue) => {
    const lo = Number(loValue)
    const hi = Number(hiValue)
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 1 || hi < lo || hi > 99) return
    for (let season = lo; season <= hi; season++) seasons.add(season)
  }
  const patterns = [
    /\bS0*(\d{1,2})(?=\s*(?:E\d{1,3}|[-–—:]|\b))/gi,
    /\b(?:seasons?|saison|stagione|temporada|staffel)\s*0*(\d{1,2})(?![.,]\d)\b/gi,
    /\b0*(\d{1,2})(?:st|nd|rd|th)\s+season\b/gi,
    /\b0*(\d{1,2})x0*\d{1,3}\b/gi
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      addSeason(match[1])
    }
  }
  // `Season 1 & 2` and `Season 1-2` are one broad container, not a single S01 folder.
  // Expand their literal span before deciding whether a directory makes an ownership claim.
  const span = releaseSeasonSpan(text)
  if (span) addRange(span.lo, span.hi)
  for (const match of text.matchAll(/\b(?:seasons?|saison|stagione|temporada|staffel)\s*0*(\d{1,2})\s*(?:[-–—+&]|to)\s*(?:(?:seasons?|saison|stagione|temporada|staffel)\s*)?0*(\d{1,2})\b/gi)) {
    addRange(match[1], match[2])
  }
  return [...seasons]
}

/**
 * Preserve every directory-level season declaration. A broad root may enumerate several
 * seasons and is neutral by itself, but any single-season child (or outer parent) is an
 * affirmative ownership claim. Scanning all levels prevents an inner `Season 01/` from
 * laundering an outer `Season 02/` directory in a repacked tree.
 */
function localPathSeasonContext (path) {
  const parts = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean)
  const basename = parts.at(-1) || ''
  const directories = []
  for (let index = 0; index < parts.length - 1; index++) {
    const seasons = explicitSegmentSeasons(parts[index])
    if (seasons.length) directories.push({ segment: parts[index], seasons })
  }
  if (!directories.length) return null
  return {
    // Retain the former nearest fields for readable reports, alongside the complete chain.
    ...directories.at(-1),
    directories,
    basenameSeasons: explicitSegmentSeasons(basename)
  }
}

function pathLocalSeasonVerification (path, target, published = null) {
  const context = localPathSeasonContext(path)
  if (!context) return { context: null, conflicts: [], uncertainties: [] }
  const wantedSeason = benchmarkSeasonHint(target)
  const conflicts = []
  const uncertainties = []
  // Multi-season directories describe a broad container, not an owner. Each single-season
  // directory is different: it asserts where the file belongs, regardless of nesting depth.
  // A folder naming the target by an own title's season (`Tokyo Ghoul re 2nd Season/` of `Tokyo Ghoul:re 2`) claims the target, whatever
  // season TVDB files it under; so does one stating the target's own part as a season (`Gate ... S2/` of `GATE ... Part 2`, TVDB's
  // season 1 numbered on) out before any serial sequel premiered (`partSeason`), as the release's own name does.
  const singleSeasonClaims = context.directories
    .filter((directory) => directory.seasons.length === 1 && ownTitleSeasonNamed(directory.segment, target) !== directory.seasons[0] &&
      !partSeason(target, directory.seasons[0], published))
    .map((directory) => directory.seasons[0])
  const claimedSeasons = [...new Set(singleSeasonClaims)]
  if (Number.isFinite(wantedSeason) && wantedSeason > 0 && claimedSeasons.some((season) => season !== wantedSeason)) {
    conflicts.push('wrong_path_season')
  }
  if (context.basenameSeasons.length === 1) {
    const basenameSeason = context.basenameSeasons[0]
    if (claimedSeasons.some((season) => season !== basenameSeason)) {
      conflicts.push('conflicting_path_season_labels')
    }
  }
  return { context, conflicts, uncertainties }
}

/**
 * File paths can contain a neutral container directory (`Video/`, `Subs/`) that is not part
 * of the release identity. Read both the full path and its basename: the basename can supply
 * clean target evidence, while the full path still gets to veto a stated wrong season.
 */
function verifyManifestFilePath (path, target, infoHash, opts = {}) {
  // As written: each reading below respells its own line (`ownSpelling`), and reads the group's listing by the line as written.
  const fullPath = sourceReleaseTypography(path, target, false)
  const basename = fullPath.split('/').pop() || fullPath
  // The torrent's top folder is its package name, read as the pack line it is; the file's own reading starts below it.
  const root = opts.rootFolder || opts.manifestName ? sourceReleaseTypography(opts.rootFolder || opts.manifestName, target, false) : null
  // A folder listing works (`readListing`: `Show 2 [BD] + Show [BD]/`) names no one of them: the file's reading leaves it out.
  const ownPath = (root && fullPath.startsWith(`${root}/`) ? fullPath.slice(root.length + 1) : fullPath).split('/')
    .filter((segment, i, all) => i === all.length - 1 || !readListing(segment, target).works).join('/')
  // A single year the folders above a file state is film-year proof for a file stating none (`Piano no Mori (2007) (BD)/Piano no
  // Mori (BD).mkv`); two or more (a `2007 + 2018` collection) name no single work, nor does a listing (`Show (2014) + Show/`).
  const directoryYears = [...new Set(foldersOf(fullPath).filter((segment) => !readListing(segment, target).works).flatMap(explicitTitleYears))]
  const contextOpts = directoryYears.length === 1 ? { ...opts, contextTitleYears: directoryYears } : opts
  const pathVerification = verifyBenchmarkCandidate(
    { title: ownPath, isPack: false, infoHash: infoHash || undefined },
    target, contextOpts
  )
  const basenameVerification = basename !== fullPath
    ? verifyBenchmarkCandidate({ title: basename, isPack: false, infoHash: infoHash || undefined }, target, contextOpts)
    : null
  const localSeason = pathLocalSeasonVerification(fullPath, target, opts.publishedAt ?? null)
  if (localSeason.context?.directories.some(directory => directory.seasons.length > 1) &&
      !localSeason.context.directories.some(directory => directory.seasons.length === 1) &&
      localSeason.context.basenameSeasons.length !== 1 && basenameVerification?.verdict !== 'verified') {
    // A container listing S01 + S02 cannot assign its bare episode 01 to either season: an independently proven basename or a
    // single-season owner is required; the full path's broad season span must not clear the basename's uncertainty.
    localSeason.uncertainties.push('unproven_path_season_context')
  }
  // A season folder and its file carry complementary facts, read together only when the basename is the same literal series base
  // or conventional SxxExx episode-title syntax; an arbitrary different work cannot borrow the folder.
  const directories = foldersOf(fullPath)
  // Video/Disc containers and season-only folders add no work name (season claims stay with localSeason). The videos of a torrent
  // listed without its folder (`S02E01 - Title.mkv` in `Show [BD]`) sit in the folder its name is.
  const parentSegment = [...directories].reverse().find(segment =>
    !/^(?:videos?|disc\s*\d+|cd\s*\d+|S\d{1,2}|Season\s*\d{1,2})$/i.test(segment.trim())) ||
    (!directories.length && opts.multiVideo && !opts.rootFolder && root ? root : undefined)
  // Scene encodes append the same release group to the folder after codec tags: that suffix is bound to the observed leading group,
  // never arbitrary text. A folder listing works names none of them: the file's own name says which.
  const parent = parentSegment && !readListing(parentSegment, target).works && seasonFolderIdentity(folderWorkName(parentSegment, target), target)
  // A file stating its season (`S02E01 - Title.mkv`) names the folder's work in that season (`Gantz/` of `GANTZ 2`).
  const fileSeason = /^S(\d{1,2})E\d{1,3}(?!\d)/i.exec(basename.replace(/^\s*\[[^\]]+\]\s*/, ''))?.[1]
  const parentIdentity = parent && (titleEvidence(parent, target) || (fileSeason && titleEvidence(`${parent} S${fileSeason}`, target)))
  const basenameKey = releaseIdentityKeyForTarget(basename, target)
  const episodeBasename = basename.replace(/^\s*\[[^\]]+\]\s*/, '')
  const sameBase = targetAliases(target).some(alias => alias.bodyStrong &&
    basenameKey === identityKeyForTarget(alias.body, target))
  const sourceBoundSameTitle = sourceBoundTargets.has(target) && parentIdentity?.kind === 'literal_alias' &&
    localSeason.context?.directories.some(directory => directory.seasons.length === 1 && directory.seasons[0] === benchmarkSeasonHint(target)) &&
    titleEvidence(basename, target)?.aliasKey === parentIdentity.aliasKey
  const episodeTitle = /^S\d{1,2}E\d{1,3}(?:(?:E|-E?)\d{1,3})*(?:\s*[-–—]\s*.+|\s*\[[a-f0-9]{8}\])?\.(?:mkv|mp4|webm)$/i.test(episodeBasename)
  // Number-only files are conventional inside an explicitly named single season: the target's frozen season or, with none, its own
  // installment (`targetInstallment`: 1 for a series with no serial prequel, `Love Between Fairy and Devil - Season 1/Episode -
  // 01.mkv` of the ONA). A target after a serial prequel with no frozen season takes no folder's season.
  const ownSeason = targetInstallment(target)
  const singleSeasonParent = parentIdentity?.kind === 'literal_alias' && ownSeason != null &&
    localSeason.context?.directories.some(directory => directory.seasons.length === 1 &&
      directory.seasons[0] === ownSeason) &&
    !localSeason.conflicts.length
  // `Episode 12.mkv` (`Episode - 12.mkv`, `Ep 12.mkv`, `E12.mkv`, `#12.mkv`) under a folder naming the target with no
  // season of its own is named by that folder.
  const label = /^(?:Episode|Ep\.?|E|#)\s*(?:[-–—]\s*)?(?=\d)/i
  const numberedFile = (singleSeasonParent || (parentIdentity?.kind === 'literal_alias' && !localSeason.context && label.test(episodeBasename))) &&
    /^(?:(?:Episode|Ep\.?|E|#)\s*(?:[-–—]\s*)?)?(\d{1,3})(?:v\d+)?(?:\s*\[[a-f0-9]{8}\])?\.(?:mkv|mp4|webm)$/i.exec(episodeBasename)
  const labelledEpisodeTitle = (sourceBoundTargets.has(target) || singleSeasonParent) && parentIdentity?.kind === 'literal_alias' &&
    !bracketNamesSeparateWork(basename) &&
    !localSeason.context?.directories.some(directory => directory.seasons.length > 1) &&
    /^(?:Episode\s+)?(\d{1,3})(?:\s*[-–—]\s+|\.\s+).+\.(?:mkv|mp4|webm)$/i.exec(episodeBasename)
  const requestedFileEpisode = statedFileEpisodes(basename)?.find(episode => allowedSearchEpisodes(target).includes(episode))
  const fileEpisode = numberedFile ? Number(numberedFile[1]) : labelledEpisodeTitle ? Number(labelledEpisodeTitle[1]) :
    requestedFileEpisode ?? statedEpisode(basename, target)
  // The season joins the folder's name, before its copy tags (`Show [BD] S2` would read as a count after a bracket).
  const contextualParent = singleSeasonParent && !Number.isFinite(seasonTokenFromReleaseTitle(parent))
    ? `${parent.replace(/(?:\s*\[([^\]]*)\])+\s*$/, (all) => [...all.matchAll(/\[([^\]]*)\]/g)].every((m) => isTechnicalBracketContent(m[1], target)) ? '' : all)} S${ownSeason}`
    : parent
  // A file stating its season and episode (`S02E01 - Title.mkv`) under a folder naming the work alone keeps its season.
  const fileSeasonEpisode = episodeTitle && !singleSeasonParent && /^S(\d{1,2})E(\d{1,3})(?!\d)/i.exec(episodeBasename)
  const contextualLine = fileSeasonEpisode ? `${parent} S${fileSeasonEpisode[1].padStart(2, '0')}E${fileSeasonEpisode[2].padStart(2, '0')}.mkv` : `${contextualParent} - ${fileEpisode}.mkv`
  // A file its own name proves nothing of, named by a head of the folder's own name (`Show Black/[Grp] Show - 01.mkv`), is named by
  // the folder.
  const words = (text) => dropGroupTags(text, target).normalize('NFKC').toLocaleLowerCase('en-US').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const head = parentIdentity?.kind === 'literal_alias' && ![pathVerification, basenameVerification].some((reading) => reading?.verdict === 'verified') &&
    words(nameBeforeEpisode(basename))
  const headOfParent = !!head?.length && head.length < words(parent).length && head.every((word, i) => word === words(parent)[i]) &&
    !relatedTitleList(target).some((title) => foldAlnum(title) === head.join(''))
  const contextualVerification = parentIdentity && (sameBase || sourceBoundSameTitle || episodeTitle || labelledEpisodeTitle || numberedFile || headOfParent) && Number.isInteger(fileEpisode)
    ? verifyBenchmarkCandidate({ title: contextualLine, isPack: false, infoHash }, target, { ...opts, contextualReading: true, groupLine: basename })
    : null
  const readings = [pathVerification, basenameVerification, contextualVerification].filter(Boolean)
  // Which work owns the file's name is settled by a folder only when the folder states what the name lacks: a later
  // season, or a work name of its own (`Show Brotherhood/Show - 03.mkv`). A folder repeating the file's name
  // (`[Grp] Show 1-3 (BD)/[Grp] Show - 02.mkv`), or the target's own season joined to it, settles the head only.
  const folderOwnsName = contextualVerification?.verdict === 'verified' &&
    (contextualVerification.statedSeason > 1 || releaseIdentityKeyForTarget(parent, target) !== basenameKey)
  const conflicts = [...new Set([
    ...readings.flatMap((reading) => reading.conflicts || []),
    ...localSeason.conflicts
  ])]
  // A directory's E01-E12 span proves package coverage, never which generic file was selected. Check the basename's own number even
  // when that range remains in the complementary title reading used above. A prologue key a group numbers `00` (`prologueFirstKey`)
  // is the key itself (`[FFF] Show - 00` beside `- 01..12`).
  if (contextualVerification && !allowedSearchEpisodes(target).includes(fileEpisode) && !(fileEpisode === 0 && prologueFirstKey(target))) {
    conflicts.push('wrong_episode')
  }
  // A sample is affirmative evidence of a preview, even when its series and episode labels are otherwise exact. Keep title-owned words
  // (e.g. Shomin Sample) intact; only an additional sample label in the immutable path vetoes full-episode proof.
  const sampleContext = fullPath.split('/').some((segment) => {
    let remaining = segment
    for (const title of allTargetTitles(target).filter((title) => /\bsamples?\b/i.test(title))) {
      const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      remaining = remaining.replace(new RegExp(escaped, 'gi'), ' ')
    }
    return /\bsamples?\b/i.test(remaining)
  })
  if (sampleContext) conflicts.push('sample_instead_of_episode')
  // `..` or `.` is no folder of the torrent: such a path escapes or aliases its tree.
  if (fullPath.split('/').some(segment => segment === '..' || segment === '.')) conflicts.push('unsafe_path_segment')
  // A folder inside the torrent naming another kind of work (`OVA/`, `Side Story/`) holds that work's files. `SP/` and `SPs/` hold
  // specials as `Specials/` does, `OP/` and `ED/` the credits.
  if (foldersOf(ownPath).some(segment => unownedWorkKind(segment, target) || (/^\s*(?:SPs?|OP|ED)(?:[\s._-]*\d+)?\s*$/i.test(segment) && !targetIsExtra(target)))) conflicts.push('work_kind_in_path')
  const uncertainties = [...new Set([
    // The folder naming the file's work with what the file's own name leaves out (`Show - S1 -
    // Batch/Show - 12.mkv`, `Show 2nd Season/Show - 03.mkv`) answers the head and ownership questions the
    // file's name alone raises; a doubt of the name's own only where the folder states a later season. Not an extra's
    // ownership (the parent's lone episode in the extra's package stays the parent's).
    ...readings.flatMap((reading) => (reading.uncertainties || []).filter((warning) =>
      !((warning === 'unproven_unqualified_head' || (warning === 'unproven_alias_ownership' && folderOwnsName && !targetIsExtra(target))) &&
        contextualVerification?.verdict === 'verified' && (!reading.nameDoubt || contextualVerification.statedSeason > 1)))),
    ...localSeason.uncertainties,
    // An extra's file in a folder of notes is the extra's own only by a name stating its kind in a franchise's package
    // (`Show [BD]/Extras/Show OVA - 01`); in the extra's own package such a folder holds what came beside it (`Bonus/`).
    ...((targetIsExtra(target) ? ['name', 'folder'].includes(extraNotedPath(ownPath, target)) &&
      !(extraNotedPath(ownPath, target) === 'folder' && pathNamesOwnExtraKind(ownPath, target) && !(root && pathNamesOwnExtraKind(root.replace(/[+&]\s*\S+/g, ' '), target)))
      : extraMarkedPath(fullPath, target)) ? ['unproven_extra_marker'] : []),
    // A numbered grouping folder inside the torrent (`Part 2/`, `Cour 2/`, `Arc 3/`) holds that part, as a `Season 2/` folder holds
    // that season: its files restart or number on, either way not this target's unless it is that part.
    ...(foldersOf(ownPath).some((segment) => groupingFolderNumber(segment) > 1 && groupingFolderNumber(segment) !== targetPart(target))
      ? ['unproven_grouping_folder'] : [])
  ])]
  // A folder inside the torrent that names neither the target nor nothing at all (`Bonus/`, `Shorts/`,
  // `Show 2/` beside the first season, `R2 BD/` beside the related `Show R2`) leaves its files' work open.
  // Not an extra's file whose own name states an own title's subtitle no related work's title holds (`Kuroko No Basket OVA/… OVA Would
  // You Like To Chat`, the folder the sibling special's name too): its name says which of the folder's works it is (a series' subtitle is
  // its whole name, which says nothing of the folder's work). Unless a video in another
  // folder of the package states an own subtitle too (`Show Fourth Stage/… - 01`, `Side Episodes/Show Fourth Stage - 05`): the series' own
  // name then, which says nothing of which of its folders' works the file is.
  if (unsettledFolder(ownPath, target, opts.manifestName) != null && !(targetIsExtra(target) && basenameVerification?.verdict === 'verified' &&
    namesOwnSubtitle(basename, target) && !opts.subtitleElsewhere?.(path))) {
    uncertainties.push('unproven_path_context_identity')
  }
  const titledEpisode = sourceBoundTargets.has(target) && /^(.*?)\s+[-–—]\s*\d{1,3}(?:v\d+)?\s+[-–—]\s+.+\.(?:mkv|mp4|webm)$/i.exec(basename)
  if (titledEpisode && sourceBoundOriginalTargets.get(target)?.sharedAliases.has(foldAlnum(releaseIdentityHeadline(titledEpisode[1])))) {
    // Neither a source-bound root nor a stripped descriptive suffix disambiguates
    // a filename whose literal work name is shared by another catalog installment.
    uncertainties.push('unproven_episode_subtitle_file_identity')
  }
  const verified = readings.find((reading) => reading.verdict === 'verified') || null
  return {
    verdict: conflicts.length ? 'contradicted' : (verified && !uncertainties.length ? 'verified' : 'ambiguous'),
    pathVerification,
    basenameVerification,
    contextualVerification,
    localSeasonContext: localSeason.context,
    conflicts,
    uncertainties
  }
}

/**
 * Whether a file name is a short form of a torrent's name (`[Judas] Yofukashi - S02E04.mkv` of `[Judas] Yofukashi no Uta (Call of
 * the Night) - S02E04 [1080p]`): the same group tag, a head whose words open the name's head, and the same number after the dash.
 * Not a head another work answers to (`Show - 05.mkv` in `Show Sequel - 05`, `Show` the related first season).
 */
function shortFormOf (path, name, target) {
  const read = (line) => /^(\[[^\]]*\])?\s*(.+?)\s+-\s+(S\d{1,2}E\d{1,4}|\d{1,4})(?=v\d|[\s.[(]|$)/i.exec(spacedLine(line))
  const words = (head) => head.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const file = !String(path).includes('/') && read(path); const torrent = read(name)
  if (!file || !torrent || String(file[1]) !== String(torrent[1]) || file[3].toLowerCase() !== torrent[3].toLowerCase()) return false
  const short = words(file[2]); const long = words(torrent[2])
  return short.length > 0 && short.length < long.length && short.every((word, i) => word === long[i]) &&
    !ownershipReadings(file[2]).some((c) => (sharedNameIndex().get(ownershipKey(c)) || []).some((row) => row.id !== Number(target?.anilistId))) &&
    !relatedTitleList(target).some((title) => foldAlnum(title) === foldAlnum(file[2]))
}

/** The number a grouping folder's label gives it (`Part 2`, `Cour 02`, `Arc 3`), else null. */
const groupingFolderNumber = (segment) => Number(/(?:^|[\s_[(-])(?:part|cour|arc)[\s_.-]*0*(\d{1,2})(?=$|[\s_\])-])/i.exec(String(segment || ''))?.[1]) || null

/** A package title may name a sibling while genuinely contain more than one season. */
export function onlySiblingConflicts (verification) {
  const conflicts = Array.isArray(verification?.conflicts) ? verification.conflicts : []
  return conflicts.length > 0 && conflicts.every((conflict) => /^wrong_sibling(?::\d+)?$/.test(conflict))
}

/** A broad pack is not itself proof, but it is the only scope in which a sibling can coexist. */
export function multiSeasonPackCoversTarget (verification, target) {
  const wantedSeason = benchmarkSeasonHint(target)
  const span = verification?.seasonSpan
  const extrasBundle = /\+\s*(?:OVAs?|OADs?|specials?)\b/i.test(verification?.title || '') &&
    verification?.statedSeason === wantedSeason && ['TV', 'TV_SHORT'].includes(target?.format)
  // A pack naming the target and, joined after it, a related work (`Show [BD] + Show (Note)`) bundles both works.
  const joined = String(verification?.title || '').split(/\s\+\s/)
  const namedBundle = joined.length === 2 && titleEvidence(joined[0], target)?.kind === 'literal_alias' && !titleEvidence(joined[1], target) &&
    bracketMatchesRelatedTitle(joined[1], target)
  return Number.isFinite(wantedSeason) && wantedSeason > 0 && (namedBundle || (!!verification?.isPack &&
    (extrasBundle || (Number.isFinite(span?.lo) && Number.isFinite(span?.hi) && span.lo < span.hi &&
    wantedSeason >= span.lo && wantedSeason <= span.hi))))
}

/**
 * A provider path may choose a file, but it cannot manufacture file identity. This asks for
 * both facts: one raw, path-confirmed selected file and literal target/season/episode proof
 * from that file name itself.
 */
function selectedFileIndependentlyProvesTarget (file, target) {
  const wantedSeason = benchmarkSeasonHint(target)
  const allowed = new Set(allowedSearchEpisodes(target).filter((n) => Number.isFinite(n) && n >= 0))
  if (!Number.isFinite(wantedSeason) || wantedSeason < 1 || !allowed.size) return false
  const readings = [file?.verification?.pathVerification, file?.verification?.basenameVerification].filter(Boolean)
  return readings.some((reading) =>
    reading.verdict === 'verified' &&
    !!reading.matchedAlias &&
    Number(reading.statedSeason) === wantedSeason &&
    Number.isFinite(reading.statedEpisode) && allowed.has(Number(reading.statedEpisode))
  )
}

/**
 * Resolve a headline-only sibling contradiction only with stronger, immutable file evidence.
 * This is intentionally narrower than a title override: a wrong season, a wrong file path,
 * a whole-pack selection, multiple selected videos, or a generic provider hint still vetoes.
 */
function resolvedPackageSiblingConflicts (candidateVerification, manifestVerification, selectedVideo, target, opts = {}) {
  if (opts.wholePackFallback) return []
  // Direct selection has the same immutable filename proof as a confirmed provider
  // hint. A hint is not a prerequisite; when used, it must still be path-confirmed.
  if (opts.usedFileIndexHint && opts.fileIndexHintStatus !== 'path_confirmed_video_index') return []
  if (selectedVideo.length !== 1 || !selectedFileIndependentlyProvesTarget(selectedVideo[0], target)) return []
  const scoped = [candidateVerification, manifestVerification]
    .filter((verification) => Array.isArray(verification?.conflicts) && verification.conflicts.length)
  if (!scoped.length || !scoped.every((verification) =>
    onlySiblingConflicts(verification) && multiSeasonPackCoversTarget(verification, target)
  )) return []
  return scoped.flatMap((verification) => verification.conflicts)
}

/**
 * A movie cannot be fulfilled by one episode from a serialized release of that work.
 * The work name (and even a catalog work ID) may be identical for the film and its TV
 * adaptation. Check the actual file tree after selection, while preserving collections
 * whose individual files explicitly identify separate numbered films.
 */
function selectedMovieComponentOnly (target, manifestName, files, selectedFileIndexes) {
  if (formatOf(target) !== 'MOVIE') return false
  const videos = files.map((file, index) => ({ ...file, index })).filter(file => isVideoFilePath(file.path))
  if (videos.length < 3) return false
  const numbered = videos.map(file => {
    // A place in the package before the film's own full title (`02. Show: Film`) numbers no episode (`listPositionDropped`).
    const basename = listPositionDropped(leafName(file.path), target,
      { placeRun: placesNumberEpisodes(videos.map((video) => video.path), file.path) }).replace(/\.[^.]+$/, '')
    const match = basename.match(/(?:^|[\s_.-])(?:S\d{1,2}E|E|Ep(?:isode)?[\s_.-]*)?0*(\d{1,3})(?:v\d+)?(?=[\s_.\-(\[]|$)/i)
    return { basename, episode: match ? Number(match[1]) : null }
  })
  const numbers = new Set(numbered.map(file => file.episode).filter(Number.isInteger))
  if (![1, 2, 3].every(number => numbers.has(number))) return false
  const selectedVideos = selectedFileIndexes.filter(index => videos.some(file => file.index === index))
  if (!selectedVideos.length || selectedVideos.length === videos.length) return false
  const selectedNumbered = selectedVideos.map(index => numbered[videos.findIndex(file => file.index === index)])
  if (!selectedNumbered.some(file => Number.isInteger(file?.episode))) return false
  // A file whose own name holds a film's whole title, the target's or a related film's (`07 Kara No Kyoukai - Satsujin Kousatsu
  // (Kou)-8`, `City Hunter the Movie 01 - .357 Magnum`), is that film, whatever place number it carries: a film component, not an
  // episode. Not a title another related work (the TV series, an OVA) holds too (`City Hunter - 001` of `City Hunter`), nor one
  // most of the package's videos spell (`Princess Forest - 01` to `- 04`: the film's parts, each named by the film).
  const otherKeys = relatedOf(target).filter(relation => formatOf(relation) !== 'MOVIE').flatMap(relation => relation?.titles || []).map(foldAlnum)
  const videoKeys = numbered.map(file => foldAlnum(file.basename))
  const filmKeys = [...new Set([...allTargetTitles(target), ...relatedOf(target).filter(relation => formatOf(relation) === 'MOVIE').flatMap(relation => relation?.titles || [])]
    .map(foldAlnum))].filter(key => key.length >= 6 && !otherKeys.some(other => other.includes(key)) &&
    videoKeys.filter(name => name.includes(key)).length * 2 < videoKeys.length)
  const namesFilm = (basename) => { const key = foldAlnum(basename); return filmKeys.some(film => key.includes(film)) }
  // The target's own title as the listing verifier reads it, past a heading (`City Hunter the Movie 01 - .357 Magnum`).
  const ownFilm = (path) => {
    const reading = verifyBenchmarkCandidate({ title: leafName(path), isPack: false }, target)
    return reading.verdict !== 'contradicted' && reading.evidence.includes('literal_alias') && filmKeys.includes(foldAlnum(reading.matchedAlias || ''))
  }
  // So is the one video stating the target's own subtitle with its head (`soleOwnSubtitleVideo`: `Digimon Adventure Tri - 01 - Reunion` in a
  // box of the six; not `Unato Kessen - 01` beside its `- 02` and `- 03`).
  if (selectedVideos.every((index, i) => selectedNumbered[i] && (namesFilm(selectedNumbered[i].basename) || ownFilm(files[index].path) ||
    soleOwnSubtitleVideo(videos.map((video) => video.path), target) === files[index].path))) return false
  const filmCollection = /\b(?:all\s+movies?|(?:complete\s+)?movies?\s+series|complete\s+movies?|movies?\s+\d+\s*[-–~]\s*\d+|film\s+collection|movie\s+collection)\b/i.test(manifestName || '')
  const separatelyNamedFilms = numbered.every(file => /\b(?:movie|film)\s*[-_.]?\s*(?:0*[1-9]|[IVX]+)\b/i.test(file.basename) || namesFilm(file.basename))
  return !(filmCollection && separatelyNamedFilms)
}

/** A complete S01 run bound by the torrent's exact native work ID can identify
 * season one for a primary ONA whose catalog entry has no external season hint. */
function nativePrimaryOnaFirstSeasonRun (target, reference, manifest) {
  if (String(target?.format).toUpperCase() !== 'ONA' || targetIsExtra(target) ||
      Number(target?.seasonHint) > 0 || Number(target?.extrasParentSeasonHint) > 0 ||
      targetPart(target) > 1 ||
      reference?.proof?.status !== 'matched' ||
      reference.proof.version !== ANIMETOSHO_CATALOG_REFERENCE_VERSION) return false
  const episodes = Number(target?.episodes)
  if (!Number.isInteger(episodes) || episodes < 2 || episodes > 200) return false
  if (allTargetTitles(target).some(title => {
    const season = seasonTokenFromReleaseTitle(title)
    return Number.isInteger(season) && season > 1
  })) return false
  const videos = (manifest?.files || []).filter(file => isVideoFilePath(file?.path || file?.name || ''))
  if (videos.length !== episodes) return false
  const numbered = videos.map(file => {
    const basename = leafName(file?.path || file?.name)
    return Number(/\bS0*1E0*(\d{1,3})\b/i.exec(basename)?.[1])
  })
  return numbered.every(Number.isInteger) &&
    numbered.length === new Set(numbered).size &&
    numbered.every(number => number >= 1 && number <= episodes)
}

/**
 * The one selected video (a torrent's only one, or one file of a pack) of a torrent whose exact-hash row files it under the target's own
 * base work (`prequelAssignment`: a TV sequel's sole TV prequel, an extra's or a film's sole TV parent): the row says the bytes are that
 * franchise's, no homonym's, not which of its works, so the file's own name must say it, with no catalog binding, its readings clean:
 * - a TV sequel (no split-cour part): its reading verified and its number the installment's (`installmentNumberingSettled`), naming it
 *   by an own primary title with no season the prequel's titles do not hold (a synonym may be a franchise name the prequel's relation
 *   titles omit), or stating the later season its own catalog titles spell and the prequel's do not (a group's bare `S02` beside a
 *   franchise head is a numbering claim);
 * - an extra, clean but for its own doubt (`unproven_extra_identity`) and, for a one-episode extra, the missing number: a literal own
 *   title the base and no related work answers to (`Show: Subtitle`), or one with the extra's own kind word the line states alone (`Show
 *   2 - OVA`) where the base has no other extra out by the line (of the extra's year, when the line states it).
 * Returns the file's verification with that doubt settled, else null.
 */
function baseFiledNamed (target, verification, baseId, published, rebound, siblings = []) {
  const serial = ['TV', 'TV_SHORT'].includes(formatOf(target))
  // A TV sequel's file whose own name says which installment it is answers the doubt its folder's name raises of whose name it bears
  // (`Show S1 + S2/`).
  const clean = (item, own = serial ? null : 'unproven_extra_identity') => item && !item.conflicts?.length && item.uncertainties.every((doubt) => doubt === own)
  // A TV sequel's file doubted beyond its own clean name (its folder's, the head's: `Show S1 + S2/Show S2 - 01`), its reading by no
  // more than its folder or a bonus number (`Show S2 - 13`), is read bound to the target's native identity (`rebound`): the row names
  // the franchise, the bound name the installment.
  const read = (item) => item?.basenameVerification || item?.pathVerification
  const unbound = read(verification)
  if (serial && !(clean(verification, 'unproven_alias_ownership') && clean(unbound))) verification = unbound && !unbound.conflicts.length &&
    unbound.uncertainties.every((doubt) => /^unproven_(?:path_context_identity|bonus_episode_number)$/.test(doubt)) ? rebound() : null
  const readings = serial ? [read(verification)] : [verification?.pathVerification, verification?.basenameVerification].filter(Boolean)
  const wanted = benchmarkSeasonHint(target)
  const base = relatedOf(target).find((relation) => relation.id === baseId)
  if (!base || !clean(verification, serial ? 'unproven_alias_ownership' : undefined) || !readings.every((reading) => clean(reading)) ||
    (serial && (readings[0].verdict !== 'verified' || targetPart(target) > 1))) return null
  const prequelTitles = relatedOf(target).filter((relation) => relation.relationType === 'PREQUEL').flatMap((relation) => relation.titles || [])
  // TVDB numbers the target on within a season, after an earlier work's episodes (`mappedEpisode` past the key). Without TVDB's
  // numbering a later cour and a new season read alike (`S3 - 01` of San no Sara at Tootsuki Ressha-hen), so a TV sequel is not named.
  if (serial && (target.mappedEpisode == null || !Number.isFinite(Number(target.mappedEpisode)) || !Number.isFinite(Number(target.nextEpisode)))) return null
  const later = target.mappedEpisode > target.nextEpisode
  const named = readings.some((reading) => {
    if (serial) {
      const primary = [target.title, target.english, target.displayTitle].filter(Boolean)
      const aliasKey = foldAlnum(reading.matchedAlias || '')
      const own = (primary.length ? primary : (target.rawSearchTitles || []).slice(0, 1)).some((title) => foldAlnum(title) === aliasKey) && canonicalTitle(reading.matchedAlias)
      // The season the line states, else the one the own catalog title it names carries (`Show 2 - 01`, `Show II - 01`), never a
      // generated `<head> Season N`.
      const carried = (literalTitles(target).includes(reading.matchedAlias) && canonicalTitle(reading.matchedAlias).season) || null
      const season = reading.statedSeason ?? carried
      // Numbered on so, only its own primary title numbers it from 1 (an English title may name the broadcast season holding it:
      // `Pokémon BW: Adventures in Unova` over Season 2 and Episode N), and a season it shares names the earlier work (`S3 - 01`).
      return installmentNumberingSettled(target, reading.statedEpisode, reading.statedEpisodes || null, reading.episodeSpan) &&
        ((own && [null, wanted].includes(season) && !(later && aliasKey !== foldAlnum(target.title || '')) &&
          !prequelTitles.some((title) => canonicalTitle(title).base === own.base)) ||
          // A season TVDB numbers past the stated one is a later installment the group counts its own way (`Gintama S02E01` is the
          // prequel's episode 50, Gintama' is TVDB's S5). Numbered on within a season, only a TVDB season before the stated one leaves
          // it the target's (an unknown TVDB season, or the same one, is the earlier cour's).
          (wanted >= 2 && season === wanted && !(later && !(Number(target.mappedSeason) < wanted)) && !(Number(target.mappedSeason) > wanted) && !reading.seasonSpan &&
            !prequelTitles.some((title) => aliasDeclaresSeason(title, wanted)) && (carried === wanted ||
            catalogAliases(target).some((alias) => aliasDeclaresSeason(alias.title, wanted) || stripSeasonWords(alias.title).season === wanted))))
    }
    const own = canonicalAlias(reading.matchedAlias).base
    const keyed = reading.evidence.includes('stated_episode') ? reading.statedEpisode === Number(target.nextEpisode)
      : !reading.evidence.includes('pack_without_parseable_span') && Number(target.episodes) === 1 && Number(target.nextEpisode) === 1
    if (!keyed || !reading.evidence.includes('literal_alias') || !literalTitles(target).includes(reading.matchedAlias)) return false
    if (!reading.uncertainties.length && !relatedAny(target, (relation) => titleAny(relation, (title) => canonicalAlias(title).base === own))) return true
    const years = explicitTitleYears(reading.title)
    const kinds = [...formatKinds(reading.title)]
    // The kind word names the one extra only when no other video of the torrent bears it (`Special 01` beside `Special 02`, `03`).
    return kinds.length === 1 && kinds[0] === formatOf(target).toLowerCase() && !siblings.some((name) => formatKinds(name).has(kinds[0])) &&
      Array.isArray(base.extras) && !base.extras.some((extra) => Number(extra.id) !== Number(target.anilistId) && !premieredAfter(extra, published) &&
        !(years.includes(Number(target.year)) && Number(extra.year) !== Number(target.year)))
  })
  const settle = (reading) => reading && (serial ? reading : { ...reading, verdict: 'verified', uncertainties: [],
    evidence: [...reading.evidence.filter((value) => value !== 'missing_explicit_episode'), 'catalog_base_work_extra_name'] })
  return named ? { ...verification, verdict: 'verified', uncertainties: [], pathVerification: settle(verification.pathVerification),
    basenameVerification: settle(verification.basenameVerification) } : null
}

/**
 * Whether lines that proved the target by its file state the target's own production year or own kind of work beside its names
 * (`[KaiDubs] Lupin III Part V - OVA - Is Lupin Still Burning?` for the 2018 OVA Anime Tosho files under Part V; `(2023) (Season 2 |
 * Part 01)` for the season it files under the first): the year or kind the row's other work would have to share. Words inside the
 * target's own catalog names (`Lupin III (2018) Special`) state nothing apart from the name. Any other year or kind on a line
 * (`Non Non Biyori (2013) - S00E04` beside `(2022) [OVA|OAD]`, `S1+S2+OVA`) leaves it unsaid.
 * @param {any} target
 * @param {string[]} lines the listing title, the torrent's name and the selected file's path
 */
function statesOwnYearOrKind (target, lines) {
  const masked = lines.filter(Boolean).map((line) => maskLiteralTargetTitles(spacedLine(line), target))
  const years = new Set(masked.flatMap((line) => explicitTitleYears(line)))
  const kinds = new Set(masked.flatMap((line) => [...formatKinds(line)]))
  const ownKind = { MOVIE: 'movie', OVA: 'ova', ONA: 'ona', SPECIAL: 'special' }[formatOf(target)]
  if ([...years].some((year) => year !== Number(target?.year)) || [...kinds].some((kind) => kind !== ownKind)) return false
  return (years.size > 0 && Number(target?.year) > 0) || (kinds.size > 0 && !!ownKind)
}

/**
 * Re-read one selected file of a pack that numbers a later season continuously after its
 * direct prequel (`prequelContinuousPackMapping`). The file oracle compared the stated
 * number against the season's local episodes, which is the wrong namespace here:
 *
 * - a number inside the prequel's run is the prequel's episode: `wrong_season`;
 * - the prequel length plus the requested local episode is this season's episode, so its
 *   `wrong_episode` is withdrawn. It is never promoted past `ambiguous` on that alone — the
 *   offset comes from relation counts, not from anything the file states;
 * - any other number in this season's run is a different episode of it.
 *
 * When the same span also reads as target + sequel, the numbering proves nothing either way
 * and the file is left to its title evidence.
 *
 * @param {any} verification
 * @param {string} path
 * @param {NonNullable<ReturnType<typeof prequelContinuousPackMapping>>} mapping
 */
function continuousPackFileVerification (verification, path, mapping) {
  const stated = episodesFromFileName(path)
  if (!stated.length) return verification
  const conflicts = [...(verification.conflicts || [])]
  const uncertainties = [...(verification.uncertainties || [])]
  const evidence = [...(verification.evidence || [])]
  const prior = mapping.prequelEpisodes
  const ownRun = stated.filter(episode => episode > prior && episode <= mapping.span.hi)
  // Numbers cannot settle it, so they decide nothing: the file's own title evidence does,
  // exactly as it did before (a pack named after the target is usually target + sequel).
  if (mapping.status !== 'mapped') return verification
  if (stated.every(episode => episode <= prior)) {
    conflicts.push('wrong_season')
    evidence.push('prequel_continuous_pack_episode')
    return { ...verification, verdict: 'contradicted', conflicts: [...new Set(conflicts)], evidence }
  }
  if (stated.includes(mapping.packEpisode)) {
    const remaining = conflicts.filter(conflict => conflict !== 'wrong_episode')
    evidence.push('prequel_continuous_pack_offset')
    if (verification.verdict !== 'contradicted') return { ...verification, evidence }
    if (remaining.length) return { ...verification, conflicts: remaining, evidence }
    uncertainties.push('continuous_pack_offset_unproven_by_file')
    return { ...verification, verdict: 'ambiguous', conflicts: remaining,
      uncertainties: [...new Set(uncertainties)], evidence }
  }
  if (ownRun.length) {
    conflicts.push('wrong_episode')
    return { ...verification, verdict: 'contradicted', conflicts: [...new Set(conflicts)] }
  }
  return verification
}

const STATED_SEASON = /(?:^|[^a-z0-9])(?:season\s*0*(\d{1,2})|0*(\d{1,2})(?:st|nd|rd|th)(?=\s+season)|s0*(\d{1,2})(?=e\d|\s|$))/gi

/** The doubts a weekly release's airing (`weeklyAiringDoubt`) settles: which work answers to its name and which count its number follows. */
const AIRING_SETTLES = /^(?:candidate_|manifest_|selected_file_)?(?:identity_or_episode_unproven|unproven_(?:alias_ownership|unqualified_head|title_year|title_qualifier|numeral_name|part_restart_episode|final_episode_number|stated_numbering|season_continuous_number|scene_numbering|sequel_season_number|missing_release_season|season_for_unsuffixed_target))$/

/** The doubts a key's own episode title (`namesOwnEpisodeTitle`) settles: which count its number follows; never whose name it is. */
const TITLE_SETTLES = /^(?:candidate_|manifest_|selected_file_)?(?:identity_or_episode_unproven|unproven_(?:title_qualifier|numeral_name|part_restart_episode|final_episode_number|stated_numbering|season_continuous_number|scene_numbering|sequel_season_number|missing_release_season|season_for_unsuffixed_target))$/

/** The doubts a number counted on settles once the key aired (`weeklyAiringDoubt`, late): only which work answers to the name. */
const COUNTED_ON_SETTLES = /^(?:candidate_|manifest_|selected_file_)?(?:identity_or_episode_unproven|unproven_(?:alias_ownership|unqualified_head))$/

/** The doubts a pack closed by its count (`countClosedPack`) settles: which work answers to its name and which of its files is the episode. */
const COUNT_SETTLES = /^(?:candidate_|manifest_|selected_file_)?(?:identity_or_episode_unproven|unproven_(?:alias_ownership|unqualified_head|title_year|title_qualifier|extra_identity))$/

/** Words naming a numbering order, not a work (`Chronological Order Ep08 Broadcast Order Ep15`, `Story 02 - Aired 01`). */
const NUMBERING_WORDS = new Set(['chronological', 'chrono', 'broadcast', 'order', 'aired', 'story'])

/** A name's words in Latin letters, lower case, marks off and long vowels single (`Kyousuke` as `Kyosuke`); run-together capitals apart. */
const latinWords = (title) => String(title || '').replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').normalize('NFKD').replace(/\p{M}|['’`]/gu, '')
  .toLocaleLowerCase('en-US').replace(/ou/g, 'o').match(/[a-z0-9]+/g) || []
/** Whether two folded words differ by one letter at most (a typo of a long word: `Kounshinryou`, `Gekokujoi`). */
function nearWord (a, b) {
  if (a === b) return true
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return [a.slice(i + 1) === b.slice(i + 1), a.slice(i + 1) === b.slice(i), a.slice(i) === b.slice(i + 1)].some(Boolean)
}

/**
 * Whether a name's word is spelled by some names' words: one of them (or one letter off a long one), several of them run
 * together (`Highschool`, `Orejihanki` for `Ore ... Jihanki`, `FanRenXiuXianZhuan`), or the initials of a run of them
 * (`BTTH`, `SAwY`, `MDZF`).
 * @param {string} word folded
 * @param {Set<string>} words the names' folded words
 * @param {string[]} initials each name's word initials
 */
function wordSpelledBy (word, words, initials) {
  if ([...words].some((own) => nearWord(word, own))) return true
  if (word.length >= 3 && word.length <= 6 && initials.some((run) => run.includes(word))) return true
  const joined = (at) => at === word.length || [...words].some((own) => own.length >= 2 && word.startsWith(own, at) && joined(at + own.length))
  return word.length >= 5 && [...words].some((own) => own.length >= 2 && own.length < word.length && word.startsWith(own) && joined(own.length))
}

/**
 * Whether a file's own name names a work other than the target, so that no settle (`countClosedPack`, `weeklyAiringDoubt`,
 * `namesOwnEpisodeTitle`) reads it (`Other Show S02E06.mkv` listed under the target is that work's, whatever week it went
 * out or however its pack counts). The name is what leads the file before its episode (`Ep-05`, `Epi - 05`, `05.`), in Latin
 * letters; it names none when it is in another script (`[NC-Raws] 不道德公会 - 01`), has no word of three letters
 * (`05.mkv`, `C - 08`) and no run of initials (`SnA`, `KS`: those name a work unless they are a name's own initials), or is
 * spelled mostly by the target's or its related works' names (`wordSpelledBy`: a typo,
 * a run-together or initialled form, `Kino no Tabi (2017)`), and names nothing beyond the listing when it repeats a listing
 * line no reading matched to a name (`[Erai-raws] Bai Yao Pu Jing Shi Pia - 08` in a torrent of that name). Numbering words
 * (`Chronological Order`, `Story`, `Aired`) name no work.
 *
 * `ownOnly`: whether the name is anything but the target's own, each of its words spelled by the target's own names alone (no
 * related work's, no listing line's), a name of none naming nothing of the target's either.
 * @param {string} path
 * @param {any} target
 * @param {any[]} [readings] the file's own readings already made (its path's and its basename's)
 * @param {Array<[string | null | undefined, any]>} [listing] the torrent's lines and their readings
 * @param {{ ownOnly?: boolean }} [opts]
 */
function fileNameNamesOtherWork (path, target, readings, listing = [], { ownOnly = false } = {}) {
  const basename = String(path || '').split('/').pop() || ''
  if (readings?.some((reading) => reading?.matchedAlias)) return false
  const episode = episodesFromFileName(basename, { target })[0] ?? null
  // The words after its own episode number are that episode's title (`05 - Title`, `Show 08 Title`); a number another
  // work's name holds (`22 7 - 05`, `2.43 Show - 01`) is no episode, unless the file marks its broadcast count: its other
  // count is then the other order's (`10 (TV 03)`).
  const prefix = releaseTitlePrefix(basename, episode == null ? {} : { episode }).replace(/^[^[\]]*\]/, '').replace(/[._]/g, ' ')
  const cut = episode == null ? prefix
    : prefix.replace(new RegExp(String.raw`(?:^|[\s-])(?:(?:s\d{1,2}\s*)?(?:ep(?:i(?:sode)?)?|e|#)\s*[.-]?\s*)?0*${episode}(?!\d|\.\d)[\s\S]*$`, 'i'), '')
  const name = broadcastOrderEpisode(basename) ? cut.replace(/(?<![\p{L}\p{N}.])\d{1,3}(?![\p{L}\p{N}.])/gu, ' ') : cut
  const tokens = latinWords(latinProjection(name) ?? name)
  const lettered = tokens.filter((word) => (word.match(/[a-z]/g) || []).length >= 3 && !GENERIC_TITLE_WORDS.has(word) && !NUMBERING_WORDS.has(word) && !/^ep(?:i|s)$/.test(word))
  // Initials alone (`SnA`, `KS`): the run of them is the name, spelled only by a name's own initials (`AYA`, `HnY`).
  const initialsOnly = !lettered.length && /^[a-z]{2,6}$/.test(foldAlnum(name)) && tokens.every((word) => /^[a-z]+$/.test(word) &&
    !GENERIC_TITLE_WORDS.has(word) && !NUMBERING_WORDS.has(word) && !/^e(?:p(?:i|s)?)?$/.test(word)) ? foldAlnum(name) : null
  // A name of numbers alone is a title too (`22 7`, `86`). The target's own name spells its numerals, Roman numerals and single
  // letters as well (`Show 3`, `Show II`, `Show T` name sequels of `Show 2`), but not the episode's own number (`第1话 ... EP1`),
  // a longer number (an id, a year), a leading bracketed group (`(G_P)_Show`) or a capital of a run of initials (`SHCnY`).
  const bare = name.replace(/^\s*\([^)]*\)/, ' ')
  const counters = ownOnly ? latinWords((latinProjection(bare) ?? bare).toLowerCase())
    .filter((word) => /^(?:\d{1,2}|[a-z]|[ivx]+)$/.test(word) && !lettered.includes(word) && Number(word) !== episode && word !== 'e') : []
  const words = initialsOnly ? [initialsOnly] : ownOnly ? [...lettered, ...counters]
    : lettered.length || tokens.some((word) => /[a-z]/.test(word)) ? lettered : tokens
  if (!words.length) return ownOnly
  // The target's names, and its related works' (each a competitor the settles weigh: `weeklyAiringDoubt`, `countClosedPack`).
  const catalog = [...allTargetTitles(target), target?.title, target?.english, target?.displayTitle, ...(target?.nativeTitles || []),
    ...(ownOnly ? [] : relatedTitleList(target))].filter(Boolean)
  if (ownOnly) listing = []
  const key = foldAlnum(name)
  // A sequel's title spelled whole as written, in every script (`Show 2 - 05`, `Other - 05` beside the sequels `Show 2`, `Other`;
  // not `Show` beside `Show (2013)` or `Истребитель: Show`) names that sequel, unless the target's own catalog title is spelled so too.
  const letters = (text) => String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu, '')
  const whole = (title) => letters(title) === letters(name)
  if (key && !literalTitles(target).some(whole) && relatedAny(target, (relation) => relation?.relationType === 'SEQUEL' &&
    titleAny(relation, whole))) return true
  if (key && catalog.some((title) => [title.replace(/\s*[([（【][^)\]）】]*[)\]）】]/g, ' '), mainTitle(title)].some((spelling) => foldAlnum(spelling) === key))) return false
  const own = new Set(catalog.flatMap(latinWords))
  const initials = [...catalog, ...listing.filter(([, reading]) => reading?.matchedAlias).map(([line]) => line)].filter(Boolean)
    .map((title) => latinWords(title).map((word) => word[0]).join(''))
  if (initialsOnly && initials.includes(initialsOnly)) return false
  const spelled = words.map((word) => wordSpelledBy(word, own, initials))
  // Most of its words, or its first two and half of them (`Hanyou no Yashahime - Sengoku Otogizoushi`, a subtitle the catalog
  // does not spell); not two words only leading a longer name of another work (`Chikyuu Bouei Kigyou Dai-Guard`).
  const count = spelled.filter(Boolean).length
  if (ownOnly) return count < words.length
  if (count * 2 > words.length || (words.length >= 2 && spelled[0] && spelled[1] && count * 2 >= words.length)) return false
  // A listing line naming nothing else of the target's (`Other Show S01E05 ... (Target, Multi-Subs)` names it beside).
  if (listing.some(([line, reading]) => line && line !== path && line !== basename && !reading?.matchedAlias && foldAlnum(line).includes(key) &&
    !latinWords(line).some((word) => word.length >= 3 && !words.includes(word) && !GENERIC_TITLE_WORDS.has(word) && own.has(word)))) return false
  return !!readings || !verifyBenchmarkCandidate({ title: basename, isPack: false }, target).matchedAlias
}

/**
 * Every count a file's name states before its episode's title: numbers standing alone or after an episode mark
 * (`Chronological_Order_Ep08_Broadcast_Order_Ep15` states 8 and 15, `Story 03 - Aired 05` 3 and 5, `05 (TV 07)` 5 and 7),
 * outside square brackets and the target's own titles; never a season's, part's, volume's or disc's number, a resolution,
 * codec, audio layout or year. A word after a count other than a numbering word or a bracketed short prefix (`(Ch 12)`)
 * starts the title (`06 - 9 Centimeters`, `08 - SNS Siblings 2`, `Episode 20 Elegy (Verse 2)`): its numbers are no count.
 * @param {string} basename
 * @param {any} target
 */
function statedCounts (basename, target) {
  const text = maskLiteralTargetTitles(String(basename || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_/g, ' '), target).replace(/\[[^\]]*\]/g, ' ')
  const counts = new Set()
  let after = -1
  for (const m of text.matchAll(/(?<=^|[\s.(-])(?<!\d\.)(?:(?:ep(?:isode)?|e|#)\.?\s*)?0*(\d{1,3})(?:v\d)?(?=$|[\s.)-])(?!\.\d)/gi)) {
    if (/\b(?:season|part|cour|vol(?:ume)?|disc|dvd|bd|arc|no)\.?\s*$/i.test(text.slice(0, m.index)) || /^(?:x?26[45]|0)$/i.test(m[1])) continue
    const gap = text.slice(after, m.index)
    const words = (gap.match(/\p{L}+/gu) || []).filter((word) => !/^(?:tv|ep(?:isode)?|e)$/i.test(word) && !NUMBERING_WORDS.has(word.toLowerCase()))
    if (after >= 0 && words.length && !/^\s*\(\s*\p{L}{1,3}\.?\s*$/u.test(gap)) break
    counts.add(Number(m[1]))
    after = m.index + m[0].length
  }
  return [...counts]
}

/** A pack's episode videos (not notes, nor files under a kind, extras or credits folder) and each one's numbers. */
function packEpisodeVideos (target, paths) {
  const root = torrentRootFolder(paths)
  const main = paths.filter((p) => isDeliveryVideoPath(p) && !extraMarkedPath(p, target) && !foldersOf(root ? p.slice(root.length + 1) : p)
    .some((segment) => unownedWorkKind(segment, target) || /^\s*(?:SPs?|OP|ED|NC(?:OP|ED)?|Creditless)(?:[\s._-]*\d+)?\s*$/i.test(segment)))
  return { main, numbers: main.map((p) => episodesFromFileName(p.split('/').pop(), { target })) }
}
/**
 * The closing file of a run one past the target's count (`run`) shows it is the target's own extra, not a sequel's run: it
 * names a kind of work (`- 13 (OVA)`), or the target's catalogue counts its episodes and specials to that number
 * (`episodeTitles.through`: Clannad's specials 23, 24). A file's size or container proves no work.
 */
function runClosesOwnExtra (target, files, run) {
  if (Number(target?.episodeTitles?.through) === run) return true
  const { main, numbers } = packEpisodeVideos(target, files.map((file) => file.path))
  const last = main[numbers.findIndex((n) => n[0] === run)]
  return !!last && [...maskLiteralTargetTitles(last.split('/').pop().replace(/_/g, ' '), target).matchAll(WORK_KIND)].length > 0
}
/** A name as written, symbols and all (`Show ∬` is no `Show∽`, `Show + XX` no `Show××`). */
const writtenAs = (name) => String(name).normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\s\p{P}]+/gu, '')
/** The count N a pack's episode videos run to, each stating one of 1..N once, or 0. */
function countedRun (target, paths) {
  const { main, numbers } = packEpisodeVideos(target, paths)
  return main.length >= 2 && numbers.every((n) => n.length === 1 && n[0] >= 1 && n[0] <= main.length) &&
    new Set(numbers.map((n) => n[0])).size === main.length ? main.length : 0
}

/**
 * A pack closed by its count: its episode videos (not notes, nor files under a kind, extras or credits folder) state 1..N
 * once each, each by one count alone and by a name naming no other work (`fileNameNamesOtherWork`), N the
 * target's count, the target a series no longer airing, and no work related to it or answering to its names could hold
 * such a run (a count of N or more, or one not known, of a work aired by the time the torrent went out). Its file stating
 * a key, naming no kind of work, is that episode. A file stating two counts in the pack's range (a chronological and a
 * broadcast order) says nothing of which one the key follows.
 * @param {any} target
 * @param {string[]} paths
 * @param {string} path the selected file
 * @param {number | null} published epoch ms
 * @param {any[]} readings the selected file's own readings
 */
function countClosedPack (target, paths, path, published, readings, listing) {
  const count = Number(target?.episodes)
  if (!(count >= 2) || target?.airing || Number(target?.latestAired) < count || targetIsExtra(target) || !serialFormat(target)) return false
  const { main, numbers } = packEpisodeVideos(target, paths)
  if (countedRun(target, paths) !== count || !main.includes(path) || numbers[main.indexOf(path)][0] !== Number(target?.nextEpisode)) return false
  // The file itself names no kind of work, even in its episode title (`- 24 - Extra: Black and a Mask`).
  if ([...maskLiteralTargetTitles(path.split('/').pop().replace(/_/g, ' '), target).matchAll(WORK_KIND)].length) return false
  // A second count in the pack's range on most files numbers a second order: one offset from the first (`- 01 (14)`) numbers the same
  // order on; any other (a chronological and a broadcast order: `Ep08 ... Ep15`) says nothing of which order the key follows, unless
  // every file marks its broadcast count (`broadcastOrderEpisode`), the order catalogs key. A count a few files state is no order.
  const seconds = main.map((p, i) => statedCounts(p.split('/').pop(), target).filter((n) => n !== numbers[i][0] && n <= count))
  if (seconds.filter((s) => s.length).length * 2 > main.length && !main.every((p) => broadcastOrderEpisode(p)) &&
    !(seconds.every((s) => s.length === 1) && new Set(seconds.map((s, i) => s[0] - numbers[i][0])).size === 1)) return false
  // A file named in another script by a native title none of the target's spells (`[Grp] <native> - 05.mkv`) may hold the
  // work that title names: the count settles nothing of it.
  const ownNatives = (target?.nativeTitles || []).map((title) => canonicalTitle(title).base).filter(Boolean)
  if (main.some((p) => { const name = nameBeforeEpisode(p); return name.match(CJK_CHAR)?.length >= 2 && !ownNatives.some((own) => canonicalTitle(name).base.includes(own)) })) return false
  // A series the files name as written, symbols and all, and the target not, holds its run and a closing extra numbered on
  // (`runClosesOwnExtra`): one count short of the pack holds it too (`Uzaki-chan wa Asobitai! - 01..13`, the 12-episode first
  // season's title, beside the 13-episode second `Uzaki-chan wa Asobitai! ω`).
  // (Not files each stating the target's own season beside their number, `Kingdom - 2x18`, `S02E08`: no other season's run.)
  const named = new Set(main.map((p) => writtenAs(nameBeforeEpisode(p))))
  if (literalTitles(target).some((title) => named.has(writtenAs(title))) ||
    main.every((p, i) => { const seasons = explicitSegmentSeasons(p.split('/').pop()); return seasons.length === 1 && seasons[0] > 1 && statesOwnSeason(target, seasons[0], numbers[i][0]) })) named.clear()
  const owners = [...relatedOf(target), ...(target?.aliasOwners || [])]
  return owners.every((owner) => Number(owner?.id) === Number(target?.anilistId) || !(Number(owner?.year) > 0) || premieredAfter(owner, published) ||
    (Number(owner?.episodes) > 0 && Number(owner.episodes) + (serialFormat(owner) && titleAny(owner, (title) => named.has(writtenAs(title))) ? 1 : 0) < count)) &&
    !main.some((p) => fileNameNamesOtherWork(p, target, p === path ? readings : undefined, listing))
}

/**
 * Whether an exact-hash row filed under an AniDB id the target learned from AnimeTosho's own title search (`proof.learned`) is read
 * as no row at all: a selected video bearing its PARENT's name (a head of its title) with no extra's mark. AniDB keeps an extra
 * among its parent's specials under the parent's id, so the filing cannot say whether `Ghost in the Shell Arise - 01v2` is the border
 * film or the short, nor `hensuki - 01` the TV episode or the AT-X short. A file marking the extra (`Thermae Romae - Special 01`,
 * `OAD - 01`, `S00E02`) or bearing a name no parent's title starts with (`Youjo Shenki - 01`, `Sword Art Offline - 01` beside its own sequel) is read as
 * before.
 * @param {any} proof `readCatalogReference`'s reading
 * @param {any} target
 * @param {string[]} paths the torrent's file paths
 * @param {number[]} indexes the selected files
 */
function learnedFilingOfRelatedName (proof, target, paths, indexes) {
  if (proof?.status !== 'matched' || proof.learned !== true) return false
  const related = relatedOf(target).filter((relation) => relation?.relationType === 'PARENT').flatMap((relation) => titlesOf(relation))
    .map((title) => foldAlnum(title)).filter(Boolean)
  return indexes.some((index) => {
    const path = paths[index]
    if (!path || !isDeliveryVideoPath(path)) return false
    const leaf = leafName(path).replace(/[_.]/g, ' ')
    if (PACK_EXTRA_KIND.test(leaf) || /\bS0+E\d/i.test(leaf)) return false
    const name = foldAlnum(nameBeforeEpisode(path))
    return name.length >= 4 && related.some((title) => title.startsWith(name))
  })
}

/**
 * Independently verify the actual files the torrent client will be asked to download.
 *
 * This is deliberately stricter than title verification. A tracker headline can be stale
 * or wrong; the parsed torrent's info hash commits to its file list. `selectedFileIndexes`
 * comes from the same delivery plan as `enqueue`, but each file is assessed with the
 * independent title oracle above rather than the production resolver.
 *
 * @param {{ title?: string, infoHash?: string, guid?: string }} candidate
 * @param {import('./types.js').GrabTarget & { rawSearchTitles?: string[], episodes?: number, partHint?: number }} target
 * @param {{ infoHash?: string, name?: string, files?: Array<{path?: string, name?: string, length?: number}> } | null | undefined} manifest
 * @param {{ selectedFileIndexes?: number[], wholePackFallback?: boolean, usedFileIndexHint?: boolean, fileIndexHintStatus?: string | null }} [opts]
 */
export function verifyBenchmarkTorrentManifest (candidate, target, manifest, opts = {}) {
  const originalTarget = target
  const reference = learnedFilingOfRelatedName(readCatalogReference(opts.catalogReference, candidate, target, manifest), target,
    normalizedManifestFiles(manifest).map((file) => file.path), Array.isArray(opts?.selectedFileIndexes) ? opts.selectedFileIndexes : [])
    ? { target, proof: null }
    : catalogReferenceTarget(opts.catalogReference, candidate, target, manifest)
  // A name a namesake series still contests (`catalogContestedNamesakes`) is read as with no catalog row: AnimeTosho's filing binds
  // the line by that name and cannot say which of the two works it is.
  const animetoshoMatched = reference.proof?.status === 'matched' && reference.proof.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION
  const contested = animetoshoMatched ? catalogContestedNamesakes(originalTarget, candidate) : []
  target = contested.length ? originalTarget : reference.target
  if (nativePrimaryOnaFirstSeasonRun(originalTarget, reference, manifest)) {
    target = { ...target, seasonHint: 1 }
  }
  if (animetoshoMatched && !contested.length) {
    target = bindNativeIdentity(originalTarget, target)
  }
  const expectedInfoHash = normalizedInfoHash(candidate?.infoHash)
  const manifestInfoHash = normalizedInfoHash(manifest?.infoHash)
  const files = normalizedManifestFiles(manifest)
  const paths = files.map((file) => file.path)
  // The package's folders holding a video whose own name states an own title's subtitle (`namesOwnSubtitle`), read once.
  let subtitleFolders = null
  const subtitleElsewhere = (path) => {
    subtitleFolders ||= new Set(paths.filter((p) => isVideoFilePath(p) && namesOwnSubtitle(leafName(p), target)).map((p) => p.slice(0, p.lastIndexOf('/') + 1)))
    const own = String(path).slice(0, String(path).lastIndexOf('/') + 1)
    return [...subtitleFolders].some((folder) => folder !== own)
  }
  const requestedIndexes = Array.isArray(opts?.selectedFileIndexes)
    ? opts.selectedFileIndexes
    : []
  const selectedFileIndexes = [...new Set(requestedIndexes.filter(Number.isInteger))]
  const wholePackFallback = !!opts?.wholePackFallback
  const usedFileIndexHint = !!opts?.usedFileIndexHint
  const fileIndexHintStatus = String(opts?.fileIndexHintStatus || '').trim() || null
  const conflicts = []
  const uncertainties = []

  // A row naming the target's own validated base work (a TV sequel's prequel, an extra's parent: `readPrequelBaseMapping`) is a known
  // base-work filing, not proof of a different work. It is set aside only after the selected file below independently proves the target
  // (`baseFiledNamed`); otherwise it stays a contradiction.
  const prequelMapping = readPrequelBaseMapping(opts.catalogReference, candidate, originalTarget, manifest)
  const prequelAssignment = prequelMapping?.status === 'matched' ? prequelMapping : null
  // A torrent of several videos filed under another work names no file's: AnimeTosho files a pack of several works (`Show + OVA +
  // Movie`, `Show 1+2`, a sequel's season numbered on) under one of them. The row is unavailable as evidence, neither a conflict nor a
  // doubt; the selected file must still prove the target by its own name. A single video's row still names its work, and so does a pack
  // whose files select no video for the target: there is no file for the row to leave the decision to (the walk would otherwise refuse
  // the whole pack by its size and hold the band over it).
  const packMismatch = reference.proof?.status === 'mismatch' && files.filter((file) => isDeliveryVideoPath(file.path)).length > 1 &&
    selectedFileIndexes.some((index) => isDeliveryVideoPath(files[index]?.path || ''))
  if (reference.proof?.status === 'mismatch' && !prequelAssignment) { if (!packMismatch) conflicts.push('catalog_reference_wrong_work') }
  else if (reference.proof && reference.proof.status !== 'matched' && !prequelAssignment) uncertainties.push(`catalog_reference_${reference.proof.status}`)

  if (!manifest) {
    return {
      version: BENCHMARK_FILE_VERIFIER_VERSION,
      verdict: 'unavailable',
      expectedInfoHash,
      manifestInfoHash: null,
      infoHashMatches: null,
      manifestName: null,
      fileCount: 0,
      videoFileCount: 0,
      // The desktop torrent worker cannot make this check until it receives metadata. A missing manifest is already non-certifying;
      // preserve that distinct fact so a report never misstates it as a clean safety pass.
      torrentSafety: { verdict: 'unavailable', dangerousFiles: [] },
      selectedFileIndexes: [],
      selectedFiles: [],
      usedFileIndexHint,
      fileIndexHintStatus,
      candidateVerification: verifyBenchmarkCandidate(candidate, target),
      manifestVerification: null,
      conflicts: [],
      uncertainties: ['torrent_manifest_unavailable']
    }
  }

  if (requestedIndexes.some((index) => !Number.isInteger(index) || index < 0)) {
    conflicts.push('delivery_selected_invalid_file_index')
  }
  const manifestName = String(manifest?.name || '').trim() || null
  // The torrent's publication date holds for every reading of it: its name and each file path.
  const publishedAt = releasePublishedAt(candidate)
  // The torrent's root folder: its name, as the file list spells it (a `/` in the name stands as `_`), or with no
  // name, the folder every path starts with.
  const firstFolder = torrentRootFolder(paths)
  const rootFolder = !manifestName || firstFolder === manifestName.replace(/[\\/]/g, '_') ? firstFolder : null
  // A torrent of several videos is no weekly release: its date says nothing of which airing it holds (`publishedWhileAiring`).
  const multiVideo = files.filter((file) => isDeliveryVideoPath(file.path)).length > 1
  // The listing or the torrent's name stating the first season (`Show S1 (BD)`) states it for every file inside.
  const firstSeasonPack = [candidate?.title, manifestName].some((name) => name && seasonTokenFromReleaseTitle(String(name).replace(/_/g, ' ')) === 1)
  const soleVideo = files.filter((file) => isDeliveryVideoPath(file.path))
  const verificationOptions = { manifestName, ...(rootFolder ? { rootFolder } : {}), ...(publishedAt != null ? { publishedAt } : {}), ...(multiVideo ? { multiVideo } : {}),
    ...(soleVideo.length === 1 && soleVideo[0].length > 0 ? { soleVideoBytes: soleVideo[0].length } : {}),
    ...(firstSeasonPack ? { firstSeasonPack } : {}), ...(Array.isArray(candidate?.groupListing) ? { groupListing: candidate.groupListing } : {}) }
  const candidateVerification = verifyBenchmarkCandidate(candidate, target, verificationOptions)
  const manifestVerification = manifestName
    ? verifyBenchmarkCandidate({ title: manifestName, isPack: true, infoHash: manifestInfoHash || undefined }, target, verificationOptions)
    : null
  const videoFileCount = files.filter((file) => isVideoFilePath(file.path)).length
  // The complete immutable tree is examined, not merely the selected video. The worker never writes a dangerous file
  // (`UnsafeFileGuardStore` refuses to open, write or select it, boundary pieces included), so a delivery that selects
  // specific files, none of them dangerous, downloads its episode with them left out ('deselected'). A selection naming a
  // dangerous file, a whole-pack fallback, or no selection at all keeps the all-files veto.
  const dangerousFiles = [...new Set(findDangerousTorrentFiles(files.map((file) => file.path)))]
  const dangerousIndexes = new Set(dangerousTorrentFileIndexes(files.map((file) => file.path)))
  const dangerousDeselected = dangerousFiles.length > 0 && selectedFileIndexes.length > 0 && !wholePackFallback &&
    selectedFileIndexes.every((index) => !dangerousIndexes.has(index))
  const torrentSafety = {
    verdict: !dangerousFiles.length ? 'accepted' : dangerousDeselected ? 'deselected' : 'rejected',
    dangerousFiles
  }

  if (!expectedInfoHash) uncertainties.push('candidate_infohash_unavailable')
  if (!manifestInfoHash) conflicts.push('manifest_infohash_invalid')
  else if (expectedInfoHash && manifestInfoHash !== expectedInfoHash) conflicts.push('infohash_mismatch')
  if (!files.length) conflicts.push('manifest_has_no_files')
  // A single-file torrent's name is its file's name; a manifest naming another video file
  // disagrees with itself and proves nothing about either.
  if (manifestName && isVideoFilePath(manifestName) && files.length === 1 && !/[\\/]/.test(files[0].path) &&
      String(files[0].path).trim() !== manifestName) {
    uncertainties.push('manifest_name_file_mismatch')
  }
  if (!videoFileCount) conflicts.push('manifest_has_no_video_files')
  if (torrentSafety.verdict === 'rejected') conflicts.push('torrent_safety_dangerous_files')
  if (!selectedFileIndexes.length) uncertainties.push('delivery_selected_no_files')
  if (wholePackFallback) uncertainties.push('delivery_whole_pack_fallback')
  if (usedFileIndexHint) {
    // A path-confirmed provider response can make delivery safer, but it remains an indexer claim about episode mapping. It may
    // suppress a numbering contradiction only; it can never promote a file to verified without independent title/season proof.
    uncertainties.push('delivery_indexer_file_hint_episode_mapping_unverified')
  }

  // A later season inside a pack numbered continuously from its direct prequel: the local number names a prequel episode, and the
  // season's own episode sits after the prequel. A whole-pack fallback already says no single file was chosen, so it is left alone. The
  // seasons the torrent's single-season folders state (`Season 1/`, `S2/`).
  const folderSeason = (path) => [...new Set(foldersOf(path).map(explicitSegmentSeasons).filter((s) => s.length === 1).map((s) => s[0]))]
  const packSeasons = new Set(paths.filter(isVideoFilePath).flatMap(folderSeason))
  const continuousPack = !wholePackFallback && !targetIsExtra(originalTarget)
    ? prequelContinuousPackMapping(originalTarget, files.map(file => file.path),
      { headlines: [candidate?.title, manifestName] })
    : null

  /** @type {Array<{index: number, path: string, length: number, video: boolean, verification: ReturnType<typeof verifyManifestFilePath> | null}>} */
  const selectedFiles = []
  for (const index of selectedFileIndexes) {
    const file = files[index]
    if (!file) {
      conflicts.push('delivery_selected_invalid_file_index')
      continue
    }
    const video = isVideoFilePath(file.path)
    // The numbering convention of the folder holding the file, solved over its sibling files; a folder
    // numbering locally up to N holds a work of at least N episodes.
    const packOffsets = packNumberingOffsets(target, paths, file.path)
    const { numbers } = folderNumbers(target, paths, file.path)
    const packLast = (!packOffsets || String(packOffsets) === '0') && numbers.length > 1 ? Math.max(...numbers) : null
    const packWhole = Number(target?.episodes) > 1 && numbers.length === Number(target.episodes) && packLast === Number(target.episodes)
    // A pack numbering seasons counts the target's serial prequels before it: its `Season 1/` is never a sequel's.
    const ownSeasonFolder = packSeasons.size > 1 && String(folderSeason(file.path)) === String(benchmarkSeasonHint(target)) &&
      !(benchmarkSeasonHint(target) === 1 && relatedAny(target, (relation) => relation?.relationType === 'PREQUEL' &&
        serialFormat(relation)))
    // The file read as `as`, in a continuous pack by that pack's numbering (`continuousPackFileVerification`).
    const readFile = (as) => {
      const read = video ? verifyManifestFilePath(file.path, as, manifestInfoHash, { ...verificationOptions, ...(packOffsets ? { packOffsets } : {}), packLast,
        packWhole, ownSeasonFolder, subtitleElsewhere, ...(placesNumberEpisodes(paths, file.path) ? { placeRun: true } : {}) }) : null
      return continuousPack && read ? continuousPackFileVerification(read, file.path, continuousPack) : read
    }
    let verification = readFile(target)
    const episodeProof = reference.proof?.status === 'matched' &&
      reference.proof.episodeProof?.status === 'matched' &&
      selectedFileIndexes.length === 1 && !wholePackFallback && !usedFileIndexHint &&
      reference.proof.episodeProof.fileIndex === index &&
      reference.proof.episodeProof.filePath === file.path &&
      reference.proof.episodeProof.fileLength === file.length
    const pathReading = verification?.pathVerification
    if (episodeProof && verification?.verdict === 'ambiguous' &&
        verification.conflicts.length === 0 && verification.uncertainties.length === 0 &&
        pathReading?.verdict === 'ambiguous' && pathReading.conflicts.length === 0 && pathReading.uncertainties.length === 0 &&
        (pathReading.evidence?.includes('literal_alias') || (videoFileCount === 1 && benchmarkSeasonHint(target) === 1 &&
          pathReading.statedEpisode === 1 && allowedSearchEpisodes(target).includes(1) && (target.mappedEpisode == null || target.mappedEpisode === 1) &&
          !ownTitleRunsOn(file.path, originalTarget)))) {
      // An exact-hash catalog EID for this very file names its work and episode: it supplies a missing episode number, or, for a first
      // season's episode 1 as a torrent's sole video, a name the release spells its own way. A name that is an own title run on into a
      // subtitle of none (`ownTitleRunsOn`: a remake's later season, a successor series) is no own spelling: the catalog files a release
      // by its name, and that head is the older work's. Every title, season, path and safety veto stays.
      verification = { ...verification, verdict: 'verified',
        pathVerification: { ...pathReading, verdict: 'verified',
          evidence: [...pathReading.evidence.filter(value => value !== 'missing_explicit_episode'),
            'catalog_exact_hash_episode'] } }
    } else if (videoFileCount === 1 && candidateVerification.verdict === 'verified' && verification?.verdict === 'ambiguous' &&
      !verification.conflicts.length && !verification.uncertainties.length && (shortFormOf(file.path, candidate?.title, originalTarget) ||
        ((formatOf(originalTarget) === 'MOVIE' || Number(originalTarget?.episodes) === 1) && Number(originalTarget?.nextEpisode) === 1 && pathReading?.statedEpisode == null &&
          !extraMarkedPath(file.path, originalTarget) && latinWords(leafName(file.path).replace(/\.[a-z0-9]{2,4}$/i, '')).some((word) => /^[a-z]{3,}$/.test(word) &&
            word !== 'the' && allTargetTitles(originalTarget).some((title) => latinWords(title).includes(word)))))) {
      // A torrent's sole video filed under a short form of the name it verified by is the video that name names; a one-work target's
      // (a film's), under a name stating no number or extra's mark and spelling a word of its title (`pfa-gyo.tfa.1080p.mkv` beside its
      // `.nfo`), is that work.
      verification = { ...verification, verdict: 'verified' }
    } else if (video && selectedFileIndexes.length === 1 && !wholePackFallback && !usedFileIndexHint && verification?.verdict === 'ambiguous' &&
      !verification.conflicts.length && verification.uncertainties.every((doubt) => SUBTITLE_SETTLES.has(doubt)) &&
      soleOwnSubtitleVideo(paths, originalTarget) === file.path) {
      // The one selected video of a one-work target, the torrent's only one stating the target's own subtitle with its head (`soleOwnSubtitleVideo`),
      // its readings doubting nothing but which work answers to the name it matched: the subtitle no related work holds says which.
      // Every torrent, folder, catalog and safety gate below stays.
      verification = { ...verification, verdict: 'verified', uncertainties: [], ownSubtitle: true }
    } else if (video && videoFileCount === 1 && selectedFileIndexes.length === 1 && !wholePackFallback && !usedFileIndexHint &&
      candidateVerification.verdict === 'verified' && candidateVerification.listedOwnTitle && verification?.verdict === 'ambiguous' &&
      !verification.conflicts.length && verification.uncertainties.every((doubt) => SUBTITLE_SETTLES.has(doubt)) &&
      sameSeasonEpisodeSlot(candidate?.title, file.path)) {
      // A torrent's only video stating the very `SxxEyy` slot of a listing that names the target by an own title whole beside that slot
      // (`listedOwnTitle`: `Show S00E01 | Show: Subtitle` holding `Show.2004.S00E01.Episode.Title.mkv`), its readings doubting nothing
      // but which work answers to the head it matched: the listing says which. Every torrent, folder, catalog and safety gate below stays.
      verification = { ...verification, verdict: 'verified', uncertainties: [], listedOwnTitle: true }
    }
    // The one selected video of a torrent filed under the target's base work, named as the target (`baseFiledNamed`): the name settles
    // the row; every pack gate below stays.
    const baseNamed = prequelAssignment && selectedFileIndexes.length === 1 && !wholePackFallback && !usedFileIndexHint &&
      baseFiledNamed(originalTarget, verification, prequelAssignment.baseAnilistId, publishedAt, () => readFile(bindNativeIdentity(originalTarget, target)),
        files.filter((other) => other !== file && isVideoFilePath(other.path)).map((other) => leafName(other.path)))
    if (baseNamed) verification = baseNamed
    // The one selected video of an extra's parent's pack, the pack's lone file marked as an extra's (`parentPackLoneExtra`).
    const parentPackExtra = !baseNamed && video && multiVideo && selectedFileIndexes.length === 1 && !wholePackFallback && !usedFileIndexHint &&
      verification?.verdict !== 'verified' && (parentPackLoneExtra(originalTarget, verification, index, paths, publishedAt) ||
        parentPackKindTier(originalTarget, verification, index, paths, publishedAt))
    if (parentPackExtra) verification = parentPackExtra
    // The one selected video filed in the extra's place among its parent's TVDB specials (`parentPackSlot`).
    const parentSlot = !baseNamed && !parentPackExtra && video && selectedFileIndexes.length === 1 && !wholePackFallback && !usedFileIndexHint &&
      verification?.verdict !== 'verified' && parentPackSlot(originalTarget, verification, index, paths, [manifestName, candidate?.title])
    if (parentSlot) verification = parentSlot
    const slotProven = !!parentSlot?.parentSlot
    // The one selected video named by the extra's parent and an extra's kind word, the parent having no other extra (`parentHeadKindFile`).
    const headKind = !baseNamed && !parentPackExtra && !parentSlot && video && selectedFileIndexes.length === 1 && !wholePackFallback &&
      !usedFileIndexHint && verification?.verdict !== 'verified' && parentHeadKindFile(originalTarget, verification, file.path, publishedAt, paths)
    if (headKind) verification = headKind
    selectedFiles.push({ index, path: file.path, length: file.length, video, verification, ...(baseNamed ? { baseNamed: true } : {}),
      ...(parentPackExtra || slotProven ? { parentPackExtra: true } : {}), ...(slotProven ? { parentSlot: true } : {}),
      ...(headKind ? { parentHeadKind: true } : {}) })
    if (!video) {
      conflicts.push('delivery_selected_non_video_file')
      continue
    }
    if (!(Number.isFinite(file.length) && file.length > 0)) {
      conflicts.push('delivery_selected_video_has_invalid_length')
    }
    if (verification?.verdict === 'contradicted') {
      // A whole-pack fallback deliberately includes episodes other than the requested one. That still cannot certify the delivery, but
      // a different episode alone is not proof that the torrent is from another season or series. Keep the stronger contradictions.
      const material = wholePackFallback || usedFileIndexHint
        ? verification.conflicts.filter((conflict) => !['wrong_episode', 'wrong_episode_span'].includes(conflict))
        : verification.conflicts
      conflicts.push(...material.map((conflict) => `selected_file_${conflict}`))
    }
  }

  const selectedVideo = selectedFiles.filter((file) => file.video)
  if (selectedMovieComponentOnly(originalTarget, manifestName, files, selectedFileIndexes)) {
    conflicts.push('selected_file_movie_component_only')
  }
  const resolvedSiblingConflicts = resolvedPackageSiblingConflicts(
    candidateVerification,
    manifestVerification,
    selectedVideo,
    target,
    { wholePackFallback, usedFileIndexHint, fileIndexHintStatus }
  )
  if (candidateVerification.verdict === 'contradicted') {
    const unresolved = candidateVerification.conflicts.filter((conflict) => !resolvedSiblingConflicts.includes(conflict))
    conflicts.push(...unresolved.map((conflict) => `candidate_${conflict}`))
  }
  if (manifestVerification?.verdict === 'contradicted') {
    const unresolved = manifestVerification.conflicts.filter((conflict) => !resolvedSiblingConflicts.includes(conflict))
    conflicts.push(...unresolved.map((conflict) => `manifest_${conflict}`))
  }
  if (resolvedSiblingConflicts.length) {
    // A path-confirmed hint is normally only an indexer claim. Here the selected file's own literal identity independently verifies the
    // target, so retaining that generic warning would make the exact same immutable evidence permanently non-certifying.
    const hintWarning = 'delivery_indexer_file_hint_episode_mapping_unverified'
    const hintIndex = uncertainties.indexOf(hintWarning)
    if (hintIndex >= 0) uncertainties.splice(hintIndex, 1)
  }
  // A clean basename cannot erase a material warning carried by its containing folder or the torrent headline: every reading's
  // uncertainty stays, except that a pack line naming a name several works answer to (`Show S2 + OVA`), or a head its catalog title
  // qualifies (`Show (01-13) Batch` beside `Show (2016)`), is settled by selected files that each prove their own work (a file's own
  // name doubt is never settled by its folder: `verifyManifestFilePath`). A package named as another work of the franchise (`Show
  // San/`, `Show 3/`, `Show S/` holding `Show - 03`: a later season of `Show`) holds that work: a file naming only a head that package
  // name runs on from does not say it is the target. A package named by the bare head (a franchise wrapper) leaves it to the files. The
  // package's work name is read as a release name (`Show - 01-12 [BD]` names `Show`), its first spelling where it lists several (`Show
  // | Alias`).
  const packageName = rootFolder || (files.length > 1 ? manifestName : null)
  // A one-video torrent's name closing in the number its file states as its episode (`Show 16/Show 16 [720p].mkv`) names
  // that episode; an edition or region tag after the name (`Show DC`, `Show R2`, `Show HD`) is no installment.
  const lone = files.filter((file) => isDeliveryVideoPath(file.path)).length === 1
  // A package named as a sequel of the target, its title as written and none of the target's (`Show/` holding `Show ZERO - 08`,
  // `Show Season 2/` holding `Show Part 2 - 09`), holds that sequel, whatever its files are named, unless it lists a span of
  // seasons the target's is in (`Show S1-S2/`); so does one whose count closes for a sequel (`Show S01/` of 26 episodes
  // beside a 25-episode target and its 26-episode sequel `Show+`), or one stating another installment than the target's
  // whose count is a sequel's, not the target's (`Show Season 2/` of 12 files beside a 25-episode `Show`).
  const span = packageName && releaseSeasonSpan(packageName)
  const run = multiVideo ? countedRun(target, paths) : 0
  const sequels = relatedOf(target).filter((relation) => relation?.relationType === 'SEQUEL')
  // A package stating the target's own season by its titles and TVDB's alike, and no sequel's (`High School DxD Season 3/`
  // for the entry `High School DxD 3`, TVDB's third season), its files naming no work but the target's own name or a head of
  // it and stating no season, holds the target's run and, past it, the one catalogued side story of the target that count
  // fills (its OVA as `- 13`), out by the line: only an extra of the target alone (its one serial parent or prequel) running an
  // episode's length (half the target's, a quarter hour at least); a shorter extra or one shared with another series is no
  // episode of this run, and the count stays a sequel's.
  const statedSeason = packageName ? seasonTokenFromReleaseTitle(packageName) : null
  const ownSeasonRun = (count) => {
    if (!(statedSeason > 0) || !statesOwnSeason(target, statedSeason, Number(target?.nextEpisode)) ||
      (target?.mappedSeason != null && Number(target.mappedSeason) !== statedSeason) ||
      sequels.some((owner) => titleAny(owner, (title) => canonicalTitle(title).season === statedSeason))) return false
    const surplus = count - Number(target?.episodes)
    const fills = relatedOf(target).filter((relation) => relation?.relationType === 'SIDE_STORY' && extrasFormat(relation) &&
      Number(relation.year) > 0 && !premieredAfter(relation, publishedAt) && Number(relation.episodes) === surplus)
    if (!(surplus >= 1) || fills.length !== 1 || String(fills[0].parents) !== String(Number(target?.anilistId)) ||
      !(Number(fills[0].duration) >= Math.max(15, Number(target?.duration || 0) / 2))) return false
    const titles = allTargetTitles(target).map((title) => canonicalAlias(title).base)
    return packEpisodeVideos(target, paths).main.every((path) => {
      const name = path.split('/').pop()
      const base = canonicalAlias(nameBeforeEpisode(name)).base
      return base.length >= 3 && titles.some((own) => own.startsWith(base)) && [null, statedSeason].includes(seasonTokenFromReleaseTitle(name) ?? null)
    })
  }
  // The work context the package and its folders give leaves the files' work open: the package's name read as written and, when it
  // spells an own title in another romanization (`Jujutu Kaisen 2&3/`), with that title in its place (`ownSpelling`); a folder inside
  // the package listing several works (`readListing`: `Show S2 [BD] + Show [BD]/`), one of them not the target, whose files all bear one
  // name (`Show - 01..24` may be any member's; `Show - 03` beside `Show S2 - 03` says which).
  const ownListed = new Set(allTargetTitles(target).map(listedWorkName))
  const contextDoubt = (packageRead) => {
    const pkgName = packageRead && (packageWorkName(packageRead, target) || packageRead)
    const pkg = packageRead && folderStanding(pkgName, target, true)
    const runsOn = (base, episode) => pkg.base.startsWith(base) && ((pkg.counted && !(lone && pkg.count != null && pkg.count === episode)) ||
      (pkg.base.length > base.length && (pkg.foreign || /^(?!tv$|dc$|hd$|sd$|br$|bd$|r[1-6]$)[a-z]{1,2}$/.test(pkg.base.slice(base.length)))))
    const relatedPackage = pkg?.relatedName && sequels.some((relation) => titleAny(relation, (title) => writtenAs(title) === writtenAs(dropGroupTags(pkgName, target))))
    return !!((relatedPackage && !(span && span.lo <= targetInstallment(target) && targetInstallment(target) <= span.hi)) ||
      // A run one past the target's own count, numbered on 1..N+1 (`Clannad - 01..24` for 23 episodes and the BD's bonus one), is the
      // target's run and its closing bonus episode when its closing file shows it (`runClosesOwnExtra`), unless the sequel of that
      // count answers to the package's name (`Show+`).
      (run > 0 && (run > Number(target?.episodes) || pkg?.counted) && run !== Number(target?.episodes) &&
        sequels.some((owner) => Number(owner?.episodes) === run && !premieredAfter(owner, publishedAt) &&
          !(run === Number(target?.episodes) + 1 && !pkg?.counted && runClosesOwnExtra(target, files, run) && !titleAny(owner, (title) =>
            ownershipKey(canonicalAlias(title)) === ownershipKey(canonicalAlias(dropGroupTags(pkgName, target))))) && !ownSeasonRun(run))) ||
      // A package counting another installment of the name (`Show 2 [BD]/` beside the first season) numbers in it the files naming
      // no work of their own (`Episode 02.mkv`).
      (pkg?.counted && selectedVideo.some((file) => ![file.verification?.pathVerification, file.verification?.basenameVerification]
        .some((reading) => reading?.matchedAlias))) ||
      (pkg?.standing === 'other' && pkg.base && selectedVideo.some((file) => [file.verification?.pathVerification,
        // A file stating a season before the one the package counts (`Show 2nd Season 3/Show 2nd Season - 01`) settles nothing either.
        file.verification?.basenameVerification].some((reading) => reading?.matchedAlias &&
        (reading.statedSeason == null || pkg.count > reading.statedSeason) &&
        runsOn(canonicalAlias(reading.matchedAlias).base, reading.statedEpisode)))) ||
      selectedVideo.some((file) => {
        const folders = file.path.split('/').slice(rootFolder ? 1 : 0, -1)
        const at = folders.findLastIndex((segment) => !/^(?:videos?|disc\s*\d+|cd\s*\d+|S\d{1,2}|Season\s*\d{1,2})$/i.test(segment.trim()))
        const members = at >= 0 && readListing(folders[at], target).works
        const folder = [...(rootFolder ? [rootFolder] : []), ...folders.slice(0, at + 1)].join('/') + '/'
        return members && !members.every((member) => ownListed.has(member)) && new Set(paths.filter((path) => path.startsWith(folder) &&
          isDeliveryVideoPath(path)).map((path) => listedWorkName(nameBeforeEpisode(path.split('/').pop())))).size < 2
      }))
  }
  const respelledPackage = packageName && respelledOwnTitle(packageName, target, true)
  // The parent's run beside its lone extra's file (`parentPackLoneExtra`) is the pack that file was read in, no run of the extra's name.
  const parentPackRead = selectedVideo.length > 0 && selectedVideo.every((file) => file.parentPackExtra)
  if (contextDoubt(packageName) || (!parentPackRead && extraRunOutrunsName(target, files, selectedVideo, publishedAt)) ||
    (respelledPackage && respelledPackage !== packageName && contextDoubt(respelledPackage))) {
    uncertainties.push('manifest_unproven_work_context_identity')
  }
  // The other version's pack: the selected file is read by a name an alternative version of the target answers to as well (its remake,
  // or the original of a remake), and its folder numbers 1..N for exactly that version's episode count, not the target's own
  // (`Fruits Basket [Season 1-3]/Season 1/` of 25 files: the 2019 series, not the 26-episode 2001 one). The name is shared; the count
  // says which. An alternative of another name (AniList's link between two different OVAs) says nothing of the file.
  const alternatives = relatedOf(target).filter((relation) => relation?.relationType === 'ALTERNATIVE' && Number(relation.episodes) > 1)
  if (alternatives.length && Number(target?.episodes) > 1 && selectedVideo.some((file) => {
    const { numbers } = folderNumbers(target, paths, file.path)
    const count = new Set(numbers).size
    if (!(count > 1) || count === Number(target.episodes) || Math.max(...numbers) !== count) return false
    const names = [file.verification?.pathVerification, file.verification?.basenameVerification]
      .map((reading) => reading?.matchedAlias && canonicalAlias(reading.matchedAlias).base).filter(Boolean)
    return alternatives.some((relation) => Number(relation.episodes) === count &&
      titleAny(relation, (title) => names.includes(canonicalAlias(title).base)))
  })) uncertainties.push('manifest_count_names_alternative_version')
  // A torrent whose season 0 numbers the franchise's specials (`specialsRunOutrunsTarget`): a selected file's `S00Exx` is that list's
  // place, under whatever name the pack spells, no key of the target; only the file's own episode title (`episodeTitleProof`) says
  // which episode it is, or the extra's own place in that list where the pack numbers it as TVDB does (`parentPackSlot`).
  const specialsRun = specialsRunOutrunsTarget(target, paths)
  if (specialsRun && selectedVideo.some((file) => !file.parentSlot && [...leafName(file.path).replace(/_/g, ' ').matchAll(SEASON_ZERO_EPISODE)].length)) {
    uncertainties.push('manifest_unproven_specials_numbering')
  }
  const filesProven = selectedVideo.length > 0 && selectedVideo.every((file) => file.verification?.verdict === 'verified')
  // An extra delivered in its franchise's pack (`Show [BD]` holding `OVA/Show OVA - 01`): files each naming the extra by
  // its own kind word or its own title settle the pack line's extra doubt too, unless the pack's own episodes are a
  // series of the extra's name no related work of the extra's answers to (`unrelatedPackSeries`). A torrent's only video
  // proving the extra by its own name settles the torrent's name (`Show [BD].mkv (Spanish subs)`, `Show [ENG RUS subs]`).
  const extraNamed = filesProven && targetIsExtra(target) && (parentPackRead || !unrelatedPackSeries(target, files, selectedFileIndexes)) &&
    selectedVideo.every((file) => file.parentPackExtra || file.parentHeadKind || [file.verification.pathVerification,
      file.verification.basenameVerification].some((reading) => reading?.verdict === 'verified' && reading.matchedAlias &&
      (lone || namesOwnKind(reading.title, target) || literalTitles(target).includes(reading.matchedAlias))))
  const packLine = (uncertainty) => !(filesProven && ['unproven_alias_ownership', 'unproven_unqualified_head'].includes(uncertainty)) &&
    !(extraNamed && uncertainty === 'unproven_extra_identity')
  // A qualifier only the listing's headline adds (`[Ero-teca] Show - 01 (<native title> 第1話 <episode title>)`), the torrent's own name
  // and its proven files naming the target without it, says nothing of the files delivered.
  const listingOnly = (uncertainty) => !(uncertainty === 'unproven_title_qualifier' && filesProven && manifestVerification?.verdict === 'verified')
  uncertainties.push(
    ...(candidateVerification.uncertainties || []).filter(packLine).filter(listingOnly).map((uncertainty) => `candidate_${uncertainty}`),
    ...(manifestVerification?.uncertainties || []).filter(packLine).map((uncertainty) => `manifest_${uncertainty}`),
    ...selectedVideo.flatMap((file) => (file.verification?.uncertainties || []).map((uncertainty) => `selected_file_${uncertainty}`))
  )
  // A base-work row the selected file names the target past (`baseNamed`) neither corroborates nor contradicts: it is unavailable as
  // evidence, and every other gate decides on the independently proven file alone.
  let catalogConflict = prequelAssignment && selectedVideo[0]?.baseNamed ? { status: 'unavailable', reason: 'validated_prequel_catalog_assignment',
    anidbAid: reference.proof.anidbAid, baseAnilistId: prequelAssignment.baseAnilistId, baseAnidbAid: prequelAssignment.baseAnidbAid }
    : packMismatch && !prequelAssignment ? { status: 'unavailable', reason: 'multi_video_catalog_mismatch', anidbAid: reference.proof.anidbAid } : null
  if (prequelAssignment && !catalogConflict) conflicts.push('catalog_reference_wrong_work')
  // Anime Tosho's row naming another work, the one thing against a delivery whose one selected video proves the target itself (its
  // own reading verified with nothing doubted, or its episode title spelled under a name of the target's), yields where the lines
  // state the target's own year or kind of work (`statesOwnYearOrKind`): its franchise pack filed under the head work, its extra under
  // the series, its sequel under the first season. A name alone, however well it matched, never outweighs the row; neither does a
  // stated year or kind beside a file the name leaves in doubt. A torrent that is unsafe or is not the one listed never yields.
  if (conflicts.length && conflicts.every((conflict) => conflict === 'catalog_reference_wrong_work') && selectedVideo.length === 1 &&
    selectedFiles.length === 1 && !wholePackFallback && !usedFileIndexHint && expectedInfoHash && expectedInfoHash === manifestInfoHash &&
    ['accepted', 'deselected'].includes(torrentSafety.verdict)) {
    const [video] = selectedVideo
    const own = [video.verification?.pathVerification, video.verification?.basenameVerification].filter(Boolean)
    const readings = [...own, video.verification?.contextualVerification, candidateVerification, manifestVerification]
    const filed = (!uncertainties.length && video.verification?.verdict === 'verified') ||
      (episodeTitleProof(video.path, target, manifestName || candidate?.title || '') && readings.some((reading) => reading?.matchedAlias))
    // The year or kind separates the target from the work the row names only where that is its validated base work (the row says the
    // bytes are the franchise's). A row naming another work, beside a name a related work answers to as well (a remake's, an
    // alternative's), is that work's word against the year the name claims: the row stands.
    const sharedName = readings.some((reading) => reading?.matchedAlias && relatedAny(originalTarget, (relation) =>
      titleAny(relation, (title) => canonicalAlias(title).base === canonicalAlias(reading.matchedAlias).base)))
    if (filed && (prequelAssignment || !sharedName) && statesOwnYearOrKind(originalTarget, [candidate?.title, manifestName, video.path])) {
      conflicts.length = 0
      catalogConflict = { status: 'unavailable', reason: 'stated_identity_over_catalog_filing', anidbAid: reference.proof.anidbAid,
        ...(prequelAssignment ? { baseAnilistId: prequelAssignment.baseAnilistId, baseAnidbAid: prequelAssignment.baseAnidbAid } : {}) }
    }
  }
  // Two selected files stating the same episode from different folders (`Part 1/- 03` and `Part 2/- 03`, `Disc 1/- 02` and `Disc 2/-
  // 02`, `Show/- 07` and `Show (2007)/- 07`) are two episodes, whichever of them the target's is; unless the folders differ only by
  // copy words (`720p/` and `1080p/`, `Dub/` and `Sub/`, `BD/` and `TV/`, `[GroupA] Show/` and `[GroupB] Show/`, `v2`): two copies of
  // one episode. Files stating two seasons (`S01E07`, `S02E07`) are two episodes too.
  const folderOf = (file) => file.path.slice(0, file.path.lastIndexOf('/') + 1).split('/')
    .map((segment) => bracketWords(segment.replace(/^(?:\s*\[[^\]]*\])+/, '')).filter((word) => /^\d+$/.test(word) ||
      !(TECHNICAL_BRACKET_TOKEN.test(word) || EDITION_BRACKET_TOKEN.test(word) || /^(?:\d{3,4}p|4k|uhd|fhd|raws?|tv)$/.test(word))).join(' ')).join('/') +
    `|${Number(/(?:^|[^A-Za-z0-9])S(\d{1,2})E\d/i.exec(spacedLeaf(file.path))?.[1] ?? 0)}`
  if (selectedVideo.some((file, index) => selectedVideo.some((other, at) => at > index && folderOf(other) !== folderOf(file) &&
    episodesFromFileName(other.path).some((n) => episodesFromFileName(file.path).includes(n))))) {
    uncertainties.push('delivery_selected_sibling_group_files')
  }
  if (selectedVideo.length && selectedVideo.some((file) => file.verification?.verdict !== 'verified')) {
    uncertainties.push('selected_file_identity_or_episode_unproven')
  }

  let verdict = 'ambiguous'
  if (conflicts.length) verdict = 'contradicted'
  else if (!expectedInfoHash || !manifestInfoHash || !selectedVideo.length || uncertainties.length) verdict = 'ambiguous'
  else if (selectedVideo.every((file) => file.verification?.verdict === 'verified')) verdict = 'verified'
  // Doubts of whose name a torrent states and which count its numbers follow, settled by evidence beyond its names: a pack
  // named as the target and closed by its count (`countClosedPack`); for the torrent's only video, the week a series'
  // weekly release went out (`weeklyAiringDoubt`; each reading stating one number, or the file name doing so, and one season
  // at most, no kind word), or, for numbering doubts only, the key's own episode title beside a number the key carries.
  let settled = null
  const file = selectedVideo.length === 1 && !conflicts.length && verdict === 'ambiguous' && expectedInfoHash && manifestInfoHash &&
    !wholePackFallback && !usedFileIndexHint ? selectedVideo[0] : null
  const readings = file ? [candidateVerification, manifestVerification, file.verification?.pathVerification, file.verification?.basenameVerification].filter(Boolean) : []
  const ownReadings = file ? [file.verification?.pathVerification, file.verification?.basenameVerification].filter(Boolean) : []
  /** @type {Array<[string | null | undefined, any]>} */
  const listing = [[candidate?.title, candidateVerification], [manifestName, manifestVerification]]
  if (file && multiVideo) {
    if (uncertainties.every((uncertainty) => COUNT_SETTLES.test(uncertainty)) && readings.some((reading) => reading.matchedAlias) &&
      countClosedPack(target, paths, file.path, publishedAt, ownReadings, listing)) settled = 'count'
  } else if (file && uncertainties.every((uncertainty) => AIRING_SETTLES.test(uncertainty)) && !fileNameNamesOtherWork(file.path, target, ownReadings, listing)) {
    const basename = file.path.split('/').pop()
    const stated = [...new Set(readings.map((reading) => reading.statedEpisode).filter((n) => n != null))]
    // A number only the file name's reader finds counts as written two digits wide (`_02_-_Fool's_mate`), never a bare
    // digit closing a name (`Show 4 - Title`: another work's name).
    const named = stated.length ? stated
      : episodesFromFileName(basename, { target }).filter((n) => new RegExp(`(?<![0-9])${String(n).padStart(2, '0')}(?![0-9])`).test(basename))
    const lines = [candidate?.title, manifestName, basename].filter(Boolean)
    // Every season a reading states, or a line beyond the target's own names (`Season 3`, `3rd Season`, `S03E01`, ` S3 `).
    const seasons = [...new Set([...readings.map((reading) => reading.statedSeason),
      ...lines.flatMap((line) => [...maskLiteralTargetTitles(line.replace(/[_.]/g, ' '), target).matchAll(STATED_SEASON)].map((m) => Number(m[1] || m[2] || m[3])))]
      .filter((n) => n != null))]
    const ownSeason = seasons.length <= 1 && (!seasons.length || named.some((n) => statesOwnSeason(target, seasons[0], n)))
    const scene = target?.sceneNumbering
    // Lines stating different numbers (`Show S02E10` holding `Show - 22.mkv`) settle as counts of the one key, each read on
    // the lines stating it.
    const readingLines = [[candidate?.title, candidateVerification], [manifestName, manifestVerification], [file.path, file.verification?.pathVerification],
      [basename, file.verification?.basenameVerification]]
    const stating = (n) => { const own = readingLines.filter(([line, reading]) => line && reading?.statedEpisode === n).map(([line]) => line); return own.length ? own : lines }
    const airing = named.map((n) => weeklyAiringDoubt(target, { lines, episode: n, season: seasons[0] ?? null, stating: stating(n),
      run: ownRunNumbers(candidate?.title, n, candidate?.groupListing) }, publishedAt))
    // A smaller second number beside one stated, none of the key's numbers (`469_AG193` for key 190, `- 13 (02)` for key 1), is the
    // season's own count of another episode: no date places it.
    const keyNumbers = [target?.nextEpisode, target?.absoluteEpisode, target?.mappedEpisode, ...(target?.weeklyRelease?.numbers || [])].map(Number)
    const secondApart = named.some((n) => lines.some((line) => { const second = statedSecondNumber(line, n); return second != null && second < n && !keyNumbers.includes(second) }))
    // A number counted on past the key is the key's only where a chain count may be read at all (`chainCountOpen`).
    const countedOpen = named.every((n) => !countedOnKey(target, n, seasons[0]) || lines.every((line) => chainCountOpen(target, line, n, publishedAt)))
    if (secondApart || !countedOpen) settled = null
    else if (named.length >= 1 && ownSeason && !targetIsExtra(target) && !lines.some((line) => unownedWorkKind(line, target)) && airing.every((doubt) => !doubt)) settled = 'airing'
    // Out after its week, a number counted on from the prequels (`Show - 26`, the second season's key 2 after 24) places it
    // when nothing else answering to the name holds that number; a line stating the key itself must prove it on its own.
    else if (named.some((n) => n !== Number(target?.nextEpisode)) && ownSeason && !targetIsExtra(target) && uncertainties.every((uncertainty) => COUNTED_ON_SETTLES.test(uncertainty)) &&
      !lines.some((line) => unownedWorkKind(line, target)) && named.every((n, i) => n === Number(target?.nextEpisode)
      ? readingLines.some(([line, reading]) => line && reading?.statedEpisode === n && reading.verdict === 'verified')
      : airing[i] === 'window' && !weeklyAiringDoubt(target, { lines, episode: n, season: seasons[0] ?? null, stating: stating(n) }, publishedAt, { late: true }))) settled = 'counted_on'
    else if (named.length === 1 && ownSeason && uncertainties.every((uncertainty) => TITLE_SETTLES.test(uncertainty)) &&
      [target?.nextEpisode, target?.absoluteEpisode, target?.mappedEpisode].map(Number).includes(named[0]) &&
      !(scene && (scene.sameNumberKey != null || scene.shift === 'merge')) && lines.some((line) => namesOwnEpisodeTitle(line, target))) settled = 'title'
    // A torrent whose name proves the target and its episode, its one video at its root named short by its group (`[Grp] <Long
    // Title> - 08` holding `[Grp] tsuiho - 08.mkv`): a file stating that episode alone (a one-episode work's none) under words the target's
    // own names spell, no related work's, stating no season, kind or other year, is that episode.
    else if (uncertainties.length === 1 && candidateVerification.verdict === 'verified' && !candidateVerification.isPack && !file.path.includes('/') && ownReadings.every((reading) => reading.statedSeason == null) &&
      String(episodesFromFileName(basename, { target })) === String(isMultiEpisode(target) ? [candidateVerification.statedEpisode] : []) &&
      ![...maskLiteralTargetTitles(basename.replace(/[_.]/g, ' '), target).matchAll(STATED_SEASON)].length && !unownedWorkKind(basename, target) &&
      explicitTitleYears(basename).every((year) => year === Number(target?.year)) && !fileNameNamesOtherWork(file.path, target, ownReadings, [], { ownOnly: true })) settled = 'named'
  }
  if (settled) verdict = 'verified'
  // Proof outside the name: the delivery's one selected video is a file the release index hash-proves as the target's episode
  // (`hashProvenFileIndex`), or it spells the episode's own title (`episodeTitleProof`). A hash proof is AniDB's identification of
  // those bytes and settles every identity doubt and conflict; a title settles the episode (its number's conflicts) once a name
  // matched the work, never Anime Tosho's row naming another work. A torrent that is unsafe or is not the one listed is never proven so.
  // Neither makes a release naming itself another kind of work (`Plastic Nee-san OAD` for the ONA series) an episode of the series:
  // the index files such a work's bytes under the series' entry; nor does a title prove a release naming another work beside the target
  // (`| Higurashi Gou`, whose episodes repeat the 2006 series' arc titles).
  const otherKind = conflicts.some((conflict) => /(?:^|_)work_kind_for_series$/.test(conflict))
  const otherWork = conflicts.some((conflict) => conflict === 'catalog_reference_wrong_work' || /(?:^|_)alternative_names_other_work$/.test(conflict))
  const proofVideos = selectedFiles.filter((file) => file.video)
  const proofHash = manifestInfoHash || expectedInfoHash
  const proofReadings = proofVideos.length === 1 ? [proofVideos[0].verification?.pathVerification, proofVideos[0].verification?.basenameVerification,
    proofVideos[0].verification?.contextualVerification, candidateVerification, manifestVerification] : []
  const proof = proofVideos.length !== 1 || otherKind || !['accepted', 'deselected'].includes(torrentSafety.verdict) || (expectedInfoHash && manifestInfoHash && expectedInfoHash !== manifestInfoHash)
    ? null
    : hashProvenFileIndex(target, proofHash, files, isDeliveryVideoPath) === proofVideos[0].index
      ? 'hash'
      // The title settles which episode only once a name settled which work: a reading matched a name of the target's own (not a
      // file of another work led by the target's words that happens to spell the title).
      : episodeTitleProof(proofVideos[0].path, target, manifestName || candidate?.title || '') && !otherWork &&
        proofReadings.some((reading) => reading?.matchedAlias) ? 'title'
        // SeaDex's listing for the target's own id names this file as the key (`seadexProvenFileIndex`): it settles which work and which
        // episode the names leave open or read as another's (`Gintama Season 8` for `Gintama.`); never Anime Tosho's row or a listed name naming
        // another work, nor a torrent published before the target aired.
        : manifestInfoHash && seadexProvenFileIndex(candidate, target, files) === proofVideos[0].index &&
          !otherWork && !conflicts.some((conflict) => /released_before_(?:target|episode)_aired$/.test(conflict)) ? 'seadex' : null
  if (proof) verdict = 'verified'

  return {
    version: BENCHMARK_FILE_VERIFIER_VERSION,
    verdict,
    ...(proof ? { proof: { by: proof, conflicts: [...new Set(conflicts)], doubts: [...new Set(uncertainties)] } } : {}),
    expectedInfoHash,
    ...(reference.proof ? { catalogReference: reference.proof } : {}),
    ...(catalogConflict ? { catalogConflict } : {}),
    manifestInfoHash,
    infoHashMatches: expectedInfoHash && manifestInfoHash ? expectedInfoHash === manifestInfoHash : null,
    manifestName,
    fileCount: files.length,
    videoFileCount,
    torrentSafety,
    selectedFileIndexes,
    selectedFiles,
    usedFileIndexHint,
    fileIndexHintStatus,
    candidateVerification,
    manifestVerification,
    resolvedPackageSiblingConflicts: resolvedSiblingConflicts,
    ...(continuousPack ? { continuousPack } : {}),
    ...(settled ? { settled: { by: settled, doubts: [...new Set(uncertainties)] } } : {}),
    conflicts: proof ? [] : [...new Set(conflicts)],
    uncertainties: settled || proof ? [] : [...new Set(uncertainties)]
  }
}

/**
 * The runtime counterpart of the benchmark's file oracle.
 *
 * A completed WebTorrent swarm is not enough to mark an AutoGrab episode ready: several
 * targets can share the same hash, and a pack can contain identically numbered siblings.
 * It reuses the file oracle's identity proof. Parent extras still need the richer relation
 * mapping before an automatic local association can be published. Ordinary entries do not
 * require a redundant season token once their own file identity has been verified.
 *
 * @param {{ title?: string, infoHash?: string, guid?: string }} candidate
 * @param {import('./types.js').GrabTarget & { rawSearchTitles?: string[], episodes?: number, partHint?: number }} target
 * @param {{ infoHash?: string, name?: string, files?: Array<{path?: string, name?: string, length?: number}> } | null | undefined} manifest
 * @param {number} fileIndex
 */
export function verifySeasonalRuntimeFileMapping (candidate, target, manifest, fileIndex, opts = {}) {
  const index = fileIndex
  const verification = verifyBenchmarkTorrentManifest(candidate, target, manifest, {
    catalogReference: opts.catalogReference,
    selectedFileIndexes: Number.isInteger(index) ? [index] : [],
    wholePackFallback: false,
    usedFileIndexHint: false
  })
  const runtimeUncertainties = []
  // A format label alone cannot establish parent/extra ownership. A native exact-hash assignment plus a verified selected file can; an
  // unnumbered OVA or ONA additionally needs to be the torrent's sole video and a standalone one-episode target. A numbered file
  // remains the ordinary path.
  const file = manifest?.files?.[index]
  const selectedFileProof = verification.selectedFiles.find(entry => entry.index === index)?.verification
  // A number inside a literal work title (Black Magic M-66) is not episode 66. Use the target-aware file oracle's episode reading after
  // it has verified the immutable path, rather than reparsing an isolated basename without context.
  const explicitEpisodes = [...new Set([
    selectedFileProof?.basenameVerification?.statedEpisode,
    selectedFileProof?.pathVerification?.statedEpisode
  ].filter(episode => Number.isInteger(episode) && episode > 0))]
  const wanted = allowedSearchEpisodes(target)
  const ownedNumberedExtra = verification.verdict === 'verified' &&
    readCatalogReference(opts.catalogReference, candidate, target, manifest)?.status === 'matched' &&
    explicitEpisodes.some(episode => episode > 0 && wanted.includes(episode))
  const videoIndexes = (manifest?.files || []).flatMap((entry, fileIndex) =>
    isVideoFilePath(entry?.path || entry?.name || '') ? [fileIndex] : [])
  const ownedUnnumberedStandaloneExtra = verification.verdict === 'verified' &&
    verification.catalogReference?.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION &&
    verification.catalogReference?.status === 'matched' &&
    ['OVA', 'ONA'].includes(formatOf(target)) &&
    Number(target?.episodes) === 1 && Number(target?.nextEpisode) === 1 &&
    isStandaloneTarget(target) && explicitEpisodes.length === 0 &&
    videoIndexes.length === 1 && videoIndexes[0] === index
  const episodeProof = verification.catalogReference?.episodeProof
  const ownedCatalogEpisodeExtra = verification.verdict === 'verified' &&
    ['OVA', 'ONA', 'SPECIAL'].includes(formatOf(target)) &&
    episodeProof?.status === 'matched' && episodeProof.fileIndex === index &&
    episodeProof.filePath === (file?.path || file?.name) &&
    episodeProof.fileLength === file?.length &&
    videoIndexes.length === 1 && videoIndexes[0] === index
  // SeaDex's listing for the extra's own id names this very file as its key (`seadexProvenFileIndex`).
  const ownedSeadexFile = verification.verdict === 'verified' && verification.proof?.by === 'seadex' &&
    verification.selectedFileIndexes.length === 1 && verification.selectedFileIndexes[0] === index
  if (targetIsExtra(target) && !ownedNumberedExtra && !ownedUnnumberedStandaloneExtra && !ownedCatalogEpisodeExtra && !ownedSeadexFile) {
    runtimeUncertainties.push('runtime_extra_target_requires_relation_proof')
  }
  const verdict = verification.verdict === 'verified' && runtimeUncertainties.length === 0
    ? 'verified'
    : verification.verdict === 'contradicted'
      ? 'contradicted'
      : 'ambiguous'
  return {
    verdict,
    fileIndex: Number.isInteger(index) ? index : null,
    verification,
    conflicts: verification.conflicts,
    uncertainties: [...new Set([...verification.uncertainties, ...runtimeUncertainties])]
  }
}

/**
 * Persistable verification ledger for every accepted benchmark row.
 *
 * `confirmed_clean` is deliberately strict: an entry is only clean when every torrent row
 * the production matcher accepted can be independently verified. The benchmark report also
 * exposes "verified availability" (one proven usable candidate) as a separate, weaker fact.
 */
export function verifyBenchmarkAccepts (accepted, target) {
  const candidates = (accepted || []).map((candidate) => verifyBenchmarkCandidate(candidate, target))
  const torrent = candidates.filter((candidate) => !candidate.seadex)
  const counts = {
    verified: torrent.filter((candidate) => candidate.verdict === 'verified').length,
    ambiguous: torrent.filter((candidate) => candidate.verdict === 'ambiguous').length,
    contradicted: torrent.filter((candidate) => candidate.verdict === 'contradicted').length,
    seadexVerified: candidates.filter((candidate) => candidate.seadex && candidate.verdict === 'verified').length,
    uncertain: torrent.filter((candidate) => candidate.uncertainties?.length).length
  }
  let entryVerdict = 'no_torrent_accept'
  if (torrent.length) {
    if (counts.contradicted) entryVerdict = 'unsafe_accept'
    else if (counts.verified && !counts.ambiguous) entryVerdict = 'confirmed_clean'
    else if (counts.verified) entryVerdict = 'confirmed_with_ambiguous'
    else entryVerdict = 'ambiguous_only'
  }
  return {
    version: BENCHMARK_VERIFIER_VERSION,
    entryVerdict,
    counts,
    candidates
  }
}
