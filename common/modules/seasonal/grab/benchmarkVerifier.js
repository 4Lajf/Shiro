/**
 * Conservative, evidence-only verifier for seasonal-search benchmarks.
 *
 * This deliberately does not call `resolveReleaseToTarget`: the benchmark needs an
 * independent check on rows that the resolver already accepted. Its vocabulary is smaller
 * than production's on purpose. A row without enough literal evidence is `ambiguous`, never
 * promoted to a confirmed match merely because it looks plausible.
 */
import {
  foldAlnum,
  partSplitNumber,
  punctuationSeasonMismatch,
  releaseEpisodeSpan,
  releaseSeasonSpan,
  releaseAliasSegments,
  seasonTokenFromReleaseTitle,
  stripReleaseNoise,
  stripSeasonWords
} from './titleNormalize.js'
import { allowedSearchEpisodes, prequelContinuousPackMapping } from './episodeMapping.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'
import { maskLiteralTargetTitles } from '../../anime/titleOwnedTokens.js'
import { findDangerousTorrentFiles } from '../../torrentSafety.js'
import { catalogReferenceTarget, readCatalogReference, readBaseSeriesMapping, readPrequelBaseMapping, ANIMETOSHO_CATALOG_REFERENCE_VERSION } from './catalogReference.js'
import { episodesFromFileName } from '../../anime/episodeFromName.js'
import { extrasParentTitles } from './baselineOrSearch.js'
import { extraBaseKey, extraBaseTokens, extraFamilyKey, extraLikeFormat, standaloneExtraAliasOwners, standaloneExtraBaseExtensionOwners, standaloneExtraIndexGeneration, standaloneExtraRelationFacts } from './standaloneExtraIndex.js'
import { RELEASE_GROUP_SPELLINGS, EDITION_WORK_BASE_KEYS } from './releaseGroupRegistry.js'

// Only validated, exact-hash source evidence can grant these alias readings. A
// serializable target flag cannot manufacture this privilege during report replay.
const sourceBoundTargets = new WeakSet()
const sourceBoundOriginalTargets = new WeakMap()
// A matched catalog row removes the target's own spellings from its relations. Installment
// distinctiveness is still judged against the unreduced relation titles.
const catalogReducedTargetRelatedTitles = new WeakMap()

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
  // Keep the unstripped relation titles: a matched catalog row removes the target's own
  // spellings from its relations, which must not make a shared subtitle look distinctive.
  const relatedTitles = (originalTarget.relatedTitles || []).flatMap(relation => relation.titles || [])
  sourceBoundOriginalTargets.set(target, { sharedAliases, relatedTitles })
  return target
}

export const BENCHMARK_VERIFIER_VERSION = 'strict-title-v21'
/** Proof derived from the immutable `info` dictionary and its actual file list. */
export const BENCHMARK_FILE_VERIFIER_VERSION = 'strict-file-v26'
/** Raw `.torrent` evidence is retained so reports can re-derive the saved file manifest. */
export const BENCHMARK_TORRENT_EVIDENCE_VERSION = 'torrent-evidence-v1'

const GENERIC_TITLE_WORDS = new Set([
  'a', 'an', 'the', 'anime', 'animation', 'episode', 'episodes', 'film', 'movie',
  'ova', 'oad', 'ona', 'part', 'season', 'series', 'special', 'specials', 'tv'
])

function normalizeReleaseBrackets (value) {
  return String(value || '').replace(/[「『]/g, '[').replace(/[」』]/g, ']')
}

const SEASON_ORDINALS = { first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th' }
function normalizeSeasonOrdinals (value) {
  return String(value || '').replace(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?=\s+season\b)/gi,
    word => SEASON_ORDINALS[word.toLowerCase()])
}
function sourceReleaseTypography (value, target) {
  const title = normalizeReleaseBrackets(value)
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

/**
 * Canonical key used by the frozen-corpus alias ownership ledger. Keeping the strength
 * threshold beside the verifier prevents the producer and independent report replay from
 * disagreeing about which short/generic names are capable of proving an identity.
 */
export function strongNormalizedAliasKey (title) {
  return isStrongAlias(title) ? foldAlnum(title) : null
}

function targetAliases (target) {
  const raw = Array.isArray(target?.rawSearchTitles) && target.rawSearchTitles.length
    ? target.rawSearchTitles
    : target?.titles || []
  const seen = new Set()
  const out = []
  for (const value of raw) {
    const title = String(value || '').trim()
    const key = foldAlnum(title)
    if (!key || seen.has(key)) continue
    seen.add(key)
    let body = stripSeasonWords(title).body || title
    // A bare sequel digit is season syntax only with a frozen season fact and
    // another literal catalog alias spelling that season explicitly.
    const season = Number(target?.seasonHint)
    if (body === title && season > 1 && raw.some(value => stripSeasonWords(value).season === season)) {
      body = title.replace(new RegExp(`\\s+${season}$`), '').trim()
    }
    const bodyKey = foldAlnum(body)
    const sourceBound = sourceBoundTargets.has(target)
    out.push({ title, key, body, bodyKey, strong: isStrongAlias(title) || (sourceBound && key.length >= 4), bodyStrong: isStrongAlias(body) || (sourceBound && bodyKey.length >= 4) })
  }
  return out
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

/** A catalog format qualifier that only disambiguates a relation's title: `Piano no Mori (TV)`. */
const RELATION_FORMAT_QUALIFIER = /^(.*?\S)\s*[([]\s*(?:tv|tv series|movie|film|ova|ona|special)\s*[)\]]\s*$/i

/**
 * On a MOVIE target, aliases that differ from a related work's title only by a catalog
 * qualifier, and so are shared with that work unless the release names the target's year:
 * - the target's own metadata year (`Dragon Ball Z 2013` and `DBZ (2013)` on the 2013 film
 *   beside the PARENT series `Dragon Ball Z`/`DBZ`, `Lupin III (2019)` beside the PARENT
 *   `Lupin III`). `identityKeyForTarget` removes that year from both sides, so a yearless
 *   headline reaches the alias without naming anything the relation does not also own;
 * - the relation's format qualifier (the film `Piano no Mori` beside the series
 *   `Piano no Mori (TV)`, the special `Ongaku Shoujo` beside `Ongaku Shoujo (TV)`): a series
 *   release names the base title, never the qualifier.
 * Only a film is left without a second discriminator: it has no episode structure of its own
 * to tell it from a same-named series, so a yearless `Dragon Ball Z` cannot be told from its
 * PARENT. A series target keeps its literal and year aliases exactly as before: its releases
 * carry episode numbers and ranges that a different-format relation does not own (`Green
 * Green 1-12` beside the 1-episode OVA `Green Green`, `Kemurikusa (TV) - 01 ~ 12` beside the
 * 2-episode ONA `Kemurikusa`), a same-format remake is held by `unproven_remake_identity`, and
 * a sequel season (`Gurazeni (2018)` on Season 2 beside the PREQUEL `Gurazeni`) by the
 * season, part and absolute-episode gates. A series target also keeps its literal title
 * beside a qualified film (`One Piece` beside `ONE PIECE (Movie)`).
 */
const qualifierSharedCache = new WeakMap()
function qualifierSharedAliasKeys (target) {
  if (!target || typeof target !== 'object') return new Set()
  if (qualifierSharedCache.has(target)) return qualifierSharedCache.get(target)
  const out = new Set()
  if (String(target.format || '').toUpperCase() !== 'MOVIE') {
    qualifierSharedCache.set(target, out)
    return out
  }
  const exact = new Set()
  const qualified = new Set()
  for (const relation of Array.isArray(target.relatedTitles) ? target.relatedTitles : []) {
    for (const title of Array.isArray(relation?.titles) ? relation.titles : []) {
      const key = foldAlnum(title)
      if (key) exact.add(key)
      const base = RELATION_FORMAT_QUALIFIER.exec(String(title || '').trim())
      if (base && foldAlnum(base[1])) qualified.add(foldAlnum(base[1]))
    }
  }
  const year = Number(target.year)
  const season = benchmarkSeasonHint(target)
  const yearShared = exact.size && year >= 1900 && year <= 2100 && !(Number.isFinite(season) && season > 1)
  for (const alias of exact.size ? targetAliases(target) : []) {
    if (qualified.has(alias.key)) out.add(alias.key)
    if (!yearShared || !new RegExp(`\\b${year}\\b`).test(alias.title)) continue
    const withoutYear = alias.title.replace(new RegExp(`[([]?\\b${year}\\b[)\\]]?`, 'g'), ' ')
    if (exact.has(foldAlnum(withoutYear)) &&
        identityKeyForTarget(alias.title, target) === identityKeyForTarget(withoutYear, target)) out.add(alias.key)
  }
  qualifierSharedCache.set(target, out)
  return out
}

/**
 * Every alias this release cannot use as proof: exact relation titles, plus qualifier-only ones
 * without the target year. `contextYears` are the years stated by the immutable directories
 * that contain a manifest file (`[Drag] Piano no Mori (2007) (BD)/[Drag] Piano no Mori (BD).mkv`);
 * they count only when the file itself states no other year.
 */
function sharedAliasKeysForRelease (releaseTitle, target, contextYears = []) {
  const shared = sharedRelatedAliasKeys(target)
  const year = Number(target?.year)
  const ownYears = explicitTitleYears(releaseTitle)
  const statesYear = ownYears.includes(year) ||
    (contextYears.includes(year) && ownYears.every(value => value === year))
  if (!statesYear) {
    for (const key of qualifierSharedAliasKeys(target)) shared.add(key)
  }
  return shared
}

/**
 * Report the exact shared alias a release literally names. The caller uses this only when
 * `titleEvidence` found no target-specific literal identity, so it explains why the result is
 * deliberately unproven instead of looking like a generic missing-title row.
 */
function sharedRelatedAliasEvidence (releaseTitle, target, contextYears = []) {
  const identityKey = releaseIdentityKeyForTarget(releaseTitle, target)
  if (!identityKey) return null
  const shared = sharedAliasKeysForRelease(releaseTitle, target, contextYears)
  if (!shared.size) return null
  for (const alias of targetAliases(target)) {
    if (alias.strong && shared.has(alias.key) && identityKey === identityKeyForTarget(alias.title, target)) {
      return alias.title
    }
  }
  return null
}

function adaptationAliasKey (title, year) {
  let value = String(title || '').normalize('NFKC').replace(/×/g, 'x')
  const number = Number(year)
  if (number >= 1900 && number <= 2100) {
    // Only the alias owner's complete metadata-year suffix is removable. A
    // title-owned number or an unrelated year remains part of the work name.
    value = value.replace(new RegExp(`(?:\\s+${number}|\\s*\\(${number}\\)|\\s*\\[${number}\\])\\s*$`), '')
  }
  return foldAlnum(value)
}

/** Different adaptations can own the same title with only a catalog year suffix. */
function alternativeAdaptationAliases (alias, target) {
  if (!alias || target?.format !== 'TV') return []
  const own = adaptationAliasKey(alias, target.year)
  return (target.relatedTitles || []).filter(relation =>
    relation.relationType === 'ALTERNATIVE' && relation.format === target.format &&
    Number(relation.id) !== Number(target.anilistId) &&
    (relation.titles || []).some(title => adaptationAliasKey(title, relation.year) === own))
}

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
 * marker presence is still required independently by `hasExpectedExtraMarker`, and all other
 * work markers remain in the key to veto parent/sibling leakage.
 */
function stripExpectedExtraMarker (value, target) {
  const format = String(target?.format || '').toUpperCase()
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
  // Join dotted codec names and separate audio channel suffixes before the
  // scene separators are tokenized (H.265, Opus2.0, FLAC2.0).
  let technical = scene?.[3].replace(/\bH\.(26[45])\b/gi, 'h$1')
    .replace(/\b(Opus|FLAC|AAC|AC3|EAC3|DDP)(\d)/gi, '$1 $2').replace(/\./g, ' ')
  if (scene && technical && !isTechnicalBracketContent(technical, target)) {
    // Scene files sometimes repeat their complete series title after S01E01.
    // Consume that repetition only when the pre-episode work is independently
    // the target and the remaining suffix consists solely of encode metadata.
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

function releaseIdentityKeyForTarget (releaseTitle, target) {
  const headline = releaseIdentityHeadline(sourceSceneIdentity(sourceReleaseTypography(releaseTitle, target), target))
  const key = identityKeyForTarget(headline, target)
  if (sourceBoundTargets.has(target)) {
    const binding = sourceBoundOriginalTargets.get(target)
    const ownKeys = binding.identityKeys ||= new Set(targetAliases(target).filter(alias => alias.strong).map(alias => identityKeyForTarget(alias.title, target)))
    if (ownKeys.has(key)) return key
    for (const boundary of headline.matchAll(/\s+/g)) {
      const prefix = identityKeyForTarget(headline.slice(0, boundary.index), target)
      if (!ownKeys.has(prefix)) continue
      const suffix = headline.slice(boundary.index).trim()
      if (suffix.split(/\s+/).length < 2 || !isTechnicalBracketContent(suffix, target)) continue
      return prefix
    }
  }
  return key
}

const TECHNICAL_BRACKET_TOKEN = /^(?:\d{3,4}p|\d{1,2}bit|\d+(?:\.\d+)?|bd|bdrip|bluray|web|webrip|webdl|dl|dvd|dvdrip|remux|complete|batch|collection|v\d+|x26[45]|h\.?(?:26[45])|hevc|av1|avc|aac|ac3|eac3|dts|flac|opus|mp3|dual|multi|multiple|audio|eng|english|jpn|japanese|ita|italian|spa|spanish|ger|german|fre|french|por|ara|rus|sub(?:title)?s?|subbed|dub(?:bed)?|lossless|hi10|hdr|dv|10bit|8bit|cc|uncensored|censored|proper|repack|fix|crc)$/i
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
const EDITION_BRACKET_TOKEN = /^(?:uncen|uncensor|weekly|acc|qaac|truehd|vp9|mp4|mkv|dvdr|rerip|encode[ds]?|rev\d|\d\.?\d?ch|tri|triple|soft|hard|softsubs?|hardsubs?|hardsubbed|softsubbed|en|jp|ja|pt|es|fr|de|ru|pl|chi|chs|cht|cn|esp|español|espanol|latino|castellano|portuguese|brazilian|russian|polish|chinese|arabic|vostfr|vf)$/iu
/**
 * A bare `[10th]`..`[95th]` is an installment claim by default: long-running series catalogue
 * their 10th or 15th season as separate works (Yami Shibai 10, Yami Shibai 15) that a season-1
 * snapshot does not relate. See `anniversaryOrdinalOnOwnFilm` for the one reading as an edition.
 */
const ANNIVERSARY_ORDINAL_BRACKET = /^([1-9][05])th$/i
/** Words that put an installment number on a film (`Movie 02`, `Vol. 13`). */
const FILM_INSTALLMENT_WORD = /^(?:movie|film|gekijouban|vol|volume)$/
/**
 * `[20th]` on a numbered film is an anniversary re-release (`Detective Conan Movie 02 - The
 * Fourteenth Target (1998) [20th]`) only when everything else rules out the installment
 * reading: the target is a MOVIE, the release line outside its brackets states the target's
 * own film installment (`Movie 02`, the same word and number as a target title), and no
 * frozen relation title carries that number or ordinal. Anywhere else the ordinal stays a
 * work claim (`Yami Shibai - 01 [10th]` against Yami Shibai season 1).
 */
function anniversaryOrdinalOnOwnFilm (inner, line, target) {
  const ordinal = ANNIVERSARY_ORDINAL_BRACKET.exec(String(inner || '').trim())
  if (!ordinal || target?.format !== 'MOVIE') return false
  const number = Number(ordinal[1])
  const words = text => String(text || '').normalize('NFKC').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) || []
  const claimsNumber = word => word === `${number}th` || (/^\d{1,3}$/.test(word) && Number(word) === number)
  if ((Array.isArray(target.relatedTitles) ? target.relatedTitles : []).some(relation =>
    (relation?.titles || []).some(title => words(title).some(claimsNumber)))) return false
  const installments = list => {
    const found = new Set()
    for (let index = 1; index < list.length; index++) {
      if (FILM_INSTALLMENT_WORD.test(list[index - 1]) && /^\d{1,3}$/.test(list[index])) found.add(`${list[index - 1]} ${Number(list[index])}`)
    }
    return found
  }
  const own = new Set(allTargetTitles(target).flatMap(title => [...installments(words(title))]))
  if (!own.size) return false
  const stated = installments(words(String(line || '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')))
  return [...stated].some(phrase => own.has(phrase))
}

/** Bracket words that name an edition of a work rather than a copy of it. */
const EDITION_CLAIM_TOKEN = /^(?:remaster(?:ed|s)?|hd|fhd|uhd|4k|weekly|[1-9][05]th)$/i
/** Words in a related title that make it an edition (`Remastered Edition`, `Chongzhi Ban`). */
// A bare ordinal is not here: `4th Season` is an installment, not an edition.
const RELATED_EDITION_WORD = /^(?:remaster(?:ed|s)?|hd|fhd|uhd|4k|weekly|chongzhi|edition|anniversary)$/i
/** Must equal EDITION_NOISE in scripts/build-release-group-registry.mjs. */
const EDITION_NOISE_WORD = /^(?:remaster(?:ed|s)?|hd|fhd|uhd|4k|weekly|chongzhi|edition|ban|version|ver|anniversary|\d+(?:st|nd|rd|th)|the)$/
const EDITION_WORK_BASE_KEY_SET = new Set(EDITION_WORK_BASE_KEYS)
const editionSensitiveTargets = new WeakMap()

/** Folded base titles of an edition title: without its edition words, whole and before a colon. */
function editionTitleBases (title) {
  const text = String(title || '').normalize('NFKC').toLocaleLowerCase('en-US')
  const words = part => part.match(/[\p{L}\p{N}]+/gu) || []
  if (!words(text).some(word => RELATED_EDITION_WORD.test(word))) return []
  const base = part => foldAlnum(words(part).filter(word => !EDITION_NOISE_WORD.test(word)).join(' '))
  return [base(text), text.includes(':') ? base(text.split(':')[0]) : ''].filter(key => key.length >= 4)
}

/**
 * Does the target have a separately catalogued edition of ITSELF? Either a frozen relation
 * is the target's own title plus edition words (`Zhen Hun Jie 2 Remastered Edition`,
 * `Fanren Xiu Xian Zhuan: … Chongzhi Ban`), or the catalog-derived edition index
 * (`releaseGroupRegistry.js`, built the same way from every catalog title) lists one of the
 * target's titles. A relation that merely carries an edition word for another work (a
 * franchise `50th Anniversary` film beside a new series) does not count.
 */
function targetHasCataloguedEdition (target) {
  if (!target || typeof target !== 'object') return false
  if (editionSensitiveTargets.has(target)) return editionSensitiveTargets.get(target)
  const ownKeys = new Set([
    ...allTargetTitles(target).map(foldAlnum),
    ...targetAliases(target).flatMap(alias => [alias.key, alias.bodyKey])
  ].filter(Boolean))
  const sensitive = [...ownKeys].some(key => EDITION_WORK_BASE_KEY_SET.has(key)) ||
    (Array.isArray(target.relatedTitles) ? target.relatedTitles : []).some(relation =>
      (relation?.titles || []).some(title => editionTitleBases(title).some(base => ownKeys.has(base))))
  editionSensitiveTargets.set(target, sensitive)
  return sensitive
}

/**
 * An edition word in any spelling or company (`[Remastered]`, `[Remaster 1080p]`,
 * `(HD Remaster BDRip 1080p)`, `[WEB Weekly]`, `[20th]`) claims a separately catalogued
 * edition when the target has one, so it stays identity-bearing there instead of being
 * absorbed into the technical grammar. Comparing the whole bracket phrase with relation
 * titles is not enough: an added codec or a different word form defeats that comparison.
 */
function bracketEditionIdentity (value, target) {
  const tokens = String(value || '').replace(/[_.]/g, ' ').match(/[\p{L}\p{N}]+/gu) || []
  return tokens.some(token => EDITION_CLAIM_TOKEN.test(token)) && targetHasCataloguedEdition(target)
}

/**
 * Is a bracket pure release-copy metadata? With a `target`, a bracket that carries the words
 * distinguishing one of its frozen related titles (`[R2 BD 1080p]` on Code Geass) never is.
 */
export function isTechnicalBracketContent (value, target = null) {
  if (target && bracketClaimsRelatedResidue(value, target)) return false
  const text = String(value || '').trim()
    // Scene separators may join technical tokens; retain decimal points such
    // as H.264 and 5.1 while separating H264.AAC or DVDRip.480p.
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
  if (/^(?:nvenc(?:\s+h\.26[45])?|\d{1,3}(?:\.\d+)?fps)$/i.test(text)) return true
  if (/^unofficial\s+batch$/i.test(text)) return true
  if (/^(?:complete\s+series|episodes?|eps?)\s+\d{1,4}\s*[-~–—]\s*\d{1,4}$/i.test(text)) return true
  // Scene file names commonly end with an eight-character CRC (`[AB5B4E86]`). It commits
  // to neither show nor season, so treating it as a hidden work title made a manifest's
  // exact `Show S01E01` path needlessly ambiguous.
  if (/^[a-f0-9]{8}$/i.test(text)) return true
  const tokens = text.match(/[\p{L}\p{N}.]+/gu) || []
  const serviceToken = /^(?:DSNP|SHAHID|Netflix|NF|AMZN|CR|Hulu|Funimation|YT)$/i
  // A distributor name alone can be identity-bearing. Require accompanying
  // resolution/source/codec evidence before treating it as technical metadata.
  if (tokens.some(token => serviceToken.test(token)) && !tokens.some(token =>
    /^(?:\d{3,4}p|web|webdl|webrip|bd|bdrip|bluray|hevc|avc|av1|x26[45]|aac|flac)$/i.test(token))) return false
  return tokens.length > 0 && tokens.every((token, index) => TECHNICAL_BRACKET_TOKEN.test(token) ||
    EDITION_BRACKET_TOKEN.test(token) ||
    // A region names the disc a copy came from (`US BD`, `UK.BD`, `R2JP DVD`, `R1 US DVD`) only
    // directly beside that disc; alone or elsewhere (`[US]`, `US version`, `[R2 1080p]`) it can
    // name a different cut or a sequel (`Code Geass R2`).
    (REGION_BRACKET_TOKEN.test(token) && regionBesideDisc(tokens, index)) ||
    serviceToken.test(token) || /^\d{3,4}x\d{3,4}$/i.test(token) || /^jap$/i.test(token))
}

const REGION_BRACKET_TOKEN = /^(?:us|uk|r[1-6](?:jp|us|uk|eu)?)$/i
const DISC_BRACKET_TOKEN = /^(?:bd|bdrip|bluray|dvd|dvdrip|dvdr|remux|vhs|vhsrip|ld|ldrip|laserdisc)$/i
/** Is the region token at `index` part of an unbroken run of region tokens that touches a disc word? */
function regionBesideDisc (tokens, index) {
  for (const step of [-1, 1]) {
    let at = index + step
    while (at >= 0 && at < tokens.length && REGION_BRACKET_TOKEN.test(tokens[at])) at += step
    if (at >= 0 && at < tokens.length && DISC_BRACKET_TOKEN.test(tokens[at])) return true
  }
  return false
}

// A package listing its contents does not assert that every file is an OVA. Keep this
// grammar narrow: [OVA] and [Side Story] still carry their identity warnings.
function isMixedPackageContents (value) {
  return /^(?:complete\s+)?series\s*\+\s*(?:ovas?|oads?|specials?)(?:\s*\+\s*(?:ovas?|oads?|specials?))*$/i.test(String(value || '').trim())
}

/** A leading group bracket must not hide an explicit alternate-work marker. */
export function bracketNamesSeparateWork (value) {
  return /\b(?:ova|oad|ona|specials?|side[\s-]*story|spin[\s-]*off|gaiden|recap|movie|film|remakes?|reboots?|reimagining|reimagined)\b/i.test(String(value || '')) ||
    /\b(?:part|cour)\s*\d{1,2}\b/i.test(String(value || ''))
}

function catalogBoundTechnicalBracket (value, target) {
  const label = String(value || '').trim()
  if (/^(?:weekly|reissue|un-?official|jpbd|usbd|xvid|dual[-_]?audio|dual[-_]?audo|vostfr(?:[-_]eng)?|netflix|mp3[-_]?xvid|bd[-_]?rip)$/i.test(label)) return true
  const episode = /^S0*(\d{1,2})E0*(\d{1,3})$/i.exec(label)
  return !!episode && Number(episode[1]) === benchmarkSeasonHint(target) &&
    allowedSearchEpisodes(target).includes(Number(episode[2]))
}

/** Does a target title literally own a bracket phrase such as `Part 2` or `Remake`? */
function targetOwnsBracketIdentity (value, target) {
  const phrase = String(value || '')
    .toLocaleLowerCase('en-US')
    .match(/[\p{L}\p{N}]+/gu)?.join(' ') || ''
  if (!phrase) return false
  return allTargetTitles(target).some((title) => {
    const normalized = String(title || '')
      .toLocaleLowerCase('en-US')
      .match(/[\p{L}\p{N}]+/gu)?.join(' ') || ''
    return normalized === phrase || ` ${normalized} `.includes(` ${phrase} `)
  })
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
  // "Dual Audio" is one technical phrase. A separately catalogued work called
  // "Dual" does not make every dual-audio torrent a sibling claim; the complete
  // phrase or an exact franchise suffix still does. Distributor names keep their
  // ordinary collision veto even beside a resolution/codec.
  const technicalPhrase = /^(?:dual|multi|multiple) audio$/.test(phrase)
  for (const related of Array.isArray(target?.relatedTitles) ? target.relatedTitles : []) {
    for (const title of related?.titles || []) {
      const relatedKey = foldAlnum(title)
      if (!relatedKey) continue
      const relatedPhrase = words(title)
      const exactResidue = targetKeys.some(targetKey => relatedKey === `${targetKey}${key}` || relatedKey === `${key}${targetKey}`)
      if (key.length >= 4 && relatedKey.length >= 4 && (relatedKey === key || exactResidue ||
          (!technicalPhrase && (` ${relatedPhrase} `.includes(` ${phrase} `) || ` ${phrase} `.includes(` ${relatedPhrase} `))))) return true
      // A short qualifier can still be decisive when it is exactly the residue between the
      // target and a direct relation (`Dragon Ball Z` + `[Kai]`). Do not lower the broad
      // substring threshold: that would make ordinary three-letter group tags match random
      // syllables inside a sibling title.
      if (key.length >= 3 && targetKeys.some((targetKey) =>
        relatedKey === `${targetKey}${key}` || relatedKey === `${key}${targetKey}`
      )) return true
    }
  }
  return false
}

/**
 * The target's own format word is a kind marker, not a second work title: `[OVA]` on an
 * OVA target and `[Movie]` on a MOVIE target. Every other format keeps the marker as an
 * identity claim (`[OVA]` on TV, `[Movie]` on an OVA or ONA), and the extra-identity and
 * movie/extra conflicts are still evaluated independently.
 */
function targetOwnFormatMarker (value, target) {
  const format = String(target?.format || '').toUpperCase()
  const text = String(value || '').trim()
  if (format === 'OVA') return /^(?:ova|oad|oav)$/i.test(text)
  if (format === 'MOVIE') return /^(?:the\s+)?(?:movie|film)$/i.test(text)
  return false
}

/**
 * Tracker packaging such as `ep. 1-2 of 2` (also `ep.1-3 of 3`, `ep 1 of 1`, `ep. 1-2 of ?`,
 * `Ep.1-2`) states which local episodes a torrent holds. It is neutral only when it agrees
 * with every independent fact available: a stated total equals the target's frozen episode
 * count, the range covers a wanted episode and stays within the frozen episode count, and,
 * once the immutable manifest is known, its video-file count equals the stated range. With
 * no frozen episode count the manifest is the only bound, so a bare title stays unexplained
 * (`Ep.1-26` on a 12-episode remake target, or on a target of unknown length, is a claim
 * about another version, not packaging). Any disagreement keeps it as unexplained text.
 */
function consistentEpisodePackaging (value, target, opts = {}) {
  const match = /^(?:ep|eps|episodes?)\.?\s*(\d{1,4})(?:\s*[-~–—]\s*(\d{1,4}))?(?:\s*of\s*(\d{1,4}|\?))?$/i.exec(String(value || '').trim())
  if (!match || (match[3] == null && !/^eps?\./i.test(value.trim()))) return false
  const lo = Number(match[1])
  const hi = Number(match[2] ?? match[1])
  const total = match[3] == null || match[3] === '?' ? null : Number(match[3])
  if (!(lo >= 1 && hi >= lo && (total == null || hi <= total))) return false
  const episodes = Number(target?.episodes)
  const knownEpisodes = Number.isInteger(episodes) && episodes > 0
  const manifestKnown = Number.isInteger(opts.manifestVideoFileCount)
  if (!knownEpisodes && !manifestKnown) return false
  if (knownEpisodes && (hi > episodes || (total != null && total !== episodes))) return false
  const allowed = allowedSearchEpisodes(target).filter(episode => Number.isFinite(episode) && episode > 0)
  if (allowed.length && !allowed.some(episode => episode >= lo && episode <= hi)) return false
  if (manifestKnown && opts.manifestVideoFileCount !== hi - lo + 1) return false
  return true
}

const RELEASE_GROUP_SPELLING_SET = new Set(RELEASE_GROUP_SPELLINGS)
const BRACKET_RUN = /^(?:[\s_.\-–—]*(?:\[[^\]]*\]|\([^)]*\)))*[\s_.\-–—]*$/u
/** Must equal `normalizeGroupSpelling` in scripts/build-release-group-registry.mjs. */
const groupSpelling = value => String(value || '').normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim()
const FAMILY_STOPWORDS = new Set(['the', 'and', 'of', 'no', 'to', 'wo', 'ga', 'wa', 'de', 'ni', 'na', 'mo', 'in', 'on',
  'at', 'for', 'with', 'from', 'season', 'part', 'movie', 'film', 'ova', 'ona', 'special', 'specials', 'tv'])
const familyWordCache = new WeakMap()

/** Words (3+ letters) and leading-word initialisms (`db`, `dbz`, `op`) of the target and its relations. */
function targetFamilyWords (target) {
  if (familyWordCache.has(target)) return familyWordCache.get(target)
  const out = new Set()
  const titles = [...allTargetTitles(target), ...(Array.isArray(target?.relatedTitles) ? target.relatedTitles : [])
    .flatMap(relation => relation?.titles || [])]
  for (const title of titles) {
    const words = (String(title || '').normalize('NFKC').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) || [])
    for (const word of words) if (word.length >= 3 && !/^\d+$/.test(word) && !FAMILY_STOPWORDS.has(word)) out.add(word)
    let initials = ''
    for (const word of words) {
      initials += word[0]
      if (initials.length >= 2) out.add(initials)
    }
  }
  familyWordCache.set(target, out)
  return out
}

