import { pickAcceptableRelease, listingRefusal, listingVerified, sizeMeasureKey } from './pick.js'
import { seederAvailability, privateTrackerOnly, privateTrackerHosts, torrentAnnounceFacts } from './seederScrape.js'
import { peerSeedAvailability } from './peerSeed.js'
import { sanitizePrivatelyAvailable } from './privateAvailability.js'
import { deliveryAttemptFamily, sizeBand, SIZE_BAND_NAMES } from './variety.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'
import { NYAA_DELETED_REASON, NYAA_EXISTENCE_UNCONFIRMED_REASON, nyaaExistenceAttemptOutcome, nyaaExistenceIdentity } from './nyaaExistence.js'
import { allowsUntrustedDownloads } from './filters.js'
import { animetoshoListed, listingTrusted } from './listedTrust.js'
import { classifyDeliveryInspection, listedCandidate, listedFilesManifest, nzbFilesInspection } from './candidateInspection.js'

// v7: the picker it drives may now take a release above the size ceiling when nothing in band survives — the smallest live one, or one
// within 1.25x of it for a named health reason (see oversizeHealthOverride in pick.js) — so attempts can carry sizeFallback. Each
// re-pick re-runs that override over the rows still alive, so a release the walk measured dead is never re-picked and never the release
// it measures from. Once an in-band attempt ends in anything but a proven-unusable outcome (see IN_BAND_UNUSABLE_REASONS), re-picks run
// with the strict ceiling. So do they when the pool holds an in-band row this walk can never deliver (an NZB, or a torrent without a v1
// infoHash) that the picker still accepts (see bandSurvivesOutsideWalk). And a narrowed re-pick that lands on the RAW / non-English
// pass keeps the oversized tier shut unless the full-pool pick itself came from that pass (see fullPoolFallbackLanguage). Every result
// carries sizeBandHold, which says whether (and why) the band was held, so an over_size_band ending gets accurate copy. The oversized
// tier admits only rows the listing verifier calls `verified` for the target (listingVerified in pick.js), proven from the
// catalog's literal titles (rawSearchTitles, or a production target's oversizeIdentity), with the alias-ownership ledger the target
// carries (aliasOwners: listAliasOwnershipIndex over the user's whole list and its relation nodes, the definition the benchmark applies
// to its frozen library; the ledgers are equal only when the list holds the library); every re-pick runs that same gate. No delivery
// was recorded under v7 before the gate landed, so the version is unchanged. v8: deletion safety. When the caller supplies
// `confirmExists`, every candidate whose identity is a nyaa / sukebei torrent is checked against nyaa itself before it is inspected
// (see nyaaExistence.js). A deleted torrent (404/410) is refused as `deleted_on_nyaa`, which proves it unusable, and the walk moves on;
// an unconfirmed one (network error, timeout, any other status) ends the walk with `existence_unconfirmed` and nothing delivered, so
// the next poll retries it and no oversized release is ever taken in its place. Every attempt then carries its `existence` receipt
// (null when the candidate has no nyaa identity). An unconfirmed candidate after an earlier files-verified, availability-unknown one
// ends the walk on that earlier one (`continuationReason: 'existence_unconfirmed'`), as running out of candidates would. A deleted
// listing leaves the pool in every form (its NZBs too), so it never holds the band. Where AutoGrab requires trust, a torrent its
// tracker does not mark trusted got past the gate on its Anime Tosho listing alone (listedTrust.js): it is delivered only with nyaa's
// `exists` receipt and a file list torrentSafety passes, else the attempt ends `not_trusted`. Every walk recorded under v8 ran with
// untrusted downloads allowed, so the version is unchanged. v10: liveness and walk budget.
// - A torrent whose `private` flag is set and that announces no public tracker (an Anime Tosho
//   mirror of a BakaBT upload, its announce URL a personal passkey) is refused as
//   `private_tracker_only`, which proves it unusable: nobody outside that tracker can download
//   it. Checked on the inspected raw torrent, before its availability.
// - The inspector's tracker evidence may be a `seeder-scrape-v4` receipt (every public tracker
//   the torrent or the client announces to). Its zero is a dead swarm (`measured_zero`) when two
//   or more of the torrent's OWN trackers answered 0 and no tracker counted a seeder (client-only
//   trackers answer 0 for hashes they never saw, so their zeros are not evidence), so an Anime Tosho-only torrent nobody
//   seeds is refused (`dead_swarm`) instead of delivered with availability unknown.
// - A refusal decided before anything about the torrent is fetched (`deleted_on_nyaa`,
//   `not_trusted`) no longer spends one of the MAX_DELIVERY_ATTEMPTS inspections; those
//   refusals have their own budget, MAX_PREFLIGHT_REFUSALS.
// v11: packs judged by the bytes the walk downloads. A pick carrying `pick.selectedFilesSize`
//   (the picker sets it only under `packSizeBySelectedFiles`, which callers pass when streamed
//   download is on: a pack from the band, or from the pack tier between the band and the
//   oversized fallback) is measured once its file list is known: the bytes its one episode's
//   download fetches, the selected files plus every non-video file the client always fetches
//   (`selectedFilesSizeVerdict`), against the same ceiling. Above it, or a
//   pack-tier pick whose selection cannot be measured (the whole-torrent rule then stands), the
//   attempt is refused `over_size_band`, which proves it unusable for the band. That release is
//   not excluded: re-picks name it in `selectedFilesOverBand`, so the picker files it as
//   oversized and only the oversized fallback (smallest-first, the health override) can take
//   it, re-using this walk's inspection without spending another one, and there it is ordered
//   and reported by its measured bytes (`selectedFilesBytesPerEpisode`), never by the listing
//   average that read it in band. When its manifest
//   verified (`selectedFilesVerified`), that proof stands in for the fallback's listing-identity
//   gate: an unspanned season pack the listing verifier calls ambiguous was delivered in band
//   before, and must not become undeliverable for being measured more exactly. A pack-tier
//   attempt never holds the band: by the listing it was above the ceiling all along.
// Every result also carries `privatelyAvailable`: one record per release refused as `private_tracker_only` (see
// privatelyAvailableRecord), so the app keeps the fact that the episode exists on a private tracker without downloading it. No decision
// changes, so the version is unchanged.
// An NZB is screened (screenNzbDelivery) only on a listing the verifier calls `verified` for the target (`listingRefusal`): its
// files are never read, so a row the verifier only doubts, which the walk settles by its files, is refused for Usenet. The walk
// itself, the only delivery a benchmark records, decides as before, so the version is unchanged. A screen ending on a listing refusal
// reports that refusal, not a deletion (round 36); no decision changes. An NZB is also screened by the file list Anime Tosho catalogues
// for the torrent it posts, which then decides (round 36); the torrent walk is unchanged. The screened NZB reads its group's rows
// of the ranked listing as the walk's torrent does (`listedCandidate`, round 37); the walk is unchanged. An NZB whose own row names
// no nyaa listing is checked against the listing of the pool's torrent with its hash (`nzbSourceListed`), so a Usenet post of a
// torrent nyaa deleted is refused like the torrent; the walk is unchanged. The strict benchmark records the NZB fallback after a
// walk that delivered nothing from profile v17 on (`NZB_FALLBACK_VERSION`).
// v12: an in-band attempt whose fetched manifest reads ambiguous (`delivery_unproven`) no longer holds the size band: a re-poll
// reads the same files to the same verdict, so the band has no deliverable survivor and the oversized tier may run. A metadata
// timeout (`delivery_unavailable`) or an unmeasured swarm still holds.
// v13: the hold expires after one failed in-band attempt of any non-dead kind (`holdExpiresAfterOne`), a metadata timeout
// included: the oversized tier may run on the next re-pick. A release whose files verified with its swarm unmeasured is no failure
// (it is the walk's delivery if nothing better turns up in band), so it still holds. Holding the band for a transient failure ended the walk
// at over_size_band every poll for releases whose metadata never arrives (27 of the full run's 545 over_size_band shows were held by
// a metadata timeout alone and had a verified or listing-verified oversized copy). The tier still admits only verified rows, and
// `oversizeFallback: false` still refuses it.
// v14: up to 15 inspected attempts (was 7). Measured live on the 446 shows a v13 walk ended at delivery_attempt_limit: 59 delivered,
// 48 of them past the seventh attempt, all hand-reviewed right (2 unsure on episode-00 numbering); every inspection still verifies.
// v15: a release above the size preference is de-prioritised, never excluded. Callers that deliver through this walk pass
// `oversizeWalkProof`, and the picker then ranks the oversized torrents the listing verifier only doubts as a last tier, after every
// in-band, pack-tier and listing-verified oversized row; this walk's file proof decides them as it decides an in-band pack. Measured
// at 9a17c728: 116 size-blocked shows had no listing-verified oversized row, so the tier never opened, and 66 more ended no_seeders
// with only such rows. A release the walk already read and did not verify stays out; NZBs and hashless torrents never enter.
// Under the same flag a narrowed re-pick on the RAW / non-English pass (`fallbackLanguageOversize`) no longer shuts the oversized
// tiers: once the English rows have failed, the RAW pass's oversized rows come after its in-band ones (Issho ni H Shiyo: a pack
// whose verified files were refused for size was never returned to).
export const VERIFIED_SELECTION_VERSION = 'verified-selection-v15'
/**
 * The NZB fallback a walk that delivered nothing hands to (`screenNzbFallback`), as the strict benchmark records it: v1 is the
 * screen as of profile v17 (Anime Tosho's file list or the listing proves the episode, nyaa's deletion check of the listing the
 * NZB or its torrent names). Bump it with any change to what that screen delivers.
 */
