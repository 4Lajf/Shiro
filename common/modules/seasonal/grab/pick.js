/**
 * Pick best Nyaa/NZB candidate for a target.
 * Soft preferred groups: collect all acceptable items, rank once (preferred set → quality → seeders).
 * All Preferred Groups share equal preference; list order does not matter.
 * Never early-stops because ladder[0] already matched.
 */
import { acceptCandidate, groupLadder, configuredGroup, groupPreferencesFor, rankingSettings, rankingTarget, groupAdmissibleNow, heldForGroupDetail } from './filters.js'
import { parseReleaseTitle, applyIndexerMetadata } from '@/modules/anime/anitomyParse.js'
import { getSeasonalSettings, viewerLanguages } from '../settings.js'
import { markUncensoredSources } from './viewingFactors.js'
import { judgeRelease } from './identity.js'
import { parseEpisodeField } from './episodeField.js'
import { preferenceRank, compareReleaseCandidates, aliveRank, toRankCandidate, markSupersededVersions } from './rankCandidates.js'
import { matchesPreferredResolution, resolutionLadder } from './releaseQuality.js'
import { sizeBand, sizeBandCeilingBytes, bytesPerEpisode, episodeMinutesForSize, SIZE_BAND_NAMES, SIZE_BAND_UNITS, DEFAULT_SIZE_BAND_UNITS, sizeMeasuresOneFile, isFilmTarget, isIdentifiable, deliveryAttemptFamily } from './variety.js'
import { sortEngineFromSettings, enrichResultScores, detectReleaseVersion, compareIdentityPrelude } from './sortEngine.js'
import { usenetDownloadReady } from './usenetReady.js'
import { hydrateCuratedUnknownSizes } from './curatedSize.js'
import { mergeByHash } from './mergeByHash.js'
import { recordLineEpisodes, markLineRuns } from './lineCoverage.js'
import { foldGroupFamily } from './groupFold.js'
import { declaredSeasonFromMediaTitle, foldAlnum, partSplitFromTitles, releaseEpisodeSpan, releaseSeasonFromTitle, releaseSeasonSpan, stripSeasonWords } from './titleNormalize.js'
import { scrapeSeederCounts } from './hydrateSeeders.js'
import { PUBLIC_SCRAPE_MAX_HASHES } from './seederScrape.js'
import { allowedSearchEpisodes, isMultiEpisode } from './episodeMapping.js'
import { detectReleaseLanguage } from '@/modules/anime/releaseLanguage.js'
import { episodeTitleProof, episodeTitleProofIndexes, isDeliveryVideoPath, multiSeasonPackCoversTarget, onlySiblingConflicts, seadexProvenRow, statedEpisode, verifyBenchmarkCandidate } from './benchmarkVerifier.js'
import { hashProvenRow } from './releaseIndexProof.js'
import { listedFilesVerdict } from './candidateInspection.js'
import { mayBeTrusted } from './listedTrust.js'
import { explicitEpisodeFromTitle } from '../../anime/episodeFromName.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'

/**
 * @typedef {Object} PickAttempt
 * @property {string | null} group
 * @property {string} resolution
 * @property {number} rejected
 * @property {Record<string, number>} reasons
 */

/**
 * @typedef {Object} PickWinner
 * @property {string} releaseGroup
 * @property {string | null} preferredSlot
 * @property {string} resolution
 * @property {number} parsedEpisode
 * @property {number} matchedEpisode
 * @property {string} title
 * @property {string} [hash]
 * @property {'torrent' | 'nzb'} [kind]
 */

/**
 * @typedef {Object} PickExplain
 * @property {(string | null)[]} preferredGroups
 * @property {PickWinner} [winner]
 * @property {PickAttempt[]} attempts
 * @property {Array<{ title: string, group: string, seeders: number, trusted: boolean, seadex: boolean, kind: string, qualityScore: number, totalScore: number, ladderSection: string | null }>} [ranked]
 * @property {number} [deadOnly] how many matching releases were refused for having no seeders
 * @property {number} [overCeiling] how many matching releases measured above the size ceiling
 * @property {{ ceiling: string, overCeiling: number, band: string, bytesPerEpisode: number, episodesCovered: number, ceilingBytesPerEpisode: number | null, healthOverride: 'seeders' | 'curated' | null, smallest: SizeFallbackRow, chosen: SizeFallbackRow }} [sizeFallback]
 *   set only when nothing at or under the ceiling survived and an oversized release was taken:
 *   the comparator's head (`smallest`, the release that overshoots least), or — only for the
 *   reason named in `healthOverride` — a release at most 1.25x its size (`chosen`). With no
 *   override, `chosen` is `smallest`. See `oversizeHealthOverride`.
 */

/**
 * @typedef {{ title: string, hash: string | null, group: string, bytesPerEpisode: number, seeders: number | null, trusted: boolean, seadexBest: boolean }} SizeFallbackRow
 */

/** How many runners-up to carry in the explain payload — enough to see the near-misses. */
const RANKED_EXPLAIN_ROWS = 8

/**
 * How far above the oversized tier's pick (the release that overshoots least) the health
 * override may reach. See `oversizeHealthOverride`.
 */
export const OVERSIZE_NEAR_SMALLEST_RATIO = 1.25

/**
 * A counted swarm at or above this is healthy enough that the oversized tier's pick is never
 * traded for a larger release on seeders alone. See `oversizeHealthOverride`.
 */
export const OVERSIZE_HEALTHY_SEEDERS = 20

/**
 * AutoGrab's seeder floor, a preference in both tiers: a thin (1-5 seeder) swarm is taken
 * only when nothing counted at or above it survives — something rather than nothing. The
 * oversized tier's health override also requires a curated replacement to clear it.
 */
export const AUTOGRAB_MIN_SEEDERS = 6

/**
 * The size-band unit system a pick bands in: the ledger's `sizeBandUnits` when it names one
 * (`decimal` replays benchmark profiles recorded before binary units), else the default.
 *
 * @param {{ sizeBandUnits?: string } | null | undefined} ledger
 * @returns {'binary' | 'decimal' | 'megabytes'}
 */
export function pickSizeBandUnits (ledger) {
  const units = ledger?.sizeBandUnits
  if (SIZE_BAND_UNITS.includes(/** @type {any} */ (units))) return /** @type {any} */ (units)
  // Size orders only (`sizeOrdersOnly`): the owner's megabytes, standard 1500 MB inclusive (variety.js).
  return /** @type {any} */ (ledger?.sizeOrdersOnly === true ? 'megabytes' : DEFAULT_SIZE_BAND_UNITS)
}

/** Version of the `pick.selectedFilesSize` policy the verified walk measures a pack against. */
export const SELECTED_FILES_SIZE_VERSION = 'selected-files-size-v1'

/**
 * Whether a ranked row is a pack whose download is a selection of its files, so the bytes a
 * walk actually fetches can differ from the listing's size divided by `episodesCovered`.
 *
 * A row covering more than one episode by its own measure is a pack. So, for a series
 * target, is a row that does not address one episode of its own: no episode number at all
 * (a batch, an untagged season), or only a number the title never addresses as an episode
 * (no `- 07` / `E07` / `Episode 7`, and not zero-padded like `01v2` or `#05`). Anitomy reads
 * `Gantz (2004) - Season 1 + 2 Complete` as episode 2, so the season pack measured as one
 * 34 GB episode; and `episodesCovered` divides an unnumbered pack by the target's aired
 * count, which for a one-episode OVA or special is 1, so an OVA inside a season pack was
 * judged at the whole pack's size. A film target counts as a pack only when the title
 * states more than one film. A torrent whose listing size is already one file's
 * (`sizeMeasuresOneFile`) never is, nor an NZB unless its delivery selects files too (`nzb`: the
 * caller's `usenetFileProof`, under which the NZB screen reads the post's manifest and downloads
 * only the selection). A single episode misread as a pack costs one inspection, never a delivery:
 * its one selected file is its whole size.
 *
 * @param {any} c a ranked candidate
 * @param {any} target
 * @param {{ nzb?: boolean }} [opts]
 * @returns {boolean}
 */
export function selectedFilesPackCandidate (c, target, { nzb = false } = {}) {
  if (!c || (c.kind === 'nzb' && !nzb) || sizeMeasuresOneFile(c)) return false
  if (Number(c.episodesCovered) > 1) return true
  if (isFilmTarget(target)) return false
  if (c.releaseEpisode == null) return true
  if (explicitEpisodeFromTitle(String(c.item?.title || c.title || ''))) return false
  return !/^0\d/.test(String(c.releaseEpisodeLabel ?? ''))
}

/**
 * Whether an accepted row is a pack that only *might* hold a one-episode target, with no file
 * proof yet that it does. Read by the cascade's early-stop gate (`hasAcceptableRelease`) alone:
 * the row stays a candidate, and the verified walk inspects its files before any delivery.
 *
 * For a multi-episode target the ladder already holds out for a single (`requireSingle`). A
 * one-episode target (an OVA, a special, a film) has no single episode to hold out for, so a
 * pack the matcher accepts for it used to end discovery outright — and a season pack is the
 * likeliest row to be accepted for a special it does not contain. Measured on Kuroko no Basket:
 * Oshaberi Demo Shimasen ka: `[Erai-raws] Kuroko no Basket - 01 ~ 25` fit the band, the ladder
 * stopped, and the all-categories query that finds `[Saizen] … Would You Like To Chat OVA` never
 * ran; the walk then had only season packs to open.
 *
 * A pack here is a row the picker treats as one (`selectedFilesPackCandidate`) whose release
 * also *states* that it holds more than one thing (`releaseStatesPack`): an episode or season
 * range, a batch / complete marker, `+ OVAs`. The picker's test alone also counts every row
 * without an episode number, which for an OVA or a film is most of the real releases
 * (`[WOWmd] Soukihei M.D. Geist (LD)`, `[ToonsHub] Cocoon … 1080p AMZN WEB-DL`): holding the
 * ladder open on those would buy queries and find nothing new. Anime Tosho's `is_batch`
 * (`isBatch`) is not read either: it marks a multi-file torrent, and a film in a folder with its
 * subtitles is one (`Gyo.Tokyo.Fish.Attack.2012.1080p.BD.x264-PFa`).
 *
 * File proof is any of:
 *  - a provider file hint naming a video file (`fileIdxPath`);
 *  - a walk that already verified its manifest (`ledger.selectedFilesVerified`);
 *  - a release named as a video file (`… OVA [720p][93902733].mkv`): a single-file torrent is
 *    named after its one file, so there is nothing else in it to select.
 *
 * @param {any} c a ranked candidate
 * @param {any} target
 * @param {any} [ledger]
 * @returns {boolean}
 */
export function unprovenPackForSingleTarget (c, target, ledger = {}) {
  if (isMultiEpisode(target)) return false
  if (!selectedFilesPackCandidate(c, target)) return false
  const item = c?.item || {}
  if (!releaseStatesPack(c, target)) return false
  if (isVideoFilePath(String(item.fileIdxPath || '').trim())) return false
  if (isVideoFilePath(String(item.title || c?.title || '').trim())) return false
  const hash = String(item.infoHash || '').trim().toLowerCase()
  return !(hash && selectedFilesOverBandHashes(ledger, 'selectedFilesVerified').has(hash))
}

/** Batch / complete markers, as the listing verifier reads them (`verifyBenchmarkCandidate`). */
const PACK_MARKER_RX = /\b(?:batch|complete(?:\s+(?:series|collection))?|all\s+episodes?)\b/i
const PACK_EXTRAS_RX = /\+\s*(?:OVAs?|OADs?|specials?)\b/i

/**
 * Whether a release says it holds more than one episode or work: more than one episode by its
 * own span (`episodesCovered`), an episode range (`01 ~ 25`, `1-50`), a season range, a batch /
 * complete marker, or a `+ OVAs` bundle: the reading the listing verifier gives a pack's title.
 *
 * @param {any} c a ranked candidate
 * @param {any} target
 * @returns {boolean}
 */
function releaseStatesPack (c, target) {
  const item = c?.item || {}
  if (Number(c?.episodesCovered) > 1) return true
  const title = String(item.title || c?.title || '').replace(/_/g, ' ')
  return !!releaseEpisodeSpan(title, Array.isArray(target?.titles) ? target.titles : []) ||
    !!releaseSeasonSpan(title) || PACK_MARKER_RX.test(title) || PACK_EXTRAS_RX.test(title)
}

/**
 * The hashes a verified walk measured above the size ceiling by their selected files
 * (`ledger.selectedFilesOverBand`): they are oversized whatever the listing says.
 *
 * @param {any} ledger
 * @returns {Set<string>}
 */
/**
 * The key a release's selected-files measurement is filed under in the walk's ledgers (`selectedFilesOverBand`,
 * `selectedFilesVerified`, `selectedFilesBytesPerEpisode`): a torrent's v1 hash, and for an NZB `nzb:` and the hash of the torrent it
 * posts, else its guid or link. An NZB's measurement never stands for the torrent of the same files, nor the other way round.
 * @param {any} item
 */
export function sizeMeasureKey (item) {
  const hash = String(item?.infoHash || '').trim().toLowerCase()
  if (item?.kind !== 'nzb') return hash
  const id = /^[a-f\d]{40}$/.test(hash) ? hash : String(item?.guid || item?.nzbUrl || item?.link || '').trim().toLowerCase()
  return id ? `nzb:${id}` : ''
}

function selectedFilesOverBandHashes (ledger, key = 'selectedFilesOverBand') {
  const list = Array.isArray(ledger?.[key]) ? ledger[key] : []
  return new Set(list.map((hash) => String(hash || '').trim().toLowerCase()).filter(Boolean))
}

/**
 * What the walk measured those releases to download per episode
 * (`ledger.selectedFilesBytesPerEpisode`, hash -> bytes). The oversized tier orders, overrides
 * and reports a measured row by this, not by the listing average that read it in band: a pack
 * averaging 1.2 GiB whose episode download is 3 GiB must not outrank a 1.6 GiB single as the
 * release that "overshoots least".
 *
 * @param {any} ledger
 * @returns {Map<string, number>}
 */
function selectedFilesMeasuredBytes (ledger) {
  const raw = ledger?.selectedFilesBytesPerEpisode
  const out = new Map()
  if (!raw || typeof raw !== 'object') return out
  for (const [hash, value] of Object.entries(raw)) {
    const key = String(hash || '').trim().toLowerCase()
    const n = Number(value)
    if (key && Number.isFinite(n) && n > 0) out.set(key, n)
  }
  return out
}