const familyTitleWordCache = new WeakMap()
/** Only the title words (3+ letters, no stopwords) of `targetFamilyWords`, without initialisms. */
function familyTitleWords (target) {
  if (familyTitleWordCache.has(target)) return familyTitleWordCache.get(target)
  const out = new Set()
  for (const title of [...allTargetTitles(target), ...(Array.isArray(target?.relatedTitles) ? target.relatedTitles : [])
    .flatMap(relation => relation?.titles || [])]) {
    for (const word of String(title || '').normalize('NFKC').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) || []) {
      if (word.length >= 3 && !/^\d+$/.test(word) && !FAMILY_STOPWORDS.has(word)) out.add(word)
    }
  }
  familyTitleWordCache.set(target, out)
  return out
}

/** `DBZRenaissance` -> dbz, renaissance; `One_Pace` -> one, pace; `GoldenKai` -> golden, kai. */
function groupNameWords (value) {
  return String(value || '').normalize('NFKC')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/(\p{L})(\p{N})|(\p{N})(\p{L})/gu, (all, a, b, c, d) => a ? `${a} ${b}` : `${c} ${d}`)
    .toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) || []
}

/**
 * A corpus-witnessed release group (`releaseGroupRegistry.js`): the bracket, spelled as
 * witnessed (case-insensitive, never folded), led candidate titles in at least three works'
 * retained candidate pools and equals no catalog alias or alias word of any work. It is
 * neutral only in a group slot: within the bracket run before the title or the bracket run
 * after it. A registry spelling whose words or initialisms overlap the target's own or
 * related titles (`DBSuper` on Dragon Ball, `GoldenKai` on Dragon Ball Z, `One Pace` on One
 * Piece) stays identity-bearing: there a group name cannot be told from a sibling or a
 * fan-edit claim. The overlap test ignores case like the lookup does (`DBSUPER`, `goldenkai`).
 * A registry spelling never overrides a target-owned, related-title,
 * edition or separate-work reading, which are decided earlier.
 */
function corpusWitnessedReleaseGroup (inner, line, match, target) {
  if (!RELEASE_GROUP_SPELLING_SET.has(groupSpelling(inner))) return false
  const before = line.slice(0, match.index)
  const after = line.slice(match.index + match[0].length)
    .replace(/\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i, '')
  if (!BRACKET_RUN.test(before) && !BRACKET_RUN.test(after)) return false
  const family = targetFamilyWords(target)
  if (groupNameWords(inner).some(word => word.length >= 2 && family.has(word))) return false
  // The registry lookup ignores case, so the overlap test must too: `DBSUPER`, `dbsuper` and
  // `GOLDENKAI` have no case boundary to split on. Refuse any spelling whose joined letters
  // contain a family title word of 4+ letters, or begin or end with one of 3 letters
  // (`golden`+`kai`), or that open with a family initialism followed by a further name of 3+
  // letters (`db`+`super`, `dbz`+`imran`). A 3-letter word inside a name is mostly a foreign
  // function word or fragment (`les` in HorribleSubs, `des` in Exiled-Destiny), and an
  // initialism with at most two trailing letters (`Prof` beside Porco Rosso's `pr`, `MTBB`
  // beside My Teen Romantic Comedy's `mt`) carries no second name: both stay a group.
  const joined = (String(inner).normalize('NFKC').toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) || []).join('')
  if ([...familyTitleWords(target)].some(word => word.length >= 4
    ? joined.includes(word)
    : joined.startsWith(word) || joined.endsWith(word))) return false
  return ![...family].some(word => joined.startsWith(word) && joined.length - word.length >= 3)
}

/**
 * `stripReleaseNoise` correctly removes groups and technical brackets for matching, but that
 * means `[Side Story]` can disappear and leave a parent title looking exact. Retain a narrow
 * verifier-only guard for nontechnical bracket/parenthesis content the target does not own.
 */
function unaccountedBracketedIdentity (releaseTitle, target, opts = {}) {
  const line = normalizeReleaseBrackets(releaseTitle)
  // Each path segment has its own conventional leading group. A root without a
  // group must not turn the basename's `[Kaya]` into a supposed anime title.
  if (line.includes('/')) {
    return line.split('/').map((segment) => unaccountedBracketedIdentity(segment, target, opts)).find(Boolean) || null
  }
  const targetKeys = allTargetTitles(target).map(foldAlnum).filter(Boolean)
  const matcher = /\[([^\]]+)\]|\(([^)]*)\)/g
  let match
  let ordinal = 0
  let leadingGroupKey = ''
  while ((match = matcher.exec(line))) {
    const inner = String(match[1] ?? match[2] ?? '').trim()
    const startsAt = match.index === 0 || /^\s*$/.test(line.slice(0, match.index))
    const targetOwnsIdentity = targetOwnsBracketIdentity(inner, target)
    // A bilingual parenthesis is an alias list only when every complete term is
    // already recorded for this target. Native aliases are metadata evidence here;
    // they do not become new search stems or a shortcut for arbitrary bracket text.
    const aliasKey = text => String(text || '').normalize('NFKC').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]/gu, '')
    const aliasTerms = inner.split('|').map(aliasKey)
    const ownAliasKeys = new Set([...allTargetTitles(target), ...(target?.nativeTitles || [])].map(aliasKey))
    const ownedAliasList = aliasTerms.length > 1 && aliasTerms.every(key => key && ownAliasKeys.has(key))
    const residueIdentity = bracketClaimsRelatedResidue(inner, target)
    const relatedIdentity = residueIdentity || bracketPhraseMatchesRelatedTitle(inner, target)
    const editionIdentity = bracketEditionIdentity(inner, target)
    ordinal++
    // The conventional leading *square* bracket is the release group. Parentheses are often
    // part of the title itself (`(Side Story) Example Saga`), so treating the first pair of
    // either kind as a group could hide the only sibling identity from the independent oracle.
    // Later bracket content is only ignored when it is demonstrably technical rather than a
    // second work identity.
    if (
      ordinal === 1 && startsAt && match[1] != null &&
      !targetOwnsIdentity &&
      !bracketNamesSeparateWork(inner) &&
      !relatedIdentity &&
      !editionIdentity
    ) {
      leadingGroupKey = foldAlnum(inner)
      continue
    }
    if (targetOwnsIdentity || ownedAliasList) continue
    // A catalogued edition (`HD Remaster`, `Remastered Edition`) is a separate work, whatever
    // technical words accompany its edition word.
    if (editionIdentity) return inner
    if (aliasTerms.length > 1 && !relatedIdentity && isTechnicalBracketContent(inner, target)) continue
    // The Latin search fold deliberately drops native script. It must not erase
    // an unknown second work from a bilingual bracket and leave a known first term.
    if (aliasTerms.length > 1) return inner
    if (opts.sourcePackageContents && sourceBoundTargets.has(target) && inner.includes('+')) {
      const terms = inner.split('+').map(term => term.trim())
      const seasons = terms.filter(term => /^(?:S|Season\s*)\d{1,2}$/i.test(term)).map(term => Number(term.match(/\d+/)[0]))
      if (seasons.includes(benchmarkSeasonHint(target)) && seasons.length > 1 && terms.every(term =>
        /^(?:S|Season\s*)\d{1,2}$/i.test(term) || opts.sourcePackageTerms?.has(foldAlnum(term)))) continue
    }
    if (opts.sourcePackageContents && sourceBoundTargets.has(target) && opts.sourcePackageTerms?.has('movies') && /^\d{1,3}\s*[-~]\s*\d{1,3}\s*\+\s*movies?$/i.test(inner)) continue
    // Explicit own-title and source-proven package contents above may coexist.
    // Otherwise a catalog-known sibling cannot become neutral metadata or a group.
    // A contents list proven against the immutable tree (`(S01 + S02 + Zero + Movie)`, with the
    // selected season file and the sibling's own file present) names the sibling as packaged
    // beside the target. Only the residue-word reading yields to that proof; a whole related
    // title in the bracket stays identity exactly as before.
    if (relatedIdentity && !(residueIdentity && !bracketPhraseMatchesRelatedTitle(inner, target) &&
        opts.packageBracketKeys?.has(foldAlnum(inner)))) return inner
    if (opts.catalogWorkMatched && sourceBoundTargets.has(target) &&
        catalogBoundTechnicalBracket(inner, target)) continue
    if (!inner || isTechnicalBracketContent(inner, target) || isMixedPackageContents(inner)) continue
    if (anniversaryOrdinalOnOwnFilm(inner, line, target)) continue
    if (consistentEpisodePackaging(inner, target, opts)) continue
    const key = foldAlnum(inner)
    if (!key) continue
    if (opts.neutralContextKeys?.has(key)) continue
    // Torrent manifests often repeat `[Group]` in both the root folder and the filename.
    // It is still the release group, not a second work title.
    if (leadingGroupKey && key === leadingGroupKey) continue
    if (targetKeys.some((targetKey) => targetKey === key || targetKey.includes(key))) continue
    if (targetOwnFormatMarker(inner, target)) continue
    // `OVA` is too short for the normal title-word threshold, but it is still a meaningful
    // identity marker when the frozen target does not name one.
    if (bracketNamesSeparateWork(inner)) return inner
    if (corpusWitnessedReleaseGroup(inner, line, match, target)) continue
    if (key.length < 4) continue
    if (titleWords(inner).filter((word) => /[\p{L}]/u.test(word)).length) return inner
  }
  return null
}

function explicitTitleYears (releaseTitle) {
  const title = String(releaseTitle || '')
  const years = []
  const seen = new Set()
  for (const match of title.matchAll(/(?:^|[^\d])((?:19|20)\d{2})(?!\d)/g)) {
    const year = Number(match[1])
    const yearStart = Number(match.index) + match[0].lastIndexOf(match[1])
    const before = title.slice(Math.max(0, yearStart - 12), yearStart)
    const after = title.slice(yearStart + match[1].length, yearStart + match[1].length + 12)
    // Pixel dimensions are technical metadata, not production years. Cover both
    // `1920x1080` and portrait/reversed `1080x1920`, including spaced/multiplication forms.
    if (/^\s*[x×]\s*\d{3,4}(?!\d)/i.test(after) || /\d{3,4}\s*[x×]\s*$/i.test(before)) continue
    if (!seen.has(year)) {
      seen.add(year)
      years.push(year)
    }
  }
  return years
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
  // Exact native work identity plus a nonshared literal catalog name identifies
  // the entry. Installments need not repeat the name of their prequel. Original
  // shared names and season-stripped franchise heads remain insufficient.
  return !!binding && !binding.sharedAliases.has(foldAlnum(normalizeSeasonOrdinals(alias)))
}