export const NZB_FALLBACK_VERSION = 'nzb-fallback-v1'
/**
 * The screen as of profile v33 (`usenetFileProof`): it reads each post's files as the walk reads a torrent's (`nzbDeliveryInspection`),
 * so an NZB downloads its selected files only, is sized by them, and one above the size preference is ordered after every post that
 * fits instead of being excluded.
 */
export const NZB_FALLBACK_FILES_VERSION = 'nzb-fallback-files-v1'
/** Inspected attempts (metadata fetched, files checked) one walk may spend. */
export const MAX_DELIVERY_ATTEMPTS = 15
/**
 * Refusals made before any fetch (nyaa deleted the listing, untrusted listing) one walk may spend.
 * Each is one nyaa view request; the live arm's worst walks refused 4-6 deleted listings.
 */
export const MAX_PREFLIGHT_REFUSALS = 8

/**
 * In-band attempt outcomes that prove the release cannot work: a freshly measured dead
 * swarm, or a manifest that contradicts the target or fails torrent safety. Only these let
 * the picker's oversized tier stand in for the band. Every other outcome (metadata
 * unavailable or timed out, inspection threw, manifest unproven or ambiguous, availability
 * unmeasured or invalid) is not evidence the release is unusable, so the band still has a
 * survivor: re-picks keep the strict ceiling and end at over_size_band, which the poll
 * loop retries, instead of committing the episode to a far larger download. That was the
 * rule through verified-selection-v12; from v13 the hold expires after one such attempt
 * (`attemptHoldsSizeBand`), and this list is what older profiles replay.
 */
export const IN_BAND_UNUSABLE_REASONS = Object.freeze(['dead_swarm', 'contradicted_delivery', 'unsafe_torrent', NYAA_DELETED_REASON, 'private_tracker_only', 'over_size_band'])

/**
 * True when this attempt keeps the band alive, i.e. later re-picks must stay strict. A pick
 * from the pack tier (`pick.selectedFilesSize.pending`) never does: by its listing it was
 * above the ceiling, exactly like an oversized-fallback pick. Nor, from verified-selection-v12
 * (`unprovenUnusable`), does a release whose fetched files read ambiguous: the next poll reads
 * the same files.
 *
 * From verified-selection-v13 (`holdExpiresAfterOne`) no failed attempt does: the hold expires
 * once one in-band attempt has failed, whatever the kind (a metadata timeout, an inspection
 * that threw, invalid availability evidence), so the oversized tier may run on the next
 * re-pick. One outcome is not a failure and still holds: files verified with the swarm
 * unmeasured (`availability_unproven`). That release is the walk's delivery when nothing
 * better-evidenced is found in band (`verified_delivery_availability_unknown`), and an
 * oversized release must never displace it. The strict report replays older profiles with the
 * hold they were recorded under.
 */
export function attemptHoldsSizeBand (sizeFallback, reason, pendingPack = false, unprovenUnusable = true, holdExpiresAfterOne = true) {
  if (sizeFallback || pendingPack || IN_BAND_UNUSABLE_REASONS.includes(reason)) return false
  if (holdExpiresAfterOne) return reason === 'availability_unproven'
  return !(unprovenUnusable && reason === 'delivery_unproven')
}

/** Attempt outcomes the selected-files size refusal never overrides: each is already a stronger refusal. */
const SIZE_REFUSAL_PRECEDENCE = Object.freeze(['private_tracker_only', 'dead_swarm', 'unsafe_torrent', 'contradicted_delivery'])

/**
 * Bytes a streamed delivery downloads for the target's one episode, banded against the pick's
 * `selectedFilesSize` policy. The one definition the walk and the strict report's replay both
 * call.
 *
 * The selection is the inspection's (`deliverySelectedFileIndexes` over `manifest.files`),
 * and only a real subset counts: an empty, invalid or whole-pack-fallback selection, one
 * holding no video file (the torrent client then falls back to every video in the pack), or
 * a counted file without a byte length, is `unmeasured`.
 *
 * Counted are the selected files **and every non-video file in the torrent**: the client's
 * `selectWantedFiles` deselects only video files, so fonts, subtitles, external audio
 * (`.mka`), music (`.flac`), scans and archives always download with the episode. A BD box
 * whose episode file fits but whose commentary tracks and OST do not is not in band.
 *
 * Everything counted is one episode's download. An AutoGrab target is one episode;
 * `wantedEpisodes` lists alternative numbers for it (seasonal, mapped, absolute, TV slot),
 * not several episodes, so dividing by them (or by the selected video files: a two-part
 * episode, a v1/v2 pair) would read the download smaller than it is.
 *
 * @param {any} policy `pick.selectedFilesSize`, or null when the pick carries none
 * @param {{ files?: any[], selectedFileIndexes?: any[], wholePackFallback?: boolean, wantedEpisodes?: any[] } | null | undefined} selection
 * @returns {null | { status: 'in_band' | 'over_band' | 'unmeasured', pending: boolean, bytes?: number, alwaysDownloadedBytes?: number, episodesDelivered?: number, bytesPerEpisode?: number, band?: string }}
 */
