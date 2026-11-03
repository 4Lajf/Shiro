/**
 * Usenet in the strict MAL-top episode-1 benchmark (owner decision 2026-10-28: "Usenet deliveries count if there are no other
 * options").
 *
 * From profile `all_content_verified_selection_v17` a row whose torrent walk delivers nothing gets the app's own NZB fallback
 * (`screenNzbFallback` in verifiedSelection.js, the code AutoGrab runs after a walk that ran out of deliverable torrents). The search
 * and the walk keep Usenet off, exactly as v16 ran them: an NZB never competes with a torrent, so a torrent delivery is never
 * replaced by one. Only the fallback runs with a Usenet downloader configured (`strictUsenetFallbackSettings`). A row whose cascade
 * picked no torrent at all (every torrent dead, say) hands the fallback the cascade's own ending, as a walk that never got a
 * candidate: with Usenet on, the app's first pick would have ranked those NZBs against the same dead torrents.
 *
 * From v65 (owner rule I3, 2026-10-31: seeders nobody measured is no pass, route it to Usenet) the fallback also runs after a walk
 * that delivered a verified torrent whose swarm no tracker or peer could count (`verified_delivery_availability_unknown`); a post
 * proven by its files replaces that torrent (the app's `unknownSwarmUsenet`), and the row is scored on the post.
 *
 * From v66 the screen reads each post's own NZB, as AutoGrab does; every NZB it read is a receipt (`fetchUsenetNzbManifestReceipt`)
 * the replay rebuilds the post's manifest from, and a post its own NZB's files prove is certified on them (`files.source` 'nzb').
 *
 * v67 combines them: the screen reads each post's own NZB and also runs after an unmeasured-swarm delivery.
 *
 * From v84 (owner's ameNZB key, caps 2026-10-31) a walk that delivered nothing and whose screen delivered nothing asks ameNZB, as
 * the app with Usenet on does (`amenzbQueries`: the AniDB id, then each spelling alone), and screens its posts with the same screen,
 * each proven by its own NZB's files (`USENET_INDEXER_STAGE`, scripts/strict-usenet-indexer.mjs). Its searches and NZBs are receipts
 * in the record's `indexer` stage; the row's `certification` is that stage's when it certified a post, else the screen's.
 *
 * The fallback's decision is recorded on the row (`productionSelection.usenetFallback`, `usenetFallbackRecord`) and replayed by the
 * strict report from that record alone (`replayUsenetFallback`): the production screen runs again over the recorded candidate pool,
 * with Anime Tosho's file lists and nyaa's existence answers served from the receipts the probe took.
 *
 * What the app delivers and what the benchmark certifies differ the way a torrent's do (an unmeasured swarm is delivered and not
 * certified). An NZB delivery is certified (`usenetDeliveryCertification`) only when
 *   - Anime Tosho's file list of the torrent the NZB posts proves the episode (`listedFilesVerdict` accepted: the walk's own
 *     inspection of those files, torrent safety included). The screen also delivers on a listing the verifier calls `verified`;
 *     a listing is a title, never delivery proof, so such a delivery is `usenet_files_unproven`;
 *   - the nyaa listing it posts (its own `sourceNyaaUrl`, else its torrent's: `nzbSourceListed`) was confirmed to exist, by a receipt
 *     of that listing: deletion safety as for the torrent;
 *   - it is trusted as its torrent would be (listedTrust.js): marked trusted by its tracker, or listed by Anime Tosho (every NZB the
 *     fallback can certify is) with nyaa's `exists` for its listing and a safe file list.
 * An NZB of a torrent the walk proved wrong, unsafe, untrusted or deleted never reaches the screen (`NZB_FALLBACK_DISQUALIFYING`).
 */
import { createHash } from 'node:crypto'
import { screenNzbFallback, nzbFallbackApplies, nzbSourceListed, nzbSourceListings, NZB_FALLBACK_VERSION, NZB_FALLBACK_DEAD_HASH_VERSION, NZB_FALLBACK_FILES_VERSION,
  NZB_FALLBACK_DEAD_HASH_FILES_VERSION, NZB_FALLBACK_UNKNOWN_SWARM_VERSION, AVAILABILITY_UNKNOWN_REASON } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { listedFilesVerdict } from '../common/modules/seasonal/grab/candidateInspection.js'
import { animetoshoCatalogReferenceUrl, ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES } from '../common/modules/seasonal/grab/catalogReference.js'
import { nyaaExistenceIdentity, nyaaExistenceReceiptIssues, nyaaHashLookupApplies, NYAA_HASH_EXISTENCE_VERSION } from '../common/modules/seasonal/grab/nyaaExistence.js'
import { nyaaIdentity } from '../common/modules/seasonal/grab/nyaaCache.js'
import { mapAnimetoshoRow } from '../electron/src/main/seasonal/animetoshoParse.js'
import { parseNzb, nzbTitle, nzbManifest } from '../common/modules/seasonal/grab/nzbManifest.js'
import { amenzbQueries, tagForeignReleases } from '../common/modules/seasonal/grab/cascadeSearch.js'
import { mapNewznabItem } from '../electron/src/main/seasonal/newznabParse.js'
import { USENET_INDEXER_SEARCH_RECEIPT_VERSION, indexerQueryOf } from './strict-usenet-indexer.mjs'

export const STRICT_USENET_FALLBACK_VERSION = 'strict-usenet-fallback-v1'
/**
 * v2 (profiles v30, v43, v44 and v46, screen `nzb-fallback-v2`): the screen also asks Anime Tosho's exact-hash record of the dead torrents the pool holds no
 * NZB of. Those answers are receipts in the same ordered `listedFilesFetches` stream, and the NZB rows they added ride on the record
 * (`addedNzbRows`), so a reviewer sees which post was delivered and the replay rebuilds and compares them.
 */
export const STRICT_USENET_FALLBACK_DEAD_HASH_VERSION = 'strict-usenet-fallback-v2'
/** The receipt of one Anime Tosho exact-hash lookup the screen made for an NZB's file list. */
export const USENET_LISTED_FILES_RECEIPT_VERSION = 'usenet-listed-files-v1'
/**
 * v66 (spec audit item 10): the screen reads each post's own NZB, as AutoGrab does (`fetchNzbManifest`, the app's `nzbManifestPending`),
 * so an indexer's post or one whose torrent Anime Tosho never listed can be proven in the benchmark too. Each NZB the screen asked for is a
 * receipt (`USENET_NZB_MANIFEST_RECEIPT_VERSION`) in its own ordered stream, `nzbManifestFetches`: the NZB's sha256, its title and, per
 * posted file, its subject, segment count and segment bytes, which is all `nzbManifest` reads of it (`nzbManifestFromReceipt`). The
 * report rebuilds every manifest from those receipts with the production code. Screen `nzb-fallback-v2-files-nzb-v1`.
 */