/**
 * The oversized tier's identity gate: a row above the size ceiling may be taken only when the
 * listing verifier (`verifyBenchmarkCandidate`, the same title-only check the benchmark and
 * its report replay record as the listing verdict) proves it is this target: `verified`.
 * `ambiguous`, `unproven` and `contradicted` rows never enter the tier.
 *
 * The in-band tier is drawn from rows the resolver accepted and nothing more; that is enough
 * where the size preference itself is met. The oversized tier exists only to download
 * something rather than nothing, and inside it smallest-first, the seeder floor and the
 * health override all choose by size and swarm, not identity. Between a sequel's own season
 * and a bare prequel-named pack the resolver lets through, that hands the pick to whichever
 * is smaller or healthier (a Sword Art Offline II target took the 11.2 GiB Ordinal Scale
 * movie that way). So a larger-than-asked download needs positive proof of what it is; when
 * no oversized row has it, the result is the strict `over_size_band` refusal. Because every
 * row in the tier is verified, the health override only ever chooses between verified rows.
 *
 * The verifier proves identity from the catalog's literal titles (`rawSearchTitles`, `title`,
 * `english`). Without them it falls back to the expanded `titles`, which hold search stems
 * cut down to a parent series (`Ghost in the Shell Stand Alone Complex` on Tachikoma na
 * Hibi), and would verify the parent's pack. The benchmark target carries those literal
 * fields; a production target carries the same set as `oversizeIdentity` (built by
 * `oversizeIdentityFromMedia`, read only here, so the matcher sees nothing new). A target
 * with neither has no literal identity to prove against, and the oversized tier stays shut.
 *
 * The verifier also needs `aliasOwners`, the other library works answering to this entry's
 * names (`aliasOwnersFor` over `listAliasOwnershipIndex`): a row named by a name another work
 * that could hold the episode also owns is `ambiguous` (`unproven_alias_ownership`), not
 * `verified`. Every builder uses that one definition (AniList titles and synonyms of each
 * entry and of its direct anime relation nodes, no ani.zip titles): the benchmark over its
 * frozen library, production over the user's whole list whatever each entry's status. A
 * work neither the list nor its relations reach is not visible to it, so the verifier's
 * ledger-independent doubts (`unproven_unqualified_head`, `unproven_title_qualifier`) stay.
 *
 * The same proof gates every delivery that never reads the row's files (`listingRefusal`): an NZB, on a line naming one
 * episode alone (`single`): by its own marker (`- 05`, `S01E05`, `Episode 5`), no run, pack or file of several episodes, and a
 * listing naming a file names a video (not `Ep05.ass`, `- 05.mka`): the one line whose listing names the one video delivered. A
 * count closing the name is that episode only on the name of one video file stating the target's (`Apollon 07 [FF68D3E7].mkv`).
 *
 * @param {import('./types.js').NyaaItem} item the listing row
 * @param {import('./types.js').GrabTarget} target
 * @param {boolean} [single]
 */
export function listingVerified (item, target, single = false) {
  const proofTarget = oversizeProofTarget(target)
  if (!proofTarget) return false
  try {
    const listing = verifyBenchmarkCandidate(item, proofTarget)
    const title = String(listing?.title || '')
    const video = isDeliveryVideoPath(title)
    // A SeaDex row pinned to the target's id, its line stating no episode, doubted only for the series' name it bears (the series' batch
    // SeaDex lists for an extra) is the target's torrent to the size tier; its files, read by the walk, decide whether it holds the extra.
    const pinnedBatch = !single && listing?.evidence?.includes('source_id_pinned') && !listing.conflicts.length && listing.statedEpisode == null &&
      !listing.episodeSpan && String(listing.uncertainties) === 'unproven_alias_ownership'
    // A row SeaDex's listing of the target's id names the key's file in (`seadexProvenRow`) is the target's torrent to the size tier
    // too; the walk delivers that file only.
    if (!single && seadexProvenRow(item, target)) return true
    return (listing?.verdict === 'verified' || pinnedBatch) && (!single || (!listing.isPack && !(listing.statedEpisodes?.length > 1) &&
      (video || !/\.(?![xh]26[45]$|v\d+$)(?=[a-z\d]{2,4}$)[a-z\d]*[a-z]/i.test(title)) && (statedEpisode(title, proofTarget, false) != null ||
        (video && allowedSearchEpisodes(proofTarget).includes(statedEpisode(title, proofTarget))))))
  } catch {
    return false
  }
}

/**
 * The catalog's literal titles: the benchmark's `rawSearchTitles` control set (AniList romaji,
 * english, userPreferred and synonyms, plus ani.zip's x-jat/en/ja-latn titles), with the
 * primary romaji and english. Production stores it on the target as `oversizeIdentity`, for
 * the oversized tier's identity gate alone.
 *
 * @param {any} media an AniList media
 * @param {any} [mappings] its ani.zip mappings
 * @returns {{ rawSearchTitles: string[], title?: string, english?: string } | undefined}
 */
export function oversizeIdentityFromMedia (media, mappings) {
  const rawSearchTitles = [...new Set([
    media?.title?.romaji,
    media?.title?.english,
    media?.title?.userPreferred,
    ...(media?.synonyms || []),
    ...Object.entries(mappings?.titles || {})
      .filter(([lang]) => /^(?:x-jat|en|ja-latn)/i.test(lang))
      .map(([, value]) => value)
  ].map((title) => String(title || '').trim()).filter((title) => title.length > 1))]
  if (!rawSearchTitles.length) return undefined
  return {
    rawSearchTitles,
    title: media?.title?.romaji || undefined,
    english: media?.title?.english || undefined
  }
}

/** One proof target per target object, so the verifier's per-target caches still hold. */
const oversizeProofTargets = new WeakMap()

/**
 * The target the oversized gate verifies against: the target itself when it carries literal
 * `rawSearchTitles` (the benchmark and its report replay), else the target with its
 * `oversizeIdentity` laid over it (production: the literal titles), else none.
 *
 * @param {any} target
 */
function oversizeProofTarget (target) {
  if (!target || typeof target !== 'object') return null
  if (Array.isArray(target.rawSearchTitles) && target.rawSearchTitles.length) return target
  const identity = target.oversizeIdentity
  if (!Array.isArray(identity?.rawSearchTitles) || !identity.rawSearchTitles.length) return null
  let proof = oversizeProofTargets.get(target)
  if (!proof) {
    proof = {
      ...target,
      rawSearchTitles: identity.rawSearchTitles.slice(),
      title: target.title ?? identity.title,
      english: target.english ?? identity.english
    }
    oversizeProofTargets.set(target, proof)
  }
  return proof
}

/**
 * The listing verifier's contradiction of a row the resolver admitted, or null: the one cheap check the modal and (through
 * `listingRefusal`) the search ladder (`hasAcceptableRelease`) and the picker ask after `resolveReleaseToTarget` (`judgeRelease`), before a row
 * may stop discovery or be ranked. The delivery check (`verifyBenchmarkTorrentManifest`) carries every contradiction of the listing into its own
 * verdict, so such a row can never deliver; only sibling names on a pack spanning the target's season may be set aside there,
 * by its own files (`resolvedPackageSiblingConflicts`), and that pack is left to that check. Every resolver pre-filter this
 * check stands in for (a film for a series, a season-zero slot, another part, a year further off) is the verifier's conflict of the
 * same name; the ones it only doubts (an extra's parent, a part sibling, a cour, a pack stating no episode, a qualified head) are
 * ranked and left to their files, and never delivered unread (`listingRefusal`).
 *
 * @param {import('./types.js').NyaaItem} item
 * @param {import('./types.js').GrabTarget} target
 * @returns {string | null}
 */
export function listingContradiction (item, target) {
  try {
    const listing = verifyBenchmarkCandidate(item, target)
    if (onlySiblingConflicts(listing) && multiSeasonPackCoversTarget(listing, target)) return null
    return listing.conflicts.find((conflict) => !/^wrong_sibling\b/.test(conflict)) ?? listing.conflicts[0] ?? null
  } catch {
    return null
  }
}

/** The refusal of a row delivered without its files ever being read (an NZB: the Usenet downloader owns its delivery). */
export const UNREAD_DELIVERY_UNVERIFIED = 'unread_delivery_unverified'

/** The refusal of an adult-tracker row for a work AniList does not mark adult, without a listing (or hash) proof of its identity. */
export const ADULT_TRACKER_UNPROVEN = 'adult_tracker_unproven'

/** True for a row listed on the adult tracker (sukebei): its own host, or a sukebei listing page or download. */
export function adultTrackerRow (item) {
  if (item?.host === 'sukebei') return true
  return [item?.guid, item?.link, item?.nyaaUrl].some((url) => /^https?:\/\/sukebei\.nyaa\./i.test(String(url || '')))
}

/** True when the target is a work AniList marks neither adult nor Hentai (known: the target carries `mediaIsAdult: false`). */
function nonAdultTarget (target) {
  if (target?.mediaIsAdult !== false) return false
  return !(Array.isArray(target.mediaGenres) && target.mediaGenres.some((genre) => String(genre || '').toLowerCase() === 'hentai'))
}

/**
 * True for an adult-tracker row for a work AniList marks neither adult nor Hentai whose listing is not `verified` for the target and
 * whose hash the release index does not prove (`ADULT_TRACKER_UNPROVEN`; see `listingRefusal`). Only those two lift it: a SeaDex or
 * episode-title proof (`rowProof`) does not, since another work sharing a word of the title can carry either.
 * @param {any} item
 * @param {any} target
 */
export function adultTrackerUnproven (item, target) {
  return adultTrackerRow(item) && nonAdultTarget(target) && !listingVerified(item, target) && !hashProvenRow(target, item?.infoHash)
}

/**
 * Why the search ladder, the picker and NZB delivery may not take a row the resolver admitted, or null: the listing
 * verifier's contradiction (`listingContradiction`), or, for a row whose files nothing downloads before it is delivered
 * (an NZB), a missing proof. A torrent's doubt is settled by the files its delivery walk reads. An NZB's is settled by the
 * file list Anime Tosho catalogues for the torrent it posts (`item.listedFiles`, read by the walk's own check:
 * `listedFilesVerdict`), which decides whenever the row carries it; without one, only a single episode's listing `verified` for the
 * target (`listingVerified`) delivers it. `filesPending` (the picker, when the NZB screen will fetch that list before delivery):
 * a row with a hash and no list yet is ranked, and the screen settles it. Under `usenetFileProof` the screen reads the NZB's own
 * manifest (nzbManifest.js) first and hands its verdict in as `filesVerdict`; `manifestPending` (AutoGrab, which can fetch the NZB)
 * ranks a row with no hash as well.
 *
 * An adult-tracker row (`adultTrackerRow`) for a work AniList marks neither adult nor Hentai is refused
 * (`ADULT_TRACKER_UNPROVEN`) unless its listing is `verified` for the target or the release index proves its hash. The sukebei
 * escalation (cascadeSearch.js) looks there for adult OVAs AniList left unflagged, but a doubted row there is usually another
 * work that shares a word of the title: the walk's file proof cannot tell them apart (full-9a17c728 follow-up: AniList 101086
 * "Kokuhaku", a one-minute horror ONA, was delivered `[SakuraCircle] Kokuhaku...... - 01`, an adult DVD of another work).
 *
 * @param {import('./types.js').NyaaItem} item
 * @param {import('./types.js').GrabTarget} target
 * @param {{ filesPending?: boolean, manifestPending?: boolean, matchedEpisode?: number, filesVerdict?: string | null }} [opts]
 * @returns {string | null}
 */
/**
 * Proof that a search row holds the target's episode from evidence outside its name, or null: 'hash' when the release index proves a
 * file of its torrent (`hashProvenRow`), 'seadex' when SeaDex's listing for the target's own id names the key as a file of it
 * (`seadexProvenRow`), 'title' when a file of it spells the episode's own title (`episodeTitleProof`: Anime Tosho's file list bound to
 * the row's hash, else a one-file row's own title).
 * @param {any} item
 * @param {any} target
 * @returns {'hash' | 'seadex' | 'title' | null}
 */
export function rowProof (item, target) {
  if (hashProvenRow(target, item?.infoHash)) return 'hash'
  if (seadexProvenRow(item, target)) return 'seadex'
  const hash = String(item?.infoHash || '').toLowerCase()
  const listed = item?.listedFiles
  const files = listed && hash && String(listed.infoHash || '').toLowerCase() === hash && Array.isArray(listed.files)
    ? listed.files.map((/** @type {any} */ file) => String(file?.path || '')) : null
  if (files) return episodeTitleProofIndexes(files, target, String(listed.name || item?.title || '')).length ? 'title' : null
  return item?.isBatch !== true && episodeTitleProof(String(item?.title || ''), target) ? 'title' : null
}

export function listingRefusal (item, target, { filesPending = false, manifestPending = false, matchedEpisode, filesVerdict } = {}) {
  const contradiction = listingContradiction(item, target)
  if (contradiction) return contradiction
  if (adultTrackerUnproven(item, target)) return ADULT_TRACKER_UNPROVEN
  if (item?.kind !== 'nzb') return null
  // `filesVerdict`: the NZB screen's own reading of the post's files (`nzbDeliveryInspection`), which then decides in place of the
  // listed file list (null: no manifest could be read).
  const files = filesVerdict !== undefined ? filesVerdict : listedFilesVerdict(item, target, matchedEpisode)
  if (files) return files === 'accepted' ? null : UNREAD_DELIVERY_UNVERIFIED
  // `manifestPending`: the screen reads the NZB itself before delivery (AutoGrab), so a row with no hash is ranked too.
  const readable = /^[a-f\d]{40}$/i.test(String(item.infoHash || '')) || (manifestPending && !!(item.nzbUrl || item.link))
  return listingVerified(item, target, true) || (filesPending && readable) ? null : UNREAD_DELIVERY_UNVERIFIED
}

/**
 * Foreign / RAW rows that still resolve to this target.
 *
 * Prefer English when it exists. When the English-translated category is empty,
 * these rows are approved for AutoGrab too (RAW / any language beats nothing).
 *
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @returns {Promise<Array<{ item: import('./types.js').NyaaItem, languageLabel: string }>>}
 */
