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
import { screenNzbFallback, nzbSourceListed, nzbSourceListings, NZB_FALLBACK_VERSION, NZB_FALLBACK_DEAD_HASH_VERSION, NZB_FALLBACK_FILES_VERSION,
  NZB_FALLBACK_DEAD_HASH_FILES_VERSION, NZB_FALLBACK_UNKNOWN_SWARM_VERSION, AVAILABILITY_UNKNOWN_REASON } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { listedFilesVerdict } from '../common/modules/seasonal/grab/candidateInspection.js'
import { animetoshoCatalogReferenceUrl, ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES } from '../common/modules/seasonal/grab/catalogReference.js'
import { nyaaExistenceIdentity, nyaaExistenceReceiptIssues } from '../common/modules/seasonal/grab/nyaaExistence.js'
import { nyaaIdentity } from '../common/modules/seasonal/grab/nyaaCache.js'
import { mapAnimetoshoRow } from '../electron/src/main/seasonal/animetoshoParse.js'

export const STRICT_USENET_FALLBACK_VERSION = 'strict-usenet-fallback-v1'
/**
 * v2 (profiles v30, v43, v44 and v46, screen `nzb-fallback-v2`): the screen also asks Anime Tosho's exact-hash record of the dead torrents the pool holds no
 * NZB of. Those answers are receipts in the same ordered `listedFilesFetches` stream, and the NZB rows they added ride on the record
 * (`addedNzbRows`), so a reviewer sees which post was delivered and the replay rebuilds and compares them.
 */
export const STRICT_USENET_FALLBACK_DEAD_HASH_VERSION = 'strict-usenet-fallback-v2'
/** The receipt of one Anime Tosho exact-hash lookup the screen made for an NZB's file list. */
export const USENET_LISTED_FILES_RECEIPT_VERSION = 'usenet-listed-files-v1'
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
  all_content_verified_selection_v65: NZB_FALLBACK_UNKNOWN_SWARM_VERSION })
/** Screens that ask about the pool's dead torrents (v2), and screens that read each post's files (`usenetFileProof`). */
const deadHashScreen = (/** @type {any} */ version) => version === NZB_FALLBACK_DEAD_HASH_VERSION || version === NZB_FALLBACK_DEAD_HASH_FILES_VERSION ||
  version === NZB_FALLBACK_UNKNOWN_SWARM_VERSION
const filesScreen = (/** @type {any} */ version) => version === NZB_FALLBACK_FILES_VERSION || version === NZB_FALLBACK_DEAD_HASH_FILES_VERSION ||
  version === NZB_FALLBACK_UNKNOWN_SWARM_VERSION
/** Screens that also run after a verified delivery of an unmeasured swarm (`unknownSwarmUsenet`). */
const unknownSwarmScreen = (/** @type {any} */ version) => version === NZB_FALLBACK_UNKNOWN_SWARM_VERSION
/** Profiles whose fallback also follows an unmeasured-swarm delivery (v65), which a Usenet post its files prove replaces. */
export const usenetFallbackAfterUnknownSwarm = profileVersion => unknownSwarmScreen(USENET_FALLBACK_PROFILES[String(profileVersion)])
/** Whether a walk is one such delivery, which the profile's fallback screens. */
export const unknownSwarmDelivery = (walk, profileVersion) => usenetFallbackAfterUnknownSwarm(profileVersion) && walk?.ok === true &&
  walk.reason === AVAILABILITY_UNKNOWN_REASON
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
 * nzb-fallback-files-v1 the screen proves, selects and sizes a post by its files (`usenetFileProof`). The benchmark never fetches an NZB
 * itself (no `nzbManifestPending`): Anime Tosho's file list of the torrent a post mirrors is its manifest, the same file names the
 * post states.
 * @param {any} ledger
 * @param {string} [screenVersion] the screen the row is recorded (or replayed) under
 */