export const NZB_FALLBACK_NZB_READ_VERSION = 'nzb-fallback-v2-files-nzb-v1'
/** v67: that screen also after a verified delivery nobody could count (`NZB_FALLBACK_UNKNOWN_SWARM_VERSION`, v65), one screen doing both. */
export const NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION = 'nzb-fallback-v2-files-nzb-unknown-swarm-v1'
export const USENET_NZB_MANIFEST_RECEIPT_VERSION = 'usenet-nzb-manifest-v1'
/** v84: v67's screen, then ameNZB's posts after a walk and a screen that delivered nothing (the record's `indexer` stage). */
export const NZB_FALLBACK_INDEXER_VERSION = 'nzb-fallback-v2-files-nzb-unknown-swarm-amenzb-v1'
/** The largest NZB the benchmark reads (a season pack's NZB is a few MB). */
export const USENET_NZB_MAX_BYTES = 32 * 1024 * 1024
/** Profiles whose rows carry the fallback (and the screen version each was recorded under). */
export const USENET_FALLBACK_PROFILES = Object.freeze({ all_content_verified_selection_v17: NZB_FALLBACK_VERSION,
  all_content_verified_selection_v18: NZB_FALLBACK_VERSION,
  all_content_verified_selection_v23: NZB_FALLBACK_VERSION,
  all_content_verified_selection_v24: NZB_FALLBACK_VERSION,
  all_content_verified_selection_v28: NZB_FALLBACK_VERSION,
  all_content_verified_selection_v34: NZB_FALLBACK_VERSION,
  all_content_verified_selection_v40: NZB_FALLBACK_VERSION,
  all_content_verified_selection_v30: NZB_FALLBACK_DEAD_HASH_VERSION,
  // v36 (branch-only): the screen reads each post's files as the walk reads a torrent's, sizes the selection and ranks a big post last.
  all_content_verified_selection_v36: NZB_FALLBACK_FILES_VERSION,
  all_content_verified_selection_v43: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v44: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v46: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v35: NZB_FALLBACK_VERSION,
  all_content_verified_selection_v47: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v41: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v52: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v37: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v59: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v49: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v60: NZB_FALLBACK_DEAD_HASH_VERSION,
  // v50: v44's dead-hash lookups with v36's files screen.
  all_content_verified_selection_v50: NZB_FALLBACK_DEAD_HASH_FILES_VERSION,
  // v62: v60 with v50's files screen.
  all_content_verified_selection_v62: NZB_FALLBACK_DEAD_HASH_FILES_VERSION,
  all_content_verified_selection_v42: NZB_FALLBACK_DEAD_HASH_VERSION,
  // v54: v62 with v42's kindNumberedFileClaim; files screen as v62.
  all_content_verified_selection_v54: NZB_FALLBACK_DEAD_HASH_FILES_VERSION,
  all_content_verified_selection_v48: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v61: NZB_FALLBACK_DEAD_HASH_FILES_VERSION,
  all_content_verified_selection_v63: NZB_FALLBACK_DEAD_HASH_FILES_VERSION,
  all_content_verified_selection_v38: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v53: NZB_FALLBACK_DEAD_HASH_VERSION,
  all_content_verified_selection_v64: NZB_FALLBACK_DEAD_HASH_FILES_VERSION,
  // v65: v64's screen, also after a verified delivery whose swarm nobody could count (owner rule I3).
  all_content_verified_selection_v65: NZB_FALLBACK_UNKNOWN_SWARM_VERSION,
  // v66: v64's screen reading each post's own NZB, from receipts (spec audit item 10).
  all_content_verified_selection_v66: NZB_FALLBACK_NZB_READ_VERSION,
  // v69: v67's screen; no source outage holds the pick.
  all_content_verified_selection_v69: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v67: v66 + v65, one screen doing both.
  all_content_verified_selection_v67: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v68: v67's screen; the walk is v20.
  all_content_verified_selection_v68: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v73: v69 + v68, v67's screen.
  all_content_verified_selection_v73: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  all_content_verified_selection_v74: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  all_content_verified_selection_v75: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v76: v75's screen; the picker records both id-lead passes' receipts.
  all_content_verified_selection_v76: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  all_content_verified_selection_v77: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v78: v77's screen; three dead scrape trackers retired.
  all_content_verified_selection_v78: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v80: v77's screen.
  all_content_verified_selection_v80: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v79: v77's screen; the walk delivers its best held proven release before it ends empty.
  all_content_verified_selection_v79: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v81: v77's screen; the torrent walk's re-picks take rows stating an episode past the target's count last.
  all_content_verified_selection_v81: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v85: v81's screen; a post set aside for its size keeps its own outcome and carries the mark.
  all_content_verified_selection_v85: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v86: v85's screen under v79's held return.
  all_content_verified_selection_v86: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v87: v86's screen; three dead scrape trackers retired.
  all_content_verified_selection_v87: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v82: v77's screen; the lone named file of a package Anime Tosho files under another work is proved past the row.
  all_content_verified_selection_v82: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v89: v86's screen with v82's change.
  all_content_verified_selection_v89: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v90: v86's screen.
  all_content_verified_selection_v90: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v84: v77's screen, then ameNZB.
  all_content_verified_selection_v84: NZB_FALLBACK_INDEXER_VERSION,
  // v91: v86's screen, then ameNZB.
  all_content_verified_selection_v91: NZB_FALLBACK_INDEXER_VERSION,
  // v93: the bundle: v91's screen, then ameNZB.
  all_content_verified_selection_v93: NZB_FALLBACK_INDEXER_VERSION,
  // v94: v93's screen; only the ranking order changed.
  all_content_verified_selection_v94: NZB_FALLBACK_INDEXER_VERSION,
  // v95: v94's screen; an own title that is only a kind word is no name.
  all_content_verified_selection_v95: NZB_FALLBACK_INDEXER_VERSION,
  // v96: v95's screen; only the ranking changed.
  all_content_verified_selection_v96: NZB_FALLBACK_INDEXER_VERSION,
  // v97: v96's screen; only the ranking changed.
  all_content_verified_selection_v97: NZB_FALLBACK_INDEXER_VERSION,
  // v98: v97's screen; only the ranking changed.
  all_content_verified_selection_v98: NZB_FALLBACK_INDEXER_VERSION,
  // v83: v77's screen with the picker and listing-verifier identity fixes.
  all_content_verified_selection_v83: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION,
  // v92: v86's screen with v83's identity fixes.
  all_content_verified_selection_v92: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION })
/** Screens that ask about the pool's dead torrents (v2), and screens that read each post's files (`usenetFileProof`). */
const deadHashScreen = (/** @type {any} */ version) => version === NZB_FALLBACK_DEAD_HASH_VERSION || version === NZB_FALLBACK_DEAD_HASH_FILES_VERSION ||
  version === NZB_FALLBACK_UNKNOWN_SWARM_VERSION || version === NZB_FALLBACK_NZB_READ_VERSION || version === NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION ||
  version === NZB_FALLBACK_INDEXER_VERSION
const filesScreen = (/** @type {any} */ version) => version === NZB_FALLBACK_FILES_VERSION || version === NZB_FALLBACK_DEAD_HASH_FILES_VERSION ||
  version === NZB_FALLBACK_UNKNOWN_SWARM_VERSION || version === NZB_FALLBACK_NZB_READ_VERSION || version === NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION ||
  version === NZB_FALLBACK_INDEXER_VERSION
