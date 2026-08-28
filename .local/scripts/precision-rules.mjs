/**
 * Precision rules for the coverage corpora — is an *accepted* release the right one.
 *
 * Extracted from `library-search-audit.mjs` so the probe and `precision-bench.mjs` share one
 * definition rather than two that drift. That drift is not hypothetical: the harness kept a
 * private copy of the AnimeTosho row mapper, the endpoint's shape moved, and the copy reported
 * zero rows on 9,454 consecutive probes without anyone noticing.
 *
 * The pass/fail status of the probe measures recall only: a release that satisfies the resolver
 * counts as a hit even when it is the wrong season, so a bug that made "Show 3 - 01" look
 * season-less scored as a *win* while silently handing the user season 3 files for a season 1
 * request.
 *
 * These rules re-derive season and episode straight from the release title and compare them to
 * the target, deliberately without reusing the resolver's leniencies (pack fallback, id-pinned
 * hosts, cour alignment). Anything flagged is something the pipeline let through that a human
 * reading the filename would call wrong.
 *
 * The one shared predicate is `numberBelongsToTitle`, and it is not a leniency — it is the
 * difference between reading the release name and misreading it. `Teekyuu 8 Specials` is an
 * entry whose *own name* carries an 8, so `releaseSeasonFromTitle` lifts it and every correct
 * release of that entry would report `wrong_season got=8 want=1`. A checker that flags an
 * entry's only legitimate releases is not measuring precision, and a column that cries wolf is
 * worse than no column: it teaches you to ignore the metric.
 */
import { releaseSeasonFromTitle, releaseSeasonSpan, releaseEpisodeSpan, numberBelongsToTitle, romanSeasonIsTitleIdentity, arabicSeasonIsTitleIdentity, seasonTokenFromReleaseTitle } from '../../common/modules/seasonal/grab/titleNormalize.js'
import { allowedSearchEpisodes } from '../../common/modules/seasonal/grab/episodeMapping.js'
import { explicitEpisodeFromTitle } from '../../common/modules/anime/episodeFromName.js'

/**
 * A box that declares it holds the whole franchise, in words rather than a parseable span.
 *
 * `releaseSeasonSpan` reads `S01-S04` and `Season 1-2`, but groups also write the same claim
 * as `ALL SEASONS`, `Complete Series`, `iNTEGRALE`, `Complete Collection`. Those carry a
 * *first* season tag often enough that the season reader lifts it — `[Judas] Code Geass …
 * (Seasons 1-2 + Movies + OVAs)` reads as season 1 — and every later-season target then
 * scores a violation against a box that demonstrably contains it. Measured: 2,131 of 26,706
 * flags on the mal-top corpus, none of them a real bad accept.
 *
 * @param {string} title
 */
function declaresWholeFranchise (title) {
  const t = String(title || '')
  // Every pattern here has to be unambiguous about spanning *seasons*, because the shapes
  // that are nearly right are catastrophic: `S3 - 07` and `Season 2 - 06` are a season tag
  // beside an episode number, and a span test loose enough to read them as `S3–S7` excuses
  // exactly the wrong-season accepts this checker exists to find. Verified by sampling —
  // the first draft excused `[HorribleSubs] Miss Monochrome S3 - 07` against a season-1
  // target, which is a real bad accept.
  //
  // So: the second element must carry its own season marker, and the worded forms must be
  // plural or explicit. Bare `complete` is likewise excluded — it is a *title* word in
  // `Final Fantasy VII: Advent Children Complete`, and `(Season 1 Complete)` is a
  // single-season pack that must stay flagged against a season-2 target.
  return /\b(?:all\s+seasons|complete\s+(?:series|collection|works)|int[ée]grale|full\s+series)\b/i.test(t) ||
    /\bS\d{1,2}\s*[-+~]\s*S\d{1,2}\b/i.test(t) ||
    /\bseasons\s*\d{1,2}\s*[-+~]\s*\d{1,2}\b/i.test(t) ||
    /(?:\bS\d{1,2}\b[\s+]+){2,}/i.test(t)
}

/**
 * A release explicitly labels itself as the same kind of standalone extra as the target.
 *
 * AniList files many OVAs, ONAs and specials as separate entries but gives them no
 * franchise-season number of their own. A line such as `Show S2 - OVA` therefore names which
 * season the extra belongs to, not a competing season of the OVA entry. Comparing that `S2`
 * to the entry's fallback `seasonHint: 1` is an oracle error, not a matcher error.
 *
 * This stays deliberately narrow: a movie is not exempt, an unlabeled extra is not exempt,
 * and `S2` on a TV target remains a precision violation. The release has to both state a
 * season and label the extra kind that the target's AniList format represents.
 *
 * @param {string} title
 * @param {any} target
 * @param {number | null} statedSeason
 */