export async function listForeignMatches (items, target) {
  /** @type {Array<{ item: import('./types.js').NyaaItem, languageLabel: string }>} */
  const out = []
  for (const item of items || []) {
    if (!item?.fallbackLanguage) continue
    let parsed
    try {
      parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
    } catch {
      continue
    }
    // A scan that only names the miss (`foreign_only`), delivering nothing: the contradiction alone refuses.
    if (!(await judgeRelease(item, target, parsed, { listing: 'contradiction', gate: 'foreign' })).ok) continue
    out.push({
      item,
      languageLabel: String(item.languageLabel || 'Non-English')
    })
  }
  return out
}

/**
 * Cheap Wave C gate: stop at the first *alive* acceptable candidate (no rank/sort).
 * Dead-only pools (e.g. SeaDex with 0 seeders) must still allow Nyaa/Sukebei fallback.
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} [settings]
 * @param {{ isSeenHash?: (h: string) => boolean, isClaimed?: (id: number, ep: number) => boolean }} [ledger]
 */
export async function hasAcceptableRelease (items, target, settings = getSeasonalSettings(), ledger = {}, opts = {}) {
  const usenetPickable = usenetDownloadReady(settings.usenet)
  // `requireSingle` asks the stricter question "do we have the actual episode yet?".
  // A pack satisfies the target but is the worse answer, so callers deciding whether to
  // keep searching use it: finding a batch must not stop the ladder while a single
  // episode is still one query away. Only meaningful for multi-episode targets — for a
  // movie there is no single to hold out for.
  const requireSingle = !!opts.requireSingle && Number(target.latestAired) > 1
  /**
   * Stop only on a deliverable release (`ledger.stopOnDeliverable`, AutoGrab and the benchmark from profile v34): one that
   * passes identity, is alive, is trusted (tracker-trusted, or an Anime Tosho listing nyaa can vouch for: `mayBeTrusted`),
   * is at the preferred resolution, and passes the user's own filters (`settings`, not the ranking relaxation, and never
   * the caller's trust waiver). A lower resolution, an untrusted copy or a filtered group is a lead that keeps the search
   * going, not a find.
   */
  const deliverableOnly = ledger.stopOnDeliverable === true
  const userSettings = deliverableOnly && ledger.userSettings ? ledger.userSettings : settings
  const acceptSettings = deliverableOnly ? userSettings : rankingSettings(settings)
  const acceptTarget = deliverableOnly ? target : rankingTarget(target)
  const preferredRes = deliverableOnly ? (target.resolution || userSettings.resolution || '') : ''
  /**
   * And only on one whose availability and size are known (`ledger.stopOnLiveInBand`, profile v48): its seeders counted and
   * live (an uncounted swarm is no find; `aliveRank` lets it through), and its size known and at or under the setting (an
   * unknown size may be anything). Such a row is a lead: the next tier is asked.
   */
  const liveInBandOnly = deliverableOnly && ledger.stopOnLiveInBand === true

  for (const item of items || []) {
    if (item.kind === 'nzb' && !usenetPickable) continue
    // During the English ladder, foreign/RAW rows must not stop the search early.
    // After the all-anime category merges them, pickAcceptableRelease may still
    // approve them when nothing English survived.
    if (item.fallbackLanguage) continue
    let parsed
    try {
      parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
    } catch {
      continue
    }
    const resolved = await judgeRelease(item, target, parsed, { gate: 'ladder' })
    if (!resolved.ok) continue
    if (requireSingle && parseEpisodeField(parsed.episodeNumber).single == null) continue
    const kind = item.kind === 'nzb' ? 'nzb' : 'torrent'
    // Wave C should still run when only dead torrents passed soft filters
    if (!aliveRank({ ...item, kind })) continue
    const parsedForFilter = {
      ...parsed,
      episodeNumber: resolved.episode,
      releaseGroup: parsed.releaseGroup || item.releaseGroup || ''
    }
    const verdict = acceptCandidate(item, parsedForFilter, acceptTarget, acceptSettings, {
      episodeResolved: true,
      seenHash: !!(item.infoHash && ledger.isSeenHash?.(item.infoHash)),
      claimedEpisode: !!ledger.isClaimed?.(target.anilistId, target.nextEpisode)
    })
    if (!verdict.ok) continue
    // An untrusted row taken only after every trusted one never ends discovery: a later query may still find a trusted copy. Nor
    // does a row only an id lead found (`idLead`), which the picker takes after every listed one.
    if (verdict.untrustedLast || item.idLead === true) continue
    if (deliverableOnly && (!mayBeTrusted(item) || (preferredRes && !matchesPreferredResolution(item.title, parsed, preferredRes)))) continue
    if (liveInBandOnly && !(kind === 'torrent' && Number.isFinite(Number(item.seeders)) && item.seeders != null && Number(item.seeders) > 0)) continue
    // Built as the picker builds it (`collectAccepted`), so the pack test reads the same fields.
    const candidate = toRankCandidate(item, parsedForFilter, {
      target,
      originalParsed: parsed,
      extra: {
        releaseEpisode: parseEpisodeField(parsed?.episodeNumber).single,
        releaseEpisodeLabel: String(parsed?.episodeNumber ?? '')
      }
    })
    // A pack that only might hold a one-episode target is a lead, not a find: the walk still
    // inspects it, but it must not end discovery before the query that names the target.
    if (unprovenPackForSingleTarget(candidate, target, ledger)) continue
    // Deliberately strict: a measured-oversize row never ends discovery, even though the
    // final picker may later fall back to the oversized tier. Stopping here would
    // skip the later waves that might still carry an in-band copy.
    if (settings.autoGrabSize && SIZE_BAND_NAMES.includes(settings.autoGrabSize)) {
      const band = sizeBand(bytesPerEpisode(candidate), episodeMinutesForSize(target), pickSizeBandUnits(ledger))
      if ((band !== 'unknown' || liveInBandOnly) && !(SIZE_BAND_NAMES.indexOf(band) >= 0 && SIZE_BAND_NAMES.indexOf(band) <= SIZE_BAND_NAMES.indexOf(settings.autoGrabSize))) continue
    }
    // A row the picker is going to hold must not stop the search. This gate exists to end
    // the cascade early once the episode is in hand, and a closed ladder rung means it is
    // not: stopping here would abandon exactly the later waves that might carry the group
    // being waited for, and the sweep would report a find it then refused to commit to.
    if (!groupAdmissibleNow(parsedForFilter.releaseGroup, target, settings)) continue
    return true
  }
  return false
}

/**
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} [settings]
 * @param {{ isSeenHash?: (h: string) => boolean, isClaimed?: (id: number, ep: number) => boolean, preferDelivery?: 'auto' | 'torrent' | 'usenet', confirmListingZeros?: boolean, confirmListingZerosPublic?: boolean, sizeBandUnits?: 'binary' | 'decimal', packSizeBySelectedFiles?: boolean, oversizeWalkProof?: boolean, selectedFilesOverBand?: string[], selectedFilesVerified?: string[], selectedFilesBytesPerEpisode?: Record<string, number>, [key: string]: any }} [ledger]
 */
export async function pickAcceptableRelease (items, target, settings = getSeasonalSettings(), ledger = {}) {
  /**
   * A walk's re-pick (`ledger.pastCountLast`, verifiedSelection.js, benchmark profile v81) picks from the rows whose listing
   * states an episode past a movie's, OVA's or special's own count (`statedNumberPastCount`: TV episodes, runs past the count)
   * only when the other rows give nothing, in its own pass, as the id leads below. Nothing is refused: once the walk has
   * attempted or refused every other row, they are picked from alone, in the comparator's order. One Piece Movie 4 spent 12 of
   * its 15 inspections on `[ToonsHub] One Piece EP1156`-`EP1180`. Both passes' skips and tracker receipts are reported, in order.
   */
  if (ledger?.pastCountLast === true) {
    const pool = Array.isArray(items) ? items : []
    const pastCount = pool.filter((item) => statedNumberPastCount(item?.title, target) != null)
    if (pastCount.length && pastCount.length < pool.length) {
      const own = await pickListedThenLeads(pool.filter((item) => !pastCount.includes(item)), target, settings, ledger)
      if (own.ok) return own
      const past = await pickListedThenLeads(pastCount, target, settings, ledger)
      const skips = [...(own.skips || []), ...(past.skips || [])]
      const chosen = past.ok ? past : own
      const seederScrapes = [...(own.pick?.seederScrapes || []), ...(past.pick?.seederScrapes || [])]
      return { ...chosen, skips, ...(seederScrapes.length ? { pick: { ...chosen.pick, seederScrapes } } : {}) }
    }
  }
  return pickListedThenLeads(items, target, settings, ledger)
}

/**
 * `pickAcceptableRelease` without the past-count split.
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {any} settings
 * @param {any} ledger
 */
async function pickListedThenLeads (items, target, settings, ledger) {
  /**
   * Rows only an id lead found (`idLead`: the parent's AniDB id, the release index) are picked from only when the rows the
   * target's own routes and hosts listed give nothing: not in the same pool, where they would change what the listed rows are
   * judged against (an English lead ends the fallback-language pass that took a listed RAW, a lead `v2` supersedes a listed
   * `v1`). A show its own search serves keeps that search's pick; once the walk has refused or exhausted every listed row, the
   * leads are picked from alone. The skips of both passes are reported, and so are both passes' tracker receipts
   * (`pick.seederScrapes`, in the order they were taken: profile v76), so a replay can serve every scrape the two passes made.
   */
  const pool = Array.isArray(items) ? items : []
  const leads = pool.filter((item) => item?.idLead === true)
  if (!leads.length || leads.length === pool.length) return pickFromPool(items, target, settings, ledger)
  const listed = await pickFromPool(pool.filter((item) => item?.idLead !== true), target, settings, ledger)
  if (listed.ok) return listed
  const led = await pickFromPool(leads, target, settings, ledger)
  const skips = [...(listed.skips || []), ...(led.skips || [])]
  const chosen = led.ok ? led : listed
  const seederScrapes = [...(listed.pick?.seederScrapes || []), ...(led.pick?.seederScrapes || [])]
  return { ...chosen, skips, ...(seederScrapes.length ? { pick: { ...chosen.pick, seederScrapes } } : {}) }
}

/**
 * One pool's pick (`pickAcceptableRelease` without the id-lead split).
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {any} settings
 * @param {any} ledger
 */
async function pickFromPool (items, target, settings, ledger) {
  const seederScrapes = []
  const result = await pickRelease(items, target, settings, ledger, seederScrapes)
  if (seederScrapes.length) result.pick = { ...result.pick, seederScrapes }
  return result
}