/** Screens that also run after a verified delivery of an unmeasured swarm (`unknownSwarmUsenet`: v65, v67). */
const unknownSwarmScreen = (/** @type {any} */ version) => version === NZB_FALLBACK_UNKNOWN_SWARM_VERSION ||
  version === NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION || version === NZB_FALLBACK_INDEXER_VERSION
/** Profiles whose fallback also follows an unmeasured-swarm delivery (v65, v67), which a Usenet post its files prove replaces. */
export const usenetFallbackAfterUnknownSwarm = profileVersion => unknownSwarmScreen(USENET_FALLBACK_PROFILES[String(profileVersion)])
/** Whether a walk is one such delivery, which the profile's fallback screens. */
export const unknownSwarmDelivery = (walk, profileVersion) => usenetFallbackAfterUnknownSwarm(profileVersion) && walk?.ok === true &&
  walk.reason === AVAILABILITY_UNKNOWN_REASON
/** Screens that read each post's own NZB (v66, v67), from the ordered `nzbManifestFetches` receipts. */
const nzbReadScreen = (/** @type {any} */ version) => version === NZB_FALLBACK_NZB_READ_VERSION || version === NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION ||
  version === NZB_FALLBACK_INDEXER_VERSION
/** Screens followed by the ameNZB stage (v84). */
const indexerScreen = (/** @type {any} */ version) => version === NZB_FALLBACK_INDEXER_VERSION
/** Profiles whose fallback asks ameNZB after a screen that delivered nothing (v84). */
export const usenetFallbackAsksIndexer = profileVersion => indexerScreen(USENET_FALLBACK_PROFILES[String(profileVersion)])
/** Profiles whose fallback reads each post's own NZB (v66, v67). */
export const usenetFallbackReadsNzb = profileVersion => nzbReadScreen(USENET_FALLBACK_PROFILES[String(profileVersion)])
export const usenetFallbackProfile = profileVersion => Object.hasOwn(USENET_FALLBACK_PROFILES, String(profileVersion))
/** Profiles whose fallback asks about the pool's dead torrents (screen v2). */
export const usenetFallbackDeadHashLookups = profileVersion => deadHashScreen(USENET_FALLBACK_PROFILES[String(profileVersion)])

/** Certification verdicts of a recorded fallback. Only `certified` is a PASS (`PASS via Usenet`). */
export const USENET_CERTIFIED = 'certified'
export const USENET_DELIVERY_REASON = 'usenet_delivery'

/**
 * The settings the fallback screens with: the profile's own, with a Usenet downloader configured (the picker ranks NZBs only when
 * one is, `usenetDownloadReady`). The address and key name no real downloader: nothing is ever enqueued.
 * @param {any} settings
 */
export function strictUsenetFallbackSettings (settings) {
  return { ...settings, usenet: { ...settings.usenet, enabled: true, preferDelivery: 'auto', clientUrl: 'http://usenet-downloader.invalid',
    clientApiKey: 'strict-benchmark-no-downloader' } }
}

/**
 * The walk's ledger as AutoGrab's delivery ledger hands it to the screen: an NZB's file list is fetched before delivery. From
 * nzb-fallback-files-v1 the screen proves, selects and sizes a post by its files (`usenetFileProof`). Through v64 the benchmark never
 * fetches an NZB itself (no `nzbManifestPending`): Anime Tosho's file list of the torrent a post mirrors is its manifest, the same file
 * names the post states. From v66 it reads each post's own NZB as AutoGrab does (`nzbManifestPending`, receipts in `nzbManifestFetches`).
 * @param {any} ledger
 * @param {string} [screenVersion] the screen the row is recorded (or replayed) under
 */
export function strictUsenetFallbackLedger (ledger, screenVersion = NZB_FALLBACK_VERSION) {
  return { ...ledger, nzbFilesPending: true, ...(filesScreen(screenVersion) ? { usenetFileProof: true } : {}),
    ...(unknownSwarmScreen(screenVersion) ? { unknownSwarmUsenet: true } : {}),
    ...(nzbReadScreen(screenVersion) ? { nzbManifestPending: true } : {}) }
}

/**
 * What `screenNzbFallback` reads of the walk: its ending, its size-band hold when it ended over_size_band (the one ending the hold
 * decides), and each attempt's reason and hash (an NZB of a torrent proven wrong, unsafe, untrusted or deleted stays out). A walk
 * that delivered a verified torrent nobody could count (`verified_delivery_availability_unknown`, v65) is the one delivered walk it
 * reads: `ok`, and that torrent's hash (`delivered`), which the screen asks Anime Tosho about first.
 * @param {{ reason: any, sizeBandHold?: any, attempts?: Array<{ reason?: any, infoHash?: any }>, delivered?: any }} walk
 */
export function usenetFallbackWalk ({ reason, sizeBandHold = null, attempts = [], delivered = null }) {
  const unknownSwarm = reason === AVAILABILITY_UNKNOWN_REASON
  return {
    ok: unknownSwarm,
    reason: reason == null ? null : String(reason),
    sizeBandHold: reason === 'over_size_band' ? (sizeBandHold ?? null) : null,
    ...(unknownSwarm ? { result: { item: { infoHash: String(delivered || '').toLowerCase() || null } } } : {}),
    attempts: attempts.map(attempt => ({ reason: attempt?.reason ?? null,
      result: { item: { infoHash: String(attempt?.infoHash || '').toLowerCase() || null } } }))
  }
}

/** The recorded view of the walk (`usenetFallbackWalk` without its attempts, which the row's ledger already holds). */
const walkView = walk => ({ reason: walk.reason, sizeBandHold: walk.sizeBandHold,
  ...(walk.ok ? { delivered: walk.result?.item?.infoHash ?? null } : {}) })

/**
 * The two fields of an NZB row the candidate-pool projection does not keep and the screen reads: the nyaa listing it posts
 * (`sourceNyaaUrl`) and a file list its search answer already carried (`listedFiles`). One entry per NZB row carrying either, by
 * its index in the candidate pool (the cascade's items, in order).
 * @param {any[]} items
 */
export function usenetNzbRows (items) {
  const rows = []
  for (let index = 0; index < (items || []).length; index++) {
    const item = items[index]
    if (item?.kind !== 'nzb' || (!item.sourceNyaaUrl && !item.listedFiles)) continue
    rows.push({ index, sourceNyaaUrl: item.sourceNyaaUrl ? String(item.sourceNyaaUrl) : null,
      listedFiles: item.listedFiles ? JSON.parse(JSON.stringify(item.listedFiles)) : null })
  }
  return rows
}

/** Index of a screened NZB in the pool: the row of its kind, guid, hash and title (the screen hands on a copy). */
function nzbPoolIndex (items, item) {
  return (items || []).findIndex(row => row?.kind === 'nzb' && String(row.guid ?? '') === String(item?.guid ?? '') &&
    String(row.infoHash ?? '') === String(item?.infoHash ?? '') && String(row.title ?? '') === String(item?.title ?? ''))
}

