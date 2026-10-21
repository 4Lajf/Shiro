/**
 * Resolve a parsed Nyaa release against a GrabTarget (title + episode + relations).
 */
import { releaseMatchesTargetTitles, unaccountedDerivativeMarker, releaseSeasonFromTitle, releaseSeasonSpan, releaseEpisodeSpan, partSplitNumber, releaseStatedPartAnyForm, numberBelongsToTitle, punctuationSeasonMismatch, explicitSeasonFromTitle, seasonTokenFromReleaseTitle, releaseHeadlineNamesTarget, romanSeasonIsTitleIdentity, arabicSeasonIsTitleIdentity, compoundBrandDigitIsTitleIdentity, movieInstallmentFromRelease, isFranchiseCompleteMoviePack, stripFranchisePackMarkers, stripFilmInstallmentMarkers, franchiseHeadTitles, anthologyListsTargetTitle, releaseAliasNamesTarget, releaseAliasNamesSibling, releaseNamesPartSibling, releaseAliasSegments, releaseNamesInstallmentFilm, releaseCarriesNativeTitle, releaseCarriesNativeInstallmentTitle, seasonWordsOnlyInOwnName, releaseNamesCourNativePart, extraInstallmentNumber, extraSeriesEpisode, namedInstallments, foldAlnum, latinMatchForm, stripSeasonWords, stripReleaseNoise, decodeHtmlEntities, unownedNamedArc } from './titleNormalize.js'
import { explicitEpisodeFromTitle, isDedicatedJunkExtraTitle } from '../../anime/episodeFromName.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'
import { maskLiteralTargetTitles } from '../../anime/titleOwnedTokens.js'
import { extrasParentTitles, extrasKindFromTitles, releaseMatchesExtrasKind, releaseMatchesExtrasParent, targetCanUseExtrasParent } from './baselineOrSearch.js'
import { mapEpisode, findSourceMappingTo } from './relations.js'
import { allowedSearchEpisodes, countsOn, installmentAbsoluteRange, isMultiEpisode, prologueFirstKey, serialFormat } from './episodeMapping.js'
import { parseEpisodeField, episodeFieldCoversTarget, seadexAllowsMissingEpisode } from './episodeField.js'
import { catalogOwnSeason, filmTypography, ownDeclaredSeason, ownSpelling, prequelSeasonNames, releaseTypeset, verifyBenchmarkCandidate } from './benchmarkVerifier.js'
import { countedKeyNumber, discSourced, explicitTitleYears, ownTitleList, nameSeasonOneCountsOn, releaseTitlePrefix, sharedNameIndex, sharedOpening, titleOpenings, titleOpeningCuts, ownTitleSeasonOne, ownerNumberingRunsOn, ownerOffAirAt, premieredAfter, prequelNumberingContinues, publishedWhileAiring, weeklyAiringDoubt, yearNamesOwnLine } from './aliasOwnership.js'

/**
 * Season the release states in a way an alias cannot withdraw, or null.
 *
 * Read by `aliasOwnsSeason`, which exists for the container shape: `Catch! Teenieping
 * Season 4 (Star Catch! Teenieping)` numbers the *umbrella*, and the parenthetical is
 * the only thing naming the entry, so the container's season tag has to yield. This
 * function is the exception to that — the season the release states about *itself*.
 *
 * Two shapes carry it, and the second is why this term never fired.
 *
 * 1. Inside the segment that names the target: `(Kimi to Boku … Season 02)`. Compared on
 *    the season-stripped fold as well as the raw one, because a segment still carrying
 *    its season words never folds equal to the bare title — the old exact-fold test
 *    excluded precisely the segments it was looking for.
 * 2. In a segment of its *own*: `Nanatsu no Taizai (The Seven Deadly Sins) (Season 3)`,
 *    `… | Season 02`, `… - Season 4 (S04)`. `releaseAliasSegments` splits parentheticals
 *    apart, so the season was never in the same segment the alias matched and this
 *    returned null for every release written that way. That is the entire
 *    `soft_pack_fallback` population — 27 rows, every one of them TV, reaching rank 38:
 *    `[fig] Konosuba S03` for season-1 KonoSuba, `hchcsen`'s JoJo Golden Wind box for
 *    `JoJo no Kimyou na Bouken (TV)`, `[DB] [Oshi no Ko] 3rd Season`, Oregairu `Kan`.
 *
 * A segment that is *nothing but* a season names no work, so it cannot be some other
 * work's container tag — it qualifies this release, and the alias has nothing to
 * overrule. A season glued to the headline's own name phrase is the container case and
 * stays waived, which is what keeps Tiniping working.
 *
 * The standalone reading is taken only above season 1, and that bound is the claim being
 * made rather than a fitted threshold. `Season N` for N>1 asserts that N-1 seasons of the
 * named work already exist, which a first-season target contradicts. `Season 1` asserts
 * nothing — every work's first season is its first — so it cannot contradict a target
 * whose season number belongs to a different counting. The mined corpus holds the case:
 * `[Anime Time] Bleach: Thousand-Year Blood War (Season 1) (2022) [BD]` is the entry, and
 * ani.zip numbers that entry season **17** of Bleach. Reading its `(Season 1)` as a
 * competing claim refused the release for the work it is actually of. Every row this
 * function was written to catch states 2, 3, 4 or 5, so the bound costs the fix nothing.
 */
function matchingAliasDeclaresSeason (releaseTitle, targetTitles) {
  const wanted = new Set()
  for (const t of targetTitles || []) {
    const fa = foldAlnum(t)
    if (fa.length >= 6) wanted.add(fa)
  }
  if (!wanted.size) return null
  let namesTargetSomewhere = false
  let standalone = null
  for (const seg of releaseAliasSegments(releaseTitle)) {
    const stripped = stripSeasonWords(seg)
    const declared = explicitSeasonFromTitle(seg)
    const fromWords = stripped.season
    const season = Number.isFinite(declared) && declared > 0
      ? declared
      : (Number.isFinite(fromWords) && fromWords > 0 ? fromWords : null)
    const fa = foldAlnum(seg)
    const faStripped = foldAlnum(stripped.body)
    if (
      (fa.length >= 6 && wanted.has(fa)) ||
      (faStripped.length >= 6 && wanted.has(faStripped))
    ) {
      namesTargetSomewhere = true
      if (season != null) return season
      continue
    }
    if (season != null && season > 1 && !faStripped && standalone == null) standalone = season
  }
  return namesTargetSomewhere ? standalone : null
}

/**
 * The release names a production year that contradicts the target's own air year —
 * `Doraemon (2005)` cannot be the 1973 series just because both are called
 * "Doraemon"; `Ghost in the Shell 1995` cannot be the 2002 TV series. Anitomy already
 * extracts this as `anime_year` whenever a release carries a bare or parenthesised
 * year beside the title, so this needs no new data and no tag-guessing at all — the
 * release is making a direct, explicit claim about itself, and it's simply wrong.
 *
 * It does not need the target to be known-finished because the release makes a direct claim
 * about its production year. Tolerance stays wide (default 2) since a
 * remaster sometimes prints the year of the restoration rather than the original
 * broadcast, and airing dates can straddle a year boundary.
 *
 * @param {string|number|null|undefined} parsedYear anitomy's `raw.anime_year`
 * @param {import('./types.js').GrabTarget} target
 * @param {{ toleranceYears?: number }} [opts]
 */
export function releaseYearContradictsTarget (parsedYear, target, opts = {}) {
  const py = Number(parsedYear)
  const ty = Number(target?.year)
  if (!Number.isFinite(py) || py <= 0 || !Number.isFinite(ty) || ty <= 0) return false
  const tolerance = Number.isFinite(opts.toleranceYears) ? opts.toleranceYears : 2
  if (Math.abs(py - ty) <= tolerance) return false
  // Brand / title-owned years are not production-year claims. Anitomy lifts `1951` from
  // `Luger Code 1951` and `2010` from `MAICO 2010` as `anime_year`, which would otherwise
  // refuse the entry's own releases against its real air year (2016 / 1998). Same shape as
  // Yamato 2199 — the digit names the work. `Doraemon (2005)` against a 1973 target still
  // contradicts because no target title owns 2005.
  if (yearOwnedByTargetTitles(py, target?.titles || opts.titles || [])) return false
  return true
}

/**
 * @param {number} year
 * @param {string[]} titles
 */
function yearOwnedByTargetTitles (year, titles) {
  const y = String(Math.trunc(year))
  if (!/^\d{4}$/.test(y)) return false
  const re = new RegExp(`(?:^|[^0-9])${y}(?:[^0-9]|$)`)
  return (titles || []).some((t) => re.test(String(t || '')))
}

/**
 * True when the release's episode numbers match the independently derived franchise-
 * absolute episode for this target.
 *
 * AniList files long-running donghua as one entry per cour, each with its own start year,
 * while groups name the franchise once and number episodes from the first cour. The target
 * builder resolves that relation graph to `absoluteEpisode`; a merely large release number
 * is not evidence by itself because an unrelated season/remake can also exceed this entry's
 * episode count.
 *
 * @param {{ single: number | null, lo: number | null, hi: number | null }} epField
 * @param {import('./types.js').GrabTarget} target
 */
export function releaseContinuesFranchiseNumbering (epField, target) {
  if (!epField) return false
  const abs = Number(target?.absoluteEpisode)
  const single = epField.single
  const lo = epField.lo
  const hi = epField.hi
  if (Number.isFinite(abs) && abs > 1) {
    if (Number.isFinite(single) && single === abs) return true
    if (Number.isFinite(lo) && Number.isFinite(hi) && abs >= lo && abs <= hi) return true
  }
  return false
}

/**
 * Whether a batch / complete pack could satisfy this target at all.
 *
 * Always, unless the caller explicitly opts out. A pack is a legitimate way to get the
 * episode — it is just a worse one, because it downloads a whole season to watch one
 * episode. That is a *ranking* judgement, not an eligibility one, and it lives in the
 * sort engine (`episodeSpanRank`), which puts every single episode above every pack.
 *
 * Gating eligibility on list status instead used to mean a currently-watching show with
 * no single on the index came back empty-handed while a perfectly good batch sat there.
 * @param {import('./types.js').GrabTarget} target
 */
export function packsAreAcceptable (target) {
  return target.allowPackFallback !== false
}

/**
 * A title-matched release carrying no episode information at all. For an older show
 * the only upload is often a whole-series rip named just `Myself; Yourself [10bit DVD
 * 480p]` — no `01-12`, no "Batch", nothing to pattern-match. Requiring an explicit
 * range marker rejected those outright.
 *
 * Deliberately narrow: the title already matched the target to reach this point, and
 * anything naming a single episode, a movie or an extra is excluded.
 * @param {string} title
 * @param {string[]} [targetTitles] the show's own names, so a word cannot veto itself
 */