async function pickRelease (items, target, settings, ledger, seederScrapes) {
  /** @type {import('./types.js').GrabEvent[]} */
  const skips = []
  const groups = groupLadder(target, settings)
  const preferredRes = target.resolution || settings.resolution
  /** @type {PickAttempt[]} */
  const attempts = []
  /** @type {Record<string, number>} */
  const reasons = {}
  let rejected = 0

  // Curated rows with no size yet: read it from the .torrent before the size-band gate
  // runs. SeaDex usually already published file lengths (filled in cascade); this is the
  // fallback for the few that did not. Non-curated rows are left alone.
  //
  // Same torrent from two hosts (or two query roles) is one candidate. Concatenating
  // AnimeTosho `seeders: null` beside the Nyaa twin with 202 left AutoGrab treating them
  // as rivals — Death Note's Nyaa 1193069 showed twice, `or_bare` and `or_pack`.
  const pool = mergeByHash(items || [], [])

  // Only worth the network when a size preference exists to spend it on — with
  // `autoGrabSize: ''` the band gate below is inert and every fetched byte count would be
  // read by nothing. Results are cached in `curatedSize.js`, so repeated polls of the same
  // show do not re-download the same `.torrent`.
  // An answer-driven (strict benchmark) ledger lets its transport own the timeout (curatedSize.js).
  if (settings.autoGrabSize) await hydrateCuratedUnknownSizes(pool, ...(ledger?.answerDriven === true ? [{ unbounded: true }] : []))

  /** @type {Array<{
   *   item: import('./types.js').NyaaItem,
   *   parsed: any,
   *   resolved: { episode: number },
   *   qualityScore: number,
   *   totalScore: number,
   *   preferenceRank: number,
   *   seeders: number,
   *   trusted: boolean,
   *   seadex?: boolean,
   *   seadexBest?: boolean,
   *   kind: 'torrent' | 'nzb',
   *   host?: string,
   *   resMatch: boolean
   * }>} */
  const accepted = []
  const trustedFirst = settings.trustedFirst !== false
  const preferDelivery = ledger.preferDelivery || settings.usenet?.preferDelivery || 'auto'
  // Indexer-on is not enough — NZB must have SABnzbd/NZBGet or an NNTP provider.
  const usenetPickable = usenetDownloadReady(settings.usenet)
  const sortEngine = sortEngineFromSettings(settings)
  // A replay of a profile before v94 (`ledger.legacyStanding`, set only by the strict report): the standing and group rules
  // that profile ran (sortEngine.js `compareSortPrelude`, knownGroup.js `groupStandingRank`), so its recorded picks replay.
  const legacyStanding = ledger?.legacyStanding === true
  // A replay of v94 (`ledger.withoutKnownEvidence`, the strict report): the groups known only by their record
  // (knownGroupEvidence.js) stand as named, as v94 ranked them.
  const withoutKnownEvidence = ledger?.withoutKnownEvidence === true
  // A replay of v94 or v96 (`ledger.spanBySize`, the strict report): a pack's span and whole size ranked as they ran
  // (sortEngine.js `compareStandingOrder`).
  const spanBySize = ledger?.spanBySize === true
  // A replay of a profile before the viewing rows (`ledger.withoutViewingFactors`, the strict report): the score as it ran,
  // without Uncensored, Chapters, Hardsub and Dub only (sortEngine.js `viewingFactorRows`).
  const withoutViewingFactors = ledger?.withoutViewingFactors === true
  // The viewer's audio language for the score's Dub only row; a caller's own values win.
  const rankSettings = { ...viewerLanguages(), ...settings }

  // Relaxed accept: no exclusive group×res hard slots. Blacklist / remake / trust still hard.
  const acceptSettings = rankingSettings(settings)
  const acceptTarget = rankingTarget(target)
  // Resolved once — it reads localStorage, and the comparator runs it per comparison.
  const groupPrefs = groupPreferencesFor(target, settings)
  // Every parsed search row's episodes by group, so each accepted row knows whether its group carries the show
  // (`lineCoverage.js`): filled while parsing, read by `screenAccepted`.
  /** @type {Map<string, Set<number>>} */
  const lineEpisodes = new Map()

  /**
   * @param {import('./types.js').NyaaItem[]} pool
   * @param {{ allowFallbackLanguage?: boolean }} [passOpts]
   */
  async function collectAccepted (pool, passOpts = {}) {
    const allowFallbackLanguage = !!passOpts.allowFallbackLanguage
    for (const item of pool) {
      // Skip NZB when Usenet is off or no download client/provider is configured.
      if (item.kind === 'nzb' && !usenetPickable) continue
      // Prefer English. Only when that pool is empty do we approve RAW / any language.
      if (item.fallbackLanguage && !allowFallbackLanguage) continue
      if (!item.fallbackLanguage && allowFallbackLanguage) continue

      let parsed
      try {
        parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
      } catch {
        rejected++
        reasons.parse_failed = (reasons.parse_failed || 0) + 1
        skips.push({ status: 'skipped', reason: 'parse_failed', title: item.title, updatedAt: Date.now() })
        continue
      }
      recordLineEpisodes(lineEpisodes, parsed, item)

      // Proof outside the name (`rowProof`: the release index proves a file of this torrent, or its file names spell the episode's own
      // title) admits a row its name refuses, as the target's episode; every filter below still runs, and such rows rank last.
      const judged = await judgeRelease(item, target, parsed, { filesPending: ledger.nzbFilesPending === true,
        manifestPending: ledger.nzbManifestPending === true, proof: true, gate: 'picker' })
      const resolved = judged.resolved
      const refusal = judged.reason
      const proof = judged.proof || null
      if (!judged.ok) {
        rejected++
        reasons[refusal] = (reasons[refusal] || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: refusal,
          title: item.title,
          group: parsed.releaseGroup,
          updatedAt: Date.now()
        })
        continue
      }

      const parsedForFilter = {
        ...parsed,
        episodeNumber: resolved.episode,
        releaseGroup: parsed.releaseGroup || item.releaseGroup || ''
      }
      const verdict = acceptCandidate(item, parsedForFilter, acceptTarget, acceptSettings, {
        episodeResolved: true,
        seenHash: !!(item.infoHash && ledger.isSeenHash?.(item.infoHash)),
        claimedEpisode: !!ledger.isClaimed?.(target.anilistId, target.nextEpisode)
      })

      if (!verdict.ok) {
        rejected++
        reasons[verdict.reason] = (reasons[verdict.reason] || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: verdict.reason,
          title: item.title,
          group: parsedForFilter.releaseGroup,
          hash: item.infoHash,
          displayTitle: target.displayTitle,
          cover: target.cover,
          updatedAt: Date.now()
        })
        continue
      }

      /**
       * A raw disc dump is not a playable episode. The modal still lists them (pushed down
       * the head by `arrangeLadder`); AutoGrab must not start one unattended — measured on
       * Death Note / Cowboy Bebop, a BDMV row can outscore every encode and would otherwise
       * be taken the moment sections 1–5 claim nothing.
       */
      if (!isIdentifiable({ title: item.title, parsed: parsedForFilter })) {
        rejected++
        reasons.raw_disc = (reasons.raw_disc || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: 'raw_disc',
          title: item.title,
          group: parsedForFilter.releaseGroup,
          hash: item.infoHash,
          displayTitle: target.displayTitle,
          cover: target.cover,
          updatedAt: Date.now()
        })
        continue
      }

      /**
       * The group ladder, gated on the *unrelaxed* target and settings.
       *
       * `acceptCandidate` above was handed `rankingSettings(settings)`, which blanks
       * `groups` precisely so a group preference becomes a ranking input instead of a hard
       * slot. That relaxation is right for a preference and wrong for a lock: reading the
       * ladder off `acceptSettings` would blank it here, on the one path — unattended — the
       * lock exists for. So it reads `settings` and `target` directly.
       *
       * Held rows are reported as `wrong_group`, the reason code the UI already knows how to
       * explain, rather than dropped silently. Nothing is committed while a rung is still
       * closed, and the next sweep re-asks with a later clock.
       */
      if (!groupAdmissibleNow(parsedForFilter.releaseGroup, target, settings)) {
        rejected++
        reasons.wrong_group = (reasons.wrong_group || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: 'wrong_group',
          title: item.title,
          group: parsedForFilter.releaseGroup,
          hash: item.infoHash,
          displayTitle: target.displayTitle,
          cover: target.cover,
          detail: heldForGroupDetail(target, settings),
          updatedAt: Date.now()
        })
        continue
      }

      // Built through the shared factory, so AutoGrab and the modal hand the comparator
      // identical objects. Hand-rolling this shape is what silently disabled every quality
      // axis here: the scorer reads `title`/`parseObject`, which the old literal never set.
      accepted.push(toRankCandidate(item, parsedForFilter, {
        preferredResolution: preferredRes,
        preferredCodecs: sortEngine.preferredCodecs,
        preferenceRank: preferenceRank(parsedForFilter, target, settings, item),
        // Lets a batch's size be divided by the episodes it actually covers. Both are
        // needed: `target` supplies the aired count for an untagged pack, and
        // `originalParsed` still carries the release's own span — `parsedForFilter` has
        // had `episodeNumber` overwritten with the resolved episode, which reads as a
        // single and would band every pack by its whole size.
        target,
        originalParsed: parsed,
        extra: {
          resolved,
          ...(legacyStanding ? { legacyStanding: true } : {}),
          ...(withoutKnownEvidence ? { withoutKnownEvidence: true } : {}),
          // The group rule of a v94/v96 replay rides on the row too (knownGroup.js `groupStandingRank`).
          ...(spanBySize ? { spanBySize: true } : {}),
          ...(withoutViewingFactors ? { withoutViewingFactors: true } : {}),
          // An untrusted row the trust policy takes only after every trusted one (`untrustedPolicy`: 'last').
          ...(verdict.untrustedLast ? { untrustedLast: true } : {}),
          // Proof outside the name (`rowProof`), and whether only that proof admitted the row (its name refused).
          ...(proof ? { proof } : {}),
          ...(resolved.proof ? { proofAdmitted: true } : {}),
          // The release's own episode, before the resolved one overwrote it — the key
          // `markOwnRevisions` uses to tell a real v1/v2 pair from two unrelated releases.
          releaseEpisode: parseEpisodeField(parsed?.episodeNumber).single,
          // The parser's own spelling of it (`01`, `2`): a zero-padded number is an episode
          // address, a bare one may be a season ordinal (selectedFilesPackCandidate).
          releaseEpisodeLabel: String(parsed?.episodeNumber ?? ''),
          fallbackLanguage: !!item.fallbackLanguage,
          languageLabel: item.languageLabel
        }
      }))
    }
  }

  await collectAccepted(pool, { allowFallbackLanguage: false })
  // Murder Mystery of the Dead, Watanuki-san Chi no, kids RAW dumps, KR TV-DL: the
  // English-translated category is empty while 1_0 still has downloadable rows.
  // Approving those beats a hard miss — English still wins whenever it exists.
  let fallbackLanguagePass = false
  if (!accepted.length) {
    fallbackLanguagePass = true
    await collectAccepted(pool, { allowFallbackLanguage: true })
  }

  attempts.push({
    group: null,
    resolution: preferredRes || 'any',
    rejected,
    reasons
  })

  if (!accepted.length) {
    const last = skips[skips.length - 1]
    return {
      ok: false,
      reason: last?.reason || /** @type {const} */ ('no_result'),
      skips,
      pick: /** @type {PickExplain} */ ({
        preferredGroups: groups,
        attempts
      })
    }
  }

  /**
   * The checks the accepted set passes before any size or rank: superseded and contradicted
   * rows, then liveness. Run on the English pass, and again on the fallback-language pass when
   * every English row was measured dead (below).
   */
  async function screenAccepted () {
    // A release its own group has already replaced is the copy with the bug in it. Decided
    // over the whole pool, so the comparator itself stays a total order.
    markSupersededVersions(accepted)
    markOwnRevisions(accepted)
    // Line coverage ranks above the group standing (owner rule "AutoGrab continuity first").
    markLineRuns(accepted, lineEpisodes, target)
    // A disc release of a show the pool shows was censored on TV is the uncensored master (score row Uncensored).
    markUncensoredSources(accepted)

    // A continued-numbering reading its own group's line has already contradicted: that
    // group restarted this season at 01, so its `S2 - 14` is not this entry's episode 1.
    const contradicted = numberingContradictedRows(accepted, target)
    if (contradicted.size) {
      for (const c of contradicted) {
        rejected++
        reasons.wrong_episode = (reasons.wrong_episode || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: 'wrong_episode',
          title: c.item.title,
          group: c.parsed?.releaseGroup,
          hash: c.item.infoHash,
          displayTitle: target.displayTitle,
          cover: target.cover,
          updatedAt: Date.now()
        })
      }
      for (let i = accepted.length - 1; i >= 0; i--) if (contradicted.has(accepted[i])) accepted.splice(i, 1)
      attempts[attempts.length - 1].rejected = rejected
    }

    // A torrent with zero seeders cannot be downloaded, so it is never a pick. It would sit
    // in the queue at 0% indefinitely and, worse, count as "handled" — the episode would
    // look claimed while nothing was happening.
    //
    // Only an explicit zero counts. `null` means *unmeasured* (SeaDex ships no seeder
    // counts at all) and must stay eligible, and Usenet has no swarm; `aliveRank`
    // already draws both of those distinctions, so it is the single source of truth here.
    //
    // A listing's zero can lag a fresh upload, and unconfirmed it is no proof the release is
    // dead. So when it would end the pick (`ledger.confirmListingZeros`: every accepted row is a
    // listing zero), those rows are scraped once on their own tracker first, in one batch per
    // host. A tracker count above 0 puts the row back; a 0 keeps it dead, now with a receipt in
    // `pick.seederScrapes`; a tracker that does not answer leaves the listing's zero standing.
    if (ledger.confirmListingZeros === true && accepted.length && accepted.every((c) => aliveRank(c) === 0)) {
      seederScrapes.push(...await applyScrapedSeeders(accepted, preferredRes, sortEngine, ledger.scrapeSeeders,
        (c) => c.seeders === 0))
      // Nyaa's tracker is one swarm view of many: a torrent it calls dead is often seeded through the
      // client's other trackers (`confirmListingZerosPublic`, seeder-scrape-v5). Still all zero, the
      // rows are asked there by hash; a seeder revives the row, a zero changes nothing.
      if (ledger.confirmListingZerosPublic === true && accepted.every((c) => aliveRank(c) === 0)) {
        seederScrapes.push(...await applyPublicScrapedSeeders(accepted, preferredRes, sortEngine, ledger.scrapeSeeders))
      }
    }
    const dead = accepted.filter((c) => aliveRank(c) === 0)
    for (const c of dead) {
      skips.push({
        anilistId: target.anilistId,
        episode: target.nextEpisode,
        status: 'skipped',
        reason: 'no_seeders',
        title: c.item.title,
        group: c.parsed?.releaseGroup,
        hash: c.item.infoHash,
        displayTitle: target.displayTitle,
        cover: target.cover,
        updatedAt: Date.now()
      })
    }
    return { dead, live: accepted.filter((c) => aliveRank(c) > 0) }
  }

  let { dead, live } = await screenAccepted()
  // An English pass whose every accepted row a tracker measured dead has nothing to deliver,
  // and that is proof, not an empty category: the fallback-language rows get their pass, as
  // they would have with no English row at all. Only a receipt counts (`seederScrape`, set by
  // the confirmation scrape above): a listing zero the tracker did not answer still stands, and
  // ends the pick as before. Measured on Meine Liebe Wieder: the only English row, a dead
  // complete pack, returned no_seeders over a seeded Japanese-titled DVD pack.
  if (!live.length && !fallbackLanguagePass && dead.length && dead.every(deadByReceipt) &&
      pool.some((item) => item?.fallbackLanguage)) {
    const englishDead = dead
    fallbackLanguagePass = true
    accepted.length = 0
    await collectAccepted(pool, { allowFallbackLanguage: true })
    attempts[attempts.length - 1].rejected = rejected
    if (accepted.length) {
      ;({ dead, live } = await screenAccepted())
      dead = [...englishDead, ...dead]
    }
  }
  if (!live.length) {
    return {
      ok: false,
      reason: /** @type {const} */ ('no_seeders'),
      skips,
      pick: /** @type {PickExplain} */ ({
        preferredGroups: groups,
        attempts,
        deadOnly: dead.length
      })
    }
  }
  accepted.length = 0
  accepted.push(...live)

  /**
   * The one gate AutoGrab applies and the modal does not: the size ceiling, as two tiers.
   *
   * Below, `preferredSizeBand` orders the pool by how close each row sits to the ceiling.
   * That is the right rule for a list a person is reading — they can see the sizes and
   * decide — but as the *only* rule for an unattended grab it degrades to "take the biggest
   * thing that survived the other gates" whenever nothing fits: every oversized row bands
   * `huge`, they tie, and the raw score hands over the largest remux in the pool.
   *
   * So the pool is split. Rows at or under the ceiling (and `unknown`) form the first tier.
   * Only when that tier yields nothing alive — none exists, or every in-band row scrapes
   * dead — does the second tier run: the oversized rows, taken **smallest healthy release
   * first, or one at most 1.25x its size for a named health reason**. A stated size
   * is a preference, not a reason to download nothing; when it cannot be met, a release that
   * overshoots it least is the one that honours it best — provided it will actually finish.
   *
   * Health inside the second tier works exactly as in the first: rows measured dead are gone
   * before the tiers are built, unmeasured ones are scraped per tier and dropped on a zero,
   * and the 6-seeder floor is a preference (a 1-5 seeder row is taken only when no counted
   * row clears it). The survivors are ordered smallest per episode first, and the head is
   * the pick unless the one explicit health override (`oversizeHealthOverride`) names a
   * reason to take a release at most OVERSIZE_NEAR_SMALLEST_RATIO times its size instead: a
   * clearly larger counted swarm when the head's is thin, or a SeaDex-best / trusted release
   * when the head carries no curation of its own.
   *
   * Deliberate limits:
   *
   * - **Only measured overflow is oversized.** `unknown` is not "probably too big", it is a
   *   byte count we failed to obtain, and treating it as overflow would invent a fact. It
   *   stays in the first tier, ranked behind everything measured and in-band.
   * - **The band is a ceiling, not an exact match.** Someone who asks for Standard plainly
   *   accepts a mini encode; only rows *above* the ceiling are outside the preference.
   * - **No identity check is relaxed.** Both tiers are drawn from rows that already passed
   *   the resolve, accept, raw-disc and group gates above; the second tier only changes which
   *   *size* is acceptable. Resolution rungs, the seeder scrape and the 6-seeder floor apply
   *   within each tier exactly as before.
   * - **The second tier needs positive identity.** Only rows the listing verifier calls
   *   `verified` for this target are eligible (`listingVerified`). Smallest-first,
   *   the seeder floor and the health override choose by size and swarm, so an `ambiguous`
   *   prequel-named pack must never reach them; with no verified oversized row the result
   *   is the strict `over_size_band` refusal. The proof uses the catalog's literal titles
   *   (`rawSearchTitles`, or production's `oversizeIdentity`), never the expanded stems.
   *   A caller whose walk reads every pick's manifest may open one more tier after it
   *   (`oversizeWalkProof`, below), where the files are the proof.
   * - **Usenet enters the size tiers by its files** (`ledger.usenetFileProof`). An NZB is a
   *   manifest: it names every posted file and its size before anything downloads
   *   (nzbManifest.js). A caller whose NZB screen reads that manifest, proves the episode by the
   *   walk's own inspection and downloads only the selected files (verifiedSelection.js
   *   `screenNzbDelivery`: AutoGrab, and the benchmark from profile v36) passes the flag, and an
   *   NZB then joins every tier a torrent does: a pack's selection is sized as a torrent pack's,
   *   a big post comes after every post that fits. Its measurement is filed under its own key
   *   (`sizeMeasureKey`). Without the flag (older profiles) an NZB stays in band or out, as it
   *   was recorded: that screen downloaded the whole post.
   * - **Opt-out per call.** `ledger.oversizeFallback === false` restores the strict refusal.
   *   Discovery probes (the cascade's Wave E preflight) pass it so finding only oversized
   *   rows still keeps searching for an in-band one, and historical benchmark profiles
   *   replay with it so their recorded refusals stay reproducible. Verified delivery passes
   *   it on every re-pick once an in-band attempt failed without proving the release
   *   unusable (see IN_BAND_UNUSABLE_REASONS in verifiedSelection.js), and when the pool
   *   holds an in-band NZB or hashless torrent its re-picks cannot attempt but this picker
   *   still accepts (bandSurvivesOutsideWalk).
   * - **Opt-out for the fallback-language pass.** `ledger.fallbackLanguageOversize === false`
   *   keeps the second tier shut when the accepted set came from the RAW / non-English pass.
   *   Verified delivery passes it on a narrowed re-pick whenever the full-pool pick came from
   *   the English pass: that pick never reached the RAW pass (it does only when English has no
   *   accepted row, or every one was measured dead by a tracker), so a dead English release
   *   excluded from the re-pick must not turn an oversized RAW row into a pick. Under
   *   `oversizeWalkProof` (below) it no longer shuts anything: the walk reached the RAW pass
   *   only after its English rows failed, and an oversized RAW row is then tried after the RAW
   *   pass's in-band rows, on its files, as every oversized row is.
   *
   * Every oversized row is still reported as an `over_size_band` skip with its measurement,
   * whether or not the fallback then takes one of them. A pick from the second tier carries
   * `sizeFallback` evidence on the pick, the winner and the event.
   *
   * Runs before the seeder scrape: the in-band AnimeTosho row still needs a count before a
   * 202-seed remux above the ceiling is even considered.
   *
   * **Packs judged by the files a walk downloads** (`ledger.packSizeBySelectedFiles`, set only
   * by callers whose verified walk measures the selection: AutoGrab with streamed download on,
   * and the benchmark from profile v13). A pack's listing size divided by `episodesCovered` is
   * not what streamed delivery fetches; it fetches the selected files. So an oversized pack
   * (`selectedFilesPackCandidate`) forms a tier of its own between the band and the oversized
   * fallback, and its pick carries `pick.selectedFilesSize` with `pending: true`: the walk
   * measures the episode's download (its selected files plus every non-video file, which the
   * client always fetches; `selectedFilesSizeVerdict`) against the same ceiling once the
   * file list is known, and refuses the attempt (`over_size_band`) when they are above it or
   * cannot be measured. Every pack picked from the band carries the policy too (`pending:
   * false`), so a pack whose selection is above the ceiling is refused although its listing
   * average was not. A row the walk already measured above the ceiling
   * (`ledger.selectedFilesOverBand`) is oversized here whatever its listing says, so only the
   * oversized fallback, under its own identity gate, can still take it, sized there by its
   * measured download (`ledger.selectedFilesBytesPerEpisode`). The tier relaxes no
   * identity check: its rows passed every gate the band's did, and nothing from it is
   * delivered without the walk's verified manifest.
   *
   * **Oversized rows settled by the walk** (`ledger.oversizeWalkProof`, set only by callers that
   * deliver every torrent pick through the verified walk, which reads its manifest first: AutoGrab,
   * and the benchmark from profile v23). A release above the size preference is de-prioritised,
   * never excluded: the oversized torrents the listing verifier only doubts form a last tier,
   * after the band, the pack tier and the listing-verified oversized rows, ordered like those
   * (smallest first, the one health override). Such a pick is delivered only when the walk's file
   * proof verifies it, exactly as an equally doubtful in-band pack is; the listing gate above
   * stays the whole proof for every caller that does not walk. An NZB enters only under
   * `usenetFileProof`, when its files can be read (Anime Tosho's file list by its hash, or the NZB
   * itself where the caller fetches it, `nzbManifestPending`), and is delivered only on that file
   * proof; hashless torrents never do (the walk cannot attempt them), nor does a release whose
   * files were already read and did not verify. Nor is
   * an oversized row excluded on the RAW / non-English pass of a narrowed re-pick
   * (`fallbackLanguageOversize`): there too it comes after the pass's in-band rows.
   */
  const sizeCeiling = settings.autoGrabSize || ''
  const sizeUnits = pickSizeBandUnits(ledger)
  /**
   * **Size orders, never refuses** (`ledger.sizeOrdersOnly`, the owner's rule of 2026-10-31; AutoGrab and the benchmark from
   * profile v34). The size preference decides only the order releases are tried in, below standing: no size tier splits the
   * pool, so resolution rungs, the seeder scrape and the 6-seeder floor run over every row, and the shared comparator orders
   * them with `standingOrder` (SeaDex, the pinned group, a known group, then the size preference: within the ceiling, unknown,
   * above it least overshoot first, then the score). Nothing is refused for its size: a release above the ceiling is admitted
   * on the same proof the oversized tiers ask (the listing verifier, the walk's verified manifest, or, for a walk that reads
   * every pick's files, the walk itself), which is identity, not size. A pool whose rows are all above the ceiling and none can
   * be proven ends `delivery_unproven`, never `over_size_band`. No `over_size_band` skip is recorded for an admitted row, and
   * the oversized tier's health override does not run (standing and health already rank above size).
   */
  const sizeOrdersOnly = ledger.sizeOrdersOnly === true
  /** @type {Set<any>} the admitted rows above the ceiling, and those of them the walk measures by their files */
  const oversizedAdmitted = new Set()
  const pendingPacks = new Set()
  // A walk that settles oversized rows by their files de-prioritises them on the RAW pass too, never excludes them.
  const languageShut = fallbackLanguagePass && ledger.fallbackLanguageOversize === false && ledger.oversizeWalkProof !== true
  const oversizeFallback = ledger.oversizeFallback !== false && !languageShut
  // The fallback-language opt-out closes this tier as it closes the oversized one: a narrowed
  // re-pick that lands on the RAW pass must not turn a pack the full pool never reached into a pick.
  const selectedFilesMeasured = ledger.packSizeBySelectedFiles === true
  const packTierEnabled = selectedFilesMeasured && !languageShut
  const measuredOverBand = selectedFilesMeasured ? selectedFilesOverBandHashes(ledger) : new Set()
  // Of those, the ones whose manifest the walk verified: that proof stands in for the oversized
  // tier's listing-identity gate (see `selectedFilesVerified` in verifiedSelection.js).
  const manifestVerifiedOver = selectedFilesMeasured ? selectedFilesOverBandHashes(ledger, 'selectedFilesVerified') : new Set()
  const measuredBytes = selectedFilesMeasured ? selectedFilesMeasuredBytes(ledger) : new Map()
  // Usenet sized and proven by its files (`usenetFileProof`, set only by callers whose NZB screen reads the post's manifest and
  // downloads the selection): an NZB joins every size tier a torrent does, filed under its own measurement key (`sizeMeasureKey`).
  const usenetFileProof = ledger.usenetFileProof === true
  const measureKey = (/** @type {any} */ item) => usenetFileProof ? sizeMeasureKey(item) : String(item?.infoHash || '').trim().toLowerCase()
  let overCeiling = 0
  let sizeMinutes = null
  /** @type {any[][]} */
  const tiers = [accepted.slice()]
  /** @type {any[] | null} */
  let oversizeTier = null
  /** @type {any[] | null} */
  let packTier = null
  /** @type {any[] | null} */
  let walkProofTier = null
  if (accepted.length && sizeCeiling && SIZE_BAND_NAMES.includes(/** @type {any} */ (sizeCeiling))) {
    const minutes = episodeMinutesForSize(target)
    sizeMinutes = minutes
    const want = SIZE_BAND_NAMES.indexOf(/** @type {any} */ (sizeCeiling))
    const inBand = []
    const oversized = []
    const packRows = []
    /** @type {any[]} */
    const oversizedSkips = []
    for (const listed of accepted) {
      const hash = measureKey(listed.item)
      const measuredOver = measuredOverBand.has(hash)
      // A measured row is sized by its measured episode download from here on (one episode, so
      // `episodesCovered: 1`); its listing row (`item`) is untouched.
      const measured = measuredOver ? measuredBytes.get(hash) : undefined
      const c = measured ? { ...listed, size: measured, episodesCovered: 1, selectedFilesMeasuredSize: true } : listed
      const band = sizeBand(bytesPerEpisode(c), minutes, sizeUnits)
      const i = SIZE_BAND_NAMES.indexOf(/** @type {any} */ (band))
      if (!measuredOver && (band === 'unknown' || (i >= 0 && i <= want))) {
        inBand.push(c)
        continue
      }
      oversized.push(c)
      const pendingPack = packTierEnabled && !measuredOver && selectedFilesPackCandidate(c, target, { nzb: usenetFileProof })
      if (pendingPack) packRows.push(c)
      oversizedSkips.push({
        anilistId: target.anilistId, episode: target.nextEpisode, status: 'skipped',
        reason: 'over_size_band', title: c.item.title, group: c.parsed?.releaseGroup,
        hash: c.item.infoHash, updatedAt: Date.now(),
        sizePolicy: { ceiling: sizeCeiling, band, bytes: c.size,
          bytesPerEpisode: bytesPerEpisode(c), episodesCovered: c.episodesCovered,
          sizeIsPerFile: !!c.sizeIsPerFile, episodeMinutes: minutes,
          // Only under the walk-measured policy, so a strict pick's skips are unchanged.
          ...(selectedFilesMeasured ? { units: sizeUnits } : {}),
          ...(pendingPack ? { selectedFilesPending: true } : {}),
          ...(measuredOver ? { selectedFilesOverBand: true } : {}) }
      })
    }
    overCeiling = oversized.length
    if (!sizeOrdersOnly) skips.push(...oversizedSkips)
    const fallbackRows = oversizeFallback
      ? oversized.filter((c) => {
        if (c.kind === 'nzb' && !usenetFileProof) return false
        const hash = measureKey(c.item)
        return (measuredOverBand.has(hash) && manifestVerifiedOver.has(hash)) || listingVerified(c.item, target)
      })
      : []
    // An NZB enters as a torrent does when the screen will read its files: a hash names Anime Tosho's file list of the torrent it
    // posts, and a caller that fetches the NZB itself (`nzbManifestPending`) reads any NZB's own.
    const fileReadable = (/** @type {any} */ c) => /^[a-f\d]{40}$/.test(String(c.item?.infoHash || '').trim().toLowerCase()) ||
      (c.kind === 'nzb' && ledger.nzbManifestPending === true && !!(c.item?.nzbUrl || c.item?.link))
    const walkProofRows = oversizeFallback && (ledger.oversizeWalkProof === true || usenetFileProof)
      ? oversized.filter((c) => {
        if ((c.kind === 'nzb' ? !usenetFileProof : ledger.oversizeWalkProof !== true) || fallbackRows.includes(c)) return false
        return fileReadable(c) && !measuredOverBand.has(measureKey(c.item))
      })
      : []
    if (sizeOrdersOnly) {
      const admitted = new Set([...packRows, ...fallbackRows, ...walkProofRows])
      for (const row of admitted) oversizedAdmitted.add(row)
      for (const row of packRows) pendingPacks.add(row)
      // A row above the ceiling no proof can admit is skipped for that, never for its size.
      oversized.forEach((row, index) => {
        if (!admitted.has(row)) skips.push({ ...oversizedSkips[index], reason: 'delivery_unproven' })
      })
      if (!inBand.length && !admitted.size) {
        return { ok: false, reason: /** @type {const} */ ('delivery_unproven'), skips,
          pick: /** @type {PickExplain} */ ({ preferredGroups: groups, attempts, overCeiling }) }
      }
      tiers.length = 0
      tiers.push([...inBand, ...admitted])
    } else if (!inBand.length && !fallbackRows.length && !packRows.length && !walkProofRows.length) {
      return {
        ok: false,
        reason: /** @type {const} */ ('over_size_band'),
        skips,
        pick: /** @type {PickExplain} */ ({
          preferredGroups: groups,
          attempts,
          overCeiling
        })
      }
    }
    if (sizeOrdersOnly) {
      // One pool: the comparator orders it.
    } else {
    tiers.length = 0
    if (inBand.length) tiers.push(inBand)
    if (packRows.length) {
      packTier = packRows
      tiers.push(packRows)
    }
    if (fallbackRows.length) {
      oversizeTier = fallbackRows
      tiers.push(fallbackRows)
    }
    if (walkProofRows.length) {
      walkProofTier = walkProofRows
      tiers.push(walkProofRows)
    }
    }
  }

  // Untrusted rows the trust policy takes last (`untrustedPolicy`: 'last') form tiers of their own after every trusted
  // tier, the oversized one included, in the same size order: one is taken only when nothing trusted is left alive.
  /** @type {Map<any[], any[]>} each split tier's size tier, for the tier identities below */
  const sizeTierOf = new Map()
  if (tiers.some((tier) => tier.some((c) => c.untrustedLast))) {
    const split = [...tiers.map((tier) => [tier, tier.filter((c) => !c.untrustedLast)]),
      ...tiers.map((tier) => [tier, tier.filter((c) => c.untrustedLast)])].filter(([, rows]) => rows.length)
    tiers.length = 0
    for (const [tier, rows] of split) {
      sizeTierOf.set(rows, tier)
      tiers.push(rows)
    }
  }

  // Keep hard-policy survivors until availability is known. A preferred rung
  // that scrapes entirely dead must not hide an eligible fallback release, and an
  // in-band tier that scrapes entirely dead must not hide the oversized tier.
  let resolutionFallback = false
  let resolutionUsed = preferredRes
  let scrapedDead = 0
  let sizeFallbackUsed = false
  let packTierUsed = false
  let untrustedLastUsed = false
  for (const tier of tiers) {
    const eligible = tier.slice()
    const rungs = preferredRes
      ? resolutionLadder(preferredRes).map(step => ({ step, rows: eligible.filter(c => matchesPreferredResolution(c.title || c.item?.title, c.parseObject || c.parsed, step)) })).filter(rung => rung.rows.length)
      : []
    // Unlabelled releases were eligible when alone; keep them reachable after
    // every labelled rung has been measured dead too.
    if (rungs.length) {
      const labelled = new Set(rungs.flatMap(rung => rung.rows))
      const unlabelled = eligible.filter(row => !labelled.has(row))
      if (unlabelled.length) rungs.push({ step: '', rows: unlabelled })
    }
    if (!rungs.length) rungs.push({ step: preferredRes ? '' : preferredRes, rows: eligible })
    for (const rung of rungs) {
      accepted.length = 0
      accepted.push(...rung.rows)
      resolutionUsed = rung.step
      resolutionFallback = rung.step !== preferredRes
      // A counted live preferred rung wins without scraping other resolutions.
      if (poolNeedsSeederScrape(accepted)) {
        seederScrapes.push(...await applyScrapedSeeders(accepted, preferredRes, sortEngine, ledger.scrapeSeeders))
        // A rung its own tracker measured entirely dead is asked again on the client's trackers, as listing zeros are above.
        if (ledger.confirmListingZerosPublic === true && accepted.length && accepted.every(c => aliveRank(c) === 0)) {
          seederScrapes.push(...await applyPublicScrapedSeeders(accepted, preferredRes, sortEngine, ledger.scrapeSeeders))
        }
        const deadAfter = accepted.filter(c => aliveRank(c) === 0)
        scrapedDead += deadAfter.length
        for (const c of deadAfter) {
          skips.push({
            anilistId: target.anilistId,
            episode: target.nextEpisode,
            status: 'skipped',
            reason: 'no_seeders',
            title: c.item.title,
            group: c.parsed?.releaseGroup,
            hash: c.item.infoHash,
            displayTitle: target.displayTitle,
            cover: target.cover,
            updatedAt: Date.now()
          })
        }
        const liveAfter = accepted.filter(c => aliveRank(c) > 0)
        accepted.length = 0
        accepted.push(...liveAfter)
      }
      if (accepted.length) break
    }
    if (accepted.length) {
      // The walk-proof tier is oversized like the listing-verified one: same order, same evidence. An untrusted-last split
      // keeps its size tier's identity.
      const sizeTier = sizeTierOf.get(tier) || tier
      sizeFallbackUsed = sizeTier === oversizeTier || sizeTier === walkProofTier
      packTierUsed = sizeTier === packTier
      // One pool: whether the pick is above the ceiling is read off the pick itself, below.
      untrustedLastUsed = accepted.some((c) => c.untrustedLast)
      break
    }
  }
  if (!accepted.length) {
    return {
      ok: false,
      reason: /** @type {const} */ ('no_seeders'),
      skips,
      pick: /** @type {PickExplain} */ ({
        preferredGroups: groups,
        attempts,
        deadOnly: dead.length + scrapedDead,
        // Only when the oversized tier was actually tried, so the strict shape is unchanged.
        ...(oversizeTier || packTier || walkProofTier ? { overCeiling } : {})
      })
    }
  }

  /**
   * Prefer a counted swarm. Unmeasured is the fallback, not a peer of a live torrent.
   *
   * AnimeTosho / SeaDex often ship `seeders: null`. Treating that as
   * "strong" let AutoGrab take a fansub with no swarm over a Nyaa row with hundreds of
   * seeders — Death Note: KamiFS from AnimeTosho (`null`) as the fansub slot, while the
   * modal's #1 had 202. `Number(null)` is 0, so folding unmeasured into the floor also
   * used to drop every AT-only show; the fallback below still keeps those eligible when
   * nothing counted exists. The modal is unchanged: it lists unmeasured rows and lets a
   * person scrape them.
   *
   * Floor is above `swarmIsWeak` (≤2). Applied after resolution and size so a lone thin
   * 1080p row is not discarded in favour of a fat 2160p peer, and a huge counted remux
   * cannot occupy the 6+ slot then vanish at the ceiling.
   */
  const unmeasured = (c) => c?.seeders == null
  const measuredStrong = accepted.filter(
    (c) => !unmeasured(c) && Number(c.seeders) >= AUTOGRAB_MIN_SEEDERS
  )
  const measuredAny = accepted.filter(
    (c) => !unmeasured(c) && Number(c.seeders) > 0
  )
  const unmeasuredRows = accepted.filter(unmeasured)
  const preferredLive = measuredStrong.length
    ? measuredStrong
    : (measuredAny.length ? measuredAny : (unmeasuredRows.length ? unmeasuredRows : accepted))
  if (preferredLive.length !== accepted.length) {
    accepted.length = 0
    accepted.push(...preferredLive)
  }

  if (sizeOrdersOnly) {
    // B10: an Anime Tosho listing nyaa can vouch for counts as trusted in the order (`mayBeTrusted`), as it does at the walk.
    for (const c of accepted) if (!c.trusted && mayBeTrusted(c.item)) c.trusted = true
    // B8: an earlier revision is hidden while its group's later one is still in the pool alive; the only live copy stays.
    const revisionKey = (/** @type {any} */ c) => {
      const group = String(c?.parsed?.releaseGroup || c?.parseObject?.release_group || '').trim().toLowerCase()
      return group && Number.isFinite(c?.releaseEpisode) ? `${group}|${c.releaseEpisode}` : null
    }
    const revised = new Set(accepted.filter((c) => !c.revisedAway).map(revisionKey).filter(Boolean))
    const current = accepted.filter((c) => !(c.revisedAway && revised.has(revisionKey(c))))
    if (current.length && current.length !== accepted.length) {
      accepted.length = 0
      accepted.push(...current)
    }
  }

  // The shared comparator decides, then delivery breaks a genuine tie.
  //
  // There used to be a resolution pre-sort here, ahead of the comparator. It was both
  // redundant and divergent: preferred resolution is already the single heaviest term in
  // the shared score (weight 320, above SeaDex-best), so this only added a way for
  // AutoGrab to order candidates the modal never would.
  accepted.sort((a, b) => {
    // After file identity fails, spend the next bounded inspection on a different
    // release before another codec/checksum variant. All policy, group, resolution
    // and liveness gates above still apply; deferred variants remain reachable.
    const familyAttempts = ledger.deliveryAttemptedFamilies
    const diversity = (familyAttempts?.[deliveryAttemptFamily(a)] || 0) -
      (familyAttempts?.[deliveryAttemptFamily(b)] || 0)
    if (diversity) return diversity
    const cmp = compareReleaseCandidates(a, b, {
      trustedFirst,
      sortEngine,
      settings: rankSettings,
      target,
      /**
       * The two group signals, ranked at different heights either side of SeaDex.
       *
       * Unattended downloads switching group between episodes is the failure users actually
       * notice: episode 1 from Erai-raws and episode 2 from SubsPlease means different
       * subtitle styling, fonts and naming mid-season. So the group this season is actually
       * being taken in outranks a curated recommendation, while a group merely *pinned* in
       * settings does not — see `groupPreferencesFor`.
       *
       * Both read the preference belonging to the *mission this target came from*, never
       * the modal's learned affinity, which would quietly steer unattended grabbing from
       * browsing activity.
       */
      lastPlayedGroup: groupPrefs.lastPlayedGroup,
      lastPlayedLine: groupPrefs.lastPlayedLine,
      preferredGroup: groupPrefs.preferredGroup,
      /**
       * The user's download-size preference, applied here and nowhere else.
       *
       * Shared by automatic AutoGrab (airing polls) and the context-menu / library download
       * actions that commit without opening the modal. Ranks *above* SeaDex in the prelude
       * so a curated remux is not taken when the preference is Standard (or mini/tiny).
       * Within the in-band tier it orders closest-to-ceiling first.
       *
       * In the modal this is left unset — SeaDex stays first and the person can see sizes.
       */
      preferredSizeBand: settings.autoGrabSize || '',
      // Set only for a non-default unit system (historical replays), so the comparator's
      // input is unchanged for every production pick.
      ...(sizeUnits !== DEFAULT_SIZE_BAND_UNITS ? { sizeBandUnits: sizeUnits } : {}),
      /**
       * Oversized tier only: the release that overshoots the stated size least comes first.
       * Every row here bands `huge` and ties on band, so without this the raw score would
       * pick — and its answer is usually the biggest remux. The key sits at the size
       * preference's own height in the prelude: identity, resolution and the last-played
       * group (the season's run lock) still decide first, and a superseded revision never
       * leads its replacement for being a few MB smaller.
       */
      oversizeSmallestFirst: sizeFallbackUsed,
      ...(sizeOrdersOnly ? { standingOrder: true } : {}),
      ...(legacyStanding ? { legacyStanding: true } : {}),
      ...(spanBySize ? { spanBySize: true } : {})
    })
    if (cmp) return cmp
    return compareDelivery(a.kind, b.kind, preferDelivery, a, b)
  })

  // Oversized tier only: the head overshoots least; one explicit, measured reason may hand
  // the pick to a release at most 1.25x its size. The replacement moves to the front so the
  // explain list's first row is still the pick.
  if (sizeOrdersOnly) {
    sizeFallbackUsed = oversizedAdmitted.has(accepted[0]) && !pendingPacks.has(accepted[0])
    packTierUsed = pendingPacks.has(accepted[0])
  }
  const smallestRow = sizeFallbackUsed ? accepted[0] : null
  const override = sizeFallbackUsed && !sizeOrdersOnly
    ? oversizeHealthOverride(accepted, {
      settings,
      target,
      lastPlayedGroup: groupPrefs.lastPlayedGroup,
      lastPlayedLine: groupPrefs.lastPlayedLine,
      preferredGroup: groupPrefs.preferredGroup,
      attemptedFamilies: ledger.deliveryAttemptedFamilies
    })
    : { index: 0, reason: null }
  if (override.index > 0) accepted.unshift(...accepted.splice(override.index, 1))

  // A row only proof admits (`rowProof`, its name refused) comes after every row its name accepts, in the comparator's order: proof
  // never displaces a delivery the names support, and the walk reaches it once those are spent.
  if (accepted.some((c) => c.proofAdmitted)) {
    const ordered = [...accepted.filter((c) => !c.proofAdmitted), ...accepted.filter((c) => c.proofAdmitted)]
    accepted.length = 0
    accepted.push(...ordered)
  }

  /**
   * Take the comparator's first row. The modal still rearranges its *displayed* head with
   * `arrangeLadder` so a person can reach a fansub, a remux, and a ripper from the first
   * screen; that is a list layout, not a judgement of which release is best. Reading it as
   * a pick is how MTBB's 98 GiB pack beat MiniMTBB on Attack on Titan and how KamiFS (the
   * fansub slot, AnimeTosho `null` seeders) beat Death Note's 202-seed BDRip.
   *
   * AutoGrab's job is one unattended download. After the gates above — merge, drop dead
   * swarms, size tier, resolution, scrape only if nothing counted survived, 6-seeder
   * floor — the shared sort engine is the same order the modal already computed (with the
   * smallest-first key switched on at the size preference's height when the oversized tier
   * is in use, and only that tier's named health override after it). The pick is that
   * order's head, not section 3.
   */
  const best = accepted[0]
  const { item, parsed, resolved } = best
  // Only on a pick from the oversized tier, so an in-band pick is byte-identical to the
  // strict picker's and historical receipts replay unchanged.
  const sizeFallback = sizeFallbackUsed
    ? {
        ceiling: sizeCeiling,
        overCeiling,
        band: sizeBand(bytesPerEpisode(best), sizeMinutes, sizeUnits),
        bytesPerEpisode: bytesPerEpisode(best),
        episodesCovered: best.episodesCovered,
        ceilingBytesPerEpisode: sizeBandCeilingBytes(sizeCeiling, sizeMinutes, sizeUnits),
        // Why this one: the release that overshoots least, the one taken, and the one named
        // reason when they differ (null when the smallest itself was taken).
        healthOverride: override.reason,
        smallest: sizeFallbackRow(smallestRow),
        chosen: sizeFallbackRow(best)
      }
    : null
  // What the verified walk measures this pick's selected files against (see the size tiers
  // above): a pack from the band (`pending: false`) or the pack tier (`pending: true`), only
  // under `packSizeBySelectedFiles`. Never on an oversized-fallback pick, which is already
  // taken above the ceiling, nor on a single-episode release, whose listing size is its file.
  const selectedFilesSize = selectedFilesMeasured && !sizeFallbackUsed && sizeMinutes != null &&
    (packTierUsed || selectedFilesPackCandidate(best, target, { nzb: ledger.usenetFileProof === true }))
    ? {
        version: SELECTED_FILES_SIZE_VERSION,
        ceiling: sizeCeiling,
        units: sizeUnits,
        episodeMinutes: sizeMinutes,
        ceilingBytesPerEpisode: sizeBandCeilingBytes(sizeCeiling, sizeMinutes, sizeUnits),
        pending: packTierUsed,
        listing: {
          bytes: best.size,
          episodesCovered: best.episodesCovered,
          bytesPerEpisode: bytesPerEpisode(best),
          band: sizeBand(bytesPerEpisode(best), sizeMinutes, sizeUnits)
        }
      }
    : null
  // The runners-up, not just the winner. "Why did it take that one?" is unanswerable from
  // the winner alone — the useful information is what it beat and by how much, and that
  // is also the only way to check the pick agrees with the list the modal shows.
  const ranked = accepted.slice(0, RANKED_EXPLAIN_ROWS).map((row) => ({
    title: row.item.title,
    hash: row.item.infoHash,
    ...(ledger.deliveryAttemptedFamilies ? { priorFamilyAttempts: ledger.deliveryAttemptedFamilies[deliveryAttemptFamily(row)] || 0 } : {}),
    group: row.parsed?.releaseGroup || '',
    seeders: row.seeders,
    trusted: row.trusted,
    seadex: row.seadex,
    kind: row.kind,
    qualityScore: row.qualityScore,
    totalScore: row.totalScore,
    // Always null on this path. The modal still stamps ladder sections on its displayed
    // head; AutoGrab no longer rearranges, so the explain list is comparator order.
    ladderSection: row.ladderSection ?? null
  }))
  const group = String(parsed.releaseGroup || '')
  /**
   * This function does **not** record the group.
   *
   * It used to, and that was wrong: the modal path runs this picker purely to discard the
   * result, so computing a winner here fired a write on every *search* — the show's last-used
   * group changed before the user clicked anything, and the list then reordered itself around
   * a choice they never made. Sharing that store between missions made it worse, because an
   * idle search started steering unattended grabbing too.
   *
   * The group is recorded where a release is actually taken: `play`/`queue`/`queueNzb` in the
   * torrent modal, and the successful-enqueue branch in `client.js`.
   */
  const slotIdx = groups.findIndex((g) => g && g.toLowerCase() === group.toLowerCase())
  /** @type {PickExplain} */
  const pick = {
    preferredGroups: groups,
    ranked,
    winner: {
      releaseGroup: group,
      preferredSlot: slotIdx >= 0 ? groups[slotIdx] : null,
      resolution: preferredRes || 'any',
      parsedEpisode: Number(parsed.episodeNumber),
      matchedEpisode: Number(resolved.episode),
      title: item.title,
      hash: item.infoHash,
      kind: best.kind,
      resolutionUsed: resolutionUsed || 'unknown',
      ...(sizeFallback ? { sizeFallback: { ...sizeFallback } } : {})
    },
    attempts,
    ...(sizeFallback ? { sizeFallback: { ...sizeFallback } } : {}),
    ...(selectedFilesSize ? { selectedFilesSize } : {}),
    // Taken from the untrusted tier: nothing trusted was left alive (`untrustedPolicy`: 'last').
    ...(untrustedLastUsed ? { untrustedLast: true } : {})
  }

  return {
    ok: true,
    item,
    parsed,
    kind: best.kind,
    // The pool's line coverage of this release (`lineCoverage.js`), so a re-rank of pick results (`rankRow`) keeps it.
    ...(Number.isFinite(best.lineRun) ? { lineRun: best.lineRun } : {}),
    // A pre-v94 replay: a re-rank of this result (`rankRow`, `standingRow`) reads the same legacy rules.
    ...(legacyStanding ? { legacyStanding: true } : {}),
    ...(withoutKnownEvidence ? { withoutKnownEvidence: true } : {}),
    ...(spanBySize ? { spanBySize: true } : {}),
    ...(withoutViewingFactors ? { withoutViewingFactors: true } : {}),
    event: /** @type {import('./types.js').GrabEvent} */ ({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'matched',
      group: parsed.releaseGroup,
      hash: item.infoHash,
      title: item.title,
      link: item.link,
      displayTitle: target.displayTitle,
      cover: target.cover,
      // Set only when no release existed at the chosen resolution and the gate was relaxed
      // to avoid downloading nothing. Recorded so a surprising resolution in the library is
      // traceable to a decision rather than looking like a bug.
      ...(resolutionFallback ? { resolutionFallback: true } : {}),
      // Same idea for size: nothing at or under the stated ceiling could be downloaded, so
      // the smallest healthy release above it — or a slightly larger, clearly healthier or
      // better one — was taken. Carries the measurement that justified it.
      ...(sizeFallback ? { sizeFallback: { ...sizeFallback } } : {}),
      updatedAt: Date.now()
    }),
    skips,
    pick
  }
}