const jsonCopy = value => value == null ? null : JSON.parse(JSON.stringify(value))

/**
 * The screen's recorded decision: every NZB it tried (pool index, the pick that named it, its decision and reason, the existence
 * receipt of its listing) and the Anime Tosho lookups it made, in order.
 * @param {any} screen `screenNzbFallback`'s result (null: nothing to screen)
 * @param {any[]} items the pool it screened (the cascade's items)
 * @param {any[]} listedFilesFetches
 */
export function usenetScreenRecord (screen, items, listedFilesFetches, nzbManifestFetches = null) {
  if (!screen) return null
  // v2: a row the screen added from a dead torrent's Anime Tosho record is indexed after the pool's own rows.
  const screened = [...(items || []), ...(screen.added || [])]
  return {
    ok: screen.ok === true,
    reason: screen.reason ?? null,
    attempts: (screen.attempts || []).map(attempt => ({
      index: nzbPoolIndex(screened, attempt.result?.item),
      winner: jsonCopy(attempt.result?.pick?.winner ?? null),
      decision: attempt.decision ?? null,
      reason: attempt.reason ?? null,
      nyaaExistence: jsonCopy(attempt.existence ?? null),
      // nzb-fallback-files-v1: the post's file check (source, verdict, selected paths) and its selection's size verdict.
      ...(attempt.files ? { files: jsonCopy(attempt.files) } : {}),
      ...(attempt.selectedFilesSize ? { selectedFilesSize: jsonCopy(attempt.selectedFilesSize) } : {}),
      // v85: a post set aside for its size, which keeps its own outcome (verifiedSelection.js `sizeSetAsideMark`).
      ...(attempt.sizeSetAside ? { sizeSetAside: true } : {})
    })),
    listedFilesFetches: jsonCopy(listedFilesFetches || []),
    // v66: each post's own NZB the screen read, in order.
    ...(Array.isArray(nzbManifestFetches) ? { nzbManifestFetches: jsonCopy(nzbManifestFetches) } : {})
  }
}

/**
 * Whether the screen's delivery is certified (see the module comment). `listings`: `nzbSourceListings` of the pool.
 * @param {any} screen
 * @param {any} target
 * @param {Map<string, string>} listings
 * @returns {{ verdict: 'certified' | 'refused' | 'not_delivered' | 'not_applicable', reason: string | null }}
 */
export function usenetDeliveryCertification (screen, target, listings) {
  if (!screen) return { verdict: 'not_applicable', reason: null }
  if (!screen.ok) return { verdict: 'not_delivered', reason: screen.reason ?? null }
  const last = (screen.attempts || []).at(-1)
  const item = screen.result?.item
  if (!last || item?.kind !== 'nzb' || last.result?.item !== item || last.decision !== 'accepted') {
    return { verdict: 'refused', reason: 'usenet_delivery_unbound' }
  }
  // The post's own NZB proved its files (v66, `files.source` 'nzb': the walk's inspection of the manifest rebuilt from its receipt),
  // or Anime Tosho's file list of the torrent it posts does.
  const ownFiles = last.files?.source === 'nzb' && last.files?.verdict === 'accepted'
  if (!ownFiles && listedFilesVerdict(item, target, screen.result?.pick?.winner?.matchedEpisode) !== 'accepted') {
    return { verdict: 'refused', reason: 'usenet_files_unproven' }
  }
  const identity = nyaaExistenceIdentity(nzbSourceListed(item, listings))
  const existence = last.existence
  if (identity && (existence?.verdict !== 'exists' || existence?.url !== identity.viewUrl)) {
    return { verdict: 'refused', reason: 'usenet_existence_unproven' }
  }
  // Trust as for the torrent: its tracker's mark, or Anime Tosho's listing with nyaa's word and the safe files proven above.
  if (!item.trusted && !(identity && existence?.verdict === 'exists')) return { verdict: 'refused', reason: 'usenet_not_trusted' }
  return { verdict: USENET_CERTIFIED, reason: USENET_DELIVERY_REASON }
}

const sha256Hex = bytes => createHash('sha256').update(bytes).digest('hex')

/**
 * Anime Tosho's exact-hash record of the torrent an NZB posts (the request AutoGrab's `toshoByHash` makes), as a receipt. A failed
 * lookup is a receipt too: the screen then reads the NZB's listing alone.
 * @param {any} item
 * @param {(url: string, init: any) => Promise<any>} fetchImpl
 */
export async function fetchUsenetListedFilesReceipt (item, fetchImpl) {
  const url = animetoshoCatalogReferenceUrl(item)
  const base = { version: USENET_LISTED_FILES_RECEIPT_VERSION, url }
  if (!url) return { ...base, status: 'unavailable', reason: 'no_info_hash' }
  try {
    const response = await fetchImpl(url, { method: 'GET', redirect: 'error' })
    if (response.status !== 200 || response.url !== url) {
      try { await response.body?.cancel?.() } catch {}
      return { ...base, status: 'unavailable', reason: `http_${response.status}` }
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES) return { ...base, status: 'unavailable', reason: 'too_large' }
    return { ...base, status: 'fetched', json: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), sha256: sha256Hex(bytes) }
  } catch {
    return { ...base, status: 'unavailable', reason: 'fetch_failed' }
  }
}

/** Issues of one listed-files receipt for the NZB it was taken for. */
export function usenetListedFilesReceiptIssues (receipt, item) {
  const url = animetoshoCatalogReferenceUrl(item)
  if (!receipt || typeof receipt !== 'object' || receipt.version !== USENET_LISTED_FILES_RECEIPT_VERSION || receipt.url !== url) {
    return ['usenet_listed_files_receipt_unbound']
  }
  if (receipt.status === 'fetched') {
    const keys = Object.keys(receipt).sort().join(',')
    if (keys !== 'json,sha256,status,url,version' || typeof receipt.json !== 'string' ||
        receipt.sha256 !== sha256Hex(Buffer.from(receipt.json, 'utf8'))) return ['usenet_listed_files_receipt_invalid']
    return []
  }
  const keys = Object.keys(receipt).sort().join(',')
  return receipt.status === 'unavailable' && keys === 'reason,status,url,version' && typeof receipt.reason === 'string'
    ? [] : ['usenet_listed_files_receipt_invalid']
}

/**
 * The file list a receipt proves for the NZB, as AutoGrab reads `toshoByHash`'s answer: the mapped row's `listedFiles`, bound to the
 * NZB's hash; null when the record is missing, unparsable or names another torrent.
 */
export function usenetListedFilesFromReceipt (receipt, item) {
  if (receipt?.status !== 'fetched') return null
  let row
  try { row = JSON.parse(receipt.json) } catch { return null }
  const mapped = row && row.id ? mapAnimetoshoRow(row) : null
  const listed = mapped?.listedFiles
  return listed && listed.infoHash === String(item?.infoHash || '').toLowerCase() ? listed : null
}