function sourceBoundNamedExtra (value, target) {
  if (!sourceBoundTargets.has(target) || !targetIsExtra(target) ||
      !['ONA', 'OVA', 'SPECIAL'].includes(String(target?.format).toUpperCase())) return false
  // Compare the literal catalog name before the expected extra marker is removed.
  // A generic Parent OVA alias must never identify a bare Parent episode.
  const keys = sourceReleaseTypography(value, target).split('/').map(segment => foldAlnum(releaseIdentityHeadline(segment)))
  return (target.rawSearchTitles || []).some(alias => (isStrongAlias(alias) || foldAlnum(alias).length >= 4) &&
    !hasExpectedExtraMarker(alias, target) && sourceBoundOwnInstallment(alias, target) && keys.includes(foldAlnum(alias)))
}

const standaloneExtraProofs = new WeakMap()

/**
 * Relation-proven standalone extra: an OVA/ONA/Special that is nobody's child and whose
 * every name is its own across the frozen corpus.
 *
 * `unproven_extra_parent_season` exists because `Show OVA` usually means "the OVA of some
 * season of Show". That question has no answer to find when the frozen library records the
 * extra's relations, none of them is a PARENT, no related entry spells any of its names, and
 * no other corpus work (any format) owns the same installment-insensitive name, nor any other
 * extra-like work (OVA/ONA/Special/Movie/Music) the same installment- and format-insensitive
 * name. Each of those facts must be positively present: no installed index, a library entry
 * without a relation record, untyped or unreciprocated edges, an unknown episode count, or a
 * target name the index cannot vet all leave the row unproven.
 *
 * "Cannot vet" includes every name the library itself does not attest for this entry. The
 * index is built from the frozen library's AniList titles and synonyms; per-target mapping
 * titles (ani.zip/AniDB) are fetched per probe and are absent from it, so another entry may
 * own the same mapping title without the index seeing it. A name whose index owners do not
 * include the target is therefore unknown, never unique.
 *
 * This proof only removes the parent-season question. It never substitutes for the
 * OVA/ONA/Special marker (`unproven_extra_identity`): corpus uniqueness says nothing about
 * same-name works outside the corpus (live-action dramas, Western cartoons, other anime).
 *
 * For the same reason uniqueness alone is not enough even with the marker. The corpus is the
 * frozen library plus one relation hop, so a same-name work outside it reads as absent, not
 * unknown: the 1995 OVA `Tobira wo Akete (1995)` / `Open the Door` (AniList 1979, no
 * relations) is corpus-unique, yet the unrelated 1986 film `Tobira wo Akete` / `Open the Door`
 * (AniList 3192, no relations, outside the library) answers to the same names. The proof
 * therefore also needs the release line itself to state the target's own production year
 * (checked by the caller). That is a fact the line asserts, not one inferred from what the
 * corpus happens to contain; a line stating another year is already `unproven_title_year`.
 * The year never breaks a tie the corpus does see (same-name remakes stay unproven).
 *
 * Returns `{ episodes, year }` (the target's known episode count, for overrun checks, and
 * its production year, which the release line must state) or `null`.
 */
function standaloneExtraProof (target) {
  if (!target || typeof target !== 'object') return null
  const generation = standaloneExtraIndexGeneration()
  const cached = standaloneExtraProofs.get(target)
  if (cached?.generation === generation) return cached.proof
  const proof = computeStandaloneExtraProof(target)
  standaloneExtraProofs.set(target, { generation, proof })
  return proof
}

function computeStandaloneExtraProof (target) {
  const format = String(target?.format || '').toUpperCase()
  if (!['OVA', 'ONA', 'SPECIAL'].includes(format) || !targetIsExtra(target)) return null
  // A season the catalog itself states is handled by the ordinary season checks.
  if (Number(target?.seasonHint) > 0 || Number(target?.extrasParentSeasonHint) > 0) return null
  // An unknown episode count cannot bound a release's episode range (see the overrun checks).
  const episodes = Number(target?.episodes)
  if (!Number.isSafeInteger(episodes) || episodes < 1) return null
  // Without a known production year no release line can state it (see above).
  const year = Number(target?.year)
  if (!Number.isSafeInteger(year) || year < 1900 || year > 2100) return null
  const anilistId = Number(target?.anilistId)
  const facts = standaloneExtraRelationFacts(anilistId)
  if (!facts || facts.relations !== 'standalone' || facts.format !== format) return null
  const related = Array.isArray(target?.relatedTitles) ? target.relatedTitles : []
  if (related.some(relation => relation?.relationType === 'PARENT')) return null
  if (sharedRelatedAliasKeys(target).size) return null
  if (Array.isArray(target?.collidedAliasKeys) && target.collidedAliasKeys.length) return null
  const names = [...new Set([...allTargetTitles(target), target?.title, target?.english, target?.displayTitle,
    ...(Array.isArray(target?.mappingTitles) ? target.mappingTitles : [])]
    .map(title => String(title || '').trim()).filter(title => foldAlnum(title).length >= 4))]
  if (!names.some(isStrongAlias)) return null
  const relatedFamily = new Set()
  const relatedBase = new Set()
  const relatedBaseWords = []
  for (const relation of related) {
    for (const title of relation?.titles || []) {
      relatedFamily.add(extraFamilyKey(title))
      if (extraLikeFormat(relation?.format)) relatedBase.add(extraBaseKey(title))
      relatedBaseWords.push(extraBaseTokens(title))
    }
  }
  for (const name of names) {
    const owners = standaloneExtraAliasOwners(name)
    if (!owners || owners.familyKey.length < 4 || owners.baseKey.length < 4) return null
    // Unattested by the library for this entry (e.g. a mapping-only title): unknown.
    if (!owners.familyOwners.some(owner => owner.id === anilistId)) return null
    if (relatedFamily.has(owners.familyKey) || relatedBase.has(owners.baseKey)) return null
    // A related work whose name extends this one word for word (`Show: Next`, `Show R`) is
    // often released under the shorter name, and its own mapping titles may spell exactly
    // this name where the library cannot see them.
    const words = extraBaseTokens(name)
    if (relatedBaseWords.some(other => other.length > words.length && words.every((word, i) => other[i] === word))) return null
    if (owners.familyOwners.some(owner => owner.id !== anilistId)) return null
    if (owners.baseOwners.some(owner => owner.id !== anilistId && extraLikeFormat(owner.format))) return null
    // Franchise-generic names: `Ao Haru Ride OVA` (20837, unwritten) reduces to the same base
    // as the TV, and the franchise's other OVA `Ao Haru Ride PAGE.13` (20900) sits two
    // relation hops away (both hang off the TV). Groups release either one as `Ao Haru Ride
    // OVA`. Any other extra-like work anywhere in the corpus whose base extends this name's
    // base makes the name generic, so it is not unique evidence.
    const extensions = standaloneExtraBaseExtensionOwners(owners.baseKey)
    if (!extensions || extensions.some(owner => owner.id !== anilistId && extraLikeFormat(owner.format))) return null
  }
  return Object.freeze({ episodes, year })
}

// Non-episode extras of some other work: creditless OP/ED, trailers, promos, previews, CMs,
// menus. A SPECIAL target's marker set accepts NCOP/NCED/promo/trailer/preview, so the TV's
// own creditless opening (`Akuma no Riddle - NCOP`) carries "the" special's marker once the
// matcher strips it from `Akuma no Riddle Special`. Such a line is never evidence that the
// standalone extra itself is meant, so the standalone proof does not apply to it.
const NON_EPISODE_EXTRA_WORDS = /(?:^|[^\p{L}\p{N}])(?:nc(?:op|ed)?\d*|creditless|clean\s*(?:op|ed)|op\d*|ed\d*|openings?|endings?|promo(?:tional)?s?|trailers?|teasers?|previews?|pvs?\d*|cms?\d*|commercials?|menus?|extras?|bonus|omake|making|interviews?|samples?)(?=$|[^\p{L}\p{N}])/iu

function standaloneProofApplies (title) {
  return !NON_EPISODE_EXTRA_WORDS.test(String(title || ''))
}

/**
 * Bare integers (and ranges) written in brackets or parentheses in a line's last path segment:
 * `OVA (2)`, `OVA [02]`, `[01-02]`. The episode parser drops these as noise, but for a
 * standalone extra a bracketed number beyond its episode count is the franchise's second OVA
 * or a longer pack. Four-digit years and tagged numbers (`1080p`, `10bit`) never match.
 */
function bracketedBareNumbers (title) {
  const segment = String(title || '').split(/[\\/]/).at(-1)
  const values = []
  for (const match of segment.matchAll(/[[(]\s*0*(\d{1,3})(?:\s*[-~]\s*0*(\d{1,3}))?\s*[\])]/g)) {
    values.push(Number(match[1]))
    if (match[2] != null) values.push(Number(match[2]))
  }
  return values
}

/**
 * Highest episode a release line states, from an explicit episode, a per-file episode set,
 * an episode span or a bracketed bare number. `null` when none is stated.
 */
function statedEpisodeCeiling (title, episode, fileEpisodes, span) {
  const values = [episode, ...(fileEpisodes || []), span?.hi, ...bracketedBareNumbers(title)].map(Number).filter(Number.isFinite)
  return values.length ? Math.max(...values) : null
}

/**
 * The standalone proof cleared the parent-season question for the headline; the package's
 * own videos that carry the target's extra marker must still fit the extra's episode count.
 * Overrun when any of them states an episode beyond it (parsed, or a bracketed bare number),
 * or when more of them exist than the extra has episodes, numbered or not: a 26-file
 * `Show OVA/Show - 01..26` folder is a TV series' shape, and two `Show OVA [01]`/`[02]` files
 * are not a one-episode OVA. Labelled non-episode extras (NCOP, trailer, ...) are not counted
 * as episodes; they never carry the proof themselves (`standaloneProofApplies`).
 */
function standaloneExtraManifestOverrun (files, target, episodes) {
  const marked = files.filter(file => isVideoFilePath(file.path) && hasExpectedExtraMarker(file.path, target))
  const episodic = marked.filter(file => standaloneProofApplies(file.path.split('/').at(-1)))
  if (episodic.length > episodes) return true
  return marked.some(file => {
    const name = file.path.split('/').at(-1)
    return [...episodesFromFileName(name, { allowContentExtras: true }), ...bracketedBareNumbers(name)].some(value => value > episodes)
  })
}

function titleEvidence (releaseTitle, target, contextYears = []) {
  releaseTitle = sourceReleaseTypography(releaseTitle, target)
  const aliases = targetAliases(target)
  // `Dragon Ball Z 2013` proves the 2013 film only beside a stated 2013; a yearless
  // `Dragon Ball Z` names its PARENT series just as literally.
  const sharedAliases = sharedAliasKeysForRelease(releaseTitle, target, contextYears)
  const identityKey = releaseIdentityKeyForTarget(releaseTitle, target)
  // Scene film headings sometimes put an installment label between the series
  // name and the film's own subtitle: `Series - Movie 01 (Subtitle)`. Treat
  // that grammar as the complete target title only when removing the label
  // produces an exact, unshared movie alias. All other work and file guards
  // still run against the original, unmodified release title.
  if (String(target?.format || '').toUpperCase() === 'MOVIE') {
    const installment = /\b(?:movie|film)\s*0*[1-9]\d{0,2}\s*\(([^()]{3,100})\)/i.exec(releaseTitle)
    if (installment) {
      const normalized = releaseTitle.slice(0, installment.index) + installment[1] +
        releaseTitle.slice(installment.index + installment[0].length)
      const headline = releaseIdentityHeadline(sourceSceneIdentity(normalized, target))
      const key = identityKeyForTarget(headline, target)
      const alias = aliases.find(alias => alias.strong && !sharedAliases.has(alias.key) &&
        key === identityKeyForTarget(alias.title, target))
      if (alias) return { kind: 'literal_alias', alias: alias.title, aliasKey: alias.key,
        ...(sourceBoundOwnInstallment(alias.title, target) ? { sourceBoundInstallment: true } : {}) }
    }
  }
  if (sourceBoundTargets.has(target)) {
    // A native hash/work binding permits equivalent ordinal syntax only when the
    // complete remaining work name agrees with an unshared raw catalog alias.
    // Scene season S2 and a catalog's "Season 2" name the same installment; a
    // separately numbered Part 5 may belong to scene Season 4. Neither fact turns
    // a generic franchise head or another part's subtitle into the target.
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
        if (alias) return { kind: 'literal_alias', alias: alias.title, aliasKey: alias.key, sourceBoundInstallment: true }
      }
      if (Number.isInteger(part) && part > 1 && part === wantPart) {
        const partLabel = new RegExp(`\\b(?:part|cour)\\s*${part}\\b`, 'gi')
        const body = identityKeyForTarget(headline.replace(partLabel, ' '), target)
        const alias = own.find(alias => {
          let title = alias.title.replace(partLabel, ' ')
          // Some native primary titles use the same part number without a label.
          // This is consulted only after an explicit release Part N matches the
          // independently stored target Part N, never for arbitrary trailing digits.
          title = title.replace(new RegExp(`\\s+${part}$`), ' ')
          return body && body === identityKeyForTarget(releaseIdentityHeadline(title), target)
        })
        if (alias) return { kind: 'literal_alias', alias: alias.title, aliasKey: alias.key, sourceBoundInstallment: true }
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
      if (own) return { kind: 'literal_alias', alias: own.title, aliasKey: own.key, sourceBoundInstallment: true }
    }
    const bilingual = releaseTitle.split('|')
    if (bilingual.length > 1) {
      const claims = bilingual.map(segment => {
        const key = releaseIdentityKeyForTarget(segment, target)
        return aliases.find(alias => alias.strong && key === identityKeyForTarget(alias.title, target) && sourceBoundOwnInstallment(alias.title, target))
      })
      if (claims.every(Boolean)) return { kind: 'literal_alias', alias: claims[0].title, aliasKey: claims[0].key, sourceBoundInstallment: true }
    }
    // Fully bracketed release headings can carry the literal work in one segment.
    // Require no unbracketed subtitle; the independent bracket guard still vetoes
    // every unexplained work marker beside that identity.
    if (!releaseTitle.replace(/\[[^\]]*\]/g, '').trim()) {
      for (const match of releaseTitle.matchAll(/\[([^\]]+)\]/g)) {
        const key = identityKeyForTarget(releaseIdentityHeadline(match[1]), target)
        const own = aliases.find(alias => alias.strong && !sharedAliases.has(alias.key) && key === identityKeyForTarget(alias.title, target))
        if (own) return { kind: 'literal_alias', alias: own.title, aliasKey: own.key,
          ...(sourceBoundOwnInstallment(own.title, target) ? { sourceBoundInstallment: true } : {}) }
      }
    }
    // The source establishes the work ID; a substantial literal prefix still ties
    // an abbreviated filename to the frozen title. Never accept arbitrary names.
    const sourceLine = String(releaseTitle || '').replace(/_/g, ' ')
    const named = /^(.*?)\s[-–—]\s*\d{1,3}\s*[-–—]\s+.+\.(?:mkv|mp4|webm)$/i.exec(sourceLine)
    const headline = releaseIdentityHeadline(named ? named[1] : sourceLine)
    const prefix = headline.replace(/\s*[-–—]\s*\d{1,3}\s*[-–—]\s*.+$/, '').trim()
    const key = identityKeyForTarget(prefix, target)
    if (key.length >= 8 && titleWords(prefix).length >= 2) {
      const words = titleWords(prefix)
      const alias = aliases.find(alias => alias.key.startsWith(key) && alias.key !== key &&
        titleWords(alias.title).slice(0, words.length).join(' ') === words.join(' '))
      if (alias) return { kind: 'literal_alias', alias: alias.title, aliasKey: alias.key }
      const installment = /^(.*?)\s+(R\d{1,2})$/i.exec(prefix)
      if (installment && titleWords(installment[1]).length >= 2) {
        const head = foldAlnum(installment[1])
        const tail = foldAlnum(installment[2])
        const owned = aliases.find(alias => alias.key.startsWith(head) && alias.key.endsWith(tail) &&
          titleWords(alias.title).slice(0, titleWords(installment[1]).length).join(' ') === titleWords(installment[1]).join(' '))
        if (owned) return { kind: 'literal_alias', alias: owned.title, aliasKey: owned.key, sourceBoundInstallment: sourceBoundOwnInstallment(owned.title, target) }
      }
    }
  }
  // `releaseIdentityHeadline` intentionally removes season/episode syntax. Keep a second,
  // less-normalized reading so `Target Show Season 2 - 01` can prove the full target alias
  // while bare `Target Show S02E01` cannot borrow that alias merely through the same S02.
  const literalAliasKeys = new Set([
    stripReleaseNoise(releaseTitle),
    ...releaseAliasSegments(releaseTitle)
  ].map(foldAlnum).filter(Boolean))
  for (const alias of aliases) {
    if (!alias.strong) continue
    // A related entry explicitly owns this exact spelling too. It is a broad search head,
    // never sufficient proof that these bytes belong to this target rather than that sibling.
    if (sharedAliases.has(alias.key)) continue
    // A raw title occurring as a prefix of a longer headline is only a search match.
    // Exact work identity is required here; otherwise `Franchise: Side Story` certifies
    // itself through a generic `Franchise` synonym.
    if (identityKey && identityKey === identityKeyForTarget(alias.title, target)) {
      return { kind: 'literal_alias', alias: alias.title, aliasKey: alias.key,
        ...(sourceBoundOwnInstallment(alias.title, target) ? { sourceBoundInstallment: true } : {}) }
    }
  }

  const wantSeason = benchmarkSeasonHint(target)
  const statedSeason = seasonTokenFromReleaseTitle(releaseTitle)
  if (Number.isFinite(wantSeason) && wantSeason > 0 && statedSeason === wantSeason) {
    for (const alias of aliases) {
      const aliasKey = identityKeyForTarget(alias.title, target)
      const aliasBodyKey = identityKeyForTarget(alias.body, target)
      // `Target Show Season 2` can reduce to the shared `Target Show` base here. The
      // stated S02 is useful search/selection context, but it is not an independent work
      // identity once a directly related entry explicitly owns that base too. A full,
      // literal `Target Show Season 2` spelling remains the target-specific proof.
      if (sharedAliases.has(alias.key)) continue
      if (sharedAliases.has(alias.bodyKey) && !literalAliasKeys.has(alias.key)) continue
      if (!alias.bodyStrong || aliasBodyKey === aliasKey) continue
      // `Example Saga: Side Story S02E01` contains its parent's base and correct season,
      // but its identity is not `Example Saga`. Containment is search evidence; exact
      // residual identity is verification evidence.
      if (identityKey && identityKey === aliasBodyKey) {
        return { kind: 'literal_base_plus_season', alias: alias.body, aliasKey: alias.bodyKey }
      }
    }
  }
  return null
}

/** A separately named sibling in a release is affirmative evidence against this target. */
function siblingEvidence (releaseTitle, target) {
  const related = Array.isArray(target?.relatedTitles) ? target.relatedTitles : []
  if (!related.length) return null
  const forms = [foldAlnum(releaseTitle), foldAlnum(stripReleaseNoise(releaseTitle))].filter(Boolean)
  const targetKeys = targetAliases(target).flatMap((alias) => [alias.key, alias.bodyKey]).filter(Boolean)
  for (const relatedTarget of related) {
    for (const value of relatedTarget?.titles || []) {
      const alias = String(value || '').trim()
      const key = foldAlnum(alias)
      if (!key || !isStrongAlias(alias)) continue
      // A common franchise head is not a sibling identity. Only a title that adds information
      // beyond every target alias can disqualify the candidate.
      // Skip a relation alias that is only the target's shared head. A relation title that
      // extends the target with its own subtitle is precisely the positive sibling evidence.
      if (targetKeys.some((targetKey) => targetKey.includes(key))) continue
      // A sequel digit must not match the prefix of a year or a larger number:
      // `Stone 2` is not literal sibling evidence in `Stone (2019)`.
      const pattern = new RegExp(`${/^\d/.test(key) ? '(?<![0-9])' : ''}${key}${/\d$/.test(key) ? '(?![0-9])' : ''}`)
      if (forms.some((form) => pattern.test(form))) {
        return { id: Number(relatedTarget.id) || null, alias }
      }
    }
  }
  return null
}

/** Strictly literal episode syntax; parser guesses are not benchmark proof. */
function numberedFileClaim (title, target) {
  const basename = String(title || '').replace(/\\/g, '/').split('/').at(-1)
  const match = /^(.*?)\s+0*(\d{1,3})(?:v\d+)?\s*\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i.exec(basename)
  if (match) return { title: match[1], episode: Number(match[2]) }
  if (!sourceBoundTargets.has(target)) return null
  // A padded filename episode before technical tags is equally literal, but
  // only an exact native-bound work prefix may claim it. Read each entire tag;
  // a hidden sibling subtitle, year or title-owned trailing digit is not noise.
  const tagged = /^(.*?)\s+(\d{2,3})(?:v\d+)?\s*((?:(?:\[[^\]]*\]|\([^)]*\))\s*)+)\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i.exec(basename)
  if (!tagged || !Number(tagged[2])) return null
  const tags = [...tagged[3].matchAll(/\[([^\]]*)\]|\(([^)]*)\)/g)].map(match => match[1] ?? match[2])
  if (!tags.length || tags.some(tag => !isTechnicalBracketContent(tag, target) || /\b(?:19|20)\d{2}\b/.test(tag))) return null
  const prefixKey = releaseIdentityKeyForTarget(tagged[1], target)
  if (!(target.rawSearchTitles || []).some(alias => sourceBoundOwnInstallment(alias, target) &&
      prefixKey === identityKeyForTarget(alias, target))) return null
  return { title: tagged[1], episode: Number(tagged[2]) }
}