function isSeasonTaggedStandaloneExtra (title, target, statedSeason) {
  if (statedSeason == null) return false
  const fmt = String(target?.format || '').toUpperCase()
  const t = String(title || '')
  if (fmt === 'OVA') return /\b(?:OVAs?|OADs?)\b/i.test(t)
  if (fmt === 'ONA') return /\bONAs?\b/i.test(t)
  if (fmt === 'SPECIAL') return /\b(?:specials?|SPs?)\b/i.test(t)
  return false
}

/**
 * An episode number the release literally states, rather than a number a parser inferred.
 *
 * Codec, resolution and audio metadata are numerically dense (`FLACx2`, `1920x1080p`,
 * `5.1x2`). They are useful parser input only in context, never evidence that a release is
 * episode 2. Precision reporting requires the same standard as season reporting: an `SxxEyy`
 * declaration or the fansub dash form ending at a title boundary.
 *
 * @param {string} title
 * @returns {number | null}
 */
function statedEpisodeFromTitle (title) {
  const t = String(title || '')
  const sxe = /(?:^|[^A-Za-z0-9])S\d{1,2}E(\d{1,3})(?![0-9])/i.exec(t)
  if (sxe) return Number(sxe[1])
  const dash = /(?:^|[^A-Za-z0-9])-\s*(\d{1,3})(?:v\d)?\s*(?:[[(]|$)/.exec(t)
  return dash ? Number(dash[1]) : null
}

/**
 * Accepted rows that name a season or episode the target did not ask for.
 *
 * Asked against `target.rawSearchTitles` — the titles exactly as AniList and the mapping
 * sources give them — not `target.titles`. The expanded set is the title pipeline's output,
 * and this check exists partly to catch the pipeline; reading its own product back would let a
 * bug there excuse the accepts it caused.
 *
 * @param {Array<{ title: string, isPack?: boolean, seadex?: boolean }>} accepted
 * @param {any} target
 * @returns {Array<{ kind: string, title: string, got: any, want: any }>}
 */
export function precisionViolations (accepted, target) {
  // An entry with no season hint makes no season claim, so there is nothing to contradict.
  //
  // `resolveSeasonHint` returns null *on purpose* for MOVIE, for `episodes === 1`, and for
  // OVA/ONA/SPECIAL/MUSIC whose titles carry no season wording — ani.zip's season for an
  // extra is the parent franchise slot (`Macross Dynamite 7` → 7), not an AniList cour.
  // Defaulting that to 1 invents a claim the entry declined to make, and then flags every
  // release that names the season the extra actually belongs to. `Show S2 - OVA` was
  // already exempt via `isSeasonTaggedStandaloneExtra`; this is the same concession for the
  // rows that do not happen to spell the extra kind out (`High Card 2nd Season - The
  // Flowers Bloom`, `BEASTARS S03E13`, `Oreimo S2 Specials`).
  //
  // Measured 2026-08-25 across five corpora: 531 reported violations → 25, and every row it
  // silences sits on a null-hint entry. **This is bookkeeping, not progress.** It does not
  // change one matcher decision, and it silences all 10 rows that `shared-key-audit.mjs`
  // proves wrong by construction — so it must never be read as the precision metric. That
  // job belongs to the shared-key audit, which needs no season model at all.
  const hinted = Number(target.seasonHint) > 0
  const want = hinted ? Number(target.seasonHint) : 1
  const ownNames = target.rawSearchTitles || []
  const allowed = new Set(allowedSearchEpisodes(target))
  // Season zero is the specials strand. For an entry that *is* an extra, an `S00E02` row is
  // its own numbering and comparing it against the parent's episode set flags the right
  // file — 713 of 26,706 flags on the mal-top corpus, e.g. `Dr. Stone … S00E02 - Ryusui`
  // against the entry `Dr. STONE: Ryuusui`.
  //
  // For a multi-episode TV target it is the opposite: a specials episode offered where a
  // numbered season episode was asked for is a real bad accept, so the exemption is
  // withheld there rather than applied to every row that carries the tag.
  const fmt = String(target.format || '').toUpperCase()
  const targetIsAnExtra =
    fmt === 'OVA' || fmt === 'ONA' || fmt === 'SPECIAL' || fmt === 'MOVIE' ||
    Number(target.latestAired) <= 1
  /** @type {Array<{ kind: string, title: string, got: any, want: any }>} */
  const out = []
  for (const a of accepted || []) {
    if (a.seadex) continue
    const title = String(a.title || '')
    const span = releaseSeasonSpan(title)
    // Precision is an evidence-backed metric. `releaseSeasonFromTitle` deliberately makes
    // helpful guesses for matching, but a value it inferred is not proof that an accepted row
    // is wrong. Only a season the release literally declares may contribute a violation.
    const statedSeason = seasonTokenFromReleaseTitle(title)
    const season = statedSeason ?? releaseSeasonFromTitle(title)
    if (
      hinted &&
      season != null &&
      statedSeason != null &&
      season !== want &&
      !(span && want >= span.lo && want <= span.hi) &&
      // A box that says in words that it holds the whole franchise holds this season too.
      !declaresWholeFranchise(title) &&
      // Season zero is the specials strand — where an OVA / SPECIAL entry actually lives,
      // not a claim to be a different season. `Dr. Stone (2019) - 036 - S00E02 - Ryusui`
      // *is* the entry `Dr. STONE: Ryuusui`. 713 flags, none of them real.
      !(targetIsAnExtra && /\bS0*0(?:E\d+|\b)/i.test(title)) &&
      // A standalone OVA/ONA/SPECIAL commonly states its parent season. That does not make
      // it a different season of the target entry; it is the target entry's own release.
      !isSeasonTaggedStandaloneExtra(title, target, statedSeason) &&
      season !== 0 &&
      // The Roman numeral or trailing digit is the show's *own name*, so `want` is fiction:
      // `Berserk: Ougon Jidai-hen III` reads as season 3, `Tales of Zestiria the X` as
      // season 10, and every correct release of those entries scores a violation. The
      // resolver already asks these two before its own season gate; the checker must ask
      // the same questions or it flags an entry's only legitimate releases. 1,311 flags.
      !romanSeasonIsTitleIdentity(title, ownNames) &&
      !arabicSeasonIsTitleIdentity(title, ownNames, season) &&
      // The digit is a word of the entry's own name and the release spells that whole
      // name out, number included — so it names this entry, not a season of it. A release
      // naming a *different* installment fails the same test and is still flagged.
      !numberBelongsToTitle(title, ownNames, season)
    ) {
      out.push({ kind: 'wrong_season', title, got: season, want })
      continue
    }
    // A pack legitimately spans episodes; only single-episode rows are checked. The title
    // test has to agree: "Hanako-kun - 01 - 12" is a batch, but a naive scan walks past
    // " - 01 " (no bracket after it) and reads " - 12 [" as episode 12.
    //
    // Read the span with the real parser rather than "two numbers near a dash". That regex
    // matched `No. 6 - 06` and `Boku no Hero Academia 2 - 02` — a title whose own trailing
    // number sits next to the episode — and skipped the episode check on exactly the rows
    // where the resolver was handing out the wrong episode. The blind spot was total: the
    // whole title-number bypass class scored as clean, so the corpus figure computed with
    // the old test cannot see it at all.
    if (a.isPack || releaseEpisodeSpan(title)) continue
    // Same two exemptions as the season branch. A whole-franchise box names no single
    // episode even when the indexer did not flag it as a batch, and an `S00E02` is the
    // specials strand's own numbering — the entry asked for is *that* special, so
    // comparing its index against the parent's `allowed` set flags the right file.
    if (declaresWholeFranchise(title)) continue
    if (targetIsAnExtra && /\bS0*0E\d+/i.test(title)) continue
    const ep = explicitEpisodeFromTitle(title)
    const statedEpisode = statedEpisodeFromTitle(title)
    if (ep && statedEpisode != null && ep.episode === statedEpisode && allowed.size && !allowed.has(ep.episode)) {
      out.push({ kind: 'wrong_episode', title, got: ep.episode, want: [...allowed].join('/') })
      continue
    }
    // A cross-show check belongs here — "An Explosion on This Wonderful World" matching
    // a KonoSuba target is the one bad-accept class season/episode cannot see. Not
    // shipped: full-title containment rejects legitimate variants (Yameii's
    // "Mushoku Tensei - Jobless Reincarnation - S02E13" is the right show under
    // season-continuous numbering), while a shared-prefix test is too loose to separate
    // Shukufuku-wo from Bakuen-wo, which is the case worth catching. A noisy check is
    // worse than none: it teaches you to ignore the metric.
  }
  return out
}

/**
 * `rawSearchTitles` rebuilt for offline replay.
 *
 * The probe assembles this from AniList plus the ani.zip title map filtered to
 * `x-jat`/`en`/`ja-latn`. Replay has no network, so the recorded `mappingTitles` stands in for
 * the filtered map — the same strings the probe put in `target.mappingTitles` at the time.
 * Close but not identical: the probe's language filter can admit a title that did not survive
 * into `mappingTitles`. Erring narrow is the safe direction here, because a missing own-name
 * makes `numberBelongsToTitle` *stricter* and so over-reports rather than hides a violation.
 *
 * @param {any} m AniList media record from the library export
 * @param {string[]} mappingTitles recorded on the probe
 */
export function replayRawSearchTitles (m, mappingTitles) {
  return [...new Set([
    m?.title?.romaji,
    m?.title?.english,
    m?.title?.userPreferred,
    ...(m?.synonyms || []),
    ...(mappingTitles || [])
  ].map((t) => String(t || '').trim()).filter((t) => t.length > 1))]
}