/**
 * Tie-break by delivery preference when ranks are equal.
 * @param {'torrent' | 'nzb'} a
 * @param {'torrent' | 'nzb'} b
 * @param {'auto' | 'torrent' | 'usenet'} prefer
 * @param {{ seeders?: number }} candA
 * @param {{ seeders?: number }} candB
 */
function compareDelivery (a, b, prefer, candA, candB) {
  if (a === b) return 0
  if (prefer === 'usenet') return a === 'nzb' ? -1 : 1
  if (prefer === 'torrent') return a === 'torrent' ? -1 : 1
  // auto: healthy torrent beats nzb; otherwise nzb beats dead torrent
  if (a === 'torrent' && (Number(candA.seeders) || 0) > 0) return -1
  if (b === 'torrent' && (Number(candB.seeders) || 0) > 0) return 1
  return a === 'nzb' ? -1 : 1
}

/**
 * Whether AutoGrab should ask the tracker for blank seeder counts.
 *
 * A remaining torrent with a live count is enough — scrape is skipped. Explicit 0 is
 * already dropped before this runs, so "known" here means a swarm that can still be
 * picked. Unmeasured-only pools, and pools whose counted rows all failed earlier gates,
 * still scrape.
 *
 * @param {Array<{ kind?: string, seeders?: number | null }>} rows
 */
