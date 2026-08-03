/**
 * Resolve a parsed Nyaa release against a GrabTarget (title + episode + relations).
 */
import { releaseMatchesTargetTitles, releaseSeasonFromTitle, releaseSeasonSpan, partSplitNumber, numberBelongsToTitle, punctuationSeasonMismatch, explicitSeasonFromTitle, romanSeasonIsTitleIdentity, movieInstallmentFromRelease } from './titleNormalize.js'
import { explicitEpisodeFromTitle } from '../../anime/episodeFromName.js'
import { extrasParentTitles, extrasKindFromTitles, releaseMatchesExtrasKind, releaseMatchesExtrasParent } from './baselineOrSearch.js'
import { mapEpisode, findSourceMappingTo } from './relations.js'
import { allowedSearchEpisodes } from './episodeMapping.js'
import { parseEpisodeField, episodeFieldCoversTarget, seadexAllowsMissingEpisode } from './episodeField.js'

export { parseEpisodeField, episodeFieldCoversTarget, seadexAllowsMissingEpisode } from './episodeField.js'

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
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+(?:season|cour|part)\b/gi, ' ')
    .replace(/\bS\d{1,2}(?!\s*E\d)\b/gi, ' ')
    // A channel layout is not an episode. `DTS-HD MA 5.1` / `AAC 2.0` sit outside the
    // brackets on scene names, and the scan below reads the `5` of `5.1` as episode 5 —
    // which rejected the only 1080p remux of Mazinkaiser as if it were a numbered single.
    .replace(/\b\d\.\d\b/g, ' ')
  // Whatever standalone digit run survives that is an episode number.
  if (/(?:^|[\s\-_])\d{1,3}(?:v\d)?(?:$|[\s\-_.])/.test(withoutSpan)) return false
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
  // Drop span markers before looking for an episode range: "Season 2 - 05" otherwise
  // reads as the range 2–05 and a plain single episode passes as a batch. Stripping
  // them also subsumes the old explicit Part/Cour alternatives — "Part 2 … 01-12"
  // still matches on the range that survives.
  const spanless = String(title || '').replace(/\b(?:season|part|cour)\s*\d{1,2}\b/gi, ' ')
  // "Movies 1-2" / "Movie 1-2" is an installment index, not an episode batch. The
  // range pattern below would otherwise soft-accept a 2-movie pack for episode 40
  // (Legend of the Galactic Heroes). Whole-series "+ Movies" still passes above via
  // looksLikeWholeSeriesRelease.
  if (/\b(?:movies?|films?|gekijou)\b/i.test(spanless)) return false
  return /\b(?:\d{1,3}\s*[~\-–]\s*\d{1,3}|batch|complete(?:\s+series)?|season\s+pack|BD\s*Box|DVD\s*Box|vol\.?\s*\d+\s*[~\-–]\s*\d+|S\d{1,2}\s*\+\s*S\d{1,2}(?:\s*\+\s*Movies?)?)\b/i.test(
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

/**
 * @param {import('./types.js').ParsedRelease} parsed
 * @param {import('./types.js').GrabTarget} target
 * @param {{ seadex?: boolean, host?: string, releaseTitle?: string }} [opts]
 * @returns {Promise<{ ok: true, episode: number } | { ok: false, reason: import('./types.js').SkipReason }>}
 */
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

export async function resolveReleaseToTarget (parsed, target, opts = {}) {
  // `host` and `seadex` change the outcome (they relax the episode/season gates), and the
  // parsed title is what everything else keys off, so all three belong in the key.
  const cacheKey = RESOLVE_CACHE_OFF || !target || typeof target !== 'object'
    ? null
    // `episodeAddressed` belongs in the key: the same release can arrive both from the
    // episode endpoint and from the series one, and the two get different answers.
    : `${opts.host || ''}|${opts.seadex ? 1 : 0}|${opts.episodeAddressed ? 1 : 0}|${parsed?.animeTitle || ''}|${opts.releaseTitle || parsed?.raw?.file_name || ''}`
  if (cacheKey) {
    const perTarget = RESOLVE_CACHE.get(target)
    const hit = perTarget?.get(cacheKey)
    if (hit) return hit
  }
  const result = await resolveReleaseToTargetUncached(parsed, target, opts)
  if (cacheKey) {
    let perTarget = RESOLVE_CACHE.get(target)
    if (!perTarget) { perTarget = new Map(); RESOLVE_CACHE.set(target, perTarget) }
    perTarget.set(cacheKey, result)
  }
  return result
}

/** @param {any} parsed @param {any} target @param {any} opts */
async function resolveReleaseToTargetUncached (parsed, target, opts = {}) {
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
  const fileName = parsed.raw?.file_name || parsed.fileName || opts.releaseTitle || ''
  const wantPart = targetPartHint(target)

  const titles = target.titles || []
  // Passing the wanted episodes lets the title gate discount "- 05" and judge a
  // leftover digit as a sequel marker instead ("Steins;Gate 0" for a Steins;Gate
  // target). Without them it can only weigh word-shaped markers, since every episode
  // number would otherwise look like one.
  const wantedEpisodes = [target.nextEpisode, target.absoluteEpisode, target.episode]
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
  const matchOpts = {
    seasonHint: target.seasonHint,
    partHint: wantPart || undefined,
    wantedEpisodes
  }
  let titleOk =
    releaseMatchesTargetTitles(rawTitle, titles, matchOpts) ||
    (fileName && releaseMatchesTargetTitles(fileName, titles, matchOpts))
  // Set when the release matched only as an extras pack of a parent series. Those packs
  // often carry the parent's franchise number as a fake episode (`Mob Psycho 100` → ep
  // 100) or no episode at all; the extras marker is what identifies them, not the digit.
  let extrasMatched = false

  // An OVA/Special is published under its parent series' name, either alone
  // ("Net-juu no Susume - Ova") or inside the season pack ("… S01 + OVA"), so the
  // release never carries the extra's own AniList title. Accept the parent name — but
  // only when the release itself says it holds an extra, or a plain episode of the
  // parent would satisfy an extras target.
  if (!titleOk) {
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

  // A franchise number *inside* the title costs the parser everything after it:
  // "Mob Psycho 100 Reigen Shirarezaru Kiseki no Reinouryokusha" parses as episode 100
  // of "Mob Psycho", so the title no longer matches and the episode is wrong by two
  // orders of magnitude at once. `numberBelongsToTitle` settles it from the target's own
  // titles — it only says yes when the release spells one of them out in full, number
  // included — and the episode side of the same mistake is undone further down using the
  // identical test. Erai-raws, FreakCrSuBuS and KiyoshiStar all carry this OVA and every
  // one of them was rejected as `no_match`.
  if (!titleOk && !seadex) {
    const parsedEp = parseEpisodeField(parsed.episodeNumber).single
    if (parsedEp != null && numberBelongsToTitle(fileName || rawTitle, titles, parsedEp)) {
      titleOk = true
    }
  }

  // SeaDex rows are keyed by AniList id directly — allow a missing/weak title parse.
  if (!titleOk && !seadex) return { ok: false, reason: 'no_match' }

  // An extras pack of the parent series is the release. Accept before the season/episode
  // gates invent a conflict out of the parent's franchise number (`Mob Psycho 100` → ep
  // 100) or a pack season tag that does not apply to the OVA entry.
  //
  // Do not require `allowsSoftPackFallback`: dedicated "Specials" / "mini" packs fail
  // `looksLikeWholeSeriesRelease` because "Specials" is itself an extras veto word, and
  // they rarely say "batch"/"01-06". The kind + parent match already identifies them.
  if (extrasMatched) {
    return { ok: true, episode: Number.isFinite(Number(target.nextEpisode)) ? Number(target.nextEpisode) : 1 }
  }

  // When the release declares a season, it must match the target (default S1).
  // Prevents "Dr. Stone S4 - 01" from satisfying season-1 Dr. STONE.
  // Explicit matching Part/Cour on cour-2+ targets is more specific than S# drift.
  const parsedSeason = Number(parsed.animeSeason || parsed.raw?.anime_season)
  const releaseSeason = Number.isFinite(parsedSeason) && parsedSeason > 0
    ? parsedSeason
    : releaseSeasonFromTitle(fileName || rawTitle)
  const wantSeason = Number(target.seasonHint)
  const want = Number.isFinite(wantSeason) && wantSeason > 0 ? wantSeason : 1
  const releasePartEarly = partSplitNumber(fileName || rawTitle)
  const partAligned =
    wantPart != null &&
    wantPart > 1 &&
    Number.isFinite(releasePartEarly) &&
    releasePartEarly === wantPart
  // A multi-season pack ("S1 + S2 + OVA + Movie") declares several seasons at once and
  // holds the wanted episode inside one of them, so a single-season comparison throws
  // away a release that genuinely contains it.
  const span = releaseSeasonSpan(fileName || rawTitle)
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
  // `Combattler V` / similar: the Roman numeral is the show's name, not season 5. When
  // the target title carries the same Roman, a season reading drawn only from it is noise.
  const romanIsName = romanSeasonIsTitleIdentity(fileName || rawTitle, titles)
  if (
    Number.isFinite(releaseSeason) &&
    releaseSeason > 0 &&
    releaseSeason !== want &&
    (!partAligned || releaseDeclaresSeason) &&
    !spanCoversTarget &&
    (!episodeIdMatched || seasonIsExplicit) &&
    !romanIsName
  ) {
    return { ok: false, reason: 'wrong_episode' }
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
    const releasePart = releasePartEarly
    if (releasePart != null && releasePart !== wantPart) {
      return { ok: false, reason: 'no_match' }
    }
    if (releasePart == null) {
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
      // S3 - 01 / bare arc - 01 without Part/Cour → prior cour, not Part 2 ep 1
      if (coversSeasonRestart && !coversAbs) {
        return { ok: false, reason: 'wrong_episode' }
      }
    }
    // Explicit Part/Cour N on the release: seasonal ep 1 is the cour restart — accept.
  }

  const seasonEp = Number(target.nextEpisode)
  const allowed = allowedSearchEpisodes(target)
  let epField = parseEpisodeField(parsed.episodeNumber)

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
  if (
    epField.single != null &&
    epField.single !== seasonEp &&
    !allowed.includes(epField.single) &&
    numberBelongsToTitle(fileName || rawTitle, target.titles, epField.single)
  ) {
    if (Number(target.latestAired) <= 1) return { ok: true, episode: seasonEp }
    epField = parseEpisodeField(undefined)
  }

  // SeaDex / AnimeTosho batch rows often omit a single episode token.
  if (seadexAllowsMissingEpisode(epField, { seadex, host: opts.host, episodeAddressed: opts.episodeAddressed, seasonEp })) {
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
        const mov = movieInstallmentFromRelease(packTitle)
        if (mov.single != null) {
          if (mov.single === abs) return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
          return { ok: false, reason: 'wrong_episode' }
        }
        if (mov.lo != null && mov.hi != null) {
          if (abs >= mov.lo && abs <= mov.hi) return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
          return { ok: false, reason: 'wrong_episode' }
        }
        // No Movie N: a franchise-head hit alone is every film. Refuse rather than
        // accept Movie 1's unlabeled rip for the Movie 3 target.
        return { ok: false, reason: 'wrong_episode' }
      }
      return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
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
        if (mov.single === abs) return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
        return { ok: false, reason: 'wrong_episode' }
      }
      if (ep === abs || allowed.includes(ep)) {
        return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : ep }
      }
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

    if (ep === seasonEp || allowed.includes(ep)) {
      return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : ep }
    }
    return { ok: false, reason: 'wrong_episode' }
  }

  // Episode range (batch): accept if target ep falls inside
  // For installment films, also accept when the range covers absoluteEpisode
  // (`Movie 1-6` for Quon 3) even though nextEpisode is always 1.
  if (episodeFieldCoversTarget(seasonEp, allowed, epField)) {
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
    return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : 1 }
  }

  return { ok: false, reason: 'wrong_episode' }
}