export function selectedFilesSizeVerdict (policy, selection) {
  if (!policy || typeof policy !== 'object') return null
  const pending = policy.pending === true
  const want = SIZE_BAND_NAMES.indexOf(policy.ceiling)
  const files = selection?.files
  const indexes = selection?.selectedFileIndexes
  if (want < 0 || !Array.isArray(files) || !Array.isArray(indexes) || !indexes.length || selection?.wholePackFallback === true ||
      new Set(indexes).size !== indexes.length ||
      !indexes.every(index => Number.isSafeInteger(index) && index >= 0 && index < files.length)) {
    return { status: 'unmeasured', pending }
  }
  const selected = new Set(indexes)
  let bytes = 0
  let alwaysDownloadedBytes = 0
  let videos = 0
  for (let index = 0; index < files.length; index++) {
    const video = isVideoFilePath(String(files[index]?.path || files[index]?.name || ''))
    if (!selected.has(index) && video) continue
    const length = Number(files[index]?.length)
    if (!Number.isSafeInteger(length) || length < 0) return { status: 'unmeasured', pending }
    bytes += length
    if (!selected.has(index)) alwaysDownloadedBytes += length
    if (selected.has(index) && video) videos++
  }
  if (bytes <= 0 || videos === 0) return { status: 'unmeasured', pending }
  const episodesDelivered = 1
  const bytesPerEpisode = bytes
  const band = sizeBand(bytesPerEpisode, policy.episodeMinutes, policy.units)
  const index = SIZE_BAND_NAMES.indexOf(/** @type {any} */ (band))
  return { status: index >= 0 && index <= want ? 'in_band' : 'over_band', pending, bytes, alwaysDownloadedBytes, episodesDelivered, bytesPerEpisode, band }
}

/** The inspection fields `selectedFilesSizeVerdict` reads. */
export function inspectionFileSelection (inspection) {
  return {
    files: inspection?.manifest?.files,
    selectedFileIndexes: inspection?.deliverySelectedFileIndexes,
    wholePackFallback: inspection?.deliveryWholePackFallback,
    wantedEpisodes: inspection?.deliveryPlan?.wantedEpisodes
  }
}

/**
 * The attempt outcome once the selected-files size verdict is applied: above the ceiling, or
 * a pack-tier pick nobody could measure, is refused `over_size_band` unless a stronger
 * refusal already stands. Shared by the walk and the strict report.
 *
 * @param {string} decision
 * @param {string} reason
 * @param {ReturnType<typeof selectedFilesSizeVerdict>} verdict
 * @returns {{ decision: string, reason: string, sizeRefused: boolean }}
 */
export function applySelectedFilesSize (decision, reason, verdict) {
  const refuses = !!verdict && (verdict.status === 'over_band' || (verdict.status === 'unmeasured' && verdict.pending))
  if (!refuses || SIZE_REFUSAL_PRECEDENCE.includes(reason)) return { decision, reason, sizeRefused: false }
  return { decision: 'rejected', reason: 'over_size_band', sizeRefused: true }
}