export function poolNeedsSeederScrape (rows) {
  return !(rows || []).some((c) => c?.kind !== 'nzb' && c?.seeders != null && Number(c.seeders) > 0)
}

/**
 * A row a tracker measured dead: zero seeders, with the scrape receipt that measured it
 * (`applyScrapedSeeders` stamps it on the row). A listing zero no tracker confirmed is not.
 * @param {any} c a ranked candidate
 */
function deadByReceipt (c) {
  return aliveRank(c) === 0 && c?.seeders === 0 && !!c?.item?.seederScrape
}

/**
 * @param {any[]} accepted
 * @param {string} preferredRes
 * @param {import('../types.js').SortEngineSettings} sortEngine
 * @param {any} scrape
 * @param {(c: any) => boolean} [measure] which rows to scrape: by default the unmeasured ones
 */
async function applyScrapedSeeders (accepted, preferredRes, sortEngine, scrape, measure = (c) => c.seeders == null) {
  const receipts = []
  for (const source of ['nyaa', 'sukebei']) {
    const rows = accepted.filter(c => c.kind !== 'nzb' && measure(c) &&
      (c.item?.host === 'sukebei' ? 'sukebei' : 'nyaa') === source)
    const hashes = rows.map(c => c.item?.infoHash).filter(Boolean)
    if (!hashes.length) continue
    const counts = await scrapeSeederCounts(hashes, { scrape, source })
    if (counts.receipt) receipts.push(counts.receipt)
    for (const c of rows) {
      const hash = String(c.item?.infoHash || '').toLowerCase().trim()
      if (!counts.has(hash)) continue
      c.seeders = counts.get(hash)
      // Ranking uses the measurement, while the discovery item retains its source count.
      if (c.item && counts.receipt) c.item = { ...c.item, seederScrape: counts.receipt }
      enrichResultScores(c, {
        preferredResolution: preferredRes,
        preferredCodecs: sortEngine.preferredCodecs,
        seadex: !!c.seadex
      })
    }
  }
  return receipts
}