/** The URL an NZB row's own NZB is fetched from (the app's `seasonal:nzbManifest`), or null. */
export const usenetNzbUrl = item => {
  const url = String(item?.nzbUrl || (item?.kind === 'nzb' ? item?.link : '') || '')
  return /^https?:\/\//i.test(url) ? url : null
}

/**
 * The post's own NZB as a receipt (v66): what `nzbManifest` reads of it, per posted file its subject, segment count and segment
 * bytes, with the NZB's title and sha256. A failed fetch is a receipt too: the screen then reads Anime Tosho's file list, as AutoGrab
 * does when its NZB fetch fails.
 * @param {any} item
 * @param {(url: string, init: any) => Promise<any>} fetchImpl
 */
export async function fetchUsenetNzbManifestReceipt (item, fetchImpl) {
  const url = usenetNzbUrl(item)
  const base = { version: USENET_NZB_MANIFEST_RECEIPT_VERSION, url }
  if (!url) return { ...base, status: 'unavailable', reason: 'no_nzb_url' }
  try {
    const response = await fetchImpl(url, { method: 'GET', redirect: 'error' })
    if (response.status !== 200 || response.url !== url) {
      try { await response.body?.cancel?.() } catch {}
      return { ...base, status: 'unavailable', reason: `http_${response.status}` }
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > USENET_NZB_MAX_BYTES) return { ...base, status: 'unavailable', reason: 'too_large' }
    const xml = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(bytes)
    const files = parseNzb(xml)
    if (!files.length) return { ...base, status: 'unavailable', reason: 'no_files' }
    return { ...base, status: 'fetched', sha256: sha256Hex(bytes), title: nzbTitle(xml),
      files: files.map(file => ({ subject: file.subject, segments: file.segments.length, bytes: file.segments.reduce((n, s) => n + (Number(s.bytes) || 0), 0) })) }
  } catch {
    return { ...base, status: 'unavailable', reason: 'fetch_failed' }
  }
}

/** Issues of one NZB receipt for the post it was taken for. */
export function usenetNzbManifestReceiptIssues (receipt, item) {
  if (!isRecord(receipt) || receipt.version !== USENET_NZB_MANIFEST_RECEIPT_VERSION || receipt.url !== usenetNzbUrl(item)) {
    return ['usenet_nzb_manifest_receipt_unbound']
  }
  const keys = Object.keys(receipt).sort().join(',')
  if (receipt.status === 'fetched') {
    return keys === 'files,sha256,status,title,url,version' && /^[a-f\d]{64}$/.test(String(receipt.sha256)) && typeof receipt.title === 'string' &&
      Array.isArray(receipt.files) && receipt.files.length > 0 &&
      receipt.files.every(file => isRecord(file) && Object.keys(file).sort().join(',') === 'bytes,segments,subject' && typeof file.subject === 'string' &&
        Number.isSafeInteger(file.segments) && file.segments > 0 && Number.isSafeInteger(file.bytes) && file.bytes >= 0)
      ? [] : ['usenet_nzb_manifest_receipt_invalid']
  }
  return receipt.status === 'unavailable' && keys === 'reason,status,url,version' && typeof receipt.reason === 'string'
    ? [] : ['usenet_nzb_manifest_receipt_invalid']
}

/**
 * The manifest a receipt proves for the post (`nzbManifestFromXml` of the NZB it was read from): the files rebuilt with their segment
 * counts and bytes (all `nzbManifest` reads of a segment list), titled by the NZB, else by the row. null for a failed fetch.
 */
export function nzbManifestFromReceipt (receipt, item) {
  if (receipt?.status !== 'fetched') return null
  const files = receipt.files.map(file => ({ subject: file.subject, groups: [],
    segments: Array.from({ length: file.segments }, (_, index) => ({ number: index + 1, bytes: index === 0 ? file.bytes : 0, messageId: `r${index}` })) }))
  return nzbManifest(files, { title: receipt.title || String(item?.title || '') })
}

/**
 * Probe side: run the app's fallback after a walk that delivered nothing and return its record for the row.
 *
 * @param {{ walk: any, items: any[], target: any, settings: any, ledger: any, confirmExists: Function, fetchImpl: Function,
 *   fullPoolResult: any, screenVersion?: string }} opts `walk`: the walk's own result, or `usenetFallbackWalk` of the cascade's ending
 *   when no walk ran; `screenVersion`: the profile's (`USENET_FALLBACK_PROFILES`)
 */
export async function runUsenetFallback ({ walk: ran, items, target, settings, ledger, confirmExists, fetchImpl, fullPoolResult,
  deadHashes = null, screenVersion = Array.isArray(deadHashes) ? NZB_FALLBACK_DEAD_HASH_VERSION : NZB_FALLBACK_VERSION, indexer = null }) {
  // A delivered torrent is never followed, let alone replaced, by an NZB; from v65 one whose swarm nobody could count is, by a post
  // its own files prove.
  const unknownSwarm = ran?.ok === true && unknownSwarmScreen(screenVersion) && ran.reason === AVAILABILITY_UNKNOWN_REASON
  if (ran?.ok !== false && !unknownSwarm) throw new Error('usenet_fallback_after_delivery')
  // The screen reads the walk only through this view, which the report rebuilds from the row's ledger.
  const walk = usenetFallbackWalk({ reason: ran.reason, sizeBandHold: ran.sizeBandHold, delivered: unknownSwarm ? ran.result?.item?.infoHash : null,
    attempts: (ran.attempts || []).map((/** @type {any} */ attempt) => ({ reason: attempt?.reason, infoHash: attempt?.result?.item?.infoHash ?? attempt?.infoHash })) })
  const listedFilesFetches = []
  const fetchListedFiles = async item => {
    const receipt = await fetchUsenetListedFilesReceipt(item, fetchImpl)
    listedFilesFetches.push(receipt)
    return usenetListedFilesFromReceipt(receipt, item)
  }
  // v2 (`deadHashes`: the pick's skips): each dead torrent's Anime Tosho record is a receipt in the same stream.
  const lookupHash = Array.isArray(deadHashes) ? async (/** @type {string} */ hash) => {
    const receipt = await fetchUsenetListedFilesReceipt({ infoHash: hash }, fetchImpl)
    listedFilesFetches.push(receipt)
    return usenetHashRecordFromReceipt(receipt, hash)
  } : null
  // v66: each post's own NZB, as AutoGrab reads it, a receipt in its own stream.
  const nzbManifestFetches = nzbReadScreen(screenVersion) ? [] : null
  const fetchNzbManifest = nzbManifestFetches ? async (/** @type {any} */ item) => {
    const receipt = await fetchUsenetNzbManifestReceipt(item, fetchImpl)
    nzbManifestFetches.push(receipt)
    return nzbManifestFromReceipt(receipt, item)
  } : null
  const screen = await screenNzbFallback({ walk, items, target, settings: strictUsenetFallbackSettings(settings),
    ledger: strictUsenetFallbackLedger(ledger, screenVersion), confirmExists, fetchListedFiles, fullPoolResult, deadHashes: deadHashes || [],
    lookupHash, fetchNzbManifest })
  const record = usenetFallbackRecord({ walk, items, target, screen, listedFilesFetches, deadHashLookups: !!lookupHash, screenVersion, nzbManifestFetches })
  if (!indexerScreen(screenVersion)) return record
  // v84: ameNZB, when the walk and the screen delivered nothing. Without a client (a dry harness) every search is unavailable.
  const search = indexer ? (/** @type {any} */ query) => indexer.search(query)
    : async (/** @type {any} */ query) => ({ version: USENET_INDEXER_SEARCH_RECEIPT_VERSION, indexer: 'amenzb', query: indexerQueryOf(query), url: '',
      status: 'unavailable', reason: 'no_client' })
  const nzbFetch = indexer ? (/** @type {string} */ url) => indexer.fetchNzb(url)
    : async (/** @type {string} */ url) => ({ status: 404, url, body: null, arrayBuffer: async () => new ArrayBuffer(0) })
  const stage = await runIndexerStage({ walk, screen, target, settings, ledger, screenVersion, confirmExists, fullPoolResult, search,
    fetchNzbReceipt: (/** @type {any} */ item) => fetchUsenetNzbManifestReceipt(item, nzbFetch) })
  return withIndexerStage(record, stage, target)
}