function looksLikeWholeSeriesRelease (title, targetTitles = []) {
  const t = String(title || '')
  if (!t) return false
  // Names one specific episode (`S01E05`, ` - 05 `) → a single, not a series rip.
  if (explicitEpisodeFromTitle(t)) return false
  // Season-zero packs are specials / theatrical pairs (GitS SAC `- S00`), never a TV series rip.
  // `\bS\d+\b` is stripped below for span digits, which would otherwise make S00 look unlabeled.
  if (/\bS00\b|\bSeason\s*0(?:\D|$)/i.test(t)) return false
  // Theatrical specials named with a spelled episode (`Episode One`) have no digit for
  // `explicitEpisodeFromTitle`, so without this veto they look like unlabeled series rips
  // and soft-satisfy Conan ep 1000 (live YakuboEncodes miss).
  if (/\bEpisode\s+(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|Zero|Eleven|Twelve)\b/i.test(t)) {
    return false
  }
  // About-the-show meta (NHK docs, making-ofs) also match franchise titles with no episode
  // digit — soft-pack then claims the requested TV ep is covered (live Conan NHK miss).
  if (/\bdocumentar(?:y|ies)\b|\bmaking[\s-]?of\b|\bbehind[\s-]?the[\s-]?scenes\b/i.test(t)) {
    return false
  }
  // "+ OVA" / "& Specials" means series *plus* extras — still the series.
  const seriesPlusExtras = /[+&]\s*(?:OVA|ONA|Specials?|Movies?|SPs?)\b/i.test(t)
  const seasonPair = /\bS\d{1,2}\s*\+\s*S\d{1,2}\b/i.test(t)
  // Named multi-work joins (`Film A + Film B`) are not whole-series rips. Checked on the
  // raw title because long titles often live inside `[…]` brackets that are stripped below
  // (JimmyThicc LoGH: `[My Conquest … + Overture …]`).
  if (!seriesPlusExtras && !seasonPair && looksLikeNamedMultiWorkJoin(t)) return false
  // The extras words say "this release is an extra of some *other* show". They cannot
  // say that about a show whose own name carries the word: the whole AniList entry for
  // `Puzzle & Dragons CM` is two commercials, and vetoing on "CM" rejected the one
  // release that exists for it — the unnumbered compilation of both — as if it were a
  // CM bundled with a series. Only the words the target does not claim still veto.
  const ownWords = new Set(
    (targetTitles || [])
      .flatMap((name) => String(name || '').toLowerCase().match(/[a-z]+/g) || [])
  )
  const extras = ['movie', 'gekijou', 'film', 'ova', 'ona', 'special', 'sp', 'pv', 'cm', 'ncop', 'nced', 'menu', 'preview']
    .filter((w) => !ownWords.has(w))
  const extraMarker = extras.length ? new RegExp(`\\b(?:${extras.join('|')})s?\\b`, 'i') : null
  if (!seriesPlusExtras && extraMarker && extraMarker.test(t)) {
    return false
  }
  const withoutTags = t.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ')
  // Season / part / cour numbers name the *span* the release covers, not an episode
  // inside it. Left in, the 2 of "Season 2 Part 2" reads as episode 2 and every cour
  // box set gets rejected as if it were a numbered single.
  const withoutSpan = withoutTags
    .replace(/\b(?:season|part|cour|vol\.?|volume)\s*\d{1,2}\b/gi, ' ')
    // `No.` and `Sec.` sit where an episode number would and never mean one — they name
    // an identity (`Attack No.1`, `NO.6`) or a disc section (`Polyphonica Sec. 1`).
    // Groups space the dot out, so `Attack No. 1` leaves a standalone ` 1 ` for the scan
    // below and the only unlabeled rip of a 104-episode series is refused as a numbered
    // single. Anitomy already knows this shape — `correctTitleNumberFalseEpisode` gives
    // the digit back to the title — and this is the same fact asked of the raw line,
    // which is what this heuristic reads.
    //
    // Restricted to abbreviations that are never episode words. `Ep.` / `E.` are exactly
    // the opposite claim and must keep reading as episodes.
    .replace(/\b(?:no|sec)\.\s*\d{1,3}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+(?:season|cour|part)\b/gi, ' ')
    .replace(/\bS\d{1,2}(?!\s*E\d)\b/gi, ' ')
    // A channel layout is not an episode. `DTS-HD MA 5.1` / `AAC 2.0` sit outside the
    // brackets on scene names, and the scan below reads the `5` of `5.1` as episode 5 —
    // which rejected the only 1080p remux of Mazinkaiser as if it were a numbered single.
    .replace(/\b\d\.\d\b/g, ' ')
  // Title-identity trailing digits ("Wild 7", "Macross 7") are part of the name. Left
  // in, the scan below treats them as episode 7 and blocks soft-pack of unlabeled DVD
  // rips that are the only public copies of those shows.
  let withoutTitleDigits = withoutSpan
  for (const name of targetTitles || []) {
    const m = String(name || '').match(/^(.*[A-Za-z])\s+(\d{1,2})$/)
    if (!m) continue
    const head = m[1].trim()
    // Full literal ownership is independent of the number of words in the name.
    // `Muteki Koujin Daitarn 3` is the same title-number grammar as `Daitarn 3`.
    // Explicit episode forms were refused above and unowned numbers remain below.
    if (/[:：]/.test(String(name))) continue
    const esc = head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    withoutTitleDigits = withoutTitleDigits.replace(
      new RegExp(`\\b${esc}\\s+${m[2]}\\b`, 'ig'),
      head
    )
  }
  // A digit inside a target title (`Devil Survivor 2: The Animation`) spelled whole on the line is the name's too.
  for (const name of targetTitles || []) {
    const words = String(name || '').match(/[\p{L}\p{N}]+/gu) || []
    const at = words.findIndex((word, index) => /^\d{1,2}$/.test(word) && index > 0 && index < words.length - 1 &&
      /\p{L}/u.test(words[index - 1]) && /\p{L}/u.test(words[index + 1]))
    if (at < 0) continue
    // The words are letters and digits only: nothing to escape.
    withoutTitleDigits = withoutTitleDigits.replace(new RegExp(`(?<![\\p{L}\\p{N}])${words.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'igu'),
      ` ${words.filter((_, index) => index !== at).join(' ')} `)
  }
  // Leading title-identity digits ("6 Angels") are the same trap in reverse: the scan
  // below reads the brand `6` as episode 6 and refuses the only whole-ONA rip on the
  // index. Strip the digit only when it is glued to the rest of a target title.
  for (const name of targetTitles || []) {
    const lead = String(name || '').match(/^(\d{1,3})\s+(.+)$/)
    if (!lead) continue
    const rest = lead[2].trim()
    if (!/[A-Za-z]/.test(rest)) continue
    const escRest = rest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
    withoutTitleDigits = withoutTitleDigits.replace(
      new RegExp(`(?:^|[\\s\\-_])${lead[1]}\\s+${escRest}\\b`, 'ig'),
      ` ${rest} `
    )
  }
  // Hyphen-glued title identity (`OME-1`, `EX-2`) is the same digit, not episode 1.
  // `SF Lolita Fantasy Ome-1` is the 2-ep OVA's name; leaving ` -1 ` in the scan
  // refuses the only unlabeled rip as a numbered single.
  for (const name of targetTitles || []) {
    const glued = String(name || '').match(/\b([A-Za-z]{2,})[-–](\d{1,2})\b/g)
    if (!glued) continue
    for (const tok of glued) {
      const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-–]/g, '[-–]')
      withoutTitleDigits = withoutTitleDigits.replace(new RegExp(`\\b${esc}\\b`, 'ig'), ' ')
    }
  }
  // "season 1 & 2": the first `season N` is stripped above, but the bare `& 2` remains
  // and looks like episode 2. A declared multi-season span with no explicit episode is
  // still a whole-series (multi-cour) rip — Kaiju Yi Zuo Shan shipped only this way.
  if (releaseSeasonSpan(t) && !explicitEpisodeFromTitle(t)) return true
  // Whatever standalone digit run survives that is an episode number.
  if (/(?:^|[\s\-_])\d{1,3}(?:v\d)?(?:$|[\s\-_.])/.test(withoutTitleDigits)) return false
  return true
}

/**
 * Two long title fragments joined by `+` / `&` (often inside brackets) name distinct works,
 * not an unlabeled series rip. Short codec joins (`BD + FLAC`) stay allowed.
 * @param {string} title
 */
function looksLikeNamedMultiWorkJoin (title) {
  const s = String(title || '')
  // Prefer bracket bodies — scene packs put film titles there.
  const bodies = [...s.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1])
  const candidates = bodies.length ? bodies : [s]
  for (const body of candidates) {
    if (/[+&]\s*(?:OVA|ONA|Specials?|Movies?|SPs?)\b/i.test(body)) continue
    if (/\bS\d{1,2}\s*\+\s*S\d{1,2}\b/i.test(body)) continue
    const parts = body.split(/\s*[+&]\s*/).map((p) => p.trim()).filter(Boolean)
    if (parts.length < 2) continue
    const letterCount = (p) => (p.match(/[A-Za-z]/g) || []).length
    // Both sides must look like titles (≥10 letters), not `1080p` / `FLAC` / `Dual Audio`.
    if (parts.some((p) => letterCount(p) < 10)) continue
    if (parts.every((p) => /^(?:dual\s*audio|flac|aac|opus|dts|truehd|atmos|hevc|x26[45]|bluray|web-?dl|remux|10bit)\b/i.test(p))) {
      continue
    }
    return true
  }
  return false
}

/**
 * Batch / complete packs for catalog shows when singles are missing from the index.
 * @param {import('./types.js').GrabTarget} target
 * @param {string} title
 */
export function allowsSoftPackFallback (target, title) {
  if (!packsAreAcceptable(target)) return false
  if (looksLikeWholeSeriesRelease(title, target?.titles || [])) return true
  // "season 1 & 2" / "S01-S04" declare coverage of several seasons — that is a pack,
  // even when no `01-12` / Batch token survives after season digits are stripped.
  if (releaseSeasonSpan(title)) return true
  // Drop span markers before looking for an episode range: "Season 2 - 05" otherwise
  // reads as the range 2–05 and a plain single episode passes as a batch. Stripping
  // them also subsumes the old explicit Part/Cour alternatives — "Part 2 … 01-12"
  // still matches on the range that survives.
  const spanless = String(title || '').replace(/\b(?:season|part|cour)\s*\d{1,2}\b/gi, ' ')
  // "Movies 1-2" / "Movie 1-2" is an installment index, not an episode batch. The
  // range pattern below would otherwise soft-accept a 2-movie pack for episode 40
  // (Legend of the Galactic Heroes). Whole-series "+ Movies" still passes above via
  // looksLikeWholeSeriesRelease.
  // Strip parentheticals first: `Eisei Gekijou` (satellite theater) in a encode note
  // is not a movie-installment pack marker.
  const spanlessBare = spanless.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ')
  if (/\b(?:movies?|films?|gekijou)\b/i.test(spanlessBare)) return false
  return /\b(?:\d{1,3}\s*[~\-–]\s*\d{1,3}|batch|complete(?:\s+series)?|int[eé]grale|full\s*series|season\s+pack|BD\s*Box|DVD\s*Box|vol\.?\s*\d+\s*[~\-–]\s*\d+|S\d{1,2}\s*\+\s*S\d{1,2}(?:\s*\+\s*Movies?)?)\b/i.test(
    spanless
  )
}

/**
 * Episode range left on a pack title after Part/Season words are ignored.
 * Used when anitomy left the field empty but the release still wrote "13-25".
 * @param {string} title
 * @returns {{ lo: number, hi: number } | null}
 */
function softPackEpisodeRange (title) {
  const spanless = String(title || '').replace(/\b(?:season|part|cour)\s*\d{1,2}\b/gi, ' ')
  const m = spanless.match(/\b(\d{1,3})\s*[~\-–]\s*(\d{1,3})\b/)
  if (!m) return null
  const lo = Number(m[1])
  const hi = Number(m[2])
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) return null
  return { lo, hi }
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @returns {number | null}
 */
function targetPartHint (target) {
  const blob = [
    target.title,
    target.english,
    target.displayTitle,
    ...(target.titles || []),
    ...(target.searchQueries || [])
  ]
    .filter(Boolean)
    .join(' ')
  return partSplitNumber(blob)
}

const BRACKETED_DERIVATIVE_WORK_RE = /\b(?:remakes?|reboots?|reimagining|reimagined)\b/i
const BRACKETED_PART_MARKER_RE = /\b(?:part|cour)\s*(?:\d{1,2}|x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/i

function normalizedWordPhrase (value) {
  return String(value || '')
    .toLocaleLowerCase('en-US')
    .match(/[\p{L}\p{N}]+/gu)?.join(' ') || ''
}

function targetOwnsBracketPhrase (value, targetTitles) {
  const phrase = normalizedWordPhrase(value)
  if (!phrase) return false
  return (targetTitles || []).some((title) => {
    const normalized = normalizedWordPhrase(title)
    return normalized === phrase || ` ${normalized} `.includes(` ${phrase} `)
  })
}

/**
 * A conventional leading square bracket is normally a release group. It stops being neutral
 * when it makes an explicit different-work claim (`[Remake]`) or is exactly the qualifier
 * separating the target from a direct relation (`Dragon Ball Z` + `[Kai]`). This stays local
 * to the resolver so ordinary group parsing in `stripReleaseNoise` remains unchanged.
 */
function bracketedWorkConflict (releaseTitle, target) {
  const line = String(releaseTitle || '')
  const targetTitles = [
    ...(target?.titles || []),
    ...(target?.rawSearchTitles || [])
  ].filter(Boolean)
  if (!line || !targetTitles.length) return null
  const targetKeys = [...new Set(targetTitles.flatMap((title) => [
    foldAlnum(title),
    foldAlnum(stripSeasonWords(title).body)
  ]).filter(Boolean))]

  for (const match of line.matchAll(/\[([^\]]+)\]/g)) {
    const inner = String(match[1] || '').trim()
    if (!inner || targetOwnsBracketPhrase(inner, targetTitles)) continue
    if (BRACKETED_DERIVATIVE_WORK_RE.test(inner)) return 'derivative_work'

    const key = foldAlnum(inner)
    if (key.length < 3) continue
    for (const relation of Array.isArray(target?.relatedTitles) ? target.relatedTitles : []) {
      for (const relatedTitle of relation?.titles || []) {
        const relatedKeys = [
          foldAlnum(relatedTitle),
          foldAlnum(stripSeasonWords(relatedTitle).body)
        ].filter(Boolean)
        if (relatedKeys.some((relatedKey) =>
          relatedKey === key || targetKeys.some((targetKey) =>
            relatedKey === `${targetKey}${key}` || relatedKey === `${key}${targetKey}`
          )
        )) return 'wrong_sibling'
      }
    }
  }
  return null
}

/**
 * Put bracketed Part/Cour markers back beside the release identity and remove only episode
 * syntax. `releaseNamesPartSibling` can then adjudicate `[Group] Show S01E01 [Part 2]`
 * without teaching the global bracket stripper that ordinary group tags are titles.
 */
function partSiblingComparisonLine (releaseTitle) {
  const bracketedParts = []
  const outside = String(releaseTitle || '').replace(/\[([^\]]*)\]/g, (_full, inner) => {
    if (BRACKETED_PART_MARKER_RE.test(String(inner || ''))) bracketedParts.push(String(inner).trim())
    return ' '
  })
  return `${outside} ${bracketedParts.join(' ')}`
    .replace(/\bS\d{1,2}E\d{1,3}\b/gi, ' ')
    .replace(/\b(?:EP?|Episode)\.?\s*0*\d{1,3}\b/gi, ' ')
    .replace(/\b\d{1,2}x\d{1,3}\b/gi, ' ')
    .replace(/\s[-–—]\s*0*\d{1,3}(?:v\d+)?\b/gi, ' ')
    .replace(/\.(?:mkv|mp4|m4v|avi|mov|webm|m2ts|mts|ts|wmv|ogv)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Per-target resolution memo.
 *
 * A single search resolves the same pool three times — the acceptability gate, the pick,
 * and the modal's own ranking pass — with the same target and the same rows. Benchmarked,
 * those three passes are 71% of all CPU the search spends. The work is deterministic, so
 * the repeats are pure waste.
 *
 * Keyed by the *target object identity* rather than a constructed string: a target is
 * built once per search and never mutated, so identity is exactly the right scope, and a
 * WeakMap lets the whole table go when the search ends. Constructing a key from target
 * fields would risk two different targets colliding on the same key, which is the one
 * failure mode that would silently mis-resolve releases.
 * @type {WeakMap<object, Map<string, any>>}
 */
const RESOLVE_CACHE = new WeakMap()
/** Set to compare cached vs uncached decisions — see the match-form cache for the same idea. */
const RESOLVE_CACHE_OFF = typeof process !== 'undefined' && !!process.env?.SHIRU_NO_RESOLVE_CACHE

/**
 * True when the target is a single-entry work in a format AniList never seasons, and states
 * neither a season nor an episode of its own.
 *
 * For these, the `want`/`seasonEp` defaults of 1 below are placeholders, not facts. The
 * release, meanwhile, inherits both numbers from the franchise it was ripped alongside:
 * `Star Blazers Space Battleship Yamato S13E00 … Chronicle 2202` states season 13 episode 0
 * for what AniList files as a standalone film. Comparing a defaulted 1 against a stated 13
 * throws away the only release of the only thing the entry describes — and the title match
 * that got the row this far is already the whole of its identity.
 *
 * Excluded the moment either number is a fact rather than a default: an explicit
 * `seasonHint` makes the season comparison real, and `absoluteEpisode > 1` marks a numbered
 * instalment (Break Blade 5, the Kara no Kyoukai chapters) where telling one film from the
 * next is the entire job.
 *
 * @param {any} target
 * @returns {boolean}
 */
function targetHasNoNumberingOfItsOwn (target) {
  const fmt = String(target?.format || '').toUpperCase()
  if (fmt !== 'MOVIE' && fmt !== 'SPECIAL' && fmt !== 'OVA' && fmt !== 'ONA') return false
  if (Number(target?.latestAired) > 1) return false
  if (Number(target?.nextEpisode) > 1) return false
  const season = Number(target?.seasonHint)
  if (Number.isFinite(season) && season > 0) return false
  const abs = Number(target?.absoluteEpisode)
  if (Number.isFinite(abs) && abs > 1) return false
  // A TV-slot synonym (`Episode 14`) is real numbering — without this, every parent
  // series episode would soft-accept via the single-entry waiver.
  const tvSlot = Number(target?.tvSlotEpisode)
  if (Number.isFinite(tvSlot) && tvSlot > 1) return false
  return true
}

/**
 * The release spells one of the target's full, reasonably distinctive titles somewhere on the
 * line. This is intentionally stricter than ordinary title matching: a franchise head can be
 * enough to discover a release, but it is not enough to assign a TVDB `SxxE00` bonus to a
 * one-entry film or OVA.
 *
 * @param {string} line
 * @param {string[]} titles
 * @returns {boolean}
 */
function releaseCarriesFullTargetTitle (line, titles) {
  const releaseKey = foldAlnum(line)
  if (!releaseKey) return false
  return (titles || []).some((title) => {
    const key = foldAlnum(title)
    return key.length >= 8 && releaseKey.includes(key)
  })
}

/**
 * A trailing word that marks an AniList entry as an extra of some parent series.
 * Same vocabulary `baselineOrSearch` uses to build extras-parent queries, kept here as a
 * capturing form so the marker itself can be looked for on the release line.
 */
const EXTRAS_MARKER_TAIL_RE = /[\s:_-]+(OVAs?|OADs?|OAVs?|Specials?|SPs?|Picture Drama|Recap|Mini(?:\s+Anime)?)\s*$/i

/**
 * Spellings of the same marker. Groups pick whichever they like — `OVA`, `OAV` and `OAD`
 * name one thing, and `[VIP] Kaibutsu Oujo OAV - 01` is the release of an entry AniList
 * calls `Kaibutsu Oujo (OVA)`.
 * @type {Array<RegExp>}
 */
const EXTRAS_MARKER_ALIASES = [
  /^(?:OVA|OAV|OAD)$/i,
  /^(?:Special|SP)$/i,
  /^Mini$/i
]

/**
 * The release names the *parent series* of an extras entry, and says nothing about
 * holding the extra.
 *
 * `Kandagawa JET GIRLS OVA` and `Kandagawa Jet Girls` differ by three characters, which
 * is below every length threshold in `titlesLooselyMatch` — its remake-qualifier guard
 * wants an 8-character difference before a trailing addition counts as meaningful. So a
 * plain `[-KS-] Kandagawa Jet Girls - 01`, an episode of the TV series, matches the OVA
 * entry outright. The extras-parent branch above cannot help: it only runs when the title
 * gate has already failed, and here it succeeded — wrongly.
 *
 * Deliberately narrow, because the cost of over-firing is rejecting an entry's only
 * release. All three must hold:
 *   1. A target title ends in an extras marker after a head of real length (≥10 folded).
 *   2. The release's own parsed name folds to *exactly* that head — not merely contains
 *      it. A release naming the entry's full title, or any longer variant, is untouched.
 *   3. The marker word appears nowhere on the release line. Season packs advertise their
 *      extras (`… U149 + OVA [BDRip]`) even when anitomy reports only the series name,
 *      and those packs do contain the entry.
 *   4. The release is a numbered single of the parent. This is the load-bearing one: a
 *      parent *pack* is exactly where extras ship — the BD of `Kanojo, Okarishimasu`
 *      carries `… Petit`, the `Sleepy Princess` BluRay carries the Mini Anime — and
 *      refusing those cost 100+ correct acceptances across the audit corpus for nothing.
 *      A single numbered episode of the parent carries no extra by construction.
 *
 * @param {string} rawTitle anitomy's parsed anime title
 * @param {string} fileName the full release line
 * @param {string[]} titles
 * @param {{ lo: number|null, hi: number|null, single: number|null }} epField
 */
function releaseIsBareExtrasParent (rawTitle, fileName, titles, epField) {
  // Numbered singles *and* full-run packs of the parent: `Sweet Valerian 1-26` and
  // `Smash Hit! … Batch` must not satisfy `… Specials` just because FORMAT_TAIL strips
  // the marker and the range covers episode 1.
  const hasEp =
    epField?.single != null ||
    (epField?.lo != null && epField?.hi != null)
  const line = `${fileName || ''} ${rawTitle || ''}`
  const looksParentPack = hasEp || /\b(?:batch|complete|intégrale|integral)\b/i.test(line)
  if (!looksParentPack) return false
  const relKey = foldAlnum(rawTitle || '')
  if (!relKey) return false
  // Parenthetical alt titles (`Smash Hit! (Hit wo Nerae!)`) pad the fold so it no longer
  // equals the Specials head; still treat a head prefix as the parent brand.
  const relKeyStem = foldAlnum(String(rawTitle || '').replace(/\([^)]*\)/g, ' '))
  // The release is named *exactly* one of the entry's own titles. A match bag holds both
  // `Mini Dragon` and `Mini Dragon Specials`, and reading the second as proof that the
  // first is "the parent" rejects the entry's own release — `[Erai-raws] Mini Dragon -
  // 01 (Special)` is the thing itself. Verbatim identity outranks any inference drawn
  // from a sibling spelling.
  if ((titles || []).some((t) => foldAlnum(t) === relKey || foldAlnum(t) === relKeyStem)) return false
  for (const t of titles || []) {
    const m = String(t || '').trim().match(EXTRAS_MARKER_TAIL_RE)
    if (!m) continue
    const head = String(t).slice(0, m.index).trim()
    const headFa = foldAlnum(head)
    if (headFa.length < 8) continue
    // Exact parent brand only. A startsWith prefix would treat `Hellsing Ultimate
    // Abridged` as the bare parent of synonym `Hellsing OVA` and hide the re-dub under
    // `no_match` instead of `derivative_work`.
    if (headFa !== relKey && headFa !== relKeyStem) continue
    // `Mini Anime` and `Mini` are the same marker; match on the first word so a release
    // saying either satisfies a target spelled the other way. Spelling variants of the
    // same marker (OVA/OAV/OAD) all count as declaring it.
    const word = m[1].split(/\s+/)[0].replace(/s$/i, '')
    const group = EXTRAS_MARKER_ALIASES.find((re) => re.test(word))
    const alt = group ? String(group.source).replace(/^\^\(\?:|\)\$$/g, '') : word
    const esc = group ? alt : word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`(?:^|[^A-Za-z0-9])(?:${esc})s?(?:[^A-Za-z0-9]|$)`, 'i').test(line)) continue
    // TVDB files extras as season zero — an equally explicit claim to hold one.
    if (/\bS00E\d{1,3}\b/i.test(line)) continue
    return true
  }
  return false
}

/** Junk tokens that are part of some AniList titles (`Puzzle & Dragons CM`). */
const JUNK_EXTRA_OWN_WORDS = ['ncop', 'nced', 'cm', 'pv', 'trailer', 'preview', 'menu', 'creditless', 'sample', 'samples']

/**
 * True when the target's own name claims a junk-extra word, so vetoing on that
 * word would refuse the only legitimate release of the entry itself.
 * @param {string[]} titles
 */
function targetClaimsJunkExtraWord (titles) {
  const own = new Set(
    (titles || []).flatMap((name) => String(name || '').toLowerCase().match(/[a-z]+/g) || [])
  )
  return JUNK_EXTRA_OWN_WORDS.some((w) => own.has(w))
}

/**
 * A relation alias has to carry enough literal identity to outweigh a franchise-head match.
 * `One Piece` alone is shared by the TV run, manga and films; `One Piece (Movie)` is not.
 * Keep this deliberately conservative: missing or short relation metadata is no evidence.
 * @param {string} title
 */
function isSpecificRelatedTitle (title) {
  const key = foldAlnum(title)
  if (key.length < 10) return false
  const informative = String(title || '')
    .toLowerCase()
    .match(/[a-z0-9]+/g)?.filter((word) =>
      word.length >= 3 && !/^(?:the|and|for|with|movie|movies|film|films|ova|oad|oav|ona|special|specials|season|seasons|part|cour|series|tv)$/.test(word)
    ) || []
  return informative.length >= 2 || key.length >= 14
}

/**
 * Whether a folded line holds a folded name whose numbers stay whole: `One Piece '98` (`onepiece98`) is not in
 * `One Piece - 984` (`onepiece984`).
 * @param {string} haystack
 * @param {string} key
 */
function containsWholeNumbers (haystack, key) {
  for (let at = haystack.indexOf(key); at >= 0; at = haystack.indexOf(key, at + 1)) {
    if (/\d$/.test(key) && /\d/.test(haystack[at + key.length] || '')) continue
    if (/^\d/.test(key) && /\d/.test(haystack[at - 1] || '')) continue
    return true
  }
  return false
}

/**
 * Return the direct related entry a release literally names, if it names one instead of
 * merely sharing a franchise head with the target.
 * @param {string} releaseTitle
 * @param {import('./types.js').GrabTarget} target
 */
function namedRelatedSibling (releaseTitle, target, line = {}) {
  const related = Array.isArray(target?.relatedTitles) ? target.relatedTitles : []
  if (!related.length) return null
  const releaseKey = foldAlnum(releaseTitle)
  if (!releaseKey) return null
  const targetKeys = [...(target?.titles || []), ...(target?.rawSearchTitles || [])]
    .map((title) => foldAlnum(title))
    .filter(Boolean)
  // A prequel's name beside the target's own season stated, or one its catalog names declare, names the target (`prequelSeasonNames`).
  const season = Number(line.season)
  const prequelNames = new Set(season > 1 && (season === Number(target?.seasonHint) || ownDeclaredSeason(target, season))
    ? prequelSeasonNames(target, releaseTitle, season).map(foldAlnum) : [])
  for (const relation of related) {
    for (const value of relation?.titles || []) {
      const title = String(value || '').trim()
      const key = foldAlnum(title)
      if (!isSpecificRelatedTitle(title) || prequelNames.has(key)) continue
      // A related title that is an own name and the target's own kind word (`Show Special` beside the special `Show`), the work
      // premiering after the line went out, names the target: the only work of the name then.
      const kind = { OVA: /\b(?:ova|oad|oav)\b/gi, ONA: /\bona\b/gi, SPECIAL: /\bspecials?\b/gi }[String(target?.format || '').toUpperCase()]
      if (kind && premieredAfter(relation, line.published) && foldAlnum(title.replace(kind, ' ')) !== key &&
        targetKeys.includes(foldAlnum(title.replace(kind, ' ')))) continue
      // A title which is only a shared parent/franchise alias cannot identify a sibling.
      if (targetKeys.some((targetKey) => targetKey.includes(key))) continue
      // A prequel's title by its year (`Show (2023)`) on a line that places the target is the line's name.
      if (relation.relationType === 'PREQUEL' && explicitTitleYears(title).some((year) => yearNamesOwnLine(target, year, line))) continue
      if (containsWholeNumbers(releaseKey, key)) return relation
    }
  }
  return null
}

/** The head of a title before its subtitle (`Show` of `Show: Subtitle`, `Show -Subtitle-`, `Show - Subtitle`). */
const titleHead = (title) => /^(.*?\p{L}.*?)\s*(?:[:：]|\s[-–—~])\s*(?=\S)/u.exec(String(title || '').trim())?.[1] || null

/**
 * A headline that is the head of one of the target's own titles (`titleHead`) or one of their openings (`titleOpeningCuts`:
 * `Kino no Tabi - The Beautiful World`, which the 2003 series' title opens with too), on a line stating the target's own start
 * year, when no other work of that head related to it or answering to its names premiered that year.
 * @param {string} line
 * @param {string} headline the parsed title
 * @param {any} target
 */
function headWithOwnYear (line, headline, target) {
  const year = Number(target?.year)
  const head = foldAlnum(headline)
  if (!(year > 0) || head.length < 6 || !explicitTitleYears(line).includes(year)) return false
  if (!ownTitleList(target).some((title) => foldAlnum(titleHead(title)) === head ||
    titleOpeningCuts(title).some((opening) => foldAlnum(opening) === head))) return false
  return !(target?.relatedTitles || []).some((relation) => Number(relation?.year) === year && (relation.titles || []).some((title) => foldAlnum(title).startsWith(head))) &&
    !(target?.aliasOwners || []).some((owner) => Number(owner?.year) === year && Number(owner?.id) !== Number(target?.anilistId) && foldAlnum(String(owner.key || '').split('|')[0]).startsWith(head))
}

/**
 * A headline that is one of the target's own title openings (`titleOpenings`: `Gorilla no Kami` of `Gorilla no Kami kara Kago
 * sareta Reijou wa …`), stating no season or part of its own. Words are compared by their letters, so a hyphen or an apostrophe
 * may split them differently (`Yuusha-kei ni Shosu` of `Yuusha Kei ni Shosu: …`).
 * @param {string} headline the parsed title
 * @param {any} target
 */
function ownTitleOpening (headline, target) {
  const head = foldAlnum(headline)
  if (head.length < 10 || foldAlnum(stripSeasonWords(headline).body) !== head || partSplitNumber(headline) != null) return false
  return titleOpenings(target).some((opening) => foldAlnum(opening) === head)
}

/**
 * A later installment named by its franchise's name and its own season (`Shin no Nakama S2` for `Shin no Nakama ja Nai to Yuusha
 * no Party wo Oidasareta node, … 2nd`, `Gochuumon wa Usagi Desu ka S3`): the line's name, its season words off, is the first
 * whole words of one of the target's own Latin titles and of a prequel's, its season the target's, and it went out in
 * the key's airing week when no other work answering to the name could have aired the number (`weeklyAiringDoubt`). A first
 * installment's openings are `ownTitleOpening`'s.
 * @param {string} line the release line
 * @param {string} headline the parsed title
 * @param {any} target
 * @param {number | null} episode the stated episode
 * @param {number | null} published epoch ms
 */
function franchiseNameWithOwnSeason (line, headline, target, episode, published) {
  const want = Number(target?.seasonHint)
  if (!(want > 1) || !(Number(episode) >= 1) || !(published > 0) || partSplitNumber(headline) != null) return false
  const { body, season } = stripSeasonWords(headline)
  const wordsOf = (text) => (String(text || '').normalize('NFKD').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).join(' ')
  const head = wordsOf(body)
  const own = ownTitleList(target)
  // Its own season, or one its catalog names declare (`catalogOwnSeason`: `… To the Top 2nd Season` of `Haikyuu!! TO THE TOP 2`).
  if (season !== want && !catalogOwnSeason(target, season, episode)) return false
  const leads = (titles) => (titles || []).some((title) => wordsOf(title) === head || wordsOf(title).startsWith(`${head} `))
  const prequels = (target?.relatedTitles || []).filter((relation) => relation?.relationType === 'PREQUEL' && leads(relation.titles))
  if (head.replace(/ /g, '').length < 4 || !leads(own) || !prequels.length) return false
  // AniList's chain running on past the prequels (`Tokyo Ghoul:re 2`: 36 keys before it, 12 of them `Tokyo Ghoul:re`'s) puts
  // earlier installments under a head shorter than every prequel's name: its season is theirs (`Tokyo Ghoul S2`, `√A`).
  const before = prequels.reduce((sum, relation) => sum + (Number(relation.episodes) || 0), 0)
  if (Number(target?.chainEpisodes) > before && !prequels.some((relation) => (relation.titles || []).some((title) => wordsOf(stripSeasonWords(title).body) === head))) return false
  return weeklyAiringDoubt(target, { lines: [line], episode: Number(episode), season }, published) == null
}

/**
 * `Persona 4 - 01` of `Persona 4 the Animation`: the line's whole name is an own title up to its number, words running on after
 * it, so the number is the name's, not a season. Not an opening other catalog works' titles open with too (`sharedOpening`:
 * `Danganronpa 3 - 01`, either half of the third season), nor where a serial work related to the target opens a title so and had
 * premiered when the line went out; an undated line proves nothing.
 * @param {string} line
 * @param {any} target
 * @param {number | null} number the number the season reader lifted
 * @param {number | null} published epoch ms
 */
function numberedNameOpensOwnTitle (line, target, number, published) {
  const name = foldAlnum(stripReleaseNoise(String(line || '')))
  if (!(number > 1) || !name || !(published > 0)) return false
  const opening = (title) => { const m = new RegExp(String.raw`^(.*[A-Za-z])\s+${number}\s+[A-Za-z]`).exec(String(title || '')); return m && foldAlnum(`${m[1]} ${number}`) === name ? `${m[1]} ${number}` : null }
  const opens = (titles) => (titles || []).some(opening)
  const own = ownTitleList(target).map(opening).filter(Boolean)
  return own.length > 0 && !own.some(sharedOpening) &&
    !(target?.relatedTitles || []).some((relation) => serialFormat(relation) && opens(relation.titles) && !premieredAfter(relation, published))
}

/**
 * A direct serial prequel's own name with the target's absolute number past both counts (`Mushoku Tensei - 17` for the second
 * part's episode 6 after an 11-episode first part): a group numbering on from the prequel, and no local reading is left. Only
 * when the target's own title opens with that name, the line states no season, and no other related work that could hold the
 * number answers to it (by its title, or the head before its subtitle) and had premiered when the line went out.
 * @param {string} headline the parsed title
 * @param {any} target
 * @param {number} episode the stated episode
 */
function prequelNameNumbersOn (headline, target, episode, line, published) {
  const head = foldAlnum(headline)
  const count = Number(target?.episodes)
  // Past its own count, or posted in the key's week before its own episode of that number aired (`Mushoku Tensei - 12` for the
  // 12-episode second part's key 1: `weeklyAiringDoubt`).
  if (head.length < 4 || !(count > 0) || stripSeasonWords(headline).season != null ||
    !(episode > count || weeklyAiringDoubt(target, { lines: [line], episode, season: null }, published) == null)) return false
  // Named by its title or by the head before its subtitle; another work too short to hold the number names nothing here.
  const names = (relation) => (relation?.titles || []).filter((title) => foldAlnum(title) === head || foldAlnum(titleHead(title)) === head)
  const named = (target?.relatedTitles || []).filter((relation) => names(relation).length)
  // The prequel numbers from 1 under that name: none of its titles there states a later season or part (`… Part 2`).
  const prequels = named.filter((relation) => relation.relationType === 'PREQUEL' && serialFormat(relation) && Number(relation.episodes) > 0 &&
    names(relation).every((title) => !(stripSeasonWords(title).season > 1) && !(partSplitNumber(title) > 1)))
  return prequels.length === 1 && named.every((relation) => relation === prequels[0] || Number(relation?.episodes) < episode || premieredAfter(relation, published)) &&
    episode - Number(prequels[0].episodes) === Number(target?.nextEpisode) &&
    (target?.rawSearchTitles || []).some((title) => foldAlnum(title).length > head.length && foldAlnum(title).startsWith(head))
}

/** A sequel whose own title states season `season` (`Kengan Ashura Season 2` after `Kengan Ashura Part 2`): the season is not the target's. */
const relatedStatesSeason = (target, season) => (target?.relatedTitles || []).some((relation) => relation?.relationType === 'SEQUEL' &&
  (relation?.titles || []).some((title) => stripSeasonWords(title).season === season))

/**
 * `Mushishi S2` for the entry TVDB counts as season 2: the headline is a direct serial prequel's own name, and the season it
 * states is this entry's.
 * @param {string} headline the parsed title, its season appended (`Mushishi S2`)
 * @param {any} target
 */
function prequelNamedSeason (headline, target) {
  const m = /^(.*\S)\s+S(\d{1,2})$/i.exec(String(headline || '').trim())
  // The target's season, or one its own catalog names declare where TVDB numbers it on (`ownDeclaredSeason`).
  const want = m && (Number(m[2]) === Number(target?.seasonHint) || ownDeclaredSeason(target, Number(m[2]))) ? Number(m[2]) : 0
  if (!(want > 1)) return false
  const head = foldAlnum(m[1])
  return head.length >= 4 && !relatedStatesSeason(target, want) && (target?.relatedTitles || []).some((relation) => relation?.relationType === 'PREQUEL' &&
    serialFormat(relation) && (relation.titles || []).some((title) => foldAlnum(title) === head))
}

/**
 * A shared franchise-head alias is appropriate for searching, not for unattended ownership.
 * If a related AniList entry explicitly has the same literal title, a release naming only that
 * title is indeterminate: it might be the target or the related entry. Accept it only when the
 * release also literally names an alias unique to this target. This is intentionally exact
 * fold identity; a longer target alias is the positive fact that resolves the ambiguity.
 * A related entry with fewer episodes than the release states cannot be what it names, except
 * a direct serial prequel whose numbering may carry on into the target (`Show - 15` after a
 * 13-episode first season, inside the target's own count, may be the target's episode 2), and
 * a serial work whose own numbering may run on into its own sequel (`Show - 26` after a
 * 25-episode remake is that remake's second season: `ownerNumberingRunsOn`).
 */
function releaseOnlyNamesSharedRelatedAlias (releaseTitle, target, episode = null, publishedAt = null) {
  const relationKeys = new Set()
  const statedSeason = seasonTokenFromReleaseTitle(releaseTitle)
  // A line stating the target's own year (`Fairy Tail (2014) - 03`) names no relation of
  // another year; a torrent names no relation that premiered after it was published, nor,
  // published while the target's episode aired, one then off the air.
  const ownYear = Number(target?.year)
  const statesOwnYear = ownYear > 0 && explicitTitleYears(releaseTitle).includes(ownYear)
  const onAir = Number.isFinite(episode) && publishedWhileAiring(target, publishedAt, releaseTitle)
  const ownLaterSeason = statedSeason > 1 && statedSeason === Number(target?.seasonHint) && !relatedStatesSeason(target, statedSeason)
  for (const relation of Array.isArray(target?.relatedTitles) ? target.relatedTitles : []) {
    if (Number(relation?.episodes) > 0 && Number.isFinite(episode) && episode > Number(relation.episodes) &&
        !prequelNumberingContinues(target, relation, episode, Number.isFinite(statedSeason) ? statedSeason : null) &&
        !ownerNumberingRunsOn(target, relation, episode)) continue
    if (statesOwnYear && Number(relation?.year) > 0 && Number(relation.year) !== ownYear) continue
    if (premieredAfter(relation, publishedAt) || (onAir && ownerOffAirAt(relation, Number(publishedAt)))) continue
    // A line stating the target's own later season (`Solo Leveling S02E05`), which no sequel's title states, names no
    // prequel series.
    if (ownLaterSeason && relation?.relationType === 'PREQUEL' && serialFormat(relation)) continue
    // Nor, stating TVDB's own season and number of the target's key (`Show s03e01`), an extra or film of the name, which TVDB
    // files among its specials.
    if (ownLaterSeason && !serialFormat(relation) && Number(target?.mappedSeason) === statedSeason && Number.isFinite(episode) &&
        episode === Number(target?.mappedEpisode)) continue
    for (const title of Array.isArray(relation?.titles) ? relation.titles : []) {
      const key = foldAlnum(title)
      if (key.length >= 6) relationKeys.add(key)
    }
  }
  if (!relationKeys.size) return false

  const targetKeys = new Set(
    [...(Array.isArray(target?.titles) ? target.titles : []), ...(Array.isArray(target?.rawSearchTitles) ? target.rawSearchTitles : [])]
      .map((title) => foldAlnum(title))
      .filter((key) => key.length >= 6)
  )
  const shared = new Set([...targetKeys].filter((key) => relationKeys.has(key)))
  if (!shared.size) return false
  const specific = new Set([...targetKeys].filter((key) => !shared.has(key)))

  const texts = [
    releaseTitle,
    stripReleaseNoise(releaseTitle),
    stripSeasonWords(stripReleaseNoise(releaseTitle)).body,
    ...releaseAliasSegments(releaseTitle)
  ]
  const literal = new Set(texts.map((value) => foldAlnum(value)).filter((key) => key.length >= 6))
  return [...literal].some((key) => shared.has(key)) &&
    ![...literal].some((key) => specific.has(key))
}

// Strip a separately catalogued extras/movie pack's own numbering before asking whether
// the same release explicitly carries normal-series coverage as well. `Movies 01-06` must
// not masquerade as TV episodes 1-6; `0001-1071 + Movies` must remain eligible.
const RELATED_FORMAT_PACK_RE = /\b(?:movies?|films?|ovas?|oads?|oavs?|onas?|specials?)\b(?:\s*(?:episodes?|eps?|vol(?:ume)?\.?)?\s*\[?\d{1,4}\]?\s*(?:[~\-–—]\s*\[?\d{1,4}\]?)?)?/gi
const RELATED_FORMAT_AFTER_RANGE_RE = /\b\d{1,4}\s*(?:[~\-–—]\s*\d{1,4})?\s*(?:movies?|films?|ovas?|oads?|oavs?|onas?|specials?)\b/gi

/**
 * A relation name is not a veto when the same pack explicitly covers the requested normal
 * series too. This preserves `S01+S02+OADs` and `0001-1071+Movies` collections while
 * refusing the sibling-only `Movies 01-06` shape.
 * @param {string} releaseTitle
 * @param {import('./types.js').GrabTarget} target
 */
function releaseAlsoCarriesTargetSeries (releaseTitle, target) {
  const withoutRelatedPack = String(releaseTitle || '')
    .replace(RELATED_FORMAT_PACK_RE, ' ')
    .replace(RELATED_FORMAT_AFTER_RANGE_RE, ' ')
  const wantedSeason = Number(target?.seasonHint)
  const seasons = releaseSeasonSpan(withoutRelatedPack)
  if (
    seasons &&
    Number.isFinite(wantedSeason) && wantedSeason > 0 &&
    wantedSeason >= seasons.lo && wantedSeason <= seasons.hi
  ) return true

  const wantedEpisodes = [target?.nextEpisode, target?.absoluteEpisode, target?.tvSlotEpisode, target?.episode]
    .map(Number)
    .filter((episode) => Number.isFinite(episode) && episode > 0)
  const episodes = releaseEpisodeSpan(withoutRelatedPack)
  if (episodes && wantedEpisodes.some((episode) => episode >= episodes.lo && episode <= episodes.hi)) return true
  return false
}

function releaseHasUnownedTitleSuffix (releaseTitle, target) {
  if (!['TV', 'TV_SHORT'].includes(String(target.format || '').toUpperCase())) return false
  const titles = target.titles || []
  const literalTitles = (target.rawSearchTitles?.length ? target.rawSearchTitles : titles).filter(Boolean)
  // Remove the whole explicit episode range before noise stripping. Otherwise
  // `- 25 ~ 48` leaves `~ 48` behind and changes an already-owned title's key.
  const suffixKey = title => foldAlnum(stripSeasonWords(stripReleaseNoise(String(title).replace(
    /\s[-–—]\s+\d{1,3}\s*[-–—~〜～]\s*\d{1,3}(?=$|[\s[(])/g, ' '
  ))).body.replace(/^the\s+/i, ''))
  const ownedSuffixTitles = new Set([...literalTitles, ...titles].map(suffixKey).filter(Boolean))
  // The qualifier up to the episode is the target's own subtitle (`Hanyou no Yashahime - Sengoku Otogizoushi - 02`), the two
  // halves in either order (`Tensura Nikki - Tensei Shitara Slime Datta Ken`), or cut short inside its last word (`Kusogee
  // Hunter, Kamige ni Idoman to Su`) or at one of its commas or dashes (a line's list of names split there, a subtitle left off),
  // never a related work's whole name: a cut at another word's end could be a shorter sibling's whole name.
  const words = (text) => (stripReleaseNoise(text).normalize('NFKD').toLowerCase().match(/[a-z0-9]+/g) || [])
    .map((word) => word.replace(/([aeiou])\1+/g, '$1').replace(/ou/g, 'o'))
  const ownWords = literalTitles.map(words)
  // Where an own title's words reach a comma or a dash (`Kusoge Hunter,` of `…: Kusoge Hunter, Kami ge ni …`, `2nd SEASON -` of
  // `… Gaiden 2nd SEASON - Kakusei Zenya`), counted in `words` letters; never a related work's whole name.
  const relatedWholes = new Set((target.relatedTitles || []).flatMap((relation) => relation?.titles || []).map((title) => words(title).join('')))
  const commaEnds = literalTitles.map((title) => {
    const text = stripReleaseNoise(title).normalize('NFKD').toLowerCase()
    const ends = new Set()
    let at = 0
    for (const m of text.matchAll(/[a-z0-9]+/g)) {
      at += words(m[0]).join('').length
      if (/^[^a-z0-9]*(?:,|\s[-–—~]\s)/.test(text.slice(m.index + m[0].length))) ends.add(at)
    }
    return ends
  })
  // The subtitles after an own title's colon (`Sword Oratoria` of `… Gaiden: Sword Oratoria`).
  const ownSubtitles = new Set(literalTitles.map((title) => /[:：]\s*(.+)$/.exec(String(title))?.[1]).filter(Boolean).map(suffixKey).filter(Boolean))
  const ownQualifier = (head, tail) => {
    const name = tail.split(/\s[-–—]\s*\d|\s*\bS\d{1,2}E\d|\s+(?:Episode|Ep\.?)\s*\d|\s*[[({]/i)[0].trim()
    if (!name) return false
    if ([`${head}: ${name}`, `${name}: ${head}`].some((title) => ownedSuffixTitles.has(suffixKey(title)))) return true
    // Both halves the target's own: a name it answers to (checked by the caller) and one of its titles' subtitles
    // (`DanMachi Gaiden - Sword Oratoria` for `Danmachi Gaiden` and `… Gaiden: Sword Oratoria`).
    if (ownSubtitles.has(suffixKey(name))) return true
    const cut = words(`${head} ${name}`).join('')
    return /\p{L}$/u.test(name) && cut.length >= 12 && ownWords.some((own, index) => {
      const whole = own.join('')
      if (whole === cut) return true
      let at = 0
      return whole.startsWith(cut) && (own.every((word) => (at += word.length) !== cut.length) ||
        (commaEnds[index].has(cut.length) && !relatedWholes.has(cut)))
    })
  }
  for (const segment of [releaseTitle, ...releaseAliasSegments(releaseTitle)]) {
    if (segment.includes('|')) continue
    const qualified = /^(.+?)\s*(?::|\s[-–—]\s)\s*(.+)$/.exec(segment)
    if (!qualified || /\bS\d+E\d+|\bEP?\d+|\d\s*$/i.test(qualified[1]) ||
        /^\s*(?:\d|(?:S\d+)?E(?:P(?:isode)?)?\s*\d|(?:Episode|Season)\b)/i.test(qualified[2])) continue
    if (!ownedSuffixTitles.has(suffixKey(qualified[1])) || ownedSuffixTitles.has(suffixKey(segment)) ||
        ownedSuffixTitles.has(suffixKey(qualified[2])) || ownQualifier(qualified[1], qualified[2])) continue
    const tail = stripSeasonWords(stripReleaseNoise(qualified[2])).body.trim()
    // A named continuation before episode numbering is work identity, not a
    // subtitle of episode 01. Known bilingual aliases and pure season/technical
    // suffixes remain eligible; a parent name cannot swallow a new title phrase.
    if (/^[A-Za-z]/.test(tail) && (tail.match(/[A-Za-z]{2,}/g) || []).length >= 2) {
      return true
    }
  }
  return false
}

function releaseHasUnanchoredSingleWordAlias (identityTitle, target) {
  const identityKey = value => foldAlnum(value) || String(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const literalTitles = (target.rawSearchTitles?.length ? target.rawSearchTitles : target.titles || []).filter(Boolean)
  const singleWordAliases = literalTitles.filter(title => /^[A-Za-z]{3,}$/.test(String(title).trim()))
  if (!singleWordAliases.some(alias => new RegExp(`(?:^|[^A-Za-z])${String(alias).trim()}(?=$|[^A-Za-z])`, 'i').test(identityTitle))) return false
  // Translated aliases cannot disable this check. Keep the original listing so
  // parsing cannot erase an unowned prefix such as Re: before identity checks.
  const segments = [identityTitle, ...releaseAliasSegments(identityTitle), ...identityTitle.split(/\s+\+\s+/)]
  // Whether `text` opens with `words`, read by their letters: a hyphen or an apostrophe splits words differently on each
  // side (`Kaihatsu-bu` / `Kaihatsubu`, `Shoten'in` / `Shotenin`, `Ooyuki Umi` / `Ooyukiumi`), so the folded text has to
  // start with the folded words and reach their end on one of its own word boundaries.
  // A word is read without a particle's or a plural's spelling (`Sekai o` / `Sekai wo`, `Twintails` / `Twintail`).
  const wordKey = (word) => { const key = identityKey(word); return key === 'wo' ? 'o' : key.length >= 5 ? key.replace(/s$/, '') : key }
  const opensBy = (text, words, keyOf) => {
    const want = words.map(keyOf).join('')
    let seen = ''
    for (const word of want ? String(text).match(/[\p{L}\p{N}]+/gu) || [] : []) {
      seen += keyOf(word)
      if (seen === want) return true
      if (!want.startsWith(seen)) return false
    }
    return false
  }
  const opensWith = (text, words) => opensBy(text, words, identityKey) || opensBy(text, words, wordKey)
  const relatedKeys = new Set((target.relatedTitles || []).flatMap((relation) => relation?.titles || []).map(identityKey))
  return !segments.some(segment => {
    const stripped = stripReleaseNoise(segment).trim()
    const line = stripSeasonWords(stripped).body || stripped
    return literalTitles.some(alias => {
      const catalogHead = String(alias).split(/[:：]/)[0].match(/[\p{L}\p{N}]+/gu) || []
      // A multiword catalog head may name a parent package (`Code Geass`), even
      // when a short alternate alias is only its final word (`geass`). Existing
      // installment checks and file proof still determine eligibility of that pack.
      if (/[:：]/.test(String(alias)) && catalogHead.length > 1 && opensWith(stripped, catalogHead)) return true
      const literalWords = String(alias).trim().match(/[\p{L}\p{N}]+/gu) || []
      // Preserve catalog-owned Roman numerals and other literal title words.
      if (literalWords.length > 1 && opensWith(stripped, literalWords)) return true
      const label = stripSeasonWords(stripReleaseNoise(alias)).body || alias
      const words = String(label).trim().match(/[\p{L}\p{N}]+/gu) || []
      if (words.length === 1) {
        if (identityKey(label) && identityKey(line) === identityKey(label)) return true
        // Scene metadata and episode subtitles follow an explicit boundary.
        // A plain next title word (`Monster Eater`) does not create one. The line's leading group tags, bracketed or one in
        // parentheses before them, and a dash after them are no part of its name (`(Group)_Show_-_06`, `[Group] - Show 02`); a
        // parenthesis after a tag is (`[Group] (Other) Show 02`).
        const rawSegment = String(segment).replace(/_/g, ' ').replace(/^(?:\s*\([^)]*\))?(?:\s*\[[^\]]*\])*\s*(?:[-–—]\s+)?/, '').trim()
        const first = rawSegment.match(/^([\p{L}\p{N}]+)(.*)$/u)
        if (!first || identityKey(first[1]) !== identityKey(label)) return false
        // Nor where it runs on into another work's name: a number before another number or a subtitle (`Tensura 2 02`, `Show 2
        // Ep.6`: an installment, unless the target's season), a phrase a dash opens no own title spells (`Tsurune - The Linking Shot -
        // 02`), or a related work's title or a name the shared index gives other works only (`Tensura 2 - 02`, `DMDP Part 2 02`); a
        // number a dash sets apart is the episode (`Show - 2`).
        const installment = /^[\s.!]*([2-9]|[1-9]\d)(?:\s+(?:ep\.?\s*)?\d|\s*:\s*\p{L})/iu.exec(first[2])
        if ((installment && Number(installment[1]) !== Number(target.seasonHint)) ||
          (/^\s*[-–—]\s*(?!(?:ep(?:isodes?)?|sp|specials?|ova|oad|batch|complete|season|part|vol(?:ume)?|s\d)\b)\p{L}{2,}/iu.test(first[2]) &&
            !literalTitles.some((title) => opensWith(first[2], String(title).match(/[\p{L}\p{N}]+/gu) || [])))) return false
        const tokens = rawSegment.match(/[\p{L}\p{N}]+/gu)
        for (let end = 2; end <= Math.min(tokens.length, 6); end++) {
          const key = tokens.slice(0, end).map(identityKey).join('')
          const owners = sharedNameIndex().get(`${key}|1|1`) || []
          if (!(end === 2 && /^\d+$/.test(tokens[1]) && /^\s*[-–—]/.test(first[2])) && (relatedKeys.has(key) ||
            (owners.length && !owners.some((owner) => owner.id === Number(target.anilistId))))) return false
        }
        return /^(?:\s*[-–—|[(]|[\s.!]*\d|[\s.!]+(?:S\d|E\d|EP\b|Ep\.?\s*\d|episodes?\b|seasons?\b|parts?\b|cour\b|complete\b|batch\b|collection\b|OVA\b))/i.test(first[2])
      }
      return words.length > 1 && opensWith(line, words)
    })
  })
}

/**
 * Whether the week a line went out places it although it names a subtitle none of the target's titles holds (the catalog's
 * titles lacking it: `Hanyou no Yashahime - Sengoku Otogizoushi - 02`): the key's airing week, no other work answering to the
 * name could have aired the number then (`weeklyAiringDoubt`). Never a line named as a related work (`Concrete Revolutio -
 * Choujin Gensou - 05` beside its sequel), stating a part of a related work's title no title of the target holds, nor for a
 * target a work off its serial chain is titled on from (an alternative version, a side story, a film: the subtitle may be
 * theirs), nor a phrase after the number.
 * @param {string} line
 * @param {any} target
 * @param {number | null} episode
 * @param {number | null} published epoch ms
 */
function qualifierPlacedByAiring (line, target, episode, published) {
  if (!(Number(episode) >= 1) || !(published > 0)) return false
  const name = foldAlnum(releaseTitlePrefix(line))
  const own = ownTitleList(target).map(foldAlnum).filter((key) => key.length >= 4)
  const chain = (relation) => ['PREQUEL', 'SEQUEL'].includes(relation?.relationType) && serialFormat(relation)
  // The subtitle stands in the name before the number, not in a phrase after it (an episode title, not the key's: `Show 005
  // The Day Everything Changed`).
  const base = String(line).split('/').at(-1).replace(/_/g, ' ')
  if (new RegExp(String.raw`(?:^|[\s.-])0*${Number(episode)}(?:v\d)?\s+\p{L}`, 'u').test(base)) return false
  if (!name || (target?.relatedTitles || []).some((relation) => (relation?.titles || []).some((title) => {
    const key = foldAlnum(title)
    return key === name || (!chain(relation) && own.some((ownName) => key.startsWith(ownName))) ||
      String(title).split(/\s*(?:[:：]|\s[-–—]\s)\s*/).slice(1).map(foldAlnum).some((part) => part.length >= 6 && name.includes(part) && !own.some((ownName) => ownName.includes(part)))
  }))) return false
  return weeklyAiringDoubt(target, { lines: [line], episode: Number(episode), season: seasonTokenFromReleaseTitle(line) ?? null }, published) == null
}

/**
 * @param {import('./types.js').ParsedRelease} parsed
 * @param {import('./types.js').GrabTarget} target
 * @param {{ seadex?: boolean, host?: string, releaseTitle?: string }} [opts]
 * @returns {Promise<{ ok: true, episode: number } | { ok: false, reason: import('./types.js').SkipReason }>}
 */
export async function resolveReleaseToTarget (parsed, target, opts = {}) {
  // A line naming an own title in another romanization (`Prisma Ilya`, `Fundo no Shinpan`) that fails as written is read with that
  // title in its place; not one naming a film by an own title its film word splits (`filmTypography`), which the verifier reads so first.
  const asWritten = decodeHtmlEntities(opts.releaseTitle || '') || parsed?.raw?.file_name || ''
  // Installment words are read in their one form (`releaseTypeset`: `2nd Cour` is `Cour 2`).
  if (releaseTypeset(asWritten, target) !== asWritten) {
    return resolveReleaseToTarget({ ...parsed, animeTitle: releaseTypeset(parsed?.animeTitle || '', target) }, target, { ...opts, releaseTitle: releaseTypeset(asWritten, target) })
  }
  if (!opts.spellingRead && asWritten && ownSpelling(asWritten, target) !== asWritten && filmTypography(asWritten, target) === asWritten) {
    const written = await resolveReleaseToTarget(parsed, target, { ...opts, spellingRead: true })
    if (written.ok) return written
    return resolveReleaseToTarget({ ...parsed, animeTitle: ownSpelling(parsed?.animeTitle || '', target) }, target,
      { ...opts, spellingRead: true, releaseTitle: ownSpelling(asWritten, target) })
  }
  // `host` and `seadex` change the outcome (they relax the episode/season gates), and the
  // parsed title is what everything else keys off, so all three belong in the key.
  // A trace asks *why* this row was decided, and a cache hit returns the verdict without
  // running the body — so a traced call must miss the cache or the answer is "untagged" for
  // every repeated row. That accounted for 378 of the unattributed rows in the histogram,
  // which is a measurement artefact rather than a real path. Debug-only; production never
  // sets `trace` and keeps the cache.
  const cacheKey = RESOLVE_CACHE_OFF || opts.trace || !target || typeof target !== 'object'
    ? null
    // `episodeAddressed` belongs in the key: the same release can arrive both from the
    // episode endpoint and from the series one, and the two get different answers.
    : `${opts.host || ''}|${opts.seadex ? 1 : 0}|${opts.episodeAddressed ? 1 : 0}|${opts.pubDate || ''}|${parsed?.animeTitle || ''}|${opts.releaseTitle || parsed?.raw?.file_name || ''}`
  if (cacheKey) {
    const perTarget = RESOLVE_CACHE.get(target)
    const hit = perTarget?.get(cacheKey)
    if (hit) return hit
  }
  let result = await resolveReleaseToTargetUncached(parsed, target, opts)
  if (result.ok && !opts.seadex && opts.host !== 'seadex' &&
      releaseHasUnanchoredSingleWordAlias(decodeHtmlEntities(opts.releaseTitle || '') || parsed.raw?.file_name || parsed.fileName || parsed.animeTitle || '', target)) {
    result = { ok: false, reason: 'no_match' }
  }
  // Keep more specific season, episode and catalog sibling refusals intact.
  const line = decodeHtmlEntities(opts.releaseTitle || '') || parsed.raw?.file_name || parsed.fileName || parsed.animeTitle || ''
  // A named arc a title of the target holds (`unownedNamedArc`: `Goddesses Arc` of `…: Goddesses`) is no qualifier.
  const ownArc = unownedNamedArc(releaseTitlePrefix(line), []) != null && !unownedNamedArc(releaseTitlePrefix(line), ownTitleList(target))
  if (result.ok && !opts.seadex && opts.host !== 'seadex' && !ownArc && releaseHasUnownedTitleSuffix(line, target) &&
      !qualifierPlacedByAiring(line, target, parseEpisodeField(parsed?.episodeNumber).single, Date.parse(String(opts.pubDate || '')) || null)) {
    result = { ok: false, reason: 'wrong_title_qualifier' }
  }
  if (cacheKey) {
    let perTarget = RESOLVE_CACHE.get(target)
    if (!perTarget) { perTarget = new Map(); RESOLVE_CACHE.set(target, perTarget) }
    perTarget.set(cacheKey, result)
  }
  return result
}

/** @param {any} parsed @param {any} target @param {any} opts */
async function resolveReleaseToTargetUncached (parsed, target, opts = {}) {
  // Anitomy reads the count of `Show OVA 4 - 01` (the extras series) as the episode; the marker after it is.
  // With no marker, it is the episode unless the target's own names carry that installment (`Show OVA 2`
  // for the second OVA series).
  const line = decodeHtmlEntities(opts.releaseTitle || '') || parsed?.raw?.file_name || ''
  const extraSeries = extraSeriesEpisode(line)
  const installment = extraSeries?.installment ?? extraInstallmentNumber(line)
  if (installment > 1 && Number(parsed?.episodeNumber) === installment && (extraSeries ||
      namedInstallments([...(target?.titles || []), ...(target?.rawSearchTitles || [])]).has(installment))) {
    parsed = { ...parsed, episodeNumber: extraSeries ? String(extraSeries.episode) : undefined }
  }
  const seadex = !!(opts.seadex || opts.host === 'seadex')
  // AniDB episode ids pin the episode, so numbering drift is expected and safe to
  // ignore. They do NOT prove the series: upstream id mappings can point at the
  // wrong entry, so AnimeTosho still has to satisfy the title check.
  //
  // The flag is a property of the row, not of the host. It used to read
  // `opts.host === 'animetosho'`, which was true only while that host was reachable
  // exclusively through `?eid=`. It now also answers `?aid=` with every episode of the
  // series at once, where a blanket waiver would let episode 3 satisfy a request for
  // episode 7 — so only rows the index itself tied to the wanted episode carry it.
  const episodeIdMatched = seadex || opts.episodeAddressed === true
  const rawTitle = parsed.animeTitle || ''
  // Caller-supplied Nyaa line wins: anitomy's file_name is often the parsed headline
  // without the parenthetical that actually names the work (ToonsHub / Gecko tails).
  //
  // Decoded first, because that is the one thing anitomy's copy already did for us. Nyaa
  // RSS entity-encodes, so the caller's line still says `Yokoo&#39;s 3 Animation Films`
  // and `SP1-42 &amp; Chiyuki no Fashion Check` — folded, that is `yokoo39s…` against a
  // synonym of `yokoos…`, and an `amp` token where the `&` that separates two works in one
  // pack should be. Preferring the caller's line without decoding it traded three entries'
  // only release for the parenthetical tails this reordering was written to reach.
  const fileName =
    decodeHtmlEntities(opts.releaseTitle || '') || parsed.raw?.file_name || parsed.fileName || ''
  // The single episode the parsed field states, and when the release was published.
  const single = parseEpisodeField(parsed.episodeNumber).single
  const published = Date.parse(String(opts.pubDate || '')) || null
  const wantPart = targetPartHint(target)
  const releasePartEarly = partSplitNumber(fileName || rawTitle)

  const titles = target.titles || []
  // Passing the wanted episodes lets the title gate discount "- 05" and judge a
  // leftover digit as a sequel marker instead ("Steins;Gate 0" for a Steins;Gate
  // target). Without them it can only weigh word-shaped markers, since every episode
  // number would otherwise look like one.
  const wantedEpisodes = [target.nextEpisode, target.absoluteEpisode, target.tvSlotEpisode, target.episode]
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
  // The related works' own titles, for a line named by one as written (`releaseNamesCourNativePart`); not a work of
  // another year than one the line states (`Hataraku Maou-sama!! (2023)`), nor a prequel whose count the line's number
  // runs past (`Bleach - Thousand-Year Blood War - 014` for the second part).
  const statedYears = explicitTitleYears(fileName || rawTitle)
  const statedEpisode = Number(parsed?.episodeNumber)
  const relatedTitles = (target.relatedTitles || []).filter((relation) => (!statedYears.length || statedYears.includes(Number(relation?.year))) &&
    !(relation?.relationType === 'PREQUEL' && Number(relation.episodes) > 0 && statedEpisode > Number(relation.episodes)))
    .flatMap((relation) => relation?.titles || [])
  const matchOpts = {
    seasonHint: target.seasonHint,
    partHint: wantPart || undefined,
    wantedEpisodes,
    // Which of `wantedEpisodes` is the season-relative one. The part gate's continuous
    // waiver needs to tell a prior cour's own numbering apart from this cour's absolute,
    // and both sit in the same list.
    seasonalEpisode: Number(target.nextEpisode) || undefined,
    ownTitles: target.rawSearchTitles,
    relatedTitles,
    // Read off the fullest text available. The title gate that needs it runs against
    // `rawTitle`, which anitomy has already stripped of the "- 01 ~ 12" run the batch
    // declares, so deriving it there would always come back empty.
    episodeSpan: releaseEpisodeSpan(fileName || rawTitle),
    // Same reason: anitomy folds `Season 3 Part 2` into `S3`, so the part is gone from
    // `rawTitle` and the gate that refuses a later cour has to be told what the line said.
    statedPart: releaseStatedPartAnyForm(fileName || rawTitle)
  }
  let titleOk =
    releaseMatchesTargetTitles(rawTitle, titles, matchOpts) ||
    (fileName && releaseMatchesTargetTitles(fileName, titles, matchOpts))
  // The headline was the franchise head every sibling season shares, and the row's own
  // tail names which sibling it is. If that is not this entry, the head matched a
  // container. Runs before the recovery paths below on purpose: the one that reads the
  // same tail (`releaseAliasNamesTarget`) is exact-equality, so a row this entry really
  // owns comes back through it and is never left refused by the veto.
  // A veto below (a sibling's or a later part's name) is the gate's own reading: no other proof overrides it.
  let titleVetoed = false
  if (titleOk && !seadex && releaseAliasNamesSibling(fileName || rawTitle, rawTitle, titles)) {
    titleOk = false
    titleVetoed = true
  }
  // Same veto, for the sibling AniList files as this entry's title with a part number
  // glued on. That pair defeats every gate below — the titles contain one another, the
  // two entries share a season, and the part rules only fire when the target states a
  // part of its own, which the first cour never does.
  const namesPartSibling =
    releaseNamesPartSibling(fileName || rawTitle, titles) ||
    releaseNamesPartSibling(partSiblingComparisonLine(fileName || rawTitle), titles)
  // Standalone specials/films are themselves often numbered as Part N. Their frozen
  // absolute installment is positive ownership evidence, not a sibling contradiction.
  const partNamesTargetInstallment =
    Number(target.latestAired) <= 1 &&
    Number.isFinite(Number(target.absoluteEpisode)) &&
    Number(target.absoluteEpisode) > 1 &&
    Number(target.absoluteEpisode) === releasePartEarly
  // A row named only in the original script is still this show. `titles` is latin because
  // the queries have to be; the rows do not, and the ones that arrive named 镇魂街 or
  // みちるレスキュー! were being thrown away with nothing else to match on.
  if (!titleOk) {
    titleOk = releaseCarriesNativeTitle(fileName || rawTitle, target.nativeTitles)
  }
  // Complete franchise boxes carry pack vocabulary the title gate treats as a
  // different show (`Kara no Kyoukai Full Series` ≉ `Kara no Kyoukai`). Strip those
  // markers and retry so chapter-film targets can accept the box that holds them.
  //
  // Only for numbered installment films — the same precondition the Chapter/Movie
  // token block below carries. Without it the waiver degrades into a franchise-head
  // wildcard: any complete box claims any entry sharing its head, whether or not the
  // box holds it. `Detective Conan Movies 01-23` took `Haibara Ai Monogatari` (a
  // compilation special that is not a numbered Conan film), and `Otome wa Boku ni
  // Koishiteru [Complete]` — the 2006 TV run — took the 2020 `Mittsu no Kiraboshi` OVA.
  // A box only demonstrably contains a target that is an installment of it.
  const packAbs = Number(target.absoluteEpisode)
  const packTargetIsInstallment = Number(target.latestAired) <= 1 && Number.isFinite(packAbs) && packAbs > 1
  if (!titleOk && packTargetIsInstallment && isFranchiseCompleteMoviePack(fileName || rawTitle)) {
    const strippedRaw = stripFranchisePackMarkers(rawTitle)
    const strippedFile = stripFranchisePackMarkers(fileName || '')
    const heads = franchiseHeadTitles(titles)
    const packTitles = heads.length ? [...titles, ...heads] : titles
    titleOk =
      (!!strippedRaw && releaseMatchesTargetTitles(strippedRaw, packTitles, matchOpts)) ||
      (!!strippedFile && releaseMatchesTargetTitles(strippedFile, packTitles, matchOpts))
    // Short franchise heads (`Tamayura`, 8 letters) fail containment in
    // titlesLooselyMatch (<10). A complete pack that still carries the head as a
    // token is enough — the pack marker already says it holds every installment.
    if (!titleOk) {
      const hay = foldAlnum(`${strippedFile || ''} ${strippedRaw || ''}`)
      titleOk = packTitles.some((t) => {
        const k = foldAlnum(t)
        return k.length >= 8 && hay.includes(k)
      })
    }
  }
  // Chapter/Movie installment tokens left on the parsed title (`Kara no Kyoukai Chapter`
  // after anitomy takes the digit) likewise block franchise-head match. Only for
  // numbered installment films — TV must keep "Chapter" as real title text.
  {
    const absEarly = Number(target.absoluteEpisode)
    if (
      !titleOk &&
      Number(target.latestAired) <= 1 &&
      Number.isFinite(absEarly) &&
      absEarly > 1
    ) {
      const strippedRaw = stripFilmInstallmentMarkers(rawTitle)
      const strippedFile = stripFilmInstallmentMarkers(fileName || '')
      titleOk =
        (!!strippedRaw && releaseMatchesTargetTitles(strippedRaw, titles, matchOpts)) ||
        (!!strippedFile && releaseMatchesTargetTitles(strippedFile, titles, matchOpts))
    }
  }
  // Set when the release matched only as an extras pack of a parent series. Those packs
  // often carry the parent's franchise number as a fake episode (`Mob Psycho 100` → ep
  // 100) or no episode at all; the extras marker is what identifies them, not the digit.
  let extrasMatched = false

  // An OVA/Special is published under its parent series' name, either alone
  // ("Net-juu no Susume - Ova") or inside the season pack ("… S01 + OVA"), so the
  // release never carries the extra's own AniList title. Accept the parent name — but
  // only when the release itself says it holds an extra, or a plain episode of the
  // parent would satisfy an extras target.
  // Parent-plus-extra matching is only for AniList entries filed as extras. `Gaiden` is
  // also a normal spin-off word: Sword Oratoria is a 12-episode TV series, so its name
  // may yield a DanMachi parent but a `DanMachi S03 + OVA` pack is not Sword Oratoria.
  const targetAllowsExtrasParent = targetCanUseExtrasParent(target)
  // A one-entry extra often has no season in its own name. When its immediate AniList
  // parent mapping established one, that fact is strong enough to distinguish `S01 + OVA`
  // from `S02 + OVA` without narrowing the search query. Absent parent evidence remains
  // unknown on purpose — a guessed Season 1 would reject legitimate late-franchise OVAs.
  const directTargetSeason = Number(target.seasonHint)
  const parentExtraSeason = Number(target.extrasParentSeasonHint)
  const effectiveExtrasSeason = Number.isFinite(directTargetSeason) && directTargetSeason > 0
    ? directTargetSeason
    : Number.isFinite(parentExtraSeason) && parentExtraSeason > 0
      ? parentExtraSeason
      : null
  if (!titleOk && targetAllowsExtrasParent) {
    const parents = extrasParentTitles(titles)
    if (parents.length) {
      const line = `${fileName || ''} ${rawTitle || ''}`
      // Pack notes write "Specials", "OVAs", "Serie + Ova", and TVDB S00E01. A lone
      // "SP" token is too short to trust on its own inside a long scene name.
      // Kind-specific: a mini target must see mini/Specials, not a bare OVA pack
      // (Mob Psycho mini ≠ REIGEN OVA even though both live under the parent name).
      const kind = extrasKindFromTitles(titles)
      const declaresExtra = releaseMatchesExtrasKind(line, kind)
      if (declaresExtra) {
        titleOk =
          releaseMatchesExtrasParent(rawTitle, parents) ||
          (!!fileName && releaseMatchesExtrasParent(fileName, parents))
        if (titleOk) extrasMatched = true
      }
    }
  }

  // The mirror of the block above, and the reason it is not enough on its own.
  //
  // An extras entry's AniList name is the parent's name plus a marker word — `Kabukichou
  // Sherlock OVA`, `Munou na Nana: Mini Anime`, `Hyakushou Kizoku OVA`. That marker is
  // 3-4 characters against a 15-20 character parent name, which puts it under every
  // length threshold the title gate has: `titlesLooselyMatch` needs an 8-character
  // difference before it reads a trailing addition as meaningful, so a plain
  // `Kandagawa Jet Girls - 01` — an episode of the *TV series* — matches `Kandagawa JET
  // GIRLS OVA` outright and never reaches the parent branch above at all.
  //
  // So the extras marker has to be required, not merely accepted: the entry is an extra,
  // and a release that says nothing about holding one is the parent series. The kind
  // vocabulary is the same one the parent branch uses, which keeps this from becoming a
  // rule about short words in general — `Ghost in the Shell SAC` and `THE FIRST SLAM
  // DUNK` end in short tags too and are not extras of anything.
  //
  // Two exemptions, both reading facts the target already carries:
  //   - A TV-slot extra is *broadcast as* a numbered parent episode (Honzuki's OVA aired
  //     as episode 15), so its releases are named exactly like the parent's and carry no
  //     marker by design. `tvSlotEpisode` is precisely that fact.
  //   - SeaDex rows are keyed by AniList id, so their title text proves nothing either way.
  //
  // Placement: run only after every route to `titleOk` has had its say. Four recovery
  // rules sit below the primary gate; asking the extras question while only the primary
  // answer is known leaves those routes unguarded — a parent episode that fails the
  // primary gate and then recovers via an alias/inventory rule would skip this check.
  // Measured across the four coverage corpora the move is a no-op today; it ships with
  // the comma-head match-key fix because that is what closes the known false accept.

  // A franchise number *inside* the title costs the parser everything after it:
  // "Mob Psycho 100 Reigen Shirarezaru Kiseki no Reinouryokusha" parses as episode 100
  // of "Mob Psycho", so the title no longer matches and the episode is wrong by two
  // orders of magnitude at once. `numberBelongsToTitle` settles it from the target's own
  // titles — it only says yes when the release spells one of them out in full, number
  // included — and the episode side of the same mistake is undone further down using the
  // identical test. Erai-raws, FreakCrSuBuS and KiyoshiStar all carry this OVA and every
  // one of them was rejected as `no_match`.
  if (!titleOk && !seadex) {
    if (single != null && numberBelongsToTitle(fileName || rawTitle, titles, single)) {
      titleOk = true
    }
  }

  // The head the target's own title opens with (`Kino no Tabi` of `Kino no Tabi -the Beautiful World- the Animated Series`)
  // beside the target's own start year (`Kino no Tabi (2017)`): the year names this version of the head, unless another work
  // of that head related to it or answering to its names premiered that year too.
  if (!titleOk && !seadex) titleOk = headWithOwnYear(fileName || rawTitle, rawTitle, target)
  if (!titleOk && !seadex) titleOk = prequelNamedSeason(rawTitle, target)
  if (!titleOk && !seadex) titleOk = ownTitleOpening(rawTitle, target) || prequelNameNumbersOn(rawTitle, target, single, fileName || rawTitle, published)
  if (!titleOk && !seadex && !titleVetoed && !namesPartSibling) {
    titleOk = franchiseNameWithOwnSeason(fileName || rawTitle, rawTitle, target, single, published)
  }
  // A line the identity verifier proves is the target's, out while the key aired (a head its airing week places: `[HorribleSubs]
  // Magi - 05`) or a film's own title its film word splits (`Show Movie 20 - Subtitle`), passes the title gate as well; every
  // gate below still runs, and delivery verifies again. A season stated in `SxxEyy` must be the one TVDB files the key under,
  // with TVDB's own number for it, or one the target's own catalog names declare (`catalogOwnSeason`: `Ascendance of a Bookworm
  // S04E04` of `… Season 4`, which TVDB numbers on in its season 1); a season word or tag the verifier weighs (`Fairy Tail S2 -
  // 05`, the catalog's own `Season 2`).
  const bridgeSeason = seasonTokenFromReleaseTitle(fileName || rawTitle)
  if (!titleOk && !seadex && !titleVetoed && !namesPartSibling && (publishedWhileAiring(target, published, fileName || rawTitle) ||
      filmTypography(fileName || rawTitle, target) !== (fileName || rawTitle)) &&
      (!Number.isFinite(bridgeSeason) || !/(?:^|[^a-z0-9])S\d{1,2}[ ._-]?E\d/i.test(String(fileName || rawTitle).replace(/_/g, ' ')) ||
      (bridgeSeason === Number(target.mappedSeason) && single === Number(target.mappedEpisode)) ||
      (bridgeSeason > 1 && single === Number(target.nextEpisode) && catalogOwnSeason(target, bridgeSeason, single)))) {
    // Not on an alias other catalog works' titles open with too where the line's name runs on past it (`sharedOpening`: `Super
    // Robot Wars OG: The Animation - 05`, another work's title).
    const proof = verifyBenchmarkCandidate({ title: fileName || rawTitle, pubDate: opts.pubDate }, target)
    const head = foldAlnum(stripReleaseNoise(String(fileName || rawTitle).replace(/_/g, ' ')).split(/\s[-–—]\s*\d|\bS\d{1,2}E\d/i)[0])
    titleOk = proof.verdict === 'verified' && !(proof.matchedAlias && sharedOpening(proof.matchedAlias) && head.length > foldAlnum(proof.matchedAlias).length)
  }

  // Classic short anthologies list every film in parentheses; bare title match refuses
  // short names inside that long line, so recover when the inventory names this entry.
  if (!titleOk && !seadex && anthologyListsTargetTitle(fileName || rawTitle, titles)) {
    titleOk = true
  }

  // Web-rip groups publish under the streamer's English name and carry the entry's own
  // title as an alias tail — `… S01E16 … (Hokuto no Ken: Kenou-gun Zako-tachi no Banka
  // Part 2, Multi-Subs)`. Anitomy hands the title gate the headline only, so the row is
  // refused with the matching spelling written on it. Exact fold-equality against a full
  // target title, so a tail that merely lists the franchise cannot stand in for it.
  //
  // That exact identity also outranks the headline season tag: ToonsHub files Star Catch
  // Tiniping as `Catch! Teenieping S02` with `(Shooting Star Catch! Tiniping)` in the
  // tail. Wiki Star Catch is S5; the S02 is a container, not a claim about this work.
  const namedByAlias = !seadex && releaseAliasNamesTarget(fileName || rawTitle, titles)
  // Whether the headline *names this entry*, asked blind to the season tag it carries.
  //
  // Not `titleOk`: by this point the primary gate has already refused an `Attack on Titan
  // S03E01` headline against a season-1 target — on the season, which is the very thing the
  // waiver below is deciding — so reading `titleOk` here would answer the question with its
  // own conclusion. Anitomy hands back `rawTitle` with the season tag already stripped, so
  // a fold comparison against the entry's own names is exactly "is this headline this
  // work's name, whatever season it claims". Anitomy keeps the tag *in* the title
  // (`Attack on Titan S3`), so it comes off with `stripSeasonWords` first.
  //
  // Two ways a headline can name this entry, and both have to be asked.
  //
  // Exact first: the headline, minus its season words, folds to one of the entry's names.
  //
  // Then the shape Judas writes — `Shingeki no Kyojin (Attack on Titan) (Season 3)`, both of
  // the entry's names in one headline. No single fold matches that, so the waiver stayed open
  // on the most popular entries in the library (418 rows, 109 entries, reaching rank 1). A
  // headline carrying **two distinct names of this entry** is naming the work outright, and
  // its season tag is a claim about the work rather than a container label.
  //
  // Deliberately not a parenthetical-stripping ladder, which was the first attempt: stripping
  // `Fairy Tail (2014) | Fairy Tail S2` down to bare `Fairy Tail` matches the franchise head,
  // and that headline is precisely the container case the waiver exists for — the entry's own
  // year-disambiguated name is the season-free half. Requiring two *distinct* names keeps the
  // year form on one side and the head on the other, so it stays waived.
  const headlineNamesTarget = (() => {
    const body = stripSeasonWords(rawTitle || '').body
    const own = new Set()
    for (const t of titles || []) {
      const k = foldAlnum(stripSeasonWords(String(t || '')).body)
      if (k.length >= 6) own.add(k)
    }
    if (!own.size) return false
    const bodyKey = foldAlnum(body)
    if (own.has(bodyKey)) return true
    // …and when the headline is this entry's own name *followed by a sequel's subtitle*.
    // AniList files `Nanatsu no Taizai: Fundo no Shinpan` as a separate work, so a release
    // headlined `Nanatsu no Taizai - Fundo no Shinpan Season 5` has named the franchise this
    // entry heads and then said which season of it this is. The tail alias repeating the
    // head's name in another language adds nothing the headline did not already say, so it
    // cannot be the thing that carries the identity. Measured as the largest remaining source
    // of wrong-season accepts on the head population, reaching rank 23 (`Re ZERO - Starting
    // Life in Another World S04`, `Shokugeki no Souma: Shin no Sara S4`, `DanMachi (S03+OVA)`).
    //
    // Prefix, deliberately, rather than substring: the waiver's own motivating case is a
    // *suffix* — `Catch! Teenieping` sits inside `Star Catch! Teenieping` — and there the
    // headline genuinely is a different, umbrella work that has to yield to the alias.
    for (const k of own) {
      if (bodyKey.length > k.length && bodyKey.startsWith(k)) return true
    }
    const segments = String(body).split(/[()|\[\]]+/).map((seg) => foldAlnum(stripSeasonWords(seg).body))
    const named = new Set(segments.filter((seg) => seg.length >= 6 && own.has(seg)))
    return named.size >= 2
  })()
  if (!titleOk && namedByAlias) titleOk = true
  // Waive a headline S0N only when the matching alias names this work and does not
  // itself declare a season (Star Catch Tiniping in parens, ToonsHub S02). An alias
  // that *does* declare a season (`Jiu Cang Miao Wo Season 2.5`) still has to agree
  // with the file's S03 / S02 tag.
  //
  // …and only when the alias is *doing work the headline could not*. Measured: this waiver
  // was the second-largest source of wrong-season accepts on the mal-top head population —
  // 545 rows across 151 entries, reaching rank 1. `[LostYears] Attack on Titan S03E01 (38)
  // … (Shingeki no Kyojin)` carries the franchise's romaji name in the tail; that alias
  // folds to the season-1 entry's title, declares no season, and so switched off a
  // perfectly good `S03` tag. The season-3 episode was then handed to a season-1 request.
  //
  // The discriminator is whether the headline is this entry's own name. For Tiniping the
  // headline (`Catch! Teenieping`) is the franchise umbrella, not the Star Catch entry —
  // only the parenthetical names it, so the alias carries the identity and the container
  // tag must yield to it. For Attack on Titan the headline *is* one of the entry's names
  // and the tail is the same name in the other language: it adds nothing, so it cannot
  // overrule the one piece of season evidence the release actually states.
  // …and only when the headline is a *related* work. The waiver reads a headline that does not
  // name this entry as a container the alias has to overrule, but `[Sylvar] WIND BREAKER Season
  // 2 … | Gakuen Mokushiroku: HIGHSCHOOL OF THE DEAD` is no container of Highschool of the
  // Dead: it is an unrelated show, and it carries this entry's romaji name only because Sylvar
  // appends `| <romaji>` to every release it posts. The sibling row `[Sylvar] High School of
  // the Dead Season 1 … | Gakuen Mokushiroku` is the one that actually belongs here.
  //
  // A genuine container shares vocabulary with the work it umbrellas — `Catch! Teenieping`
  // over `Star Catch! Teenieping`, `Fairy Tail` over `Fairy Tail (2014)`. An unrelated headline
  // shares none, which separates the two without needing to know the franchise tree.
  // Withdrawn only on positive evidence of unrelatedness, never on absence of evidence.
  const headlineLooksUnrelated = (() => {
    const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4)
    const head = new Set(words(stripSeasonWords(rawTitle || '').body))
    // Only latin words compare this way. A CJK headline — `物語シリーズ セカンドシーズン 猫物語
    // (白) 第一巻` for Monogatari Series: Second Season — tokenises to nothing at all, and
    // reading "no shared words" as "unrelated" there refused the one BDMV that is the entry.
    if (!head.size) return false
    for (const t of titles || []) {
      for (const w of words(stripSeasonWords(String(t || '')).body)) if (head.has(w)) return false
    }
    return true
  })()
  const aliasOwnsSeason =
    namedByAlias &&
    !headlineNamesTarget &&
    !headlineLooksUnrelated &&
    matchingAliasDeclaresSeason(fileName || rawTitle, titles) == null

  // English specials brand without the "Specials" marker: `Smash Hit!` for
  // `Smash Hit Specials`. Only unnumbered packs — a numbered `Smash Hit! - 01` is the
  // parent TV series and stays refused by the bare-extras-parent guard below.
  // Full-run `Batch` / `Complete` lines without an extras marker are the parent too.
  if (!titleOk && !seadex) {
    const kind = extrasKindFromTitles(titles)
    const epField = parseEpisodeField(parsed.episodeNumber)
    const line = `${fileName || ''} ${rawTitle || ''}`
    if (
      kind === 'special' &&
      epField.single == null &&
      epField.lo == null &&
      !/\b(?:batch|complete|intégrale|integral)\b/i.test(line)
    ) {
      const relKey = foldAlnum(rawTitle || '') || foldAlnum(latinMatchForm(fileName || '') || '')
      if (relKey) {
        for (const t of titles) {
          const m = String(t || '').trim().match(/^(.+?)\s+Specials?\s*$/i)
          if (!m) continue
          if (foldAlnum(m[1]) === relKey) {
            titleOk = true
            extrasMatched = true
            break
          }
        }
      }
    }
  }

  if (titleOk && !extrasMatched && !seadex) {
    const tvSlot = Number(target.tvSlotEpisode)
    if (
      !(Number.isFinite(tvSlot) && tvSlot > 1) &&
      releaseIsBareExtrasParent(rawTitle, fileName, titles, parseEpisodeField(parsed.episodeNumber))
    ) {
      return { ok: false, reason: 'no_match' }
    }
  }

  // Title already matched the extras entry itself (`2.43 … Mini Anime` bookends, or an
  // OVA-tagged short name), but the extras-parent branch above only runs when the primary
  // gate fails — so `extrasMatched` stayed false and the episode gates then refused the
  // unnumbered pack. An extras-kind release with no episode number *is* the pack.
  if (titleOk && !extrasMatched && !seadex) {
    const kind = extrasKindFromTitles(titles)
    const line = `${fileName || ''} ${rawTitle || ''}`
    if (kind && releaseMatchesExtrasKind(line, kind)) {
      const epField = parseEpisodeField(parsed.episodeNumber)
      if (epField.single == null && epField.lo == null) extrasMatched = true
    }
  }

  // Brackets conventionally name the release group, but explicit work semantics inside one
  // cannot disappear before unattended selection. A direct relation makes short qualifiers
  // such as `[Kai]` affirmative sibling evidence; ordinary `[Kai]` group tags remain neutral.
  if (titleOk) {
    const bracketConflict = bracketedWorkConflict(fileName || rawTitle, target)
    if (bracketConflict) return { ok: false, reason: bracketConflict }
  }

  // Part/Cour identity is symmetric once the target states it: Part 2 cannot satisfy Part 1
  // any more than Part 1 can satisfy Part 2. Episode-addressed rows do not waive an explicit
  // contradiction, just as they do not waive a release's explicit wrong season.
  if (
    Number.isFinite(wantPart) && wantPart > 0 &&
    Number.isFinite(releasePartEarly) && releasePartEarly > 0 &&
    releasePartEarly !== wantPart
  ) {
    return { ok: false, reason: 'no_match' }
  }
  if (titleOk && !seadex && namesPartSibling && !partNamesTargetInstallment) {
    return { ok: false, reason: 'no_match' }
  }

  // A release that carries only a literal alias shared with a relation cannot be credited to
  // either entry. The source title matcher is deliberately broad for discovery; AutoGrab must
  // wait for a target-specific spelling rather than silently assigning a parent/sibling file.
  // Unless, for a single episode, the week it went out places it: the target's episode aired then and no other work of the name could
  // have (`weeklyAiringDoubt`); or, a broadcast release stating no season, nor a part or cour in its name (no disc rip, which a week
  // cannot date), the identity verifier proves the name the target's, every other work answering to it set aside. A stated installment
  // (`Show? Cour 1 - 01`) is one the shared name's other works may hold as well; a part in the episode's title (`- 06 - Song, Part 2`) is none.
  // A torrent stating no episode and named as no single video (`Show (01-13)`, `Show (BD 720p)`) is left to the manifest
  // verifier: its files' own names and its count (`countClosedPack`) settle which work of the shared name it holds, or none.
  const lineSeason = seasonTokenFromReleaseTitle(fileName || rawTitle) ?? null
  const packLine = single == null && !isVideoFilePath(fileName || rawTitle)
  if (titleOk && !extrasMatched && !seadex && !packLine && releaseOnlyNamesSharedRelatedAlias(fileName || rawTitle, target, single, published) &&
      (single == null || (weeklyAiringDoubt(target, { lines: [fileName || rawTitle], episode: single, season: lineSeason }, published) != null &&
        (lineSeason != null || releaseStatedPartAnyForm(releaseTitlePrefix(fileName || rawTitle)) != null || discSourced(fileName || rawTitle) ||
          verifyBenchmarkCandidate({ title: fileName || rawTitle, pubDate: opts.pubDate }, target).verdict !== 'verified')))) {
    return { ok: false, reason: 'shared_relation_alias' }
  }

  // `One Piece` is both the TV series and the shared head of separately catalogued films.
  // The title matcher correctly keeps that head broad for discovery, but AutoGrab must not
  // turn a literal sibling identity (`One Piece (Movie)`) into TV episode 1. Direct AniList
  // relation titles make that distinction affirmative rather than guessed. A collection that
  // also states normal-series coverage remains eligible; its selected file is still checked
  // by the delivery layer before it can be marked ready.
  if (titleOk && !seadex) {
    const literalTitles = (target.rawSearchTitles?.length ? target.rawSearchTitles : titles).filter(Boolean)
    const identityKey = title => foldAlnum(stripReleaseNoise(title).replace(/^the\s+/i, ''))
    // A title is owned as written too: the noise parser reads `Gintama - 3-nen …`'s ` - 3` as an episode.
    const ownedNames = new Set(literalTitles.flatMap(title => [identityKey(title), foldAlnum(String(title).replace(/^the\s+/i, ''))]).filter(key => key.length >= 4))
    const whole = fileName || rawTitle
    for (const segment of [whole, ...releaseAliasSegments(whole)]) {
      // The whole line without its alias groups, each read on its own (`… S02E02 (Solo Leveling Season 2: Arise …)`).
      const line = stripReleaseNoise(segment === whole ? segment.replace(/\([^()]{2,}\)/g, ' ') : segment).trim()
      const qualified = /^([^:：]+)[:：]\s*(.+)$/.exec(line)
      if (!qualified || /\|/.test(qualified[1]) || ownedNames.has(identityKey(line)) ||
          ['MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'].includes(String(target.format || '').toUpperCase())) continue
      // `Sin: Nanatsu no Taizai` names a different title from `Nanatsu no Taizai`.
      // A known bilingual alias (`English Title: Japanese Title`) remains valid;
      // technical/group prefixes have already been removed by the noise parser.
      if (ownedNames.has(identityKey(qualified[2])) && !ownedNames.has(identityKey(qualified[1]))) {
        return { ok: false, reason: 'no_match' }
      }
    }
    const sibling = namedRelatedSibling(fileName || rawTitle, target,
      { season: seasonTokenFromReleaseTitle(fileName || rawTitle), episode: single, published })
    // A sibling's own episode range is not coverage of the parent. Remove its
    // literal name before looking for a separately named target in a collection.
    const line = fileName || rawTitle
    const targetKeys = [...new Set([...(target.rawSearchTitles || []), ...titles].map(foldAlnum).filter(Boolean))]
    const withoutSibling = sibling ? (sibling.titles || []).map(foldAlnum)
      .filter(key => key && !targetKeys.some(title => title.includes(key)))
      .sort((a, b) => b.length - a.length)
      .reduce((text, key) => text.split(key).join(' '), foldAlnum(line)) : ''
    const separatelyNamesTarget = sibling && targetKeys.some(title => title.length >= 4 && withoutSibling.includes(title))
    // A film collection can share its franchise name with explicit TV coverage.
    // A serial sibling plus its own OVAs cannot borrow this exception.
    const formatCollection = ['MOVIE', 'OVA', 'SPECIAL'].includes(String(sibling?.format || '').toUpperCase()) &&
      /[+&]/.test(line) && /\b(?:movies?|ovas?|specials?)\b/i.test(line)
    // A bundle naming the target and, joined after it, the sibling (`Show [BD] + Show (Note)`) holds both works: the
    // delivered file must prove the target on its own (the benchmark verifier's `multiSeasonPackCoversTarget`).
    const [lead, joined, ...more] = String(line).split(/\s\+\s/)
    const bundle = separatelyNamesTarget && joined != null && !more.length &&
      targetKeys.some(title => title.length >= 4 && foldAlnum(lead).includes(title)) &&
      (sibling.titles || []).some(title => foldAlnum(title).length >= 4 && foldAlnum(joined).includes(foldAlnum(title)))
    if (sibling && !bundle && !((separatelyNamesTarget || formatCollection) && releaseAlsoCarriesTargetSeries(line, target))) {
      return { ok: false, reason: 'wrong_sibling' }
    }
  }

  // Movie numbering is not TV episode numbering. This must also work without a
  // direct movie relation in the target snapshot; mixed series packs remain eligible.
  if (titleOk && ['TV', 'TV_SHORT'].includes(String(target?.format || '').toUpperCase())) {
    const line = fileName || rawTitle
    const ownTitles = [...(target.rawSearchTitles || []), ...titles]
    if (/\b(?:movies?|films?)\b/i.test(stripReleaseNoise(line)) &&
        !ownTitles.some((title) => /\b(?:movies?|films?)\b/i.test(title)) &&
        !releaseAlsoCarriesTargetSeries(line, target)) {
      return { ok: false, reason: 'movie_for_tv_target' }
    }
  }
  // A later named arc may be absent from the immediate relation list. Never let a
  // parent-title prefix alone swallow an explicit, unowned arc subtitle.
  if (titleOk) {
    const headline = stripReleaseNoise(String(fileName || rawTitle).split('|')[0])
      .replace(/\s[-–—]\s*\d{1,3}(?:v\d+)?\s*$/i, '').trim()
    if (unownedNamedArc(headline, [...(target.rawSearchTitles || []), ...titles])) return { ok: false, reason: 'wrong_named_arc' }
  }

  // SeaDex rows are keyed by AniList id directly — allow a missing/weak title parse.
  if (!titleOk && !seadex) return { ok: false, reason: 'no_match' }

  // Creditless OP/ED / PV / menu singles parse as episode NCED 01 and look like the
  // wanted TV episode. File selection already skips them inside packs; the release
  // title itself must refuse them too — including SeaDex-best rows (live HxH 2011
  // NCED 01v2 for ep 1). Season packs that merely *list* NCED among extras stay.
  // Targets whose own AniList name is the junk word (Puzzle & Dragons CM) keep theirs.
  {
    const releaseLine = fileName || rawTitle
    if (isDedicatedJunkExtraTitle(releaseLine) && !targetClaimsJunkExtraWord(titles)) {
      return { ok: false, reason: 'junk_extra' }
    }
  }

  // An alternate cut can merge/reorder TV episodes while retaining the same catalog id.
  // Reject its listing before staging, including curated rows. An explicit collection
  // containing the original/broadcast version can still reach the per-file selector.
  if (['TV', 'TV_SHORT'].includes(String(target.format || '').toUpperCase())) {
    const cut = /\b(?:director['’]?s?[\s._-]+cut|re[\s._-]*edit(?:ed)?|shin[\s._-]+henshuu?[\s._-]*ban)\b/i
    const ownsCut = [...titles, ...(target.rawSearchTitles || [])].some(title => cut.test(String(title)))
    const line = String(fileName || rawTitle).replace(/^\s*\[[^\]]+\]/, ' ')
    const includesOriginal = /\b(?:original|broadcast|tv)[\s._-]+(?:cut|version)\b\s*(?:\+|&|and)\s*/i.test(line) ||
      /(?:\+|&|and)\s*(?:original|broadcast|tv)[\s._-]+(?:cut|version)\b/i.test(line)
    if (!ownsCut && cut.test(line) && !includesOriginal) return { ok: false, reason: 'alternate_cut' }
  }

  // SeaDex rows are curated by AniList id, so the title-only derivative and era checks do
  // not apply to them.
  if (!seadex) {
    // An explicit spin-off is a separate entry even when the frozen relation graph
    // omits it. Scene dots and underscores are word separators, too. A target
    // whose own catalog title claims that qualifier remains eligible.
    const spinOffMarker = /\bspin[\s._-]*off\b/i
    const ownsSpinOff = [...titles, ...(target.rawSearchTitles || [])].some(title => spinOffMarker.test(title))
    if (!ownsSpinOff && [fileName, rawTitle].some(title =>
      spinOffMarker.test(String(title || '').replace(/^\s*\[[^\]]+\]/, ' ')))) {
      return { ok: false, reason: 'derivative_work' }
    }
    // A fan re-dub is a different work wearing the show's whole name, and its marker can
    // sit anywhere on the row: inside the parsed title (`Hellsing Ultimate Abridged`) or
    // in a bracket anitomy strips before the title gate ever sees it (`[TaruCha
    // Productions] Minami-Ke 01 [FANDUB]`). `releaseMatchesTargetTitles` is asked about one
    // spelling at a time and accepts on either, so a marker only the *other* spelling
    // carries survives it — the veto has to be put to the whole line as well.
    //
    // Its own reason code rather than `no_match`, because the two want opposite treatment
    // downstream: a title that simply did not match is noise, while this one is a real
    // release of a real thing that is merely not the tracked entry — AutoGrab must not
    // commit to it unattended, but the modal still shows it, since someone choosing by
    // hand may well want exactly that (or a bundle that carries the re-dub alongside the
    // genuine episodes).
    const derivative =
      unaccountedDerivativeMarker(fileName || '', titles) ||
      unaccountedDerivativeMarker(rawTitle || '', titles)
    if (derivative) return { ok: false, reason: 'derivative_work' }
    // The release states its own production year (`Doraemon (2005)`, `Ghost in the
    // Shell 1995`) and it contradicts the target's — measured live on real Nyaa
    // uploads: `[Ommex] Doraemon (2005) Episode 926` satisfied a 1973 Doraemon target.
    //
    // Continuous-cour donghua are the exception: AniList stamps each cour with its own
    // year while groups keep numbering from the first, so a 2021-dated pack of episodes
    // 56–60 of a 2024-stamped season-5 target is the same production, not a remake.
    {
      const epFieldForYear = parseEpisodeField(parsed.episodeNumber)
      if (
        releaseYearContradictsTarget(parsed.raw?.anime_year, target) &&
        !releaseContinuesFranchiseNumbering(epFieldForYear, target) &&
        !yearNamesOwnLine(target, parsed.raw?.anime_year, { season: seasonTokenFromReleaseTitle(fileName || rawTitle), episode: epFieldForYear.single })
      ) {
        return { ok: false, reason: 'release_year_mismatch' }
      }
    }
  }

  // An extras pack of the parent series is the release. Accept before the season/episode
  // gates invent a conflict out of the parent's franchise number (`Mob Psycho 100` → ep
  // 100) or a pack season tag that does not apply to the OVA entry.
  //
  // Do not require `allowsSoftPackFallback`: dedicated "Specials" / "mini" packs fail
  // `looksLikeWholeSeriesRelease` because "Specials" is itself an extras veto word, and
  // they rarely say "batch"/"01-06". The kind + parent match already identifies them.
  //
  // …but only while the release does not say *which* extra it is. AniList numbers extras one
  // entry per installment, and accepting on kind alone let each of them take all the others:
  // `HELLSING OVA` (wanting the first) took `Hellsing Ultimate OVA III`, `OVA II` and `OVA X`,
  // and `Shingeki no Kyojin Gaiden: Kuinaki` took `OAD - 06` and `OAD - 07`. 213 rows across
  // 20 entries on the mal-top head.
  //
  // A stated index that is not the wanted one drops the shortcut rather than refusing
  // outright — the ordinary gates below still get their say, so this can only ever be as
  // strict as they are. An unnumbered extras pack (`Kandagawa JET GIRLS OVA`) is untouched,
  // which is the case the shortcut was written for.
  //
  // …and the same for a stated *season*, which is the other half of the same fact. AniList
  // files one extras entry per season, so `Yuru Camp△ SEASON 2 OVA` and `SEASON 3 OVA` are
  // different entries, and a pack that names a season is naming which of them it carries.
  // Without this the season 2 entry took `Season S1 + Movie + OVAs` and `Season S3 + OVAs`,
  // the season 3 entry took both the others, and `Hyakushou Kizoku 2nd Season OVA` took the
  // 3rd season's pack.
  //
  // Only when the entry declares a season of its own. Most extras entries do not — their name
  // is the parent's name plus a marker — and for those the season a pack states is not
  // evidence about this entry either way. Reading a silent name as "season 1" would be a
  // guess, and a wrong one often enough to matter: `Kaguya-sama … Zunousen OVA` spells the
  // season 1 title but hangs off season 2, where all eleven of its recorded releases say S2.
  //
  // When the entry does declare one, this rule never disagreed with the parent AniList
  // records for it — 9 of 9 rows across the audited corpora.
  //
  // When the release declares a season, it must match the target (default S1).
  // Prevents "Dr. Stone S4 - 01" from satisfying season-1 Dr. STONE.
  // Explicit matching Part/Cour on cour-2+ targets is more specific than S# drift.
  const parsedSeason = Number(parsed.animeSeason || parsed.raw?.anime_season)
  // Anitomy keeps a bare scene-style `S3` in the title (e.g. `Bakuman_S3_-_01`)
  // rather than lifting it to `animeSeason`, and the heuristic reader deliberately does
  // not read that form. It is nevertheless an explicit claim, so make the token reader
  // the final fallback for the season gate itself, not merely for its exemptions below.
  const statedSeasonToken = seasonTokenFromReleaseTitle(fileName || rawTitle)
  const sxeOnTheLine = (() => {
    const raw = String(fileName || rawTitle || '')
    const m = raw.match(/(?:^|[^A-Za-z0-9])S(\d{1,2})E\d{1,3}(?![0-9])/i)
    if (!m) return null
    const n = Number(m[1])
    return Number.isFinite(n) && n > 0 ? n : null
  })()
  let releaseSeason = Number.isFinite(parsedSeason) && parsedSeason > 0
    ? parsedSeason
    : releaseSeasonFromTitle(fileName || rawTitle)
  if (!(Number.isFinite(releaseSeason) && releaseSeason > 0) && Number.isFinite(statedSeasonToken) && statedSeasonToken > 0) {
    releaseSeason = statedSeasonToken
  }
  // Anitomy rewrites a headline `SxxEyy` to the parenthetical's "Nth Season" when both
  // are present. `Classroom of the Elite S04E01 Assassin From the White Room … (… 2nd
  // Season)` parses as season 2, and `Re ZERO … S03E01 Theatrical Malice … (… 2nd Season
  // Part 2)` the same way. Those episode titles are season 4 and season 3; the tail is a
  // stale alias. Only `SxxEyy` is trusted here — a worded "Season 2" in `(Includes season
  // 2)` must not outrank a headline `S01` on a box that still holds season 1.
  if (
    Number.isFinite(sxeOnTheLine) && sxeOnTheLine > 0 &&
    Number.isFinite(releaseSeason) && releaseSeason > 0 &&
    sxeOnTheLine > releaseSeason
  ) {
    releaseSeason = sxeOnTheLine
  }
  // A multi-season pack ("S1 + S2 + OVA + Movie") declares several seasons at once and
  // holds the wanted episode inside one of them, so a single-season comparison throws
  // away a release that genuinely contains it.
  const span = releaseSeasonSpan(fileName || rawTitle)
  //
  // A pack that spans several seasons is not naming one of them, and it plausibly carries
  // every extras entry the franchise has, so this abstains rather than testing containment:
  // ani.zip numbers extras among the seasons and hands them numbers no pack could span —
  // `High School DxD OAD` arrives with `seasonHint` 15 on a four-season franchise, and
  // `High School DxD S1 - S4 + OVAs + Specials` genuinely holds it.
  const extrasSeason = effectiveExtrasSeason
  const packNamesAnotherSeason =
    !span &&
    Number.isFinite(extrasSeason) &&
    extrasSeason > 0 &&
    Number.isFinite(releaseSeason) &&
    releaseSeason > 0 &&
    releaseSeason !== extrasSeason
  const statedExtra = extraInstallmentNumber(fileName || rawTitle || '')
  const wantedExtra = Number(target.nextEpisode) || 1
  if (
    extrasMatched &&
    !(statedExtra != null && statedExtra !== wantedExtra) &&
    !packNamesAnotherSeason
  ) {
    if (opts.trace) opts.trace.episodeVia = 'extras_pack_accept'
    return { ok: true, episode: Number.isFinite(Number(target.nextEpisode)) ? Number(target.nextEpisode) : 1 }
  }

  // TVDB season-zero (S00E##) numbers the franchise extras slot. Once the release title
  // already identified this single-entry OVA/Special, that slot is not AniList episode N
  // of the entry — uba ships "S00E02 - OVA 2: The Rikka Wars" for the Ren OVA.
  const seasonZeroLine = `${fileName || ''} ${rawTitle || ''}`
  // A complete TV pack can list a bonus S00E01 alongside its real S01E01-E12 files.
  // That is not a season-zero release; it still belongs to the normal TV target. The
  // exclusion below is only for a line whose sole stated season/episode form is S00E##.
  const hasPositiveSeasonEpisode = /\bS(?:0?[1-9]|[1-9]\d)\s*(?:E|[-–—:]\s*(?:E(?:P(?:ISODE)?)?\.?\s*)?)\d{1,3}\b/i.test(seasonZeroLine)
  const seasonZero =
    (Number(parsed.animeSeason || parsed.raw?.anime_season) === 0 ||
      /\bS00E\d{1,3}\b/i.test(seasonZeroLine)) &&
    !hasPositiveSeasonEpisode
  // Season zero is TVDB's extras slot. A normal TV/movie target reaching the ordinary
  // episode gate below would otherwise accept `S00E01` as its own episode 1. SeaDex is
  // id-addressed and remains the intentional exception.
  if (seasonZero && !targetAllowsExtrasParent && !seadex) {
    return { ok: false, reason: 'wrong_episode' }
  }
  if (seasonZero && targetAllowsExtrasParent && Number(target.latestAired) <= 1) {
    return {
      ok: true,
      episode: Number.isFinite(Number(target.nextEpisode)) ? Number(target.nextEpisode) : 1
    }
  }

  const wantSeason = targetAllowsExtrasParent
    ? effectiveExtrasSeason
    : Number(target.seasonHint)
  const want = Number.isFinite(wantSeason) && wantSeason > 0 ? wantSeason : 1
  const partAligned =
    wantPart != null &&
    wantPart > 1 &&
    Number.isFinite(releasePartEarly) &&
    releasePartEarly === wantPart
  // AniList often labels a cour as "Part 2" with no seasonHint, while groups ship it as
  // `S02` / `2nd Season` (Liang Bu Yi Part 2 → "No Doubt in Us S02"). When the target has
  // no separate season number of its own, that S{n} *is* the Part index — treating it as a
  // foreign season refused the only releases of the cour. Leave alone when seasonHint is a
  // real competing fact (Dr. Stone Season 3 Part 2 must not accept bare S2).
  const seasonStandsInForPart =
    wantPart != null &&
    wantPart > 1 &&
    Number.isFinite(releaseSeason) &&
    releaseSeason === wantPart &&
    !(Number.isFinite(wantSeason) && wantSeason > 1 && wantSeason !== wantPart)
  const spanCoversTarget = !!span && want >= span.lo && want <= span.hi
  // `episodeIdMatched` exists to tolerate *numbering* drift on id-addressed rows — an
  // AniDB eid pins the episode, so a release counting differently is still the right
  // file. It must not extend to the wrong season. An explicit `S01`/`S02` token that the
  // parser lifted into `animeSeason` is unambiguous, and a season-1 pack cannot contain a
  // season-2 episode however the episodes are numbered. Observed on KonoSuba: AnimeTosho
  // offered "KonoSuba … S01 … (Season 1 + OVA)" for the season 2 target and it was taken.
  // The heuristic reading of a season out of the title text keeps the escape hatch, since
  // that one does misfire on odd titles.
  const seasonIsExplicit = Number.isFinite(parsedSeason) && parsedSeason > 0
  // `partAligned` waives the season check because some groups label what AniList calls a
  // season as "Part N" — there the season reading is really a part number and overriding
  // it is right. But when the release *declares* its season in words, the two are separate
  // facts and both must hold: "Season 1 Part 2" is not "Season 2 Part 2". Without this,
  // matching part numbers let a season 1 pack satisfy the Mushoku Tensei S2 Part 2 target.
  const declaredSeason = explicitSeasonFromTitle(fileName || rawTitle)
  const releaseDeclaresSeason = Number.isFinite(declaredSeason) && declaredSeason > 0
  // …and the same in the form the scene actually writes, which is the token rather than the
  // word. `[Reaktor] Attack on Titan - S03 Part 2` states its season as plainly as any
  // sentence does, and reading only the word let a season-3 part-2 pack satisfy the Final
  // Season Part 2 target — the exact shape the paragraph above says must be refused.
  const releaseStatesSeason =
    releaseDeclaresSeason || (Number.isFinite(statedSeasonToken) && statedSeasonToken > 0)
  // `Combattler V` / similar: the Roman numeral is the show's name, not season 5. When
  // the target title carries the same Roman, a season reading drawn only from it is noise.
  // Same for Arabic title-identity digits: `Macross 7` / `Wild 7` are not Season 7.
  const romanIsName = romanSeasonIsTitleIdentity(fileName || rawTitle, titles)
  const arabicIsName = arabicSeasonIsTitleIdentity(fileName || rawTitle, titles, releaseSeason)
  const brandDigitIsName = compoundBrandDigitIsTitleIdentity(
    fileName || rawTitle,
    titles,
    releaseSeason
  )
  // The same waiver the *episode* side of this mistake already applies (see
  // `numberBelongsToTitle` above), asked about the digit the season reader lifted.
  // `Teekyuu 4 Specials` is an AniList entry whose own name carries the 4; reading that
  // as "season 4" made a season-1 default refuse the entry's only release — the show's
  // own name used as evidence against it. The two identity helpers below decide from the
  // digit's *position* (trailing, short head), so a franchise number sitting mid-title
  // is invisible to them; this one decides from the evidence instead — some target title
  // owns the number as a word, and the release spells that whole title out, number
  // included. A release naming a *different* installment fails it and stays rejected.
  const seasonDigitIsName = numberBelongsToTitle(fileName || rawTitle, titles, releaseSeason) ||
    numberedNameOpensOwnTitle(fileName || rawTitle, target, releaseSeason, published)
  // Numbered installment films / single-entry ONA parts: ani.zip stamps `absoluteEpisode`
  // with the installment index, and donghua groups name that same index as `第N部` /
  // `Season N` / `Ⅱ`. The season reader lifts it correctly; comparing it against the
  // defaulted want=1 then rejects the only release of the entry (Lie Yang Tiandao II —
  // `[GM-Team][国漫][烈阳天道 第2部][The Rule of Burning Sun Ⅱ][Movie]`). The release's
  // "season" *is* the installment index.
  const absInstallment = Number(target.absoluteEpisode)
  const seasonNamesInstallment =
    Number.isFinite(releaseSeason) &&
    releaseSeason > 1 &&
    Number.isFinite(absInstallment) &&
    absInstallment === releaseSeason
  // A standalone film / OVA / special has no season, so `want` here is the default 1 rather
  // than a fact about the target — and the release states the *franchise's* season, which is
  // a fact about something else. Two different questions; comparing them rejects the only
  // release there is.
  //
  // …but "this target has no season of its own" does not license "accept any season". The
  // waiver fires for every MOVIE / SPECIAL / OVA / ONA with one episode, which is the shape
  // of every side entry in a franchise — and those are exactly the entries whose queries
  // flood with the parent's TV run. Measured as the largest single source of wrong-season
  // accepts: 754 rows across 49 entries on the mal-top head, 1,927 across 99 on the non-TV
  // tail. `Dragon Ball Z: Ora no Gohan wo Kaese!!` took 258 bad rows of 403 accepted.
  //
  // A release that states a season *and* a numbered episode inside it is a series episode,
  // not this film — whatever numbering the film lacks. `S13E00` keeps the waiver, which is
  // the case it was written for (`Star Blazers … S13E00 … Chronicle 2202` is a standalone
  // film filed beside its parent series); `S03 - 45` does not.
  // …and the digit has to actually be an episode. `[Hudie] Digimon Adventure 02 THE
  // BEGINNING (BD)` states `02` as a word of the film's own name, and reading it as an
  // episode withdrew the waiver from the one release that *is* the entry. Same shape as
  // `Tenioha! 2`. `numberBelongsToTitle` is the question already asked of the season digit
  // two branches down; asked here of the episode digit it separates the two cleanly.
  const releaseStatesItsOwnEpisode = (() => {
    const f = parseEpisodeField(parsed.episodeNumber)
    const n = f.single != null ? f.single : f.lo
    if (n == null || n < 1) return false
    return !numberBelongsToTitle(fileName || rawTitle, titles, n)
  })()
  const noOwnNumbering = targetHasNoNumberingOfItsOwn(target)
  // Narrowed **for the season gate only**. `noOwnNumbering` is also the last-resort episode
  // waiver at the end of this function, where it answers a different question — "this entry
  // has one thing in it, so a number on the release belongs to the franchise's numbering".
  // Narrowing the shared variable withdrew that too and refused `[Hudie] Digimon Adventure
  // 02 THE BEGINNING (BD)`, whose `02` anitomy reads as an episode and whose title carries
  // no season at all, so the season gate was never the branch refusing it.
  //
  // …and a release that *spells out* a season is naming a TV season, which a standalone film
  // is not. This was the last large source of bad accepts on the head: 360 rows across 38
  // entries. `Kimetsu no Yaiba: Mugen Ressha-hen` — one episode, no season of its own — took
  // every season pack of the parent run: `(Season 2 Part 01)`, `(Season 4)`, `S3 -
  // Entertainment District`, `S5 - Hashira Training Arc`. None carries an episode number, so
  // the episode guard above never engaged.
  //
  // Keyed on what the release *states*, not on the heuristic season reading: a digit inferred
  // from a trailing numeral or from a Roman numeral in the name is exactly the noise this
  // waiver exists to absorb, while a stated season is a deliberate act by the group.
  //
  // The first cut read only the word — `Season 2`, `S02E04` — and so missed how the scene
  // actually writes it. `Kimetsu no Yaiba S02`, `Sailor Moon Crystal S03`, `Cardcaptor Sakura
  // S02` and `Gundam IBO - 2nd Season` all left the waiver standing, and the standalone films
  // went on taking their parents' season packs: 752 rows across ~101 entries on the three
  // audited corpora, four times the next population. `seasonTokenFromReleaseTitle` is the
  // middle rung between the word and the guess, and it is what this reads now.
  //
  // Donghua whose season *is* the installment index keep `seasonNamesInstallment`, and a
  // number that is part of the name keeps `romanIsName` / `arabicIsName` / `brandDigitIsName`
  // — separate terms of the same conjunction, so `Armitage III` and `Gundam 00` are still
  // waived by the term that actually knows about them.
  //
  // Episode zero is the exception, and it is the waiver's own motivating case: `Star Blazers
  // Space Battleship Yamato S13E00 … Chronicle 2202` spells out season 13, but the `E00` says
  // this is a bonus filed *beside* the thirteenth season rather than an episode of it — which
  // is exactly how a standalone film gets numbered next to its parent. A season pack naming
  // no episode at all (`Kimetsu no Yaiba (Season 4)`) makes the opposite claim.
  const releaseStatesEpisodeZero = single === 0
  // Unless the rest of the headline is this entry's name and nothing else, in which case the
  // season is saying where the entry sits rather than which entry it is. `[Erai-raws] High
  // Card 2nd Season - The Flowers Bloom` is the release of `HIGH CARD: THE FLOWERS BLOOM`, an
  // ONA that shipped with the second season, and refusing it cost that entry every row it has.
  const seasonSitsBesideOwnName = releaseStatesSeason && releaseHeadlineNamesTarget(fileName || rawTitle, titles)
  const noOwnNumberingForSeason =
    noOwnNumbering &&
    !releaseStatesItsOwnEpisode &&
    !(releaseStatesSeason && !releaseStatesEpisodeZero && !seasonSitsBesideOwnName)
  // Groups that file a whole franchise under one season and number straight through —
  // `[Gecko] Muzik Tiger In the Forest - S01E14`, ToonsHub and geckyzz the same way —
  // are stating a container, not a season. The release's own numbers say so:
  // `absoluteEpisode` is every prior part's length plus the wanted episode, so an episode
  // index equal to it necessarily runs past the end of season 1. "Season 1 episode 14" of
  // a season 1 that ended at 13 does not exist, and the only self-consistent reading left
  // is the one where the number is franchise-absolute and names exactly the episode
  // wanted. Measured across the four corpora: 87 season-2+ entries accept the same
  // release once `S01` is dropped from the title and refuse it while it is there.
  //
  // Narrow on purpose. Only `S01` — a release claiming `S02` for a season-4 target is
  // making a real, wrong claim and stays refused. Only for season-2+ targets, and only
  // when the episode field pins `absoluteEpisode` exactly or a batch range contains it;
  // a neighbouring episode number is not evidence of anything.
  const seasonOneNumbersContinuously = (() => {
    if (releaseSeason !== 1 || want <= 1) return false
    const abs = Number(target.absoluteEpisode)
    if (!Number.isFinite(abs) || abs <= 1 || abs === Number(target.nextEpisode)) return false
    const field = parseEpisodeField(parsed.episodeNumber)
    if (field.single != null) return field.single === abs
    return field.lo != null && field.hi != null && abs >= field.lo && abs <= field.hi
  })()
  // The season gate is a fourteen-term conjunction, and it reports one bit. That is why
  // nobody could say which waiver was responsible when the corpus showed a season-3 episode
  // satisfying a season-1 target: the gate says "not refused" and stops there.
  //
  // `opts.trace` turns it into an attributable record. Off by default and allocated only
  // when asked, so production pays nothing; the coverage harnesses pass it to build the
  // waiver histogram that ranks which term to scope first.
  // `To Be Hero X S01E01`: season 1 of one of the target's own unshared titles (`ownTitleSeasonOne`).
  // `BLEACH Thousand-Year Blood War S01E37`: season 1 of a name numbered on through its installments to the key (`nameSeasonOneCountsOn`).
  const ownTitleSeasonOneWaived = releaseSeason === 1 && want > 1 && (ownTitleSeasonOne(target, rawTitle) ||
    nameSeasonOneCountsOn(target, fileName || rawTitle, single))
  // `Monogatari Series Second Season - 01` (TVDB's season 3): the season words are the spelled own name's.
  const seasonWordsAreName = Number.isFinite(releaseSeason) && releaseSeason !== want &&
    seasonWordsOnlyInOwnName(fileName || rawTitle, maskLiteralTargetTitles(String(fileName || rawTitle).replace(/_/g, ' '), target))
  // `Fairy Tail S2 - 05` (TVDB's season 5): a season the target's own catalog names declare, with one of its keys (`catalogOwnSeason`),
  // where the target's own season is known (a name's `S3` beside a target of no known season names no key of it).
  const catalogSeason = Number.isFinite(releaseSeason) && releaseSeason !== want && Number(target.seasonHint) > 0 &&
    catalogOwnSeason(target, releaseSeason, single)
  if (opts.trace && Number.isFinite(releaseSeason) && releaseSeason > 0 && releaseSeason !== want) {
    opts.trace.season = {
      releaseSeason,
      want,
      waivedBy: Object.entries({
        noOwnNumbering: noOwnNumberingForSeason,
        partAligned: partAligned && !releaseStatesSeason,
        spanCoversTarget,
        episodeIdMatched: episodeIdMatched && !seasonIsExplicit,
        romanIsName,
        arabicIsName,
        brandDigitIsName,
        seasonDigitIsName,
        seasonNamesInstallment,
        seasonStandsInForPart,
        seasonOneNumbersContinuously,
        aliasOwnsSeason,
        ownTitleSeasonOne: ownTitleSeasonOneWaived,
        seasonWordsAreName,
        catalogSeason
      }).filter(([, on]) => !!on).map(([name]) => name)
    }
  }
  if (
    Number.isFinite(releaseSeason) &&
    releaseSeason > 0 &&
    releaseSeason !== want &&
    !noOwnNumberingForSeason &&
    (!partAligned || releaseStatesSeason) &&
    !spanCoversTarget &&
    (!episodeIdMatched || seasonIsExplicit) &&
    !romanIsName &&
    !arabicIsName &&
    !brandDigitIsName &&
    !seasonDigitIsName &&
    !seasonNamesInstallment &&
    !seasonStandsInForPart &&
    !seasonOneNumbersContinuously &&
    !aliasOwnsSeason &&
    !ownTitleSeasonOneWaived &&
    !seasonWordsAreName &&
    !catalogSeason
  ) {
    // The season gate finally says so. Until now `SkipReason` had no season word at all, so
    // a season mismatch was reported as `wrong_episode` and the defect was invisible from
    // inside the resolver — the reason every measurement of it had to come from a checker
    // re-deriving season independently.
    return { ok: false, reason: 'wrong_season' }
  }

  // Franchises that number their seasons with repeated punctuation — "Hataraku Maou-sama!"
  // then "!!" — have no other season signal at all, so the gate above cannot see them:
  // neither title carries S2, a year or an ordinal. Checked here, after the season gate
  // and under the same exemptions, because it is the same claim ("this is a different
  // entry") drawn from a different piece of evidence.
  //
  // Skipped for spanning packs, which legitimately carry the earlier spelling while
  // containing the wanted season, and for id-addressed rows, where the id already pins it.
  if (
    !spanCoversTarget &&
    !episodeIdMatched &&
    punctuationSeasonMismatch(rawTitle, target.titles)
  ) {
    return { ok: false, reason: 'wrong_episode' }
  }

  // Cour 2+ (New World Part 2): unmarked "New World - 01" / "S3 - 01" are prior cour.
  // Require Part/Cour N on the release, or an absolute continuous ep (not seasonal 1).
  if (wantPart != null && wantPart > 1 && !episodeIdMatched) {
    if (releasePartEarly == null) {
      const seasonEp = Number(target.nextEpisode)
      const epField = parseEpisodeField(parsed.episodeNumber)
      const abs = Number(target.absoluteEpisode)
      const epNum = epField.single
      const coversAbs =
        Number.isFinite(abs) &&
        abs > 0 &&
        ((Number.isFinite(epNum) && epNum === abs) ||
          (epField.lo != null &&
            epField.hi != null &&
            abs >= epField.lo &&
            abs <= epField.hi))
      const coversSeasonRestart =
        Number.isFinite(seasonEp) &&
        ((Number.isFinite(epNum) && epNum === seasonEp) ||
          (epField.lo != null &&
            epField.hi != null &&
            seasonEp >= epField.lo &&
            seasonEp <= epField.hi))
      // A complete run of the whole work is not the prior cour — it contains this part as
      // well. `coversAbs` cannot see that: anitomy reads `The Beyond - 01 ~ 12` as the
      // single episode 01, leaving `epField` with no range at all, which is also why the
      // restart check above fires on it. Read the run off the title instead and ask
      // whether it partitions into installments of this size and reaches this one.
      // Measured on Fafner THE BEYOND Part 3/4: the only complete-run releases there are
      // were refused here, so both entries missed with every episode of them on offer.
      const packHoldsInstallment = !!installmentAbsoluteRange({
        installment: abs,
        episodesPerInstallment: target.episodes ?? target.latestAired,
        span: releaseEpisodeSpan(fileName || rawTitle),
        format: target.format
      })
      // S3 - 01 / bare arc - 01 without Part/Cour → prior cour, not Part 2 ep 1.
      // Cour-native arc titles (Awajishima) are the exception — same helper the title
      // gate uses, so the two cannot disagree. S{n} that stands in for Part n is the
      // other: the release already declared the cour via season tagging.
      if (
        coversSeasonRestart &&
        !coversAbs &&
        !packHoldsInstallment &&
        !releaseNamesCourNativePart(fileName || rawTitle, titles, wantPart, target.rawSearchTitles, relatedTitles) &&
        !seasonStandsInForPart
      ) {
        return { ok: false, reason: 'wrong_episode' }
      }
    }
    // Explicit Part/Cour N on the release: seasonal ep 1 is the cour restart — accept.
  }

  const seasonEp = Number(target.nextEpisode)
  const allowed = allowedSearchEpisodes(target)
  let epField = parseEpisodeField(parsed.episodeNumber)
  // `Show - 00` names a first key TVDB files as a special before its S01E01: the prologue a group numbers 0.
  if (epField.single === 0 && prologueFirstKey(target)) {
    if (opts.trace) opts.trace.episodeVia = 'prologue_zero'
    return { ok: true, episode: 1 }
  }

  // The "episode" is the show's own name. Numbered film series ("Break Blade 5") end in a
  // digit that anitomy reports as the episode, so the correct release resolves to episode 5
  // for a target whose only episode is 1 and is thrown out. Measured on Break Blade 5: this
  // rejected both copies of the right film — including the only seeded one — and left a
  // dead 0-seeder row that happened to omit the number.
  //
  // Once the digit is understood as title text the release states no episode at all. A
  // single-entry work is fully identified by its title, so that is enough to resolve it;
  // anything longer keeps the ordinary pack rules, because an unnumbered file from a
  // 12-episode show really is ambiguous.
  //
  // Donghua season packs are the multi-ep cousin of the same mistake: anitomy reads the
  // trailing season digit of `Wo Shi Da Shenxian 2` as episode 2, `numberBelongsToTitle`
  // clears it, and the release then dies as an unnumbered 16-episode show. When that digit
  // is also the season the target wants, the release has named the season — accept it.
  // …unless the release *also* states that number as its own episode. `numberBelongsToTitle`
  // answers "is this digit a word of the title", and its own comment names the assumption that
  // makes it safe: "there the parsed episode is 5, which is not a word of the title at all."
  // That holds only while the two numbers differ. When they coincide — `Boku no Hero Academia
  // 2 - 02`, `No. 6 - 06` — the digit is doing both jobs, the waiver below wiped the episode,
  // and the row was then handed over as *whatever episode was asked for*: want 1 returned
  // episode 1, want 3 returned episode 3, from the same episode-2 file. 279 entries in the
  // MAL-top corpus have a bare trailing number ≤ their episode count, several in the top 100.
  //
  // The discriminator is a **dash-delimited** episode token equal to that number — the fansub
  // convention, and the only position where a standalone number unambiguously means "episode".
  //
  // Narrow on purpose, in both directions it could have gone wrong. Asking
  // `explicitEpisodeFromTitle` reads `3x3 Eyes` as season 3 episode 3 (an SxxExx shape) and
  // refused the only rip of `3x3 EYES Seima Densetsu`. Counting delimited occurrences of the
  // digit instead double-counts a bilingual release, because `… Wo Shi Da Shenxian 2 … (I Am a
  // Great God 2)` states the season number once per language and neither is an episode.
  // Requiring the dash form leaves both alone, along with every other case this branch exists
  // for: the `[01-16]` pack (a range, not a dash-episode), `Break Blade 5`, `Towa no Quon 3`,
  // `Digimon Adventure tri. 3`, and `Teekyuu 8 Specials - 01` (episode 1, not the 8 asked
  // about). A missed detection just leaves the old behaviour; a false one refuses a legitimate
  // release, so erring narrow is the safe direction.
  //
  // Deliberately not folded into `numberBelongsToTitle`: the other callers ask about the
  // *season* digit, where `2` in `Boku no Hero Academia 2 - 02` really is the show's name and
  // must keep passing. This is only true of the episode question.
  //
  // One thing the dash form alone cannot tell apart: a release that names the work by a
  // subtitle *starting* with that number. `[AnimeBassMe] Detective Conan OVA 02 - 16
  // Suspects!?` puts `- 16` where an episode goes, but the 16 opens the title of the entry
  // being asked for (`Meitantei Conan: 16 Nin no Yougisha` / `16 Suspects!?`) — the episode
  // is the `02` before it. So the word after the number decides: a real episode token is
  // followed by a tag, a bracket or the end of the line, never by a word the entry's own
  // title carries next to that same number.
  const dashEpisode = epField.single == null
    ? null
    // Letters only in the captured word — punctuation the release decorates it with
    // (`16 Suspects!?`) is not in the AniList spelling (`Case Closed: 16 Suspects`), and
    // carrying it into the comparison below made the phrase never match.
    : new RegExp(`[\\s_.]-\\s*0*${epField.single}(?![\\dA-Za-z\\-~])(\\s+[A-Za-z]+)?`)
      .exec(String(fileName || rawTitle || ''))
  const wordAfterDashEpisode = dashEpisode?.[1]?.trim()
  const numberOpensATitlePhrase =
    !!wordAfterDashEpisode &&
    (target.titles || []).some((t) => new RegExp(
      `(?:^|[^\\dA-Za-z])0*${epField.single}\\s+${wordAfterDashEpisode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      'i'
    ).test(String(t || '')))
  // The episode written in the letter form, `S01E03`. Read once, for both halves of the
  // question below.
  const sxeEpisode = (() => {
    const m = /(?:^|[^A-Za-z0-9])S\d{1,2}E(\d{1,3})(?![0-9])/i.exec(String(fileName || rawTitle || ''))
    if (!m) return null
    const n = Number(m[1])
    return Number.isFinite(n) ? n : null
  })()
  // `SxxEyy` is the second position where a standalone number unambiguously means
  // "episode", and the round that wrote the dash form said so in as many words — it just
  // had no reader for this one on the episode side.
  //
  // It matters when the entry's own name *ends* in the digit the release is numbering.
  // `Thunder 3 S01E03`: the release carries the whole form `Thunder 3`, and the parsed
  // episode 3 is also a word of that title, so `numberBelongsToTitle`'s stated assumption
  // — "there the parsed episode is 5, which is not a word of the title at all" — does not
  // hold, and the waiver below wiped the episode and handed the file over as episode 1.
  // Ten rows of `Thunder 3` on one corpus, all of them `E03`; `E05` and `E09` were refused
  // correctly, which is what shows the digit rather than the episode count is the cause.
  //
  // Keyed on the letter form only, for the reason the season half already records: reading
  // the `NxN` shape as well takes `3x3 Eyes` for season 3 episode 3 and refuses the only
  // rip of `3x3 EYES Seima Densetsu`. `3x3` carries no `S`/`E`, so it never matches here.
  const digitIsAlsoAStatedEpisode =
    (!!dashEpisode && !numberOpensATitlePhrase) ||
    (epField.single != null && epField.single > 0 && sxeEpisode === epField.single)

  // The other half of the same question, for the last-resort waiver at the end of this
  // function. `digitIsAlsoAStatedEpisode` only recognises the fansub `- 05` form, so the
  // whole `SxxExx` convention walked straight past it: after round 6 this single path was
  // still 949 of the 1,454 bad accepts left across three corpora — 63%, more than every
  // other gate combined — on 80 entries.
  //
  // `[Kirika] Shinseiki Evangelion (1995) - S01E16` was handed over for `Evangelion Movie:
  // Air / Magokoro wo, Kimi ni`; `[SCY] Violet Evergarden (2018) - S01E13` for the Gaiden
  // film; `[Judas] Youjo Senki - S02E06` for `Youjo Senki Movie`. A release that spells out
  // `S01E16` is naming the sixteenth episode of a numbered run, and an entry with a single
  // instalment has no sixteenth episode — the same sentence the season half already turned
  // on, with one word changed.
  //
  // Keyed on the **letter form only**. `explicitEpisodeFromTitle` would also read the `NxN`
  // shape, and that is the trap the round-6 comment records: it takes `3x3 Eyes` for season
  // 3 episode 3 and refuses the only rip of `3x3 EYES Seima Densetsu`. The dashed form is
  // already `digitIsAlsoAStatedEpisode`'s job.
  //
  // Episode zero keeps the waiver, and that carve-out is not a guess — it is the shape the
  // waiver was written for. Crunchyroll files a standalone film as episode zero beside its
  // parent season, and VARYG rips carry it through verbatim: `given S17E00 given The Movie
  // To the Sea` really is `Given: Umi e`, `One Piece S36E00 ONE PIECE FAN LETTER` really is
  // that special, and `Star Blazers … S13E00 … Chronicle 2202` is the motivating case
  // itself. Ten such rows sit in the audit; the precision oracle counts them as season
  // violations because 17 != 1, but every one is a correct accept.
  //
  // Only the single-episode branch reaches here — a `S01E01-E12` batch parses as a range
  // and is adjudicated above — so this cannot refuse a pack.
  const releaseNumbersItselfIntoASeason = sxeEpisode != null && sxeEpisode > 0

  if (
    epField.single != null &&
    epField.single !== seasonEp &&
    !allowed.includes(epField.single) &&
    !digitIsAlsoAStatedEpisode &&
    numberBelongsToTitle(fileName || rawTitle, target.titles, epField.single)
  ) {
    if (Number(target.latestAired) <= 1) { if (opts.trace) opts.trace.episodeVia = 'exit_L1293'; return { ok: true, episode: seasonEp } }
    if (
      Number.isFinite(releaseSeason) &&
      epField.single === releaseSeason &&
      releaseSeason === want
    ) {
      if (opts.trace) opts.trace.episodeVia = 'exit_L1299'
      return { ok: true, episode: seasonEp }
    }
    epField = parseEpisodeField(undefined)
  }

  // Same shape when anitomy returns the CJK season counter as the episode field (`"2部"`).
  // `parseEpisodeField` already clears it to "no episode", but a bare Arabic digit that
  // equals the lifted season — and that season is this installment — is the same claim
  // without the counter glyph. Consult the season reading before trusting the episode.
  if (
    epField.single != null &&
    Number.isFinite(releaseSeason) &&
    epField.single === releaseSeason &&
    seasonNamesInstallment
  ) {
    if (Number(target.latestAired) <= 1) { if (opts.trace) opts.trace.episodeVia = 'exit_L1314'; return { ok: true, episode: seasonEp } }
    epField = parseEpisodeField(undefined)
  }

  // "season 1 & 2" / "S01-S04": anitomy lifts one of the span digits as `episodeNumber`
  // (Kaiju → ep 2, season 1). That digit names a season the pack covers, not an episode
  // inside it. Clear it so the soft-pack path can accept for the wanted seasonal ep.
  // A real episode range on the title (`01-24`) keeps its own meaning via
  // `releaseEpisodeSpan` and is left alone.
  if (
    epField.single != null &&
    span &&
    epField.single >= span.lo &&
    epField.single <= span.hi &&
    !releaseEpisodeSpan(fileName || rawTitle)
  ) {
    epField = parseEpisodeField(undefined)
  }

  // SeaDex / AnimeTosho batch rows often omit a single episode token.
  if (seadexAllowsMissingEpisode(epField, { seadex, host: opts.host, episodeAddressed: opts.episodeAddressed, seasonEp })) {
    if (opts.trace) opts.trace.episodeVia = 'exit_L1335'
    return { ok: true, episode: seasonEp }
  }

  if (epField.single == null && epField.lo == null) {
    const packTitle = fileName || rawTitle || ''
    // A single-entry work carries no episode number because there is only one thing to
    // number — a film is identified by its title alone, which this release has already
    // had to match to get here. Without this the only acceptances came from the SeaDex /
    // AnimeTosho id-addressed tolerance above, so the *same* film offered by Nyaa was
    // refused: on Break Blade 5 that left one dead 0-seeder AnimeTosho row standing while
    // the seeded Nyaa copy of the identical release was discarded.
    //
    // Numbered film series are the exception. `Towa no Quon 3` is its own AniList entry
    // with latestAired=1, but the franchise head matches every film — accepting any
    // unnumbered / Movie-1 release for Movie 3 was the installment-head search's cost.
    // `absoluteEpisode` carries the installment index; `Movie N` / `Movie 1-6` on the
    // release must agree with it.
    //
    // Only indexes **above 1** count. ani.zip stamps every single-entry film as
    // absoluteEpisodeNumber=1 (Ojii-san no Lamp, Break Blade 1, …). Treating that as an
    // installment gate refused every unnumbered Nyaa rip of those films while AnimeTosho
    // id-addressed rows still passed — the exact Break Blade failure this branch was
    // meant to fix, reintroduced for every non-franchise movie.
    if (Number(target.latestAired) <= 1 && Number(seasonEp) <= 1) {
      const abs = Number(target.absoluteEpisode)
      const installmentFilm = Number.isFinite(abs) && abs > 1
      if (installmentFilm) {
        // `Part N` / `Cour N` labels an installment exactly as `Movie N` does — recap
        // films and split theatrical releases are shipped as "… - Recap Part 2", never
        // as "Movie 2". Read only here, where `latestAired <= 1` and `abs > 1` have
        // already established that this target *is* installment N of a franchise; on a
        // TV season pack the same token means a cour and must keep its own meaning.
        const partN = partSplitNumber(packTitle)
        if (Number.isFinite(partN) && partN > 0) {
          if (partN === abs) { if (opts.trace) opts.trace.episodeVia = 'exit_L1369'; return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 } }
          return { ok: false, reason: 'wrong_episode' }
        }
        const mov = movieInstallmentFromRelease(packTitle)
        if (mov.single != null) {
          if (mov.single === abs) { if (opts.trace) opts.trace.episodeVia = 'exit_L1374'; return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 } }
          return { ok: false, reason: 'wrong_episode' }
        }
        if (mov.lo != null && mov.hi != null) {
          if (abs >= mov.lo && abs <= mov.hi) { if (opts.trace) opts.trace.episodeVia = 'exit_L1378'; return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 } }
          return { ok: false, reason: 'wrong_episode' }
        }
        // Full-series / intégrale boxes cover every chapter film under the franchise head.
        if (isFranchiseCompleteMoviePack(packTitle)) {
          if (opts.trace) opts.trace.episodeVia = 'exit_L1383'
          return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
        }
        // Named chapter rip ("… Epilogue", "Kara no Kyoukai 8: Shuushou") — not a bare head.
        if (releaseNamesInstallmentFilm(packTitle, target.titles, abs)) {
          if (opts.trace) opts.trace.episodeVia = 'exit_L1387'
          return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
        }
        // CJK lines number the film inside the title itself (`…法米拉2`), so the installment
        // label and the name are the same string and neither check above can see it.
        if (releaseCarriesNativeInstallmentTitle(packTitle, target.nativeTitles, abs)) {
          if (opts.trace) opts.trace.episodeVia = 'exit_L1392'
          return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
        }
        // `第N部` / `Season N` / `Ⅱ` name the installment the same way `Movie N` does —
        // donghua groups put that marker inside a bracket anitomy never exposes as
        // `Movie N`, and `romanSeasonIsTitleIdentity` cannot see titles that live entirely
        // inside brackets. The season reader already lifted the right number.
        if (Number.isFinite(releaseSeason) && releaseSeason === abs) {
          if (opts.trace) opts.trace.episodeVia = 'exit_L1399'
          return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
        }
        // Uniquely named single-entry work: ani.zip still stamps absoluteEpisode as the
        // anthology / festival slot (Kaseki Dorobou… as film 4) even though the title is
        // not a shared franchise head. A long distinctive name that already matched is
        // the film; bare `Name N` / head-only hits stay refused above.
        //
        // Short exact identities (`INTERIOR`) are the same shape when the release folds
        // to the title itself — but only when that title is not a prefix of another
        // title on the entry (`Towa no Quon` beside `Towa no Quon 3: …`).
        {
          const heads = franchiseHeadTitles(target.titles || [])
          const headSet = new Set(heads.map((h) => foldAlnum(h)).filter(Boolean))
          const packFa = foldAlnum(latinMatchForm(packTitle) || packTitle)
          const matchedUnique = (target.titles || []).some((t) => {
            const raw = String(t || '').trim()
            if (!raw) return false
            const fa = foldAlnum(raw)
            if (!fa || headSet.has(fa)) return false
            // Bare installment index (`Break Blade 5`) is not distinctive identity.
            if (/\d{1,2}$/.test(raw) && !/[:：]/.test(raw)) return false
            const sharedHead = (target.titles || []).some((other) => {
              const of = foldAlnum(other)
              return !!of && of !== fa && of.startsWith(fa) && of.length > fa.length + 1
            })
            if (sharedHead) return false
            // Containment against a franchise head (`Robot Taekwon V` ⊂ Movie 2's
            // full name) is exactly the installment collision this gate exists to
            // refuse. The release must carry the unique title, not merely loosely
            // match it via the shared head.
            if (fa.length >= 14) return packFa === fa || packFa.includes(fa)
            // Short: exact fold identity only (festival-slot INTERIOR, not "Show" crumbs).
            return fa.length >= 8 && packFa === fa
          })
          if (matchedUnique) {
            if (opts.trace) opts.trace.episodeVia = 'exit_L1434'
            return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
          }
        }
        // No Movie N: a franchise-head hit alone is every film. Refuse rather than
        // accept Movie 1's unlabeled rip for the Movie 3 target.
        return { ok: false, reason: 'wrong_episode' }
      }
      if (opts.trace) opts.trace.episodeVia = 'film_installment'
      return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
    }
    // Multi-ep OVA/ONA/SPECIAL: fansubs ship the whole extra as an unlabeled disc
    // (`TWO ON THE ROAD`, `Macross 7 Dynamite OVA`) with no episode list. Soft-pack
    // heuristics treat "OVA" as an extras veto word, so requiring that marker on the
    // release refused every rip that simply used the entry's own name. Bare parent TV
    // packs for extras-shaped targets are already refused above by
    // `releaseIsBareExtrasParent` before this path runs.
    {
      const fmt = String(target.format || '').toUpperCase()
      if ((fmt === 'OVA' || fmt === 'ONA' || fmt === 'SPECIAL') && Number(target.latestAired) > 1) {
        if (opts.trace) opts.trace.episodeVia = 'multi_ep_extras_pack'
        return { ok: true, episode: seasonEp }
      }
    }
    // Donghua Part N / Season N whole-cour packs with no episode list
    // (`[AniArchive] Shushan Qi Xian Lu 2` / `第2季`). Soft-pack heuristics see only the
    // installment digit and refuse; the title/native gate already established this is
    // the right work, and the season reading agrees with Part N (AniList Part ↔ fansub
    // Season). Bare `Season 4 Part 2` for an S4E3 target must NOT take this path —
    // that stays on the soft-pack Part/range gate below.
    {
      const seasonAgrees =
        Number.isFinite(releaseSeason) &&
        releaseSeason > 1 &&
        (
          (wantPart != null && wantPart > 1 && releaseSeason === wantPart) ||
          seasonStandsInForPart
        )
      if (
        Number(target.latestAired) > 1 &&
        seasonAgrees &&
        packsAreAcceptable(target)
      ) {
        if (opts.trace) opts.trace.episodeVia = 'donghua_season_pack'
        return { ok: true, episode: seasonEp }
      }
    }
    if (allowsSoftPackFallback(target, packTitle)) {
      // "Season 4 Part 2" looks like a whole-series rip once Part/Season digits are
      // stripped for the pack heuristic, so it soft-accepted for S4E3. A Part N>1
      // box only covers that cour: accept when the target asks for that part, or
      // when the title itself still carries a range that covers the wanted episode
      // ("Part 2 13-25" for ep 15).
      const releasePart = partSplitNumber(packTitle)
      if (
        Number.isFinite(releasePart) &&
        releasePart > 1 &&
        releasePart !== wantPart
      ) {
        const range = softPackEpisodeRange(packTitle)
        const covered =
          !!range &&
          Number.isFinite(seasonEp) &&
          seasonEp >= range.lo &&
          seasonEp <= range.hi
        if (!covered) return { ok: false, reason: 'wrong_episode' }
      }
      if (opts.trace) opts.trace.episodeVia = 'soft_pack_fallback'
      return { ok: true, episode: seasonEp }
    }
    return { ok: false, reason: 'wrong_episode' }
  }

  let ep = epField.single
  if (ep != null) {
    // Numbered film series: anitomy may report the movie index as the episode
    // (`Towanoquon Movie 1-6` → range; some groups ship `Movie 3` as ep 3). Prefer that
    // over relations when the target is a single-entry installment.
    const abs = Number(target.absoluteEpisode)
    if (Number(target.latestAired) <= 1 && Number.isFinite(abs) && abs > 0) {
      const mov = movieInstallmentFromRelease(fileName || rawTitle)
      if (mov.single != null) {
        if (mov.single === abs) { if (opts.trace) opts.trace.episodeVia = 'exit_L1515'; return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 } }
        return { ok: false, reason: 'wrong_episode' }
      }
      if (ep === abs || allowed.includes(ep)) {
        if (opts.trace) opts.trace.episodeVia = 'exit_L1519'
        return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : ep }
      }
    }

    // Another count of the key (ani.zip's absolute counting the specials, AniList's chain count), out before any key numbered so
    // aired (`countedKeyNumber`: `Ai Tenchi Muyo! - 37` for key 30, `Swallowed Star - 135` for the fourth season's key 50): the key's.
    if (Number.isFinite(seasonEp) && ep !== seasonEp && countedKeyNumber(target, ep, published)) {
      if (opts.trace) opts.trace.episodeVia = 'counted_key'
      return { ok: true, episode: seasonEp }
    }
    // The key's own number that only keys aired a month before count to as well (`weeklyRelease.earlier`: `Sengoku Youko -
    // Senma Konton-hen - 14`, key 14, and key 1 counted on from the first cour's 13), out in the key's week while nothing else of
    // the name aired (`weeklyAiringDoubt`): the week's release is the key's, ahead of anime-relations reading it as the earlier key.
    if (ep === seasonEp && (target.weeklyRelease?.earlier || []).includes(ep) &&
        !weeklyAiringDoubt(target, { lines: [fileName || rawTitle], episode: ep, season: seasonTokenFromReleaseTitle(fileName || rawTitle) ?? null }, published)) {
      if (opts.trace) opts.trace.episodeVia = 'own_week'
      return { ok: true, episode: seasonEp }
    }
    // Forward map: continuous numbering on this id
    const mapped = await mapEpisode(target.anilistId, ep)
    if (mapped && mapped.anilistId === target.anilistId) {
      ep = mapped.episode
    }

    // Reverse: release ep might be absolute numbering that maps INTO this target
    if (ep !== seasonEp) {
      const reverse = await findSourceMappingTo(target.anilistId, seasonEp)
      if (reverse && Number(reverse.sourceEpisode) === ep) {
        ep = seasonEp
      }
    }

    // SPECIAL/OVA with a TV-slot synonym: `nextEpisode` is a placeholder 1 and must not
    // accept parent-series ep 1. Only the slot number (or other allowed abs) counts.
    const tvSlot = Number(target.tvSlotEpisode)
    const tvSlotGates = Number.isFinite(tvSlot) && tvSlot > 1 && !isMultiEpisode(target)
    if (tvSlotGates) {
      if (ep === tvSlot || allowed.includes(ep)) {
        if (opts.trace) opts.trace.episodeVia = 'exit_L1543'
        return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
      }
    } else if (ep === seasonEp || allowed.includes(ep)) {
      if (opts.trace) opts.trace.episodeVia = 'single_ep_accept'
      return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : ep }
    }
    // Donghua / continuous franchises: groups number from the first cour while AniList
    // stamps `absoluteEpisode` as this arc's first franchise index. Ep 18–21 of a 4-ep
    // arc with abs=18 are seasonal 1–4 — not a different show.
    {
      const abs = Number(target.absoluteEpisode)
      const latest = Number(target.latestAired)
      if (
        Number.isFinite(abs) &&
        abs > 1 &&
        Number.isFinite(latest) &&
        latest > 0 &&
        Number.isFinite(ep) &&
        ep >= abs &&
        ep < abs + latest
      ) {
        //
        // Only the exact landing counts. `mappedSeason` is an index into *this entry's*
        // episodes; `allowed` holds the numbers a release may **write down** to mean the
        // episode we want — the season number, the absolute, the TV slot. Testing one
        // against the other compares two numbering spaces, and the arithmetic makes the
        // collision routine: `mappedSeason === abs` reduces to `ep === 2 * abs - 1`, and
        // `abs` is in `allowed` on every entry ani.zip gives a franchise absolute to. So
        // every release numbered one short of twice the offset walked in. That is the
        // whole of it: `Cowboy Bebop - 07` with abs=4, `Guilty Crown - 03` and
        // `Sankarea - 03` and `Nanbaka - 03` with abs=2, `Terra Formars - 05` with abs=3,
        // `Fate Grand Order … - 09` with abs=5, `Mushoku Tensei … S01E23` with abs=12 —
        // every one of the nineteen rows this gate produced across the audited corpora,
        // fourteen of them TV, and every one of them offered as episode 1.
        //
        // `allowed.includes(ep)` was dead besides: the branch above returns on exactly
        // that test, so nothing reaching here can satisfy it.
        // Never where the key's absolute is its own number: no count of the entry stands apart from it then (`Persona 4 - 07`
        // for key 4, absolute 4, once the title's 4 reads as no season).
        const mappedSeason = ep - abs + 1
        if (mappedSeason === seasonEp && abs !== seasonEp) {
          if (opts.trace) opts.trace.episodeVia = 'anizip_mapped_season'
          return { ok: true, episode: seasonEp }
        }
      }
    }
    // AniList's whole chain count numbered on to the key past the entry's own count (`Durarara!! X2 - 29`, the second season's
    // key 5 after 24), where TVDB maps the key and ani.zip's absolute reads it no other way: the verifier settles whether it is
    // the key's (`chainCounted`).
    {
      const chain = Number(countsOn(target))
      const abs = Number(target.absoluteEpisode)
      if (chain > 0 && Number.isFinite(seasonEp) && ep - chain === seasonEp && ep > Number(target.episodes) && Number(target.mappedEpisode) > 0 && !(abs > 0 && abs !== ep)) {
        if (opts.trace) opts.trace.episodeVia = 'chain_counted'
        return { ok: true, episode: seasonEp }
      }
    }
    // Same argument as the season gate: a single-entry work has one thing in it, so
    // `seasonEp` is a placeholder 1 and the number on the release belongs to the
    // franchise's numbering, not to this entry. `S13E00` is how a bonus film is filed
    // next to its parent series, not a claim to be episode 0 of something we wanted.
    //
    // …but "the number is not this entry's episode" is not the same as "any number will do",
    // and read that way this was the single largest source of bad accepts left in the tree:
    // 885 rows across 50 entries on the mal-top head, reaching rank 19. `Goblin Slayer:
    // GOBLIN'S CROWN` — a film — took `[HorribleSubs] Goblin Slayer - 05`, and `Dragon Ball
    // Z: Ora no Gohan wo Kaese!!` took 258 rows of the TV run the same way.
    //
    // The discriminator is the one the season side already uses: a **dash-delimited** episode
    // token is the fansub convention and the only position where a standalone number
    // unambiguously means "episode". `- 05` is a claim about which episode this file is, and
    // a film cannot satisfy it. `Digimon Adventure 02 THE BEGINNING` carries no dash and its
    // 02 opens the work's own name, so the waiver still covers exactly what it was written
    // for — including the `S13E00` bonus-film shape, where the episode is zero.
    //
    // …and the same for the `SxxExx` form, which the dash rule above does not see. See
    // `releaseNumbersItselfIntoASeason`: after round 6 this was 63% of every bad accept
    // left, and `E00` — the way a standalone film is filed beside its parent season — is
    // the one spelling that still means what the waiver assumes.
    // `SxxE00` means "a bonus beside this season", not "the first unrelated single-entry
    // work sharing the franchise head". It remains valid when the release spells the target
    // itself (Given: To the Sea / Yamato Chronicle 2202), but a generic DanMachi or Detective
    // Conan bonus must not inherit the waiver merely because loose matching found the parent.
    const zeroEpisodeIdentifiesTarget =
      !releaseStatesEpisodeZero || releaseCarriesFullTargetTitle(fileName || rawTitle, titles)
    if (
      noOwnNumbering &&
      !digitIsAlsoAStatedEpisode &&
      !releaseNumbersItselfIntoASeason &&
      zeroEpisodeIdentifiesTarget
    ) {
      if (opts.trace) opts.trace.episodeVia = 'noOwnNumbering_last_resort'
      return { ok: true, episode: Number.isFinite(seasonEp) && seasonEp > 0 ? seasonEp : 1 }
    }
    return { ok: false, reason: 'wrong_episode' }
  }

  // Episode range (batch): accept if target ep falls inside
  // For installment films, also accept when the range covers absoluteEpisode
  // (`Movie 1-6` for Quon 3) even though nextEpisode is always 1.
  if (episodeFieldCoversTarget(seasonEp, allowed, epField)) {
    if (opts.trace) opts.trace.episodeVia = 'episode_range'
    return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : (epField.lo || 0) }
  }
  const abs = Number(target.absoluteEpisode)
  if (
    Number(target.latestAired) <= 1 &&
    Number.isFinite(abs) &&
    abs > 0 &&
    epField.lo != null &&
    epField.hi != null &&
    abs >= epField.lo &&
    abs <= epField.hi
  ) {
    if (opts.trace) opts.trace.episodeVia = 'final_fallthrough'
    return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
  }

  return { ok: false, reason: 'wrong_episode' }
}
