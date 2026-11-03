/**
 * Produce a conservative, auditable report for a seasonal coverage corpus.
 *
 * This is intentionally separate from the live progress display. Progress may say how far a
 * sweep has got; this report says whether its strict production-replay rows are independently
 * verified enough to make a public AutoGrab claim.
 *
 * Usage:
 *   node scripts/seasonal-benchmark-report.mjs --dir .local/downloads/mal-top-1000 --require-mal-universe --expect 1000
 *   # Diagnostic repeat-read mode (never certifies; skips only the global corpus seal):
 *   node scripts/seasonal-benchmark-report.mjs --dir <corpus> --read-only --allow-stale-source --fast-read
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, fork, spawn } from 'node:child_process'
import os from 'node:os'
import v8 from 'node:v8'
import { pathToFileURL } from 'node:url'
import { STRICT_REEXECUTION_VERSION, strictReexecutionIssues, strictRowReexecutable } from './strict-replay.mjs'
import { reportTransientRetry } from './strict-transient-retry.mjs'
import { RESPONSE_STORE_DIRECTORY, readStoredBody } from './strict-response-store.mjs'
import { sourceDeliveryHealth } from '../electron/src/main/seasonal/providerHealth.js'
import { tsukihimeRoute, tsukihimeSemantic404, validTsukihimeRouteProof } from './legacy-extended-hosts.mjs'
import {
  RUN_DEFERRED_SKIP_REASON,
  STRICT_AUTOGRAB_TRANSPORT_V11,
  STRICT_SOURCE_HEALTH_V3,
  answerDrivenRowDeferred,
  answerDrivenSearchCounted,
  answerDrivenSearchFailureReason,
  answerDrivenUndecidedRowIssues,
  answerDrivenSearchRouteIssue,
  answerDrivenTraceIssues,
  answerDrivenSeadexLookupIssue,
  outOfRunTransportIssues,
  servedRequestIssue
} from './strict-transport-v11.mjs'
import { loadBenchmarkSubset, pathInsideDirectory } from './benchmark-scope.mjs'
import { targetedScopeIssues, assertTargetedProbeIds, parseJsonBytes } from './benchmark-targeted-scope.mjs'
import { streamedFileSeal } from './benchmark-streaming-io.mjs'
import {
  BENCHMARK_TARGET_BUILDER_VERSION,
  aliasOwnersFor,
  benchmarkRelatedTitleSnapshot,
  serialSequelIds,
  snapshotMediaIds,
  listAliasOwnershipIndex,
  verifyBenchmarkAccepts,
  verifyBenchmarkCandidate,
  verifySeasonalRuntimeFileMapping
} from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { inspectedCandidate, listedCandidate, manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { setInspectionEra } from '../common/modules/seasonal/grab/inspectionEra.js'
import { DURATION_REFERENCE_MAX_BYTES, DURATION_REFERENCE_VERSION, applyDurationVeto, needsDurationReference } from '../common/modules/seasonal/grab/durationVeto.js'
import {
  normalizeSeasonalRuntimeProof,
  seasonalManifestIntentFileSelection,
  seasonalManifestTargetFileMappings,
  seasonalRuntimeProofForCandidate,
  seasonalWholePackFallbackIsSafe
} from '../common/modules/seasonal/grab/deliveryPlan.js'
import {
  collectTitleSources,
  expandTitleVariants,
  localeTitleKeys,
  nativeTitlesFor,
  titlesFromAniMappings
} from '../common/modules/seasonal/grab/titleNormalize.js'
import {
  absoluteFromMappings,
  allowedSearchEpisodes,
  aniListKeyedMappings,
  chainEpisodesOf,
  prequelWalkEdges,
  extrasParentMedia,
  ownEpisodeRenumbering,
  ownMappedEpisode,
  parentSpecialEpisodeTitles,
  parentSpecialSlot,
  targetCalendarFacts,
  preferredSearchEpisode,
  priorPartOffset,
  resolveAbsoluteEpisodeForTarget,
  resolveExtrasParentSeasonHint,
  resolveSeasonHint,
  resolveTvSlotEpisodeForTarget
} from '../common/modules/seasonal/grab/episodeMapping.js'
import {
  CURATED_SIZE_REPLAY_OUTCOMES,
  CURATED_SIZE_REPLAY_REQUEST_METHOD,
  CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
  installCuratedSizeCacheSnapshotForReplay,
  resetCuratedSizeCacheForTest
} from '../common/modules/seasonal/grab/curatedSize.js'
import {
  RELATIONS_REPLAY_SNAPSHOT_VERSION,
  installRelationsSnapshotForReplay,
  relationsReplaySnapshotFromText,
  resetRelationsCacheForTest
} from '../common/modules/seasonal/grab/relations.js'
import {
  STRICT_RELATIONS_ARTIFACT_DIRECTORY,
  STRICT_RELATIONS_ARTIFACT_VERSION,
  STRICT_RELATIONS_MIN_RULE_SOURCES,
  STRICT_RELATIONS_MIN_RULES,
  STRICT_RELATIONS_MIN_SOURCE_BYTES,
  STRICT_RELATIONS_MIN_TITLES,
  STRICT_RELATIONS_SOURCE_MAX_BYTES,
  loadRelationsArtifact,
  validateRelationsArtifact
} from '../.local/scripts/strict-relations-artifact.mjs'
import {
  directTorrentMetadataUrls,
  isHttpTorrentMetadataUrl,
  selectedTorrentV1InfoHash
} from '../common/modules/seasonal/grab/torrentId.js'
import { isVideoFilePath } from '../common/modules/anime/videoFiles.js'
import { addCatalogAliases, searchTargetOf } from '../common/modules/seasonal/grab/catalogAliases.js'
import { CATALOG_REFERENCE_VERSION, ANIMETOSHO_CATALOG_REFERENCE_VERSION, CATALOG_REFERENCE_MAX_BYTES, ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES, needsCatalogReference, needsRuntimeOwnershipCatalogReference, readCatalogReference, readPrequelBaseMapping } from '../common/modules/seasonal/grab/catalogReference.js'

function validBaseSeriesMappingReceipt (reference, candidate, target, manifest) {
  if (!Object.hasOwn(reference, 'baseSeriesMapping')) return true
  const receipt = reference.baseSeriesMapping
  if (!isRecord(receipt)) return false
  const fetched = receipt.status === 'fetched'
  const shape = fetched ? ['version', 'url', 'status', 'json', 'sha256'] : ['version', 'url', 'status', 'reason']
  const validBody = fetched
    ? typeof receipt.json === 'string' && Buffer.byteLength(receipt.json) <= ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES && sha256(receipt.json) === receipt.sha256
    : receipt.status === 'unavailable' && /^(?:http_\d{3}|body_unavailable|too_large|timeout_or_aborted|fetch_failed)$/.test(receipt.reason)
  // The ani.zip receipt of the target's own base work (a sequel's prequel, an extra's parent).
  return exactObjectKeys(receipt, shape) && validBody &&
    ['matched', 'mismatch', 'unavailable'].includes(readPrequelBaseMapping(reference, candidate, target, manifest)?.status)
}

function validRuntimeOwnershipCatalogReceipt (record, candidate, target) {
  if (!Object.hasOwn(record, 'runtimeOwnershipCatalogReference')) return true
  const reference = record.runtimeOwnershipCatalogReference
  const manifest = record.manifest
  if (record.catalogReference || !record.deliveryPlan?.extrasTarget ||
      !needsRuntimeOwnershipCatalogReference(candidate, target, manifest, record.verification) ||
      !isRecord(reference)) return false
  const fetched = reference.status === 'fetched'
  const bodyKey = reference.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION ? 'json' : 'html'
  const cap = bodyKey === 'json' ? ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES : CATALOG_REFERENCE_MAX_BYTES
  const shape = fetched ? ['version', 'url', 'status', bodyKey, 'sha256'] : ['version', 'url', 'status', 'reason']
  if (Object.hasOwn(reference, 'baseSeriesMapping')) shape.push('baseSeriesMapping')
  const validBody = fetched
    ? typeof reference[bodyKey] === 'string' && Buffer.byteLength(reference[bodyKey]) <= cap &&
      sha256(reference[bodyKey]) === reference.sha256
    : reference.status === 'unavailable' && /^(?:http_\d{3}|body_unavailable|too_large|timeout_or_aborted|fetch_failed)$/.test(reference.reason)
  return exactObjectKeys(reference, shape) && validBody &&
    validBaseSeriesMappingReceipt(reference, candidate, target, manifest) &&
    [CATALOG_REFERENCE_VERSION, ANIMETOSHO_CATALOG_REFERENCE_VERSION].includes(reference.version) &&
    readCatalogReference(reference, candidate, target, manifest)?.status !== 'invalid'
}
/**
 * A catalog receipt the probe recorded is admissible only when production would have asked for
 * it (`needsCatalogReference` over the ordinary proof), its body is the one it hashed, and every
 * reader can bind it to this selection.
 */
function catalogReceiptValid (reference, candidate, target, manifest, ordinaryProof) {
  const bodyKey = reference.version === ANIMETOSHO_CATALOG_REFERENCE_VERSION ? 'json' : 'html'
  const cap = bodyKey === 'json' ? ANIMETOSHO_CATALOG_REFERENCE_MAX_BYTES : CATALOG_REFERENCE_MAX_BYTES
  const fetched = reference.status === 'fetched'
  const validBody = fetched ? typeof reference[bodyKey] === 'string' && Buffer.byteLength(reference[bodyKey]) <= cap && sha256(reference[bodyKey]) === reference.sha256
    : reference.status === 'unavailable' && /^(?:http_\d{3}|body_unavailable|too_large|timeout_or_aborted|fetch_failed)$/.test(reference.reason)
  return needsCatalogReference(candidate, target, manifest, ordinaryProof) && validBody &&
    exactObjectKeys(reference, [...(fetched ? ['version', 'url', 'status', bodyKey, 'sha256'] : ['version', 'url', 'status', 'reason']),
      ...(Object.hasOwn(reference, 'baseSeriesMapping') ? ['baseSeriesMapping'] : [])]) &&
    validBaseSeriesMappingReceipt(reference, candidate, target, manifest) &&
    [CATALOG_REFERENCE_VERSION, ANIMETOSHO_CATALOG_REFERENCE_VERSION].includes(reference.version) &&
    readCatalogReference(reference, candidate, target, manifest)?.status !== 'invalid'
}
import { animetoshoRows, mapAnimetoshoRow } from '../electron/src/main/seasonal/animetoshoParse.js'
import { acquireStrictBenchmarkLock } from '../.local/scripts/strict-benchmark-lock.mjs'
import { formatHeadline, notPassVerdict, possiblyInaccurateCandidates, reportRowVerdict, rowsVerdictHeadline } from './benchmark-verdict.mjs'
import { ANIMETOSHO_FEED, sameAnimetoshoFeedUrl } from '../common/modules/seasonal/grab/animetoshoHosts.js'
import {
  HOST_BREAKER_SKIP_REASON,
  animetoshoTorznabRequest,
  classifyNyaaSearchUrl,
  isAnimetoshoSearchUrl,
  nyaaSearchRecovered,
  nyaaSearchRecoveryLinked
} from '../common/modules/seasonal/grab/nyaaCache.js'
import {
  NYAA_EXISTENCE_UNCONFIRMED_REASON,
  nyaaExistenceAttemptOutcome,
  nyaaExistenceReceiptIssues
} from '../common/modules/seasonal/grab/nyaaExistence.js'
import { animetoshoTorznabUrl } from '../electron/src/main/seasonal/torznabParse.js'

/**
 * The selected file's exact-hash length receipt (durationVeto.js) is admissible only when production would have asked for it
 * (`needsDurationReference` over the inspection it vetoes) and its body is the one it hashed.
 */
function durationReceiptValid (reference, candidate, target, manifest, verification, selectedFileIndexes) {
  if (!isRecord(reference) || reference.version !== DURATION_REFERENCE_VERSION) return false
  const fetched = reference.status === 'fetched'
  const validBody = fetched
    ? typeof reference.json === 'string' && Buffer.byteLength(reference.json) <= DURATION_REFERENCE_MAX_BYTES && sha256(reference.json) === reference.sha256
    : reference.status === 'unavailable' && /^(?:http_\d{3}|body_unavailable|too_large|timeout_or_aborted|fetch_failed)$/.test(reference.reason)
  return exactObjectKeys(reference, fetched ? ['version', 'url', 'status', 'json', 'sha256'] : ['version', 'url', 'status', 'reason']) && validBody &&
    needsDurationReference(candidate, target, manifest, verification, selectedFileIndexes) &&
    sameAnimetoshoFeedUrl(reference.url, `${ANIMETOSHO_FEED}/json?show=torrent&hash=${String(manifest?.infoHash || '').toLowerCase()}`)
}

const { default: parseTorrent } = await import('parse-torrent')
// The production picker uses the renderer alias (`@/`) and Anitomy's WASM glue. The report
// is deliberately runnable on its own, so install the project's existing Node seam before
// importing it rather than swapping in a lookalike ranker for certification.
await import('./shiru-node-hooks.mjs')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const { replaySeederScrapeReceipt, validateSeederScrapeReceipt, seederAvailability, privateTrackerOnly, OPENTRACKR_SCRAPE_VERSION, ANNOUNCE_SCRAPE_VERSION,
  DEFAULT_CLIENT_SCRAPE_TRACKERS, LEGACY_DEFAULT_CLIENT_SCRAPE_TRACKER_SETS, SCRAPE_TRACKER_RETIREMENTS, scrapeTrackerAllowlistAt } = await import('../common/modules/seasonal/grab/seederScrape.js')
const { validateBenchmarkSeederTrace } = await import('./benchmark-seeder-trace.mjs')
const { peerSeedAvailability } = await import('../common/modules/seasonal/grab/peerSeed.js')
const { parseReleaseTitle } = await import('../common/modules/anime/anitomyParse.js')
const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')
const { deliveryAttemptFamily } = await import('../common/modules/seasonal/grab/variety.js')
const { selectedFilesSizeVerdict, applySelectedFilesSize, attemptHoldsSizeBand, repickLedger, privatelyAvailableRecord, privateTrackerOnlyOutcome } = await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { setAsideDownloadBytes, provenSetAsideAttempt, standingRow, standingOptions, standingBelowPending, TRANSIENT_ATTEMPT_REASONS, STRONGER_RELEASE_PENDING,
  STRONGER_RELEASE_UNCOUNTED, uncountedSwarmStands, belowUncounted, rankRow, rankOptions, rankedBelowPending,
  STRONGER_SET_ASIDE, healthView, outrankingSetAside, trustedHashes, bestHeldRelease } =
  await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { replayUsenetFallback, usenetFallbackWalk, usenetFallbackProfile, usenetFallbackCertified, usenetFallbackUnconfirmed } = await import('./strict-usenet-fallback.mjs')
// The benchmark's release-index proof source (releaseIndexProof.js): a local snapshot of the index's tier 1-2 answers per
// (AniList id, episode), named by SHIRU_RELEASE_INDEX_SNAPSHOT. The app connects the hosted index API there instead. A certified
// report connects the snapshot only once the app connects the API (spec audit item 3); until then it is withheld, and
// `--with-release-index` connects it for a separate, labelled number that never certifies (benchmark-release-index.mjs).
const { setReleaseIndexProofSource } = await import('../common/modules/seasonal/grab/releaseIndexProof.js')
const { WITH_RELEASE_INDEX_FLAG, releaseIndexMode, releaseIndexConnected, releaseIndexModeLine } = await import('./benchmark-release-index.mjs')
const RELEASE_INDEX_MODE = releaseIndexMode({ snapshot: process.env.SHIRU_RELEASE_INDEX_SNAPSHOT || null,
  withIndex: process.argv.slice(2).includes(WITH_RELEASE_INDEX_FLAG) })
if (releaseIndexConnected(RELEASE_INDEX_MODE)) {
  const releaseIndexSnapshot = JSON.parse((await import('node:fs')).readFileSync(process.env.SHIRU_RELEASE_INDEX_SNAPSHOT, 'utf8'))
  setReleaseIndexProofSource((target) => releaseIndexSnapshot.releases?.[`${Number(target?.anilistId)}:${Number(target?.nextEpisode)}`] || [])
}

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
// This reporter intentionally does not score the older modal/discovery corpus.  That corpus
// has useful diagnostic rows, but it did not execute the production AutoGrab cascade and it
// cannot substantiate a claim about what the app would actually enqueue.
const BENCHMARK_SCOPE = 'episode_one_catalog_stress_replay_v1'
const TARGET_BUILDER_VERSION = 'audit-target-v57'
// v10: alias-ownership evidence (`aliasOwners`); a v9 block with `collidedAliasKeys` fails as
// target_evidence_version_invalid, not as an owners mismatch. v11: owners of a mixed-script
// title's Latin projection. v12: serial owner rows carry their numbering `reach` / `chain`.
// v13: owner rows keyed per work across all its spellings, a closing numeral read both ways.
// v14: a format word's own count (`Specials 2`, `Movie 2`) keys as part of the name, not a season.
// v15: a Greek letter in a Latin title keys by its name (`Psi-nan`, `Macross Delta`).
// v16: a romanized word keys by its short spelling (`Mouretsu` as `Moretsu`, the particle `wo` as `o`), and the
// rows of a target's main names (`Show` of `Show: Subtitle`) are its owners too.
const TARGET_EVIDENCE_VERSION = 'benchmark-target-evidence-v17'
if (TARGET_BUILDER_VERSION !== BENCHMARK_TARGET_BUILDER_VERSION) throw new Error('target_builder_version_out_of_step_with_verifier')
const LIBRARY_SCHEMA_VERSION = 'audit-library-v4-certified-mal-universe'
const TOP_MAL_LIBRARY_SCHEMA_VERSION = 'audit-library-v6-certified-mal-universe'
const CERTIFIED_MEDIA_STATUSES = new Set(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'])
const ANIZIP_MAPPINGS_ENDPOINT = 'https://api.ani.zip/mappings'
const ANIZIP_TARGET_MAPPING_FETCH_VERSION = 'ani-zip-target-mapping-fetch-v1'
const ANIZIP_TARGET_MAPPING_MAX_ATTEMPTS = 3
const ANIZIP_TARGET_MAPPING_MAX_BYTES = 2 * 1024 * 1024
const CERTIFIED_MAL_RANKING_VERSION = 'mal-top-members-v4-first-seen-unique'
const CERTIFIED_MAL_RANKING_ORDER = 'mal_page_order_first_seen_unique'
const CERTIFIED_MAL_DEDUPLICATION_VERSION = 'mal-id-first-seen-v1'
const CERTIFIED_MAL_PAGE_SIZE = 50
const CERTIFIED_MAL_USER_LIST_VERSION = 'mal-user-list-v1'
const CERTIFIED_MAL_USER_LIST_SOURCE = 'myanimelist-load-json'
const CERTIFIED_MAL_USER_VIEWER_SOURCE = 'myanimelist+anizip+anilist'
const CERTIFIED_LIST_STATUSES = new Set(['CURRENT', 'REPEATING', 'PAUSED', 'COMPLETED', 'PLANNING', 'DROPPED'])
const STRICT_AUTOGRAB_POLICY_MODE = 'catalog_stress_picker_replay'
const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_serial_picker_v1'
const VERIFIED_DELIVERY_PROFILES = Object.freeze({
  all_content_verified_selection_v2: { version: 'verified-selection-v1', maxAttempts: 3 },
  all_content_verified_selection_v3: { version: 'verified-selection-v2', maxAttempts: 6 },
  all_content_verified_selection_v4: { version: 'verified-selection-v3', maxAttempts: 6, seederScrapes: true },
  all_content_verified_selection_v5: { version: 'verified-selection-v4', maxAttempts: 6, seederScrapes: true },
  all_content_verified_selection_v6: { version: 'verified-selection-v5', maxAttempts: 6, seederScrapes: true, availabilityContinuation: true },
  all_content_verified_selection_v7: { version: 'verified-selection-v6', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true },
  // v8: the picker may take a release above the size ceiling when nothing in band survives:
  // the smallest live one, or one within 1.25x of it for a named health reason (the health
  // override). No recorded run used v8 before the override landed, so the name and version
  // are unchanged; the replay runs the same picker and so reproduces the override. The same
  // holds for the tier's identity gate (only listing-`verified` rows are eligible above the
  // ceiling, listingVerified in pick.js): it lives in the picker this replay calls.
  // Only this profile replays with that fallback; v2–v7 replay the strict refusal they were
  // recorded under.
  all_content_verified_selection_v8: { version: 'verified-selection-v7', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true },
  // v9: deletion safety. Every attempt carries its `nyaaExistence` receipt (null when the
  // candidate has no nyaa identity); a deleted torrent is refused (`deleted_on_nyaa`) and an
  // unconfirmed one ends the walk (`existence_unconfirmed`), filed as a retryable source hole.
  // Recorded with strict-autograb-transport-v9 (nyaa.si primary with the NyaaCacheV2 error
  // fallback, Anime Tosho NEW Torznab first, no `.org` archive, Anime Tosho host breakers).
  // Older profiles replay without the gate: they never ran it, and say so by their version.
  all_content_verified_selection_v9: { version: 'verified-selection-v8', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true },
  // v10: v9's selection, recorded with strict-autograb-transport-v10 — Tokyo Toshokan is no
  // longer a source. v9 corpora keep their Tokyo Toshokan requests and rows as recorded.
  all_content_verified_selection_v10: { version: 'verified-selection-v8', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true },
  // v11: v10's walk on transport v10, with trust read the app's way since verified-selection-v9: a row the tracker
  // does not mark trusted is admitted on its Anime Tosho NEW listing and trusted only once nyaa confirms the listing
  // exists and its files are safe; an Anime Tosho mirror (trust level 3) no longer counts as trust.
  all_content_verified_selection_v11: { version: 'verified-selection-v9', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true },
  // v12 (verified-selection-v10): a verified torrent nobody counted carries a `seeder-scrape-v4` receipt (every
  // public tracker it or the client announces to, bound to the raw torrent; >= 2 zeros from the torrent's own
  // trackers and no seeder anywhere is a dead
  // swarm); a private torrent with no public tracker is refused (`private_tracker_only`, re-read from the saved
  // torrent); a `deleted_on_nyaa` refusal no longer spends one of the 7 inspections (at most 8 of them per walk);
  // and a pool whose every accepted row is a listing zero is scraped once before the picker gives up
  // (`confirmListingZeros`), so a revived row carries that picker receipt into delivery.
  all_content_verified_selection_v12: { version: 'verified-selection-v10', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true },
  // v13 (verified-selection-v11): v12's walk with size bands in binary units (standard 1.5 GiB per 24 minutes,
  // mini 500 MiB, tiny 300 MiB; every older profile replays the decimal 1500 / 500 / 300 MB it was recorded
  // under), and packs judged by the bytes the streamed delivery downloads (`selectedFilesSize`): the picker's
  // pack tier and `pick.selectedFilesSize`, measured on the replayed file selection by the walk's own
  // `selectedFilesSizeVerdict` / `applySelectedFilesSize`, with a size-refused release left to the oversized fallback.
  all_content_verified_selection_v13: { version: 'verified-selection-v11', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true },
  // v14: v13's walk recorded with transport v11 by an answer-driven cascade: no NyaaCacheV2 fallback, one
  // retry-until-served policy for every request (the out-of-run ones saved as `transport.outOfRun`), no host
  // deadline / budget / breaker, and a request that ran out of patience defers its row (scripts/strict-transport-v11.mjs).
  all_content_verified_selection_v14: { version: 'verified-selection-v11', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true },
  // v15 (verified-selection-v12): v14's walk where an in-band attempt whose fetched manifest reads ambiguous no longer holds the
  // size band (`unprovenUnusable`, attemptHoldsSizeBand); older profiles replay the hold they were recorded under.
  all_content_verified_selection_v15: { version: 'verified-selection-v12', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true },
  // v16 (verified-selection-v13): v15's walk where one failed in-band attempt of any non-dead kind, a metadata timeout or an
  // unmeasured swarm included, lets the oversized tier run on the next re-pick (`holdExpiresAfterOne`, attemptHoldsSizeBand);
  // older profiles replay the hold they were recorded under.
  all_content_verified_selection_v16: { version: 'verified-selection-v13', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true },
  // v17: v16's search and walk, unchanged and with Usenet off, then the app's NZB fallback when the walk (or the cascade) delivered
  // nothing (`usenetFallback`, scripts/strict-usenet-fallback.mjs): its recorded screen is replayed over the candidate pool from its
  // own receipts, and a delivery Anime Tosho's file list proves, with nyaa's deletion check and the torrent's trust rule, is a
  // certified selection counted apart (`certifiedUsenetSelections`, PASS via Usenet). Older profiles carry no fallback.
  all_content_verified_selection_v17: { version: 'verified-selection-v13', maxAttempts: 7, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true },
  // v18 (verified-selection-v14): v17 with up to 15 inspected attempts; older profiles replay their own limit.
  all_content_verified_selection_v18: { version: 'verified-selection-v14', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true },
  // v23 (verified-selection-v15; v19-v22 belong to other branches): v18 with oversized rows settled by the walk (`oversizeWalk`): the oversized torrents the listing
  // verifier only doubts form the picker's last tier (`oversizeWalkProof`), delivered only on the walk's file proof.
  all_content_verified_selection_v23: { version: 'verified-selection-v15', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true },
  // v24: v18 where listing zeros nyaa's tracker keeps at zero are asked again on the client's public trackers by hash
  // (`confirmListingZerosPublic`, a `seeder-scrape-v5` receipt in `pick.seederScrapes`): a counted seeder revives the row,
  // and a pool is a dead one only when every dead hash also has a v5 entry with >= 2 trackers counting it and none above 0.
  all_content_verified_selection_v24: { version: 'verified-selection-v14', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, confirmListingZerosPublic: true },
  // v28 (integration of 2026-10-29): v23 + v24.
  all_content_verified_selection_v28: { version: 'verified-selection-v15', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true },
  // v36 (v25-v35 belong to other branches): v28 whose Usenet fallback screen is nzb-fallback-files-v1 (`usenetFileProof`): a post is proven,
  // selected and sized by its files as the walk's torrent is, and one above the size preference is ordered last, never excluded. The
  // walk and the picker of the torrents are v28's; the record's own screen version decides the replay (strict-usenet-fallback.mjs).
  all_content_verified_selection_v36: { version: 'verified-selection-v15', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true },
  // v34 (verified-selection-v17; v25-v33 and v35 belong to other branches): v28 where size only orders releases. A walk that
  // would end without a counted delivery delivers the smallest release it set aside for size whose files verified and whose swarm
  // was measured live (`provenOversizeReturn`); and (`sizeOrdersOnly`) no size tier splits the picker's pool, the comparator ranks
  // standing (SeaDex, the pinned group, a known group) above the size preference, bands are the owner's megabytes (standard
  // 1500 MB or below), no attempt holds a size band, an unmeasured pack keeps its own outcome, and set-aside releases whose files
  // verified are re-picked past the inspection budget.
  all_content_verified_selection_v34: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true },
  // v30 (v29 belongs to another branch): v28 whose NZB fallback also asks Anime Tosho's exact-hash record of the dead torrents the
  // pool holds no NZB of (`nzb-fallback-v2`, strict-usenet-fallback.mjs); the walk is unchanged.
  all_content_verified_selection_v30: { version: 'verified-selection-v15', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true },
  // v43 (v35-v42 belong to other branches): v34's walk and size policy with v30's NZB fallback (`nzb-fallback-v2`).
  all_content_verified_selection_v43: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true },
  // v44: v43 with the id-search routes (`idLead` rows picked from after the listed rows; pool projection v3); the walk is v43's.
  all_content_verified_selection_v44: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true },
  // v46: v44 with the sources rules: no TsukiHime / Torrentio requests; a torrent naming no nyaa listing carries an
  // nyaa-existence-hash-v1 receipt (Anime Tosho's record of its hash, and the listing it names), replayed by
  // nyaaExistenceReceiptIssues; past nyaa's 48h fresh window a failed nyaa search does not defer an AT / SeaDex answer.
  all_content_verified_selection_v46: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true },
  // v35: v28 with the delivery selector proving its file by the oracle (see library-search-audit.mjs).
  all_content_verified_selection_v35: { version: 'verified-selection-v15', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true },
  // v47 (v45 belongs to another merge): v46 with v35's delivery selector (see library-search-audit.mjs); the walk is v44's.
  all_content_verified_selection_v47: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true },
  // v41 (on v44; the number the coordinator assigned this branch): v44 where Anime Tosho's row filing a release under another
  // work yields to the delivery's one selected video proving the target itself beside the target's own stated year or kind of work
  // (benchmarkVerifier.js `stated_identity_over_catalog_filing`). The walk and transport are v44's.
  all_content_verified_selection_v41: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true },
  // v52: v47 with v41's catalog-filing rule (benchmarkVerifier.js); flags as v47.
  all_content_verified_selection_v52: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true },
  // v37 (v36 belongs to another branch): v44 + v35's selector, plus episode 0's own file and an extras folder's position number
  // read by the parent's AniDB special order (see library-search-audit.mjs).
  all_content_verified_selection_v37: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true },
  // v59: v52 with v37's change (episode 0's own file and an extras folder's position by the parent's AniDB special order); flags as v52.
  all_content_verified_selection_v59: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true },
  // v40 (verified-selection-v18; assigned by the coordinator): v34 where a verified release whose swarm no tracker or peer could
  // count, and that no tracker of its own announce list measured at zero, outranks every later release of lower standing
  // (`uncountedStands`): it is never dropped for a weaker counted release, nor for a weaker set-aside one.
  all_content_verified_selection_v40: { version: 'verified-selection-v18', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, uncountedStands: true },
  // v49 (verified-selection-v18; assigned by the coordinator): v52 where a verified release whose swarm no tracker or peer
  // could count, and that no tracker of its own announce list measured at zero, outranks every later release of lower
  // standing (`uncountedStands`, v40's rule on v52's flags).
  all_content_verified_selection_v49: { version: 'verified-selection-v18', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true },
  // v60: v59 with v49's change (walk v18: an uncounted verified release stands against weaker ones); flags as v59.
  all_content_verified_selection_v60: { version: 'verified-selection-v18', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true },
  // v50: v44 whose NZB fallback reads each post's files as the walk reads a torrent's (`nzb-fallback-v2-files-v1`,
  // strict-usenet-fallback.mjs): a post is proven, selected and sized by its files, and v44's dead-hash lookups stay; the walk is v44's.
  all_content_verified_selection_v50: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true },
  // v62: v60 with v50's change (the NZB files screen); flags as v60.
  all_content_verified_selection_v62: { version: 'verified-selection-v18', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true },
  // v42 (v35-v41 belong to other branches): v44 with the episode an OVA's or special's own file numbers by its kind word under an own
  // title (`kindNumberedFileClaim`: `Residence OVA 01`, `Angel's Feather - OVA #1`); the walk is v44's.
  all_content_verified_selection_v42: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true },
  // v54: v62 with v42's change (kindNumberedFileClaim and the 247-case reviewer selftest); flags as v62.
  all_content_verified_selection_v54: { version: 'verified-selection-v18', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true },
  // v48 (verified-selection-v19; v45-v47 belong to other merges): v44 where a transient failure holds back every release ranked below the unsettled one by the
  // picker's comparator, not only one of lower standing (`holdEveryWeaker`), and the ladder stops early only on a release of
  // known in-band size with counted live seeders (`stopOnLiveInBand`, cascade only: no report replay reads it).
  all_content_verified_selection_v48: { version: 'verified-selection-v19', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, holdEveryWeaker: true },
  // v61: v62 with v48's change (walk v19: v18's uncounted-stands hold plus `holdEveryWeaker`; `stopOnLiveInBand` is
  // cascade only); flags as v62 plus `holdEveryWeaker` (v62's NZB files screen is keyed by profile in strict-usenet-fallback.mjs).
  all_content_verified_selection_v61: { version: 'verified-selection-v19', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true },
  // v63: v54 with v61's change (walk v19: A5 hold every weaker release after a timeout, B11 stop early only on a live in-band release); flags as v54.
  all_content_verified_selection_v63: { version: 'verified-selection-v19', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true },
  // v38 (assigned to identity-one-matcher; v35-v37 and v39-v42 belong to other branches): v44 where identity carries no
  // per-show list (no shipped title aliases, a title numeral is the work's name by the catalog) and every gate asks the one
  // identity judgement (`identity.js`); walk, size policy and NZB fallback are v44's.
  all_content_verified_selection_v38: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true },
  // v53: v52 with v38's identity changes (no shipped per-show list; the one identity judgement); flags as v52.
  all_content_verified_selection_v53: { version: 'verified-selection-v17', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true },
  // v64: v63 with v53's change (one identity judgement for every gate); flags as v63.
  all_content_verified_selection_v64: { version: 'verified-selection-v19', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true },
  // v65: v64 whose NZB fallback also follows a verified delivery nobody could count; a post its files prove replaces the torrent (owner rule I3).
  all_content_verified_selection_v65: { version: 'verified-selection-v19', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, unknownSwarmUsenet: true },
  // v66: v64 whose NZB fallback reads each post's own NZB, recorded as receipts and replayed (spec audit item 10).
  all_content_verified_selection_v66: { version: 'verified-selection-v19', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true },
  // v69: v67 with no source outage holding the pick (owner 2026-11-01: "dont wait on any source just note the outage and
  // return 0"): a failed nyaa search, SeaDex, Anime Tosho or release index counts as no rows and the strict probe judges the pick.
  all_content_verified_selection_v69: {
    version: 'verified-selection-v19',
    maxAttempts: 15,
    seederScrapes: true,
    availabilityContinuation: true,
    oversizeFallback: true,
    nyaaExistence: true,
    announceScrape: true,
    privateTracker: true,
    maxPreflightRefusals: 8,
    confirmListingZeros: true,
    binarySizeBands: true,
    selectedFilesSize: true,
    answerDriven: true,
    unprovenUnusable: true,
    holdExpiresAfterOne: true,
    usenetFallback: true,
    oversizeWalk: true,
    confirmListingZerosPublic: true,
    provenOversizeReturn: true,
    sizeOrdersOnly: true,
    megabyteSizeBands: true,
    hashExistence: true,
    uncountedStands: true,
    holdEveryWeaker: true,
    usenetNzbRead: true,
    unknownSwarmUsenet: true
  },
  // v67: v66 + v65: the NZB fallback reads each post's own NZB and also follows a verified delivery nobody could count.
  all_content_verified_selection_v67: { version: 'verified-selection-v19', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true },
  // v68 (verified-selection-v20): v67 where a proven release set aside for its size outranks a weaker delivery when it is
  // clearly higher on standing or trust or clearly healthier (`healthOverSize`; owner 2026-11-01, "Yes, health wins").
  all_content_verified_selection_v68: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true },
  // v73: v69 + v68 (no source outage holds the pick; walk v20, every proven set-aside release competes with a weaker
  // delivery); flags as v68 (v69 is a code change with v67's flags).
  all_content_verified_selection_v73: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true },
  // v74 (seeder-checks; assigned by the coordinator): v73 where no tracker scrape is a wait (owner 2026-11-01, "dont wait on
  // any source"): every tracker check ends at a wall-clock deadline, waits included, and a tracker that keeps missing it is skipped
  // for a cool-down (`trackerDeadline`, scripts/strict-transport-v11.mjs `STRICT_TRACKER_DEADLINE_MS`); its count reads unknown.
  all_content_verified_selection_v74: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true, scrapeTrackerRetirements: 1 },
  // v75 (final-wrong-fixes; assigned by the coordinator): v74's walk where an AniDB id learned from AnimeTosho's title search
  // proves no filing under it (`anidbAidLearned`), a file marking its number the run's close is no extra after the run, and a
  // prologue key ani.zip counts past AniList's count is no key (the final live run's four wrong deliveries, 2026-11-02).
  all_content_verified_selection_v75: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true, scrapeTrackerRetirements: 1 },
  // v76 (assigned by the coordinator): v75 where the picker records both id-lead passes' tracker receipts (pick.js
  // `pickAcceptableRelease`), so a pick replays as one call on every receipt; earlier profiles replay pass by pass
  // (`pickWithLeadSplit`).
  all_content_verified_selection_v76: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, scrapeTrackerRetirements: 1 },
  // v77 (picker-refusals; assigned by the coordinator): v76's walk where a latin name beside its original-script alias spelling
  // an own title passes the title gate, a prologue keyed outside AniList's count shifts no number of the entry's own, and a
  // title code zero-padded to three digits or more is the title's number (final-run picker refusals, 2026-11-02).
  all_content_verified_selection_v77: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, scrapeTrackerRetirements: 1 },
  // v78 (owner 2026-11-02: "we shouldnt even consider anidex.moe", "drop the 100% failure rate ones"): v77 with
  // anidex.moe, open.acgnxtracker.com and exodus.desync.com retired from the scrape trackers (seederScrape.js); receipts
  // recorded before still name them and replay.
  all_content_verified_selection_v78: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, scrapeTrackerRetirements: 2 },
  // v80 (extras-in-packs; recorded): v77 where an extra's file inside its franchise's package that states the wanted key's own
  // AniDB/TVDB episode title, as the one video doing so, is selected and settles the doubts of whose name the package bears and
  // which extra it is (candidateInspection.js `episodeTitledFile`), and a film's place after its kind word is no episode.
  all_content_verified_selection_v80: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, scrapeTrackerRetirements: 1, extraFileProof: true },
  // v79 (held-release; assigned by the coordinator): v77 with verified-selection-v21: a walk that would end with nothing while it
  // holds proven releases back for a stronger one that never settled delivers the best of them (`heldReturn`; owner 2026-11-01:
  // nothing waits on a source that does not answer).
  all_content_verified_selection_v79: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, heldReturn: true, scrapeTrackerRetirements: 1 },
  // v81 (walk-impossible-rows; assigned by the coordinator): v77 where every walk re-pick takes last the rows whose listing states an
  // episode past a movie's, OVA's or special's own count (pick.js `statedNumberPastCount`, `pastCountLast`); nothing is refused.
  all_content_verified_selection_v81: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, scrapeTrackerRetirements: 1 },
  // v85 (size-keeps-reason; assigned by the coordinator): v81 where an attempt set aside for its size keeps its own decision and
  // reason and carries a separate mark (`sizeSetAside`), never `over_size_band` (verifiedSelection.js `sizeSetAsideMark`; owner
  // 2026-10-31: size is never a refusal, and no failure page labels it one).
  all_content_verified_selection_v85: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, scrapeTrackerRetirements: 1 },
  // v86 (assigned by the coordinator): v85 with v79's held return (verified-selection-v21, `heldReturn`): v81's past-count
  // re-picks, v85's size set-aside mark, and a walk that would end with nothing delivers the best proven release it held back.
  all_content_verified_selection_v86: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1 },
  // v87 (assigned by the coordinator, 2026-11-03): v86 with v78's tracker retirement: anidex.moe, open.acgnxtracker.com and
  // exodus.desync.com are never asked (seederScrape.js), receipts recorded before still name them and replay.
  all_content_verified_selection_v87: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2 },
  // v82 (at-parent-filing; assigned by the coordinator): v77 where Anime Tosho's row against a package of several videos is no
  // reason to skip the lone named file: the package proved again with that file selected says whether the row stands.
  all_content_verified_selection_v82: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, scrapeTrackerRetirements: 1, catalogPackSearch: true },
  // v89 (assigned by the coordinator): v86 with v82's change: a package Anime Tosho files under another work is no reason to
  // skip its lone named file (candidateInspection.js `loneNamedFile`); the package proved again with that file selected decides.
  all_content_verified_selection_v89: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1, catalogPackSearch: true },
  // v90 (combined, assigned by the coordinator): v86's walk and flags with v80's file proof (an extra's own episode title in its
  // franchise's package, a film's place after its kind word).
  all_content_verified_selection_v90: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1, extraFileProof: true },
  // v84 (dead-swarm-usenet; assigned by the coordinator): v77's walk and screen, then the owner's ameNZB after a walk and a screen
  // that delivered nothing (scripts/strict-usenet-fallback.mjs, screen nzb-fallback-v2-files-nzb-unknown-swarm-amenzb-v1).
  all_content_verified_selection_v84: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, scrapeTrackerRetirements: 1 },
  // v91 (assigned by the coordinator): v86's walk and screen, then v84's ameNZB stage after a walk and a screen that
  // delivered nothing. 2026-11-03.
  all_content_verified_selection_v91: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1 },
  // v93 (bundle, assigned by the coordinator, 2026-11-03): v86's walk and flags with every lever gated since: v78's tracker
  // retirement (two retirements in force, as v87), v82's lone named file past Anime Tosho's row (v89), v80's extra file proof
  // (v90), v84's ameNZB stage (v91; strict-usenet-fallback.js) and v83's identity fixes (v92). v80's, v82's and v83's code runs
  // for the app and the probe; their flags set the replay's inspection era (inspectionEra.js).
  all_content_verified_selection_v93: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true },
  // v94 (continuity order; assigned by the coordinator, 2026-11-03): v93 where AutoGrab ranks by the continuity order
  // (`continuityOrder`): SeaDex, pinned group, line coverage, named before no name, span fit, size order, whole entry, known
  // before named (sortEngine.js `compareStandingOrder`), the walk's hold and set-aside rules on the same order, and the group
  // rules of 2026-11-03 (owner-named known groups, release tags as no name, the group after a tag; knownGroup.js). Every
  // older profile replays with the rules it ran (`legacyStanding`).
  all_content_verified_selection_v94: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true },
  // v95 (assigned by the coordinator): v94 where an own title that is only a kind word is no name of the work (picker title gate,
  // parent-slot file proof name checks; `kindWordNoName` sets the replay era, inspectionEra.js). 2026-11-03.
  all_content_verified_selection_v95: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true, kindWordNoName: true },
  // v96 (known groups by evidence; assigned by the coordinator, owner-signed-off 2026-11-03): v95 where a group is known by its
  // record too (`knownByEvidence`: SeaDex, Nyaa-trusted, track record, Blu-ray encoder; knownGroupEvidence.js), and a fansub is its
  // own category, standing level with known (knownGroup.js `groupCategory`). Every profile without the flag replays with the
  // record-only groups as named (`withoutKnownEvidence`).
  all_content_verified_selection_v96: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true, kindWordNoName: true, knownByEvidence: true },
  // v97 (the pack rule; assigned by the coordinator, owner 2026-11-03: "it could and should have done that becuase we are picking
  // only one file from the pack"): v96 where a pack holding the target is never set back for its size or span (`packHoldsTarget`):
  // only a span holding another work or season stays behind, a pack holding more than the target whose size per episode is a
  // guess counts as in band, and a phrase the parser took for the group names nobody (sortEngine.js `compareStandingOrder`,
  // knownGroup.js `groupStatedInTitle`). Every profile without the flag replays with the old span and size rules (`spanBySize`).
  all_content_verified_selection_v97: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true, kindWordNoName: true, knownByEvidence: true, packHoldsTarget: true },
  // v98 (viewing rows; assigned by the coordinator, owner answers 2026-11-03): v97 where the score adds Uncensored, Hardsub and
  // Dub only (`viewingFactors`; sortEngine.js `viewingFactorRows`, viewingFactors.js), Chapters off (weight 0), no subtitle-language
  // row. Every profile without the flag replays without the viewing rows (`withoutViewingFactors`) and its canonical settings
  // leave their weights out.
  all_content_verified_selection_v98: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 2, extraFileProof: true, catalogPackSearch: true, identityFixes: true, continuityOrder: true, kindWordNoName: true, knownByEvidence: true, packHoldsTarget: true, viewingFactors: true },
  // v83 (identity-fixes; assigned by the coordinator): v77's walk where a later part numbers on within its season, an own
  // title's `&` word matches its joined spelling, a later installment learns no AniDB id from AnimeTosho's title vote, and a
  // sukebei-routed show asks nyaa once sukebei finds nothing acceptable (final-run identity NOT PASS, 2026-11-02).
  all_content_verified_selection_v83: { version: 'verified-selection-v20', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, scrapeTrackerRetirements: 1, identityFixes: true },
  // v92 (assigned by the coordinator): v86's walk and flags with v83's identity fixes (picker and listing verifier code,
  // `identityFixes` sets their replay era, inspectionEra.js): held return, past-count re-picks last, size set-aside mark. 2026-11-03.
  all_content_verified_selection_v92: { version: 'verified-selection-v21', maxAttempts: 15, seederScrapes: true, availabilityContinuation: true, oversizeFallback: true, nyaaExistence: true,
    announceScrape: true, privateTracker: true, maxPreflightRefusals: 8, confirmListingZeros: true, binarySizeBands: true, selectedFilesSize: true, answerDriven: true,
    unprovenUnusable: true, holdExpiresAfterOne: true, usenetFallback: true, oversizeWalk: true, confirmListingZerosPublic: true, provenOversizeReturn: true,
    sizeOrdersOnly: true, megabyteSizeBands: true, hashExistence: true, uncountedStands: true, holdEveryWeaker: true, usenetNzbRead: true, unknownSwarmUsenet: true, healthOverSize: true, trackerDeadline: true,
    leadPassesRecorded: true, pastCountLast: true, sizeSetAsideMark: true, heldReturn: true, scrapeTrackerRetirements: 1, identityFixes: true }
})
/** Score weights a profile introduced: a row recorded under an older profile ran without them (v94: Fansub, Surround). */
const WEIGHTS_SINCE_CONTINUITY_ORDER = Object.freeze(['fansub', 'surround'])
/** The viewing rows' weights (`viewingFactors`): a row recorded under a profile without the flag ran without them. */
const WEIGHTS_SINCE_VIEWING_FACTORS = Object.freeze(['uncensored', 'chapters', 'hardsub', 'dubOnly'])

const profileNyaaExistence = profileVersion => VERIFIED_DELIVERY_PROFILES[profileVersion]?.nyaaExistence === true
const profileOversizeFallback = profileVersion => VERIFIED_DELIVERY_PROFILES[profileVersion]?.oversizeFallback === true
const profileConfirmsListingZeros = profileVersion => VERIFIED_DELIVERY_PROFILES[profileVersion]?.confirmListingZeros === true
const profileConfirmsListingZerosPublic = profileVersion => VERIFIED_DELIVERY_PROFILES[profileVersion]?.confirmListingZerosPublic === true
/**
 * The size policy a profile's picker ran under: its band units (decimal before v13), whether packs
 * were judged by their selected files, and whether oversized rows the walk settles by their files were
 * ranked (v23). Every picker replay of the profile passes exactly this.
 */
const profilePickerSize = profileVersion => {
  const profile = VERIFIED_DELIVERY_PROFILES[profileVersion]
  return { sizeBandUnits: profile?.megabyteSizeBands === true ? 'megabytes' : profile?.binarySizeBands === true ? 'binary' : 'decimal',
    packSizeBySelectedFiles: profile?.selectedFilesSize === true,
    ...(profile?.oversizeWalk === true ? { oversizeWalkProof: true } : {}),
    // v34: size only orders the pool (pick.js `sizeOrdersOnly`).
    ...(profile?.sizeOrdersOnly === true ? { sizeOrdersOnly: true } : {}),
    // v24: the picker's zeros are asked again on the public trackers; it rides with the size policy to every picker replay.
    ...(profile?.confirmListingZerosPublic === true ? { confirmListingZerosPublic: true } : {}),
    // v76: the picker records both id-lead passes' receipts, so every replay of it serves them to one call; it rides along too.
    ...(profile?.leadPassesRecorded === true ? { leadPassesRecorded: true } : {}),
    // v85: the walk's and the NZB screen's size set-aside mark (the Usenet replay's ledger is built from this policy).
    ...(profile?.sizeSetAsideMark === true ? { sizeSetAsideMark: true } : {}),
    // Every profile before v94 (`continuityOrder`) ranks and holds by the standing and group rules it ran (pick.js `legacyStanding`).
    ...(profile?.continuityOrder === true ? {} : { legacyStanding: true }),
    // Every profile before `knownByEvidence` ranks without the groups known only by their record (pick.js `withoutKnownEvidence`).
    ...(profile?.knownByEvidence === true ? {} : { withoutKnownEvidence: true }),
    // Every profile before `packHoldsTarget` ranks a pack by its span and whole size (pick.js `spanBySize`).
    ...(profile?.packHoldsTarget === true ? {} : { spanBySize: true }),
    // Every profile before `viewingFactors` scores without the viewing rows (pick.js `withoutViewingFactors`).
    ...(profile?.viewingFactors === true ? {} : { withoutViewingFactors: true }) }
}
/** Tracker receipts bound to the raw torrent they were taken for (v3: one opentrackr exchange; v4: every announced public tracker). */
const torrentBoundReceipt = receipt => receipt?.version === OPENTRACKR_SCRAPE_VERSION || receipt?.version === ANNOUNCE_SCRAPE_VERSION
const supportedStrictProfile = value => value === STRICT_AUTOGRAB_PROFILE_VERSION || Object.hasOwn(VERIFIED_DELIVERY_PROFILES, value)
const STRICT_AUTOGRAB_LEDGER = 'neutral'
const STRICT_AUTOGRAB_REPLAY_VERSION = 'strict-autograb-replay-v8'
/** v10 is v9's request set without Tokyo Toshokan, which is no longer a source. */
const STRICT_AUTOGRAB_TRANSPORT_VERSION = 'strict-autograb-transport-v10'
const V9_STRICT_AUTOGRAB_TRANSPORT_VERSION = 'strict-autograb-transport-v9'
/** Every profile up to v8 was recorded with transport v8, v9 with v9, v10 with v10. */
const LEGACY_STRICT_AUTOGRAB_TRANSPORT_VERSION = 'strict-autograb-transport-v8'
const SUPPORTED_STRICT_TRANSPORT_VERSIONS = new Set([
  LEGACY_STRICT_AUTOGRAB_TRANSPORT_VERSION, V9_STRICT_AUTOGRAB_TRANSPORT_VERSION, STRICT_AUTOGRAB_TRANSPORT_VERSION,
  STRICT_AUTOGRAB_TRANSPORT_V11
])
const PROFILE_TRANSPORT_VERSIONS = Object.freeze({
  all_content_verified_selection_v9: V9_STRICT_AUTOGRAB_TRANSPORT_VERSION,
  all_content_verified_selection_v10: STRICT_AUTOGRAB_TRANSPORT_VERSION,
  all_content_verified_selection_v11: STRICT_AUTOGRAB_TRANSPORT_VERSION,
  all_content_verified_selection_v12: STRICT_AUTOGRAB_TRANSPORT_VERSION,
  all_content_verified_selection_v13: STRICT_AUTOGRAB_TRANSPORT_VERSION,
  all_content_verified_selection_v14: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v15: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v16: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v17: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v18: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v23: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v24: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v28: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v36: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v34: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v30: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v43: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v44: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v46: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v35: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v47: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v41: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v52: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v37: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v59: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v40: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v49: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v60: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v50: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v62: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v42: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v54: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v48: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v61: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v63: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v38: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v53: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v64: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v65: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v66: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v69: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v67: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v68: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v73: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v74: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v75: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v76: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v77: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v78: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v80: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v79: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v81: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v85: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v86: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v87: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v82: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v89: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v90: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v84: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v91: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v93: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v94: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v95: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v96: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v97: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v98: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v83: STRICT_AUTOGRAB_TRANSPORT_V11,
  all_content_verified_selection_v92: STRICT_AUTOGRAB_TRANSPORT_V11
})
const transportVersionForProfile = profileVersion =>
  PROFILE_TRANSPORT_VERSIONS[profileVersion] || LEGACY_STRICT_AUTOGRAB_TRANSPORT_VERSION
/**
 * Transport v9's routes and rules — the NyaaCacheV2 error fallback, the Torznab route, the
 * Anime Tosho host breakers, the nyaa host deadline — hold unchanged in v10.
 */
const transportHasV9Routes = version =>
  version === V9_STRICT_AUTOGRAB_TRANSPORT_VERSION || version === STRICT_AUTOGRAB_TRANSPORT_VERSION
/**
 * Transport v11 (answer-driven) keeps v9's hosts and request set (nyaa.si, Anime Tosho NEW with its
 * Torznab route, no `.org` archive, no Tokyo Toshokan) but none of its time- or history-driven rules:
 * no NyaaCacheV2 fallback, no host deadline, no breaker. Every request carries the served policy.
 */
const transportIsAnswerDriven = version => version === STRICT_AUTOGRAB_TRANSPORT_V11
/** v9's hosts and routes, with or without v9's fallback rules. */
const transportHasV9Hosts = version => transportHasV9Routes(version) || transportIsAnswerDriven(version)
/**
 * Search hosts removed from the app, with the transports that still asked them. A trace
 * recorded by one of those replays its requests and rows as recorded (and is named in the
 * report's diagnostics); any later trace that still names the host is invalid evidence.
 * Tokyo Toshokan went in v10: Anime Tosho NEW mirrors its anime uploads, and its zero-result
 * answer (a broken `</channel></rss>` body) read as a source failure that deferred entries.
 */
const REMOVED_SEARCH_HOSTS = Object.freeze({
  tokyotosho: {
    transportMethod: 'searchTokyoTosho',
    recordedBy: new Set([LEGACY_STRICT_AUTOGRAB_TRANSPORT_VERSION, V9_STRICT_AUTOGRAB_TRANSPORT_VERSION])
  }
})
const removedSearchHost = request => Object.entries(REMOVED_SEARCH_HOSTS).find(([host, removed]) =>
  request?.host === host || request?.transportMethod === removed.transportMethod)?.[0] || null
const hostRemovedFromTransport = (host, version) =>
  Object.hasOwn(REMOVED_SEARCH_HOSTS, host) && !REMOVED_SEARCH_HOSTS[host].recordedBy.has(version)
/** Any `animetosho.org` host: the frozen archive (`animetosho.org/feed/json`, earlier `feed.animetosho.org/json`). */
const isAnimetoshoArchiveUrl = rawUrl => {
  try {
    const host = new URL(String(rawUrl)).hostname.toLowerCase()
    return host === 'animetosho.org' || host.endsWith('.animetosho.org')
  } catch {
    return false
  }
}
/**
 * Search routes removed from a host the app still asks, with the transports that still asked
 * them. Like REMOVED_SEARCH_HOSTS, a trace recorded by one of those replays as recorded and
 * is named in the diagnostics; a later trace naming the route is already refused by the
 * route rules (`transport_animetosho_url_invalid`, `transport_skip_reason_invalid`).
 *
 * The `.org` archive went in transport v9. Its rows carried host `animetosho` and merged by
 * hash with Anime Tosho NEW's, and the transport keeps response digests, not content, so a
 * delivered release cannot be traced to the archive's answer alone: a row that asked the
 * archive and delivered an Anime Tosho release (`selectionHost`) is listed as one the archive
 * may have supplied. A year-gate skip asked nothing and added nothing, so it is not counted.
 */
const REMOVED_SEARCH_ROUTES = Object.freeze({
  animetosho_archive: {
    recordedBy: new Set([LEGACY_STRICT_AUTOGRAB_TRANSPORT_VERSION]),
    selectionHost: 'animetosho',
    /** @param {any} request */
    matches: request => request?.transportMethod === 'searchAnimetosho' && !request?.skipped &&
      (request?.request?.payload?.route === 'archive' || isAnimetoshoArchiveUrl(request?.url))
  }
})
/** Source-health rules per transport: v2 (transport v9 and v10) adds breaker skips and cache recoveries. */
const LEGACY_STRICT_SOURCE_HEALTH_VERSION = 'strict-search-source-health-v1'
const STRICT_SOURCE_HEALTH_VERSION = 'strict-search-source-health-v2'
const sourceHealthVersionForTransport = version => transportIsAnswerDriven(version)
  ? STRICT_SOURCE_HEALTH_V3
  : transportHasV9Routes(version) ? STRICT_SOURCE_HEALTH_VERSION : LEGACY_STRICT_SOURCE_HEALTH_VERSION
const STRICT_RUNTIME_INPUTS_VERSION = 'strict_runtime_inputs_v2'
const STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES = 12 * 1024 * 1024
const STRICT_CASCADE_PICKER = 'cascadeSearch+pickAcceptableRelease'
const RETRYABLE_METADATA_FAILURE_STATUS = 'unproven_metadata_failure'
const STRICT_CANDIDATE_POOL_VERSION = 'strict-candidate-pool-v3'
const STRICT_CANDIDATE_POOL_FIELDS_V2 = [
  'title', 'name', 'link', 'guid', 'infoHash', 'infoHashV1', 'host', 'kind',
  'trusted', 'trustLevel', 'remake', 'seeders', 'leechers', 'size', 'sizeIsPerFile',
  'pubDate', 'date', 'isBatch', 'videoResolution', 'fallbackLanguage', 'languageLabel',
  'seadex', 'seadexBest', 'releaseGroup', 'episodeAddressed', 'sourceAnilistId',
  'toshoUrl', 'nyaaUrl', 'nzbUrl', 'mirrors', 'queryRoles', 'sourceFiles', 'fileIdx',
  'fileIdxPath', 'fileIdxSource', 'fileIdxConflict'
]
/**
 * Each pool projection a probe may carry. v3 adds `idLead` (a row only an id lead found: the parent's AniDB id, the release index),
 * which the picker takes from only after the listed rows give nothing, so a replayed pick reads it as the probe's did. A v2 pool
 * predates id leads: none of its rows is one.
 */
const STRICT_CANDIDATE_POOL_FIELDS_BY_VERSION = {
  'strict-candidate-pool-v2': STRICT_CANDIDATE_POOL_FIELDS_V2,
  [STRICT_CANDIDATE_POOL_VERSION]: [...STRICT_CANDIDATE_POOL_FIELDS_V2, 'idLead']
}
const SHORT_TITLE_YEARS_RELATIVE_PATH = '.local/downloads/cyndninja-coverage/short-title-years.json'
const STRICT_GROUP_AFFINITY_STORAGE_KEY = 'shiru:lastGroupByMedia'
const STRICT_RELATIONS_STORAGE_KEY = 'seasonalAnimeRelations'
const STRICT_RUNTIME_CACHE_POLICY = 'per_entry_with_pinned_relations_raw_source_v2'
const STRICT_RUNTIME_CACHE_RECEIPT_VERSION = 'strict-runtime-cache-v3'
/**
 * v8 (transport v9 and v10): Anime Tosho rows name their nyaa listing (`nyaaUrl`, from `nyaa_id` /
 * `nyaa_subdom`), so an exact-hash lookup's metadata inventory also carries nyaa's own
 * `/download/<id>.torrent`. v7 receipts were recorded by the mapper without that field and
 * replay against it.
 */
const SELECTED_TORRENT_METADATA_VERSION = 'selected-torrent-metadata-v8'
const LEGACY_SELECTED_TORRENT_METADATA_VERSION = 'selected-torrent-metadata-v7'
const metadataVersionForTransport = version => transportHasV9Hosts(version)
  ? SELECTED_TORRENT_METADATA_VERSION : LEGACY_SELECTED_TORRENT_METADATA_VERSION
const SELECTED_TORRENT_LOOKUP_EVIDENCE_VERSION = 'selected-torrent-metadata-lookup-evidence-v1'
const TORRENT_METADATA_RESOLVER_BUDGET_MS = 45_000
const METADATA_RESOLVER_DEADLINE_REASON = 'metadata_resolver_deadline_exhausted'
const ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS = 8
const TORRENT_METADATA_MAX_DIRECT_URLS = 16
const TORRENT_METADATA_HTTP_RETRIES = 2
const TORRENT_METADATA_RETRY_DELAY_MS = 400
const SEADEX_ENTRIES_ENDPOINT = 'https://releases.moe/api/collections/entries/records'
const STRICT_RUNTIME_CACHE_RESETS = [
  'host_breakers',
  'seadex_memory',
  'relations_memory_and_local_storage_then_pinned_snapshot',
  'curated_size_memory',
  'fansub_tier_committed_seed_and_local_storage'
]
const STRICT_CATALOG_STRESS_WORKLOAD = {
  kind: 'synthetic_catalog_stress',
  targetEpisode: 1,
  listState: 'planning_progress_zero',
  latestAired: 'declared_episode_count_or_one',
  queueEligibility: 'not_evaluated',
  cascade: 'serial_non_modal',
  content: 'all_including_hentai'
}

const REPORT_MAX_WORKERS = 32
const REPORT_WORKER_FLAG = '--report-worker'

/** Independent replay of the producer's bounded retry classification. */
function selectedMetadataFailureIsTransient (fileRecord) {
  if (!fileRecord || fileRecord.manifest || fileRecord.fetchStatus === 'fetched') return false
  const reason = String(fileRecord.fetchReason || '')
  if (reason === METADATA_RESOLVER_DEADLINE_REASON) return true
  if (reason === 'magnet_metadata_timeout' || reason === 'magnet_metadata_timeout_no_peers') return true
  if (fileRecord.source !== 'magnet_metadata' || fileRecord.fetchStatus !== 'unavailable') return false
  if (
    !reason ||
    reason === 'candidate_infohash_unavailable' ||
    reason === 'magnet_metadata_too_small' ||
    reason === 'torrent_metadata_too_large' ||
    reason === 'torrent_infohash_mismatch' ||
    reason.startsWith('webtorrent_unavailable:')
  ) return false
  return true
}

function parseArgs (argv) {
  const out = {
    dir: '',
    library: '',
    expect: null,
    out: '',
    readOnly: false,
    idsFile: '',
    format: null,
    // Diagnostic-only acceleration for repeated offline reads. This skips the global
    // corpus root seal while retaining receipts for every file actually read. It can
    // never produce a frozen/strict certificate.
    fastRead: false,
    // A READY certificate describes the current checkout by default. Historical corpora can
    // still be inspected explicitly, but that diagnostic mode is never allowed to certify.
    requireCurrentSource: true,
    allowStaleSource: false,
    currentSourceExplicit: false,
    // User/year libraries share the certified entry schema but have no ranked MAL source
    // universe.  Top-MAL launchers opt into this stronger, exhaustive partition contract.
    requireMalUniverse: false,
    // Processes for the per-row replay (`--workers N`): 1 is the single-process report; above
    // 1 the rows' replay computations run in N child processes and this process merges them in
    // row order (see "Parallel replay" below). The published report is the same either way.
    workers: 1,
    // Internal: this process is one of those children (set only by the report itself).
    reportWorker: false
  }
  const valueAfter = (flag, index) => {
    if (index + 1 >= argv.length || String(argv[index + 1]).startsWith('--')) {
      throw new Error(`${flag} requires a value`)
    }
    return argv[index + 1]
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dir') {
      out.dir = path.resolve(valueAfter(arg, i))
      i++
    } else if (arg === '--library') {
      out.library = path.resolve(valueAfter(arg, i))
      i++
    } else if (arg === '--out') {
      out.out = path.resolve(valueAfter(arg, i))
      i++
    } else if (arg === '--expect') {
      const raw = valueAfter(arg, i)
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0) {
        throw new Error('--expect requires a positive integer')
      }
      out.expect = Number(raw)
      i++
    }
    else if (arg === '--require-current-source') {
      out.requireCurrentSource = true
      out.currentSourceExplicit = true
    } else if (arg === '--allow-stale-source') {
      out.requireCurrentSource = false
      out.allowStaleSource = true
    }
    else if (arg === '--read-only') out.readOnly = true
    else if (arg === '--fast-read') out.fastRead = true
    else if (arg === '--ids-file') { out.idsFile = path.resolve(valueAfter(arg, i)); i++ }
    else if (arg === '--format') {
      out.format = valueAfter(arg, i).toUpperCase(); i++
      if (out.format !== 'TV') throw new Error('Only --format TV is supported for the current remediation cohort')
    }
    else if (arg === '--require-mal-universe') out.requireMalUniverse = true
    else if (arg === '--workers') {
      const raw = valueAfter(arg, i)
      if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > REPORT_MAX_WORKERS) {
        throw new Error(`--workers requires an integer from 1 to ${REPORT_MAX_WORKERS}`)
      }
      out.workers = Number(raw)
      i++
    }
    else if (arg === REPORT_WORKER_FLAG) out.reportWorker = true
    // Read at load (RELEASE_INDEX_MODE), so the replay workers, started with the same arguments, read it too.
    else if (arg === WITH_RELEASE_INDEX_FLAG) out.withReleaseIndex = true
    else throw new Error(`Unknown argument: ${arg}`)
  }
  if (!out.dir) throw new Error('usage: --dir <benchmark directory> [--library <path>] [--require-mal-universe --expect N] [--allow-stale-source]')
  if (out.allowStaleSource && out.currentSourceExplicit) {
    throw new Error('--allow-stale-source and --require-current-source are mutually exclusive')
  }
  if (out.requireMalUniverse && out.expect == null) {
    throw new Error('--expect N is required with --require-mal-universe')
  }
  if (out.fastRead && (!out.readOnly || !out.allowStaleSource)) {
    throw new Error('--fast-read requires --read-only --allow-stale-source')
  }
  if (out.reportWorker && typeof process.send !== 'function') {
    throw new Error(`${REPORT_WORKER_FLAG} is internal: only the report starts its own replay workers`)
  }
  delete out.currentSourceExplicit
  return out
}

function sha256 (value) {
  return createHash('sha256').update(value).digest('hex')
}

// Every byte the report reads directly is pinned until publish. The corpus lock excludes
// cooperating writers; this receipt also fails closed on an accidental or rogue mutation.
const reportReadReceipts = new Map()
// A replay worker (--workers) also lists every sealed read of the row it is replaying, so the
// merging process pins the same bytes as if it had read them itself.
/** @type {Array<[string, number, string]> | null} */
let replayWorkerReadLog = null

/** Record a read receipt; a second read of the same file with other bytes fails the report. */
function pinReportRead (absolute, receipt) {
  const prior = reportReadReceipts.get(absolute)
  if (prior && (prior.bytes !== receipt.bytes || prior.sha256 !== receipt.sha256)) {
    throw new Error(`report_input_changed_during_generation:${absolute}`)
  }
  reportReadReceipts.set(absolute, receipt)
  if (replayWorkerReadLog) replayWorkerReadLog.push([absolute, receipt.bytes, receipt.sha256])
}

function sealedReadFile (file, encoding = null) {
  const absolute = path.resolve(file)
  const bytes = fs.readFileSync(absolute)
  pinReportRead(absolute, { bytes: bytes.byteLength, sha256: sha256(bytes) })
  return encoding ? bytes.toString(encoding) : bytes
}

function sha256File (file) {
  return sha256(sealedReadFile(file))
}

function jsonSha256 (value) {
  if (value === undefined) return null
  try { return sha256(JSON.stringify(value)) } catch { return null }
}

function resolveLibrary (dir, supplied) {
  if (supplied) return supplied
  const candidates = fs.readdirSync(dir)
    .filter((file) => /^library-.*\.json$/i.test(file))
    .map((file) => path.join(dir, file))
  if (candidates.length !== 1) {
    throw new Error(`expected exactly one library-*.json under ${dir}; pass --library explicitly`)
  }
  return candidates[0]
}

function readJson (file) {
  // An --ids-file written by Windows PowerShell 5.1 starts with a UTF-8 BOM.
  return parseJsonBytes(sealedReadFile(file, 'utf8'))
}

function acquireReportDirectoryLease (dir) {
  const progressDir = path.resolve(dir)
  fs.mkdirSync(progressDir, { recursive: true })
  const lockPath = path.join(progressDir, 'benchmark-launch.lock')
  const inheritedToken = String(process.env.SHIRU_BENCHMARK_LAUNCH_TOKEN || '')
  if (fs.existsSync(lockPath)) {
    let lock
    try { lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) } catch {}
    if (lock?.version !== 'benchmark-launch-lock-v1' || lock?.owner !== 'benchmark_job' ||
        lock?.progressDir !== progressDir || !inheritedToken || lock?.token !== inheritedToken) {
      throw new Error(`Benchmark report refused: another directory launch lease exists at ${lockPath}`)
    }
    return { lockPath, owned: false, release () {} }
  }

  const token = sha256(`${process.pid}:${Date.now()}:${Math.random()}:${progressDir}`)
  const payload = {
    version: 'benchmark-launch-lock-v1',
    token,
    pid: process.pid,
    progressDir,
    startedAt: new Date().toISOString(),
    owner: 'verification_report',
    resetRequested: false
  }
  let descriptor
  try {
    descriptor = fs.openSync(lockPath, 'wx')
  } catch (error) {
    if (error?.code === 'EEXIST') {
      throw new Error(`Benchmark report refused: directory launch lease raced at ${lockPath}`)
    }
    throw error
  }
  try {
    fs.writeFileSync(descriptor, `${JSON.stringify(payload)}\n`)
    fs.fsyncSync(descriptor)
  } catch (error) {
    try { fs.closeSync(descriptor) } catch {}
    try { fs.unlinkSync(lockPath) } catch {}
    throw error
  }
  fs.closeSync(descriptor)
  let released = false
  return {
    lockPath,
    owned: true,
    release () {
      if (released) return
      released = true
      try {
        const current = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
        if (current?.owner === 'verification_report' && current?.token === token) fs.unlinkSync(lockPath)
      } catch {}
    }
  }
}

function reportCorpusRootSeal (dir, libraryPath, outPath) {
  const rootDir = path.resolve(dir)
  const excluded = outPath ? path.resolve(outPath) : null
  const paths = new Set([path.resolve(libraryPath)])
  const addIfFile = (file) => {
    const absolute = path.resolve(file)
    if (absolute !== excluded && fs.existsSync(absolute) && fs.statSync(absolute).isFile()) paths.add(absolute)
  }
  for (const name of fs.readdirSync(rootDir)) {
    if (/^library-.*\.json$/i.test(name) || /^probe-.*\.json$/i.test(name) ||
        name === 'benchmark-manifest.json' || name === 'benchmark-subset.json' || name === 'entries.jsonl') {
      addIfFile(path.join(rootDir, name))
    }
  }
  // The relations loader reads this shared artifact internally. Other selected-torrent and
  // lookup evidence is read through sealedReadFile below, so it is tracked on demand instead
  // of hashing an unrelated cache containing thousands of files twice per report.
  const relationsRoot = path.join(rootDir, ...STRICT_RELATIONS_ARTIFACT_DIRECTORY.split('/'))
  const walkRelations = (current) => {
    if (!fs.existsSync(current)) return
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name)
      if (entry.isDirectory()) walkRelations(target)
      else if (entry.isFile()) addIfFile(target)
    }
  }
  walkRelations(relationsRoot)
  const ordered = [...paths].sort()
  reportProgress('sealing', { files: ordered.length, completed: 0 }, true)
  const seals = ordered.map((file, index) => {
    const seal = streamedFileSeal(file)
    reportProgress('sealing', { files: ordered.length, completed: index + 1 })
    return seal
  })
  reportProgress('sealed', { files: seals.length }, true)
  return seals
}

function assertReportInputsUnchanged (initialCorpusSeal, dir, libraryPath, outPath, lockReceipts) {
  if (initialCorpusSeal) {
    const currentCorpusSeal = reportCorpusRootSeal(dir, libraryPath, outPath)
    if (JSON.stringify(currentCorpusSeal) !== JSON.stringify(initialCorpusSeal)) {
      throw new Error('report_corpus_changed_during_generation')
    }
  }
  for (const [file, receipt] of reportReadReceipts) {
    if (!fs.existsSync(file)) throw new Error(`report_input_removed_during_generation:${file}`)
    const bytes = fs.readFileSync(file)
    if (bytes.byteLength !== receipt.bytes || sha256(bytes) !== receipt.sha256) {
      throw new Error(`report_input_changed_during_generation:${file}`)
    }
  }
  for (const lockReceipt of lockReceipts) {
    if (!fs.existsSync(lockReceipt.path)) throw new Error('report_corpus_lock_lost_before_publish')
    const lockBytes = fs.readFileSync(lockReceipt.path)
    if (lockBytes.byteLength !== lockReceipt.bytes || sha256(lockBytes) !== lockReceipt.sha256) {
      throw new Error('report_corpus_lock_changed_before_publish')
    }
  }
}

function atomicWriteJson (file, json) {
  const absolute = path.resolve(file)
  fs.mkdirSync(path.dirname(absolute), { recursive: true })
  const staged = path.join(
    path.dirname(absolute),
    `.${path.basename(absolute)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  )
  let descriptor = null
  try {
    descriptor = fs.openSync(staged, 'wx')
    fs.writeFileSync(descriptor, json)
    fs.fsyncSync(descriptor)
    fs.closeSync(descriptor)
    descriptor = null
    fs.renameSync(staged, absolute)
  } catch (error) {
    if (descriptor != null) {
      try { fs.closeSync(descriptor) } catch {}
    }
    try { fs.unlinkSync(staged) } catch {}
    throw error
  }
}

function gitOutput (args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

/**
 * --workers: the code this process runs, as the bytes on disk right after its imports. Every
 * local module reachable from this script by its static and literal dynamic imports (relative
 * and `@/` specifiers), plus every file the run manifest lists as the run's source
 * (sources.files), each by sha256, and the checkout's git HEAD and whether it is clean. The
 * report and each of its replay workers take it at start and must agree
 * (report_worker_source_changed): a worker never replays with code other than what its parent
 * loaded, which brings the window back to the single-process report's, between its imports
 * and this digest.
 * @param {string} dir
 */
function reportLoadedCodeDigest (dir) {
  const files = new Map()
  const importPattern = /\b(?:import|export)\s*(?:[\w$*{}\s,]*?\sfrom\s*)?['"]([^'"\n]+)['"]|\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g
  const queue = [fileURLToPath(import.meta.url)]
  const visit = (file, parse) => {
    if (files.has(file)) return
    let bytes = null
    try { bytes = fs.readFileSync(file) } catch {}
    files.set(file, bytes ? sha256(bytes) : 'missing')
    if (!parse || !bytes || !/\.(?:m?js|cjs)$/i.test(file)) return
    for (const match of bytes.toString('utf8').matchAll(importPattern)) {
      const specifier = match[1] || match[2]
      let target = null
      if (specifier.startsWith('./') || specifier.startsWith('../')) target = path.resolve(path.dirname(file), specifier)
      else if (specifier.startsWith('@/')) target = path.resolve(root, 'common', ...specifier.slice(2).split('/'))
      if (target && target.startsWith(`${root}${path.sep}`) && !target.includes(`${path.sep}node_modules${path.sep}`)) queue.push(target)
    }
  }
  while (queue.length) visit(queue.pop(), true)
  let manifestSha256 = null
  try {
    const bytes = fs.readFileSync(path.join(dir, 'benchmark-manifest.json'))
    manifestSha256 = sha256(bytes)
    const listed = parseJsonBytes(bytes.toString('utf8'))?.sources?.files
    for (const file of Array.isArray(listed) ? listed : []) {
      const relative = String(file?.path || '').replace(/\\/g, '/')
      if (!relative || path.isAbsolute(relative) || relative.split('/').some((part) => !part || part === '.' || part === '..')) continue
      visit(path.resolve(root, ...relative.split('/')), false)
    }
  } catch {}
  const hash = createHash('sha256')
  for (const file of [...files.keys()].sort()) hash.update(`${path.relative(root, file)}\0${files.get(file)}\0`)
  // Whether the checkout is clean, not its raw status: the code itself is bound by the digest,
  // and the parent's own outputs beside the corpus must not tell the two processes apart.
  const gitStatus = gitOutput(['status', '--porcelain=v1'])
  return {
    sha256: hash.digest('hex'),
    files: files.size,
    manifestSha256,
    gitHead: gitOutput(['rev-parse', 'HEAD']),
    gitClean: gitStatus == null ? null : gitStatus === ''
  }
}

/**
 * Validate the audit's frozen source manifest against the checkout generating this report.
 * Current-source validation is the certification default: a report about the current searcher
 * must not use results generated by a different matcher/runtime. `--allow-stale-source` keeps
 * archival inspection available, but that diagnostic mode can never produce READY.
 */
function currentSourceProvenanceIssues (dir, librarySha256) {
  const manifestPath = path.join(dir, 'benchmark-manifest.json')
  if (!fs.existsSync(manifestPath)) return { issues: ['missing_run_manifest'], manifest: null }
  let manifest
  try {
    manifest = readJson(manifestPath)
  } catch {
    return { issues: ['invalid_run_manifest'], manifest: null }
  }
  const issues = []
  const { fingerprint, createdAt, ...immutable } = manifest || {}
  if (!fingerprint || sha256(JSON.stringify(immutable)) !== fingerprint) issues.push('run_manifest_fingerprint_invalid')
  if (String(manifest?.library?.sha256 || '') !== String(librarySha256)) issues.push('run_manifest_library_mismatch')
  if (manifest?.scope !== BENCHMARK_SCOPE) issues.push('run_manifest_scope_mismatch')
  if (manifest?.targetBuilderVersion !== TARGET_BUILDER_VERSION) issues.push('run_manifest_target_builder_version_mismatch')
  if (manifest?.targetEvidenceVersion !== TARGET_EVIDENCE_VERSION) issues.push('run_manifest_target_evidence_version_mismatch')
  if (manifest?.strictAutograbDeliveryScope !== 'fresh_isolated_streamed_stage_v1') {
    issues.push('run_manifest_strict_delivery_scope_mismatch')
  }
  if (!supportedStrictProfile(manifest?.strictAutograbProfileVersion)) {
    issues.push('run_manifest_strict_profile_version_mismatch')
  }
  if (manifest?.strictAutograbReplayVersion !== STRICT_AUTOGRAB_REPLAY_VERSION) {
    issues.push('run_manifest_strict_replay_version_mismatch')
  }
  if (!SUPPORTED_STRICT_TRANSPORT_VERSIONS.has(manifest?.strictAutograbTransportVersion) ||
      manifest.strictAutograbTransportVersion !== transportVersionForProfile(manifest?.strictAutograbProfileVersion)) {
    issues.push('run_manifest_strict_transport_version_mismatch')
  }
  if (strictAutograbPolicyIssues(manifest?.strictAutograbPolicy).length) {
    issues.push('run_manifest_strict_policy_invalid')
  }
  const sources = manifest?.sources
  const shortTitleYears = sources?.shortTitleYears
  if (
    !sources?.cleanGitTree ||
    !String(sources?.gitHead || '').trim() ||
    !Array.isArray(sources.files) ||
    !sources.files.length ||
    String(sources?.sourceTreeSha256 || '') !== sha256(JSON.stringify(sources.files)) ||
    !shortTitleYears ||
    String(shortTitleYears.path || '').replace(/\\/g, '/') !== SHORT_TITLE_YEARS_RELATIVE_PATH ||
    typeof shortTitleYears.present !== 'boolean' ||
    (shortTitleYears.present && !/^[a-f0-9]{64}$/i.test(String(shortTitleYears.sha256 || ''))) ||
    (!shortTitleYears.present && shortTitleYears.sha256 != null)
  ) {
    issues.push('run_manifest_source_shape_invalid')
  } else {
    for (const file of sources.files) {
      const relative = String(file?.path || '').replace(/\\/g, '/')
      if (!relative || path.isAbsolute(relative) || relative.split('/').some((part) => !part || part === '.' || part === '..')) {
        issues.push('run_manifest_source_path_invalid')
        break
      }
      const absolute = path.resolve(root, ...relative.split('/'))
      if (!absolute.startsWith(`${root}${path.sep}`) || !fs.existsSync(absolute) || sha256File(absolute) !== file.sha256) {
        issues.push('run_manifest_source_mismatch')
        break
      }
    }
    const tableFiles = sources.files.filter((file) =>
      String(file?.path || '').replace(/\\/g, '/') === SHORT_TITLE_YEARS_RELATIVE_PATH
    )
    if (shortTitleYears.present) {
      const tablePath = path.resolve(root, ...SHORT_TITLE_YEARS_RELATIVE_PATH.split('/'))
      if (
        tableFiles.length !== 1 ||
        tableFiles[0].sha256 !== shortTitleYears.sha256 ||
        !fs.existsSync(tablePath) ||
        sha256File(tablePath) !== shortTitleYears.sha256
      ) {
        issues.push('run_manifest_short_title_years_source_mismatch')
      }
    } else if (tableFiles.length || fs.existsSync(path.resolve(root, ...SHORT_TITLE_YEARS_RELATIVE_PATH.split('/')))) {
      issues.push('run_manifest_short_title_years_source_mismatch')
    }
    if (gitOutput(['rev-parse', 'HEAD']) !== sources.gitHead) issues.push('run_manifest_git_head_mismatch')
    if (gitOutput(['status', '--porcelain=v1']) !== '') issues.push('run_manifest_worktree_dirty')
  }
  return { issues, manifest }
}

/**
 * A strict replay is a frozen run, not an assortment of independently useful probe rows.
 * Read this regardless of `--require-current-source`: the latter additionally asks whether
 * that frozen source still equals the current checkout.
 */
function strictRunManifestEvidence (dir, librarySha256, librarySchemaVersion) {
  const manifestPath = path.join(dir, 'benchmark-manifest.json')
  if (!fs.existsSync(manifestPath)) return { issues: ['missing_run_manifest'], manifest: null }
  let manifest
  try {
    manifest = readJson(manifestPath)
  } catch {
    return { issues: ['invalid_run_manifest'], manifest: null }
  }
  const issues = []
  const { fingerprint, createdAt, ...immutable } = manifest || {}
  if (!/^[a-f0-9]{64}$/i.test(String(fingerprint || '')) || sha256(JSON.stringify(immutable)) !== fingerprint) {
    issues.push('run_manifest_fingerprint_invalid')
  }
  if (manifest?.version !== 'benchmark-run-v9') issues.push('run_manifest_version_mismatch')
  if (Object.hasOwn(manifest, 'targetedScope')) {
    issues.push(...targetedScopeIssues(manifest.targetedScope, {
      library, librarySha256, ids: selectedIds, idsFileSha256: args.idsFile ? sha256File(args.idsFile) : null
    }))
    if (!args.requireMalUniverse || args.expect !== 10000 || args.format || benchmarkSubset) issues.push('targeted_scope_report_contract_invalid')
  }
  if (Object.prototype.hasOwnProperty.call(manifest || {}, 'mode')) issues.push('run_manifest_legacy_mode_present')
  if (manifest?.scope !== BENCHMARK_SCOPE) issues.push('run_manifest_scope_mismatch')
  if (manifest?.targetBuilderVersion !== TARGET_BUILDER_VERSION) issues.push('run_manifest_target_builder_version_mismatch')
  if (manifest?.targetEvidenceVersion !== TARGET_EVIDENCE_VERSION) issues.push('run_manifest_target_evidence_version_mismatch')
  if (manifest?.strictAutograbDeliveryScope !== 'fresh_isolated_streamed_stage_v1') {
    issues.push('run_manifest_strict_delivery_scope_mismatch')
  }
  if (!supportedStrictProfile(manifest?.strictAutograbProfileVersion)) {
    issues.push('run_manifest_strict_profile_version_mismatch')
  }
  if (manifest?.strictAutograbReplayVersion !== STRICT_AUTOGRAB_REPLAY_VERSION) {
    issues.push('run_manifest_strict_replay_version_mismatch')
  }
  if (!SUPPORTED_STRICT_TRANSPORT_VERSIONS.has(manifest?.strictAutograbTransportVersion) ||
      manifest.strictAutograbTransportVersion !== transportVersionForProfile(manifest?.strictAutograbProfileVersion)) {
    issues.push('run_manifest_strict_transport_version_mismatch')
  }
  if (strictAutograbPolicyIssues(manifest?.strictAutograbPolicy).length) {
    issues.push('run_manifest_strict_policy_invalid')
  }
  if (strictRuntimeClockIssues(manifest?.runtimeClock).length) {
    issues.push('run_manifest_runtime_clock_invalid')
  }
  if (String(manifest?.library?.sha256 || '') !== String(librarySha256)) issues.push('run_manifest_library_mismatch')
  if (String(manifest?.library?.schemaVersion || '') !== String(librarySchemaVersion || '')) {
    issues.push('run_manifest_library_schema_mismatch')
  }
  const subset = benchmarkSubset ? { version: benchmarkSubset.version, format: benchmarkSubset.format, sha256: benchmarkSubset.sha256,
    count: benchmarkSubset.count, sourceLibrarySha256: benchmarkSubset.sourceLibrarySha256 } : null
  if (JSON.stringify(manifest.subset ?? null) !== JSON.stringify(subset)) issues.push('run_manifest_subset_mismatch')
  return { issues, manifest }
}

function pct (n, d) {
  return d > 0 ? Number((100 * n / d).toFixed(3)) : null
}

function rate (numerator, denominator) {
  return {
    numerator,
    denominator,
    pct: numerator == null || denominator == null ? null : pct(numerator, denominator)
  }
}

function exclusionStatus (record) {
  const format = String(record?.format || record?.mediaFormat || '').toUpperCase()
  if (format === 'MUSIC') return 'unsupported_format_music'
  const status = String(record?.status || '').toLowerCase()
  const mediaStatus = String(record?.mediaStatus || '').toUpperCase()
  if (status === 'not_yet_released' || mediaStatus === 'NOT_YET_RELEASED') return 'not_yet_released'
  if (status === 'cancelled' || mediaStatus === 'CANCELLED') return 'cancelled'
  return null
}

function rankBand (rank) {
  if (!Number.isFinite(rank)) return 'unranked'
  if (rank <= 100) return '1-100'
  if (rank <= 500) return '101-500'
  if (rank <= 1000) return '501-1000'
  return '1001+'
}

const reportStartedAt = Date.now()
let reportProgressAt = 0
// A replay worker stays silent: its parent reports the progress of the whole report.
let reportProgressMuted = false
function reportProgress (phase, details = {}, force = false) {
  if (reportProgressMuted) return
  const now = Date.now()
  if (!force && now - reportProgressAt < 5000) return
  reportProgressAt = now
  console.error(JSON.stringify({ event: 'benchmark_report_progress', phase, pid: process.pid,
    at: new Date(now).toISOString(), elapsedMs: now - reportStartedAt,
    rssBytes: process.memoryUsage().rss, ...details }))
}
const args = parseArgs(process.argv.slice(2))
reportProgressMuted = args.reportWorker
// --workers: the code this process loaded, taken before anything else (reportWorkerBinding).
const reportLoadedCode = args.workers > 1 || args.reportWorker ? reportLoadedCodeDigest(args.dir) : null
/** A body of the corpus's response store (R5), by its sha256, or null: what a recorded answer actually said. */
const reportStoredBody = (sha) => readStoredBody(path.join(path.resolve(args.dir || '.'), RESPONSE_STORE_DIRECTORY), sha)
reportProgress('startup', { input: args.dir }, true)
// Take the same exclusive lease as the benchmark writer. A report is a corpus consumer, not
// a live-progress view: if the writer is active, run the report again after it finishes
// rather than reading a mixture of checkpoints from different instants.
if (args.readOnly && !args.allowStaleSource) throw new Error('--read-only requires --allow-stale-source; it never issues a current-production certificate')
if (args.readOnly && args.out && pathInsideDirectory(args.dir, args.out)) throw new Error('read_only_report_output_inside_corpus')
// A replay worker runs inside its parent's lease and corpus lock, and never seals or publishes:
// the parent does both, exactly as a single-process report does.
const reportDirectoryLease = args.readOnly || args.reportWorker ? { release () {} } : acquireReportDirectoryLease(args.dir)
let reportLeasesReleased = false
let reportCorpusLock = null
const releaseReportLeases = () => {
  if (reportLeasesReleased) return
  reportLeasesReleased = true
  reportCorpusLock?.release()
  reportDirectoryLease.release()
}
process.once('exit', releaseReportLeases)
reportCorpusLock = args.readOnly || args.reportWorker ? null : acquireStrictBenchmarkLock(args.dir, {
  command: process.argv.join(' '),
  mode: 'verification-report'
})
const benchmarkRunLockPresent = args.readOnly && ['benchmark-run.lock', 'benchmark-launch.lock'].some(name => fs.existsSync(path.join(args.dir, name)))
if (benchmarkRunLockPresent) throw new Error('read_only_report_requires_quiescent_corpus')
const libraryPath = resolveLibrary(args.dir, args.library)
reportProgress('initial_corpus_seal', {}, true)
const initialCorpusSeal = args.fastRead || args.reportWorker ? null : reportCorpusRootSeal(args.dir, libraryPath, args.out)
const reportLockReceipts = (args.readOnly || args.reportWorker ? [] : [reportDirectoryLease.lockPath, reportCorpusLock.lockPath]).map((lockPath) => {
  const bytes = fs.readFileSync(lockPath)
  return { path: lockPath, bytes: bytes.byteLength, sha256: sha256(bytes) }
})
const library = readJson(libraryPath)
const benchmarkSubset = loadBenchmarkSubset(libraryPath, library)
if (benchmarkSubset) {
  sealedReadFile(benchmarkSubset.path)
  if (args.format !== benchmarkSubset.format) throw new Error('TV subset report requires --format TV')
}
const entries = Array.isArray(library.entries) ? library.entries : []
const selectedIds = args.idsFile ? readJson(args.idsFile) : null
if (selectedIds && (!Array.isArray(selectedIds) || selectedIds.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(selectedIds).size !== selectedIds.length)) throw new Error('invalid_report_ids')
const reportIds = selectedIds ? new Set(selectedIds) : null
const reportEntries = entries.filter(entry => (!reportIds || reportIds.has(Number(entry.id))) && (!args.format || entry.format === args.format))
const reportEntryIds = new Set(reportEntries.map(entry => Number(entry.id)))
if (reportIds && [...reportIds].some(id => !entries.some(entry => Number(entry.id) === id))) throw new Error('report_id_outside_library')
if (!entries.length) throw new Error(`library has no entries: ${libraryPath}`)
// The producer's alias-ownership ledger, replayed from the frozen library bytes with the
// one ledger definition the probe and the app use (`listAliasOwnershipIndex`).
const aliasOwnership = listAliasOwnershipIndex(entries)
const librarySha256 = sha256File(libraryPath)
const invalidLibraryEntries = entries
  .map((entry, index) => ({ entry, index }))
  .filter(({ entry }) => !Number.isFinite(Number(entry?.id)))
  .map(({ index }) => index)
const libraryIdCounts = new Map()
for (const entry of entries) {
  const id = Number(entry?.id)
  if (Number.isFinite(id)) libraryIdCounts.set(id, (libraryIdCounts.get(id) || 0) + 1)
}
const duplicateLibraryIds = [...libraryIdCounts.entries()]
  .filter(([, count]) => count > 1)
  .map(([id]) => id)
const expectedIds = new Set(entries.map((entry) => Number(entry.id)).filter(Number.isFinite))
const libraryTypedRelationIssueIds = entries
  .filter((entry) => (entry?.relations?.edges || []).some((edge) => {
    const id = Number(edge?.node?.id)
    return Number.isFinite(id) && !String(edge?.node?.type || '').trim()
  }))
  .map((entry) => Number(entry.id))
function certifiedLibraryEntryIssues (entry) {
  const issues = []
  const id = Number(entry?.id)
  if (!Number.isSafeInteger(id) || id <= 0) issues.push('anilist_id_invalid')
  if (!CERTIFIED_MEDIA_STATUSES.has(String(entry?.mediaStatus || '').toUpperCase())) issues.push('media_status_invalid')
  if (!Array.isArray(entry?.relations?.edges)) issues.push('relations_missing')
  const identity = entry?.malIdentityEvidence
  if (identity != null) {
    const idMal = Number(entry?.idMal)
    if (!validAniZipMappedIdentityEvidence(identity, idMal, id)) {
      issues.push('fallback_mal_identity_evidence_invalid')
    }
  }
  return issues
}

function validAniZipMappedIdentityEvidence (identity, malId, anilistId) {
  return identity?.version === 'ani-zip-mapping-v1' &&
    Number.isSafeInteger(malId) && malId > 0 &&
    Number.isSafeInteger(anilistId) && anilistId > 0 &&
    identity?.malId === malId &&
    identity?.anilistId === anilistId &&
    identity?.endpoint === `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=${malId}` &&
    identity?.responseSha256 === jsonSha256(identity?.response) &&
    identity?.response?.mappings?.mal_id === malId &&
    identity?.response?.mappings?.anilist_id === anilistId
}

function validNullableMalEpisodes (value) {
  return value == null || (Number.isSafeInteger(value) && value > 0)
}

function validNullableMalStartDate (value) {
  return value == null || (
    exactObjectKeys(value, ['year', 'month']) &&
    Number.isSafeInteger(value.year) && value.year >= 1900 && value.year <= 3000 &&
    Number.isSafeInteger(value.month) && value.month >= 1 && value.month <= 12
  )
}

function sameMalStartDate (left, right) {
  return left == null && right == null
    ? true
    : validNullableMalStartDate(left) && validNullableMalStartDate(right) &&
      left != null && right != null && left.year === right.year && left.month === right.month
}

// Keep this explicit compatibility table in lockstep with the direct-MAL exporter. MAL
// display buckets are broader than AniList formats, so unknown types are not date evidence.
const MAL_TYPE_TO_ANILIST_FORMATS = new Map([
  ['TV', new Set(['TV', 'TV_SHORT'])],
  ['TV SPECIAL', new Set(['SPECIAL'])],
  ['MOVIE', new Set(['MOVIE'])],
  ['OVA', new Set(['OVA'])],
  ['ONA', new Set(['ONA'])],
  ['SPECIAL', new Set(['SPECIAL', 'OVA', 'MUSIC'])],
  ['MUSIC', new Set(['MUSIC'])],
  ['CM', new Set(['SPECIAL', 'MUSIC'])],
  ['PV', new Set(['SPECIAL', 'MUSIC'])]
])

function normalizedMalType (value) {
  return typeof value === 'string'
    ? value.trim().toUpperCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
    : ''
}

function validEpisodeOneRankingSource (source) {
  return exactObjectKeys(source, ['title', 'type', 'episodes', 'startDate']) &&
    typeof source.title === 'string' && !!source.title.trim() &&
    typeof source.type === 'string' && !!source.type.trim() &&
    MAL_TYPE_TO_ANILIST_FORMATS.has(normalizedMalType(source.type)) &&
    validNullableMalEpisodes(source.episodes) && source.startDate != null &&
    validNullableMalStartDate(source.startDate)
}

function sameEpisodeOneRankingSource (left, right) {
  return validEpisodeOneRankingSource(left) && validEpisodeOneRankingSource(right) &&
    left.title === right.title && left.type === right.type && left.episodes === right.episodes &&
    sameMalStartDate(left.startDate, right.startDate)
}

function episodeOneSourceCompatible (source, candidates, selected) {
  if (!validEpisodeOneRankingSource(source) || !Array.isArray(candidates) || candidates.length < 2 || !selected) return false
  const compatibleFormats = MAL_TYPE_TO_ANILIST_FORMATS.get(normalizedMalType(source.type))
  if (!compatibleFormats?.has(selected.format)) return false
  if (source.episodes == null) return true
  if (selected.episodes != null && selected.episodes > source.episodes) return false
  if (!candidates.every((candidate) => candidate.status === 'FINISHED' && candidate.episodes != null)) return true

  let aggregateEpisodes = 0
  for (const candidate of candidates) {
    if (!Number.isSafeInteger(candidate.episodes) || aggregateEpisodes > Number.MAX_SAFE_INTEGER - candidate.episodes) return false
    aggregateEpisodes += candidate.episodes
  }
  return aggregateEpisodes === source.episodes
}

function validAniListCandidateTitle (title) {
  return exactObjectKeys(title, ['romaji', 'english', 'native', 'userPreferred']) &&
    Object.values(title).every((value) => value == null || typeof value === 'string') &&
    Object.values(title).some((value) => typeof value === 'string' && value.trim().length > 0)
}

function validAniListCandidateStartDate (startDate) {
  if (!exactObjectKeys(startDate, ['year', 'month', 'day'])) return false
  return [startDate.year, startDate.month, startDate.day]
    .every((value) => value == null || Number.isSafeInteger(value))
}

function validFullAniListCandidateStartDate (startDate) {
  if (!validAniListCandidateStartDate(startDate) || startDate.year == null || startDate.month == null || startDate.day == null ||
      startDate.year < 1900 || startDate.year > 3000 || startDate.month < 1 || startDate.month > 12 ||
      startDate.day < 1 || startDate.day > 31) return false
  const date = new Date(Date.UTC(startDate.year, startDate.month - 1, startDate.day))
  return date.getUTCFullYear() === startDate.year && date.getUTCMonth() + 1 === startDate.month &&
    date.getUTCDate() === startDate.day
}

const MAL_DETAIL_MONTHS = new Map([
  ['jan', 1], ['feb', 2], ['mar', 3], ['apr', 4], ['may', 5], ['jun', 6],
  ['jul', 7], ['aug', 8], ['sep', 9], ['oct', 10], ['nov', 11], ['dec', 12]
])

function decodeMalDetailText (value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;|&#0*160;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;|&#0*34;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([a-f\d]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/\s+/g, ' ')
    .trim()
}

function htmlTagAttribute (tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  return match ? decodeMalDetailText(match[1] ?? match[2] ?? '') : null
}

function malAnimeIdFromUrl (value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !['myanimelist.net', 'www.myanimelist.net'].includes(url.hostname.toLowerCase()) ||
        url.username || url.password || url.port) return null
    const match = /^\/anime\/(\d+)(?:\/|$)/.exec(url.pathname)
    const id = Number(match?.[1])
    return Number.isSafeInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

/** Parse identity and Aired facts again from the frozen bytes; declared fields are not proof. */
function parseMalDetailResponseBody (responseBody) {
  if (typeof responseBody !== 'string' || !responseBody) return null
  const identityIds = []
  for (const match of responseBody.matchAll(/<link\b[^>]*>/gi)) {
    const rel = htmlTagAttribute(match[0], 'rel')
    if (!String(rel || '').split(/\s+/).some((value) => value.toLowerCase() === 'canonical')) continue
    const id = malAnimeIdFromUrl(htmlTagAttribute(match[0], 'href'))
    if (id == null) return null
    identityIds.push(id)
  }
  for (const match of responseBody.matchAll(/<meta\b[^>]*>/gi)) {
    const property = htmlTagAttribute(match[0], 'property') ?? htmlTagAttribute(match[0], 'name')
    if (String(property || '').toLowerCase() !== 'og:url') continue
    const id = malAnimeIdFromUrl(htmlTagAttribute(match[0], 'content'))
    if (id == null) return null
    identityIds.push(id)
  }
  if (!identityIds.length || identityIds.some((id) => id !== identityIds[0])) return null

  const airedLabel = /<span\b(?=[^>]*\bclass=(?:"[^"]*\bdark_text\b[^"]*"|'[^']*\bdark_text\b[^']*'))[^>]*>\s*Aired:\s*<\/span>/i.exec(responseBody)
  if (!airedLabel) return null
  const tail = responseBody.slice(airedLabel.index + airedLabel[0].length, airedLabel.index + airedLabel[0].length + 5000)
  const closingDiv = tail.search(/<\/div\s*>/i)
  if (closingDiv < 0) return null
  const airedHtml = tail.slice(0, closingDiv)
  const airedText = decodeMalDetailText(airedHtml.replace(/<[^>]+>/g, ' '))
  const month = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)'
  const start = new RegExp(`^(${month})\\s+(\\d{1,2}),\\s*(\\d{4})(?:\\s+to\\s+(?:${month}\\s+\\d{1,2},\\s*\\d{4}|\\?))?$`, 'i').exec(airedText)
  if (!start) return null
  const startDate = {
    year: Number(start[3]),
    month: MAL_DETAIL_MONTHS.get(start[1].slice(0, 3).toLowerCase()),
    day: Number(start[2])
  }
  if (!validFullAniListCandidateStartDate(startDate)) return null
  return { malId: identityIds[0], airedText, startDate }
}

function validMalDetailStartEvidence (detail, malId) {
  if (!exactObjectKeys(detail, [
    'version', 'endpoint', 'malId', 'fetchedAt', 'responseSha256', 'airedText', 'startDate', 'responseBody'
  ]) ||
      detail?.version !== 'mal-anime-detail-start-v1' ||
      detail?.endpoint !== `https://myanimelist.net/anime/${malId}` ||
      !Number.isSafeInteger(detail?.malId) || detail.malId !== malId ||
      typeof detail?.fetchedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(detail.fetchedAt) ||
      !Number.isFinite(Date.parse(detail.fetchedAt)) ||
      new Date(detail.fetchedAt).toISOString() !== detail.fetchedAt ||
      typeof detail?.responseBody !== 'string' || !detail.responseBody ||
      detail?.responseSha256 !== createHash('sha256').update(detail.responseBody).digest('hex')) return false
  const parsed = parseMalDetailResponseBody(detail.responseBody)
  return parsed?.malId === malId && parsed.airedText === detail.airedText &&
    validFullAniListCandidateStartDate(detail?.startDate) &&
    parsed.startDate.year === detail.startDate.year && parsed.startDate.month === detail.startDate.month &&
    parsed.startDate.day === detail.startDate.day
}

/** Re-prove that a 1:N MAL row projects to the one chronologically earliest episode-one record. */
function validAniListStartDateMappingEvidence (evidence, entry, malId, anilistId) {
  const candidates = evidence?.candidates
  const rankingSource = evidence?.rankingSource
  const sourceStart = evidence?.sourceStart
  const entrySource = {
    title: entry?.malTitle,
    type: entry?.malType,
    episodes: entry?.malEpisodes,
    startDate: entry?.malStartDate
  }
  if (
    !exactObjectKeys(evidence, [
      'version', 'source', 'projection', 'malId', 'selectedId', 'precision', 'rankingSource', 'sourceStart',
      'detail', 'candidatesSha256', 'candidates'
    ]) ||
    evidence?.version !== 'anilist-idmal-episode-one-start-date-v2' ||
    evidence?.source !== 'anilist_idMal_in_exhaustive' ||
    evidence?.projection !== 'mal_entry_episode_one' ||
    !Number.isSafeInteger(evidence?.malId) || evidence.malId !== malId ||
    !Number.isSafeInteger(evidence?.selectedId) || evidence.selectedId !== anilistId ||
    !['month', 'day'].includes(evidence?.precision) ||
    !validEpisodeOneRankingSource(rankingSource) ||
    !sameEpisodeOneRankingSource(rankingSource, entrySource) ||
    !validFullAniListCandidateStartDate(sourceStart) ||
    !Array.isArray(candidates) || candidates.length < 2 ||
    evidence?.candidatesSha256 !== jsonSha256(candidates)
  ) return false

  let priorId = 0
  const fullDatedCandidates = []
  for (const candidate of candidates) {
    if (
      !exactObjectKeys(candidate, ['id', 'idMal', 'title', 'format', 'status', 'episodes', 'startDate']) ||
      !Number.isSafeInteger(candidate?.id) || candidate.id <= priorId ||
      !Number.isSafeInteger(candidate?.idMal) || candidate.idMal !== malId ||
      !validAniListCandidateTitle(candidate?.title) ||
      !(candidate?.format == null || (typeof candidate.format === 'string' && candidate.format.length > 0)) ||
      !CERTIFIED_MEDIA_STATUSES.has(candidate?.status) ||
      !(candidate?.episodes == null || (Number.isSafeInteger(candidate.episodes) && candidate.episodes > 0)) ||
      !validAniListCandidateStartDate(candidate?.startDate)
    ) return false
    priorId = candidate.id
    const fullyDated = validFullAniListCandidateStartDate(candidate.startDate)
    if (!fullyDated) {
      if (candidate.status !== 'NOT_YET_RELEASED') return false
      continue
    }
    fullDatedCandidates.push(candidate)
  }

  const detail = evidence.detail
  if (
    !validMalDetailStartEvidence(detail, malId) ||
    sourceStart.year !== detail.startDate.year || sourceStart.month !== detail.startDate.month ||
    sourceStart.day !== detail.startDate.day || rankingSource.startDate.year !== detail.startDate.year ||
    rankingSource.startDate.month !== detail.startDate.month
  ) return false

  const timestamps = fullDatedCandidates.map((candidate) => Date.UTC(
    candidate.startDate.year, candidate.startDate.month - 1, candidate.startDate.day
  ))
  const earliestTimestamp = Math.min(...timestamps)
  const earliestCandidates = fullDatedCandidates.filter((candidate, index) => timestamps[index] === earliestTimestamp)
  if (earliestCandidates.length !== 1 || earliestCandidates[0].id !== anilistId) return false

  const exactMatches = fullDatedCandidates.filter((candidate) =>
    candidate.startDate.year === sourceStart.year && candidate.startDate.month === sourceStart.month &&
    candidate.startDate.day === sourceStart.day)
  const monthMatches = fullDatedCandidates.filter((candidate) =>
    candidate.startDate.year === sourceStart.year && candidate.startDate.month === sourceStart.month)
  const expectedPrecision = exactMatches.length === 1 ? 'day' : (monthMatches.length === 1 ? 'month' : null)
  const matching = expectedPrecision === 'day' ? exactMatches : monthMatches
  return expectedPrecision != null && evidence.precision === expectedPrecision &&
    matching.length === 1 && matching[0].id === anilistId &&
    episodeOneSourceCompatible(rankingSource, candidates, matching[0])
}

function validTopMalMapping (mapping, entry) {
  const malId = entry?.idMal
  const anilistId = entry?.id
  if (
    !exactObjectKeys(mapping, ['version', 'status', 'route', 'malId', 'anilistId', 'evidence']) ||
    mapping?.version !== 'mal-mapping-v1' || mapping?.status !== 'mapped' ||
    !Number.isSafeInteger(malId) || malId <= 0 ||
    !Number.isSafeInteger(anilistId) || anilistId <= 0 ||
    !Number.isSafeInteger(mapping?.malId) || mapping.malId !== malId ||
    !Number.isSafeInteger(mapping?.anilistId) || mapping.anilistId !== anilistId
  ) return false

  if (mapping.route === 'ani_zip_unique') {
    return validAniZipMappedIdentityEvidence(mapping.evidence, malId, anilistId)
  }
  if (mapping.route === 'anilist_idMal_episode_one_start_date') {
    return validAniListStartDateMappingEvidence(mapping.evidence, entry, malId, anilistId)
  }
  if (mapping.route !== 'anilist_idMal_unique') return false
  const evidence = mapping.evidence
  const candidate = evidence?.candidate
  return exactObjectKeys(evidence, ['version', 'source', 'candidate', 'candidateSha256']) &&
    evidence?.version === 'anilist-idmal-unique-v1' &&
    evidence?.source === 'anilist_idMal_in_exhaustive' &&
    exactObjectKeys(candidate, ['id', 'idMal']) &&
    candidate?.id === anilistId && candidate?.idMal === malId &&
    evidence?.candidateSha256 === jsonSha256(candidate)
}

function validAniListAmbiguityResolution (resolution, malId) {
  const candidates = resolution?.candidates
  if (
    !exactObjectKeys(resolution, [
      'version', 'source', 'outcome', 'malId', 'reason',
      'candidateIds', 'candidatesSha256', 'candidates'
    ]) ||
    resolution?.version !== 'anilist-idmal-ambiguity-v1' ||
    resolution?.source !== 'anilist_idMal_in_exhaustive' ||
    resolution?.outcome !== 'ambiguous' ||
    !Number.isSafeInteger(resolution?.malId) || resolution.malId !== malId ||
    resolution?.reason !== 'anilist_idMal_one_to_many' ||
    !Array.isArray(candidates) || candidates.length < 2 ||
    !Array.isArray(resolution?.candidateIds) || resolution.candidateIds.length !== candidates.length ||
    resolution?.candidatesSha256 !== jsonSha256(candidates)
  ) return false
  let priorId = 0
  for (let index = 0; index < candidates.length; index++) {
    const candidateId = candidates[index]?.id
    if (!Number.isSafeInteger(candidateId) || candidateId <= priorId ||
        !Number.isSafeInteger(candidates[index]?.idMal) || candidates[index].idMal !== malId ||
        !Number.isSafeInteger(resolution.candidateIds[index]) || resolution.candidateIds[index] !== candidateId) {
      return false
    }
    priorId = candidateId
  }
  return true
}

/**
 * Validate the raw ani.zip receipt attached to a MAL item which could not be
 * mapped to AniList.  A missing map is evidence only when the exact response says that it
 * has no usable AniList identity; a transport error or a hand-written `unmapped` marker must
 * not silently shrink the user-list denominator.
 */
function isAniZipHttpNotFoundReceipt (response) {
  return !!response && typeof response === 'object' && !Array.isArray(response) &&
    exactObjectKeys(response, ['httpStatus', 'body']) && response.httpStatus === 404 && typeof response.body === 'string'
}

function hasAniZipJsonNoMapPayload (response, malId) {
  const mappings = response?.mappings
  return !!response && typeof response === 'object' && !Array.isArray(response) &&
    !Object.prototype.hasOwnProperty.call(response, 'httpStatus') &&
    !!mappings && typeof mappings === 'object' && !Array.isArray(mappings) &&
    Number.isSafeInteger(mappings.mal_id) && mappings.mal_id === malId && mappings.anilist_id == null
}

function validCertifiedNoMapResolution (evidence, malId) {
  const response = evidence?.response
  const jsonNoMap = hasAniZipJsonNoMapPayload(response, malId)
  const httpNotFound = isAniZipHttpNotFoundReceipt(response)
  return (
    exactObjectKeys(evidence, [
      'version', 'endpoint', 'malId', 'outcome', 'anilistId', 'reason', 'responseSha256', 'response'
    ]) &&
    evidence?.version === 1 &&
    evidence?.outcome === 'unmapped' &&
    Number.isSafeInteger(evidence?.malId) && evidence.malId === malId &&
    evidence?.endpoint === `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=${malId}` &&
    evidence?.anilistId === null &&
    evidence?.responseSha256 === jsonSha256(response) &&
    ((evidence?.reason === 'ani_zip_no_valid_anilist_id' && jsonNoMap) ||
      (evidence?.reason === 'ani_zip_http_404' && httpNotFound))
  )
}

/**
 * A generic MAL user-list export is unranked, but it still has a fixed source denominator.
 * Keep this contract separate from the ranked top-MAL universe: ordinary AniList/year
 * libraries remain valid, while a library that claims the user-list source must account for
 * every raw MAL row as exactly one mapped entry or one hash-pinned no-map receipt.
 */
function certifiedMALUserListIssues (library) {
  if (library?.malRanking != null) return []
  const claimsUserMALList =
    library?.viewer?.source === CERTIFIED_MAL_USER_VIEWER_SOURCE ||
    library?.malUserList != null ||
    library?.malRows != null ||
    library?.malUnique != null
  if (!claimsUserMALList) return []

  const ledger = library?.malUserList
  const sourceRows = ledger?.sourceRows
  if (
    ledger?.version !== CERTIFIED_MAL_USER_LIST_VERSION ||
    ledger?.source !== CERTIFIED_MAL_USER_LIST_SOURCE ||
    !Array.isArray(sourceRows) ||
    ledger?.sourceRowsSha256 !== jsonSha256(sourceRows) ||
    !Number.isSafeInteger(library?.malRows) ||
    !Number.isSafeInteger(library?.malUnique) ||
    !Number.isSafeInteger(library?.anilistMapped) ||
    !Array.isArray(library?.unmappedMalIds) ||
    Number(library.malRows) !== sourceRows?.length ||
    Number(library.malUnique) !== sourceRows?.length
  ) return ['mal_user_list_header_invalid']

  const issues = []
  const sourceByMalId = new Map()
  for (let index = 0; index < sourceRows.length; index++) {
    const row = sourceRows[index]
    const malId = row?.malId
    if (
      !exactObjectKeys(row, ['sourceIndex', 'malId', 'listStatus', 'progress']) ||
      !Number.isSafeInteger(row?.sourceIndex) || row.sourceIndex !== index + 1 ||
      !Number.isSafeInteger(malId) || malId <= 0 || sourceByMalId.has(malId) ||
      !CERTIFIED_LIST_STATUSES.has(String(row?.listStatus || '').toUpperCase()) ||
      !Number.isSafeInteger(row?.progress) || row.progress < 0
    ) {
      issues.push(`mal_user_source_row_invalid:${index + 1}`)
      continue
    }
    sourceByMalId.set(malId, row)
  }

  const accountedMalIds = new Set()
  const seenAniListIds = new Set()
  for (const entry of entries) {
    const anilistId = Number(entry?.id)
    const malId = entry?.idMal
    const source = sourceByMalId.get(malId)
    if (
      !Number.isSafeInteger(anilistId) || anilistId <= 0 || seenAniListIds.has(anilistId) ||
      !Number.isSafeInteger(malId) || !source || accountedMalIds.has(malId) ||
      String(entry?.listStatus || '').toUpperCase() !== source.listStatus ||
      !Number.isSafeInteger(entry?.progress) || entry.progress !== source.progress
    ) {
      issues.push(`mal_user_entry_partition_invalid:${entry?.id ?? 'unknown'}`)
      continue
    }
    seenAniListIds.add(anilistId)
    accountedMalIds.add(malId)
  }
  if (Number(library.anilistMapped) !== seenAniListIds.size) {
    issues.push('mal_user_anilist_mapped_count_invalid')
  }

  const unmappedRows = library?.unmappedMalRows
  if (!Array.isArray(unmappedRows)) return [...issues, 'mal_user_unmapped_rows_missing']
  const unmappedIds = []
  let priorSourceIndex = 0
  for (const row of unmappedRows) {
    const malId = row?.malId
    const source = sourceByMalId.get(malId)
    if (
      !exactObjectKeys(row, ['sourceIndex', 'malId', 'listStatus', 'progress', 'anizipResolution']) ||
      !source || row.sourceIndex !== source.sourceIndex || row.sourceIndex <= priorSourceIndex ||
      row.listStatus !== source.listStatus || row.progress !== source.progress ||
      accountedMalIds.has(malId) || !validCertifiedNoMapResolution(row.anizipResolution, malId)
    ) {
      issues.push(`mal_user_unmapped_partition_invalid:${malId || 'unknown'}`)
      continue
    }
    priorSourceIndex = row.sourceIndex
    accountedMalIds.add(malId)
    unmappedIds.push(malId)
  }

  const declaredUnmapped = library.unmappedMalIds
  if (
    declaredUnmapped.length !== unmappedIds.length ||
    declaredUnmapped.some((malId, index) => !Number.isSafeInteger(malId) || malId !== unmappedIds[index])
  ) {
    issues.push('mal_user_unmapped_ids_mismatch')
  }
  if (library?.unresolvedMalRows != null && (!Array.isArray(library.unresolvedMalRows) || library.unresolvedMalRows.length !== 0)) {
    issues.push('mal_user_unresolved_rows_present')
  }
  if (
    accountedMalIds.size !== sourceRows.length ||
    [...sourceByMalId.keys()].some((malId) => !accountedMalIds.has(malId))
  ) {
    issues.push('mal_user_list_not_exhaustively_partitioned')
  }
  return issues
}

function certifiedMALRawFetchCeiling (limit) {
  return Math.ceil((limit + Math.max(CERTIFIED_MAL_PAGE_SIZE, Math.ceil(limit * 0.1))) / CERTIFIED_MAL_PAGE_SIZE) * CERTIFIED_MAL_PAGE_SIZE
}

function certifiedTopMALUniverseIssues (library, { required = false } = {}) {
  const ranking = library?.malRanking
  if (ranking == null) return required ? ['mal_ranking_missing'] : []
  const rawSourceRows = ranking?.rawSourceRows
  const sourceRows = ranking?.sourceRows
  const deduplication = ranking?.deduplication
  const rawFetchedThrough = deduplication?.rawFetchedThrough
  const rawFetchCeiling = deduplication?.rawFetchCeiling
  const rawSelectionThrough = deduplication?.rawSelectionThrough
  const duplicateRowsSkipped = deduplication?.duplicateRowsSkipped
  if (
    !exactObjectKeys(library, [
      'schemaVersion', 'exportedAt', 'viewer', 'seedId', 'statuses', 'format', 'count',
      'malRanking', 'unmappedMalRows', 'ambiguousMalRows', 'entries'
    ]) ||
    !exactObjectKeys(ranking, [
      'version', 'source', 'requestedLimit', 'ordering', 'deduplication', 'rawSourceRows', 'sourceRows'
    ]) ||
    ranking?.version !== CERTIFIED_MAL_RANKING_VERSION ||
    ranking?.source !== 'mal' ||
    ranking?.ordering !== CERTIFIED_MAL_RANKING_ORDER ||
    !exactObjectKeys(library?.viewer, ['source', 'orderedBy']) ||
    library.viewer.source !== 'mal-top-members+anilist+anizip' ||
    library.viewer.orderedBy !== 'MAL page order; first MAL ID occurrence wins' ||
    library?.seedId !== null ||
    !Array.isArray(library?.statuses) || library.statuses.length !== 1 || library.statuses[0] !== 'PLANNING' ||
    library?.format !== 'ALL' ||
    !Array.isArray(rawSourceRows) ||
    !Array.isArray(sourceRows) ||
    !exactObjectKeys(deduplication, [
      'version', 'rawFetchedThrough', 'rawFetchCeiling', 'rawSelectionThrough',
      'duplicateRowsSkipped', 'rawRowsSha256', 'selectedRowsSha256'
    ]) ||
    deduplication?.version !== CERTIFIED_MAL_DEDUPLICATION_VERSION ||
    !Number.isSafeInteger(ranking?.requestedLimit) || ranking.requestedLimit <= 0 ||
    ranking.requestedLimit !== sourceRows.length ||
    !Number.isSafeInteger(library?.count) || library.count !== entries.length ||
    entries.some((entry) => entry?.listStatus !== 'PLANNING' || entry?.progress !== 0) ||
    !Array.isArray(library?.unmappedMalRows) ||
    !Array.isArray(library?.ambiguousMalRows) ||
    !Number.isSafeInteger(rawFetchedThrough) || rawFetchedThrough !== rawSourceRows.length || rawFetchedThrough % CERTIFIED_MAL_PAGE_SIZE !== 0 ||
    !Number.isSafeInteger(rawFetchCeiling) || rawFetchCeiling !== certifiedMALRawFetchCeiling(sourceRows.length) ||
    rawFetchCeiling < rawFetchedThrough || rawFetchCeiling % CERTIFIED_MAL_PAGE_SIZE !== 0 ||
    !Number.isSafeInteger(rawSelectionThrough) || rawSelectionThrough < sourceRows.length || rawSelectionThrough > rawFetchedThrough ||
    !Number.isSafeInteger(duplicateRowsSkipped) || duplicateRowsSkipped < 0 ||
    rawSelectionThrough !== sourceRows.length + duplicateRowsSkipped ||
    deduplication?.rawRowsSha256 !== jsonSha256(rawSourceRows) ||
    deduplication?.selectedRowsSha256 !== jsonSha256(sourceRows)
  ) return ['mal_ranking_header_invalid']

  const issues = []
  const reconstructedRows = []
  const seenRawIds = new Set()
  let derivedDuplicateRowsSkipped = 0
  for (let index = 0; index < rawSourceRows.length; index++) {
    const row = rawSourceRows[index]
    const id = row?.malId
    const rawRank = row?.rawRank
    if (
      !exactObjectKeys(row, ['malId', 'rawRank', 'members', 'title', 'type', 'episodes', 'startDate']) ||
      !Number.isSafeInteger(id) || id <= 0 || rawRank !== index + 1 ||
      !Number.isSafeInteger(row?.members) || row.members <= 0 ||
      typeof row?.title !== 'string' || !row.title.trim() || typeof row?.type !== 'string' || !row.type.trim() ||
      !validNullableMalEpisodes(row?.episodes) || !validNullableMalStartDate(row?.startDate)
    ) {
      issues.push(`mal_raw_source_row_invalid:${index + 1}`)
      continue
    }
    if (seenRawIds.has(id)) {
      if (rawRank <= rawSelectionThrough) derivedDuplicateRowsSkipped++
      continue
    }
    seenRawIds.add(id)
    reconstructedRows.push({
      malId: id,
      rank: reconstructedRows.length + 1,
      rawRank,
      members: row.members,
      title: row.title,
      type: row.type,
      episodes: row.episodes,
      startDate: row.startDate
    })
  }

  const sourceById = new Map()
  const sourceRanks = new Set()
  for (let index = 0; index < sourceRows.length; index++) {
    const row = sourceRows[index]
    const id = row?.malId
    const rank = row?.rank
    const rawRank = row?.rawRank
    const expected = reconstructedRows[index]
    const sameSelection = expected &&
      id === expected.malId && rank === expected.rank && rawRank === expected.rawRank &&
      row?.members === expected.members &&
      row?.title === expected.title && row?.type === expected.type &&
      row?.episodes === expected.episodes && sameMalStartDate(row?.startDate, expected.startDate)
    if (
      !exactObjectKeys(row, ['malId', 'rank', 'rawRank', 'members', 'title', 'type', 'episodes', 'startDate']) ||
      !Number.isSafeInteger(id) || id <= 0 || sourceById.has(id) || rank !== index + 1 || sourceRanks.has(rank) ||
      !Number.isSafeInteger(rawRank) || rawRank <= 0 ||
      !Number.isSafeInteger(row?.members) || row.members <= 0 ||
      typeof row?.title !== 'string' || !row.title.trim() || typeof row?.type !== 'string' || !row.type.trim() ||
      !validNullableMalEpisodes(row?.episodes) || !validNullableMalStartDate(row?.startDate)
    ) {
      issues.push(`mal_source_row_invalid:${index + 1}`)
      continue
    }
    if (!sameSelection) {
      issues.push(`mal_source_selection_invalid:${index + 1}`)
      continue
    }
    sourceById.set(id, row)
    sourceRanks.add(rank)
  }
  const selectedRawRank = sourceRows.length ? sourceRows.at(-1)?.rawRank : 0
  if (reconstructedRows.length < sourceRows.length || selectedRawRank !== rawSelectionThrough) {
    issues.push('mal_source_selection_through_invalid')
  }
  if (derivedDuplicateRowsSkipped !== duplicateRowsSkipped) {
    issues.push('mal_source_duplicate_count_invalid')
  }
  const accountedIds = new Set()
  const accountedRanks = new Set()
  for (const entry of entries) {
    const id = entry?.idMal
    const rank = entry?.malRank
    const source = sourceById.get(id)
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(rank) || rank <= 0 ||
        !Number.isSafeInteger(entry?.malRawRank) || !Number.isSafeInteger(entry?.malMembers) || entry.malMembers <= 0 ||
        !source || source.rank !== rank || entry.malRawRank !== source.rawRank ||
        entry.malMembers !== source.members ||
        entry?.malType !== source.type || entry?.malTitle !== source.title || entry?.malEpisodes !== source.episodes ||
        !sameMalStartDate(entry?.malStartDate, source.startDate) ||
        accountedIds.has(id) || accountedRanks.has(rank) ||
        !validTopMalMapping(entry?.malMapping, entry)) {
      issues.push(`mal_entry_partition_invalid:${entry?.id ?? 'unknown'}`)
      continue
    }
    accountedIds.add(id)
    accountedRanks.add(rank)
  }
  const unmappedRows = library?.unmappedMalRows
  if (!Array.isArray(unmappedRows)) return [...issues, 'mal_unmapped_rows_missing']
  const unmappedIds = []
  for (const row of unmappedRows) {
    const id = row?.malId
    const rank = row?.rank
    const rawRank = row?.rawRank
    const source = sourceById.get(id)
    const evidence = row?.anizipResolution
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(rank) || rank <= 0 ||
        !Number.isSafeInteger(rawRank) || rawRank <= 0 || !Number.isSafeInteger(row?.members) || row.members <= 0 ||
        !source || source.rank !== rank || source.rawRank !== rawRank || row.members !== source.members ||
        row?.title !== source.title || row?.type !== source.type ||
        row?.episodes !== source.episodes || !sameMalStartDate(row?.startDate, source.startDate) ||
        accountedIds.has(id) || accountedRanks.has(rank) || !validCertifiedNoMapResolution(evidence, id)) {
      issues.push(`mal_unmapped_partition_invalid:${id || 'unknown'}`)
      continue
    }
    accountedIds.add(id)
    accountedRanks.add(rank)
    unmappedIds.push(id)
  }
  const ambiguousIds = []
  for (const row of library.ambiguousMalRows) {
    const id = row?.malId
    const rank = row?.rank
    const rawRank = row?.rawRank
    const source = sourceById.get(id)
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(rank) || rank <= 0 ||
        !Number.isSafeInteger(rawRank) || rawRank <= 0 || !Number.isSafeInteger(row?.members) || row.members <= 0 ||
        !source || source.rank !== rank || source.rawRank !== rawRank ||
        row.members !== source.members || row?.title !== source.title ||
        row?.type !== source.type || row?.episodes !== source.episodes ||
        !sameMalStartDate(row?.startDate, source.startDate) || accountedIds.has(id) || accountedRanks.has(rank) ||
        !validAniListAmbiguityResolution(row?.anilistResolution, id)) {
      issues.push(`mal_ambiguous_partition_invalid:${id || 'unknown'}`)
      continue
    }
    accountedIds.add(id)
    accountedRanks.add(rank)
    ambiguousIds.push(id)
  }
  if (accountedIds.size !== sourceRows.length || accountedRanks.size !== sourceRows.length ||
      [...sourceById.keys()].some((id) => !accountedIds.has(id)) ||
      [...sourceRanks].some((rank) => !accountedRanks.has(rank))) {
    issues.push('mal_universe_not_exhaustively_partitioned')
  }
  return issues
}
const libraryCertifiedInputIssues = Object.fromEntries(entries
  .map((entry) => [Number(entry?.id), certifiedLibraryEntryIssues(entry)])
  .filter(([id, issues]) => Number.isFinite(id) && issues.length))
const libraryCertifiedInputIssueIds = Object.keys(libraryCertifiedInputIssues).map(Number)
const libraryDeclaredCount = library?.count == null ? null : Number(library.count)
const isTopMALLibrary = library?.malRanking != null
const libraryMalRows = isTopMALLibrary
  ? (Array.isArray(library?.malRanking?.sourceRows) ? library.malRanking.sourceRows.length : null)
  : (library?.malRows == null ? null : Number(library.malRows))
const libraryUnmappedMalIds = isTopMALLibrary
  ? (Array.isArray(library?.unmappedMalRows) ? library.unmappedMalRows.map((row) => Number(row?.malId)) : [])
  : (Array.isArray(library?.unmappedMalIds) ? library.unmappedMalIds.map(Number) : [])
const libraryAmbiguousMalIds = isTopMALLibrary
  ? (Array.isArray(library?.ambiguousMalRows) ? library.ambiguousMalRows.map((row) => Number(row?.malId)) : [])
  : (Array.isArray(library?.ambiguousMalIds) ? library.ambiguousMalIds.map(Number) : [])
const expectedLibrarySchemaVersion = library?.malRanking == null
  ? LIBRARY_SCHEMA_VERSION
  : TOP_MAL_LIBRARY_SCHEMA_VERSION
const libraryUniverseIssues = []
if (args.expect != null && (
  !isTopMALLibrary ||
  Number(library?.malRanking?.requestedLimit) !== args.expect ||
  libraryMalRows !== args.expect
)) {
  libraryUniverseIssues.push('mal_expected_limit_mismatch')
}
if (libraryDeclaredCount != null && (!Number.isSafeInteger(libraryDeclaredCount) || libraryDeclaredCount !== entries.length)) {
  libraryUniverseIssues.push('library_count_mismatch')
}
if (libraryMalRows != null && (!Number.isSafeInteger(libraryMalRows) || libraryMalRows < entries.length)) {
  libraryUniverseIssues.push('mal_universe_invalid')
}
if (libraryUnmappedMalIds.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(libraryUnmappedMalIds).size !== libraryUnmappedMalIds.length) {
  libraryUniverseIssues.push('unmapped_mal_identity_invalid')
}
if (libraryAmbiguousMalIds.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
    new Set(libraryAmbiguousMalIds).size !== libraryAmbiguousMalIds.length) {
  libraryUniverseIssues.push('ambiguous_mal_identity_invalid')
}
libraryUniverseIssues.push(...certifiedTopMALUniverseIssues(library, { required: args.requireMalUniverse }))
if (isTopMALLibrary && libraryAmbiguousMalIds.length > 0) {
  libraryUniverseIssues.push('mal_ambiguous_rows_unresolved')
}
const libraryUserListIssues = certifiedMALUserListIssues(library)
// Inventory probe paths without retaining every parsed JSON object. A full TV replay has
// thousands of multi-megabyte evidence rows; keeping them all alive before replay caused
// multi-gigabyte heaps and made parallel workers page heavily. Each row is parsed just before
// its independent replay, while the filename inventory still supports corpus accounting.
const probeFiles = new Map()
const allNumericProbeIds = []
const targetedProbeFilenameIssues = []
const malformed = []
reportProgress('indexing_probes', { targets: reportEntries.length }, true)
for (const file of fs.readdirSync(args.dir).sort()) {
  const targetedIdentity = /^probe-(.+)\.json$/i.exec(file)
  if (targetedIdentity) {
    const targetedId = Number(targetedIdentity[1])
    allNumericProbeIds.push(targetedId)
    if (!Number.isSafeInteger(targetedId) || targetedId <= 0 || file !== `probe-${targetedId}.json`) targetedProbeFilenameIssues.push(file)
  }
  const match = /^probe-(\d+)\.json$/i.exec(file)
  if (!match) continue
  const id = Number(match[1])
  if (reportIds && !reportIds.has(id)) continue
  if (args.format && !reportEntryIds.has(id)) continue
  if (!Number.isSafeInteger(id) || id <= 0 || match[1] !== String(id) || file !== `probe-${id}.json`) {
    malformed.push({ file, error: 'noncanonical_probe_filename' })
    continue
  }
  if (probeFiles.has(id)) {
    malformed.push({ file, error: `duplicate_probe_identity:${id}` })
    continue
  }
  // Out-of-roster inputs never reach the replay loop, but malformed ones must retain
  // the same diagnostic as the eager reader rather than being silently treated as rows.
  if (!reportEntryIds.has(id)) {
    try { readJson(path.join(args.dir, file)) } catch (error) {
      malformed.push({ file, error: String(error?.message || error) })
      continue
    }
  }
  probeFiles.set(id, path.join(args.dir, file))
}
reportProgress('probes_indexed', { files: probeFiles.size, malformed: malformed.length }, true)

const summary = {
  schemaVersion: 12,
  generatedAt: new Date().toISOString(),
  corpus: path.basename(args.dir),
  // How the release index's snapshot was used (benchmark-release-index.mjs): 'with_index' numbers are labelled and never certify.
  releaseIndex: { mode: RELEASE_INDEX_MODE, connected: releaseIndexConnected(RELEASE_INDEX_MODE) },
  library: {
    path: path.relative(root, libraryPath) || libraryPath,
    sha256: librarySha256,
    schemaVersion: library.schemaVersion || null,
    expectedSchemaVersion: expectedLibrarySchemaVersion,
    entries: entries.length,
    sourceExportedAt: library.exportedAt || null,
    expectedMalRows: args.expect,
    declaredCount: libraryDeclaredCount,
    malRows: libraryMalRows,
    mappedMalRows: libraryMalRows == null ? null : entries.length,
    noEquivalentMalRows: libraryMalRows == null ? null : libraryUnmappedMalIds.length,
    ambiguousMalRows: libraryMalRows == null ? null : libraryAmbiguousMalIds.length,
    accountedMalRows: libraryMalRows == null
      ? null
      : entries.length + libraryUnmappedMalIds.length + libraryAmbiguousMalIds.length,
    noEquivalentMalIdsSha256: libraryMalRows == null ? null : sha256(JSON.stringify(libraryUnmappedMalIds)),
    ambiguousMalIdsSha256: libraryMalRows == null ? null : sha256(JSON.stringify(libraryAmbiguousMalIds)),
    malRankingSource: library?.malRanking?.source || null,
    malRankingRawRowsSha256: library?.malRanking?.deduplication?.rawRowsSha256 || null,
    malRankingSelectedRowsSha256: library?.malRanking?.deduplication?.selectedRowsSha256 || null,
    malRankingDeduplication: library?.malRanking?.deduplication || null,
    malUserListVersion: library?.malUserList?.version || null,
    malUserListSource: library?.malUserList?.source || null,
    malUserListRowsSha256: library?.malUserList?.sourceRowsSha256 || null
  },
  run: {
    scope: BENCHMARK_SCOPE,
    requireCurrentSource: args.requireCurrentSource,
    allowStaleSource: args.allowStaleSource,
    sourceFreshnessMode: args.allowStaleSource ? 'historical_diagnostic_only' : 'current_checkout_required',
    requireMalUniverse: args.requireMalUniverse,
    manifestFingerprint: null,
    policySha256: null,
    workload: null,
    deliveryScope: null,
    relationsArtifactSha256: null,
    runtimeClock: null,
    benchmarkRunLockPresent,
    // Derived after the rows are replayed. File-manifest certification concerns the
    // episode-one release choice and selected torrent metadata/filenames. Runtime placement
    // is reported separately and never implies that media bytes were decoded.
    allPickerSelectionsFileManifestVerified: false,
    allPickerSelectionsRuntimeFileMappingVerified: false
  },
  diagnostics: {
    runtimeFileMappingUnprovenIds: [],
    runtimeFileMappingIssues: {},
    // Rows recorded while a since-removed search host (REMOVED_SEARCH_HOSTS) was still asked.
    // They replay as recorded, but the current app could not reproduce what that host added:
    // `legacyRemovedHostIds` asked it, `legacyRemovedHostSelectionIds` delivered its release.
    legacyRemovedHostIds: [],
    legacyRemovedHostSelectionIds: [],
    // Rows recorded while a since-removed search route (REMOVED_SEARCH_ROUTES: the `.org`
    // archive) was still asked. `legacyRemovedRouteIds` asked it; the transport kept no
    // response content, so `legacyRemovedRouteSelectionIds` lists those that delivered a
    // release from the route's host, which the route may have supplied.
    legacyRemovedRouteIds: [],
    legacyRemovedRouteSelectionIds: []
  },
  integrity: {
    invalidLibraryEntryIndexes: invalidLibraryEntries,
    duplicateLibraryIds,
    librarySchemaMismatch: library.schemaVersion !== expectedLibrarySchemaVersion,
    libraryTypedRelationIssueIds,
    libraryCertifiedInputIssueIds,
    libraryCertifiedInputIssues,
    libraryUniverseIssues,
    libraryUserListIssues,
    runManifestIssues: [],
    missingProbeIds: [],
    verdictComputationFailureIds: [],
    outOfCorpusProbeIds: [],
    malformedProbeFiles: malformed,
    rowIdMismatchIds: [],
    exclusionMismatchIds: [],
    excludedProbeInvalidIds: [],
    excludedProbeIssues: {},
    missingTargetSnapshotIds: [],
    targetSnapshotMismatchIds: [],
    missingRawIdentityIds: [],
    missingTargetEvidenceIds: [],
    malformedTargetEvidenceIds: [],
    targetEvidenceDigestMismatchIds: [],
    targetIdentityEvidenceMismatchIds: [],
    targetEpisodeEvidenceMismatchIds: [],
    targetParentEvidenceMismatchIds: [],
    targetEvidenceIssues: {},
    missingSelectionIds: [],
    strictPolicyMismatchIds: [],
    strictPolicyIssues: {},
    missingStrictReplayIds: [],
    strictReplayIssues: {},
    strictReplayCascadeMismatchIds: [],
    strictReplayTransportMismatchIds: [],
    strictReplayRuntimeInputMismatchIds: [],
    strictReplayRuntimeCacheMismatchIds: [],
    strictReplayRuntimeClockMismatchIds: [],
    strictRelationsArtifactIssues: [],
    strictReplayCandidatePoolTraceMismatchIds: [],
    // R6 (transport v11): the row's probe re-executed offline from its recorded answers did not
    // reproduce its pool, pick, skips, walk or status, or asked for an answer the row lacks.
    strictReexecutionMismatchIds: [],
    strictReexecutionIssues: {},
    sourceHealthMismatchIds: [],
    unprovenSourceFailureIds: [],
    // Deletion safety (v9): nyaa could not confirm the chosen torrent, so nothing was delivered
    // and the next poll retries. Its own retryable hole, never filed as a source timeout.
    nyaaExistenceUnconfirmedIds: [],
    unprovenMetadataFailureIds: [],
    metadataFailureStatusMismatchIds: [],
    strictReplayTargetMutationMismatchIds: [],
    strictPickerReplayMismatchIds: [],
    strictPickerReplayUnprovenIds: [],
    strictPickerReplayIssues: {},
    selectionReplayMismatchIds: [],
    selectionPickerTraceMismatchIds: [],
    selectedOperationalFinalityUnprovenIds: [],
    selectedWithoutTorrentIds: [],
    missingSelectedFileVerificationIds: [],
    selectedFileManifestUnavailableIds: [],
    selectedFileManifestHashMismatchIds: [],
    missingSelectedTorrentEvidenceIds: [],
    selectedTorrentEvidencePathInvalidIds: [],
    selectedTorrentEvidenceMissingIds: [],
    selectedTorrentEvidenceHashMismatchIds: [],
    selectedTorrentEvidenceSizeMismatchIds: [],
    selectedTorrentEvidenceParseFailureIds: [],
    selectedTorrentEvidenceManifestMismatchIds: [],
    selectedFileDeliveryPlanMismatchIds: [],
    selectedFileDeliveryHintMismatchIds: [],
    selectedFileVerificationReplayMismatchIds: [],
    selectedFileTransportMismatchIds: [],
    selectedMetadataResolverInvalidIds: [],
    selectedPostCascadeTransportInvalidIds: [],
    selectedTorrentSafetyEvidenceInvalidIds: [],
    selectedTorrentSafetyRejectedIds: [],
    currentSourceProvenanceIssues: [],
    runManifestRowMismatchIds: [],
    scopeMismatchIds: []
  },
  counts: {
    total: reportEntries.length,
    excluded: 0,
    excludedNotYetReleased: 0,
    excludedCancelled: 0,
    excludedUnsupportedMusic: 0,
    unprovenSourceFailures: 0,
    nyaaExistenceUnconfirmed: 0,
    unprovenMetadataFailures: 0,
    optionalSourceDegraded: 0,
    selectedAvailabilityVerified: 0,
    eligible: 0,
    selected: 0,
    noSelection: 0,
    privateTrackerOnly: 0,
    selectedTitleVerified: 0,
    selectedTitleAmbiguous: 0,
    selectedTitleContradicted: 0,
    selectedOperationalFinalityUnproven: 0,
    certifiedSelections: 0,
    // v17: certified selections delivered over Usenet (inside certifiedSelections), and NZB deliveries the replay could not certify.
    certifiedUsenetSelections: 0,
    usenetDeliveryUnproven: 0,
    selectedFileManifestVerified: 0,
    selectedFileVerified: 0,
    selectedFileAmbiguous: 0,
    selectedFileContradicted: 0,
    selectedFileUnavailable: 0,
    selectedRuntimeFileMappingUnproven: 0,
    selectedTorrentSafetyRejected: 0,
    selectedFileWholePackFallback: 0
  },
  byRank: {},
  rows: [],
  cohort: { format: args.format, idsFile: args.idsFile || null, entries: reportEntries.length, fullLibraryEntries: entries.length },
  strictReady: false
}

const strictRunManifest = strictRunManifestEvidence(args.dir, librarySha256, library.schemaVersion)
summary.run.manifestFingerprint = strictRunManifest.manifest?.fingerprint || null
summary.run.deliveryScope = strictRunManifest.manifest?.strictAutograbPolicy?.deliveryScope || null
summary.run.workload = strictRunManifest.manifest?.strictAutograbPolicy?.workload || null
summary.run.runtimeClock = strictRunManifest.manifest?.runtimeClock || null
if (strictRunManifest.manifest?.targetedScope) summary.run.targetedScope = strictRunManifest.manifest.targetedScope
// R5/R7: where a v11 run's answers came from. A pinned run (--reuse-from) reuses another run's
// answers, existence and seeders included: it is a pinned replay of that run, not a live
// certificate, and the report says so. Never the store's own path; the reuse source as given.
summary.run.responseStore = null
{
  let storeMeta = null
  try { storeMeta = JSON.parse(fs.readFileSync(path.join(args.dir, 'responses', 'store.json'), 'utf8')) } catch {}
  if (storeMeta && typeof storeMeta === 'object') {
    summary.run.responseStore = {
      version: typeof storeMeta.version === 'string' ? storeMeta.version : null,
      mode: storeMeta.mode === 'pinned' ? 'pinned' : storeMeta.mode === 'live' ? 'live' : 'invalid',
      reuseFrom: typeof storeMeta.reuseFrom === 'string' ? storeMeta.reuseFrom : null,
      maxResponseAgeMs: Number.isSafeInteger(storeMeta.maxResponseAgeMs) ? storeMeta.maxResponseAgeMs : null,
      createdAt: typeof storeMeta.createdAt === 'string' ? storeMeta.createdAt : null
    }
  }
}
summary.integrity.runManifestIssues.push(...strictRunManifest.issues)
if (args.fastRead) summary.integrity.runManifestIssues.push('fast_read_root_seal_skipped')
if (benchmarkRunLockPresent) summary.integrity.runManifestIssues.push('benchmark_run_lock_present')
const currentSourceProvenance = args.requireCurrentSource
  ? currentSourceProvenanceIssues(args.dir, librarySha256)
  : { issues: [], manifest: null }
summary.integrity.currentSourceProvenanceIssues.push(...currentSourceProvenance.issues)

// Relations are the one deliberately run-pinned input shared across otherwise isolated
// cascades. Load it once from the corpus (never from this process) and bind every row's
// receipt to this exact artifact before the offline picker can use it.
const hasEligibleLibraryEntry = entries.some((entry) => !exclusionStatus(entry))
const strictRelationsArtifactContext = {
  runManifestFingerprint: strictRunManifest.manifest?.fingerprint || null,
  policySha256: strictRunManifest.manifest?.strictAutograbPolicy?.policySha256 || null,
  benchmarkScope: BENCHMARK_SCOPE
}
const strictRelationsArtifact = hasEligibleLibraryEntry
  ? loadRelationsArtifact(args.dir, strictRelationsArtifactContext)
  : { state: 'not_required', artifact: null, artifactSha256: null, issues: [] }
if (strictRelationsArtifact.state !== 'loaded' && strictRelationsArtifact.state !== 'not_required') {
  summary.integrity.strictRelationsArtifactIssues.push(`relations_artifact_${strictRelationsArtifact.state}`)
}
summary.run.relationsArtifactSha256 = strictRelationsArtifact.artifactSha256

// A strict corpus is bound to one frozen library. Extra rows usually mean an old run was
// mixed into this directory; report them rather than quietly treating them as harmless.
for (const id of probeFiles.keys()) if (!expectedIds.has(id)) summary.integrity.outOfCorpusProbeIds.push(id)
if (strictRunManifest.manifest?.targetedScope) {
  if (targetedProbeFilenameIssues.length) summary.integrity.runManifestIssues.push('targeted_scope_invalid_probe_filename')
  try { assertTargetedProbeIds(strictRunManifest.manifest.targetedScope, allNumericProbeIds, { requireComplete: true }) }
  catch (error) { summary.integrity.runManifestIssues.push(error.message) }
}

function sameJson (left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** No legacy verifier compatibility: current evidence must match the current replay exactly. */
function sameVerificationEvidence (left, right) {
  return sameJson(left, right)
}

/**
 * The raw torrent commits to every path that WebTorrent will see, not only the video path
 * chosen for delivery. A selected episode beside a dangerous executable is a safe AutoGrab
 * result only as 'deselected': the selection names no dangerous file and the worker's store
 * never writes one. Keep this schema explicit so a verifier regression cannot silently
 * make that veto disappear from a benchmark report.
 */
function torrentSafetyEvidenceIssues (safety) {
  if (!isRecord(safety)) return ['torrent_safety_missing_or_malformed']
  if (!['accepted', 'deselected', 'rejected', 'unavailable'].includes(safety.verdict)) {
    return ['torrent_safety_verdict_invalid']
  }
  if (!Array.isArray(safety.dangerousFiles) || safety.dangerousFiles.some((file) => !String(file || '').trim())) {
    return ['torrent_safety_dangerous_files_invalid']
  }
  if (safety.verdict === 'accepted' && safety.dangerousFiles.length) {
    return ['torrent_safety_accepted_with_dangerous_files']
  }
  if (['rejected', 'deselected'].includes(safety.verdict) && !safety.dangerousFiles.length) {
    return [`torrent_safety_${safety.verdict}_without_dangerous_file`]
  }
  return []
}

/** Mirror the legacy `fileHashFor(infoHash, file.name, file.size)` worker identity exactly. */
function seasonalWorkerFileHash (infoHash, file) {
  const normalizedHash = String(infoHash || '').trim().toLowerCase()
  const rawPath = String(file?.name || file?.path || '').replace(/\\/g, '/')
  const name = rawPath.split('/').filter(Boolean).at(-1) || ''
  const size = Number(file?.size ?? file?.length)
  if (!/^[a-f0-9]{40,64}$/i.test(normalizedHash) || !name || !Number.isFinite(size) || size < 0) return null
  return createHash('sha1').update(`${normalizedHash}:${name}:${size}`).digest('hex')
}

/**
 * The worker will not publish a target mapping when that mapping's legacy file identity is
 * shared by another video in the same torrent. It intentionally checks all video paths,
 * because two season directories can expose the same `file.name` and byte length.
 */
function seasonalWorkerCollidingVideoFileIndexes (manifest) {
  const files = Array.isArray(manifest?.files) ? manifest.files : []
  const byHash = new Map()
  for (const [index, file] of files.entries()) {
    if (!isVideoFilePath(file?.path || file?.name || '')) continue
    const hash = seasonalWorkerFileHash(manifest?.infoHash, file)
    if (!hash) return null
    const indexes = byHash.get(hash) || []
    indexes.push(index)
    byHash.set(hash, indexes)
  }
  return new Set([...byHash.values()].filter((indexes) => indexes.length > 1).flat())
}

/**
 * Replay `WebTorrentClient.selectWantedFiles` for this one freshly staged strict intent.
 *
 * The stored delivery selection was calculated in the renderer against the broader target.
 * The worker deliberately repeats selection after runtime-proof normalization; title/relation
 * fields are bounded at that boundary, and a provider hint can therefore resolve differently.
 * A strict certificate must never attribute the renderer's safer static selection to files
 * the worker would actually select.
 */
function replaySeasonalWorkerFileSelection (manifest, stageIntent, proof, delivery, catalogReference) {
  const files = Array.isArray(manifest?.files) ? manifest.files : []
  const videoIndexes = files.flatMap((file, index) =>
    isVideoFilePath(file?.path || file?.name || '') ? [index] : []
  )
  let selection
  try {
    selection = seasonalManifestIntentFileSelection(manifest, stageIntent, {
      target: proof?.target,
      candidate: proof?.candidate,
      catalogReference
    })
  } catch {
    return { ok: false, issues: ['runtime_mapping_worker_file_selection_replay_error'], selectedFileIndexes: [], wholePackFallback: false }
  }
  const selectedFromIntent = Array.isArray(selection?.selectedFileIndexes)
    ? selection.selectedFileIndexes.map(Number).filter((index) => Number.isInteger(index) && index >= 0 && videoIndexes.includes(index))
    : []
  const selectionVetoed = !!selection?.selectionVetoed
  const mayFallback = !selectionVetoed &&
    ((Array.isArray(stageIntent?.wantedEpisodes) && stageIntent.wantedEpisodes.length > 0) ||
      (Array.isArray(stageIntent?.fileIndexHints) && stageIntent.fileIndexHints.length > 0)) &&
    videoIndexes.length > 0
  const fallbackToVideoSet = selectedFromIntent.length === 0 && mayFallback
  const wholePackFallback = fallbackToVideoSet && videoIndexes.length > 1 &&
    seasonalWholePackFallbackIsSafe([selection])
  const selectedFileIndexes = fallbackToVideoSet && seasonalWholePackFallbackIsSafe([selection])
    ? videoIndexes
    : selectedFromIntent
  const issues = []
  if (!selectedFileIndexes.length) issues.push('runtime_mapping_worker_selected_files_empty')
  const staticIndexes = Array.isArray(delivery?.selectedFileIndexes)
    ? delivery.selectedFileIndexes.map(Number)
    : []
  if (!sameJson(staticIndexes, selectedFileIndexes)) {
    issues.push('runtime_mapping_worker_selected_files_mismatch')
  }
  if (Boolean(delivery?.wholePackFallback) !== wholePackFallback) {
    issues.push('runtime_mapping_worker_whole_pack_fallback_mismatch')
  }
  return { ok: issues.length === 0, issues, selectedFileIndexes, wholePackFallback, selection }
}

/**
 * Recreate the final, runtime-only identity gate used by the WebTorrent worker.
 *
 * A verified raw torrent manifest says its selected files match the frozen target.  It does
 * not by itself prove that the worker would publish an `already_local` mapping: the worker
 * first reduces the staged delivery intent to exactly one explicit target→file mapping and
 * then applies the runtime oracle to the normalized proof carried across the renderer/main
 * boundary.  In particular, two otherwise-valid `S02E01` encodes are deliberately
 * suppressed rather than letting whichever finishes first represent the target.
 *
 * This evidence is recomputed from the immutable target, selected candidate, raw manifest,
 * and exact delivery plan.  It is never inferred from the report host's current media cache.
 */
function replaySeasonalRuntimeFileMapping (selected, target, manifest, delivery, catalogReference) {
  const issues = []
  const targetMediaId = Number(target?.anilistId)
  const targetEpisode = Number(target?.nextEpisode)
  const targetReference = Number.isInteger(targetMediaId) && targetMediaId > 0 &&
    Number.isInteger(targetEpisode) && targetEpisode >= 0
    ? { targetMediaId, targetEpisode }
    : null
  if (!targetReference) {
    return { ok: false, issues: ['runtime_mapping_target_reference_invalid'], proof: null, mapping: null, perFile: [] }
  }

  const derivedProof = seasonalRuntimeProofForCandidate(target, selected)
  // The worker applies this normalizer after the proof crosses its MessagePort. Replaying it
  // here means a source target with unbounded/malformed fields cannot certify merely because
  // the broader in-process target happens to make the oracle happy.
  const proof = normalizeSeasonalRuntimeProof(derivedProof, targetReference)
  if (!proof) {
    return { ok: false, issues: ['runtime_mapping_proof_unavailable'], proof: null, mapping: null, perFile: [] }
  }

  const plan = delivery?.deliveryPlan
  const staticSelectedFileIndexes = Array.isArray(delivery?.selectedFileIndexes)
    ? delivery.selectedFileIndexes.map(Number)
    : []
  if (!isRecord(plan) || !Array.isArray(plan.wantedEpisodes) ||
      staticSelectedFileIndexes.some((index) => !Number.isInteger(index) || index < 0) ||
      new Set(staticSelectedFileIndexes).size !== staticSelectedFileIndexes.length ||
      staticSelectedFileIndexes.length === 0) {
    return { ok: false, issues: ['runtime_mapping_delivery_selection_invalid'], proof, mapping: null, perFile: [] }
  }

  const stageIntent = {
    wantedEpisodes: plan.wantedEpisodes,
    extrasTarget: !!plan.extrasTarget,
    ...targetReference,
    ...(Number.isFinite(Number(plan.seasonHint)) && Number(plan.seasonHint) > 0
      ? { seasonHint: Number(plan.seasonHint) }
      : {}),
    ...(String(plan.extrasKind || '').trim() ? { extrasKind: String(plan.extrasKind).trim() } : {}),
    ...(Array.isArray(plan.fileIndexHints) && plan.fileIndexHints.length
      ? { fileIndexHints: plan.fileIndexHints }
      : {}),
    runtimeProof: proof
  }

  const workerSelection = replaySeasonalWorkerFileSelection(manifest, stageIntent, proof, delivery, catalogReference)
  issues.push(...workerSelection.issues)
  // Use the post-normalization worker set for mapping/oracle replay even when it differs
  // from the renderer's static plan. The mismatch is independently fail-closed above, but
  // mapping the static set would hide the exact file set the worker would actually stage.
  const selectedFileIndexes = workerSelection.selectedFileIndexes

  let mapping
  try {
    mapping = seasonalManifestTargetFileMappings(manifest, [stageIntent], { selectedFileIndexes, infoHash: manifest.infoHash,
      catalogReferences: new Map([[`${targetMediaId}:${targetEpisode}`, catalogReference]]) })
  } catch {
    return { ok: false, issues: [...new Set([...issues, 'runtime_mapping_worker_replay_error'])], proof, mapping: null, perFile: [] }
  }
  const mappings = Array.isArray(mapping?.mappings) ? mapping.mappings : []
  const suppressed = Array.isArray(mapping?.suppressed) ? mapping.suppressed : []
  const targetMappings = mappings.filter((entry) =>
    Number(entry?.targetMediaId) === targetReference.targetMediaId &&
    Number(entry?.targetEpisode) === targetReference.targetEpisode
  )
  const targetSuppressed = suppressed.filter((entry) =>
    Number(entry?.targetMediaId) === targetReference.targetMediaId &&
    Number(entry?.targetEpisode) === targetReference.targetEpisode
  )
  if (targetMappings.length !== 1 || targetSuppressed.length) {
    issues.push('runtime_mapping_worker_target_not_unique')
    for (const entry of targetSuppressed) {
      const reason = String(entry?.reason || '').trim()
      if (reason) issues.push(`runtime_mapping_worker_${reason}`)
    }
  }
  const mappedIndex = Number(targetMappings[0]?.fileIndex)
  if (targetMappings.length === 1 && (!Number.isInteger(mappedIndex) || !selectedFileIndexes.includes(mappedIndex))) {
    issues.push('runtime_mapping_worker_selected_file_mismatch')
  }
  const collidingIndexes = seasonalWorkerCollidingVideoFileIndexes(manifest)
  if (collidingIndexes == null) {
    issues.push('runtime_mapping_worker_file_identity_unavailable')
  } else if (targetMappings.length === 1 && collidingIndexes.has(mappedIndex)) {
    issues.push('runtime_mapping_worker_legacy_file_hash_collision')
  }

  const perFile = []
  for (const index of selectedFileIndexes) {
    try {
      const outcome = verifySeasonalRuntimeFileMapping(proof.candidate, proof.target, manifest, index, { catalogReference })
      perFile.push({ index, outcome })
      if (outcome?.verdict !== 'verified') {
        issues.push(`runtime_mapping_file_${index}_${String(outcome?.verdict || 'unavailable')}`)
      }
    } catch {
      issues.push(`runtime_mapping_file_${index}_replay_error`)
    }
  }
  return {
    ok: issues.length === 0,
    issues: [...new Set(issues)],
    proof,
    mapping: { mappings: targetMappings, suppressed: targetSuppressed, workerSelection },
    perFile
  }
}

function nullablePositiveNumber (value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

function nullableFiniteNumber (value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function sameNullableJson (left, right) {
  return left == null && right == null ? true : sameJson(left, right)
}

function isRecord (value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isSha256 (value) {
  return /^[a-f0-9]{64}$/i.test(String(value || ''))
}

function isIsoDate (value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

/** A stable YYYY-MM-DD in the source machine's explicitly frozen IANA timezone. */
function localDateInTimeZone (timestamp, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(timestamp))
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    if (!/^\d{4}$/.test(values.year || '') || !/^\d{2}$/.test(values.month || '') || !/^\d{2}$/.test(values.day || '')) return null
    return `${values.year}-${values.month}-${values.day}`
  } catch {
    return null
  }
}

/**
 * Ranking/freshness and airing decisions must share one manifest-pinned instant across a
 * resumable corpus. Never substitute the report host's clock or timezone for this replay
 * input: crossing midnight in a different zone can change both a remake gate and a pick.
 */
function strictRuntimeClockIssues (clock) {
  const keys = ['version', 'airingEvaluatedAt', 'rankingNow', 'airingTimeZone', 'airingLocalDate', 'evaluationYear']
  if (!exactObjectKeys(clock, keys)) return ['runtime_clock_shape_invalid']
  if (clock.version !== 'strict-runtime-clock-v1' ||
      !Number.isSafeInteger(clock.airingEvaluatedAt) || clock.airingEvaluatedAt <= 0 ||
      !Number.isSafeInteger(clock.rankingNow) || clock.rankingNow <= 0 ||
      clock.rankingNow !== clock.airingEvaluatedAt ||
      !resolvedIanaTimeZone(clock.airingTimeZone)) {
    return ['runtime_clock_value_invalid']
  }
  const localDate = localDateInTimeZone(clock.airingEvaluatedAt, clock.airingTimeZone)
  if (clock.airingLocalDate !== localDate || clock.evaluationYear !== Number(localDate?.slice(0, 4))) {
    return ['runtime_clock_calendar_derivation_invalid']
  }
  return []
}

function strictTargetRuntimeClockIssues (target, clock) {
  if (!isRecord(target) || strictRuntimeClockIssues(clock).length) return ['target_runtime_clock_unavailable']
  for (const field of ['airingEvaluatedAt', 'rankingNow', 'airingTimeZone', 'airingLocalDate', 'evaluationYear']) {
    if (!sameJson(target[field], clock[field])) return ['target_runtime_clock_mismatch']
  }
  return []
}

function strictReplayRuntimeClockIssues (replay, clock) {
  if (strictRuntimeClockIssues(clock).length) return ['replay_runtime_clock_manifest_invalid']
  return sameJson(replay?.runtimeClock, clock) ? [] : ['replay_runtime_clock_manifest_mismatch']
}

function resolvedIanaTimeZone (value) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone
    // The harness persists the runtime's resolved canonical name, not an arbitrary alias.
    return resolved === value ? resolved : null
  } catch {
    return null
  }
}

function nonNegativeInteger (value) {
  const number = Number(value)
  return Number.isInteger(number) && number >= 0
}

/**
 * The policy is deliberately fixed rather than copied from an operator's current profile.
 * Otherwise one run could silently turn on untrusted downloads or Usenet and be compared to
 * another as though both represented stock AutoGrab.
 */
/**
 * @param {string | null} [profileVersion] the recorded row's profile: before v94 (`continuityOrder`) its settings had no Fansub or
 *   Surround weight, and its replay ranks without either row (pick.js `legacyStanding`). Omitted: the current settings.
 */
function canonicalStrictAutograbPolicy (profileVersion = null) {
  // Keep this construction in lock-step with `library-search-audit.mjs`. This is intentionally
  // a full settings snapshot: ranking weights, group choices, blacklist, trust preference,
  // and every other default can change the selected release even when the handful of obvious
  // AutoGrab flags below do not.
  const beforeContinuityOrder = profileVersion != null && VERIFIED_DELIVERY_PROFILES[profileVersion]?.continuityOrder !== true
  const beforeViewingFactors = profileVersion != null && VERIFIED_DELIVERY_PROFILES[profileVersion]?.viewingFactors !== true
  const weights = Object.fromEntries(Object.entries(DEFAULT_SEASONAL.sortEngine.weights)
    .filter(([key]) => !(beforeContinuityOrder && WEIGHTS_SINCE_CONTINUITY_ORDER.includes(key)))
    .filter(([key]) => !(beforeViewingFactors && WEIGHTS_SINCE_VIEWING_FACTORS.includes(key))))
  const settings = {
    ...DEFAULT_SEASONAL,
    sortEngine: { ...DEFAULT_SEASONAL.sortEngine, weights },
    enabled: true,
    autoGrab: true,
    allowUntrustedDownloads: false,
    allowRemake: true,
    autoGrabSize: 'standard',
    groupPriority: 'equivalent',
    usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' }
  }
  return {
    mode: STRICT_AUTOGRAB_POLICY_MODE,
    profileVersion: STRICT_AUTOGRAB_PROFILE_VERSION,
    workload: STRICT_CATALOG_STRESS_WORKLOAD,
    settings,
    globalSettings: {
      adult: 'hentai',
      torrentStreamedDownload: true,
      usenet: { enabled: false }
    },
    deliveryScope: 'fresh_isolated_streamed_stage_v1',
    ledger: STRICT_AUTOGRAB_LEDGER,
    groupAffinity: 'neutral',
    runtimeCache: STRICT_RUNTIME_CACHE_POLICY
  }
}

function strictAutograbPolicyIssues (policy) {
  if (!isRecord(policy)) return ['policy_missing_or_malformed']
  const issues = []
  // The settings of the profile the row was recorded under (before v94: without the Fansub and Surround weights).
  const canonical = canonicalStrictAutograbPolicy(typeof policy.profileVersion === 'string' ? policy.profileVersion : null)
  if (policy.mode !== STRICT_AUTOGRAB_POLICY_MODE) issues.push('policy_mode_invalid')
  if (!supportedStrictProfile(policy.profileVersion)) issues.push('policy_profile_version_invalid')
  if (!sameJson(policy.workload, canonical.workload)) issues.push('policy_workload_not_canonical')
  if (policy.ledger !== STRICT_AUTOGRAB_LEDGER) issues.push('policy_ledger_not_neutral')
  if (policy.groupAffinity !== 'neutral') issues.push('policy_group_affinity_not_neutral')
  if (policy.runtimeCache !== STRICT_RUNTIME_CACHE_POLICY) issues.push('policy_runtime_cache_not_isolated')
  if (!sameJson(policy.settings, canonical.settings)) issues.push('policy_settings_not_canonical')
  if (!sameJson(policy.globalSettings, canonical.globalSettings)) issues.push('policy_global_settings_not_canonical')
  if (policy.deliveryScope !== 'fresh_isolated_streamed_stage_v1') issues.push('policy_delivery_scope_version_invalid')
  const payload = {
    mode: policy.mode,
    profileVersion: policy.profileVersion,
    workload: policy.workload,
    settings: policy.settings,
    globalSettings: policy.globalSettings,
    deliveryScope: policy.deliveryScope,
    ledger: policy.ledger,
    groupAffinity: policy.groupAffinity,
    runtimeCache: policy.runtimeCache
  }
  if (!isSha256(policy.policySha256) || policy.policySha256 !== sha256(JSON.stringify(payload))) {
    issues.push('policy_digest_mismatch')
  }
  return issues
}

function typedRelationEvidenceIssues (media) {
  const issues = []
  for (const edge of media?.relations?.edges || []) {
    const id = Number(edge?.node?.id)
    if (Number.isFinite(id) && !String(edge?.node?.type || '').trim()) {
      issues.push('relation_node_type_missing')
      break
    }
  }
  return issues
}

function strictPositiveAniDbAid (value) {
  const aid = Number(value)
  return Number.isInteger(aid) && aid > 0 ? aid : null
}

const SEARCH_TRANSPORT_METHODS = new Set([
  'searchNyaa',
  'searchNyaaTop',
  'searchAnimetosho',
  // The dropped extended sources (legacy-extended-hosts.mjs): no trace from profile v46 on asks them; earlier traces did,
  // and their failures stay source failures there.
  'searchTorrentio',
  'searchTsukihime',
  // Removed in transport v10 (REMOVED_SEARCH_HOSTS). Older traces still asked it, and its
  // failures stay source failures there rather than vanishing from the health replay.
  'searchTokyoTosho'
])

function isSearchSourceRequest (request) {
  return SEARCH_TRANSPORT_METHODS.has(String(request?.transportMethod || '')) ||
    (request?.source === 'cascade_runtime_input' && request?.runtimeInput?.kind === 'seadex_api')
}

function searchSourceFailureReason (request, requests = [], version = LEGACY_STRICT_AUTOGRAB_TRANSPORT_VERSION) {
  // v11: served, answered definitively, or a hole; no recovery and no breaker exist.
  if (transportIsAnswerDriven(version)) return answerDrivenSearchFailureReason(request)
  const current = transportHasV9Routes(version)
  // Transport v9 (and v10): a breaker refusal left the source unasked, and a failed nyaa.si search its
  // NyaaCacheV2 fallback answered is a routing event, not a hole. Neither exists in v8.
  if (current && request?.skipped === HOST_BREAKER_SKIP_REASON) return HOST_BREAKER_SKIP_REASON
  if (request?.skipped) return null
  if (current && nyaaSearchRecovered(request, requests)) return null
  // A recorded TsukiHime "not indexed" 404 its typed route control proved (traces before profile v46).
  const absence = request?.semanticNotFound
  if (absence?.version === 'tsukihime-semantic-not-found-v1' && typeof absence.body === 'string' &&
      validTsukihimeRouteProof(absence.control, absence.observedAt) && request.status === 404 && absence.url === request.url &&
      sha256(Buffer.from(absence.body)) === request.sha256 &&
      tsukihimeSemantic404(request.url, request.status, absence.body, { route: tsukihimeRoute(request.url), valid: true })) return null
  if (request?.timeout === true) return 'timeout'
  if (request?.ok !== true) return String(request?.error || `http_${request?.status ?? 'failure'}`)
  if (String(request?.error || '')) return String(request.error)
  if (request?.runtimeInput?.kind === 'seadex_api' && request?.sourceValidation?.valid !== true) {
    return String(request?.sourceValidation?.reason || 'seadex_source_unvalidated')
  }
  return null
}

/**
 * Whether a row's recorded run asked a since-removed search host, and whether the release it
 * delivered came from one. Only a transport that still asked the host counts: a later trace
 * naming it is already invalid evidence (`transport_removed_host_request`).
 */
function legacyRemovedHostUse (row) {
  const trace = row?.strictReplay?.transport
  const recorded = host => REMOVED_SEARCH_HOSTS[host]?.recordedBy.has(trace?.version) === true
  const requests = Array.isArray(trace?.requests) ? trace.requests : []
  const asked = requests.some(request => {
    const host = removedSearchHost(request)
    return host != null && recorded(host)
  })
  const selectedHost = String(row?.productionSelection?.selected?.host || '').trim().toLowerCase()
  const selected = row?.productionSelection?.ok === true && recorded(selectedHost)
  return { asked: asked || selected, selected }
}

/**
 * Whether a row's recorded run asked a since-removed search route (REMOVED_SEARCH_ROUTES), and
 * whether it then delivered a release from that route's host, which the route may have supplied.
 */
function legacyRemovedRouteUse (row) {
  const trace = row?.strictReplay?.transport
  const requests = Array.isArray(trace?.requests) ? trace.requests : []
  const used = Object.values(REMOVED_SEARCH_ROUTES)
    .filter(route => route.recordedBy.has(trace?.version) && requests.some(request => route.matches(request)))
  const selectedHost = String(row?.productionSelection?.selected?.host || '').trim().toLowerCase()
  const selected = row?.productionSelection?.ok === true && used.some(route => route.selectionHost === selectedHost)
  return { asked: used.length > 0, selected }
}

/** Independently rebuild the transport's search-health receipt before using a row in rates. */
function strictSearchSourceHealthReplay (trace) {
  if (!isRecord(trace) || !Array.isArray(trace.requests)) {
    return { verdict: 'unproven', issues: ['source_health_trace_missing'] }
  }
  const issues = []
  for (const request of trace.requests) {
    if (request?.runtimeInput?.kind !== 'seadex_api' || request?.ok !== true || request?.skipped) continue
    const validation = request.sourceValidation
    let requestTarget = null
    try {
      const filters = new URL(request.url).searchParams.getAll('filter')
      const match = filters.length === 1 ? /^alID=(\d+)$/.exec(filters[0]) : null
      requestTarget = match ? Number(match[1]) : null
    } catch {}
    const validShape = exactObjectKeys(validation, ['version', 'targetAnilistId', 'valid', 'reason', 'entryCount']) &&
      validation.version === 'seadex-source-validation-v1' &&
      Number.isSafeInteger(requestTarget) && requestTarget > 0 &&
      Number(validation.targetAnilistId) === requestTarget &&
      typeof validation.valid === 'boolean' &&
      (validation.entryCount == null || nonNegativeInteger(validation.entryCount)) &&
      (validation.valid
        ? validation.reason == null && nonNegativeInteger(validation.entryCount)
        : ['request_target_invalid', 'items_missing', 'response_target_mismatch', 'invalid_json'].includes(validation.reason))
    if (!validShape) issues.push('seadex_source_validation_invalid')
  }
  const current = transportHasV9Routes(trace.version)
  const answerDriven = transportIsAnswerDriven(trace.version)
  const requests = trace.requests.filter((request) => isSearchSourceRequest(request) && (answerDriven
    ? answerDrivenSearchCounted(request)
    : (!request?.skipped || (current && request.skipped === HOST_BREAKER_SKIP_REASON))))
  const failures = requests.flatMap((request) => {
    const reason = searchSourceFailureReason(request, trace.requests, trace.version)
    return reason == null
      ? []
      : [{ requestId: Number(request?.id), host: String(request?.host || ''), reason }]
  })
  if (!requests.length) failures.push({ requestId: null, host: null, reason: 'no_search_source_requests' })
  const expected = {
    version: sourceHealthVersionForTransport(trace.version),
    verdict: failures.length ? 'unproven' : 'healthy',
    requestIds: requests.map((request) => Number(request.id)),
    failures
  }
  if (!sameJson(trace.sourceHealth, expected)) issues.push('source_health_receipt_mismatch')
  return { verdict: expected.verdict, issues, sourceHealth: expected }
}

/** The c/f/q triple a nyaa RSS URL asks, for binding a cache fallback to its nyaa.si twin. */
function nyaaSearchQueryKey (rawUrl) {
  try {
    const params = new URL(rawUrl).searchParams
    return JSON.stringify([params.get('c'), params.get('f'), params.get('q')])
  } catch {
    return null
  }
}

/**
 * Which search URLs a recorded request may carry, per transport version.
 *
 * v8 traces predate the NyaaCacheV2 fallback, the Torznab route and the host breakers, so a
 * v8 trace naming any of them is forged or mislabelled. A v9 trace must carry exactly the
 * app's routes: nyaa.si / sukebei.nyaa.si RSS and seeder-sorted HTML; NyaaCacheV2 RSS only as
 * the fallback of a failed nyaa.si request for the same query (and named back by it through
 * `recoveredBy` when it answered); and Anime Tosho NEW's JSON and Torznab endpoints.
 * @param {any} request
 * @param {any[]} requests
 * @param {unknown} version
 * @returns {string | null}
 */
function strictSearchRouteIssue (request, requests, version) {
  const method = String(request?.transportMethod || '')
  const payload = request?.request?.payload
  if (transportIsAnswerDriven(version)) return answerDrivenRouteIssue(request)
  if (!transportHasV9Routes(version)) {
    return request?.recoveredBy != null || request?.skipped === HOST_BREAKER_SKIP_REASON ||
      ['torznab', 'nyaa_cache_fallback'].includes(payload?.route) ? 'transport_route_version_mismatch' : null
  }
  // A host the app no longer asks cannot appear in a trace recorded after its removal.
  const removed = removedSearchHost(request)
  if (removed && hostRemovedFromTransport(removed, version)) return 'transport_removed_host_request'
  // The link must be real; whether the recovery counted (in time) is source health's call.
  if (request.recoveredBy != null && !nyaaSearchRecoveryLinked(request, requests)) return 'transport_nyaa_recovery_invalid'
  if (request.skipped) {
    // The v9 transport skips a search for exactly two reasons: the Anime Tosho feed breaker,
    // and a nyaa query past the URL length limit. Anything else — the removed `.org` archive's
    // `archive_year_gate` included — is a source hole no v9 transport can produce.
    if (request.skipped === HOST_BREAKER_SKIP_REASON) {
      return request.host !== 'animetosho' || method !== 'searchAnimetosho' ? 'transport_breaker_skip_invalid' : null
    }
    const urlTooLong = /^url_too_long:\d+>\d+$/.test(String(request.skipped))
    return urlTooLong && method === 'searchNyaa' && ['nyaa', 'sukebei'].includes(request.host)
      ? null : 'transport_skip_reason_invalid'
  }
  if (method === 'searchNyaa') {
    const route = classifyNyaaSearchUrl(request.url)
    if (!route || route.kind !== 'rss' || route.host !== request.host) return 'transport_nyaa_url_invalid'
    if (route.via === 'origin') return payload?.route == null ? null : 'transport_nyaa_url_invalid'
    const originId = Number(payload?.fallbackFor)
    const origin = Number.isSafeInteger(originId) && originId < Number(request.id)
      ? requests.find(entry => Number(entry?.id) === originId) : null
    const originFailed = origin && (origin.ok !== true || origin.timeout === true || String(origin.error || ''))
    const answered = request.ok === true && request.timeout !== true && !String(request.error || '')
    if (payload?.route !== 'nyaa_cache_fallback' || !origin || !originFailed || origin.skipped ||
        origin.transportMethod !== 'searchNyaa' || origin.host !== request.host ||
        classifyNyaaSearchUrl(origin.url)?.via !== 'origin' ||
        nyaaSearchQueryKey(origin.url) !== nyaaSearchQueryKey(request.url) ||
        (answered ? origin.recoveredBy !== Number(request.id) : origin.recoveredBy != null)) {
      return 'transport_nyaa_cache_fallback_unbound'
    }
    return null
  }
  if (method === 'searchNyaaTop') {
    const route = classifyNyaaSearchUrl(request.url)
    return route && route.via === 'origin' && route.kind === 'html' && route.host === request.host
      ? null : 'transport_nyaa_url_invalid'
  }
  if (method === 'searchAnimetosho') {
    if (!isAnimetoshoSearchUrl(request.url)) return 'transport_animetosho_url_invalid'
    const torznab = payload?.route === 'torznab'
    if (torznab !== (new URL(request.url).pathname === '/api')) return 'transport_animetosho_url_invalid'
    if (torznab && request.url !== animetoshoTorznabUrl({ malId: payload.malId, episode: payload.episode, movie: payload.movie === true })) {
      return 'transport_animetosho_url_invalid'
    }
    // Torznab runs alongside the eid/aid routes as one short attempt (app and transport alike),
    // so a stalled `/api` cannot hold the host to its deadline.
    if (torznab && request.retryPolicy?.kind !== 'no_retry') return 'transport_torznab_retry_policy_invalid'
  }
  return null
}

/**
 * Transport v11's routes (`answerDrivenSearchRouteIssue`, scripts/strict-transport-v11.mjs), after
 * the removed-host rule every transport shares.
 * @param {any} request
 * @returns {string | null}
 */
function answerDrivenRouteIssue (request) {
  const removed = removedSearchHost(request)
  if (removed && hostRemovedFromTransport(removed, STRICT_AUTOGRAB_TRANSPORT_V11)) return 'transport_removed_host_request'
  return answerDrivenSearchRouteIssue(request)
}

/**
 * v9: a recorded Torznab request is the app's request for THIS target, not just a URL that
 * agrees with its own payload. The cascade asks `animetoshoTorznabRequest(target, ep)` with
 * the cascade episode (`preferredSearchEpisode`), so every Torznab payload (a breaker skip of
 * one included) must name the target's MAL id, `t=movie` exactly for a MOVIE, and that
 * episode; a target without a MAL id never asks it. And when the Anime Tosho host ran for a
 * target with a MAL id, the Torznab route was asked (or skipped by the breaker) too.
 * @param {any} trace
 * @param {any} target the cascade's target (`targetSnapshot`)
 * @returns {string[]}
 */
function strictTorznabTargetIssues (trace, target) {
  if (!isRecord(trace) || !transportHasV9Hosts(trace.version) || !Array.isArray(trace.requests) || !isRecord(target)) return []
  const expected = animetoshoTorznabRequest(target, preferredSearchEpisode(target) || target.nextEpisode)
  const issues = new Set()
  let hostRan = false
  let asked = false
  for (const request of trace.requests) {
    if (request?.transportMethod !== 'searchAnimetosho') continue
    hostRan = true
    const payload = request?.request?.payload
    if (payload?.route !== 'torznab') continue
    asked = true
    if (!expected) { issues.add('transport_torznab_target_mal_id_missing'); continue }
    if (payload.malId !== expected.malId) issues.add('transport_torznab_target_mal_id_mismatch')
    if ((payload.movie === true) !== expected.movie) issues.add('transport_torznab_target_format_mismatch')
    if ((payload.episode ?? null) !== (expected.episode ?? null)) issues.add('transport_torznab_target_episode_mismatch')
  }
  if (expected && hostRan && !asked) issues.add('transport_torznab_request_missing')
  return [...issues]
}

/** The transport keeps response digests, not content, but the trace must still be replayable. */
function strictTransportTraceIssues (trace, targetId, profileVersion = null) {
  if (!isRecord(trace)) return ['transport_trace_missing_or_malformed']
  const issues = []
  if (!SUPPORTED_STRICT_TRANSPORT_VERSIONS.has(trace.version) ||
      (profileVersion != null && trace.version !== transportVersionForProfile(profileVersion))) issues.push('transport_version_invalid')
  if (!String(trace.runId || '').trim()) issues.push('transport_run_id_missing')
  if (!isIsoDate(trace.startedAt) || !isIsoDate(trace.endedAt)) issues.push('transport_time_invalid')
  if (!isRecord(trace.meta) || Number(trace.meta.targetId) !== Number(targetId)) issues.push('transport_target_mismatch')
  if (!(Number.isFinite(Number(trace.requestDeadlineMs)) && Number(trace.requestDeadlineMs) > 0 && Number(trace.requestDeadlineMs) <= 60_000)) {
    issues.push('transport_deadline_invalid')
  }
  if (!(Number.isFinite(Number(trace.maxResponseBytes)) && Number(trace.maxResponseBytes) > 0)) {
    issues.push('transport_response_limit_invalid')
  }
  if (!Array.isArray(trace.requests) || !trace.requests.length) return [...issues, 'transport_requests_missing']
  const seenIds = new Set()
  for (const [index, request] of trace.requests.entries()) {
    if (!isRecord(request)) {
      issues.push('transport_request_malformed')
      break
    }
    if (!Number.isInteger(Number(request.id)) || Number(request.id) !== index + 1 || seenIds.has(Number(request.id))) {
      issues.push('transport_request_id_invalid')
      break
    }
    seenIds.add(Number(request.id))
    const runtimeInputRequest = request.source === 'cascade_runtime_input'
    const validMethod = runtimeInputRequest
      ? ['GET', 'POST', 'HEAD'].includes(request.method)
      : request.method === 'GET'
    if (!String(request.host || '').trim() || !validMethod || !String(request.transportMethod || '').trim()) {
      issues.push('transport_request_identity_invalid')
      break
    }
    if (!isRecord(request.request) || !Object.hasOwn(request.request, 'payload') || !Object.hasOwn(request.request, 'options')) {
      issues.push('transport_request_payload_missing')
      break
    }
    if (request.responseFacts != null) {
      const facts = request.responseFacts
      const validTitleFact = isRecord(facts) &&
        Object.keys(facts).length === 1 &&
        Object.hasOwn(facts, 'anidbAid') &&
        (facts.anidbAid == null || strictPositiveAniDbAid(facts.anidbAid) != null) &&
        request.host === 'animetosho' &&
        request.transportMethod === 'searchAnimetosho' &&
        request.request.payload?.route === 'title'
      if (!validTitleFact) {
        issues.push('transport_response_facts_invalid')
        break
      }
    }
    if (!isIsoDate(request.startedAt) || !isIsoDate(request.finishedAt) || !(Number.isFinite(Number(request.durationMs)) && Number(request.durationMs) >= 0)) {
      issues.push('transport_request_timing_invalid')
      break
    }
    if (typeof request.ok !== 'boolean' || typeof request.timeout !== 'boolean') {
      issues.push('transport_request_outcome_invalid')
      break
    }
    if (request.status != null && !Number.isFinite(Number(request.status))) {
      issues.push('transport_request_status_invalid')
      break
    }
    if (request.byteLength != null && !(Number.isFinite(Number(request.byteLength)) && Number(request.byteLength) >= 0)) {
      issues.push('transport_request_size_invalid')
      break
    }
    if (request.sha256 != null && !isSha256(request.sha256)) {
      issues.push('transport_request_digest_invalid')
      break
    }
    if (request.parsedItemCount != null && !nonNegativeInteger(request.parsedItemCount)) {
      issues.push('transport_request_parse_count_invalid')
      break
    }
    if (request.error != null && typeof request.error !== 'string') {
      issues.push('transport_request_error_invalid')
      break
    }
    if (!request.skipped && (!String(request.url || '').trim() || (request.ok && (!isSha256(request.sha256) || !nonNegativeInteger(request.byteLength))))) {
      issues.push('transport_request_evidence_invalid')
      break
    }
    if (transportIsAnswerDriven(trace.version)) {
      // v11: one retry-until-served chain per request, no host deadline, no cache route.
      const routeIssue = strictSearchRouteIssue(request, trace.requests, trace.version)
      if (routeIssue) {
        issues.push(routeIssue)
        break
      }
      const servedIssue = servedRequestIssue(request)
      if (servedIssue) {
        issues.push(servedIssue)
        break
      }
      continue
    }
    const retryPolicy = request.retryPolicy
    if (!isRecord(retryPolicy)) {
      issues.push('transport_retry_policy_missing')
      break
    }
    const retrying = retryPolicy.kind === 'electron_http_fetchText_v1'
    const noRetry = retryPolicy.kind === 'no_retry'
    const expectedRetries = retrying ? 2 : 0
    const expectedDelay = retrying ? 400 : 0
    if ((!retrying && !noRetry) || Number(retryPolicy.retries) !== expectedRetries || Number(retryPolicy.baseDelayMs) !== expectedDelay) {
      issues.push('transport_retry_policy_invalid')
      break
    }
    if (!nonNegativeInteger(request.attemptCount) || !Array.isArray(request.attempts) || Number(request.attemptCount) !== request.attempts.length) {
      issues.push('transport_attempt_count_invalid')
      break
    }
    const routeIssue = strictSearchRouteIssue(request, trace.requests, trace.version)
    if (routeIssue) {
      issues.push(routeIssue)
      break
    }
    if (request.skipped) {
      if (request.attempts.length !== 0 || request.attemptCount !== 0 || !noRetry) {
        issues.push('transport_skipped_attempts_invalid')
        break
      }
      continue
    }
    const maxAttempts = expectedRetries + 1
    const hostDeadline = request.request?.options?.deadlineAt
    const hasHostDeadline = hostDeadline != null
    if (request.host === 'animetosho' && request.transportMethod === 'searchAnimetosho' && !hasHostDeadline) {
      issues.push('transport_host_deadline_missing')
      break
    }
    // Transport v9 (and v10) also hands the cascade's nyaa host deadline to `searchNyaa` (it bounds
    // nyaa.si's timeout and its NyaaCacheV2 fallback); nothing else carries one.
    const deadlineCarrier = (request.host === 'animetosho' && request.transportMethod === 'searchAnimetosho') ||
      (transportHasV9Routes(trace.version) && request.transportMethod === 'searchNyaa' &&
        ['nyaa', 'sukebei'].includes(request.host))
    if (hasHostDeadline && (!deadlineCarrier ||
        typeof hostDeadline !== 'number' || !Number.isFinite(hostDeadline) || hostDeadline <= 0)) {
      issues.push('transport_host_deadline_invalid')
      break
    }
    const terminalAttempt = request.attempts.at(-1)
    const hasTerminalAbort = isRecord(terminalAttempt) && ['cascade_deadline_aborted', 'host_deadline_aborted'].includes(terminalAttempt.terminal)
    const networkAttemptCount = request.attempts.length - (hasTerminalAbort ? 1 : 0)
    // `endRun()` may land during a retry delay, where no HTTP attempt is alive to record
    // the abort. In that one case the transport appends a final synthetic closure. It is
    // not a fourth retry: all preceding attempts remain the bounded 1/3 network attempts.
    if ((!networkAttemptCount && !(hasHostDeadline && terminalAttempt?.terminal === 'host_deadline_aborted')) || networkAttemptCount > maxAttempts || request.attempts.length > maxAttempts + 1) {
      issues.push('transport_attempts_missing_or_excessive')
      break
    }
    for (const [attemptIndex, attempt] of request.attempts.entries()) {
      if (!isRecord(attempt)) {
        issues.push('transport_attempt_malformed')
        break
      }
      const terminal = ['cascade_deadline_aborted', 'host_deadline_aborted'].includes(attempt.terminal)
      if (Number(attempt.attempt) !== attemptIndex + 1 || Number(attempt.maxAttempts) !== maxAttempts) {
        issues.push('transport_attempt_sequence_invalid')
        break
      }
      if (!isIsoDate(attempt.startedAt) || !isIsoDate(attempt.finishedAt) || !(Number.isFinite(Number(attempt.durationMs)) && Number(attempt.durationMs) >= 0)) {
        issues.push('transport_attempt_timing_invalid')
        break
      }
      if (typeof attempt.ok !== 'boolean' || typeof attempt.timeout !== 'boolean' ||
          (attempt.status != null && !Number.isFinite(Number(attempt.status))) ||
          (attempt.byteLength != null && !(Number.isFinite(Number(attempt.byteLength)) && Number(attempt.byteLength) >= 0)) ||
          (attempt.sha256 != null && !isSha256(attempt.sha256)) ||
          (attempt.error != null && typeof attempt.error !== 'string') ||
          (attempt.retryable != null && typeof attempt.retryable !== 'boolean') ||
          (attempt.retryDelayMs != null && !(Number.isFinite(Number(attempt.retryDelayMs)) && Number(attempt.retryDelayMs) > 0)) ||
          (attempt.terminal != null && !terminal)) {
        issues.push('transport_attempt_outcome_invalid')
        break
      }
      if ((attempt.error === 'host_deadline_aborted' && (!hasHostDeadline ||
          Date.parse(attempt.finishedAt) < hostDeadline || attempt.ok || !attempt.timeout || attempt.retryable !== false)) ||
          (hasHostDeadline && !terminal && Date.parse(attempt.startedAt) >= hostDeadline)) {
        issues.push('transport_host_deadline_mismatch')
        break
      }
      if (terminal) {
        if (
          !hasTerminalAbort ||
          attemptIndex !== request.attempts.length - 1 ||
          networkAttemptCount >= maxAttempts ||
          attempt.status != null || attempt.byteLength != null || attempt.sha256 != null ||
          attempt.ok !== false || attempt.timeout !== true || attempt.error !== attempt.terminal ||
          attempt.retryable !== false || attempt.retryDelayMs != null
        ) {
          issues.push('transport_terminal_abort_invalid')
          break
        }
        continue
      }
      const isLastNetworkAttempt = attemptIndex === networkAttemptCount - 1
      if ((!isLastNetworkAttempt || hasTerminalAbort) &&
          (!attempt.retryable || Number(attempt.retryDelayMs) !== expectedDelay * (attemptIndex + 1))) {
        issues.push('transport_retry_chain_invalid')
        break
      }
      if (isLastNetworkAttempt && !hasTerminalAbort && attempt.retryDelayMs != null) {
        issues.push('transport_final_attempt_retry_delay_invalid')
        break
      }
    }
    if (issues.length) break
    const finalAttempt = request.attempts.at(-1)
    const finalErrorMatches = request.error === finalAttempt.error ||
      (finalAttempt.ok && /^parse:/.test(String(request.error || '')))
    if (
      request.status !== finalAttempt.status ||
      request.byteLength !== finalAttempt.byteLength ||
      request.sha256 !== finalAttempt.sha256 ||
      request.ok !== finalAttempt.ok ||
      request.timeout !== finalAttempt.timeout ||
      !finalErrorMatches
    ) {
      issues.push('transport_final_attempt_mismatch')
      break
    }
  }
  if (transportIsAnswerDriven(trace.version)) {
    // R5: a certified v11 row's answers come from the run's response store, each bound by digest.
    // A nyaa search kept as a final refusal must be nyaa answering the query: its stored body decides.
    issues.push(...answerDrivenTraceIssues(trace, { requireStore: true, storedBody: reportStoredBody }),
      ...outOfRunTransportIssues(trace.outOfRun, { cascadeRunId: trace.runId, requireStore: true }))
  }
  issues.push(...strictSearchSourceHealthReplay(trace).issues)
  return [...new Set(issues)]
}

/**
 * Cascade helpers sometimes use raw `fetch` outside the seasonal adapter (SeaDex, relation
 * metadata, and selected-torrent metadata). Those requests still affect the candidate pool
 * or delivery proof, so a strict replay must account for each one in the same sealed trace.
 */
function strictRuntimeInputTraceIssues (trace) {
  if (!isRecord(trace)) return ['runtime_inputs_trace_missing']
  const runtimeInputs = trace.runtimeInputs
  if (!exactObjectKeys(runtimeInputs, ['version', 'maxResponseBytes', 'requestIds', 'untracedFetches'])) {
    return ['runtime_inputs_missing_or_malformed']
  }
  const issues = []
  if (runtimeInputs.version !== STRICT_RUNTIME_INPUTS_VERSION) issues.push('runtime_inputs_version_invalid')
  if (runtimeInputs.maxResponseBytes !== STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES) {
    issues.push('runtime_inputs_response_limit_invalid')
  }
  if (!Array.isArray(runtimeInputs.requestIds)) issues.push('runtime_inputs_request_ids_invalid')
  if (!nonNegativeInteger(runtimeInputs.untracedFetches) || Number(runtimeInputs.untracedFetches) !== 0) {
    issues.push('runtime_inputs_untraced_fetches_present')
  }
  const listedIds = Array.isArray(runtimeInputs.requestIds) ? runtimeInputs.requestIds.map(Number) : []
  if (listedIds.some((id) => !Number.isInteger(id) || id < 1) ||
      new Set(listedIds).size !== listedIds.length ||
      listedIds.some((id, index) => index > 0 && id <= listedIds[index - 1])) {
    issues.push('runtime_inputs_request_ids_invalid')
  }
  const sourceIds = []
  for (const request of Array.isArray(trace.requests) ? trace.requests : []) {
    if (!isRecord(request)) continue
    const source = request.source
    const hasRuntimeInput = request.runtimeInput != null
    if (source == null && !hasRuntimeInput && request.transportMethod !== 'globalFetch') continue
    if (source !== 'cascade_runtime_input') {
      issues.push('runtime_input_request_source_invalid')
      break
    }
    // v11: a runtime input an earlier deferral left unsent is recorded as a `run_deferred` skip.
    const deferredSkip = transportIsAnswerDriven(trace.version) && request.skipped === RUN_DEFERRED_SKIP_REASON
    if (request.transportMethod !== 'globalFetch' || (request.skipped && !deferredSkip) || request.method !== 'GET') {
      issues.push('runtime_input_request_transport_invalid')
      break
    }
    const input = request.runtimeInput
    if (!isRecord(input) ||
        !['seadex_api', 'anime_relations', 'curated_torrent_metadata',
          ...(VERIFIED_DELIVERY_PROFILES[trace.meta?.profileVersion]?.seederScrapes ? ['seeder_scrape'] : [])].includes(input.kind) ||
        input.binding !== 'strict_cascade_run' ||
        input.runId !== trace.runId) {
      issues.push('runtime_input_binding_invalid')
      break
    }
    if (Number.isFinite(Number(request.byteLength)) &&
        Number(request.byteLength) > STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES) {
      issues.push('runtime_input_response_limit_exceeded')
      break
    }
    sourceIds.push(Number(request.id))
  }
  if (!sameJson(listedIds, sourceIds)) issues.push('runtime_inputs_request_set_mismatch')
  return [...new Set(issues)]
}

/**
 * The transport trace only proves requests that happened. The harness must also prove that
 * no process-history cache supplied a ranking input before those requests began. This receipt
 * is deliberately exact (including reset order): a warm cache can otherwise turn a later
 * row into a different AutoGrab decision without leaving a request in that row's trace.
 */
function exactObjectKeys (value, keys) {
  if (!isRecord(value)) return false
  const actual = Object.keys(value)
  return actual.length === keys.length && actual.every((key) => keys.includes(key))
}

/** Exclusions certify that production performed no search or pick, so replay that exact shape. */
function strictExcludedProbeIssues (row, entry, expectedStatus, runtimeClock) {
  const issues = []
  const replay = row?.strictReplay
  const cascade = replay?.cascade
  const expectedMediaStatus = String(entry?.mediaStatus || '').toUpperCase() || null
  const rowMediaStatus = String(row?.mediaStatus || '').toUpperCase() || null
  const expectedFormat = String(entry?.format || '').toUpperCase() || null
  const rowFormat = String(row?.format || '').toUpperCase() || null

  if (row?.status !== expectedStatus || row?.missClass !== expectedStatus) {
    issues.push('excluded_probe_status_invalid')
  }
  if (rowMediaStatus !== expectedMediaStatus || rowFormat !== expectedFormat || Number(row?.episode) !== 1) {
    issues.push('excluded_probe_source_facts_mismatch')
  }
  if (row?.productionSelection !== null || row?.targetSnapshot != null) {
    issues.push('excluded_probe_contains_search_or_selection')
  }
  if (!exactObjectKeys(replay, ['version', 'runtimeClock', 'runtimeCache', 'cascade', 'transport']) ||
      replay?.version !== STRICT_AUTOGRAB_REPLAY_VERSION || replay?.runtimeCache !== null || replay?.transport !== null) {
    issues.push('excluded_probe_replay_shape_invalid')
  }
  if (strictReplayRuntimeClockIssues(replay, runtimeClock).length) {
    issues.push('excluded_probe_runtime_clock_mismatch')
  }
  if (!exactObjectKeys(cascade, [
    'modal', 'serial', 'skipped', 'itemCount', 'candidatePoolVersion',
    'candidatePoolCount', 'candidatePoolSha256', 'candidatePool'
  ]) || cascade?.modal !== false || cascade?.serial !== true || cascade?.skipped !== expectedStatus ||
      cascade?.itemCount !== 0 || !STRICT_CANDIDATE_POOL_FIELDS_BY_VERSION[cascade?.candidatePoolVersion] ||
      cascade?.candidatePoolCount !== 0 || cascade?.candidatePoolSha256 !== sha256('[]') ||
      !Array.isArray(cascade?.candidatePool) || cascade.candidatePool.length !== 0) {
    issues.push('excluded_probe_cascade_shape_invalid')
  }
  return [...new Set(issues)]
}

function strictDigest (value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null
}

function strictRelationsArtifactSourceIssues (source) {
  const keys = [
    'entryId', 'targetId', 'runId', 'requestId', 'runManifestFingerprint',
    'benchmarkScope', 'policySha256', 'method', 'responseSha256',
    'responseByteLength', 'url'
  ]
  if (!exactObjectKeys(source, keys)) return ['runtime_cache_relations_source_shape_invalid']
  if (!Number.isSafeInteger(source.entryId) || source.entryId <= 0 ||
      !Number.isSafeInteger(source.targetId) || source.targetId <= 0 ||
      typeof source.runId !== 'string' || !source.runId.trim() ||
      !Number.isSafeInteger(source.requestId) || source.requestId <= 0 ||
      !strictDigest(source.runManifestFingerprint) ||
      source.benchmarkScope !== BENCHMARK_SCOPE ||
      !strictDigest(source.policySha256) ||
      source.method !== 'GET' ||
      !strictDigest(source.responseSha256) ||
      !Number.isSafeInteger(source.responseByteLength) || source.responseByteLength < STRICT_RELATIONS_MIN_SOURCE_BYTES ||
      source.responseByteLength > STRICT_RELATIONS_SOURCE_MAX_BYTES ||
      typeof source.url !== 'string' || !source.url.trim()) {
    return ['runtime_cache_relations_source_value_invalid']
  }
  return []
}

function strictRelationsReceiptIssues (relations) {
  const keys = [
    'mode', 'artifactVersion', 'artifactPath', 'artifactSha256', 'artifactId',
    'snapshotVersion', 'snapshotSha256', 'rawSourceSha256', 'rawSourceByteLength',
    'quality', 'source'
  ]
  if (!exactObjectKeys(relations, keys)) return ['runtime_cache_relations_receipt_shape_invalid']
  if (!['pinned_artifact', 'captured_artifact'].includes(relations.mode) ||
      relations.artifactVersion !== STRICT_RELATIONS_ARTIFACT_VERSION ||
      !strictDigest(relations.artifactSha256) ||
      !strictDigest(relations.artifactId) ||
      relations.snapshotVersion !== RELATIONS_REPLAY_SNAPSHOT_VERSION ||
      !strictDigest(relations.snapshotSha256) ||
      !strictDigest(relations.rawSourceSha256) ||
      !Number.isSafeInteger(relations.rawSourceByteLength) ||
      relations.rawSourceByteLength < STRICT_RELATIONS_MIN_SOURCE_BYTES || relations.rawSourceByteLength > STRICT_RELATIONS_SOURCE_MAX_BYTES ||
      !exactObjectKeys(relations.quality, ['ruleSources', 'rules', 'titles']) ||
      !Number.isSafeInteger(relations.quality.ruleSources) || relations.quality.ruleSources < STRICT_RELATIONS_MIN_RULE_SOURCES ||
      !Number.isSafeInteger(relations.quality.rules) || relations.quality.rules < STRICT_RELATIONS_MIN_RULES ||
      !Number.isSafeInteger(relations.quality.titles) || relations.quality.titles < STRICT_RELATIONS_MIN_TITLES ||
      typeof relations.artifactPath !== 'string' ||
      relations.artifactPath !== `${STRICT_RELATIONS_ARTIFACT_DIRECTORY}/${relations.source?.runManifestFingerprint}/${relations.artifactId}.json`) {
    return ['runtime_cache_relations_receipt_value_invalid']
  }
  return strictRelationsArtifactSourceIssues(relations.source)
}

function strictCuratedSizeReceiptIssues (curatedSize) {
  const keys = ['mode', 'snapshotVersion', 'snapshotSha256', 'snapshot']
  if (!exactObjectKeys(curatedSize, keys)) return ['runtime_cache_curated_size_receipt_shape_invalid']
  if (curatedSize.mode !== 'per_entry_snapshot' ||
      curatedSize.snapshotVersion !== CURATED_SIZE_REPLAY_SNAPSHOT_VERSION ||
      !strictDigest(curatedSize.snapshotSha256) ||
      !exactObjectKeys(curatedSize.snapshot, ['version', 'entries']) ||
      curatedSize.snapshot.version !== CURATED_SIZE_REPLAY_SNAPSHOT_VERSION ||
      !Array.isArray(curatedSize.snapshot.entries) ||
      curatedSize.snapshotSha256 !== sha256(JSON.stringify(curatedSize.snapshot))) {
    return ['runtime_cache_curated_size_receipt_value_invalid']
  }
  const seen = new Set()
  let prior = null
  for (const entry of curatedSize.snapshot.entries) {
    if (!exactObjectKeys(entry, [
      'cacheKey', 'metadataUrl', 'basename', 'requestMethod', 'outcome', 'status', 'parsedBytes'
    ]) ||
        typeof entry.cacheKey !== 'string' || !entry.cacheKey || entry.cacheKey.length > 8192 || entry.cacheKey.includes('\u0000') ||
        typeof entry.metadataUrl !== 'string' || !entry.metadataUrl || entry.metadataUrl.length > 8192 ||
        typeof entry.basename !== 'string' || entry.basename.length > 4096 || entry.basename.includes('\u0000') ||
        entry.requestMethod !== CURATED_SIZE_REPLAY_REQUEST_METHOD ||
        !CURATED_SIZE_REPLAY_OUTCOMES.includes(entry.outcome) ||
        !(entry.status === null || (Number.isSafeInteger(entry.status) && entry.status >= 100 && entry.status <= 599)) ||
        !Number.isSafeInteger(entry.parsedBytes) || entry.parsedBytes < 0 ||
        seen.has(entry.cacheKey) ||
        (prior != null && prior.localeCompare(entry.cacheKey) > 0)) {
      return ['runtime_cache_curated_size_snapshot_invalid']
    }
    let canonicalUrl = ''
    try { canonicalUrl = new URL(entry.metadataUrl).toString() } catch (_) {}
    const successful = entry.status === null || (entry.status >= 200 && entry.status < 300)
    const validOutcome =
      (entry.outcome === 'parsed' && successful && entry.parsedBytes > 0) ||
      (['parsed_zero', 'body_read_error', 'metadata_too_small', 'parse_error'].includes(entry.outcome) && successful && entry.parsedBytes === 0) ||
      (entry.outcome === 'http_error' && entry.status !== null && !successful && entry.parsedBytes === 0) ||
      (['response_invalid', 'fetch_error'].includes(entry.outcome) && entry.status === null && entry.parsedBytes === 0)
    if (!isHttpTorrentMetadataUrl(entry.metadataUrl) || canonicalUrl !== entry.metadataUrl ||
        entry.cacheKey !== `${entry.metadataUrl} :: ${entry.basename}` || !validOutcome) {
      return ['runtime_cache_curated_size_snapshot_invalid']
    }
    seen.add(entry.cacheKey)
    prior = entry.cacheKey
  }
  return []
}

function strictRuntimeCacheReceiptIssues (replay) {
  const cache = replay?.runtimeCache
  const keys = ['version', 'policy', 'isolation', 'resets', 'relations', 'curatedSize']
  if (!exactObjectKeys(cache, keys)) return ['strict_runtime_cache_receipt_shape_invalid']
  if (cache.version !== STRICT_RUNTIME_CACHE_RECEIPT_VERSION ||
      cache.policy !== STRICT_RUNTIME_CACHE_POLICY ||
      cache.isolation !== 'per_entry' ||
      !sameJson(cache.resets, STRICT_RUNTIME_CACHE_RESETS)) {
    return ['strict_runtime_cache_receipt_value_invalid']
  }
  return [
    ...strictRelationsReceiptIssues(cache.relations),
    ...strictCuratedSizeReceiptIssues(cache.curatedSize)
  ]
}

function strictRuntimeCacheArtifactIssues (replay, loadedArtifact, context) {
  if (loadedArtifact?.state !== 'loaded' || !loadedArtifact.artifact) {
    return [`runtime_cache_relations_artifact_${loadedArtifact?.state || 'missing'}`]
  }
  const receipt = replay?.runtimeCache?.relations
  const artifact = loadedArtifact.artifact
  const expectedArtifactKeys = [
    'version', 'artifactId', 'snapshotVersion', 'snapshotSha256', 'snapshot',
    'rawSourceText', 'rawSourceSha256', 'rawSourceByteLength', 'quality', 'source'
  ]
  const sourceIssues = strictRelationsArtifactSourceIssues(artifact.source)
  let reparsed = null
  try {
    reparsed = relationsReplaySnapshotFromText(artifact.rawSourceText)
  } catch (_) {}
  const canonicalArtifact = validateRelationsArtifact(artifact, context)
  const rawSourceBytes = typeof artifact.rawSourceText === 'string'
    ? Buffer.from(artifact.rawSourceText, 'utf8')
    : null
  if (!exactObjectKeys(artifact, expectedArtifactKeys) ||
      !canonicalArtifact ||
      !sameJson(canonicalArtifact, artifact) ||
      sourceIssues.length ||
      artifact.version !== STRICT_RELATIONS_ARTIFACT_VERSION ||
      artifact.snapshotVersion !== RELATIONS_REPLAY_SNAPSHOT_VERSION ||
      !strictDigest(artifact.artifactId) ||
      !strictDigest(artifact.snapshotSha256) ||
      !strictDigest(artifact.rawSourceSha256) ||
      !Number.isSafeInteger(artifact.rawSourceByteLength) ||
      artifact.rawSourceByteLength < STRICT_RELATIONS_MIN_SOURCE_BYTES || artifact.rawSourceByteLength > STRICT_RELATIONS_SOURCE_MAX_BYTES ||
      !rawSourceBytes || rawSourceBytes.byteLength !== artifact.rawSourceByteLength ||
      sha256(rawSourceBytes) !== artifact.rawSourceSha256 ||
      sha256(JSON.stringify(artifact.snapshot)) !== artifact.snapshotSha256 ||
      artifact.rawSourceSha256 !== artifact.source.responseSha256 ||
      artifact.rawSourceByteLength !== artifact.source.responseByteLength ||
      artifact.source.runManifestFingerprint !== context.runManifestFingerprint ||
      artifact.source.policySha256 !== context.policySha256 ||
      artifact.source.benchmarkScope !== context.benchmarkScope ||
      !sameJson(reparsed, artifact.snapshot)) {
    return ['runtime_cache_relations_artifact_semantics_invalid']
  }
  if (!isRecord(receipt) ||
      receipt.artifactVersion !== artifact.version ||
      receipt.artifactPath !== loadedArtifact.relativePath ||
      receipt.artifactSha256 !== loadedArtifact.artifactSha256 ||
      receipt.artifactId !== artifact.artifactId ||
      receipt.snapshotVersion !== artifact.snapshotVersion ||
      receipt.snapshotSha256 !== artifact.snapshotSha256 ||
      receipt.rawSourceSha256 !== artifact.rawSourceSha256 ||
      receipt.rawSourceByteLength !== artifact.rawSourceByteLength ||
      !sameJson(receipt.quality, artifact.quality) ||
      !sameJson(receipt.source, artifact.source)) {
    return ['runtime_cache_relations_artifact_mismatch']
  }
  return []
}

/**
 * A curated-size cache value is meaningful only if this exact cascade made the bounded
 * metadata request that produced it. With the per-entry reset, a cached URL not present in
 * this trace would be process history masquerading as a measured size.
 */
function strictCuratedSizeTraceIssues (replay) {
  const entries = replay?.runtimeCache?.curatedSize?.snapshot?.entries
  const requests = replay?.transport?.requests
  if (!Array.isArray(entries) || !Array.isArray(requests)) return ['runtime_cache_curated_size_trace_inputs_missing']
  const tracedRequests = requests
    .filter((request) =>
      isRecord(request) &&
      request.source === 'cascade_runtime_input' &&
      request.transportMethod === 'globalFetch' &&
      request.method === CURATED_SIZE_REPLAY_REQUEST_METHOD &&
      request.runtimeInput?.kind === 'curated_torrent_metadata' &&
      request.runtimeInput?.binding === 'strict_cascade_run' &&
      request.runtimeInput?.runId === replay.transport?.runId
    )
  for (const entry of entries) {
    if (!isRecord(entry)) return ['runtime_cache_curated_size_entry_untraced']
    const matching = tracedRequests.filter((request) =>
      String(request.url || '') === entry.metadataUrl &&
      request.status === entry.status
    )
    // Each cache entry comes from one bounded GET. More than one matching request makes
    // the cached outcome non-deterministic; accepting it would let a later response choose
    // a ranking input without a receipt that identifies which response won.
    if (matching.length !== 1) return ['runtime_cache_curated_size_entry_untraced']
  }
  return []
}

function strictCandidateScalar (value) {
  return value == null || typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
}

function strictJsonValue (value, depth = 0) {
  if (depth > 32 || value == null || typeof value === 'string' || typeof value === 'boolean') return depth <= 32
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((item) => strictJsonValue(item, depth + 1))
  if (!isRecord(value)) return false
  return Object.values(value).every((item) => strictJsonValue(item, depth + 1))
}

function normalizedV1InfoHash (value) {
  const hash = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

/** Reject schema drift rather than silently dropping a field the production picker reads. */
function strictCandidatePoolRowIssues (row, fields = null) {
  if (!isRecord(row)) return ['candidate_pool_row_malformed']
  // Without the pool's version (a selected row's own input), the projection its keys spell.
  const projection = fields || STRICT_CANDIDATE_POOL_FIELDS_BY_VERSION[Object.hasOwn(row, 'idLead') ? STRICT_CANDIDATE_POOL_VERSION : 'strict-candidate-pool-v2']
  const keys = Object.keys(row)
  if (keys.length !== projection.length || keys.some((key) => !projection.includes(key))) {
    return ['candidate_pool_row_projection_shape_invalid']
  }
  if (Object.hasOwn(row, 'idLead') && typeof row.idLead !== 'boolean') return ['candidate_pool_row_boolean_shape_invalid']
  if (typeof row.title !== 'string' || typeof row.link !== 'string' || typeof row.guid !== 'string' ||
      typeof row.kind !== 'string' || !row.kind ||
      !(row.name == null || typeof row.name === 'string') ||
      !(row.infoHash == null || typeof row.infoHash === 'string') ||
      !(row.host == null || typeof row.host === 'string') ||
      row.infoHashV1 !== normalizedV1InfoHash(row.infoHash)) {
    return ['candidate_pool_row_identity_shape_invalid']
  }
  for (const field of [
    'trustLevel', 'seeders', 'leechers', 'size', 'pubDate', 'date', 'videoResolution',
    'languageLabel', 'releaseGroup', 'sourceAnilistId', 'toshoUrl', 'nyaaUrl', 'nzbUrl',
    'fileIdxPath', 'fileIdxSource'
  ]) {
    if (!strictCandidateScalar(row[field])) return ['candidate_pool_row_scalar_shape_invalid']
  }
  for (const field of ['trusted', 'remake', 'sizeIsPerFile', 'isBatch', 'fallbackLanguage', 'seadex', 'seadexBest', 'episodeAddressed']) {
    if (typeof row[field] !== 'boolean') return ['candidate_pool_row_boolean_shape_invalid']
  }
  if (!(row.fileIdx == null || Number.isInteger(row.fileIdx))) return ['candidate_pool_row_file_index_invalid']
  if (!Array.isArray(row.queryRoles) ||
      row.queryRoles.some((role) => typeof role !== 'string' || !role.trim()) ||
      new Set(row.queryRoles).size !== row.queryRoles.length) {
    return ['candidate_pool_row_query_roles_invalid']
  }
  for (const field of ['mirrors', 'sourceFiles', 'fileIdxConflict']) {
    if (!Array.isArray(row[field]) || !strictJsonValue(row[field])) return ['candidate_pool_row_json_list_invalid']
  }
  return []
}

/**
 * A pool digest only proves that the saved rows agree with themselves. Until every row has a
 * per-response ID, at least require its declared host to be possible under this row's sealed
 * transport trace. This rejects the easy forged case: inserting a winner from a different
 * indexer into an otherwise valid trace. It intentionally does not pretend response hashes
 * alone prove a particular parsed row; that stronger claim requires the forthcoming row-level
 * provenance schema.
 */
function strictCandidatePoolTraceIssues (replay, targetId) {
  const pool = replay?.cascade?.candidatePool
  const requests = Array.isArray(replay?.transport?.requests) ? replay.transport.requests : []
  if (!Array.isArray(pool) || !Array.isArray(requests)) return ['candidate_pool_trace_inputs_missing']
  const successful = (predicate) => requests.some((request) =>
    isRecord(request) && request.ok === true && !request.skipped && predicate(request)
  )
  const target = Number(targetId)
  const seadexRequests = requests.filter((request) => {
    if (!isRecord(request) || request.ok !== true || request.skipped ||
        !['seadex', 'releases.moe'].includes(request.host) ||
        request.method !== 'GET' || request.source !== 'cascade_runtime_input' ||
        request.transportMethod !== 'globalFetch' || request.runtimeInput?.kind !== 'seadex_api' ||
        request.runtimeInput?.binding !== 'strict_cascade_run' ||
        request.runtimeInput?.runId !== replay?.transport?.runId) return false
    try {
      const url = new URL(request.url)
      return `${url.origin}${url.pathname}` === SEADEX_ENTRIES_ENDPOINT &&
        url.searchParams.getAll('filter').length === 1 &&
        url.searchParams.get('filter') === `alID=${target}`
    } catch {
      return false
    }
  })
  const hostBound = (host) => {
    switch (host) {
      case 'nyaa':
      case 'sukebei':
        return successful((request) =>
          request.host === host && ['searchNyaa', 'searchNyaaTop'].includes(request.transportMethod)
        )
      case 'animetosho':
        return successful((request) => request.host === host && request.transportMethod === 'searchAnimetosho')
      // The dropped extended sources: rows of traces recorded before profile v46.
      case 'torrentio':
        return successful((request) => request.host === host && request.transportMethod === 'searchTorrentio')
      case 'tsukihime':
        return successful((request) => request.host === host && request.transportMethod === 'searchTsukihime')
      case 'tokyotosho':
        // Removed in v10: a later trace's Tokyo Toshokan row is refused before it gets here.
        return successful((request) => request.host === host && request.transportMethod === 'searchTokyoTosho')
      case 'seadex':
        return seadexRequests.length === 1
      default:
        return false
    }
  }
  // v11: a cascade that scheduled SeaDex asked it, for this target, in its own run.
  const seadexLookup = answerDrivenSeadexLookupIssue(replay, target)
  if (seadexLookup) return [seadexLookup]
  for (const row of pool) {
    if (!isRecord(row) || !String(row.host || '').trim()) return ['candidate_pool_host_not_trace_bound']
    const host = String(row.host).trim().toLowerCase()
    // A host the app no longer asks cannot have supplied a row to a run recorded after.
    if (hostRemovedFromTransport(host, replay?.transport?.version)) return ['candidate_pool_removed_host_row']
    if (row.seadex === true || host === 'seadex') {
      if (!Number.isSafeInteger(target) || target <= 0 || row.sourceAnilistId !== target) {
        return ['candidate_pool_seadex_source_id_mismatch']
      }
      if (seadexRequests.length !== 1) return ['candidate_pool_seadex_request_binding_invalid']
    }
    if (!hostBound(host)) return ['candidate_pool_host_not_trace_bound']
  }
  return []
}

/**
 * The target the cascade's own pick ran on: `cascadeSearch` runs on `searchTargetOf(target)`, the target with the catalog's
 * proof-only aliases (`addCatalogAliases`) taken back out, while the delivery walk and the NZB fallback run on the whole target.
 * The snapshot keeps the whole lists and not which strings the aliases added; the target rebuilt from its evidence (which the
 * report checks equal to it) names them. A snapshot rebuilt without aliases is its own search view.
 * @param {any} target
 * @param {any} expected `replayTargetEvidence(...).expected`
 */
function cascadeSearchTarget (target, expected) {
  const added = expected?.catalogAliasTitles
  return isRecord(target) && isRecord(added) ? searchTargetOf({ ...target, catalogAliasTitles: added }) : target
}

/**
 * A target snapshot is deliberately pre-cascade. The only permitted change to its oracle
 * inputs is the explicit AniTosho title-route enrichment below. Reconstructing that one
 * scalar here keeps the stored snapshot immutable while making every later verifier replay
 * use the actual production target, not a silently rewritten approximation.
 */
function strictTargetMutationReplay (replay, target) {
  if (!isRecord(replay)) return { issues: ['target_mutations_replay_missing'], effectiveTarget: target }
  if (!Array.isArray(replay.targetMutations)) {
    return { issues: ['target_mutations_missing_or_malformed'], effectiveTarget: target }
  }
  if (!isRecord(target)) return { issues: ['target_mutation_target_missing'], effectiveTarget: target }
  if (replay.targetMutations.length === 0) return { issues: [], effectiveTarget: target }
  if (replay.targetMutations.length !== 1) {
    return { issues: ['target_mutation_count_invalid'], effectiveTarget: target }
  }

  const mutation = replay.targetMutations[0]
  if (!isRecord(mutation)) return { issues: ['target_mutation_malformed'], effectiveTarget: target }
  const allowedKeys = ['field', 'before', 'after', 'source', 'sourceRequestId']
  if (Object.keys(mutation).length !== allowedKeys.length || Object.keys(mutation).some((key) => !allowedKeys.includes(key))) {
    return { issues: ['target_mutation_shape_invalid'], effectiveTarget: target }
  }
  const targetDeclaresAid = target.anidbAid != null
  const initialAid = targetDeclaresAid ? strictPositiveAniDbAid(target.anidbAid) : null
  const after = strictPositiveAniDbAid(mutation.after)
  if (
    (targetDeclaresAid && initialAid == null) ||
    initialAid !== null ||
    mutation.before !== null ||
    after == null ||
    mutation.field !== 'anidbAid' ||
    mutation.source !== 'animetosho_title_result' ||
    !Number.isInteger(Number(mutation.sourceRequestId)) || Number(mutation.sourceRequestId) < 1
  ) {
    return { issues: ['target_mutation_not_permitted'], effectiveTarget: target }
  }

  const sourceRequest = Array.isArray(replay.transport?.requests)
    ? replay.transport.requests.find((request) => Number(request?.id) === Number(mutation.sourceRequestId))
    : null
  if (
    !isRecord(sourceRequest) ||
    sourceRequest.host !== 'animetosho' ||
    sourceRequest.transportMethod !== 'searchAnimetosho' ||
    sourceRequest.request?.payload?.route !== 'title' ||
    sourceRequest.ok !== true ||
    !isRecord(sourceRequest.responseFacts) ||
    Object.keys(sourceRequest.responseFacts).length !== 1 ||
    !Object.hasOwn(sourceRequest.responseFacts, 'anidbAid') ||
    strictPositiveAniDbAid(sourceRequest.responseFacts.anidbAid) !== after
  ) {
    return { issues: ['target_mutation_source_unbound'], effectiveTarget: target }
  }
  // The aid is AnimeTosho's title-search reading, marked as learned the way `fetchAnimetoshoTitleRoute` marks it.
  return { issues: [], effectiveTarget: { ...target, anidbAid: after, anidbAidLearned: true } }
}

/** Convert the JSON-safe candidate record back to the production picker's input shape. */
function pickerCandidateFromPool (row) {
  const clone = JSON.parse(JSON.stringify(row))
  // `strictCandidatePool` serialises the stable indexer timestamp as `pubDate`; rank code
  // accepts either spelling but preserving `date` makes every freshness path explicit.
  if (clone.date == null && clone.pubDate != null) clone.date = clone.pubDate
  if (Array.isArray(clone.queryRoles)) clone._queryRoles = new Set(clone.queryRoles)
  // The trust gate admits an Anime Tosho listing (`animetoshoListed`, listedTrust.js), a flag
  // the pool projection predates. Only the two Anime Tosho parsers set it, and they also stamp
  // `host: 'animetosho'` and the listing's `toshoUrl`, so it is read back from those. A listed
  // row this misses replays as `not_trusted` and fails the skip comparison; it never passes.
  if (clone.kind !== 'nzb' && (clone.host === 'animetosho' || clone.toshoUrl)) clone.animetoshoListed = true
  return clone
}

/**
 * Start every offline picker replay from an empty relation/curated-size state. Both modules
 * cache failed fetches, so merely blocking `fetch` would otherwise let one row poison the
 * next with an artificial empty mapping or zero size. The canonical relations artifact (when
 * installed below) is the only permitted replacement for this cold state.
 */
function prepareStrictPickerReplayCaches (store) {
  if (!store || typeof store.getItem !== 'function' ||
      typeof store.setItem !== 'function' || typeof store.removeItem !== 'function') {
    throw new Error('picker_replay_cache_store_unavailable')
  }
  const priorRelations = store.getItem(STRICT_RELATIONS_STORAGE_KEY)
  resetRelationsCacheForTest()
  resetCuratedSizeCacheForTest()
  store.removeItem(STRICT_RELATIONS_STORAGE_KEY)
  return () => {
    // Reset again first: a rejected live fetch populates each module cache with a negative
    // result, and that must never become an invisible input for the following row.
    resetRelationsCacheForTest()
    resetCuratedSizeCacheForTest()
    if (priorRelations == null) store.removeItem(STRICT_RELATIONS_STORAGE_KEY)
    else store.setItem(STRICT_RELATIONS_STORAGE_KEY, priorRelations)
  }
}

/** The picker emits wall-clock display timestamps in skips; they are not decision inputs. */
function stablePickerEvidence (value) {
  if (Array.isArray(value)) return value.map(stablePickerEvidence)
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'updatedAt')
      .map(([key, nested]) => [key, stablePickerEvidence(nested)])
  )
}

/**
 * `pickAcceptableRelease` (pick.js) over a pool holding both listed rows and rows only an id lead found (`idLead`): it picks the
 * listed rows first, and the leads alone only when that gives nothing, returning the lead pass's pick, or the listed pass's when
 * neither picks. Through v75 each pass recorded only its own tracker receipts (`pick.seederScrapes`), so a row records only the
 * receipts of the pass it returned: the other pass's were taken and are not in the record (v76 records both: `leadPassesRecorded`,
 * one call on every receipt). Replayed here pass by pass, every recorded receipt is served
 * to the pass that returned, and the unrecorded pass runs with no scrape answered. That pass picked nothing live, and a tracker's
 * answer can only revive a row (a listing zero stays dead unanswered, an unmeasured row stays a candidate), so it must pick nothing
 * unanswered too; if it would, the row cannot be replayed (`picker_lead_split_unrecorded_pick`).
 * @param {any[]} pool the recorded candidate pool
 * @param {any[] | null} receipts
 * @param {(rows: any[], receipts: any[] | null) => Promise<any>} pickOver
 */
async function pickWithLeadSplit (pool, receipts, pickOver) {
  const leads = pool.filter((row) => row?.idLead === true)
  if (receipts === null || !leads.length || leads.length === pool.length) return pickOver(pool, receipts)
  const listedRows = pool.filter((row) => row?.idLead !== true)
  const listed = await pickOver(listedRows, receipts).catch(() => null)
  if (listed?.ok) return listed
  if (listed) {
    // The listed pass used every receipt and picked nothing: the record is its own, and the lead pass's receipts were dropped.
    // With no receipt at all, the lead pass may still be the one returned (it scraped nothing either): replayed on none.
    const unanswered = await pickOver(leads, null)
    if (!unanswered.ok) return { ...listed, skips: [...(listed.skips || []), ...(unanswered.skips || [])] }
    if (receipts.length) throw new Error('picker_lead_split_unrecorded_pick')
    const led = await pickOver(leads, receipts)
    return { ...led, skips: [...(listed.skips || []), ...(led.skips || [])] }
  }
  // The receipts are the lead pass's: the listed pass's were dropped.
  const unanswered = await pickOver(listedRows, null)
  if (unanswered.ok) throw new Error('picker_lead_split_unrecorded_pick')
  const led = await pickOver(leads, receipts)
  // A lead pass that picked nothing returns the listed pass's pick, whose receipts would be the recorded ones.
  if (!led.ok) throw new Error('picker_lead_split_receipts_unbound')
  return { ...led, skips: [...(unanswered.skips || []), ...(led.skips || [])] }
}

/**
 * Re-run the actual production picker without permitting the report process to enrich a
 * candidate from the network or inherit a developer's remembered group. A missing ability
 * to establish either isolation boundary is evidence we cannot certify, not permission to
 * fall back to stored picker output.
 */
async function replayStrictPicker (candidatePool, target, selection, cacheEvidence, seederReceipts = null, deliveryAttemptedFamilies = null, validatedReplay = null, oversizeFallback = false, fallbackLanguageOversize = true, confirmListingZeros = false, sizePolicy = null) {
  // The profile's size policy (`profilePickerSize`), plus the hashes the replayed walk measured above the
  // ceiling by their selected files. A replay without one bands in decimal units, as every profile before v13.
  const sizeBandUnits = ['binary', 'megabytes'].includes(sizePolicy?.sizeBandUnits) ? sizePolicy.sizeBandUnits : 'decimal'
  // v34: size only orders the pool (pick.js `sizeOrdersOnly`).
  const sizeOrdersOnly = sizePolicy?.sizeOrdersOnly === true
  const packSizeBySelectedFiles = sizePolicy?.packSizeBySelectedFiles === true
  // v23: the oversized rows the walk settles by their files (pick.js `oversizeWalkProof`).
  const oversizeWalkProof = sizePolicy?.oversizeWalkProof === true
  // v81: a walk re-pick takes rows stating an episode past the target's own count last (pick.js `pastCountLast`).
  const pastCountLast = sizePolicy?.pastCountLast === true
  // Before v94: the standing and group rules that profile ran (pick.js `legacyStanding`).
  const legacyStanding = sizePolicy?.legacyStanding === true
  // Before `knownByEvidence`: the groups known only by their record stand as named (pick.js `withoutKnownEvidence`).
  const withoutKnownEvidence = sizePolicy?.withoutKnownEvidence === true
  // Before `packHoldsTarget`: a pack's span and whole size ranked as they ran (pick.js `spanBySize`).
  const spanBySize = sizePolicy?.spanBySize === true
  // Before `viewingFactors`: the score without the viewing rows (pick.js `withoutViewingFactors`).
  const withoutViewingFactors = sizePolicy?.withoutViewingFactors === true
  const confirmListingZerosPublic = confirmListingZeros && sizePolicy?.confirmListingZerosPublic === true
  const selectedFilesOverBand = packSizeBySelectedFiles && Array.isArray(sizePolicy?.selectedFilesOverBand) && sizePolicy.selectedFilesOverBand.length
    ? [...sizePolicy.selectedFilesOverBand] : null
  const selectedFilesVerified = selectedFilesOverBand && Array.isArray(sizePolicy?.selectedFilesVerified) && sizePolicy.selectedFilesVerified.length
    ? [...sizePolicy.selectedFilesVerified] : null
  const selectedFilesBytesPerEpisode = selectedFilesOverBand && isRecord(sizePolicy?.selectedFilesBytesPerEpisode) &&
    Object.keys(sizePolicy.selectedFilesBytesPerEpisode).length ? { ...sizePolicy.selectedFilesBytesPerEpisode } : null
  if (!Array.isArray(candidatePool) || !isRecord(target) || (selection != null && !isRecord(selection)) ||
      !isRecord(cacheEvidence) || !isRecord(cacheEvidence.relationsArtifact) ||
      !isRecord(cacheEvidence.curatedSizeSnapshot)) {
    return { kind: 'unproven', issues: ['picker_replay_inputs_malformed'] }
  }
  const replayKey = jsonSha256([candidatePool, target, cacheEvidence, seederReceipts,
    deliveryAttemptedFamilies && Object.keys(deliveryAttemptedFamilies).length ? deliveryAttemptedFamilies : null,
    ...(oversizeFallback ? ['oversizeFallback'] : []),
    ...(!fallbackLanguageOversize ? ['fallbackLanguageOversize:false'] : []),
    ...(confirmListingZeros ? ['confirmListingZeros'] : []),
    ...(confirmListingZerosPublic ? ['confirmListingZerosPublic'] : []),
    ...(sizeBandUnits !== 'decimal' ? [`sizeBandUnits:${sizeBandUnits}`] : []),
    ...(packSizeBySelectedFiles ? ['packSizeBySelectedFiles'] : []),
    ...(oversizeWalkProof ? ['oversizeWalkProof'] : []),
    ...(sizeOrdersOnly ? ['sizeOrdersOnly'] : []),
    ...(pastCountLast ? ['pastCountLast'] : []),
    ...(legacyStanding ? ['legacyStanding'] : []),
    ...(withoutKnownEvidence ? ['withoutKnownEvidence'] : []),
    ...(spanBySize ? ['spanBySize'] : []),
    ...(withoutViewingFactors ? ['withoutViewingFactors'] : []),
    ...(selectedFilesOverBand ? [{ selectedFilesOverBand, selectedFilesVerified, selectedFilesBytesPerEpisode }] : [])])
  // Only the already independently replayed first pick of this same row can be reused.
  // The full inputs, including tracker receipts and fallback-family state, must match.
  if (selection == null && replayKey && validatedReplay?.kind === 'ok' && validatedReplay.replayKey === replayKey && validatedReplay.result) {
    return { kind: 'ok', issues: [], result: structuredClone(validatedReplay.result), replayKey }
  }
  let candidates
  try {
    candidates = candidatePool.map(pickerCandidateFromPool)
  } catch {
    return { kind: 'unproven', issues: ['picker_replay_candidate_clone_failed'] }
  }
  const affinityStore = globalThis.localStorage
  let restorePickerCaches
  try {
    restorePickerCaches = prepareStrictPickerReplayCaches(affinityStore)
  } catch {
    return { kind: 'unproven', issues: ['picker_replay_cache_isolation_unavailable'] }
  }
  try {
    const installedRelations = installRelationsSnapshotForReplay(cacheEvidence.relationsArtifact.snapshot)
    const installedCuratedSize = installCuratedSizeCacheSnapshotForReplay(cacheEvidence.curatedSizeSnapshot)
    if (!installedRelations.ok ||
        !sameJson(installedRelations.snapshot, cacheEvidence.relationsArtifact.snapshot) ||
        !installedCuratedSize.ok ||
        !sameJson(installedCuratedSize.snapshot, cacheEvidence.curatedSizeSnapshot)) {
      throw new Error('picker_replay_runtime_cache_snapshot_invalid')
    }
  } catch {
    try { restorePickerCaches() } catch {}
    return { kind: 'unproven', issues: ['picker_replay_runtime_cache_install_failed'] }
  }
  // The parser lazily loads its bundled WASM module on its first call. Warm that local
  // implementation before sealing global fetch, so the subsequent guard reports only a
  // candidate hydration / remote-input attempt rather than module initialisation.
  try {
    await parseReleaseTitle(String(candidates[0]?.title || '[Shiru] picker warmup - 01'))
  } catch {
    try { restorePickerCaches() } catch {}
    return { kind: 'unproven', issues: ['picker_replay_parser_warmup_failed'] }
  }

  let attemptedFetches = 0
  let attemptedFetchUrl = null
  const blockedFetch = async (input) => {
    attemptedFetches++
    attemptedFetchUrl ||= String(input || '').slice(0, 160)
    throw new Error('strict_picker_replay_network_forbidden')
  }
  const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  try {
    Object.defineProperty(globalThis, 'fetch', {
      value: blockedFetch,
      configurable: true,
      writable: true
    })
  } catch {
    try { restorePickerCaches() } catch {}
    return { kind: 'unproven', issues: ['picker_replay_fetch_isolation_unavailable'] }
  }

  let priorAffinity = null
  let affinityPrepared = false
  let result = null
  let replayError = null
  let restoreError = null
  try {
    if (affinityStore != null) {
      if (typeof affinityStore.getItem !== 'function' ||
          typeof affinityStore.setItem !== 'function' ||
          typeof affinityStore.removeItem !== 'function') {
        throw new Error('picker_replay_affinity_store_unavailable')
      }
      priorAffinity = affinityStore.getItem(STRICT_GROUP_AFFINITY_STORAGE_KEY)
      affinityStore.removeItem(STRICT_GROUP_AFFINITY_STORAGE_KEY)
      affinityPrepared = true
    }
    const canonical = canonicalStrictAutograbPolicy()
    if (seederReceipts !== null && !Array.isArray(seederReceipts)) throw new Error('picker_scrape_receipts_malformed')
    const ledger = {
      isSeenHash: () => false,
      isClaimed: () => false,
      // The profile, not the current code default, decides: historical profiles were
      // recorded under the strict size refusal and must replay under it.
      oversizeFallback: !!oversizeFallback,
      ...(fallbackLanguageOversize ? {} : { fallbackLanguageOversize: false }),
      // Profiles from v12 re-measure an all-zero accepted pool before giving up; older ones never did.
      ...(confirmListingZeros ? { confirmListingZeros: true } : {}),
      // v24 re-asks the zeros its own tracker kept on the public trackers (seeder-scrape-v5); older profiles never did.
      ...(confirmListingZerosPublic ? { confirmListingZerosPublic: true } : {}),
      // The profile's band units, always explicit: the code default is not what older profiles ran.
      sizeBandUnits,
      // From v13 packs are judged by their selected files (the pack tier and `pick.selectedFilesSize`).
      ...(packSizeBySelectedFiles ? { packSizeBySelectedFiles: true } : {}),
      ...(oversizeWalkProof ? { oversizeWalkProof: true } : {}),
      ...(sizeOrdersOnly ? { sizeOrdersOnly: true } : {}),
      ...(pastCountLast ? { pastCountLast: true } : {}),
      ...(legacyStanding ? { legacyStanding: true } : {}),
      ...(withoutKnownEvidence ? { withoutKnownEvidence: true } : {}),
      ...(spanBySize ? { spanBySize: true } : {}),
      ...(withoutViewingFactors ? { withoutViewingFactors: true } : {}),
      ...(selectedFilesOverBand ? { selectedFilesOverBand } : {}),
      ...(selectedFilesVerified ? { selectedFilesVerified } : {}),
      ...(selectedFilesBytesPerEpisode ? { selectedFilesBytesPerEpisode } : {}),
      ...(deliveryAttemptedFamilies && Object.keys(deliveryAttemptedFamilies).length ? { deliveryAttemptedFamilies } : {})
    }
    // One pick over a fresh copy of `rows`, its tracker scrapes served from `receipts` in order, every one of them used; with
    // `receipts` null no scrape is answered (`scrapeSeederCounts` without a scraper counts nothing).
    const pickOver = async (/** @type {any[]} */ rows, /** @type {any[] | null} */ receipts) => {
      let scrapeIndex = 0
      let scrapeError = null
      const picked = await pickAcceptableRelease(rows.map(pickerCandidateFromPool), target, canonical.settings, {
        ...ledger,
        ...(receipts === null ? {} : { scrapeSeeders: async (/** @type {string[]} */ hashes) => {
          try {
            if (scrapeIndex >= receipts.length) throw new Error('picker_scrape_receipt_missing')
            const receipt = receipts[scrapeIndex++]
            await replaySeederScrapeReceipt(receipt, hashes)
            return receipt
          } catch (error) {
            scrapeError = error
            throw error
          }
        } })
      })
      if (scrapeError) throw scrapeError
      if (receipts !== null && scrapeIndex !== receipts.length) throw new Error('picker_scrape_receipt_unused')
      return picked
    }
    result = sizePolicy?.leadPassesRecorded === true ? await pickOver(candidatePool, seederReceipts)
      : await pickWithLeadSplit(candidatePool, seederReceipts, pickOver)
  } catch (error) {
    replayError = String(error?.message || error)
  } finally {
    try {
      if (affinityPrepared) {
        if (priorAffinity == null) affinityStore.removeItem(STRICT_GROUP_AFFINITY_STORAGE_KEY)
        else affinityStore.setItem(STRICT_GROUP_AFFINITY_STORAGE_KEY, priorAffinity)
      }
    } catch (error) {
      restoreError = String(error?.message || error)
    }
    try {
      if (fetchDescriptor) Object.defineProperty(globalThis, 'fetch', fetchDescriptor)
      else delete globalThis.fetch
    } catch (error) {
      restoreError ||= String(error?.message || error)
    }
    try {
      restorePickerCaches()
    } catch (error) {
      restoreError ||= String(error?.message || error)
    }
  }
  if (restoreError) return { kind: 'unproven', issues: ['picker_replay_isolation_restore_failed'] }
  if (attemptedFetches) return { kind: 'unproven', issues: [`picker_replay_unexpected_hydration_fetch:${attemptedFetchUrl || 'unknown'}`] }
  if (replayError || !isRecord(result)) return { kind: 'unproven', issues: ['picker_replay_execution_failed'] }

  if (selection == null) return { kind: 'ok', issues: [], result, replayKey }
  const issues = []
  const replayOk = result.ok === true
  if (selection.ok !== replayOk) issues.push('picker_replay_selection_outcome_mismatch')
  const replayReason = replayOk ? null : (result.reason || 'no_result')
  if ((selection.reason ?? null) !== replayReason) issues.push('picker_replay_reason_mismatch')
  if (!isRecord(selection.pick) || !isRecord(result.pick) ||
      !sameJson(result.pick.winner ?? null, selection.pick.winner ?? null)) {
    issues.push('picker_replay_winner_mismatch')
  }
  if (!Array.isArray(selection.skips) || !sameJson(
    stablePickerEvidence(result.skips || []),
    stablePickerEvidence(selection.skips)
  )) {
    issues.push('picker_replay_skips_mismatch')
  }
  if (replayOk) {
    const selectedIndex = Number(selection.selectedCandidateIndex)
    const selectedPoolRow = Number.isInteger(selectedIndex) ? candidatePool[selectedIndex] : null
    if (!selectedPoolCandidateMatches(result.item, selectedPoolRow)) {
      issues.push('picker_replay_selected_identity_mismatch')
    }
  } else if (result.item != null || selection.selected != null) {
    issues.push('picker_replay_unexpected_selection')
  }
  return issues.length ? { kind: 'mismatch', issues } : { kind: 'ok', issues: [], result, replayKey }
}

// Retry receipts are a distinct profile. Historical single-pick probes retain their
// original interpretation and can never acquire retry certification implicitly.
function initialDeliverySelection (selection, replay) {
  const first = selection?.deliverySelection?.attempts?.[0]
  if (!first) return selection?.selected != null
    ? { ...selection, ok: true, reason: null, pick: replay?.cascade?.pick, skips: replay?.cascade?.skips } : selection
  return { ...selection, ...first, ok: true, reason: null, skips: replay?.cascade?.skips }
}

/**
 * The candidate the probe inspected: the selection over its exact picker input, with its group's rows of the replayed candidate
 * pool (`listedCandidate`, as AutoGrab attaches them). From strict-file-v93 on the probe records those rows (`groupListing`) and
 * they must be the pool's; an earlier record was inspected without them and replays without them.
 */
function replayInspectedCandidate (record, selected, pool) {
  const item = inspectedCandidate(selected)
  if (!Object.hasOwn(record, 'groupListing')) {
    return { item, issues: Number(/^strict-file-v(\d+)$/.exec(record.version)?.[1]) <= 92 ? [] : ['delivery_group_listing_unrecorded'] }
  }
  const listed = listedCandidate(item, Array.isArray(pool) ? pool.map((row) => row?.title) : [])
  return { item: listed, issues: sameJson(record.groupListing, listed.groupListing || []) ? [] : ['delivery_group_listing_mismatch'] }
}

async function replayDeliveryInspection (record, selected, target, replay, progressDir, seederScrapes = false, pickerItem = null, profile = null) {
  const issues = []
  if (!isRecord(record)) return { issues: ['delivery_inspection_missing'] }
  if (seederScrapes && selected.seeders == null && !record.seederScrape) return { issues: ['delivery_scrape_receipt_missing'] }
  if (record.seederScrape) {
    const receipt = record.seederScrape
    const hash = String(selected.infoHash || '').toLowerCase()
    const reused = pickerItem?.seederScrape
    const alternate = torrentBoundReceipt(receipt)
    const measured = await validateSeederScrapeReceipt(receipt, alternate ? [hash] : reused ? reused.hashes : [hash],
      { torrentPayload: alternate ? udpTorrentPayload(progressDir, record) : null })
    // A listing zero the picker re-measured (v12 `confirmListingZeros`) is delivered on that
    // exact picker receipt; any other listed count needs no tracker evidence at all.
    const remeasuredZero = profile?.confirmListingZeros === true && Number(selected.seeders) === 0 && !!reused &&
      !alternate && sameJson(receipt, reused)
    if (!seederScrapes || (selected.seeders != null && !remeasuredZero) || !measured.ok || !receipt.hashes.includes(hash) ||
        (receipt.version === ANNOUNCE_SCRAPE_VERSION && (profile?.announceScrape !== true ||
          // The harness scrapes the client's default trackers (a receipt naming fewer would drop
          // live answers), and only after this run's search ended: never an older receipt.
          // (or, recorded before a tracker retired, the defaults it was asked with then: one set per retirement)
          !(sameJson(receipt.clientTrackers, [...DEFAULT_CLIENT_SCRAPE_TRACKERS]) || LEGACY_DEFAULT_CLIENT_SCRAPE_TRACKER_SETS.some(set => sameJson(receipt.clientTrackers, [...set]))) ||
          !(Date.parse(receipt.startedAt) >= Date.parse(replay?.transport?.endedAt) && Date.parse(receipt.finishedAt) <= Date.now()))) ||
        (reused && !alternate && !sameJson(receipt, reused))) return { issues: ['delivery_scrape_receipt_invalid'] }
    if (alternate && reused && !['unmeasured', 'measurement_missing', 'scrape_failed'].includes(
      (await seederAvailability(pickerItem, reused)).status)) return { issues: ['delivery_alternate_without_unknown_primary'] }
    if (measured.counts.get(hash) === 0 && !alternate) {
      if (!exactObjectKeys(record, ['fetchReason', 'verification', 'seederScrape']) || record.fetchReason !== 'no_seeders' ||
          !sameJson(record.verification, { verdict: 'unavailable' })) return { issues: ['delivery_dead_swarm_receipt_invalid'] }
      return { issues, decision: 'rejected', reason: 'dead_swarm' }
    }
  }
  issues.push(...selectedPostCascadeTransportIssues(record, selected, target, replay),
    ...selectedMetadataResolverIssues(record, selected, progressDir))
  if (!record.manifest) {
    // A failed resolver is admissible evidence of an unproven attempt, never
    // grounds for rejecting the candidate globally.
    if (record.fetchStatus === 'fetched' || record.verification?.verdict !== 'unavailable') issues.push('delivery_unavailable_inspection_invalid')
    return { issues, decision: 'unproven', reason: 'delivery_unavailable' }
  }
  if (record.fetchStatus !== 'fetched' || !String(record.source || '').trim() ||
      record.manifestSha256 !== sha256(JSON.stringify(record.manifest))) issues.push('delivery_manifest_receipt_invalid')
  const evidence = await replayTorrentEvidence(progressDir, record)
  if (!evidence.ok) issues.push(`delivery_torrent_evidence_${evidence.issue}`)
  const reference = record.catalogReference ?? null
  // The probe inspected the selection over its exact picker input; replay that same object
  // through the same inspection, never a second copy of its options.
  const { item, issues: listingIssues } = replayInspectedCandidate(record, selected, replay?.cascade?.candidatePool)
  issues.push(...listingIssues)
  const replayed = manifestInspection(item, target, record.manifest, { catalogReference: reference })
  const { ordinary: ordinaryDelivery, ordinaryProof, delivery, verification: unvetoed } = replayed
  if (reference && !catalogReceiptValid(reference, item, target, record.manifest, ordinaryProof)) issues.push('delivery_catalog_receipt_invalid')
  const durationReference = record.durationReference ?? null
  if (durationReference && !durationReceiptValid(durationReference, item, target, record.manifest, unvetoed, delivery.selectedFileIndexes)) {
    issues.push('delivery_duration_receipt_invalid')
  }
  const proof = applyDurationVeto(unvetoed, durationReference, item, target, record.manifest, delivery.selectedFileIndexes)
  if (!validRuntimeOwnershipCatalogReceipt(record, item, target)) {
    issues.push('delivery_runtime_ownership_catalog_receipt_invalid')
  }
  if (!sameJson(record.deliveryPlan, delivery.deliveryPlan) || !sameJson(record.deliverySelectedFileIndexes, delivery.selectedFileIndexes) ||
      record.deliveryWholePackFallback !== delivery.wholePackFallback || record.deliveryUsedFileIndexHint !== !!delivery.usedFileIndexHint ||
      (record.deliveryFileIndexHintStatus ?? null) !== (delivery.fileIndexHintStatus ?? null)) issues.push('delivery_selection_receipt_mismatch')
  if (!sameVerificationEvidence(record.verification, proof) || torrentSafetyEvidenceIssues(proof.torrentSafety).length) issues.push('delivery_verification_receipt_mismatch')
  const decision = proof.verdict === 'contradicted' || proof.torrentSafety?.verdict === 'rejected' ? 'rejected'
    : proof.verdict === 'verified' && delivery.selectedFileIndexes?.length > 0 && delivery.wholePackFallback !== true ? 'accepted' : 'unproven'
  const reason = decision === 'accepted' ? 'verified_delivery' : decision === 'rejected'
    ? proof.torrentSafety?.verdict === 'rejected' ? 'unsafe_torrent' : 'contradicted_delivery'
    : proof.verdict === 'unavailable' ? 'delivery_unavailable' : 'delivery_unproven'
  return { issues, decision, reason, delivery, proof, evidence, ordinaryDelivery, ordinaryProof,
    privateOnly: profile?.privateTracker === true && evidence.ok && evidence.privateTrackerOnlyAt?.[profile.scrapeTrackerRetirements ?? 0] === true }
}

/**
 * `privateOut` (optional) receives what the replayed walk refused as private-tracker-only:
 * `records`, built by the production `privatelyAvailableRecord` from the saved torrent (tracker
 * hosts only), and `held()`, whether the replayed size band ended held. The caller hands both
 * to the production `privateTrackerOnlyOutcome` for the "available on a private tracker only"
 * verdict; nothing here re-states either rule.
 */
async function replayVerifiedDeliverySelection (selection, replay, target, cacheEvidence, progressDir, validatedInitialPicker = null, finalInspection = null,
  privateOut = null, searchTarget = target) {
  const ledger = selection.deliverySelection
  const profile = VERIFIED_DELIVERY_PROFILES[selection.policy]
  // Every walk from v4 counts the families of the releases its files refused (verifiedSelection.js `attemptedFamilies`); walk
  // v17 onward kept counting, so its re-picks rank a refused release's family down as v4-v16's did.
  const attemptedFamilies = Number(/^verified-selection-v(\d+)$/.exec(String(profile?.version))?.[1]) >= 4 ? Object.create(null) : null
  const pickerSize = profilePickerSize(selection.policy)
  // verified-selection-v11: releases the replayed walk refused for their selected files' size. They stay in
  // the pool, and every later re-pick names them, so only the oversized fallback can take them, on the
  // inspection already made (which spends no second one).
  const sizeRefused = new Set()
  // ...and those whose replayed manifest verified, which the oversized tier accepts as identity proof.
  const sizeRefusedVerified = new Set()
  // ...and the bytes per episode the replayed verdict measured, by which the oversized tier orders them.
  const sizeRefusedBytes = new Map()
  // ...and the attempt that inspected each one: its inspection record and the picker item it was
  // validated against. A re-pick re-uses that inspection as it stands (verifiedSelection.js
  // `sizeRefused`), including its tracker receipt, while the re-pick's own picker may have scraped
  // the release again: the receipt is checked against the item it was taken for, never the re-pick's.
  const sizeRefusedInspections = new Map()
  const existenceGate = profile?.nyaaExistence === true
  const oversizeFallback = profile?.oversizeFallback === true
  // verified-selection-v16 (`provenOversizeReturn`): the size-refused releases that passed every other check (files verified, swarm
  // measured live), by hash, with the attempt and replayed inspection that refused each. A walk that would end without a counted
  // delivery delivers the smallest still standing (verifiedSelection.js `provenSetAsideAttempt`, the one definition both call).
  // verified-selection-v17 (`sizeOrdersOnly`): no size hold, no refusal of an unmeasured pack, and past the inspection budget a
  // re-pick restricted to the set-aside releases whose files verified (they cost no inspection).
  const sizeOrdersOnly = profile?.sizeOrdersOnly === true
  // v85 (`sizeSetAsideMark`): the walk's attempt keeps its own outcome when set aside for its size, and records the mark.
  const sizeSetAsideMark = sizeOrdersOnly && profile?.sizeSetAsideMark === true
  const provenReturn = profile?.provenOversizeReturn === true && oversizeFallback
  /** @type {Map<string, { index: number, bytes: number, inspection: any }>} */
  const sizeRefusedProven = new Map()
  if (!exactObjectKeys(ledger, ['version', 'initialSelectedCandidateIndex', 'attempts', 'finalAttemptIndex', 'reason',
    ...(profile?.seederScrapes ? ['terminalPick'] : []), ...(profile?.availabilityContinuation ? ['continuationReason'] : [])]) ||
      !profile || ledger.version !== profile.version || !Array.isArray(ledger.attempts) ||
      ledger.attempts.length > profile.maxAttempts + (profile.maxPreflightRefusals || 0)) return ['delivery_ledger_invalid']
  // Mirrors the walk's budget: before v12 every attempt spent one of maxAttempts; from v12 a
  // `deleted_on_nyaa` refusal (nothing fetched) spends one of maxPreflightRefusals instead.
  let inspectedAttempts = 0
  let preflightRefusals = 0
  const attemptLimitReached = () => profile.maxPreflightRefusals
    ? inspectedAttempts === profile.maxAttempts || preflightRefusals === profile.maxPreflightRefusals
    : inspectedAttempts + preflightRefusals === profile.maxAttempts
  const pool = replay.cascade.candidatePool
  const deliveryHash = candidate => {
    if (candidate?.kind === 'nzb') return null
    const hash = String(candidate?.infoHash || '').trim().toLowerCase()
    return /^[a-f0-9]{40}$/.test(hash) ? hash : null
  }
  const excluded = new Set()
  const attemptHashes = Array.isArray(ledger.attempts) ? ledger.attempts.map(attempt => deliveryHash(attempt?.selected) || '') : []
  // v17: the releases whose replayed attempt ended transiently, the replayed pick of every attempt, and whether a weaker delivery
  // was held back for them (verifiedSelection.js `standingBelowPending`, the one definition both call).
  /** @type {any[]} */
  const pendingStronger = []
  /** @type {any[]} */
  const replayedResults = []
  let heldBack = false
  // verified-selection-v18 (`uncountedStands`): the unknown-swarm fallback, when no tracker of its own measured it at zero, outranks
  // every later release of lower standing (verifiedSelection.js `uncountedSwarmStands`, the one definition both call).
  const uncountedStands = profile?.uncountedStands === true
  let fallbackStands = false
  const canonicalSettings = canonicalStrictAutograbPolicy().settings
  // Before v94 (`pickerSize.legacyStanding`): the hold and set-aside rules that profile ran (verifiedSelection.js).
  const legacyStanding = { ...(pickerSize.legacyStanding === true ? { legacyStanding: true } : {}),
    // Before `packHoldsTarget`: the walk holds by a pack's span and whole size (verifiedSelection.js).
    ...(pickerSize.spanBySize === true ? { spanBySize: true } : {}) }
  const standingOpts = sizeOrdersOnly || uncountedStands ? { ...standingOptions(target, canonicalSettings), ...legacyStanding } : null
  // verified-selection-v19 (`holdEveryWeaker`, v48/v61): every release ranked below an unsettled one is held, by the picker's comparator.
  const holdEveryWeaker = sizeOrdersOnly && profile?.holdEveryWeaker === true
  const rankOpts = holdEveryWeaker ? { ...rankOptions(target, canonicalSettings), ...legacyStanding } : null
  const pendingRowOf = (/** @type {any} */ pickResult) => holdEveryWeaker ? rankRow(pickResult, target) : standingRow(pickResult, target)
  const weakerThanPending = (/** @type {any} */ pickResult) => sizeOrdersOnly && pendingStronger.length > 0 &&
    (holdEveryWeaker ? rankedBelowPending(pendingStronger, pendingRowOf(pickResult), rankOpts)
      : standingBelowPending(pendingStronger, standingRow(pickResult, target), standingOpts))
  const weakerThanUncounted = (/** @type {any} */ pickResult) => fallbackStands && fallback !== null && !weakerThanPending(replayedResults[fallback]) &&
    belowUncounted(standingRow(replayedResults[fallback], target), standingRow(pickResult, target), standingOpts)
  // verified-selection-v20 (`healthOverSize`, v68): a proven set-aside release that clearly outranks a delivery (standing, trust,
  // health) is delivered in its place, and preferred to the smallest at the end (verifiedSelection.js `outrankingSetAside`, the one
  // definition both call). The availability reading of every replayed attempt, for what it is compared on.
  const healthOverSize = sizeOrdersOnly && profile?.healthOverSize === true
  /** @type {any[]} */
  const availabilityReadings = []
  const poolTrusted = healthOverSize ? trustedHashes(replay.cascade.candidatePool) : null
  const viewAt = (/** @type {number} */ index) => healthView(replayedResults[index], availabilityReadings[index], poolTrusted)
  const setAsideStanding = () => {
    if (!provenReturn || !sizeRefusedProven.size) return null
    const candidates = [...sizeRefusedProven].filter(([, entry]) => !weakerThanUncounted(replayedResults[entry.index]))
    const standing = new Map(candidates.filter(([, entry]) => !weakerThanPending(replayedResults[entry.index])))
    if (standing.size !== candidates.length) heldBack = true
    return standing.size ? standing : null
  }
  // The proven releases held back as `stronger_release_pending` (files verified, swarm counted live), as the walk's `provenHeld`.
  /** @type {Map<string, { index: number, bytes: number, inspection: any }>} */
  const provenHeld = new Map()
  /** Every proven set-aside release (size or a pending hold) no attempt before `count` took up again, as `provenCompetitors`. */
  const provenCompetitorsUpTo = (/** @type {number} */ count) =>
    [...sizeRefusedProven, ...provenHeld]
      .filter(([hash, entry]) => !attemptHashes.slice(entry.index + 1, count).includes(hash) && !weakerThanUncounted(replayedResults[entry.index]))
      .map(([, entry]) => ({ ...entry, view: viewAt(entry.index) }))
  const provenUpTo = (/** @type {number} */ count) => {
    const standing = setAsideStanding()
    if (!standing) return null
    const smallest = provenSetAsideAttempt(standing, attemptHashes.slice(0, count))
    if (!healthOverSize || !smallest) return smallest
    return outrankingSetAside(provenCompetitorsUpTo(count), viewAt(smallest.index), standingOpts) || smallest
  }
  const strongerSetAsideUpTo = (/** @type {number} */ count, /** @type {any} */ view) =>
    outrankingSetAside(provenCompetitorsUpTo(count), view, standingOpts)
  // verified-selection-v21 (`heldReturn`, v79): a walk that would end with nothing delivers the best proven release it held back
  // (verifiedSelection.js `bestHeldRelease`, the one definition both call).
  const heldReturn = holdEveryWeaker && healthOverSize && profile?.heldReturn === true
  const heldUpTo = (/** @type {number} */ count) => heldReturn
    ? bestHeldRelease(provenCompetitorsUpTo(count).map(entry => ({ ...entry, row: rankRow(replayedResults[entry.index], target) })), rankOpts, standingOpts)
    : null
  let accepted = null
  let acceptedInspection = null
  let fallback = null
  let fallbackInspection = null
  // verifiedSelection.js's own rule (attemptHoldsSizeBand over IN_BAND_UNUSABLE_REASONS): once an
  // in-band attempt ends in anything but a fresh measured-zero swarm, a contradicted manifest, an unsafe
  // torrent or a proven size refusal (metadata unavailable, inspection failed, manifest unproven,
  // availability unmeasured or invalid), every later re-pick (in-loop and terminal) runs with the strict
  // size ceiling, so an oversized row can never displace a band that still has a survivor. That is the
  // hold through verified-selection-v11; v12 (`unprovenUnusable`) drops an ambiguous manifest from it, and
  // v13 (`holdExpiresAfterOne`) keeps only a verified release whose swarm is unmeasured: each profile
  // replays the rule it was recorded under.
  // Derived from the replay's own re-pick and its own decision, not the ledger's claims.
  let holdSizeBand = false
  // Why, as the walk's `sizeBandHold` says it: 'undeliverable' when only a row the walk can never attempt held it, 'attempt' once
  // an in-band attempt did. v17's NZB fallback reads it for an over_size_band ending.
  /** @type {'attempt' | 'undeliverable' | null} */
  let holdReason = null
  if (privateOut) {
    privateOut.held = () => holdSizeBand
    privateOut.holdReason = () => holdReason
  }
  // A re-pick's ledger is the walk's own (verifiedSelection.js repickLedger, the one definition both call), read back as
  // replayStrictPicker's arguments, so the replay cannot drift from the walk it replays.
  const repick = (narrowed, hold = holdSizeBand) => {
    const pl = repickLedger(oversizeFallback ? {} : { oversizeFallback: false }, { attemptedFamilies, overBand: sizeRefused,
      overBandVerified: sizeRefusedVerified, overBandBytes: sizeRefusedBytes, holdSizeBand: hold, narrowed, fullPoolFallbackLanguage,
      autoGrabSize: canonicalStrictAutograbPolicy().settings.autoGrabSize })
    // v81 (`pastCountLast`): the walk's re-picks, never the cascade's first pick, take rows stating an episode past the count last.
    const pastCount = narrowed && profile?.pastCountLast === true ? { pastCountLast: true } : {}
    return { families: attemptedFamilies && (pl.deliveryAttemptedFamilies || Object.create(null)), oversize: pl.oversizeFallback !== false,
      language: pl.fallbackLanguageOversize !== false,
      size: pl.selectedFilesOverBand ? { ...pickerSize, ...pastCount, selectedFilesOverBand: pl.selectedFilesOverBand,
        ...(pl.selectedFilesVerified ? { selectedFilesVerified: pl.selectedFilesVerified } : {}),
        ...(pl.selectedFilesBytesPerEpisode ? { selectedFilesBytesPerEpisode: pl.selectedFilesBytesPerEpisode } : {}) } : { ...pickerSize, ...pastCount } }
  }
  const repickOversize = () => repick(true).oversize
  // Mirrors fullPoolFallbackLanguage: attempt 0 is the full-pool pick. A later re-pick (in-loop
  // and terminal) that lands on the RAW / non-English pass may open the oversized tier only
  // when that full-pool pick itself came from that pass.
  let fullPoolFallbackLanguage = false
  // Mirrors bandSurvivesOutsideWalk: re-picks see only deliverable rows, so before the first
  // re-pick that may open the oversized tier, the strict picker is asked whether a row the
  // walk can never attempt (NZB, hashless torrent) is an in-band survivor. Those rows carry
  // no v1 hash, so the probe needs no tracker receipt.
  const undeliverable = Array.isArray(pool) ? pool.filter(item => !deliveryHash(item)) : []
  let undeliverableProbed = false
  const probeUndeliverable = async () => {
    if (sizeOrdersOnly || !repickOversize() || undeliverableProbed || !undeliverable.length ||
        !canonicalStrictAutograbPolicy().settings.autoGrabSize) return []
    undeliverableProbed = true
    const probed = repick(false, false)
    const probe = await replayStrictPicker(undeliverable, target, null, cacheEvidence,
      profile.seederScrapes ? [] : null, probed.families, null, false, true, !!profile.confirmListingZeros,
      // The band's own question (bandSurvivesOutsideWalk): the pack tier is no survivor.
      { ...probed.size, packSizeBySelectedFiles: false })
    if (probe.kind !== 'ok') return probe.issues
    if (probe.result?.ok && probe.result.item) {
      holdSizeBand = true
      holdReason = 'undeliverable'
    }
    return []
  }
  if (ledger.attempts.length === 0 && selection.selected != null) {
    const initial = await replayStrictPicker(pool, searchTarget, null, cacheEvidence,
      profile.seederScrapes ? replay.cascade.pick?.seederScrapes || [] : null, null, validatedInitialPicker, oversizeFallback, true, !!profile.confirmListingZeros,
      pickerSize)
    if (initial.kind !== 'ok') return initial.issues
    return initial.result.ok && !deliveryHash(initial.result.item) && selection.ok === false && ledger.finalAttemptIndex === null &&
      ledger.reason === 'invalid_candidate_hash' && (!profile.availabilityContinuation || (ledger.continuationReason === null && ledger.terminalPick === null)) && selectedPoolCandidateMatches(initial.result.item, pool[ledger.initialSelectedCandidateIndex]) &&
      selection.selectedCandidateIndex === ledger.initialSelectedCandidateIndex
      ? [] : ['delivery_attempt_omitted']
  }
  for (let index = 0; index < ledger.attempts.length; index++) {
    const attempt = ledger.attempts[index]
    if (!isRecord(attempt) || !Number.isInteger(attempt.selectedCandidateIndex)) return ['delivery_attempt_invalid']
    const original = pool[attempt.selectedCandidateIndex]
    const hash = deliveryHash(attempt.selected)
    const overBudget = attemptLimitReached()
    if (overBudget && !(sizeOrdersOnly && sizeRefusedVerified.has(hash) && !excluded.has(hash))) return ['delivery_continued_after_attempt_limit']
    if (!hash || excluded.has(hash) || !sameJson(attempt.selected?.strictCandidateInput, original) ||
        !selectedOutputMatchesStrictInput(attempt.selected, original)) return ['delivery_attempt_candidate_mismatch']
    if (index === 0 && (ledger.initialSelectedCandidateIndex !== attempt.selectedCandidateIndex ||
        !sameJson(attempt.pick, replay.cascade.pick))) return ['delivery_initial_pick_mismatch']
    const remaining = index === 0 ? pool : pool.filter(item => {
      const candidateHash = deliveryHash(item)
      return candidateHash && !excluded.has(candidateHash) && (!overBudget || sizeRefusedVerified.has(candidateHash))
    })
    if (index > 0) {
      const probeIssues = await probeUndeliverable()
      if (probeIssues.length) return probeIssues
    }
    // Attempt 0 is the full-pool pick; every later one is a narrowed re-pick.
    const ledgerNow = repick(index > 0)
    // Attempt 0 is the cascade's own pick, made on the search view (`cascadeSearchTarget`); the walk re-picks on the whole target.
    const picker = await replayStrictPicker(remaining, index === 0 ? searchTarget : target, null, cacheEvidence,
      profile.seederScrapes ? attempt.pick?.seederScrapes || [] : null, ledgerNow.families, index === 0 ? validatedInitialPicker : null, ledgerNow.oversize,
      ledgerNow.language, !!profile.confirmListingZeros, ledgerNow.size)
    if (picker.kind !== 'ok') return picker.issues
    const result = picker.result
    replayedResults[index] = result
    if (index === 0) fullPoolFallbackLanguage = !!(result.ok && result.item?.fallbackLanguage)
    if (!result.ok || !selectedPoolCandidateMatches(result.item, original) ||
        !sameJson(result.pick?.winner, attempt.pick?.winner) ||
        !sameJson(stablePickerEvidence(result.skips || []), stablePickerEvidence(attempt.skips || []))) return ['delivery_repick_mismatch']
    // Deletion safety (verified-selection-v8): the receipt must belong to this candidate and
    // say what its own status implies. Its verdict alone decides a gated attempt, which was
    // never inspected; an unconfirmed one ends the walk with nothing delivered.
    if (existenceGate !== Object.hasOwn(attempt, 'nyaaExistence')) {
      return [existenceGate ? 'delivery_existence_receipt_missing' : 'delivery_existence_receipt_unexpected']
    }
    if (existenceGate) {
      // Bound to this run: the receipt names the strict transport version and run id it was
      // recorded under, and was checked after the run's search ended.
      // v46: a torrent naming no nyaa listing must carry its hash receipt; earlier profiles recorded none for it.
      const receiptIssues = nyaaExistenceReceiptIssues(attempt.nyaaExistence, attempt.selected?.strictCandidateInput, {
        strictTransportVersion: replay?.transport?.version, cascadeRunId: replay?.transport?.runId, notBefore: replay?.transport?.endedAt,
        requireHashReceipt: profile?.hashExistence === true
      })
      if (receiptIssues.length) return receiptIssues.map(issue => `delivery_${issue}`)
      const gate = nyaaExistenceAttemptOutcome(attempt.nyaaExistence)
      if (gate) {
        if (attempt.decision !== gate.decision || attempt.reason !== gate.reason) return ['delivery_decision_mismatch']
        if (!sameJson(attempt.selectedFileVerification, {})) return ['delivery_existence_gate_inspected']
        excluded.add(hash)
        if (gate.reason !== NYAA_EXISTENCE_UNCONFIRMED_REASON) {
          preflightRefusals++
          continue
        }
        inspectedAttempts++
        if (index !== ledger.attempts.length - 1) return ['delivery_continued_after_unconfirmed_existence']
        if (fallback !== null && weakerThanPending(replayedResults[fallback])) { heldBack = true; fallback = null; fallbackInspection = null }
        // v16: a proven set-aside release beats the unknown-swarm one, and stands in for an unconfirmed pick above the ceiling.
        const proven = fallback !== null || !!result.pick?.sizeFallback || result.pick?.selectedFilesSize?.pending === true
          ? provenUpTo(index + 1) : null
        if (proven) {
          if (selection.ok !== true || ledger.finalAttemptIndex !== proven.index || ledger.reason !== 'verified_delivery' ||
              ledger.continuationReason !== NYAA_EXISTENCE_UNCONFIRMED_REASON || ledger.terminalPick !== null) return ['delivery_reason_mismatch']
          const delivered = ledger.attempts[proven.index]
          if (!sameJson(selection.selected, delivered.selected) || selection.selectedCandidateIndex !== delivered.selectedCandidateIndex ||
              !sameJson(selection.pick, delivered.pick) || !sameJson(selection.selectedFileVerification, delivered.selectedFileVerification)) {
            return ['delivery_final_receipt_mismatch']
          }
          if (finalInspection) finalInspection.value = {
            inputKey: jsonSha256([selection.selected, target, selection.selectedFileVerification]), ...structuredClone(proven.inspection)
          }
          return []
        }
        if (fallback !== null) {
          // An earlier attempt verified its files with availability unknown: the walk stops
          // here and delivers that one, exactly as running out of candidates would.
          if (selection.ok !== true || ledger.finalAttemptIndex !== fallback || ledger.reason !== 'verified_delivery_availability_unknown' ||
              ledger.continuationReason !== NYAA_EXISTENCE_UNCONFIRMED_REASON || ledger.terminalPick !== null) return ['delivery_reason_mismatch']
          const delivered = ledger.attempts[fallback]
          if (!sameJson(selection.selected, delivered.selected) || selection.selectedCandidateIndex !== delivered.selectedCandidateIndex ||
              !sameJson(selection.pick, delivered.pick) || !sameJson(selection.selectedFileVerification, delivered.selectedFileVerification)) {
            return ['delivery_final_receipt_mismatch']
          }
          if (fallbackInspection && finalInspection) finalInspection.value = {
            inputKey: jsonSha256([selection.selected, target, selection.selectedFileVerification]), ...structuredClone(fallbackInspection)
          }
          return []
        }
        if (selection.ok !== false || ledger.finalAttemptIndex !== null || ledger.reason !== NYAA_EXISTENCE_UNCONFIRMED_REASON ||
            ledger.continuationReason !== null || ledger.terminalPick !== null) return ['delivery_reason_mismatch']
        if (!sameJson(selection.selected, attempt.selected) || selection.selectedCandidateIndex !== attempt.selectedCandidateIndex ||
            !sameJson(selection.pick, attempt.pick) || !sameJson(selection.selectedFileVerification, attempt.selectedFileVerification)) {
          return ['delivery_final_receipt_mismatch']
        }
        return []
      }
    }
    // A release re-picked after a selected-files size refusal re-uses its inspection: no second one is spent.
    const remeasured = sizeRefused.has(hash)
    if (!remeasured) inspectedAttempts++
    const inspected = remeasured ? sizeRefusedInspections.get(hash) : null
    // The re-used inspection is the refused attempt's own record, byte for byte.
    if (inspected && !sameJson(inspected.record, attempt.selectedFileVerification)) return ['delivery_remeasured_inspection_mismatch']
    const inspection = await replayDeliveryInspection(attempt.selectedFileVerification, attempt.selected, target, replay, progressDir,
      !!profile.seederScrapes, inspected ? inspected.pickerItem : result.item, profile)
    if (inspection.issues.length) return inspection.issues
    // The manifest's own verdict (classifyDeliveryInspection), before any liveness outcome replaces it.
    const manifestAccepted = inspection.decision === 'accepted'
    const priorFallback = fallback
    const priorFallbackInspection = fallbackInspection
    /** @type {string | null} */
    let availabilityStatus = null
    if (inspection.privateOnly) {
      // verified-selection-v10: refused on the raw torrent before its files or swarm count.
      inspection.decision = 'rejected'
      inspection.reason = 'private_tracker_only'
    } else if (profile.availabilityContinuation) {
      const receipt = attempt.selectedFileVerification?.seederScrape || result.item?.seederScrape
      let availability = await seederAvailability(result.item, receipt,
        udpTorrentPayload(progressDir, attempt.selectedFileVerification),
        { asOfMs: torrentBoundReceipt(receipt) ? Date.parse(receipt.finishedAt) : Date.now() })
      // The walk's peer-seed-v1 reading: a swarm no tracker counted, with a peer holding every selected piece, is live.
      const peerRecord = attempt.selectedFileVerification
      if (['unmeasured', 'measurement_missing', 'scrape_failed'].includes(availability.status) && peerRecord?.peerSeed) {
        const peerPayload = udpTorrentPayload(progressDir, peerRecord, { peerSeed: true })
        const peers = peerPayload ? await peerSeedAvailability(peerRecord.peerSeed, result.item?.infoHash, peerPayload, peerRecord.deliverySelectedFileIndexes) : null
        if (peers?.status === 'measured_live') availability = peers
      }
      availabilityStatus = availability.status
      availabilityReadings[index] = availability
      if (inspection.decision === 'accepted' && ['unmeasured', 'measurement_missing', 'scrape_failed'].includes(availability.status)) {
        if (fallback === null) {
          fallback = index
          fallbackInspection = inspection
          // v18: whether it stands against weaker releases (no tracker of its own measured it at zero).
          fallbackStands = uncountedStands && await uncountedSwarmStands(result.item, [peerRecord?.seederScrape, result.item?.seederScrape],
            udpTorrentPayload(progressDir, peerRecord, { any: true }))
        }
        inspection.decision = 'unproven'
        inspection.reason = 'availability_unproven'
      } else if (availability.status === 'invalid_evidence') {
        inspection.decision = 'unproven'
        inspection.reason = 'availability_invalid'
      } else if (availability.status === 'measured_zero') {
        inspection.decision = 'rejected'
        inspection.reason = 'dead_swarm'
      }
    }
    // verified-selection-v11: the walk's own size rule over the replayed file selection (the pick carries
    // `selectedFilesSize` only under the v13 picker policy, so older profiles never reach it).
    let sizeRefusedNow = false
    let sizeVerdict = null
    // The walk's decision before the size verdict (its `baseDecision`).
    const decisionBeforeSize = inspection.decision
    if (profile.selectedFilesSize === true) {
      sizeVerdict = selectedFilesSizeVerdict(result.pick?.selectedFilesSize, {
        files: attempt.selectedFileVerification?.manifest?.files,
        selectedFileIndexes: inspection.delivery?.selectedFileIndexes,
        wholePackFallback: inspection.delivery?.wholePackFallback,
        wantedEpisodes: inspection.delivery?.deliveryPlan?.wantedEpisodes
      })
      // v85 (`sizeSetAsideMark`): a release set aside for its size keeps its own outcome; the mark says it was set aside.
      const sized = applySelectedFilesSize(inspection.decision, inspection.reason, sizeVerdict, !sizeOrdersOnly, sizeSetAsideMark)
      if (sized.sizeRefused) {
        inspection.decision = sized.decision
        inspection.reason = sized.reason
        sizeRefusedNow = true
        // A refused attempt is never the availability-unknown fallback.
        fallback = priorFallback
        fallbackInspection = priorFallbackInspection
      }
    }
    // v17: a verified release weaker than one still unsettled is held back, and never becomes the unknown-swarm fallback.
    if (inspection.decision === 'accepted' && weakerThanPending(result)) {
      heldBack = true
      inspection.decision = 'unproven'
      inspection.reason = STRONGER_RELEASE_PENDING
      // v20: a proven held release still competes with every later delivery.
      if (healthOverSize && availabilityStatus === 'measured_live') {
        provenHeld.set(hash, { index, bytes: setAsideDownloadBytes(sizeVerdict, attempt.selectedFileVerification?.manifest?.files), inspection })
      }
    }
    if (fallback === index && fallback !== priorFallback && weakerThanPending(result)) {
      heldBack = true
      fallback = priorFallback
      fallbackInspection = priorFallbackInspection
    }
    // v18: nor is one weaker than the uncounted fallback that stands; the walk then stops and delivers that fallback.
    const heldForUncounted = inspection.decision === 'accepted' && weakerThanUncounted(result)
    if (heldForUncounted) {
      inspection.decision = 'unproven'
      inspection.reason = STRONGER_RELEASE_UNCOUNTED
    }
    // v20: nor is one a proven set-aside release outranks; the walk delivers that release instead.
    const outranked = healthOverSize && inspection.decision === 'accepted'
      ? strongerSetAsideUpTo(index, healthView(result, availabilityReadings[index], poolTrusted)) : null
    if (outranked) {
      inspection.decision = 'unproven'
      inspection.reason = STRONGER_SET_ASIDE
    }
    if (attempt.decision !== inspection.decision || attempt.reason !== inspection.reason) return ['delivery_decision_mismatch']
    // v85: the recorded set-aside mark is the replayed one; earlier profiles record none.
    if ((attempt.sizeSetAside === true) !== (sizeSetAsideMark && sizeRefusedNow) || (Object.hasOwn(attempt, 'sizeSetAside') && attempt.sizeSetAside !== true)) {
      return ['delivery_size_set_aside_mismatch']
    }
    if (outranked) {
      if (index !== ledger.attempts.length - 1) return ['delivery_continued_after_set_aside_outranked']
      if (selection.ok !== true || ledger.finalAttemptIndex !== outranked.index || ledger.terminalPick !== null ||
          ledger.reason !== 'verified_delivery' || ledger.continuationReason !== STRONGER_SET_ASIDE) return ['delivery_reason_mismatch']
      const delivered = ledger.attempts[outranked.index]
      if (!sameJson(selection.selected, delivered.selected) || selection.selectedCandidateIndex !== delivered.selectedCandidateIndex ||
          !sameJson(selection.pick, delivered.pick) || !sameJson(selection.selectedFileVerification, delivered.selectedFileVerification)) {
        return ['delivery_final_receipt_mismatch']
      }
      if (outranked.inspection && finalInspection) {
        finalInspection.value = {
          inputKey: jsonSha256([selection.selected, target, selection.selectedFileVerification]), ...structuredClone(outranked.inspection)
        }
      }
      return []
    }
    if (heldForUncounted) {
      if (index !== ledger.attempts.length - 1) return ['delivery_continued_after_uncounted_hold']
      const proven = provenUpTo(index + 1)
      const finalIndex = proven ? proven.index : fallback
      if (selection.ok !== true || ledger.finalAttemptIndex !== finalIndex || ledger.terminalPick !== null ||
          ledger.reason !== (proven ? 'verified_delivery' : 'verified_delivery_availability_unknown') ||
          ledger.continuationReason !== STRONGER_RELEASE_UNCOUNTED) return ['delivery_reason_mismatch']
      const delivered = ledger.attempts[finalIndex]
      if (!sameJson(selection.selected, delivered.selected) || selection.selectedCandidateIndex !== delivered.selectedCandidateIndex ||
          !sameJson(selection.pick, delivered.pick) || !sameJson(selection.selectedFileVerification, delivered.selectedFileVerification)) {
        return ['delivery_final_receipt_mismatch']
      }
      const deliveredInspection = proven ? proven.inspection : fallbackInspection
      if (deliveredInspection && finalInspection) {
        finalInspection.value = {
          inputKey: jsonSha256([selection.selected, target, selection.selectedFileVerification]), ...structuredClone(deliveredInspection)
        }
      }
      return []
    }
    if (sizeOrdersOnly && TRANSIENT_ATTEMPT_REASONS.includes(inspection.reason) && !remeasured && !sizeRefusedNow) pendingStronger.push(pendingRowOf(result))
    if (privateOut && inspection.reason === 'private_tracker_only') {
      // The walk's own record, rebuilt from the saved torrent and the replayed file selection.
      const record = privatelyAvailableRecord({ item: result.item, pick: result.pick, target, seenAt: privateOut.seenAt,
        inspection: { preparedPayload: inspection.evidence?.privatePayload, manifest: attempt.selectedFileVerification?.manifest,
          deliverySelectedFileIndexes: inspection.delivery?.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery?.wholePackFallback,
          verification: inspection.proof } })
      if (record && !privateOut.records.some(prior => prior.infoHash === record.infoHash)) privateOut.records.push(record)
    }
    if (!sizeOrdersOnly && attemptHoldsSizeBand(result.pick?.sizeFallback, inspection.reason, result.pick?.selectedFilesSize?.pending === true,
      profile?.unprovenUnusable === true, profile?.holdExpiresAfterOne === true)) {
      holdSizeBand = true
      holdReason = 'attempt'
    }
    if (attemptedFamilies && inspection.reason !== 'dead_swarm' && inspection.reason !== 'private_tracker_only' && attempt.selectedFileVerification?.manifest &&
        ['ambiguous', 'contradicted'].includes(attempt.selectedFileVerification?.verification?.verdict)) {
      const family = deliveryAttemptFamily({ ...result.item, parsed: result.parsed })
      if (family) attemptedFamilies[family] = (attemptedFamilies[family] || 0) + 1
    }
    // v17: an unverified release is not set aside under `sizeOrdersOnly` (verifiedSelection.js); it stays excluded.
    if (sizeRefusedNow && !remeasured && (!sizeOrdersOnly || manifestAccepted)) {
      sizeRefused.add(hash)
      sizeRefusedInspections.set(hash, { record: attempt.selectedFileVerification, pickerItem: result.item })
      if (manifestAccepted) sizeRefusedVerified.add(hash)
      if (sizeVerdict?.status === 'over_band' && Number.isFinite(sizeVerdict.bytesPerEpisode)) sizeRefusedBytes.set(hash, sizeVerdict.bytesPerEpisode)
      if (provenReturn && decisionBeforeSize === 'accepted' && availabilityStatus === 'measured_live') {
        sizeRefusedProven.set(hash, { index, bytes: setAsideDownloadBytes(sizeVerdict, attempt.selectedFileVerification?.manifest?.files), inspection })
      }
    } else excluded.add(hash)
    if (inspection.decision === 'accepted') {
      accepted = index
      acceptedInspection = inspection
      if (index !== ledger.attempts.length - 1) return ['delivery_continued_after_accepted']
    }
  }
  if (accepted === null && fallback !== null && weakerThanPending(replayedResults[fallback])) { heldBack = true; fallback = null; fallbackInspection = null }
  // v16: a walk that delivered nothing counted delivers its proven set-aside release, in place of the unknown-swarm one.
  const proven = accepted === null ? provenUpTo(ledger.attempts.length) : null
  // v21: with nothing else delivered, the best proven release held back for a stronger unsettled one.
  const held = accepted === null && !proven && fallback === null ? heldUpTo(ledger.attempts.length) : null
  const finalIndex = accepted ?? proven?.index ?? fallback ?? held?.index ?? null
  if (ledger.finalAttemptIndex !== finalIndex || selection.ok !== (finalIndex !== null)) return ['delivery_final_attempt_mismatch']
  const last = ledger.attempts.at(-1)
  const finalAttempt = finalIndex !== null ? ledger.attempts[finalIndex] : last
  if (finalAttempt && (!sameJson(selection.selected, finalAttempt.selected) || selection.selectedCandidateIndex !== finalAttempt.selectedCandidateIndex ||
      !sameJson(selection.pick, finalAttempt.pick) || !sameJson(selection.selectedFileVerification, finalAttempt.selectedFileVerification))) return ['delivery_final_receipt_mismatch']
  // v17: a spent budget still re-picks the open set-aside releases, and that re-pick is the terminal one.
  const setAsideOpen = () => sizeOrdersOnly && [...sizeRefusedVerified].some(hash => !excluded.has(hash))
  const stoppedAtLimit = () => attemptLimitReached() && !setAsideOpen()
  if ((accepted !== null || stoppedAtLimit()) && profile.seederScrapes && ledger.terminalPick !== null) return ['delivery_unexpected_terminal_pick']
  if (accepted !== null) {
    if (ledger.reason !== 'verified_delivery' || (profile.availabilityContinuation && ledger.continuationReason !== null)) return ['delivery_reason_mismatch']
    if (finalInspection) {
      finalInspection.value = { inputKey: jsonSha256([selection.selected, target, selection.selectedFileVerification]),
        ...structuredClone(acceptedInspection) }
    }
    return []
  }
  // v17: nothing delivered, and a weaker delivery held back for a stronger unsettled release: the walk ends on that.
  const pendingEnd = !proven && !held && fallback === null && heldBack
  if (proven || held ? ledger.reason !== 'verified_delivery'
    : pendingEnd ? ledger.reason !== STRONGER_RELEASE_PENDING
      : profile.availabilityContinuation && ((fallback !== null && ledger.reason !== 'verified_delivery_availability_unknown') ||
        (fallback === null && ledger.continuationReason !== null))) return ['delivery_reason_mismatch']
  const stopReason = proven || held || fallback !== null || pendingEnd ? ledger.continuationReason : ledger.reason
  const deliveredInspection = proven ? proven.inspection : held ? held.inspection : fallbackInspection
  const finish = expected => {
    if (stopReason !== expected) return ['delivery_reason_mismatch']
    if (deliveredInspection && finalInspection) finalInspection.value = {
      inputKey: jsonSha256([selection.selected, target, selection.selectedFileVerification]), ...structuredClone(deliveredInspection)
    }
    return []
  }
  if (stoppedAtLimit()) return finish('delivery_attempt_limit')
  const terminalOverBudget = attemptLimitReached()
  const remaining = pool.filter(item => {
    const hash = deliveryHash(item)
    return hash && !excluded.has(hash) && (!terminalOverBudget || sizeRefusedVerified.has(hash))
  })
  if (!remaining.length) {
    if (profile.availabilityContinuation && ledger.terminalPick !== null) return ['delivery_unexpected_terminal_pick']
    return finish(last ? 'candidate_pool_exhausted' : 'no_valid_candidates')
  }
  const probeIssues = await probeUndeliverable()
  if (probeIssues.length) return probeIssues
  const terminal = repick(true)
  const next = await replayStrictPicker(remaining, target, null, cacheEvidence,
    profile.seederScrapes ? ledger.terminalPick?.seederScrapes || [] : null, terminal.families, null, terminal.oversize,
    terminal.language, !!profile.confirmListingZeros, terminal.size)
  if (next.kind !== 'ok') return next.issues
  if (profile.seederScrapes && !sameJson(next.result.pick ?? null, ledger.terminalPick)) return ['delivery_terminal_pick_mismatch']
  if (next.result.ok) return ['delivery_attempt_omitted']
  return finish(terminalOverBudget ? 'delivery_attempt_limit' : (next.result.reason || 'no_acceptable_release'))
}

/**
 * v17: replay the row's NZB fallback (`productionSelection.usenetFallback`) after its walk, or its cascade, delivered nothing,
 * and certify it (scripts/strict-usenet-fallback.mjs `replayUsenetFallback`). The production screen runs again over the candidate
 * pool under the same isolation as every picker replay (no network, the row's relations and curated-size snapshots, no group
 * affinity), with Anime Tosho's file lists and nyaa's answers served from the record's receipts and the walk's. `holdReason`: the
 * replayed walk's size-band hold. Older profiles must carry no record.
 *
 * @returns {Promise<{ issues: string[], certification: any }>}
 */
async function replayRowUsenetFallback (row, selection, target, cacheEvidence, initialPicker, holdReason) {
  const profile = VERIFIED_DELIVERY_PROFILES[selection.policy]
  const recorded = Object.hasOwn(selection, 'usenetFallback')
  if (profile?.usenetFallback !== true) {
    return { issues: recorded ? ['usenet_fallback_record_unexpected'] : [], certification: null }
  }
  if (!recorded) return { issues: ['usenet_fallback_record_missing'], certification: null }
  const ledger = selection.deliverySelection
  const replay = row.strictReplay
  // v65: a verified delivery nobody could count is the one delivered walk the fallback reads (`unknownSwarmDelivery`).
  const walk = usenetFallbackWalk({ reason: ledger ? ledger.reason : selection.reason, sizeBandHold: holdReason,
    delivered: selection.ok === true ? selection.selected?.infoHash : null,
    attempts: (ledger?.attempts || []).map(attempt => ({ reason: attempt?.reason, infoHash: attempt?.selected?.infoHash })) })
  let items
  try {
    items = replay.cascade.candidatePool.map(pickerCandidateFromPool)
  } catch {
    return { issues: ['usenet_fallback_candidate_clone_failed'], certification: null }
  }
  const affinityStore = globalThis.localStorage
  let restorePickerCaches
  try {
    restorePickerCaches = prepareStrictPickerReplayCaches(affinityStore)
    const installedRelations = installRelationsSnapshotForReplay(cacheEvidence.relationsArtifact.snapshot)
    const installedCuratedSize = installCuratedSizeCacheSnapshotForReplay(cacheEvidence.curatedSizeSnapshot)
    if (!installedRelations.ok || !sameJson(installedRelations.snapshot, cacheEvidence.relationsArtifact.snapshot) ||
        !installedCuratedSize.ok || !sameJson(installedCuratedSize.snapshot, cacheEvidence.curatedSizeSnapshot)) {
      throw new Error('usenet_fallback_runtime_cache_snapshot_invalid')
    }
    // Warm the parser's bundled WASM before sealing fetch, as every picker replay does.
    await parseReleaseTitle(String(items[0]?.title || '[Shiru] picker warmup - 01'))
  } catch {
    try { restorePickerCaches?.() } catch {}
    return { issues: ['usenet_fallback_isolation_unavailable'], certification: null }
  }
  let attemptedFetchUrl = null
  const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  let priorAffinity = null
  let result = null
  let failure = null
  try {
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true,
      value: async (/** @type {any} */ input) => {
        attemptedFetchUrl ||= String(input || '').slice(0, 160)
        throw new Error('strict_usenet_replay_network_forbidden')
      } })
    priorAffinity = affinityStore?.getItem?.(STRICT_GROUP_AFFINITY_STORAGE_KEY) ?? null
    affinityStore?.removeItem?.(STRICT_GROUP_AFFINITY_STORAGE_KEY)
    result = await replayUsenetFallback({
      record: selection.usenetFallback, profileVersion: selection.policy, items, walk, target,
      settings: canonicalStrictAutograbPolicy().settings,
      // The walk's base ledger, as the probe hands it to the fallback (no scrape is ever asked of an NZB pool): with the profile's
      // whole size policy, which the screen and its re-picks read (`sizeOrdersOnly` from v34, `oversizeWalkProof` from v23).
      ledger: { isSeenHash: () => false, isClaimed: () => false, confirmListingZeros: profile.confirmListingZeros === true,
        ...profilePickerSize(selection.policy),
        scrapeSeeders: async () => { throw new Error('usenet_fallback_scrape_unexpected') } },
      walkExistence: (ledger?.attempts || []).map(attempt => attempt?.nyaaExistence).filter(receipt => receipt != null),
      fullPoolResult: initialPicker?.result ?? null,
      binding: { strictTransportVersion: replay?.transport?.version, cascadeRunId: replay?.transport?.runId, notBefore: replay?.transport?.endedAt },
      // v30: the pick's skips name the dead torrents the screen asks Anime Tosho about, as the probe handed them over.
      deadHashes: replay?.cascade?.skips || []
    })
  } catch (error) {
    failure = String(error?.message || error)
  } finally {
    try {
      if (priorAffinity != null) affinityStore?.setItem?.(STRICT_GROUP_AFFINITY_STORAGE_KEY, priorAffinity)
      if (fetchDescriptor) Object.defineProperty(globalThis, 'fetch', fetchDescriptor)
      else delete globalThis.fetch
      restorePickerCaches()
    } catch {
      failure ||= 'usenet_fallback_isolation_restore_failed'
    }
  }
  if (attemptedFetchUrl) return { issues: [`usenet_fallback_unexpected_fetch:${attemptedFetchUrl}`], certification: null }
  if (failure || !result) return { issues: ['usenet_fallback_replay_failed'], certification: null }
  // The row's status agrees with the certificate: a certified delivery is its pass, anything else is not (a deferred row aside).
  // v65: after an unmeasured torrent the status is the post's only when the post replaced it; otherwise it is the torrent's.
  const postDecides = selection.ok !== true || selection.usenetFallback?.screen?.ok === true
  if (!result.issues.length && postDecides && row.status !== 'unproven_source_failure' &&
      (row.status === 'ok') !== usenetFallbackCertified(selection.usenetFallback)) {
    return { issues: ['usenet_fallback_status_mismatch'], certification: null }
  }
  return result
}

function strictCascadeReplayIssues (replay, selection, targetId, runtimeClock) {
  if (!isRecord(replay)) {
    return {
      cascade: ['strict_replay_missing_or_malformed'],
      transport: [],
      runtimeInputs: [],
      runtimeCache: [],
      candidatePoolTrace: [],
      runtimeClock: []
    }
  }
  const cascadeIssues = []
  if (replay.version !== STRICT_AUTOGRAB_REPLAY_VERSION) cascadeIssues.push('strict_replay_version_invalid')
  const cascade = replay.cascade
  if (!isRecord(cascade)) {
    return {
      cascade: [...cascadeIssues, 'cascade_trace_missing_or_malformed'],
      transport: strictTransportTraceIssues(replay.transport, targetId, selection?.policy ?? null),
      runtimeInputs: strictRuntimeInputTraceIssues(replay.transport),
      runtimeCache: [
        ...strictRuntimeCacheReceiptIssues(replay),
        ...strictCuratedSizeTraceIssues(replay)
      ],
      candidatePoolTrace: strictCandidatePoolTraceIssues(replay, targetId),
      runtimeClock: strictReplayRuntimeClockIssues(replay, runtimeClock)
    }
  }
  if (cascade.modal !== false || cascade.serial !== true) cascadeIssues.push('cascade_not_autograb_serial')
  const poolFields = STRICT_CANDIDATE_POOL_FIELDS_BY_VERSION[cascade.candidatePoolVersion] || null
  if (!poolFields) {
    cascadeIssues.push('cascade_candidate_pool_version_invalid')
  }
  if (!nonNegativeInteger(cascade.itemCount) || !nonNegativeInteger(cascade.candidatePoolCount) ||
      Number(cascade.itemCount) !== Number(cascade.candidatePoolCount)) {
    cascadeIssues.push('cascade_candidate_pool_count_invalid')
  }
  if (!Array.isArray(cascade.candidatePool)) {
    cascadeIssues.push('cascade_candidate_pool_missing')
  } else if (
    cascade.candidatePool.length !== Number(cascade.candidatePoolCount) ||
    !isSha256(cascade.candidatePoolSha256) ||
    cascade.candidatePoolSha256 !== sha256(JSON.stringify(cascade.candidatePool))
  ) {
    cascadeIssues.push('cascade_candidate_pool_digest_invalid')
  }
  if (Array.isArray(cascade.candidatePool)) {
    for (const row of cascade.candidatePool) {
      const issues = strictCandidatePoolRowIssues(row, poolFields || STRICT_CANDIDATE_POOL_FIELDS_BY_VERSION[STRICT_CANDIDATE_POOL_VERSION])
      if (issues.length) {
        cascadeIssues.push(...issues)
        break
      }
    }
  }
  if (!isRecord(cascade.debug)) {
    cascadeIssues.push('cascade_debug_missing_or_malformed')
  } else {
    const debug = cascade.debug
    if (debug.serial !== true || Number(debug.itemCount) !== Number(cascade.itemCount)) {
      cascadeIssues.push('cascade_debug_item_count_or_serial_mismatch')
    }
    for (const field of ['hostsScheduled', 'hostsSkipped', 'waves', 'timings', 'timedOutHosts', 'queryHits']) {
      if (!Array.isArray(debug[field])) {
        cascadeIssues.push(`cascade_debug_${field}_missing`)
        break
      }
    }
    if (!isRecord(debug.waveEGate)) cascadeIssues.push('cascade_debug_wave_e_gate_missing')
  }
  if (!isRecord(cascade.pick) || !sameJson(cascade.pick, selection?.pick)) {
    cascadeIssues.push('cascade_pick_provenance_mismatch')
  }
  if (!Array.isArray(cascade.skips) || !sameJson(cascade.skips, selection?.skips)) {
    cascadeIssues.push('cascade_skips_provenance_mismatch')
  }
  return {
    cascade: cascadeIssues,
    transport: strictTransportTraceIssues(replay.transport, targetId, selection?.policy ?? null),
    runtimeInputs: strictRuntimeInputTraceIssues(replay.transport),
    runtimeCache: [
      ...strictRuntimeCacheReceiptIssues(replay),
      ...strictCuratedSizeTraceIssues(replay)
    ],
    candidatePoolTrace: strictCandidatePoolTraceIssues(replay, targetId),
    runtimeClock: strictReplayRuntimeClockIssues(replay, runtimeClock)
  }
}

/** The raw title control set from the probe, reproduced without a network lookup. */
function rawSearchTitlesFromEvidence (media, mappings) {
  return [...new Set([
    media?.title?.romaji,
    media?.title?.english,
    media?.title?.userPreferred,
    ...(media?.synonyms || []),
    ...Object.entries(mappings?.titles || {})
      .filter(([lang]) => /^(?:x-jat|en|ja-latn)/i.test(lang))
      .map(([, value]) => value)
  ].map((title) => String(title || '').trim()).filter((title) => title.length > 1))]
}

/**
 * The probe's relation snapshot and sequel chain, rebuilt from frozen row evidence only. These are the
 * probe's own builder (`benchmarkRelatedTitleSnapshot`), not a copy: a hand-kept
 * copy here missed the audit-target-v36 `premiered` stamp and failed every row with a dated anime relation.
 * The serial sequels' own serial sequels (the chain) come from the frozen `sequelGraph`, which must account
 * for every direct serial sequel (resolved or unresolved) and nothing else but an extra's serial parents (`snapshotMediaIds`,
 * frozen from audit-target-v54 on for the parent's other extras).
 */
function relatedTitleSnapshotFromEvidence (media, evidence) {
  const graph = evidence?.sequelGraph
  if (!graph || typeof graph.resolverAvailable !== 'boolean' || !Array.isArray(graph.media) || !Array.isArray(graph.unresolvedIds)) {
    return { relatedTitles: null, sequelChain: null, issues: ['sequel_graph_missing_or_malformed'] }
  }
  const byId = new Map(graph.media.map((node) => [Number(node?.id), node]))
  const listed = [...byId.keys(), ...graph.unresolvedIds.map(Number)]
  const want = graph.resolverAvailable ? serialSequelIds(media) : []
  const allowed = graph.resolverAvailable ? snapshotMediaIds(media) : []
  if (byId.size !== graph.media.length || new Set(listed).size !== listed.length || !want.every((id) => listed.includes(id)) ||
      !listed.every((id) => allowed.includes(id))) {
    return { relatedTitles: null, sequelChain: null, issues: ['sequel_graph_edge_unaccounted_for'] }
  }
  return { ...benchmarkRelatedTitleSnapshot(media, graph.resolverAvailable ? (id) => byId.get(Number(id)) || null : null), issues: [] }
}

function mappingEpisode (mappings, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep) || ep < 1) return null
  return mappings?.episodes?.[ep] ?? mappings?.episodes?.[String(ep)] ?? null
}

/**
 * Recreate the source selected by the harness's year gate. `short_title_override` stays
 * explicitly labelled and carries the exact ignored-table record that supplied it; a bare
 * positive number is not evidence that a curated override actually existed.
 */
function replayYearEvidence (evidence, media, { shortTitleYearsSource = null } = {}) {
  const record = evidence?.year
  if (!record || typeof record !== 'object') return { value: null, issues: ['year_evidence_missing'] }
  const source = String(record.source || '')
  const value = nullablePositiveNumber(record.value)
  const seasonYear = nullablePositiveNumber(media?.seasonYear)
  const startYear = nullablePositiveNumber(media?.startDate?.year)
  if (source === 'media_season_year') {
    return {
      value,
      issues: startYear == null && seasonYear != null && value === seasonYear ? [] : ['year_evidence_season_year_mismatch']
    }
  }
  if (source === 'media_start_date_year') {
    return {
      value,
      issues: startYear != null && value === startYear
        ? []
        : ['year_evidence_start_date_mismatch']
    }
  }
  if (source === 'short_title_override') {
    const override = record.shortTitleYearOverride
    const overrideId = nullablePositiveNumber(override?.anilistId)
    const overrideValue = nullablePositiveNumber(override?.value)
    const tablePath = String(override?.tablePath || '').replace(/\\/g, '/')
    const tableSha256 = String(override?.tableSha256 || '')
    const sourceMatchesRun = !shortTitleYearsSource || (
      shortTitleYearsSource.present === true &&
      String(shortTitleYearsSource.path || '').replace(/\\/g, '/') === tablePath &&
      String(shortTitleYearsSource.sha256 || '') === tableSha256
    )
    return {
      value,
      issues: (
        seasonYear == null && startYear == null && value != null &&
        overrideId === nullablePositiveNumber(media?.id) &&
        overrideValue === value &&
        tablePath === SHORT_TITLE_YEARS_RELATIVE_PATH &&
        /^[a-f0-9]{64}$/i.test(tableSha256) &&
        sourceMatchesRun
      )
        ? []
        : ['year_evidence_override_not_bound_to_frozen_short_title_source']
    }
  }
  if (source === 'none') {
    return {
      value: null,
      issues: seasonYear == null && startYear == null && record.value == null
        ? []
        : ['year_evidence_none_mismatch']
    }
  }
  return { value, issues: ['year_evidence_source_unknown'] }
}

/**
 * Reconstruct the exact `resolveMedia` closure that was available to priorPartOffset during
 * the probe. The harness records unresolved IDs too, so an edited row cannot quietly omit a
 * prequel and turn a continuous-number derivation into an apparently clean one.
 */
function prequelResolverFromEvidence (evidence, media) {
  const graph = evidence?.prequelGraph
  if (!graph || typeof graph !== 'object' || typeof graph.resolverAvailable !== 'boolean' || !Array.isArray(graph.media)) {
    return { resolveMedia: null, issues: ['prequel_graph_missing_or_malformed'] }
  }
  if (graph.truncated) return { resolveMedia: null, issues: ['prequel_graph_truncated'] }
  const ids = new Set()
  const mediaById = new Map()
  const rootId = Number(media?.id)
  if (!Number.isFinite(rootId)) return { resolveMedia: null, issues: ['prequel_graph_root_invalid'] }
  ids.add(rootId)
  mediaById.set(rootId, media)
  for (const node of graph.media) {
    const id = Number(node?.id)
    if (!Number.isFinite(id) || ids.has(id)) return { resolveMedia: null, issues: ['prequel_graph_duplicate_or_invalid_id'] }
    ids.add(id)
    mediaById.set(id, node)
  }
  const unresolved = Array.isArray(graph.unresolvedIds) ? graph.unresolvedIds : []
  const unresolvedIds = new Set()
  for (const rawId of unresolved) {
    const id = Number(rawId)
    if (!Number.isFinite(id) || ids.has(id) || unresolvedIds.has(id)) {
      return { resolveMedia: null, issues: ['prequel_graph_unresolved_ids_invalid'] }
    }
    unresolvedIds.add(id)
  }
  if (!graph.resolverAvailable) {
    if (graph.media.length || unresolvedIds.size) return { resolveMedia: null, issues: ['prequel_graph_resolver_shape_invalid'] }
    return { resolveMedia: null, issues: [] }
  }
  // The frozen graph must account for every PREQUEL edge the original resolver could inspect.
  // Otherwise an edited row could simply omit a known prior cour, causing an absolute/continuous
  // number to become null while still looking internally well formed. The probe freezes the
  // edges `sumPrequelEpisodes` walks: the entry's own format, and where a node has none, for a
  // TV or ONA entry, its TV and ONA prequels (`Baki (2018)`, an ONA after the TV series). A probe
  // recorded before that froze its own format's edges only: such a graph accounts for those.
  // Either way the chain is then rebuilt from the frozen nodes alone and compared with the
  // target's own numbers, so a graph missing a node still reads as a mismatch.
  const format = String(media?.format || '')
  const accounting = (crossFormat) => {
    const pending = [media]
    const walked = new Set([rootId])
    const usedUnresolved = new Set()
    while (pending.length) {
      const current = pending.shift()
      const edges = crossFormat ? prequelWalkEdges(current, format) : (current?.relations?.edges || [])
        .filter((edge) => edge?.relationType === 'PREQUEL' && String(edge?.node?.format || '') === String(current?.format || ''))
      for (const edge of edges) {
        const id = Number(edge?.node?.id)
        if (!Number.isFinite(id) || walked.has(id)) continue
        walked.add(id)
        const next = mediaById.get(id)
        if (next) {
          pending.push(next)
          continue
        }
        if (unresolvedIds.has(id)) {
          usedUnresolved.add(id)
          continue
        }
        return 'prequel_graph_edge_unaccounted_for'
      }
    }
    return usedUnresolved.size !== unresolvedIds.size ? 'prequel_graph_unresolved_ids_unreachable' : null
  }
  const issue = accounting(true) && accounting(false)
  if (issue) return { resolveMedia: null, issues: [issue] }
  return {
    resolveMedia: (id) => mediaById.get(Number(id)) || null,
    issues: []
  }
}

function targetEvidenceDigestMatches (target, evidence) {
  return /^[a-f0-9]{64}$/i.test(String(target?.targetEvidenceSha256 || '')) &&
    target.targetEvidenceSha256 === sha256(JSON.stringify(evidence))
}

/** The frozen evidence must describe this corpus entry, not merely any media with its ID. */
function corpusMediaIdentity (media) {
  const value = (key) => media?.[key] === undefined ? null : media[key]
  return {
    id: value('id'),
    title: value('title'),
    synonyms: value('synonyms'),
    format: value('format'),
    episodes: value('episodes'),
    duration: value('duration'),
    isAdult: value('isAdult'),
    genres: value('genres'),
    progress: value('progress'),
    listStatus: value('listStatus'),
    mediaStatus: value('mediaStatus'),
    status: value('status'),
    nextAiringEpisode: value('nextAiringEpisode'),
    airingSchedule: value('airingSchedule'),
    seasonYear: value('seasonYear'),
    startDate: value('startDate'),
    endDate: value('endDate'),
    relations: value('relations')
  }
}

function aniZipTargetMappingFetchIssues (receipt, mappings, expectedAnilistId, { required = true } = {}) {
  if (receipt == null) return required ? ['ani_zip_mapping_fetch_receipt_missing'] : []
  if (!exactObjectKeys(receipt, [
    'version', 'endpoint', 'anilistId', 'outcome', 'httpStatus', 'attempts',
    'responseSha256', 'responseBytes', 'parsedMappingSha256'
  ])) return ['ani_zip_mapping_fetch_receipt_shape_invalid']

  const id = Number(expectedAnilistId)
  const status = receipt.httpStatus
  const attempts = receipt.attempts
  const bytes = receipt.responseBytes
  const commonValid = receipt.version === ANIZIP_TARGET_MAPPING_FETCH_VERSION &&
    Number.isSafeInteger(id) && id > 0 &&
    Number.isSafeInteger(receipt.anilistId) && receipt.anilistId === id &&
    receipt.endpoint === `${ANIZIP_MAPPINGS_ENDPOINT}?anilist_id=${id}` &&
    Number.isSafeInteger(status) &&
    Number.isSafeInteger(attempts) && attempts >= 1 && attempts <= ANIZIP_TARGET_MAPPING_MAX_ATTEMPTS &&
    Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= ANIZIP_TARGET_MAPPING_MAX_BYTES &&
    /^[a-f0-9]{64}$/i.test(String(receipt.responseSha256 || ''))
  if (!commonValid) return ['ani_zip_mapping_fetch_receipt_invalid']

  if (receipt.outcome === 'http_404') {
    return status === 404 && mappings == null && receipt.parsedMappingSha256 === null
      ? []
      : ['ani_zip_mapping_fetch_404_mismatch']
  }
  if (receipt.outcome !== 'response' || status !== 200 || bytes <= 0 ||
      !isRecord(mappings) || !isRecord(mappings.mappings) ||
      Number(mappings.mappings.anilist_id) !== id ||
      receipt.parsedMappingSha256 !== jsonSha256(mappings)) {
    return ['ani_zip_mapping_fetch_response_mismatch']
  }
  return []
}

/**
 * Replay every target fact that the strict verifier can use. This is intentionally separate
 * from verifier replay: the verifier tells us whether a release matches a target; this tells us
 * whether that target was truthfully derived from the frozen AniList/ani.zip inputs.
 */
function replayTargetEvidence (target, libraryEntry = null, {
  shortTitleYearsSource = null,
  aliasOwnership = null
} = {}) {
  const evidence = target?.targetEvidence
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return { kinds: ['missing'], issues: ['target_evidence_missing'] }
  }
  const kinds = []
  const issues = []
  const add = (kind, issue) => {
    if (!kinds.includes(kind)) kinds.push(kind)
    issues.push(issue)
  }
  if (evidence.version !== TARGET_EVIDENCE_VERSION) add('malformed', 'target_evidence_version_invalid')
  if (target?.builderVersion !== TARGET_BUILDER_VERSION) add('malformed', 'target_builder_version_invalid')
  if (!targetEvidenceDigestMatches(target, evidence)) add('digest', 'target_evidence_digest_mismatch')
  const media = evidence.media
  if (!media || typeof media !== 'object' || Array.isArray(media)) {
    add('malformed', 'target_media_evidence_missing')
    return { kinds, issues }
  }
  if (!Number.isFinite(Number(media.id)) || Number(media.id) <= 0) {
    add('malformed', 'target_media_evidence_id_invalid')
    return { kinds, issues }
  }
  for (const issue of typedRelationEvidenceIssues(media)) add('malformed', issue)
  if (issues.length) return { kinds, issues }
  if (libraryEntry && !sameJson(corpusMediaIdentity(media), corpusMediaIdentity(libraryEntry))) {
    add('identity', 'target_media_evidence_not_from_frozen_library_entry')
  }
  const episode = Number(evidence.requestedEpisode)
  if (!Number.isFinite(episode) || episode < 1) {
    add('malformed', 'target_evidence_episode_invalid')
    return { kinds, issues }
  }
  const rawMappings = evidence.aniZipMapping == null ? null : evidence.aniZipMapping
  // Keyed as AniList numbers the entry, as the builders key them (`aniListKeyedMappings`); the receipt and hash read the
  // mapping as fetched.
  const mappings = aniListKeyedMappings(media, rawMappings)
  const expectedAliasOwners = aliasOwnersFor(media.id, rawSearchTitlesFromEvidence(media, mappings), aliasOwnership)
  if (!sameJson(evidence.aliasOwners, expectedAliasOwners)) {
    add('identity', 'target_evidence_alias_owners_mismatch')
  }
  const parentMappings = evidence.parentAniZipMapping == null ? null : evidence.parentAniZipMapping
  if ((rawMappings != null && (typeof rawMappings !== 'object' || Array.isArray(rawMappings))) ||
      (parentMappings != null && (typeof parentMappings !== 'object' || Array.isArray(parentMappings)))) {
    add('malformed', 'ani_zip_evidence_malformed')
    return { kinds, issues }
  }
  for (const issue of aniZipTargetMappingFetchIssues(evidence.aniZipMappingFetch, rawMappings, media.id)) {
    add('malformed', issue)
  }
  if (!Object.prototype.hasOwnProperty.call(evidence, 'parentAniZipMappingFetch')) {
    add('malformed', 'parent_ani_zip_mapping_fetch_receipt_field_missing')
  }
  // An identity mismatch against the frozen library must not hide independent mapping,
  // season, or episode defects. Only malformed mapping evidence makes deeper replay unsafe.
  if (kinds.includes('malformed')) return { kinds, issues }
  const runtimeTarget = evidence.runtimeTarget
  const runtimeDuration = runtimeTarget?.duration
  const runtimeAiringAt = runtimeTarget?.airingEvaluatedAt
  const runtimeTimeZone = resolvedIanaTimeZone(runtimeTarget?.airingTimeZone)
  const runtimeLocalDate = localDateInTimeZone(runtimeAiringAt, runtimeTimeZone)
  // Freshness ranking and the old-remake gate must not read the report host's wall clock.
  // The harness freezes both values at run start; derive the year in that same IANA zone so
  // a corpus generated near New Year cannot replay to a different winner elsewhere.
  const runtimeRankingNow = runtimeTarget?.rankingNow
  const runtimeRankingLocalDate = localDateInTimeZone(runtimeRankingNow, runtimeTimeZone)
  const runtimeEvaluationYear = runtimeRankingLocalDate == null
    ? null
    : Number(runtimeRankingLocalDate.slice(0, 4))
  const runtimeGenres = runtimeTarget?.mediaGenres
  if (
    !isRecord(runtimeTarget) ||
    !(runtimeDuration == null || (typeof runtimeDuration === 'number' && Number.isFinite(runtimeDuration) && runtimeDuration > 0)) ||
    runtimeTarget.groupScope !== 'autograb' ||
    typeof runtimeTarget.airing !== 'boolean' ||
    !(typeof runtimeAiringAt === 'number' && Number.isFinite(runtimeAiringAt) && runtimeAiringAt > 0) ||
    !(typeof runtimeRankingNow === 'number' && Number.isFinite(runtimeRankingNow) && runtimeRankingNow > 0) ||
    !Number.isInteger(runtimeEvaluationYear) || runtimeTarget.evaluationYear !== runtimeEvaluationYear ||
    runtimeTarget.airedAt !== null ||
    !runtimeTimeZone ||
    runtimeTarget.airingLocalDate !== runtimeLocalDate ||
    typeof runtimeTarget.mediaIsAdult !== 'boolean' ||
    !Array.isArray(runtimeGenres) || runtimeGenres.some((genre) => typeof genre !== 'string') ||
    runtimeTarget.enabled !== true || runtimeTarget.behind !== 0 ||
    !(runtimeTarget.listStatus == null || typeof runtimeTarget.listStatus === 'string')
  ) {
    add('malformed', 'target_runtime_inputs_malformed')
    return { kinds, issues }
  }
  // The bulk export deliberately does not include potentially stale schedule nodes. Do not
  // let an injected schedule alter the frozen local-date rule without a versioned source.
  if (media.airingSchedule != null) {
    add('malformed', 'target_airing_schedule_not_pinned')
    return { kinds, issues }
  }
  try {
    const resolver = prequelResolverFromEvidence(evidence, media)
    for (const issue of resolver.issues) add('malformed', issue)
    const related = relatedTitleSnapshotFromEvidence(media, evidence)
    for (const issue of related.issues) add('malformed', issue)
    if (resolver.issues.length || related.issues.length) return { kinds, issues }

    const expectedParent = extrasParentMedia(media) || null
    if (!sameNullableJson(evidence.extrasParentMedia, expectedParent)) {
      add('parent', 'extras_parent_relation_mismatch')
    }

    const parentMappingRequired = !resolveSeasonHint(media, mappings, episode) &&
      Number.isSafeInteger(Number(expectedParent?.id)) && Number(expectedParent.id) > 0
    if (parentMappingRequired) {
      for (const issue of aniZipTargetMappingFetchIssues(
        evidence.parentAniZipMappingFetch,
        parentMappings,
        expectedParent.id
      )) add('parent', `parent_${issue}`)
    } else if (evidence.parentAniZipMappingFetch != null || parentMappings != null) {
      add('parent', 'parent_ani_zip_mapping_fetch_unexpected')
    }

    const mappingTitles = titlesFromAniMappings(mappings)
    const seasonHint = resolveSeasonHint(media, mappings, episode)
    const extrasParentSeasonHint = resolveExtrasParentSeasonHint(media, parentMappings)
    const { searchPriority, matchTitles } = collectTitleSources(media, {}, {
      mappingTitles,
      localeTitleKeys: localeTitleKeys(mappings)
    })
    const expanded = expandTitleVariants(matchTitles, {
      forSearch: searchPriority,
      seasonHint: seasonHint || undefined
    })
    const mediaTitles = [
      media.title?.romaji,
      media.title?.english,
      media.title?.userPreferred,
      ...(media.synonyms || [])
    ].filter(Boolean)
    const { priorPartEpisodes, priorChainComplete } = priorPartOffset(media, {
      resolveMedia: resolver.resolveMedia,
      titles: mediaTitles
    })
    const absoluteEpisode = ownEpisodeRenumbering(resolveAbsoluteEpisodeForTarget({
      mappings,
      episode,
      titles: mediaTitles,
      format: media.format,
      episodes: media.episodes,
      priorPartEpisodes,
      priorChainComplete,
      seasonHint
    }), episode, media)
    const mediaStatus = String(media.mediaStatus || media.status || '').toUpperCase()
    const endDate = media.endDate
    const endLocalDate = endDate?.year && endDate?.month && endDate?.day
      ? `${String(endDate.year).padStart(4, '0')}-${String(endDate.month).padStart(2, '0')}-${String(endDate.day).padStart(2, '0')}`
      : null
    const expectedAiring = mediaStatus === 'RELEASING' ||
      media.nextAiringEpisode?.episode != null ||
      (mediaStatus === 'FINISHED' && endLocalDate === runtimeLocalDate)
    const expected = {
      anilistId: Number(media.id),
      idMal: Number.isSafeInteger(media.idMal) && media.idMal > 0 ? media.idMal : null,
      aliasOwners: expectedAliasOwners,
      displayTitle: String(media.title?.romaji || media.title?.english || media.id),
      title: String(media.title?.romaji || '') || null,
      english: String(media.title?.english || '') || null,
      enabled: true,
      behind: 0,
      listStatus: media.listStatus ?? null,
      rawSearchTitles: rawSearchTitlesFromEvidence(media, mappings),
      titles: expanded.titles,
      mappingTitles,
      searchPriority,
      searchQueries: expanded.searchQueries,
      format: media.format || null,
      episodes: nullablePositiveNumber(media.episodes),
      nextEpisode: episode,
      latestAired: media.episodes || episode,
      progress: media.progress || 0,
      mappedEpisode: ownMappedEpisode(mappings, episode, media),
      absoluteEpisode,
      absoluteEpisodePrior: episode > 1 ? ownEpisodeRenumbering(absoluteFromMappings(mappings, episode - 1), episode - 1, media) : null,
      tvSlotEpisode: resolveTvSlotEpisodeForTarget({
        titles: mediaTitles,
        format: media.format,
        episodes: media.episodes
      }),
      seasonHint,
      extrasParentSeasonHint,
      anidbAid: nullableFiniteNumber(mappings?.mappings?.anidb_id),
      anidbEid: nullableFiniteNumber(mappingEpisode(mappings, episode)?.anidbEid ?? mappingEpisode(mappings, episode)?.anidb_eid),
      // An extra ani.zip files under no AniDB work of its own reads its episode titles off its parent's AniDB special (as the builders do).
      ...(({ episodeAirDate, followingAirDate, startAirDate, mappedSeason, sceneNumbering, episodeTitles, weeklyRelease }) => ({ episodeAirDate, followingAirDate, startAirDate, mappedSeason, sceneNumbering,
        episodeTitles: episodeTitles ?? parentSpecialEpisodeTitles(media, mappings, parentMappings, episode), weeklyRelease }))(targetCalendarFacts(media, mappings, episode, chainEpisodesOf({ priorPartEpisodes, priorChainComplete }))),
      // The extra's place among the parent's TVDB specials (as the builders read it).
      parentSpecialSlot: parentSpecialSlot(media, mappings, parentMappings, episode),
      duration: nullablePositiveNumber(media.duration),
      airing: expectedAiring,
      airingEvaluatedAt: runtimeAiringAt,
      airingTimeZone: runtimeTimeZone,
      airingLocalDate: runtimeLocalDate,
      rankingNow: runtimeRankingNow,
      evaluationYear: runtimeEvaluationYear,
      mediaIsAdult: !!media.isAdult,
      mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : [],
      airedAt: null,
      groupScope: 'autograb',
      preferredGroup: null,
      resolution: '1080',
      nativeTitles: nativeTitlesFor(media, mappings),
      relatedTitles: related.relatedTitles,
      sequelChain: related.sequelChain,
      mappingSha256: rawMappings ? sha256(JSON.stringify(rawMappings)) : null,
      parentMappingSha256: parentMappings ? sha256(JSON.stringify(parentMappings)) : null
    }
    expected.allowedEpisodes = allowedSearchEpisodes(expected)
    const year = replayYearEvidence(evidence, media, { shortTitleYearsSource })
    for (const issue of year.issues) add('identity', issue)
    expected.year = year.value
    expected.relationSnapshotSha256 = sha256(JSON.stringify(expected.relatedTitles))
    // The search adds the catalog's proof-only aliases to every built target (torrentSearch / workQueue `addCatalogAliases`).
    addCatalogAliases(expected)

    if (!sameNullableNumber(runtimeTarget.duration, expected.duration)) add('identity', 'runtime_target_duration_mismatch')
    if ((runtimeTarget.idMal ?? null) !== expected.idMal) add('identity', 'runtime_target_mal_id_mismatch')
    if ((target.idMal ?? null) !== expected.idMal) add('identity', 'target_mal_id_mismatch')
    for (const field of ['displayTitle', 'title', 'english', 'enabled', 'behind', 'listStatus']) {
      if (!sameJson(runtimeTarget[field] ?? null, expected[field])) add('identity', `runtime_target_${field}_mismatch`)
    }
    if (runtimeTarget.groupScope !== expected.groupScope) add('identity', 'runtime_target_group_scope_mismatch')
    if (runtimeTarget.airing !== expected.airing) add('identity', 'runtime_target_airing_mismatch')
    if (runtimeTarget.airingEvaluatedAt !== expected.airingEvaluatedAt) add('identity', 'runtime_target_airing_time_mismatch')
    if (runtimeTarget.airingTimeZone !== expected.airingTimeZone) add('identity', 'runtime_target_airing_timezone_mismatch')
    if (runtimeTarget.airingLocalDate !== expected.airingLocalDate) add('identity', 'runtime_target_airing_local_date_mismatch')
    if (!sameNullableNumber(runtimeTarget.rankingNow, expected.rankingNow)) add('identity', 'runtime_target_ranking_now_mismatch')
    if (!sameNullableNumber(runtimeTarget.evaluationYear, expected.evaluationYear)) add('identity', 'runtime_target_evaluation_year_mismatch')
    if (runtimeTarget.mediaIsAdult !== expected.mediaIsAdult) add('identity', 'runtime_target_adult_routing_mismatch')
    if (!sameJson(runtimeTarget.mediaGenres, expected.mediaGenres)) add('identity', 'runtime_target_genre_routing_mismatch')
    if (runtimeTarget.airedAt !== expected.airedAt) add('identity', 'runtime_target_aired_at_mismatch')

    const sameNumber = (field) => sameNullableNumber(target?.[field], expected[field])
    const sameArray = (field) => Array.isArray(target?.[field]) && sameJson(target[field], expected[field])
    const sameString = (field) => String(target?.[field] || '') === String(expected[field] || '')
    const sameBoolean = (field) => Boolean(target?.[field]) === Boolean(expected[field])
    const identityFields = ['aliasOwners', 'rawSearchTitles', 'titles', 'mappingTitles', 'searchPriority', 'searchQueries', 'nativeTitles', 'relatedTitles', 'sequelChain']
    for (const field of identityFields) if (!sameArray(field)) add('identity', `target_${field}_mismatch`)
    for (const field of ['anilistId', 'episodes', 'nextEpisode', 'latestAired', 'progress', 'year', 'duration', 'behind', 'airingEvaluatedAt', 'rankingNow', 'evaluationYear', 'airedAt']) {
      if (!sameNumber(field)) add('identity', `target_${field}_mismatch`)
    }
    // These are new strict-replay clock inputs, so do not permit numeric-string coercion in
    // their first schema version. The picker receives numbers and a coercion here could hide
    // a malformed frozen clock from the output report.
    if (target?.rankingNow !== expected.rankingNow) add('identity', 'target_rankingNow_type_or_value_mismatch')
    if (target?.evaluationYear !== expected.evaluationYear) add('identity', 'target_evaluationYear_type_or_value_mismatch')
    for (const field of ['displayTitle', 'title', 'english', 'listStatus', 'format', 'groupScope', 'preferredGroup', 'resolution', 'airingTimeZone', 'airingLocalDate', 'mappingSha256', 'parentMappingSha256', 'relationSnapshotSha256']) {
      if (!sameString(field)) add('identity', `target_${field}_mismatch`)
    }
    if (!sameBoolean('airing')) add('identity', 'target_airing_mismatch')
    if (target?.enabled !== expected.enabled) add('identity', 'target_enabled_mismatch')
    if (!sameBoolean('mediaIsAdult')) add('identity', 'target_media_is_adult_mismatch')
    if (!sameArray('mediaGenres')) add('identity', 'target_media_genres_mismatch')

    for (const field of ['mappedEpisode', 'absoluteEpisode', 'absoluteEpisodePrior', 'tvSlotEpisode', 'seasonHint', 'anidbAid', 'anidbEid']) {
      if (!sameNumber(field)) add('episode', `target_${field}_mismatch`)
    }
    if (!sameArray('allowedEpisodes')) add('episode', 'target_allowedEpisodes_mismatch')
    // The calendar facts the verifier checks a publication date against (audit-target-v21;
    // v22: `followingAirDate`, and the scene numbering of a key TVDB files as a special or as the
    // second half of a merged episode; v23: `episodeAirDate` moved by a stream's lead; v25: the
    // episode titles around the key; v28: the TVDB season of the mapped key; v35: the weekly release's numbers and window).
    for (const field of ['episodeAirDate', 'followingAirDate', 'startAirDate', 'mappedSeason', 'sceneNumbering', 'episodeTitles', 'weeklyRelease']) {
      if (!sameJson(target?.[field] ?? null, expected[field] ?? null)) add('episode', `target_${field}_mismatch`)
    }
    // A snapshot from before the slot was carried (no key) was decided without it.
    if (target && 'parentSpecialSlot' in target && !sameJson(target.parentSpecialSlot ?? null, expected.parentSpecialSlot ?? null)) {
      add('episode', 'target_parentSpecialSlot_mismatch')
    }
    for (const field of ['episodeNumbering', 'episodeOffset', 'partHint']) {
      if (target?.[field] != null) add('episode', `target_${field}_unexpected`)
    }
    if (!sameNumber('extrasParentSeasonHint')) add('parent', 'target_extrasParentSeasonHint_mismatch')

    return { kinds, issues, expected }
  } catch (_) {
    add('malformed', 'target_evidence_replay_error')
    return { kinds, issues }
  }
}

function recordTargetEvidenceIssues (summary, id, replay) {
  if (!replay?.kinds?.length) return
  summary.integrity.targetEvidenceIssues[String(id)] = replay.issues || []
  if (replay.kinds.includes('missing')) summary.integrity.missingTargetEvidenceIds.push(id)
  if (replay.kinds.includes('malformed')) summary.integrity.malformedTargetEvidenceIds.push(id)
  if (replay.kinds.includes('digest')) summary.integrity.targetEvidenceDigestMismatchIds.push(id)
  if (replay.kinds.includes('identity')) summary.integrity.targetIdentityEvidenceMismatchIds.push(id)
  if (replay.kinds.includes('episode')) summary.integrity.targetEpisodeEvidenceMismatchIds.push(id)
  if (replay.kinds.includes('parent')) summary.integrity.targetParentEvidenceMismatchIds.push(id)
}

function normalizedPickerKind (value) {
  return String(value || 'torrent').trim().toLowerCase() || 'torrent'
}

function normalizedPickerHash (value) {
  return String(value || '').trim().toLowerCase()
}

/**
 * A valid v1 hash may differ only in case/outer whitespace after a provider round-trip.
 * For every other hash form (base32, multihash, malformed text), preserve the raw identity
 * exactly; falling back to title/guid while a hash exists would let a different torrent bind.
 */
function pickerPoolHashMatches (candidate, poolRow) {
  const candidateRaw = candidate?.infoHash
  const poolRaw = poolRow?.infoHash
  const candidateV1 = normalizedV1InfoHash(candidateRaw)
  const poolV1 = normalizedV1InfoHash(poolRaw)
  if (candidateV1 || poolV1) return candidateV1 != null && candidateV1 === poolV1
  const candidateHasHash = typeof candidateRaw === 'string' && candidateRaw.trim() !== ''
  if (candidateHasHash) return candidateRaw === poolRaw
  return String(candidate?.guid || '') === String(poolRow?.guid || '') &&
    String(candidate?.title || '') === String(poolRow?.title || '')
}

function sameNullableNumber (left, right) {
  const a = Number(left)
  const b = Number(right)
  return Number.isFinite(a) && Number.isFinite(b) ? a === b : left == null && right == null
}

/**
 * `selected` is the file-proven delivery claim, while `pick.winner` / `pick.ranked[0]` are
 * generated by the real picker at probe time. Keep that small provenance chain intact: a
 * report must not accept a hand-substituted safe-looking torrent as though the app chose it.
 */
async function pickerSelectionTraceMatches (selection) {
  if (!selection?.ok || !selection?.selected) return true
  const selected = selection.selected
  const winner = selection?.pick?.winner
  const head = Array.isArray(selection?.pick?.ranked) ? selection.pick.ranked[0] : null
  if (!winner || !head) return false
  if (String(winner.title || '') !== String(selected.title || '')) return false
  if (normalizedPickerKind(winner.kind) !== normalizedPickerKind(selected.kind)) return false
  const selectedHash = normalizedPickerHash(selected.infoHash)
  const winnerHash = normalizedPickerHash(winner.hash)
  if (selectedHash || winnerHash) {
    if (!selectedHash || selectedHash !== winnerHash) return false
  }
  if (!sameNullableNumber(winner.matchedEpisode, selected.matchedEpisode)) return false
  if (String(head.title || '') !== String(selected.title || '')) return false
  if (normalizedPickerKind(head.kind) !== normalizedPickerKind(selected.kind)) return false
  if (String(head.group || '').trim() !== String(selected.group || '').trim()) return false
  if (!sameNullableNumber(head.seeders, selected.seeders)) {
    // The ranked candidate uses a tracker measurement while the selected input retains
    // the provider's original unknown count. Require the raw picker receipt to bind it.
    // From v12 the same holds for a listing zero the picker re-measured (`confirmListingZeros`).
    const remeasuredZero = Number(selected.seeders) === 0 && selected.seeders != null && profileConfirmsListingZeros(selection.policy)
    if ((selected.seeders != null && !remeasuredZero) || !Number.isFinite(head.seeders) || !Array.isArray(selection.pick.seederScrapes)) return false
    let measured = null
    for (const receipt of selection.pick.seederScrapes) {
      const replay = await validateSeederScrapeReceipt(receipt, receipt?.hashes)
      if (!replay.ok) return false
      if (replay.counts.has(selectedHash)) measured = replay.counts.get(selectedHash)
    }
    if (measured !== head.seeders) return false
  }
  return true
}

/**
 * The selected record contains parser-derived fields as well as the original cascade item.
 * Bind every original field it shares with the frozen candidate-pool slot; title/hash alone
 * would still allow a hostile row to change the magnet/link, host, trust status, or file hint.
 */
function selectedPoolCandidateMatches (selected, poolRow) {
  if (!isRecord(selected) || !isRecord(poolRow)) return false
  const sameText = (left, right) => String(left || '') === String(right || '')
  const selectedSeadex = !!selected.seadex
  const poolSeadex = !!poolRow.seadex || !!poolRow.seadexBest || String(poolRow.host || '') === 'seadex'
  const normalizedFileIdx = (value) => value != null && Number.isInteger(Number(value)) ? Number(value) : null
  const selectedFileIdx = normalizedFileIdx(selected.fileIdx)
  const poolFileIdx = normalizedFileIdx(poolRow.fileIdx)
  return sameText(selected.title, poolRow.title) &&
    sameText(selected.link, poolRow.link) &&
    sameText(selected.guid, poolRow.guid) &&
    pickerPoolHashMatches(selected, poolRow) &&
    sameText(selected.host, poolRow.host) &&
    normalizedPickerKind(selected.kind) === normalizedPickerKind(poolRow.kind) &&
    !!selected.trusted === !!poolRow.trusted &&
    selectedSeadex === poolSeadex &&
    sameNullableNumber(selected.seeders, poolRow.seeders) &&
    sameJson(selected.date ?? null, poolRow.pubDate ?? poolRow.date ?? null) &&
    !!selected.sizeIsPerFile === !!poolRow.sizeIsPerFile &&
    !!selected.episodeAddressed === !!poolRow.episodeAddressed &&
    sameJson(selected.queryRoles || [], poolRow.queryRoles || []) &&
    sameJson(selected.sourceFiles || [], poolRow.sourceFiles || []) &&
    selectedFileIdx === poolFileIdx &&
    sameText(selected.fileIdxPath, poolRow.fileIdxPath) &&
    sameText(selected.fileIdxSource, poolRow.fileIdxSource) &&
    sameJson(selected.fileIdxConflict ?? [], poolRow.fileIdxConflict ?? [])
}

/**
 * `productionSelection.selected` is intentionally a compact, human-facing outcome, while
 * `strictCandidateInput` is the complete picker input. Bind the compact fields it actually
 * records without falsely requiring legacy-only projections such as `_queryRoles`; the exact
 * deep v2 input is checked separately against the pool slot.
 */
function selectedOutputMatchesStrictInput (selected, input) {
  if (!isRecord(selected) || !isRecord(input)) return false
  const sameText = (left, right) => String(left || '') === String(right || '')
  const projectedSelectedHash = input.infoHash || null
  const expectedDate = input.pubDate ?? input.date ?? null
  const expectedFileIdx = input.fileIdx != null && Number.isInteger(Number(input.fileIdx)) && Number(input.fileIdx) >= 0
    ? Number(input.fileIdx)
    : null
  const selectedFileIdx = selected.fileIdx != null && Number.isInteger(Number(selected.fileIdx)) && Number(selected.fileIdx) >= 0
    ? Number(selected.fileIdx)
    : null
  return sameText(selected.title, input.title) &&
    sameText(selected.link, input.link) &&
    sameText(selected.guid, input.guid) &&
    pickerPoolHashMatches({ infoHash: selected.infoHash, guid: selected.guid, title: selected.title }, input) &&
    sameText(selected.host, input.host) &&
    normalizedPickerKind(selected.kind) === normalizedPickerKind(input.kind) &&
    !!selected.trusted === !!input.trusted &&
    sameJson(selected.seeders ?? null, input.seeders ?? null) &&
    !!selected.seadex === (!!input.seadex || !!input.seadexBest || String(input.host || '') === 'seadex') &&
    !!selected.sizeIsPerFile === !!input.sizeIsPerFile &&
    sameJson(selected.date ?? null, expectedDate) &&
    !!selected.episodeAddressed === !!input.episodeAddressed &&
    selectedFileIdx === expectedFileIdx &&
    sameText(selected.fileIdxPath, input.fileIdxPath) &&
    sameText(selected.fileIdxSource, input.fileIdxSource) &&
    sameJson(selected.fileIdxConflict ?? [], input.fileIdxConflict ?? []) &&
    sameJson(selected.sourceFiles || [], input.sourceFiles || []) &&
    // Avoid a null/empty coercion hiding a forged selected hash.
    (selected.infoHash ?? null) === projectedSelectedHash
}

function normalizeTorrentManifest (parsed) {
  const files = Array.isArray(parsed?.files)
    ? parsed.files.map((file) => ({
      path: String(file?.path || file?.name || '').replace(/\\/g, '/'),
      length: Number(file?.length)
    })).filter((file) => file.path)
    : []
  return {
    infoHash: String(parsed?.infoHash || '').trim().toLowerCase() || null,
    name: String(parsed?.name || '').trim() || null,
    files
  }
}

/** Read an exact saved torrent only for the alternate UDP receipt's announce binding. */
function udpTorrentPayload (progressDir, record, { peerSeed = false, any = false } = {}) {
  // `any`: the saved torrent of any inspection that kept one (v18 reads its own trackers off it).
  if (!any && !(peerSeed ? record?.peerSeed : torrentBoundReceipt(record?.seederScrape))) return null
  const stored = String(record.torrentEvidencePath || '').replace(/\\/g, '/')
  if (!stored || path.isAbsolute(stored) || stored.split('/').some(part => !part || part === '.' || part === '..')) return null
  const base = path.resolve(progressDir)
  const file = path.resolve(base, ...stored.split('/'))
  const relative = path.relative(base, file)
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !fs.existsSync(file)) return null
  const bytes = sealedReadFile(file)
  return bytes.length === Number(record.torrentBytes) && sha256(bytes) === record.torrentSha256 ? bytes : null
}

/** Re-derive the persisted manifest from raw metadata instead of trusting a JSON projection. */
async function replayTorrentEvidence (progressDir, fileRecord) {
  const stored = String(fileRecord?.torrentEvidencePath || '').replace(/\\/g, '/')
  if (!stored) return { ok: false, issue: 'missing' }
  if (path.isAbsolute(stored) || stored.split('/').some((part) => !part || part === '.' || part === '..')) {
    return { ok: false, issue: 'path_invalid' }
  }
  const base = path.resolve(progressDir)
  const evidencePath = path.resolve(base, ...stored.split('/'))
  const relative = path.relative(base, evidencePath)
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return { ok: false, issue: 'path_invalid' }
  }
  if (!fs.existsSync(evidencePath)) return { ok: false, issue: 'missing_file' }
  const bytes = sealedReadFile(evidencePath)
  if (!/^[a-f0-9]{64}$/i.test(String(fileRecord?.torrentSha256 || '')) || sha256(bytes) !== fileRecord.torrentSha256) {
    return { ok: false, issue: 'hash_mismatch' }
  }
  if (Number(fileRecord?.torrentBytes) !== bytes.byteLength) return { ok: false, issue: 'size_mismatch' }
  try {
    const manifest = normalizeTorrentManifest(await parseTorrent(bytes))
    if (!sameJson(manifest, fileRecord.manifest)) return { ok: false, issue: 'manifest_mismatch' }
  } catch (_) {
    return { ok: false, issue: 'parse_failure' }
  }
  // Re-read from the exact saved bytes: a private torrent announcing no public tracker (v12 walks refuse it).
  // A private-only torrent's bytes ride along (in memory only, never written to the report) so the
  // replay can rebuild the walk's privatelyAvailable record with the production function.
  // Read once per tracker retirement (`privateTrackerOnlyAt[k]`: under the allowlist after k of them): a torrent whose only
  // public tracker retired later was not private-only to the walk that recorded it (the profile's `scrapeTrackerRetirements`).
  const privateTrackerOnlyAt = Array.from({ length: SCRAPE_TRACKER_RETIREMENTS + 1 },
    (_, retirements) => privateTrackerOnly(bytes, { allowlist: scrapeTrackerAllowlistAt(retirements) }))
  const evidence = { ok: true, privateTrackerOnly: privateTrackerOnlyAt.at(-1), privateTrackerOnlyAt }
  return privateTrackerOnlyAt.some(Boolean) ? { ...evidence, privatePayload: new Uint8Array(bytes) } : evidence
}

function metadataUrlKey (value) {
  return String(value || '').trim().toLowerCase()
}

function normalizeV1InfoHash (value) {
  const hash = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

function animetoshoHashRows (payload) {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === 'object' && (payload.id || payload.info_hash || payload.torrent_hash)) return [payload]
  if (payload?.torrent && typeof payload.torrent === 'object') return [payload.torrent]
  return animetoshoRows(payload)
}

function exactHashMappedRows (payload, expectedInfoHash, metadataVersion = SELECTED_TORRENT_METADATA_VERSION) {
  const rows = []
  for (const raw of animetoshoHashRows(payload)) {
    const mapped = mapAnimetoshoRow(raw)
    // A v7 inventory was derived before rows carried their nyaa listing.
    if (mapped && metadataVersion === LEGACY_SELECTED_TORRENT_METADATA_VERSION) delete mapped.nyaaUrl
    if (mapped && normalizeV1InfoHash(mapped.infoHash) === expectedInfoHash) rows.push(mapped)
  }
  return rows
}

function uniqueDirectMetadataUrls (rows) {
  const urls = []
  const seen = new Set()
  for (const row of rows) {
    for (const rawUrl of directTorrentMetadataUrls(row)) {
      const url = String(rawUrl || '').trim()
      const key = metadataUrlKey(url)
      if (!url || seen.has(key)) continue
      seen.add(key)
      urls.push(url)
    }
  }
  return urls
}

function boundedMetadataUrlPlan (urls) {
  const all = []
  const seen = new Set()
  for (const rawUrl of Array.isArray(urls) ? urls : []) {
    const url = String(rawUrl || '').trim()
    const key = metadataUrlKey(url)
    if (!url || seen.has(key)) continue
    seen.add(key)
    all.push(url)
  }
  return {
    urls: all.slice(0, TORRENT_METADATA_MAX_DIRECT_URLS),
    total: all.length,
    overflow: all.length > TORRENT_METADATA_MAX_DIRECT_URLS
  }
}

function exactHashEnrichmentPlan (rows) {
  const all = []
  const seen = new Set()
  for (const row of rows) {
    const eid = Number(row?.anidbEid)
    if (!Number.isSafeInteger(eid) || eid <= 0 || seen.has(eid)) continue
    seen.add(eid)
    all.push(eid)
  }
  return {
    eids: all.slice(0, ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS),
    total: all.length,
    overflow: all.length > ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS
  }
}

function sameStringArray (left, right) {
  return Array.isArray(left) && Array.isArray(right) &&
    left.length === right.length && left.every((value, index) => value === right[index])
}

function retryableMetadataOutcome (status, reason) {
  if (status === 'http_error') return /^http_(?:429|5\d\d)$/i.test(String(reason || ''))
  if (status !== 'unavailable') return false
  return /abort|timeout|network|fetch|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|TypeError/i.test(String(reason || ''))
}

function metadataHttpAttemptsIssues (attempts, status, reason, prefix = 'selected_metadata_http_attempts') {
  const maxAttempts = TORRENT_METADATA_HTTP_RETRIES + 1
  if (!Array.isArray(attempts) || attempts.length < 2 || attempts.length > maxAttempts) return [`${prefix}_invalid`]
  for (let index = 0; index < attempts.length; index++) {
    const http = attempts[index]
    if (!exactObjectKeys(http, ['attempt', 'maxAttempts', 'status', 'reason', 'retryDelayMs']) ||
        http.attempt !== index + 1 || http.maxAttempts !== maxAttempts ||
        typeof http.status !== 'string' || !http.status ||
        !(http.reason == null || typeof http.reason === 'string') ||
        (index === attempts.length - 1
          ? http.retryDelayMs !== null
          : http.retryDelayMs !== TORRENT_METADATA_RETRY_DELAY_MS * (index + 1))) {
      return [`${prefix}_invalid`]
    }
    if (index < attempts.length - 1 &&
        (http.status === 'fetched' || !retryableMetadataOutcome(http.status, http.reason))) {
      return [`${prefix}_intermediate_not_retryable`]
    }
  }
  const finalHttp = attempts.at(-1)
  return finalHttp.status === status && finalHttp.reason === reason
    ? []
    : [`${prefix}_final_mismatch`]
}

function metadataLookupEvidenceShapeIssues (evidence) {
  const keys = ['version', 'kind', 'url', 'path', 'sha256', 'bytes']
  if (!exactObjectKeys(evidence, keys) ||
      evidence.version !== SELECTED_TORRENT_LOOKUP_EVIDENCE_VERSION ||
      !['animetosho_exact_hash', 'animetosho_exact_hash_eid'].includes(evidence.kind) ||
      typeof evidence.url !== 'string' || !evidence.url ||
      typeof evidence.path !== 'string' || !evidence.path ||
      !/^[a-f0-9]{64}$/.test(String(evidence.sha256 || '')) ||
      !Number.isSafeInteger(evidence.bytes) || evidence.bytes < 1 ||
      evidence.path !== path.posix.join('selected-torrent-metadata-index', `${evidence.kind}-${evidence.sha256}.json`)) {
    return ['selected_metadata_lookup_evidence_shape_invalid']
  }
  return []
}

function metadataAttemptShapeIssues (attempt) {
  const allowed = [
    'method', 'source', 'url', 'status', 'reason', 'cacheHit', 'observedInfoHash',
    'peers', 'httpAttempts', 'metadataUrls', 'sourceEvidence', 'enrichments',
    'enrichmentOverflow', 'metadataUrlOverflow', 'inventoryIncomplete', 'routingOverflow'
  ]
  if (!isRecord(attempt) || Object.keys(attempt).some((key) => !allowed.includes(key))) {
    return ['selected_metadata_attempt_shape_invalid']
  }
  if (!['candidate_direct_http', 'animetosho_exact_infohash_lookup', 'animetosho_exact_infohash_metadata', 'magnet_metadata_only', 'metadata_verification_incomplete'].includes(attempt.method) ||
      !(attempt.source == null || typeof attempt.source === 'string') ||
      !(attempt.url == null || typeof attempt.url === 'string') ||
      typeof attempt.status !== 'string' || !attempt.status ||
      !(attempt.reason == null || typeof attempt.reason === 'string') ||
      (Object.hasOwn(attempt, 'cacheHit') && attempt.cacheHit !== true) ||
      (Object.hasOwn(attempt, 'observedInfoHash') && typeof attempt.observedInfoHash !== 'string') ||
      (Object.hasOwn(attempt, 'peers') && (!Number.isFinite(attempt.peers) || attempt.peers < 0))) {
    return ['selected_metadata_attempt_value_invalid']
  }
  const deadlineAttempt = attempt.reason === METADATA_RESOLVER_DEADLINE_REASON
  if ((attempt.status === 'aborted' || attempt.status === 'skipped') !== deadlineAttempt &&
      !(attempt.method === 'metadata_verification_incomplete' && attempt.status === 'unavailable' && deadlineAttempt)) {
    return ['selected_metadata_deadline_attempt_invalid']
  }
  const httpMethod = ['candidate_direct_http', 'animetosho_exact_infohash_lookup', 'animetosho_exact_infohash_metadata'].includes(attempt.method)
  if (Object.hasOwn(attempt, 'httpAttempts')) {
    if (!httpMethod) return ['selected_metadata_http_attempts_on_non_http_method']
    const issues = metadataHttpAttemptsIssues(attempt.httpAttempts, attempt.status, attempt.reason)
    if (issues.length) return issues
  } else if (httpMethod && retryableMetadataOutcome(attempt.status, attempt.reason)) {
    // The runner always exhausts its bounded retry budget before advancing to a different
    // route. A bare 503/timeout is therefore not a terminal receipt a report may trust.
    return ['selected_metadata_http_attempts_missing_for_retryable_outcome']
  }
  const lookup = attempt.method === 'animetosho_exact_infohash_lookup'
  const hasLookupFields = Object.hasOwn(attempt, 'metadataUrls') ||
    Object.hasOwn(attempt, 'sourceEvidence') || Object.hasOwn(attempt, 'enrichments') ||
    Object.hasOwn(attempt, 'enrichmentOverflow') || Object.hasOwn(attempt, 'metadataUrlOverflow') ||
    Object.hasOwn(attempt, 'inventoryIncomplete')
  if (!lookup && hasLookupFields) return ['selected_metadata_lookup_inventory_invalid']
  if (attempt.method !== 'metadata_verification_incomplete' && Object.hasOwn(attempt, 'routingOverflow')) {
    return ['selected_metadata_routing_overflow_invalid']
  }
  if (attempt.method === 'metadata_verification_incomplete') {
    const overflowClosure = attempt.reason === 'metadata_routes_not_exhausted' &&
      Array.isArray(attempt.routingOverflow) && attempt.routingOverflow.length &&
      attempt.routingOverflow.every((kind) => ['candidate_direct_urls', 'animetosho_hash_eids', 'animetosho_hash_metadata_urls'].includes(kind)) &&
      new Set(attempt.routingOverflow).size === attempt.routingOverflow.length
    const deadlineClosure = deadlineAttempt &&
      (!Object.hasOwn(attempt, 'routingOverflow') || (
        Array.isArray(attempt.routingOverflow) && attempt.routingOverflow.length &&
        attempt.routingOverflow.every((kind) => ['candidate_direct_urls', 'animetosho_hash_eids', 'animetosho_hash_metadata_urls'].includes(kind)) &&
        new Set(attempt.routingOverflow).size === attempt.routingOverflow.length
      ))
    if (attempt.source !== 'metadata_resolver' || attempt.url !== null || attempt.status !== 'unavailable' ||
        (!overflowClosure && !deadlineClosure)) {
      return ['selected_metadata_routing_overflow_invalid']
    }
  }
  if (lookup) {
    if (attempt.status === 'skipped' && deadlineAttempt) {
      const allowedEmptyInventory = Array.isArray(attempt.metadataUrls) && !attempt.metadataUrls.length &&
        Array.isArray(attempt.enrichments) && !attempt.enrichments.length &&
        !Object.hasOwn(attempt, 'sourceEvidence') && !Object.hasOwn(attempt, 'enrichmentOverflow') &&
        !Object.hasOwn(attempt, 'metadataUrlOverflow') && !Object.hasOwn(attempt, 'inventoryIncomplete')
      return !hasLookupFields || allowedEmptyInventory
        ? []
        : ['selected_metadata_skipped_lookup_inventory_present']
    }
    if (!Object.hasOwn(attempt, 'metadataUrls') || !Object.hasOwn(attempt, 'enrichments') ||
        !Array.isArray(attempt.metadataUrls) ||
        attempt.metadataUrls.some((url) => typeof url !== 'string' || !url.trim() || !isHttpTorrentMetadataUrl(url)) ||
        new Set(attempt.metadataUrls.map(metadataUrlKey)).size !== attempt.metadataUrls.length ||
        !Array.isArray(attempt.enrichments) || attempt.enrichments.length > ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS ||
        (Object.hasOwn(attempt, 'inventoryIncomplete') && (attempt.status !== 'aborted' || typeof attempt.inventoryIncomplete !== 'boolean')) ||
        (Object.hasOwn(attempt, 'enrichmentOverflow') && (!Number.isSafeInteger(attempt.enrichmentOverflow) || attempt.enrichmentOverflow <= ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS)) ||
        (Object.hasOwn(attempt, 'metadataUrlOverflow') && (!Number.isSafeInteger(attempt.metadataUrlOverflow) || attempt.metadataUrlOverflow <= TORRENT_METADATA_MAX_DIRECT_URLS))) {
      return ['selected_metadata_lookup_inventory_invalid']
    }
    if (Object.hasOwn(attempt, 'sourceEvidence')) {
      const issues = metadataLookupEvidenceShapeIssues(attempt.sourceEvidence)
      if (issues.length) return issues
    }
    const seenEids = new Set()
    for (const enrichment of attempt.enrichments) {
      const enrichmentAllowed = ['eid', 'url', 'status', 'reason', 'metadataUrls', 'sourceEvidence', 'httpAttempts']
      if (!isRecord(enrichment) || Object.keys(enrichment).some((key) => !enrichmentAllowed.includes(key)) ||
          !Number.isSafeInteger(enrichment.eid) || enrichment.eid <= 0 || seenEids.has(enrichment.eid) ||
          typeof enrichment.url !== 'string' || !enrichment.url ||
          typeof enrichment.status !== 'string' || !enrichment.status ||
          !(enrichment.reason == null || typeof enrichment.reason === 'string') ||
          !Array.isArray(enrichment.metadataUrls) ||
          enrichment.metadataUrls.some((url) => typeof url !== 'string' || !url.trim() || !isHttpTorrentMetadataUrl(url)) ||
          new Set(enrichment.metadataUrls.map(metadataUrlKey)).size !== enrichment.metadataUrls.length) {
        return ['selected_metadata_enrichment_shape_invalid']
      }
      const deadlineEnrichment = enrichment.reason === METADATA_RESOLVER_DEADLINE_REASON
      if ((enrichment.status === 'aborted' || enrichment.status === 'skipped') !== deadlineEnrichment ||
          (deadlineEnrichment && (enrichment.metadataUrls.length || Object.hasOwn(enrichment, 'sourceEvidence')))) {
        return ['selected_metadata_enrichment_deadline_invalid']
      }
      seenEids.add(enrichment.eid)
      if (Object.hasOwn(enrichment, 'sourceEvidence')) {
        const issues = metadataLookupEvidenceShapeIssues(enrichment.sourceEvidence)
        if (issues.length) return issues
      }
      if (Object.hasOwn(enrichment, 'httpAttempts')) {
        const issues = metadataHttpAttemptsIssues(enrichment.httpAttempts, enrichment.status, enrichment.reason, 'selected_metadata_enrichment_http_attempts')
        if (issues.length) return issues
      } else if (retryableMetadataOutcome(enrichment.status, enrichment.reason)) {
        return ['selected_metadata_enrichment_http_attempts_missing_for_retryable_outcome']
      }
    }
  }
  return []
}

function replayMetadataLookupEvidence (progressDir, evidence, expectedKind, expectedUrl) {
  const shapeIssues = metadataLookupEvidenceShapeIssues(evidence)
  if (shapeIssues.length || evidence.kind !== expectedKind || !sameAnimetoshoFeedUrl(evidence.url, expectedUrl)) {
    return { ok: false, issue: 'selected_metadata_lookup_evidence_binding_invalid' }
  }
  const base = path.resolve(progressDir)
  const stored = evidence.path.replace(/\\/g, '/')
  if (path.isAbsolute(stored) || stored.split('/').some((part) => !part || part === '.' || part === '..')) {
    return { ok: false, issue: 'selected_metadata_lookup_evidence_path_invalid' }
  }
  const evidencePath = path.resolve(base, ...stored.split('/'))
  const relative = path.relative(base, evidencePath)
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !fs.existsSync(evidencePath)) {
    return { ok: false, issue: 'selected_metadata_lookup_evidence_missing' }
  }
  const bytes = sealedReadFile(evidencePath)
  if (bytes.byteLength !== evidence.bytes || sha256(bytes) !== evidence.sha256) {
    return { ok: false, issue: 'selected_metadata_lookup_evidence_hash_invalid' }
  }
  try {
    return { ok: true, payload: JSON.parse(new TextDecoder().decode(bytes)) }
  } catch (_) {
    return { ok: false, issue: 'selected_metadata_lookup_evidence_json_invalid' }
  }
}

function terminalMetadataLookupWithoutEvidence (status, reason) {
  if (status === 'http_error') return /^http_\d{3}$/.test(String(reason || ''))
  if (status === 'too_large') return reason === 'torrent_metadata_too_large'
  if (status === 'invalid') return reason === 'torrent_metadata_stream_unavailable'
  if (status !== 'unavailable') return false
  return /torrent_metadata_timeout|abort|network|fetch|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|TypeError/i.test(String(reason || ''))
}

/**
 * Rebuild the exact-hash direct-URL inventory from raw lookup evidence. This makes an EID
 * lookup auditable: every EID exposed by the flat exact row has one explicit terminal
 * receipt, and only its same-hash rich rows may expand the pre-magnet HTTP ladder.
 */
function selectedMetadataLookupInventoryIssues (progressDir, lookup, expectedInfoHash, metadataVersion = SELECTED_TORRENT_METADATA_VERSION) {
  const flatUrl = `${ANIMETOSHO_FEED}/json?show=torrent&hash=${encodeURIComponent(expectedInfoHash)}`
  if (!sameAnimetoshoFeedUrl(lookup.url, flatUrl)) return ['selected_metadata_exact_hash_lookup_url_invalid']
  const inventory = lookup.metadataUrls
  const enrichments = lookup.enrichments
  const terminalStatuses = new Set(['unavailable', 'invalid', 'http_error', 'too_large'])
  if (lookup.status === 'aborted' && lookup.reason === METADATA_RESOLVER_DEADLINE_REASON) {
    if (!Object.hasOwn(lookup, 'sourceEvidence')) {
      return inventory.length || enrichments.length
        ? ['selected_metadata_deadline_lookup_inventory_without_evidence']
        : []
    }
    const flatReplay = replayMetadataLookupEvidence(progressDir, lookup.sourceEvidence, 'animetosho_exact_hash', flatUrl)
    if (!flatReplay.ok) return [flatReplay.issue]
    const flatRows = exactHashMappedRows(flatReplay.payload, expectedInfoHash, metadataVersion)
    if (typeof lookup.inventoryIncomplete !== 'boolean') {
      return ['selected_metadata_deadline_lookup_completeness_missing']
    }
    if (!enrichments.length) {
      const flatPlan = boundedMetadataUrlPlan(uniqueDirectMetadataUrls(flatRows))
      const valid = lookup.inventoryIncomplete
        ? inventory.length === 0
        : exactHashEnrichmentPlan(flatRows).eids.length === 0 && sameStringArray(inventory, flatPlan.urls)
      return valid
        ? []
        : ['selected_metadata_deadline_lookup_inventory_invalid']
    }
    const enrichmentPlan = exactHashEnrichmentPlan(flatRows)
    if (enrichments.length !== enrichmentPlan.eids.length ||
        (lookup.enrichmentOverflow ?? null) !== (enrichmentPlan.overflow ? enrichmentPlan.total : null)) {
      return ['selected_metadata_enrichment_count_invalid']
    }
    const richRows = []
    let deadlineSeen = false
    for (let index = 0; index < enrichmentPlan.eids.length; index++) {
      const enrichment = enrichments[index]
      const eid = enrichmentPlan.eids[index]
      const endpoint = `${ANIMETOSHO_FEED}/json/v1/episodes/${eid}`
      if (!enrichment || enrichment.eid !== eid || !sameAnimetoshoFeedUrl(enrichment.url, endpoint)) {
        return ['selected_metadata_enrichment_order_invalid']
      }
      if (enrichment.reason === METADATA_RESOLVER_DEADLINE_REASON) {
        if (deadlineSeen && enrichment.status !== 'skipped') return ['selected_metadata_enrichment_deadline_order_invalid']
        deadlineSeen = true
        continue
      }
      if (deadlineSeen) return ['selected_metadata_enrichment_after_deadline']
      if (enrichment.status === 'matched') {
        if (!Object.hasOwn(enrichment, 'sourceEvidence')) return ['selected_metadata_enrichment_evidence_missing']
        const replay = replayMetadataLookupEvidence(progressDir, enrichment.sourceEvidence, 'animetosho_exact_hash_eid', endpoint)
        if (!replay.ok) return [replay.issue]
        const rows = exactHashMappedRows(replay.payload, expectedInfoHash, metadataVersion)
        if (!rows.length || !sameStringArray(enrichment.metadataUrls, uniqueDirectMetadataUrls(rows))) {
          return ['selected_metadata_enrichment_inventory_invalid']
        }
        richRows.push(...rows)
        continue
      }
      if (!terminalStatuses.has(enrichment.status) || enrichment.metadataUrls.length) {
        return ['selected_metadata_enrichment_terminal_invalid']
      }
      if (!Object.hasOwn(enrichment, 'sourceEvidence')) {
        if (!terminalMetadataLookupWithoutEvidence(enrichment.status, enrichment.reason)) {
          return ['selected_metadata_enrichment_terminal_evidence_missing']
        }
        continue
      }
      const replay = replayMetadataLookupEvidence(progressDir, enrichment.sourceEvidence, 'animetosho_exact_hash_eid', endpoint)
      if (!replay.ok) return [replay.issue]
      if (exactHashMappedRows(replay.payload, expectedInfoHash, metadataVersion).length) {
        return ['selected_metadata_enrichment_terminal_evidence_mismatch']
      }
    }
    if (deadlineSeen !== lookup.inventoryIncomplete) {
      return ['selected_metadata_deadline_enrichment_receipt_invalid']
    }
    const metadataUrlPlan = boundedMetadataUrlPlan(uniqueDirectMetadataUrls([...flatRows, ...richRows]))
    return sameStringArray(inventory, metadataUrlPlan.urls) &&
      (lookup.metadataUrlOverflow ?? null) === (metadataUrlPlan.overflow ? metadataUrlPlan.total : null)
      ? []
      : ['selected_metadata_deadline_lookup_inventory_invalid']
  }
  if (lookup.status !== 'matched') {
    if (!terminalStatuses.has(lookup.status) || inventory.length || enrichments.length) {
      return ['selected_metadata_unmatched_lookup_inventory']
    }
    if (!Object.hasOwn(lookup, 'sourceEvidence')) {
      return terminalMetadataLookupWithoutEvidence(lookup.status, lookup.reason)
        ? []
        : ['selected_metadata_lookup_terminal_evidence_missing']
    }
    const replay = replayMetadataLookupEvidence(progressDir, lookup.sourceEvidence, 'animetosho_exact_hash', flatUrl)
    if (!replay.ok) return [replay.issue]
    return exactHashMappedRows(replay.payload, expectedInfoHash, metadataVersion).length
      ? ['selected_metadata_unmatched_lookup_evidence_mismatch']
      : []
  }

  if (!Object.hasOwn(lookup, 'sourceEvidence')) return ['selected_metadata_exact_hash_lookup_evidence_missing']
  const flatReplay = replayMetadataLookupEvidence(progressDir, lookup.sourceEvidence, 'animetosho_exact_hash', flatUrl)
  if (!flatReplay.ok) return [flatReplay.issue]
  const flatRows = exactHashMappedRows(flatReplay.payload, expectedInfoHash, metadataVersion)
  if (!flatRows.length) return ['selected_metadata_exact_hash_lookup_evidence_mismatch']
  const enrichmentPlan = exactHashEnrichmentPlan(flatRows)
  if (enrichments.length !== enrichmentPlan.eids.length ||
      (lookup.enrichmentOverflow ?? null) !== (enrichmentPlan.overflow ? enrichmentPlan.total : null)) {
    return ['selected_metadata_enrichment_count_invalid']
  }

  const richRows = []
  for (let index = 0; index < enrichmentPlan.eids.length; index++) {
    const eid = enrichmentPlan.eids[index]
    const enrichment = enrichments[index]
    const endpoint = `${ANIMETOSHO_FEED}/json/v1/episodes/${eid}`
    if (!enrichment || enrichment.eid !== eid || !sameAnimetoshoFeedUrl(enrichment.url, endpoint)) {
      return ['selected_metadata_enrichment_order_invalid']
    }
    if (enrichment.status === 'matched') {
      if (!Object.hasOwn(enrichment, 'sourceEvidence')) return ['selected_metadata_enrichment_evidence_missing']
      const replay = replayMetadataLookupEvidence(progressDir, enrichment.sourceEvidence, 'animetosho_exact_hash_eid', endpoint)
      if (!replay.ok) return [replay.issue]
      const rows = exactHashMappedRows(replay.payload, expectedInfoHash, metadataVersion)
      if (!rows.length || !sameStringArray(enrichment.metadataUrls, uniqueDirectMetadataUrls(rows))) {
        return ['selected_metadata_enrichment_inventory_invalid']
      }
      richRows.push(...rows)
      continue
    }
    if (!terminalStatuses.has(enrichment.status) || enrichment.metadataUrls.length) {
      return ['selected_metadata_enrichment_terminal_invalid']
    }
    if (!Object.hasOwn(enrichment, 'sourceEvidence')) {
      if (!terminalMetadataLookupWithoutEvidence(enrichment.status, enrichment.reason)) {
        return ['selected_metadata_enrichment_terminal_evidence_missing']
      }
      continue
    }
    const replay = replayMetadataLookupEvidence(progressDir, enrichment.sourceEvidence, 'animetosho_exact_hash_eid', endpoint)
    if (!replay.ok) return [replay.issue]
    if (exactHashMappedRows(replay.payload, expectedInfoHash, metadataVersion).length) {
      return ['selected_metadata_enrichment_terminal_evidence_mismatch']
    }
  }
  const metadataUrlPlan = boundedMetadataUrlPlan(uniqueDirectMetadataUrls([...flatRows, ...richRows]))
  return sameStringArray(inventory, metadataUrlPlan.urls) &&
    (lookup.metadataUrlOverflow ?? null) === (metadataUrlPlan.overflow ? metadataUrlPlan.total : null)
    ? []
    : ['selected_metadata_exact_hash_inventory_evidence_mismatch']
}

function selectedMetadataFinalAttemptIssues (fileRecord, finalAttempt) {
  if (!isRecord(finalAttempt) ||
      (fileRecord.source ?? null) !== (finalAttempt.source ?? null) ||
      (fileRecord.url ?? null) !== (finalAttempt.url ?? null) ||
      fileRecord.fetchStatus !== finalAttempt.status ||
      (fileRecord.fetchReason ?? null) !== (finalAttempt.reason ?? null)) {
    return ['selected_metadata_final_result_mismatch']
  }
  if (finalAttempt.status === 'fetched') {
    if (!fileRecord.manifest || !fileRecord.manifestSha256 || !fileRecord.torrentEvidencePath ||
        !fileRecord.torrentSha256 || !Number.isSafeInteger(fileRecord.torrentBytes) || fileRecord.torrentBytes < 1) {
      return ['selected_metadata_final_fetched_evidence_missing']
    }
  } else if (fileRecord.manifest != null || fileRecord.manifestSha256 != null ||
             fileRecord.torrentEvidencePath != null || fileRecord.torrentSha256 != null ||
             fileRecord.torrentBytes != null) {
    return ['selected_metadata_nonfetched_evidence_present']
  }
  return []
}

/**
 * Selected-torrent metadata runs after the sealed cascade has ended. It must use the
 * transport's explicit GET-only verification boundary, never an accidental late raw fetch
 * that escaped the cascade trace. The detailed resolver ledger below proves ordering; this
 * receipt proves the boundary and the original run/target identity it belongs to.
 */
function selectedPostCascadeTransportIssues (fileRecord, selected, target, replay) {
  const receipt = fileRecord?.postCascadeTransport
  const keys = [
    'version', 'binding', 'strictTransportVersion', 'cascadeRunId', 'cascadeTargetId',
    'expectedInfoHash', 'metadataResolverVersion'
  ]
  if (!exactObjectKeys(receipt, keys)) return ['selected_post_cascade_transport_missing_or_malformed']
  const expectedInfoHash = selectedTorrentV1InfoHash(selected?.strictCandidateInput)
  if (!expectedInfoHash || selectedTorrentV1InfoHash(selected) !== expectedInfoHash ||
      receipt.version !== 'selected-torrent-post-cascade-verification-v1' ||
      receipt.binding !== 'strict_transport_explicit_get_only' ||
      !SUPPORTED_STRICT_TRANSPORT_VERSIONS.has(receipt.strictTransportVersion) ||
      receipt.strictTransportVersion !== replay?.transport?.version ||
      receipt.cascadeRunId !== replay?.transport?.runId ||
      receipt.cascadeTargetId !== target?.anilistId ||
      receipt.expectedInfoHash !== expectedInfoHash ||
      receipt.metadataResolverVersion !== metadataVersionForTransport(receipt.strictTransportVersion)) {
    return ['selected_post_cascade_transport_binding_invalid']
  }
  return []
}

function selectedMetadataDeadlineIssues (fileRecord, selected, progressDir, resolver) {
  const attempts = resolver.attempts
  const firstDeadline = attempts.findIndex((attempt) => attempt.reason === METADATA_RESOLVER_DEADLINE_REASON)
  if (firstDeadline < 0 || attempts.slice(0, firstDeadline).some((attempt) => attempt.status === 'fetched')) {
    return ['selected_metadata_deadline_boundary_invalid']
  }
  for (let index = firstDeadline; index < attempts.length - 1; index++) {
    const attempt = attempts[index]
    if (attempt.reason !== METADATA_RESOLVER_DEADLINE_REASON ||
        (index === firstDeadline
          ? !['aborted', 'skipped'].includes(attempt.status)
          : attempt.status !== 'skipped')) {
      return ['selected_metadata_deadline_tail_invalid']
    }
  }
  const finalAttempt = attempts.at(-1)
  if (finalAttempt?.method !== 'metadata_verification_incomplete' ||
      finalAttempt?.source !== 'metadata_resolver' || finalAttempt?.url !== null ||
      finalAttempt?.status !== 'unavailable' || finalAttempt?.reason !== METADATA_RESOLVER_DEADLINE_REASON) {
    return ['selected_metadata_deadline_closure_missing']
  }

  const strictInput = selected.strictCandidateInput
  const expected = resolver.expectedInfoHash
  const candidateUrlPlan = boundedMetadataUrlPlan(directTorrentMetadataUrls(strictInput))
  const directUrls = candidateUrlPlan.urls
  let cursor = 0
  const requireAttempt = (method) => {
    const attempt = attempts[cursor]
    if (!attempt || attempt.method !== method) return null
    cursor++
    return attempt
  }
  if (directUrls.length) {
    for (const directUrl of directUrls) {
      const attempt = requireAttempt('candidate_direct_http')
      if (!attempt || attempt.source !== 'http_torrent' || attempt.url !== directUrl) {
        return ['selected_metadata_deadline_candidate_order_invalid']
      }
    }
  } else {
    const placeholder = requireAttempt('candidate_direct_http')
    if (!placeholder || placeholder.source !== 'candidate_direct_http' || placeholder.url !== null ||
        placeholder.status === 'fetched' || placeholder.reason !== 'no_direct_torrent_url') {
      return ['selected_metadata_deadline_candidate_order_invalid']
    }
  }

  const lookup = requireAttempt('animetosho_exact_infohash_lookup')
  const flatUrl = `${ANIMETOSHO_FEED}/json?show=torrent&hash=${encodeURIComponent(expected)}`
  if (!lookup || lookup.source !== 'animetosho_hash_lookup' || !sameAnimetoshoFeedUrl(lookup.url, flatUrl)) {
    return ['selected_metadata_deadline_lookup_order_invalid']
  }
  const expectedRoutingOverflow = [
    ...(candidateUrlPlan.overflow ? ['candidate_direct_urls'] : []),
    ...(Number.isSafeInteger(lookup.enrichmentOverflow) ? ['animetosho_hash_eids'] : []),
    ...(Number.isSafeInteger(lookup.metadataUrlOverflow) ? ['animetosho_hash_metadata_urls'] : [])
  ]
  if (JSON.stringify(finalAttempt.routingOverflow || []) !== JSON.stringify(expectedRoutingOverflow)) {
    return ['selected_metadata_deadline_overflow_mismatch']
  }
  const directKeys = new Set(directUrls.map(metadataUrlKey))
  if (lookup.status === 'skipped') {
    const placeholder = requireAttempt('animetosho_exact_infohash_metadata')
    if (!placeholder || placeholder.source !== 'animetosho_hash_http' || placeholder.url !== null || placeholder.status !== 'skipped') {
      return ['selected_metadata_deadline_lookup_tail_missing']
    }
  } else {
    const lookupIssues = selectedMetadataLookupInventoryIssues(progressDir, lookup, expected, resolver.version)
    if (lookupIssues.length) return lookupIssues
    const indexUrls = lookup.metadataUrls.filter((url) => !directKeys.has(metadataUrlKey(url)))
    if (lookup.status === 'aborted') {
      for (const indexUrl of indexUrls) {
        const attempt = requireAttempt('animetosho_exact_infohash_metadata')
        if (!attempt || attempt.source !== 'animetosho_hash_http' || attempt.url !== indexUrl || attempt.status !== 'skipped') {
          return ['selected_metadata_deadline_index_tail_invalid']
        }
      }
      if (!lookup.sourceEvidence || lookup.inventoryIncomplete === true) {
        const placeholder = requireAttempt('animetosho_exact_infohash_metadata')
        if (!placeholder || placeholder.source !== 'animetosho_hash_http' || placeholder.url !== null || placeholder.status !== 'skipped') {
          return ['selected_metadata_deadline_unknown_index_tail_missing']
        }
      }
    } else if (lookup.status === 'matched') {
      if (indexUrls.length) {
        for (const indexUrl of indexUrls) {
          const attempt = requireAttempt('animetosho_exact_infohash_metadata')
          if (!attempt || attempt.source !== 'animetosho_hash_http' || attempt.url !== indexUrl) {
            return ['selected_metadata_deadline_index_order_invalid']
          }
        }
      } else {
        const placeholder = requireAttempt('animetosho_exact_infohash_metadata')
        if (!placeholder || placeholder.source !== 'animetosho_hash_http' || placeholder.url !== null ||
            placeholder.status === 'fetched' || placeholder.reason !== 'animetosho_hash_row_no_untried_direct_torrent_url') {
          return ['selected_metadata_deadline_index_order_invalid']
        }
      }
    } else if (attempts[cursor]?.method === 'animetosho_exact_infohash_metadata') {
      return ['selected_metadata_deadline_unmatched_lookup_metadata_attempt']
    }
  }

  const magnet = requireAttempt('magnet_metadata_only')
  if (!magnet || magnet.source !== 'magnet_metadata' ||
      selectedTorrentV1InfoHash({ link: magnet.url }) !== expected) {
    return ['selected_metadata_deadline_magnet_tail_invalid']
  }
  const incomplete = requireAttempt('metadata_verification_incomplete')
  if (incomplete !== finalAttempt || cursor !== attempts.length) {
    return ['selected_metadata_deadline_extra_or_missing_attempt']
  }
  return selectedMetadataFinalAttemptIssues(fileRecord, incomplete)
}

/**
 * The raw torrent proof is meaningful only if the resolver reached it by the production
 * fallback ladder: every candidate-carried direct URL, every exact-infohash index mirror,
 * and only then a metadata-only magnet. A self-consistent final URL is insufficient; a
 * skipped earlier verifier could otherwise conceal a wrong-season or stale-mirror result.
 */
function selectedMetadataResolverIssues (fileRecord, selected, progressDir) {
  const resolver = fileRecord?.metadataResolver
  if (!exactObjectKeys(resolver, ['version', 'expectedInfoHash', 'budgetMs', 'elapsedMs', 'deadlineExhausted', 'attempts']) ||
      resolver.version !== metadataVersionForTransport(fileRecord?.postCascadeTransport?.strictTransportVersion) ||
      resolver.budgetMs !== TORRENT_METADATA_RESOLVER_BUDGET_MS ||
      !Number.isSafeInteger(resolver.elapsedMs) || resolver.elapsedMs < 0 || resolver.elapsedMs > resolver.budgetMs ||
      typeof resolver.deadlineExhausted !== 'boolean' ||
      !Array.isArray(resolver.attempts) || !resolver.attempts.length) {
    return ['selected_metadata_resolver_missing_or_malformed']
  }
  const strictInput = selected?.strictCandidateInput
  const expected = selectedTorrentV1InfoHash(strictInput)
  if (!expected || selectedTorrentV1InfoHash(selected) !== expected || resolver.expectedInfoHash !== expected) {
    return ['selected_metadata_expected_infohash_mismatch']
  }
  for (const attempt of resolver.attempts) {
    const issues = metadataAttemptShapeIssues(attempt)
    if (issues.length) return issues
  }
  const attempts = resolver.attempts
  const hasDeadlineAttempt = attempts.some((attempt) => attempt.reason === METADATA_RESOLVER_DEADLINE_REASON)
  if (resolver.deadlineExhausted !== hasDeadlineAttempt) return ['selected_metadata_deadline_flag_mismatch']
  if (resolver.deadlineExhausted) {
    return selectedMetadataDeadlineIssues(fileRecord, selected, progressDir, resolver)
  }
  for (let index = 0; index < attempts.length - 1; index++) {
    if (attempts[index].status === 'fetched') return ['selected_metadata_success_followed_by_fallback']
  }

  const candidateUrlPlan = boundedMetadataUrlPlan(directTorrentMetadataUrls(strictInput))
  const directUrls = candidateUrlPlan.urls
  let cursor = 0
  const requireAttempt = (method) => {
    const attempt = attempts[cursor]
    if (!attempt || attempt.method !== method) return null
    cursor++
    return attempt
  }

  if (directUrls.length) {
    for (const directUrl of directUrls) {
      const attempt = requireAttempt('candidate_direct_http')
      if (!attempt || attempt.url !== directUrl || attempt.source !== 'http_torrent') {
        return ['selected_metadata_candidate_direct_order_invalid']
      }
      if (attempt.status === 'fetched') {
        if (cursor !== attempts.length) return ['selected_metadata_success_followed_by_fallback']
        return selectedMetadataFinalAttemptIssues(fileRecord, attempt)
      }
    }
  } else {
    const attempt = requireAttempt('candidate_direct_http')
    if (!attempt || attempt.url !== null || attempt.source !== 'candidate_direct_http' ||
        attempt.reason !== 'no_direct_torrent_url' || attempt.status === 'fetched') {
      return ['selected_metadata_candidate_direct_order_invalid']
    }
  }

  const lookup = requireAttempt('animetosho_exact_infohash_lookup')
  // v7's complete inventory is the evidence that every hash-equal index mirror was
  // considered. A missing empty list is not equivalent to proof that none existed.
  if (!lookup || lookup.source !== 'animetosho_hash_lookup' || !Object.hasOwn(lookup, 'metadataUrls')) {
    return ['selected_metadata_exact_hash_lookup_invalid']
  }
  const lookupInventoryIssues = selectedMetadataLookupInventoryIssues(progressDir, lookup, expected, resolver.version)
  if (lookupInventoryIssues.length) return lookupInventoryIssues
  const inventory = lookup.metadataUrls
  const directKeys = new Set(directUrls.map(metadataUrlKey))
  const indexUrls = inventory.filter((url) => !directKeys.has(metadataUrlKey(url)))
  if (lookup.status === 'matched') {
    if (indexUrls.length) {
      for (const indexUrl of indexUrls) {
        const attempt = requireAttempt('animetosho_exact_infohash_metadata')
        if (!attempt || attempt.url !== indexUrl || attempt.source !== 'animetosho_hash_http') {
          return ['selected_metadata_exact_hash_metadata_order_invalid']
        }
        if (attempt.status === 'fetched') {
          if (cursor !== attempts.length) return ['selected_metadata_success_followed_by_fallback']
          return selectedMetadataFinalAttemptIssues(fileRecord, attempt)
        }
      }
    } else {
      const placeholder = requireAttempt('animetosho_exact_infohash_metadata')
      if (!placeholder || placeholder.url !== null || placeholder.source !== 'animetosho_hash_http' ||
          placeholder.reason !== 'animetosho_hash_row_no_untried_direct_torrent_url' || placeholder.status === 'fetched') {
        return ['selected_metadata_exact_hash_metadata_order_invalid']
      }
    }
  } else if (attempts[cursor]?.method === 'animetosho_exact_infohash_metadata') {
    return ['selected_metadata_unmatched_lookup_metadata_attempt']
  }

  const expectedRoutingOverflow = [
    ...(candidateUrlPlan.overflow ? ['candidate_direct_urls'] : []),
    ...(Number.isSafeInteger(lookup.enrichmentOverflow) ? ['animetosho_hash_eids'] : []),
    ...(Number.isSafeInteger(lookup.metadataUrlOverflow) ? ['animetosho_hash_metadata_urls'] : [])
  ]
  if (expectedRoutingOverflow.length) {
    const incomplete = requireAttempt('metadata_verification_incomplete')
    if (!incomplete || JSON.stringify(incomplete.routingOverflow) !== JSON.stringify(expectedRoutingOverflow) ||
        cursor !== attempts.length) {
      return ['selected_metadata_overflow_not_closed']
    }
    return selectedMetadataFinalAttemptIssues(fileRecord, incomplete)
  }

  const magnet = requireAttempt('magnet_metadata_only')
  if (!magnet || magnet.source !== 'magnet_metadata' ||
      selectedTorrentV1InfoHash({ link: magnet.url }) !== expected || cursor !== attempts.length) {
    return ['selected_metadata_magnet_fallback_order_invalid']
  }
  if (attempts.slice(0, -1).some((attempt) => attempt.status === 'fetched')) {
    return ['selected_metadata_success_followed_by_fallback']
  }
  return selectedMetadataFinalAttemptIssues(fileRecord, magnet)
}


const manifestPolicySha256 = strictRunManifest.manifest?.strictAutograbPolicy?.policySha256 || null
const manifestRuntimeClock = strictRunManifest.manifest?.runtimeClock || null
let canonicalPolicySha256 = null

// ---- Parallel replay (--workers N) ---------------------------------------------------------
// A row's replay has two parts. The replay steps (`replayStep`: the production picker and the
// delivery walk replayed, the selected file's torrent evidence and inspection, the target
// evidence, cascade and runtime-cache replays) are pure functions of the row's own bytes and of
// the report's read-only inputs, and they are nearly all of the cost. Filing the row (counters,
// issue lists, its verdict) is cheap and depends on the rows before it.
//
// With --workers N the report starts N child processes. Each loads the same inputs as this one
// (no lease, no seal, no output: this process holds and does those), runs the row loop below over
// its share of the rows (row i of the canonical order to worker i mod N) and sends back, per row,
// every replay step's result, serialised the moment it was computed, and every file it read
// through sealedReadFile. This process then runs the very same loop over every row in canonical
// order and takes each step's result from that recording instead of computing it, so everything
// filed, and so the report, is what the single-process report files. Checks:
// - the steps this process asks for must be exactly the worker's, label by label, and all of them
//   (otherwise report_worker_replay_divergence);
// - each file a worker read is pinned here as if read here, so another byte anywhere fails the
//   report (report_input_changed_during_generation), and the final seal covers it;
// - an error a step threw in a worker is thrown here at the same step; a worker that dies, exits
//   early, or fails outside a step fails the report (report_worker_failed / _row_failed); never
//   a partial report.

/**
 * The current row's replay steps: recorded by a worker, played back by its parent, or null (a
 * single-process report, where a step simply runs).
 * @type {{ mode: 'record', steps: any[], fatal: any } | { mode: 'playback', id: number, steps: any[], next: number, error: any, reads: any[] } | null}
 */
let replayStepLog = null
const replayingFromWorkers = () => replayStepLog?.mode === 'playback'

/**
 * A step's result must survive the worker's serialisation unchanged: plain data, arrays, Map, Set,
 * Date and byte arrays only. Anything else (a function, a class instance) fails the report.
 */
function assertReplayTransferable (value, label, seen = new Set()) {
  if (typeof value === 'function' || typeof value === 'symbol') throw new Error(`report_worker_step_untransferable:${label}:${typeof value}`)
  if (value === null || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) assertReplayTransferable(item, label, seen)
    return
  }
  if (value instanceof Map) {
    for (const [key, item] of value) { assertReplayTransferable(key, label, seen); assertReplayTransferable(item, label, seen) }
    return
  }
  if (value instanceof Set) {
    for (const item of value) assertReplayTransferable(item, label, seen)
    return
  }
  if (value instanceof Date || (ArrayBuffer.isView(value) && !Buffer.isBuffer(value))) return
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) {
    throw new Error(`report_worker_step_untransferable:${label}:${proto?.constructor?.name || 'object'}`)
  }
  for (const key of Object.keys(value)) assertReplayTransferable(value[key], label, seen)
}

function playBackReplayStep (label) {
  const log = replayStepLog
  const step = log.steps[log.next]
  if (!step || step.label !== label) {
    // The worker's own row error, when it has one, is what made its recording stop short.
    throw new Error(`report_worker_replay_divergence:${log.id}:${label}:${step?.label ?? 'none'}${log.error ? ` (worker row error: ${log.error.message})` : ''}`)
  }
  log.next++
  if (step.error) {
    const error = new Error(step.error.message)
    if (step.error.stack) error.stack = step.error.stack
    throw error
  }
  return v8.deserialize(step.value)
}

function recordReplayStepError (label, error) {
  replayStepLog.steps.push({ label, error: { message: String(error?.message ?? error), stack: String(error?.stack || '') } })
}

function recordReplayStep (label, value) {
  try {
    // Selftest-only: a step value that is not plain data, as a regression in a replay would return.
    if (process.env.SHIRU_REPORT_SELFTEST_WORKER_FAULT === 'untransferable' && !replayStepLog.steps.length) {
      value = { value, at: new URL('https://selftest.invalid/untransferable') }
    }
    assertReplayTransferable(value, label)
    replayStepLog.steps.push({ label, value: v8.serialize(value) })
  } catch (error) {
    // Recorded as this step's error, and fatal for the whole report whatever the row does with
    // it: the parent fails with this error as soon as the row arrives.
    recordReplayStepError(label, error)
    replayStepLog.fatal ||= { message: String(error?.message ?? error) }
    throw error
  }
  return value
}

/** Run (or record, or play back) one of a row's replay steps; `compute` may be async. */
async function replayStep (label, compute) {
  if (replayStepLog?.mode === 'playback') return playBackReplayStep(label)
  if (replayStepLog?.mode !== 'record') return compute()
  let value
  try {
    value = await compute()
  } catch (error) {
    recordReplayStepError(label, error)
    throw error
  }
  return recordReplayStep(label, value)
}

/** replayStep for a synchronous `compute`. */
function replayStepSync (label, compute) {
  if (replayStepLog?.mode === 'playback') return playBackReplayStep(label)
  if (replayStepLog?.mode !== 'record') return compute()
  let value
  try {
    value = compute()
  } catch (error) {
    recordReplayStepError(label, error)
    throw error
  }
  return recordReplayStep(label, value)
}

const REPORT_WORKER_ORPHAN_EXIT = 70

/** A replay worker: replays the rows its parent assigns, sends each row's recording, exits. */
async function runReplayWorker () {
  process.on('disconnect', () => process.exit(REPORT_WORKER_ORPHAN_EXIT))
  const send = (message) => new Promise((resolve, reject) => {
    process.send(message, (error) => error ? reject(error) : resolve())
  })
  const assigned = new Promise((resolve) => process.once('message', resolve))
  // Deterministic fault injection used only by benchmark-report-selftest: the parent must fail.
  const fault = String(process.env.SHIRU_REPORT_SELFTEST_WORKER_FAULT || '')
  const binding = reportWorkerBindingHere
  if (fault === 'source') binding.code = { ...binding.code, sha256: '0'.repeat(64) }
  if (fault === 'relations') binding.relationsArtifact = { ...binding.relationsArtifact, artifactSha256: '0'.repeat(64) }
  await send({ type: 'ready', binding, reads: [...reportReadReceipts].map(([file, receipt]) => [file, receipt.bytes, receipt.sha256]) })
  const assignment = await assigned
  if (assignment?.type !== 'assign' || !Number.isSafeInteger(assignment.worker) || !Array.isArray(assignment.indexes)) {
    throw new Error('report_worker_assignment_invalid')
  }
  // `crash:<k>`: worker k dies after its first row while every other worker stays alive until
  // it is stopped, so the report must name worker k, not a worker it stopped.
  const crashOnly = /^crash:(\d+)$/.exec(fault)
  for (const index of assignment.indexes) {
    // Rows by canonical index, never by id: a library listing an id twice files both rows.
    const entry = Number.isSafeInteger(index) ? reportEntries[index] : null
    if (!entry) throw new Error(`report_worker_row_unknown:${index}`)
    replayStepLog = { mode: 'record', steps: [], fatal: null }
    replayWorkerReadLog = []
    let error = null
    try {
      await replayReportRows([entry])
    } catch (thrown) {
      error = { message: String(thrown?.message ?? thrown), stack: String(thrown?.stack || '') }
    }
    const message = { type: 'row', index, id: Number(entry.id), steps: replayStepLog.steps, reads: replayWorkerReadLog, error,
      fatal: replayStepLog.fatal }
    replayStepLog = null
    replayWorkerReadLog = null
    if (fault === 'crash' || (crashOnly && Number(crashOnly[1]) === assignment.worker)) process.exit(13)
    if (fault === 'diverge' && message.steps.length) message.steps[0] = { ...message.steps[0], label: `${message.steps[0].label}:forged` }
    if (fault === 'read' && message.reads.length) message.reads[0] = [message.reads[0][0], message.reads[0][1], '0'.repeat(64)]
    await send(message)
    // As in one process, nothing after a row that threw is replayed.
    if (error || message.fatal) break
  }
  if (crashOnly) {
    setInterval(() => {}, 1000)
    await new Promise(() => {})
  }
  await send({ type: 'done', maxRssBytes: process.resourceUsage().maxRSS * 1024 })
  process.exit(0)
}

/**
 * --workers: what a replay worker must share with its parent before it is given a row. Taken in
 * each process at the same point (all inputs loaded, before the parent forks), compared field by
 * field when the worker is ready:
 * - `code`: the source this process loaded (reportLoadedCodeDigest), git HEAD and whether the checkout is clean;
 * - `currentSourceProvenanceIssues`: its own --require-current-source verdict;
 * - the library and run manifest, the relations artifact every row is judged against (state,
 *   path, sha256), the alias-ownership index, the rows and probe files it would replay;
 * - `summary`: everything filed before the first row (generatedAt aside).
 * A worker that differs fails the report: report_worker_source_changed (code or provenance) or
 * report_worker_inputs_changed (anything else).
 */
function reportWorkerBinding () {
  const digest = (value) => {
    try { return sha256(v8.serialize(value)) } catch { return 'unserializable' }
  }
  return {
    code: reportLoadedCode,
    currentSourceProvenanceIssues: currentSourceProvenance.issues,
    librarySha256,
    manifestFingerprint: strictRunManifest.manifest?.fingerprint || null,
    manifestIssues: strictRunManifest.issues,
    relationsArtifact: { state: strictRelationsArtifact.state, relativePath: strictRelationsArtifact.relativePath || null,
      artifactSha256: strictRelationsArtifact.artifactSha256 || null },
    aliasOwnership: digest(aliasOwnership),
    rows: sha256(JSON.stringify(reportEntries.map((entry) => entry?.id ?? null))),
    probeFiles: sha256(JSON.stringify([...probeFiles])),
    summary: sha256(JSON.stringify({ ...summary, generatedAt: null }))
  }
}

/** The fields of a worker's binding that differ from this process's, or [] when it is bound. */
function reportWorkerBindingDiff (own, theirs) {
  if (!theirs || typeof theirs !== 'object') return ['binding']
  const keys = new Set([...Object.keys(own), ...Object.keys(theirs)])
  return [...keys].filter((key) => JSON.stringify(own[key] ?? null) !== JSON.stringify(theirs[key] ?? null))
}

/**
 * Start `workers` replay workers over `entries` (row i to worker i mod N) and collect every
 * row's recording. Rejects, after stopping every worker, if any worker fails.
 * @param {any[]} entries
 * @param {number} workers
 * @param {AbortSignal} signal
 */
async function runReplayWorkers (entries, workers, signal) {
  const started = Date.now()
  const count = Math.max(1, Math.min(workers, entries.length))
  const shares = Array.from({ length: count }, () => [])
  entries.forEach((entry, index) => shares[index % count].push(index))
  /** Each row's recording, by its canonical index. */
  const rows = new Map()
  /** Each worker's peak resident memory, for the progress log. */
  const peakRss = Array(count).fill(null)
  const script = fileURLToPath(import.meta.url)
  const workerArgs = [...process.argv.slice(2), REPORT_WORKER_FLAG]
  const children = []
  const stopAll = () => { for (const child of children) if (child.exitCode == null && child.signalCode == null) child.kill() }
  // The first worker failure is the cause; the others it stops fail after it.
  let firstFailure = null
  reportProgress('replay_workers', { workers: count, completed: 0, total: entries.length }, true)
  const runs = shares.map((indexes, worker) => new Promise((resolve, reject) => {
    const assigned = new Set(indexes)
    let stderrTail = ''
    let done = false
    let failure = null
    const fail = (reason, error = null) => {
      if (failure) return
      const tail = stderrTail.replace(/\s+/g, ' ').trim().slice(-800)
      failure = error || new Error(`report_worker_failed:${worker}:${reason}${tail ? ` (worker stderr: ${tail})` : ''}`)
      firstFailure ||= failure
      stopAll()
    }
    const child = fork(script, workerArgs, {
      cwd: process.cwd(),
      execArgv: process.execArgv,
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'pipe', 'ipc']
    })
    children.push(child)
    child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-8000) })
    child.on('message', (message) => {
      if (failure) return
      try {
        if (message?.type === 'ready') {
          // The worker runs the code this process loaded, over the inputs it loaded (see
          // reportWorkerBinding), before it is given a row.
          const differs = reportWorkerBindingDiff(reportWorkerBindingHere, message.binding)
          if (differs.length) {
            const source = differs.some((key) => ['binding', 'code', 'currentSourceProvenanceIssues'].includes(key))
            throw new Error(`report_worker_${source ? 'source' : 'inputs'}_changed:${worker}:${differs.join(',')}`)
          }
          // The worker read the inputs this process read: pinned here, a different byte fails.
          for (const [file, bytes, digest] of message.reads) pinReportRead(file, { bytes, sha256: digest })
          child.send({ type: 'assign', worker, indexes })
        } else if (message?.type === 'row') {
          if (!assigned.has(message.index) || rows.has(message.index) || message.id !== Number(entries[message.index]?.id)) {
            throw new Error(`report_worker_row_unexpected:${worker}:${message.index}:${message.id}`)
          }
          // A step value that is not plain data fails the report as soon as the row arrives.
          if (message.fatal) throw new Error(`${message.fatal.message} (row ${message.id}, worker ${worker})`)
          rows.set(message.index, message)
          reportProgress('replay_workers', { workers: count, completed: rows.size, total: entries.length })
        } else if (message?.type === 'done') {
          done = true
          peakRss[worker] = message.maxRssBytes
        } else {
          throw new Error(`report_worker_message_invalid:${worker}`)
        }
      } catch (error) {
        fail(error.message, error)
      }
    })
    // Settled once the process has exited AND its message channel has closed: every message it
    // sent has been delivered by then, whichever of the two events Node emits first.
    let exited = null
    let disconnected = false
    const settle = () => {
      if (!exited || !disconnected) return
      if (!done) fail(`exit_${exited.signal || exited.code}`)
      else if (exited.code !== 0) fail(`exit_${exited.signal || exited.code}_after_done`)
      if (failure) reject(failure)
      else resolve()
    }
    child.on('error', (error) => {
      fail(`spawn:${error.message}`)
      // Never started: no exit and no channel will follow.
      if (child.pid == null) { exited = { code: null, signal: 'spawn_failed' }; disconnected = true; settle() }
    })
    child.on('disconnect', () => { disconnected = true; settle() })
    child.on('exit', (code, exitSignal) => { exited = { code, signal: exitSignal }; settle() })
  }))
  const onAbort = () => stopAll()
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    const settled = await Promise.allSettled(runs)
    if (settled.some((result) => result.status === 'rejected')) throw firstFailure
    if (signal.aborted) throw new Error('report_worker_aborted')
  } finally {
    signal.removeEventListener('abort', onAbort)
    stopAll()
  }
  reportProgress('replay_workers', { workers: count, completed: rows.size, total: entries.length, durationMs: Date.now() - started,
    workerPeakRssBytes: peakRss }, true)
  return { rows, played: 0 }
}

/**
 * After a played-back row: pin every file its worker read (after this process's own reads of the
 * row, so a probe that changed between the two reads fails as report_input_changed_during_generation),
 * then require that the row asked for every step its worker recorded.
 */
function endParallelPlaybackRow () {
  const log = replayStepLog
  if (log?.mode !== 'playback') return
  replayStepLog = null
  for (const [file, bytes, digest] of log.reads) pinReportRead(file, { bytes, sha256: digest })
  if (log.next !== log.steps.length) {
    throw new Error(`report_worker_replay_divergence:${log.id}:unplayed:${log.steps.slice(log.next).map((step) => step.label).join(',')}`)
  }
  // The worker's row failed outside any step, yet here the same row did not: never file it.
  if (log.error) throw new Error(`report_worker_row_failed:${log.id}:${log.error.message}`)
}

/**
 * Load the recording of the next row in canonical order (row `id`) before the loop files it. The
 * loop files every row in canonical order, so the next row is the one at index `played`.
 */
function beginParallelPlaybackRow (parallel, id) {
  endParallelPlaybackRow()
  const index = parallel.played
  const record = parallel.rows.get(index)
  if (!record) throw new Error(`report_worker_row_missing:${index}:${id}`)
  if (record.id !== id) throw new Error(`report_worker_row_order:${index}:${id}:${record.id}`)
  parallel.rows.delete(index)
  parallel.played++
  replayStepLog = { mode: 'playback', id, steps: record.steps, next: 0, error: record.error, reads: record.reads }
}

function finishParallelPlayback (parallel, entries) {
  endParallelPlaybackRow()
  if (parallel.played !== entries.length || parallel.rows.size) throw new Error('report_worker_rows_unplayed')
}

/**
 * R6: re-execute every v11 row offline (`library-search-audit.mjs --strict-replay-probes`): the
 * row's probe runs again with the network blocked, each request served what the row recorded
 * for it, and must reproduce the row. Split over a few processes; each writes its own result.
 * With --workers N above the default lane count, N lanes (SHIRU_REEXECUTION_LANES still wins);
 * `signal` stops every lane when a parallel report fails elsewhere.
 * @param {number[]} ids
 * @param {{ signal?: AbortSignal }} [options]
 */
/** The re-executed walks' env: without the index snapshot when the report withholds it, so they prove what the report proves. */
function reexecutionEnv () {
  const env = { ...process.env }
  if (!releaseIndexConnected(RELEASE_INDEX_MODE)) delete env.SHIRU_RELEASE_INDEX_SNAPSHOT
  return env
}

async function runStrictReexecution (ids, { signal } = {}) {
  const started = Date.now()
  const defaultLanes = Math.max(1, Math.min(4, os.cpus().length - 1))
  const lanes = Math.max(1, Math.min(ids.length,
    Number(process.env.SHIRU_REEXECUTION_LANES) || Math.max(defaultLanes, args.workers)))
  const workDir = path.join(path.dirname(path.resolve(args.out || args.dir)),
    `.${path.basename(path.resolve(args.dir))}.reexecution-${process.pid}-${Date.now()}`)
  fs.mkdirSync(workDir, { recursive: true })
  const audit = path.join(root, '.local', 'scripts', 'library-search-audit.mjs')
  const hooks = pathToFileURL(path.join(here, 'shiru-node-hooks.mjs')).href
  const chunks = Array.from({ length: lanes }, () => [])
  ids.forEach((id, index) => chunks[index % lanes].push(id))
  /** @type {Record<string, any>} */
  const rows = {}
  const failures = []
  try {
    await Promise.all(chunks.map((chunk, lane) => new Promise((resolve) => {
      const out = path.join(workDir, `lane-${lane}.json`)
      const log = path.join(workDir, `lane-${lane}.log`)
      const idsFile = path.join(workDir, `lane-${lane}-ids.json`)
      fs.writeFileSync(idsFile, JSON.stringify(chunk))
      const logFd = fs.openSync(log, 'w')
      const child = spawn(process.execPath, ['--max-old-space-size=4096', '--import', hooks, '--experimental-default-type=module', audit,
        '--strict-replay-probes', out, '--progress', path.resolve(args.dir), '--library', libraryPath,
        '--replay-ids', idsFile, '--replay-scratch', path.join(workDir, `scratch-${lane}`)],
      { cwd: root, stdio: ['ignore', logFd, logFd], env: reexecutionEnv(), ...(signal ? { signal } : {}) })
      child.on('error', (error) => { failures.push(`lane_${lane}_spawn:${error.message}`); resolve() })
      child.on('exit', (code, signal) => {
        try { fs.closeSync(logFd) } catch {}
        if (code !== 0) {
          let tail = ''
          try { tail = fs.readFileSync(log, 'utf8').slice(-600) } catch {}
          failures.push(`lane_${lane}_exit_${signal || code}:${tail.replace(/\s+/g, ' ').trim().slice(-300)}`)
        }
        try { Object.assign(rows, JSON.parse(fs.readFileSync(out, 'utf8')).rows || {}) } catch {}
        resolve()
      })
    })))
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true })
  }
  return { rows, failures, lanes, durationMs: Date.now() - started }
}

// Rows the re-execution covers: every v11 row (a cheap scan, the loop below reads each file).
let strictReexecution = null
summary.run.strictReexecution = { version: STRICT_REEXECUTION_VERSION, mode: 'not_applicable', rows: 0 }
/** Rows the replay workers replayed (--workers N > 1), by id; the loop below plays them back. */
let parallelReplay = null
/** Rows whose answers a pinned run reused from another run (R5/R7): a pinned replay, not a live certificate. */
let pinnedReplayRows = 0
// --workers: taken here in the parent and in each worker alike, with every input loaded and
// nothing replayed yet; a worker whose binding differs is never given a row.
const reportWorkerBindingHere = args.workers > 1 || args.reportWorker ? reportWorkerBinding() : null
// A replay worker replays the rows its parent hands it and exits here (see runReplayWorker).
if (args.reportWorker) await runReplayWorker()
{
  const reexecutionIds = []
  for (const entry of reportEntries) {
    const probePath = probeFiles.get(Number(entry.id))
    if (!probePath) continue
    let text = ''
    try { text = fs.readFileSync(probePath, 'utf8') } catch { continue }
    if (!text.includes('strict-autograb-transport-v11')) continue
    try { if (strictRowReexecutable(JSON.parse(text))) reexecutionIds.push(Number(entry.id)) } catch {}
  }
  if (reexecutionIds.length && !args.requireCurrentSource) {
    // A historical checkout cannot re-execute another commit's rows; such a report never certifies.
    summary.run.strictReexecution = { version: STRICT_REEXECUTION_VERSION, mode: 'skipped_stale_source', rows: reexecutionIds.length }
  }
  const reexecute = reexecutionIds.length > 0 && args.requireCurrentSource
  if (reexecute) reportProgress('reexecuting', { completed: 0, total: reexecutionIds.length }, true)
  if (args.workers > 1) {
    // The re-execution lanes and the replay workers run side by side: both are per-row work,
    // and a re-execution lane spends much of its time waiting. Either failing stops the other.
    const abort = new AbortController()
    const replaying = runReplayWorkers(reportEntries, args.workers, abort.signal)
    const reexecuting = reexecute ? runStrictReexecution(reexecutionIds, { signal: abort.signal }) : null
    for (const task of [replaying, reexecuting]) task?.catch(() => abort.abort())
    try {
      ;[parallelReplay, strictReexecution] = await Promise.all([replaying, reexecuting])
    } catch (error) {
      abort.abort()
      await Promise.allSettled([replaying, reexecuting])
      throw error
    }
  } else if (reexecute) {
    strictReexecution = await runStrictReexecution(reexecutionIds)
  }
  if (strictReexecution) {
    summary.run.strictReexecution = { version: STRICT_REEXECUTION_VERSION, mode: 'offline_replay', rows: reexecutionIds.length,
      lanes: strictReexecution.lanes, durationMs: strictReexecution.durationMs, failures: strictReexecution.failures }
  }
}
reportProgress('replaying', { completed: 0, total: reportEntries.length }, true)
await replayReportRows(reportEntries)
if (parallelReplay) finishParallelPlayback(parallelReplay, reportEntries)

/**
 * Replay each row and file it in `summary`, in the order given. With --workers N the replay
 * steps (replayStep) were already computed by the workers and are played back here, so the
 * same code files every row in the same order either way.
 * @param {any[]} rowEntries
 */
async function replayReportRows (rowEntries) {
for (const entry of rowEntries) {
  const id = Number(entry.id)
  if (parallelReplay) beginParallelPlaybackRow(parallelReplay, id)
  reportProgress('replaying', { completed: summary.rows.length, total: reportEntries.length, id })
  let row = null
  const probePath = probeFiles.get(id)
  if (probePath) {
    try {
      row = readJson(probePath)
    } catch (error) {
      const file = path.basename(probePath)
      if (!malformed.some((item) => item.file === file)) {
        malformed.push({ file, error: String(error?.message || error) })
      }
    }
  }
  // The file-proof levers of the row's own profile (inspectionEra.js): a lever added after the record never re-decides its attempts
  // (v80's extra file proof, v82's search past Anime Tosho's row, v83's picker and listing-verifier identity fixes, v95's kind word
  // that is no name). Every profile
  // without the flag recorded without the lever.
  {
    const eraProfile = VERIFIED_DELIVERY_PROFILES[row?.benchmarkPolicy?.profileVersion]
    setInspectionEra({ extraFileProof: eraProfile?.extraFileProof === true, catalogPackSearch: eraProfile?.catalogPackSearch === true,
      identityFixes: eraProfile?.identityFixes === true, kindWordNoName: eraProfile?.kindWordNoName === true })
  }
  const beforeCounts = { ...summary.counts }
  // Releases this row's replayed walk refused as private-tracker-only (hosts only), for its report row.
  /** @type {any[] | null} */
  let rowPrivatelyAvailable = null
  // True once this row's delivery walk replayed with no issue: only then are its recorded attempts the
  // report's own finding, and only then may they put the row in the POSSIBLY INACCURATE bucket.
  let rowWalkConfirmed = false
  try {
  const rank = Number(entry.malRank)
  const band = rankBand(rank)
  summary.byRank[band] ||= {
    eligible: 0,
    selected: 0,
    certified: 0,
    noSelection: 0,
    unprovenSourceFailures: 0,
    nyaaExistenceUnconfirmed: 0,
    unprovenMetadataFailures: 0
  }
  if (!row) {
    summary.integrity.missingProbeIds.push(id)
    continue
  }
  if (!strictRunManifest.manifest?.fingerprint || row.runManifestFingerprint !== strictRunManifest.manifest.fingerprint) {
    summary.integrity.runManifestRowMismatchIds.push(id)
  }
  if (Number(row.id) !== id) summary.integrity.rowIdMismatchIds.push(id)
  if (strictReexecution && strictRowReexecutable(row)) {
    const reexecutionIssues = strictReexecutionIssues(row, strictReexecution.rows[String(id)])
    if (reexecutionIssues.length) {
      summary.integrity.strictReexecutionMismatchIds.push(id)
      summary.integrity.strictReexecutionIssues[String(id)] = reexecutionIssues
    }
  }
  const libraryExclusion = exclusionStatus(entry)
  const rowExclusion = exclusionStatus(row)
  if (libraryExclusion !== rowExclusion) summary.integrity.exclusionMismatchIds.push(id)
  if (row.benchmarkScope !== BENCHMARK_SCOPE) summary.integrity.scopeMismatchIds.push(id)

  const policyIssues = strictAutograbPolicyIssues(row.benchmarkPolicy)
  if (!policyIssues.length) {
    if (!isSha256(manifestPolicySha256) || row.benchmarkPolicy.policySha256 !== manifestPolicySha256) {
      policyIssues.push('policy_differs_from_run_manifest')
    } else if (canonicalPolicySha256 == null) {
      canonicalPolicySha256 = row.benchmarkPolicy.policySha256
      summary.run.policySha256 = canonicalPolicySha256
    } else if (canonicalPolicySha256 !== row.benchmarkPolicy.policySha256) {
      policyIssues.push('policy_differs_from_corpus_canonical_profile')
    }
  }
  // The corpus alias index behind the relation-proven standalone-extra rule was retired: the
  // app, the probe runner and this replay all verify without it. A probe claiming it was
  // recorded under that index cannot be replayed under the same rules, so it never certifies.
  if (Object.hasOwn(row, 'standaloneExtraIndexSha256')) policyIssues.push('standalone_extra_index_retired')
  if (policyIssues.length) {
    summary.integrity.strictPolicyMismatchIds.push(id)
    summary.integrity.strictPolicyIssues[String(id)] = policyIssues
  }

  // The frozen MAL corpus owns exclusions. Lifecycle exclusions and formats unsupported by
  // the production queue are named partitions, so none can silently improve pick coverage.
  if (libraryExclusion) {
    const excludedIssues = strictExcludedProbeIssues(row, entry, libraryExclusion, manifestRuntimeClock)
    if (excludedIssues.length) {
      summary.integrity.excludedProbeInvalidIds.push(id)
      summary.integrity.excludedProbeIssues[String(id)] = excludedIssues
    }
    summary.counts.excluded++
    if (libraryExclusion === 'not_yet_released') summary.counts.excludedNotYetReleased++
    else if (libraryExclusion === 'cancelled') summary.counts.excludedCancelled++
    else if (libraryExclusion === 'unsupported_format_music') summary.counts.excludedUnsupportedMusic++
    continue
  }

  const sourceHealthReplay = strictSearchSourceHealthReplay(row.strictReplay?.transport)
  const legacyRemovedHosts = legacyRemovedHostUse(row)
  if (legacyRemovedHosts.asked) summary.diagnostics.legacyRemovedHostIds.push(id)
  if (legacyRemovedHosts.selected) summary.diagnostics.legacyRemovedHostSelectionIds.push(id)
  const legacyRemovedRoutes = legacyRemovedRouteUse(row)
  if (legacyRemovedRoutes.asked) summary.diagnostics.legacyRemovedRouteIds.push(id)
  if (legacyRemovedRoutes.selected) summary.diagnostics.legacyRemovedRouteSelectionIds.push(id)
  const sourceFailureDeclared = row.status === 'unproven_source_failure'
  // Transport v11: a request that ran out of patience (in the run or outside it) leaves the row
  // undecided, and so does the shared cascade's `nyaa_unavailable` (a nyaa search the transport
  // did not get served, so nothing was picked). Either must be filed as a retryable source hole,
  // never certified or counted as a miss (`answerDrivenUndecidedRowIssues`).
  const requestDeferred = transportIsAnswerDriven(row.strictReplay?.transport?.version) &&
    answerDrivenRowDeferred(row.strictReplay.transport)
  for (const issue of answerDrivenUndecidedRowIssues(row)) {
    summary.integrity.sourceHealthMismatchIds.push(id)
    summary.integrity.strictReplayIssues[String(id)] = [
      ...(summary.integrity.strictReplayIssues[String(id)] || []), issue
    ]
  }
  const deliveryHealth = await sourceDeliveryHealth(sourceHealthReplay.sourceHealth, row.productionSelection,
    { torrentPayload: udpTorrentPayload(args.dir, row.productionSelection?.selectedFileVerification),
      listingZerosRemeasured: profileConfirmsListingZeros(row.productionSelection?.policy) })
  const degradedDelivery = !sourceHealthReplay.issues.length && !sourceFailureDeclared &&
    ['all_content_verified_selection_v5', 'all_content_verified_selection_v6', 'all_content_verified_selection_v7', 'all_content_verified_selection_v8', 'all_content_verified_selection_v9', 'all_content_verified_selection_v10', 'all_content_verified_selection_v11', 'all_content_verified_selection_v12', 'all_content_verified_selection_v13', 'all_content_verified_selection_v14', 'all_content_verified_selection_v15', 'all_content_verified_selection_v16', 'all_content_verified_selection_v17', 'all_content_verified_selection_v18', 'all_content_verified_selection_v23', 'all_content_verified_selection_v24', 'all_content_verified_selection_v28', 'all_content_verified_selection_v30', 'all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v35', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v36', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64', 'all_content_verified_selection_v65', 'all_content_verified_selection_v66', 'all_content_verified_selection_v67', 'all_content_verified_selection_v69', 'all_content_verified_selection_v68', 'all_content_verified_selection_v73', 'all_content_verified_selection_v74', 'all_content_verified_selection_v75', 'all_content_verified_selection_v76', 'all_content_verified_selection_v77', 'all_content_verified_selection_v80', 'all_content_verified_selection_v78', 'all_content_verified_selection_v79', 'all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v83', 'all_content_verified_selection_v92', 'all_content_verified_selection_v84', 'all_content_verified_selection_v91', 'all_content_verified_selection_v90', 'all_content_verified_selection_v82', 'all_content_verified_selection_v89', 'all_content_verified_selection_v87', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98'].includes(row.benchmarkPolicy?.profileVersion) &&
    !requestDeferred && deliveryHealth.verdict === 'optional_source_degraded' && sameJson(row.productionSelection?.sourceDeliveryHealth, deliveryHealth)
  // v5 inspects available candidates even when discovery is incomplete. Unsuccessful
  // attempts remain deferred, but must pass the same independent replay as a delivery.
  const deferredDelivery = !sourceHealthReplay.issues.length && sourceFailureDeclared &&
    sourceHealthReplay.verdict === 'unproven' && ['all_content_verified_selection_v5', 'all_content_verified_selection_v6', 'all_content_verified_selection_v7', 'all_content_verified_selection_v8', 'all_content_verified_selection_v9', 'all_content_verified_selection_v10', 'all_content_verified_selection_v11', 'all_content_verified_selection_v12', 'all_content_verified_selection_v13', 'all_content_verified_selection_v14', 'all_content_verified_selection_v15', 'all_content_verified_selection_v16', 'all_content_verified_selection_v17', 'all_content_verified_selection_v18', 'all_content_verified_selection_v23', 'all_content_verified_selection_v24', 'all_content_verified_selection_v28', 'all_content_verified_selection_v30', 'all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v35', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v36', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64', 'all_content_verified_selection_v65', 'all_content_verified_selection_v66', 'all_content_verified_selection_v67', 'all_content_verified_selection_v69', 'all_content_verified_selection_v68', 'all_content_verified_selection_v73', 'all_content_verified_selection_v74', 'all_content_verified_selection_v75', 'all_content_verified_selection_v76', 'all_content_verified_selection_v77', 'all_content_verified_selection_v80', 'all_content_verified_selection_v78', 'all_content_verified_selection_v79', 'all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v83', 'all_content_verified_selection_v92', 'all_content_verified_selection_v84', 'all_content_verified_selection_v91', 'all_content_verified_selection_v90', 'all_content_verified_selection_v82', 'all_content_verified_selection_v89', 'all_content_verified_selection_v87', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98'].includes(row.benchmarkPolicy?.profileVersion) &&
    row.productionSelection?.ok === false && isRecord(row.productionSelection?.deliverySelection) &&
    deliveryHealth.verdict === 'unproven' && sameJson(row.productionSelection.sourceDeliveryHealth, deliveryHealth)
  // Deletion safety (v9): nyaa could not confirm the chosen torrent, so production delivered
  // nothing and retries next poll. The probe files it as a retryable source hole; the walk
  // itself is still replayed below, and only a walk that really ended unconfirmed qualifies.
  // When the search sources were not healthy either, the row carries the same recorded
  // delivery-health receipt `deferredDelivery` is bound to, and it must match the replay.
  // v17: so does the NZB fallback's own deletion check (an NZB nyaa could not vouch for), after a walk or a cascade that
  // delivered nothing; its recorded screen is replayed below and must end there.
  const existenceDeferred = !sourceHealthReplay.issues.length && sourceFailureDeclared &&
    profileNyaaExistence(row.benchmarkPolicy?.profileVersion) && row.productionSelection?.ok === false &&
    ((isRecord(row.productionSelection?.deliverySelection) &&
      row.productionSelection.deliverySelection.reason === NYAA_EXISTENCE_UNCONFIRMED_REASON) ||
      (usenetFallbackProfile(row.benchmarkPolicy?.profileVersion) && usenetFallbackUnconfirmed(row.productionSelection?.usenetFallback))) &&
    (sourceHealthReplay.verdict === 'healthy' ||
      (deliveryHealth.verdict === 'unproven' && sameJson(row.productionSelection.sourceDeliveryHealth, deliveryHealth)))
  const metadataFailureDeclared = row.status === RETRYABLE_METADATA_FAILURE_STATUS
  if (sourceHealthReplay.issues.length) {
    summary.integrity.sourceHealthMismatchIds.push(id)
    summary.integrity.strictReplayIssues[String(id)] = [
      ...(summary.integrity.strictReplayIssues[String(id)] || []),
      ...sourceHealthReplay.issues
    ]
  }
  if (!degradedDelivery && (sourceHealthReplay.verdict !== 'healthy' || sourceFailureDeclared || sourceHealthReplay.issues.length)) {
    if (!deferredDelivery && !existenceDeferred && !requestDeferred && row.productionSelection?.deliverySelection?.attempts?.length) {
      summary.integrity.sourceHealthMismatchIds.push(id)
      summary.integrity.strictReplayIssues[String(id)] = [
        ...(summary.integrity.strictReplayIssues[String(id)] || []), 'delivery_attempts_after_unproven_source'
      ]
    }
    // An outage does not excuse a malformed trace. Validate the transport before
    // keeping this row outside matcher denominators, just as for completed searches.
    const transportIssues = [
      ...strictTransportTraceIssues(row.strictReplay?.transport, id, row.benchmarkPolicy?.profileVersion ?? null),
      ...strictTorznabTargetIssues(row.strictReplay?.transport, row.targetSnapshot)
    ]
    const runtimeInputIssues = strictRuntimeInputTraceIssues(row.strictReplay?.transport)
    if (transportIssues.length) summary.integrity.strictReplayTransportMismatchIds.push(id)
    if (runtimeInputIssues.length) summary.integrity.strictReplayRuntimeInputMismatchIds.push(id)
    if (transportIssues.length || runtimeInputIssues.length) {
      summary.integrity.strictReplayIssues[String(id)] = [...new Set([
        ...(summary.integrity.strictReplayIssues[String(id)] || []), ...transportIssues, ...runtimeInputIssues
      ])]
    }
    if ((sourceHealthReplay.verdict === 'unproven' || existenceDeferred || requestDeferred) && sourceFailureDeclared && !sourceHealthReplay.issues.length &&
        !transportIssues.length && !runtimeInputIssues.length) {
      // A walk nyaa could not vouch for is its own retryable hole (`nyaa_existence_unconfirmed`),
      // not a search-source timeout: with healthy sources it is filed only there. When the
      // search sources failed too, the row is both.
      if (existenceDeferred) {
        summary.integrity.nyaaExistenceUnconfirmedIds.push(id)
        summary.counts.nyaaExistenceUnconfirmed++
        summary.byRank[band].nyaaExistenceUnconfirmed++
      }
      if (sourceHealthReplay.verdict === 'unproven' || (requestDeferred && !existenceDeferred)) {
        summary.integrity.unprovenSourceFailureIds.push(id)
        summary.counts.unprovenSourceFailures++
        summary.byRank[band].unprovenSourceFailures++
      }
    } else if (!summary.integrity.sourceHealthMismatchIds.includes(id)) {
      summary.integrity.sourceHealthMismatchIds.push(id)
    }
    // An outage is a retryable corpus hole, not an AutoGrab miss or selection. Keep it out
    // of every truthful matcher denominator and keep the report NOT READY until it recovers.
    if (!deferredDelivery && !existenceDeferred) continue
  }

  if (metadataFailureDeclared) {
    // Unlike a source outage, the cascade and its selected candidate are still measured.
    // Keep them in the diagnostic denominator, but name the retryable file-proof hole and
    // refuse certification until a later checkpoint attempt obtains immutable metadata.
    summary.integrity.unprovenMetadataFailureIds.push(id)
    summary.counts.unprovenMetadataFailures++
    summary.byRank[band].unprovenMetadataFailures++
  }

  if (!deferredDelivery && !existenceDeferred) {
    summary.counts.eligible++
    summary.byRank[band].eligible++
  }
  const target = row.targetSnapshot
  const selection = row.productionSelection
  const verifiedDeliveryProfile = Object.hasOwn(VERIFIED_DELIVERY_PROFILES, row.benchmarkPolicy?.profileVersion)
  const initialSelection = verifiedDeliveryProfile ? initialDeliverySelection(selection, row.strictReplay) : selection
  let effectiveTarget = target
  // The target the cascade picked on (`cascadeSearchTarget`); the walk and the NZB fallback run on `effectiveTarget`.
  let searchTarget = target
  const targetEvidenceReplay = target ? replayStepSync('target_evidence', () => replayTargetEvidence(target, entry, {
    shortTitleYearsSource: args.requireCurrentSource
      ? currentSourceProvenance.manifest?.sources?.shortTitleYears || null
      : null,
    aliasOwnership
  })) : null
  if (!target) summary.integrity.missingTargetSnapshotIds.push(id)
  else if (Number(target.anilistId) !== id || Number(target.nextEpisode) !== Number(row.episode)) {
    summary.integrity.targetSnapshotMismatchIds.push(id)
  }
  if (!Array.isArray(target?.rawSearchTitles) || target.rawSearchTitles.length === 0) {
    summary.integrity.missingRawIdentityIds.push(id)
  }
  if (targetEvidenceReplay) recordTargetEvidenceIssues(summary, id, targetEvidenceReplay)
  const targetRuntimeClockIssues = strictTargetRuntimeClockIssues(target, manifestRuntimeClock)
  if (targetRuntimeClockIssues.length) {
    summary.integrity.strictReplayRuntimeClockMismatchIds.push(id)
    summary.integrity.strictReplayIssues[String(id)] = [
      ...(summary.integrity.strictReplayIssues[String(id)] || []),
      ...targetRuntimeClockIssues
    ]
  }

  const selectionShapeValid = isRecord(selection) &&
    selection.picker === STRICT_CASCADE_PICKER &&
    supportedStrictProfile(selection.policy) && selection.policy === row.benchmarkPolicy?.profileVersion &&
    (verifiedDeliveryProfile ? isRecord(selection.deliverySelection) || selection.ok === false && selection.selected == null : selection.deliverySelection == null)
  if (!selectionShapeValid) summary.integrity.missingSelectionIds.push(id)

  if (!isRecord(row.strictReplay)) {
    summary.integrity.missingStrictReplayIds.push(id)
  } else {
    const replayIssues = replayStepSync('cascade_replay', () => strictCascadeReplayIssues(row.strictReplay, initialSelection, id, manifestRuntimeClock))
    if (replayIssues.cascade.length) {
      summary.integrity.strictReplayCascadeMismatchIds.push(id)
      summary.integrity.strictReplayIssues[String(id)] = replayIssues.cascade
    }
    // v9: every Torznab request must be the one the app makes for this target.
    const transportIssues = [...replayIssues.transport, ...strictTorznabTargetIssues(row.strictReplay.transport, target)]
    if (transportIssues.length) {
      if (!summary.integrity.strictReplayTransportMismatchIds.includes(id)) summary.integrity.strictReplayTransportMismatchIds.push(id)
      const existing = summary.integrity.strictReplayIssues[String(id)] || []
      summary.integrity.strictReplayIssues[String(id)] = [...new Set([...existing, ...transportIssues])]
    }
    if (replayIssues.runtimeInputs.length) {
      summary.integrity.strictReplayRuntimeInputMismatchIds.push(id)
      const existing = summary.integrity.strictReplayIssues[String(id)] || []
      summary.integrity.strictReplayIssues[String(id)] = [...existing, ...replayIssues.runtimeInputs]
    }
    if (replayIssues.runtimeCache.length) {
      summary.integrity.strictReplayRuntimeCacheMismatchIds.push(id)
      const existing = summary.integrity.strictReplayIssues[String(id)] || []
      summary.integrity.strictReplayIssues[String(id)] = [...existing, ...replayIssues.runtimeCache]
    }
    if (replayIssues.runtimeClock.length) {
      if (!summary.integrity.strictReplayRuntimeClockMismatchIds.includes(id)) {
        summary.integrity.strictReplayRuntimeClockMismatchIds.push(id)
      }
      const existing = summary.integrity.strictReplayIssues[String(id)] || []
      summary.integrity.strictReplayIssues[String(id)] = [...existing, ...replayIssues.runtimeClock]
    }
    const runtimeArtifactIssues = replayStepSync('runtime_cache_artifact', () => strictRuntimeCacheArtifactIssues(
      row.strictReplay,
      strictRelationsArtifact,
      strictRelationsArtifactContext
    ))
    if (runtimeArtifactIssues.length) {
      if (!summary.integrity.strictReplayRuntimeCacheMismatchIds.includes(id)) {
        summary.integrity.strictReplayRuntimeCacheMismatchIds.push(id)
      }
      const existing = summary.integrity.strictReplayIssues[String(id)] || []
      summary.integrity.strictReplayIssues[String(id)] = [...existing, ...runtimeArtifactIssues]
    }
    if (replayIssues.candidatePoolTrace.length) {
      summary.integrity.strictReplayCandidatePoolTraceMismatchIds.push(id)
      const existing = summary.integrity.strictReplayIssues[String(id)] || []
      summary.integrity.strictReplayIssues[String(id)] = [...existing, ...replayIssues.candidatePoolTrace]
    }
    const targetMutationReplay = strictTargetMutationReplay(row.strictReplay, target)
    effectiveTarget = targetMutationReplay.effectiveTarget
    searchTarget = cascadeSearchTarget(effectiveTarget, targetEvidenceReplay?.expected)
    if (targetMutationReplay.issues.length) {
      summary.integrity.strictReplayTargetMutationMismatchIds.push(id)
      const existing = summary.integrity.strictReplayIssues[String(id)] || []
      summary.integrity.strictReplayIssues[String(id)] = [...existing, ...targetMutationReplay.issues]
    }
  }

  if (
    !target ||
    !selectionShapeValid ||
    policyIssues.length ||
    targetEvidenceReplay?.kinds?.length > 0 ||
    Number(target.anilistId) !== id ||
    Number(target.nextEpisode) !== Number(row.episode) ||
    row.benchmarkScope !== BENCHMARK_SCOPE ||
    !isRecord(row.strictReplay) ||
    summary.integrity.strictReplayIssues[String(id)]?.length
  ) continue

  if (selection.ok !== true && selection.ok !== false) {
    summary.integrity.selectionReplayMismatchIds.push(id)
    continue
  }
  const pool = row.strictReplay.cascade.candidatePool
  // The transport run closes before delivery retries. Their tracker receipts use
  // the explicit post-cascade GET boundary and are validated when replaying each
  // picker; they cannot appear in the earlier cascade transport trace.
  const scrapeTraceIssues = await validateBenchmarkSeederTrace(row.strictReplay.transport,
    [...(row.strictReplay.cascade.debug?.waveEGate?.seederScrapes || []),
      ...(row.strictReplay.cascade.pick?.seederScrapes || [])], selection.policy)
  if (scrapeTraceIssues.length) {
    summary.integrity.strictPickerReplayMismatchIds.push(id)
    summary.integrity.strictPickerReplayIssues[String(id)] = scrapeTraceIssues
    continue
  }
  if (selection.ok &&
      (!Number.isInteger(selection.selectedCandidateIndex) ||
       selection.selectedCandidateIndex < 0 ||
       selection.selectedCandidateIndex >= pool.length)) {
    summary.integrity.selectionPickerTraceMismatchIds.push(id)
    continue
  }
  // Bind the stored production outcome to its own picker explanation before doing an
  // independent replay. Otherwise a forged `pick.winner` can be self-consistent with the
  // cascade trace yet only show up as a vague replay mismatch later.
  if (selection.ok && !await pickerSelectionTraceMatches(selection)) {
    summary.integrity.selectionPickerTraceMismatchIds.push(id)
    continue
  }
  const initialSeederReceipts = VERIFIED_DELIVERY_PROFILES[selection.policy]?.seederScrapes
    ? row.strictReplay.cascade.pick?.seederScrapes || []
    : null
  const pickerReplay = await replayStep('picker', () => replayStrictPicker(pool, searchTarget, initialSelection, {
    relationsArtifact: strictRelationsArtifact.artifact,
    curatedSizeSnapshot: row.strictReplay.runtimeCache.curatedSize.snapshot
  }, initialSeederReceipts, null, null, profileOversizeFallback(selection.policy), true, profileConfirmsListingZeros(selection.policy),
  profilePickerSize(selection.policy)))
  if (pickerReplay.kind !== 'ok') {
    const ids = pickerReplay.kind === 'unproven'
      ? summary.integrity.strictPickerReplayUnprovenIds
      : summary.integrity.strictPickerReplayMismatchIds
    ids.push(id)
    summary.integrity.strictPickerReplayIssues[String(id)] = pickerReplay.issues
    continue
  }
  // v17: the NZB fallback after a walk (or a cascade) that delivered nothing, replayed and certified from its record. Files the row
  // and returns 'integrity' (replay refused), 'certified' (PASS via Usenet), 'deferred' (a retryable hole: nothing counted) or 'none'.
  const fileUsenetFallback = async (/** @type {string | null} */ holdReason) => {
    const usenet = await replayStep('usenet_fallback', () => replayRowUsenetFallback(row, selection, effectiveTarget, {
      relationsArtifact: strictRelationsArtifact.artifact,
      curatedSizeSnapshot: row.strictReplay.runtimeCache.curatedSize.snapshot
    }, pickerReplay, holdReason))
    if (usenet.issues.length) {
      summary.integrity.strictPickerReplayMismatchIds.push(id)
      summary.integrity.strictPickerReplayIssues[String(id)] = usenet.issues
      return 'integrity'
    }
    if (!usenet.certification || deferredDelivery || existenceDeferred) return usenet.certification ? 'deferred' : 'none'
    if (usenet.certification.verdict === 'certified') {
      summary.counts.selected++
      summary.byRank[band].selected++
      summary.counts.certifiedSelections++
      summary.counts.certifiedUsenetSelections++
      summary.byRank[band].certified++
      return 'certified'
    }
    if (usenet.certification.verdict === 'refused') summary.counts.usenetDeliveryUnproven++
    return 'none'
  }
  // v65: a verified delivery nobody could count is followed by the fallback, which a post its files prove replaces it with.
  const unknownSwarmFollowed = selection.ok && VERIFIED_DELIVERY_PROFILES[selection.policy]?.unknownSwarmUsenet === true &&
    selection.deliverySelection?.reason === 'verified_delivery_availability_unknown'
  if (selection.ok && Object.hasOwn(selection, 'usenetFallback') && !unknownSwarmFollowed) {
    // A delivered torrent is never followed, let alone replaced, by an NZB.
    summary.integrity.strictPickerReplayMismatchIds.push(id)
    summary.integrity.strictPickerReplayIssues[String(id)] = ['usenet_fallback_after_delivery']
    continue
  }
  const finalInspection = {}
  if (verifiedDeliveryProfile && selection.deliverySelection) {
    /** @type {{ records: any[], held: () => boolean, seenAt: string | null }} */
    const privateOut = { records: [], held: () => false, seenAt: typeof row.probedAt === 'string' ? row.probedAt : null }
    // The walk also fills `finalInspection` and `privateOut`; a worker sends those with its issues.
    const walk = await replayStep('delivery_walk', async () => {
      const issues = await replayVerifiedDeliverySelection(selection, row.strictReplay, effectiveTarget, {
        relationsArtifact: strictRelationsArtifact.artifact,
        curatedSizeSnapshot: row.strictReplay.runtimeCache.curatedSize.snapshot
      }, args.dir, pickerReplay, finalInspection, privateOut, searchTarget)
      return { issues, finalInspection: Object.hasOwn(finalInspection, 'value') ? [finalInspection.value] : [],
        privateRecords: privateOut.records, held: privateOut.held(), holdReason: privateOut.holdReason?.() ?? null }
    })
    if (replayingFromWorkers()) {
      if (walk.finalInspection.length) finalInspection.value = walk.finalInspection[0]
      privateOut.records = walk.privateRecords
      privateOut.held = () => walk.held
    }
    const deliveryIssues = walk.issues
    if (deliveryIssues.length) {
      summary.integrity.strictPickerReplayMismatchIds.push(id)
      summary.integrity.strictPickerReplayIssues[String(id)] = deliveryIssues
      continue
    }
    if (privateOut.records.length) rowPrivatelyAvailable = privateOut.records
    rowWalkConfirmed = true
    // v65: the unmeasured torrent's fallback must have run; a post it delivered is the row's (certified: PASS via Usenet, else no
    // pass), and with none the torrent is scored below as before.
    if (unknownSwarmFollowed) {
      if (!Object.hasOwn(selection, 'usenetFallback')) {
        summary.integrity.strictPickerReplayMismatchIds.push(id)
        summary.integrity.strictPickerReplayIssues[String(id)] = ['usenet_fallback_record_missing']
        continue
      }
      const replaced = selection.usenetFallback?.screen?.ok === true
      const usenet = await fileUsenetFallback(walk.holdReason ?? null)
      if (usenet === 'integrity' || usenet === 'certified') continue
      if (replaced) {
        if (usenet === 'deferred') continue
        summary.counts.noSelection++
        summary.byRank[band].noSelection++
        continue
      }
    }
    if (!selection.ok) {
      const usenet = await fileUsenetFallback(walk.holdReason ?? null)
      if (usenet === 'integrity' || usenet === 'certified') continue
      if (deferredDelivery || existenceDeferred) continue
      // An unconfirmed existence check is never a miss: filed as one, the row is mislabelled.
      if (selection.deliverySelection?.reason === NYAA_EXISTENCE_UNCONFIRMED_REASON) {
        summary.integrity.selectionReplayMismatchIds.push(id)
        continue
      }
      // Its own verdict category when the only acceptable releases were private-tracker-only:
      // the production rule over the replayed walk (its ledger's reason and attempts, the records
      // rebuilt above, and the replay's own size-band hold).
      if (privateTrackerOnlyOutcome({ ok: false, reason: selection.deliverySelection.reason, attempts: selection.deliverySelection.attempts,
        privatelyAvailable: privateOut.records, sizeBandHold: privateOut.held() ? 'held' : null })) summary.counts.privateTrackerOnly++
      summary.counts.noSelection++
      summary.byRank[band].noSelection++
      continue
    }
  }
  if (!selection.ok) {
    if (selection.selected != null || selection.selectedFileVerification != null || selection.verification != null) {
      summary.integrity.selectionReplayMismatchIds.push(id)
      continue
    }
    // v17: the cascade picked no torrent; its NZB fallback ran with the cascade's own ending.
    const usenet = verifiedDeliveryProfile ? await fileUsenetFallback(null) : 'none'
    if (usenet !== 'none') continue
    summary.counts.noSelection++
    summary.byRank[band].noSelection++
    continue
  }

  const selected = selection.selected
  if (!isRecord(selected) || normalizedPickerKind(selected.kind) !== 'torrent' || !String(selected.infoHash || '').trim()) {
    summary.integrity.selectedWithoutTorrentIds.push(id)
    continue
  }
  // Count the production cascade's claimed pick before operational/file proof gates. The
  // distinction is important: an unproven Node-only finality is still a pick observed in the
  // replay, just not one this report is allowed to certify.
  summary.counts.selected++
  summary.byRank[band].selected++
  const operationalFinality = selection.operationalFinality
  // Missing source measurements are not zero-seeder measurements. Production performs a
  // tracker scrape for null here. Only the versioned profile with validated raw tracker
  // evidence can establish finality for those candidates; older receipts stay unproven.
  let selectedSeeders = selected.seeders == null ? null : Number(selected.seeders)
  const fileRecord = selection.selectedFileVerification
  let trackerMeasured = false
  // From v12 a listing zero the picker re-measured live is delivered on that receipt: only a
  // count above zero from it stands in for the listing's zero.
  const remeasuredZero = selectedSeeders === 0 && profileConfirmsListingZeros(selection.policy)
  if ((selectedSeeders == null || remeasuredZero) && VERIFIED_DELIVERY_PROFILES[selection.policy]?.seederScrapes && fileRecord?.seederScrape) {
    const receipt = fileRecord.seederScrape
    const measurement = await validateSeederScrapeReceipt(receipt, receipt.hashes,
      { torrentPayload: udpTorrentPayload(args.dir, fileRecord) })
    const hash = String(selected.infoHash || '').toLowerCase()
    if (measurement.ok && measurement.counts.has(hash) &&
        ((!torrentBoundReceipt(receipt) && !remeasuredZero) || measurement.counts.get(hash) > 0)) {
      selectedSeeders = measurement.counts.get(hash)
      trackerMeasured = true
    }
  }
  const metadataProofRetryable = selectedMetadataFailureIsTransient(fileRecord)
  if (metadataFailureDeclared !== metadataProofRetryable) {
    summary.integrity.metadataFailureStatusMismatchIds.push(id)
  }
  // No count from the listing or any tracker: a peer-seed-v1 receipt (a peer holding every piece of the selected files),
  // re-derived here from its raw peer bytes against the saved torrent, is the live swarm's proof.
  let peerMeasured = false
  if (selectedSeeders == null && fileRecord?.peerSeed) {
    const torrentPayload = udpTorrentPayload(args.dir, fileRecord, { peerSeed: true })
    const peers = torrentPayload ? await peerSeedAvailability(fileRecord.peerSeed, selected.infoHash, torrentPayload, fileRecord.deliverySelectedFileIndexes) : null
    if (peers?.status === 'measured_live') {
      selectedSeeders = peers.seeders
      peerMeasured = true
    }
  }
  const finalityVerdict = peerMeasured ? 'verified_peer_seed' : trackerMeasured ? 'verified_tracker_seeders' : 'verified_measured_seeders'
  const finalityReason = peerMeasured ? 'peer_held_selected_pieces' : trackerMeasured ? 'tracker_measured_live_seeders' : 'source_measured_live_seeders'
  const operationalFinalityVerified = !(
    operationalFinality?.verdict !== finalityVerdict ||
    operationalFinality?.reason !== finalityReason ||
    !(Number.isFinite(selectedSeeders) && selectedSeeders > 0) ||
    Number(operationalFinality?.seeders) !== selectedSeeders
  )
  if (!operationalFinalityVerified) {
    summary.integrity.selectedOperationalFinalityUnprovenIds.push(id)
    summary.counts.selectedOperationalFinalityUnproven++
  } else summary.counts.selectedAvailabilityVerified++
  const selectedIndex = Number(selection.selectedCandidateIndex)
  const selectedPoolRow = Array.isArray(pool) && Number.isInteger(selectedIndex) ? pool[selectedIndex] : null
  // The harness serialises an exact v2 picker input beside the selected output. This closes
  // the gap left by a title/hash-only selection record: a selected file proof cannot be
  // attributed to a pool row that carried different trust, size, provider-hint, or merge
  // metadata than the one the production picker actually saw.
  if (!sameJson(selected.strictCandidateInput, selectedPoolRow) ||
      strictCandidatePoolRowIssues(selected.strictCandidateInput).length ||
      !selectedOutputMatchesStrictInput(selected, selectedPoolRow)) {
    summary.integrity.selectionPickerTraceMismatchIds.push(id)
    continue
  }
  const selectionReplay = verifyBenchmarkCandidate(selected, effectiveTarget)
  if (!sameVerificationEvidence(selection.verification, selectionReplay)) {
    summary.integrity.selectionReplayMismatchIds.push(id)
    continue
  }
  if (!await pickerSelectionTraceMatches(selection)) {
    summary.integrity.selectionPickerTraceMismatchIds.push(id)
    continue
  }

  if (selectionReplay.verdict === 'verified') summary.counts.selectedTitleVerified++
  else if (selectionReplay.verdict === 'contradicted') summary.counts.selectedTitleContradicted++
  else summary.counts.selectedTitleAmbiguous++

  if (!isRecord(fileRecord)) {
    summary.integrity.missingSelectedFileVerificationIds.push(id)
    continue
  }
  const postCascadeTransportIssues = selectedPostCascadeTransportIssues(
    fileRecord,
    selected,
    effectiveTarget,
    row.strictReplay
  )
  if (postCascadeTransportIssues.length) {
    summary.integrity.selectedPostCascadeTransportInvalidIds.push(id)
  }
  const metadataResolverIssues = selectedMetadataResolverIssues(fileRecord, selected, args.dir)
  if (metadataResolverIssues.length) {
    summary.integrity.selectedMetadataResolverInvalidIds.push(id)
  }
  if (!fileRecord.manifest || selection.selectedFileManifestAvailable !== true) {
    summary.integrity.selectedFileManifestUnavailableIds.push(id)
    summary.counts.selectedFileUnavailable++
    continue
  }
  const manifestSha256 = sha256(JSON.stringify(fileRecord.manifest))
  if (fileRecord.manifestSha256 !== manifestSha256) {
    summary.integrity.selectedFileManifestHashMismatchIds.push(id)
    continue
  }
  if (fileRecord.fetchStatus !== 'fetched' || !String(fileRecord.source || '').trim()) {
    summary.integrity.selectedFileTransportMismatchIds.push(id)
    continue
  }
  const validatedInspection = finalInspection.value?.inputKey && finalInspection.value.inputKey === jsonSha256([selected, effectiveTarget, fileRecord])
    ? finalInspection.value : null
  const evidenceReplay = validatedInspection?.evidence || await replayStep('torrent_evidence', () => replayTorrentEvidence(args.dir, fileRecord))
  if (!evidenceReplay.ok) {
    const issueList = {
      missing: summary.integrity.missingSelectedTorrentEvidenceIds,
      path_invalid: summary.integrity.selectedTorrentEvidencePathInvalidIds,
      missing_file: summary.integrity.selectedTorrentEvidenceMissingIds,
      hash_mismatch: summary.integrity.selectedTorrentEvidenceHashMismatchIds,
      size_mismatch: summary.integrity.selectedTorrentEvidenceSizeMismatchIds,
      parse_failure: summary.integrity.selectedTorrentEvidenceParseFailureIds,
      manifest_mismatch: summary.integrity.selectedTorrentEvidenceManifestMismatchIds
    }[evidenceReplay.issue]
    if (issueList) issueList.push(id)
    else summary.integrity.selectedTorrentEvidenceParseFailureIds.push(id)
    continue
  }
  const catalogReference = fileRecord.catalogReference ?? null
  const { item: inspectedItem, issues: listingIssues } = replayInspectedCandidate(fileRecord, selected, row.strictReplay.cascade.candidatePool)
  if (listingIssues.length) {
    summary.integrity.selectedFileVerificationReplayMismatchIds.push(id)
    continue
  }
  const replayedInspection = validatedInspection ? null
    : replayStepSync('file_inspection', () => manifestInspection(inspectedItem, effectiveTarget, fileRecord.manifest, { catalogReference }))
  if (catalogReference && !catalogReceiptValid(catalogReference, inspectedItem, effectiveTarget, fileRecord.manifest,
    validatedInspection?.ordinaryProof || replayedInspection.ordinaryProof)) {
    summary.integrity.selectedFileVerificationReplayMismatchIds.push(id)
    continue
  }
  if (!validRuntimeOwnershipCatalogReceipt(fileRecord, inspectedItem, effectiveTarget)) {
    summary.integrity.selectedFileVerificationReplayMismatchIds.push(id)
    continue
  }
  const durationReference = fileRecord.durationReference ?? null
  if (!validatedInspection && durationReference && !durationReceiptValid(durationReference, inspectedItem, effectiveTarget, fileRecord.manifest,
    replayedInspection.verification, replayedInspection.delivery.selectedFileIndexes)) {
    summary.integrity.selectedFileVerificationReplayMismatchIds.push(id)
    continue
  }
  const delivery = validatedInspection?.delivery || replayedInspection.delivery
  if (
    !sameJson(fileRecord.deliveryPlan, delivery.deliveryPlan) ||
    !sameJson(fileRecord.deliverySelectedFileIndexes, delivery.selectedFileIndexes) ||
    fileRecord.deliveryWholePackFallback !== delivery.wholePackFallback
  ) {
    summary.integrity.selectedFileDeliveryPlanMismatchIds.push(id)
    continue
  }
  if (
    fileRecord.deliveryUsedFileIndexHint !== !!delivery.usedFileIndexHint ||
    (fileRecord.deliveryFileIndexHintStatus ?? null) !== (delivery.fileIndexHintStatus ?? null)
  ) {
    summary.integrity.selectedFileDeliveryHintMismatchIds.push(id)
    continue
  }
  const fileReplay = validatedInspection?.proof ||
    applyDurationVeto(replayedInspection.verification, durationReference, inspectedItem, effectiveTarget, fileRecord.manifest, delivery.selectedFileIndexes)
  if (!sameVerificationEvidence(fileRecord.verification, fileReplay)) {
    summary.integrity.selectedFileVerificationReplayMismatchIds.push(id)
    continue
  }
  const torrentSafetyIssues = torrentSafetyEvidenceIssues(fileReplay.torrentSafety)
  if (torrentSafetyIssues.length) {
    summary.integrity.selectedTorrentSafetyEvidenceInvalidIds.push(id)
    continue
  }
  if (fileReplay.torrentSafety.verdict === 'rejected') {
    // This is deliberately separate from the title/file oracle's general contradiction
    // count. It tells an operator that the raw torrent was vetoed because *some* file in
    // the immutable manifest is unsafe, even when the selected media file looked correct.
    summary.integrity.selectedTorrentSafetyRejectedIds.push(id)
    summary.counts.selectedTorrentSafetyRejected++
    if (fileReplay.verdict !== 'contradicted') {
      summary.integrity.selectedTorrentSafetyEvidenceInvalidIds.push(id)
    }
    continue
  }
  if (fileReplay.torrentSafety.verdict === 'unavailable' && fileReplay.verdict === 'verified') {
    summary.integrity.selectedTorrentSafetyEvidenceInvalidIds.push(id)
    continue
  }
  // Keep the raw file/manifest diagnostics visible even when the resolver or its explicit
  // post-cascade boundary is malformed, but never turn that otherwise-valid file replay
  // into a certified selection. This preserves the distinction between missing proof and
  // a bad resolver ledger without opening a certification path through either failure.
  if (postCascadeTransportIssues.length || metadataResolverIssues.length) continue
  if (fileReplay.verdict === 'verified') {
    summary.counts.selectedFileManifestVerified++
    const runtimeMapping = replayStepSync('runtime_file_mapping', () => replaySeasonalRuntimeFileMapping(selected, effectiveTarget, fileRecord.manifest, delivery,
      fileRecord.runtimeOwnershipCatalogReference ?? catalogReference))
    if (!runtimeMapping.ok) {
      // The metadata/filename oracle and worker placement answer different questions. A
      // verified release remains a verified picker result even if the worker cannot establish
      // one unique local target→file association; expose that as a diagnostic only.
      summary.diagnostics.runtimeFileMappingUnprovenIds.push(id)
      summary.diagnostics.runtimeFileMappingIssues[String(id)] = runtimeMapping.issues
      summary.counts.selectedRuntimeFileMappingUnproven++
    }
  }
  if (fileReplay.verdict === 'verified') {
    summary.counts.selectedFileVerified++
    if (operationalFinalityVerified) {
      summary.counts.certifiedSelections++
      summary.byRank[band].certified++
      if (degradedDelivery) summary.counts.optionalSourceDegraded++
    }
  } else if (fileReplay.verdict === 'contradicted') {
    summary.counts.selectedFileContradicted++
  } else if (fileReplay.verdict === 'unavailable') {
    summary.counts.selectedFileUnavailable++
  } else {
    summary.counts.selectedFileAmbiguous++
  }
  if (fileRecord.deliveryWholePackFallback) summary.counts.selectedFileWholePackFallback++
  } finally {
    const delta = Object.fromEntries(Object.entries(summary.counts).filter(([key, value]) => value !== beforeCounts[key]).map(([key, value]) => [key, value - beforeCounts[key]]))
    const issues = Object.entries(summary.integrity).filter(([key, value]) => key.endsWith('Ids') && Array.isArray(value) && value.includes(id)).map(([key]) => key)
    // Binary verdict beside the legacy independentVerdict: the report is final, so a source
    // or metadata hole here is NOT PASS (retries spent), never RETRYING. This runs in the
    // row's `finally`, so it must never throw over the row's own integrity handling: a probe
    // the verdict cannot read is NOT PASS integrity_issue and keeps the report NOT READY.
    let binary
    try {
      binary = reportRowVerdict({ delta, issues, probe: row, libraryExclusion: exclusionStatus(entry) })
    } catch {
      if (!summary.integrity.verdictComputationFailureIds.includes(id)) summary.integrity.verdictComputationFailureIds.push(id)
      issues.push('verdictComputationFailureIds')
      binary = notPassVerdict('integrity_issue')
    }
    if (row?.strictReplay?.transport?.responseStore?.mode === 'pinned') pinnedReplayRows++
    // Probed again after the main pass because a magnet swarm did not answer (scripts/strict-transient-retry.mjs).
    const transientRetry = reportTransientRetry(row)
    // Counted beside NOT PASS, never as PASS: releases the walk refused only for lack of proof. Read
    // only from a walk the replay confirmed: a walk it refused (an integrity issue) proves nothing.
    let possiblyInaccurate = []
    if (binary.state === 'NOT_PASS' && rowWalkConfirmed) {
      try { possiblyInaccurate = possiblyInaccurateCandidates(row) } catch { possiblyInaccurate = [] }
    }
    summary.rows.push({ id, format: entry.format, status: row?.status || 'missing', counts: delta, issues,
      independentVerdict: delta.certifiedSelections ? 'verified' : delta.excluded ? 'excluded' : delta.noSelection ? 'no_selection' : 'unproven',
      verdict: binary.state,
      verdictReason: binary.reason,
      verdictGroup: binary.group,
      notPassReason: binary.state === 'NOT_PASS' ? binary.reason : null,
      ...(rowPrivatelyAvailable ? { privatelyAvailable: rowPrivatelyAvailable } : {}),
      ...(possiblyInaccurate.length ? { possiblyInaccurate } : {}),
      ...(transientRetry ? { transientRetry } : {}) })
    reportProgress('replaying', { completed: summary.rows.length, total: reportEntries.length, id }, summary.rows.length % 25 === 0)
  }
}
}

summary.metrics = {
  // Keep each denominator beside its numerator. These answer distinct questions and must not
  // be collapsed into one headline percentage.
  malSourceMappingCoverage: libraryMalRows == null ? null : rate(entries.length, libraryMalRows),
  malSourceAccountability: libraryMalRows == null ? null : rate(summary.library.accountedMalRows, libraryMalRows),
  eligibleTargetCoverage: rate(summary.counts.eligible, libraryMalRows ?? entries.length),
  eligibleMappedTargetCoverage: rate(summary.counts.eligible, reportEntries.length),
  stressProfileSelectionCoverage: rate(summary.counts.selected, summary.counts.eligible),
  noSelectionCoverage: rate(summary.counts.noSelection, summary.counts.eligible),
  // A certified pick is a production cascade selection whose hash-pinned torrent metadata
  // and selected filenames independently match the frozen episode-one target.
  certifiedPickCoverage: rate(summary.counts.certifiedSelections, summary.counts.eligible),
  certifiedSelectionPrecision: rate(summary.counts.certifiedSelections, summary.counts.selected)
}

// The binary headline (scripts/benchmark-verdict.mjs): PASS / reachable. MAL rows with no
// library entry are unreachable (unmapped) only when this report covers the whole library.
const reportVerdictHeadline = rowsVerdictHeadline(summary.rows, {
  unmapped: libraryMalRows != null && reportEntries.length === entries.length
    ? (summary.library.noEquivalentMalRows || 0) + (summary.library.ambiguousMalRows || 0)
    : 0
})
summary.metrics.passOfReachable = rate(reportVerdictHeadline.pass, reportVerdictHeadline.reachable)
summary.unreachable = reportVerdictHeadline.unreachable
summary.verdicts = {
  version: reportVerdictHeadline.version,
  // The labelled with-index number (`--with-release-index`): counts hash-proof deliveries the app cannot make yet.
  withIndex: RELEASE_INDEX_MODE === 'with_index',
  pass: reportVerdictHeadline.pass,
  // v17: PASS rows delivered over Usenet, inside `pass`.
  passViaUsenet: reportVerdictHeadline.passViaUsenet,
  notPass: reportVerdictHeadline.notPass,
  reachable: reportVerdictHeadline.reachable,
  unreachableTotal: reportVerdictHeadline.unreachableTotal,
  unmappedMalRows: reportVerdictHeadline.unreachable.unmapped || 0,
  notPassByGroup: reportVerdictHeadline.notPassByGroup,
  // Inside `notPass`: shows where a release reached the walk and was refused only for lack of proof.
  possiblyInaccurate: reportVerdictHeadline.possiblyInaccurate,
  possiblyInaccurateByGroup: reportVerdictHeadline.possiblyInaccurateByGroup
}
// Rows probed again at the end of the run because a magnet swarm did not answer, and how many of them PASS.
const transientRetryRows = summary.rows.filter(row => row.transientRetry)
summary.transientRetry = { retried: transientRetryRows.length, passOnRetry: transientRetryRows.filter(row => row.verdict === 'PASS').length,
  ids: transientRetryRows.map(row => row.id) }
// The possibly-inaccurate shows, each with the group it stays in and the releases that put it here.
summary.possiblyInaccurateShows = summary.rows.filter(row => row.possiblyInaccurate?.length)
  .map(row => ({ id: row.id, format: row.format, verdictGroup: row.verdictGroup, notPassReason: row.notPassReason,
    candidates: row.possiblyInaccurate }))

summary.run.allPickerSelectionsFileManifestVerified =
  summary.counts.selectedFileManifestVerified === summary.counts.selected
summary.run.allPickerSelectionsRuntimeFileMappingVerified =
  summary.counts.selectedRuntimeFileMappingUnproven === 0 &&
  summary.counts.selectedFileVerified === summary.counts.selected

const integrityFailures =
  summary.integrity.librarySchemaMismatch ||
  summary.integrity.invalidLibraryEntryIndexes.length > 0 ||
  summary.integrity.duplicateLibraryIds.length > 0 ||
  summary.integrity.libraryTypedRelationIssueIds.length > 0 ||
  summary.integrity.libraryCertifiedInputIssueIds.length > 0 ||
  summary.integrity.libraryUniverseIssues.length > 0 ||
  summary.integrity.libraryUserListIssues.length > 0 ||
  summary.integrity.runManifestIssues.length > 0 ||
  summary.integrity.missingProbeIds.length > 0 ||
  summary.integrity.outOfCorpusProbeIds.length > 0 ||
  summary.integrity.malformedProbeFiles.length > 0 ||
  summary.integrity.rowIdMismatchIds.length > 0 ||
  summary.integrity.exclusionMismatchIds.length > 0 ||
  summary.integrity.excludedProbeInvalidIds.length > 0 ||
  summary.integrity.missingTargetSnapshotIds.length > 0 ||
  summary.integrity.targetSnapshotMismatchIds.length > 0 ||
  summary.integrity.missingRawIdentityIds.length > 0 ||
  summary.integrity.missingTargetEvidenceIds.length > 0 ||
  summary.integrity.malformedTargetEvidenceIds.length > 0 ||
  summary.integrity.targetEvidenceDigestMismatchIds.length > 0 ||
  summary.integrity.targetIdentityEvidenceMismatchIds.length > 0 ||
  summary.integrity.targetEpisodeEvidenceMismatchIds.length > 0 ||
  summary.integrity.targetParentEvidenceMismatchIds.length > 0 ||
  summary.integrity.missingSelectionIds.length > 0 ||
  summary.integrity.strictPolicyMismatchIds.length > 0 ||
  summary.integrity.missingStrictReplayIds.length > 0 ||
  summary.integrity.strictReplayCascadeMismatchIds.length > 0 ||
  summary.integrity.strictReplayTransportMismatchIds.length > 0 ||
  summary.integrity.strictReplayRuntimeInputMismatchIds.length > 0 ||
  summary.integrity.strictReplayRuntimeCacheMismatchIds.length > 0 ||
  summary.integrity.strictReplayRuntimeClockMismatchIds.length > 0 ||
  summary.integrity.strictRelationsArtifactIssues.length > 0 ||
  summary.integrity.strictReplayCandidatePoolTraceMismatchIds.length > 0 ||
  summary.integrity.strictReexecutionMismatchIds.length > 0 ||
  summary.integrity.sourceHealthMismatchIds.length > 0 ||
  summary.integrity.unprovenSourceFailureIds.length > 0 ||
  summary.integrity.nyaaExistenceUnconfirmedIds.length > 0 ||
  summary.integrity.unprovenMetadataFailureIds.length > 0 ||
  summary.integrity.metadataFailureStatusMismatchIds.length > 0 ||
  summary.integrity.strictReplayTargetMutationMismatchIds.length > 0 ||
  summary.integrity.strictPickerReplayMismatchIds.length > 0 ||
  summary.integrity.strictPickerReplayUnprovenIds.length > 0 ||
  summary.integrity.selectionReplayMismatchIds.length > 0 ||
  summary.integrity.selectionPickerTraceMismatchIds.length > 0 ||
  summary.integrity.selectedOperationalFinalityUnprovenIds.length > 0 ||
  summary.integrity.selectedWithoutTorrentIds.length > 0 ||
  summary.integrity.missingSelectedFileVerificationIds.length > 0 ||
  summary.integrity.selectedFileManifestUnavailableIds.length > 0 ||
  summary.integrity.selectedFileManifestHashMismatchIds.length > 0 ||
  summary.integrity.missingSelectedTorrentEvidenceIds.length > 0 ||
  summary.integrity.selectedTorrentEvidencePathInvalidIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceMissingIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceHashMismatchIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceSizeMismatchIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceParseFailureIds.length > 0 ||
  summary.integrity.selectedTorrentEvidenceManifestMismatchIds.length > 0 ||
  summary.integrity.selectedFileDeliveryPlanMismatchIds.length > 0 ||
  summary.integrity.selectedFileDeliveryHintMismatchIds.length > 0 ||
  summary.integrity.selectedFileVerificationReplayMismatchIds.length > 0 ||
  summary.integrity.selectedFileTransportMismatchIds.length > 0 ||
  summary.integrity.selectedMetadataResolverInvalidIds.length > 0 ||
  summary.integrity.selectedPostCascadeTransportInvalidIds.length > 0 ||
  summary.integrity.selectedTorrentSafetyEvidenceInvalidIds.length > 0 ||
  summary.integrity.selectedTorrentSafetyRejectedIds.length > 0 ||
  summary.integrity.currentSourceProvenanceIssues.length > 0 ||
  summary.integrity.runManifestRowMismatchIds.length > 0 ||
  summary.integrity.scopeMismatchIds.length > 0 ||
  summary.integrity.verdictComputationFailureIds.length > 0
const truthFailures =
  summary.counts.selectedFileAmbiguous > 0 ||
  summary.counts.selectedFileContradicted > 0 ||
  summary.counts.selectedFileUnavailable > 0 ||
  !summary.run.allPickerSelectionsFileManifestVerified
summary.frozenEvidenceReady = !integrityFailures && !truthFailures
// A with-index number counts hash-proof deliveries the app cannot make, so it never certifies.
summary.strictReady = summary.frozenEvidenceReady && !args.allowStaleSource && RELEASE_INDEX_MODE !== 'with_index'

const encodedSummary = JSON.stringify(summary, null, 2)
// Deterministic fault injection used only by benchmark-report-selftest: simulate a
// non-cooperating writer after computation so the final seal check cannot regress silently.
if (process.env.SHIRU_REPORT_SELFTEST_MUTATE_BEFORE_PUBLISH === '1') {
  const firstProbe = fs.readdirSync(args.dir).sort().find((name) => /^probe-\d+\.json$/i.test(name))
  if (!firstProbe) throw new Error('report_seal_selftest_probe_missing')
  fs.appendFileSync(path.join(args.dir, firstProbe), ' ')
}
reportProgress('final_input_validation', { completed: summary.rows.length, total: reportEntries.length }, true)
assertReportInputsUnchanged(initialCorpusSeal, args.dir, libraryPath, args.out, reportLockReceipts)
reportProgress('validated', { completed: summary.rows.length, total: reportEntries.length }, true)

const line = (label, value) => console.log(`${label.padEnd(34)} ${value}`)
const formattedRate = (metric) => `${metric.numerator}/${metric.denominator} (${metric.pct == null ? 'N/A' : `${metric.pct}%`})`
console.log('Shiru episode-one serial picker catalog-stress verification')
line('corpus', summary.corpus)
line('library', `${summary.library.entries} entries · sha256 ${summary.library.sha256.slice(0, 12)}`)
line('library schema', summary.library.schemaVersion || 'MISSING')
if (summary.library.malRows != null) {
  line('MAL source universe', `${summary.library.malRows} unique ranked rows`)
  if (summary.library.expectedMalRows != null) line('required MAL source rows', summary.library.expectedMalRows)
  line('MAL source accountability', `${summary.library.mappedMalRows} mapped + ${summary.library.noEquivalentMalRows} no equivalent + ${summary.library.ambiguousMalRows} ambiguous = ${summary.library.accountedMalRows}`)
  line('MAL accountability coverage', formattedRate(summary.metrics.malSourceAccountability))
  line('MAL source mapping coverage', formattedRate(summary.metrics.malSourceMappingCoverage))
}
if (summary.library.malUserListSource) {
  const digest = summary.library.malUserListRowsSha256
  line('MAL user-list ledger', `${summary.library.malUserListSource} · sha256 ${digest ? digest.slice(0, 12) : 'MISSING'}`)
}
line('scope', summary.run.scope || 'MISSING')
line('delivery scope', summary.run.deliveryScope || 'MISSING')
line('stress-profile digest', summary.run.policySha256 || 'MISSING')
line('pinned relations artifact', summary.run.relationsArtifactSha256 || 'MISSING')
line('runtime clock', summary.run.runtimeClock ? `${summary.run.runtimeClock.airingTimeZone} · ${summary.run.runtimeClock.airingLocalDate}` : 'MISSING')
line('source freshness', summary.run.sourceFreshnessMode)
line('corpus write lease', summary.run.benchmarkRunLockPresent ? 'benchmark_run_lock_present' : 'sealed')
line('mapped target entries', summary.counts.total)
line('excluded mapped targets', summary.counts.excluded)
line('  not yet released', summary.counts.excludedNotYetReleased)
line('  cancelled', summary.counts.excludedCancelled)
line('  unsupported format MUSIC', summary.counts.excludedUnsupportedMusic)
line('retryable source-failure rows', summary.counts.unprovenSourceFailures)
line('retryable nyaa existence-unconfirmed rows', summary.counts.nyaaExistenceUnconfirmed)
line('retryable metadata-failure rows', summary.counts.unprovenMetadataFailures)
line('rows retried after a silent magnet swarm', `${summary.transientRetry.retried} (PASS on retry ${summary.transientRetry.passOnRetry})`)
line('eligible target coverage', formattedRate(summary.metrics.eligibleTargetCoverage))
line('eligible mapped-target coverage', formattedRate(summary.metrics.eligibleMappedTargetCoverage))
line('stress-profile selection coverage', formattedRate(summary.metrics.stressProfileSelectionCoverage))
line('no-selection coverage', formattedRate(summary.metrics.noSelectionCoverage))
line('certified pick coverage', formattedRate(summary.metrics.certifiedPickCoverage))
// v17: certified picks delivered over Usenet (inside the certified picks above), and Usenet deliveries the replay could not certify.
line('  of which PASS via Usenet', summary.counts.certifiedUsenetSelections)
line('uncertified Usenet deliveries', summary.counts.usenetDeliveryUnproven)
line('certified selection precision', formattedRate(summary.metrics.certifiedSelectionPrecision))
line('unproven selected file proofs', summary.counts.selectedFileAmbiguous)
line('contradicted selected file proofs', summary.counts.selectedFileContradicted)
line('unavailable selected file proofs', summary.counts.selectedFileUnavailable)
line('runtime placement diagnostics', summary.counts.selectedRuntimeFileMappingUnproven)
if (summary.diagnostics.legacyRemovedHostIds.length) {
  // Legacy corpora only: recorded while Tokyo Toshokan was still a source.
  line('legacy removed-host rows', `${summary.diagnostics.legacyRemovedHostIds.length} asked · ${summary.diagnostics.legacyRemovedHostSelectionIds.length} delivered its release`)
}
if (summary.diagnostics.legacyRemovedRouteIds.length) {
  // Legacy corpora only: recorded while the `.org` archive was still asked. Its share of a
  // delivered Anime Tosho release is not recorded, so those rows are counted as possible.
  line('legacy removed-route rows (.org archive)', `${summary.diagnostics.legacyRemovedRouteIds.length} asked · ${summary.diagnostics.legacyRemovedRouteSelectionIds.length} delivered an Anime Tosho release it may have supplied`)
}
line('unsafe torrent manifests', summary.counts.selectedTorrentSafetyRejected)
line('unproven operational finality', summary.counts.selectedOperationalFinalityUnproven)
line('whole-pack selected fallbacks', summary.counts.selectedFileWholePackFallback)
line('missing probe rows', summary.integrity.missingProbeIds.length)
line('out-of-corpus probe rows', summary.integrity.outOfCorpusProbeIds.length)
line('invalid excluded probe rows', summary.integrity.excludedProbeInvalidIds.length)
line('run-manifest failures', summary.integrity.runManifestIssues.length + summary.integrity.runManifestRowMismatchIds.length)
line('strict policy failures', summary.integrity.strictPolicyMismatchIds.length)
line('cascade replay failures', summary.integrity.missingStrictReplayIds.length + summary.integrity.strictReplayCascadeMismatchIds.length)
line('transport trace failures', summary.integrity.strictReplayTransportMismatchIds.length)
line('runtime-input trace failures', summary.integrity.strictReplayRuntimeInputMismatchIds.length)
line('runtime-cache isolation failures', summary.integrity.strictReplayRuntimeCacheMismatchIds.length)
line('runtime-clock replay failures', summary.integrity.strictReplayRuntimeClockMismatchIds.length)
line('relations-artifact failures', summary.integrity.strictRelationsArtifactIssues.length)
line('candidate-pool trace failures', summary.integrity.strictReplayCandidatePoolTraceMismatchIds.length)
line('offline re-execution failures', `${summary.integrity.strictReexecutionMismatchIds.length} (${summary.run.strictReexecution.mode}, ${summary.run.strictReexecution.rows} rows)`)
line('source-health receipt failures', summary.integrity.sourceHealthMismatchIds.length)
line('metadata retry-status failures', summary.integrity.metadataFailureStatusMismatchIds.length)
line('target-mutation trace failures', summary.integrity.strictReplayTargetMutationMismatchIds.length)
line('production picker replay failures', summary.integrity.strictPickerReplayMismatchIds.length)
line('production picker replay unproven', summary.integrity.strictPickerReplayUnprovenIds.length)
line('metadata resolver trace failures', summary.integrity.selectedMetadataResolverInvalidIds.length)
line('post-cascade transport failures', summary.integrity.selectedPostCascadeTransportInvalidIds.length)
line('library input-schema failures', Number(summary.integrity.librarySchemaMismatch) + summary.integrity.libraryTypedRelationIssueIds.length + summary.integrity.libraryCertifiedInputIssueIds.length + summary.integrity.libraryUniverseIssues.length + summary.integrity.libraryUserListIssues.length)
line(
  'target-source evidence failures',
  summary.integrity.missingTargetEvidenceIds.length +
    summary.integrity.malformedTargetEvidenceIds.length +
    summary.integrity.targetEvidenceDigestMismatchIds.length +
    summary.integrity.targetIdentityEvidenceMismatchIds.length +
    summary.integrity.targetEpisodeEvidenceMismatchIds.length +
    summary.integrity.targetParentEvidenceMismatchIds.length
)
line('file-proof replay mismatches', summary.integrity.selectedFileVerificationReplayMismatchIds.length)
line(
  'file-proof readiness failures',
  summary.integrity.selectedOperationalFinalityUnprovenIds.length +
    summary.integrity.selectedWithoutTorrentIds.length +
    summary.integrity.missingSelectedFileVerificationIds.length +
    summary.integrity.selectedFileManifestUnavailableIds.length +
    summary.integrity.selectedFileManifestHashMismatchIds.length +
    summary.integrity.missingSelectedTorrentEvidenceIds.length +
    summary.integrity.selectedTorrentEvidencePathInvalidIds.length +
    summary.integrity.selectedTorrentEvidenceMissingIds.length +
    summary.integrity.selectedTorrentEvidenceHashMismatchIds.length +
    summary.integrity.selectedTorrentEvidenceSizeMismatchIds.length +
    summary.integrity.selectedTorrentEvidenceParseFailureIds.length +
    summary.integrity.selectedTorrentEvidenceManifestMismatchIds.length +
    summary.integrity.selectedFileDeliveryPlanMismatchIds.length +
    summary.integrity.selectedFileDeliveryHintMismatchIds.length +
    summary.integrity.selectedFileVerificationReplayMismatchIds.length +
    summary.integrity.selectedFileTransportMismatchIds.length +
    summary.integrity.selectedMetadataResolverInvalidIds.length +
    summary.integrity.selectedPostCascadeTransportInvalidIds.length +
    summary.integrity.selectedTorrentSafetyEvidenceInvalidIds.length +
    summary.integrity.selectedTorrentSafetyRejectedIds.length
)
// Binary headline, printed in addition to (never instead of) strict certification. The
// exit code below stays tied to strictReady.
const releaseIndexLine = releaseIndexModeLine(RELEASE_INDEX_MODE)
if (releaseIndexLine) console.log(releaseIndexLine)
for (const headlineLine of formatHeadline(reportVerdictHeadline, { compact: true })) {
  console.log(RELEASE_INDEX_MODE === 'with_index' ? `with index: ${headlineLine}` : headlineLine)
}
summary.pinnedReplay = summary.run.responseStore?.mode === 'pinned' || pinnedReplayRows > 0
if (summary.pinnedReplay) summary.run.pinnedReplayRows = pinnedReplayRows
if (summary.run.responseStore) {
  const store = summary.run.responseStore
  console.log(`response store: ${store.mode}${store.reuseFrom ? ` reusing ${store.reuseFrom}` : ''}` +
    `${store.maxResponseAgeMs != null ? ` (answers at most ${store.maxResponseAgeMs} ms old)` : ''}`)
}
console.log(`strict certification: ${summary.strictReady ? 'READY' : 'NOT READY'}${summary.strictReady && summary.pinnedReplay ? ' (PINNED REPLAY)' : ''}`)
if (summary.pinnedReplay) {
  console.log('Pinned replay: every answer, nyaa existence and tracker seeders included, was reused from the response store of another run. It reproduces that run; it is not a live certificate of what exists or is seeded now.')
}
if (!summary.strictReady) {
  if (args.allowStaleSource && summary.frozenEvidenceReady) {
    console.log('Historical diagnostic only: the frozen evidence is internally ready, but source freshness was explicitly waived, so this is not a current-production certificate.')
  } else {
    console.log('Do not call this a verified catalog-stress picker result. Resolve every provenance, release/file-identity, ambiguity, and contradiction failure first.')
  }
} else {
  console.log('This certifies the shipped serial picker and selected-file identity only for the frozen synthetic episode-one catalog-stress workload. It does not certify live queue eligibility, schedules, user settings, decoded media bytes, a completed download, worker placement, a shared swarm, or unattended daily behavior.')
}

if (args.out) atomicWriteJson(args.out, encodedSummary)
if (!summary.strictReady) process.exitCode = 2
releaseReportLeases()