/** A file's explicit season followed by an episode and technical delimiter. */
function seasonNumberedFileClaim (title) {
  const basename = String(title || '').replace(/\\/g, '/').split('/').at(-1)
  const match = /^(.*?\bS\d{1,2})\s+0*(\d{1,3})(?=\s*[(\[])(.*\.(?:mkv|mp4|webm))$/i.exec(basename)
  return match ? { title: match[1] + match[3], episode: Number(match[2]) } : null
}

function seasonEpisodeNamedFileClaim (title) {
  const basename = String(title || '').split('/').at(-1)
  const match = /^(.*?\bS\d{1,2}E\d{1,3})\s*[-–—]\s*.+\.(?:mkv|mp4|webm)$/i.exec(basename)
  return match ? { title: match[1] } : null
}

function prefixNumberedFileClaim (title) {
  const basename = String(title || '').split('/').at(-1)
  const match = /^0*(\d{1,3})\.\s+(.+\.(?:mkv|mp4|webm))$/i.exec(basename)
  return match ? { title: match[2], episode: Number(match[1]) } : null
}

/** Literal episode membership for one multi-episode video, independent of the selector. */
function statedFileEpisodes (title) {
  const basename = String(title || '').replace(/\\/g, '/').split('/').at(-1)
  if (!/\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)$/i.test(basename)) return null
  const run = /(?:^|[^A-Za-z0-9])S\d{1,2}E(\d{1,3})((?:E\d{1,3}|-E?\d{1,3})+)(?=$|[^A-Za-z0-9])/i.exec(basename) ||
    /(?:^|[^A-Za-z0-9])\d{1,2}x(\d{1,3})((?:-\d{1,3})+)(?=$|[^A-Za-z0-9])/i.exec(basename)
  if (!run || Number(run[1]) < 1) return null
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

function statedEpisode (title, target) {
  const line = String(title || '').replace(/_/g, ' ')
  // A complete literal work name followed by "- 05 - Episode Title 1" states
  // episode five. This is a contradiction check even without a native catalog
  // reference: the subtitle's last digit cannot certify episode one instead.
  const named = /^(.*?)\s[-–—]\s*0*(\d{1,3})(?:v\d+)?\s*[-–—]\s+.+\.(?:mkv|mp4|webm)$/i.exec(line)
  if (named && titleEvidence(named[1], target) &&
      (sourceBoundTargets.has(target) || !allowedSearchEpisodes(target).includes(Number(named[2])))) return Number(named[2])
  const sxe = /(?:^|[^A-Za-z0-9])S\d{1,2}E(\d{1,3})(?![0-9])/i.exec(line)
  if (sxe) return Number(sxe[1])
  const seasonFile = seasonNumberedFileClaim(line)
  if (seasonFile && titleEvidence(seasonFile.title, target)) return seasonFile.episode
  const prefixFile = prefixNumberedFileClaim(line)
  if (prefixFile && titleEvidence(prefixFile.title, target)) return prefixFile.episode
  const labelled = /(?:^|[^A-Za-z0-9])(?:EP?|Episode)\.?\s*[-–—]?\s*0*(\d{1,3})(?![0-9])/i.exec(line)
  if (labelled) return Number(labelled[1])
  // Require a real, positive season on the left. Release groups such as `[0x539]` are
  // common and look superficially like `01x02`; treating their suffix as an episode turns
  // a clean pack into a fabricated contradiction in the independent oracle.
  const xNotation = /(?:^|[^A-Za-z0-9])0*(\d{1,2})x0*(\d{1,3})(?![0-9])/i.exec(line)
  if (xNotation && Number(xNotation[1]) > 0) return Number(xNotation[2])
  // A torrent file has a real video extension instead of the release-title `[1080p]`
  // delimiter. Accept that shape explicitly; a loose `- 1080` would otherwise turn a
  // resolution suffix into an episode, so the extension is part of the proof.
  const dash = /\s[-–—]\s*0*(\d{1,3})(?:v\d+)?(?=\s*(?:[[(]|$|\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)\b))/i.exec(line)
  if (dash) return Number(dash[1])
  // Real files commonly use "Death Note 01 .mkv". Accept the terminal number only when
  // removing it leaves a literal target alias; a title numeral or arbitrary tail cannot
  // become episode evidence. This rule is deliberately unavailable for tracker headlines.
  const terminal = numberedFileClaim(line, target)
  return terminal && target && titleEvidence(terminal.title, target) ? terminal.episode : null
}

function statedSeasonFromXNotation (title) {
  const match = /(?:^|[^A-Za-z0-9])0*(\d{1,2})x0*\d{1,3}(?![0-9])/i.exec(String(title || ''))
  return match ? Number(match[1]) : null
}

// Words that number or frame an installment without naming it. They can never be the
// distinctive part of a later installment's subtitle: `Final`, `Zoku`, `Shin` or `Two`
// recur across franchise entries and say nothing about which one owns the bytes.
const INSTALLMENT_FRAME_WORDS = new Set([
  'final', 'last', 'new', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh',
  'eighth', 'ninth', 'tenth', 'cour', 'hen', 'arc', 'saga', 'kanketsu', 'zoku', 'shin', 'kan',
  'dai', 'next', 'continuation', 'sequel', 'prequel', 'chapter', 'stage', 'act', 'book',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'
])

function relatedTitleStrings (target) {
  const binding = sourceBoundTargets.has(target) ? sourceBoundOriginalTargets.get(target) : null
  return binding?.relatedTitles || catalogReducedTargetRelatedTitles.get(target) ||
    (Array.isArray(target?.relatedTitles) ? target.relatedTitles : [])
      .flatMap(relation => Array.isArray(relation?.titles) ? relation.titles : [])
}

function installmentWordKey (word) {
  const key = foldAlnum(word)
  return key.length >= 3 && /[a-z]/.test(key) && !/^\d+(?:st|nd|rd|th)$/.test(key) &&
    !/^[ivxlc]+$/.test(key) && !INSTALLMENT_FRAME_WORDS.has(key) ? key : null
}

/**
 * The entry's own AniList primary titles (romaji, English, display). Synonyms are not used:
 * they carry franchise-wide localized names (`Mob Psycho Hyaku`, a Vietnamese franchise
 * title), spin-off titles and the names of cours or arcs inside the entry (`Koubou-sen`,
 * `Battle Frontier`, `Kabukimonogatari`), none of which names the installment as a whole.
 */
function primaryInstallmentTitles (target) {
  const primary = [...new Set([target?.title, target?.english, target?.displayTitle]
    .map(title => String(title || '').trim()).filter(Boolean))]
  if (primary.length) return primary
  const first = (Array.isArray(target?.rawSearchTitles) && target.rawSearchTitles[0]) || target?.titles?.[0]
  return first ? [String(first).trim()] : []
}

/**
 * Installment subtitles a target's primary titles carry: `{ subtitle, anchor }` word keys
 * for every primary title that is spelled `<franchise> <subtitle>`. The franchise part
 * (anchor) must be a word some related entry also carries, so a different-language name of
 * the franchise itself (`Psychic Princess` beside a sequel listed only as `Tongling Fei 2`)
 * never reads as a subtitle. The subtitle words must be absent from every related title.
 * A primary title that numbers its installment (`II`, `2`, `2nd Season`, `Part 2`) has no
 * subtitle: its remaining words are franchise spellings the relation titles happen to omit.
 */
function primaryInstallmentSubtitles (target, relatedTitles) {
  const relatedKeys = relatedTitles.map(title => foldAlnum(title)).filter(Boolean)
  const relatedWords = new Set(relatedTitles.flatMap(title => titleWords(title)).map(word => foldAlnum(word)).filter(Boolean))
  const out = []
  for (const title of primaryInstallmentTitles(target)) {
    if (stripSeasonWords(title).season != null || partSplitNumber(title) != null ||
        /(?:^|[\s:–—-])(?:[IVX]{1,4}|\d{1,2})\s*[!?.]*\s*$/.test(title) || /\b(?:II|III|IV|VI|VII|VIII|IX)\b/.test(title)) continue
    const words = [...new Set(titleWords(title).map(installmentWordKey).filter(Boolean))]
    const anchor = words.filter(key => relatedWords.has(key) || (key.length >= 5 && relatedKeys.some(related => related.includes(key))))
    const subtitle = words.filter(key => !relatedKeys.some(related => related.includes(key)))
    // A number the subtitle carries (`Road to 2002`) is part of its name, not decoration.
    const numbers = [...new Set(titleWords(title).map(word => foldAlnum(word))
      .filter(key => /^\d+$/.test(key) && !relatedWords.has(key)))]
    if (anchor.length && subtitle.length) out.push({ title, anchor, subtitle: [...subtitle, ...numbers] })
  }
  return out
}

/**
 * Season evidence from the literal name of an installment. A later season's own primary
 * subtitle (`Kamigami no Gekirin`, `Stone Wars`) identifies it as precisely as `S03` would,
 * but only when no related entry's title contains any of the subtitle's words: a TV arc
 * that shares its name with a film (`Mugen Ressha-hen`), a remake, or a sibling season still
 * needs a season fact. The matched alias and the selected name must both literally contain
 * every subtitle word, so an abbreviated franchise prefix cannot borrow the subtitle.
 */
function distinctiveInstallmentAlias (evidence, releaseTitle, target) {
  if (evidence?.kind !== 'literal_alias' || !evidence.alias) return false
  if (sharedRelatedAliasKeys(target).has(foldAlnum(evidence.alias))) return false
  const binding = sourceBoundTargets.has(target) ? sourceBoundOriginalTargets.get(target) : null
  if (binding?.sharedAliases.has(foldAlnum(normalizeSeasonOrdinals(evidence.alias)))) return false
  const relatedTitles = relatedTitleStrings(target)
  // Without a frozen relation graph, "absent from every related entry" is vacuous.
  if (!relatedTitles.some(title => foldAlnum(title))) return false
  if (relatedTitles.some(title => foldAlnum(title) === foldAlnum(evidence.alias))) return false
  const aliasKey = foldAlnum(evidence.alias)
  const releaseKey = foldAlnum(releaseIdentityHeadline(String(releaseTitle || '').split(/[\\/]/).at(-1)))
  return primaryInstallmentSubtitles(target, relatedTitles).some(({ subtitle }) =>
    subtitle.every(key => aliasKey.includes(key) && releaseKey.includes(key)))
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

/**
 * Whether an unsuffixed target's named installment agrees with the season a release
 * states. With no frozen season, only `S01` on an entry with no prequel at all is
 * consistent. A later stated season is never settled by a name: it may count franchise
 * seasons (a root's `Psychic Princess S02E01` is its sequel) or seasons inside the named
 * installment (`Sun & Moon S02E01` is a later episode of the same entry).
 */
function unsuffixedNamedSeasonConsistent (target, statedSeason) {
  const relations = Array.isArray(target?.relatedTitles) ? target.relatedTitles : []
  return statedSeason === 1 && !relations.some(relation => relation?.relationType === 'PREQUEL')
}

function hasNonDefaultExternalEpisodeIdentity (target) {
  return [target?.tvSlotEpisode, target?.mappedEpisode, target?.absoluteEpisode]
    .map(Number)
    .some((episode) => Number.isFinite(episode) && episode > 1)
}

function isStandaloneTarget (target) {
  const format = String(target?.format || '').toUpperCase()
  const episodes = Number(target?.episodes)
  const latest = Number(target?.latestAired)
  // AniZip can number a film inside a franchise's external episode sequence.
  // That number does not turn the film itself into a serialized episode: an
  // unnumbered, exact-title whole-film release can still identify its bytes.
  // Explicit release episode numbers and multi-film component checks remain
  // subject to their own verification below.
  if (format === 'MOVIE' && targetPart(target) <= 1) return true
  // `nextEpisode: 1` is a placeholder for many OVA/Special entries. If ani.zip/TVDB
  // carries a non-default identity (Special 14, OVA mapped to 13), an unnumbered generic
  // release cannot prove which sibling it is.
  if (hasNonDefaultExternalEpisodeIdentity(target) || targetPart(target) > 1) return false
  return format === 'MOVIE' || episodes === 1 || (latest === 1 && !(episodes > 1))
}

export function seasonalTargetIsExtra (target) {
  const format = String(target?.format || '').toUpperCase()
  if (format === 'OVA' || format === 'SPECIAL') return true
  if (format !== 'ONA') return false
  // ONA describes distribution, not necessarily an extra. A multi-episode ONA
  // without a frozen parent association is an independently numbered series.
  // Parent-bound shorts and one-off specials still need extra identity proof.
  const episodes = Number(target?.episodes)
  if (!Number.isInteger(episodes) || episodes < 2) return true
  if (Number(target?.extrasParentSeasonHint) > 0) return true
  if (extrasParentTitles(target?.titles || []).length > 0) return true
  return (target?.relatedTitles || []).some(relation =>
    relation.relationType === 'PARENT' &&
    ['TV', 'TV_SHORT', 'ONA', 'OVA', 'SPECIAL', 'MOVIE'].includes(String(relation.format).toUpperCase()))
}

const targetIsExtra = seasonalTargetIsExtra

/**
 * OVA/ONA/Special rows often inherit the parent title and start their local numbering at
 * one. A plain `Show S01E01` therefore cannot identify the extra rather than its parent
 * episode. Require a literal kind marker at the level being assessed; a selected file can
 * later supply that missing evidence for a broad tracker or manifest headline.
 */
function hasExpectedExtraMarker (value, target) {
  const format = String(target?.format || '').toUpperCase()
  const title = String(value || '')
  if (format === 'OVA') return /\b(?:ova|oad)\b/i.test(title)
  if (format === 'ONA') return /\bona\b/i.test(title)
  if (format === 'SPECIAL') {
    return /\b(?:specials?|ncop|nced|promo(?:tional)?|trailer|preview)\b/i.test(title)
  }
  return false
}

/** The frozen parent association is evidence for an otherwise seasonless one-entry extra. */
function benchmarkSeasonHint (target) {
  const direct = Number(target?.seasonHint)
  if (Number.isFinite(direct) && direct > 0) return direct
  const parent = Number(target?.extrasParentSeasonHint)
  return targetIsExtra(target) && Number.isFinite(parent) && parent > 0 ? parent : null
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
    if (!primaryHasPart && part > 0 && (target?.relatedTitles || []).some(relation =>
      (relation.titles || []).some(title => partSplitNumber(title) === part))) continue
    if (Number.isFinite(part) && part > 0) return part
  }
  return null
}

/**
 * Verify one accepted candidate without relying on the production resolver.
 *
 * @param {{ title?: string, isPack?: boolean, seadex?: boolean, host?: string, infoHash?: string, guid?: string }} candidate
 * @param {import('./types.js').GrabTarget & { rawSearchTitles?: string[], episodes?: number, partHint?: number }} target
 */
export function verifyBenchmarkCandidate (candidate, target, opts = {}) {
  const rawTitle = sourceReleaseTypography(candidate?.title, target)
  const title = sourceBoundTargets.has(target) ? rawTitle.replace(/_/g, ' ') : rawTitle
  const conflicts = []
  const uncertainties = []
  const fileClaim = numberedFileClaim(title, target) || seasonNumberedFileClaim(title) || seasonEpisodeNamedFileClaim(title) || prefixNumberedFileClaim(title)
  const contextYears = Array.isArray(opts.contextTitleYears) ? opts.contextTitleYears : []
  const evidence = titleEvidence(title, target, contextYears) || (fileClaim ? titleEvidence(fileClaim.title, target, contextYears) : null)
  const sharedRelationAlias = sharedRelatedAliasEvidence(title, target, contextYears)
  const sibling = siblingEvidence(title, target)
  const bracketedIdentity = unaccountedBracketedIdentity(title, target, opts)
  const allowed = new Set(allowedSearchEpisodes(target).filter((n) => Number.isFinite(n) && n > 0))
  const fileEpisodes = statedFileEpisodes(title)
  const span = fileEpisodes ? null : releaseEpisodeSpan(title)
  const pack = !!candidate?.isPack || !!span || !!releaseSeasonSpan(title) || /\b(?:batch|complete(?:\s+(?:series|collection))?|all\s+episodes?)\b/i.test(title) || /\+\s*(?:OVAs?|OADs?|specials?)\b/i.test(title)
  const episode = statedEpisode(title, target)
  const targetStandalone = isStandaloneTarget(target)
  const wantedSeason = benchmarkSeasonHint(target)
  const fileSeason = fileEpisodes && /(?:^|[^A-Za-z0-9])S(\d{1,2})E\d{1,3}(?:E\d{1,3}|-E?\d{1,3})+(?=$|[^A-Za-z0-9])/i.exec(title.replace(/\\/g, '/').split('/').at(-1))?.[1]
  const statedSeason = seasonTokenFromReleaseTitle(title) ?? (fileSeason ? Number(fileSeason) : null) ?? statedSeasonFromXNotation(title)
  const seasonSpan = releaseSeasonSpan(title)
  const releasePart = partSplitNumber(title)
  const wantedPart = targetPart(target, !Number.isFinite(releasePart) && evidence?.sourceBoundInstallment === true)
  const seasonZero = /\bS0*0(?:E\d{1,3}|\b)/i.test(title)
  const hasPositiveSeasonEpisode = /\bS(?:0?[1-9]|[1-9]\d)\s*(?:E|[-–—:]\s*(?:E(?:P(?:ISODE)?)?\.?\s*)?)\d{1,3}\b/i.test(title)
  const extraIdentity = !targetIsExtra(target)
    ? title.split(/[\\/]/).map(segment => maskLiteralTargetTitles(segment, target)).join('/') : title
  const explicitExtraMarker = /\b(?:ova|oad|ona|specials?)\b/i.test(extraIdentity)
  const identityHeadline = releaseIdentityHeadline(title.split('|')[0])
  const ordinaryTv = ['TV', 'TV_SHORT'].includes(String(target?.format || '').toUpperCase())
  if (ordinaryTv && /\b(?:movies?|films?)\b/i.test(identityHeadline) &&
      !allTargetTitles(target).some((alias) => /\b(?:movies?|films?)\b/i.test(alias)) &&
      !seasonSpan && !/\b(?:complete\s+series|TV\s*\+|episodes?\s*\d)/i.test(title)) {
    conflicts.push('movie_for_tv_target')
  }
  if (String(target?.format || '').toUpperCase() === 'MOVIE' &&
      /\b(?:oav|ova|oad)\b/i.test(identityHeadline) &&
      !/\b(?:movies?|films?)\b/i.test(identityHeadline) &&
      !allTargetTitles(target).some(alias => /\b(?:oav|ova|oad)\b/i.test(alias))) {
    conflicts.push('extra_for_movie_target')
  }
  // A separately named arc is affirmative identity, even when it is not a direct
  // relation in the frozen graph (later arcs are often several hops away).
  const arc = /(?:\s[-–—:]\s*|:\s*)([^:–—]+?\b(?:hen|arc))\s*$/i.exec(identityHeadline)
  if (arc && !allTargetTitles(target).some((alias) => foldAlnum(alias).includes(foldAlnum(arc[1])) ||
    (/\b(?:hen|arc)\b/i.test(alias) && foldAlnum(identityHeadline).includes(foldAlnum(alias))))) {
    conflicts.push('wrong_named_arc')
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
  const collidedAliasKeys = new Set(
    (Array.isArray(target?.collidedAliasKeys) ? target.collidedAliasKeys : [])
      .filter((key) => typeof key === 'string' && key === foldAlnum(key) && key.length > 0)
  )
  // A mismatched year may prevent identity proof, but cannot erase an independently
  // known alias collision. This secondary reading supplies warnings only.
  const collisionAlias = evidence || titleEvidence(title.replace(/\b(?:19|20)\d{2}\b/g, ''), target)
  const matchedAliasCollides = !!collisionAlias?.aliasKey && collidedAliasKeys.has(collisionAlias.aliasKey)

  // SeaDex deliberately relaxes several title/episode gates because its request is keyed by
  // AniList ID. That exception is safe only when the candidate retains the exact ID used for
  // this target-specific lookup; a bare `seadex: true` flag is not provenance.
  if (candidateIsSeadex && !sourceIdPinned) uncertainties.push('unproven_source_id_binding')
  if (matchedAliasCollides && !sourceIdPinned) {
    // Two unrelated corpus entries can own the same perfectly strong public title. A literal
    // yearless headline proves that shared spelling, not which AniList work supplied the
    // bytes. A matching year cannot break the tie either: multiple real AniList works can own
    // the same alias in the same year. Only an exact target-specific source lookup can do so;
    // season/episode syntax does not, because both works may have an S01E01.
    uncertainties.push('unproven_corpus_alias_collision')
  }
  const adaptations = alternativeAdaptationAliases(evidence?.alias || sharedRelationAlias, target)
  if (adaptations.length && !sourceBoundTargets.has(target) && !sourceIdPinned &&
      !(releaseYears.includes(wantedYear) && adaptations.every(relation =>
        Number(relation.year) >= 1900 && Number(relation.year) <= 2100 && Number(relation.year) !== wantedYear))) {
    // S01E01 and a covering episode range are shared by both adaptations. A
    // distinguishing literal year or exact target-bound source must identify
    // the bytes; the longer remake's range cannot certify the original series.
    uncertainties.push('unproven_remake_identity')
  }

  if (sibling) conflicts.push(`wrong_sibling${sibling.id ? `:${sibling.id}` : ''}`)
  if (!seasonSpan && punctuationSeasonMismatch(releaseIdentityHeadline(title), allTargetTitles(target))) {
    conflicts.push('wrong_punctuation_season')
  }

  if (
    Number.isFinite(wantedSeason) && wantedSeason > 0 &&
    Number.isFinite(statedSeason) && statedSeason > 0 && statedSeason !== wantedSeason &&
    !(seasonSpan && wantedSeason >= seasonSpan.lo && wantedSeason <= seasonSpan.hi)
  ) {
    conflicts.push('wrong_season')
  }
  if (
    Number.isFinite(wantedSeason) && wantedSeason > 0 &&
    seasonSpan && (wantedSeason < seasonSpan.lo || wantedSeason > seasonSpan.hi)
  ) {
    conflicts.push('wrong_season_span')
  }
  if (
    targetIsExtra(target) &&
    Number.isFinite(wantedSeason) && wantedSeason > 0 &&
    seasonSpan && seasonSpan.lo !== seasonSpan.hi &&
    wantedSeason >= seasonSpan.lo && wantedSeason <= seasonSpan.hi
  ) {
    // `S01 + S02 + OVA` says that an OVA exists, not which season owns a generic OVA
    // filename. The manifest may later clear this only with an explicit file-level season.
    uncertainties.push('ambiguous_parent_season_in_multi_season_pack')
  }
  if (
    Number.isFinite(wantedPart) && wantedPart > 0 &&
    Number.isFinite(releasePart) && releasePart > 0 && releasePart !== wantedPart
  ) {
    conflicts.push('wrong_part')
  }
  if (seasonZero && !hasPositiveSeasonEpisode && !targetIsExtra(target)) {
    conflicts.push('season_zero_for_non_extra')
  }
  if (explicitExtraMarker && !targetIsExtra(target) && !pack) {
    // `S02E01 OVA` is not enough to prove the ordinary TV episode that shares its number.
    // A mixed batch stays eligible for file-level adjudication, but a one-file extra is never
    // promoted merely because its season/episode notation overlaps the TV target.
    uncertainties.push('unproven_extra_for_non_extra')
  }
  if (targetIsExtra(target) && !hasExpectedExtraMarker(title, target) && !sourceBoundNamedExtra(title, target)) {
    uncertainties.push('unproven_extra_identity')
  }
  // The release literally names this installment's own subtitle, which no related entry
  // shares: that is the season fact, whatever scene numbering the release uses.
  // A cour marker the target cannot place (`Named Part 2 - 01`) restarts the numbering.
  const namedInstallment = !targetIsExtra(target) && installmentNumberingSettled(target, episode, fileEpisodes, span) &&
    !(Number.isFinite(releasePart) && releasePart > 1 && releasePart !== wantedPart) &&
    distinctiveInstallmentAlias(evidence, title, target)
  if (
    (!Number.isFinite(wantedSeason) || wantedSeason < 1) &&
    Number.isFinite(statedSeason) && statedSeason > 0 &&
    !targetAliases(target).some((alias) => aliasDeclaresSeason(alias.title, statedSeason)) &&
    !(namedInstallment && !seasonSpan && !targetStandalone && unsuffixedNamedSeasonConsistent(target, statedSeason))
  ) {
    // An unstated target season is not evidence for *any* explicit release season, including
    // S01. Treating S01 as the default recreated the old null-season-as-season-one error.
    uncertainties.push('unproven_season_for_unsuffixed_target')
  }
  if (
    !targetStandalone &&
    Number.isFinite(wantedSeason) && wantedSeason > 0 &&
    !Number.isFinite(statedSeason) &&
    !seasonSpan &&
    !(wantedSeason === 1 && evidence?.kind === 'literal_alias') &&
    !evidence?.sourceBoundInstallment &&
    !namedInstallment
  ) {
    // A shared raw alias (`Franchise - 01`) does not establish which season owns the
    // bytes. This is especially visible for a Season 2 target whose search aliases still
    // include the franchise head, but assuming Season 1 from silence creates the same false
    // certainty. A benchmark may discover it; it may not certify it without a season fact.
    uncertainties.push('unproven_missing_release_season')
  }
  if (
    targetIsExtra(target) &&
    !sourceBoundNamedExtra(title, target) &&
    !(Number.isFinite(Number(target?.seasonHint)) && Number(target.seasonHint) > 0) &&
    !(Number.isFinite(Number(target?.extrasParentSeasonHint)) && Number(target.extrasParentSeasonHint) > 0)
  ) {
    // One-entry OVA/Special rows commonly reuse their parent's title. Without a frozen
    // parent-season association, a generic `Show OVA` cannot distinguish the similarly
    // named extra from another season. Treat that missing relation as unknown, never S1.
    // A relation-proven standalone extra (no PARENT, corpus-unique names) has no parent
    // season to distinguish, unless the release states more episodes than the extra has:
    // `Show OVA 01-26` for a 2-episode OVA is some other work's shape.
    // Nor does it apply to a line labelled as a non-episode extra (NCOP, trailer, promo):
    // that is the parent's material carrying a SPECIAL target's marker. And the line must
    // state the extra's own production year: corpus uniqueness cannot see a same-name work
    // outside the frozen corpus (`Open the Door` OVA 1995 vs the unlisted 1986 film).
    const standalone = standaloneExtraProof(target)
    const ceiling = statedEpisodeCeiling(title, episode, fileEpisodes, span)
    if (!standalone || !standaloneProofApplies(title) || !releaseYears.includes(standalone.year) ||
        (ceiling != null && ceiling > standalone.episodes)) {
      uncertainties.push('unproven_extra_parent_season')
    }
  }
  if (bracketedIdentity) uncertainties.push('unproven_bracketed_title_identity')
  if (sharedRelationAlias && !evidence) {
    uncertainties.push('unproven_shared_relation_alias')
  }
  if (Number.isFinite(wantedYear) && wantedYear >= 1900 && wantedYear <= 2100 &&
      releaseYears.some((year) => year !== wantedYear && !targetTitleOwnsYear(year, target))) {
    // A release title's year can sometimes be a re-encode year rather than production year,
    // so it is not a contradiction. It is still too strong a remake signal to certify.
    uncertainties.push('unproven_title_year')
  }

  let episodeEvidence = null
  if (fileEpisodes) {
    if (allowed.size && !fileEpisodes.some(episode => allowed.has(episode))) conflicts.push('wrong_episode')
    else episodeEvidence = 'stated_episode_set'
  } else if (span) {
    const covers = [...allowed].some((want) => want >= span.lo && want <= span.hi)
    if (!covers) conflicts.push('wrong_episode_span')
    else episodeEvidence = 'span_covers_target'
  } else if (episode != null) {
    if (allowed.size && !allowed.has(episode)) conflicts.push('wrong_episode')
    else episodeEvidence = 'stated_episode'
  } else if (!targetStandalone && !pack) {
    episodeEvidence = 'missing_explicit_episode'
  } else if (pack) {
    episodeEvidence = 'pack_without_parseable_span'
  } else {
    episodeEvidence = 'standalone_target'
  }

  if (
    Number.isFinite(wantedPart) && wantedPart > 1 &&
    !Number.isFinite(releasePart) &&
    episode != null &&
    Number(episode) === Number(target?.nextEpisode)
  ) {
    // A Part 2 entry's plain `- 01` is normally the prior cour's restart. This remains true
    // when ani.zip has not supplied an absolute/continuous mapping yet: absence of that
    // mapping cannot turn the shared `E01` label into proof. A literal Part marker or a
    // season-continuous episode (e.g. 13) is needed before it becomes proof.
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
      namedInstallment ? 'distinctive_installment_alias' : null,
      episodeEvidence
    ].filter(Boolean),
    matchedAlias: evidence?.alias || null,
    siblingAlias: sibling?.alias || null,
    bracketedIdentity: bracketedIdentity || null,
    statedTitleYears: releaseYears,
    statedSeason: Number.isFinite(statedSeason) ? statedSeason : null,
    statedEpisode: Number.isFinite(episode) ? episode : null,
    ...(fileEpisodes ? { statedEpisodes: fileEpisodes } : {}),
    episodeSpan: span || null,
    seasonSpan: seasonSpan || null,
    conflicts,
    uncertainties
  }
}

function normalizedInfoHash (value) {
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

const PATH_CONTEXT_IDENTITY_RE = /\b(?:side[\s-]*story|spin[\s-]*off|gaiden|recap|movie|film|ova|oad|ona|specials?)\b/i
const NEUTRAL_PATH_SEGMENT_RE = /^(?:video|videos|subs?|subtitles?|fonts?|attachments?|extras?|disc\s*\d+|cd\s*\d+)$/i
const RELEASE_CONTEXT_WORDS = new Set([
  'audio', 'bd', 'bdmv', 'bluray', 'complete', 'dub', 'dubbed', 'encode', 'encoded', 'encodes',
  'encoding', 'fansub', 'fansubs', 'group', 'pack', 'raw', 'raws', 'release', 'releases',
  'remux', 'rip', 'sub', 'subbed', 'subs', 'torrent', 'video', 'videos', 'web'
])

/**
 * Recognize an affirmative, non-target work name without mistaking ordinary release
 * containers for anime titles. A conventional, evidence-bound group/codec/season folder is
 * neutral; any remaining non-target identity is enough to stop certification because many
 * real anime names (`Bleach`, `Air`, `86`) contain only one word or token.
 */
function seasonFolderIdentity (value, opts = {}, target = null) {
  let title = String(value || '').replace(/-([A-Za-z0-9][A-Za-z0-9_-]*)$/, (suffix, group) =>
    opts.neutralContextKeys?.has(foldAlnum(group)) ? '' : suffix)
  const tail = /^(.*?\bS\d{1,2}\b)\s+(.+)$/i.exec(title)
  if (tail && isTechnicalBracketContent(tail[2], target)) title = tail[1]
  return title
}

function unrelatedWorkContextIdentity (value, target, opts = {}) {
  if (String(target?.format || '').toUpperCase() === 'MOVIE' &&
      titleEvidence(value, target)?.kind === 'literal_alias') return null
  const context = normalizeReleaseBrackets(value).trim()
  if (!context || NEUTRAL_PATH_SEGMENT_RE.test(context)) return null
  if (sourceBoundTargets.has(target) && titleEvidence(context, target)) return null
  const headline = releaseIdentityHeadline(seasonFolderIdentity(context, opts, target))
  const identity = String(stripSeasonWords(headline).body || headline).replace(/\s+/g, ' ').trim()
  const key = foldAlnum(identity)
  if (!key) return null
  if (opts.neutralContextKeys?.has(key)) return null
  const aliases = targetAliases(target)
  // A collection may print two literal names for the same series. Every side
  // must be an exact frozen alias/base; a new subtitle cannot borrow its prefix.
  const bilingual = identity.replace(/\s+series$/i, '').split(/[~～|]/).map(value => foldAlnum(value.trim()))
  if (bilingual.length > 1 && bilingual.every(key => aliases.some(alias =>
    (alias.strong && alias.key === key) || (alias.bodyStrong && alias.bodyKey === key)))) return null
  const ordinal = /^\d{1,2}\.\s+(.+)$/.exec(context)
  if (ordinal && titleEvidence(ordinal[1], target)) return null
  if (aliases.some((alias) => identityKeyForTarget(alias.title, target) === identityKeyForTarget(identity, target) ||
      identityKeyForTarget(alias.body, target) === identityKeyForTarget(identity, target))) return null
  const targetNamed = aliases.some((alias) =>
    (alias.strong && key.includes(alias.key)) || (alias.bodyStrong && key.includes(alias.bodyKey))
  )
  const span = releaseSeasonSpan(context)
  const broadPack = !!(span && span.lo < span.hi) || /[|+&]/.test(context) ||
    /\b(?:anthology|collection|multi[\s-]*season)\b/i.test(context)
  if (targetNamed && broadPack) return null

  const informative = titleWords(identity)
    .filter((word) => !RELEASE_CONTEXT_WORDS.has(word))
  if (!informative.length) return null
  // Codec/source-only folders are containers, not work identities. A bare number is not
  // granted the same exemption: numeric anime titles exist, and an unknown numeric parent is
  // not evidence that the exact basename belongs to this target.
  if (isTechnicalBracketContent(identity, target) && !/^\d+$/u.test(identity)) return null
  return context
}

/**
 * A leading square bracket is the one release-group convention the title verifier already
 * accepts. When that same group is the torrent's parent directory, bind the exemption to the
 * observed candidate/manifest text rather than treating arbitrary one- or two-word folders as
 * groups. Meaningful related-work brackets (`[Side Story]`, `[OVA]`) remain identity evidence.
 */
function conventionalLeadingReleaseGroupKey (value, target) {
  const match = /^\s*\[([^\]]+)\]/u.exec(normalizeReleaseBrackets(value))
  if (!match) return null
  const inner = String(match[1] || '').trim()
  if (!inner || targetOwnsBracketIdentity(inner, target) ||
      bracketNamesSeparateWork(inner) || bracketMatchesRelatedTitle(inner, target)) return null
  return foldAlnum(inner) || null
}

function boundReleaseGroupContextKeys (candidate, manifestName, target, selectedFiles = []) {
  const keys = new Set([
    conventionalLeadingReleaseGroupKey(candidate?.title, target),
    conventionalLeadingReleaseGroupKey(manifestName, target)
  ].filter(Boolean))
  // Some encoders put their group after technical tags in the listing/root and
  // before SxxExx in every filename. Require all three observed positions to
  // agree; an arbitrary trailing bracket cannot declare itself neutral.
  const trailingBracket = value => {
    const match = /\[([^\]]+)\]\s*$/.exec(String(value || '').trim())
    if (!match) return null
    return conventionalLeadingReleaseGroupKey(match[0], target)
  }
  const listingBracket = trailingBracket(candidate?.title)
  if (listingBracket && listingBracket === trailingBracket(manifestName) && selectedFiles.length &&
      selectedFiles.every(file => conventionalLeadingReleaseGroupKey(String(file?.path || '').split('/').at(-1), target) === listingBracket)) {
    keys.add(listingBracket)
  }
  // Scene-style releases also name their group after the codec. Require the
  // same suffix in the listing and immutable root, not an arbitrary trailing word.
  const trailing = value => {
    const match = /^(.*\b(?:x26[45]|h\.?26[45]|HEVC|AVC|AV1|AAC|FLAC|Opus))-([A-Za-z0-9][A-Za-z0-9_-]*)$/i.exec(String(value || '').trim())
    if (!match || targetOwnsBracketIdentity(match[2], target) ||
        bracketNamesSeparateWork(match[2]) || bracketMatchesRelatedTitle(match[2], target) ||
        !titleEvidence(seasonFolderIdentity(match[1], {}, target), target)) return null
    return foldAlnum(match[2])
  }
  const listingSuffix = trailing(candidate?.title)
  if (listingSuffix && listingSuffix === trailing(manifestName)) keys.add(listingSuffix)
  return keys
}

/**
 * A compact release label repeated independently in the listing, immutable
 * manifest heading, and selected file path is container metadata once the
 * exact torrent hash is bound to this catalog work. This is narrower than
 * treating every compact bracket on a source-bound file as neutral: a lone
 * `[Other-Work-2]` never supplies its own witness.
 */
function repeatedReleaseManifestBracketKeys (candidate, manifestName, selectedFiles, target) {
  if (!manifestName || !selectedFiles.length) return new Set()
  const tokens = value => [...String(value || '').matchAll(/\[([^\]]+)\]|\(([^)]*)\)/gu)]
    .map(match => String(match[1] ?? match[2]).trim())
    .filter(inner => /^[\p{L}\p{N}_-]{4,}$/u.test(inner) &&
      !/\b(?:other|another|unknown)[_-]?work\b/i.test(inner) &&
      !targetOwnsBracketIdentity(inner, target) &&
      !bracketNamesSeparateWork(inner) && !bracketMatchesRelatedTitle(inner, target))
    .map(foldAlnum)
  const listing = new Set(tokens(candidate?.title))
  const heading = new Set(tokens(manifestName))
  const fileKeys = selectedFiles.map(file => new Set(tokens(file.path)))
  return new Set([...listing].filter(key => heading.has(key) &&
    fileKeys.every(keys => keys.has(key))))
}

