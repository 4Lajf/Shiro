/**
 * Variety ordering for the search modal.
 *
 * The comparator in `sortEngine.js` answers "which release is best?". That is the right
 * question for unattended grabbing, which picks exactly one thing and nobody is watching —
 * but it is the wrong question for a list a person is reading. Ranked purely by score, the
 * top of the list fills with near-identical releases: five encodes of the same source from
 * five groups, differing by a few points nobody can see. Somebody who wants a 400 MB
 * mini-encode, or a 20 GB remux, has to scroll past all of it.
 *
 * So the ranking is left exactly as it is and the *display* is diversified: the top slots are
 * chosen to span as many kinds of release as the results contain. Nothing here changes what
 * a download picks — every download still takes the comparator's best.
 *
 * Only `releaseQuality.js` is imported, which has no imports of its own, so this stays
 * loadable in the plain-Node selftest.
 */
import { detectCodec, detectSourceClass, isRawDiscImage } from './releaseQuality.js'
// Generated data, no imports of its own — keeps this module loadable in the plain-Node selftest.
// Via the tier, not the generated data file — the tier's set is refreshed from GitHub at
// startup, so importing the raw seed here would pin the head to whatever was last scraped.
import { isFansubGroup } from './fansubTier.js'
// No imports of its own either, so the selftest can still load this file under plain Node.
import { foldAlnum } from './titleNormalize.js'
import { foldGroupFamily } from './groupFold.js'

/**
 * How many leading slots the variety pass arranges. Beyond this, pure comparator order.
 *
 * Twenty, not ten. Ten was sized for a head that arranged only by *shape* — one row per
 * `source|codec|sizeBand` — where ten kinds is already more than most pools contain. The
 * section ladder adds guaranteed slots chosen by *identity* (the group this show was last
 * taken from, SeaDex, fansubs, the disc pair, the named rippers), and on a recent-but-finished
 * popular show those populations all exist at once and consume the head between them, leaving
 * the shape fill — the only thing that guarantees the mini/tiny tier appears at all — with
 * nothing. Twenty absorbs both.
 */
export const VARIETY_TOP_N = 20

/**
 * Slots reserved for disc sources before diversification begins.
 *
 * Blu-ray leads because it is a better *source* outright rather than a better encode of the
 * same source — a different master, not a judgement call. Two slots, not more: a popular
 * show can have forty Blu-ray encodes, and letting them take the shelf reproduces exactly
 * the uniformity this exists to break.
 */
export const BD_LEAD_SLOTS = 2

/**
 * How many entries one release group may hold in the arranged region.
 *
 * A group that posts a release in five flavours would otherwise crowd out four other groups
 * while adding almost nothing — its five entries are far more alike than five groups' would
 * be. The cap applies only to the arranged slots; the rest of the list is unrestricted.
 */
export const MAX_PER_GROUP_IN_TOP = 1

/**
 * How many disc-sourced rows the arranged head may contain in total.
 *
 * Three leaves room for the two lead slots (best remux, best Blu-ray encode) plus one more,
 * while still guaranteeing the rest of the head goes to other kinds — WEB, web-rip and the
 * mini-encodes that were being squeezed out entirely.
 */
export const MAX_DISC_IN_TOP = 3

/**
 * Slots reserved for actual fansub groups.
 *
 * Three, up from the single slot the variety pass reserved. One slot answers "does a fansub
 * of this exist"; it does not let anyone *choose* between fansubs, which on a show with a
 * living fansub scene is the choice that matters most. Three is affordable now the head is
 * twenty, and is bounded rather than "all fansubs" because on a popular back-catalogue show
 * the fansub population runs to dozens — enough to consume the whole head and leave every
 * section below it unrendered.
 */
export const FANSUB_SLOTS = 3

/**
 * Slots reserved for the named simulcast rippers.
 *
 * Two guaranteed names plus one alternate, so three. The section collapses to zero on any
 * pre-2016 show, which is what makes a promise this large affordable.
 */
export const RIPPER_SLOTS = 3

/**
 * Rippers guaranteed a slot when present, folded as `groupKey` folds.
 *
 * Not a quality ranking — these are the names a viewer following a currently-airing show
 * looks for by reflex, and the list should answer "is it up from the usual place yet?"
 * without being searched. Deliberately a short, named list rather than a computed class:
 * `isFansubGroup` already separates fansubs from rippers, but *which* rippers a person
 * recognises is a fact about the audience, not about the release.
 *
 * Erai alone is a hard guarantee. SubsPlease shares a slot with HorribleSubs (its
 * predecessor until Oct 2020) via `RIPPER_ALTERNATES` — same niche, never both airing.
 */
const GUARANTEED_RIPPERS = ['erairaws']

/**
 * Ripper preference ladders — the first name present claims the slot, the rest do not.
 *
 * SubsPlease / HorribleSubs and ASW / EMBER each occupy one viewer position, so guaranteeing
 * both names of a pair would spend two slots to say one thing.
 */
const RIPPER_ALTERNATES = [['subsplease', 'horriblesubs'], ['asw', 'ember']]

/** Source classes that count against `MAX_DISC_IN_TOP`. */
const DISC_SOURCES = new Set(['bd', 'remux'])