/**
 * The v84 ameNZB stage, after a walk that delivered nothing (`walk.ok === false`, a fallback ending) and a screen that delivered
 * nothing: each of `amenzbQueries(target)` in order until one answers rows (a failed or refused search ends it with none, as a failed
 * host is no rows in the app), then the same screen over those posts alone, each proven by its own NZB (`fetchNzbReceipt`). null
 * when the stage does not apply. The probe and the replay both run it; they differ only in where the receipts come from.
 * @param {{ walk: any, screen: any, target: any, settings: any, ledger: any, screenVersion: string, confirmExists: Function,
 *   fullPoolResult: any, search: (query: any) => Promise<any>, fetchNzbReceipt: (item: any) => Promise<any> }} opts
 */
async function runIndexerStage ({ walk, screen, target, settings, ledger, screenVersion, confirmExists, fullPoolResult, search, fetchNzbReceipt }) {
  const strictLedger = strictUsenetFallbackLedger(ledger, screenVersion)
  if (walk?.ok !== false || !nzbFallbackApplies(walk, strictLedger) || screen?.ok === true) return null
  const searches = []
  let rows = []
  for (const query of amenzbQueries(target)) {
    const receipt = await search(query)
    searches.push(receipt)
    if (receipt?.status !== 'fetched') break
    rows = indexerRowsOf(receipt)
    if (rows.length) break
  }
  const nzbManifestFetches = []
  const fetchNzbManifest = async (/** @type {any} */ item) => {
    const receipt = await fetchNzbReceipt(item)
    nzbManifestFetches.push(receipt)
    return nzbManifestFromReceipt(receipt, item)
  }
  const indexerScreenResult = rows.length
    ? await screenNzbFallback({ walk, items: rows, target, settings: strictUsenetFallbackSettings(settings), ledger: strictLedger, confirmExists,
      fetchListedFiles: null, fullPoolResult, deadHashes: [], lookupHash: null, fetchNzbManifest })
    : null
  return { searches, rows, screen: indexerScreenResult, nzbManifestFetches }
}

/**
 * The NZB rows of a fetched search receipt, as the app maps an ameNZB answer (`mapNewznabItem`) and tags it before its pick
 * (`tagForeignReleases`): a post its title states in another language is `fallbackLanguage`, so the picker takes it only after the
 * English pass, as the walk does.
 */
export function indexerRowsOf (receipt) {
  if (receipt?.status !== 'fetched' || !Array.isArray(receipt.items)) return []
  return tagForeignReleases(receipt.items.map((/** @type {any} */ row) => mapNewznabItem({ title: row.title, guid: row.guid, link: row.link,
    nzbUrl: row.link, size: row.size, pubDate: row.pubDate }, 'amenzb')))
}

/** The record with its v84 stage (`indexer`; null when it did not apply) and the row's certification. */
function withIndexerStage (record, stage, target) {
  const indexer = stage
    ? { searches: jsonCopy(stage.searches), screen: usenetScreenRecord(stage.screen, stage.rows, [], stage.nzbManifestFetches),
        certification: usenetDeliveryCertification(stage.screen, target, new Map()) }
    : null
  const certification = indexer?.certification?.verdict === USENET_CERTIFIED ? indexer.certification : record.certification
  return { ...record, indexer, certification }
}

/** Issues of one search receipt for the query the stage asked. */
export function usenetIndexerSearchReceiptIssues (receipt, query) {
  if (!isRecord(receipt) || receipt.version !== USENET_INDEXER_SEARCH_RECEIPT_VERSION || receipt.indexer !== 'amenzb' ||
      !sameJson(receipt.query, indexerQueryOf(query)) || typeof receipt.url !== 'string' || /apikey=/i.test(receipt.url)) {
    return ['usenet_indexer_search_receipt_unbound']
  }
  const keys = Object.keys(receipt).sort().join(',')
  if (receipt.status === 'fetched') {
    return keys === 'indexer,items,query,sha256,status,url,version' && /^[a-f\d]{64}$/.test(String(receipt.sha256)) && Array.isArray(receipt.items) &&
      receipt.items.every((/** @type {any} */ row) => isRecord(row) && Object.keys(row).sort().join(',') === 'guid,link,pubDate,size,title' &&
        typeof row.title === 'string' && typeof row.link === 'string' && !/apikey=/i.test(row.link + row.guid) && Number.isFinite(row.size))
      ? [] : ['usenet_indexer_search_receipt_invalid']
  }
  return receipt.status === 'unavailable' && keys === 'indexer,query,reason,status,url,version' && typeof receipt.reason === 'string'
    ? [] : ['usenet_indexer_search_receipt_invalid']
}

/** The mapped Anime Tosho row a receipt proves for one dead torrent's hash (its NZB, file list and listing), or null. */
export function usenetHashRecordFromReceipt (receipt, hash) {
  if (receipt?.status !== 'fetched') return null
  let row
  try { row = JSON.parse(receipt.json) } catch { return null }
  const mapped = row && row.id ? mapAnimetoshoRow(row) : null
  return mapped && mapped.infoHash === String(hash || '').toLowerCase() ? mapped : null
}

/** What the record keeps of a row the v2 screen added: enough to name the delivered post and to compare a replay. */
const addedNzbRowRecord = row => ({ infoHash: row.infoHash, title: row.title, link: row.link, sourceNyaaUrl: row.sourceNyaaUrl ?? null })

/** The row's record of one fallback run. */
export function usenetFallbackRecord ({ walk, items, target, screen, listedFilesFetches, deadHashLookups = false,
  screenVersion = deadHashLookups ? NZB_FALLBACK_DEAD_HASH_VERSION : NZB_FALLBACK_VERSION, nzbManifestFetches = null }) {
  return {
    version: deadHashLookups ? STRICT_USENET_FALLBACK_DEAD_HASH_VERSION : STRICT_USENET_FALLBACK_VERSION,
    screenVersion,
    walk: walkView(walk),
    nzbRows: usenetNzbRows(items),
    ...(deadHashLookups ? { addedNzbRows: (screen?.added || []).map(addedNzbRowRecord) } : {}),
    screen: usenetScreenRecord(screen, items, listedFilesFetches, nzbReadScreen(screenVersion) ? (nzbManifestFetches || []) : null),
    certification: usenetDeliveryCertification(screen, target, nzbSourceListings(items))
  }
}