/**
 * A re-pack can prefix every episode with its packer's group and then the original
 * encoder's group. The second bracket is only neutral when the immutable, catalog-
 * bound tree demonstrates that this *slot* varies across distinct numbered files of
 * the same literal work. An arbitrary second bracket on one file remains an identity
 * warning, even if it precedes an exact title.
 */
function variableEpisodeGroupKey (files, selectedIndex, target, knownGroups) {
  const selected = files[selectedIndex]
  if (!selected || !isVideoFilePath(selected.path)) return null
  const parts = files.filter(file => isVideoFilePath(file.path)).map(file => {
    const basename = String(file.path).split('/').at(-1)
    const match = /^\s*\[([^\]]+)\][\s._-]*\[([^\]]+)\][\s._-]+(.+)$/u.exec(basename)
    if (!match) return null
    const outer = foldAlnum(match[1])
    const inner = String(match[2]).trim()
    if (!knownGroups.has(outer) || !inner || targetOwnsBracketIdentity(inner, target) ||
        bracketNamesSeparateWork(inner) || bracketMatchesRelatedTitle(inner, target) ||
        !/^[\p{L}\p{N}]+(?:[._-][\p{L}\p{N}]+){2,}$/u.test(inner) || !/\d/u.test(inner)) return null
    const proof = verifyBenchmarkCandidate({ title: `[${match[1]}] ${match[3]}` }, target)
    if (proof.matchedAlias == null || proof.conflicts.some(reason => reason !== 'wrong_episode') ||
        proof.uncertainties.length || !Number.isInteger(proof.statedEpisode) ||
        proof.statedEpisode < 1 || proof.statedEpisode > Number(target?.episodes)) return null
    return { path: file.path, episode: proof.statedEpisode, innerKey: foldAlnum(inner), inner }
  }).filter(Boolean)
  const witness = parts.find(part => part.path === selected.path)
  if (!witness || !allowedSearchEpisodes(target).includes(witness.episode) ||
      parts.length < 3 || new Set(parts.map(part => part.episode)).size !== parts.length ||
      new Set(parts.map(part => part.innerKey)).size < 2) return null
  // A versioned encoder name may gain a packer's prefix (`New-Old.1.2` versus
  // `Old.1.2`). That shared suffix is evidence about this varying bracket slot;
  // two unrelated dotted labels are not.
  const sameGroupVariant = (a, b) => {
    const longer = a.length > b.length ? a : b
    const shorter = a.length > b.length ? b : a
    return shorter.length >= 6 && (longer.endsWith(`-${shorter}`) || longer.endsWith(`_${shorter}`))
  }
  if (!parts.some(part => part.innerKey !== witness.innerKey &&
      sameGroupVariant(part.inner.toLowerCase(), witness.inner.toLowerCase()))) return null
  return witness.innerKey
}

/** A trailing encoder tag repeated across distinct, explicitly numbered files
 * of one literal work is a file-tree witness, even when the listing omits it. */