const candidateHash = item => {
  const hash = String(item?.infoHash || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

/** The hash this walk can deliver by, or null: NZBs and hashless torrents are never attempted. */
export const deliverableHash = item => item?.kind === 'nzb' ? null : candidateHash(item)

/**
 * True when the strict picker accepts an in-band release among the pool rows this walk can
 * never attempt. The picker's oversized tier runs only when the in-band tier yields nothing
 * alive, but every re-pick here is drawn from deliverable rows alone. Without this check a
 * dead in-band torrent would leave an in-band NZB (or hashless torrent) out of the re-pick
 * and the narrowed pool would open the oversized tier although the band still has a
 * survivor. Those rows carry no v1 hash, so the probe never scrapes a tracker.
 */
export async function bandSurvivesOutsideWalk (undeliverable, target, settings, pickLedger, picker = pickAcceptableRelease) {
  if (!undeliverable.length) return false
  // The band's own question: the pack tier is above the ceiling by its listing, so it is no survivor.
  // An NZB counts once proven (its listing or the file list it carries), never pending the screen's file list.
  const probe = await picker(undeliverable, target, settings, { ...pickLedger, oversizeFallback: false, packSizeBySelectedFiles: false, nzbFilesPending: false })
  return !!(probe?.ok && probe.item)
}

/**
 * The ledger a re-pick of the walk runs with: the caller's `ledger` plus what the walk has
 * learnt (the families of releases whose manifests were refused, the releases measured above
 * the ceiling by their selected files) and the two size-tier rules: a held band shuts the
 * oversized tier, and a narrowed re-pick (`narrowed`) whose full-pool pick did not come from
 * the RAW / non-English pass shuts that pass's oversized and pack tiers, unless the band is
 * held. The one definition the walk and the strict report's replay of it both call; the
 * undeliverable-row probe uses it with `holdSizeBand` and `narrowed` false.
 *
 * @param {any} ledger
 * @param {{ attemptedFamilies?: Record<string, number> | null, overBand?: Iterable<string>, overBandVerified?: Iterable<string>,
 *   overBandBytes?: Map<string, number>, holdSizeBand?: boolean, narrowed?: boolean, fullPoolFallbackLanguage?: boolean | null,
 *   autoGrabSize?: any }} state
 */
export function repickLedger (ledger, { attemptedFamilies = null, overBand = [], overBandVerified = [], overBandBytes = new Map(),
  holdSizeBand = false, narrowed = false, fullPoolFallbackLanguage = null, autoGrabSize = null } = {}) {
  let pickLedger = ledger
  if (attemptedFamilies && Object.keys(attemptedFamilies).length) {
    pickLedger = { ...ledger, deliveryAttemptedFamilies: { ...attemptedFamilies } }
  }
  const over = [...overBand]
  if (over.length) {
    const verified = [...overBandVerified]
    pickLedger = { ...pickLedger, selectedFilesOverBand: over,
      ...(verified.length ? { selectedFilesVerified: verified } : {}),
      ...(overBandBytes.size ? { selectedFilesBytesPerEpisode: Object.fromEntries(overBandBytes) } : {}) }
  }
  if (holdSizeBand) pickLedger = { ...pickLedger, oversizeFallback: false }
  if (narrowed && fullPoolFallbackLanguage !== true && !holdSizeBand && autoGrabSize && ledger?.oversizeFallback !== false) {
    pickLedger = { ...pickLedger, fallbackLanguageOversize: false }
  }
  return pickLedger
}

export { classifyDeliveryInspection }

/**
 * What the app keeps about a release refused as `private_tracker_only`, or null when the
 * inspected raw torrent is not private-tracker-only. The one definition the walk and the
 * strict report's replay both call.
 *
 * Episodes come from the verified file selection when the manifest proved this target's
 * episode (`episodeEvidence: 'verified_files'`, with the selected file paths), else from the
 * listing's matched episode (`'listing'`). The size is the torrent's total, from its manifest
 * (or its raw info dictionary). The trackers are HOSTS only (`privateTrackerHosts`): the
 * announce URL carries the uploader's passkey and is never read into the record. The record
 * goes through `sanitizePrivatelyAvailable`, so nothing outside its fixed fields survives.
 *
 * @param {{ item: any, pick?: any, inspection: any, target?: any, seenAt?: string }} input
 */
export function privatelyAvailableRecord ({ item, pick = null, inspection, target = null, seenAt = new Date().toISOString() }) {
  const payload = inspection?.preparedPayload
  if (!(payload instanceof Uint8Array) || !privateTrackerOnly(payload)) return null
  const files = Array.isArray(inspection?.manifest?.files) ? inspection.manifest.files : null
  const manifestBytes = files?.length && files.every((/** @type {any} */ file) => Number.isSafeInteger(Number(file?.length)) && Number(file.length) >= 0)
    ? files.reduce((/** @type {number} */ sum, /** @type {any} */ file) => sum + Number(file.length), 0) : null
  // Number(null) is 0: a missing episode must stay missing, never read as episode 0.
  const episodeOf = (/** @type {unknown} */ value) => value == null || value === '' ? NaN : Number(value)
  const verified = classifyDeliveryInspection(inspection) === 'accepted' && Number.isFinite(episodeOf(target?.nextEpisode))
  const matched = episodeOf(pick?.winner?.matchedEpisode)
  const record = {
    name: item?.title || inspection?.manifest?.name || null,
    infoHash: candidateHash(item) || inspection?.manifest?.infoHash,
    totalBytes: manifestBytes ?? torrentAnnounceFacts(payload)?.totalBytes ?? null,
    episodes: verified ? [Number(target.nextEpisode)] : Number.isFinite(matched) ? [matched] : [],
    episodeEvidence: verified ? 'verified_files' : Number.isFinite(matched) ? 'listing' : 'unknown',
    selectedFiles: verified ? inspection.deliverySelectedFileIndexes.map((/** @type {number} */ index) => files?.[index]?.path || files?.[index]?.name) : [],
    trackerHosts: privateTrackerHosts(payload),
    source: item?.host || item?.source || null,
    seenAt
  }
  // The listing page: an Anime Tosho row's guid is its numeric id and its link a magnet or a
  // .torrent, so its page is `toshoUrl`. The first candidate the sanitizer accepts is kept.
  for (const listing of [item?.guid, item?.toshoUrl, item?.nyaaUrl, item?.link]) {
    const clean = sanitizePrivatelyAvailable({ ...record, listing })
    if (!clean || clean.listing) return clean
  }
  return sanitizePrivatelyAvailable({ ...record, listing: null })
}

/** Attempt outcomes that leave no acceptable public release behind them (see privateTrackerOnlyOutcome). */
const PRIVATE_ONLY_COMPANION_REASONS = Object.freeze(['private_tracker_only', 'dead_swarm', 'contradicted_delivery', 'unsafe_torrent', NYAA_DELETED_REASON, 'not_trusted'])
/** Walk endings that do not show the pool was used up: a retry, a budget or a size stop may still find a public release. */
const PRIVATE_ONLY_OPEN_ENDINGS = Object.freeze([NYAA_EXISTENCE_UNCONFIRMED_REASON, 'delivery_attempt_limit', 'picker_unavailable',
  'invalid_candidate_hash', 'repeated_candidate_hash', 'over_size_band'])

/**
 * True when a failed walk's only acceptable releases are private-tracker-only: at least one
 * release was refused `private_tracker_only` (and recorded in `privatelyAvailable`), every
 * other attempt was proven unusable or wrong (dead swarm, contradicted or unsafe files,
 * deleted on nyaa, untrusted), the size band is not held, and the walk ran out of
 * candidates rather than stopping on a retry, a budget or the size ceiling. The app's
 * failure reason and the strict report's verdict category both come from this.
 *
 * @param {{ ok?: boolean, reason?: string | null, attempts?: Array<{ reason?: string }>, privatelyAvailable?: any[], sizeBandHold?: string | null } | null | undefined} walk
 */
export function privateTrackerOnlyOutcome (walk) {
  if (!walk || walk.ok !== false) return false
  if (!Array.isArray(walk.privatelyAvailable) || !walk.privatelyAvailable.length) return false
  if (walk.sizeBandHold || PRIVATE_ONLY_OPEN_ENDINGS.includes(String(walk.reason))) return false
  const attempts = Array.isArray(walk.attempts) ? walk.attempts : []
  return attempts.some(attempt => attempt?.reason === 'private_tracker_only') &&
    attempts.every(attempt => PRIVATE_ONLY_COMPANION_REASONS.includes(String(attempt?.reason)))
}

/** nyaa's answer on a candidate (`confirmExists`); a check that fails answers unknown. */
async function existenceOf (confirmExists, item) {
  try { return await confirmExists(item) } catch (error) { return { verdict: 'unknown', error: String(error?.message || error) } }
}

/**
 * Rank the original discovery pool again after a bounded delivery-proof failure.
 * Exclusions live only in this invocation: a source outage never marks a swarm seen.
 * The inspector owns metadata retrieval and full manifest verification; every result
 * is retained so callers can independently replay the decision, including failures.
 */
export async function selectVerifiedRelease ({ items, target, settings, initialResult, fullPoolResult, ledger = {}, inspectCandidate, confirmExists = null, picker = pickAcceptableRelease, availabilityAsOf = null }) {
  if (typeof inspectCandidate !== 'function') throw new TypeError('inspectCandidate is required')
  if (availabilityAsOf != null && typeof availabilityAsOf !== 'function') throw new TypeError('availabilityAsOf must be a function')
  if (confirmExists != null && typeof confirmExists !== 'function') throw new TypeError('confirmExists must be a function')
  // `items` is the whole discovery pool the initial pick ranked, NZB rows included: rows the walk cannot deliver still decide whether
  // the size band has a survivor. A release nyaa deleted leaves the pool whole (see the deleted branch below), so both are recomputed
  // there.
  let pool = Array.isArray(items) ? items : []
  let undeliverable = pool.filter(item => !deliverableHash(item))
  let undeliverableProbed = false
  const attempted = new Set()
  const attempts = []
  const attemptedFamilies = Object.create(null)
  let firstResult = initialResult
  let result = initialResult
  let inspection = null
  let reason = 'no_verified_release'
  let terminalResult = null
  let unknownFallback = null
  let holdSizeBand = false
  // Why the band is held, for the failure copy: 'attempt' when an in-band release was tried and not proven unusable, 'undeliverable'
  // when only an in-band row this walk can never attempt (an NZB, or a hashless torrent) keeps it alive. A walk that ends at
  // over_size_band with this still null was not held: its in-band releases were proven unusable (or it never had one) and the picker
  // refused the larger rows on its own terms.
  /** @type {'attempt' | 'undeliverable' | null} */
  let sizeBandHold = null
  // Which language pass the full pool's pick came from. Every re-pick here is drawn from a narrower pool (deliverable rows minus
  // attempted hashes), so once the English rows are gone it falls through to the RAW / non-English pass, which the full pool never
  // reaches while it holds an accepted English row. Opening the oversized tier there would download a release the full-pool picker
  // refuses outright (it reports no_seeders). Only when the full-pool pick itself came from that pass may a narrowed re-pick open it
  // there. The caller's initialResult is the full-pool pick, unless the caller says otherwise with `fullPoolResult` (the NZB screen
  // hands over a re-pick from an already narrowed pool); without either, the walk's own first pick is the reference only when it saw
  // the whole pool (no undeliverable rows), else it holds.
  const reference = fullPoolResult !== undefined ? fullPoolResult : initialResult
  let fullPoolFallbackLanguage = reference ? !!(reference.ok && reference.item?.fallbackLanguage) : null
  const trustRequired = !!target && !!settings && !allowsUntrustedDownloads(target, settings)
  let inspected = 0
  let refusedBeforeFetch = 0
  // v11: releases refused for their selected files' size, with the inspection that measured
  // them. They stay in the pool for the oversized fallback (see VERIFIED_SELECTION_VERSION).
  /** @type {Map<string, any>} */
  const sizeRefused = new Map()
  /** @type {Set<string>} the size-refused releases whose manifest verified */
  const sizeRefusedVerified = new Set()
  /** @type {Map<string, number>} the measured bytes per episode of a size-refused release */
  const sizeRefusedBytes = new Map()
  /** Releases refused as private_tracker_only: never delivered, but kept (hosts only, never the announce URL). */
  /** @type {any[]} */
  const privatelyAvailable = []
  while (inspected < MAX_DELIVERY_ATTEMPTS && refusedBeforeFetch < MAX_PREFLIGHT_REFUSALS) {
    if (!result) {
      const remaining = pool.filter(item => {
        const hash = deliverableHash(item)
        return hash && !attempted.has(hash)
      })
      if (!remaining.length) { reason = attempts.length ? 'candidate_pool_exhausted' : 'no_valid_candidates'; break }
      const learnt = { attemptedFamilies, overBand: [...sizeRefused.keys()],overBandVerified: sizeRefusedVerified, overBandBytes: sizeRefusedBytes }
      // Through v12 an in-band attempt that failed without proving the release unusable held the band here (see attemptHoldsSizeBand);
      // from v13 that hold expires after the one failed attempt, so the oversized tier may run on this re-pick. The re-pick pool
      // excludes rows the walk cannot deliver. If one of them
      // is an in-band release the picker accepts, the band has a survivor all the same. Probed once, at the first re-pick that could
      // otherwise open the oversized tier; a probe that throws holds.
      if (!holdSizeBand && !undeliverableProbed && undeliverable.length && settings?.autoGrabSize && ledger.oversizeFallback !== false) {
        undeliverableProbed = true
        try {
          holdSizeBand = await bandSurvivesOutsideWalk(undeliverable, target, settings, repickLedger(ledger, learnt), picker)
        } catch {
          holdSizeBand = true
        }
        if (holdSizeBand) sizeBandHold = 'undeliverable'
      }
      const narrowed = attempts.length > 0 || undeliverable.length > 0
      const pickLedger = repickLedger(ledger, { ...learnt, holdSizeBand, narrowed, fullPoolFallbackLanguage, autoGrabSize: settings?.autoGrabSize })
      try {
        result = await picker(remaining, target, settings, pickLedger)
      } catch (error) {
        if (!unknownFallback) throw error
        reason = 'picker_unavailable'
        break
      }
      if (fullPoolFallbackLanguage == null) fullPoolFallbackLanguage = !narrowed && !!(result?.ok && result.item?.fallbackLanguage)
      if (firstResult == null) firstResult = result
    }
    if (!result?.ok || !result.item) { terminalResult = result; reason = result?.reason || 'no_acceptable_release'; break }
    const hash = candidateHash(result.item)
    if (!hash) { reason = 'invalid_candidate_hash'; break }
    if (attempted.has(hash)) { reason = 'repeated_candidate_hash'; break }
    attempted.add(hash)
    // Deletion safety runs before anything touches the torrent: a release nyaa deleted is
    // never inspected, and one nyaa cannot vouch for right now is not delivered this poll.
    /** @type {any} */
    let existence = null
    if (confirmExists) {
      existence = await existenceOf(confirmExists, result.item)
      const gate = nyaaExistenceAttemptOutcome(existence)
      if (gate) {
        attempts.push({ result, inspection: null, decision: gate.decision, reason: gate.reason, availability: null, existence })
        if (gate.reason === NYAA_EXISTENCE_UNCONFIRMED_REASON) {
          // Transient, not a verdict on the release: stop here. No re-pick runs, so the oversized tier cannot open in its place; the
          // band counts as held. Only the UNCONFIRMED torrent is refused: an earlier candidate that nyaa confirmed and whose files
          // verified (swarm unmeasured) is delivered exactly as the end of the walk would.
          sizeBandHold = sizeBandHold || 'attempt'
          if (unknownFallback) {
            return { version: VERIFIED_SELECTION_VERSION, ok: true, reason: 'verified_delivery_availability_unknown', ...unknownFallback, attempts,
              initialResult: firstResult ?? null, terminalResult: null, continuationReason: NYAA_EXISTENCE_UNCONFIRMED_REASON, sizeBandHold, privatelyAvailable }
          }
          return { version: VERIFIED_SELECTION_VERSION, ok: false, reason: NYAA_EXISTENCE_UNCONFIRMED_REASON, result: null, inspection: null, attempts, initialResult: firstResult ?? null, terminalResult: null, finalAttemptIndex: null, continuationReason: null, sizeBandHold, privatelyAvailable }
        }
        // Deleted: the listing is gone in every form. Drop each pool row naming it, or sharing the refused hash, NZBs included (as
        // screenNzbDelivery does). Otherwise the listing's NZB twin stays in `undeliverable` and holds the size band for a release that
        // can never be delivered, so the walk ended held every poll. A hold that came only from the undeliverable probe is re-derived
        // from the pruned rows at the next re-pick; a hold an attempt set stands.
        refusedBeforeFetch++
        const deletedView = nyaaExistenceIdentity(result.item)?.viewUrl
        const refused = result.item
        pool = pool.filter(item => item !== refused && candidateHash(item) !== hash &&
          (!deletedView || nyaaExistenceIdentity(item)?.viewUrl !== deletedView))
        const pruned = pool.filter(item => !deliverableHash(item))
        if (pruned.length !== undeliverable.length) {
          undeliverable = pruned
          undeliverableProbed = false
          if (sizeBandHold === 'undeliverable') {
            holdSizeBand = false
            sizeBandHold = null
          }
        }
        result = null
        inspection = null
        continue
      }
    }
    // Admitted on its Anime Tosho listing alone: without nyaa's word that the listing exists
    // (no checker, or no receipt) it is not trusted, and nothing about it is fetched.
    const listedOnly = trustRequired && !result.item.trusted && animetoshoListed(result.item)
    if (listedOnly && existence?.verdict !== 'exists') {
      attempts.push({ result, inspection: null, decision: 'rejected', reason: 'not_trusted', availability: null, existence })
      refusedBeforeFetch++
      result = null
      continue
    }
    // A release refused for its selected files' size and re-picked by the oversized fallback
    // was inspected already: that inspection stands, and no second one is spent.
    const remeasured = sizeRefused.has(hash)
    if (remeasured) {
      inspection = sizeRefused.get(hash)
    } else {
      inspected++
      try {
        inspection = await inspectCandidate(result.item, result)
      } catch (error) {
        inspection = { verification: { verdict: 'unavailable' }, reason: 'inspection_failed', error: String(error?.message || error) }
      }
    }
    const rawInspection = inspection
    const availabilityReceipt = inspection?.seederScrape || result.item?.seederScrape
    // `availabilityAsOf` (strict benchmark only): judge a stored tracker receipt as of when it was taken, so a resumed or pinned row
    // reads the same swarm the receipt measured. The app passes nothing and judges every receipt against the clock.
    const availabilityAt = availabilityAsOf ? availabilityAsOf(availabilityReceipt) : null
    let availability = await seederAvailability(result.item, availabilityReceipt,
      inspection?.preparedPayload, Number.isFinite(availabilityAt) ? { asOfMs: availabilityAt } : undefined)
    // A swarm no tracker counted, seen from its peers (peer-seed-v1): a peer holding every piece of the selected files is a
    // source the download finishes from. Nothing else it shows changes the tracker reading.
    if (['unmeasured', 'measurement_missing', 'scrape_failed'].includes(availability.status) && inspection?.peerSeed) {
      const peers = await peerSeedAvailability(inspection.peerSeed, result.item?.infoHash, inspection.preparedPayload,
        inspection.deliverySelectedFileIndexes)
      if (peers.status === 'measured_live') availability = peers
    }
    // seederAvailability validates and decodes the exact receipt. Repeating that
    // digest here doubled the work for every inspected candidate.
    if (inspection?.seederScrape && availability.status === 'invalid_evidence') {
      inspection = { ...inspection, verification: { verdict: 'unavailable' }, fetchReason: 'invalid_seeder_scrape' }
    }
    // The raw torrent the inspector fetched: a private one with no public tracker cannot be
    // downloaded by anyone outside its own tracker, whatever its files or swarm.
    const privateOnly = inspection?.preparedPayload instanceof Uint8Array && privateTrackerOnly(inspection.preparedPayload)
    const deadSwarm = !privateOnly && availability.status === 'measured_zero'
    const fileVerdict = classifyDeliveryInspection(inspection)
    const untrustedFiles = listedOnly && fileVerdict === 'accepted' &&
      !listingTrusted(result.item, existence, inspection.manifest.files.map((/** @type {any} */ file) => file?.path || file?.name || ''))
    const fileDecision = untrustedFiles ? 'unproven' : fileVerdict
    const availabilityUnknown = ['unmeasured', 'measurement_missing', 'scrape_failed'].includes(availability.status)
    const pendingAvailability = !privateOnly && fileDecision === 'accepted' && availabilityUnknown
    const baseDecision = privateOnly || deadSwarm ? 'rejected'
      : pendingAvailability || availability.status === 'invalid_evidence' ? 'unproven' : fileDecision
    const baseReason = privateOnly ? 'private_tracker_only' : deadSwarm ? 'dead_swarm' : pendingAvailability ? 'availability_unproven'
      : availability.status === 'invalid_evidence' ? 'availability_invalid'
        : untrustedFiles ? 'not_trusted'
          : baseDecision === 'accepted' ? 'verified_delivery'
            : baseDecision === 'rejected' ? (inspection?.verification?.torrentSafety?.verdict === 'rejected' ? 'unsafe_torrent' : 'contradicted_delivery')
              : inspection?.verification?.verdict === 'unavailable' ? 'delivery_unavailable' : 'delivery_unproven'
    // v11: a pack is judged by the files this delivery selects, once they are known.
    const sizeVerdict = selectedFilesSizeVerdict(result.pick?.selectedFilesSize, inspectionFileSelection(inspection))
    const { decision, reason: attemptReason, sizeRefused: refusedForSize } = applySelectedFilesSize(baseDecision, baseReason, sizeVerdict)
    attempts.push({ result, inspection, decision, reason: attemptReason, availability, ...(confirmExists ? { existence } : {}),
      ...(sizeVerdict ? { selectedFilesSize: sizeVerdict } : {}) })
    if (attemptReason === 'private_tracker_only') {
      const record = privatelyAvailableRecord({ item: result.item, pick: result.pick, inspection, target })
      if (record && !privatelyAvailable.some(prior => prior.infoHash === record.infoHash)) privatelyAvailable.push(record)
    }
    if (attemptHoldsSizeBand(result.pick?.sizeFallback, attemptReason, result.pick?.selectedFilesSize?.pending === true)) {
      holdSizeBand = true
      sizeBandHold = 'attempt'
    }
    if (refusedForSize && !remeasured) {
      // Not excluded: only the oversized fallback may still take it (see v11 above).
      attempted.delete(hash)
      sizeRefused.set(hash, rawInspection)
      if (fileVerdict === 'accepted') sizeRefusedVerified.add(hash)
      // The oversized fallback orders and reports it by what it downloads, not by its listing.
      if (sizeVerdict?.status === 'over_band' && Number.isFinite(sizeVerdict.bytesPerEpisode)) sizeRefusedBytes.set(hash, sizeVerdict.bytesPerEpisode)
    }
    if (pendingAvailability && !refusedForSize && !unknownFallback) {
      unknownFallback = { result, inspection, finalAttemptIndex: attempts.length - 1 }
    }
    if (decision === 'accepted') return { version: VERIFIED_SELECTION_VERSION, ok: true, reason: 'verified_delivery', result, inspection, attempts, initialResult: firstResult, terminalResult: null, finalAttemptIndex: attempts.length - 1, continuationReason: null, sizeBandHold, privatelyAvailable }
    // Only an inspected manifest teaches us about naming similarity. Missing metadata and a measured dead swarm do not implicate a
    // different torrent's file identity, so those failures retain the ordinary ranking order.
    if (!deadSwarm && !privateOnly && inspection?.manifest && ['ambiguous', 'contradicted'].includes(inspection?.verification?.verdict)) {
      const itemFamily = deliveryAttemptFamily({ ...result.item, parsed: result.parsed })
      if (itemFamily) attemptedFamilies[itemFamily] = (attemptedFamilies[itemFamily] || 0) + 1
    }
    result = null
    inspection = null
  }
  if (inspected === MAX_DELIVERY_ATTEMPTS || refusedBeforeFetch === MAX_PREFLIGHT_REFUSALS) reason = 'delivery_attempt_limit'
  if (unknownFallback) return { version: VERIFIED_SELECTION_VERSION, ok: true,
    reason: 'verified_delivery_availability_unknown', ...unknownFallback, attempts,
    initialResult: firstResult ?? null, terminalResult, continuationReason: reason, sizeBandHold, privatelyAvailable }
  return { version: VERIFIED_SELECTION_VERSION, ok: false, reason, result: null, inspection: null, attempts, initialResult: firstResult ?? null, terminalResult, finalAttemptIndex: null, continuationReason: null, sizeBandHold, privatelyAvailable }
}

/**
 * Deletion safety for an NZB pick (the walk above never attempts NZBs: the Usenet downloader
 * owns their delivery). An Anime Tosho / TsukiHime NZB posts the files of a nyaa torrent, so
 * one whose source listing nyaa deleted is the same, possibly harmful, payload. Before the NZB
 * is handed to SABnzbd / NZBGet its source listing gets the same per-sweep `confirmExists`:
 *
 *   exists / no nyaa source → `ok`, deliver this NZB
 *   deleted (404 / 410)     → refuse it and every pool row naming that listing (its torrent,
 *                             its other NZBs), re-pick from the rest; a torrent re-pick comes
 *                             back `ok` for the caller's verified walk, an NZB is screened again
 *   unconfirmed             → `existence_unconfirmed`: nothing delivered, no re-pick, so the
 *                             oversized tier never opens in its place; the next poll retries
 *
 * Nothing downloads an NZB's files before delivery, so before its existence is asked the file list Anime Tosho catalogues for
 * the torrent it posts (`fetchListedFiles(item)`: `{ infoHash, name, files }` or null) must pass the torrent walk's own
 * delivery check, or, with no such list, its listing must verify the target's episode (`listingRefusal` in pick.js, the gate
 * the picker applies too): an unproven or contradicted NZB is refused (`unread_delivery_unverified`, or the contradiction)
 * and the pick moves on without it.
 *
 * A pick that is not an NZB passes through untouched (the verified walk gates it).
 *
 * Every re-pick here ranks a narrowed pool, so it follows the walk's language rule: unless the
 * full-pool pick (`initialResult`) itself came from the RAW / non-English pass, the oversized
 * tier stays shut in that pass (`fallbackLanguageOversize: false`). A deleted English release
 * leaving the pool must not turn an oversized RAW row into a pick. The caller hands the walk
 * `initialResult` as `fullPoolResult`, so a screen re-pick is never mistaken for the full pool.
 *
 * The listing an NZB's deletion check asks about is its own `sourceNyaaUrl`, else that of the pool's torrent with its hash
 * (`nzbSourceListed`; `sourceListings`, by default `nzbSourceListings(items)`).
 *
 * v2 (`ledger.usenetFileProof`, nzb-fallback-v2): an NZB is a manifest, and the screen reads it as the walk reads a torrent's. The
 * post's own file list (`fetchNzbManifest(item)`: nzbManifest.js `nzbManifest`, or null; AutoGrab fetches the NZB), else Anime
 * Tosho's file list of the torrent it posts, goes through the walk's inspection (`nzbDeliveryInspection`), which decides the proof
 * and the file selection; the delivery downloads that selection (`item.nzbSelection`), never the whole post. The selection is sized
 * as a torrent pack's (`nzbSelectionSizeVerdict`): above the ceiling the post is refused `over_size_band` but stays in the pool,
 * filed as measured above it, so it is offered again only by the picker's oversized tiers, after every post that fits. A post whose
 * content is only archive parts is proven by the archive set's own name alone, as a single episode's file name would prove it.
 *
 * @param {{ items: any[], target: any, settings: any, initialResult: any, ledger?: any,
 *   confirmExists: (item: any) => Promise<any>, fetchListedFiles?: ((item: any) => Promise<any>) | null, picker?: Function,
 *   sourceListings?: Map<string, string> | null, fetchNzbManifest?: ((item: any) => Promise<any>) | null }} opts
 * @returns {Promise<{ ok: boolean, reason: string | null, result: any, items: any[], attempts: any[], terminalResult: any }>}
 */
export async function screenNzbDelivery ({ items, target, settings, initialResult, ledger = {}, confirmExists, fetchListedFiles = null, picker = pickAcceptableRelease,
  sourceListings = null, fetchNzbManifest = null }) {
  if (typeof confirmExists !== 'function') throw new TypeError('confirmExists is required')
  let pool = Array.isArray(items) ? items : []
  const titles = pool.map((item) => item?.title)
  // The nyaa listing each NZB's deletion check asks about (`nzbSourceListed`): its own `sourceNyaaUrl`, else the listing of the
  // pool's torrent with its hash. `screenNzbFallback` hands over the full pool's, since the pool it screens holds NZBs only.
  const listings = sourceListings instanceof Map ? sourceListings : nzbSourceListings(pool)
  const sourced = (/** @type {any} */ item) => nzbSourceListed(item, listings)
  let result = initialResult
  const attempts = []
  const refused = (/** @type {string} */ reason) => ({ ok: false, reason, result: null, items: pool, attempts, terminalResult: null })
  const fullPoolFallbackLanguage = !!(initialResult?.ok && initialResult.item?.fallbackLanguage)
  // The one re-pick ledger the walk and the report's replay build (`repickLedger`), for a narrowed pool.
  const narrowedLedger = repickLedger(ledger, { narrowed: true, fullPoolFallbackLanguage, autoGrabSize: settings?.autoGrabSize })
  // v2 (`usenetFileProof`): the post's files decide, as a torrent's do in the walk (see `nzbDeliveryInspection`). A post refused for
  // the size of its selection stays in the pool, filed as measured above the ceiling, so only the oversized tiers can still take it.
  const fileProof = ledger?.usenetFileProof === true
  /** @type {Map<string, any>} the manifest read for each post (`sizeMeasureKey`), so a re-pick never fetches it again */
  const manifests = new Map()
  /** @type {Map<string, number | null>} posts refused for their selection's size: measured bytes per episode */
  const sizeRefused = new Map()
  /** @type {Set<string>} of those, the ones whose files verified */
  const sizeRefusedVerified = new Set()
  const repick = () => picker(pool, target, settings, !sizeRefused.size ? narrowedLedger
    : repickLedger(ledger, { narrowed: true, fullPoolFallbackLanguage, autoGrabSize: settings?.autoGrabSize, overBand: sizeRefused.keys(),
      overBandVerified: sizeRefusedVerified,
      overBandBytes: new Map([...sizeRefused].filter(([, bytes]) => Number.isFinite(bytes))) }))
  while (result?.ok && result.item?.kind === 'nzb') {
    if (attempts.length >= MAX_DELIVERY_ATTEMPTS) {
      return refused('delivery_attempt_limit')
    }
    // Nothing downloads an NZB's files before delivery: Anime Tosho's file list of the torrent it posts must prove the target, or
    // without one its listing (`listingRefusal`), each read with its group's rows of the listing the pick ranked, as the torrent walk
    // reads them (`listedCandidate`); a refused one alone leaves the pool and the pick moves on. Under v2 the NZB's own manifest
    // (`fetchNzbManifest`) is read first.
    const row = result.item
    const key = sizeMeasureKey(row)
    if (fileProof && fetchNzbManifest && !manifests.has(key)) {
      manifests.set(key, await Promise.resolve().then(() => fetchNzbManifest(row)).catch(() => null) || null)
    }
    const manifest = fileProof ? manifests.get(key) || null : null
    const listedFiles = !manifest && !row.listedFiles && await Promise.resolve().then(() => fetchListedFiles?.(row)).catch(() => null)
    result = { ...result, item: listedCandidate(listedFiles ? { ...row, listedFiles } : row, titles) }
    const matchedEpisode = result.pick?.winner?.matchedEpisode
    const files = fileProof ? nzbDeliveryInspection(result.item, target, { matchedEpisode, manifest }) : undefined
    let refusal = listingRefusal(result.item, target, { matchedEpisode, ...(fileProof ? { filesVerdict: files?.verdict ?? null } : {}) })
    // The selection a proven post downloads, measured as the walk measures a pack's (`selectedFilesSizeVerdict`).
    const sizeVerdict = files && !refusal ? nzbSelectionSizeVerdict(result.pick?.selectedFilesSize, files) : null
    const sized = sizeVerdict ? applySelectedFilesSize('accepted', 'nzb_delivery', sizeVerdict) : null
    if (sized?.sizeRefused) {
      // Never excluded for size: a post measured above the ceiling once is offered again only by the oversized tiers.
      if (sizeRefused.has(key)) refusal = 'repeated_candidate'
      else {
        attempts.push({ result, decision: 'rejected', reason: 'over_size_band', existence: null, files: nzbFilesRecord(files), selectedFilesSize: sizeVerdict })
        sizeRefused.set(key, sizeVerdict.status === 'over_band' ? sizeVerdict.bytesPerEpisode ?? null : null)
        if (files.verdict === 'accepted') sizeRefusedVerified.add(key)
        result = await repick()
        continue
      }
    }
    const existence = refusal ? null : await existenceOf(confirmExists, sourced(result.item))
    const gate = refusal ? { decision: 'rejected', reason: refusal } : nyaaExistenceAttemptOutcome(existence)
    if (!refusal && files?.verdict === 'accepted') result = { ...result, item: { ...result.item, nzbSelection: nzbSelectionOf(files) } }
    attempts.push({ result, decision: gate?.decision || 'accepted', reason: gate?.reason || 'nzb_delivery', existence,
      ...(files ? { files: nzbFilesRecord(files) } : {}), ...(sizeVerdict ? { selectedFilesSize: sizeVerdict } : {}) })
    if (!gate) return { ok: true, reason: null, result, items: pool, attempts, terminalResult: null }
    if (gate.reason === NYAA_EXISTENCE_UNCONFIRMED_REASON) {
      return refused(NYAA_EXISTENCE_UNCONFIRMED_REASON)
    }
    const deleted = !refusal && nyaaExistenceIdentity(sourced(row))?.viewUrl
    const before = pool.length
    pool = pool.filter(item => item !== row && (!deleted || nyaaExistenceIdentity(sourced(item))?.viewUrl !== deleted))
    // A screen ending on a listing refusal ends for that reason, not a deletion.
    if (pool.length === before) return refused(refusal || 'repeated_candidate')
    if (!pool.length) return refused(refusal || 'candidate_pool_exhausted')
    result = await repick()
  }
  if (!result?.ok || !result.item) {
    const last = attempts.at(-1)
    return { ok: false, reason: !attempts.length ? (result?.reason || 'no_acceptable_release') : last.existence ? 'candidate_pool_exhausted' : last.reason,
      result: null, items: pool, attempts, terminalResult: result ?? null }
  }
  return { ok: true, reason: null, result, items: pool, attempts, terminalResult: null }
}

/**
 * The delivery check of a Usenet post by its files (the NZB screen's v2), or null when no file list can be read:
 *   - the NZB's own manifest (`manifest`, nzbManifest.js) when the caller read it, else Anime Tosho's file list of the torrent the
 *     post mirrors (`listedFilesManifest`): the walk's inspection of those files (`nzbFilesInspection`) decides the verdict and the
 *     selection, exactly as for an inspected torrent;
 *   - a post whose content is only archive parts (`manifest.archive`) hides its file names: only the set's own name can prove it,
 *     read as a single episode's file name (`listingVerified` with `single`), and it downloads whole. An obfuscated or batch-named
 *     set stays unproven.
 * @param {any} item
 * @param {any} target
 * @param {{ matchedEpisode?: any, manifest?: any }} [opts]
 * @returns {null | { source: 'nzb' | 'listed' | 'archive', verdict: string, inspection: any, manifest: any }}
 */
export function nzbDeliveryInspection (item, target, { matchedEpisode = item?.matchedEpisode, manifest = null } = {}) {
  if (manifest?.archive) {
    const proven = !!manifest.archive.name && listingVerified({ ...item, title: manifest.archive.name, isBatch: false }, target, true)
    return { source: 'archive', verdict: proven ? 'accepted' : 'unproven', inspection: null, manifest }
  }
  const own = manifest?.files?.length ? manifest : null
  const files = own || listedFilesManifest(item)
  if (!files) return null
  const { verdict, inspection } = nzbFilesInspection(item, target, files, matchedEpisode)
  return { source: own ? 'nzb' : 'listed', verdict, inspection, manifest: own }
}

/**
 * The selected-files size verdict of a proven post (`nzbDeliveryInspection`) against the pick's `selectedFilesSize` policy, as the walk
 * measures a torrent pack's (`selectedFilesSizeVerdict`); an archive set is its whole size. null without a policy.
 * @param {any} policy
 * @param {any} files
 */
export function nzbSelectionSizeVerdict (policy, files) {
  if (!policy || typeof policy !== 'object' || !files) return null
  if (files.source !== 'archive') return selectedFilesSizeVerdict(policy, inspectionFileSelection(files.inspection))
  const bytes = Number(files.manifest?.archive?.bytes)
  const want = SIZE_BAND_NAMES.indexOf(policy.ceiling)
  if (want < 0 || !(bytes > 0)) return { status: 'unmeasured', pending: policy.pending === true }
  const band = sizeBand(bytes, policy.episodeMinutes, policy.units)
  const index = SIZE_BAND_NAMES.indexOf(/** @type {any} */ (band))
  return { status: index >= 0 && index <= want ? 'in_band' : 'over_band', pending: policy.pending === true, bytes, alwaysDownloadedBytes: 0,
    episodesDelivered: 1, bytesPerEpisode: bytes, band }
}

/**
 * What a delivery of a proven post downloads (`item.nzbSelection`): the leaf names of the selected files, which the downloader maps
 * onto the NZB it fetches (nzbManifest.js `nzbSelectionByNames`), or the whole archive set.
 * @param {any} files `nzbDeliveryInspection`
 */
function nzbSelectionOf (files) {
  if (files.source === 'archive') return { source: 'archive', files: [], archive: true }
  const paths = files.inspection.manifest.files
  return { source: files.source, archive: false,
    files: files.inspection.deliverySelectedFileIndexes.map((/** @type {number} */ index) => String(paths[index]?.path || '').split('/').at(-1)) }
}

/** The screen's record of a post's file check: where the files came from, the verdict and the selected paths. */
function nzbFilesRecord (files) {
  const paths = files.inspection?.manifest?.files || []
  return { source: files.source, verdict: files.verdict,
    selected: files.source === 'archive' ? [String(files.manifest?.archive?.name || '')]
      : (files.inspection?.deliverySelectedFileIndexes || []).map((/** @type {number} */ index) => String(paths[index]?.path || '')) }
}

/** Torrent-walk endings an NZB of the pool may still answer: the walk ran out of torrents it could deliver. */
const NZB_FALLBACK_ENDINGS = Object.freeze(['no_seeders', 'candidate_pool_exhausted', 'no_valid_candidates', 'delivery_attempt_limit',
  'no_acceptable_release', 'no_verified_release', 'repeated_candidate_hash', 'over_size_band'])
/** Walk outcomes that prove a torrent's files wrong or unsafe, or its listing deleted: an NZB posting it is no copy either. */
const NZB_FALLBACK_DISQUALIFYING = Object.freeze(['contradicted_delivery', 'unsafe_torrent', NYAA_DELETED_REASON, 'not_trusted'])

/**
 * After a torrent walk that delivered nothing, screen the pool's NZB rows as the first pick's screen would (`screenNzbDelivery`):
 * a dead or unproven swarm says nothing about the Usenet post of the same files, which Anime Tosho's file list must prove. Only a walk
 * that ran out of deliverable torrents falls back (never one waiting on nyaa or on an in-band torrent still pending), and an NZB
 * posting a torrent the walk proved wrong, unsafe or deleted stays out. Returns the screen's result, or null when nothing applies.
 *
 * @param {{ walk: any, items: any[], target: any, settings: any, ledger?: any, confirmExists: Function, fetchListedFiles?: Function | null,
 *   fullPoolResult?: any, picker?: Function, fetchNzbManifest?: Function | null }} opts
 */
export async function screenNzbFallback ({ walk, items, target, settings, ledger = {}, confirmExists, fetchListedFiles = null, fullPoolResult = null,
  picker = pickAcceptableRelease, fetchNzbManifest = null }) {
  if (!walk || walk.ok !== false || !NZB_FALLBACK_ENDINGS.includes(String(walk.reason))) return null
  // Held by an in-band torrent the walk tried and could not rule out: the next poll may still deliver it. Through v1 a walk the
  // size preference ended without any hold stayed out too; under `usenetFileProof` no torrent worked there, and a post is sized and
  // ranked by its own files, so only the attempt's hold keeps Usenet out.
  if (walk.reason === 'over_size_band' && (ledger?.usenetFileProof === true ? walk.sizeBandHold === 'attempt' : walk.sizeBandHold !== 'undeliverable')) return null
  const disqualified = new Set((walk.attempts || []).filter((attempt) => NZB_FALLBACK_DISQUALIFYING.includes(String(attempt?.reason)))
    .map((attempt) => String(attempt.result?.item?.infoHash || '').toLowerCase()).filter(Boolean))
  const pool = Array.isArray(items) ? items : []
  const nzbs = pool.filter((item) => item?.kind === 'nzb' &&
    !disqualified.has(String(item.infoHash || '').toLowerCase()))
  if (!nzbs.length) return null
  const fullPoolFallbackLanguage = !!(fullPoolResult?.ok && fullPoolResult.item?.fallbackLanguage)
  const initialResult = await picker(nzbs, target, settings,
    repickLedger(ledger, { narrowed: true, fullPoolFallbackLanguage, autoGrabSize: settings?.autoGrabSize }))
  if (!initialResult?.ok || initialResult.item?.kind !== 'nzb') return null
  // The screened pool holds NZBs only; their torrents' nyaa listings come from the whole pool.
  return screenNzbDelivery({ items: nzbs, target, settings, initialResult, ledger, confirmExists, fetchListedFiles, picker,
    sourceListings: nzbSourceListings(pool), fetchNzbManifest })
}

/**
 * The nyaa listing of every torrent in `items`, by v1 info hash: the listing an NZB of the same hash posts the files of. An Anime
 * Tosho NZB carries that listing itself (`sourceNyaaUrl`, `withNzbVariants`) only when Anime Tosho's own row named it; the same
 * hash merged from a nyaa row names it all the same.
 *
 * @param {any[]} items
 * @returns {Map<string, string>}
 */
export function nzbSourceListings (items) {
  /** @type {Map<string, string>} */
  const listings = new Map()
  for (const item of Array.isArray(items) ? items : []) {
    const hash = deliverableHash(item)
    const viewUrl = hash && nyaaExistenceIdentity(item)?.viewUrl
    if (viewUrl && !listings.has(hash)) listings.set(hash, viewUrl)
  }
  return listings
}

/**
 * Deletion safety for an NZB as strict as for its torrent: an NZB whose own row names no nyaa listing (`sourceNyaaUrl`) is checked
 * against the listing of the pool's torrent with its hash, which posts the same files (a torrent nyaa deleted can be malware, and so
 * is every Usenet post of it). Without either it has no nyaa identity, like a torrent from another tracker. Returns the row itself, or
 * a copy carrying that listing; the copy is only ever read by the deletion check.
 *
 * @param {any} item
 * @param {Map<string, string>} listings `nzbSourceListings` of the pool
 */
export function nzbSourceListed (item, listings) {
  if (item?.kind !== 'nzb' || item.sourceNyaaUrl) return item
  const viewUrl = listings?.get(candidateHash(item) || '')
  return viewUrl ? { ...item, sourceNyaaUrl: viewUrl } : item
}