/** The record's outcome for the probe's status and the report's tally. */
export const usenetFallbackCertified = record => record?.certification?.verdict === USENET_CERTIFIED
// v84: so is an ameNZB stage the day's count refused (a search, or an NZB answered 429 by the client) that certified nothing: the
// row is retried after 00:00 UTC rather than scored on a request the budget never let out.
export const usenetFallbackUnconfirmed = record => record?.screen?.reason === 'existence_unconfirmed' || indexerBudgetSpent(record?.indexer)
const indexerBudgetSpent = (/** @type {any} */ stage) => isRecord(stage) && stage.certification?.verdict !== USENET_CERTIFIED &&
  ((stage.searches || []).some((/** @type {any} */ search) => search?.reason === 'daily_budget') ||
    (stage.screen?.nzbManifestFetches || []).some((/** @type {any} */ receipt) => receipt?.reason === 'http_429'))

const RECORD_KEYS = 'certification,nzbRows,screen,screenVersion,version,walk'
const DEAD_HASH_RECORD_KEYS = 'addedNzbRows,certification,nzbRows,screen,screenVersion,version,walk'
const INDEXER_RECORD_KEYS = 'addedNzbRows,certification,indexer,nzbRows,screen,screenVersion,version,walk'
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value)
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Report side: replay a recorded fallback from the record alone and certify it. The caller isolates the run (no network, the row's
 * relations and curated-size snapshots, no group affinity) and hands over the candidate pool as picker items.
 *
 * @param {{ record: any, profileVersion: string, items: any[], walk: any, target: any, settings: any, ledger: any,
 *   walkExistence: any[], fullPoolResult: any, binding: { strictTransportVersion: string, cascadeRunId: string, notBefore: string } }} opts
 * @returns {Promise<{ issues: string[], certification: any }>}
 */