function constantEpisodeFileBracketKeys (files, selectedIndex, target) {
  const selected = files[selectedIndex]
  if (!selected || !isVideoFilePath(selected.path)) return new Set()
  const directory = String(selected.path).split('/').slice(0, -1).join('/')
  const basename = String(selected.path).split('/').at(-1)
  const candidates = [...basename.matchAll(/\[([^\]]+)\]|\(([^)]*)\)/gu)]
    .map(match => String(match[1] ?? match[2]).trim())
    .filter(inner => /^[\p{L}\p{N}_-]{4,}$/u.test(inner) &&
      !/\b(?:other|another|unknown)[_-]?work\b/i.test(inner) &&
      !targetOwnsBracketIdentity(inner, target) && !bracketNamesSeparateWork(inner) &&
      !bracketMatchesRelatedTitle(inner, target))
  const proven = new Set()
  for (const inner of candidates) {
    const literal = basename.includes(`[${inner}]`) ? `[${inner}]` : `(${inner})`
    const episodes = new Set()
    let selectedEpisode = null
    for (const file of files) {
      if (!isVideoFilePath(file.path) || String(file.path).split('/').slice(0, -1).join('/') !== directory) continue
      const name = String(file.path).split('/').at(-1)
      if (!name.includes(literal)) continue
      const proof = verifyBenchmarkCandidate({ title: name.replace(literal, ' ') }, target)
      if (!proof.matchedAlias || proof.conflicts.some(reason => reason !== 'wrong_episode') ||
          proof.uncertainties.length || !Number.isInteger(proof.statedEpisode) ||
          proof.statedEpisode < 1 || proof.statedEpisode > Number(target?.episodes)) continue
      episodes.add(proof.statedEpisode)
      if (file.path === selected.path) selectedEpisode = proof.statedEpisode
    }
    if (episodes.size >= 3 && selectedEpisode != null &&
        allowedSearchEpisodes(target).includes(selectedEpisode)) proven.add(foldAlnum(inner))
  }
  return proven
}

/**
 * A contents label can name both a TV season and a catalog-known sibling. Resolve
 * that container label only when the immutable tree independently names both works:
 * one selected episode proves this target, and another video names the sibling.
 * Unknown qualifiers and nested directories retain their normal identity vetoes.
 */