/**
 * The listing zeros that are still zero, asked on the client's public trackers (seeder-scrape-v5)
 * in receipts of at most PUBLIC_SCRAPE_MAX_HASHES hashes. A counted seeder revives the row and
 * attaches that receipt; a row no tracker counts keeps its zero and its own tracker's receipt.
 * @param {any[]} accepted @param {string} preferredRes
 * @param {import('../types.js').SortEngineSettings} sortEngine @param {any} scrape
 */
async function applyPublicScrapedSeeders (accepted, preferredRes, sortEngine, scrape) {
  const receipts = []
  const rows = accepted.filter(c => c.kind !== 'nzb' && c.seeders === 0 && /^[a-f0-9]{40}$/i.test(String(c.item?.infoHash || '').trim()))
  const hashes = [...new Set(rows.map(c => String(c.item.infoHash).toLowerCase().trim()))].sort()
  for (let index = 0; index < hashes.length; index += PUBLIC_SCRAPE_MAX_HASHES) {
    const counts = await scrapeSeederCounts(hashes.slice(index, index + PUBLIC_SCRAPE_MAX_HASHES), { scrape, source: 'public' })
    if (counts.receipt) receipts.push(counts.receipt)
    for (const c of rows) {
      const hash = String(c.item.infoHash).toLowerCase().trim()
      if (!(counts.get(hash) > 0)) continue
      c.seeders = counts.get(hash)
      if (counts.receipt) c.item = { ...c.item, seederScrape: counts.receipt }
      enrichResultScores(c, { preferredResolution: preferredRes, preferredCodecs: sortEngine.preferredCodecs, seadex: !!c.seadex })
    }
  }
  return receipts
}

/**
 * Language words the override reads on top of `detectReleaseLanguage`.
 *
 * In production the English pass has already lost every row that detector names
 * (`tagForeignReleases` in the cascade), so the detector alone separates nothing there. What
 * still reaches the pass is the spelled-out or regional tag it deliberately leaves alone —
 * `[Latino]`, `[Sub Indo]`, `[Spanish]`, `[Vietsub]`, `[Turkish]`, `[Portuguese]`,
 * `[Hindi Dub]` — and a dub or a hardsub is a different product from a soft sub whatever its
 * language. This list never labels or drops a release: it only refuses the override when X
 * and Y do not carry the same set, so a false positive costs a health swap, never a download.
 */
const OVERRIDE_LANGUAGE_WORDS = /(?:^|[^\p{L}])(latino|latin|spanish|castellano|espa[nñ]ol|indo|indonesian?|vietsub|viet|vietnamese|turkish|t[uü]rk[cç]e|portuguese|portugu[eê]s|brazilian|hindi|tamil|telugu|bengali|urdu|thai|malay|arabic|french|german|italian|russian|polish|chinese|korean|persian|farsi|hebrew|greek|dutch|czech|hungarian|romanian|ukrainian|filipino|tagalog|dub|dubbed|dublado|doblado|dubbing|hard[\s_-]?subs?|hardsubbed)(?=$|[^\p{L}])/giu

/**
 * What a title says about its subtitle language, for the override's sameness test only.
 * @param {string} title
 */
function overrideLanguageKey (title) {
  const t = String(title || '')
  const words = new Set()
  for (const m of t.matchAll(OVERRIDE_LANGUAGE_WORDS)) {
    const w = m[1].toLowerCase().replace(/[\s_-]/g, '')
    words.add(w.startsWith('hardsub') ? 'hardsub' : w)
  }
  return `${detectReleaseLanguage(t) || ''}|${[...words].sort().join(',')}`
}

/**
 * The oversized tier's one health override, applied to the comparator's finished order.
 *
 * The oversized tier takes the release that overshoots the user's size least (`ordered[0]`,
 * the head of the order: family diversity, identity, the group's own revisions, then bytes
 * per episode). That is the right answer between releases that will all download. It is the
 * wrong one when the smallest is a 7-seed swarm and a release a few percent larger has three
 * hundred, or when it is an untrusted upload and the SeaDex-best encode sits just above it.
 * So exactly one later row Y may replace the head X, and only when every one of these holds:
 *
 * - Y is within `ratio` (1.25x) of X in bytes per episode, so health never buys an
 *   arbitrarily large file;
 * - Y is identity-equal to X (`compareIdentityPrelude`: liveness, season, extras identity,
 *   resolution, the season's run lock) and has had exactly as many delivery attempts in its
 *   family, so no rule above size is ever overturned;
 * - X and Y each carry a parsed release group, and they are different groups (folded, so
 *   one group's spellings are one group); Y is a torrent its own group has not replaced:
 *   neither `revisedAway` nor `superseded`. Two releases of one group are often two versions
 *   of one release, and not every version spelling is detected (`S01E04v2`, `REPACK`,
 *   `PROPER`), so the override never chooses between them; the comparator's version
 *   handling does. A row with no parsed group (a bracketless name, a scene `…-GRP` name)
 *   cannot be shown to be another group's release, so it never replaces X, and an ungrouped
 *   X is never replaced. These are only ever reasons *not* to override, so the pool-level
 *   mark can keep today's pick but never move it;
 * - Y reads as the same subtitle language as X (`overrideLanguageKey`: the detector plus the
 *   spelled-out tags and dub / hardsub markers it leaves alone, and the provider's
 *   `fallbackLanguage` flag): a Latino or Vietsub copy that reached the English pass is
 *   never a healthier copy of the English release;
 * - Y is not behind X on the user's own group wishes: when X is from the pinned per-show
 *   group or the preferred-groups list and Y is not, only SeaDex-best may replace it — the
 *   one signal the comparator already ranks above both;
 * - and one of two measured reasons:
 *   - `seeders`: X's swarm was counted below `OVERSIZE_HEALTHY_SEEDERS` (20) and Y's count is
 *     at least twice X's and at least ten more — a swarm that is clearly, not marginally,
 *     healthier;
 *   - `curated`: Y's swarm was counted at or above the seeder floor and Y outranks X on the
 *     curation the comparator itself ranks (SeaDex-best > SeaDex alt > trusted, the last
 *     only while the user ranks trust first, `trustedFirst`): Y is SeaDex-best and X is
 *     neither SeaDex-best nor trusted, or Y is trusted and X carries no curation at all. A
 *     SeaDex-alt X is never handed to a merely trusted Y — every ranker orders SeaDex above
 *     the trusted flag, so that swap would be the override inventing a preference.
 *
 * The first qualifying row in the comparator's order wins (the smallest, as rows are already
 * ordered by size). Nothing else — upload age, encode-quality points, size-efficiency steps,
 * the pool-level superseded mark — can move the choice; it is the comparator's head unless a
 * named reason applies. Unmeasured counts never qualify. Runs only over rows that already
 * survived the dead-row drop, the per-tier scrape and the seeder-floor preference (so X is
 * below the floor only when no counted row clears it, and then no Y can qualify either).
 *
 * @param {any[]} ordered the oversized tier's rows, in final comparator order
 * @param {{ settings?: any, target?: any, lastPlayedGroup?: string, preferredGroup?: string, attemptedFamilies?: Record<string, number> | null }} opts
 * @param {number} [ratio]
 * @returns {{ index: number, reason: 'seeders' | 'curated' | null }}
 */