/**
 * Size-per-episode boundaries for a *24-minute* TV episode, in bytes, by unit system.
 *
 * The names are user-facing — they label the download-size preference — and the boundaries
 * match how releases actually cluster: sub-300 MiB micro-encodes, ~500 MiB mini-encodes,
 * the ~1.4 GiB standard WEB release, and everything Blu-ray-sized above that.
 *
 * Megabytes (`megabytes`) are what AutoGrab bands in from 2026-10-31 (pick.js `sizeOrdersOnly`, benchmark profile v34), in
 * the owner's words: "standard 1500 MB or below", mini under 500 MB, tiny under 300 MB, so the standard ceiling includes
 * 1500 MB itself; the settings screen states the same. Since the size preference only orders releases there, a release just
 * over it is tried later, never refused. Binary units (tiny 300 MiB, mini 500 MiB, standard 1.5 GiB, strict) stay the code
 * default for every other caller and for benchmark profiles v13-v33.
 * The decimal set (300 / 500 / 1500 MB, strict) was the default until
 * 2026-10-19 and stays only so benchmark profiles recorded under it replay exactly. It sat
 * just under the release it is named after: a SubsPlease / Erai-raws 1080p episode is
 * 1.4 GiB = 1503 MB, 0.2% over a 1500 MB ceiling, and 17% of the size refusals measured on
 * the 360-show live arm (140 of 802, in 69 shows) fit under 1.5 GiB per 24 minutes.
 *
 * The standard ceiling is 1.5 GiB, not 2 GB: a 2 GB ceiling swept in the low end of the
 * Blu-ray encodes the band exists to exclude. The settings screen states the same numbers.
 *
 * Movies and shorts are not 24 minutes. Callers pass the media's AniList `duration` so
 * `sizeBand` scales these ceilings linearly — otherwise every feature film (4–8 GB encodes)
 * lands in `huge` and AutoGrab's "standard" preference never finds a match.
 */
const MB = 1000 * 1000
const MIB = 1024 * 1024
const SIZE_BANDS_AT_24MIN = Object.freeze({
  binary: Object.freeze([
    ['tiny', 300 * MIB],
    ['mini', 500 * MIB],
    ['standard', 1536 * MIB]
  ]),
  decimal: Object.freeze([
    ['tiny', 300 * MB],
    ['mini', 500 * MB],
    ['standard', 1500 * MB]
  ]),
  // The third field: the ceiling itself is in the band ("1500 MB or below").
  megabytes: Object.freeze([
    ['tiny', 300 * MB],
    ['mini', 500 * MB],
    ['standard', 1500 * MB, true]
  ])
})

/** The unit systems a caller may band in. `megabytes` is AutoGrab's from 2026-10-31; `decimal` is for historical replays. */
export const SIZE_BAND_UNITS = /** @type {const} */ (['binary', 'decimal', 'megabytes'])
/** Binary units (MiB / GiB) since 2026-10-19; AutoGrab passes `megabytes` (pick.js `pickSizeBandUnits`). */
export const DEFAULT_SIZE_BAND_UNITS = 'binary'

/**
 * @param {string | null | undefined} units
 * @returns {ReadonlyArray<[string, number]>}
 */
function sizeBandRows (units) {
  return /** @type {any} */ (SIZE_BANDS_AT_24MIN[/** @type {'binary' | 'decimal' | 'megabytes'} */ (SIZE_BAND_UNITS.includes(/** @type {any} */ (units)) ? units : DEFAULT_SIZE_BAND_UNITS)])
}

/** Runtime the hardcoded band ceilings were measured against. */
export const REFERENCE_EPISODE_MINUTES = 24

/** Fallback when AniList left `duration` null on a movie entry. */
const MOVIE_DURATION_FALLBACK = 90

/** The bands a user can ask AutoGrab to prefer, smallest first. */
export const SIZE_BAND_NAMES = /** @type {const} */ (['tiny', 'mini', 'standard', 'huge'])

/**
 * How far to stretch the 24-minute band ceilings for this runtime.
 *
 * @param {number | null | undefined} episodeMinutes
 * @returns {number}
 */
export function sizeBandScale (episodeMinutes) {
  const m = Number(episodeMinutes)
  if (!Number.isFinite(m) || m <= 0) return 1
  // Clamp absurd AniList outliers (multi-hour "episodes", 0-minute stubs) so ceilings stay sane.
  const clamped = Math.min(Math.max(m, 1), 240)
  return clamped / REFERENCE_EPISODE_MINUTES
}

/**
 * The per-episode byte ceiling of a band at this runtime, or `null` for a band with no
 * ceiling (`huge`) or an unknown name. Rounded to whole bytes; evidence only — `sizeBand`
 * keeps comparing against the unrounded figure.
 *
 * @param {string} band
 * @param {number | null | undefined} [episodeMinutes]
 * @param {string} [units] `SIZE_BAND_UNITS`; defaults to `DEFAULT_SIZE_BAND_UNITS`
 * @returns {number | null}
 */