export async function replayUsenetFallback ({ record, profileVersion, items, walk, target, settings, ledger, walkExistence = [],
  fullPoolResult = null, binding, deadHashes = [] }) {
  const fail = (/** @type {string} */ issue) => ({ issues: [issue], certification: null })
  // The profile names the screen; a v2 screen's record is the v2 shape and nothing else.
  const deadHashLookups = deadHashScreen(USENET_FALLBACK_PROFILES[profileVersion])
  const asksIndexer = indexerScreen(USENET_FALLBACK_PROFILES[profileVersion])
  if (!isRecord(record) || Object.keys(record).sort().join(',') !== (asksIndexer ? INDEXER_RECORD_KEYS : deadHashLookups ? DEAD_HASH_RECORD_KEYS : RECORD_KEYS) ||
      record.version !== (deadHashLookups ? STRICT_USENET_FALLBACK_DEAD_HASH_VERSION : STRICT_USENET_FALLBACK_VERSION) ||
      record.screenVersion !== USENET_FALLBACK_PROFILES[profileVersion] || (deadHashLookups && !Array.isArray(record.addedNzbRows))) {
    return fail('usenet_fallback_record_invalid')
  }
  if (!sameJson(record.walk, walkView(walk))) return fail('usenet_fallback_walk_mismatch')
  // The pool's NZB rows with the two fields the projection omits, each bound to an NZB row; a listing must be a canonical nyaa view
  // and agree with the one its torrent names (a recorded absence is filled from the torrent by the screen itself).
  if (!Array.isArray(record.nzbRows)) return fail('usenet_fallback_record_invalid')
  const pool = items.map(item => ({ ...item }))
  const listings = nzbSourceListings(pool)
  let prior = -1
  for (const row of record.nzbRows) {
    const item = pool[row?.index]
    if (!isRecord(row) || Object.keys(row).sort().join(',') !== 'index,listedFiles,sourceNyaaUrl' || !Number.isInteger(row.index) ||
        row.index <= prior || item?.kind !== 'nzb' || (row.sourceNyaaUrl == null && row.listedFiles == null)) return fail('usenet_nzb_rows_invalid')
    prior = row.index
    if (row.sourceNyaaUrl != null) {
      const canonical = nyaaIdentity({ nyaaUrl: row.sourceNyaaUrl })?.viewUrl
      const torrent = listings.get(String(item.infoHash || '').toLowerCase())
      if (canonical !== row.sourceNyaaUrl) return fail('usenet_source_listing_invalid')
      if (torrent && torrent !== canonical) return fail('usenet_source_listing_conflict')
      item.sourceNyaaUrl = row.sourceNyaaUrl
    }
    if (row.listedFiles != null) {
      const listed = row.listedFiles
      if (!isRecord(listed) || listed.infoHash !== String(item.infoHash || '').toLowerCase() || !Array.isArray(listed.files) ||
          !listed.files.every(file => isRecord(file) && typeof file.path === 'string' && Number.isSafeInteger(file.length) && file.length >= 0)) {
        return fail('usenet_listed_files_invalid')
      }
      item.listedFiles = listed
    }
  }
  const screenRecord = record.screen
  const readsNzb = nzbReadScreen(record.screenVersion)
  if (screenRecord != null && (!isRecord(screenRecord) || !Array.isArray(screenRecord.attempts) || !Array.isArray(screenRecord.listedFilesFetches) ||
      // v66 records each NZB the screen read; no other screen carries that stream.
      readsNzb !== Object.hasOwn(screenRecord, 'nzbManifestFetches') || (readsNzb && !Array.isArray(screenRecord.nzbManifestFetches)))) {
    return fail('usenet_fallback_record_invalid')
  }
  const issues = []
  // Anime Tosho's answers, served in the order the screen asked.
  const fetches = screenRecord?.listedFilesFetches || []
  let served = 0
  const fetchListedFiles = async (/** @type {any} */ item) => {
    const receipt = fetches[served++]
    if (!receipt) { issues.push('usenet_listed_files_receipt_missing'); throw new Error('usenet_listed_files_receipt_missing') }
    const receiptIssues = usenetListedFilesReceiptIssues(receipt, item)
    if (receiptIssues.length) { issues.push(...receiptIssues); return null }
    return usenetListedFilesFromReceipt(receipt, item)
  }
  // v2: a dead torrent's Anime Tosho record, from the same stream in the same order.
  const lookupHash = deadHashLookups ? async (/** @type {string} */ hash) => {
    const receipt = fetches[served++]
    if (!receipt) { issues.push('usenet_listed_files_receipt_missing'); throw new Error('usenet_listed_files_receipt_missing') }
    const receiptIssues = usenetListedFilesReceiptIssues(receipt, { infoHash: hash })
    if (receiptIssues.length) { issues.push(...receiptIssues); return null }
    return usenetHashRecordFromReceipt(receipt, hash)
  } : null
  // v66: each post's own NZB, served in the order the screen asked, rebuilt into its manifest by the production code.
  const nzbFetches = readsNzb ? screenRecord?.nzbManifestFetches || [] : []
  let nzbServed = 0
  const fetchNzbManifest = readsNzb ? async (/** @type {any} */ item) => {
    const receipt = nzbFetches[nzbServed++]
    if (!receipt) { issues.push('usenet_nzb_manifest_receipt_missing'); throw new Error('usenet_nzb_manifest_receipt_missing') }
    const receiptIssues = usenetNzbManifestReceiptIssues(receipt, item)
    if (receiptIssues.length) { issues.push(...receiptIssues); return null }
    return nzbManifestFromReceipt(receipt, item)
  } : null
  // nyaa's answers: the walk's receipts (one checker served both, so a listing the walk asked about is not asked again) and the
  // screen's own, each bound to this run and to the listing it names.
  /** @type {Map<string, any>} */
  const receipts = new Map()
  // Hash-route receipts (a torrent, or an NZB naming no source listing, checked through Anime Tosho's record of its hash), by hash:
  // each is replayed against the row it gates when the screen asks, since whether Anime Tosho listed that row changes its reading.
  /** @type {Map<string, any[]>} */
  const hashReceipts = new Map()
  for (const receipt of [...walkExistence, ...(screenRecord?.attempts || []).map(attempt => attempt?.nyaaExistence)]) {
    if (receipt == null) continue
    if (isRecord(receipt) && receipt.version === NYAA_HASH_EXISTENCE_VERSION) {
      if (typeof receipt.infoHash !== 'string') return fail('usenet_existence_receipt_invalid')
      const held = hashReceipts.get(receipt.infoHash) || []
      if (!held.some(prior => sameJson(prior, receipt))) hashReceipts.set(receipt.infoHash, [...held, receipt])
      continue
    }
    if (!isRecord(receipt) || typeof receipt.url !== 'string') return fail('usenet_existence_receipt_invalid')
    if (receipts.has(receipt.url) && !sameJson(receipts.get(receipt.url), receipt)) return fail('usenet_existence_receipt_conflict')
    const receiptIssues = nyaaExistenceReceiptIssues(receipt, { nyaaUrl: receipt.url }, binding)
    if (receiptIssues.length) return fail(`usenet_${receiptIssues[0]}`)
    receipts.set(receipt.url, receipt)
  }
  const confirmExists = async (/** @type {any} */ item) => {
    const identity = nyaaExistenceIdentity(item)
    if (!identity) {
      if (!nyaaHashLookupApplies(item)) return null
      const held = hashReceipts.get(String(item.infoHash || '').toLowerCase()) || []
      const receipt = held.find(candidate => !nyaaExistenceReceiptIssues(candidate, item, binding).length)
      if (!receipt) {
        const issue = held.length ? `usenet_${nyaaExistenceReceiptIssues(held[0], item, binding)[0]}` : 'usenet_existence_receipt_missing'
        issues.push(issue)
        throw new Error(issue)
      }
      return receipt
    }
    const receipt = receipts.get(identity.viewUrl)
    if (!receipt) { issues.push('usenet_existence_receipt_missing'); throw new Error('usenet_existence_receipt_missing') }
    return receipt
  }
  let screen
  try {
    screen = await screenNzbFallback({ walk, items: pool, target, settings: strictUsenetFallbackSettings(settings),
      ledger: strictUsenetFallbackLedger(ledger, record.screenVersion), confirmExists, fetchListedFiles, fullPoolResult,
      deadHashes: deadHashLookups ? deadHashes : [], lookupHash, fetchNzbManifest })
  } catch {
    return fail('usenet_fallback_replay_failed')
  }
  if (served < fetches.length) issues.push('usenet_listed_files_receipt_unused')
  if (nzbServed < nzbFetches.length) issues.push('usenet_nzb_manifest_receipt_unused')
  const replayed = usenetFallbackRecord({ walk, items: pool, target, screen, listedFilesFetches: fetches.slice(0, served), deadHashLookups,
    screenVersion: record.screenVersion, nzbManifestFetches: readsNzb ? nzbFetches.slice(0, nzbServed) : null })
  if (deadHashLookups && !sameJson(replayed.addedNzbRows, record.addedNzbRows)) issues.push('usenet_added_nzb_rows_mismatch')
  if (!sameJson(replayed.screen, screenRecord)) issues.push('usenet_screen_mismatch')
  let final = replayed
  if (asksIndexer) {
    // v84: the ameNZB stage from its own receipts, in the order it asked.
    const stageRecord = record.indexer
    if (stageRecord != null && (!isRecord(stageRecord) || Object.keys(stageRecord).sort().join(',') !== 'certification,screen,searches' ||
        !Array.isArray(stageRecord.searches) || (stageRecord.screen != null && (!isRecord(stageRecord.screen) ||
        !Array.isArray(stageRecord.screen.nzbManifestFetches))))) {
      return fail('usenet_fallback_record_invalid')
    }
    const searches = stageRecord?.searches || []
    let searched = 0
    const search = async (/** @type {any} */ query) => {
      const receipt = searches[searched++]
      if (!receipt) { issues.push('usenet_indexer_search_receipt_missing'); throw new Error('usenet_indexer_search_receipt_missing') }
      const receiptIssues = usenetIndexerSearchReceiptIssues(receipt, query)
      if (receiptIssues.length) { issues.push(...receiptIssues); throw new Error(receiptIssues[0]) }
      return receipt
    }
    const stageNzbs = stageRecord?.screen?.nzbManifestFetches || []
    let stageNzbServed = 0
    const fetchNzbReceipt = async (/** @type {any} */ item) => {
      const receipt = stageNzbs[stageNzbServed++]
      if (!receipt) { issues.push('usenet_nzb_manifest_receipt_missing'); throw new Error('usenet_nzb_manifest_receipt_missing') }
      const receiptIssues = usenetNzbManifestReceiptIssues(receipt, item)
      if (receiptIssues.length) { issues.push(...receiptIssues); throw new Error(receiptIssues[0]) }
      return receipt
    }
    let stage
    try {
      stage = await runIndexerStage({ walk, screen, target, settings, ledger, screenVersion: record.screenVersion, confirmExists, fullPoolResult, search,
        fetchNzbReceipt })
    } catch {
      return { issues: [...new Set(issues.length ? issues : ['usenet_fallback_replay_failed'])], certification: null }
    }
    if ((stage == null) !== (stageRecord == null)) issues.push(stage == null ? 'usenet_indexer_stage_unexpected' : 'usenet_indexer_stage_missing')
    if (searched < searches.length) issues.push('usenet_indexer_search_receipt_unused')
    if (stageNzbServed < stageNzbs.length) issues.push('usenet_nzb_manifest_receipt_unused')
    final = withIndexerStage(replayed, stage, target)
    if (!sameJson(final.indexer, stageRecord)) issues.push('usenet_indexer_mismatch')
  }
  if (!sameJson(final.certification, record.certification)) issues.push('usenet_certification_mismatch')
  return { issues: [...new Set(issues)], certification: issues.length ? null : final.certification }
}