export function oversizeHealthOverride (ordered, opts = {}, ratio = OVERSIZE_NEAR_SMALLEST_RATIO) {
  const none = { index: 0, reason: /** @type {null} */ (null) }
  const x = ordered?.[0]
  if (!x) return none
  const xBytes = bytesPerEpisode(x)
  if (!Number.isFinite(xBytes) || xBytes <= 0) return none
  const groupOf = (c) => {
    const g = String(c?.parsed?.releaseGroup || c?.parseObject?.release_group || '').trim().toLowerCase()
    return !g || g === 'no group' || g === 'nogroup' ? '' : foldGroupFamily(g)
  }
  const xGroup = groupOf(x)
  if (!xGroup) return none
  const measured = (c) => c?.kind !== 'nzb' && c?.seeders != null && Number.isFinite(Number(c.seeders))
  const trustCounts = opts.settings?.trustedFirst !== false
  const trusted = (c) => trustCounts && c?.trusted === true
  const seadexAny = (c) => c?.seadexBest === true || c?.seadex === true || c?.host === 'seadex'
  // Y outranks X on curation: SeaDex-best over an X that is neither SeaDex-best nor trusted;
  // trusted over an X with no curation at all (no SeaDex flag of any kind, not trusted).
  const outranksOnCuration = (y, x) =>
    (y?.seadexBest === true && x?.seadexBest !== true && !trusted(x)) ||
    (trusted(y) && !seadexAny(x) && !trusted(x))
  const pinnedKey = foldGroupFamily(String(opts.preferredGroup || '').trim())
  // The user's own group wishes: the pinned per-show group, and the preferred-groups list as
  // the score reads it (`preferenceRank` under 40; an empty list ranks every row alike).
  const wanted = (c) => (!!pinnedKey && groupOf(c) === pinnedKey) || Number(c?.preferenceRank ?? 50) < 40
  const familyAttempts = (c) => opts.attemptedFamilies?.[deliveryAttemptFamily(c)] || 0
  const identityOpts = { settings: opts.settings, target: opts.target, lastPlayedGroup: opts.lastPlayedGroup, lastPlayedLine: opts.lastPlayedLine }
  const titleOf = (c) => String(c?.item?.title || c?.title || '')
  const language = (c) => `${(c?.item?.fallbackLanguage || c?.fallbackLanguage) ? 'fallback' : 'primary'}|${overrideLanguageKey(titleOf(c))}`
  const xLanguage = language(x)
  const xSeeders = measured(x) ? Number(x.seeders) : null
  for (let i = 1; i < ordered.length; i++) {
    const y = ordered[i]
    if (y?.kind === 'nzb' || y?.revisedAway === true || y?.superseded === true) continue
    const yGroup = groupOf(y)
    if (!yGroup || yGroup === xGroup) continue
    const yBytes = bytesPerEpisode(y)
    if (!Number.isFinite(yBytes) || yBytes <= 0 || yBytes > xBytes * ratio) continue
    if (familyAttempts(y) !== familyAttempts(x)) continue
    if (language(y) !== xLanguage) continue
    if (compareIdentityPrelude(x, y, identityOpts) !== 0) continue
    if (!measured(y)) continue
    if (wanted(x) && !wanted(y) && y.seadexBest !== true) continue
    const ySeeders = Number(y.seeders)
    if (xSeeders != null && xSeeders < OVERSIZE_HEALTHY_SEEDERS &&
        ySeeders >= Math.max(2 * xSeeders, xSeeders + 10)) {
      return { index: i, reason: 'seeders' }
    }
    if (outranksOnCuration(y, x) && ySeeders >= AUTOGRAB_MIN_SEEDERS) {
      return { index: i, reason: 'curated' }
    }
  }
  return none
}

/**
 * The fields `sizeFallback.smallest` / `.chosen` record about a row: enough to audit the
 * override from the event alone.
 * @param {any} c
 */
function sizeFallbackRow (c) {
  return {
    title: c.item?.title ?? c.title ?? '',
    hash: c.item?.infoHash ?? null,
    group: c.parsed?.releaseGroup || '',
    bytesPerEpisode: bytesPerEpisode(c),
    seeders: c.seeders ?? null,
    trusted: !!c.trusted,
    seadexBest: !!c.seadexBest
  }
}

/**
 * The oversized tier's stricter revision mark: `revisedAway` is set only when the same
 * group published a higher version of the *same stated episode* (the release's own parse,
 * not the resolved one) in this pool.
 *
 * `superseded` cannot carry that weight. It keys on the resolved episode, so every row a
 * group has in the pool shares one key and a `v2` of anything — another episode, a TV
 * batch — marks the group's OVA bundle or its season pack superseded too. That is tolerable
 * as a score term; as a hard key above size it reordered unrelated works on retained
 * evidence. Packs (no single stated episode) are never marked. Per-row over the whole pool,
 * so the comparator stays transitive.
 *
 * @param {any[]} candidates
 */
function markOwnRevisions (candidates) {
  const keyOf = (c) => {
    const group = String(c?.parsed?.releaseGroup || c?.parseObject?.release_group || '').trim().toLowerCase()
    const ep = c?.releaseEpisode
    return group && Number.isFinite(ep) ? `${group}|${ep}` : null
  }
  /** @type {Map<string, number>} */
  const newest = new Map()
  const rows = candidates.map((c) => ({ c, key: keyOf(c), version: detectReleaseVersion(c.title, c.parseObject) }))
  for (const { key, version } of rows) if (key && !(newest.get(key) >= version)) newest.set(key, version)
  for (const { c, key, version } of rows) c.revisedAway = !!key && version < /** @type {number} */ (newest.get(key))
}

/**
 * Rows whose episode was reached only through a continued-numbering offset that the same
 * release line contradicts in this very pool.
 *
 * The resolver may read `[SubsPlease] Hataraku Maou-sama S2 - 14` as episode 1 of a
 * season-2 entry after a 13-episode prequel, or `[Erai-raws] Oshi no Ko 2nd Season - 12`
 * as episode 1 after an 11-episode one — some groups do number a sequel on from the
 * prequel. But when the *same* group, under the same title and the same stated season,
 * also has a row numbered with the requested episode itself (`S2 - 01`, or a
 * `S2 (01-12)` batch), that group restarted its numbering for this season, and the offset
 * reading names a different episode (`S2 - 14` is the next cour's second, `- 12` is this
 * season's twelfth). Measured on retained sequel pools: once the prequel's batch stopped
 * winning, these rows were the picks.
 *
 * Narrow on purpose:
 *   - Only single-episode rows whose own number differs from the resolved episode.
 *   - The contradicting row must state the same season (> 1) under the same folded title
 *     and group family, and use the resolved episode as its own number. A seasonless
 *     `Show - 01` proves nothing — it may be the prequel's first episode, and then the
 *     continuing `Show - 14` is the right row.
 *   - Only an offset to the franchise-absolute number (`target.absoluteEpisode`) or to a
 *     number the target's mapping never offered. A number the mapping offers *besides*
 *     the absolute one is a within-season continuation — `Hataraku Maou-sama!! 2nd
 *     Season` is the second cour of S2, its episode 1 is SubsPlease's `S2 - 13`, and that
 *     line's `S2 - 01` is the first cour's, not a restart.
 *   - Never for a later cour of a season the prequel already carries (the target's titles
 *     state Part/Cour 2+, or a PREQUEL's title states the target's season in words). There
 *     the prequel shares the stated season, so the line's `S2 - 01` is positively the
 *     prequel cour's, and without ani.zip the work queue's `absoluteEpisode` is the
 *     within-season `prior cour + ep` (13 for Hataraku Maou-sama!! 2nd Season), which the
 *     check above cannot tell from a franchise-absolute number.
 * Pool-level, like `markSupersededVersions`, so the comparator stays a total order. It
 * only ever removes rows, and never the last row of an episode: the contradicting row is
 * itself accepted.
 *
 * @param {any[]} candidates
 * @param {any} target
 * @returns {Set<any>}
 */
export function numberingContradictedRows (candidates, target) {
  /** @type {Set<any>} */
  const out = new Set()
  if (seasonSharedWithPrequel(target)) return out
  const absolute = Number(target?.absoluteEpisode)
  // Derived from the fields every built target carries (`mappedEpisode`, `tvSlotEpisode`,
  // the numbering rule), never from a benchmark snapshot's precomputed `allowedEpisodes`.
  const offered = new Set(target ? allowedSearchEpisodes(target) : [])
  const seasonContinuation = (n) => offered.has(n) && n !== absolute
  const lineOf = (c) => {
    const group = foldGroupFamily(String(c?.parsed?.releaseGroup || c?.parseObject?.release_group || ''))
    const name = String(c?.parsed?.animeTitle ?? c?.parseObject?.animeTitle ?? c?.parseObject?.anime_title ?? '')
    const title = foldAlnum(stripSeasonWords(name).body || name)
    const declared = Number(c?.parsed?.animeSeason ?? c?.parseObject?.animeSeason ?? c?.parseObject?.anime_season)
    const season = Number.isFinite(declared) && declared > 0 ? declared : releaseSeasonFromTitle(String(c?.title || ''))
    if (!group || !title || !(Number(season) > 1)) return null
    return `${group}|${title}|${season}`
  }
  const resolvedOf = (c) => {
    const n = Number(c?.resolved?.episode)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  // `releaseEpisode` is null for a pack, and `Number(null)` is a finite 0.
  const singleOf = (c) => (c?.releaseEpisode == null ? NaN : Number(c.releaseEpisode))
  /** @type {Map<string, Set<number>>} */
  const ownNumbers = new Map()
  for (const c of candidates) {
    const key = lineOf(c)
    const ep = resolvedOf(c)
    if (!key || ep == null) continue
    const single = singleOf(c)
    const span = Number.isFinite(single) ? null : releaseEpisodeSpan(String(c?.title || ''))
    const numbersItself = Number.isFinite(single) ? single === ep : !!span && span.lo <= ep && ep <= span.hi
    if (!numbersItself) continue
    if (!ownNumbers.has(key)) ownNumbers.set(key, new Set())
    ownNumbers.get(key)?.add(ep)
  }
  if (!ownNumbers.size) return out
  for (const c of candidates) {
    const single = singleOf(c)
    const ep = resolvedOf(c)
    if (!Number.isFinite(single) || ep == null || single === ep || seasonContinuation(single)) continue
    const key = lineOf(c)
    if (key && ownNumbers.get(key)?.has(ep)) out.add(c)
  }
  return out
}

/** Entries numbered on their own: a movie, OVA or special, or a one-episode ONA (a longer ONA is a series that may count on). */
const OWN_COUNT_FORMATS = new Set(['MOVIE', 'OVA', 'SPECIAL'])
/**
 * A word that numbers a release in some other order than the entry's episodes: the franchise's films, OVAs or specials (`Movie 4`,
 * `OVA 10`, `SP 2`), a volume, part, cour or season, a collection. A number beside one may be the target's own place there.
 */
const OTHER_ORDER_WORD = /\b(?:movies?|films?|gekijou?ban|ova|oad|ona|ovas|oads|specials?|sp|recaps?|vol(?:ume)?s?|parts?|cour|seasons?|saison|collection)\b|劇場版|特別編/i

/**
 * The episode a listing states that the target cannot have, or null. Only for an entry with its own known count (`OWN_COUNT_FORMATS`,
 * `target.episodes`): a single episode past that count (`EP1179`, `S01E1157`, `- 08` for a one-episode film), or a run that starts
 * past it, unless a number the target's mapping offers (`allowedSearchEpisodes`: an absolute number, a TV slot) is among them. Never
 * when a word numbers the release in another order (`OTHER_ORDER_WORD`), nor for TVDB's season 0, where an extra has its own place.
 * Read for order only (`pastCountLast`); it refuses nothing.
 *
 * @param {string | null | undefined} title
 * @param {any} target
 * @returns {number | null}
 */
export function statedNumberPastCount (title, target) {
  const format = String(target?.format || '').toUpperCase()
  const count = Number(target?.episodes)
  if (!Number.isInteger(count) || count < 1) return null
  if (!OWN_COUNT_FORMATS.has(format) && !(format === 'ONA' && count === 1)) return null
  const line = String(title || '')
  // A file name spaces its words with `_` or `.` (`One_Piece_Movie_04`); the kind words count inside brackets too (`- 26 (Special)`).
  const spaced = line.replace(/[_.]+/g, ' ')
  // Outside the brackets, which carry the group, resolution, checksum and alternative names.
  const bare = spaced.replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ')
  if (!bare.trim() || OTHER_ORDER_WORD.test(spaced) || /(?:^|[^A-Za-z0-9])S0+E\d/i.test(spaced)) return null
  const offered = new Set(allowedSearchEpisodes(target))
  const span = releaseEpisodeSpan(line, Array.isArray(target?.titles) ? target.titles : [])
  if (span) {
    if (span.lo <= count) return null
    for (const n of offered) if (span.lo <= n && n <= span.hi) return null
    return span.lo
  }
  // `statedEpisode` reads up to three digits after a label; a long-running parent's four-digit `EP1179` / `S01E1157` is read here.
  const long = /(?:^|[^A-Za-z0-9])(?:EP?|S\d{1,2}E)\.?\s?0*(\d{4})(?![0-9]|[.,]5)/i.exec(bare)
  const stated = statedEpisode(line, target, false) ?? (long ? Number(long[1]) : null)
  if (stated == null || !Number.isFinite(stated) || stated <= count || offered.has(stated)) return null
  return stated
}

/**
 * The target is a later cour of a season its prequel already carries: its own titles state
 * Part/Cour 2+, or a PREQUEL relation's title states the target's season in words
 * (`The Devil is a Part-Timer! Season 2` before `Hataraku Maou-sama!! 2nd Season`). Reads
 * only `titles`, `seasonHint` and `relatedTitles`, which every built target carries.
 *
 * @param {any} target
 * @returns {boolean}
 */
function seasonSharedWithPrequel (target) {
  if (partSplitFromTitles(Array.isArray(target?.titles) ? target.titles : []) != null) return true
  const season = Number(target?.seasonHint)
  if (!Number.isFinite(season) || season < 1) return false
  return (Array.isArray(target?.relatedTitles) ? target.relatedTitles : [])
    .filter((r) => String(r?.relationType || '').toUpperCase() === 'PREQUEL')
    .some((r) => (r.titles || []).some((t) => declaredSeasonFromMediaTitle(String(t || '')) === season))
}