export function sizeBandCeilingBytes (band, episodeMinutes, units = DEFAULT_SIZE_BAND_UNITS) {
  const row = sizeBandRows(units).find(([name]) => name === band)
  return row ? Math.round(Number(row[1]) * sizeBandScale(episodeMinutes)) : null
}

/**
 * Best available episode runtime for size banding.
 *
 * Prefers AniList `duration`. When that is missing on a MOVIE, assume ~90 minutes so a
 * feature film is not judged against 24-minute TV ceilings (which would call every encode
 * "huge").
 *
 * @param {{ duration?: number | null, format?: string | null } | null | undefined} mediaOrTarget
 * @returns {number}
 */
export function episodeMinutesForSize (mediaOrTarget) {
  const d = Number(mediaOrTarget?.duration)
  if (Number.isFinite(d) && d > 0) return d
  const fmt = String(mediaOrTarget?.format || '').toUpperCase()
  if (fmt === 'MOVIE') return MOVIE_DURATION_FALLBACK
  return REFERENCE_EPISODE_MINUTES
}

/**
 * Whether this target is a film, for the purpose of dividing bytes by episodes.
 *
 * A film is one thing. Every "how many episodes does this cover" guess has to stop short
 * of it, because dividing a feature by a guessed cour length understates it by an order of
 * magnitude — a 13 GiB remux of a 106-minute film read as 1.1 GiB "per episode" and banded
 * `standard`, so the size preference that exists to refuse it waved it through.
 *
 * Format is the reliable signal; `episodes`/`latestAired` are frequently null on film
 * entries, which is exactly when the cour guess fires.
 *
 * @param {{ format?: string | null } | null | undefined} target
 * @returns {boolean}
 */
export function isFilmTarget (target) {
  return String(target?.format || '').toUpperCase() === 'MOVIE'
}

/** Collection words that mean "more than one film" without saying how many. */
const FILM_COLLECTION_RX = /all\s+movies?\b|complete\s+movie|movie\s+series|full\s+series|\bcomplete\b|\bmovies\b|\bcollection\b/i
/**
 * Series lengths that are stated as a word rather than a number.
 * @type {Array<[RegExp, number]>}
 */
const FILM_COUNT_WORDS = [[/\btrilogy\b/i, 3], [/\b(?:tetralogy|quadrilogy)\b/i, 4], [/\bpentalogy\b/i, 5]]

/**
 * `Movies 1 - 8`, and nothing that merely looks like it.
 *
 * Both numbers are fenced with `(?!\w)` / `(?<!\w)` because a release name is mostly
 * numbers: `Movie 1 - 1080p` read 1–10 and `Movie 1 - 2010` read 1–20, so a *single* film
 * got divided by ten or twenty and banded `tiny` — the exact promotion of an oversized
 * remux this whole path exists to stop, arrived at from the other side.
 */
const FILM_RANGE_RX = /movies?\s*(?<!\w)(\d{1,2})(?!\w)\s*[-–—~]+\s*(?<!\w)(\d{1,2})(?!\w)/i

/** Nothing sane covers more films than this; past it the match was a coincidence. */
const MAX_FILMS_IN_PACK = 20

/** All a plural marker promises. Used as the divisor when the title states no count. */
const MIN_FILMS_IN_COLLECTION = 2

/**
 * How many films a release covers, read off its title.
 *
 * Only consulted for a film target, where AniList says the entry is one movie of a given
 * runtime and the release may still be the whole set. `Kara no Kyoukai (All Movies)` is
 * 4.9 GiB of *eight* films — judged against one film's 50 minutes that is 105 MB/min and
 * bands `huge`, when the honest figure is 15 MB/min and bands `mini`.
 *
 * Three answers, and the third is the important one:
 * - a stated count (`Movies 1 - 8`, `6 Movies`, `Trilogy`) → that number
 * - nothing collection-ish → `1`, an ordinary single film
 * - a collection word with no number (`All Movies`, `Complete Movie Series`) → `2`
 *
 * Two, not "unknown". A plural marker guarantees at least two films and says nothing more,
 * and two is that guarantee — the *floor*, so the row bands larger than it may be and never
 * smaller, which is the direction `episodeSpanForSize` already commits to a few lines up.
 *
 * Reporting it unmeasured instead reads as the humbler answer and is not: `unknown` ranks
 * at `SIZE_BAND_NAMES.length`, **ahead of every measured overflow row**. A 58 GiB
 * `[ALL MOVIES]` pack would have overtaken a measured 13 GiB feature by declining to say
 * anything about itself — the same promotion-by-silence the band ceiling exists to stop.
 * Guessing a franchise length would be the cour guess again; taking the floor is not a
 * guess, and the two rows this was reported against clear it: `Kara no Kyoukai (All
 * Movies)` at 4.9 GiB and `Broken Blade (Complete Movie Series)` at 3.6 GiB both band
 * `standard` over two, while the 41 and 58 GiB collections stay `huge` over the same two.
 *
 * @param {string} title
 * @returns {number} films covered — a stated count, else 2 for a collection, else 1
 */