function provenPackageContexts (candidate, manifestName, files, indexes, target, opts) {
  const contexts = new Set()
  const brackets = new Set()
  if (opts.wholePackFallback || opts.usedFileIndexHint || indexes.length !== 1 ||
      !['TV', 'TV_SHORT'].includes(String(target?.format || '').toUpperCase())) return { contexts, brackets }
  const headlines = [candidate?.title, manifestName].filter(Boolean)
  const headlineEvidence = value => titleEvidence(value, target) ||
    (opts.collectionBaseTarget && titleEvidence(value, opts.collectionBaseTarget))
  const contentsSeasons = value => {
    const match = /^(?:S|Seasons?\s*)0*(\d{1,2})(?:\s*(?:[-–—]|to)\s*0*(\d{1,2}))?$/i.exec(value.trim())
    if (!match) return []
    const lo = Number(match[1]); const hi = Number(match[2] || match[1])
    return lo > 0 && hi >= lo && hi <= 99 ? Array.from({ length: hi - lo + 1 }, (_, index) => lo + index) : []
  }
  const seasonRanges = headlines.flatMap(line => [...line.matchAll(/[([]\s*Seasons?\s+(\d{1,2})\s*(?:[-–—]|to)\s*(\d{1,2})\s*[)\]]/gi)]
    .map(match => ({ line, match })))
  // Most packs (and technical audio brackets containing '+') cannot use this rule.
  // Reject them before the video × related-alias witness scan.
  const supportedContents = line => {
    if (/\(\s*(?:S|Season\s*)\d{1,2}\s*\)\s*[-–—]/i.test(line)) return true
    return [...line.matchAll(/\(([^()]*(?:\+)[^()]*)\)|\[([^\[\]]*(?:\+)[^\[\]]*)\]/g)]
      .some(match => (match[1] || match[2]).split('+')
        .some(term => contentsSeasons(term).length))
  }
  if (!seasonRanges.length && !headlines.some(supportedContents)) return { contexts, brackets }
  const file = files[indexes[0]]
  if (!file || !isVideoFilePath(file.path)) return { contexts, brackets }
  const basename = file.path.split('/').at(-1)
  const selected = verifyBenchmarkCandidate({ title: basename, infoHash: candidate?.infoHash }, target)
  if (selected.verdict !== 'verified' || !selected.matchedAlias || !Number.isFinite(selected.statedEpisode)) return { contexts, brackets }
  for (const { line, match } of seasonRanges) {
    const lo = Number(match[1]); const hi = Number(match[2])
    const wanted = benchmarkSeasonHint(target)
    if (lo > 0 && hi >= lo && hi <= 99 && wanted >= lo && wanted <= hi &&
        selected.statedSeason === wanted && titleEvidence(line.slice(0, match.index).trim(), target)) {
      brackets.add(foldAlnum(match[0].slice(1, -1)))
      contexts.add(line)
    }
  }
  if (!headlines.some(supportedContents)) return { contexts, brackets }
  const aliases = [...targetAliases(target), ...(opts.collectionBaseTarget ? targetAliases(opts.collectionBaseTarget) : [])].filter(alias => alias.strong)
  let siblings
  const witnessedSiblings = () => siblings ||= (target?.relatedTitles || []).filter(relation => {
    const sibling = { rawSearchTitles: relation.titles, titles: relation.titles, format: relation.format, year: relation.year }
    return files.some((other, index) => index !== indexes[0] && isVideoFilePath(other.path) &&
      titleEvidence(other.path.split('/').at(-1), sibling))
  })
  const knownQualifier = value => {
    const siblings = witnessedSiblings()
    const key = foldAlnum(value)
    return siblings.some(relation => (relation.titles || []).some(title => {
      const relatedKey = foldAlnum(title)
      return relatedKey === key || aliases.some(alias => relatedKey === alias.key + key)
    })) || (/^movies?$/i.test(value.trim()) && siblings.some(relation => relation.format === 'MOVIE')) ||
      (/^(?:OVAs?|OADs?)$/i.test(value.trim()) && siblings.some(relation => relation.format === 'OVA')) ||
      (/^specials?$/i.test(value.trim()) && siblings.some(relation => relation.format === 'SPECIAL'))
  }
  const witnessedCategory = value => {
    if (!sourceBoundTargets.has(target)) return false
    const category = /^(movies?|OVAs?|OADs?|specials?)$/i.exec(value.trim())?.[1]?.toLowerCase()
    if (!category) return false
    const pattern = category.startsWith('movie') ? /^movies?$/i : category.startsWith('special') ? /^specials?$/i : /^(?:OVAs?|OADs?)$/i
    const format = category.startsWith('movie') ? 'MOVIE' : category.startsWith('special') ? 'SPECIAL' : 'OVA'
    if (!(target.relatedTitles || []).some(relation => relation.format === format)) return false
    return files.some((other, index) => {
      if (index === indexes[0] || !isVideoFilePath(other.path)) return false
      const parts = other.path.split('/')
      const ownedCategoryLabel = value => {
        const label = value.replace(/^\s*\[[^\]]+\]\s*/, '').trim()
        if (pattern.test(label)) return true
        const named = /^(.*?)\s+(Movies?|OVAs?|OADs?|Specials?)$/i.exec(label)
        return named && pattern.test(named[2]) && aliases.some(alias => foldAlnum(named[1]) === alias.key)
      }
      if (!parts.slice(1, -1).some(ownedCategoryLabel)) return false
      const name = parts.at(-1).replace(/^\s*\[[^\]]+\]\s*/, '')
      if (ownedCategoryLabel(name.replace(/\.(?:mkv|mp4|webm)$/i, ''))) return true
      const claim = /^(.*?)\s+(Movies?|OVAs?|OADs?|Specials?)\b\s*\d*\s*[-–—:]\s*\S/i.exec(name)
      return claim && pattern.test(claim[2]) && aliases.some(alias => foldAlnum(claim[1]) === alias.key)
    })
  }
  const wantedSeason = benchmarkSeasonHint(target)
  for (const line of headlines) {
    // Explicit contents lists: Target (S01 + S02 + Known Arc + Movie).
    const list = /\(([^()]*(?:\+)[^()]*)\)|\[([^\[\]]*(?:\+)[^\[\]]*)\]/g
    let match
    while ((match = list.exec(line))) {
      const inner = match[1] || match[2]
      const terms = inner.split('+').map(term => term.trim())
      const seasons = terms.flatMap(contentsSeasons)
      if (!seasons.includes(wantedSeason) || !headlineEvidence(line.slice(0, match.index).trim())) continue
      if (opts.collectionBaseTarget) {
        const suffix = stripReleaseNoise(line.slice(match.index + match[0].length)).trim()
        if (suffix && !headlineEvidence(suffix) && !isTechnicalBracketContent(suffix, target)) continue
      }
      const rangeContents = terms.some(term => contentsSeasons(term).length > 1)
      if (rangeContents) {
        if (!sourceBoundTargets.has(target)) continue
        const context = localPathSeasonContext(file.path)
        const nearest = context?.directories.at(-1)
        if (selected.statedSeason !== wantedSeason && !(nearest?.seasons.length === 1 && nearest.seasons[0] === wantedSeason)) continue
        if (context?.directories.some(directory => directory.seasons.length === 1 && directory.seasons[0] !== wantedSeason)) continue
      }
      // This witnesses container categories, not the identity of those unselected
      // extras. The selected TV basename and its season must already prove the target.
      if (!terms.every(term => contentsSeasons(term).length || ((rangeContents || opts.collectionBaseTarget) && witnessedCategory(term)) || knownQualifier(term))) continue
      brackets.add(foldAlnum(inner))
      contexts.add(line)
    }
    // Target (Season 1) - Known Sibling. The season and the sibling filename
    // disambiguate a collection from a mislabeled copy of the sibling alone.
    const suffix = /\(\s*(?:S|Season\s*)0*(\d{1,2})\s*\)\s*[-–—]\s*([^[(]+)/i.exec(line)
    if (suffix && Number(suffix[1]) === wantedSeason &&
        titleEvidence(line.slice(0, suffix.index).trim(), target) &&
        knownQualifier(stripReleaseNoise(suffix[2]).trim())) contexts.add(line)
  }
  return { contexts, brackets }
}

/**
 * Read explicit season declarations from one file-path segment. This deliberately excludes
 * plain numbers and broad multi-season roots: only a nearest *single* directory label may
 * veto the selected file's season. That preserves valid `S01 + S02/Show S01E01` packs while
 * refusing the contradictory `S01 + S02/Season 02/Show S01E01` shape.
 */
function explicitSegmentSeasons (value) {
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
    /\b(?:seasons?|saison|stagione|temporada|staffel)\s*0*(\d{1,2})\b/gi,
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

function pathLocalSeasonVerification (path, target) {
  const context = localPathSeasonContext(path)
  if (!context) return { context: null, conflicts: [], uncertainties: [] }
  const wantedSeason = benchmarkSeasonHint(target)
  const conflicts = []
  const uncertainties = []
  // Multi-season directories describe a broad container, not an owner. Each single-season
  // directory is different: it asserts where the file belongs, regardless of nesting depth.
  const singleSeasonClaims = context.directories
    .filter((directory) => directory.seasons.length === 1)
    .map((directory) => directory.seasons[0])
  const claimedSeasons = [...new Set(singleSeasonClaims)]
  if (Number.isFinite(wantedSeason) && wantedSeason > 0 && claimedSeasons.some((season) => season !== wantedSeason)) {
    conflicts.push('wrong_path_season')
  }
  if (claimedSeasons.length > 1) {
    // Two nested single-season folders cannot both own one file, even if one matches target.
    conflicts.push('conflicting_path_season_labels')
  }
  if (context.basenameSeasons.length === 1) {
    const basenameSeason = context.basenameSeasons[0]
    if (claimedSeasons.some((season) => season !== basenameSeason)) {
      conflicts.push('conflicting_path_season_labels')
    }
  }
  // A root such as `Season 1 & 2/` remains valid when a selected filename names one of its
  // declared seasons. An out-of-span basename is not a hard wrong-season assertion but is
  // too inconsistent to become positive proof.
  const broadClaims = context.directories.filter((directory) => directory.seasons.length > 1)
  if (context.basenameSeasons.length === 1 && broadClaims.some((directory) => !directory.seasons.includes(context.basenameSeasons[0]))) {
    uncertainties.push('unproven_path_season_context')
  }
  return { context, conflicts, uncertainties }
}

/**
 * A clean basename is not permitted to erase a meaningful work marker in its containing
 * directory. Neutral container folders and ordinary release-group folders are ignored, while
 * a sibling/extra marker such as `Side Story/` remains material unless this target owns it.
 */
function unaccountedPathContextIdentity (path, target, opts = {}) {
  const directories = String(path || '').replace(/\\/g, '/').split('/').slice(0, -1)
  if (!directories.length) return null
  const targetKeys = allTargetTitles(target).map(foldAlnum).filter(Boolean)
  const format = String(target?.format || '').toUpperCase()
  for (const raw of directories) {
    const segment = String(raw || '').trim()
    if (!segment || NEUTRAL_PATH_SEGMENT_RE.test(segment)) continue
    if (opts.packageContexts?.has(segment)) continue
    const key = foldAlnum(segment)
    if (key && targetKeys.some((targetKey) => targetKey === key)) continue
    if (PATH_CONTEXT_IDENTITY_RE.test(segment) && (
      (targetIsExtra(target) && /\b(?:ova|oad|ona|specials?)\b/i.test(segment)) ||
      (format === 'MOVIE' && /\b(?:movie|film)\b/i.test(segment))
    )) continue
    const unownedContext = format === 'TV' ? maskLiteralTargetTitles(segment, target) : segment
    if (PATH_CONTEXT_IDENTITY_RE.test(unownedContext) || unrelatedWorkContextIdentity(segment, target, opts)) return segment
  }
  return null
}

/**
 * File paths can contain a neutral container directory (`Video/`, `Subs/`) that is not part
 * of the release identity. Read both the full path and its basename: the basename can supply
 * clean target evidence, while the full path still gets to veto a stated wrong season.
 */
function verifyManifestFilePath (path, target, infoHash, opts = {}) {
  const fullPath = sourceReleaseTypography(path, target)
  const basename = fullPath.split('/').pop() || fullPath
  const pathVerification = verifyBenchmarkCandidate(
    { title: fullPath, isPack: false, infoHash: infoHash || undefined },
    target, opts
  )
  // The basename is read on its own, but the immutable directories above it are part of the
  // same path: a single stated year there (`Piano no Mori (2007) (BD)/Piano no Mori (BD).mkv`)
  // is the same film-year proof the full-path reading already sees. Two or more directory
  // years (a `2007 + 2018` collection) name no single work and are not passed down.
  const directoryYears = [...new Set(fullPath.split('/').slice(0, -1).flatMap(explicitTitleYears))]
  const basenameVerification = basename !== fullPath
    ? verifyBenchmarkCandidate({ title: basename, isPack: false, infoHash: infoHash || undefined }, target,
      directoryYears.length === 1 ? { ...opts, contextTitleYears: directoryYears } : opts)
    : null
  const localSeason = pathLocalSeasonVerification(fullPath, target)
  if (localSeason.context?.directories.some(directory => directory.seasons.length > 1) &&
      !localSeason.context.directories.some(directory => directory.seasons.length === 1) &&
      localSeason.context.basenameSeasons.length !== 1 && basenameVerification?.verdict !== 'verified') {
    // A container listing S01 + S02 cannot assign its bare episode 01 to either
    // season. Require an independently proven basename or a single-season owner;
    // the full path's broad season span must not clear the basename's uncertainty.
    localSeason.uncertainties.push('unproven_path_season_context')
  }
  // A season folder and its file carry complementary facts. Read them together
  // only when the basename is the same literal series base or conventional SxxExx
  // episode-title syntax; an arbitrary different work cannot borrow the folder.
  const directories = fullPath.split('/').slice(0, -1)
  // Video/Disc containers and season-only folders add no work name. Season
  // claims are retained by localSeason; never cross unknown/extra/credit folders.
  const parentSegment = [...directories].reverse().find(segment =>
    !/^(?:videos?|disc\s*\d+|cd\s*\d+|S\d{1,2}|Season\s*\d{1,2})$/i.test(segment.trim()))
  // Scene encodes append the same release group to the folder after codec tags.
  // Bind that suffix to the observed leading group, never discard arbitrary text.
  const parent = parentSegment && seasonFolderIdentity(parentSegment, opts, target)
  const parentIdentity = parent && titleEvidence(parent, target)
  const basenameKey = releaseIdentityKeyForTarget(basename, target)
  const fileGroup = conventionalLeadingReleaseGroupKey(basename, target)
  const episodeBasename = fileGroup && opts.neutralContextKeys?.has(fileGroup)
    ? basename.replace(/^\s*\[[^\]]+\]\s*/, '') : basename
  const sameBase = targetAliases(target).some(alias => alias.bodyStrong &&
    basenameKey === identityKeyForTarget(alias.body, target))
  const sourceBoundSameTitle = sourceBoundTargets.has(target) && parentIdentity?.kind === 'literal_alias' &&
    localSeason.context?.directories.some(directory => directory.seasons.length === 1 && directory.seasons[0] === benchmarkSeasonHint(target)) &&
    titleEvidence(basename, target)?.aliasKey === parentIdentity.aliasKey
  const episodeTitle = /^S\d{1,2}E\d{1,3}(?:(?:E|-E?)\d{1,3})*(?:\s*[-–—]\s*.+|\s*\[[a-f0-9]{8}\])?\.(?:mkv|mp4|webm)$/i.test(episodeBasename)
  // Number-only files are conventional inside an explicitly named single season.
  const singleSeasonParent = parentIdentity?.kind === 'literal_alias' &&
    localSeason.context?.directories.some(directory => directory.seasons.length === 1 &&
      directory.seasons[0] === benchmarkSeasonHint(target)) &&
    !localSeason.conflicts.length
  const numberedFile = singleSeasonParent &&
    /^(?:Episode\s*|E)?(\d{1,3})(?:v\d+)?(?:\s*\[[a-f0-9]{8}\])?\.(?:mkv|mp4|webm)$/i.exec(episodeBasename)
  const labelledEpisodeTitle = (sourceBoundTargets.has(target) || singleSeasonParent) && parentIdentity?.kind === 'literal_alias' &&
    !bracketNamesSeparateWork(basename) &&
    !localSeason.context?.directories.some(directory => directory.seasons.length > 1) &&
    /^(?:Episode\s+)?(\d{1,3})(?:\s*[-–—]\s+|\.\s+).+\.(?:mkv|mp4|webm)$/i.exec(episodeBasename)
  const requestedFileEpisode = statedFileEpisodes(basename)?.find(episode => allowedSearchEpisodes(target).includes(episode))
  const fileEpisode = numberedFile ? Number(numberedFile[1]) : labelledEpisodeTitle ? Number(labelledEpisodeTitle[1]) :
    requestedFileEpisode ?? statedEpisode(basename, target)
  const contextualParent = singleSeasonParent && !Number.isFinite(seasonTokenFromReleaseTitle(parent))
    ? `${parent} S${benchmarkSeasonHint(target)}` : parent
  const contextualVerification = parentIdentity && (sameBase || sourceBoundSameTitle || episodeTitle || labelledEpisodeTitle || numberedFile) && Number.isInteger(fileEpisode)
    ? verifyBenchmarkCandidate({ title: `${contextualParent} - ${fileEpisode}.mkv`, isPack: false, infoHash }, target, opts)
    : null
  const readings = [pathVerification, basenameVerification, contextualVerification].filter(Boolean)
  const conflicts = [...new Set([
    ...readings.flatMap((reading) => reading.conflicts || []),
    ...localSeason.conflicts
  ])]
  // A directory's E01-E12 span proves package coverage, never which generic file
  // was selected. Check the basename's own number even when that range remains
  // in the complementary title reading used above.
  if (contextualVerification && !allowedSearchEpisodes(target).includes(fileEpisode)) conflicts.push('wrong_episode')
  // A sample is affirmative evidence of a preview, even when its series and episode
  // labels are otherwise exact. Keep title-owned words (e.g. Shomin Sample) intact;
  // only an additional sample label in the immutable path vetoes full-episode proof.
  const sampleContext = fullPath.split('/').some((segment) => {
    let remaining = segment
    for (const title of allTargetTitles(target).filter((title) => /\bsamples?\b/i.test(title))) {
      const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      remaining = remaining.replace(new RegExp(escaped, 'gi'), ' ')
    }
    return /\bsamples?\b/i.test(remaining)
  })
  if (sampleContext) conflicts.push('sample_instead_of_episode')
  const creditsContext = fullPath.split('/').slice(0, -1).some(segment =>
    /^(?:NCOP|NCED|OP|ED|(?:creditless\s+)?(?:openings?|endings?))(?:[\s._-]*\d+)?$/i.test(segment.trim()) &&
    !targetOwnsBracketIdentity(segment, target))
  if (creditsContext && !targetIsExtra(target)) conflicts.push('credits_instead_of_episode')
  let pathContext = unaccountedPathContextIdentity(fullPath, target, opts)
  const seasonDescriptor = pathContext && /^Season\s*0*(\d{1,2})\s*[-–—:]\s*(\S.+)$/i.exec(pathContext.trim())
  if (seasonDescriptor && sourceBoundTargets.has(target) && basenameVerification?.verdict === 'verified' &&
      Number(seasonDescriptor[1]) === benchmarkSeasonHint(target) && !localSeason.conflicts.length &&
      !bracketNamesSeparateWork(seasonDescriptor[2]) && !bracketMatchesRelatedTitle(seasonDescriptor[2], target) &&
      (target.rawSearchTitles || []).some(alias => identityKeyForTarget(alias, target) === releaseIdentityKeyForTarget(basename, target))) {
    // A labelled season can describe its arc without becoming a second work
    // claim. Native identity and the complete basename already prove this episode;
    // every other path, bracket, year and season reading still retains its veto.
    pathContext = null
  }
  const parentKey = parent && identityKeyForTarget(
    stripSeasonWords(releaseIdentityHeadline(parent)).body, target)
  const catalogBoundSeasonFile = opts.catalogWorkMatched === true && sourceBoundTargets.has(target) &&
    ['TV', 'TV_SHORT'].includes(target?.format) && parentKey &&
    targetAliases(target).some(alias => identityKeyForTarget(alias.title, target) === parentKey) &&
    Number.isInteger(fileEpisode) && allowedSearchEpisodes(target).includes(fileEpisode) &&
    pathVerification.statedEpisode === fileEpisode &&
    basenameVerification?.statedEpisode === fileEpisode &&
    pathVerification.statedSeason === benchmarkSeasonHint(target) &&
    localSeason.context?.directories.some(directory => directory.seasons.length === 1 &&
      directory.seasons[0] === benchmarkSeasonHint(target)) &&
    !localSeason.context?.directories.some(directory => directory.seasons.length > 1) &&
    !localSeason.conflicts.length && !localSeason.uncertainties.length && !pathContext &&
    !(pathVerification.conflicts || []).length && !(pathVerification.uncertainties || []).length &&
    !(basenameVerification?.conflicts || []).length &&
    (basenameVerification?.uncertainties || []).every(warning => warning === 'unproven_missing_release_season')
  const uncertainties = [...new Set([
    ...readings.flatMap((reading) => (reading.uncertainties || []).filter((warning) =>
      !(catalogBoundSeasonFile && warning === 'unproven_missing_release_season') &&
      !(warning === 'unproven_remake_identity' && reading === basenameVerification &&
        contextualVerification?.verdict === 'verified' &&
        contextualVerification.statedTitleYears?.includes(Number(target.year))) &&
      !(warning === 'unproven_part_restart_episode' && reading !== basenameVerification &&
        basenameVerification?.verdict === 'verified' && sourceBoundOwnInstallment(basenameVerification.matchedAlias, target) &&
        targetPart(target, true) == null && !Number.isFinite(partSplitNumber(fullPath))) &&
      !(warning === 'unproven_missing_release_season' &&
        (((reading === pathVerification || reading === contextualVerification) && basenameVerification?.verdict === 'verified') ||
          contextualVerification?.verdict === 'verified')))),
    ...(pathContext ? ['unproven_path_context_identity'] : []),
    ...localSeason.uncertainties
  ])]
  const titledEpisode = sourceBoundTargets.has(target) && /^(.*?)\s+[-–—]\s*\d{1,3}(?:v\d+)?\s+[-–—]\s+.+\.(?:mkv|mp4|webm)$/i.exec(basename)
  if (titledEpisode && sourceBoundOriginalTargets.get(target)?.sharedAliases.has(foldAlnum(releaseIdentityHeadline(titledEpisode[1])))) {
    // Neither a source-bound root nor a stripped descriptive suffix disambiguates
    // a filename whose literal work name is shared by another catalog installment.
    uncertainties.push('unproven_episode_subtitle_file_identity')
  }
  const verified = catalogBoundSeasonFile || readings.find((reading) => reading.verdict === 'verified') || null
  return {
    verdict: conflicts.length ? 'contradicted' : (verified && !uncertainties.length ? 'verified' : 'ambiguous'),
    pathVerification,
    basenameVerification,
    contextualVerification,
    pathContext,
    localSeasonContext: localSeason.context,
    conflicts,
    uncertainties
  }
}

function fileExplicitlyStatesSeason (verification, wantedSeason) {
  if (!Number.isFinite(wantedSeason) || wantedSeason < 1) return false
  return [verification?.pathVerification, verification?.basenameVerification]
    .filter(Boolean)
    .some((reading) => Number(reading.statedSeason) === wantedSeason)
}

function needsExplicitParentSeasonProof (...verifications) {
  return verifications.some((verification) =>
    verification?.uncertainties?.includes('ambiguous_parent_season_in_multi_season_pack')
  )
}

/**
 * A clean basename cannot erase a material warning carried by its containing folder or
 * release headline.  For example, `Side Story/Show S02E01.mkv` has a perfectly ordinary
 * basename, but the folder is still evidence that the bytes may belong to the sibling.
 *
 * The one exception is a multi-season parent-extra bundle: a selected file that literally
 * states the frozen parent season is the additional evidence that warning asks for.  Its
 * caller decides whether that proof is present before dropping this one uncertainty.
 *
 * @param {{ uncertainties?: string[] } | null | undefined} verification
 * @param {{ clearParentSeason?: boolean, clearExtraIdentity?: boolean, clearStandaloneBaseOnaParentSeason?: boolean }} [opts]
 * @returns {string[]}
 */
function materialUncertainties (verification, opts = {}) {
  return [...new Set((verification?.uncertainties || []).filter((uncertainty) =>
    !(opts.clearParentSeason && uncertainty === 'ambiguous_parent_season_in_multi_season_pack') &&
    !(opts.clearStandaloneBaseOnaParentSeason && uncertainty === 'unproven_extra_parent_season') &&
    !(opts.clearExtraIdentity && uncertainty === 'unproven_extra_identity') &&
    !(opts.clearMissingSeason && uncertainty === 'unproven_missing_release_season')
  ))]
}

/** A package title may name a sibling while genuinely contain more than one season. */
function onlySiblingConflicts (verification) {
  const conflicts = Array.isArray(verification?.conflicts) ? verification.conflicts : []
  return conflicts.length > 0 && conflicts.every((conflict) => /^wrong_sibling(?::\d+)?$/.test(conflict))
}

/** A broad pack is not itself proof, but it is the only scope in which a sibling can coexist. */
function multiSeasonPackCoversTarget (verification, target) {
  const wantedSeason = benchmarkSeasonHint(target)
  const span = verification?.seasonSpan
  const extrasBundle = /\+\s*(?:OVAs?|OADs?|specials?)\b/i.test(verification?.title || '') &&
    verification?.statedSeason === wantedSeason && ['TV', 'TV_SHORT'].includes(target?.format)
  return !!verification?.isPack &&
    Number.isFinite(wantedSeason) && wantedSeason > 0 &&
    (extrasBundle || (Number.isFinite(span?.lo) && Number.isFinite(span?.hi) && span.lo < span.hi &&
    wantedSeason >= span.lo && wantedSeason <= span.hi))
}

/**
 * A provider path may choose a file, but it cannot manufacture file identity. This asks for
 * both facts: one raw, path-confirmed selected file and literal target/season/episode proof
 * from that file name itself.
 */
function selectedFileIndependentlyProvesTarget (file, target) {
  const wantedSeason = benchmarkSeasonHint(target)
  const allowed = new Set(allowedSearchEpisodes(target).filter((n) => Number.isFinite(n) && n > 0))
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
function baseSeriesCollectionProof (reference, candidate, target, manifest, opts) {
  const mapping = readBaseSeriesMapping(reference, candidate, target, manifest)
  if (!mapping || mapping.status !== 'matched') return null
  const indexes = opts.selectedFileIndexes
  if (!Array.isArray(indexes) || indexes.length !== 1 || !Number.isInteger(indexes[0]) ||
      opts.wholePackFallback || opts.usedFileIndexHint) return null
  const files = normalizedManifestFiles(manifest)
  const selected = files[indexes[0]]
  if (!selected || !isVideoFilePath(selected.path)) return null
  const targetBound = bindNativeIdentity(target)
  const basename = selected.path.split('/').at(-1)
  const selectionProof = verifyBenchmarkCandidate({ title: basename, infoHash: candidate.infoHash }, targetBound)
  if (selectionProof.verdict !== 'verified' || !selectionProof.matchedAlias ||
      !sourceBoundOwnInstallment(selectionProof.matchedAlias, targetBound) ||
      !Number.isFinite(selectionProof.statedEpisode) ||
      !targetAliases(targetBound).some(alias => alias.strong &&
        releaseIdentityKeyForTarget(basename, targetBound) === identityKeyForTarget(alias.title, targetBound))) return null
  const prequel = target.relatedTitles.find(relation => relation.id === mapping.baseAnilistId && relation.relationType === 'PREQUEL')
  const baseTarget = bindNativeIdentity({ rawSearchTitles: prequel.titles, titles: prequel.titles,
    format: prequel.format, year: prequel.year, relatedTitles: [{ id: target.anilistId, titles: target.rawSearchTitles || target.titles }] })
  const baseIndex = files.findIndex((file, index) => {
    if (index === indexes[0] || !isVideoFilePath(file.path)) return false
    const parts = file.path.split('/')
    if (parts.slice(1, -1).some(segment => bracketNamesSeparateWork(segment))) return false
    const name = parts.at(-1)
    const identity = titleEvidence(name, baseTarget)
    if (!identity || !sourceBoundOwnInstallment(identity.alias, baseTarget) ||
        !targetAliases(baseTarget).some(alias => alias.strong &&
          releaseIdentityKeyForTarget(name, baseTarget) === identityKeyForTarget(alias.title, baseTarget))) return false
    const episode = statedEpisode(name, baseTarget)
    if (!Number.isInteger(episode) || episode < 1) return false
    const episodeTarget = bindNativeIdentity({ ...baseTarget, nextEpisode: episode, allowedEpisodes: [episode],
      seasonHint: seasonTokenFromReleaseTitle(name) })
    return verifyBenchmarkCandidate({ title: name, infoHash: candidate.infoHash }, episodeTarget).verdict === 'verified'
  })
  if (baseIndex < 0) return null
  return { status: 'matched', version: 'base-series-collection-v1', ...mapping,
    baseMemberFileIndex: baseIndex, targetMemberFileIndex: indexes[0],
    targetEpisode: selectionProof.statedEpisode }
}

/**
 * A movie cannot be fulfilled by one episode from a serialized release of that work.
 * The work name (and even a catalog work ID) may be identical for the film and its TV
 * adaptation. Check the actual file tree after selection, while preserving collections
 * whose individual files explicitly identify separate numbered films.
 */
function selectedMovieComponentOnly (target, manifestName, files, selectedFileIndexes) {
  if (String(target?.format || '').toUpperCase() !== 'MOVIE') return false
  const videos = files.map((file, index) => ({ ...file, index })).filter(file => isVideoFilePath(file.path))
  if (videos.length < 3) return false
  const numbered = videos.map(file => {
    const basename = file.path.split('/').at(-1).replace(/\.[^.]+$/, '')
    const match = basename.match(/(?:^|[\s_.-])(?:S\d{1,2}E|E|Ep(?:isode)?[\s_.-]*)?0*(\d{1,3})(?:v\d+)?(?=[\s_.\-(\[]|$)/i)
    return { basename, episode: match ? Number(match[1]) : null }
  })
  const numbers = new Set(numbered.map(file => file.episode).filter(Number.isInteger))
  if (![1, 2, 3].every(number => numbers.has(number))) return false
  const selectedVideos = selectedFileIndexes.filter(index => videos.some(file => file.index === index))
  if (!selectedVideos.length || selectedVideos.length === videos.length) return false
  if (!selectedVideos.some(index => Number.isInteger(numbered[videos.findIndex(file => file.index === index)]?.episode))) return false
  const filmCollection = /\b(?:all\s+movies|movies?\s+\d+\s*[-–~]\s*\d+|film\s+collection|movie\s+collection)\b/i.test(manifestName || '')
  const separatelyNamedFilms = numbered.every(file => /\b(?:movie|film)\s*[-_.]?\s*(?:0*[1-9]|[IVX]+)\b/i.test(file.basename))
  return !(filmCollection && separatelyNamedFilms)
}

/**
 * A primary ONA can be packaged with its separately catalogued specials. The generic
 * extra-parent warning is inapplicable only when the immutable file list accounts for
 * the complete base run followed by exactly that related special's numbered episodes.
 * A matching torrent-level work ID alone never supplies this proof.
 */
function standaloneBaseOnaWithRelatedSpecial (originalTarget, target, reference, candidateVerification,
  manifestVerification, files, selectedVideo, opts) {
  const targetEpisodes = Number(originalTarget?.episodes)
  if (String(originalTarget?.format).toUpperCase() !== 'ONA' ||
      !Number.isInteger(targetEpisodes) || targetEpisodes < 2 ||
      Number.isFinite(benchmarkSeasonHint(originalTarget)) ||
      reference.proof?.status !== 'matched' ||
      reference.proof.version !== ANIMETOSHO_CATALOG_REFERENCE_VERSION ||
      !/\+\s*specials?\b/i.test(candidateVerification?.title || '') ||
      opts.wholePackFallback || opts.usedFileIndexHint || selectedVideo.length !== 1 ||
      !manifestVerification?.matchedAlias ||
      !sourceBoundOwnInstallment(manifestVerification.matchedAlias, target)) return false
  const relations = originalTarget?.relatedTitles || []
  if (relations.length !== 1 || relations[0].relationType !== 'SEQUEL' ||
      String(relations[0].format).toUpperCase() !== 'SPECIAL') return false
  const specialEpisodes = Number(relations[0].episodes)
  if (!Number.isInteger(specialEpisodes) || specialEpisodes < 1 || specialEpisodes > 6) return false
  const member = selectedVideo[0].verification?.basenameVerification
  if (selectedVideo[0].verification?.verdict !== 'verified' || member?.verdict !== 'verified' ||
      !sourceBoundOwnInstallment(member.matchedAlias, target) ||
      Number(member.statedEpisode) !== Number(originalTarget.nextEpisode)) return false
  const videos = files.filter(file => isVideoFilePath(file.path))
  if (videos.length !== targetEpisodes + specialEpisodes) return false
  const numbers = videos.map(file => {
    const basename = file.path.split('/').at(-1)
    return titleEvidence(basename, target) ? statedEpisode(basename, target) : null
  })
  if (new Set(numbers).size !== videos.length ||
      !Array.from({ length: videos.length }, (_, index) => numbers.includes(index + 1)).every(Boolean)) return false
  return Array.from({ length: specialEpisodes }, (_, index) => targetEpisodes + index + 1)
    .every(number => (relations[0].titles || []).some(title =>
      new RegExp(`\\bEpisode\\s*0*${number}\\b`, 'i').test(title)))
}

/**
 * A torrent-level catalog ID can name an old OVA/ONA while its selected file is
 * episode one of a related television adaptation. A numbered TV run (or a file
 * published in the adaptation's premiere year) needs selected-file evidence of
 * the extra itself. This is intentionally an uncertainty, not a claim that every
 * mixed pack is wrong: a target's first six OVAs may genuinely precede 13 TV
 * episodes in one 19-file collection.
 */
function selectedExtraRelatedSeriesUnproven (target, candidate, files, selectedVideo) {
  const format = String(target?.format || '').toUpperCase()
  if (!targetIsExtra(target) || !['OVA', 'ONA', 'SPECIAL'].includes(format) || selectedVideo.length !== 1) return false
  const selected = selectedVideo[0]
  if (hasExpectedExtraMarker(selected.path, target)) return false
  const relatedSeries = (target?.relatedTitles || []).filter(relation =>
    ['TV', 'TV_SHORT'].includes(relation.format) &&
    ['ALTERNATIVE', 'PARENT', 'SEQUEL', 'PREQUEL'].includes(relation.relationType))
  if (!relatedSeries.length) return false
  const targetEpisodes = Number(target?.episodes)
  if (!Number.isInteger(targetEpisodes) || targetEpisodes < 1 || targetEpisodes > 6) return false
  const basename = selected.path.split('/').at(-1)
  if (!/(?:^|[\s_.-])(?:S\d{1,2}E|E|Ep(?:isode)?[\s_.-]*)?0*1(?:v\d+)?(?=[\s_.\-(\[]|$)/i.test(basename)) return false

  const videos = files.filter(file => isVideoFilePath(file.path))
  const episodes = new Set(videos.map(file => {
    const name = file.path.split('/').at(-1).replace(/\.[^.]+$/, '')
    const match = name.match(/(?:^|[\s_.-])(?:S\d{1,2}E|E|Ep(?:isode)?[\s_.-]*)?0*(\d{1,3})(?:v\d+)?(?=[\s_.\-(\[]|$)/i)
    return match ? Number(match[1]) : null
  }).filter(Number.isInteger))
  const maxEpisode = Math.max(0, ...episodes)
  const serializedPack = [1, 2, 3].every(episode => episodes.has(episode)) &&
    maxEpisode > targetEpisodes + 2 && relatedSeries.some(relation =>
      maxEpisode === Number(relation.episodes) || targetEpisodes === 1) &&
    !relatedSeries.some(relation => videos.length === targetEpisodes + Number(relation.episodes))
  if (serializedPack) return true

  const publishedYear = new Date(candidate?.pubDate || candidate?.date || '').getUTCFullYear()
  const targetYear = Number(target?.year)
  return targetEpisodes === 1 && Number.isInteger(publishedYear) && Number.isInteger(targetYear) &&
    relatedSeries.some(relation => relation.relationType === 'ALTERNATIVE' &&
      Number(relation.year) === publishedYear && publishedYear >= targetYear + 2)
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
    const basename = String(file?.path || file?.name || '').replace(/\\/g, '/').split('/').at(-1)
    return Number(/\bS0*1E0*(\d{1,3})\b/i.exec(basename)?.[1])
  })
  return numbered.every(Number.isInteger) &&
    numbered.length === new Set(numbered).size &&
    numbered.every(number => number >= 1 && number <= episodes)
}

/**
 * Independent installment proof for one selected file whose exact-hash catalog row names
 * the target's validated TV prequel. The file's own name must verify without any catalog
 * binding and must state the target's later season (which the target's own titles spell
 * and the prequel's titles do not claim) or literally name the installment's unshared
 * primary subtitle. A franchise-head synonym, a bare `- 01`, a pack,
 * an indexer hint or a split-cour Part target never qualifies.
 */
function prequelAssignmentInstallmentProven (target, selectedFileIndexes, selectedVideo, { wholePackFallback, usedFileIndexHint }) {
  if (selectedFileIndexes.length !== 1 || selectedVideo.length !== 1 || wholePackFallback || usedFileIndexHint) return false
  if (targetIsExtra(target) || targetPart(target) > 1) return false
  const wantedSeason = benchmarkSeasonHint(target)
  if (!Number.isInteger(wantedSeason) || wantedSeason < 2) return false
  const file = selectedVideo[0].verification
  const reading = file?.basenameVerification || file?.pathVerification
  if (file?.verdict !== 'verified' || reading?.verdict !== 'verified' || reading.conflicts?.length || reading.uncertainties?.length) return false
  if (!installmentNumberingSettled(target, reading.statedEpisode, reading.statedEpisodes || null, reading.episodeSpan)) return false
  if (reading.evidence?.includes('distinctive_installment_alias')) return true
  const prequelTitles = (target.relatedTitles || []).filter(relation => relation.relationType === 'PREQUEL')
    .flatMap(relation => relation.titles || [])
  // The stated season must also be one the target's own catalog titles spell: a group's
  // bare `S02` beside a franchise head is a numbering claim, not a catalog-owned name.
  return reading.statedSeason === wantedSeason && !reading.seasonSpan &&
    targetAliases(target).some(alias => aliasDeclaresSeason(alias.title, wantedSeason) ||
      stripSeasonWords(alias.title).season === wantedSeason) &&
    !prequelTitles.some(title => aliasDeclaresSeason(title, wantedSeason))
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

export function verifyBenchmarkTorrentManifest (candidate, target, manifest, opts = {}) {
  const originalTarget = target
  const reference = catalogReferenceTarget(opts.catalogReference, candidate, target, manifest)
  const collectionReference = reference.proof?.status === 'mismatch'
    ? baseSeriesCollectionProof(opts.catalogReference, candidate, target, manifest, opts) : null
  target = reference.target
  if (nativePrimaryOnaFirstSeasonRun(originalTarget, reference, manifest)) {
    target = { ...target, seasonHint: 1 }
  }
  if ((reference.proof?.status === 'matched' && reference.proof.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION) || collectionReference) {
    target = bindNativeIdentity(originalTarget, target)
  }
  if (target !== originalTarget && !sourceBoundTargets.has(target)) {
    catalogReducedTargetRelatedTitles.set(target, (originalTarget.relatedTitles || [])
      .flatMap(relation => relation.titles || []))
  }
  const collectionBase = collectionReference && originalTarget.relatedTitles.find(relation => relation.id === collectionReference.baseAnilistId)
  opts = { ...opts, collectionBaseTarget: collectionBase ? bindNativeIdentity({
    rawSearchTitles: collectionBase.titles, titles: collectionBase.titles, format: collectionBase.format
  }) : null }
  const expectedInfoHash = normalizedInfoHash(candidate?.infoHash)
  const manifestInfoHash = normalizedInfoHash(manifest?.infoHash)
  const files = normalizedManifestFiles(manifest)
  const requestedIndexes = Array.isArray(opts?.selectedFileIndexes)
    ? opts.selectedFileIndexes
    : []
  const selectedFileIndexes = [...new Set(requestedIndexes.filter(Number.isInteger))]
  const wholePackFallback = !!opts?.wholePackFallback
  const usedFileIndexHint = !!opts?.usedFileIndexHint
  const fileIndexHintStatus = String(opts?.fileIndexHintStatus || '').trim() || null
  const conflicts = []
  const uncertainties = []

  // A row naming the target's own validated TV prequel is a known base-work filing, not
  // proof of a different work. It is set aside only after the selected file below
  // independently proves this installment; otherwise it stays a contradiction.
  const prequelMapping = reference.proof?.status === 'mismatch' && !collectionReference
    ? readPrequelBaseMapping(opts.catalogReference, candidate, originalTarget, manifest) : null
  const prequelAssignment = prequelMapping?.status === 'matched' ? prequelMapping : null
  if (reference.proof?.status === 'mismatch' && !collectionReference && !prequelAssignment) conflicts.push('catalog_reference_wrong_work')
  else if (reference.proof && reference.proof.status !== 'matched' && !collectionReference && !prequelAssignment) uncertainties.push(`catalog_reference_${reference.proof.status}`)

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
      // The desktop torrent worker cannot make this check until it receives metadata.  A
      // missing manifest is already non-certifying; preserve that distinct fact so a report
      // never misstates it as a clean safety pass.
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
  const neutralContextKeys = boundReleaseGroupContextKeys(candidate, manifestName, target,
    selectedFileIndexes.map(index => files[index]).filter(Boolean))
  if (reference.proof?.status === 'matched' &&
      reference.proof.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION &&
      sourceBoundTargets.has(target) && selectedFileIndexes.length === 1 &&
      !wholePackFallback && !usedFileIndexHint) {
    for (const key of repeatedReleaseManifestBracketKeys(candidate, manifestName,
      selectedFileIndexes.map(index => files[index]).filter(Boolean), target)) neutralContextKeys.add(key)
    for (const key of constantEpisodeFileBracketKeys(files, selectedFileIndexes[0], target)) neutralContextKeys.add(key)
    const variableGroup = variableEpisodeGroupKey(files, selectedFileIndexes[0], target, neutralContextKeys)
    if (variableGroup) neutralContextKeys.add(variableGroup)
  }
  const packageProof = provenPackageContexts(candidate, manifestName, files, selectedFileIndexes, target, opts)
  if (collectionReference && [candidate?.title, manifestName].filter(Boolean).some(line =>
    !packageProof.contexts.has(line) && !titleEvidence(line, target) && !titleEvidence(line, opts.collectionBaseTarget))) {
    uncertainties.push('unproven_collection_container_identity')
  }
  for (const key of packageProof.brackets) neutralContextKeys.add(key)
  const verificationOptions = { neutralContextKeys, packageContexts: packageProof.contexts,
    packageBracketKeys: packageProof.brackets,
    catalogWorkMatched: reference.proof?.status === 'matched' &&
      reference.proof.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    // Packaging text such as `ep. 1-2 of 2` must agree with the immutable file tree.
    manifestVideoFileCount: files.filter((file) => isVideoFilePath(file.path)).length }
  if (sourceBoundTargets.has(target) && selectedFileIndexes.length === 1 && !wholePackFallback && !usedFileIndexHint) {
    const selected = files[selectedFileIndexes[0]]
    const basename = selected?.path.split('/').at(-1)
    const proof = basename && verifyBenchmarkCandidate({ title: basename, infoHash: manifestInfoHash }, target,
      { neutralContextKeys })
    if (proof?.verdict === 'verified' && Number.isFinite(proof.statedEpisode)) {
      verificationOptions.sourcePackageContents = true
      verificationOptions.sourcePackageTerms = new Set(files.flatMap(file => file.path.split('/').slice(1, -1).map(foldAlnum)))
      for (const other of files) {
        if (!isVideoFilePath(other.path)) continue
        if (/\bOVA\b/i.test(other.path)) verificationOptions.sourcePackageTerms.add('ova')
      }
    }
  }
  const candidateVerification = verifyBenchmarkCandidate(candidate, target, verificationOptions)
  const manifestVerification = manifestName
    ? verifyBenchmarkCandidate({ title: manifestName, isPack: true, infoHash: manifestInfoHash || undefined }, target, verificationOptions)
    : null
  const manifestWorkContext = manifestName && !packageProof.contexts.has(manifestName)
    ? unrelatedWorkContextIdentity(manifestName, target, { neutralContextKeys })
    : null
  const videoFileCount = files.filter((file) => isVideoFilePath(file.path)).length
  // This is the same all-files veto `TorrentWorker.enforceTorrentSafety` applies before it
  // stages anything.  It intentionally examines the complete immutable tree, not merely the
  // selected video: a torrent with a correct episode plus `setup.exe` is not a delivery the
  // app will accept, even if its file-selection plan would leave the executable deselected.
  const dangerousFiles = [...new Set(findDangerousTorrentFiles(files.map((file) => file.path)))]
  const torrentSafety = {
    verdict: dangerousFiles.length ? 'rejected' : 'accepted',
    dangerousFiles
  }

  if (!expectedInfoHash) uncertainties.push('candidate_infohash_unavailable')
  if (!manifestInfoHash) conflicts.push('manifest_infohash_invalid')
  else if (expectedInfoHash && manifestInfoHash !== expectedInfoHash) conflicts.push('infohash_mismatch')
  if (!files.length) conflicts.push('manifest_has_no_files')
  if (!videoFileCount) conflicts.push('manifest_has_no_video_files')
  if (dangerousFiles.length) conflicts.push('torrent_safety_dangerous_files')
  if (!selectedFileIndexes.length) uncertainties.push('delivery_selected_no_files')
  if (wholePackFallback) uncertainties.push('delivery_whole_pack_fallback')
  if (manifestWorkContext) uncertainties.push('manifest_unproven_work_context_identity')
  if (usedFileIndexHint) {
    // A path-confirmed provider response can make delivery safer, but it remains an indexer
    // claim about episode mapping. It may suppress a numbering contradiction only; it can
    // never promote a file to verified without independent title/season proof.
    uncertainties.push('delivery_indexer_file_hint_episode_mapping_unverified')
  }

  // A later season inside a pack numbered continuously from its direct prequel: the local
  // number names a prequel episode, and the season's own episode sits after the prequel.
  // A whole-pack fallback already says no single file was chosen, so it is left alone.
  const continuousPack = !wholePackFallback && !targetIsExtra(originalTarget)
    ? prequelContinuousPackMapping(originalTarget, files.map(file => file.path),
      { headlines: [candidate?.title, manifestName] })
    : null

  /** @type {Array<{index: number, path: string, length: number, video: boolean, verification: ReturnType<typeof verifyManifestFilePath> | null}>} */
  const selectedFiles = []
  let exactFirstSeasonEpisodeSelected = false
  for (const index of selectedFileIndexes) {
    const file = files[index]
    if (!file) {
      conflicts.push('delivery_selected_invalid_file_index')
      continue
    }
    const video = isVideoFilePath(file.path)
    let verification = video
      ? verifyManifestFilePath(file.path, target, manifestInfoHash, verificationOptions)
      : null
    const episodeProof = reference.proof?.status === 'matched' &&
      reference.proof.episodeProof?.status === 'matched' &&
      selectedFileIndexes.length === 1 && !wholePackFallback && !usedFileIndexHint &&
      reference.proof.episodeProof.fileIndex === index &&
      reference.proof.episodeProof.filePath === file.path &&
      reference.proof.episodeProof.fileLength === file.length
    const pathReading = verification?.pathVerification
    const exactFirstSeasonEpisode = reference.proof?.status === 'matched' &&
      reference.proof.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION &&
      reference.proof.episodeProof?.status === 'matched' &&
      reference.proof.episodeProof.fileIndex === index &&
      reference.proof.episodeProof.filePath === file.path &&
      reference.proof.episodeProof.fileLength === file.length &&
      benchmarkSeasonHint(target) === 1 &&
      allowedSearchEpisodes(target).includes(1) &&
      (target.mappedEpisode == null || target.mappedEpisode === 1) &&
      (!Array.isArray(target.allowedEpisodes) || target.allowedEpisodes.includes(1)) &&
      !targetIsExtra(target) &&
      selectedFileIndexes.length === 1 && videoFileCount === 1 &&
      !wholePackFallback && !usedFileIndexHint &&
      manifestName === candidate?.title && manifestName === file.path &&
      candidateVerification?.statedEpisode === 1 &&
      manifestVerification?.statedEpisode === 1 &&
      verification?.pathVerification?.statedEpisode === 1 &&
      verification?.verdict === 'ambiguous' && !verification.conflicts.length &&
      verification.uncertainties.length > 0 &&
      verification.uncertainties.every(value => value === 'unproven_missing_release_season') &&
      candidateVerification?.verdict === 'ambiguous' &&
      candidateVerification.uncertainties?.length > 0 &&
      candidateVerification.uncertainties?.every(value => value === 'unproven_missing_release_season') &&
      manifestVerification?.verdict === 'ambiguous' &&
      manifestVerification.uncertainties?.length > 0 &&
      manifestVerification.uncertainties?.every(value => value === 'unproven_missing_release_season') &&
      !conflicts.length && !dangerousFiles.length &&
      uncertainties.every(value => value === 'manifest_unproven_work_context_identity')
    if (exactFirstSeasonEpisode) {
      // The exact catalog work and episode bind the sole raw video to season one.
      // This does not apply to a pack, an extra, or a path with other uncertainty.
      verification = { ...verification, verdict: 'verified', uncertainties: [],
        evidence: [...(verification.evidence || []), 'catalog_exact_hash_first_season_episode'] }
      exactFirstSeasonEpisodeSelected = true
    }
    if (episodeProof && verification?.verdict === 'ambiguous' &&
        verification.conflicts.length === 0 && verification.uncertainties.length === 0 &&
        pathReading?.verdict === 'ambiguous' &&
        pathReading.evidence?.includes('literal_alias') &&
        pathReading.evidence?.includes('missing_explicit_episode') &&
        pathReading.conflicts.length === 0 && pathReading.uncertainties.length === 0) {
      // An exact-hash, single-file catalog EID can supply only the missing
      // episode number. Every separate title, season, path and safety veto stays.
      verification = { ...verification, verdict: 'verified',
        pathVerification: { ...pathReading, verdict: 'verified',
          evidence: [...pathReading.evidence.filter(value => value !== 'missing_explicit_episode'),
            'catalog_exact_hash_episode'] } }
    }
    if (continuousPack && verification) {
      verification = continuousPackFileVerification(verification, file.path, continuousPack)
    }
    selectedFiles.push({ index, path: file.path, length: file.length, video, verification })
    if (!video) {
      conflicts.push('delivery_selected_non_video_file')
      continue
    }
    if (!(Number.isFinite(file.length) && file.length > 0)) {
      conflicts.push('delivery_selected_video_has_invalid_length')
    }
    if (verification?.verdict === 'contradicted') {
      // A whole-pack fallback deliberately includes episodes other than the requested one.
      // That still cannot certify the delivery, but a different episode alone is not proof
      // that the torrent is from another season or series. Keep the stronger contradictions.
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
  if (selectedExtraRelatedSeriesUnproven(originalTarget, candidate, files, selectedVideo)) {
    uncertainties.push('selected_file_related_series_identity_unproven')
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
    // A path-confirmed hint is normally only an indexer claim. Here the selected file's own
    // literal identity independently verifies the target, so retaining that generic warning
    // would make the exact same immutable evidence permanently non-certifying.
    const hintWarning = 'delivery_indexer_file_hint_episode_mapping_unverified'
    const hintIndex = uncertainties.indexOf(hintWarning)
    if (hintIndex >= 0) uncertainties.splice(hintIndex, 1)
  }
  const wantedSeason = benchmarkSeasonHint(target)
  const explicitExtraIdentityProven = targetIsExtra(target) && selectedVideo.length > 0 &&
    selectedVideo.every((file) => hasExpectedExtraMarker(file.path, target) ||
      file.path.split('/').some(segment => sourceBoundNamedExtra(segment, target)))
  if (targetIsExtra(target) && selectedVideo.length > 0 && !explicitExtraIdentityProven) {
    // A parent `S01E01` and an extra's local `01` are indistinguishable without an
    // OVA/ONA/Special identity in the actual selected path. A tracker headline or frozen
    // parent-season association is not a substitute for that file-level fact.
    uncertainties.push('selected_file_extra_identity_unproven')
  }
  const standaloneExtra = targetIsExtra(target) && standaloneExtraProof(target)
  if (standaloneExtra && standaloneExtraManifestOverrun(files, target, standaloneExtra.episodes)) {
    // The standalone proof cleared the parent-season question for the headline; the
    // package's own episode-numbered extras must still fit the extra's episode count.
    uncertainties.push('manifest_standalone_extra_episode_overrun')
  }
  const requiresExplicitParentSeason = needsExplicitParentSeasonProof(candidateVerification, manifestVerification)
  const explicitParentSeasonProven = requiresExplicitParentSeason && selectedVideo.length > 0 &&
    selectedVideo.every((file) => fileExplicitlyStatesSeason(file.verification, wantedSeason))
  if (requiresExplicitParentSeason && !explicitParentSeasonProven) {
    uncertainties.push('selected_file_parent_season_unproven_in_multi_season_pack')
  }
  const explicitSelectedSeason = !wholePackFallback && selectedVideo.length > 0 &&
    selectedVideo.every((file) => file.verification?.verdict === 'verified' &&
      (fileExplicitlyStatesSeason(file.verification, wantedSeason) ||
        (wantedSeason === 1 && file.verification.basenameVerification?.evidence?.includes('literal_alias'))))
  const standaloneBaseOnaProven = standaloneBaseOnaWithRelatedSpecial(originalTarget, target, reference,
    candidateVerification, manifestVerification, files, selectedVideo, { wholePackFallback, usedFileIndexHint })
  if (String(originalTarget?.format).toUpperCase() === 'ONA' && !targetIsExtra(originalTarget) &&
      /\+\s*(?:specials?|ovas?|oads?)\b/i.test(candidateVerification?.title || '') &&
      files.filter(file => isVideoFilePath(file.path)).length > Number(originalTarget?.episodes) &&
      !standaloneBaseOnaProven) {
    // In a mixed ONA + specials torrent, a base episode remains identifiable
    // only when the appended videos are assigned to that related special.
    uncertainties.push('selected_file_unproven_mixed_ona_special_boundary')
  }
  // A native catalog binding and one independently verified filename naming the
  // target's own Part 2/3 identify that installment even when the package listing
  // omits its separate scene season number. A shared franchise head, provider
  // hint, wrong path, or bare local episode cannot supply this evidence.
  const ownPart = targetPart(target)
  const explicitSelectedPart = !wholePackFallback && !usedFileIndexHint && sourceBoundTargets.has(target) &&
    Number.isInteger(ownPart) && ownPart > 1 && selectedVideo.length === 1 &&
    selectedVideo.every(file => file.verification?.verdict === 'verified' &&
      file.verification.basenameVerification?.verdict === 'verified' &&
      (partSplitNumber(file.verification.basenameVerification.matchedAlias) === ownPart ||
        partSplitNumber(file.verification.basenameVerification.title) === ownPart) &&
      sourceBoundOwnInstallment(file.verification.basenameVerification.matchedAlias, target))
  // The report used to look only at contradictions here. That let a clean-looking basename
  // override an unproven OVA/sibling/remake marker in the selected file's parent directory,
  // or in the actual torrent headline. A benchmark must not turn that conflict in evidence
  // into a certified match. Keep every material warning, except the parent-season warning
  // that the explicit selected-file proof above has genuinely resolved.
  const inheritedUncertainties = [
    ...materialUncertainties(candidateVerification, {
      clearMissingSeason: explicitSelectedSeason || explicitSelectedPart || exactFirstSeasonEpisodeSelected,
      clearParentSeason: explicitParentSeasonProven,
      clearExtraIdentity: explicitExtraIdentityProven,
      clearStandaloneBaseOnaParentSeason: standaloneBaseOnaProven
    })
      .map((uncertainty) => `candidate_${uncertainty}`),
    ...materialUncertainties(manifestVerification, {
      clearMissingSeason: explicitSelectedSeason || explicitSelectedPart || exactFirstSeasonEpisodeSelected,
      clearParentSeason: explicitParentSeasonProven,
      clearExtraIdentity: explicitExtraIdentityProven
    })
      .map((uncertainty) => `manifest_${uncertainty}`),
    ...selectedVideo.flatMap((file) =>
      materialUncertainties(file.verification, {
        clearParentSeason: explicitParentSeasonProven,
        clearExtraIdentity: explicitExtraIdentityProven
      })
        .map((uncertainty) => `selected_file_${uncertainty}`)
    )
  ]
  if (exactFirstSeasonEpisodeSelected) {
    const contextIndex = uncertainties.indexOf('manifest_unproven_work_context_identity')
    if (contextIndex >= 0) uncertainties.splice(contextIndex, 1)
  }
  uncertainties.push(...inheritedUncertainties)
  let catalogConflict = null
  if (prequelAssignment) {
    if (prequelAssignmentInstallmentProven(originalTarget, selectedFileIndexes, selectedVideo,
      { wholePackFallback, usedFileIndexHint })) {
      // The catalog binding neither corroborates nor contradicts: it is unavailable as
      // evidence, and every other gate decides on the independently proven file alone.
      catalogConflict = { status: 'unavailable', reason: 'validated_prequel_catalog_assignment',
        anidbAid: reference.proof.anidbAid, baseAnilistId: prequelAssignment.baseAnilistId,
        baseAnidbAid: prequelAssignment.baseAnidbAid }
    } else conflicts.push('catalog_reference_wrong_work')
  }
  if (selectedVideo.length && selectedVideo.some((file) => file.verification?.verdict !== 'verified')) {
    uncertainties.push('selected_file_identity_or_episode_unproven')
  }

  let verdict = 'ambiguous'
  if (conflicts.length) verdict = 'contradicted'
  else if (!expectedInfoHash || !manifestInfoHash || !selectedVideo.length || uncertainties.length) verdict = 'ambiguous'
  else if (selectedVideo.every((file) => file.verification?.verdict === 'verified')) verdict = 'verified'

  return {
    version: BENCHMARK_FILE_VERIFIER_VERSION,
    verdict,
    expectedInfoHash,
    ...(reference.proof ? { catalogReference: reference.proof } : {}),
    ...(collectionReference ? { collectionReference } : {}),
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
    conflicts: [...new Set(conflicts)],
    uncertainties: [...new Set(uncertainties)]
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
  // A format label alone cannot establish parent/extra ownership. A native
  // exact-hash assignment plus a verified selected file can; an unnumbered OVA
  // or ONA additionally needs to be the torrent's sole video and a standalone
  // one-episode target. A numbered file remains the ordinary path.
  const file = manifest?.files?.[index]
  const basename = String(file?.path || file?.name || '').replace(/\\/g, '/').split('/').at(-1)
  const selectedFileProof = verification.selectedFiles.find(entry => entry.index === index)?.verification
  // A number inside a literal work title (Black Magic M-66) is not episode 66.
  // Use the target-aware file oracle's episode reading after it has verified the
  // immutable path, rather than reparsing an isolated basename without context.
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
    ['OVA', 'ONA'].includes(String(target?.format || '').toUpperCase()) &&
    Number(target?.episodes) === 1 && Number(target?.nextEpisode) === 1 &&
    isStandaloneTarget(target) && explicitEpisodes.length === 0 &&
    videoIndexes.length === 1 && videoIndexes[0] === index
  const episodeProof = verification.catalogReference?.episodeProof
  const ownedCatalogEpisodeExtra = verification.verdict === 'verified' &&
    ['OVA', 'ONA', 'SPECIAL'].includes(String(target?.format || '').toUpperCase()) &&
    episodeProof?.status === 'matched' && episodeProof.fileIndex === index &&
    episodeProof.filePath === (file?.path || file?.name) &&
    episodeProof.fileLength === file?.length &&
    videoIndexes.length === 1 && videoIndexes[0] === index
  if (targetIsExtra(target) && !ownedNumberedExtra && !ownedUnnumberedStandaloneExtra && !ownedCatalogEpisodeExtra) {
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