export function strictUsenetFallbackLedger (ledger, screenVersion = NZB_FALLBACK_VERSION) {
  return { ...ledger, nzbFilesPending: true, ...(filesScreen(screenVersion) ? { usenetFileProof: true } : {}),
    ...(unknownSwarmScreen(screenVersion) ? { unknownSwarmUsenet: true } : {}) }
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
export function usenetScreenRecord (screen, items, listedFilesFetches) {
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
      ...(attempt.selectedFilesSize ? { selectedFilesSize: jsonCopy(attempt.selectedFilesSize) } : {})
    })),
    listedFilesFetches: jsonCopy(listedFilesFetches || [])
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
  if (listedFilesVerdict(item, target, screen.result?.pick?.winner?.matchedEpisode) !== 'accepted') {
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

/**
 * Probe side: run the app's fallback after a walk that delivered nothing and return its record for the row.
 *
 * @param {{ walk: any, items: any[], target: any, settings: any, ledger: any, confirmExists: Function, fetchImpl: Function,
 *   fullPoolResult: any, screenVersion?: string }} opts `walk`: the walk's own result, or `usenetFallbackWalk` of the cascade's ending
 *   when no walk ran; `screenVersion`: the profile's (`USENET_FALLBACK_PROFILES`)
 */
export async function runUsenetFallback ({ walk: ran, items, target, settings, ledger, confirmExists, fetchImpl, fullPoolResult,
  deadHashes = null, screenVersion = Array.isArray(deadHashes) ? NZB_FALLBACK_DEAD_HASH_VERSION : NZB_FALLBACK_VERSION }) {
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
  const screen = await screenNzbFallback({ walk, items, target, settings: strictUsenetFallbackSettings(settings),
    ledger: strictUsenetFallbackLedger(ledger, screenVersion), confirmExists, fetchListedFiles, fullPoolResult, deadHashes: deadHashes || [],
    lookupHash })
  return usenetFallbackRecord({ walk, items, target, screen, listedFilesFetches, deadHashLookups: !!lookupHash, screenVersion })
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
  screenVersion = deadHashLookups ? NZB_FALLBACK_DEAD_HASH_VERSION : NZB_FALLBACK_VERSION }) {
  return {
    version: deadHashLookups ? STRICT_USENET_FALLBACK_DEAD_HASH_VERSION : STRICT_USENET_FALLBACK_VERSION,
    screenVersion,
    walk: walkView(walk),
    nzbRows: usenetNzbRows(items),
    ...(deadHashLookups ? { addedNzbRows: (screen?.added || []).map(addedNzbRowRecord) } : {}),
    screen: usenetScreenRecord(screen, items, listedFilesFetches),
    certification: usenetDeliveryCertification(screen, target, nzbSourceListings(items))
  }
}

/** The record's outcome for the probe's status and the report's tally. */
export const usenetFallbackCertified = record => record?.certification?.verdict === USENET_CERTIFIED
export const usenetFallbackUnconfirmed = record => record?.screen?.reason === 'existence_unconfirmed'

const RECORD_KEYS = 'certification,nzbRows,screen,screenVersion,version,walk'
const DEAD_HASH_RECORD_KEYS = 'addedNzbRows,certification,nzbRows,screen,screenVersion,version,walk'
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
  if (!isRecord(record) || Object.keys(record).sort().join(',') !== (deadHashLookups ? DEAD_HASH_RECORD_KEYS : RECORD_KEYS) ||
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
  if (screenRecord != null && (!isRecord(screenRecord) || !Array.isArray(screenRecord.attempts) || !Array.isArray(screenRecord.listedFilesFetches))) {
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
  // nyaa's answers: the walk's receipts (one checker served both, so a listing the walk asked about is not asked again) and the
  // screen's own, each bound to this run and to the listing it names.
  /** @type {Map<string, any>} */
  const receipts = new Map()
  for (const receipt of [...walkExistence, ...(screenRecord?.attempts || []).map(attempt => attempt?.nyaaExistence)]) {
    if (receipt == null) continue
    if (!isRecord(receipt) || typeof receipt.url !== 'string') return fail('usenet_existence_receipt_invalid')
    if (receipts.has(receipt.url) && !sameJson(receipts.get(receipt.url), receipt)) return fail('usenet_existence_receipt_conflict')
    const receiptIssues = nyaaExistenceReceiptIssues(receipt, { nyaaUrl: receipt.url }, binding)
    if (receiptIssues.length) return fail(`usenet_${receiptIssues[0]}`)
    receipts.set(receipt.url, receipt)
  }
  const confirmExists = async (/** @type {any} */ item) => {
    const identity = nyaaExistenceIdentity(item)
    if (!identity) return null
    const receipt = receipts.get(identity.viewUrl)
    if (!receipt) { issues.push('usenet_existence_receipt_missing'); throw new Error('usenet_existence_receipt_missing') }
    return receipt
  }
  let screen
  try {
    screen = await screenNzbFallback({ walk, items: pool, target, settings: strictUsenetFallbackSettings(settings),
      ledger: strictUsenetFallbackLedger(ledger, record.screenVersion), confirmExists, fetchListedFiles, fullPoolResult,
      deadHashes: deadHashLookups ? deadHashes : [], lookupHash })
  } catch {
    return fail('usenet_fallback_replay_failed')
  }
  if (served < fetches.length) issues.push('usenet_listed_files_receipt_unused')
  const replayed = usenetFallbackRecord({ walk, items: pool, target, screen, listedFilesFetches: fetches.slice(0, served), deadHashLookups,
    screenVersion: record.screenVersion })
  if (deadHashLookups && !sameJson(replayed.addedNzbRows, record.addedNzbRows)) issues.push('usenet_added_nzb_rows_mismatch')
  if (!sameJson(replayed.screen, screenRecord)) issues.push('usenet_screen_mismatch')
  if (!sameJson(replayed.certification, record.certification)) issues.push('usenet_certification_mismatch')
  return { issues: [...new Set(issues)], certification: issues.length ? null : replayed.certification }
}