export function filmsCoveredFromTitle (title) {
  const s = String(title || '')
  if (!s) return 1
  const range = s.match(FILM_RANGE_RX)
  if (range) {
    const lo = Number(range[1])
    const hi = Number(range[2])
    const span = hi - lo + 1
    if (lo >= 1 && hi >= lo && span <= MAX_FILMS_IN_PACK) return span
  }
  const counted = s.match(/\b(\d{1,2})\s*movies\b/i)
  if (counted) {
    const n = Number(counted[1])
    if (n > 0 && n <= MAX_FILMS_IN_PACK) return n
  }
  for (const [rx, n] of FILM_COUNT_WORDS) if (rx.test(s)) return n
  return FILM_COLLECTION_RX.test(s) ? MIN_FILMS_IN_COLLECTION : 1
}

/**
 * Rough size class per episode.
 *
 * Per episode, not per file: a 20 GB season pack and a 20 GB single episode are wildly
 * different things, and banding on total size would call them the same. Bands are coarse on
 * purpose — the point is only to notice that two releases are *different kinds of thing*,
 * not to rank them.
 *
 * @param {number} bytesPerEpisode
 * @param {number | null | undefined} [episodeMinutes] AniList duration; scales the 24-min ceilings
 * @param {string} [units] `SIZE_BAND_UNITS`; defaults to `DEFAULT_SIZE_BAND_UNITS`
 * @returns {'tiny' | 'mini' | 'standard' | 'huge' | 'unknown'}
 */
export function sizeBand (bytesPerEpisode, episodeMinutes, units = DEFAULT_SIZE_BAND_UNITS) {
  const n = Number(bytesPerEpisode)
  if (!Number.isFinite(n) || n <= 0) return 'unknown'
  const scale = sizeBandScale(episodeMinutes)
  for (const [name, ceiling, inclusive] of sizeBandRows(units)) {
    if (n < ceiling * scale || (inclusive && n <= ceiling * scale)) return /** @type {any} */ (name)
  }
  return 'huge'
}

/**
 * What kind of release this is, for the purpose of telling it apart from another.
 *
 * Source, codec and size band together — the three axes a viewer actually chooses between.
 * Resolution is deliberately excluded: it is already a hard gate above the score when the
 * user has picked one, so spreading across it would offer resolutions they ruled out.
 *
 * @param {any} candidate
 * @param {number | null | undefined} [episodeMinutes]
 * @returns {string}
 */
export function varietyProfile (candidate, episodeMinutes) {
  const title = candidate?.title || ''
  const parsed = candidate?.parseObject || candidate?.parsed || null
  const source = detectSourceClass(title, parsed)
  // Assumed rather than `unknown`: an untagged release is AVC, the score already treats it
  // as AVC, and a separate `unknown` bucket would offer a viewer "the other kind" that is in
  // fact the same kind — while making a genuinely different kind wait behind it.
  const codec = detectCodec(title, parsed, { assumeDefaults: true })
  return `${source}|${codec}|${sizeBand(bytesPerEpisode(candidate), episodeMinutes)}`
}

/**
 * Whether this row is a release a viewer could be choosing between kinds of.
 *
 * This started as "did we read a source or a codec off the title?", which caught the thing
 * it was aimed at — measured on Death Note and Cowboy Bebop, raw disc images (`[BDMV] Death
 * Note`, `Steins;Gate 2xBD50 2xBD25`) were taking places in the top five despite containing
 * no playable episode file — and also caught something it was never aimed at. A plain
 * `[Group] Show - 04 [1080p]` names neither source nor codec, so **the single most common
 * shape of release on Nyaa** was ruled unreadable and passed over for a slot, in favour of
 * whatever row happened to spell out `x265`.
 *
 * Both halves are now stated directly instead of inferred from silence: an untagged release
 * is AVC (`varietyProfile`), and a raw disc dump is recognised by name (`isRawDiscImage`).
 * What is left is the actual question — is there an episode in here to watch?
 *
 * A release still ranks normally when this is false; it just cannot *claim a variety slot*.
 *
 * @param {any} candidate
 * @returns {boolean}
 */
export function isIdentifiable (candidate) {
  const title = candidate?.title || ''
  const parsed = candidate?.parseObject || candidate?.parsed || null
  return !isRawDiscImage(title, parsed)
}

/**
 * Whether `size` is already one episode's bytes.
 *
 * Torrentio resolves a specific file inside the torrent and reports that file's size, not
 * the torrent's. Dividing that figure by the pack span counts the division twice and hands
 * a complete-series row a per-episode size ~25× better than it earned — measured on Attack
 * on Titan, `[Trix] … (S01-04 + OVAs) (COMPLETE)` arrived as 322 MB covering 25 episodes.
 *
 * The explicit flag is the source of truth (`mapTorrentioStream` sets it). `host ===
 * 'torrentio'` is the fallback so a ledger written before the flag existed still scores
 * honestly on replay, which is what the live browse page does with every probe so far.
 *
 * @param {any} candidate
 * @returns {boolean}
 */
export function sizeMeasuresOneFile (candidate) {
  if (candidate?.sizeIsPerFile || candidate?.item?.sizeIsPerFile) return true
  const host = candidate?.host || candidate?.item?.host
  return host === 'torrentio'
}

/**
 * Size per episode — a pack's total divided by what it covers.
 *
 * Exported because `sortEngine.js` needs the same arithmetic for the download-size
 * preference, and two copies of it would drift.
 *
 * @param {any} candidate
 * @returns {number}
 */
export function bytesPerEpisode (candidate) {
  const size = Number(candidate?.size)
  if (!Number.isFinite(size) || size <= 0) return 0
  if (sizeMeasuresOneFile(candidate)) return size
  const eps = Number(candidate?.episodesCovered)
  return Number.isFinite(eps) && eps > 1 ? size / eps : size
}

/**
 * Folded group name, or `''` when the release is not attributed to one.
 *
 * Unattributed releases must not share a key. Upstream folds everything it cannot identify
 * to the single label "No Group", and treating that as one group would cap a whole pool of
 * unrelated releases at one slot — suppressing variety among exactly the rows that most
 * need spreading. Measured on real pools, "No Group" is the *majority* key, so this is the
 * common case rather than an edge one.
 *
 * @param {any} candidate
 * @returns {string}
 */
function groupKey (candidate) {
  const g = candidate?.parseObject?.release_group ??
    candidate?.parsed?.releaseGroup ??
    candidate?.releaseGroup ?? ''
  const folded = String(g).trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  return folded === 'nogroup' || folded === 'unknown' ? '' : folded
}


/**
 * What makes two rows the same release.
 *
 * Two axes, because neither alone covers the pool:
 *
 * - **infoHash** is the only thing that catches the real cross-host case. The same torrent
 *   arrives from Nyaa, AnimeTosho and SeaDex under *three different titles* — that
 *   disagreement is precisely why `mergeByHash` exists and why the title that survives its
 *   merge was worth fixing. A title comparison cannot see through it.
 * - **The folded title** catches what the hash cannot: rows that carry no hash at all
 *   (some Usenet), and genuine re-uploads of one release under two hashes.
 *
 * The fold is deliberately loose — `foldAlnum`, the same folding `fansubTier` uses — but not
 * lossy in the ways that matter here. It keeps every alphanumeric, so the group, the
 * resolution and the CRC all survive: `[MTBB] … (BD 1080p)` and `[MTBB] … (BD 720p)` stay
 * distinct, as do two groups' encodes of the same film. What it drops is punctuation and
 * spacing, which is exactly where two hosts' renderings of one release differ.
 *
 * `kind` scopes both. An NZB and a torrent of the same release are not duplicates: they are
 * two ways of obtaining it, they live in different sections, and only one may be reachable.
 *
 * @param {any} candidate
 * @returns {{ kind: string, hash: string, title: string }}
 */
export function releaseIdentity (candidate) {
  const kind = String(candidate?.kind || 'torrent').toLowerCase()
  const hash = String(candidate?.infoHash ?? candidate?.hash ?? '').trim().toLowerCase()
  return { kind, hash, title: foldAlnum(candidate?.title || '') }
}

/** Same named release across codec/resolution/checksum variants. This is an
 * inspection-order hint, never identity proof or a reason to discard a torrent.
 * Episode/season spans, work words, sources and audio labels remain distinct.
 */
export function deliveryAttemptFamily (candidate) {
  const title = String(candidate?.title || '')
  const explicitGroup = candidate?.parsed?.releaseGroup || candidate?.parseObject?.release_group ||
    candidate?.releaseGroup || candidate?.group || title.match(/^\s*\[([^\]]+)\]/)?.[1] || ''
  const group = foldAlnum(explicitGroup)
  if (!group || /^(?:nogroup|unknown|1080p|720p|480p|hevc|avc|av1|bd|raw)$/.test(group)) return null
  const stem = title
    .replace(/\[[a-f\d]{8}\]/gi, '')
    .replace(/\b\d{3,4}\s*[x×]\s*\d{3,4}\b/gi, '')
    .replace(/\b(?:2160|1080|720|576|540|480|360)[pi]\b/gi, '')
    .replace(/\b(?:HEVC|AVC|AV1|[xh][ .]?26[45]|Hi10|(?:8|10|12)[ -]?bits?)\b/gi, '')
    .replace(/\bv\d+\b/gi, '')
    .replace(/\.(?:mkv|mp4|avi|m4v|webm)$/i, '')
  return `${candidate?.kind || 'torrent'}:${group}:${foldAlnum(stem)}`
}

/**
 * Drop repeats, keeping the first occurrence of each release.
 *
 * Order-sensitive on purpose: call it on an already-ranked list and the copy that survives is
 * the best-ranked one. Called before crowning for the same reason — crowning a row that dedup
 * is about to remove would leave the list with no "Best Release" badge at all.
 *
 * Both keys are recorded for every surviving row, not just the one that matched. A hashed row
 * and a hashless row of the same release only meet on the title, so a hashed row that never
 * registered its title would let its hashless twin through behind it.
 *
 * Unlike `diversifyTop`, this genuinely removes rows. That is the point — a repeat is not a
 * badly-placed row, it is the same thing twice — but it means it must run over the whole list
 * a section is drawn from, never over a head, or the removed row reappears from behind.
 *
 * @param {any[]} rows
 * @returns {any[]}
 */
export function dedupeByIdentity (rows) {
  const list = Array.isArray(rows) ? rows : []
  const seenHashes = new Set()
  const seenTitles = new Set()
  /** @type {any[]} */
  const out = []
  for (const row of list) {
    const { kind, hash, title } = releaseIdentity(row)
    const hashKey = hash ? `${kind}:${hash}` : ''
    const titleKey = title ? `${kind}:${title}` : ''
    if (hashKey && seenHashes.has(hashKey)) continue
    if (titleKey && seenTitles.has(titleKey)) continue
    if (hashKey) seenHashes.add(hashKey)
    if (titleKey) seenTitles.add(titleKey)
    out.push(row)
  }
  return out
}

/**
 * Arrange the head of an already-ranked list as an explicit section ladder.
 *
 * Takes the comparator's order as given — every candidate's *quality* judgement is already
 * made, and this only chooses which of the good ones to show first. The list is never
 * filtered: everything not promoted keeps its ranked position behind the arranged head, so
 * no release becomes unreachable.
 *
 * Six sections, each with a stated reason to exist, claiming in order:
 *
 * | # | Section  | Slots | Rule                                                         |
 * |---|----------|-------|--------------------------------------------------------------|
 * | 1 | recent   | 0–1   | the group this show was last actually taken from             |
 * | 2 | seadex   | 0–n   | curated rows, alive only                                     |
 * | 3 | fansub   | 0–3   | `isFansubGroup`; distinct profiles first, then best score    |
 * | 4 | disc     | 0–2   | best remux, then best Blu-ray encode                         |
 * | 5 | ripper   | 0–3   | the named simulcast rippers                                  |
 * | 6 | (none)   | rest  | the profile fill, then ranked order                          |
 *
 * **A claimed row is removed from the pool and cannot be claimed again.** That is what makes
 * the section badge in the card meaningful — exactly one section applies to any row — and it
 * is why the sections rarely sum to their maximum. They overlap heavily: the recently
 * selected row is nearly always a row some later section would have taken anyway, and SeaDex
 * curates fansub encodes and Blu-ray releases, so promoting it above section 3 means the
 * fansub slots hold the *second* through *fourth* best fansubs. That is intended.
 *
 * Sections 1–5 are all **identity**-based — who released it. Nothing in them is shape-based,
 * so section 6 must keep the profile fill: it is the only thing that guarantees the mini and
 * tiny tier appears at all, since on a disc-heavy pool plain score order fills the tail with
 * more disc.
 *
 * @param {any[]} ranked already sorted best-first
 * @param {{ lastGroup?: string, curated?: (candidate: any) => boolean, topN?: number, bdLead?: number, perGroup?: number, maxDisc?: number, fansubSlots?: number, ripperSlots?: number, episodeMinutes?: number | null }} [opts]
 * @returns {any[]}
 */
export function arrangeLadder (ranked, opts = {}) {
  const list = Array.isArray(ranked) ? ranked.slice() : []
  // Stale tags are worse than none: these rows survive a re-sort, and a badge naming a
  // section that no longer claimed the row would be a confident lie rather than a gap.
  for (const c of list) if (c && typeof c === 'object') c.ladderSection = null
  if (list.length < 3) return list

  const topN = Math.max(0, opts.topN ?? VARIETY_TOP_N)
  const bdLead = Math.max(0, opts.bdLead ?? BD_LEAD_SLOTS)
  const perGroup = Math.max(1, opts.perGroup ?? MAX_PER_GROUP_IN_TOP)
  const maxDisc = Math.max(0, opts.maxDisc ?? MAX_DISC_IN_TOP)
  const fansubSlots = Math.max(0, opts.fansubSlots ?? FANSUB_SLOTS)
  const ripperSlots = Math.max(0, opts.ripperSlots ?? RIPPER_SLOTS)
  const episodeMinutes = opts.episodeMinutes
  if (!topN) return list

  /**
   * Curation is passed in rather than read here.
   *
   * "Alive" lives in `rankCandidates.js`, which pulls in most of the grab module; importing
   * it would cost this file the plain-Node loadability the selftest depends on. The caller
   * already holds both facts, so it states the predicate instead.
   */
  const isCurated = typeof opts.curated === 'function' ? opts.curated : () => false
  // Family fold so a learned HorribleSubs preference still claims a SubsPlease row (and
  // the reverse) — same simulcast lineage, different era.
  const lastKey = foldGroupFamily(opts.lastGroup || '')

  /** @type {any[]} */
  const pool = list
  const slots = topN

  const taken = new Set()
  const profiles = new Set()
  const groupCounts = new Map()
  /** @type {any[]} */
  const arranged = []

  let discCount = 0

  /**
   * Per-row facts, computed once.
   *
   * Every predicate below runs inside a `findIndex`, so each was re-deriving its answer on
   * roughly `topN × pool` rows — about a thousand regex passes over titles for a 100-row
   * pool, per search, to produce values that cannot change while the loop runs. Keyed by the
   * row object, so identity is the cache key and nothing needs invalidating.
   *
   * @type {Map<any, { profile: string, disc: boolean, identifiable: boolean, group: string }>}
   */
  const facts = new Map()
  const factsFor = (candidate) => {
    let f = facts.get(candidate)
    if (!f) {
      const title = candidate?.title || ''
      const parsed = candidate?.parseObject || candidate?.parsed || null
      const source = detectSourceClass(title, parsed)
      const rawGroup = candidate?.parseObject?.release_group ??
        candidate?.parsed?.releaseGroup ?? candidate?.releaseGroup ?? ''
      f = {
        profile: varietyProfile(candidate, episodeMinutes),
        disc: DISC_SOURCES.has(source),
        identifiable: !isRawDiscImage(title, parsed),
        group: groupKey(candidate),
        fansub: isFansubGroup(rawGroup)
      }
      facts.set(candidate, f)
    }
    return f
  }

  const isDiscRow = (candidate) => factsFor(candidate).disc

  /**
   * @param {any} candidate
   * @param {number} index
   * @param {string | null} [section] the ladder section claiming it; `null` is section 6,
   *   which deliberately carries no badge — the absence is the signal.
   */
  const claim = (candidate, index, section = null) => {
    const f = factsFor(candidate)
    taken.add(index)
    profiles.add(f.profile)
    if (f.group) groupCounts.set(f.group, (groupCounts.get(f.group) || 0) + 1)
    if (f.disc) discCount++
    if (candidate && typeof candidate === 'object') candidate.ladderSection = section
    arranged.push(candidate)
  }

  /**
   * First unclaimed row satisfying `want`, in ranked order.
   * @param {(candidate: any, index: number) => boolean} want
   */
  const firstFree = (want) => pool.findIndex((c, idx) => !taken.has(idx) && want(c, idx))

  const groupIsFull = (candidate) => {
    const { group } = factsFor(candidate)
    return !!group && (groupCounts.get(group) || 0) >= perGroup
  }

  /**
   * Disc rows are bounded across the whole arranged head, not only the lead slots.
   *
   * Without this the head fills with Blu-rays. `varietyProfile` is source|codec|sizeBand, so
   * BD-avc, BD-av1 and BD-hevc are three *different kinds* and phase 2 happily takes all of
   * them — measured on Mushoku Tensei, 8 of the top 10 were disc across 10 distinct
   * profiles, every one of them "new". `bdLead` only ever bounded phase 1.
   *
   * The cap is the targeted fix. Coarsening the profile instead would also collapse
   * distinctions the spread depends on elsewhere.
   */
  const discIsFull = () => discCount >= maxDisc

  /**
   * Section 1 — the group this show was last actually taken from.
   *
   * One row, not all of that group's rows: the point is that the choice already made is
   * visible and reachable, not that one group takes the shelf. It costs the ladder almost
   * nothing, because this row is nearly always one a later section would have claimed
   * anyway; the only thing it spends is that it does not appear a second time.
   */
  if (arranged.length < slots && lastKey) {
    const i = firstFree((c) => foldGroupFamily(factsFor(c).group) === lastKey)
    if (i >= 0) claim(pool[i], i, 'recent')
  }

  /**
   * Section 2 — curated rows, alive only, unbounded.
   *
   * Above fansubs rather than below, which is the one ordering choice here with a visible
   * consequence: SeaDex usually *is* the best fansub encode, so section 3 holds the second
   * through fourth best. Unbounded because a curator naming two or three releases for a show
   * is stating that all of them are worth seeing, and truncating that says otherwise.
   */
  while (arranged.length < slots) {
    const i = firstFree((c) => isCurated(c))
    if (i < 0) break
    claim(pool[i], i, 'seadex')
  }

  /**
   * Section 3 — fansubs, three slots, distinct kinds preferred.
   *
   * Fansub releases are a different kind of thing from the re-encodes that dominate a modern
   * pool: an original translation with typeset signs and songs, rather than a re-mux of a
   * streaming service's subtitles. They are also rare — a handful of groups still working, a
   * few releases each — so on score alone they are buried under fifty rips of the same
   * episode, which is exactly the uniformity this pass exists to break.
   *
   * Three from *different* profiles before three from the same one: a group's 1080p and
   * 720p encodes of one release are two rows saying the same thing, and spending the whole
   * section on them buries the other groups this section exists to surface. When there is
   * no unseen profile left the cap falls back to best score, so the slots still fill.
   */
  let fansubsTaken = 0
  const fansubProfiles = new Set()
  while (fansubsTaken < fansubSlots && arranged.length < slots) {
    let i = firstFree((c) => factsFor(c).fansub && !fansubProfiles.has(factsFor(c).profile))
    if (i < 0) i = firstFree((c) => factsFor(c).fansub)
    if (i < 0) break
    fansubProfiles.add(factsFor(pool[i]).profile)
    claim(pool[i], i, 'fansub')
    fansubsTaken++
  }

  /**
   * Section 4 — the disc pair: best remux, then best Blu-ray encode.
   *
   * In that order so the two disc *kinds* are both represented rather than the top two
   * encodes of one. Blu-ray leads its own section because it is a better *source* outright
   * rather than a better encode of the same source — a different master, not a judgement
   * call. Two slots, not more: a popular show can have forty Blu-ray encodes, and letting
   * them take the shelf reproduces the uniformity this exists to break.
   */
  let discTaken = 0
  for (const want of ['remux', 'bd']) {
    if (discTaken >= bdLead || arranged.length >= slots) break
    const i = firstFree((c) =>
      detectSourceClass(c?.title || '', c?.parseObject || c?.parsed || null) === want
    )
    if (i >= 0) { claim(pool[i], i, 'disc'); discTaken++ }
  }

  /**
   * Section 5 — the named simulcast rippers.
   *
   * These are the groups a viewer following a currently-airing show recognises by name, and
   * "is it out from the usual place yet?" is a question the list should answer without being
   * searched. Guaranteed *if present, and alive* — they are simulcast rippers and simply do
   * not exist for a pre-2016 show, which is why this section collapses to zero on the back
   * catalogue and why the head can afford to promise it three slots.
   *
   * The alternates are a preference ladder, not two guarantees: ASW and EMBER occupy the
   * same position for the same viewer, so one slot goes to whichever is present, preferring
   * ASW.
   */
  let rippersTaken = 0
  const claimRipper = (key) => {
    if (rippersTaken >= ripperSlots || arranged.length >= slots) return false
    const i = firstFree((c) => factsFor(c).group === key)
    if (i < 0) return false
    claim(pool[i], i, 'ripper')
    rippersTaken++
    return true
  }
  for (const key of GUARANTEED_RIPPERS) claimRipper(key)
  for (const alternates of RIPPER_ALTERNATES) {
    for (const key of alternates) if (claimRipper(key)) break
  }

  // 6. Fill the rest with the best candidate of each kind not yet represented. Only rows we
  //    can actually describe compete for these slots — see `isIdentifiable`.
  while (arranged.length < slots) {
    let pick = pool.findIndex((c, idx) =>
      !taken.has(idx) && factsFor(c).identifiable && !profiles.has(factsFor(c).profile) &&
      !groupIsFull(c) && !(discIsFull() && factsFor(c).disc)
    )
    // Every kind already shown: relax the group cap before giving up, so a list dominated by
    // one prolific group still fills its slots rather than ending short. The disc cap is not
    // relaxed here — running out of *kinds* is not a reason to show a fourth Blu-ray.
    if (pick < 0) {
      pick = pool.findIndex((c, idx) =>
        !taken.has(idx) && factsFor(c).identifiable && !profiles.has(factsFor(c).profile) &&
        !(discIsFull() && factsFor(c).disc)
      )
    }
    // Nothing new left to show at all — the ranked pass below finishes the head.
    if (pick < 0) break
    claim(pool[pick], pick)
  }

  /**
   * Head still short: finish it in ranked order, still honouring the disc cap.
   *
   * Without this the cap is undone the moment it bites. The fill above stops as soon as no
   * new *kind* remains, and everything unarranged is appended in plain ranked order — which
   * on a disc-heavy pool is more disc, straight back into the visible head. The cap would
   * bound the arrangement and change nothing the user sees.
   *
   * Non-disc rows are preferred only while the cap is exceeded; once no non-disc row is
   * left, disc rows fill the rest rather than leaving the head short.
   */
  while (arranged.length < slots) {
    let pick = pool.findIndex((c, idx) => !taken.has(idx) && !(discIsFull() && isDiscRow(c)))
    if (pick < 0) pick = pool.findIndex((_, idx) => !taken.has(idx))
    if (pick < 0) break
    claim(pool[pick], pick)
  }

  const rest = pool.filter((_, idx) => !taken.has(idx))
  return [...arranged, ...rest]
}

/**
 * Put the "Best Release" badge on exactly one row: the best match that is not a curated pick.
 *
 * SeaDex rows are already marked as curated and lead the list on their own merit, so the
 * badge is most useful one step down — it answers "and if you don't want the curated one,
 * which is best?". That is also the row AutoGrab will take.
 *
 * Extracted from the component because the rule was wrong there in a way a unit test catches
 * instantly and a reading does not. The loop skipped SeaDex rows with a bare `continue`, so a
 * SeaDex row that `judgeModalResults` had already crowned kept `type: 'best'` while a second
 * row was crowned as well — **two** Best Release badges on the same list, on 16 of 30 shows
 * measured. Skipping a row for crowning and leaving its stale badge in place are different
 * things, and the `continue` conflated them.
 *
 * Mutates `type` in place, matching how the rows are rendered.
 *
 * @param {any[]} rows display rows in final ranked order
 * @returns {any[]} the same array
 */
export function crownBestRelease (rows) {
  const list = Array.isArray(rows) ? rows : []
  let crowned = false
  for (const r of list) {
    // Curated rows never take the badge — but they must still lose a stale one.
    //
    // Packs are *not* excluded. The old code skipped `type === 'batch'`, which nothing ever
    // set, so the branch was dead; turning batch detection on would have made two thirds of
    // all rows ineligible. The comparator ranks a pack equally with a single episode on
    // purpose — only the wanted episode's files are downloaded out of one — so the best
    // release genuinely can be a pack.
    if (r?.seadex) {
      if (r?.type === 'best') r.type = 'alt'
      continue
    }
    if (!crowned) { r.type = 'best'; crowned = true } else if (r.type === 'best') r.type = 'alt'
  }
  return list
}
