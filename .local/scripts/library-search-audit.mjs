/**
 * Library TV torrent-search audit probe harness.
 *
 * Evidence tool for the agentic fix loop (plan: library_search_audit).
 * Diagnosis and code changes stay agent-owned — this script only probes.
 *
 * Uses the same parseReleaseTitle / anitomyscript path as the Electron app.
 * Node needs the anitomyscript register hook (WASM ESM glue expects require):
 *
 * Usage (from repo root):
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --export
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --export-years 2020-now
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --export-years 2020-now --non-tv --probe-all
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --export-years 2020-now --non-tv --include-music --probe-all
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --reset --probe-all
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --probe-next
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --probe-id 154745
 *   node --import ./scripts/shiru-node-hooks.mjs ./.local/scripts/library-search-audit.mjs --status
 *
 * Auth: AL_TOKEN / ANILIST_TOKEN env, or downloads/library-search-audit/.al-token
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { classifyProbeGates } from './probe-gates.mjs'
import { addVerdict, emptyVerdictTally, formatHeadline, formatResultLine, retryingVerdict, verdictHeadline } from '../../scripts/benchmark-verdict.mjs'
import { sourceDeliveryHealth } from '../../electron/src/main/seasonal/providerHealth.js'
import { benchmarkSubsetPath, loadBenchmarkSubset, scopedBenchmarkLibrary, compactCatalogRecord } from '../../scripts/benchmark-scope.mjs'
import { readTargetedScope, assertTargetedProbeIds } from '../../scripts/benchmark-targeted-scope.mjs'
import '../../scripts/windows-fs-retry.mjs'
import { fetchSeederScrape, seederScrapeRequestUrls, validateSeederScrapeReceipt, OPENTRACKR_SCRAPE_VERSION, ANNOUNCE_SCRAPE_VERSION,
  DEFAULT_CLIENT_SCRAPE_TRACKERS, PUBLIC_SCRAPE_TRACKERS, normalizeAnnounceUrl, validateAnnounceScrapeReceipt,
  privateTrackerOnly, seederAvailability, announceScrapeTrackers, announceScrapeUrl, decodeScrapeCounts, PUBLIC_SCRAPE_MAX_HASHES } from '../../common/modules/seasonal/grab/seederScrape.js'
import { hydrateSeeders } from '../../common/modules/seasonal/grab/hydrateSeeders.js'
import { fetchAnnounceScrape, fetchPublicScrape, nativeScrapeGet, udpExchange } from '../../client/lib/announceScrape.js'
import { fetchPeerSeedReceipt } from '../../client/lib/peerSeedProbe.js'
import { PEER_SEED_VERSION, peerSeedAvailability, validatePeerSeedReceipt } from '../../common/modules/seasonal/grab/peerSeed.js'
import dns from 'node:dns'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Node polyfills for grab modules that touch browser globals
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(String(k), String(v)) },
    removeItem: (k) => { store.delete(String(k)) },
    clear: () => store.clear()
  }
}

if (!process.env.SHIRU_ANITOMYSCRIPT_URL) {
  console.error('Missing anitomyscript Node hook. Re-run with:')
  console.error('  node --import ./scripts/register-anitomyscript.mjs --experimental-default-type=module scripts/library-search-audit.mjs …')
  process.exit(1)
}

const {
  collectTitleSources,
  expandTitleVariants,
  titlesFromAniMappings,
  stripSeasonWords,
  seasonOrdinalLabel,
  isLatinSearchable,
  foldAlnum,
  isCompoundSuffixStem,
  localeTitleKeys,
  nativeTitlesFor
} = await import('../../common/modules/seasonal/grab/titleNormalize.js')
// Refuse to run in an environment that returns empty instead of failing — see
// harness-selfcheck.mjs. A probe that starts is one whose environment is sound.
const { assertHarnessReady } = await import('./harness-selfcheck.mjs')
// Check the runtime locally. Each real cascade already records source health; unrelated
// live canaries add network dependencies to checkpoint inspection and offline selftests.
await assertHarnessReady({ skipNetwork: true })

// Bound as a namespace too: the audit harness lifts `buildTarget` beside its own `EPISODE_MAPPING` namespace import.
const EPISODE_MAPPING = await import('../../common/modules/seasonal/grab/episodeMapping.js')
const { absoluteFromMappings, extrasParentMedia, mappedEpisodeFromMappings, ownEpisodeRenumbering, allowedSearchEpisodes, resolveAbsoluteEpisodeForTarget, resolveExtrasParentSeasonHint, resolveSeasonHint, resolveTvSlotEpisodeForTarget, priorPartOffset, targetCalendarFacts } = EPISODE_MAPPING
const { parseEpisodeField } = await import('../../common/modules/seasonal/grab/episodeField.js')
// Size and upload date are real terms in the shipped score (`sizeEfficiency: 14`,
// `freshness: 5`), and nyaa supplies both on every row. The ledger used to drop them, so
// anything replaying it — the benchmark browser, any offline re-rank — scored every
// candidate 0 for size and 0 for freshness and could not reproduce the app's own order.
const { sizeToBytes } = await import('../../common/modules/seasonal/grab/rankCandidates.js')
const { episodesCovered } = await import('../../common/modules/seasonal/grab/sortEngine.js')
const { flattenUserLists } = await import('../../common/modules/library/lists.js')
const { animetoshoRows, mapAnimetoshoRow } = await import('../../electron/src/main/seasonal/animetoshoParse.js')
const {
  BENCHMARK_FILE_VERIFIER_VERSION,
  BENCHMARK_TARGET_BUILDER_VERSION,
  BENCHMARK_TORRENT_EVIDENCE_VERSION,
  aliasOwnershipIndex,
  aliasOwnersFor,
  benchmarkRelatedTitleSnapshot,
  listAliasOwnershipIndex,
  snapshotMediaIds,
  verifyBenchmarkCandidate,
  verifyBenchmarkTorrentManifest
} = await import('../../common/modules/seasonal/grab/benchmarkVerifier.js')
const { default: parseTorrent } = await import('parse-torrent')
const { DEFAULT_SEASONAL } = await import('../../common/modules/seasonal/defaults.js')
const { expectedInfoHashMagnet } = await import('../../common/modules/seasonal/grab/torrentPayload.js')
const { defaults: appDefaults } = await import('../../common/modules/util.js')
// Strict benchmarks must execute the real production cascade. `bridge.js` captures
// `window.seasonal` when it loads, so install the bounded Node IPC adapter *before*
// importing cascadeSearch. The adapter records only HTTP response hashes/metadata; it never
// opens a swarm or fetches media content.
const {
  createStrictShowContext,
  currentStrictShow,
  forbidStandaloneStrictContext,
  installStrictShowFacades,
  runInStrictShow,
  standaloneStrictContextAllowed,
  strictShowContext
} = await import('../../scripts/strict-show-context.mjs')
const {
  createStrictAutoGrabTransport,
  isUnansweredOutcome,
  strictSearchSourceHealth
} = await import('./strict-autograb-transport.mjs')
const { STRICT_UNANSWERED_WINDOWS, answerDrivenRowDeferred, isServedRetryableStatus, SERVED_RETRY_POLICY,
  STRICT_TRACKER_ATTEMPT_MS: STRICT_TRACKER_ATTEMPT_CAP_MS } = await import('../../scripts/strict-transport-v11.mjs')
const {
  STRICT_REEXECUTION_VERSION,
  announceScrapeStoreRequest,
  announceScrapeStoreBody,
  magnetMetadataStoreRequest,
  createReplayAnswerStore,
  createReplayPacingClock,
  strictReplayPlan,
  strictReexecutionSummary,
  strictRowReexecutable
} = await import('../../scripts/strict-replay.mjs')
const { prepareTransientRetry, readTransientRetryPlan, transientRetryLabel } = await import('../../scripts/strict-transient-retry.mjs')
globalThis.window ??= globalThis
// R6: the strict report re-executes rows in a separate process of this script
// (`--strict-replay-probes`). That process never reaches the network: every request is served
// what its row recorded (scripts/strict-replay.mjs), and anything else lands here and is noted.
const STRICT_REPLAY_PROCESS = process.argv.slice(2).includes('--strict-replay-probes')
/**
 * The answer store this process's probes use (R5): the run's store, or the replay-only store of
 * a re-execution. Also holds the answers that are not HTTP exchanges (R7).
 * @type {any}
 */
let strictAnswerStore = null
const strictReplayBlockedNetwork = async (input, init) => {
  const url = typeof input === 'string' ? input : String(input?.url || input || '')
  strictAnswerStore?.noteMiss?.({ url, method: String(init?.method || input?.method || 'GET').toUpperCase() })
  throw Object.assign(new Error('strict_replay_network_blocked'), { servedRetryable: false })
}
if (STRICT_REPLAY_PROCESS) globalThis.fetch = strictReplayBlockedNetwork
/** The run's per-host pacer (R5), shared by every show's transport; set with the store (`useStrictAnswerStore`). */
let strictHostPacer = null
/**
 * Whether this process is re-executing rows (R6): its answer store is the replay-only one, so
 * every request is served what its row recorded and none reaches a host. The probe's own
 * request-spacing waits (the cascade's serial start gaps, the metadata slot and retry delays, the
 * scrape batch gap) then run on a virtual clock (scripts/strict-replay.mjs
 * `createReplayPacingClock`): they space nothing and decide nothing (R3), so they would only cost
 * wall time. A probe (live or pinned) always waits them in real time.
 */
const strictReplayPacing = () => strictAnswerStore?.replayOnly === true
// Transport v11 (answer-driven): every probe request is retried until served, nyaa.si is never
// answered by NyaaCacheV2, no host deadline or breaker decides a request, and a request that
// runs out of patience defers its row (scripts/strict-transport-v11.mjs).
//
// C1 (SPEC-CONCURRENCY.md): every show gets its own transport (its own run, trace, request ids,
// out-of-run log and route proofs), created when its probe starts and held in its AsyncLocalStorage
// context (scripts/strict-show-context.mjs). They all reach the network through the raw fetch
// captured here, before the facades replace globalThis.fetch, and share the run's answer store,
// host pacer, in-flight claims and run-id sequence.
const strictRawFetch = STRICT_REPLAY_PROCESS ? strictReplayBlockedNetwork : globalThis.fetch
const strictStoreInflight = new Map()
let strictRunSequence = 0
/**
 * C2 (SPEC-CONCURRENCY.md), benchmark only and opt-in (`--egress-pool`): the run's egress pool
 * (`./strict-egress.mjs`, loaded only then), the cross-run `.torrent` store and the whole SeaDex
 * listing (`--seadex-whole-db`, implied by the pool). Without the flags all three stay null and
 * every show transport is exactly the direct one.
 */
let strictEgress = null
let strictTorrentCache = null
let strictSeadexDatabase = null
/** @param {number | string | null} [showId] the show's AniList id (its egress binding) */
function createStrictShowTransport (showId = null) {
  const id = Number(showId)
  return createStrictAutoGrabTransport({ deterministic: true, fetchImpl: strictRawFetch, rawFetchImpl: strictRawFetch,
    storeInflight: strictStoreInflight, nextRunNumber: () => ++strictRunSequence,
    ...(strictAnswerStore ? { responseStore: strictAnswerStore, hostPacer: strictHostPacer } : {}),
    ...(strictEgress && Number.isSafeInteger(id) && id > 0 ? { egress: strictEgress.forShow(id) } : {}),
    ...(strictTorrentCache ? { torrentCache: strictTorrentCache } : {}),
    ...(strictSeadexDatabase ? { seadexDatabase: strictSeadexDatabase } : {}) })
}
const { settings: strictNodeAppSettings } = await import('@/modules/settings.js')
/** The process's settings value, which each show starts from (cascadeSearch reads adult/Usenet routing from it). */
const strictProcessAppSettings = strictNodeAppSettings.value
// The standalone context is this process outside any show (selftests, single-entry diagnostics).
// The probe scan forbids it before its first show (`forbidStandaloneStrictContext`).
const strictStandaloneShow = createStrictShowContext({ id: 'standalone', transport: createStrictShowTransport(), standalone: true })
installStrictShowFacades({ windowTarget: globalThis.window, settingsStore: strictNodeAppSettings, standaloneContext: strictStandaloneShow })
/** The current show's transport (each property read resolves the show; outside one, the standalone transport or a loud error). */
const strictAutoGrabTransport = new Proxy(Object.create(null), {
  get: (_target, key) => currentStrictShow('transport').transport[key],
  set: (_target, key, value) => {
    currentStrictShow('transport').transport[key] = value
    return true
  }
})
/** The current show's own out-of-run GET (v11: retried until served), before any selftest swaps it. */
const strictServedOutOfRunFetch = () => currentStrictShow('transport').servedOutOfRunFetch
/**
 * Run `operation` as show `id` (a fresh context: its own transport, module state, storage and
 * settings value), unless a show is already current (the caller's own context, e.g. the scan's).
 * @template T @param {number | string} id @param {() => Promise<T>} operation @returns {Promise<T>}
 */
async function withStrictProbeShow (id, operation) {
  if (strictShowContext()) return operation()
  const ctx = createStrictShowContext({ id, transport: createStrictShowTransport(id),
    appSettings: { ...strictProcessAppSettings } })
  return runInStrictShow(ctx, operation)
}
/** The probe's own per-show variables (the selected-torrent metadata pacing slot). */
function strictShowVariables () {
  const ctx = currentStrictShow('probe_variables')
  let variables = ctx.state.get('probe')
  if (!variables) ctx.state.set('probe', variables = { nextTorrentMetadataRequestAt: 0 })
  return variables
}
// The app's own search (cascadeSearch.js) is gone (owner 2026-11-02: the built-in Shiru source, the release index first,
// replaced it). A probe run that re-executes it fails at once; the harness's other parts and selftests still load.
const cascadeSearch = async () => { throw new Error('cascadeSearch was removed from the app (owner 2026-11-02)') }
const resetHostBreakers = () => {}
const { nyaaUnavailable: cascadeNyaaUnavailable } = await import('../../common/modules/seasonal/grab/nyaaRetry.js')
const { selectVerifiedRelease } = await import('../../common/modules/seasonal/grab/verifiedSelection.js')
// The benchmark's release-index proof source (releaseIndexProof.js): a local snapshot of the index's tier 1-2 answers per
// (AniList id, episode), named by SHIRU_RELEASE_INDEX_SNAPSHOT. The app connects the hosted index API there instead.
const { setReleaseIndexProofSource } = await import('../../common/modules/seasonal/grab/releaseIndexProof.js')
const { setReleaseIndexCandidateSource } = await import('../../common/modules/seasonal/grab/releaseIndexSearch.js')
if (process.env.SHIRU_RELEASE_INDEX_SNAPSHOT) {
  const releaseIndexSnapshot = JSON.parse((await import('node:fs')).readFileSync(process.env.SHIRU_RELEASE_INDEX_SNAPSHOT, 'utf8'))
  setReleaseIndexProofSource((target) => releaseIndexSnapshot.releases?.[`${Number(target?.anilistId)}:${Number(target?.nextEpisode)}`] || [])
  // Its search rows (releaseIndexSearch.js): the snapshot's `candidates`, the index's attributed releases (tiers 1, 2 and 5) of the
  // same (AniList id, episode). A snapshot without them adds none.
  setReleaseIndexCandidateSource((target) => releaseIndexSnapshot.candidates?.[`${Number(target?.anilistId)}:${Number(target?.nextEpisode)}`] || [])
}
const { createNyaaExistenceChecker, NYAA_EXISTENCE_TIMEOUT_MS, NYAA_EXISTENCE_UNCONFIRMED_REASON } =
  await import('../../common/modules/seasonal/grab/nyaaExistence.js')
const { runUsenetFallback, usenetFallbackWalk, usenetFallbackProfile, usenetFallbackDeadHashLookups, usenetFallbackCertified,
  usenetFallbackUnconfirmed, USENET_FALLBACK_PROFILES, unknownSwarmDelivery, usenetFallbackAsksIndexer } =
  await import('../../scripts/strict-usenet-fallback.mjs')
const { createAmenzbIndexer } = await import('../../scripts/strict-usenet-indexer.mjs')
// v84: one ameNZB client for the whole process (its pacing and the day's count are shared by every row), in a probe run only
// (`strictAmenzbLive`, set by main); anywhere else the stage gets no client and records an unavailable search (`no_client`).
let strictAmenzbLive = false
let strictAmenzbIndexer = null
const strictAmenzb = () => strictAmenzbLive ? (strictAmenzbIndexer ||= createAmenzbIndexer()) : null
const { inspectCandidateManifest, inspectedCandidate, listedCandidate } = await import('../../common/modules/seasonal/grab/candidateInspection.js')
const { needsRuntimeOwnershipCatalogReference, fetchRuntimeOwnershipCatalogReference, enrichBaseSeriesMapping } =
  await import('../../common/modules/seasonal/grab/catalogReference.js')
const { resetSeadexCacheForTest } = await import('../../common/modules/anime/seadex.js')
const {
  RELATIONS_REPLAY_SNAPSHOT_VERSION,
  resetRelationsCacheForTest,
  snapshotRelationsForReplay,
  snapshotRelationsSourceTextForReplay,
  relationsReplaySnapshotFromText,
  installRelationsSnapshotForReplay,
  ensureRelations
} = await import('../../common/modules/seasonal/grab/relations.js')
const {
  CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
  resetCuratedSizeCacheForTest,
  snapshotCuratedSizeCacheForReplay
} = await import('../../common/modules/seasonal/grab/curatedSize.js')
const { resetFansubGroupsForTest } = await import('../../common/modules/seasonal/grab/fansubTier.js')
const { directTorrentMetadataUrls, selectedTorrentV1InfoHash } = await import('../../common/modules/seasonal/grab/torrentId.js')
const {
  STRICT_RELATIONS_ARTIFACT_VERSION: STRICT_RELATIONS_ARTIFACT_VERSION_V2,
  STRICT_RELATIONS_ARTIFACT_DIRECTORY: STRICT_RELATIONS_ARTIFACT_DIRECTORY_V2,
  STRICT_RELATIONS_SOURCE_MAX_BYTES: STRICT_RELATIONS_SOURCE_MAX_BYTES_V2,
  STRICT_RELATIONS_MIN_SOURCE_BYTES: STRICT_RELATIONS_MIN_SOURCE_BYTES_V2,
  loadRelationsArtifact,
  writeRelationsArtifact,
  resetRelationsArtifactLoadCacheForTest
} = await import('./strict-relations-artifact.mjs')
const { acquireStrictBenchmarkLock, assertLaneWorkerLease, strictBenchmarkLockSelftest } = await import('./strict-benchmark-lock.mjs')
const { STRICT_CONCURRENT_HOST_PACING, STRICT_EGRESS_NYAA_STARTS_PER_SECOND, strictEgressHostPacing } = await import('../../scripts/strict-host-pacing.mjs')
const {
  LANE_LOCK_TOKEN_ENV,
  isLaneWorker,
  parseLaneCount,
  withCascadeToken,
  nextLaneEntryId,
  sendLaneRow,
  reportLaneResult,
  finishLaneWorker,
  runProbeLanes,
  createRunHostPacer,
  laneWriterName
} = await import('./benchmark-lanes.mjs')
// Speed pass S2: a run over P full-engine processes (one coordinator, disjoint egress blocks).
const {
  PROCESS_LOCK_TOKEN_ENV,
  PROCESS_EGRESS_ENV,
  isProcessWorker,
  parseProcessCount,
  processWorkerIndex,
  processWriterName,
  processWorkerEgress,
  splitProcessShards,
  splitProcessPorts,
  startProcessWorker,
  receiveProcessShard,
  awaitProcessRelease,
  sendProcessRow,
  reportProcessResult,
  reportProcessTerminal,
  finishProcessWorker,
  createProcessRunHostPacer,
  runProbeProcesses
} = await import('./benchmark-processes.mjs')
// R5: the run's durable response store (`<progress>/responses/`, scripts/strict-response-store.mjs).
const {
  RESPONSE_STORE_DIRECTORY,
  openResponseStore,
  openResponseStoreArchive,
  prepareResponseStore,
  parseMaxResponseAge,
  resolveReuseStoreDir,
  readHostPauses,
  writeHostPause
} = await import('../../scripts/strict-response-store.mjs')

const ROOT = path.resolve(__dirname, '..')
const REPOSITORY_ROOT = path.resolve(ROOT, '..')
const DEFAULT_PROGRESS = path.join(ROOT, 'downloads', 'library-search-audit')
const SEED_ID = 154745 // Kanojo Okarishimasu 3rd Season
const UA = 'Shiru-Library-Search-Audit/1.0'
const ANIZIP_TARGET_MAPPING_TIMEOUT_MS = 8_000
const ANIZIP_TARGET_MAPPING_RETRIES = 2
const ANIZIP_TARGET_MAPPING_RETRY_DELAY_MS = 500
const ANIZIP_TARGET_MAPPING_MAX_BYTES = 2 * 1024 * 1024
const ANIZIP_TARGET_MAPPING_FETCH_VERSION = 'ani-zip-target-mapping-fetch-v1'
class RetryableUpstreamError extends Error {
  constructor (message, options = {}) {
    super(message, options)
    this.name = 'RetryableUpstreamError'
  }
}
// A selected torrent is fetched once for its immutable `info` dictionary. This is not a
// swarm download and never reads media bytes; it lets the benchmark prove the files the
// client would select instead of inferring them from an index headline.
const TORRENT_MANIFEST_TIMEOUT_MS = 8000
// One selected torrent gets one wall-clock budget across every metadata route. Per-request
// timeouts, retries, AnimeTosho enrichment, and the magnet fallback all spend this same
// budget; none of them starts a fresh clock.
const TORRENT_METADATA_RESOLVER_BUDGET_MS = 45_000
/** Transport v11: the unbounded first metadata pass (R2) still ends; a request past its patience defers the row first. */
const STRICT_METADATA_PREFETCH_BUDGET_MS = 6 * 60 * 60_000
/** Transport v11: how many times the bounded metadata pass (stored answers only) may run before its result counts. */
const STRICT_BOUNDED_METADATA_TRIES = 4
const TORRENT_METADATA_DEADLINE_CLOSE_RESERVE_MS = 250
const TORRENT_MANIFEST_MAX_BYTES = 12 * 1024 * 1024
const TORRENT_MANIFEST_GAP_MS = 250
// A metadata mirror may briefly return 429/5xx while the actual immutable .torrent is still
// available.  Exhaust this small HTTP retry budget before treating that path as failed and
// escalating to a different verifier, especially the magnet fallback.
const TORRENT_METADATA_HTTP_RETRIES = 2
const TORRENT_METADATA_RETRY_DELAY_MS = 400
// The production hash resolver follows its row's AniDB episode id to the rich endpoint,
// where direct mirrors live. A hostile/odd flat response must not turn that into an
// unbounded fan-out. When this cap is exceeded the resolver remains explicitly unproven:
// it may still use a hash-verified HTTP success from the bounded prefix, but it must never
// claim that magnet was the final method after silently skipping a known EID.
const ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS = 8
// Apply the same conservative rule to direct metadata mirrors. A selected item or index
// response can be externally supplied and must not turn one benchmark row into an unbounded
// sequence of outbound requests. Overflow is a terminal *incomplete verification* state,
// never permission to escalate to magnet metadata.
const TORRENT_METADATA_MAX_DIRECT_URLS = 16
// AutoGrab gives a magnet 20 seconds to appear in the background client.  Use that
// same ceiling only after HTTP metadata paths have failed, so the benchmark measures
// the delivery path the app actually takes without turning every tracker row into a
// long swarm crawl.
const TORRENT_MANIFEST_MAGNET_TIMEOUT_MS = 20_000
const TORRENT_MANIFEST_MAGNET_MAX_CONNS = 20
const TORRENT_MANIFEST_CACHE_VERSION = 'selected-torrent-metadata-cache-record-v2'
const TORRENT_MANIFEST_CACHE_DIRECTORY = 'selected-torrent-metadata-cache'
const BENCHMARK_LAUNCH_LOCK_FILE = 'benchmark-launch.lock'
// `probe-<id>.json` is the durable resume ledger. The full catalog and Markdown table are
// disposable convenience views and become very expensive to rewrite for every top-10k row.
const DERIVED_VIEW_CHECKPOINT_EVERY = 250
/** `--concurrency` ceiling: one process's shows in flight (C1). */
const MAX_PROBE_CONCURRENCY = 16
/** Speed pass S6: the egress pool's default size (K) when `--egress-pool` names no `--egress-size`. */
const DEFAULT_PROBE_EGRESS_SIZE = 20
// The selected-torrent metadata pacing slot is per show (`strictShowVariables`): a slot shared
// across concurrent shows would charge one show's metadata budget with another's waits.

/**
 * The PowerShell launcher owns corpus mutation until its background JOB hands this exact
 * token to Node. A direct runner may proceed when no launch lock exists, but it must never
 * step into another launcher's export/reset window.
 */
function assertBenchmarkLaunchLease (progressDir, launchToken = process.env.SHIRU_BENCHMARK_LAUNCH_TOKEN) {
  const root = path.resolve(String(progressDir || ''))
  const lockPath = path.join(root, BENCHMARK_LAUNCH_LOCK_FILE)
  if (!fs.existsSync(lockPath)) return
  let lock
  try {
    lock = JSON.parse(fs.readFileSync(lockPath, 'utf8').replace(/^\uFEFF/, ''))
  } catch (_) {
    throw new Error(`Benchmark launch refused: ${lockPath} is unreadable.`)
  }
  const token = String(launchToken || '')
  if (lock?.version !== 'benchmark-launch-lock-v1' || lock?.owner !== 'benchmark_job' ||
      lock?.progressDir !== root || !token || lock?.token !== token) {
    throw new Error(
      `Benchmark launch refused: ${lockPath} is not the exact benchmark JOB lease for this process.`
    )
  }
}

function benchmarkLaunchLeaseSelftest () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-launch-lease-'))
  const lockPath = path.join(root, BENCHMARK_LAUNCH_LOCK_FILE)
  const token = 'selftest-launch-token'
  try {
    assert.doesNotThrow(() => assertBenchmarkLaunchLease(root, null))
    const valid = {
      version: 'benchmark-launch-lock-v1',
      token,
      pid: process.pid,
      progressDir: root,
      startedAt: new Date(0).toISOString(),
      owner: 'benchmark_job',
      resetRequested: false
    }
    fs.writeFileSync(lockPath, JSON.stringify(valid))
    assert.doesNotThrow(() => assertBenchmarkLaunchLease(root, token))
    assert.throws(() => assertBenchmarkLaunchLease(root, 'wrong-token'), /not the exact benchmark JOB lease/)
    fs.writeFileSync(lockPath, JSON.stringify({ ...valid, owner: 'launcher_parent' }))
    assert.throws(() => assertBenchmarkLaunchLease(root, token), /not the exact benchmark JOB lease/)
    fs.writeFileSync(lockPath, JSON.stringify({ ...valid, progressDir: `${root}-other` }))
    assert.throws(() => assertBenchmarkLaunchLease(root, token), /not the exact benchmark JOB lease/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}
/** AniList anime formats other than TV (MUSIC excluded unless `--include-music`). */
const NON_TV_FORMATS = ['TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA']
/** AniList start/season years for short-title disambiguation when library export omits them. */
const SHORT_TITLE_YEARS_PATH = path.join(ROOT, 'downloads', 'cyndninja-coverage', 'short-title-years.json')
const SHORT_TITLE_YEARS_RELATIVE_PATH = path.relative(REPOSITORY_ROOT, SHORT_TITLE_YEARS_PATH).replace(/\\/g, '/')

/**
 * The short-title table is an ignored local artifact, so Git cannot tell a benchmark that it
 * changed. Read its bytes together with the values the harness consults; target evidence keeps
 * the exact id/value plus this byte hash, while corpus provenance re-reads it at certified run
 * boundaries. A cheap filesystem seal catches ordinary edits around each network probe without
 * spawning Git or hashing the complete runtime surface thousands of times.
 */
function readShortTitleYearsSnapshot () {
  if (!fs.existsSync(SHORT_TITLE_YEARS_PATH)) {
    return {
      values: {},
      source: { path: SHORT_TITLE_YEARS_RELATIVE_PATH, present: false, sha256: null }
    }
  }
  const bytes = fs.readFileSync(SHORT_TITLE_YEARS_PATH)
  const values = JSON.parse(bytes.toString('utf8'))
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error(`short-title year table is not an object: ${SHORT_TITLE_YEARS_PATH}`)
  }
  return {
    values,
    source: {
      path: SHORT_TITLE_YEARS_RELATIVE_PATH,
      present: true,
      sha256: createHash('sha256').update(bytes).digest('hex')
    }
  }
}

const INITIAL_SHORT_TITLE_YEARS = readShortTitleYearsSnapshot()
/** @type {Record<string, number>} */
const SHORT_TITLE_YEARS = INITIAL_SHORT_TITLE_YEARS.values
const SHORT_TITLE_YEARS_SOURCE = INITIAL_SHORT_TITLE_YEARS.source

// Certified probes run the shipped picker under one explicit synthetic catalog stress profile.
const STRICT_AUTOGRAB_SCOPE = 'episode_one_catalog_stress_replay_v1'
// v8: the shipped picker falls back to the smallest release above the size ceiling when
// nothing in band survives (verified-selection-v7). The report replays v2-v7 strictly.
// v9: deletion safety (verified-selection-v8): every nyaa-identity candidate is checked on
// nyaa before it is inspected, and each attempt records that `nyaaExistence` receipt. The
// report requires the receipt for v9 runs; v2-v8 replay without the gate they never had.
// v10: v9's selection, recorded with strict transport v10 — Tokyo Toshokan is no longer a
// source, so its requests and rows belong to v9-and-older runs only.
// v11: v10 with trust read the app's way (verified-selection-v9): an Anime Tosho NEW listing nyaa still has, with safe
// files, is trusted; an Anime Tosho mirror is not trust.
// v12: verified-selection-v10. A verified torrent nobody counted is scraped on every public tracker it,
// or the client, announces to (seeder-scrape-v4, bound to the raw torrent; >= 2 zeros from the torrent's own
// trackers and no seeder anywhere is a dead swarm); a private torrent with no public tracker is refused (`private_tracker_only`); refusals
// made before any fetch no longer spend inspections; and a pool whose every accepted row is a listing
// zero is scraped once before the picker gives up (`confirmListingZeros`).
// v13: verified-selection-v11. Size bands in binary units (standard 1.5 GiB per 24 minutes, mini 500 MiB,
// tiny 300 MiB; v12 and older banded in decimal MB), and a pack is judged by the bytes the streamed delivery
// downloads (`packSizeBySelectedFiles`): the episode's selected files plus every non-video file, once the file list is known.
// v14: v13's walk recorded with strict transport v11 and an answer-driven cascade: no NyaaCacheV2 fallback,
// one retry-until-served policy for every request the probe makes (in the run and outside it, saved as
// `transport.outOfRun`), no host deadline / budget / breaker deciding a request, and a request that runs
// out of patience defers its row instead of giving it a verdict.
// v15: verified-selection-v12. An in-band attempt whose fetched manifest reads ambiguous no longer holds the size band.
// v16: verified-selection-v13. One failed in-band attempt of any non-dead kind (a metadata timeout included) lets the oversized tier
// run on the next re-pick.
// v17: v16's search and walk, unchanged and with Usenet off, then Usenet when there is no other option (owner decision 2026-10-28):
// a walk that delivered nothing, or a cascade that picked no torrent, hands the pool's NZBs to the app's own fallback
// (`screenNzbFallback`, nzb-fallback-v1), recorded as `productionSelection.usenetFallback` (scripts/strict-usenet-fallback.mjs). A
// delivery proven by Anime Tosho's file list, with nyaa's deletion check and the torrent's trust rule, is the row's pass (status ok,
// `PASS via Usenet`); a torrent delivery is never replaced by one.
// v18: v17 with verified-selection-v14 (up to 15 inspected attempts).
// v23 (v19-v22 belong to other branches): v18 with verified-selection-v15: a release above the size preference is de-prioritised, never excluded. The oversized
// torrents the listing verifier only doubts are the picker's last tier (`oversizeWalkProof`), delivered only on the walk's file proof.
// v24: v18 where listing zeros nyaa's tracker keeps at zero are asked again by hash on the client's public trackers
// (`confirmListingZerosPublic`, seeder-scrape-v5, `strictPublicScrape`): a counted seeder revives the row.
// v28 (integration of 2026-10-29): v23 + v24, the walk that settles oversized rows by their files and the picker that asks
// listing zeros again on the client's public trackers.
// v34 (v25-v33 and v35 belong to other branches): v28 with verified-selection-v17. A walk that would end without a counted
// delivery delivers the smallest release it set aside for size whose files verified and whose swarm was measured live
// (`oversizeProvenReturn`), and size only orders releases (`sizeOrdersOnly`). No size
// tier splits the pool; the comparator ranks standing (SeaDex, the pinned group, a known group) above the size preference, which
// bands in the owner's megabytes (standard 1500 MB or below); no attempt holds a size band, an unmeasured pack keeps its own
// outcome, and set-aside releases are re-picked past the inspection budget.
// v30 (v29 belongs to another branch): v28 whose NZB fallback also asks Anime Tosho's exact-hash record of the dead torrents the
// pool holds no NZB of (`nzb-fallback-v2`, `strict-usenet-fallback-v2`): a nyaa-only torrent never brought Anime Tosho's post of
// the same files into the pool.
// v43 (v35-v42 belong to other branches): v34 with v30's NZB fallback.
// v44: v43 with the id-search routes (the parent's AniDB id at Anime Tosho, the release index's answers): rows only an id
// lead found (`idLead`) are picked from after every listed row gives nothing; pool projection strict-candidate-pool-v3.
// v46: v44 with the sources rules (owner spec F1/F2/G1): TsukiHime and Torrentio are not asked; a torrent naming no nyaa
// listing is checked through Anime Tosho's record of its hash (nyaa-existence-hash-v1 receipts); past nyaa's 48h fresh window a
// failed nyaa search no longer holds back an Anime Tosho / SeaDex answer.
// v35 (v29-v34 belong to other branches): v28 whose delivery selector takes, when no file it chose by name proves the target, the one
// video stating a key number the full oracle proves alone (`2nd Season/GATE - 13` for Part 2); reads no audio channel layout
// (`Opus5.1`, `2.0x4`) as an episode; sets aside plain files beside an extra's own kind run (`OVAs/Bikini Warriors-13..18`); and
// reads a folder stating the target's own part as a season (`... S2/` of `... Part 2`) as the target's.
// v47 (v45 belongs to another merge): v46 with v35's delivery selector (the oracle-proven alone file, no audio channel layout read as an episode, an
// extra's own kind run, a folder stating the target's own part as its season).
// v41 (on v44): Anime Tosho's row filing a release under another work yields to the delivery's one selected video
// proving the target itself beside the target's own stated year or kind of work (`stated_identity_over_catalog_filing`).
// v52 (v48-v51 belong to other merges): v47 with v41's catalog-filing rule.
// v35: v28 whose delivery selector takes, when no file it chose by name proves the target, the one
// v37 (v36 belongs to another branch): v44 + v35's selector, and the delivery selector keeps episode 0's intent (its own file, never the
// whole pack) and reads an extras folder numbered only by position (`S01OVA02`) by the parent's AniDB special order.
// v59: v52 with v37's change (episode 0's own file and an extras folder's position by the parent's AniDB special order).
// v40 (assigned by the coordinator; v35-v39 belong to other branches): v34 with verified-selection-v18. A verified release whose
// swarm no tracker or peer could count, and that no tracker of its own announce list measured at zero, outranks every later
// release of lower standing (`uncountedStands`): unknown seeders count normally.
// v49 (assigned by the coordinator): v52 with v40's rule (`uncountedStands`, verified-selection-v18).
// v60: v59 with v49's change (walk v18: an uncounted verified release stands against weaker ones).
// v36 (branch-only): v28 whose Usenet fallback reads each post's files as the walk reads a torrent's (nzb-fallback-files-v1,
// `usenetFileProof`): the files prove the episode and decide the selection the post downloads, the selection is what the size
// preference measures, and a post above it is ordered after every post that fits, never excluded.
// v50: v44 with v36's files screen on top of v44's dead-hash lookups (nzb-fallback-v2-files-v1).
// v62: v60 with v50's change (the NZB files screen).
// v42 (v35-v41 belong to other branches): v44 with `kindNumberedFileClaim` (an OVA's or special's own file numbered by its kind
// word under an own title states that episode).
// v54: v62 with v42's change (kindNumberedFileClaim and the 247-case reviewer selftest).
// v48: v44 with verified-selection-v19 (a transient failure holds back every weaker release, `holdEveryWeaker`) and a ladder
// that stops early only on a release of known in-band size with counted live seeders (`stopOnLiveInBand`).
// v61: v62 with v48's change (walk v19: v18's uncounted-stands hold plus `holdEveryWeaker`, and `stopOnLiveInBand`).
// v63: v54 with v61's change (walk v19: A5 hold every weaker release after a timeout, B11 stop early only on a live in-band release).
// v38 (identity-one-matcher, on v44): identity carries no per-show list (no shipped title aliases; a title numeral is the
// work's name by the catalog) and every gate asks the one identity judgement (`identity.js`).
// v53: v52 with v38's identity changes; walk, size policy, NZB fallback, pack-file selection and catalog filing are v52's.
// v64: v63 with v53's change (one identity judgement for every gate).
// v65: v64 whose NZB fallback also follows a verified delivery nobody could count (`verified_delivery_availability_unknown`):
// a Usenet post its own files prove replaces that torrent, and the row is scored on the post (owner rule I3, spec audit item 5).
// v66: v64 whose NZB fallback reads each post's own NZB, as AutoGrab does (`nzbManifestPending`); every NZB read is a receipt the
// report rebuilds the post's manifest from (scripts/strict-usenet-fallback.mjs `nzbManifestFetches`, spec audit item 10).
// v67: v66 + v65 (one screen that reads each post's own NZB and follows an unmeasured-swarm delivery).
// v68 (assigned by the coordinator): v67 with verified-selection-v20: a proven release set aside for its size outranks a
// weaker delivery when it is clearly higher on standing or trust or clearly healthier (`healthOverSize`; owner 2026-11-01).
// v69: v67 with no source outage holding the pick (owner 2026-11-01).
// v73: v69 + v68 (walk v20, `healthOverSize`: every proven set-aside release competes with a weaker delivery).
// v74 (seeder-checks): v73 where no tracker scrape is a wait: a wall-clock deadline per tracker check and a breaker that skips a
// tracker that keeps missing it (scripts/strict-transport-v11.mjs `STRICT_TRACKER_DEADLINE_MS`; owner 2026-11-01).
// v75 (final-wrong-fixes; assigned by the coordinator): v74 where an AniDB id learned from AnimeTosho's title search proves no
// filing under it, a file marking its number the run's close is no extra after the run, and a prologue key ani.zip counts past
// AniList's count is no key (the four wrong deliveries of the final live run, 2026-11-02).
// v76: v75 where the picker records both id-lead passes' tracker receipts (pick.js `pickAcceptableRelease`): the listed pass
// that picked nothing keeps its scrapes in `pick.seederScrapes`, before the lead pass's.
// v77 (picker-refusals; assigned by the coordinator): v76 where a latin name beside its original-script alias spelling an own
// title passes the title gate, a prologue keyed outside AniList's count shifts no number of the entry's own, and a title code
// zero-padded to three digits or more is the title's number (final-run picker refusals, 2026-11-02).
// v78: v77 with anidex.moe, open.acgnxtracker.com and exodus.desync.com retired from the scrape trackers (owner
// 2026-11-02: "drop the 100% failure rate ones"); receipts recorded before still name them and replay.
// v79 (held-release; assigned by the coordinator): v77 with verified-selection-v21: a walk that would end with nothing while it
// holds proven releases back for a stronger one that never settled delivers the best of them (`heldReturn`; owner 2026-11-01:
// nothing waits on a source that does not answer).
// v81 (walk-impossible-rows; assigned by the coordinator): v77 where every walk re-pick takes last the rows whose listing states
// an episode past a movie's, OVA's or special's own count (`walkPastCountLast`; pick.js `statedNumberPastCount`). 2026-11-02.
// v85 (size-keeps-reason; assigned by the coordinator): v81 where an attempt set aside for its size keeps its own decision and
// reason and carries the `sizeSetAside` mark instead of reading `over_size_band` (`sizeSetAsideMark`). 2026-11-02.
// v86 (assigned by the coordinator): v79 + v81 + v85 together: v85's walk (re-picks take past-count rows last, a size
// set-aside keeps its own outcome and carries the mark) with v79's held return (verified-selection-v21). 2026-11-03.
// v87 (assigned by the coordinator, 2026-11-03): v86 with v78's tracker retirement (anidex.moe, open.acgnxtracker.com,
// exodus.desync.com never asked; scrapeTrackerRetirements 2).
// v82 (at-parent-filing; assigned by the coordinator): v77 where Anime Tosho's row against a package of several videos is no
// reason to skip the lone named file (candidateInspection.js `loneNamedFile`): the package proved again with that file selected
// says whether the row stands (`multi_video_catalog_mismatch`), so a franchise pack's own film is no longer refused by its filing.
// v89 (assigned by the coordinator): v86 + v82 together.
// v90 (combined, assigned by the coordinator): v86 with v80's file proof (an extra's own episode title in its franchise's
// package, a film's place after its kind word; candidateInspection.js `episodeTitledFile`).
// v84 (dead-swarm-usenet; assigned by the coordinator): v77 whose Usenet fallback, after a walk and a screen that delivered
// nothing, asks the owner's ameNZB as the app does (the AniDB id, then each spelling alone) and screens its posts by their own
// NZBs (scripts/strict-usenet-fallback.mjs `indexer` stage, scripts/strict-usenet-indexer.mjs: key-free receipts, daily budget).
// v91 (assigned by the coordinator): v86 + v84's ameNZB stage. 2026-11-03.
// v93 (bundle, assigned by the coordinator, 2026-11-03): v86 + v78's tracker retirement (v87) + v82's lone named file (v89)
// + v80's extra file proof (v90) + v84's ameNZB stage (v91), walk verified-selection-v21.
// v83 (identity-fixes; assigned by the coordinator): v77 where a later part of one season numbers on from its earlier part
// within the season (`seasonPartPriorEpisodes`), an own title's word glued with `&` matches the title another own name writes
// joined, a later installment learns no AniDB id from AnimeTosho's title vote by a name its prequel shares, and a show routed to
// sukebei alone asks nyaa once its sukebei queries find nothing acceptable (final-run identity NOT PASS, 2026-11-02).
// v92 (assigned by the coordinator): v86 + v83 together: v86's walk (held return, past-count re-picks last, size set-aside
// mark; verified-selection-v21) with v83's identity fixes in the picker and the listing verifier. 2026-11-03.
// v95 (assigned by the coordinator): v94 where an own title that is only a kind word (`Specials`, `OVA 2`) is no name of
// the work, in the picker's title gate and the parent-slot file proof's name checks (inspectionEra.js `kindWordNoName`; 11113
// Usagi Drop Mini Story took `[nekotan] Kobato. S00E01-E08 Specials`). 2026-11-03.
// v96 (known groups by evidence; assigned by the coordinator, owner-signed-off 2026-11-03): v95 where a group is known by its
// record too (`knownByEvidence`: SeaDex, Nyaa-trusted, track record, Blu-ray encoder; knownGroupEvidence.js), and a fansub is its
// own category, standing level with known (knownGroup.js `groupCategory`). Every profile without the flag replays with the
// record-only groups as named (`withoutKnownEvidence`).
// v97 (the pack rule; assigned by the coordinator, owner 2026-11-03: "it could and should have done that becuase we are picking
// only one file from the pack"): v96 where a pack holding the target is never set back for its size or span (`packHoldsTarget`):
// only a span holding another work or season stays behind, a pack holding more than the target whose size per episode is a
// guess counts as in band, and a phrase the parser took for the group names nobody (sortEngine.js `compareStandingOrder`,
// knownGroup.js `groupStatedInTitle`). Every profile without the flag replays with the old span and size rules (`spanBySize`).
// v98 (viewing rows; assigned by the coordinator, owner answers 2026-11-03): v97 where the score adds Uncensored, Hardsub and
// Dub only (`viewingFactors`; sortEngine.js `viewingFactorRows`, viewingFactors.js), Chapters off (weight 0), no subtitle-language
// row. Every profile without the flag replays without the viewing rows (`withoutViewingFactors`) and its canonical settings
// leave their weights out.
const STRICT_AUTOGRAB_PROFILE_VERSION = 'all_content_verified_selection_v98'
/** A v3 / v4 receipt is bound to the raw torrent it was taken for. */
const torrentBoundReceipt = receipt => receipt?.version === OPENTRACKR_SCRAPE_VERSION || receipt?.version === ANNOUNCE_SCRAPE_VERSION
const STRICT_AUTOGRAB_REPLAY_VERSION = 'strict-autograb-replay-v8'
const STRICT_AUTOGRAB_DELIVERY_SCOPE = 'fresh_isolated_streamed_stage_v1'
// This is deliberately a projection rather than a handy display row. The independent
// picker replay must receive every item property that can affect merging, acceptance,
// hydrate routing, or ranking, without silently normalising an unknown swarm count into a
// different semantic value. Bump it whenever that replay contract changes.
// v3: rows carry `idLead` (found only by an id lead: the parent's AniDB id, the release index; pick.js takes them last).
const STRICT_CANDIDATE_POOL_VERSION = 'strict-candidate-pool-v3'
const STRICT_GROUP_AFFINITY_STORAGE_KEY = 'shiru:lastGroupByMedia'
const STRICT_RELATIONS_STORAGE_KEY = 'seasonalAnimeRelations'
const STRICT_FANSUB_STORAGE_KEY = 'seasonalFansubGroups'
const STRICT_RUNTIME_CACHE_POLICY = 'per_entry_with_pinned_relations_raw_source_v2'
const STRICT_RUNTIME_CACHE_RECEIPT_VERSION = 'strict-runtime-cache-v3'
const RETRYABLE_SOURCE_FAILURE_STATUS = 'unproven_source_failure'
const RETRYABLE_METADATA_FAILURE_STATUS = 'unproven_metadata_failure'
const RETRYABLE_PROBE_STATUSES = new Set([
  RETRYABLE_SOURCE_FAILURE_STATUS,
  RETRYABLE_METADATA_FAILURE_STATUS
])
const STRICT_AUTOGRAB_SETTINGS = {
  ...DEFAULT_SEASONAL,
  enabled: true,
  autoGrab: true,
  // This is unattended automatic selection, not a manual search surface.
  allowUntrustedDownloads: false,
  allowRemake: true,
  autoGrabSize: 'standard',
  // This frozen corpus has no per-episode schedule snapshot, so it can only represent the
  // stock equivalent-group picker. A ladder would make `airedAt` part of the winner and is
  // intentionally a separate, schedule-pinned benchmark profile.
  groupPriority: 'equivalent',
  usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' }
}
const STRICT_AUTOGRAB_GLOBAL_SETTINGS = {
  // Include the adult catalog in the corpus; the exact host routing still follows the
  // shipped classifier. Usenet is off for the search and the walk: no NZB competes with a
  // torrent. From v17 only the NZB fallback after a walk that delivered nothing runs with a
  // downloader configured (`strictUsenetFallbackSettings`, scripts/strict-usenet-fallback.mjs).
  adult: 'hentai',
  // The strict file certificate models a new, isolated AutoGrab stage under Shiru's stock
  // streamed-download behavior. A pre-existing shared swarm or background mode can merge
  // other delivery intents and intentionally broaden the file set; those cases need a
  // worker receipt and are deliberately outside this certificate rather than silently
  // inheriting an operator's current setting.
  torrentStreamedDownload: true,
  usenet: { enabled: false }
}
const STRICT_CATALOG_STRESS_WORKLOAD = Object.freeze({
  kind: 'synthetic_catalog_stress',
  targetEpisode: 1,
  listState: 'planning_progress_zero',
  latestAired: 'declared_episode_count_or_one',
  queueEligibility: 'not_evaluated',
  cascade: 'serial_non_modal',
  content: 'all_including_hentai'
})
// Equal to benchmarkVerifier's BENCHMARK_TARGET_BUILDER_VERSION (asserted by the selftest);
// replay tools refuse a targetSnapshot built under another version.
const TARGET_BUILDER_VERSION = 'audit-target-v57'
// Relation node type is required to distinguish anime siblings from source material.
// A benchmark must never quietly reuse an export that predates that fact.
const LIBRARY_SCHEMA_VERSION = 'audit-library-v4-certified-mal-universe'
const CERTIFIED_TOP_MAL_LIBRARY_SCHEMA_VERSION = 'audit-library-v6-certified-mal-universe'
const CERTIFIED_MEDIA_STATUSES = new Set(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'])
const ANIZIP_MAPPINGS_ENDPOINT = 'https://api.ani.zip/mappings'
const CERTIFIED_MAL_RANKING_VERSION = 'mal-top-members-v4-first-seen-unique'
const CERTIFIED_MAL_RANKING_ORDER = 'mal_page_order_first_seen_unique'
const CERTIFIED_MAL_DEDUPLICATION_VERSION = 'mal-id-first-seen-v1'
const CERTIFIED_MAL_PAGE_SIZE = 50
// `export-mal-user` has no ranked public universe. It instead pins the normalized ordered
// MAL list and makes every row an AniList target or a hash-backed ani.zip no-map receipt.
const CERTIFIED_MAL_USER_LIST_VERSION = 'mal-user-list-v1'
const CERTIFIED_MAL_USER_LIST_SOURCE = 'myanimelist-load-json'
const CERTIFIED_MAL_USER_VIEWER_SOURCE = 'myanimelist+anizip+anilist'
const CERTIFIED_LIST_STATUSES = new Set(['CURRENT', 'REPEATING', 'PAUSED', 'COMPLETED', 'PLANNING', 'DROPPED'])
// A target snapshot is an oracle input, not merely a convenient copy of the picker target.
// Keep the public source facts that produced its season/episode values beside it so the report
// can replay those derivations without asking mutable AniList or ani.zip services again.
// v10: the evidence carries `aliasOwners` over `listAliasOwnershipIndex` (list entries and
// their relation nodes); a v9 block carried the strong-key `collidedAliasKeys` instead.
// v11: `aliasOwnersFor` also attaches the owners of a mixed-script title's Latin projection.
// v12: a serial owner row carries how far its numbering runs (`reach`, `chain`).
// v13: owner rows are keyed per work across all its spellings (`workOwnershipKeys`), a closing
// numeral answering as part of the name too (`ownershipReadings`).
// v14: a format word's own count (`Specials 2`, `Movie 2`) keys as part of the name, not a season.
// v15: a Greek letter in a Latin title keys by its name (`Psi-nan`, `Macross Delta`).
const TARGET_EVIDENCE_VERSION = 'benchmark-target-evidence-v17'
const STRICT_RUNTIME_CLOCK_VERSION = 'strict-runtime-clock-v1'

/** ISO calendar date in the same local zone that production's airing helper reads. */
function dateInTimeZone (ms, timeZone = 'UTC') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(ms))
  const value = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]))
  return `${value.year}-${value.month}-${value.day}`
}

/** Freeze one full temporal input, rather than relying on a process-local wall clock on resume. */
function createStrictRuntimeClock (value = {}) {
  const airingEvaluatedAt = Number(value.airingEvaluatedAt ?? Date.now())
  const rankingNow = Number(value.rankingNow ?? airingEvaluatedAt)
  const airingTimeZone = String(value.airingTimeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  if (!Number.isSafeInteger(airingEvaluatedAt) || airingEvaluatedAt <= 0 ||
    !Number.isSafeInteger(rankingNow) || rankingNow <= 0 || rankingNow !== airingEvaluatedAt) {
    return null
  }
  let airingLocalDate
  let evaluationYear
  try {
    airingLocalDate = dateInTimeZone(airingEvaluatedAt, airingTimeZone)
    evaluationYear = Number(dateInTimeZone(rankingNow, airingTimeZone).slice(0, 4))
  } catch {
    return null
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(airingLocalDate) || !Number.isSafeInteger(evaluationYear) || evaluationYear < 1900 || evaluationYear > 9999) return null
  if (value.version != null && value.version !== STRICT_RUNTIME_CLOCK_VERSION) return null
  if (value.airingLocalDate != null && value.airingLocalDate !== airingLocalDate) return null
  if (value.evaluationYear != null && Number(value.evaluationYear) !== evaluationYear) return null
  return {
    version: STRICT_RUNTIME_CLOCK_VERSION,
    airingEvaluatedAt,
    rankingNow,
    airingTimeZone,
    airingLocalDate,
    evaluationYear
  }
}

let strictRuntimeClock = createStrictRuntimeClock()
if (!strictRuntimeClock) throw new Error('strict_runtime_clock_initialization_failed')

function strictRuntimeClockSnapshot () {
  return { ...strictRuntimeClock }
}

/** Install only a manifest-validated temporal input for a resumed certified corpus. */
function setStrictRuntimeClock (value) {
  // Run state, read by every show: installed before the scan's first show and never after.
  if (strictShowContext() || !standaloneStrictContextAllowed()) throw new Error('strict_runtime_clock_frozen')
  const canonical = createStrictRuntimeClock(value)
  if (!canonical) throw new Error('strict_runtime_clock_invalid')
  strictRuntimeClock = canonical
  return strictRuntimeClockSnapshot()
}

/**
 * Strict replay carries only the immutable bulk-export status/date facts, never a mutable
 * schedule hydration.  Keep the grace rule deliberately explicit: a partial AniList end
 * date is not evidence that the finale happened on this frozen local day.  This cannot
 * broaden the canonical profile (untrusted downloads are disabled), and makes the target
 * reproducible by the report on a machine in another time zone.
 */
function strictPinnedAiring (entry, localDate = strictRuntimeClock.airingLocalDate) {
  const status = String(entry?.mediaStatus || entry?.status || '').toUpperCase()
  if (status === 'RELEASING' || entry?.nextAiringEpisode?.episode != null) return true
  const end = entry?.endDate
  const endLocalDate = end?.year && end?.month && end?.day
    ? `${String(end.year).padStart(4, '0')}-${String(end.month).padStart(2, '0')}-${String(end.day).padStart(2, '0')}`
    : null
  return status === 'FINISHED' && endLocalDate === localDate
}


function parseArgs (argv) {
  const out = {
    export: false,
    /** @type {string} raw `2020-now` / `2020-2026` / `2020` (→ now) */
    exportYears: '',
    probeNext: false,
    probeId: null,
    probeBatch: 0,
    probeAll: false,
    reset: false,
    status: false,
    library: path.join(DEFAULT_PROGRESS, 'library-tv.json'),
    progress: DEFAULT_PROGRESS,
    dry: false,
    user: '',
    allFormats: false,
    /** Year-export: MOVIE/OVA/ONA/SPECIAL/TV_SHORT (excludes TV; MUSIC only with --include-music). */
    nonTv: false,
    /** Include AniList MUSIC format in year / all-format exports. */
    includeMusic: false,
    probeIds: '',
    certifiedProbeIds: '',
    metadataResolverSelftest: false,
    verifiedSelectionSelftest: false,
    strictRuntimeCacheSelftest: false,
    certifiedLibrarySelftest: false,
    validateCertifiedLibrary: false,
    // A generic v4 AniList library can be certified for a user/year corpus.  The MAL-top
    // launcher asks for this additional contract so it cannot mistake such a library for a
    // complete, source-pinned popularity universe.
    requireMalUniverse: false,
    targetFormat: null,
    // Worker processes for a complete scan (benchmark-lanes.mjs). Scheduling only: rows,
    // evidence and the manifest fingerprint are the same for any lane count.
    lanes: 1,
    // Shows probed at once in this one process (C1, SPEC-CONCURRENCY.md): each in its own
    // AsyncLocalStorage context (scripts/strict-show-context.mjs). Scheduling only, like lanes.
    concurrency: 1,
    // Speed pass S2: probe processes, each a full engine with `--concurrency` shows at once and its own
    // block of egress IPs (.local/scripts/benchmark-processes.mjs). Scheduling only, like lanes.
    processes: 1,
    // R5 pinned mode: answer requests from an earlier run's response store before the network
    // (identical answers across runs and commits), optionally only answers younger than the bound.
    reuseFrom: null,
    maxResponseAgeMs: null,
    // C2 (SPEC-CONCURRENCY.md), benchmark only: nyaa/sukebei and Anime Tosho's feed through K fixed
    // egress IPs (`decodo-dc`; `simulated` only inside the fake-network harness), each at the
    // laptop's own politeness; a run traffic cap; the cross-run `.torrent` store; the whole SeaDex
    // listing once per run. Scheduling and transport only: rows and verdicts do not depend on them.
    egressPool: null,
    egressSize: null,
    egressFirstPort: null,
    egressTrafficCapMb: null,
    // The run-wide ceiling on nyaa/sukebei starts per second across every egress IP (strict-host-pacing.mjs).
    egressNyaaRate: null,
    torrentStore: null,
    seadexWholeDb: false
  }
  const seen = new Set()
  const mark = (flag) => {
    if (seen.has(flag)) throw new Error(`Duplicate argument ${flag}`)
    seen.add(flag)
  }
  const readValue = (flag, index) => {
    const raw = argv[index + 1]
    if (raw == null || String(raw).startsWith('--')) throw new Error(`Missing value for ${flag}`)
    const value = String(raw).trim()
    if (!value || value.includes('\u0000')) throw new Error(`Invalid value for ${flag}`)
    return value
  }
  const positiveInteger = (flag, raw) => {
    if (!/^\d+$/.test(raw)) throw new Error(`Invalid value for ${flag}: expected a positive integer`)
    const value = Number(raw)
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`Invalid value for ${flag}: expected a positive integer`)
    }
    return value
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    mark(a)
    if (a === '--export') out.export = true
    else if (a === '--export-years') {
      out.exportYears = readValue(a, i++)
      parseYearRange(out.exportYears)
    } else if (a === '--probe-next') out.probeNext = true
    else if (a === '--probe-all') out.probeAll = true
    else if (a === '--reset') out.reset = true
    else if (a === '--status') out.status = true
    else if (a === '--dry') out.dry = true
    else if (a === '--metadata-resolver-selftest') out.metadataResolverSelftest = true
    else if (a === '--verified-selection-selftest') out.verifiedSelectionSelftest = true
    else if (a === '--strict-runtime-cache-selftest') out.strictRuntimeCacheSelftest = true
    else if (a === '--certified-library-selftest') out.certifiedLibrarySelftest = true
    else if (a === '--validate-certified-library') out.validateCertifiedLibrary = true
    else if (a === '--require-mal-universe') out.requireMalUniverse = true
    else if (a === '--target-format') {
      out.targetFormat = readValue(a, i++)
      if (out.targetFormat !== 'TV') throw new Error('Only exact TV format is supported for this benchmark subset')
    }
    else if (a === '--user') out.user = readValue(a, i++)
    else if (a === '--all-formats') out.allFormats = true
    else if (a === '--non-tv') out.nonTv = true
    else if (a === '--include-music') out.includeMusic = true
    else if (a === '--probe-ids') out.probeIds = readValue(a, i++)
    else if (a === '--certified-probe-ids') out.certifiedProbeIds = path.resolve(readValue(a, i++))
    else if (a === '--probe-id') out.probeId = positiveInteger(a, readValue(a, i++))
    else if (a === '--probe-batch') out.probeBatch = positiveInteger(a, readValue(a, i++))
    else if (a === '--library') out.library = path.resolve(readValue(a, i++))
    else if (a === '--progress') out.progress = path.resolve(readValue(a, i++))
    else if (a === '--lanes') out.lanes = parseLaneCount(readValue(a, i++))
    else if (a === '--concurrency') {
      out.concurrency = positiveInteger(a, readValue(a, i++))
      if (out.concurrency > MAX_PROBE_CONCURRENCY) throw new Error(`--concurrency must be an integer from 1 to ${MAX_PROBE_CONCURRENCY}`)
    }
    else if (a === '--processes') out.processes = parseProcessCount(readValue(a, i++))
    else if (a === '--reuse-from') out.reuseFrom = path.resolve(readValue(a, i++))
    else if (a === '--max-response-age') out.maxResponseAgeMs = parseMaxResponseAge(readValue(a, i++))
    else if (a === '--egress-pool') {
      out.egressPool = readValue(a, i++)
      if (!['decodo-dc', 'simulated'].includes(out.egressPool)) throw new Error('--egress-pool must be decodo-dc (or simulated, inside the fake-network harness only)')
    }
    else if (a === '--egress-size') {
      out.egressSize = positiveInteger(a, readValue(a, i++))
      if (out.egressSize > 100) throw new Error('--egress-size must be an integer from 1 to 100')
    }
    else if (a === '--egress-first-port') out.egressFirstPort = positiveInteger(a, readValue(a, i++))
    else if (a === '--egress-traffic-cap-mb') out.egressTrafficCapMb = positiveInteger(a, readValue(a, i++))
    else if (a === '--egress-nyaa-rate') {
      out.egressNyaaRate = positiveInteger(a, readValue(a, i++))
      if (out.egressNyaaRate > 20) throw new Error('--egress-nyaa-rate must be an integer from 1 to 20 (nyaa starts per second, run-wide)')
    }
    else if (a === '--torrent-store') out.torrentStore = path.resolve(readValue(a, i++))
    else if (a === '--seadex-whole-db') out.seadexWholeDb = true
    else if (a === '--strict-replay-probes') out.strictReplayOut = path.resolve(readValue(a, i++))
    else if (a === '--replay-ids') out.replayIds = readValue(a, i++)
    else if (a === '--replay-scratch') out.replayScratch = path.resolve(readValue(a, i++))
    else if (a === '--transient-retry') out.transientRetry = true
    else throw new Error(`Unknown argument ${a}`)
  }
  if (out.probeIds && !fs.existsSync(out.probeIds)) {
    const ids = out.probeIds.split(/[\s,]+/).filter(Boolean)
    if (!ids.length || ids.some((value) => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0)) {
      throw new Error('Invalid value for --probe-ids: expected an existing file or positive integer IDs')
    }
  }
  const probeSelectors = [out.probeNext, out.probeId != null, out.probeBatch > 0, out.probeAll, !!out.probeIds, !!out.certifiedProbeIds]
    .filter(Boolean).length
  if (probeSelectors > 1) throw new Error('Conflicting probe selectors; choose exactly one probe command')
  if (out.certifiedProbeIds && (!out.requireMalUniverse || out.targetFormat || out.export || out.exportYears || out.dry || out.status)) {
    throw new Error('--certified-probe-ids requires --require-mal-universe and an unchanged full library, without export, format, dry or status selectors')
  }
  if (out.lanes > 1 && (!(out.probeAll || out.certifiedProbeIds) || out.export || out.exportYears || out.dry)) {
    throw new Error('--lanes needs a complete scan (--probe-all or --certified-probe-ids) without export or dry')
  }
  if (out.concurrency > 1 && (!(out.probeAll || out.certifiedProbeIds) || out.export || out.exportYears || out.dry)) {
    throw new Error('--concurrency needs a complete scan (--probe-all or --certified-probe-ids) without export or dry')
  }
  if (out.concurrency > 1 && out.lanes > 1) throw new Error('Conflicting schedulers; choose --lanes or --concurrency')
  if (out.processes > 1 && (!(out.probeAll || out.certifiedProbeIds) || out.export || out.exportYears || out.dry || out.lanes > 1)) {
    throw new Error('--processes needs a complete scan (--probe-all or --certified-probe-ids) without export, dry or --lanes')
  }
  if ((out.egressSize != null || out.egressFirstPort != null || out.egressTrafficCapMb != null || out.egressNyaaRate != null || out.torrentStore) && !out.egressPool) {
    throw new Error('--egress-size, --egress-first-port, --egress-traffic-cap-mb, --egress-nyaa-rate and --torrent-store need --egress-pool')
  }
  if (out.egressPool) {
    out.egressSize ??= DEFAULT_PROBE_EGRESS_SIZE
    out.egressTrafficCapMb ??= 300
    out.egressNyaaRate ??= STRICT_EGRESS_NYAA_STARTS_PER_SECOND
    out.seadexWholeDb = true
    if (out.egressSize < out.processes) throw new Error(`--egress-size ${out.egressSize} is smaller than --processes ${out.processes}: each process needs its own IPs`)
    if (out.egressFirstPort != null && out.egressFirstPort + out.egressSize - 1 > 10100) throw new Error('--egress-first-port + --egress-size must stay within the fixed-IP ports 10001-10100')
  }
  if ((out.egressPool || out.seadexWholeDb) && (!(out.probeAll || out.certifiedProbeIds) || out.export || out.exportYears || out.dry || out.lanes > 1)) {
    throw new Error('--egress-pool / --seadex-whole-db need a complete scan (--probe-all or --certified-probe-ids) in one process (--concurrency, not --lanes), without export or dry')
  }
  if (out.maxResponseAgeMs != null && !out.reuseFrom) throw new Error('--max-response-age needs --reuse-from')
  if (out.reuseFrom && (!probeSelectors || out.dry || out.export || out.exportYears)) {
    throw new Error('--reuse-from needs a probe command without export or dry')
  }
  if (out.export && out.exportYears) throw new Error('Conflicting exports; choose --export or --export-years')
  if ((out.replayIds != null || out.replayScratch) && !out.strictReplayOut) throw new Error('--replay-ids / --replay-scratch need --strict-replay-probes')
  if (out.strictReplayOut && (probeSelectors || out.reset || out.status || out.dry || out.export || out.exportYears || out.reuseFrom || out.lanes > 1 || out.concurrency > 1 ||
      out.egressPool || out.seadexWholeDb)) {
    throw new Error('--strict-replay-probes re-executes saved rows only; it takes --progress, --library and optional --replay-ids / --replay-scratch')
  }
  if (out.strictReplayOut && out.processes > 1) {
    throw new Error('--strict-replay-probes re-executes saved rows only; it takes --progress, --library and optional --replay-ids / --replay-scratch')
  }
  if (out.allFormats && out.nonTv) throw new Error('Conflicting format scopes; choose --all-formats or --non-tv')
  // A pinned rerun's answers are frozen (R7): asking a swarm again there would break the pin.
  if (out.transientRetry && (!(out.probeAll || out.certifiedProbeIds) || out.reuseFrom || out.dry || out.export || out.exportYears || out.strictReplayOut)) {
    throw new Error('--transient-retry needs a live complete scan (--probe-all or --certified-probe-ids) without --reuse-from, export or dry')
  }
  return out
}

function cliParserSelftest () {
  const parsed = parseArgs([
    '--library', './fixture-library.json',
    '--progress', './fixture-progress',
    '--probe-batch', '7',
    '--dry'
  ])
  assert.equal(parsed.library, path.resolve('./fixture-library.json'))
  assert.equal(parsed.progress, path.resolve('./fixture-progress'))
  assert.equal(parsed.probeBatch, 7)
  assert.equal(parsed.dry, true)
  assert.throws(() => parseArgs(['--unknown']), /Unknown argument --unknown/)
  assert.throws(() => parseArgs(['unexpected']), /Unknown argument unexpected/)
  assert.throws(() => parseArgs(['--library']), /Missing value for --library/)
  assert.throws(() => parseArgs(['--progress', '--status']), /Missing value for --progress/)
  assert.throws(() => parseArgs(['--probe-id', '0']), /positive integer/)
  assert.throws(() => parseArgs(['--probe-id', '1.5']), /positive integer/)
  assert.throws(() => parseArgs(['--probe-batch', 'nope']), /positive integer/)
  assert.throws(() => parseArgs(['--probe-ids', '1,nope']), /Invalid value for --probe-ids/)
  assert.throws(() => parseArgs(['--probe-all', '--probe-all']), /Duplicate argument --probe-all/)
  assert.throws(() => parseArgs(['--probe-id', '1', '--probe-all']), /Conflicting probe selectors/)
  assert.throws(() => parseArgs(['--certified-probe-ids', 'ids.json']), /requires --require-mal-universe/)
  assert.throws(() => parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe', '--probe-all']), /Conflicting probe selectors/)
  assert.throws(() => parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe', '--dry']), /without export, format, dry or status/)
  assert.throws(() => parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe', '--target-format', 'TV']), /without export, format, dry or status/)
  assert.equal(parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe']).certifiedProbeIds, path.resolve('ids.json'))
  assert.equal(parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe']).lanes, 1)
  assert.equal(parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe', '--lanes', '2']).lanes, 2)
  assert.throws(() => parseArgs(['--probe-batch', '3', '--lanes', '2']), /--lanes needs a complete scan/)
  assert.throws(() => parseArgs(['--probe-all', '--lanes', '9']), /--lanes must be an integer/)
  // C2: the egress pool is opt-in, one process, a complete scan; it brings the SeaDex listing along.
  const pooled = parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe', '--concurrency', '8', '--egress-pool', 'decodo-dc'])
  assert.deepEqual([pooled.egressPool, pooled.egressSize, pooled.egressTrafficCapMb, pooled.seadexWholeDb, pooled.processes], ['decodo-dc', 20, 300, true, 1])
  // The run-wide nyaa ceiling over the pool (starts/s across every IP): 5 unless set, pool only.
  assert.equal(pooled.egressNyaaRate, 5)
  assert.equal(parseArgs(['--probe-all', '--egress-pool', 'decodo-dc', '--egress-nyaa-rate', '4']).egressNyaaRate, 4)
  assert.throws(() => parseArgs(['--probe-all', '--egress-pool', 'decodo-dc', '--egress-nyaa-rate', '21']), /from 1 to 20/)
  assert.throws(() => parseArgs(['--probe-all', '--egress-nyaa-rate', '4']), /need --egress-pool/)
  // Speed pass S2: P processes, each with its own IPs (K >= P), a complete scan only, never with lanes.
  assert.equal(parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe', '--processes', '2', '--concurrency', '12', '--egress-pool', 'decodo-dc']).processes, 2)
  assert.throws(() => parseArgs(['--probe-all', '--processes', '9']), /--processes must be an integer from 1 to 8/)
  assert.throws(() => parseArgs(['--probe-batch', '3', '--processes', '2']), /--processes needs a complete scan/)
  assert.throws(() => parseArgs(['--probe-all', '--processes', '2', '--lanes', '2']), /--processes needs a complete scan|choose --lanes/)
  assert.throws(() => parseArgs(['--probe-all', '--processes', '3', '--egress-pool', 'decodo-dc', '--egress-size', '2']), /smaller than --processes/)
  const unpooled = parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe', '--concurrency', '8'])
  assert.deepEqual([unpooled.egressPool, unpooled.seadexWholeDb, unpooled.torrentStore], [null, false, null])
  assert.equal(parseArgs(['--probe-all', '--egress-pool', 'decodo-dc', '--egress-size', '3', '--egress-traffic-cap-mb', '50']).egressSize, 3)
  assert.throws(() => parseArgs(['--probe-all', '--egress-pool', 'socks5']), /--egress-pool must be decodo-dc/)
  assert.throws(() => parseArgs(['--probe-all', '--egress-size', '3']), /need --egress-pool/)
  assert.throws(() => parseArgs(['--probe-all', '--egress-first-port', '10011']), /need --egress-pool/)
  assert.equal(parseArgs(['--probe-all', '--egress-pool', 'decodo-dc', '--egress-first-port', '10011']).egressFirstPort, 10011)
  assert.throws(() => parseArgs(['--probe-all', '--egress-pool', 'decodo-dc', '--egress-size', '101']), /from 1 to 100/)
  assert.throws(() => parseArgs(['--probe-all', '--lanes', '2', '--egress-pool', 'decodo-dc']), /in one process/)
  assert.throws(() => parseArgs(['--probe-batch', '3', '--egress-pool', 'decodo-dc']), /complete scan/)
  assert.throws(() => parseArgs(['--strict-replay-probes', 'out.json', '--seadex-whole-db']), /re-executes saved rows only|complete scan/)
  const replay = parseArgs(['--strict-replay-probes', 'out.json', '--progress', './run', '--library', './lib.json', '--replay-ids', '1,2'])
  assert.equal(replay.strictReplayOut, path.resolve('out.json'))
  assert.equal(replay.replayIds, '1,2')
  assert.throws(() => parseArgs(['--replay-ids', '1']), /need --strict-replay-probes/)
  assert.throws(() => parseArgs(['--strict-replay-probes', 'out.json', '--probe-all']), /re-executes saved rows only/)
  const pinned = parseArgs(['--certified-probe-ids', 'ids.json', '--require-mal-universe', '--reuse-from', './arm-1', '--max-response-age', '7d'])
  assert.equal(pinned.reuseFrom, path.resolve('./arm-1'))
  assert.equal(pinned.maxResponseAgeMs, 7 * 86_400_000)
  assert.equal(parseArgs(['--probe-all']).reuseFrom, null)
  assert.throws(() => parseArgs(['--probe-all', '--max-response-age', '7d']), /needs --reuse-from/)
  assert.throws(() => parseArgs(['--probe-all', '--reuse-from', './arm-1', '--max-response-age', 'week']), /max-response-age/)
  assert.throws(() => parseArgs(['--status', '--reuse-from', './arm-1']), /needs a probe command/)
  assert.throws(() => parseArgs(['--probe-all', '--dry', '--reuse-from', './arm-1']), /needs a probe command/)
  const targetScope = { ids: [1, 3] }
  const targetedWorkload = { entries: targetScope.ids.map(id => ({ id })) }
  const resumed = { entries: { 1: { status: 'ok' }, 2: { status: 'ok' } } }
  assert.equal(nextPending(targetedWorkload, resumed).id, 3)
  assert.equal(nextPending(targetedWorkload, resumed, new Set([3])), null)
  resumed.entries[3] = { status: 'miss' }
  assert.equal(nextPending(targetedWorkload, resumed), null)
  resumed.entries[3] = { status: RETRYABLE_SOURCE_FAILURE_STATUS }
  assert.equal(nextPending(targetedWorkload, resumed).id, 3)
  const inventory = ['probe-1.json', 'probe-3.json', 'catalog.json'].map(file => numericProbeFilename(file)?.id).filter(id => id != null)
  assert.doesNotThrow(() => assertTargetedProbeIds(targetScope, inventory, { requireComplete: true }))
  assert.throws(() => assertTargetedProbeIds(targetScope, [...inventory, 2]), /extra_probe/)
  assert.throws(() => parseArgs(['--export', '--export-years', '2020-now']), /Conflicting exports/)
  assert.throws(() => parseArgs(['--all-formats', '--non-tv']), /Conflicting format scopes/)
  assert.throws(() => parseArgs(['--export-years', 'later']), /Bad --export-years/)
}

/**
 * @param {{ allFormats?: boolean, nonTv?: boolean, includeMusic?: boolean }} opts
 * @returns {'tv' | 'non-tv' | 'non-tv-music' | 'all' | 'all-music'}
 */
function yearFormatMode (opts) {
  if (opts.allFormats) return opts.includeMusic ? 'all-music' : 'all'
  if (opts.nonTv) return opts.includeMusic ? 'non-tv-music' : 'non-tv'
  return 'tv'
}

/**
 * @param {string} raw
 * @returns {{ start: number, end: number }}
 */
function parseYearRange (raw) {
  const s = String(raw || '').trim().toLowerCase()
  const nowY = new Date().getFullYear()
  let m = s.match(/^(\d{4})\s*-\s*(now|\d{4})$/)
  if (m) {
    const start = Number(m[1])
    const end = m[2] === 'now' ? nowY : Number(m[2])
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
      throw new Error(`Bad --export-years ${raw}; expected start ≤ end`)
    }
    return { start, end }
  }
  m = s.match(/^(\d{4})$/)
  if (m) return { start: Number(m[1]), end: nowY }
  throw new Error(`Bad --export-years ${raw}; use 2020-now, 2020-2026, or 2020`)
}

/**
 * Resolve the implicit year-coverage directory before acquiring the exclusive benchmark
 * lock. Previously `--export-years` changed `args.progress` after locking the default
 * library directory, allowing two year-export runners to mutate the actual corpus under
 * different, irrelevant locks.
 */
function resolveYearCoveragePaths (args) {
  if (!args?.exportYears) return null
  const range = parseYearRange(args.exportYears)
  const mode = yearFormatMode(args)
  const defaultLibrary = path.join(DEFAULT_PROGRESS, 'library-tv.json')
  let automaticDirectory = false
  // Keep year-coverage artifacts out of the personal-library audit dir so a
  // --probe-all here cannot clobber the existing library catalog/probes.
  if (path.resolve(args.library) === path.resolve(defaultLibrary) &&
      path.resolve(args.progress) === path.resolve(DEFAULT_PROGRESS)) {
    const dirSuffix = mode === 'tv' ? String(range.start) : `${range.start}-${mode}`
    args.progress = path.join(ROOT, 'downloads', `year-coverage-${dirSuffix}`)
    args.library = path.join(args.progress, `library-${range.start}-${range.end}-${mode}.json`)
    automaticDirectory = true
  }
  return { range, mode, automaticDirectory }
}

function sleep (ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function readToken () {
  const loaded = loadAniListToken()
  if (loaded?.token) return loaded.token
  throw new Error('No AniList token found in the configured environment, audit token file, or Shiru login storage')
}

const { anilistGraphql, loadAniListToken } = await import('./anilist-auth.mjs')

async function alGraphql (token, query, variables = {}) {
  return anilistGraphql(query, variables, { token })
}

const MEDIA_FIELDS = `
id
idMal
title { romaji english native userPreferred }
synonyms
format
status
episodes
duration
trailer { id site }
externalLinks { site type url }
isAdult
genres
coverImage { extraLarge large medium }
mediaListEntry { progress status score updatedAt }
nextAiringEpisode { episode timeUntilAiring }
seasonYear
startDate { year month day }
endDate { year month day }
relations { edges { relationType(version:2) node {
  id type format episodes seasonYear startDate { year month day }
  title { romaji english native userPreferred }
  synonyms
} } }
`

async function exportLibrary (token, outPath, opts = {}) {
  const userName = String(opts.user || '').trim()
  let userId = null
  let name = userName
  if (userName) {
    // Someone else's public list, so coverage can be checked against a library that was
    // not the one every rule in this session was tuned against.
    const who = await alGraphql(token, `query ($name: String) { User(name: $name) { id name } }`, { name: userName })
    userId = who.data?.User?.id
    name = who.data?.User?.name || userName
    if (!userId) throw new Error(`AniList user not found or list is private: ${userName}`)
  } else {
    const viewer = await alGraphql(token, `query { Viewer { id name } }`)
    userId = viewer.data.Viewer.id
    name = viewer.data.Viewer.name
  }
  console.log(`User ${name} (${userId}) - ${opts.allFormats ? 'all formats (incl. MUSIC)' : 'TV only'}`)

  const res = await alGraphql(token, `
    query ($id: Int) {
      MediaListCollection(userId: $id, type: ANIME, sort: UPDATED_TIME_DESC, forceSingleCompletedList: true) {
        lists {
          status
          entries {
            progress
            status
            score
            media { ${MEDIA_FIELDS} }
          }
        }
      }
    }
  `, { id: userId })

  const buckets = flattenUserLists(res)
  /** @type {Map<number, any>} */
  const byId = new Map()
  const statusOrder = ['CURRENT', 'REPEATING', 'PAUSED', 'COMPLETED', 'PLANNING', 'DROPPED']
  for (const status of statusOrder) {
    for (const media of buckets[status] || []) {
      if (!media?.id) continue
      if (!opts.allFormats && media.format !== 'TV') continue
      if (byId.has(media.id)) continue
      const progress = Number(media.mediaListEntry?.progress) || 0
      const listStatus = media.mediaListEntry?.status || status
      byId.set(media.id, {
        id: media.id,
        idMal: media.idMal ?? null,
        format: media.format,
        // AniList *release* status — distinct from the user's list status. NOT_YET_RELEASED
        // and CANCELLED entries cannot have a torrent; probing them is noise.
        mediaStatus: media.status || null,
        listStatus,
        progress,
        episodes: media.episodes ?? null,
        duration: media.duration ?? null,
        trailer: media.trailer || null,
        externalLinks: Array.isArray(media.externalLinks) ? media.externalLinks : [],
        title: media.title || {},
        synonyms: media.synonyms || [],
        isAdult: !!media.isAdult,
        genres: media.genres || [],
        coverImage: media.coverImage || null,
        nextAiringEpisode: media.nextAiringEpisode || null,
        seasonYear: media.seasonYear ?? media.startDate?.year ?? null,
        startDate: media.startDate || null,
        endDate: media.endDate || null,
        relations: media.relations || null
      })
    }
  }

  const entries = [...byId.values()]
  entries.sort((a, b) => {
    if (a.id === SEED_ID) return -1
    if (b.id === SEED_ID) return 1
    const ai = statusOrder.indexOf(a.listStatus)
    const bi = statusOrder.indexOf(b.listStatus)
    if (ai !== bi) return ai - bi
    const ta = a.title?.romaji || a.title?.english || ''
    const tb = b.title?.romaji || b.title?.english || ''
    return ta.localeCompare(tb)
  })

  const payload = {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    viewer: { id: userId, name },
    seedId: SEED_ID,
    statuses: statusOrder,
    format: opts.allFormats ? 'ALL' : 'TV',
    count: entries.length,
    entries
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2))
  console.log(`Wrote ${entries.length} entries → ${outPath}`)
  return payload
}

/**
 * Export every AniList anime whose startDate falls in [startYear, endYear] (inclusive).
 * Same entry shape as exportLibrary so --probe-all / --status work unchanged.
 *
 * @param {string} token
 * @param {string} outPath
 * @param {{ startYear: number, endYear: number, allFormats?: boolean, nonTv?: boolean, includeMusic?: boolean }} opts
 */
async function exportYearRange (token, outPath, opts) {
  const startYear = Number(opts.startYear)
  const endYear = Number(opts.endYear)
  // FuzzyDateInt YYYYMMDD — greater than Dec 31 of the prior year; less than Jan 1 of end+1.
  const startDateGreater = (startYear - 1) * 10000 + 1231
  const startDateLesser = (endYear + 1) * 10000
  const mode = yearFormatMode(opts)
  const includeMusic = mode === 'non-tv-music' || mode === 'all-music'
  const formatIn = (mode === 'all' || mode === 'all-music')
    ? null
    : (mode === 'non-tv' || mode === 'non-tv-music')
      ? (includeMusic ? [...NON_TV_FORMATS, 'MUSIC'] : NON_TV_FORMATS)
      : ['TV']
  const formatLabel = mode === 'all-music'
    ? 'all formats (incl. MUSIC)'
    : mode === 'all'
      ? 'all formats except MUSIC'
      : mode === 'non-tv-music'
        ? `non-TV+MUSIC (${[...NON_TV_FORMATS, 'MUSIC'].join(', ')})`
        : mode === 'non-tv'
          ? `non-TV (${NON_TV_FORMATS.join(', ')})`
          : 'TV only'
  console.log(
    `Year range ${startYear}–${endYear} (${formatLabel})` +
    ` · startDate > ${startDateGreater} · startDate < ${startDateLesser}`
  )

  /** @type {Map<number, any>} */
  const byId = new Map()
  let page = 1
  let hasNext = true
  while (hasNext) {
    const variables = {
      page,
      perPage: 50,
      startGreater: startDateGreater,
      startLesser: startDateLesser,
      ...(formatIn ? { formatIn } : {})
    }
    // AniList rejects format_in + format_not together when MUSIC is already in format_in.
    const excludeMusicClause = includeMusic || formatIn?.includes('MUSIC') ? '' : 'format_not: MUSIC'
    const query = formatIn
      ? `
      query ($page: Int, $perPage: Int, $startGreater: FuzzyDateInt, $startLesser: FuzzyDateInt, $formatIn: [MediaFormat]) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(
            type: ANIME
            startDate_greater: $startGreater
            startDate_lesser: $startLesser
            format_in: $formatIn
            ${excludeMusicClause}
            sort: START_DATE
          ) { ${MEDIA_FIELDS} }
        }
      }`
      : `
      query ($page: Int, $perPage: Int, $startGreater: FuzzyDateInt, $startLesser: FuzzyDateInt) {
        Page(page: $page, perPage: $perPage) {
          pageInfo { hasNextPage currentPage lastPage total }
          media(
            type: ANIME
            startDate_greater: $startGreater
            startDate_lesser: $startLesser
            ${excludeMusicClause}
            sort: START_DATE
          ) { ${MEDIA_FIELDS} }
        }
      }`
    const res = await alGraphql(token, query, variables)
    const pageData = res.data?.Page
    const media = pageData?.media || []
    for (const m of media) {
      if (!m?.id || byId.has(m.id)) continue
      byId.set(m.id, {
        id: m.id,
        idMal: m.idMal ?? null,
        format: m.format,
        mediaStatus: m.status || null,
        listStatus: 'YEAR_EXPORT',
        progress: 0,
        episodes: m.episodes ?? null,
        duration: m.duration ?? null,
        trailer: m.trailer || null,
        externalLinks: Array.isArray(m.externalLinks) ? m.externalLinks : [],
        title: m.title || {},
        synonyms: m.synonyms || [],
        isAdult: !!m.isAdult,
        genres: m.genres || [],
        coverImage: m.coverImage || null,
        nextAiringEpisode: m.nextAiringEpisode || null,
        seasonYear: m.seasonYear ?? m.startDate?.year ?? null,
        startDate: m.startDate || null,
        endDate: m.endDate || null,
        relations: m.relations || null
      })
    }
    hasNext = !!pageData?.pageInfo?.hasNextPage
    const total = pageData?.pageInfo?.total
    console.log(
      `  page ${page}${total != null ? `/${Math.ceil(total / 50)}` : ''}` +
      ` · +${media.length} · unique=${byId.size}${total != null ? ` · anilistTotal≈${total}` : ''}`
    )
    page++
    if (hasNext) await sleep(1500)
  }

  const entries = [...byId.values()]
  entries.sort((a, b) => {
    const ya = a.seasonYear || a.startDate?.year || 0
    const yb = b.seasonYear || b.startDate?.year || 0
    if (ya !== yb) return ya - yb
    const ta = a.title?.romaji || a.title?.english || ''
    const tb = b.title?.romaji || b.title?.english || ''
    return ta.localeCompare(tb)
  })

  const payload = {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    viewer: null,
    yearRange: { start: startYear, end: endYear },
    seedId: SEED_ID,
    statuses: ['YEAR_EXPORT'],
    format: mode === 'all-music'
      ? 'ALL'
      : mode === 'all'
        ? 'ALL_EXCEPT_MUSIC'
        : mode === 'non-tv-music'
          ? 'NON_TV_MUSIC'
          : mode === 'non-tv'
            ? 'NON_TV'
            : 'TV',
    formats: formatIn,
    count: entries.length,
    entries
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2))
  console.log(`Wrote ${entries.length} entries → ${outPath}`)
  return payload
}

async function fetchAniMappings (anilistId, {
  // Target preparation happens between cascades. The global wrapper deliberately rejects
  // late cascade work after endRun; using it here made every second entry fail locally.
  fetchImpl = strictAutoGrabTransport.fetchPostCascadeVerification,
  sleepImpl = sleep,
  timeoutMs = ANIZIP_TARGET_MAPPING_TIMEOUT_MS,
  retries = ANIZIP_TARGET_MAPPING_RETRIES
} = {}) {
  const id = Number(anilistId)
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`ani_zip_target_id_invalid:${String(anilistId)}`)
  if (typeof fetchImpl !== 'function') throw new Error('ani_zip_target_fetch_unavailable')
  const endpoint = `${ANIZIP_MAPPINGS_ENDPOINT}?anilist_id=${id}`
  let lastError = null
  // Transport v11 retries this request until it is served (or defers the row): a second retry
  // loop and timeout here would only multiply its waits and cut slow answers.
  const served = strictAutoGrabTransport.deterministic === true && fetchImpl === strictServedOutOfRunFetch()
  if (served) retries = 0

  for (let attempt = 0; attempt <= retries; attempt++) {
    let response
    try {
      response = await fetchImpl(endpoint, {
        headers: { Accept: 'application/json', 'User-Agent': UA },
        ...(served ? {} : { signal: AbortSignal.timeout(timeoutMs) })
      })
    } catch (error) {
      lastError = error
      if (attempt >= retries) break
      await sleepImpl(ANIZIP_TARGET_MAPPING_RETRY_DELAY_MS * (2 ** attempt))
      continue
    }

    const retryableStatus = response.status === 429 || response.status >= 500
    if (retryableStatus) {
      lastError = new Error(`HTTP ${response.status}`)
      try { await response.body?.cancel() } catch {}
      if (attempt >= retries) break
      await sleepImpl(ANIZIP_TARGET_MAPPING_RETRY_DELAY_MS * (2 ** attempt))
      continue
    }
    if (!response.ok && response.status !== 404) {
      try { await response.body?.cancel() } catch {}
      throw new Error(`ani_zip_target_mapping_rejected:${id}:HTTP_${response.status}`)
    }
    if (response.ok && response.status !== 200) {
      lastError = new Error(`unexpected HTTP ${response.status}`)
      try { await response.body?.cancel() } catch {}
      if (attempt >= retries) break
      await sleepImpl(ANIZIP_TARGET_MAPPING_RETRY_DELAY_MS * (2 ** attempt))
      continue
    }

    let bytes
    try {
      bytes = Buffer.from(await response.arrayBuffer())
    } catch (error) {
      lastError = error
      if (attempt >= retries) break
      await sleepImpl(ANIZIP_TARGET_MAPPING_RETRY_DELAY_MS * (2 ** attempt))
      continue
    }
    if (bytes.byteLength > ANIZIP_TARGET_MAPPING_MAX_BYTES) {
      throw new Error(`ani_zip_target_mapping_oversize:${id}:${bytes.byteLength}`)
    }
    const evidenceBase = {
      version: ANIZIP_TARGET_MAPPING_FETCH_VERSION,
      endpoint,
      anilistId: id,
      outcome: response.status === 404 ? 'http_404' : 'response',
      httpStatus: Number(response.status),
      attempts: attempt + 1,
      responseSha256: sha256(bytes),
      responseBytes: bytes.byteLength
    }
    if (response.status === 404) {
      return { mappings: null, evidence: { ...evidenceBase, parsedMappingSha256: null } }
    }

    try {
      const mappings = JSON.parse(bytes.toString('utf8'))
      if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)) {
        throw new Error('response_not_an_object')
      }
      if (!mappings.mappings || typeof mappings.mappings !== 'object' || Array.isArray(mappings.mappings) ||
          Number(mappings.mappings.anilist_id) !== id) {
        throw new Error('response_anilist_identity_mismatch')
      }
      return {
        mappings,
        evidence: {
          ...evidenceBase,
          parsedMappingSha256: sha256(JSON.stringify(mappings))
        }
      }
    } catch (error) {
      lastError = error
      if (attempt >= retries) break
      await sleepImpl(ANIZIP_TARGET_MAPPING_RETRY_DELAY_MS * (2 ** attempt))
    }
  }
  throw new RetryableUpstreamError(
    `ani_zip_target_mapping_unavailable:${id}:attempts_${retries + 1}:${String(lastError?.message || lastError || 'unknown')}`,
    { cause: lastError || undefined }
  )
}

async function aniZipMappingFetchSelftest () {
  const response = (status, body) => ({
    status,
    ok: status >= 200 && status < 300,
    arrayBuffer: async () => Buffer.from(body)
  })
  const delays = []
  const seenSignals = []
  let attempts = 0
  const body = JSON.stringify({ mappings: { anilist_id: 42, anidb_id: 7 }, titles: { en: 'Fixture' } })
  const previousGlobalFetch = globalThis.fetch
  const previousPreparationFetch = strictAutoGrabTransport.fetchPostCascadeVerification
  try {
    globalThis.fetch = async () => { throw new Error('cascade_deadline_aborted') }
    let preparations = 0
    strictAutoGrabTransport.fetchPostCascadeVerification = async () => {
      preparations++
      return response(200, body)
    }
    for (let entry = 0; entry < 2; entry++) {
      assert.equal((await fetchAniMappings(42)).mappings.mappings.anilist_id, 42)
    }
    assert.equal(preparations, 2, 'successive target lookups must bypass the closed cascade wrapper')
  } finally {
    globalThis.fetch = previousGlobalFetch
    strictAutoGrabTransport.fetchPostCascadeVerification = previousPreparationFetch
  }
  const recovered = await fetchAniMappings(42, {
    fetchImpl: async (_url, options) => {
      attempts++
      seenSignals.push(options?.signal)
      return attempts === 1 ? response(503, 'unavailable') : response(200, body)
    },
    sleepImpl: async (ms) => { delays.push(ms) }
  })
  assert.equal(recovered.mappings.mappings.anilist_id, 42)
  assert.deepEqual(delays, [ANIZIP_TARGET_MAPPING_RETRY_DELAY_MS])
  assert.ok(seenSignals.every((signal) => signal instanceof AbortSignal))
  assert.deepEqual(recovered.evidence, {
    version: ANIZIP_TARGET_MAPPING_FETCH_VERSION,
    endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?anilist_id=42`,
    anilistId: 42,
    outcome: 'response',
    httpStatus: 200,
    attempts: 2,
    responseSha256: sha256(Buffer.from(body)),
    responseBytes: Buffer.byteLength(body),
    parsedMappingSha256: sha256(JSON.stringify(JSON.parse(body)))
  })

  const absentBody = '"Not Found"'
  const absent = await fetchAniMappings(43, {
    fetchImpl: async () => response(404, absentBody),
    sleepImpl: async () => { throw new Error('404 must not retry') }
  })
  assert.equal(absent.mappings, null)
  assert.equal(absent.evidence.outcome, 'http_404')
  assert.equal(absent.evidence.responseSha256, sha256(Buffer.from(absentBody)))
  assert.equal(absent.evidence.parsedMappingSha256, null)

  let malformedAttempts = 0
  await assert.rejects(
    fetchAniMappings(44, {
      fetchImpl: async () => {
        malformedAttempts++
        return response(200, '{broken')
      },
      sleepImpl: async () => {},
      retries: 1
    }),
    /ani_zip_target_mapping_unavailable:44:attempts_2/
  )
  assert.equal(malformedAttempts, 2)

  let identityMismatchAttempts = 0
  await assert.rejects(
    fetchAniMappings(46, {
      fetchImpl: async () => {
        identityMismatchAttempts++
        return response(200, JSON.stringify({ mappings: { anilist_id: 999 } }))
      },
      sleepImpl: async () => {},
      retries: 1
    }),
    (error) => error instanceof RetryableUpstreamError &&
      /response_anilist_identity_mismatch/.test(error.message)
  )
  assert.equal(identityMismatchAttempts, 2)

  let rejectedAttempts = 0
  await assert.rejects(
    fetchAniMappings(45, {
      fetchImpl: async () => {
        rejectedAttempts++
        return response(401, 'denied')
      },
      sleepImpl: async () => { throw new Error('deterministic 4xx must not retry') }
    }),
    /ani_zip_target_mapping_rejected:45:HTTP_401/
  )
  assert.equal(rejectedAttempts, 1)
}

/**
 * Direct, immutable torrent-metadata URLs already carried by the selected row.
 *
 * A merged row can retain more than one provider URL.  Exhaust every such HTTP path
 * before asking a third-party index or joining a magnet swarm: a broken first mirror is
 * not evidence that the selected torrent itself lacks directly retrievable metadata.
 */
function httpTorrentUrls (item) {
  // Production and certification must enumerate the identical direct metadata mirrors,
  // including a merged row's `mirrors` list. Keeping the ordering in torrentId prevents a
  // benchmark from certifying an HTTP route AutoGrab would not actually exhaust (or vice
  // versa) before it reaches the last-resort expected-hash magnet.
  return directTorrentMetadataUrls(item)
}

/** Only v1 hexadecimal hashes can be safely looked up on AnimeTosho's hash endpoint. */
function normalizeV1InfoHash (value) {
  const hash = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

function torrentMetadataCacheKey (expectedInfoHash, url) {
  return `${expectedInfoHash || 'none'}\u0000${String(url || '')}`
}

function torrentMetadataCacheKeyParts (key) {
  if (typeof key !== 'string' || !key) return null
  const separator = key.indexOf('\u0000')
  if (separator <= 0 || separator !== key.lastIndexOf('\u0000')) return null
  const expectedInfoHash = normalizeV1InfoHash(key.slice(0, separator))
  const route = key.slice(separator + 1)
  if (!expectedInfoHash || !route) return null
  return { expectedInfoHash, route }
}

function torrentMetadataCacheDirectory (progressDir) {
  return path.join(path.resolve(progressDir), TORRENT_MANIFEST_CACHE_DIRECTORY)
}

function torrentMetadataCacheRecordPath (progressDir, key, expectedInfoHash) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  const parts = torrentMetadataCacheKeyParts(key)
  if (!progressDir || !expected || parts?.expectedInfoHash !== expected) return null
  return path.join(torrentMetadataCacheDirectory(progressDir), expected, `${sha256(key)}.json`)
}

const TORRENT_METADATA_CACHE_RECORD_KEYS = [
  'version', 'cacheKey', 'cacheKeySha256', 'route', 'expectedInfoHash', 'source', 'url',
  'fetchStatus', 'fetchReason', 'manifest', 'manifestSha256', 'torrentEvidencePath',
  'torrentSha256', 'torrentBytes'
]

function validTorrentMetadataCacheRecord (record, key, expectedInfoHash) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  const parts = torrentMetadataCacheKeyParts(key)
  return (
    !!expected &&
    parts?.expectedInfoHash === expected &&
    hasExactKeys(record, TORRENT_METADATA_CACHE_RECORD_KEYS) &&
    record.version === TORRENT_MANIFEST_CACHE_VERSION &&
    record.cacheKey === key &&
    record.cacheKeySha256 === sha256(key) &&
    record.route === parts.route &&
    record.expectedInfoHash === expected &&
    typeof record.source === 'string' && !!record.source &&
    (record.url === null || typeof record.url === 'string') &&
    record.fetchStatus === 'fetched' &&
    record.fetchReason === null &&
    normalizeV1InfoHash(record?.manifest?.infoHash) === expected &&
    record.manifestSha256 === sha256(JSON.stringify(record.manifest)) &&
    typeof record.torrentEvidencePath === 'string' && !!record.torrentEvidencePath &&
    /^[a-f0-9]{64}$/i.test(String(record.torrentSha256 || '')) &&
    Number.isSafeInteger(record.torrentBytes) && record.torrentBytes > 0
  )
}

function cachedEvidencePath (progressDir, relativePath) {
  const stored = String(relativePath || '').replace(/\\/g, '/')
  if (!stored || path.isAbsolute(stored) || stored.split('/').some((part) => !part || part === '.' || part === '..')) return null
  const base = path.resolve(progressDir)
  const resolved = path.resolve(base, ...stored.split('/'))
  const relative = path.relative(base, resolved)
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null
  return resolved
}

/**
 * Re-parse one immutable byte receipt before reusing its one small cache record. Each
 * hash/route pair lives in its own atomic JSON file, so checkpointing a new torrent is
 * O(1) instead of serialising every torrent seen earlier in the run.
 */
async function cachedTorrentManifest (progressDir, key, expectedInfoHash) {
  const target = torrentMetadataCacheRecordPath(progressDir, key, expectedInfoHash)
  if (!target || !fs.existsSync(target)) return null
  let record
  try {
    record = JSON.parse(fs.readFileSync(target, 'utf8'))
  } catch {
    return null
  }
  if (!validTorrentMetadataCacheRecord(record, key, expectedInfoHash)) return null
  const evidencePath = cachedEvidencePath(progressDir, record.torrentEvidencePath)
  if (!evidencePath || !fs.existsSync(evidencePath) || sha256File(evidencePath) !== record.torrentSha256) return null
  if (record.torrentBytes !== fs.statSync(evidencePath).size) return null
  try {
    const manifest = normalizeTorrentManifest(await parseTorrent(fs.readFileSync(evidencePath)))
    if (JSON.stringify(manifest) !== JSON.stringify(record.manifest)) return null
  } catch {
    return null
  }
  return {
    expectedInfoHash: record.expectedInfoHash,
    source: record.source,
    url: record.url,
    fetchStatus: record.fetchStatus,
    fetchReason: record.fetchReason,
    manifest: record.manifest,
    manifestSha256: record.manifestSha256,
    torrentEvidencePath: record.torrentEvidencePath,
    torrentSha256: record.torrentSha256,
    torrentBytes: record.torrentBytes,
    cacheHit: true
  }
}

function cacheTorrentManifest (progressDir, key, sourceRecord) {
  if (!progressDir || sourceRecord?.fetchStatus !== 'fetched' || !sourceRecord.manifest) return
  const expected = normalizeV1InfoHash(sourceRecord.expectedInfoHash)
  const parts = torrentMetadataCacheKeyParts(key)
  const target = torrentMetadataCacheRecordPath(progressDir, key, expected)
  if (!target || parts?.expectedInfoHash !== expected || normalizeV1InfoHash(sourceRecord.manifest.infoHash) !== expected) return

  // Target/verifier output never belongs in this immutable metadata receipt. A later
  // target always recomputes its own file-selection and delivery verdict.
  const record = {
    version: TORRENT_MANIFEST_CACHE_VERSION,
    cacheKey: key,
    cacheKeySha256: sha256(key),
    route: parts.route,
    expectedInfoHash: expected,
    source: String(sourceRecord.source || ''),
    url: sourceRecord.url == null ? null : String(sourceRecord.url),
    fetchStatus: 'fetched',
    fetchReason: null,
    manifest: sourceRecord.manifest,
    manifestSha256: sourceRecord.manifestSha256,
    torrentEvidencePath: sourceRecord.torrentEvidencePath,
    torrentSha256: sourceRecord.torrentSha256,
    torrentBytes: sourceRecord.torrentBytes
  }
  if (!validTorrentMetadataCacheRecord(record, key, expected)) return

  fs.mkdirSync(path.dirname(target), { recursive: true })
  const staged = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.partial`
  try {
    fs.writeFileSync(staged, JSON.stringify(record, null, 2))
    const stagedRecord = JSON.parse(fs.readFileSync(staged, 'utf8'))
    if (!validTorrentMetadataCacheRecord(stagedRecord, key, expected)) {
      throw new Error('metadata_cache_staged_record_invalid')
    }
    // One benchmark process owns the progress lock. A valid immutable record never needs
    // rewriting; a malformed partial/old record can be discarded without compatibility.
    if (fs.existsSync(target)) {
      try {
        const existing = JSON.parse(fs.readFileSync(target, 'utf8'))
        if (validTorrentMetadataCacheRecord(existing, key, expected)) return
      } catch {}
      fs.unlinkSync(target)
    }
    fs.renameSync(staged, target)
  } catch (error) {
    console.warn(`  metadata cache checkpoint failed: ${String(error?.message || error).slice(0, 120)}`)
  } finally {
    if (fs.existsSync(staged)) {
      try { fs.unlinkSync(staged) } catch {}
    }
  }
}
async function waitForTorrentMetadataSlot (budget) {
  const now = Date.now()
  const variables = strictShowVariables()
  const due = Math.max(now, variables.nextTorrentMetadataRequestAt)
  variables.nextTorrentMetadataRequestAt = due + TORRENT_MANIFEST_GAP_MS
  return due <= now || await waitWithinMetadataBudget(due - now, budget)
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

/**
 * Keep the exact metadata bytes outside the JSON row. The report re-parses this file and
 * compares it with `manifest`, which is what binds a saved list of video paths to the
 * torrent's info hash after the live HTTP response is gone.
 */
function persistTorrentEvidence (progressDir, bytes, manifest) {
  const infoHash = String(manifest?.infoHash || '').trim().toLowerCase()
  const torrentSha256 = sha256(bytes)
  if (!/^[a-f0-9]{40,64}$/i.test(infoHash) || !/^[a-f0-9]{64}$/i.test(torrentSha256)) {
    throw new Error('torrent_evidence_identity_invalid')
  }
  const relativePath = path.posix.join('selected-torrent-metadata', `${infoHash}-${torrentSha256}.torrent`)
  const evidencePath = path.join(progressDir, ...relativePath.split('/'))
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
  if (fs.existsSync(evidencePath)) {
    if (sha256File(evidencePath) !== torrentSha256) throw new Error('torrent_evidence_hash_collision')
  } else {
    const stagedPath = `${evidencePath}.${process.pid}.${Date.now()}.partial`
    fs.writeFileSync(stagedPath, bytes)
    if (sha256File(stagedPath) !== torrentSha256) throw new Error('torrent_evidence_write_hash_mismatch')
    fs.renameSync(stagedPath, evidencePath)
  }
  return { torrentEvidencePath: relativePath, torrentSha256, torrentBytes: bytes.byteLength }
}

/**
 * A flat hash response and each richer episode response decide which HTTP metadata routes
 * must be exhausted before magnet is allowed. Preserve their raw JSON separately from the
 * row, so the report can replay the exact same hash/EID inventory instead of trusting a
 * hand-written list of mirrors.
 */
function persistMetadataLookupEvidence (progressDir, kind, url, bytes) {
  if (!progressDir || !['animetosho_exact_hash', 'animetosho_exact_hash_eid'].includes(kind) ||
      typeof url !== 'string' || !url || !(bytes instanceof Uint8Array)) {
    throw new Error('metadata_lookup_evidence_identity_invalid')
  }
  const lookupSha256 = sha256(bytes)
  if (!/^[a-f0-9]{64}$/i.test(lookupSha256)) throw new Error('metadata_lookup_evidence_hash_invalid')
  const relativePath = path.posix.join('selected-torrent-metadata-index', `${kind}-${lookupSha256}.json`)
  const evidencePath = path.join(progressDir, ...relativePath.split('/'))
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
  if (fs.existsSync(evidencePath)) {
    if (sha256File(evidencePath) !== lookupSha256) throw new Error('metadata_lookup_evidence_hash_collision')
  } else {
    const stagedPath = `${evidencePath}.${process.pid}.${Date.now()}.partial`
    fs.writeFileSync(stagedPath, bytes)
    if (sha256File(stagedPath) !== lookupSha256) throw new Error('metadata_lookup_evidence_write_hash_mismatch')
    fs.renameSync(stagedPath, evidencePath)
  }
  return {
    version: 'selected-torrent-metadata-lookup-evidence-v1',
    kind,
    url,
    path: relativePath,
    sha256: lookupSha256,
    bytes: bytes.byteLength
  }
}

function unavailableTorrentManifest (source, url, expectedInfoHash, fetchReason, extra = {}) {
  return {
    source,
    url: url || null,
    expectedInfoHash: expectedInfoHash || null,
    fetchStatus: 'unavailable',
    fetchReason,
    manifest: null,
    manifestSha256: null,
    ...extra
  }
}

const METADATA_RESOLVER_DEADLINE_REASON = 'metadata_resolver_deadline_exhausted'

/** A monotonic clock avoids a system-clock adjustment extending the resolver deadline. */
function createMetadataResolverBudget (budgetMs = TORRENT_METADATA_RESOLVER_BUDGET_MS) {
  if (!Number.isSafeInteger(budgetMs) || budgetMs <= 0) throw new Error('metadata_resolver_budget_invalid')
  const controller = new AbortController()
  const startedAt = performance.now()
  const closeReserveMs = Math.min(TORRENT_METADATA_DEADLINE_CLOSE_RESERVE_MS, Math.max(1, Math.floor(budgetMs / 10)))
  const operationMs = Math.max(1, budgetMs - closeReserveMs)
  const budget = {
    budgetMs,
    startedAt,
    deadlineAt: startedAt + operationMs,
    controller,
    signal: controller.signal,
    timer: null
  }
  budget.timer = setTimeout(() => {
    controller.abort(new Error(METADATA_RESOLVER_DEADLINE_REASON))
  }, operationMs)
  budget.timer.unref?.()
  return budget
}

function closeMetadataResolverBudget (budget) {
  if (budget?.timer) clearTimeout(budget.timer)
}

async function runWithMetadataResolverBudget (operation, budgetMs = TORRENT_METADATA_RESOLVER_BUDGET_MS) {
  const budget = createMetadataResolverBudget(budgetMs)
  try {
    return await operation(budget)
  } finally {
    closeMetadataResolverBudget(budget)
  }
}

function remainingMetadataBudgetMs (budget) {
  if (!budget || budget.signal?.aborted) return 0
  return Math.max(0, Math.floor(budget.deadlineAt - performance.now()))
}

function metadataBudgetExhausted (budget) {
  return !budget || budget.signal?.aborted || remainingMetadataBudgetMs(budget) <= 0
}

/** Sleep without ever crossing the one resolver deadline. A re-execution (R6) does not wait: see `strictReplayPacing`. */
function waitWithinMetadataBudget (delayMs, budget) {
  if (delayMs <= 0 || strictReplayPacing()) return Promise.resolve(!metadataBudgetExhausted(budget))
  const remaining = remainingMetadataBudgetMs(budget)
  if (remaining <= 0) return Promise.resolve(false)
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      budget.signal.removeEventListener('abort', onAbort)
      resolve(value)
    }
    const onAbort = () => finish(false)
    const timer = setTimeout(() => finish(delayMs <= remaining && !metadataBudgetExhausted(budget)), Math.min(delayMs, remaining))
    budget.signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Bound non-cancellable setup (module loading) without letting its later completion act. */
function raceMetadataBudget (promise, budget) {
  if (metadataBudgetExhausted(budget)) return Promise.reject(new Error(METADATA_RESOLVER_DEADLINE_REASON))
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      budget.signal.removeEventListener('abort', onAbort)
      fn(value)
    }
    const onAbort = () => finish(reject, new Error(METADATA_RESOLVER_DEADLINE_REASON))
    budget.signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(promise).then(
      (value) => finish(resolve, value),
      (error) => finish(reject, error)
    )
  })
}

function metadataDeadlineManifest (source, url, expectedInfoHash, status = 'aborted') {
  return {
    ...unavailableTorrentManifest(source, url, expectedInfoHash, METADATA_RESOLVER_DEADLINE_REASON),
    fetchStatus: status
  }
}

/**
 * Combine an 8-second route timeout with the one resolver deadline. The returned signal is
 * owned by the current operation and is always detached before that operation returns.
 */
function metadataRequestAbortScope (budget) {
  const remaining = remainingMetadataBudgetMs(budget)
  if (remaining <= 0) return null
  const controller = new AbortController()
  const deadlineLimited = remaining <= TORRENT_MANIFEST_TIMEOUT_MS
  let cause = null
  const abort = (nextCause) => {
    if (controller.signal.aborted) return
    cause = nextCause
    controller.abort(new Error(nextCause === 'deadline'
      ? METADATA_RESOLVER_DEADLINE_REASON
      : 'torrent_metadata_timeout'))
  }
  const onBudgetAbort = () => abort('deadline')
  budget.signal.addEventListener('abort', onBudgetAbort, { once: true })
  const timer = setTimeout(() => abort(deadlineLimited ? 'deadline' : 'route_timeout'), Math.min(TORRENT_MANIFEST_TIMEOUT_MS, remaining))
  timer.unref?.()
  return {
    controller,
    signal: controller.signal,
    cause: () => cause,
    close: () => {
      clearTimeout(timer)
      budget.signal.removeEventListener('abort', onBudgetAbort)
    }
  }
}

function metadataResolverAttempt (method, result) {
  return {
    method,
    source: result?.source || null,
    url: result?.url || null,
    status: result?.fetchStatus || result?.status || 'unavailable',
    reason: result?.fetchReason || result?.reason || null,
    ...(result?.cacheHit ? { cacheHit: true } : {}),
    ...(result?.observedInfoHash ? { observedInfoHash: result.observedInfoHash } : {}),
    ...(Number.isFinite(result?.peers) ? { peers: result.peers } : {}),
    ...(Array.isArray(result?.httpAttempts) ? { httpAttempts: result.httpAttempts } : {}),
    ...(result?.sourceEvidence ? { sourceEvidence: result.sourceEvidence } : {}),
    ...(Array.isArray(result?.enrichments) ? { enrichments: result.enrichments } : {}),
    ...(Number.isSafeInteger(result?.enrichmentOverflow) ? { enrichmentOverflow: result.enrichmentOverflow } : {}),
    ...(Number.isSafeInteger(result?.metadataUrlOverflow) ? { metadataUrlOverflow: result.metadataUrlOverflow } : {}),
    ...(typeof result?.inventoryIncomplete === 'boolean' ? { inventoryIncomplete: result.inventoryIncomplete } : {}),
    ...(Array.isArray(result?.routingOverflow) ? { routingOverflow: result.routingOverflow } : {}),
    // The exact-hash lookup inventory makes the last-resort claim independently auditable:
    // a reporter can require a later metadata attempt for every URL not already attempted
    // as candidate-carried metadata before it accepts a magnet-only resolution.
    ...(Array.isArray(result?.metadataUrls) ? { metadataUrls: result.metadataUrls } : {})
  }
}

function withMetadataResolverTrace (result, expectedInfoHash, attempts, budget) {
  const elapsedMs = Math.max(0, Math.ceil(performance.now() - budget.startedAt))
  return {
    ...result,
    expectedInfoHash: expectedInfoHash || null,
    metadataResolver: {
      // v7 adds one total wall-clock budget and explicit aborted/skipped route receipts.
      // v8 (transport v9): Anime Tosho rows name their nyaa listing, so the exact-hash
      // inventory also carries nyaa's own `/download/<id>.torrent`.
      version: 'selected-torrent-metadata-v8',
      expectedInfoHash: expectedInfoHash || null,
      budgetMs: budget.budgetMs,
      elapsedMs,
      deadlineExhausted: attempts.some((attempt) => attempt.reason === METADATA_RESOLVER_DEADLINE_REASON),
      attempts
    }
  }
}

/** Only transient transport failures may be retried; wrong/invalid metadata is evidence. */
function retryableTorrentMetadataResult (result) {
  if (!result || result.fetchStatus === 'fetched' || result.cacheHit) return false
  const reason = String(result.fetchReason || result.reason || '')
  if (result.fetchStatus === 'http_error') return /^http_(?:429|5\d\d)$/i.test(reason)
  if (result.fetchStatus !== 'unavailable') return false
  return /abort|timeout|network|fetch|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|TypeError/i.test(reason)
}

/**
 * Retry a single direct/index metadata operation before the resolver is allowed to advance
 * to the next method.  The short attempt ledger makes it auditable that magnet metadata was
 * genuinely the final option, not a shortcut after one transient 503.
 * @template T
 * @param {() => Promise<T>} operation
 * @returns {Promise<T & { httpAttempts?: Array<{ attempt: number, maxAttempts: number, status: string, reason: string|null, retryDelayMs: number|null }> }>}
 */
async function retryTorrentMetadataOperation (operation, budget) {
  const attempts = []
  const maxAttempts = TORRENT_METADATA_HTTP_RETRIES + 1
  /** @type {any} */
  let result = null
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (metadataBudgetExhausted(budget)) {
      result = metadataDeadlineManifest(
        result?.source || 'metadata_resolver',
        result?.url || null,
        result?.expectedInfoHash || null,
        attempt === 1 ? 'aborted' : 'skipped'
      )
      attempts.push({ attempt, maxAttempts, status: result.fetchStatus, reason: result.fetchReason, retryDelayMs: null })
      return { ...result, ...(attempts.length > 1 ? { httpAttempts: attempts } : {}) }
    }
    result = await operation()
    const retryable = retryableTorrentMetadataResult(result)
    const retryDelayMs = retryable && attempt < maxAttempts
      ? TORRENT_METADATA_RETRY_DELAY_MS * attempt
      : null
    attempts.push({
      attempt,
      maxAttempts,
      status: String(result?.fetchStatus || 'unavailable'),
      reason: result?.fetchReason || result?.reason || null,
      retryDelayMs
    })
    if (retryDelayMs == null) return { ...result, ...(attempts.length > 1 ? { httpAttempts: attempts } : {}) }
    if (!await waitWithinMetadataBudget(retryDelayMs, budget)) {
      const skippedAttempt = attempt + 1
      result = metadataDeadlineManifest(result?.source, result?.url, result?.expectedInfoHash, 'skipped')
      attempts.push({
        attempt: skippedAttempt,
        maxAttempts,
        status: result.fetchStatus,
        reason: result.fetchReason,
        retryDelayMs: null
      })
      return { ...result, httpAttempts: attempts }
    }
  }
  return { ...result, ...(attempts.length > 1 ? { httpAttempts: attempts } : {}) }
}

function torrentMetadataReadError (code) {
  const error = new Error(code)
  error.code = code
  return error
}

/**
 * `Response.arrayBuffer()` allocates and waits without an incremental ceiling.  The
 * benchmark must apply the same bounded body rule as production before it decides a direct
 * verifier failed; otherwise an endless metadata response can hang a corpus or consume its
 * memory before the resolver ever reaches the next safe route.
 */
async function readBoundedTorrentManifestBytes (response, controller) {
  const declaredLength = Number(response?.headers?.get?.('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > TORRENT_MANIFEST_MAX_BYTES) {
    const error = torrentMetadataReadError('torrent_metadata_too_large')
    try { await response?.body?.cancel?.() } catch (_) {}
    controller.abort(error)
    throw error
  }
  const reader = response?.body?.getReader?.()
  if (!reader) throw torrentMetadataReadError('torrent_metadata_stream_unavailable')
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value)
      total += chunk.byteLength
      if (total > TORRENT_MANIFEST_MAX_BYTES) {
        const error = torrentMetadataReadError('torrent_metadata_too_large')
        try { await reader.cancel(error) } catch (_) {}
        controller.abort(error)
        throw error
      }
      chunks.push(chunk)
    }
  } finally {
    try { reader.releaseLock?.() } catch (_) {}
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/**
 * Read direct HTTP metadata, and refuse a successful HTTP status unless the immutable
 * `info` dictionary hashes to the exact torrent that AutoGrab selected. A tracker mirror
 * returning a different `.torrent` is evidence of a transport failure, never a substitute.
 */
async function fetchTorrentManifestAt (url, progressDir, { source = 'http_torrent', expectedInfoHash = null, fetchImpl = globalThis.fetch, budget } = {}) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  if (!expected) return unavailableTorrentManifest(source, url, null, 'candidate_infohash_unavailable')
  if (typeof fetchImpl !== 'function') return unavailableTorrentManifest(source, url, expected, 'torrent_metadata_fetch_unavailable')
  const scope = metadataRequestAbortScope(budget)
  if (!scope) return metadataDeadlineManifest(source, url, expected)
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': UA }, signal: scope.signal })
    if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
      try { await res.body?.cancel?.() } catch (_) {}
      return metadataDeadlineManifest(source, url, expected)
    }
    if (!res.ok) {
      try { await res.body?.cancel?.() } catch (_) {}
      return { ...unavailableTorrentManifest(source, url, expected, `http_${res.status}`), fetchStatus: 'http_error' }
    }
    const bytes = await readBoundedTorrentManifestBytes(res, scope.controller)
    if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
      return metadataDeadlineManifest(source, url, expected)
    }
    if (bytes.byteLength < 16) {
      return { ...unavailableTorrentManifest(source, url, expected, 'torrent_metadata_too_small'), fetchStatus: 'invalid' }
    }
    const manifest = normalizeTorrentManifest(await parseTorrent(bytes))
    if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
      return metadataDeadlineManifest(source, url, expected)
    }
    const observedInfoHash = normalizeV1InfoHash(manifest.infoHash)
    if (observedInfoHash !== expected) {
      return {
        ...unavailableTorrentManifest(source, url, expected, 'torrent_infohash_mismatch'),
        fetchStatus: 'invalid',
        observedInfoHash: manifest.infoHash || null
      }
    }
    return {
      source,
      url,
      expectedInfoHash: expected,
      fetchStatus: 'fetched',
      fetchReason: null,
      manifest,
      manifestSha256: sha256(JSON.stringify(manifest)),
      ...persistTorrentEvidence(progressDir, bytes, manifest)
    }
  } catch (error) {
    const code = String(error?.code || '')
    if (code === 'torrent_metadata_too_large') {
      return { ...unavailableTorrentManifest(source, url, expected, code), fetchStatus: 'too_large' }
    }
    if (code === 'torrent_metadata_stream_unavailable') {
      return { ...unavailableTorrentManifest(source, url, expected, code), fetchStatus: 'invalid' }
    }
    if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
      return metadataDeadlineManifest(source, url, expected)
    }
    return unavailableTorrentManifest(
      source,
      url,
      expected,
      scope.cause() === 'route_timeout'
        ? `torrent_metadata_timeout:${TORRENT_MANIFEST_TIMEOUT_MS}ms`
        : String(error?.name || error?.message || 'torrent_metadata_fetch_failed').slice(0, 120)
    )
  } finally {
    scope.close()
  }
}

/**
 * Cache only raw, hash-bound metadata by immutable hash/URL. The persisted cache survives a
 * safe resume and is validated against its raw bytes before use. There is deliberately no
 * shared in-flight promise: each selected torrent owns its complete 45-second deadline.
 *
 * Resume (documented, C3 verifier finding on 50f40783): a row re-probed after its pass was killed
 * may read a manifest its own killed attempt saved here. Its walk then makes no network request
 * for that `.torrent` (the probe marks the attempt `cacheHit: true` in `metadataResolver`), so its
 * network log is shorter than a serial run's, while every decision is the same: the manifest is
 * re-parsed from the very bytes that attempt was served and hash-checked. This is not specific to
 * concurrency (any killed pass), and the strict report's re-execution reads the same record.
 */
async function fetchCachedTorrentManifestAt (url, progressDir, { source, expectedInfoHash, fetchImpl = globalThis.fetch, budget } = {}) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  if (!expected) return unavailableTorrentManifest(source || 'http_torrent', url, null, 'candidate_infohash_unavailable')
  if (metadataBudgetExhausted(budget)) return metadataDeadlineManifest(source || 'http_torrent', url, expected)
  const immutableKey = torrentMetadataCacheKey(expected, url)
  const cached = await cachedTorrentManifest(progressDir, immutableKey, expected)
  // The byte evidence is immutable but its *route* belongs to this resolver pass.
  // Reparse the persisted torrent before reuse, then relabel it for the direct or exact-index
  // path that actually selected it now.
  if (cached && !metadataBudgetExhausted(budget)) return {
    ...cached,
    source: source || cached.source,
    url,
    expectedInfoHash: expected
  }
  const fetched = await retryTorrentMetadataOperation(async () => {
    if (!await waitForTorrentMetadataSlot(budget)) {
      return metadataDeadlineManifest(source || 'http_torrent', url, expected)
    }
    return fetchTorrentManifestAt(url, progressDir, { source, expectedInfoHash: expected, fetchImpl, budget })
  }, budget)
  if (fetched.fetchStatus === 'fetched' && !metadataBudgetExhausted(budget)) {
    cacheTorrentManifest(progressDir, immutableKey, fetched)
  }
  return fetched
}

function animetoshoHashRows (payload) {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === 'object' && (payload.id || payload.info_hash || payload.torrent_hash)) return [payload]
  if (payload?.torrent && typeof payload.torrent === 'object') return [payload.torrent]
  return animetoshoRows(payload)
}

/**
 * The hash endpoint can return more than one representation of one immutable swarm.  Keep
 * every actual metadata URL in source order: magnet metadata is permissible only after
 * every independently byte-verifiable index mirror has failed.
 *
 * @param {unknown[]} rows
 * @returns {string[]}
 */
function uniqueDirectTorrentMetadataUrls (rows) {
  const urls = []
  const seen = new Set()
  for (const row of rows) {
    for (const rawUrl of httpTorrentUrls(row)) {
      const url = String(rawUrl || '').trim()
      const key = url.toLowerCase()
      if (!url || seen.has(key)) continue
      seen.add(key)
      urls.push(url)
    }
  }
  return urls
}

/**
 * Bound a deduplicated direct-metadata inventory without concealing that it was truncated.
 * A successful member of the bounded prefix is independently hash-verified and therefore
 * useful proof. If none succeeds, the overflow prevents magnet escalation because known
 * direct paths remain untried.
 */
function boundedMetadataUrlPlan (urls) {
  const all = []
  const seen = new Set()
  for (const rawUrl of Array.isArray(urls) ? urls : []) {
    const url = String(rawUrl || '').trim()
    const key = url.toLowerCase()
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

/** AniDB episode ids are positive integer identifiers, not arbitrary JSON values. */
function exactHashEnrichmentPlan (rows) {
  const eids = []
  const seen = new Set()
  for (const row of rows) {
    const eid = Number(row?.anidbEid)
    if (!Number.isSafeInteger(eid) || eid <= 0 || seen.has(eid)) continue
    seen.add(eid)
    eids.push(eid)
  }
  return {
    eids: eids.slice(0, ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS),
    total: eids.length,
    overflow: eids.length > ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS
  }
}

function metadataLookupEnrichmentReceipt (eid, result) {
  return {
    eid,
    url: result?.url || `https://feed.animetosho.net/json/v1/episodes/${eid}`,
    status: result?.fetchStatus || result?.status || 'unavailable',
    reason: result?.fetchReason || result?.reason || null,
    metadataUrls: Array.isArray(result?.metadataUrls) ? result.metadataUrls : [],
    ...(result?.sourceEvidence ? { sourceEvidence: result.sourceEvidence } : {}),
    ...(Array.isArray(result?.httpAttempts) ? { httpAttempts: result.httpAttempts } : {})
  }
}

function skippedMetadataLookupEnrichmentReceipt (eid) {
  return metadataLookupEnrichmentReceipt(eid, {
    source: 'animetosho_hash_eid_lookup',
    url: `https://feed.animetosho.net/json/v1/episodes/${eid}`,
    fetchStatus: 'skipped',
    fetchReason: METADATA_RESOLVER_DEADLINE_REASON,
    metadataUrls: []
  })
}

/**
 * Replay production's rich episode endpoint for one flat exact-hash row. This response is
 * a routing inventory, not a substitute identity: only rows that repeat the selected v1
 * hash may add direct metadata URLs.
 */
async function fetchAnimeToshoMetadataByExactEid (eid, expectedInfoHash, { fetchImpl = globalThis.fetch, progressDir, budget } = {}) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  if (!expected || !Number.isSafeInteger(eid) || eid <= 0) {
    return { ...unavailableTorrentManifest('animetosho_hash_eid_lookup', null, expected, 'animetosho_hash_eid_invalid'), metadataUrls: [] }
  }
  if (typeof fetchImpl !== 'function') {
    return { ...unavailableTorrentManifest('animetosho_hash_eid_lookup', null, expected, 'torrent_metadata_fetch_unavailable'), metadataUrls: [] }
  }
  const url = `https://feed.animetosho.net/json/v1/episodes/${eid}`
  return retryTorrentMetadataOperation(async () => {
    if (!await waitForTorrentMetadataSlot(budget)) {
      return { ...metadataDeadlineManifest('animetosho_hash_eid_lookup', url, expected), metadataUrls: [] }
    }
    const scope = metadataRequestAbortScope(budget)
    if (!scope) return { ...metadataDeadlineManifest('animetosho_hash_eid_lookup', url, expected), metadataUrls: [] }
    try {
      const res = await fetchImpl(url, { headers: { 'User-Agent': UA }, signal: scope.signal })
      if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
        try { await res.body?.cancel?.() } catch (_) {}
        return { ...metadataDeadlineManifest('animetosho_hash_eid_lookup', url, expected), metadataUrls: [] }
      }
      if (!res.ok) {
        try { await res.body?.cancel?.() } catch (_) {}
        return { ...unavailableTorrentManifest('animetosho_hash_eid_lookup', url, expected, `http_${res.status}`), fetchStatus: 'http_error', metadataUrls: [] }
      }
      const bytes = await readBoundedTorrentManifestBytes(res, scope.controller)
      if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
        return { ...metadataDeadlineManifest('animetosho_hash_eid_lookup', url, expected), metadataUrls: [] }
      }
      let sourceEvidence
      try {
        sourceEvidence = persistMetadataLookupEvidence(progressDir, 'animetosho_exact_hash_eid', url, bytes)
      } catch (error) {
        return {
          ...unavailableTorrentManifest('animetosho_hash_eid_lookup', url, expected, String(error?.message || error || 'metadata_lookup_evidence_write_failed').slice(0, 120)),
          fetchStatus: 'invalid',
          metadataUrls: []
        }
      }
      let payload
      try {
        payload = JSON.parse(new TextDecoder().decode(bytes))
      } catch (_) {
        return {
          ...unavailableTorrentManifest('animetosho_hash_eid_lookup', url, expected, 'animetosho_hash_eid_invalid_json'),
          fetchStatus: 'invalid',
          metadataUrls: [],
          sourceEvidence
        }
      }
      if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
        return { ...metadataDeadlineManifest('animetosho_hash_eid_lookup', url, expected), metadataUrls: [] }
      }
      let sawMappedRow = false
      const matchingRows = []
      for (const raw of animetoshoHashRows(payload)) {
        const mapped = mapAnimetoshoRow(raw)
        if (!mapped) continue
        sawMappedRow = true
        if (normalizeV1InfoHash(mapped.infoHash) !== expected) continue
        matchingRows.push(mapped)
      }
      if (matchingRows.length) {
        return {
          source: 'animetosho_hash_eid_lookup',
          url,
          expectedInfoHash: expected,
          fetchStatus: 'matched',
          fetchReason: null,
          mapped: matchingRows[0],
          rows: matchingRows,
          metadataUrls: uniqueDirectTorrentMetadataUrls(matchingRows),
          sourceEvidence
        }
      }
      return {
        ...unavailableTorrentManifest(
          'animetosho_hash_eid_lookup',
          url,
          expected,
          sawMappedRow ? 'animetosho_hash_eid_mismatch' : 'animetosho_hash_eid_not_found'
        ),
        fetchStatus: sawMappedRow ? 'invalid' : 'unavailable',
        metadataUrls: [],
        sourceEvidence
      }
    } catch (error) {
      const code = String(error?.code || '')
      if (code === 'torrent_metadata_too_large') {
        return { ...unavailableTorrentManifest('animetosho_hash_eid_lookup', url, expected, code), fetchStatus: 'too_large', metadataUrls: [] }
      }
      if (code === 'torrent_metadata_stream_unavailable') {
        return { ...unavailableTorrentManifest('animetosho_hash_eid_lookup', url, expected, code), fetchStatus: 'invalid', metadataUrls: [] }
      }
      if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
        return { ...metadataDeadlineManifest('animetosho_hash_eid_lookup', url, expected), metadataUrls: [] }
      }
      return {
        ...unavailableTorrentManifest(
          'animetosho_hash_eid_lookup',
          url,
          expected,
          scope.cause() === 'route_timeout'
            ? `torrent_metadata_timeout:${TORRENT_MANIFEST_TIMEOUT_MS}ms`
            : String(error?.name || error?.message || 'animetosho_hash_eid_lookup_failed').slice(0, 120)
        ),
        metadataUrls: []
      }
    } finally {
      scope.close()
    }
  }, budget)
}

/**
 * AnimeTosho's hash endpoint is an exact address book, not a title search.  Its returned
 * row must re-state the requested hash before we derive any download URL from it.
 */
async function fetchAnimeToshoMetadataByExactHash (expectedInfoHash, { fetchImpl = globalThis.fetch, progressDir, budget } = {}) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  if (!expected) return { ...unavailableTorrentManifest('animetosho_hash_lookup', null, null, 'candidate_infohash_unavailable'), metadataUrls: [], enrichments: [] }
  if (typeof fetchImpl !== 'function') return { ...unavailableTorrentManifest('animetosho_hash_lookup', null, expected, 'torrent_metadata_fetch_unavailable'), metadataUrls: [], enrichments: [] }
  const url = `https://feed.animetosho.net/json?show=torrent&hash=${encodeURIComponent(expected)}`
  const result = await retryTorrentMetadataOperation(async () => {
    if (!await waitForTorrentMetadataSlot(budget)) {
      return { ...metadataDeadlineManifest('animetosho_hash_lookup', url, expected), metadataUrls: [], enrichments: [] }
    }
    const scope = metadataRequestAbortScope(budget)
    if (!scope) return { ...metadataDeadlineManifest('animetosho_hash_lookup', url, expected), metadataUrls: [], enrichments: [] }
    try {
      const res = await fetchImpl(url, { headers: { 'User-Agent': UA }, signal: scope.signal })
      if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
        try { await res.body?.cancel?.() } catch (_) {}
        return { ...metadataDeadlineManifest('animetosho_hash_lookup', url, expected), metadataUrls: [], enrichments: [] }
      }
      if (!res.ok) {
        try { await res.body?.cancel?.() } catch (_) {}
        return { ...unavailableTorrentManifest('animetosho_hash_lookup', url, expected, `http_${res.status}`), fetchStatus: 'http_error', metadataUrls: [], enrichments: [] }
      }
      const bytes = await readBoundedTorrentManifestBytes(res, scope.controller)
      if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
        return { ...metadataDeadlineManifest('animetosho_hash_lookup', url, expected), metadataUrls: [], enrichments: [] }
      }
      let sourceEvidence
      try {
        sourceEvidence = persistMetadataLookupEvidence(progressDir, 'animetosho_exact_hash', url, bytes)
      } catch (error) {
        return {
          ...unavailableTorrentManifest('animetosho_hash_lookup', url, expected, String(error?.message || error || 'metadata_lookup_evidence_write_failed').slice(0, 120)),
          fetchStatus: 'invalid',
          metadataUrls: [],
          enrichments: []
        }
      }
      let payload
      try {
        payload = JSON.parse(new TextDecoder().decode(bytes))
      } catch (_) {
        return {
          ...unavailableTorrentManifest('animetosho_hash_lookup', url, expected, 'animetosho_hash_invalid_json'),
          fetchStatus: 'invalid',
          metadataUrls: [],
          enrichments: [],
          sourceEvidence
        }
      }
      if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
        return {
          ...metadataDeadlineManifest('animetosho_hash_lookup', url, expected),
          metadataUrls: [],
          enrichments: [],
          inventoryIncomplete: true,
          sourceEvidence
        }
      }
      let sawMappedRow = false
      const matchingRows = []
      for (const raw of animetoshoHashRows(payload)) {
        const mapped = mapAnimetoshoRow(raw)
        if (!mapped) continue
        sawMappedRow = true
        if (normalizeV1InfoHash(mapped.infoHash) === expected) matchingRows.push(mapped)
      }
      if (!matchingRows.length) {
        return {
          ...unavailableTorrentManifest(
            'animetosho_hash_lookup',
            url,
            expected,
            sawMappedRow ? 'animetosho_hash_mismatch' : 'animetosho_hash_not_found'
          ),
          fetchStatus: sawMappedRow ? 'invalid' : 'unavailable',
          metadataUrls: [],
          enrichments: [],
          sourceEvidence
        }
      }

      const enrichments = []
      const richRows = []
      const enrichmentPlan = exactHashEnrichmentPlan(matchingRows)
      for (let index = 0; index < enrichmentPlan.eids.length; index++) {
        const eid = enrichmentPlan.eids[index]
        if (metadataBudgetExhausted(budget)) {
          for (const skippedEid of enrichmentPlan.eids.slice(index)) {
            enrichments.push(skippedMetadataLookupEnrichmentReceipt(skippedEid))
          }
          break
        }
        const enrichment = await fetchAnimeToshoMetadataByExactEid(eid, expected, { fetchImpl, progressDir, budget })
        enrichments.push(metadataLookupEnrichmentReceipt(eid, enrichment))
        if (enrichment.fetchStatus === 'matched' && Array.isArray(enrichment.rows)) richRows.push(...enrichment.rows)
        else if (enrichment.fetchStatus === 'matched' && enrichment.mapped) richRows.push(enrichment.mapped)
        if (enrichment.fetchReason === METADATA_RESOLVER_DEADLINE_REASON) {
          for (const skippedEid of enrichmentPlan.eids.slice(index + 1)) {
            enrichments.push(skippedMetadataLookupEnrichmentReceipt(skippedEid))
          }
          break
        }
      }
      const metadataUrlPlan = boundedMetadataUrlPlan(uniqueDirectTorrentMetadataUrls([...matchingRows, ...richRows]))
      const deadlineExhausted = enrichments.some((entry) => entry.reason === METADATA_RESOLVER_DEADLINE_REASON) || metadataBudgetExhausted(budget)
      const inventoryIncomplete = enrichments.some((entry) => entry.reason === METADATA_RESOLVER_DEADLINE_REASON)
      return {
        source: 'animetosho_hash_lookup',
        url,
        expectedInfoHash: expected,
        fetchStatus: deadlineExhausted ? 'aborted' : 'matched',
        fetchReason: deadlineExhausted ? METADATA_RESOLVER_DEADLINE_REASON : null,
        mapped: matchingRows[0],
        metadataUrls: metadataUrlPlan.urls,
        enrichments,
        ...(deadlineExhausted ? { inventoryIncomplete } : {}),
        ...(enrichmentPlan.overflow ? { enrichmentOverflow: enrichmentPlan.total } : {}),
        ...(metadataUrlPlan.overflow ? { metadataUrlOverflow: metadataUrlPlan.total } : {}),
        sourceEvidence
      }
    } catch (error) {
      const code = String(error?.code || '')
      if (code === 'torrent_metadata_too_large') {
        return { ...unavailableTorrentManifest('animetosho_hash_lookup', url, expected, code), fetchStatus: 'too_large', metadataUrls: [], enrichments: [] }
      }
      if (code === 'torrent_metadata_stream_unavailable') {
        return { ...unavailableTorrentManifest('animetosho_hash_lookup', url, expected, code), fetchStatus: 'invalid', metadataUrls: [], enrichments: [] }
      }
      if (scope.cause() === 'deadline' || metadataBudgetExhausted(budget)) {
        return { ...metadataDeadlineManifest('animetosho_hash_lookup', url, expected), metadataUrls: [], enrichments: [] }
      }
      return {
        ...unavailableTorrentManifest(
          'animetosho_hash_lookup',
          url,
          expected,
          scope.cause() === 'route_timeout'
            ? `torrent_metadata_timeout:${TORRENT_MANIFEST_TIMEOUT_MS}ms`
            : String(error?.name || error?.message || 'animetosho_hash_lookup_failed').slice(0, 120)
        ),
        metadataUrls: [],
        enrichments: []
      }
    } finally {
      scope.close()
    }
  }, budget)
  // The mirror inventory is evidence too. Every terminal lookup outcome must make the
  // inventory explicit so the strict report can distinguish "no eligible mirrors" from
  // a malformed/legacy receipt rather than trusting an omitted field.
  return {
    ...result,
    metadataUrls: Array.isArray(result?.metadataUrls) ? result.metadataUrls : [],
    enrichments: Array.isArray(result?.enrichments) ? result.enrichments : []
  }
}

// Use the app's canonical magnet builder and tracker defaults. Both source files are pinned
// in the run manifest, so a resumed corpus cannot silently change its metadata reach.
const SHIRU_DEFAULT_TRACKERS = Object.freeze([...(Array.isArray(appDefaults?.trackers) ? appDefaults.trackers : [])])

function selectedMetadataMagnet (selected, expectedInfoHash) {
  return expectedInfoHashMagnet(expectedInfoHash, {
    title: String(selected?.title || '').trim() || undefined,
    trackers: SHIRU_DEFAULT_TRACKERS
  })
}

function destroyMetadataOnlyClient (client) {
  try { client?.destroy?.(() => {}) } catch (_) {}
}

/** The one WebTorrent runtime load of this process (shared by every concurrent row). */
let metadataRuntimeLoad = null

async function metadataOnlyWebTorrentRuntime () {
  // Loaded once per process and in sequence: importing webtorrent (ESM, whose graph loads queue-microtask)
  // concurrently with memory-chunk-store (CJS, which require()s queue-microtask) crashed a live probe
  // process with Node 22's ERR_INTERNAL_ASSERTION in ModuleJob.runSync (fix pass 3 live arm, 4db23c8e).
  metadataRuntimeLoad ||= (async () => {
    const { default: WebTorrent } = await import('webtorrent')
    const memoryStore = await import('memory-chunk-store')
    const MemoryChunkStore = memoryStore.default || memoryStore
    if (typeof WebTorrent !== 'function' || typeof MemoryChunkStore !== 'function') {
      throw new Error('webtorrent_metadata_runtime_invalid')
    }
    return { WebTorrent, MemoryChunkStore }
  })()
  try {
    return await metadataRuntimeLoad
  } catch (error) {
    metadataRuntimeLoad = null
    throw error
  }
}

/**
 * Last-resort magnet resolution. `deselect:true` is non-negotiable: it causes WebTorrent
 * to request only BEP-9 metadata.  The in-memory store and immediate destroy guarantee this
 * audit never writes or downloads media payload bytes.
 */
async function fetchTorrentManifestViaMagnet (selected, progressDir, expectedInfoHash, budget) {
  const expected = normalizeV1InfoHash(expectedInfoHash)
  const magnet = expected ? selectedMetadataMagnet(selected, expected) : ''
  if (!expected || !magnet) return unavailableTorrentManifest('magnet_metadata', magnet, null, 'candidate_infohash_unavailable')
  if (metadataBudgetExhausted(budget)) return metadataDeadlineManifest('magnet_metadata', magnet, expected, 'skipped')
  const immutableKey = torrentMetadataCacheKey(expected, `magnet:btih:${expected}`)
  const cached = await cachedTorrentManifest(progressDir, immutableKey, expected)
  if (cached && !metadataBudgetExhausted(budget)) return cached
  // Transport v11 (R2/R7): the magnet route is a served answer like any HTTP one. Each swarm join
  // is one attempt, retried until it is served or its silence becomes the recorded outcome
  // (`strictMagnetManifest`), and what it ends in is stored, so a resumed row, a pinned rerun and
  // the report's re-execution never open a swarm for it and never decide a candidate on when a
  // swarm happened to answer.
  if (strictServedOperationsActive()) {
    const served = await strictMagnetManifest(expected, magnet, progressDir, budget)
    if (served.fetchStatus === 'fetched' && !metadataBudgetExhausted(budget)) cacheTorrentManifest(progressDir, immutableKey, served)
    return served
  }

  let WebTorrent
  let MemoryChunkStore
  try {
    ({ WebTorrent, MemoryChunkStore } = await raceMetadataBudget(metadataOnlyWebTorrentRuntime(), budget))
  } catch (error) {
    return metadataBudgetExhausted(budget)
      ? metadataDeadlineManifest('magnet_metadata', magnet, expected)
      : unavailableTorrentManifest(
          'magnet_metadata',
          magnet,
          expected,
          `webtorrent_unavailable:${String(error?.message || error).slice(0, 90)}`
        )
  }

  const remaining = remainingMetadataBudgetMs(budget)
  if (remaining <= 0) return metadataDeadlineManifest('magnet_metadata', magnet, expected, 'skipped')
  const deadlineLimited = remaining <= TORRENT_MANIFEST_MAGNET_TIMEOUT_MS
  const fetched = await new Promise((resolve) => {
    let client = null
    let torrent = null
    let settled = false
    let metadataReceived = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      budget.signal.removeEventListener('abort', onBudgetAbort)
      destroyMetadataOnlyClient(client)
      resolve(result)
    }
    const deadline = () => {
      const peers = Number(torrent?.numPeers) || 0
      finish({ ...metadataDeadlineManifest('magnet_metadata', magnet, expected), peers })
    }
    const timeout = () => {
      if (deadlineLimited) return deadline()
      const peers = Number(torrent?.numPeers) || 0
      finish(unavailableTorrentManifest(
        'magnet_metadata',
        magnet,
        expected,
        peers ? 'magnet_metadata_timeout' : 'magnet_metadata_timeout_no_peers',
        { peers }
      ))
    }
    const onBudgetAbort = () => deadline()
    const timer = setTimeout(timeout, Math.min(TORRENT_MANIFEST_MAGNET_TIMEOUT_MS, remaining))
    timer.unref?.()
    budget.signal.addEventListener('abort', onBudgetAbort, { once: true })
    const fail = (error) => {
      if (metadataReceived || settled) return
      const peers = Number(torrent?.numPeers) || 0
      finish(unavailableTorrentManifest(
        'magnet_metadata',
        magnet,
        expected,
        String(error?.message || error || 'magnet_metadata_error').slice(0, 120),
        { peers }
      ))
    }
    try {
      client = new WebTorrent({
        dht: true,
        lsd: false,
        utp: false,
        natUpnp: false,
        natPmp: false,
        maxConns: TORRENT_MANIFEST_MAGNET_MAX_CONNS
      })
      client.on('error', fail)
      torrent = client.add(magnet, {
        deselect: true,
        store: MemoryChunkStore,
        storeCacheSlots: 0,
        destroyStoreOnDestroy: true,
        announce: SHIRU_DEFAULT_TRACKERS,
        uploads: 0
      })
      torrent.on('error', fail)
      torrent.once('metadata', () => {
        if (settled) return
        metadataReceived = true
        const bytes = torrent?.torrentFile ? new Uint8Array(torrent.torrentFile) : null
        void (async () => {
          if (settled || metadataBudgetExhausted(budget)) return deadline()
          if (!bytes || bytes.byteLength < 16) {
            return finish({ ...unavailableTorrentManifest('magnet_metadata', magnet, expected, 'magnet_metadata_too_small'), fetchStatus: 'invalid' })
          }
          if (bytes.byteLength > TORRENT_MANIFEST_MAX_BYTES) {
            return finish({ ...unavailableTorrentManifest('magnet_metadata', magnet, expected, 'torrent_metadata_too_large'), fetchStatus: 'too_large' })
          }
          try {
            const manifest = normalizeTorrentManifest(await parseTorrent(bytes))
            if (settled || metadataBudgetExhausted(budget)) return deadline()
            const observedInfoHash = normalizeV1InfoHash(manifest.infoHash)
            if (observedInfoHash !== expected) {
              return finish({
                ...unavailableTorrentManifest('magnet_metadata', magnet, expected, 'torrent_infohash_mismatch'),
                fetchStatus: 'invalid',
                observedInfoHash: manifest.infoHash || null
              })
            }
            return finish({
              source: 'magnet_metadata',
              url: magnet,
              expectedInfoHash: expected,
              fetchStatus: 'fetched',
              fetchReason: null,
              manifest,
              manifestSha256: sha256(JSON.stringify(manifest)),
              ...persistTorrentEvidence(progressDir, bytes, manifest)
            })
          } catch (error) {
            return finish(unavailableTorrentManifest(
              'magnet_metadata',
              magnet,
              expected,
              String(error?.message || error || 'magnet_metadata_parse_failed').slice(0, 120)
            ))
          }
        })()
      })
    } catch (error) {
      fail(error)
    }
  })
  if (fetched.fetchStatus === 'fetched' && !metadataBudgetExhausted(budget)) {
    cacheTorrentManifest(progressDir, immutableKey, fetched)
  }
  return fetched
}

/** Transport v11 with an answer store: non-HTTP answers (magnet metadata, tracker scrapes) are served operations. */
function strictServedOperationsActive () {
  return !!strictAnswerStore && strictAutoGrabTransport.deterministic === true && typeof strictAutoGrabTransport.servedOperation === 'function'
}

/** A transport error that means "this row is deferred" (its own request ran out of patience, or an earlier one did). */
const strictDeferredError = error => ['STRICT_REQUEST_DEFERRED', 'STRICT_RUN_DEFERRED'].includes(String(error?.code || ''))

/**
 * One metadata-only swarm join (one served attempt): BEP-9 metadata within the magnet route's
 * 20 s window, or a retryable failure. `deselect`, the in-memory store and the immediate destroy
 * are the legacy route's: no payload byte is ever requested or written.
 * @param {string} magnet @param {AbortSignal} signal
 * @returns {Promise<{ status: number, bytes: Uint8Array }>}
 */
async function joinSwarmForMetadataOnce (magnet, signal) {
  let runtime
  try {
    runtime = await metadataOnlyWebTorrentRuntime()
  } catch (error) {
    throw Object.assign(new Error(`webtorrent_unavailable:${String(error?.message || error).slice(0, 90)}`), { servedRetryable: false })
  }
  const { WebTorrent, MemoryChunkStore } = runtime
  return new Promise((resolve, reject) => {
    let client = null
    let torrent = null
    let settled = false
    let timer = null
    const onAbort = () => finish(reject, signal.reason instanceof Error ? signal.reason : new Error('magnet_metadata_aborted'))
    function finish (fn, value) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
      destroyMetadataOnlyClient(client)
      fn(value)
    }
    // The peer count rides on the message, so a recorded silence (`strictMagnetManifest`) keeps it.
    const peersNote = () => {
      const peers = Number(torrent?.numPeers) || 0
      return peers > 0 ? `magnet_metadata_timeout (peers ${peers})` : 'magnet_metadata_timeout_no_peers'
    }
    timer = setTimeout(() => finish(reject, Object.assign(new Error(`timeout:${peersNote()}`), { code: 'MAGNET_TIMEOUT' })),
      TORRENT_MANIFEST_MAGNET_TIMEOUT_MS)
    timer.unref?.()
    if (signal?.aborted) return onAbort()
    signal?.addEventListener?.('abort', onAbort, { once: true })
    // A client or swarm error is the swarm not answering yet: retried like a network error.
    const fail = error => finish(reject, new Error(`network: ${String(error?.message || error || 'magnet_metadata_error').slice(0, 120)}`))
    try {
      client = new WebTorrent({ dht: true, lsd: false, utp: false, natUpnp: false, natPmp: false, maxConns: TORRENT_MANIFEST_MAGNET_MAX_CONNS })
      client.on('error', fail)
      torrent = client.add(magnet, {
        deselect: true,
        store: MemoryChunkStore,
        storeCacheSlots: 0,
        destroyStoreOnDestroy: true,
        announce: SHIRU_DEFAULT_TRACKERS,
        uploads: 0
      })
      torrent.on('error', fail)
      torrent.once('metadata', () => {
        const bytes = torrent?.torrentFile ? new Uint8Array(torrent.torrentFile) : new Uint8Array(0)
        finish(resolve, { status: 200, bytes })
      })
    } catch (error) {
      fail(error)
    }
  })
}

/**
 * Transport v11: how long a magnet's swarm is asked for its BEP-9 metadata (each join is one
 * served attempt of `TORRENT_MANIFEST_MAGNET_TIMEOUT_MS`, retried with the served backoff)
 * before its silence is the recorded, stored outcome (`unanswered`, read as
 * `magnet_metadata_timeout_no_peers`) and the walk moves to its next candidate, as master does.
 *
 * Recorded data (`.local/determinism-2026-10-19/finish/magnet-survey-all.json`): 11 live
 * 360-row arms, master-d8aa8c66 and master-cadbcef4 included, made 76 magnet joins that served
 * metadata. The whole metadata resolver (its HTTP routes first, then the join) took p50 5.4 s,
 * p95 13.1 s, max 25.6 s; the join itself never had more than its one 20 s window. Another 216
 * joins ended `magnet_metadata_timeout_no_peers` (master-d8aa8c66: 12 of 360 rows). 60 s is
 * three full 20 s joins: every served join fit in the first, so the other two are margin
 * (about 2.3x the slowest resolver, 3x master's single join). Live mode does not ask again in a
 * later pass (magnet metadata is not a measurement of now), and a pinned run replays it.
 */
const STRICT_MAGNET_UNANSWERED_MS = STRICT_UNANSWERED_WINDOWS.magnet_metadata

/**
 * The manifest a recorded magnet silence reads as: master's own timeout reasons, whichever timer
 * or swarm error ended the last join. A swarm that served no metadata within the window is
 * `magnet_metadata_timeout_no_peers`, or `magnet_metadata_timeout` with the peer count when the
 * last join saw peers (the stored silence keeps it, so every reader of the row sees the same).
 * @param {Uint8Array} bytes the stored non-answer (`unansweredBody`)
 */
function strictMagnetSilence (bytes) {
  let lastError = ''
  try { lastError = String(JSON.parse(Buffer.from(bytes).toString('utf8'))?.lastError || '') } catch {}
  const peers = lastError.includes('magnet_metadata_timeout_no_peers') ? 0 : Number(/\(peers (\d+)\)/.exec(lastError)?.[1]) || 0
  return peers > 0 ? { reason: 'magnet_metadata_timeout', peers } : { reason: 'magnet_metadata_timeout_no_peers', peers: 0 }
}

/**
 * Transport v11 (R2/R7): the magnet route as a served answer (see `fetchTorrentManifestViaMagnet`).
 * A swarm that serves no metadata is asked again (one join per attempt) for
 * `STRICT_MAGNET_UNANSWERED_MS`; its silence is then the recorded, stored outcome, so the
 * candidate is unavailable (`magnet_metadata_timeout_no_peers`, as master records it) and a
 * resumed row, a pinned rerun and the report's re-execution all read the same outcome. A dead
 * swarm never defers the row.
 * @param {string} expected @param {string} magnet @param {string | null} progressDir @param {any} budget
 * @param {{ join?: typeof joinSwarmForMetadataOnce, unansweredAfterMs?: number }} [seams]
 */
async function strictMagnetManifest (expected, magnet, progressDir, budget,
  { join = joinSwarmForMetadataOnce, unansweredAfterMs = STRICT_MAGNET_UNANSWERED_MS } = {}) {
  const request = magnetMetadataStoreRequest(expected)
  // The swarm runtime is loaded before the served attempt starts, so each attempt is the join's
  // own 20 s window (a join's timer, never the attempt's 30 s timeout, ends a silent swarm).
  if (join === joinSwarmForMetadataOnce) {
    try { await metadataOnlyWebTorrentRuntime() } catch {}
  }
  let response
  try {
    response = await strictAutoGrabTransport.servedOperation({
      method: request.method,
      url: request.url,
      kind: 'magnet_metadata',
      unansweredAfterMs,
      // The resolver's own budget still bounds its bounded pass (a stored answer is served at once).
      callerSignal: budget?.signal || null,
      operate: signal => join(magnet, signal),
      validate: (bytes) => {
        if (bytes.byteLength < 16) return 'parse:magnet_metadata_too_small'
        if (bytes.byteLength > TORRENT_MANIFEST_MAX_BYTES) return 'parse:torrent_metadata_too_large'
        return null
      }
    })
  } catch (error) {
    if (strictDeferredError(error)) return unavailableTorrentManifest('magnet_metadata', magnet, expected, 'request_deferred')
    if (metadataBudgetExhausted(budget)) return metadataDeadlineManifest('magnet_metadata', magnet, expected)
    return unavailableTorrentManifest('magnet_metadata', magnet, expected, String(error?.message || error).slice(0, 120))
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (isUnansweredOutcome(response.status, bytes)) {
    const silence = strictMagnetSilence(bytes)
    return unavailableTorrentManifest('magnet_metadata', magnet, expected, silence.reason, { peers: silence.peers })
  }
  if (response.status !== 200) {
    return unavailableTorrentManifest('magnet_metadata', magnet, expected, `http_${response.status}`)
  }
  try {
    const manifest = normalizeTorrentManifest(await parseTorrent(bytes))
    const observedInfoHash = normalizeV1InfoHash(manifest.infoHash)
    if (observedInfoHash !== expected) {
      return { ...unavailableTorrentManifest('magnet_metadata', magnet, expected, 'torrent_infohash_mismatch'),
        fetchStatus: 'invalid', observedInfoHash: manifest.infoHash || null }
    }
    return {
      source: 'magnet_metadata',
      url: magnet,
      expectedInfoHash: expected,
      fetchStatus: 'fetched',
      fetchReason: null,
      manifest,
      manifestSha256: sha256(JSON.stringify(manifest)),
      ...persistTorrentEvidence(progressDir, bytes, manifest)
    }
  } catch (error) {
    return unavailableTorrentManifest('magnet_metadata', magnet, expected, String(error?.message || error || 'magnet_metadata_parse_failed').slice(0, 120))
  }
}

/**
 * A seeder scrape receipt (seeder-scrape-v1/v2) whose answers were obtained first (transport
 * v11, R2): each batch URL is asked through the transport, retried until served and stored, so
 * the receipt's own 8 s window replays stored answers and records what the trackers answered,
 * never how fast. Without a store (the app, a v10 run) it is the plain scrape.
 * @param {string[]} hashes @param {{ source?: 'nyaa' | 'sukebei', fetchImpl?: typeof fetch }} [opts]
 */
async function strictSeederScrape (hashes, { source = 'nyaa', fetchImpl } = {}) {
  if (source === 'public') return strictPublicScrape(hashes)
  // A re-execution (R6) keeps the gap between batches on a virtual clock (`strictReplayPacing`).
  const scrape = () => fetchSeederScrape(hashes, { source, ...(fetchImpl ? { fetchImpl } : {}),
    ...(strictReplayPacing() ? { pacing: createReplayPacingClock() } : {}) })
  if (!(strictAnswerStore && strictAutoGrabTransport.deterministic === true)) return scrape()
  let prefetched = true
  for (const url of seederScrapeRequestUrls(hashes, { source })) {
    try { await strictAutoGrabTransport.prefetchAnswer(url) } catch { prefetched = false; break }
  }
  // The receipt's 8 s window now only replays stored answers; a stall of this process (not of
  // a tracker) can still run it out. That is never a measurement: build the receipt again. So is
  // a receipt its own validator refuses (a clock that stepped while it was built): rebuilt from
  // the same stored answers, never a crash of the probe lane.
  const refused = async (receipt) => {
    try { return !(await validateSeederScrapeReceipt(receipt, hashes)).ok } catch { return true }
  }
  let receipt = await scrape()
  for (let tries = 1; prefetched && tries < STRICT_RECEIPT_REPLAY_TRIES &&
      (strictReceiptWindowLapsed(receipt?.requests) || await refused(receipt)); tries++) {
    console.warn(`  seeder scrape receipt ${strictReceiptWindowLapsed(receipt?.requests) ? 'ran out of its window on stored answers' : 'failed its own validation'} (try ${tries}); building it again`)
    receipt = await scrape()
  }
  return receipt
}

/** Transport v11: how many times a receipt over stored answers may be built before it counts. */
const STRICT_RECEIPT_REPLAY_TRIES = 4
/** Whether a receipt's own window lapsed on some row (its answer was obtained, but not in time). */
const strictReceiptWindowLapsed = rows => Array.isArray(rows) && rows.some(row => row?.reason === 'deadline')

/** Give this process's transport (and the non-HTTP answers) one answer store. */
function useStrictAnswerStore (store, hostPacer = null) {
  strictAnswerStore = store
  strictHostPacer = hostPacer
  // The current transport (the standalone one outside a show) takes it now; every show transport
  // created from here on is created with it.
  strictAutoGrabTransport.useAnswerStore({ store, hostPacer })
}

/**
 * How long one v4 tracker is asked (retried under the served policy) before its silence is the
 * recorded outcome. Allowlisted trackers that never answer (anidex, acgnx: every receipt) would
 * otherwise defer every row that needs a v4 count. The silence is stored like an answer, so a
 * resume, a pinned rerun and the re-execution reproduce the same receipt, whatever this wait is.
 *
 * Recorded data (`.local/determinism-2026-10-19/finish/v4-survey.json`): 104 live v4 receipts
 * (master-d8aa8c66, master-cadbcef4, seeders-2d5aa3a6, seeders-87aac74e), 936 tracker rows. The
 * 599 definitive answers took p50 76 ms, p90 280 ms, p99 424 ms, max 608 ms
 * (tracker.opentrackr.org); nothing answered between 0.61 s and the receipt's 6 s window, while
 * anidex and acgnx never answered (104/104) and exodus, torrent.eu.org and nekobt stayed silent
 * or answered 5xx in 77, 30 and 22. Twice the slowest answer is 1.2 s, so the 20 s floor applies.
 */
const STRICT_TRACKER_UNANSWERED_MS = STRICT_UNANSWERED_WINDOWS.announce_scrape
/**
 * One tracker attempt (a UDP connect + scrape exchange, or an HTTP scrape) waits this long for the reply (v74: the transport's
 * own cap, scripts/strict-transport-v11.mjs `STRICT_TRACKER_ATTEMPT_MS`, from the final live run's measured latencies; the
 * transport also ends the whole check at `STRICT_TRACKER_DEADLINE_MS`, waits included).
 */
const STRICT_TRACKER_ATTEMPT_MS = STRICT_TRACKER_ATTEMPT_CAP_MS

/** A tracker row of a seeder-scrape-v4 receipt that is a definitive answer: counted, a definitive HTTP refusal, or a host that does not exist. */
function definitiveAnnounceRow (row) {
  if (row?.status === 'fetched') return true
  const reason = String(row?.reason || '')
  if (reason === 'dns_failed') return true
  const http = /^http_(\d{3})$/.exec(reason)
  return !!http && !isServedRetryableStatus(Number(http[1]))
}

/** Whether every tracker row of a v4 receipt is a definitive answer (no deadline, no lost packet, no transient refusal). */
function announceReceiptDefinitive (receipt) {
  return Array.isArray(receipt?.trackers) && receipt.trackers.every(definitiveAnnounceRow)
}

/** The UDP scrape a v4 receipt asks one tracker, as a served operation's URL: the tracker's host and port and the hash. */
const udpScrapeOperationUrl = (host, port, hash) => `udp://${String(host).toLowerCase()}:${Number(port)}/scrape?info_hash=${hash}`

/**
 * Transport v11 (R2): one tracker's v4 answer as a served operation, retried until served (or, after
 * `STRICT_TRACKER_UNANSWERED_MS`, its recorded silence), outside the receipt's 6 s window. A UDP tracker's answer is its connect and
 * scrape packets; a host that does not resolve (ENOTFOUND) is its definitive answer (a 404). A tracker
 * whose every attempt across the same window was refused at the connection level (ECONNREFUSED, a TLS
 * failure: `servedRefusalError`) gets its stored outcome labelled `tracker_refused` (fix pass 2 F1, fix
 * pass 3: never earlier than a silence), read like a silence (`fetch_failed` / `udp_failed`), never
 * retried until patience. An attempt with no reply (a refusal or a timeout: `servedNoReplyAttempt`)
 * leaves the host's back-off as it was (`neutral`); any other failure grows it.
 * `callerSignal`: the receipt's own window, when the receipt replays the stored answer.
 * @param {string} announce @param {string} hash @param {AbortSignal | null} [callerSignal]
 * @returns {Promise<Response>}
 */
async function strictTrackerAnswer (announce, hash, callerSignal = null) {
  if (announce.startsWith('udp:')) {
    const tracker = new URL(announce)
    const port = Number(tracker.port)
    return strictAutoGrabTransport.servedOperation({
      method: 'UDP',
      url: udpScrapeOperationUrl(tracker.hostname, port, hash),
      kind: 'announce_scrape',
      pacingHost: tracker.hostname.toLowerCase(),
      freshness: true,
      unansweredAfterMs: STRICT_TRACKER_UNANSWERED_MS,
      refusalIsOutcome: true,
      callerSignal,
      operate: async (signal) => {
        let address
        try {
          address = (await dns.promises.lookup(tracker.hostname, { family: 4 })).address
        } catch (error) {
          if (error?.code === 'ENOTFOUND') return { status: 404, bytes: Buffer.from(JSON.stringify({ dns: 'ENOTFOUND' })) }
          throw new Error(`network: dns ${String(error?.code || error?.message || error)}`)
        }
        // A UDP exchange that gets no reply waits for the attempt timeout; a tracker-sized one is enough.
        signal = AbortSignal.any([signal, AbortSignal.timeout(STRICT_TRACKER_ATTEMPT_MS)])
        let exchange
        try {
          exchange = await udpExchange(tracker.hostname, port, hash, { signal, lookupImpl: async () => ({ address }) })
        } catch (error) {
          // No reply in time, a lost or malformed packet: the tracker has not answered yet.
          throw new Error(`network: udp ${String(error?.message || error).slice(0, 80)}`)
        }
        return { status: 200, bytes: Buffer.from(JSON.stringify(exchange)) }
      },
      validate: (bytes) => {
        const exchange = JSON.parse(Buffer.from(bytes).toString('utf8'))
        return Array.isArray(exchange?.packets) && exchange.packets.length === 2 && typeof exchange.remoteAddress === 'string'
          ? null : 'parse:udp_exchange_invalid'
      }
    })
  }
  const url = announceScrapeUrl(announce, [hash])
  return strictAutoGrabTransport.servedOperation({
    method: 'GET',
    url,
    kind: 'announce_scrape',
    pacingHost: new URL(url).hostname.toLowerCase(),
    freshness: true,
    unansweredAfterMs: STRICT_TRACKER_UNANSWERED_MS,
    refusalIsOutcome: true,
    callerSignal,
    operate: async (signal) => {
      try {
        return await nativeScrapeGet(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(STRICT_TRACKER_ATTEMPT_MS)]) })
      } catch (error) {
        // A host that does not exist is its definitive answer; anything else has not answered yet.
        if (error?.code === 'ENOTFOUND') return { status: 404, bytes: Buffer.from(JSON.stringify({ dns: 'ENOTFOUND' })) }
        if (signal?.aborted) throw error
        throw new Error(`network: http ${String(error?.code || error?.message || error).slice(0, 80)}`)
      }
    },
    validate: (bytes) => {
      try { decodeScrapeCounts(bytes, [hash]) } catch { return 'parse:invalid_scrape' }
      return null
    }
  })
}

/**
 * The client trackers a seeder-scrape-v4 receipt names (fetchAnnounceScrape's own normalisation).
 */
function strictAnnounceClientTrackers () {
  return [...new Set(DEFAULT_CLIENT_SCRAPE_TRACKERS.map(normalizeAnnounceUrl)
    .filter(url => url && PUBLIC_SCRAPE_TRACKERS.includes(url)))].sort()
}

/**
 * The delivery walk's seeder-scrape-v4 measurement, answer-driven (transport v11, R2/R7). Every
 * tracker the receipt must cover is first asked under the served policy, without the receipt's
 * shared 6 s window, and its answer is stored; the receipt is then built from those stored answers
 * (its window only replays them), so which trackers answered never depends on how fast. A tracker
 * that never answers within `STRICT_TRACKER_UNANSWERED_MS` is a recorded, stored silence (its row
 * reads `fetch_failed` / `udp_failed`), never a row deferral. A receipt is stored for reuse only when every row of it is a
 * definitive answer; one with a deadline, a lost packet or a transient refusal is never stored or
 * reused. Without a store (the app, a v10 run) it is the plain scrape. Private-only torrents are
 * refused before any tracker is asked, as `fetchAnnounceScrape` does.
 * @param {Uint8Array} payload @param {string} infoHash
 */
/** The DHT a live probe asks for a swarm's peers (peer-seed-v1): one per process, warmed once (the default bootstrap list never
 * fills its table from here; these nodes answer). */
let peerSeedDhtReady = null
function peerSeedDht () {
  peerSeedDhtReady ||= (async () => {
    const { default: DHT } = await import('bittorrent-dht')
    const dht = new DHT({ bootstrap: ['router.bittorrent.com:6881', 'router.utorrent.com:6881', 'dht.transmissionbt.com:6881',
      'dht.libtorrent.org:25401', 'dht.aelitis.com:6881'] })
    dht.on('warning', () => {})
    dht.on('error', () => {})
    await new Promise(resolve => dht.listen(0, resolve))
    await new Promise(resolve => { dht.once('ready', resolve); setTimeout(resolve, 30000).unref?.() })
    for (let lookup = 0; lookup < 3; lookup++) {
      await new Promise(resolve => { const timer = setTimeout(resolve, 15000); dht.lookup(Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(20))).toString('hex'), () => { clearTimeout(timer); resolve() }) })
    }
    dht.socket?.unref?.()
    return dht
  })().catch(() => null)
  return peerSeedDhtReady
}

/**
 * The delivery walk's peer-seed-v1 receipt for a file-verified torrent no tracker counted (`fetchPeerSeedReceipt`), as one
 * served operation (transport v11): asked once per row (a measurement of now), recorded whole, and replayed from the store by
 * a pinned rerun and the report's re-execution. Without a store (the app's own path, a v10 run) it is the plain probe.
 * @param {Uint8Array} payload @param {string} infoHash @param {number[]} fileIndexes
 */
async function strictPeerSeed (payload, infoHash, fileIndexes) {
  const hash = String(infoHash || '').toLowerCase()
  const files = [...new Set((fileIndexes || []).filter(Number.isInteger))].sort((a, b) => a - b)
  if (!/^[a-f0-9]{40}$/.test(hash) || !files.length) return null
  if (!strictAnswerStore || !strictServedOperationsActive()) {
    return fetchPeerSeedReceipt(payload, hash, { fileIndexes: files, dht: await peerSeedDht() })
  }
  const response = await strictAutoGrabTransport.servedOperation({
    method: 'PEER',
    url: `peer://${hash}/seed?torrent=${sha256(Buffer.from(payload))}&files=${files.join(',')}`,
    kind: 'peer_seed',
    freshness: true,
    operate: async () => {
      const receipt = await fetchPeerSeedReceipt(payload, hash, { fileIndexes: files, dht: await peerSeedDht() })
      if (!receipt) throw Object.assign(new Error('peer_seed_refused'), { servedRetryable: false })
      return { status: 200, bytes: Buffer.from(JSON.stringify(receipt)) }
    },
    validate: (bytes) => {
      try {
        const receipt = JSON.parse(Buffer.from(bytes).toString('utf8'))
        return receipt?.version === PEER_SEED_VERSION && receipt.hash === hash ? null : 'parse:peer_seed_invalid'
      } catch { return 'parse:peer_seed_invalid' }
    }
  })
  if (response.status !== 200) return null
  const receipt = JSON.parse(Buffer.from(await response.arrayBuffer()).toString('utf8'))
  return (await validatePeerSeedReceipt(receipt, hash, payload, files)).ok ? receipt : null
}

async function strictAnnounceScrape (payload, infoHash) {
  const store = strictAnswerStore
  const hash = String(infoHash || '').toLowerCase()
  if (!store || !strictServedOperationsActive()) return fetchAnnounceScrape(payload, hash, { clientTrackers: DEFAULT_CLIENT_SCRAPE_TRACKERS })
  const client = strictAnnounceClientTrackers()
  const request = announceScrapeStoreRequest({ hash, torrentSha256: sha256(Buffer.from(payload)), clientTrackers: client })
  // Row-scoped in both modes (a receipt measures this row's swarm); live mode also asks again on a later pass.
  const fresh = strictAutoGrabTransport.freshLookup()
  const hit = store.lookup(request.key, fresh)
  if (hit?.bytes && !hit.replay) {
    try {
      const receipt = JSON.parse(Buffer.from(hit.bytes).toString('utf8'))
      if (announceReceiptDefinitive(receipt) && (await validateAnnounceScrapeReceipt(receipt, [hash], payload)).ok) return receipt
    } catch {}
  }
  // The same refusals `fetchAnnounceScrape` makes before asking anyone: never scrape a private-only
  // torrent, nor one that is malformed or not this hash.
  if (!/^[a-f0-9]{40}$/.test(hash) || !(payload instanceof Uint8Array) || !payload.byteLength) return null
  try {
    if (String((await parseTorrent(payload)).infoHash || '').toLowerCase() !== hash) return null
  } catch { return null }
  if (privateTrackerOnly(payload)) return null
  const trackers = announceScrapeTrackers(payload, client)
  if (!trackers.length) return null
  // 1. every tracker's answer, retried until served (a deferral ends the row).
  const asked = await Promise.allSettled(trackers.map(announce => strictTrackerAnswer(announce, hash)))
  const deferred = asked.find(result => result.status === 'rejected' && strictDeferredError(result.reason))
  if (deferred) throw deferred.reason
  // 2. the receipt over the stored answers. A UDP exchange's packets are re-timed into the
  // receipt's window (the receipt format bounds them by it); their bytes are the tracker's, and the
  // out-of-run record of each answer keeps when it was really fetched.
  const iso = () => new Date().toISOString()
  const buildReceipt = () => fetchAnnounceScrape(payload, hash, {
    clientTrackers: DEFAULT_CLIENT_SCRAPE_TRACKERS,
    httpImpl: async (url, { signal } = {}) => {
      const response = await strictTrackerAnswer(trackers.find(announce => announceScrapeUrl(announce, [hash]) === url) || url, hash, signal)
      const bytes = new Uint8Array(await response.arrayBuffer())
      // A recorded silence is the tracker's outcome: no reply (the row reads `fetch_failed`).
      if (isUnansweredOutcome(response.status, bytes)) throw new Error('fetch_failed')
      return { status: response.status, bytes }
    },
    udpImpl: async (host, port, expected, { signal } = {}) => {
      const response = await strictTrackerAnswer(`udp://${host}:${port}/announce`, expected, signal)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (isUnansweredOutcome(response.status, bytes)) throw new Error('udp_failed')
      if (response.status !== 200) throw new Error('dns_failed')
      const exchange = JSON.parse(Buffer.from(bytes).toString('utf8'))
      return { remoteAddress: exchange.remoteAddress, packets: exchange.packets.map(packet => ({ ...packet, startedAt: iso(), finishedAt: iso() })) }
    }
  })
  // Its 6 s window only replays stored answers; a stall of this process can still lapse it.
  let receipt = await buildReceipt()
  for (let tries = 1; tries < STRICT_RECEIPT_REPLAY_TRIES && strictReceiptWindowLapsed(receipt?.trackers); tries++) {
    console.warn(`  announce receipt ran out of its window on stored answers (try ${tries}); building it again`)
    receipt = await buildReceipt()
  }
  if (receipt && announceReceiptDefinitive(receipt) && !store.replayOnly) {
    try {
      store.put({ key: request.key, method: request.method, url: request.url, status: 200,
        bytes: announceScrapeStoreBody(receipt), attempts: 1, fetchedAt: receipt.finishedAt, ...(fresh.scope ? { scope: fresh.scope } : {}) })
    } catch (error) {
      console.warn(`  announce receipt store write failed: ${String(error?.message || error).slice(0, 120)}`)
    }
  }
  return receipt
}

/**
 * The picker's seeder-scrape-v5 measurement (profile v24), answer-driven like `strictAnnounceScrape`: every (tracker, hash)
 * answer is first obtained under the served policy (`strictTrackerAnswer`, the same stored single-hash answers a v4 receipt
 * reads), then the receipt is built from them, so which trackers answered never depends on how fast. Without a store (the
 * app, a v10 run) it is the plain scrape.
 * @param {string[]} values
 */
async function strictPublicScrape (values) {
  const hashes = [...new Set((values || []).map(value => String(value).toLowerCase().trim()).filter(value => /^[a-f0-9]{40}$/.test(value)))].sort()
  if (!strictAnswerStore || !strictServedOperationsActive()) return fetchPublicScrape(hashes, { clientTrackers: DEFAULT_CLIENT_SCRAPE_TRACKERS })
  const client = strictAnnounceClientTrackers()
  if (!hashes.length || hashes.length > PUBLIC_SCRAPE_MAX_HASHES || !client.length) return null
  // A deferred answer is not thrown: the picker (a walk re-pick has no catch) would crash the probe process. The transport
  // already records it, which defers the row (`answerDrivenRowDeferred`); the receipt reads that tracker as unanswered, as
  // the nyaa scrape's own prefetch does. Live run sl-e98de449 lost both processes of a pass to the throw.
  await Promise.allSettled(hashes.flatMap(hash => client.map(announce => strictTrackerAnswer(announce, hash))))
  const iso = () => new Date().toISOString()
  const httpAnnounce = new Map(hashes.flatMap(hash => client.filter(announce => !announce.startsWith('udp:'))
    .map(announce => [announceScrapeUrl(announce, [hash]), { announce, hash }])))
  const buildReceipt = () => fetchPublicScrape(hashes, {
    clientTrackers: DEFAULT_CLIENT_SCRAPE_TRACKERS,
    httpImpl: async (url, { signal } = {}) => {
      const ask = httpAnnounce.get(url)
      if (!ask) throw new Error('fetch_failed')
      const response = await strictTrackerAnswer(ask.announce, ask.hash, signal)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (isUnansweredOutcome(response.status, bytes)) throw new Error('fetch_failed')
      return { status: response.status, bytes }
    },
    udpImpl: async (host, port, expected, { signal } = {}) => {
      const response = await strictTrackerAnswer(`udp://${host}:${port}/announce`, expected, signal)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (isUnansweredOutcome(response.status, bytes)) throw new Error('udp_failed')
      if (response.status !== 200) throw new Error('dns_failed')
      const exchange = JSON.parse(Buffer.from(bytes).toString('utf8'))
      return { remoteAddress: exchange.remoteAddress, packets: exchange.packets.map(packet => ({ ...packet, startedAt: iso(), finishedAt: iso() })) }
    }
  })
  // Its 8 s window only replays stored answers; a stall of this process can still lapse it.
  const lapsed = receipt => (receipt?.entries || []).some(entry => strictReceiptWindowLapsed(entry?.trackers))
  let receipt = await buildReceipt()
  for (let tries = 1; tries < STRICT_RECEIPT_REPLAY_TRIES && lapsed(receipt); tries++) {
    console.warn(`  public tracker receipt ran out of its window on stored answers (try ${tries}); building it again`)
    receipt = await buildReceipt()
  }
  return receipt
}

/**
 * Resolve metadata in the same order as AutoGrab can obtain a usable torrent identity:
 * every selected direct URL, then every strictly hash-equal index URL, then a bounded
 * metadata-only magnet probe. A later path is never touched after an earlier hash-verified
 * success.
 */
function skippedMetadataRoute (method, source, url) {
  return metadataResolverAttempt(method, metadataDeadlineManifest(source, url, null, 'skipped'))
}

function closeMetadataDeadline (expected, attempts, budget, remainingRoutes = [], routingOverflow = []) {
  for (const route of remainingRoutes) {
    attempts.push(skippedMetadataRoute(route.method, route.source, route.url))
  }
  const incomplete = unavailableTorrentManifest(
    'metadata_resolver',
    null,
    expected,
    METADATA_RESOLVER_DEADLINE_REASON,
    routingOverflow.length ? { routingOverflow } : {}
  )
  attempts.push(metadataResolverAttempt('metadata_verification_incomplete', incomplete))
  return withMetadataResolverTrace(incomplete, expected, attempts, budget)
}

async function fetchSelectedTorrentManifest (selected, progressDir, {
  fetchImpl = globalThis.fetch,
  resolverBudgetMs = TORRENT_METADATA_RESOLVER_BUDGET_MS
} = {}) {
  const budget = createMetadataResolverBudget(resolverBudgetMs)
  const expected = selectedTorrentV1InfoHash(selected)
  const candidateUrlPlan = boundedMetadataUrlPlan(httpTorrentUrls(selected))
  const directUrls = candidateUrlPlan.urls
  const attempts = []
  try {
    if (!expected) {
      const unavailable = unavailableTorrentManifest('none', directUrls[0] || null, null, 'candidate_infohash_unavailable')
      attempts.push(metadataResolverAttempt('candidate_direct_http', {
        source: 'candidate_direct_http',
        url: directUrls[0] || null,
        fetchStatus: 'skipped',
        fetchReason: 'candidate_infohash_unavailable'
      }))
      return withMetadataResolverTrace(unavailable, null, attempts, budget)
    }

    if (directUrls.length) {
      for (let index = 0; index < directUrls.length; index++) {
        const directUrl = directUrls[index]
        const direct = await fetchCachedTorrentManifestAt(directUrl, progressDir, {
          source: 'http_torrent',
          expectedInfoHash: expected,
          fetchImpl,
          budget
        })
        attempts.push(metadataResolverAttempt('candidate_direct_http', direct))
        if (direct.fetchStatus === 'fetched' && direct.manifest) {
          return withMetadataResolverTrace(direct, expected, attempts, budget)
        }
        if (direct.fetchReason === METADATA_RESOLVER_DEADLINE_REASON) {
          return closeMetadataDeadline(expected, attempts, budget, [
            ...directUrls.slice(index + 1).map((url) => ({ method: 'candidate_direct_http', source: 'http_torrent', url })),
            { method: 'animetosho_exact_infohash_lookup', source: 'animetosho_hash_lookup', url: `https://feed.animetosho.net/json?show=torrent&hash=${encodeURIComponent(expected)}` },
            { method: 'animetosho_exact_infohash_metadata', source: 'animetosho_hash_http', url: null },
            { method: 'magnet_metadata_only', source: 'magnet_metadata', url: selectedMetadataMagnet(selected, expected) }
          ], candidateUrlPlan.overflow ? ['candidate_direct_urls'] : [])
        }
      }
    } else {
      attempts.push(metadataResolverAttempt('candidate_direct_http', {
        source: 'candidate_direct_http',
        url: null,
        fetchStatus: 'unavailable',
        fetchReason: 'no_direct_torrent_url'
      }))
    }

    if (metadataBudgetExhausted(budget)) {
      return closeMetadataDeadline(expected, attempts, budget, [
        { method: 'animetosho_exact_infohash_lookup', source: 'animetosho_hash_lookup', url: `https://feed.animetosho.net/json?show=torrent&hash=${encodeURIComponent(expected)}` },
        { method: 'animetosho_exact_infohash_metadata', source: 'animetosho_hash_http', url: null },
        { method: 'magnet_metadata_only', source: 'magnet_metadata', url: selectedMetadataMagnet(selected, expected) }
      ], candidateUrlPlan.overflow ? ['candidate_direct_urls'] : [])
    }

    const index = await fetchAnimeToshoMetadataByExactHash(expected, { fetchImpl, progressDir, budget })
    attempts.push(metadataResolverAttempt('animetosho_exact_infohash_lookup', index))
    const attemptedCandidateUrls = new Set(directUrls.map((url) => String(url).toLowerCase()))
    const indexUrls = (Array.isArray(index.metadataUrls) ? index.metadataUrls : [])
      .filter((url) => !attemptedCandidateUrls.has(String(url).toLowerCase()))
    if (index.fetchReason === METADATA_RESOLVER_DEADLINE_REASON) {
      const inventoryIncomplete = !index.sourceEvidence || index.inventoryIncomplete === true
      const deadlineOverflow = [
        ...(candidateUrlPlan.overflow ? ['candidate_direct_urls'] : []),
        ...(Number.isSafeInteger(index?.enrichmentOverflow) ? ['animetosho_hash_eids'] : []),
        ...(Number.isSafeInteger(index?.metadataUrlOverflow) ? ['animetosho_hash_metadata_urls'] : [])
      ]
      return closeMetadataDeadline(expected, attempts, budget, [
        ...indexUrls.map((url) => ({ method: 'animetosho_exact_infohash_metadata', source: 'animetosho_hash_http', url })),
        ...(inventoryIncomplete ? [{ method: 'animetosho_exact_infohash_metadata', source: 'animetosho_hash_http', url: null }] : []),
        { method: 'magnet_metadata_only', source: 'magnet_metadata', url: selectedMetadataMagnet(selected, expected) }
      ], deadlineOverflow)
    }
    if (index.fetchStatus === 'matched' && indexUrls.length) {
      for (let indexUrlIndex = 0; indexUrlIndex < indexUrls.length; indexUrlIndex++) {
        const indexUrl = indexUrls[indexUrlIndex]
        const fromIndex = await fetchCachedTorrentManifestAt(indexUrl, progressDir, {
          source: 'animetosho_hash_http',
          expectedInfoHash: expected,
          fetchImpl,
          budget
        })
        attempts.push(metadataResolverAttempt('animetosho_exact_infohash_metadata', fromIndex))
        if (fromIndex.fetchStatus === 'fetched' && fromIndex.manifest) {
          return withMetadataResolverTrace(fromIndex, expected, attempts, budget)
        }
        if (fromIndex.fetchReason === METADATA_RESOLVER_DEADLINE_REASON) {
          const deadlineOverflow = [
            ...(candidateUrlPlan.overflow ? ['candidate_direct_urls'] : []),
            ...(Number.isSafeInteger(index?.enrichmentOverflow) ? ['animetosho_hash_eids'] : []),
            ...(Number.isSafeInteger(index?.metadataUrlOverflow) ? ['animetosho_hash_metadata_urls'] : [])
          ]
          return closeMetadataDeadline(expected, attempts, budget, [
            ...indexUrls.slice(indexUrlIndex + 1).map((url) => ({ method: 'animetosho_exact_infohash_metadata', source: 'animetosho_hash_http', url })),
            { method: 'magnet_metadata_only', source: 'magnet_metadata', url: selectedMetadataMagnet(selected, expected) }
          ], deadlineOverflow)
        }
      }
    } else if (index.fetchStatus === 'matched') {
      attempts.push(metadataResolverAttempt('animetosho_exact_infohash_metadata', {
        source: 'animetosho_hash_http',
        url: null,
        fetchStatus: 'unavailable',
        fetchReason: 'animetosho_hash_row_no_untried_direct_torrent_url'
      }))
    }

    // A successful HTTP path above is enough to prove the selected immutable hash. A magnet
    // is allowed only after every known earlier route was exhausted.
    const routingOverflow = [
      ...(candidateUrlPlan.overflow ? ['candidate_direct_urls'] : []),
      ...(Number.isSafeInteger(index?.enrichmentOverflow) ? ['animetosho_hash_eids'] : []),
      ...(Number.isSafeInteger(index?.metadataUrlOverflow) ? ['animetosho_hash_metadata_urls'] : [])
    ]
    if (routingOverflow.length) {
      const incomplete = unavailableTorrentManifest(
        'metadata_resolver',
        null,
        expected,
        'metadata_routes_not_exhausted',
        { routingOverflow }
      )
      attempts.push(metadataResolverAttempt('metadata_verification_incomplete', incomplete))
      return withMetadataResolverTrace(incomplete, expected, attempts, budget)
    }

    if (metadataBudgetExhausted(budget)) {
      return closeMetadataDeadline(expected, attempts, budget, [
        { method: 'magnet_metadata_only', source: 'magnet_metadata', url: selectedMetadataMagnet(selected, expected) }
      ])
    }
    const magnet = await fetchTorrentManifestViaMagnet(selected, progressDir, expected, budget)
    attempts.push(metadataResolverAttempt('magnet_metadata_only', magnet))
    if (magnet.fetchReason === METADATA_RESOLVER_DEADLINE_REASON) {
      return closeMetadataDeadline(expected, attempts, budget)
    }
    return withMetadataResolverTrace(magnet, expected, attempts, budget)
  } finally {
    closeMetadataResolverBudget(budget)
  }
}

function metadataResolverAssert (condition, message) {
  if (!condition) throw new Error(`metadata resolver self-test: ${message}`)
}

async function metadataCheckpointRetrySelftest () {
  const id = 4242
  const fingerprint = 'f'.repeat(64)
  const strictCandidateInput = {
    title: '[Fixture] Exact Pick S01E01',
    infoHash: 'a'.repeat(40),
    guid: 'fixture-guid',
    link: 'https://metadata.fixture/selected.torrent',
    toshoUrl: 'https://metadata.fixture/fallback.torrent',
    mirrors: [{ url: 'https://metadata.fixture/mirror.torrent' }]
  }
  const selected = {
    title: strictCandidateInput.title,
    infoHash: strictCandidateInput.infoHash,
    guid: strictCandidateInput.guid,
    link: strictCandidateInput.link,
    kind: 'torrent',
    strictCandidateInput
  }
  const transport = {
    runId: 'metadata-retry-selftest',
    meta: { targetId: id },
    requests: [{ id: 1, transportMethod: 'searchNyaa', ok: true, timeout: false, error: null }]
  }
  transport.sourceHealth = strictSearchSourceHealth(transport)
  const pool = [strictCandidateInput]
  const checkpoint = {
    id,
    benchmarkScope: STRICT_AUTOGRAB_SCOPE,
    benchmarkPolicy: strictAutograbPolicy(),
    runManifestFingerprint: fingerprint,
    targetSnapshot: { anilistId: id, displayTitle: 'Exact Pick', nextEpisode: 1 },
    title: 'Exact Pick',
    productionSelection: {
      picker: 'cascadeSearch+pickAcceptableRelease',
      policy: STRICT_AUTOGRAB_PROFILE_VERSION,
      ok: true,
      selected,
      selectedCandidateIndex: 0,
      pick: { winner: { index: 0 } },
      selectedFileManifestAvailable: false,
      selectedFileVerification: {
        source: 'metadata_resolver',
        fetchStatus: 'unavailable',
        fetchReason: METADATA_RESOLVER_DEADLINE_REASON,
        manifest: null,
        verification: { verdict: 'unavailable' }
      }
    },
    strictReplay: {
      version: STRICT_AUTOGRAB_REPLAY_VERSION,
      cascade: {
        itemCount: 1,
        candidatePoolVersion: STRICT_CANDIDATE_POOL_VERSION,
        candidatePoolCount: 1,
        candidatePoolSha256: sha256(JSON.stringify(pool)),
        candidatePool: pool
      },
      transport
    },
    missClass: 'metadata_failure_retryable',
    status: RETRYABLE_METADATA_FAILURE_STATUS,
    probedAt: new Date(0).toISOString()
  }
  const frozenPicker = JSON.stringify({ selection: checkpoint.productionSelection.selected, replay: checkpoint.strictReplay })
  let calls = 0
  const resumed = await retrySelectedMetadataCheckpoint(checkpoint, { id }, {
    progressDir: os.tmpdir(),
    runManifestFingerprint: fingerprint,
    verifyFiles: async (candidate, target) => {
      calls++
      metadataResolverAssert(candidate.toshoUrl === strictCandidateInput.toshoUrl && candidate.mirrors.length === 1, 'metadata-only retry dropped frozen provider routes')
      metadataResolverAssert(candidate.infoHash === strictCandidateInput.infoHash && target.anilistId === id, 'metadata-only retry changed the selected identity')
      return {
        source: 'none',
        fetchStatus: 'unavailable',
        fetchReason: 'candidate_infohash_unavailable',
        manifest: null,
        verification: { verdict: 'unavailable' }
      }
    }
  })
  metadataResolverAssert(calls === 1, 'metadata checkpoint retry did not run exactly one verifier pass')
  metadataResolverAssert(resumed.status === 'ok' && resumed.missClass === null, 'deterministic metadata failure incorrectly remained retryable')
  metadataResolverAssert(JSON.stringify({ selection: resumed.productionSelection.selected, replay: resumed.strictReplay }) === frozenPicker, 'metadata-only retry mutated the original picker evidence')
  metadataResolverAssert(checkpoint.status === RETRYABLE_METADATA_FAILURE_STATUS, 'metadata-only retry mutated its input checkpoint')
}

/**
 * Offline regression seam for the ordered HTTP paths. It proves a direct mismatched torrent
 * cannot be certified, that an exact hash lookup may recover the selected hash, and that a
 * cache carries raw metadata only — never a target-specific delivery verdict.
 */
async function metadataResolverSelftest () {
  await aniZipMappingFetchSelftest()
  await metadataCheckpointRetrySelftest()
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-metadata-resolver-'))
  const originalFetch = globalThis.fetch
  const goodBytes = Buffer.from('d4:infod6:lengthi1e4:name4:test12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaaee')
  const wrongBytes = Buffer.from('d4:infod6:lengthi1e4:name5:wrong12:piece lengthi16384e6:pieces20:bbbbbbbbbbbbbbbbbbbbee')
  const indexMirrorBytes = Buffer.from('d4:infod6:lengthi1e4:name10:index-good12:piece lengthi16384e6:pieces20:ccccccccccccccccccccee')
  const wrongIndexMirrorBytes = Buffer.from('d4:infod6:lengthi1e4:name11:index-wrong12:piece lengthi16384e6:pieces20:ddddddddddddddddddddee')
  const eidMirrorBytes = Buffer.from('d4:infod6:lengthi1e4:name8:eid-good12:piece lengthi16384e6:pieces20:eeeeeeeeeeeeeeeeeeeeee')
  const eidFailureBytes = Buffer.from('d4:infod6:lengthi1e4:name11:eid-failure12:piece lengthi16384e6:pieces20:ffffffffffffffffffffee')
  const eidOverflowBytes = Buffer.from('d4:infod6:lengthi1e4:name12:eid-overflow12:piece lengthi16384e6:pieces20:11111111111111111111ee')
  const expected = normalizeV1InfoHash((await parseTorrent(goodBytes)).infoHash)
  const indexMirrorExpected = normalizeV1InfoHash((await parseTorrent(indexMirrorBytes)).infoHash)
  const eidMirrorExpected = normalizeV1InfoHash((await parseTorrent(eidMirrorBytes)).infoHash)
  const eidFailureExpected = normalizeV1InfoHash((await parseTorrent(eidFailureBytes)).infoHash)
  const eidOverflowExpected = normalizeV1InfoHash((await parseTorrent(eidOverflowBytes)).infoHash)
  let indexRequests = 0
  let transientDirectRequests = 0
  let exhaustedDirectRequests = 0
  let streamedOversizeRequests = 0
  const indexMirrorRequests = []
  let eidEnrichmentRequests = 0
  let eidFailureRequests = 0
  let eidOverflowRequests = 0
  let deadlineSlowRequests = 0
  let deadlineTailRequests = 0
  let deadlineLateCompletion = 0
  const eidMirrorRequests = []
  try {
    globalThis.fetch = async (rawUrl, { signal } = {}) => {
      const url = String(rawUrl)
      if (url.startsWith('https://feed.animetosho.net/json?show=torrent&hash=')) {
        indexRequests++
        if (url.endsWith(encodeURIComponent(indexMirrorExpected))) {
          return new Response(JSON.stringify([
            {
              id: 2,
              info_hash: indexMirrorExpected,
              title: '[Fixture] Index mirrors - 01',
              ddl_mirrors: [
                { provider: 'Fixture', url: 'https://metadata.fixture/index-mirror-wrong.torrent' },
                { provider: 'Fixture', url: 'https://metadata.fixture/index-mirror-good.torrent' }
              ]
            }
          ]), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (url.endsWith(encodeURIComponent(eidMirrorExpected))) {
          return new Response(JSON.stringify({
            id: 3,
            info_hash: eidMirrorExpected,
            anidb_eid: 777,
            title: '[Fixture] EID mirrors - 01'
          }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (url.endsWith(encodeURIComponent(eidFailureExpected))) {
          return new Response(JSON.stringify({
            id: 4,
            info_hash: eidFailureExpected,
            anidb_eid: 778,
            title: '[Fixture] EID failure - 01'
          }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (url.endsWith(encodeURIComponent(eidOverflowExpected))) {
          return new Response(JSON.stringify(Array.from(
            { length: ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS + 1 },
            (_, index) => ({
              id: 90 + index,
              info_hash: eidOverflowExpected,
              anidb_eid: 900 + index,
              title: `[Fixture] EID overflow ${index + 1}`
            })
          )), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        return new Response(JSON.stringify({
          id: 1,
          info_hash: expected,
          title: '[Fixture] Test - 01',
          torrent_url: 'https://metadata.fixture/good.torrent'
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url === 'https://feed.animetosho.net/json/v1/episodes/777') {
        eidEnrichmentRequests++
        return new Response(JSON.stringify({ data: { releases: [{
          id: 3,
          info_hash: eidMirrorExpected,
          title: '[Fixture] EID mirrors - 01',
          series: { anidb_eid: 777 },
          ddl_mirrors: [
            { provider: 'Fixture', url: 'https://metadata.fixture/eid-mirror-wrong.torrent' },
            { provider: 'Fixture', url: 'https://metadata.fixture/eid-mirror-good.torrent' }
          ]
        }] } }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url === 'https://feed.animetosho.net/json/v1/episodes/778') {
        eidFailureRequests++
        return new Response('episode endpoint unavailable', { status: 503 })
      }
      if (/^https:\/\/feed\.animetosho\.net\/json\/v1\/episodes\/9\d\d$/.test(url)) {
        const eid = Number(url.slice(url.lastIndexOf('/') + 1))
        eidOverflowRequests++
        return new Response(JSON.stringify({ data: { releases: [{
          id: eid,
          info_hash: eidOverflowExpected,
          title: `[Fixture] EID overflow ${eid}`,
          series: { anidb_eid: eid }
        }] } }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url === 'https://metadata.fixture/good.torrent') return new Response(goodBytes, { status: 200 })
      if (url === 'https://metadata.fixture/wrong.torrent') return new Response(wrongBytes, { status: 200 })
      if (url === 'https://metadata.fixture/index-mirror-wrong.torrent') {
        indexMirrorRequests.push(url)
        return new Response(wrongIndexMirrorBytes, { status: 200 })
      }
      if (url === 'https://metadata.fixture/index-mirror-good.torrent') {
        indexMirrorRequests.push(url)
        return new Response(indexMirrorBytes, { status: 200 })
      }
      if (url === 'https://metadata.fixture/eid-mirror-wrong.torrent') {
        eidMirrorRequests.push(url)
        return new Response(wrongIndexMirrorBytes, { status: 200 })
      }
      if (url === 'https://metadata.fixture/eid-mirror-good.torrent') {
        eidMirrorRequests.push(url)
        return new Response(eidMirrorBytes, { status: 200 })
      }
      if (url === 'https://metadata.fixture/transient.torrent') {
        transientDirectRequests++
        return transientDirectRequests === 1
          ? new Response('temporarily unavailable', { status: 503 })
          : new Response(goodBytes, { status: 200 })
      }
      if (url === 'https://metadata.fixture/exhausted-then-good.torrent') {
        exhaustedDirectRequests++
        return exhaustedDirectRequests <= TORRENT_METADATA_HTTP_RETRIES + 1
          ? new Response('temporarily unavailable', { status: 503 })
          : new Response(goodBytes, { status: 200 })
      }
      if (url === 'https://metadata.fixture/stream-too-large.torrent') {
        streamedOversizeRequests++
        return new Response(new ReadableStream({
          pull (controller) {
            controller.enqueue(new Uint8Array(1024 * 1024))
          }
        }), { status: 200 })
      }
      if (url === 'https://metadata.fixture/deadline-slow.torrent') {
        deadlineSlowRequests++
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            deadlineLateCompletion++
            resolve(new Response(goodBytes, { status: 200 }))
          }, 120)
          const abort = () => {
            clearTimeout(timer)
            reject(signal?.reason || new Error('aborted'))
          }
          if (signal?.aborted) abort()
          else signal?.addEventListener('abort', abort, { once: true })
        })
      }
      if (url === 'https://metadata.fixture/deadline-tail.torrent') {
        deadlineTailRequests++
        return new Response(goodBytes, { status: 200 })
      }
      throw new Error(`unexpected fixture URL: ${url}`)
    }

    const viaIndex = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: `magnet:?xt=urn:btih:${expected}`
    }, fixtureDir)
    metadataResolverAssert(viaIndex.fetchStatus === 'fetched', 'exact hash lookup did not fetch metadata')
    metadataResolverAssert(viaIndex.metadataResolver?.version === 'selected-torrent-metadata-v8', 'resolver trace did not pin the total-deadline schema')
    metadataResolverAssert(viaIndex.metadataResolver?.budgetMs === TORRENT_METADATA_RESOLVER_BUDGET_MS, 'resolver trace did not pin the production budget')
    metadataResolverAssert(viaIndex.source === 'animetosho_hash_http', 'exact hash lookup did not use its direct metadata URL')
    metadataResolverAssert(viaIndex.manifest?.infoHash === expected, 'index metadata hash was not bound to candidate')
    metadataResolverAssert(viaIndex.metadataResolver?.attempts?.[0]?.reason === 'no_direct_torrent_url', 'magnet unexpectedly skipped ordered direct check')
    metadataResolverAssert(viaIndex.metadataResolver?.attempts?.[1]?.status === 'matched', 'exact hash lookup was not recorded')

    const viaIndexMirrors = await fetchSelectedTorrentManifest({
      title: '[Fixture] Index mirrors - 01',
      infoHash: indexMirrorExpected,
      link: `magnet:?xt=urn:btih:${indexMirrorExpected}`
    }, fixtureDir)
    metadataResolverAssert(viaIndexMirrors.fetchStatus === 'fetched', 'a later exact-hash index mirror was not tried')
    metadataResolverAssert(viaIndexMirrors.source === 'animetosho_hash_http', 'index-mirror proof unexpectedly escalated to magnet metadata')
    metadataResolverAssert(viaIndexMirrors.manifest?.infoHash === indexMirrorExpected, 'later index mirror was not bound to its selected hash')
    metadataResolverAssert(
      JSON.stringify(indexMirrorRequests) === JSON.stringify([
        'https://metadata.fixture/index-mirror-wrong.torrent',
        'https://metadata.fixture/index-mirror-good.torrent'
      ]),
      'magnet/index fallback ran before every exact-hash index metadata mirror failed'
    )
    metadataResolverAssert(viaIndexMirrors.metadataResolver?.attempts?.length === 4, 'index mirror ledger did not retain both metadata attempts')
    metadataResolverAssert(
      JSON.stringify(viaIndexMirrors.metadataResolver?.attempts?.[1]?.metadataUrls) === JSON.stringify([
        'https://metadata.fixture/index-mirror-wrong.torrent',
        'https://metadata.fixture/index-mirror-good.torrent'
      ]),
      'exact-hash lookup inventory was not retained for independent certification'
    )
    metadataResolverAssert(viaIndexMirrors.metadataResolver?.attempts?.[2]?.reason === 'torrent_infohash_mismatch', 'wrong first index mirror was not rejected')

    const viaEidEnrichment = await fetchSelectedTorrentManifest({
      title: '[Fixture] EID mirrors - 01',
      infoHash: eidMirrorExpected,
      link: `magnet:?xt=urn:btih:${eidMirrorExpected}`
    }, fixtureDir)
    metadataResolverAssert(viaEidEnrichment.fetchStatus === 'fetched', 'rich EID lookup did not recover a direct metadata mirror')
    metadataResolverAssert(viaEidEnrichment.source === 'animetosho_hash_http', 'rich EID lookup unexpectedly escalated to magnet metadata')
    metadataResolverAssert(eidEnrichmentRequests === 1, 'flat hash row did not trigger its bounded production EID enrichment')
    metadataResolverAssert(
      JSON.stringify(eidMirrorRequests) === JSON.stringify([
        'https://metadata.fixture/eid-mirror-wrong.torrent',
        'https://metadata.fixture/eid-mirror-good.torrent'
      ]),
      'magnet/index fallback ran before every EID-enriched exact-hash mirror failed'
    )
    const eidLookup = viaEidEnrichment.metadataResolver?.attempts?.[1]
    metadataResolverAssert(eidLookup?.enrichments?.length === 1 && eidLookup.enrichments[0]?.eid === 777 && eidLookup.enrichments[0]?.status === 'matched', 'EID enrichment receipt was not retained')
    metadataResolverAssert(
      JSON.stringify(eidLookup?.metadataUrls) === JSON.stringify([
        'https://metadata.fixture/eid-mirror-wrong.torrent',
        'https://metadata.fixture/eid-mirror-good.torrent'
      ]),
      'EID-enriched direct inventory was not merged before metadata fallback'
    )
    metadataResolverAssert(fs.existsSync(path.join(fixtureDir, ...String(eidLookup?.sourceEvidence?.path || '').split('/'))), 'flat lookup raw evidence was not checkpointed')
    metadataResolverAssert(fs.existsSync(path.join(fixtureDir, ...String(eidLookup?.enrichments?.[0]?.sourceEvidence?.path || '').split('/'))), 'EID lookup raw evidence was not checkpointed')

    const eidFailure = await runWithMetadataResolverBudget((budget) =>
      fetchAnimeToshoMetadataByExactHash(eidFailureExpected, { fetchImpl: globalThis.fetch, progressDir: fixtureDir, budget })
    )
    metadataResolverAssert(eidFailure.fetchStatus === 'matched' && eidFailure.metadataUrls.length === 0, 'a failed EID endpoint changed the exact flat-hash match into an invented mirror inventory')
    metadataResolverAssert(eidFailureRequests === TORRENT_METADATA_HTTP_RETRIES + 1, 'EID endpoint did not exhaust its bounded transient retry budget')
    metadataResolverAssert(
      eidFailure.enrichments?.[0]?.eid === 778 &&
      eidFailure.enrichments[0]?.status === 'http_error' &&
      eidFailure.enrichments[0]?.reason === 'http_503' &&
      eidFailure.enrichments[0]?.httpAttempts?.length === TORRENT_METADATA_HTTP_RETRIES + 1,
      'EID endpoint failure was collapsed into a no-mirror result'
    )

    const eidOverflow = await fetchSelectedTorrentManifest({
      title: '[Fixture] EID overflow - 01',
      infoHash: eidOverflowExpected,
      link: `magnet:?xt=urn:btih:${eidOverflowExpected}`
    }, fixtureDir)
    metadataResolverAssert(eidOverflow.fetchStatus === 'unavailable' && eidOverflow.source === 'metadata_resolver', 'EID fan-out overflow escalated to a non-direct metadata path')
    metadataResolverAssert(eidOverflow.fetchReason === 'metadata_routes_not_exhausted', 'EID fan-out overflow did not retain its incomplete-routing reason')
    metadataResolverAssert(eidOverflowRequests === ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS, 'EID fan-out overflow did not retain the bounded rich-endpoint budget')
    metadataResolverAssert(
      eidOverflow.metadataResolver?.attempts?.[1]?.enrichmentOverflow === ANIMETOSHO_HASH_ENRICHMENT_MAX_EIDS + 1 &&
      JSON.stringify(eidOverflow.metadataResolver?.attempts?.at(-1)?.routingOverflow) === JSON.stringify(['animetosho_hash_eids']) &&
      eidOverflow.metadataResolver?.attempts?.at(-1)?.method === 'metadata_verification_incomplete',
      'EID fan-out overflow was not explicit before magnet fallback'
    )

    const alternateDirect = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/wrong.torrent',
      toshoUrl: 'https://metadata.fixture/good.torrent'
    }, fixtureDir)
    metadataResolverAssert(alternateDirect.fetchStatus === 'fetched', 'second selected HTTP metadata URL was not tried')
    metadataResolverAssert(alternateDirect.metadataResolver?.attempts?.length === 2, 'metadata index ran before every selected HTTP URL failed')
    metadataResolverAssert(alternateDirect.metadataResolver?.attempts?.[0]?.reason === 'torrent_infohash_mismatch', 'first selected HTTP URL mismatch was not retained')
    const mergedSelection = selectedMetadataResolverCandidate({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/wrong.torrent',
      strictCandidateInput: {
        title: '[Fixture] Test - 01',
        infoHash: expected,
        link: 'https://metadata.fixture/stale.torrent',
        toshoUrl: 'https://metadata.fixture/good.torrent',
        mirrors: [{ url: 'https://metadata.fixture/mirror.torrent' }]
      }
    })
    metadataResolverAssert(mergedSelection.link === 'https://metadata.fixture/wrong.torrent', 'compact selected identity did not win the metadata retry merge')
    metadataResolverAssert(mergedSelection.toshoUrl === 'https://metadata.fixture/good.torrent' && mergedSelection.mirrors.length === 1, 'strict picker metadata routes were dropped before verification')
    // The group's own rows of the pool the pick ranked travel with the inspected candidate, as AutoGrab attaches them.
    const listedSelection = selectedMetadataResolverCandidate({ title: '[Fixture] Test - 01', infoHash: expected,
      strictCandidateInput: { title: '[Fixture] Test - 01', infoHash: expected } },
    [{ title: '[Fixture] Test - 01' }, { title: '[Fixture] Test - 00' }, { title: '[Other] Test - 02' }])
    metadataResolverAssert(JSON.stringify(listedSelection.groupListing) === JSON.stringify(['[Fixture] Test - 00']), 'the selection lost its group listing rows')
    // The preceding EID-overflow case performs one deliberate hash lookup; this direct
    // success must not add another one.
    metadataResolverAssert(indexRequests === 5, 'metadata index ran despite a later selected HTTP URL proving the hash')

    const mismatchedDirect = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/wrong.torrent'
    }, fixtureDir)
    metadataResolverAssert(mismatchedDirect.fetchStatus === 'fetched', 'exact hash fallback did not recover direct mismatch')
    metadataResolverAssert(mismatchedDirect.metadataResolver?.attempts?.[0]?.reason === 'torrent_infohash_mismatch', 'wrong direct metadata was not rejected')
    metadataResolverAssert(mismatchedDirect.metadataResolver?.attempts?.[1]?.status === 'matched', 'wrong direct metadata skipped exact hash lookup')
    metadataResolverAssert(
      indexRequests === 6,
      'a later resolver reused a prior exact-hash mirror inventory instead of freshly exhausting it before fallback'
    )

    const directCached = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/good.torrent'
    }, fixtureDir)
    metadataResolverAssert(directCached.fetchStatus === 'fetched', 'cached direct metadata was not usable')
    metadataResolverAssert(directCached.source === 'http_torrent', 'cached metadata retained a prior index route instead of the current direct route')
    metadataResolverAssert(directCached.metadataResolver?.attempts?.[0]?.cacheHit === true, 'cached metadata was not reparsed from its persisted evidence')
    metadataResolverAssert(directCached.metadataResolver?.attempts?.length === 1, 'successful direct metadata did not short-circuit fallbacks')
    metadataResolverAssert(indexRequests === 6, 'a successful direct metadata path still called the index')

    const retriedDirect = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/transient.torrent'
    }, fixtureDir)
    metadataResolverAssert(retriedDirect.fetchStatus === 'fetched', 'transient direct HTTP failure did not retry before fallback')
    metadataResolverAssert(transientDirectRequests === 2, 'direct metadata retry count was not bounded/ordered')
    metadataResolverAssert(retriedDirect.metadataResolver?.attempts?.[0]?.httpAttempts?.length === 2, 'direct retry attempt trace was not preserved')
    metadataResolverAssert(indexRequests === 6, 'magnet/index was reached before a transient direct verifier recovered')

    const streamedTooLarge = await fetchSelectedTorrentManifest({
      title: '[Fixture] Test - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/stream-too-large.torrent'
    }, fixtureDir)
    metadataResolverAssert(streamedTooLarge.fetchStatus === 'fetched', 'a streamed oversized direct response did not advance to a safe verifier')
    metadataResolverAssert(streamedTooLarge.source === 'animetosho_hash_http', 'streamed oversized metadata unexpectedly reached magnet verification')
    metadataResolverAssert(streamedOversizeRequests === 1, 'an oversized streamed response retried instead of being safely rejected')
    metadataResolverAssert(streamedTooLarge.metadataResolver?.attempts?.[0]?.reason === 'torrent_metadata_too_large', 'streamed byte cap was not retained in the resolver ledger')

    // A completed failure must not remain in the in-memory coalescing map.  The next
    // checkpointed invocation can re-attempt it and recover instead of being permanently
    // stuck behind the first 503 sequence.
    const exhaustedUrl = 'https://metadata.fixture/exhausted-then-good.torrent'
    const exhausted = await runWithMetadataResolverBudget((budget) =>
      fetchCachedTorrentManifestAt(exhaustedUrl, fixtureDir, {
        source: 'http_torrent', expectedInfoHash: expected, budget
      })
    )
    metadataResolverAssert(exhausted.fetchStatus === 'http_error', 'all bounded transient retries did not report their final failure')
    const resumed = await runWithMetadataResolverBudget((budget) =>
      fetchCachedTorrentManifestAt(exhaustedUrl, fixtureDir, {
        source: 'http_torrent', expectedInfoHash: expected, budget
      })
    )
    metadataResolverAssert(resumed.fetchStatus === 'fetched', 'failed metadata fetch could not retry from checkpoint state')
    metadataResolverAssert(exhaustedDirectRequests === TORRENT_METADATA_HTTP_RETRIES + 2, 'resumed metadata request did not begin a fresh bounded attempt')

    strictShowVariables().nextTorrentMetadataRequestAt = 0
    const indexRequestsBeforeDeadline = indexRequests
    const deadlineBounded = await fetchSelectedTorrentManifest({
      title: '[Fixture] Deadline - 01',
      infoHash: expected,
      link: 'https://metadata.fixture/deadline-slow.torrent',
      toshoUrl: 'https://metadata.fixture/deadline-tail.torrent'
    }, fixtureDir, { resolverBudgetMs: 30 })
    const deadlineAttempts = deadlineBounded.metadataResolver?.attempts || []
    metadataResolverAssert(deadlineBounded.fetchReason === METADATA_RESOLVER_DEADLINE_REASON, 'deadline did not close as explicitly unproven')
    metadataResolverAssert(deadlineBounded.metadataResolver?.deadlineExhausted === true, 'deadline trace was not marked exhausted')
    metadataResolverAssert(deadlineBounded.metadataResolver?.budgetMs === 30, 'deadline self-test did not use one injected total budget')
    metadataResolverAssert(deadlineBounded.metadataResolver?.elapsedMs < 150, 'resolver exceeded its one total deadline')
    metadataResolverAssert(deadlineSlowRequests === 1 && deadlineTailRequests === 0, 'a route after the aborted direct fetch still ran')
    metadataResolverAssert(indexRequests === indexRequestsBeforeDeadline, 'exact-hash lookup ran after the total deadline')
    metadataResolverAssert(
      JSON.stringify(deadlineAttempts.map((attempt) => [attempt.method, attempt.status, attempt.reason])) === JSON.stringify([
        ['candidate_direct_http', 'aborted', METADATA_RESOLVER_DEADLINE_REASON],
        ['candidate_direct_http', 'skipped', METADATA_RESOLVER_DEADLINE_REASON],
        ['animetosho_exact_infohash_lookup', 'skipped', METADATA_RESOLVER_DEADLINE_REASON],
        ['animetosho_exact_infohash_metadata', 'skipped', METADATA_RESOLVER_DEADLINE_REASON],
        ['magnet_metadata_only', 'skipped', METADATA_RESOLVER_DEADLINE_REASON],
        ['metadata_verification_incomplete', 'unavailable', METADATA_RESOLVER_DEADLINE_REASON]
      ]),
      'deadline ledger did not enumerate the aborted route and every skipped fallback'
    )
    await sleep(140)
    metadataResolverAssert(deadlineLateCompletion === 0, 'an aborted background fetch completed after certification evidence closed')

    const cacheHashDir = path.join(torrentMetadataCacheDirectory(fixtureDir), expected)
    const cacheFiles = fs.readdirSync(cacheHashDir)
      .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
      .map((name) => path.join(cacheHashDir, name))
    const cacheEntries = cacheFiles.map((file) => JSON.parse(fs.readFileSync(file, 'utf8')))
    metadataResolverAssert(cacheEntries.length >= 1, 'per-key immutable metadata cache was not checkpointed')
    metadataResolverAssert(
      cacheEntries.every((entry, index) =>
        validTorrentMetadataCacheRecord(entry, entry.cacheKey, expected) &&
        path.basename(cacheFiles[index]) === `${sha256(entry.cacheKey)}.json`
      ),
      'per-key metadata cache record did not bind its path key and content to the info hash'
    )
    metadataResolverAssert(cacheEntries.every((entry) => !Object.hasOwn(entry, 'verification') && !Object.hasOwn(entry, 'deliveryPlan')), 'target verdict leaked into immutable metadata cache')

    const directKey = torrentMetadataCacheKey(expected, 'https://metadata.fixture/good.torrent')
    const directCachePath = torrentMetadataCacheRecordPath(fixtureDir, directKey, expected)
    const directRecord = JSON.parse(fs.readFileSync(directCachePath, 'utf8'))
    fs.writeFileSync(directCachePath, JSON.stringify({ ...directRecord, cacheKey: `${directRecord.cacheKey}-forged` }))
    metadataResolverAssert(
      await cachedTorrentManifest(fixtureDir, directKey, expected) === null,
      'metadata cache accepted a record whose declared key did not match its path key'
    )
    fs.writeFileSync(directCachePath, JSON.stringify({ ...directRecord, expectedInfoHash: '0'.repeat(40) }))
    metadataResolverAssert(
      await cachedTorrentManifest(fixtureDir, directKey, expected) === null,
      'metadata cache accepted content bound to a different info hash'
    )
    fs.writeFileSync(directCachePath, JSON.stringify(directRecord))
    metadataResolverAssert(
      (await cachedTorrentManifest(fixtureDir, directKey, expected))?.cacheHit === true,
      'metadata cache did not recover after restoring a valid atomic record'
    )
    console.log('metadata resolver self-test: ordered hash-bound fallback, one total deadline, and checkpoint cache passed')
  } finally {
    globalThis.fetch = originalFetch
    try { fs.rmSync(fixtureDir, { recursive: true, force: true }) } catch (_) {}
  }
}

/**
 * Replay the torrent worker's file-selection result over a parsed manifest.
 *
 * The client selects every file on an empty match; for audit purposes the video subset is
 * the relevant delivery surface, while the explicit fallback flag preserves that fact.
 */
async function verifySelectedTorrentFiles (selected, target, options = {}) {
  const { dry = false, fetchImpl = globalThis.fetch } = options
  // Transport v11 (R2): the metadata resolver's 45 s budget, its 8 s route timeouts and the
  // catalog-reference windows must not decide which answers a row sees. A first pass with no
  // wall-clock bound (and no caller abort reaching the transport) obtains every answer the
  // verification can use and stores it; the bounded pass that follows reads them from the store
  // at once, so its receipt depends on the answers alone. The first pass's result is discarded.
  if (!dry && strictAnswerStore && strictAutoGrabTransport.deterministic === true &&
      fetchImpl === strictAutoGrabTransport.fetchPostCascadeVerification) {
    try {
      await verifySelectedTorrentFilesPass(selected, target, {
        ...options,
        fetchImpl: (input, init) => fetchImpl(input, { ...(init || {}), signal: undefined }),
        resolverBudgetMs: STRICT_METADATA_PREFETCH_BUDGET_MS
      })
    } catch {}
    // The bounded pass only replays stored answers, but its 45 s budget is still wall-clock: a
    // busy machine (or another lane holding a key) can run it out on local work alone. That is
    // never an answer: run it again (every answer is a store hit) before its result counts.
    let bounded = null
    for (let tries = 0; tries < STRICT_BOUNDED_METADATA_TRIES; tries++) {
      bounded = await verifySelectedTorrentFilesPass(selected, target, options)
      if (bounded?.metadataResolver?.deadlineExhausted !== true) break
      console.warn(`  bounded metadata pass ran out of its budget on stored answers (try ${tries + 1}); running it again`)
    }
    return bounded
  }
  return verifySelectedTorrentFilesPass(selected, target, options)
}

async function verifySelectedTorrentFilesPass (selected, target, {
  dry = false,
  progressDir = null,
  fetchImpl = globalThis.fetch,
  postCascadeTransport = null,
  resolverBudgetMs = TORRENT_METADATA_RESOLVER_BUDGET_MS
} = {}) {
  const fetched = dry
    ? { source: 'none', url: null, fetchStatus: 'not_fetched_dry', fetchReason: 'dry_run', manifest: null, manifestSha256: null }
    : await fetchSelectedTorrentManifest(selected, progressDir, { fetchImpl, resolverBudgetMs })
  // Transport v11 (R3): the catalog-reference GETs keep no wall-clock window of their own. Their
  // answers come from the served transport (retried until served, then stored); a 6 s / 15 s timer
  // over a stored answer only measured how busy the process was (several shows at once), and its
  // `timeout_or_aborted` changed the inspection (C3 recorded-answers arm at concurrency 8).
  const untimed = strictAutoGrabTransport.deterministic === true
  const inspection = await inspectCandidateManifest(selected, target, fetched.manifest, {
    matchedEpisode: selected?.matchedEpisode,
    fetchImpl,
    untimed
  })
  // The real worker may need a second, hash-bound ownership receipt after the
  // selected file already passed its ordinary download proof. Retain that
  // separate lookup without changing the picker or file-verification verdict.
  const runtimeOwnershipCatalogReference = !dry && fetched.manifest &&
    !inspection.catalogReference && inspection.deliveryPlan?.extrasTarget &&
    needsRuntimeOwnershipCatalogReference(selected, target, fetched.manifest, inspection.verification)
    ? await enrichBaseSeriesMapping(
        await fetchRuntimeOwnershipCatalogReference(selected, { target, manifest: fetched.manifest, fetchImpl, untimed }),
        selected, target, fetched.manifest, { fetchImpl, untimed })
    : null
  return {
    version: BENCHMARK_FILE_VERIFIER_VERSION,
    source: fetched.source,
    url: fetched.url,
    fetchStatus: fetched.fetchStatus,
    fetchReason: fetched.fetchReason,
    metadataResolver: fetched.metadataResolver || null,
    postCascadeTransport: postCascadeTransport && typeof postCascadeTransport === 'object'
      ? frozenJson({
          version: 'selected-torrent-post-cascade-verification-v1',
          binding: 'strict_transport_explicit_get_only',
          strictTransportVersion: strictAutoGrabTransport.version,
          cascadeRunId: String(postCascadeTransport.cascadeRunId || '').trim() || null,
          cascadeTargetId: Number.isSafeInteger(Number(postCascadeTransport.cascadeTargetId))
            ? Number(postCascadeTransport.cascadeTargetId)
            : null,
          expectedInfoHash: fetched.expectedInfoHash || null,
          metadataResolverVersion: fetched.metadataResolver && fetched.metadataResolver.version
            ? fetched.metadataResolver.version
            : null
        })
      : null,
    manifest: fetched.manifest,
    manifestSha256: fetched.manifestSha256,
    torrentEvidenceVersion: BENCHMARK_TORRENT_EVIDENCE_VERSION,
    torrentEvidencePath: fetched.torrentEvidencePath || null,
    torrentSha256: fetched.torrentSha256 || null,
    torrentBytes: Number.isFinite(fetched.torrentBytes) ? fetched.torrentBytes : null,
    // The group's listing rows the inspection read (strict-file-v93); the report replays them from the candidate pool.
    groupListing: Array.isArray(selected?.groupListing) ? selected.groupListing : [],
    ...inspection,
    ...(runtimeOwnershipCatalogReference ? { runtimeOwnershipCatalogReference } : {})
  }
}

/**
 * Freeze only relation identities that can disambiguate a sibling at report time (`relatedTitles`), and apart from them
 * the franchise's later parts the sequel-week reading weighs (`sequelChain`). Older exports do not contain titles here;
 * that is intentionally represented as no evidence, never guessed from a shared franchise stem. The builder is shared
 * with the strict report's replay (`benchmarkRelatedTitleSnapshot`), so the two cannot drift apart; the sequel media it
 * resolves are frozen as `sequelGraph` (`frozenSequelMedia`) for that replay.
 */
function relatedTitleSnapshot (entry, resolveMedia) {
  return benchmarkRelatedTitleSnapshot(entry, resolveMedia)
}

/**
 * JSON is the on-disk evidence format. Taking this copy now prevents a later in-process
 * mutation of the library/mapping object from changing a probe's supposedly frozen inputs.
 * @param {any} value
 * @returns {any}
 */
function frozenJson (value) {
  if (value == null) return null
  return JSON.parse(JSON.stringify(value))
}

/**
 * `priorPartOffset` may walk a PREQUEL chain through the in-memory library. Persist just the
 * reachable nodes that its resolver could have returned, rather than serialising a whole
 * 1,000-entry corpus into every probe. Their relation edges remain intact, so an offline report
 * can run the exact same walk and notices a forged absolute/continuous episode number.
 * The walk's edges (`prequelWalkEdges`): the PREQUELs of the entry's own format, and where a node has none, for a TV or
 * streamed (ONA) entry, its TV and ONA prequels (`Baki (2018)`, an ONA after the TV series).
 * @param {any} entry
 * @param {(id: number) => any} [resolveMedia]
 */
function frozenPrequelMedia (entry, resolveMedia) {
  const resolverAvailable = typeof resolveMedia === 'function'
  if (!resolverAvailable) return { resolverAvailable: false, truncated: false, media: [], unresolvedIds: [] }
  const rootId = Number(entry?.id)
  const seen = new Set(Number.isFinite(rootId) ? [rootId] : [])
  const pending = [entry]
  const media = []
  const unresolvedIds = []
  let truncated = false
  // A valid season/part chain is tiny. This cap makes a malformed cyclic/branching library
  // explicit evidence failure instead of silently creating an enormous probe record.
  const LIMIT = 32
  const format = String(entry?.format || '')
  while (pending.length) {
    const current = pending.shift()
    const edges = EPISODE_MAPPING.prequelWalkEdges(current, format)
    for (const edge of edges) {
      const id = Number(edge?.node?.id)
      if (!Number.isFinite(id) || seen.has(id)) continue
      const next = resolveMedia(id)
      if (!next) {
        seen.add(id)
        unresolvedIds.push(id)
        continue
      }
      if (media.length >= LIMIT) {
        truncated = true
        continue
      }
      seen.add(id)
      media.push(frozenJson(next))
      pending.push(next)
    }
  }
  return { resolverAvailable: true, truncated, media, unresolvedIds }
}

/**
 * The media the relation snapshot resolved (`snapshotMediaIds`: the direct serial sequels for their own serial sequels, an
 * extra's serial parents for their other extras), and the ids the resolver could not return: the report replays the snapshot
 * over exactly these.
 * @param {any} entry
 * @param {(id: number) => any} [resolveMedia]
 */
function frozenSequelMedia (entry, resolveMedia) {
  if (typeof resolveMedia !== 'function') return { resolverAvailable: false, media: [], unresolvedIds: [] }
  const media = []
  const unresolvedIds = []
  for (const id of snapshotMediaIds(entry)) {
    const next = resolveMedia(id)
    if (next) media.push(frozenJson(next))
    else unresolvedIds.push(id)
  }
  return { resolverAvailable: true, media, unresolvedIds }
}

/**
 * Return the exact ignored-table record that supplied a target's fallback year.  It is a
 * source input rather than a derived target convenience: without the id, value, path, and
 * raw-byte hash a later report cannot distinguish a real override from a hand-written year.
 */
function shortTitleYearOverrideFor (entry) {
  const anilistId = Number(entry?.id)
  const value = Number(SHORT_TITLE_YEARS[String(anilistId)])
  if (
    !Number.isFinite(anilistId) || anilistId <= 0 ||
    !Number.isFinite(value) || value <= 0 ||
    !SHORT_TITLE_YEARS_SOURCE.present ||
    !/^[a-f0-9]{64}$/i.test(String(SHORT_TITLE_YEARS_SOURCE.sha256 || ''))
  ) return null
  return {
    anilistId,
    value,
    tablePath: SHORT_TITLE_YEARS_SOURCE.path,
    tableSha256: SHORT_TITLE_YEARS_SOURCE.sha256
  }
}

/**
 * Record which inspectable source supplied the release-year gate. Most targets use AniList's
 * season/start year directly; the rare short-title table remains labelled rather than being
 * disguised as a source response.
 * @param {any} entry
 * @param {any} target
 */
function frozenYearEvidence (entry, target) {
  const startYear = Number(entry?.startDate?.year)
  if (Number.isFinite(startYear) && startYear > 0) {
    return { source: 'media_start_date_year', value: startYear }
  }
  const seasonYear = Number(entry?.seasonYear)
  if (Number.isFinite(seasonYear) && seasonYear > 0) {
    return { source: 'media_season_year', value: seasonYear }
  }
  const value = Number(target?.year)
  if (!(Number.isFinite(value) && value > 0)) return { source: 'none', value: null }
  const override = shortTitleYearOverrideFor(entry)
  // `buildTarget` has no other fallback year source. Preserve an explicit invalid source if
  // that invariant ever changes, rather than disguising it as a legitimate table override.
  if (!override || override.value !== value) return { source: 'unbound_short_title_override', value }
  return { source: 'short_title_override', value, shortTitleYearOverride: override }
}

/**
 * Frozen, human-readable source inputs for the target oracle. `aniZipMapping` is deliberately
 * the complete response: a hash alone cannot reveal whether a wrong `seasonNumber` / parent
 * mapping was pinned, while a complete response lets an offline auditor replay the derivation.
 * @param {any} entry
 * @param {any} mappings
 * @param {any} parentMappings
 * @param {any} target
 * @param {(id: number) => any} [resolveMedia]
 */
function benchmarkTargetEvidence (
  entry,
  mappings,
  parentMappings,
  target,
  resolveMedia,
  { mappingFetchEvidence = null, parentMappingFetchEvidence = null } = {}
) {
  return {
    version: TARGET_EVIDENCE_VERSION,
    requestedEpisode: Number(target?.nextEpisode),
    aliasOwners: frozenJson(target?.aliasOwners || []),
    media: frozenJson(entry),
    aniZipMapping: frozenJson(mappings),
    aniZipMappingFetch: frozenJson(mappingFetchEvidence),
    // This is the exact PARENT node selected by extrasParentMedia, not a franchise-stem guess.
    extrasParentMedia: frozenJson(extrasParentMedia(entry)),
    parentAniZipMapping: frozenJson(parentMappings),
    parentAniZipMappingFetch: frozenJson(parentMappingFetchEvidence),
    prequelGraph: frozenPrequelMedia(entry, resolveMedia),
    sequelGraph: frozenSequelMedia(entry, resolveMedia),
    year: frozenYearEvidence(entry, target),
    // These are source-derived picker inputs rather than personal settings.  Storing them
    // with the frozen source row lets the report prove that size and unattended policy did
    // not drift between the cascade and later certification.
    runtimeTarget: {
      idMal: target?.idMal ?? null,
      // These canonical title fallbacks are read directly by the cascade (SeaDex/parent
      // stems) and the resolver. They are derivable from the frozen media row, but recording
      // the exact values makes a report reject any drift in that otherwise easy-to-miss path.
      displayTitle: target?.displayTitle ?? null,
      title: target?.title ?? null,
      english: target?.english ?? null,
      enabled: target?.enabled !== false,
      behind: target?.behind ?? null,
      listStatus: target?.listStatus ?? null,
      duration: target?.duration ?? null,
      groupScope: target?.groupScope ?? null,
      airing: !!target?.airing,
      airingEvaluatedAt: target?.airingEvaluatedAt ?? null,
      airingTimeZone: target?.airingTimeZone ?? null,
      airingLocalDate: target?.airingLocalDate ?? null,
      rankingNow: target?.rankingNow ?? null,
      evaluationYear: target?.evaluationYear ?? null,
      // Host routing is part of the real cascade: hentai goes to a different index, while
      // an adult flag without that genre remains on the ordinary route. Freeze both inputs
      // so the reporter cannot replay a SFW candidate pool for an NSFW target (or reverse).
      mediaIsAdult: !!target?.mediaIsAdult,
      mediaGenres: Array.isArray(target?.mediaGenres) ? target.mediaGenres.slice() : [],
      // The stock canonical profile uses `groupPriority: equivalent`, so no group-ladder
      // clock can influence this benchmark.  Keep the absence explicit rather than
      // pretending the top-catalog export has per-episode schedule data.
      airedAt: target?.airedAt ?? null
    }
  }
}

/** Coverage tests always use episode 1 (avoids airing next-ep index gaps). */
function probeEpisode () {
  return 1
}

/** Pure ani.zip episode-id projection; importing the renderer-facing aniIds module loads UI cache state. */
function anidbEidFromMappings (mappings, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep) || !mappings?.episodes) return null
  const row = mappings.episodes[ep] || mappings.episodes[String(ep)]
  const eid = row?.anidbEid ?? row?.anidb_eid
  return eid != null ? Number(eid) : null
}

function buildTarget (entry, mappings, episode, {
  expand = false,
  resolveMedia = null,
  parentMappings = null,
  aliasOwnership = null,
  airingEvaluatedAt = strictRuntimeClock.airingEvaluatedAt,
  rankingNow = strictRuntimeClock.rankingNow,
  airingTimeZone = strictRuntimeClock.airingTimeZone
} = {}) {
  // Keyed as AniList numbers the entry, as the app's queue keys them: a counted prologue special is its episode 1.
  mappings = EPISODE_MAPPING.aniListKeyedMappings(entry, mappings)
  const mappingTitles = titlesFromAniMappings(mappings)
  const { searchPriority, matchTitles } = collectTitleSources(entry, {}, {
    mappingTitles,
    localeTitleKeys: localeTitleKeys(mappings)
  })
  const seasonHint = resolveSeasonHint(entry, mappings, episode)
  const extrasParentSeasonHint = resolveExtrasParentSeasonHint(entry, parentMappings)
  const searchSeasonHint = seasonHint || undefined
  const expanded = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: searchSeasonHint
  })
  let searchQueries = expanded.searchQueries
  if (expand) {
    // Over-budget: keep more stems (english/romaji/synonyms/season forms)
    // Re-expand without slice by collecting from each priority title individually
    /** @type {string[]} */
    const all = []
    const seen = new Set()
    for (const raw of searchPriority) {
      const one = expandTitleVariants([raw], {
        forSearch: [raw],
        seasonHint: searchSeasonHint
      })
      for (const q of one.searchQueries) {
        const k = foldAlnum(q)
        if (!k || seen.has(k)) continue
        seen.add(k)
        all.push(q)
      }
    }
    // Also add plain english/romaji season forms
    for (const t of [entry.title?.english, entry.title?.romaji, ...mappingTitles].filter(Boolean)) {
      if (!isLatinSearchable(t)) continue
      const body = stripSeasonWords(t).body || t
      const s = Number(seasonHint)
      if (s > 1) {
        const ord = seasonOrdinalLabel(s)
        for (const form of [
          ord ? `${body} ${ord} Season` : null,
          `${body} S${s}`,
          `${body} Season ${s}`
        ].filter(Boolean)) {
          const k = foldAlnum(form)
          if (!seen.has(k) && isLatinSearchable(form)) {
            seen.add(k)
            all.push(form)
          }
        }
      } else if (!seen.has(foldAlnum(t))) {
        seen.add(foldAlnum(t))
        all.push(String(t))
      }
    }
    // Per-title expand misses cross-title compound-suffix drops ("monogatari" alone
    // looks fine until bakemonogatari is in the same pool).
    const cleaned = all.filter((q) => !isCompoundSuffixStem(q, all))
    searchQueries = (cleaned.length ? cleaned : all).slice(0, 12)
  }

  const mediaTitles = [
    entry.title?.romaji,
    entry.title?.english,
    entry.title?.userPreferred,
    ...(entry.synonyms || [])
  ].filter(Boolean)
  // Cour offset mirrors production (`workQueue` + `priorPartOffset`): Part 2 uses the
  // immediate prequel length; Part 3+ needs a complete PREQUEL chain walk through the
  // library snapshot; named later ONA arcs without Part/seasonHint still get the offset.
  const { priorPartEpisodes, priorChainComplete } = priorPartOffset(entry, {
    resolveMedia,
    titles: mediaTitles
  })
  const absoluteEpisode = ownEpisodeRenumbering(resolveAbsoluteEpisodeForTarget({
    mappings,
    episode,
    titles: mediaTitles,
    format: entry.format,
    episodes: entry.episodes,
    priorPartEpisodes,
    priorChainComplete,
    seasonHint
  }), episode, entry)
  const tvSlotEpisode = resolveTvSlotEpisodeForTarget({
    titles: mediaTitles,
    format: entry.format,
    episodes: entry.episodes
  })
  // Season-continuous numbering, which is its own thing — not the part-relative episode
  // and not the franchise absolute. A Part 2 cour restarts at 1 on AniList, but
  // SubsPlease/ASW keep counting through the season: Part 2 ep 1 ships as "S2 - 13"
  // while ani.zip's absolute for it is 38. Production (workQueue) already passes this;
  // the harness did not, so every cour-split show measured worse here than it behaves.
  const mappedEpisode = EPISODE_MAPPING.ownMappedEpisode(mappings, episode, entry)
  const absoluteEpisodePrior = episode > 1 ? ownEpisodeRenumbering(absoluteFromMappings(mappings, episode - 1), episode - 1, entry) : null
  const anidbAid = mappings?.mappings?.anidb_id != null ? Number(mappings.mappings.anidb_id) : undefined
  const anidbEid = anidbEidFromMappings(mappings, episode)
  // When the episode aired and the entry premiered, and TVDB's numbering where it runs behind
  // AniList's: the verifier checks a release's publication date against them (as the app does).
  const calendar = targetCalendarFacts(entry, mappings, episode, EPISODE_MAPPING.chainEpisodesOf({ priorPartEpisodes, priorChainComplete }))
  const shortTitleYearOverride = shortTitleYearOverrideFor(entry)
  // The strict profile uses only pinned bulk-export facts for this input. A live schedule
  // lookup would make a long corpus change its candidate eligibility underneath the report.
  // Titles exactly as the metadata sources give them — no createBaselineTitles, no
  // pickTitlesForOr, no locale filter. This is the control set: the reference probe and
  // the cross-show check both run off it, so a bug in the title pipeline cannot hide
  // from them by corrupting both sides at once (which is how the Slayers article bug
  // survived 662 entries — production and the "independent" reference agreed because
  // they were the same code).
  const rawSearchTitles = [...new Set([
    entry.title?.romaji,
    entry.title?.english,
    entry.title?.userPreferred,
    ...(entry.synonyms || []),
    ...Object.entries(mappings?.titles || {})
      .filter(([lang]) => /^(?:x-jat|en|ja-latn)/i.test(lang))
      .map(([, v]) => v)
  ].map((t) => String(t || '').trim()).filter((t) => t.length > 1))]
  const frozenRankingNow = Number.isFinite(Number(rankingNow)) ? Number(rankingNow) : strictRuntimeClock.rankingNow
  const frozenEvaluationYear = Number(dateInTimeZone(frozenRankingNow, airingTimeZone).slice(0, 4))
  // Other catalogs' names that name this work and no other, added as the app's targets add them (`addCatalogAliases`): matched and
  // proven, never searched (`cascadeSearch` runs on `searchTargetOf`). Read through the `EPISODE_MAPPING` namespace, which the
  // gate's lifted copy of this function imports too; a code root without it builds the target as before.
  return (EPISODE_MAPPING.addCatalogAliases || ((target) => target))({
    anilistId: entry.id,
    idMal: Number.isSafeInteger(entry.idMal) && entry.idMal > 0 ? entry.idMal : null,
    // Other library works answering to this entry's names (the alias-ownership ledger).
    aliasOwners: aliasOwnersFor(entry.id, rawSearchTitles, aliasOwnership),
    titles: expanded.titles,
    searchQueries,
    searchPriority,
    mappingTitles,
    nextEpisode: episode,
    progress: entry.progress || 0,
    latestAired: entry.episodes || episode,
    behind: 0,
    enabled: true,
    rawSearchTitles,
    mappedEpisode: mappedEpisode ?? undefined,
    absoluteEpisode: absoluteEpisode ?? undefined,
    absoluteEpisodePrior: absoluteEpisodePrior ?? undefined,
    chainEpisodes: EPISODE_MAPPING.chainEpisodesOf({ priorPartEpisodes, priorChainComplete }) ?? undefined,
    tvSlotEpisode: tvSlotEpisode ?? undefined,
    seasonHint: seasonHint || undefined,
    extrasParentSeasonHint: extrasParentSeasonHint ?? undefined,
    anidbAid: Number.isFinite(anidbAid) ? anidbAid : undefined,
    anidbEid: anidbEid ?? undefined,
    extrasParentAnidbAid: EPISODE_MAPPING.extrasParentAnidbAid(entry, mappings, parentMappings) ?? undefined,
    episodeAirDate: calendar.episodeAirDate ?? undefined,
    followingAirDate: calendar.followingAirDate ?? undefined,
    startAirDate: calendar.startAirDate ?? undefined,
    mappedSeason: calendar.mappedSeason ?? undefined,
    sceneNumbering: calendar.sceneNumbering ?? undefined,
    // An extra ani.zip files under no AniDB work of its own reads them off its parent's AniDB special, as the app's queue does (through the
    // namespace: the audit harness lifts this function beside its own `EPISODE_MAPPING` import).
    episodeTitles: calendar.episodeTitles ?? EPISODE_MAPPING.parentSpecialEpisodeTitles(entry, mappings, parentMappings, episode) ?? undefined,
    // Its place among the parent's TVDB specials, as the queue reads it (`parentSpecialSlot`).
    parentSpecialSlot: EPISODE_MAPPING.parentSpecialSlot(entry, mappings, parentMappings, episode) ?? undefined,
    weeklyRelease: calendar.weeklyRelease ?? undefined,
    displayTitle: entry.title?.romaji || entry.title?.english || String(entry.id),
    title: entry.title?.romaji || undefined,
    english: entry.title?.english || undefined,
    listStatus: entry.listStatus || undefined,
    preferredGroup: undefined,
    // This probe is explicitly the unattended path, even though its canonical profile
    // neutralises personal group preferences.
    groupScope: 'autograb',
    resolution: '1080',
    year:
      Number(entry.startDate?.year) || Number(entry.seasonYear) ||
      shortTitleYearOverride?.value ||
      undefined,
    format: entry.format || undefined,
    episodes: Number(entry.episodes) > 0 ? Number(entry.episodes) : undefined,
    // Size-band ceilings change the actual winning release, particularly for films and
    // shorts; omitting duration made this harness choose a different AutoGrab candidate.
    duration: Number(entry.duration) > 0 ? Number(entry.duration) : undefined,
    airing: strictPinnedAiring(entry, dateInTimeZone(airingEvaluatedAt, airingTimeZone)),
    airingEvaluatedAt,
    airingTimeZone,
    airingLocalDate: dateInTimeZone(airingEvaluatedAt, airingTimeZone),
    rankingNow: frozenRankingNow,
    evaluationYear: Number.isFinite(frozenEvaluationYear) ? frozenEvaluationYear : strictRuntimeClock.evaluationYear,
    // The frozen top-catalog profile uses the stock equivalent group policy, so the ladder
    // is intentionally non-operative.  Do not fabricate a per-episode timestamp the export
    // does not carry; a future ladder-profile benchmark must acquire and pin schedule nodes.
    airedAt: undefined,
    nativeTitles: nativeTitlesFor(entry, mappings),
    mediaIsAdult: !!entry.isAdult,
    mediaGenres: Array.isArray(entry.genres) ? entry.genres.slice() : undefined,
    // `relatedTitles` and `sequelChain`.
    ...relatedTitleSnapshot(entry, resolveMedia)
  })
}

/**
 * The report must be able to reproduce the verifier's inputs without consulting mutable
 * AniList or ani.zip data again. Keep this intentionally explicit instead of serializing the
 * entire runtime target, whose shape can drift without notice.
 */
function benchmarkTargetSnapshot (target, mappings, parentMappings = null, {
  entry = null,
  resolveMedia = null,
  mappingFetchEvidence = null,
  parentMappingFetchEvidence = null
} = {}) {
  const targetEvidence = entry
    ? benchmarkTargetEvidence(entry, mappings, parentMappings, target, resolveMedia, {
        mappingFetchEvidence,
        parentMappingFetchEvidence
      })
    : null
  return {
    builderVersion: TARGET_BUILDER_VERSION,
    anilistId: target.anilistId,
    idMal: target.idMal ?? null,
    aliasOwners: frozenJson(target.aliasOwners || []),
    displayTitle: target.displayTitle ?? null,
    title: target.title ?? null,
    english: target.english ?? null,
    enabled: target.enabled !== false,
    behind: target.behind ?? null,
    listStatus: target.listStatus ?? null,
    rawSearchTitles: target.rawSearchTitles || [],
    titles: target.titles || [],
    mappingTitles: target.mappingTitles || [],
    searchPriority: target.searchPriority || [],
    searchQueries: target.searchQueries || [],
    format: target.format || null,
    episodes: target.episodes ?? null,
    nextEpisode: target.nextEpisode,
    latestAired: target.latestAired ?? null,
    progress: target.progress ?? null,
    mappedEpisode: target.mappedEpisode ?? null,
    absoluteEpisode: target.absoluteEpisode ?? null,
    absoluteEpisodePrior: target.absoluteEpisodePrior ?? null,
    chainEpisodes: target.chainEpisodes ?? null,
    tvSlotEpisode: target.tvSlotEpisode ?? null,
    episodeNumbering: target.episodeNumbering ?? null,
    episodeOffset: target.episodeOffset ?? null,
    partHint: target.partHint ?? null,
    allowedEpisodes: allowedSearchEpisodes(target),
    seasonHint: target.seasonHint ?? null,
    extrasParentSeasonHint: target.extrasParentSeasonHint ?? null,
    anidbAid: target.anidbAid ?? null,
    anidbEid: target.anidbEid ?? null,
    episodeAirDate: target.episodeAirDate ?? null,
    followingAirDate: target.followingAirDate ?? null,
    startAirDate: target.startAirDate ?? null,
    mappedSeason: target.mappedSeason ?? null,
    sceneNumbering: target.sceneNumbering ? frozenJson(target.sceneNumbering) : null,
    episodeTitles: target.episodeTitles ? frozenJson(target.episodeTitles) : null,
    parentSpecialSlot: target.parentSpecialSlot ? frozenJson(target.parentSpecialSlot) : null,
    weeklyRelease: target.weeklyRelease ? frozenJson(target.weeklyRelease) : null,
    year: target.year ?? null,
    duration: target.duration ?? null,
    airing: !!target.airing,
    airingEvaluatedAt: target.airingEvaluatedAt ?? null,
    airingTimeZone: target.airingTimeZone ?? null,
    airingLocalDate: target.airingLocalDate ?? null,
    rankingNow: target.rankingNow ?? null,
    evaluationYear: target.evaluationYear ?? null,
    mediaIsAdult: !!target.mediaIsAdult,
    mediaGenres: Array.isArray(target.mediaGenres) ? target.mediaGenres.slice() : [],
    airedAt: target.airedAt ?? null,
    groupScope: target.groupScope ?? null,
    preferredGroup: target.preferredGroup ?? null,
    resolution: target.resolution || null,
    nativeTitles: target.nativeTitles || [],
    relatedTitles: target.relatedTitles || [],
    sequelChain: target.sequelChain || [],
    mappingSha256: mappings ? sha256(JSON.stringify(mappings)) : null,
    parentMappingSha256: parentMappings ? sha256(JSON.stringify(parentMappings)) : null,
    relationSnapshotSha256: sha256(JSON.stringify(target.relatedTitles || [])),
    targetEvidence,
    targetEvidenceSha256: targetEvidence ? sha256(JSON.stringify(targetEvidence)) : null
  }
}

/** Serialize the actual picker outcome using the same evidence shape as the accepted ledger. */
function selectedCandidateRecord (outcome, target = null) {
  if (!outcome?.ok || !outcome.item || !outcome.parsed) return null
  const item = outcome.item
  const parsed = outcome.parsed
  // Carry the exact replay input alongside the human-facing selection summary. Without it,
  // a report could prove that a pool row has a similar title/hash while missing an indexer
  // resolution override, batch flag, or curated metadata route that actually chose it.
  const strictInput = strictCandidateRecord(item)
  const matchedEpisode = Number(outcome.pick?.winner?.matchedEpisode)
  return {
    title: item.title,
    group: String(parsed.releaseGroup || item.releaseGroup || '').trim(),
    seadex: !!(item.seadex || item.seadexBest || item.host === 'seadex'),
    isPack: parseEpisodeField(parsed.episodeNumber).single == null,
    trusted: !!item.trusted,
    seeders: item.seeders ?? null,
    resolution: String(parsed.videoResolution || '').replace(/p$/i, '') || '',
    size: sizeToBytes(item.size),
    sizeText: item.size ? String(item.size) : null,
    sizeIsPerFile: !!item.sizeIsPerFile,
    date: item.pubDate ?? item.date ?? null,
    episodesCovered: episodesCovered({ title: item.title, parseObject: parsed }, target),
    episodeNumber: parsed.episodeNumber ?? null,
    host: item.host || null,
    infoHash: item.infoHash || null,
    guid: item.guid || null,
    link: item.link || null,
    episodeAddressed: !!item.episodeAddressed,
    queryRoles: item._queryRoles ? [...item._queryRoles] : [],
    sourceAnilistId: Number(item.sourceAnilistId) || null,
    sourceFiles: Array.isArray(item.sourceFiles) ? item.sourceFiles.slice() : [],
    ...(item.fileIdx != null && Number.isInteger(Number(item.fileIdx)) && Number(item.fileIdx) >= 0 ? { fileIdx: Number(item.fileIdx) } : {}),
    ...(item.fileIdxPath ? { fileIdxPath: String(item.fileIdxPath) } : {}),
    ...(item.fileIdxSource ? { fileIdxSource: String(item.fileIdxSource) } : {}),
    ...(Array.isArray(item.fileIdxConflict) && item.fileIdxConflict.length ? { fileIdxConflict: item.fileIdxConflict } : {}),
    kind: item.kind || 'torrent',
    matchedEpisode: Number.isFinite(matchedEpisode) && matchedEpisode > 0 ? matchedEpisode : null,
    strictCandidateInput: strictInput
  }
}

/** A JSON-safe nullable scalar without the `Number(null) === 0` trap. */
function strictCandidateScalar (value) {
  if (value == null) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  // Indexers are expected to give primitive values here. Preserve an unexpected primitive
  // value as the string production code would normally observe, rather than inventing a
  // numeric score for it. The report's versioned schema rejects unsupported shapes.
  return String(value)
}

/** JSON-safe copy for the small provider hint lists the picker or payload resolver reads. */
function strictCandidateJsonList (value) {
  if (!Array.isArray(value)) return []
  try { return JSON.parse(JSON.stringify(value)) } catch { return [] }
}

/** Preserve both pre-merge and post-merge query-role representations in replay order. */
function strictCandidateQueryRoles (item) {
  const values = [
    ...(Array.isArray(item?.queryRoles) ? item.queryRoles : []),
    ...(item?._queryRoles instanceof Set ? [...item._queryRoles] : [])
  ]
  const seen = new Set()
  const roles = []
  for (const value of values) {
    const role = String(value || '').trim()
    if (!role || seen.has(role)) continue
    seen.add(role)
    roles.push(role)
  }
  return roles
}

/** JSON-safe, order-preserving picker input evidence for one real cascade invocation. */
function strictCandidateRecord (item) {
    // Keep raw infoHash semantics for mergeByHash. The canonical v1 form is auxiliary
    // evidence for binding a selected torrent, never a replacement for the production key.
    const infoHash = strictCandidateScalar(item?.infoHash)
    return {
      title: String(item?.title ?? ''),
      name: strictCandidateScalar(item?.name),
      link: String(item?.link ?? ''),
      guid: String(item?.guid ?? ''),
      infoHash,
      infoHashV1: normalizeV1InfoHash(infoHash),
      host: strictCandidateScalar(item?.host),
      kind: String(item?.kind || 'torrent'),
      trusted: !!item?.trusted,
      trustLevel: strictCandidateScalar(item?.trustLevel),
      remake: !!item?.remake,
      // `null` is a real production state: AnimeTosho means unmeasured, not zero/dead.
      seeders: strictCandidateScalar(item?.seeders),
      leechers: strictCandidateScalar(item?.leechers),
      size: strictCandidateScalar(item?.size),
      sizeIsPerFile: !!item?.sizeIsPerFile,
      // Both fields are necessary: `pubDate ?? date` is the production precedence, while
      // collapsing them here would make an offline replay unable to detect a bad source row.
      pubDate: strictCandidateScalar(item?.pubDate),
      date: strictCandidateScalar(item?.date),
      // `isBatch === true`, rather than truthiness, changes the per-episode size divisor.
      isBatch: item?.isBatch === true,
      videoResolution: strictCandidateScalar(item?.videoResolution),
      fallbackLanguage: !!item?.fallbackLanguage,
      languageLabel: strictCandidateScalar(item?.languageLabel),
      seadex: !!item?.seadex,
      seadexBest: !!item?.seadexBest,
      releaseGroup: strictCandidateScalar(item?.releaseGroup),
      episodeAddressed: item?.episodeAddressed === true,
      sourceAnilistId: strictCandidateScalar(item?.sourceAnilistId),
      // The first three routes can hydrate an unknown curated row. Preserve all direct
      // metadata routes too, so the report never certifies a picker input that production
      // would enrich through a different URL.
      toshoUrl: strictCandidateScalar(item?.toshoUrl),
      nyaaUrl: strictCandidateScalar(item?.nyaaUrl),
      nzbUrl: strictCandidateScalar(item?.nzbUrl),
      mirrors: strictCandidateJsonList(item?.mirrors),
      queryRoles: strictCandidateQueryRoles(item),
      sourceFiles: strictCandidateJsonList(item?.sourceFiles),
      // `Number(null) === 0`: absent Torrentio guidance must remain absent, never become a
      // forged first-file hint in the trace that the report binds to the selected row.
      fileIdx: item?.fileIdx != null && Number.isInteger(Number(item.fileIdx)) ? Number(item.fileIdx) : null,
      fileIdxPath: strictCandidateScalar(item?.fileIdxPath),
      fileIdxSource: strictCandidateScalar(item?.fileIdxSource),
      fileIdxConflict: strictCandidateJsonList(item?.fileIdxConflict),
      // A row only an id lead found: the picker takes from it only once the listed rows give nothing (pick.js).
      idLead: item?.idLead === true
    }
}

/** JSON-safe, order-preserving candidate-pool evidence for one real cascade invocation. */
function strictCandidatePool (items) {
  const rows = (items || []).map((item) => strictCandidateRecord(item))
  return {
    version: STRICT_CANDIDATE_POOL_VERSION,
    count: rows.length,
    sha256: sha256(JSON.stringify(rows)),
    rows
  }
}

/** The exact canonical policy used for every strict result and its tamper-evident digest. */
function strictAutograbPolicy () {
  const policy = {
    mode: 'catalog_stress_picker_replay',
    profileVersion: STRICT_AUTOGRAB_PROFILE_VERSION,
    workload: frozenJson(STRICT_CATALOG_STRESS_WORKLOAD),
    settings: frozenJson(STRICT_AUTOGRAB_SETTINGS),
    globalSettings: frozenJson(STRICT_AUTOGRAB_GLOBAL_SETTINGS),
    // A real existing swarm can contain other targets, user-dropped files, or background
    // selection state. This corpus proves the matcher plus file plan for the first, isolated
    // AutoGrab stage only; it must not be read as a receipt for an arbitrary shared swarm.
    deliveryScope: STRICT_AUTOGRAB_DELIVERY_SCOPE,
    // The benchmark asks whether the picker can choose a correct release, independent of
    // a particular machine's historical seen/claimed ledger.
    ledger: 'neutral',
    // `configuredGroup` otherwise reads this UI-only localStorage affinity and can change
    // ranking even with an empty perShow policy. A corpus needs one declared, reproducible
    // historical state rather than whatever release a developer last clicked.
    groupAffinity: 'neutral',
    // A warm process cache can otherwise change a later target without a corresponding
    // request in that target's transport trace. Strict runs reset those layers per entry;
    // relations are the sole shared input and are installed from one source-trace-bound,
    // content-addressed run artifact. Anything else makes the report fail closed.
    runtimeCache: STRICT_RUNTIME_CACHE_POLICY
  }
  return { ...policy, policySha256: sha256(JSON.stringify(policy)) }
}

/** Preserve a Node-harness localStorage value without ever serialising it into evidence. */
function strictStoredValue (store, key) {
  if (!store || typeof store.getItem !== 'function' ||
    typeof store.setItem !== 'function' || typeof store.removeItem !== 'function') {
    throw new Error('strict_runtime_storage_unavailable')
  }
  try {
    return store.getItem(key) ?? null
  } catch (caught) {
    throw new Error('strict_runtime_storage_read_failed:' + String(caught?.message || caught).slice(0, 120))
  }
}

/** Restore one private localStorage value after the strict per-entry isolation window. */
function restoreStrictStoredValue (store, key, value) {
  if (!store || typeof store.setItem !== 'function' || typeof store.removeItem !== 'function') {
    throw new Error('strict_runtime_storage_unavailable')
  }
  try {
    if (value == null) store.removeItem(key)
    else store.setItem(key, value)
  } catch (caught) {
    throw new Error('strict_runtime_storage_restore_failed:' + String(caught?.message || caught).slice(0, 120))
  }
}

/** @param {unknown} value */
function strictSha256 (value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : null
}

async function strictRuntimeCacheSelftest () {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-strict-runtime-cache-v2-'))
  const runManifestFingerprint = 'b'.repeat(64)
  const policySha256 = 'c'.repeat(64)
  const entryId = 101
  const lines = []
  for (let index = 0; index < 108; index++) {
    const sourceId = 10000 + index
    const destinationId = 20000 + index
    lines.push('# Fixture ' + index)
    lines.push('- ' + sourceId + '|?|' + sourceId + ':1 -> ' +
      destinationId + '|?|' + destinationId + ':1')
  }
  const rawSourceText = lines.join('\n')
  const snapshot = relationsReplaySnapshotFromText(rawSourceText)
  assert.ok(snapshot)
  const source = {
    entryId,
    targetId: entryId,
    runId: 'strict-runtime-cache-selftest-run',
    requestId: 7,
    runManifestFingerprint,
    benchmarkScope: STRICT_AUTOGRAB_SCOPE,
    policySha256,
    method: 'GET',
    responseSha256: sha256(Buffer.from(rawSourceText, 'utf8')),
    responseByteLength: Buffer.byteLength(rawSourceText, 'utf8'),
    url: 'https://raw.githubusercontent.com/erengy/anime-relations/master/anime-relations.txt'
  }
  const context = {
    runManifestFingerprint,
    benchmarkScope: STRICT_AUTOGRAB_SCOPE,
    policySha256
  }
  try {
    const receipt = writeRelationsArtifact(fixtureDir, snapshot, rawSourceText, source, context)
    assert.match(receipt.artifactPath,
      /^evidence\/runtime-inputs\/anime-relations\/[a-f0-9]{64}\/[a-f0-9]{64}\.json$/)
    assert.equal(loadRelationsArtifact(fixtureDir, context).state, 'orphaned')
    const probe = {
      id: entryId,
      benchmarkScope: STRICT_AUTOGRAB_SCOPE,
      benchmarkPolicy: { policySha256 },
      runManifestFingerprint,
      strictReplay: {
        runtimeCache: { relations: { mode: 'captured_artifact', ...receipt } },
        transport: {
          runId: source.runId,
          requests: [{
            id: source.requestId,
            source: 'cascade_runtime_input',
            transportMethod: 'globalFetch',
            runtimeInput: { kind: 'anime_relations', binding: 'strict_cascade_run', runId: source.runId },
            method: 'GET',
            ok: true,
            sha256: source.responseSha256,
            byteLength: source.responseByteLength,
            url: source.url
          }]
        }
      }
    }
    fs.writeFileSync(path.join(fixtureDir, 'entries.jsonl'), JSON.stringify(probe) + '\n')
    const loaded = loadRelationsArtifact(fixtureDir, context)
    assert.equal(loaded.state, 'loaded')
    assert.equal(loaded.artifact.snapshotSha256, receipt.snapshotSha256)
    assert.equal(loaded.artifact.rawSourceSha256, receipt.rawSourceSha256)
    assert.equal(loaded.artifactSha256, receipt.artifactSha256)
    const installed = installRelationsSnapshotForReplay(loaded.artifact.snapshot)
    assert.equal(installed.ok, true)
    assert.equal(
      JSON.stringify(relationsReplaySnapshotFromText(loaded.artifact.rawSourceText)),
      JSON.stringify(installed.snapshot)
    )
    const repeat = writeRelationsArtifact(fixtureDir, snapshot, rawSourceText, source, context)
    assert.equal(repeat.artifactSha256, receipt.artifactSha256)
    console.log('strict runtime cache artifact self-test passed')
  } finally {
    resetRelationsArtifactLoadCacheForTest()
    resetRelationsCacheForTest()
    fs.rmSync(fixtureDir, { recursive: true, force: true })
  }
}

/**
 * Eliminate process-history inputs before one production cascade.
 *
 * The benchmark has a persistent Node process, whereas a saved row must stand on its own.
 * SeaDex, relations and curated-size caches can all alter a pick while making no network
 * request on a warm row; host breakers can skip a host because of an earlier row. Clear
 * them at the entry boundary. The two localStorage cache values are restored afterwards so
 * this audit harness still behaves as an isolated guest of its Node environment.
 */
function resetStrictRuntimeCaches (store) {
  const previousRelations = strictStoredValue(store, STRICT_RELATIONS_STORAGE_KEY)
  const previousFansubTier = strictStoredValue(store, STRICT_FANSUB_STORAGE_KEY)
  resetHostBreakers()
  resetSeadexCacheForTest()
  resetRelationsCacheForTest()
  resetCuratedSizeCacheForTest()
  // The cascade uses synchronous fansub lookups. Pin them to the committed, source-hashed
  // seed rather than a refresh a previous activity may have left in memory.
  resetFansubGroupsForTest()
  try {
    store.removeItem(STRICT_RELATIONS_STORAGE_KEY)
  } catch (caught) {
    throw new Error('strict_runtime_storage_relations_reset_failed:' + String(caught?.message || caught).slice(0, 120))
  }

  return {
    receipt: {
      version: STRICT_RUNTIME_CACHE_RECEIPT_VERSION,
      policy: STRICT_RUNTIME_CACHE_POLICY,
      isolation: 'per_entry',
      resets: [
        'host_breakers',
        'seadex_memory',
        'relations_memory_and_local_storage_then_pinned_snapshot',
        'curated_size_memory',
        'fansub_tier_committed_seed_and_local_storage'
      ],
      relations: null,
      curatedSize: null
    },
    restore () {
      // A strict entry is a guest in a long-lived Node process. Clear every mutable cache
      // again on exit so an aborted/blocked request cannot affect a non-strict caller or a
      // later entry that happens to fail before its own reset window opens.
      resetHostBreakers()
      resetSeadexCacheForTest()
      resetRelationsCacheForTest()
      resetCuratedSizeCacheForTest()
      resetFansubGroupsForTest()
      restoreStrictStoredValue(store, STRICT_RELATIONS_STORAGE_KEY, previousRelations)
      restoreStrictStoredValue(store, STRICT_FANSUB_STORAGE_KEY, previousFansubTier)
    }
  }
}

/*
 * Build the transport witness consumed by the immutable relations artifact. The relation
 * module gives us the exact decoded source it parsed; this binds those UTF-8 bytes back to
 * the one traced GET response rather than trusting an in-memory graph by itself.
 */
function strictRelationsTraceSourceV2 (transport, target, context, rawSourceText) {
  const entryId = Number(context && context.entryId)
  const targetId = Number(target && target.anilistId)
  const runManifestFingerprint = strictSha256(context && context.runManifestFingerprint)
  const policySha256 = strictSha256(context && context.policySha256)
  if (!Number.isSafeInteger(entryId) || entryId <= 0 ||
    !Number.isSafeInteger(targetId) || targetId <= 0 ||
    !runManifestFingerprint || !policySha256 || typeof rawSourceText !== 'string') return null
  const bytes = Buffer.from(rawSourceText, 'utf8')
  if (bytes.byteLength < STRICT_RELATIONS_MIN_SOURCE_BYTES_V2 ||
    bytes.byteLength > STRICT_RELATIONS_SOURCE_MAX_BYTES_V2) return null
  const records = (transport && transport.requests ? transport.requests : []).filter((request) => {
    return request &&
      request.source === 'cascade_runtime_input' &&
      request.transportMethod === 'globalFetch' &&
      request.runtimeInput && request.runtimeInput.kind === 'anime_relations' &&
      request.runtimeInput.binding === 'strict_cascade_run' &&
      request.runtimeInput.runId === transport.runId &&
      request.method === 'GET' &&
      request.ok === true &&
      strictSha256(request.sha256) === sha256(bytes) &&
      Number(request.byteLength) === bytes.byteLength &&
      String(request.url || '').trim()
  })
  if (records.length !== 1) return null
  const record = records[0]
  return {
    entryId,
    targetId,
    runId: transport.runId,
    requestId: Number(record.id),
    runManifestFingerprint,
    benchmarkScope: STRICT_AUTOGRAB_SCOPE,
    policySha256,
    method: 'GET',
    responseSha256: strictSha256(record.sha256),
    responseByteLength: Number(record.byteLength),
    url: String(record.url)
  }
}

/** Execute the shipped AutoGrab cascade under the fixed profile and capture its transport trace. */
async function strictAutograbCascade (target, { dry = false, progressDir = null, runtimeContext = null, prepareDelivery = null } = {}) {
  const runId = strictAutoGrabTransport.beginRun({
    targetId: target?.anilistId || null,
    episode: target?.nextEpisode || null,
    profileVersion: STRICT_AUTOGRAB_PROFILE_VERSION,
    dry: !!dry
  })
  const previousGlobalSettings = strictNodeAppSettings.value
  const affinityStore = globalThis.localStorage
  const previousAffinity = strictStoredValue(affinityStore, STRICT_GROUP_AFFINITY_STORAGE_KEY)
  let cacheIsolation = null
  let runtimeCache = null
  let cascade
  let error = null
  let transport
  let preparedDelivery = null
  let relationsArtifactState = null
  let captureRelationsArtifact = false
  const artifactContext = runtimeContext && strictSha256(runtimeContext.runManifestFingerprint) &&
    strictSha256(runtimeContext.policySha256) && Number.isSafeInteger(Number(runtimeContext.entryId)) &&
    Number(runtimeContext.entryId) > 0
    ? {
        entryId: Number(runtimeContext.entryId),
        runManifestFingerprint: strictSha256(runtimeContext.runManifestFingerprint),
        benchmarkScope: STRICT_AUTOGRAB_SCOPE,
        policySha256: strictSha256(runtimeContext.policySha256)
      }
    : null
  try {
    cacheIsolation = resetStrictRuntimeCaches(affinityStore)
    runtimeCache = cacheIsolation.receipt
    if (dry) {
      runtimeCache.relations = {
        mode: 'dry_run',
        artifactDirectory: STRICT_RELATIONS_ARTIFACT_DIRECTORY_V2
      }
    } else if (!artifactContext) {
      // Single diagnostic probes have no immutable corpus manifest. They may exercise the
      // production loader, but must never create an artifact that looks certifiable later.
      runtimeCache.relations = {
        mode: 'standalone_unpinned',
        reason: 'run_manifest_context_unavailable'
      }
      await ensureRelations()
    } else {
      relationsArtifactState = loadRelationsArtifact(progressDir, artifactContext)
      if (relationsArtifactState.state === 'invalid') {
        throw new Error('strict_relations_artifact_invalid')
      }
      if (relationsArtifactState.state === 'loaded') {
        const installed = installRelationsSnapshotForReplay(relationsArtifactState.artifact.snapshot)
        if (!installed.ok || sha256(JSON.stringify(installed.snapshot)) !== relationsArtifactState.artifact.snapshotSha256) {
          throw new Error('strict_relations_artifact_install_invalid')
        }
        runtimeCache.relations = {
          mode: 'pinned_artifact',
          artifactVersion: STRICT_RELATIONS_ARTIFACT_VERSION_V2,
          artifactPath: relationsArtifactState.relativePath,
          artifactSha256: relationsArtifactState.artifactSha256,
          artifactId: relationsArtifactState.artifact.artifactId,
          snapshotVersion: RELATIONS_REPLAY_SNAPSHOT_VERSION,
          snapshotSha256: relationsArtifactState.artifact.snapshotSha256,
          rawSourceSha256: relationsArtifactState.artifact.rawSourceSha256,
          rawSourceByteLength: relationsArtifactState.artifact.rawSourceByteLength,
          quality: relationsArtifactState.artifact.quality,
          source: relationsArtifactState.artifact.source
        }
      } else {
        // A first row (or a checkpoint orphaned before its source probe was saved) starts
        // cold, deliberately using the production loader inside this sealed transport run.
        // The parsed result is only trusted after finally binds it to this successful raw
        // response and writes a source-backed artifact below.
        captureRelationsArtifact = true
        runtimeCache.relations = {
          mode: 'capturing_fresh',
          artifactDirectory: STRICT_RELATIONS_ARTIFACT_DIRECTORY_V2,
          priorArtifactState: relationsArtifactState.state
        }
        await ensureRelations()
      }
    }
    // The production picker intentionally remembers a group a user previously chose. That
    // is correct for a person's season, but unsuitable as invisible benchmark input. Clear
    // only its one affinity key for this run, then restore it exactly in finally.
    affinityStore.removeItem(STRICT_GROUP_AFFINITY_STORAGE_KEY)
    // cascadeSearch reads adult/Usenet routing from the global settings store, while all
    // picker settings are passed explicitly below. Restore immediately after each entry so
    // this Node-only benchmark cannot inherit or alter a user's desktop profile.
    strictNodeAppSettings.value = {
      ...previousGlobalSettings,
      ...STRICT_AUTOGRAB_GLOBAL_SETTINGS,
      usenet: { ...(previousGlobalSettings?.usenet || {}), ...STRICT_AUTOGRAB_GLOBAL_SETTINGS.usenet }
    }
    cascade = dry
      ? {
          ok: false,
          reason: 'dry_run',
          item: null,
          items: [],
          pick: null,
          skips: [],
          debug: { dry: true, modal: false, serial: true, waves: [], queryHits: [] }
        }
      : await withCascadeToken(() => cascadeSearch(target, STRICT_AUTOGRAB_SETTINGS, {
          modal: false,
          serial: true,
          // The pool is a function of the hosts' answers alone (cascadeSearch.js).
          answerDriven: strictAutoGrabTransport.deterministic === true,
          // A re-execution (R6) keeps the serial start gaps on a virtual clock (`strictReplayPacing`).
          ...(strictReplayPacing() ? { pacing: createReplayPacingClock() } : {}),
          // Neutral ledger is deliberate: a historical local queue must never make the
          // public corpus appear to have no candidate.
          ledger: {
            isSeenHash: () => false,
            isClaimed: () => false,
            confirmListingZeros: true,
            confirmListingZerosPublic: true,
            // The canonical policy downloads streamed (globalSettings.torrentStreamedDownload).
            packSizeBySelectedFiles: STRICT_AUTOGRAB_GLOBAL_SETTINGS.torrentStreamedDownload === true,
            // v23: every torrent pick goes through the verified walk, so oversized rows its files settle are ranked last.
            oversizeWalkProof: true,
            // v34: size only orders releases, below standing; nothing is refused for its size.
            sizeOrdersOnly: true,
            // v34: the ladder and Wave E stop only on a trusted release at the preferred resolution the user's filters accept.
            stopOnDeliverable: true,
            // v48: and only on a counted live swarm of known in-band size.
            stopOnLiveInBand: true,
            scrapeSeeders: (hashes, { source } = {}) => strictSeederScrape(hashes, { source })
          },
          debug: true
        }))
  } catch (caught) {
    error = String(caught?.message || caught)
    cascade = {
      ok: false,
      reason: 'cascade_error',
      item: null,
      items: [],
      pick: null,
      skips: [],
      debug: { modal: false, serial: true, error }
    }
  } finally {
    try {
      // Close/abort any raw HTTP work before returning the harness's cached localStorage
      // values. Otherwise a late relations refresh could overwrite a value after we restored
      // it and make the next row depend on unseen process history.
      transport = await strictAutoGrabTransport.endRun(runId)
      strictAutoGrabTransport.releaseRun(runId)
    } catch (caught) {
      transport = {
        version: strictAutoGrabTransport.version,
        error: String(caught?.message || caught),
        requests: []
      }
    }
    if (runtimeCache) {
      // The picker may hydrate previously unmeasured curated sizes while the cascade is
      // active. Its complete per-row cache (including zero-valued failures) is an explicit
      // replay input; an empty snapshot is meaningful and still suppresses no hidden fetch.
      const curatedSize = snapshotCuratedSizeCacheForReplay()
      runtimeCache.curatedSize = {
        mode: 'per_entry_snapshot',
        snapshotVersion: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
        snapshotSha256: sha256(JSON.stringify(curatedSize)),
        snapshot: curatedSize
      }
      if (captureRelationsArtifact) {
        const snapshot = snapshotRelationsForReplay()
        const rawSourceText = snapshotRelationsSourceTextForReplay()
        const source = strictRelationsTraceSourceV2(transport, target, artifactContext, rawSourceText)
        if (!snapshot || !rawSourceText || !source) {
          runtimeCache.relations = {
            mode: 'unproven',
            artifactDirectory: STRICT_RELATIONS_ARTIFACT_DIRECTORY_V2,
            reason: !snapshot
              ? 'relations_snapshot_unavailable'
              : (!rawSourceText ? 'relations_raw_source_unavailable' : 'relations_source_trace_unavailable')
          }
        } else {
          try {
            const receipt = writeRelationsArtifact(progressDir, snapshot, rawSourceText, source, artifactContext)
            runtimeCache.relations = {
              mode: 'captured_artifact',
              artifactVersion: STRICT_RELATIONS_ARTIFACT_VERSION_V2,
              snapshotVersion: RELATIONS_REPLAY_SNAPSHOT_VERSION,
              ...receipt
            }
          } catch (caught) {
            runtimeCache.relations = {
              mode: 'unproven',
              artifactDirectory: STRICT_RELATIONS_ARTIFACT_DIRECTORY_V2,
              reason: `relations_artifact_write_failed:${String(caught?.message || caught).slice(0, 160)}`
            }
          }
        }
      }
    }
    let cleanupFailure = null
    try {
      if (prepareDelivery) preparedDelivery = await prepareDelivery(cascade, transport)
    } catch (caught) {
      cleanupFailure = caught
    }
    strictNodeAppSettings.value = previousGlobalSettings
    try {
      restoreStrictStoredValue(affinityStore, STRICT_GROUP_AFFINITY_STORAGE_KEY, previousAffinity)
    } catch (caught) {
      cleanupFailure = cleanupFailure || caught
    }
    try {
      cacheIsolation?.restore()
    } catch (caught) {
      cleanupFailure = cleanupFailure || caught
    }
    if (cleanupFailure) throw cleanupFailure
  }
  return { cascade, transport, error, runtimeCache, preparedDelivery }
}

/** @param {unknown} value */
function strictPositiveAniDbAid (value) {
  const aid = Number(value)
  return Number.isInteger(aid) && aid > 0 ? aid : null
}

/**
 * `cascadeSearch` has one intentional in-run enrichment: a title-only AnimeTosho response
 * may teach it an AniDB aid. Capture that separately from the immutable target snapshot.
 * Any mutation without an exact hash-bound title-route trace record remains deliberately
 * unbound, so the reporter will refuse to certify it rather than letting a response rewrite
 * the oracle after the search has begun.
 */
function strictTargetMutations (initialTarget, effectiveTarget, transport) {
  const before = strictPositiveAniDbAid(initialTarget?.anidbAid)
  const after = strictPositiveAniDbAid(effectiveTarget?.anidbAid)
  if (before === after) return []
  const sourceRequest = (transport?.requests || []).find((request) =>
    request?.host === 'animetosho' &&
    request?.transportMethod === 'searchAnimetosho' &&
    request?.request?.payload?.route === 'title' &&
    strictPositiveAniDbAid(request?.responseFacts?.anidbAid) === after
  )
  return [{
    field: 'anidbAid',
    before,
    after,
    source: 'animetosho_title_result',
    sourceRequestId: Number.isInteger(Number(sourceRequest?.id)) ? Number(sourceRequest.id) : null
  }]
}

/**
 * `cascadeSearch` produces the provisional winner, but the desktop AutoGrab client has one
 * last torrent-only guard before enqueue: it asks the torrent engine to scrape a winner whose
 * index row has no seeder count, rejects a measured zero, and re-picks. The benchmark uses
 * the shared bounded HTTP tracker scraper and retains its raw response. Missing measurements
 * remain unproven; file identity alone cannot establish the final production selection.
 */
async function strictOperationalFinality (selected, inspection, progressDir = null) {
  if (!selected) {
    return { verdict: 'not_applicable', reason: 'no_cascade_selection', seeders: null }
  }
  if (String(selected.kind || 'torrent') !== 'torrent') {
    return { verdict: 'unproven', reason: 'non_torrent_selection_not_in_strict_profile', seeders: null }
  }
  // `Number(null)` is zero, but a missing source count is exactly the case in which the
  // desktop client performs its final tracker scrape. Do not turn "not measured" into a
  // measured dead swarm.
  let seeders = selected.seeders == null ? null : Number(selected.seeders)
  let trackerMeasured = false
  // A listing zero the picker re-measured live (`confirmListingZeros`) carries the tracker
  // receipt that put it back; only a count above zero from it replaces the listing's zero.
  if ((seeders == null || seeders === 0) && inspection?.seederScrape) {
    const receipt = inspection.seederScrape
    const torrentPayload = torrentBoundReceipt(receipt) && progressDir && inspection.torrentEvidencePath
      ? fs.readFileSync(path.join(progressDir, inspection.torrentEvidencePath)) : null
    const measurement = await validateSeederScrapeReceipt(receipt, receipt.hashes, { torrentPayload })
    const hash = String(selected.infoHash).toLowerCase()
    if (measurement.ok && measurement.counts.has(hash) && (seeders == null || measurement.counts.get(hash) > 0)) {
      seeders = measurement.counts.get(hash)
      trackerMeasured = true
    }
  }
  // No tracker count: a peer-seed-v1 receipt showing a peer that holds every piece of the selected files (validated against
  // the raw torrent) is the live swarm's proof.
  if ((seeders == null || !Number.isFinite(seeders)) && inspection?.peerSeed && progressDir && inspection.torrentEvidencePath) {
    let payload = null
    try { payload = new Uint8Array(fs.readFileSync(path.join(progressDir, inspection.torrentEvidencePath))) } catch {}
    const peers = payload ? await peerSeedAvailability(inspection.peerSeed, selected.infoHash, payload, inspection.deliverySelectedFileIndexes) : null
    if (peers?.status === 'measured_live') return { verdict: 'verified_peer_seed', reason: 'peer_held_selected_pieces', seeders: peers.seeders }
  }
  if (seeders == null || !Number.isFinite(seeders)) {
    return {
      verdict: 'unproven',
      reason: 'node_seeder_scrape_unavailable',
      seeders: null,
      // This is intentionally a proof boundary, not a claim that the swarm is dead. The
      // production Electron client may retain it on a scrape failure or burn/re-pick it on 0.
      productionBehavior: 'scrape_then_maybe_repick'
    }
  }
  if (seeders <= 0) {
    if (inspection?.seederScrape?.version === OPENTRACKR_SCRAPE_VERSION) {
      return { verdict: 'unproven', reason: 'alternate_tracker_zero', seeders: null }
    }
    // A v4 zero is a dead swarm (>= 2 of the torrent's own trackers answered 0), which the walk never delivers.
    return { verdict: 'contradicted', reason: 'cascade_selected_non_live_swarm', seeders }
  }
  return { verdict: trackerMeasured ? 'verified_tracker_seeders' : 'verified_measured_seeders',
    reason: trackerMeasured ? 'tracker_measured_live_seeders' : 'source_measured_live_seeders', seeders }
}

/**
 * Only failures that can plausibly change without changing the candidate are retryable.
 * Invalid identities, oversized/malformed metadata, unavailable runtime support, and a
 * bounded route-plan overflow are complete non-certifying evidence, not outages.
 */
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
  // WebTorrent peer/socket errors are transient and the exact same hash may become
  // resolvable later. The checkpoint retry below never reruns the picker.
  return true
}

/** A selected torrent whose immutable metadata hit a transient external proof hole. */
function selectedMetadataProofNeedsRetry (selection) {
  // A pipeline receipt includes all attempted winners. Legacy metadata-only resume
  // cannot replace one inspection without replaying and rebinding that full receipt.
  if (selection?.deliverySelection) return false
  if (!selection?.ok || !selection.selected) return false
  return selectedMetadataFailureIsTransient(selection.selectedFileVerification)
}

/**
 * Restore every metadata route carried by the frozen picker input, with the selection's group rows of the candidate pool the
 * pick ranked (`listedCandidate`, `pool`): the listing AutoGrab inspects a candidate with.
 */
function selectedMetadataResolverCandidate (selected, pool) {
  const strictInput = selected?.strictCandidateInput
  if (!strictInput || typeof strictInput !== 'object' || Array.isArray(strictInput)) {
    throw new Error('selected_metadata_strict_candidate_input_missing')
  }
  return frozenJson(listedCandidate(inspectedCandidate(selected), (pool || []).map((row) => row?.title)))
}

/** Keep transient search and selected-metadata failures distinct while sharing resume rules. */
function strictProbeOutcomeStatus (sourceHealthy, selection, verifiedDegradedDelivery = false) {
  if (!sourceHealthy && !verifiedDegradedDelivery) return RETRYABLE_SOURCE_FAILURE_STATUS
  // nyaa could not confirm the chosen torrent still exists: production delivers nothing and
  // retries next poll. That is an unreachable source for this run, not a matcher miss.
  if (!selection?.ok && selection?.deliverySelection?.reason === NYAA_EXISTENCE_UNCONFIRMED_REASON) {
    return RETRYABLE_SOURCE_FAILURE_STATUS
  }
  // v17: so does a Usenet fallback whose NZB nyaa could not vouch for; a certified Usenet delivery is the row's pass.
  if (!selection?.ok && usenetFallbackUnconfirmed(selection?.usenetFallback)) return RETRYABLE_SOURCE_FAILURE_STATUS
  if (!selection?.ok) return usenetFallbackCertified(selection?.usenetFallback) ? 'ok' : 'miss'
  // v65: an unmeasured torrent a Usenet post replaced is the post's row: certified, or a miss.
  if (selection.usenetFallback?.screen?.ok === true) return usenetFallbackCertified(selection.usenetFallback) ? 'ok' : 'miss'
  // A fetched manifest with an ambiguous or contradicted identity is complete evidence and
  // therefore terminal. Only absence of the metadata proof is retryable.
  if (selectedMetadataProofNeedsRetry(selection)) return RETRYABLE_METADATA_FAILURE_STATUS
  return 'ok'
}

function retryableProbeStatus (recordOrStatus) {
  const status = typeof recordOrStatus === 'string' ? recordOrStatus : recordOrStatus?.status
  return RETRYABLE_PROBE_STATUSES.has(status)
}

/**
 * Production AutoGrab has no delivery path for MUSIC entries. Keep this decision ahead of
 * every mapping, index, torrent, and metadata operation so an excluded corpus row is both
 * cheap and honest. Release-state exclusions share the same sealed no-I/O replay shape.
 */
function strictProbeExclusion (entry) {
  const format = String(entry?.format || '').toUpperCase()
  if (format === 'MUSIC') {
    return {
      status: 'unsupported_format_music',
      mediaStatus: String(entry?.mediaStatus || '').toUpperCase() || null
    }
  }
  const mediaStatus = String(entry?.mediaStatus || '').toUpperCase()
  if (mediaStatus === 'NOT_YET_RELEASED' || mediaStatus === 'CANCELLED') {
    return {
      status: mediaStatus === 'CANCELLED' ? 'cancelled' : 'not_yet_released',
      mediaStatus
    }
  }
  return null
}

function strictExcludedProbeResult (entry, exclusion) {
  const status = exclusion.status
  return {
    id: entry.id,
    benchmarkScope: STRICT_AUTOGRAB_SCOPE,
    benchmarkPolicy: strictAutograbPolicy(),
    title: entry.title?.romaji || entry.title?.english || String(entry.id),
    english: entry.title?.english || null,
    native: entry.title?.native || null,
    format: entry.format || null,
    mediaStatus: exclusion.mediaStatus,
    listStatus: entry.listStatus || null,
    progress: entry.progress || 0,
    episode: probeEpisode(entry),
    status,
    missClass: status,
    productionSelection: null,
    strictReplay: {
      version: STRICT_AUTOGRAB_REPLAY_VERSION,
      runtimeClock: strictRuntimeClockSnapshot(),
      runtimeCache: null,
      cascade: {
        modal: false,
        serial: true,
        skipped: status,
        itemCount: 0,
        candidatePoolVersion: STRICT_CANDIDATE_POOL_VERSION,
        candidatePoolCount: 0,
        candidatePoolSha256: sha256('[]'),
        candidatePool: []
      },
      transport: null
    },
    probedAt: new Date().toISOString()
  }
}

function strictSelectionIndex (selected, candidatePool) {
  const selectedHash = normalizeV1InfoHash(selected?.infoHash)
  const index = selected ? candidatePool.rows.findIndex(row =>
    (selectedHash && row.infoHashV1 === selectedHash) ||
    (!selectedHash && selected.infoHash && row.infoHash === selected.infoHash) ||
    (!selected.infoHash && row.guid === String(selected.guid || '') && row.title === selected.title)) : -1
  return index >= 0 ? index : null
}

/** Capture discovery separately, then serialize the shared production delivery attempts. */
/**
 * Deletion safety's one request, through the explicit post-cascade GET boundary: the status
 * nyaa answers for a canonical view URL. The body is never read.
 * @param {string} url
 */
async function strictNyaaViewStatus (url) {
  try {
    const response = await strictAutoGrabTransport.fetchPostCascadeVerification(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': 'Shiru-Seasonal-AutoGrab/0.1' },
      // Transport v11 owns the timeout and retries 429 / 5xx / timeouts until nyaa answers;
      // a 404 is its definitive answer (deleted).
      ...(strictAutoGrabTransport.deterministic === true ? {} : { signal: AbortSignal.timeout(NYAA_EXISTENCE_TIMEOUT_MS) })
    })
    try { await response.body?.cancel() } catch {}
    return { status: Number(response.status) }
  } catch (error) {
    return { status: null, error: String(error?.message || error) }
  }
}

/**
 * Deletion safety for a torrent with no nyaa listing of its own: Anime Tosho's exact-hash record
 * (`nyaaHashLookupUrl`), through the same post-cascade GET boundary as AutoGrab's `toshoHashRecord`.
 * @param {string} url
 */
async function strictAnimetoshoHashRecord (url) {
  try {
    const response = await strictAutoGrabTransport.fetchPostCascadeVerification(url, { method: 'GET', redirect: 'error' })
    if (response.status !== 200) {
      try { await response.body?.cancel() } catch {}
      return { status: Number(response.status) || null, error: `http_${response.status}` }
    }
    return { status: 200, json: await response.text() }
  } catch (error) {
    return { status: null, error: String(error?.message || error) }
  }
}

async function prepareStrictDeliverySelection (cascade, transport, target, {
  dry = false, progressDir = null, verifyFiles = verifySelectedTorrentFiles, existenceRequest = strictNyaaViewStatus,
  existenceLookup = strictAnimetoshoHashRecord,
  usenetFallback = usenetFallbackProfile(STRICT_AUTOGRAB_PROFILE_VERSION),
  usenetDeadHashLookups = usenetFallbackDeadHashLookups(STRICT_AUTOGRAB_PROFILE_VERSION),
  listedFilesFetch = (url, init) => strictAutoGrabTransport.fetchPostCascadeVerification(url, init)
} = {}) {
  const candidatePool = strictCandidatePool(cascade.items)
  const initialCascade = frozenJson({ debug: cascade.debug || null, pick: cascade.pick || null, skips: cascade.skips || [] })
  const initialSelected = selectedCandidateRecord(cascade, target)
  const sourceHealth = strictSearchSourceHealth(transport)
  const sourceRecorded = JSON.stringify(transport?.sourceHealth) === JSON.stringify(sourceHealth)
  // A dry run makes no requests, so it runs without the gate and records no receipts; the
  // report then refuses its delivery evidence for this profile.
  // Every receipt is bound to this run's strict transport (version and run id), which the
  // report requires. One checker serves the walk and the NZB fallback, as one serves AutoGrab's.
  const confirmExists = dry ? null : createNyaaExistenceChecker({ request: existenceRequest, lookupByHash: existenceLookup,
    binding: { strictTransportVersion: transport?.version, cascadeRunId: transport?.runId } })
  const ledger = { isSeenHash: () => false, isClaimed: () => false, confirmListingZeros: true, confirmListingZerosPublic: true,
    packSizeBySelectedFiles: STRICT_AUTOGRAB_GLOBAL_SETTINGS.torrentStreamedDownload === true,
    oversizeWalkProof: true,
    oversizeProvenReturn: true,
    sizeOrdersOnly: true,
    // v40: a verified release nobody could count, no own tracker at zero, outranks weaker ones (verified-selection-v18).
    uncountedStands: true,
    // v48/v61: a transient failure holds back every weaker release (walk v19).
    holdEveryWeaker: true,
    // v68: a proven set-aside release that clearly outranks a delivery is delivered instead (walk v20).
    healthOverSize: true,
    // v79: a walk that would end with nothing delivers the best proven release it held back (walk v21).
    heldReturn: true,
    // v81: the walk's re-picks take rows stating an episode past a movie's, OVA's or special's own count last (pick.js `pastCountLast`).
    walkPastCountLast: true,
    // v85: a release set aside for its size keeps its own attempt outcome and carries the mark (verifiedSelection.js `sizeSetAsideMark`).
    sizeSetAsideMark: true,
    scrapeSeeders: (hashes, { source } = {}) => strictSeederScrape(hashes, {
      source, fetchImpl: strictAutoGrabTransport.fetchPostCascadeVerification }) }
  // v17: a walk that delivered nothing hands the pool's NZBs to the app's own fallback (scripts/strict-usenet-fallback.mjs), and so
  // does a cascade that picked no torrent at all, with its own ending. Its record rides on the row (`usenetFallback`); a dry run
  // asks nothing and records none.
  const fallback = walk => usenetFallback && !dry
    ? runUsenetFallback({ walk, items: cascade.items, target, settings: STRICT_AUTOGRAB_SETTINGS, ledger, confirmExists,
      fetchImpl: listedFilesFetch, fullPoolResult: cascade, deadHashes: usenetDeadHashLookups ? (cascade.skips || []) : null,
      screenVersion: USENET_FALLBACK_PROFILES[STRICT_AUTOGRAB_PROFILE_VERSION],
      ...(usenetFallbackAsksIndexer(STRICT_AUTOGRAB_PROFILE_VERSION) ? { indexer: strictAmenzb() } : {}) })
    : undefined
  // A failed optional search does not prevent inspecting an existing candidate. A corrupt
  // source receipt still does; only a fully proved live delivery may settle degraded search.
  if (!sourceRecorded || !cascade.ok || !initialSelected) {
    const usenet = sourceRecorded && !cascade.ok ? await fallback(usenetFallbackWalk({ reason: cascade.reason || 'no_result' })) : undefined
    return { candidatePool, initialCascade, result: cascade, selected: initialSelected,
      selectedFileVerification: null, deliverySelection: null, ok: !!cascade.ok, ...(usenet !== undefined ? { usenetFallback: usenet } : {}) }
  }
  const selection = await selectVerifiedRelease({
    items: cascade.items, target, settings: STRICT_AUTOGRAB_SETTINGS, initialResult: cascade,
    // A stored tracker receipt (R7) is judged as of when it was taken, as the report replays it,
    // so a resumed or pinned row reads the swarm its receipt measured.
    availabilityAsOf: receipt => torrentBoundReceipt(receipt) ? Date.parse(receipt.finishedAt) : null,
    confirmExists,
    ledger,
    inspectCandidate: async (item, result) => {
      const hydrated = dry ? item : await hydrateSeeders(item, {
        scrape: (hashes, { source } = {}) => strictSeederScrape(hashes, {
          source, fetchImpl: strictAutoGrabTransport.fetchPostCascadeVerification })
      })
      if (hydrated.seeders === 0 && hydrated.seederScrape) return {
        fetchReason: 'no_seeders', verification: { verdict: 'unavailable' }, seederScrape: hydrated.seederScrape
      }
      const inspection = await verifyFiles(selectedMetadataResolverCandidate(selectedCandidateRecord(result, target), cascade.items), target, {
        dry, progressDir, fetchImpl: strictAutoGrabTransport.fetchPostCascadeVerification,
        postCascadeTransport: { cascadeRunId: transport.runId, cascadeTargetId: target.anilistId }
      })
      let alternateReceipt = null
      // The walk reads the raw torrent itself (a private torrent with no public tracker is
      // refused), so it rides along with every inspection that saved one.
      let preparedPayload = null
      if (!dry && progressDir && inspection.manifest && inspection.torrentEvidencePath) {
        try {
          preparedPayload = new Uint8Array(fs.readFileSync(path.join(progressDir, inspection.torrentEvidencePath)))
        } catch { preparedPayload = null }
      }
      if (preparedPayload && inspection.verification?.verdict === 'verified' && hydrated.seeders == null &&
          !privateTrackerOnly(preparedPayload)) {
        const prior = await seederAvailability(hydrated, hydrated.seederScrape)
        if (['unmeasured', 'measurement_missing', 'scrape_failed'].includes(prior.status)) {
          try {
            alternateReceipt = await strictAnnounceScrape(preparedPayload, item.infoHash)
          } catch { alternateReceipt = null }
        }
      }
      // Still no tracker counting a seeder: the swarm's peers are asked (peer-seed-v1), as the app asks them.
      let peerSeed = null
      if (preparedPayload && inspection.verification?.verdict === 'verified' && hydrated.seeders == null && !privateTrackerOnly(preparedPayload) &&
          ['unmeasured', 'measurement_missing', 'scrape_failed'].includes((await seederAvailability(hydrated, alternateReceipt || hydrated.seederScrape,
            preparedPayload, torrentBoundReceipt(alternateReceipt) ? { asOfMs: Date.parse(alternateReceipt.finishedAt) } : undefined)).status)) {
        try {
          peerSeed = await strictPeerSeed(preparedPayload, item.infoHash, inspection.deliverySelectedFileIndexes)
        } catch (error) {
          if (strictDeferredError(error)) throw error
          peerSeed = null
        }
      }
      return { ...inspection, ...(preparedPayload ? { preparedPayload } : {}),
        ...((alternateReceipt || hydrated.seederScrape) ? { seederScrape: alternateReceipt || hydrated.seederScrape } : {}),
        ...(peerSeed ? { peerSeed } : {}) }
    }
  })
  const attempts = selection.attempts.map(attempt => {
    const selected = selectedCandidateRecord(attempt.result, target)
    return {
      selected, selectedCandidateIndex: strictSelectionIndex(selected, candidatePool),
      pick: frozenJson(attempt.result.pick || null), skips: frozenJson(attempt.result.skips || []),
      selectedFileVerification: frozenJson((({ preparedPayload, ...record }) => record)(attempt.inspection || {})),
      decision: attempt.decision, reason: attempt.reason,
      // v85: set aside for its size, its own outcome kept (verifiedSelection.js `sizeSetAsideMark`).
      ...(attempt.sizeSetAside ? { sizeSetAside: true } : {}),
      ...(Object.hasOwn(attempt, 'existence') ? { nyaaExistence: frozenJson(attempt.existence ?? null) } : {})
    }
  })
  const finalAttempt = selection.finalAttemptIndex == null ? attempts.at(-1) : attempts[selection.finalAttemptIndex]
  // The walk's own view of how it ended, which the report rebuilds from this ledger and its replayed size-band hold. v65: a
  // verified delivery nobody could count asks it too (`unknownSwarmDelivery`); a post its files prove replaces the torrent.
  const usenet = selection.ok && !unknownSwarmDelivery(selection, STRICT_AUTOGRAB_PROFILE_VERSION) ? undefined : await fallback(selection)
  return {
    ...(usenet !== undefined ? { usenetFallback: usenet } : {}),
    candidatePool, initialCascade, ok: selection.ok,
    result: selection.result || selection.attempts.at(-1)?.result || cascade,
    selected: finalAttempt?.selected || initialSelected,
    selectedFileVerification: finalAttempt?.selectedFileVerification || null,
    deliverySelection: {
      version: selection.version, initialSelectedCandidateIndex: strictSelectionIndex(initialSelected, candidatePool),
      attempts, finalAttemptIndex: selection.finalAttemptIndex, reason: selection.reason,
      continuationReason: selection.continuationReason,
      terminalPick: selection.terminalResult?.pick ? frozenJson(selection.terminalResult.pick) : null
    }
  }
}

async function verifiedSelectionHarnessSelftest () {
  const { default: assert } = await import('node:assert/strict')
  const { pickAcceptableRelease } = await import('../../common/modules/seasonal/grab/pick.js')
  const target = { anilistId: 1, displayTitle: 'Pipeline Show', titles: ['Pipeline Show'], rawSearchTitles: ['Pipeline Show'],
    nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', seasonHint: 1, resolution: '1080' }
  const items = ['a', 'b'].map((char, index) => ({ title: '[ASW] Pipeline Show - 01 [1080p]',
    infoHash: char.repeat(40), host: 'nyaa', guid: `https://nyaa.si/view/${index + 1}`,
    link: `https://nyaa.si/download/${index + 1}.torrent`, trusted: true, seeders: 100 - index * 50, size: '500 MiB' }))
  const initial = await pickAcceptableRelease(items, target, STRICT_AUTOGRAB_SETTINGS, { isSeenHash: () => false, isClaimed: () => false })
  assert.equal(initial.ok, true)
  const cascade = { ...initial, items, debug: { fixture: true } }
  const original = JSON.stringify(cascade)
  const transport = { runId: 'delivery-test', meta: { targetId: 1 },
    requests: [{ id: 1, transportMethod: 'searchNyaa', ok: true, timeout: false, error: null }] }
  transport.sourceHealth = strictSearchSourceHealth(transport)
  let inspections = 0
  const verifyFiles = async candidate => {
    inspections++
    return { manifest: { infoHash: candidate.infoHash, files: [{ path: 'Pipeline Show - 01.mkv', length: 1000 }] },
      deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false,
      verification: { verdict: candidate.infoHash === initial.item.infoHash ? 'contradicted' : 'verified' } }
  }
  // No live nyaa in a selftest: the existence gate gets a scripted answer per view URL.
  const existenceAsked = []
  const existenceRequest = async url => { existenceAsked.push(url); return { status: 200 } }
  const prepared = await prepareStrictDeliverySelection(cascade, transport, target, { verifyFiles, existenceRequest })
  assert.deepEqual(existenceAsked, ['https://nyaa.si/view/1', 'https://nyaa.si/view/2'])
  assert.deepEqual(prepared.deliverySelection.attempts.map(attempt => attempt.nyaaExistence?.verdict), ['exists', 'exists'])
  assert.equal(prepared.ok, true)
  assert.equal(inspections, 2)
  assert.equal(prepared.deliverySelection.finalAttemptIndex, 1)
  assert.deepEqual(prepared.deliverySelection.attempts.map(attempt => attempt.decision), ['rejected', 'accepted'])
  assert.equal(prepared.deliverySelection.initialSelectedCandidateIndex, 0)
  assert.equal(prepared.deliverySelection.attempts[1].selectedCandidateIndex, 1)
  assert.equal(prepared.selected.infoHash, items[1].infoHash)
  assert.equal(JSON.stringify(cascade), original, 'Preparing alternatives preserves discovery and the original winner')
  assert.equal(selectedMetadataProofNeedsRetry({ ok: true, selected: prepared.selected,
    selectedFileVerification: { source: 'metadata_resolver', fetchReason: METADATA_RESOLVER_DEADLINE_REASON },
    deliverySelection: prepared.deliverySelection }), false)
  const unavailable = { ...transport, sourceHealth: { verdict: 'failed' } }
  const blocked = await prepareStrictDeliverySelection(cascade, unavailable, target, { verifyFiles: () => { throw new Error('must not inspect') } })
  assert.equal(blocked.deliverySelection, null)
  const degradedTransport = frozenJson(transport)
  degradedTransport.requests.push({ id: 2, host: 'animetosho', transportMethod: 'searchAnimetosho', ok: false, timeout: true, error: 'timeout' })
  degradedTransport.sourceHealth = strictSearchSourceHealth(degradedTransport)
  const degraded = await prepareStrictDeliverySelection(cascade, degradedTransport, target, { verifyFiles, existenceRequest })
  assert.equal(degraded.ok, true, 'A recorded optional timeout must not suppress inspection of an available candidate')
  assert.equal(strictProbeOutcomeStatus(false, degraded), RETRYABLE_SOURCE_FAILURE_STATUS,
    'Inspection alone cannot bypass required independent file and seeder evidence')
  const provedSelection = { ...degraded, operationalFinality: await strictOperationalFinality(degraded.selected),
    selectedFileVerification: { ...degraded.selectedFileVerification, fetchStatus: 'fetched',
      torrentSha256: 'a'.repeat(64), manifestSha256: 'b'.repeat(64) } }
  const health = await sourceDeliveryHealth(degradedTransport.sourceHealth, provedSelection)
  assert.equal(health.verdict, 'optional_source_degraded')
  assert.equal(strictProbeOutcomeStatus(false, provedSelection, health.verdict === 'optional_source_degraded'), 'ok')
  assert.equal((await sourceDeliveryHealth(degradedTransport.sourceHealth,
    { ...provedSelection, selectedFileVerification: null })).verdict, 'unproven')
  const exhausted = await prepareStrictDeliverySelection(cascade, transport, target, {
    existenceRequest,
    verifyFiles: async candidate => ({ ...(await verifyFiles(candidate)), verification: { verdict: 'ambiguous' } })
  })
  assert.equal(exhausted.ok, false)
  assert.equal(exhausted.deliverySelection.finalAttemptIndex, null)
  assert.equal(exhausted.selected.infoHash, items[1].infoHash)
  assert.equal(STRICT_AUTOGRAB_PROFILE_VERSION, 'all_content_verified_selection_v98')
  assert.equal(prepared.deliverySelection.version, 'verified-selection-v21')
  // Deletion safety in the harness: a 404 refuses that candidate and the walk moves on; a
  // failed request ends the walk unconfirmed, which the probe files as a retryable hole.
  const deleted = await prepareStrictDeliverySelection(cascade, transport, target, {
    verifyFiles, existenceRequest: async url => ({ status: url.endsWith('/1') ? 404 : 200 })
  })
  assert.deepEqual(deleted.deliverySelection.attempts.map(attempt => attempt.reason), ['deleted_on_nyaa', 'verified_delivery'])
  assert.deepEqual(deleted.deliverySelection.attempts[0].selectedFileVerification, {})
  assert.equal(deleted.deliverySelection.attempts[0].nyaaExistence.verdict, 'deleted')
  assert.equal(deleted.ok, true)
  const unconfirmed = await prepareStrictDeliverySelection(cascade, transport, target, {
    verifyFiles: () => { throw new Error('an unconfirmed release must not be inspected') },
    existenceRequest: async () => ({ status: null, error: 'fetch failed' })
  })
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.deliverySelection.reason, 'existence_unconfirmed')
  assert.equal(unconfirmed.deliverySelection.finalAttemptIndex, null)
  assert.equal(strictProbeOutcomeStatus(true, { ok: false, deliverySelection: unconfirmed.deliverySelection }),
    RETRYABLE_SOURCE_FAILURE_STATUS)
  const boundedItems = ['a', 'b', 'c', 'd', 'e', 'f', '1'].map((char, index) => ({ ...items[0],
    infoHash: char.repeat(40), guid: `https://nyaa.si/view/${index + 1}`,
    link: `https://nyaa.si/download/${index + 1}.torrent`, seeders: 100 - index }))
  const boundedInitial = await pickAcceptableRelease(boundedItems, target, STRICT_AUTOGRAB_SETTINGS,
    { isSeenHash: () => false, isClaimed: () => false })
  const bounded = await prepareStrictDeliverySelection({ ...boundedInitial, items: boundedItems, debug: {} }, transport, target, {
    existenceRequest,
    verifyFiles: async candidate => ({ ...(await verifyFiles(candidate)), verification: { verdict: 'ambiguous' } })
  })
  assert.equal(bounded.deliverySelection.attempts.length, 7)
  assert.equal(bounded.deliverySelection.attempts.at(-1).selectedCandidateIndex, 6)
  assert.equal(bounded.deliverySelection.finalAttemptIndex, null)
  assert.equal(bounded.selected.infoHash, boundedItems[6].infoHash)
  const unknownItems = items.map((item, index) => index === 0 ? { ...item, seeders: null } : item)
  const unknownCascade = { ...cascade, item: unknownItems[0], items: unknownItems }
  const fallback = await prepareStrictDeliverySelection(unknownCascade, transport, target, {
    dry: true,
    verifyFiles: async candidate => ({ ...(await verifyFiles(candidate)),
      verification: { verdict: candidate.infoHash === unknownItems[0].infoHash ? 'verified' : 'contradicted' } })
  })
  assert.equal(fallback.ok, true)
  assert.equal(fallback.deliverySelection.attempts.length, 2)
  assert.equal(fallback.deliverySelection.finalAttemptIndex, 0)
  assert.equal(fallback.deliverySelection.reason, 'verified_delivery_availability_unknown')
  assert.equal(fallback.deliverySelection.continuationReason, 'candidate_pool_exhausted')
  assert.equal(fallback.selected.infoHash, unknownItems[0].infoHash)
  assert.equal(fallback.selectedFileVerification.manifest.infoHash, unknownItems[0].infoHash,
    'An earlier fallback must retain its own file proof, not the final rejected attempt')
  await usenetFallbackHarnessSelftest({ target, items, transport, cascadeOf: async pool => ({ ...(await pickAcceptableRelease(pool,
    target, STRICT_AUTOGRAB_SETTINGS, { isSeenHash: () => false, isClaimed: () => false })), items: pool, debug: {} }) })
  console.log('Verified selection harness self-test passed: original discovery, ordered candidate receipts, source gate and checkpoint isolation')
}

/**
 * v17's NZB fallback in the harness: the app's screen after a walk that delivered nothing, its record on the row, and the row's
 * status. Real cases: a torrent whose metadata never arrives, whose Usenet post Anime Tosho's file list proves; guards: an NZB of
 * a torrent proven wrong never passes, a torrent delivery is never replaced, nyaa's deletion check and the file proof hold.
 */
async function usenetFallbackHarnessSelftest ({ target, items, transport, cascadeOf }) {
  const { default: assert } = await import('node:assert/strict')
  const torrent = items[0]
  const nzbOf = (torrentRow, extra = {}) => ({ ...torrentRow, kind: 'nzb', host: 'animetosho', guid: `nzb:${torrentRow.guid}`,
    link: `https://feed.animetosho.net/nzb/${torrentRow.guid.split('/').pop()}`, seeders: null, trusted: false,
    sourceNyaaUrl: torrentRow.guid, ...extra })
  const nzb = nzbOf(torrent)
  const atRecord = (row, files) => JSON.stringify({ id: 9001, title: row.title, torrent_name: row.title, info_hash: row.infoHash,
    total_size: 524288000, files: files.map(([filename, size]) => ({ filename, size })) })
  // Anime Tosho's exact-hash answers, by hash; anything else is a 404 (no record).
  const listedFilesFetchOf = records => async url => {
    const hash = /hash=([a-f\d]{40})$/.exec(url)?.[1]
    const body = records[hash]
    const bytes = new TextEncoder().encode(body || '{}')
    return { status: body ? 200 : 404, url, body: null, arrayBuffer: async () => bytes.buffer }
  }
  const episodeFile = [['[ASW] Pipeline Show - 01 [1080p].mkv', 524288000]]
  const proven = listedFilesFetchOf({ [torrent.infoHash]: atRecord(torrent, episodeFile) })
  const metadataNeverArrives = async () => ({ verification: { verdict: 'unavailable' }, fetchReason: 'magnet_metadata_timeout' })
  const statusOf = prepared => strictProbeOutcomeStatus(true, prepared)
  const existence = statuses => async url => ({ status: statuses[url.split('/').pop()] ?? 200 })

  // Real case: the torrent's metadata never arrives; its Usenet post, proven by Anime Tosho's file list, is the row's pass.
  const cascade = await cascadeOf([torrent, nzb])
  const usenet = await prepareStrictDeliverySelection(cascade, transport, target, { verifyFiles: metadataNeverArrives,
    existenceRequest: existence({}), listedFilesFetch: proven })
  assert.equal(usenet.ok, false, 'the torrent walk itself delivered nothing')
  assert.equal(usenet.deliverySelection.attempts[0].reason, 'delivery_unavailable')
  const record = usenet.usenetFallback
  assert.equal(record.version, 'strict-usenet-fallback-v2')
  assert.deepEqual(record.addedNzbRows, [], 'no dead torrent, so nothing was asked about and nothing added')
  assert.deepEqual(record.walk, { reason: usenet.deliverySelection.reason, sizeBandHold: null })
  assert.deepEqual(record.screen.attempts.map(attempt => [attempt.index, attempt.decision, attempt.reason]), [[1, 'accepted', 'nzb_delivery']])
  assert.equal(record.screen.attempts[0].nyaaExistence.verdict, 'exists')
  assert.deepEqual(record.screen.attempts[0].nyaaExistence, usenet.deliverySelection.attempts[0].nyaaExistence,
    'one checker: the listing the walk confirmed is not asked again')
  assert.equal(record.screen.listedFilesFetches.length, 1)
  assert.equal(record.screen.listedFilesFetches[0].url, `https://feed.animetosho.net/json?show=torrent&hash=${torrent.infoHash}`)
  assert.deepEqual(record.nzbRows, [{ index: 1, sourceNyaaUrl: torrent.guid, listedFiles: null }])
  assert.deepEqual(record.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.equal(statusOf({ ...usenet, usenetFallback: record }), 'ok')

  // Guard: a torrent delivery is never replaced by an NZB: no fallback runs, and the row records none.
  const delivered = await prepareStrictDeliverySelection(cascade, transport, target, { existenceRequest: existence({}), listedFilesFetch: proven,
    verifyFiles: async candidate => ({ manifest: { infoHash: candidate.infoHash, files: [{ path: 'Pipeline Show - 01.mkv', length: 1000 }] },
      deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict: 'verified' } }) })
  assert.equal(delivered.ok, true)
  assert.equal(Object.hasOwn(delivered, 'usenetFallback'), false)
  assert.equal(delivered.deliverySelection.attempts[0].selected.kind, 'torrent')

  // Guard: an NZB of a torrent whose files the walk proved wrong never reaches the screen, whatever Anime Tosho lists.
  const wrong = await prepareStrictDeliverySelection(cascade, transport, target, { existenceRequest: existence({}), listedFilesFetch: proven,
    verifyFiles: async candidate => ({ manifest: { infoHash: candidate.infoHash, files: [{ path: 'Pipeline Show - 02.mkv', length: 1000 }] },
      deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict: 'contradicted' } }) })
  assert.equal(wrong.deliverySelection.attempts[0].reason, 'contradicted_delivery')
  assert.equal(wrong.usenetFallback.screen, null)
  assert.deepEqual(wrong.usenetFallback.certification, { verdict: 'not_applicable', reason: null })
  assert.equal(statusOf({ ...wrong, usenetFallback: wrong.usenetFallback }), 'miss')

  // Guard: the screen delivers on a verified listing alone when Anime Tosho has no file list; that is no delivery proof.
  const listingOnly = await prepareStrictDeliverySelection(cascade, transport, target, { verifyFiles: metadataNeverArrives,
    existenceRequest: existence({}), listedFilesFetch: listedFilesFetchOf({}) })
  assert.equal(listingOnly.usenetFallback.screen.ok, true, 'the app delivers it')
  assert.equal(listingOnly.usenetFallback.screen.listedFilesFetches[0].reason, 'http_404')
  assert.deepEqual(listingOnly.usenetFallback.certification, { verdict: 'refused', reason: 'usenet_files_unproven' })
  assert.equal(statusOf(listingOnly), 'miss')
  // ...and so is a file list of other files: the screen refuses it.
  const otherFiles = await prepareStrictDeliverySelection(cascade, transport, target, { verifyFiles: metadataNeverArrives,
    existenceRequest: existence({}), listedFilesFetch: listedFilesFetchOf({ [torrent.infoHash]: atRecord(torrent, [['[ASW] Pipeline Show - 02 [1080p].mkv', 524288000]]) }) })
  assert.equal(otherFiles.usenetFallback.screen.ok, false)
  assert.equal(otherFiles.usenetFallback.certification.verdict, 'not_delivered')

  // Deletion safety: an NZB whose listing the walk never asked about is checked itself; deleted, it is refused; unconfirmed, the
  // row waits like a torrent nyaa could not vouch for.
  const other = { ...torrent, title: '[ASW] Pipeline Show - 01 [1080p] (v2)', infoHash: 'c'.repeat(40), guid: 'https://nyaa.si/view/3',
    link: 'https://nyaa.si/download/3.torrent' }
  const otherNzb = nzbOf(other)
  const unseen = await cascadeOf([torrent, otherNzb])
  const otherProven = listedFilesFetchOf({ [other.infoHash]: atRecord(other, [['[ASW] Pipeline Show - 01 [1080p] (v2).mkv', 524288000]]) })
  const deleted = await prepareStrictDeliverySelection(unseen, transport, target, { verifyFiles: metadataNeverArrives,
    existenceRequest: existence({ 3: 404 }), listedFilesFetch: otherProven })
  assert.deepEqual(deleted.usenetFallback.screen.attempts.map(attempt => [attempt.reason, attempt.nyaaExistence?.verdict]), [['deleted_on_nyaa', 'deleted']])
  assert.equal(deleted.usenetFallback.certification.verdict, 'not_delivered')
  assert.equal(statusOf(deleted), 'miss')
  const unconfirmed = await prepareStrictDeliverySelection(unseen, transport, target, { verifyFiles: metadataNeverArrives,
    existenceRequest: async url => url.endsWith('/3') ? { status: null, error: 'fetch failed' } : { status: 200 }, listedFilesFetch: otherProven })
  assert.equal(unconfirmed.usenetFallback.screen.reason, 'existence_unconfirmed')
  assert.equal(statusOf(unconfirmed), RETRYABLE_SOURCE_FAILURE_STATUS)
  // A walk that refused a torrent as deleted keeps its Usenet post out too.
  const refusedWithIt = await prepareStrictDeliverySelection(await cascadeOf([torrent, other, otherNzb]), transport, target, {
    verifyFiles: metadataNeverArrives, existenceRequest: existence({ 3: 410 }), listedFilesFetch: otherProven })
  assert.equal(refusedWithIt.deliverySelection.attempts.some(attempt => attempt.reason === 'deleted_on_nyaa'), true, 'the walk refused that torrent')
  assert.equal(refusedWithIt.usenetFallback.screen, null, 'and its Usenet post with it')
  // An NZB naming no listing of its own is checked against its torrent's (verifiedSelection.js nzbSourceListed), here a dead
  // torrent no walk ever tried: the cascade picked nothing.
  const bare = { ...otherNzb }
  delete bare.sourceNyaaUrl
  const borrowed = await prepareStrictDeliverySelection(await cascadeOf([{ ...other, seeders: 0 }, bare]), transport, target, {
    verifyFiles: () => { throw new Error('no walk runs') }, existenceRequest: existence({ 3: 410 }), listedFilesFetch: otherProven })
  assert.equal(borrowed.deliverySelection, null)
  assert.deepEqual(borrowed.usenetFallback.nzbRows, [])
  assert.deepEqual(borrowed.usenetFallback.screen.attempts.map(attempt => [attempt.reason, attempt.nyaaExistence?.url]),
    [['deleted_on_nyaa', 'https://nyaa.si/view/3']])
  assert.equal(statusOf(borrowed), 'miss')

  // A cascade that picked no torrent at all (every one dead) hands its own ending to the fallback.
  const dead = { ...torrent, seeders: 0 }
  const deadCascade = await cascadeOf([dead, nzbOf(dead)])
  assert.equal(deadCascade.ok, false)
  assert.equal(deadCascade.reason, 'no_seeders')
  const noWalk = await prepareStrictDeliverySelection(deadCascade, transport, target, { verifyFiles: () => { throw new Error('no walk runs') },
    existenceRequest: existence({}), listedFilesFetch: proven })
  assert.equal(noWalk.deliverySelection, null)
  assert.deepEqual(noWalk.usenetFallback.walk, { reason: 'no_seeders', sizeBandHold: null })
  assert.deepEqual(noWalk.usenetFallback.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.equal(statusOf(noWalk), 'ok')
  // Profiles before v17 run no fallback.
  const v16 = await prepareStrictDeliverySelection(cascade, transport, target, { verifyFiles: metadataNeverArrives,
    existenceRequest: existence({}), listedFilesFetch: proven, usenetFallback: false })
  assert.equal(Object.hasOwn(v16, 'usenetFallback'), false)
  console.log('Usenet fallback harness self-test passed: certified Anime Tosho file proof, no torrent replaced, wrong/deleted/listing-only refused')
}

/** Replay the production AutoGrab path for one certified target. */
/**
 * One row's strict probe, as its own show (C1): a fresh context with its own transport, module
 * state, storage and settings value, unless the caller already runs this row's show.
 * @param {any} entry @param {Parameters<typeof probeEntryStrictAutograbInShow>[1]} [options]
 */
function probeEntryStrictAutograb (entry, options = {}) {
  return withStrictProbeShow(entry?.id, () => probeEntryStrictAutograbInShow(entry, options))
}

async function probeEntryStrictAutograbInShow (entry, {
  dry = false,
  resolveMedia = null,
  aliasOwnership = null,
  progressDir = null,
  runManifestFingerprint = null,
  // The end-of-run transient retry of this row (scripts/strict-transient-retry.mjs): a magnet
  // swarm's silence stored before it is asked again; every other stored answer is served as recorded.
  transientRetry = false
} = {}) {
  // MUSIC is excluded by production before it needs a complete target snapshot. In
  // particular, do not turn an omitted mediaStatus into a reason to contact AniList.
  const exclusion = strictProbeExclusion(entry)
  if (exclusion?.status === 'unsupported_format_music') {
    console.log(`CHECK ${entry.id} ${entry.title?.romaji || entry.id} SKIP ${exclusion.status}`)
    return strictExcludedProbeResult(entry, exclusion)
  }

  // Certified target facts are frozen in library-all.json. A live status lookup here used
  // to make the same corpus choose a different airing/skip path without a recorded input.
  // Reject incomplete source data instead of silently hydrating it mid-benchmark.
  const mediaStatus = String(entry.mediaStatus || '').toUpperCase()
  if (!mediaStatus) {
    throw new Error(`strict_media_status_missing:${entry?.id ?? 'unknown'}:re-export_before_certification`)
  }

  const episode = probeEpisode(entry)
  if (exclusion) return strictExcludedProbeResult(entry, exclusion)

  // Transport v11: start this row's out-of-run log clean. It records the ani.zip lookups below
  // and every verification request after the cascade, and is saved with the row's trace. Answers
  // about the present (existence, scrapes) are stored for this row (`rowId`) and served to it only.
  strictAutoGrabTransport.takeOutOfRunTrace({ rowStart: true, rowId: entry.id, retryUnanswered: !!transientRetry })
  const mappingFetch = dry
    ? { mappings: null, evidence: null }
    : await fetchAniMappings(entry.id)
  const mappings = mappingFetch.mappings
  const extrasParent = !dry && !resolveSeasonHint(entry, EPISODE_MAPPING.aniListKeyedMappings(entry, mappings), episode)
    ? extrasParentMedia(entry)
    : null
  const parentMappingFetch = extrasParent?.id
    ? await fetchAniMappings(extrasParent.id)
    : { mappings: null, evidence: null }
  const parentMappings = parentMappingFetch.mappings
  const target = buildTarget(entry, mappings, episode, {
    resolveMedia,
    parentMappings,
    aliasOwnership
  })
  // Snapshot before the production cascade gets a chance to enrich an ID lookup. The
  // immutable oracle must describe what we actually invoked, not a target rewritten by an
  // index response halfway through the search.
  const targetSnapshot = benchmarkTargetSnapshot(target, mappings, parentMappings, {
    entry,
    resolveMedia,
    mappingFetchEvidence: mappingFetch.evidence,
    parentMappingFetchEvidence: parentMappingFetch.evidence
  })
  const initialCascadeTarget = frozenJson(target)

  console.log(`CHECK ${entry.id} ${target.displayTitle} ep ${episode} · strict AutoGrab replay`)
  const { cascade, transport, error, runtimeCache, preparedDelivery } = await strictAutograbCascade(target, {
    dry,
    progressDir,
    prepareDelivery: (cascade, transport) => prepareStrictDeliverySelection(cascade, transport, target, { dry, progressDir }),
    runtimeContext: {
      entryId: entry.id,
      runManifestFingerprint,
      policySha256: strictAutograbPolicy().policySha256
    }
  })
  const sourceHealth = strictSearchSourceHealth(transport)
  const sourceHealthy = JSON.stringify(transport?.sourceHealth) === JSON.stringify(sourceHealth) &&
    sourceHealth.verdict === 'healthy'
  const targetMutations = strictTargetMutations(initialCascadeTarget, target, transport)
  const { candidatePool, initialCascade, selected, selectedFileVerification, deliverySelection } = preparedDelivery
  const selectedIndex = strictSelectionIndex(selected, candidatePool)
  const finalResult = preparedDelivery.result
  const operationalFinality = await strictOperationalFinality(selected, selectedFileVerification, progressDir)
  const productionSelection = {
    picker: 'cascadeSearch+pickAcceptableRelease',
    policy: STRICT_AUTOGRAB_PROFILE_VERSION,
    ok: preparedDelivery.ok && !!selected,
    reason: preparedDelivery.ok ? null : (deliverySelection?.reason || cascade.reason || 'no_result'),
    selected,
    selectedCandidateIndex: selectedIndex,
    pick: frozenJson(finalResult.pick || null),
    skips: frozenJson(finalResult.skips || []),
    operationalFinality,
    selectedFileManifestAvailable: !!selectedFileVerification?.manifest,
    verification: selected ? verifyBenchmarkCandidate(selected, target) : null,
    selectedFileVerification,
    ...(deliverySelection ? { deliverySelection } : {}),
    // v17: the NZB fallback after a torrent walk (or a cascade) that delivered nothing. The torrent fields above stay the walk's:
    // a certified Usenet delivery is the row's PASS beside them, never in their place.
    ...(Object.hasOwn(preparedDelivery, 'usenetFallback') ? { usenetFallback: preparedDelivery.usenetFallback } : {})
  }
  const discoveryPayload = torrentBoundReceipt(selectedFileVerification?.seederScrape) &&
    progressDir && selectedFileVerification.torrentEvidencePath
    ? fs.readFileSync(path.join(progressDir, selectedFileVerification.torrentEvidencePath)) : null
  const discovery = await sourceDeliveryHealth(sourceHealth, productionSelection, { torrentPayload: discoveryPayload })
  productionSelection.sourceDeliveryHealth = discovery
  // v11: the requests made outside the cascade run belong to this row's evidence. A request in
  // either log that ran out of patience leaves the row undecided: it is deferred (retryable),
  // never given a verdict from the answer it is missing.
  const outOfRun = strictAutoGrabTransport.takeOutOfRunTrace()
  if (outOfRun && transport && typeof transport === 'object') transport.outOfRun = outOfRun
  const requestDeferred = answerDrivenRowDeferred(transport)
  // A cascade recorded before 2026-11-01 that ended `nyaa_unavailable` (a nyaa search failed, so it picked nothing) is, here, a
  // request the transport could not get served: the row is retried and then deferred like any unserved request. Since then no
  // source outage holds the app's pick ("dont wait on any source"), so a failed source counts as no rows here too and the pick is
  // judged as the app makes it.
  const nyaaUnavailable = cascadeNyaaUnavailable(cascade)
  const verifiedDegradedDelivery = !requestDeferred && !nyaaUnavailable && JSON.stringify(transport?.sourceHealth) === JSON.stringify(sourceHealth) &&
    discovery.verdict === 'optional_source_degraded'
  const status = requestDeferred || nyaaUnavailable
    ? RETRYABLE_SOURCE_FAILURE_STATUS
    : strictProbeOutcomeStatus(sourceHealthy, productionSelection, verifiedDegradedDelivery)
  const missClass = status === 'ok'
    ? null
    : status === RETRYABLE_SOURCE_FAILURE_STATUS
      ? 'source_failure_retryable'
      : status === RETRYABLE_METADATA_FAILURE_STATUS
        ? 'metadata_failure_retryable'
        : (deliverySelection?.reason || cascade.reason || (error ? 'cascade_error' : 'no_result'))
  const result = {
    id: entry.id,
    benchmarkScope: STRICT_AUTOGRAB_SCOPE,
    benchmarkPolicy: strictAutograbPolicy(),
    targetSnapshot,
    title: target.displayTitle,
    english: entry.title?.english || null,
    native: entry.title?.native || null,
    format: entry.format || null,
    mediaStatus: entry.mediaStatus || entry.status || null,
    seasonYear: entry.seasonYear ?? entry.startDate?.year ?? null,
    episodes: entry.episodes ?? null,
    duration: entry.duration ?? null,
    listStatus: entry.listStatus || null,
    progress: entry.progress || 0,
    episode,
    seasonHint: target.seasonHint ?? null,
    absoluteEpisode: target.absoluteEpisode ?? null,
    mappingTitles: target.mappingTitles || [],
    productionSelection,
    strictReplay: {
      version: STRICT_AUTOGRAB_REPLAY_VERSION,
      runtimeClock: strictRuntimeClockSnapshot(),
      targetMutations,
      runtimeCache,
      cascade: {
        modal: false,
        serial: true,
        itemCount: candidatePool.count,
        candidatePoolVersion: candidatePool.version,
        candidatePoolCount: candidatePool.count,
        candidatePoolSha256: candidatePool.sha256,
        candidatePool: candidatePool.rows,
        ...initialCascade,
        ...(error ? { error } : {})
      },
      transport
    },
    missClass,
    status,
    probedAt: new Date().toISOString()
  }

  console.log(
    `  strict cascade items=${candidatePool.count} pick=${productionSelection.ok ? 'yes' : usenetFallbackCertified(productionSelection.usenetFallback) ? 'usenet' : 'no'}` +
    `${selected ? ` host=${selected.host || 'unknown'} title=${String(selected.title).slice(0, 100)}` : ''}`
  )
  return result
}

/**
 * Resume only the missing immutable-metadata proof for an already frozen picker outcome.
 * Mutable search/index results are deliberately not contacted: a retry may improve proof
 * availability, but it may never replace or erase the release whose first pick is measured.
 */
/**
 * `retrySelectedMetadataCheckpointInShow` as its row's own show (C1), like `probeEntryStrictAutograb`.
 * @param {any} checkpoint @param {any} entry @param {Parameters<typeof retrySelectedMetadataCheckpointInShow>[2]} [options]
 */
function retrySelectedMetadataCheckpoint (checkpoint, entry, options = {}) {
  return withStrictProbeShow(entry?.id, () => retrySelectedMetadataCheckpointInShow(checkpoint, entry, options))
}

async function retrySelectedMetadataCheckpointInShow (checkpoint, entry, {
  dry = false,
  progressDir = null,
  runManifestFingerprint = null,
  verifyFiles = verifySelectedTorrentFiles
} = {}) {
  const id = Number(entry?.id)
  const fingerprint = checkpoint?.runManifestFingerprint ?? null
  if (
    checkpoint?.status !== RETRYABLE_METADATA_FAILURE_STATUS ||
    Number(checkpoint?.id) !== id ||
    checkpoint?.benchmarkScope !== STRICT_AUTOGRAB_SCOPE ||
    fingerprint !== (runManifestFingerprint ?? null) ||
    JSON.stringify(checkpoint?.benchmarkPolicy) !== JSON.stringify(strictAutograbPolicy())
  ) throw new Error(`metadata_retry_checkpoint_header_invalid:${id}`)

  const target = checkpoint?.targetSnapshot
  const selection = checkpoint?.productionSelection
  if (selection?.deliverySelection) throw new Error(`metadata_retry_delivery_pipeline_unsupported:${id}`)
  const selected = selection?.selected
  const replay = checkpoint?.strictReplay
  const pool = replay?.cascade?.candidatePool
  const selectedIndex = selection?.selectedCandidateIndex
  const poolRow = Array.isArray(pool) && Number.isInteger(selectedIndex) ? pool[selectedIndex] : null
  const transport = replay?.transport
  const sourceHealth = strictSearchSourceHealth(transport)
  const selectedHash = normalizeV1InfoHash(selected?.infoHash)
  const poolHash = normalizeV1InfoHash(poolRow?.infoHash)
  if (
    !target || Number(target.anilistId) !== id ||
    !selection?.ok || selection.picker !== 'cascadeSearch+pickAcceptableRelease' ||
    selection.policy !== STRICT_AUTOGRAB_PROFILE_VERSION ||
    !selected || !poolRow || selectedIndex < 0 ||
    replay?.version !== STRICT_AUTOGRAB_REPLAY_VERSION ||
    replay?.cascade?.candidatePoolVersion !== STRICT_CANDIDATE_POOL_VERSION ||
    replay?.cascade?.candidatePoolCount !== pool.length ||
    replay?.cascade?.itemCount !== pool.length ||
    replay?.cascade?.candidatePoolSha256 !== sha256(JSON.stringify(pool)) ||
    JSON.stringify(selected.strictCandidateInput) !== JSON.stringify(poolRow) ||
    !selectedHash || selectedHash !== poolHash ||
    String(selected.title || '') !== String(poolRow.title || '') ||
    String(selected.guid || '') !== String(poolRow.guid || '') ||
    String(selected.link || '') !== String(poolRow.link || '') ||
    !transport?.runId || Number(transport?.meta?.targetId) !== id ||
    sourceHealth.verdict !== 'healthy' ||
    JSON.stringify(transport?.sourceHealth) !== JSON.stringify(sourceHealth)
  ) throw new Error(`metadata_retry_checkpoint_picker_binding_invalid:${id}`)

  // RETRYING, not CHECK: this entry is a pending metadata retry, and the NOW pane keys on it.
  console.log(`RETRYING ${id} ${checkpoint.title || target.displayTitle || id} · resume exact selected metadata only`)
  const next = frozenJson(checkpoint)
  const fileVerification = await verifyFiles(
    selectedMetadataResolverCandidate(selected, pool),
    target,
    {
      dry,
      progressDir,
      fetchImpl: strictAutoGrabTransport.fetchPostCascadeVerification,
      postCascadeTransport: {
        cascadeRunId: transport.runId,
        cascadeTargetId: target.anilistId
      }
    }
  )
  next.productionSelection.selectedFileVerification = fileVerification
  next.productionSelection.selectedFileManifestAvailable = !!fileVerification?.manifest
  next.status = strictProbeOutcomeStatus(true, next.productionSelection)
  next.missClass = next.status === RETRYABLE_METADATA_FAILURE_STATUS
    ? 'metadata_failure_retryable'
    : null
  next.probedAt = new Date().toISOString()
  return next
}

const probeEntry = probeEntryStrictAutograb

/**
 * Parse only filenames which purport to identify one numeric probe.  Number coercion is
 * intentional here: spellings such as `01`, `1e0`, and `1.0` all alias probe 1 and must
 * never coexist with (or stand in for) the one canonical `probe-1.json` artifact.
 */
function numericProbeFilename (filename) {
  const match = String(filename || '').match(/^probe-(.+)\.json$/)
  if (!match) return null
  const id = Number(match[1])
  if (!Number.isFinite(id)) return null
  if (!Number.isSafeInteger(id) || id <= 0) return { id: null, canonical: null }
  return { id, canonical: `probe-${id}.json` }
}

function probeFilenameIssues (progressDir) {
  if (!fs.existsSync(progressDir)) return []
  const issues = []
  const seen = new Map()
  for (const filename of fs.readdirSync(progressDir)) {
    const parsed = numericProbeFilename(filename)
    if (!parsed) continue
    if (parsed.id == null) {
      issues.push(`invalid_probe_filename:${filename}`)
      continue
    }
    if (filename !== parsed.canonical) issues.push(`noncanonical_probe_filename:${filename}`)
    const prior = seen.get(parsed.id)
    if (prior) issues.push(`duplicate_probe_identity:${parsed.id}:${prior}:${filename}`)
    else seen.set(parsed.id, filename)
  }
  return issues
}

function loadCatalog (progressDir) {
  const p = path.join(progressDir, 'catalog.json')
  if (!fs.existsSync(p)) return { entries: {}, updatedAt: null }
  try {
    const catalog = JSON.parse(fs.readFileSync(p, 'utf8'))
    if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog) ||
        !catalog.entries || typeof catalog.entries !== 'object' || Array.isArray(catalog.entries)) {
      throw new Error('invalid catalog shape')
    }
    catalog.entries = Object.fromEntries(Object.entries(catalog.entries).map(([id, record]) => [id, compactCatalogRecord(record)]))
    return catalog
  } catch (error) {
    // `catalog.json` is only a derived convenience view. The atomically published probe
    // records below are the durable resume ledger, so a broken catalog must be rebuildable
    // rather than strand an otherwise complete overnight run.
    console.warn(`Ignoring unreadable derived catalog; rebuilding from probe files: ${String(error?.message || error)}`)
    return { entries: {}, updatedAt: null }
  }
}

function writeJsonAtomically (file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const staged = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.partial`
  let descriptor = null
  try {
    descriptor = fs.openSync(staged, 'wx')
    fs.writeFileSync(descriptor, JSON.stringify(value, null, 2))
    fs.fsyncSync(descriptor)
    fs.closeSync(descriptor)
    descriptor = null
    fs.renameSync(staged, file)
  } finally {
    if (descriptor != null) {
      try { fs.closeSync(descriptor) } catch {}
    }
    try { fs.unlinkSync(staged) } catch {}
  }
}

function saveCatalog (progressDir, catalog) {
  catalog.updatedAt = new Date().toISOString()
  writeJsonAtomically(path.join(progressDir, 'catalog.json'), catalog)
}

function appendJsonl (progressDir, row) {
  fs.mkdirSync(progressDir, { recursive: true })
  fs.appendFileSync(path.join(progressDir, 'entries.jsonl'), JSON.stringify(row) + '\n')
}

function entryTerminal (rec) {
  if (!rec) return false
  // Retryable source/metadata proof holes deliberately stay outside this terminal set.
  return ['ok', 'miss', 'not_yet_released', 'cancelled', 'unsupported_format_music'].includes(rec.status)
}

function writeProbeCheckpoint (progressDir, entryId, result) {
  const id = Number(entryId)
  if (!Number.isSafeInteger(id) || id <= 0 || Number(result?.id) !== id) {
    throw new Error(`probe_checkpoint_identity_invalid:${String(entryId)}`)
  }
  writeJsonAtomically(path.join(progressDir, `probe-${id}.json`), result)
}

function readProbeCheckpoint (progressDir, entryId) {
  const id = Number(entryId)
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`probe_checkpoint_identity_invalid:${String(entryId)}`)
  const file = path.join(progressDir, `probe-${id}.json`)
  if (!fs.existsSync(file)) return null
  let record
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`probe_checkpoint_unreadable:${id}:${String(error?.message || error)}`)
  }
  if (Number(record?.id) !== id) throw new Error(`probe_checkpoint_identity_mismatch:${id}`)
  return record
}

/**
 * Rebuild the disposable catalog from the one-file-per-entry durable ledger. Publishing a
 * probe first means a crash before the catalog update loses only a derived view; publishing
 * the catalog first used to make the entry look terminal while its report evidence was absent.
 */
function reconcileProbeCheckpoints (progressDir, library, catalog, runManifest = null, { save = true } = {}) {
  const entries = {}
  for (const entry of library?.entries || []) {
    const id = Number(entry?.id)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    const record = readProbeCheckpoint(progressDir, id)
    if (!record) continue
    if (runManifest?.fingerprint && record?.runManifestFingerprint !== runManifest.fingerprint) {
      throw new Error(`probe_checkpoint_manifest_mismatch:${id}`)
    }
    // A recorded source outage is useful diagnostic evidence but is deliberately retryable.
    // Only final picker outcomes and explicit source exclusions advance the resume cursor.
    if (entryTerminal(record)) entries[String(id)] = compactCatalogRecord(record)
  }
  const priorEntries = catalog?.entries && typeof catalog.entries === 'object' && !Array.isArray(catalog.entries)
    ? catalog.entries
    : {}
  const changed = JSON.stringify(priorEntries) !== JSON.stringify(entries)
  catalog.entries = entries
  if (changed && save) saveCatalog(progressDir, catalog)
  return changed
}

async function probeCheckpointSelftest () {
  const progressDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-probe-checkpoint-'))
  const library = { entries: [{ id: 1 }, { id: 2 }, { id: 3 }] }
  const staleCatalogRow = { id: 2, status: 'miss' }
  const catalog = { entries: { 2: staleCatalogRow }, updatedAt: null }
  try {
    // Simulate the safe side of an interrupted commit: the durable probe exists but its
    // catalog update did not happen. Neither retryable proof failure may advance the cursor.
    writeProbeCheckpoint(progressDir, 1, { id: 1, status: 'ok' })
    writeProbeCheckpoint(progressDir, 2, { id: 2, status: RETRYABLE_SOURCE_FAILURE_STATUS })
    writeProbeCheckpoint(progressDir, 3, { id: 3, status: RETRYABLE_METADATA_FAILURE_STATUS })
    assert.equal(reconcileProbeCheckpoints(progressDir, library, catalog), true)
    assert.deepEqual(Object.keys(catalog.entries), ['1'])
    assert.equal(nextPending(library, catalog)?.id, 2)

    // Replacing the retryable row with a terminal row is one atomic file replacement. A
    // reconstructed catalog must then see the complete ledger and no stale partial files.
    writeProbeCheckpoint(progressDir, 2, { id: 2, status: 'miss' })
    assert.equal(reconcileProbeCheckpoints(progressDir, library, catalog), true)
    assert.deepEqual(Object.keys(catalog.entries), ['1', '2'])
    assert.equal(nextPending(library, catalog)?.id, 3)
    writeProbeCheckpoint(progressDir, 3, { id: 3, status: 'miss' })
    assert.equal(reconcileProbeCheckpoints(progressDir, library, catalog), true)
    assert.deepEqual(Object.keys(catalog.entries), ['1', '2', '3'])
    assert.equal(nextPending(library, catalog), null)
    assert.deepEqual(
      fs.readdirSync(progressDir).filter((name) => name.endsWith('.partial')),
      []
    )

    fs.writeFileSync(path.join(progressDir, 'probe-1.json'), '{broken')
    assert.throws(
      () => reconcileProbeCheckpoints(progressDir, library, catalog),
      /probe_checkpoint_unreadable:1/
    )

    const unavailableSelection = {
      ok: true,
      selected: { kind: 'torrent' },
      selectedFileVerification: {
        source: 'metadata_resolver',
        fetchStatus: 'unavailable',
        fetchReason: METADATA_RESOLVER_DEADLINE_REASON,
        manifest: null,
        verification: { verdict: 'unavailable' }
      }
    }
    assert.equal(strictProbeOutcomeStatus(true, unavailableSelection), RETRYABLE_METADATA_FAILURE_STATUS)
    const contradictedSelection = {
      ...unavailableSelection,
      selectedFileVerification: {
        fetchStatus: 'fetched',
        manifest: { infoHash: 'a'.repeat(40), files: [] },
        verification: { verdict: 'contradicted' }
      }
    }
    assert.equal(strictProbeOutcomeStatus(true, contradictedSelection), 'ok')
    assert.equal(strictProbeOutcomeStatus(false, unavailableSelection), RETRYABLE_SOURCE_FAILURE_STATUS)
    const deterministicMetadataFailure = frozenJson(unavailableSelection)
    deterministicMetadataFailure.selectedFileVerification.fetchReason = 'candidate_infohash_unavailable'
    assert.equal(strictProbeOutcomeStatus(true, deterministicMetadataFailure), 'ok')
    assert.equal((await strictOperationalFinality({ kind: 'torrent', seeders: null })).verdict, 'unproven')
    assert.equal((await strictOperationalFinality({ kind: 'torrent', seeders: 0 })).verdict, 'contradicted')
    assert.equal((await strictOperationalFinality({ kind: 'torrent', seeders: 4 })).verdict, 'verified_measured_seeders')
  } finally {
    fs.rmSync(progressDir, { recursive: true, force: true })
  }
}

function writeProgressMd (progressDir, library, catalog) {
  const entries = library.entries || []
  const rows = entries.map((e) => catalog.entries[String(e.id)] || null)
  const counts = {
    total: entries.length,
    ok: 0,
    miss: 0,
    pending: 0,
    not_yet_released: 0,
    cancelled: 0,
    unsupported_format_music: 0
  }
  /** @type {Record<string, number>} */
  const missTaxonomy = {}

  for (const r of rows) {
    if (!r) { counts.pending++; continue }
    if (counts[r.status] != null) counts[r.status]++
    else if (r.status === 'ok') counts.ok++
    else if (r.status === 'miss') counts.miss++
    else counts.pending++
    if (r.missClass) missTaxonomy[r.missClass] = (missTaxonomy[r.missClass] || 0) + 1
  }

  const terminal = entries.filter((e) => entryTerminal(catalog.entries[String(e.id)])).length
  const lines = []
  lines.push('# Library search audit — PROGRESS')
  lines.push('')
  lines.push(`Updated: ${new Date().toISOString()}`)
  lines.push(`Library: ${entries.length} TV · terminal ${terminal}/${entries.length}`)
  lines.push(`Seed: ${SEED_ID} (Kanojo Okarishimasu 3rd Season)`)
  lines.push('')
  lines.push('## Counts')
  lines.push('')
  lines.push('| metric | n |')
  lines.push('|---|---|')
  for (const [k, v] of Object.entries(counts)) {
    lines.push(`| ${k} | ${v} |`)
  }
  lines.push('')
  lines.push('## Miss taxonomy')
  lines.push('')
  if (!Object.keys(missTaxonomy).length) lines.push('_none yet_')
  else {
    lines.push('| class | n |')
    lines.push('|---|---|')
    for (const [k, v] of Object.entries(missTaxonomy).sort((a, b) => b[1] - a[1])) {
      lines.push(`| ${k} | ${v} |`)
    }
  }
  lines.push('')
  lines.push('## Entries')
  lines.push('')
  lines.push('| # | id | title | list | status | result | selected release |')
  lines.push('|---|---|---|---|---|---|---|')
  entries.forEach((e, i) => {
    const r = catalog.entries[String(e.id)]
    const title = (r?.title || e.title?.romaji || e.title?.english || '').replace(/\|/g, '/')
    const st = r?.status || 'pending'
    const miss = r?.missClass || ''
    const selected = String(r?.productionSelection?.selected?.title || '').replace(/\|/g, '/')
    lines.push(`| ${i + 1} | ${e.id} | ${title} | ${e.listStatus} | ${st} | ${miss} | ${selected} |`)
  })
  lines.push('')
  fs.writeFileSync(path.join(progressDir, 'PROGRESS.md'), lines.join('\n'))
}

function loadLibrary (libraryPath) {
  if (!fs.existsSync(libraryPath)) {
    throw new Error(`Library missing: ${libraryPath} (run --export first)`)
  }
  return JSON.parse(fs.readFileSync(libraryPath, 'utf8'))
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
    hasExactKeys(value, ['year', 'month']) &&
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

// MAL display buckets are not one-to-one with AniList formats. This table is the same
// conservative producer contract used by export-mal-top.mjs; unknown MAL types cannot be
// certified from date evidence alone.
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
  return hasExactKeys(source, ['title', 'type', 'episodes', 'startDate']) &&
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
  return hasExactKeys(title, ['romaji', 'english', 'native', 'userPreferred']) &&
    Object.values(title).every((value) => value == null || typeof value === 'string') &&
    Object.values(title).some((value) => typeof value === 'string' && value.trim().length > 0)
}

function validAniListCandidateStartDate (startDate) {
  if (!hasExactKeys(startDate, ['year', 'month', 'day'])) return false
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

function malDetailTagAttribute (tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  return match ? decodeMalDetailText(match[1] ?? match[2] ?? '') : null
}

function malDetailAnimeIdFromUrl (value) {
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

/** Derive both MAL identity and Aired facts from the retained response, not its labels. */
function parseMalDetailResponseBody (responseBody) {
  if (typeof responseBody !== 'string' || !responseBody) return null
  const identityIds = []
  for (const match of responseBody.matchAll(/<link\b[^>]*>/gi)) {
    const rel = malDetailTagAttribute(match[0], 'rel')
    if (!String(rel || '').split(/\s+/).some((value) => value.toLowerCase() === 'canonical')) continue
    const id = malDetailAnimeIdFromUrl(malDetailTagAttribute(match[0], 'href'))
    if (id == null) return null
    identityIds.push(id)
  }
  for (const match of responseBody.matchAll(/<meta\b[^>]*>/gi)) {
    const property = malDetailTagAttribute(match[0], 'property') ?? malDetailTagAttribute(match[0], 'name')
    if (String(property || '').toLowerCase() !== 'og:url') continue
    const id = malDetailAnimeIdFromUrl(malDetailTagAttribute(match[0], 'content'))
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
  if (!hasExactKeys(detail, [
    'version', 'endpoint', 'malId', 'fetchedAt', 'responseSha256', 'responseBody', 'airedText', 'startDate'
  ]) ||
      detail?.version !== 'mal-anime-detail-start-v1' ||
      detail?.endpoint !== `https://myanimelist.net/anime/${malId}` ||
      !Number.isSafeInteger(detail?.malId) || detail.malId !== malId ||
      typeof detail?.fetchedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(detail.fetchedAt) ||
      !Number.isFinite(Date.parse(detail.fetchedAt)) || new Date(detail.fetchedAt).toISOString() !== detail.fetchedAt ||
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
    !hasExactKeys(evidence, [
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
      !hasExactKeys(candidate, ['id', 'idMal', 'title', 'format', 'status', 'episodes', 'startDate']) ||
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

/** Every ranked MAL entry must say exactly how its MAL id became this AniList id. */
function validTopMalMapping (mapping, entry) {
  const malId = entry?.idMal
  const anilistId = entry?.id
  if (
    !hasExactKeys(mapping, ['version', 'status', 'route', 'malId', 'anilistId', 'evidence']) ||
    mapping?.version !== 'mal-mapping-v1' || mapping?.status !== 'mapped' ||
    !Number.isSafeInteger(malId) || malId <= 0 ||
    !Number.isSafeInteger(anilistId) || anilistId <= 0 ||
    !Number.isSafeInteger(mapping?.malId) || mapping.malId !== malId ||
    !Number.isSafeInteger(mapping?.anilistId) || mapping.anilistId !== anilistId
  ) return false

  const evidence = mapping.evidence
  if (mapping.route === 'ani_zip_unique') {
    return validAniZipMappedIdentityEvidence(evidence, malId, anilistId)
  }
  if (mapping.route === 'anilist_idMal_episode_one_start_date') {
    return validAniListStartDateMappingEvidence(evidence, entry, malId, anilistId)
  }
  if (mapping.route !== 'anilist_idMal_unique') return false
  const candidate = evidence?.candidate
  return hasExactKeys(evidence, ['version', 'source', 'candidate', 'candidateSha256']) &&
    evidence?.version === 'anilist-idmal-unique-v1' &&
    evidence?.source === 'anilist_idMal_in_exhaustive' &&
    hasExactKeys(candidate, ['id', 'idMal']) &&
    candidate?.id === anilistId && candidate?.idMal === malId &&
    evidence?.candidateSha256 === jsonSha256(candidate)
}

function validAniListAmbiguityResolution (resolution, malId) {
  const candidates = resolution?.candidates
  if (
    !hasExactKeys(resolution, [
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
  const seen = new Set()
  let priorId = 0
  for (let index = 0; index < candidates.length; index++) {
    const candidateId = candidates[index]?.id
    if (!Number.isSafeInteger(candidateId) || candidateId <= priorId || seen.has(candidateId) ||
        !Number.isSafeInteger(candidates[index]?.idMal) || candidates[index].idMal !== malId ||
        !Number.isSafeInteger(resolution.candidateIds[index]) || resolution.candidateIds[index] !== candidateId) {
      return false
    }
    seen.add(candidateId)
    priorId = candidateId
  }
  return true
}

/**
 * A strict corpus needs the media type on every relation edge it could use.  Without it,
 * a manga/novel source title can masquerade as a separately catalogued anime and create a
 * false wrong-sibling result.  Refuse to score an old export rather than silently dropping
 * those relations and making the picker look safer than it is.
 */
function assertCertifiedLibrarySchema (library, { requireMalUniverse = false } = {}) {
  const hasMalUniverse = library?.malRanking != null
  const expectedSchema = (hasMalUniverse || requireMalUniverse)
    ? CERTIFIED_TOP_MAL_LIBRARY_SCHEMA_VERSION
    : LIBRARY_SCHEMA_VERSION
  if (library?.schemaVersion !== expectedSchema) {
    throw new Error(
      `Library schema ${String(library?.schemaVersion || 'missing')} is not ${expectedSchema}; ` +
      're-export the corpus with --export before starting a certified benchmark.'
    )
  }
  for (const entry of library?.entries || []) {
    const id = Number(entry?.id)
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error(`Library AniList identity invalid for ${String(entry?.id ?? 'unknown')}; re-export before certification.`)
    }
    if (!CERTIFIED_MEDIA_STATUSES.has(String(entry?.mediaStatus || '').toUpperCase())) {
      throw new Error(`Library media status invalid for AniList ${id}; re-export before certification.`)
    }
    if (!Array.isArray(entry?.relations?.edges)) {
      throw new Error(`Library relations missing for AniList ${id}; re-export before certification.`)
    }
    for (const edge of entry.relations.edges) {
      const node = edge?.node || {}
      if (node?.id != null && !String(node.type || '').trim()) {
        throw new Error(`Library relation type missing for AniList ${id}; re-export before certification.`)
      }
    }
    const identity = entry?.malIdentityEvidence
    if (identity != null && !validAniZipMappedIdentityEvidence(identity, Number(entry?.idMal), id)) {
      throw new Error(`Library fallback MAL identity evidence invalid for AniList ${id}; re-export before certification.`)
    }
  }
  const userListIssues = certifiedMALUserListIssues(library)
  if (userListIssues.length) {
    throw new Error(`Library MAL user-list evidence invalid (${userListIssues.slice(0, 4).join(', ')}); re-export before certification.`)
  }
  const universeIssues = certifiedTopMALUniverseIssues(library)
  if (universeIssues.length) {
    throw new Error(`Library MAL universe evidence invalid (${universeIssues.slice(0, 4).join(', ')}); re-export before certification.`)
  }
  if (requireMalUniverse && library?.malRanking == null) {
    throw new Error('Library lacks the required pinned MAL-top universe evidence; re-export with export-mal-top before certification.')
  }
}

/** Validate before a launcher resets or locks a corpus, then expose only non-secret scope facts. */
function certifiedLibrarySummary (library, { requireMalUniverse = false } = {}) {
  assertCertifiedLibrarySchema(library, { requireMalUniverse })
  const entries = Array.isArray(library?.entries) ? library.entries : []
  if (!entries.length) throw new Error('Certified library has no entries; re-export before certification.')
  if (library?.count != null && Number(library.count) !== entries.length) {
    throw new Error(`Library count ${String(library.count)} does not equal ${entries.length} entries; re-export before certification.`)
  }
  if (library?.malRanking != null) {
    return {
      schemaVersion: library.schemaVersion,
      sourceRows: library.malRanking.sourceRows.length,
      mappedEntries: entries.length,
      unmappedRows: library.unmappedMalRows.length,
      ambiguousRows: library.ambiguousMalRows.length
    }
  }
  const malRows = library?.malRows == null ? null : Number(library.malRows)
  if (malRows != null && (!Number.isSafeInteger(malRows) || malRows < entries.length)) {
    throw new Error(`Library MAL universe ${String(library.malRows)} is invalid for ${entries.length} entries; re-export before certification.`)
  }
  const unmapped = Array.isArray(library?.unmappedMalIds) ? library.unmappedMalIds : []
  const ambiguous = Array.isArray(library?.ambiguousMalIds) ? library.ambiguousMalIds : []
  if (malRows != null && unmapped.some((value) => !Number.isSafeInteger(Number(value)) || Number(value) <= 0)) {
    throw new Error('Library contains invalid unmapped MAL identities; re-export before certification.')
  }
  if (malRows != null && ambiguous.some((value) => !Number.isSafeInteger(Number(value)) || Number(value) <= 0)) {
    throw new Error('Library contains invalid ambiguous MAL identities; re-export before certification.')
  }
  return {
    schemaVersion: library.schemaVersion,
    entries: entries.length,
    malRows,
    unmappedMalIds: unmapped.length,
    ambiguousMalIds: ambiguous.length,
    anilistMapped: Number.isFinite(Number(library?.anilistMapped)) ? Number(library.anilistMapped) : null,
    anizipRecovered: Number.isFinite(Number(library?.anizipRecovered)) ? Number(library.anizipRecovered) : null
  }
}

function sha256 (value) {
  return createHash('sha256').update(value).digest('hex')
}

function jsonSha256 (value) {
  if (value === undefined) return null
  try { return sha256(JSON.stringify(value)) } catch { return null }
}

function hasExactKeys (value, expected) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const actual = Object.keys(value)
  return actual.length === expected.length && actual.every((key) => expected.includes(key))
}

function isAniZipHttpNotFoundReceipt (response) {
  return !!response && typeof response === 'object' && !Array.isArray(response) &&
    hasExactKeys(response, ['httpStatus', 'body']) && response.httpStatus === 404 && typeof response.body === 'string'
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
    hasExactKeys(evidence, [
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
 * A user-list export is not ranked, but it still has a real denominator. Only apply this
 * contract to the dedicated user exporter (or any generic library that declares its MAL
 * list fields); ordinary AniList/year exports and the separate top-MAL contract remain
 * unchanged.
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
      !hasExactKeys(row, ['sourceIndex', 'malId', 'listStatus', 'progress']) ||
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
  for (const entry of library?.entries || []) {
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
      !hasExactKeys(row, ['sourceIndex', 'malId', 'listStatus', 'progress', 'anizipResolution']) ||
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

function aliasCollisionLedgerSelftest () {
  const entry = (id, romaji, synonyms = []) => ({
    id,
    title: { romaji, english: null, native: null, userPreferred: romaji },
    synonyms,
    format: 'TV',
    episodes: 12,
    mediaStatus: 'FINISHED',
    relations: { edges: [] }
  })
  const hunter1999 = entry(1, 'Hunter x Hunter')
  const rows = [
    hunter1999,
    entry(2, 'Hunter × Hunter', ['Hunter x Hunter']),
    entry(3, 'Final Fantasy'),
    entry(4, 'Final Fantasy: Unlimited', ['Final Fantasy']),
    entry(5, 'Kodomo no Jikan'),
    entry(6, 'Kodomo no Jikan: Ni Gakki', ['Kodomo no Jikan']),
    entry(7, 'X'),
    entry(8, 'X'),
    entry(9, 'Example Show Season 2'),
    entry(10, 'Example Show')
  ]
  // The probe, the report replay and the app all build the ledger with listAliasOwnershipIndex.
  assert.equal(TARGET_BUILDER_VERSION, BENCHMARK_TARGET_BUILDER_VERSION, 'builder version in step with the verifier')
  // The fixtures' names are real ones: the shipped catalog shared-name index is left out here.
  const ledger = listAliasOwnershipIndex(rows, { catalog: false })
  assert.deepEqual([...ledger.entries()].map(([key, owners]) => [key, owners.map(owner => owner.id)]),
    [...aliasOwnershipIndex(rows).entries()].map(([key, owners]) => [key, owners.map(owner => owner.id)]),
    'without relation nodes the list ledger is the plain index')
  assert.ok(listAliasOwnershipIndex(rows).get('kodomonojikan|1|1').some(owner => owner.id !== 5 && owner.id !== 6),
    'every builder ledger carries the shipped shared-name index too')
  {
    // A relation node reaches a work the list does not hold; a manga node never owns a name;
    // a homonym known only by ani.zip titles is in no builder's ledger.
    const sequel = { ...entry(20, 'Example Saga 2nd Season', ['Example Saga (2025)']),
      relations: { edges: [
        { relationType: 'PREQUEL', node: { id: 21, type: 'ANIME', format: 'OVA', episodes: 1, title: { romaji: 'Example Saga Bridge' }, synonyms: [] } },
        { relationType: 'OTHER', node: { id: 22, type: 'ANIME', format: 'TV', episodes: 12, title: { romaji: 'Example Saga' }, synonyms: [] } },
        { relationType: 'SOURCE', node: { id: 23, type: 'MANGA', format: 'MANGA', title: { romaji: 'Example Saga' }, synonyms: [] } }
      ] } }
    // Entry 24's ani.zip mapping would call it `Example Saga` too; no builder reads that title.
    const listed = listAliasOwnershipIndex([sequel, entry(24, 'Other Story')], { catalog: false })
    assert.deepEqual(aliasOwnersFor(20, ['Example Saga 2nd Season', 'Example Saga (2025)'], listed).map(owner => `${owner.key}@${owner.id}`),
      ['examplesaga|1|1@22'], 'the relation node owns the bare head; neither the manga nor the ani.zip-only homonym does')
  }
  const owners = (id) => {
    const row = rows.find(value => value.id === id)
    return aliasOwnersFor(id, [row.title.romaji, ...row.synonyms], ledger).map(owner => `${owner.key}@${owner.id}`).sort()
  }
  assert.deepEqual(owners(1), ['hunterxhunter|1|1@2'])
  assert.deepEqual(owners(2), ['hunterxhunter|1|1@1'])
  assert.deepEqual(owners(3), ['finalfantasy|1|1@4'], 'a synonym makes entry 4 an owner of the bare name')
  assert.deepEqual(owners(5), ['kodomonojikan|1|1@6'])
  assert.deepEqual(owners(7), ['x|1|1@8'], 'short names are owned too; the verifier weighs every owner')
  assert.deepEqual(owners(9), ['exampleshow|1|1@10'], 'each season of a base is listed under its own key')
  assert.deepEqual(owners(10), ['exampleshow|2|1@9'])

  const target = buildTarget(hunter1999, null, 1, {
    resolveMedia: () => null,
    aliasOwnership: ledger
  })
  const snapshot = benchmarkTargetSnapshot(target, null, null, {
    entry: hunter1999,
    resolveMedia: () => null
  })
  // A serial owner carries how far its numbering runs (evidence v12): entry 2 is a loaded list
  // entry with no serial sequel, so it ends at its own count.
  const expected = [{ key: 'hunterxhunter|1|1', id: 2, episodes: 12, year: null, format: 'TV', native: null, spellings: ['0'], reach: 12, chain: [] }]
  assert.deepEqual(target.aliasOwners, expected)
  assert.deepEqual(snapshot.aliasOwners, expected)
  assert.deepEqual(snapshot.targetEvidence.aliasOwners, expected)
  assert.notEqual(snapshot.aliasOwners, target.aliasOwners)
  assert.notEqual(snapshot.targetEvidence.aliasOwners, target.aliasOwners)
  const decemberPremiere = { ...hunter1999, seasonYear: 2021, startDate: { year: 2020, month: 12, day: 7 } }
  const premiereTarget = buildTarget(decemberPremiere, null, 1, { resolveMedia: () => null })
  assert.equal(premiereTarget.year, 2020)
  assert.deepEqual(frozenYearEvidence(decemberPremiere, premiereTarget), { source: 'media_start_date_year', value: 2020 })
  const unknownPremiere = { ...decemberPremiere, startDate: { year: null } }
  const fallbackTarget = buildTarget(unknownPremiere, null, 1, { resolveMedia: () => null })
  assert.equal(fallbackTarget.year, 2021)
  assert.deepEqual(frozenYearEvidence(unknownPremiere, fallbackTarget), { source: 'media_season_year', value: 2021 })
}

/** Focused regression coverage for the non-ranked MAL user-list denominator contract. */
async function certifiedLibrarySelftest () {
  cliParserSelftest()
  aliasCollisionLedgerSelftest()
  assert.deepEqual(strictProbeExclusion({ format: 'music' }), {
    status: 'unsupported_format_music',
    mediaStatus: null
  })
  assert.deepEqual(strictProbeExclusion({ format: 'MUSIC', mediaStatus: 'FINISHED' }), {
    status: 'unsupported_format_music',
    mediaStatus: 'FINISHED'
  })
  assert.equal(strictExcludedProbeResult({ id: 1, format: 'MUSIC' }, strictProbeExclusion({ format: 'MUSIC' })).strictReplay.cascade.skipped, 'unsupported_format_music')

  const sourceRows = [
    { sourceIndex: 1, malId: 101, listStatus: 'CURRENT', progress: 3 },
    { sourceIndex: 2, malId: 202, listStatus: 'PLANNING', progress: 0 }
  ]
  const noMapResponse = { mappings: { mal_id: 202 } }
  const noMapEvidence = {
    version: 1,
    endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=202`,
    malId: 202,
    outcome: 'unmapped',
    anilistId: null,
    reason: 'ani_zip_no_valid_anilist_id',
    responseSha256: jsonSha256(noMapResponse),
    response: noMapResponse
  }
  const library = {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    viewer: { source: CERTIFIED_MAL_USER_VIEWER_SOURCE },
    count: 1,
    malRows: 2,
    malUnique: 2,
    anilistMapped: 1,
    malUserList: {
      version: CERTIFIED_MAL_USER_LIST_VERSION,
      source: CERTIFIED_MAL_USER_LIST_SOURCE,
      sourceRowsSha256: jsonSha256(sourceRows),
      sourceRows
    },
    unmappedMalIds: [202],
    unmappedMalRows: [{ ...sourceRows[1], anizipResolution: noMapEvidence }],
    entries: [{
      id: 1001,
      idMal: 101,
      mediaStatus: 'FINISHED',
      listStatus: 'CURRENT',
      progress: 3,
      relations: { edges: [] }
    }]
  }
  assert.deepEqual(certifiedMALUserListIssues(library), [])
  assert.doesNotThrow(() => assertCertifiedLibrarySchema(library))
  assert.deepEqual(certifiedLibrarySummary(library), {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    entries: 1,
    malRows: 2,
    unmappedMalIds: 1,
    ambiguousMalIds: 0,
    anilistMapped: 1,
    anizipRecovered: null
  })

  const missingLedger = JSON.parse(JSON.stringify(library))
  delete missingLedger.malUserList
  assert.ok(certifiedMALUserListIssues(missingLedger).includes('mal_user_list_header_invalid'))

  const missingNoMap = JSON.parse(JSON.stringify(library))
  missingNoMap.unmappedMalRows = []
  missingNoMap.unmappedMalIds = []
  assert.ok(certifiedMALUserListIssues(missingNoMap).includes('mal_user_list_not_exhaustively_partitioned'))

  const forgedNoMap = JSON.parse(JSON.stringify(library))
  forgedNoMap.unmappedMalRows[0].anizipResolution.response.mappings.anilist_id = 303
  forgedNoMap.unmappedMalRows[0].anizipResolution.responseSha256 = jsonSha256(
    forgedNoMap.unmappedMalRows[0].anizipResolution.response
  )
  assert.ok(certifiedMALUserListIssues(forgedNoMap).includes('mal_user_unmapped_partition_invalid:202'))
  assert.throws(() => assertCertifiedLibrarySchema(forgedNoMap), /MAL user-list evidence invalid/)

  const rawTopRows = [
    { malId: 101, rawRank: 1, members: 1_000, title: 'Mapped Example', type: 'TV', episodes: 12, startDate: { year: 2024, month: 1 } },
    { malId: 101, rawRank: 2, members: 1_001, title: 'Mapped Example', type: 'TV', episodes: 12, startDate: { year: 2024, month: 1 } },
    { malId: 202, rawRank: 3, members: 1_200, title: 'Unmapped Example', type: 'MOVIE', episodes: 1, startDate: { year: 2020, month: 2 } },
    { malId: 101, rawRank: 4, members: 1_002, title: 'Mapped Example', type: 'TV', episodes: 12, startDate: { year: 2024, month: 1 } },
    ...Array.from({ length: 46 }, (_, index) => ({
      malId: 1_000 + index,
      rawRank: 5 + index,
      members: 900 - index,
      title: `Trailing raw page row ${index + 5}`,
      type: 'TV',
      episodes: 12,
      startDate: { year: 2000 + (index % 20), month: 1 + (index % 12) }
    }))
  ]
  const selectedTopRows = [
    { malId: 101, rank: 1, rawRank: 1, members: 1_000, title: 'Mapped Example', type: 'TV', episodes: 12, startDate: { year: 2024, month: 1 } },
    { malId: 202, rank: 2, rawRank: 3, members: 1_200, title: 'Unmapped Example', type: 'MOVIE', episodes: 1, startDate: { year: 2020, month: 2 } }
  ]
  const topNoMapResponse = { mappings: { mal_id: 202 } }
  const nativeCandidate = { id: 1001, idMal: 101 }
  const topLibrary = {
    schemaVersion: CERTIFIED_TOP_MAL_LIBRARY_SCHEMA_VERSION,
    exportedAt: '2026-09-04T00:00:00.000Z',
    viewer: { source: 'mal-top-members+anilist+anizip', orderedBy: 'MAL page order; first MAL ID occurrence wins' },
    seedId: null,
    statuses: ['PLANNING'],
    format: 'ALL',
    count: 1,
    malRanking: {
      version: CERTIFIED_MAL_RANKING_VERSION,
      source: 'mal',
      requestedLimit: 2,
      ordering: CERTIFIED_MAL_RANKING_ORDER,
      deduplication: {
        version: CERTIFIED_MAL_DEDUPLICATION_VERSION,
        rawFetchedThrough: rawTopRows.length,
        rawFetchCeiling: 100,
        rawSelectionThrough: 3,
        duplicateRowsSkipped: 1,
        rawRowsSha256: jsonSha256(rawTopRows),
        selectedRowsSha256: jsonSha256(selectedTopRows)
      },
      rawSourceRows: rawTopRows,
      sourceRows: selectedTopRows
    },
    unmappedMalRows: [{
      ...selectedTopRows[1],
      anizipResolution: {
        version: 1,
        endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=202`,
        malId: 202,
        outcome: 'unmapped',
        anilistId: null,
        reason: 'ani_zip_no_valid_anilist_id',
        responseSha256: jsonSha256(topNoMapResponse),
        response: topNoMapResponse
      }
    }],
    ambiguousMalRows: [],
    entries: [{
      id: 1001,
      idMal: 101,
      malRank: 1,
      malRawRank: 1,
      malMembers: 1_000,
      malType: 'TV',
      malTitle: 'Mapped Example',
      malEpisodes: 12,
      malStartDate: { year: 2024, month: 1 },
      mediaStatus: 'FINISHED',
      listStatus: 'PLANNING',
      progress: 0,
      relations: { edges: [] },
      malMapping: {
        version: 'mal-mapping-v1',
        status: 'mapped',
        route: 'anilist_idMal_unique',
        malId: 101,
        anilistId: 1001,
        evidence: {
          version: 'anilist-idmal-unique-v1',
          source: 'anilist_idMal_in_exhaustive',
          candidate: nativeCandidate,
          candidateSha256: jsonSha256(nativeCandidate)
        }
      }
    }]
  }
  assert.deepEqual(certifiedTopMALUniverseIssues(topLibrary), [])
  for (const mutate of [
    (library) => { library.viewer.source = 'other' },
    (library) => { library.seedId = 1 },
    (library) => { library.statuses = ['CURRENT'] },
    (library) => { library.format = 'TV' },
    (library) => { library.entries[0].progress = 1 }
  ]) {
    const forgedHeader = JSON.parse(JSON.stringify(topLibrary))
    mutate(forgedHeader)
    assert.ok(certifiedTopMALUniverseIssues(forgedHeader).includes('mal_ranking_header_invalid'))
  }
  assert.deepEqual(certifiedLibrarySummary(topLibrary), {
    schemaVersion: CERTIFIED_TOP_MAL_LIBRARY_SCHEMA_VERSION,
    sourceRows: 2,
    mappedEntries: 1,
    unmappedRows: 1,
    ambiguousRows: 0
  })

  for (const field of ['requestedLimit']) {
    const forged = JSON.parse(JSON.stringify(topLibrary))
    forged.malRanking[field] = String(forged.malRanking[field])
    assert.ok(certifiedTopMALUniverseIssues(forged).includes('mal_ranking_header_invalid'), `${field} numeric strings must fail`)
  }
  for (const field of ['rawFetchedThrough', 'rawFetchCeiling', 'rawSelectionThrough', 'duplicateRowsSkipped']) {
    const forged = JSON.parse(JSON.stringify(topLibrary))
    forged.malRanking.deduplication[field] = String(forged.malRanking.deduplication[field])
    assert.ok(certifiedTopMALUniverseIssues(forged).includes('mal_ranking_header_invalid'), `${field} numeric strings must fail`)
  }
  const stringCount = JSON.parse(JSON.stringify(topLibrary))
  stringCount.count = String(stringCount.count)
  assert.ok(certifiedTopMALUniverseIssues(stringCount).includes('mal_ranking_header_invalid'))
  for (const field of ['malId', 'rawRank', 'members']) {
    const forged = JSON.parse(JSON.stringify(topLibrary))
    forged.malRanking.rawSourceRows[0][field] = String(forged.malRanking.rawSourceRows[0][field])
    forged.malRanking.deduplication.rawRowsSha256 = jsonSha256(forged.malRanking.rawSourceRows)
    assert.ok(certifiedTopMALUniverseIssues(forged).includes('mal_raw_source_row_invalid:1'), `raw ${field} numeric strings must fail after rehash`)
  }
  for (const field of ['malId', 'rank', 'rawRank', 'members']) {
    const forged = JSON.parse(JSON.stringify(topLibrary))
    forged.malRanking.sourceRows[0][field] = String(forged.malRanking.sourceRows[0][field])
    forged.malRanking.deduplication.selectedRowsSha256 = jsonSha256(forged.malRanking.sourceRows)
    assert.ok(certifiedTopMALUniverseIssues(forged).includes('mal_source_row_invalid:1'), `selected ${field} numeric strings must fail after rehash`)
  }
  for (const field of ['idMal', 'malRank', 'malRawRank', 'malMembers']) {
    const forged = JSON.parse(JSON.stringify(topLibrary))
    forged.entries[0][field] = String(forged.entries[0][field])
    assert.ok(certifiedTopMALUniverseIssues(forged).includes('mal_entry_partition_invalid:1001'), `entry ${field} numeric strings must fail`)
  }
  for (const field of ['malId', 'rank', 'rawRank', 'members']) {
    const forged = JSON.parse(JSON.stringify(topLibrary))
    forged.unmappedMalRows[0][field] = String(forged.unmappedMalRows[0][field])
    assert.ok(certifiedTopMALUniverseIssues(forged).some((issue) => issue.startsWith('mal_unmapped_partition_invalid:')), `unmapped ${field} numeric strings must fail`)
  }
  for (const mutate of [
    (row) => { row.extra = false },
    (row) => { row.title = 123 },
    (row) => { row.type = 123 },
    (row) => { row.members = 1.5 },
    (row) => { row.startDate.year = '2024' },
    (row) => { row.startDate.year = 1899 },
    (row) => { row.startDate.year = 3001 },
    (row) => { row.startDate.month = 1.5 }
  ]) {
    const forged = JSON.parse(JSON.stringify(topLibrary))
    mutate(forged.malRanking.rawSourceRows[0])
    forged.malRanking.deduplication.rawRowsSha256 = jsonSha256(forged.malRanking.rawSourceRows)
    assert.ok(certifiedTopMALUniverseIssues(forged).includes('mal_raw_source_row_invalid:1'))
  }
  const extraSelectedKey = JSON.parse(JSON.stringify(topLibrary))
  extraSelectedKey.malRanking.sourceRows[0].extra = false
  extraSelectedKey.malRanking.deduplication.selectedRowsSha256 = jsonSha256(extraSelectedKey.malRanking.sourceRows)
  assert.ok(certifiedTopMALUniverseIssues(extraSelectedKey).includes('mal_source_row_invalid:1'))
  const fractionalCounter = JSON.parse(JSON.stringify(topLibrary))
  fractionalCounter.malRanking.deduplication.rawSelectionThrough = 3.5
  assert.ok(certifiedTopMALUniverseIssues(fractionalCounter).includes('mal_ranking_header_invalid'))

  const staleDuplicateCounters = JSON.parse(JSON.stringify(topLibrary))
  staleDuplicateCounters.malRows = 2
  assert.deepEqual(certifiedTopMALUniverseIssues(staleDuplicateCounters), ['mal_library_shape_invalid'])

  const missingMappedProvenance = JSON.parse(JSON.stringify(topLibrary))
  delete missingMappedProvenance.entries[0].malMapping
  assert.ok(certifiedTopMALUniverseIssues(missingMappedProvenance).includes('mal_entry_partition_invalid:1001'))

  const candidateSummary = (id, year, month, day, title, episodes) => ({
    id,
    idMal: 101,
    title: { romaji: title, english: null, native: null, userPreferred: title },
    format: 'TV',
    status: 'FINISHED',
    episodes,
    startDate: { year, month, day }
  })
  const malDetailFixture = (day) => {
    const airedText = `Jan ${day}, 2024 to Mar 27, 2024`
    const responseBody = `<html><head>
      <link href="https://myanimelist.net/anime/101/Mapped_Example" rel="canonical">
      <meta content="https://myanimelist.net/anime/101/Mapped_Example" property="og:url">
    </head><div><span class="dark_text">Aired:</span> ${airedText} </div></html>`
    return {
      version: 'mal-anime-detail-start-v1',
      endpoint: 'https://myanimelist.net/anime/101',
      malId: 101,
      fetchedAt: '2026-09-05T00:00:00.000Z',
      responseSha256: sha256(responseBody),
      responseBody,
      airedText,
      startDate: { year: 2024, month: 1, day }
    }
  }
  const monthCandidates = [
    candidateSummary(1001, 2024, 1, 10, 'Mapped Example', 6),
    candidateSummary(1002, 2024, 2, 10, 'Mapped Example Part 2', 6)
  ]
  const startMonthMapped = JSON.parse(JSON.stringify(topLibrary))
  startMonthMapped.entries[0].malMapping = {
    version: 'mal-mapping-v1',
    status: 'mapped',
    route: 'anilist_idMal_episode_one_start_date',
    malId: 101,
    anilistId: 1001,
    evidence: {
      version: 'anilist-idmal-episode-one-start-date-v2',
      source: 'anilist_idMal_in_exhaustive',
      projection: 'mal_entry_episode_one',
      malId: 101,
      selectedId: 1001,
      precision: 'month',
      rankingSource: {
        title: startMonthMapped.entries[0].malTitle,
        type: startMonthMapped.entries[0].malType,
        episodes: startMonthMapped.entries[0].malEpisodes,
        startDate: startMonthMapped.entries[0].malStartDate
      },
      sourceStart: { year: 2024, month: 1, day: 15 },
      detail: malDetailFixture(15),
      candidatesSha256: jsonSha256(monthCandidates),
      candidates: monthCandidates
    }
  }
  assert.deepEqual(certifiedTopMALUniverseIssues(startMonthMapped), [])

  const forgedMonthChoice = JSON.parse(JSON.stringify(startMonthMapped))
  forgedMonthChoice.entries[0].malMapping.evidence.candidates[1].startDate.month = 1
  forgedMonthChoice.entries[0].malMapping.evidence.candidatesSha256 = jsonSha256(
    forgedMonthChoice.entries[0].malMapping.evidence.candidates
  )
  assert.ok(certifiedTopMALUniverseIssues(forgedMonthChoice).includes('mal_entry_partition_invalid:1001'))

  const forgedMonthIdType = JSON.parse(JSON.stringify(startMonthMapped))
  forgedMonthIdType.entries[0].malMapping.evidence.selectedId = '1001'
  assert.ok(certifiedTopMALUniverseIssues(forgedMonthIdType).includes('mal_entry_partition_invalid:1001'))

  const dayCandidates = [
    candidateSummary(1001, 2024, 1, 10, 'Mapped Example', 4),
    candidateSummary(1002, 2024, 1, 11, 'Mapped Example Part 2', 4),
    candidateSummary(1003, 2024, 1, 12, 'Mapped Example Part 3', 4)
  ]
  const startDayMapped = JSON.parse(JSON.stringify(topLibrary))
  startDayMapped.entries[0].malMapping = {
    version: 'mal-mapping-v1',
    status: 'mapped',
    route: 'anilist_idMal_episode_one_start_date',
    malId: 101,
    anilistId: 1001,
    evidence: {
      version: 'anilist-idmal-episode-one-start-date-v2',
      source: 'anilist_idMal_in_exhaustive',
      projection: 'mal_entry_episode_one',
      malId: 101,
      selectedId: 1001,
      precision: 'day',
      rankingSource: {
        title: startDayMapped.entries[0].malTitle,
        type: startDayMapped.entries[0].malType,
        episodes: startDayMapped.entries[0].malEpisodes,
        startDate: startDayMapped.entries[0].malStartDate
      },
      sourceStart: { year: 2024, month: 1, day: 10 },
      detail: malDetailFixture(10),
      candidatesSha256: jsonSha256(dayCandidates),
      candidates: dayCandidates
    }
  }
  assert.deepEqual(certifiedTopMALUniverseIssues(startDayMapped), [])

  const staleDetailDigest = JSON.parse(JSON.stringify(startDayMapped))
  staleDetailDigest.entries[0].malMapping.evidence.detail.responseBody =
    staleDetailDigest.entries[0].malMapping.evidence.detail.responseBody.replace('Jan 10, 2024', 'Jan 11, 2024')
  assert.ok(certifiedTopMALUniverseIssues(staleDetailDigest).includes('mal_entry_partition_invalid:1001'))

  const forgedDetailIdentity = JSON.parse(JSON.stringify(startDayMapped))
  const forgedIdentityDetail = forgedDetailIdentity.entries[0].malMapping.evidence.detail
  forgedIdentityDetail.responseBody = forgedIdentityDetail.responseBody.replaceAll('/anime/101/', '/anime/999/')
  forgedIdentityDetail.responseSha256 = sha256(forgedIdentityDetail.responseBody)
  assert.ok(certifiedTopMALUniverseIssues(forgedDetailIdentity).includes('mal_entry_partition_invalid:1001'))

  const forgedDetailAired = JSON.parse(JSON.stringify(startDayMapped))
  const forgedAiredDetail = forgedDetailAired.entries[0].malMapping.evidence.detail
  forgedAiredDetail.responseBody = forgedAiredDetail.responseBody.replace('Jan 10, 2024', 'Jan 11, 2024')
  forgedAiredDetail.responseSha256 = sha256(forgedAiredDetail.responseBody)
  assert.ok(certifiedTopMALUniverseIssues(forgedDetailAired).includes('mal_entry_partition_invalid:1001'))

  const forgedDetailTail = JSON.parse(JSON.stringify(startDayMapped))
  const forgedTailDetail = forgedDetailTail.entries[0].malMapping.evidence.detail
  forgedTailDetail.responseBody = forgedTailDetail.responseBody.replace('to Mar 27, 2024', 'to Mar 27, 2024 forged-tail')
  forgedTailDetail.responseSha256 = sha256(forgedTailDetail.responseBody)
  forgedTailDetail.airedText = 'Jan 10, 2024 to Mar 27, 2024 forged-tail'
  assert.ok(certifiedTopMALUniverseIssues(forgedDetailTail).includes('mal_entry_partition_invalid:1001'))

  const forgedRankingTitle = JSON.parse(JSON.stringify(startDayMapped))
  forgedRankingTitle.entries[0].malMapping.evidence.rankingSource.title = 'Different MAL title'
  assert.ok(certifiedTopMALUniverseIssues(forgedRankingTitle).includes('mal_entry_partition_invalid:1001'))

  const incompatibleSelectedFormat = JSON.parse(JSON.stringify(startDayMapped))
  incompatibleSelectedFormat.entries[0].malMapping.evidence.candidates[0].format = 'OVA'
  incompatibleSelectedFormat.entries[0].malMapping.evidence.candidatesSha256 = jsonSha256(
    incompatibleSelectedFormat.entries[0].malMapping.evidence.candidates
  )
  assert.ok(certifiedTopMALUniverseIssues(incompatibleSelectedFormat).includes('mal_entry_partition_invalid:1001'))

  const selectedEpisodesExceedAggregate = JSON.parse(JSON.stringify(startDayMapped))
  selectedEpisodesExceedAggregate.entries[0].malMapping.evidence.candidates[0].episodes = 13
  selectedEpisodesExceedAggregate.entries[0].malMapping.evidence.candidatesSha256 = jsonSha256(
    selectedEpisodesExceedAggregate.entries[0].malMapping.evidence.candidates
  )
  assert.ok(certifiedTopMALUniverseIssues(selectedEpisodesExceedAggregate).includes('mal_entry_partition_invalid:1001'))

  const aggregateEpisodeContradiction = JSON.parse(JSON.stringify(startDayMapped))
  aggregateEpisodeContradiction.entries[0].malMapping.evidence.candidates[1].episodes = 5
  aggregateEpisodeContradiction.entries[0].malMapping.evidence.candidatesSha256 = jsonSha256(
    aggregateEpisodeContradiction.entries[0].malMapping.evidence.candidates
  )
  assert.ok(certifiedTopMALUniverseIssues(aggregateEpisodeContradiction).includes('mal_entry_partition_invalid:1001'))
  aggregateEpisodeContradiction.entries[0].malMapping.evidence.candidates[1].status = 'RELEASING'
  aggregateEpisodeContradiction.entries[0].malMapping.evidence.candidatesSha256 = jsonSha256(
    aggregateEpisodeContradiction.entries[0].malMapping.evidence.candidates
  )
  assert.deepEqual(certifiedTopMALUniverseIssues(aggregateEpisodeContradiction), [],
    'an ongoing aggregate is not rejected from a provisional component sum')

  const unknownMalType = JSON.parse(JSON.stringify(startDayMapped))
  unknownMalType.entries[0].malType = 'Experimental'
  unknownMalType.entries[0].malMapping.evidence.rankingSource.type = 'Experimental'
  for (const row of unknownMalType.malRanking.rawSourceRows) {
    if (row.malId === 101) row.type = 'Experimental'
  }
  unknownMalType.malRanking.sourceRows[0].type = 'Experimental'
  unknownMalType.malRanking.deduplication.rawRowsSha256 = jsonSha256(unknownMalType.malRanking.rawSourceRows)
  unknownMalType.malRanking.deduplication.selectedRowsSha256 = jsonSha256(unknownMalType.malRanking.sourceRows)
  assert.ok(certifiedTopMALUniverseIssues(unknownMalType).includes('mal_entry_partition_invalid:1001'))

  const forgedDayChoice = JSON.parse(JSON.stringify(startDayMapped))
  forgedDayChoice.entries[0].malMapping.evidence.candidates[1].startDate.day = 10
  forgedDayChoice.entries[0].malMapping.evidence.candidatesSha256 = jsonSha256(
    forgedDayChoice.entries[0].malMapping.evidence.candidates
  )
  assert.ok(certifiedTopMALUniverseIssues(forgedDayChoice).includes('mal_entry_partition_invalid:1001'))

  const wrongMonthPrecision = JSON.parse(JSON.stringify(startDayMapped))
  wrongMonthPrecision.entries[0].malMapping.evidence.precision = 'month'
  assert.ok(certifiedTopMALUniverseIssues(wrongMonthPrecision).includes('mal_entry_partition_invalid:1001'))

  const laterCandidate = JSON.parse(JSON.stringify(startDayMapped))
  laterCandidate.entries[0].id = 1002
  laterCandidate.entries[0].malMapping.anilistId = 1002
  laterCandidate.entries[0].malMapping.evidence.selectedId = 1002
  laterCandidate.entries[0].malMapping.evidence.sourceStart = { year: 2024, month: 1, day: 11 }
  laterCandidate.entries[0].malMapping.evidence.detail = malDetailFixture(11)
  assert.ok(certifiedTopMALUniverseIssues(laterCandidate).includes('mal_entry_partition_invalid:1002'))

  const unknownNotYetReleased = JSON.parse(JSON.stringify(startDayMapped))
  unknownNotYetReleased.entries[0].malMapping.evidence.candidates[2].startDate = { year: null, month: null, day: null }
  unknownNotYetReleased.entries[0].malMapping.evidence.candidates[2].status = 'NOT_YET_RELEASED'
  unknownNotYetReleased.entries[0].malMapping.evidence.candidatesSha256 = jsonSha256(
    unknownNotYetReleased.entries[0].malMapping.evidence.candidates
  )
  assert.deepEqual(certifiedTopMALUniverseIssues(unknownNotYetReleased), [])

  const unknownFinished = JSON.parse(JSON.stringify(unknownNotYetReleased))
  unknownFinished.entries[0].malMapping.evidence.candidates[2].status = 'FINISHED'
  unknownFinished.entries[0].malMapping.evidence.candidatesSha256 = jsonSha256(
    unknownFinished.entries[0].malMapping.evidence.candidates
  )
  assert.ok(certifiedTopMALUniverseIssues(unknownFinished).includes('mal_entry_partition_invalid:1001'))

  const fallbackMapped = JSON.parse(JSON.stringify(topLibrary))
  const fallbackMappedResponse = { mappings: { mal_id: 101, anilist_id: 1001 } }
  fallbackMapped.entries[0].malMapping = {
    version: 'mal-mapping-v1',
    status: 'mapped',
    route: 'ani_zip_unique',
    malId: 101,
    anilistId: 1001,
    evidence: {
      version: 'ani-zip-mapping-v1',
      endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=101`,
      malId: 101,
      anilistId: 1001,
      responseSha256: jsonSha256(fallbackMappedResponse),
      response: fallbackMappedResponse
    }
  }
  assert.deepEqual(certifiedTopMALUniverseIssues(fallbackMapped), [])

  const forgedFallbackMapped = JSON.parse(JSON.stringify(fallbackMapped))
  forgedFallbackMapped.entries[0].malMapping.evidence.response.mappings.mal_id = 999
  forgedFallbackMapped.entries[0].malMapping.evidence.responseSha256 = jsonSha256(
    forgedFallbackMapped.entries[0].malMapping.evidence.response
  )
  assert.ok(certifiedTopMALUniverseIssues(forgedFallbackMapped).includes('mal_entry_partition_invalid:1001'))

  const ambiguousTop = JSON.parse(JSON.stringify(topLibrary))
  const ambiguousCandidates = [{ id: 2001, idMal: 202 }, { id: 2002, idMal: 202 }]
  ambiguousTop.unmappedMalRows = []
  ambiguousTop.ambiguousMalRows = [{
    ...selectedTopRows[1],
    anilistResolution: {
      version: 'anilist-idmal-ambiguity-v1',
      source: 'anilist_idMal_in_exhaustive',
      outcome: 'ambiguous',
      malId: 202,
      reason: 'anilist_idMal_one_to_many',
      candidateIds: [2001, 2002],
      candidatesSha256: jsonSha256(ambiguousCandidates),
      candidates: ambiguousCandidates
    }
  }]
  assert.deepEqual(certifiedTopMALUniverseIssues(ambiguousTop), [])

  const forgedAmbiguous = JSON.parse(JSON.stringify(ambiguousTop))
  forgedAmbiguous.ambiguousMalRows[0].anilistResolution.candidates[1].idMal = 999
  forgedAmbiguous.ambiguousMalRows[0].anilistResolution.candidatesSha256 = jsonSha256(
    forgedAmbiguous.ambiguousMalRows[0].anilistResolution.candidates
  )
  assert.ok(certifiedTopMALUniverseIssues(forgedAmbiguous).includes('mal_ambiguous_partition_invalid:202'))

  const topHttpNotFound = JSON.parse(JSON.stringify(topLibrary))
  const httpNotFoundResponse = { httpStatus: 404, body: '"Not Found"' }
  topHttpNotFound.unmappedMalRows[0].anizipResolution.reason = 'ani_zip_http_404'
  topHttpNotFound.unmappedMalRows[0].anizipResolution.response = httpNotFoundResponse
  topHttpNotFound.unmappedMalRows[0].anizipResolution.responseSha256 = jsonSha256(httpNotFoundResponse)
  assert.deepEqual(certifiedTopMALUniverseIssues(topHttpNotFound), [])

  const forgedTopHttpNotFound = JSON.parse(JSON.stringify(topHttpNotFound))
  forgedTopHttpNotFound.unmappedMalRows[0].anizipResolution.response.httpStatus = 500
  forgedTopHttpNotFound.unmappedMalRows[0].anizipResolution.responseSha256 = jsonSha256(
    forgedTopHttpNotFound.unmappedMalRows[0].anizipResolution.response
  )
  assert.ok(certifiedTopMALUniverseIssues(forgedTopHttpNotFound).includes('mal_unmapped_partition_invalid:202'))

  const forgedFirstSeen = JSON.parse(JSON.stringify(topLibrary))
  forgedFirstSeen.malRanking.sourceRows[1].rawRank = 2
  forgedFirstSeen.malRanking.deduplication.selectedRowsSha256 = jsonSha256(forgedFirstSeen.malRanking.sourceRows)
  forgedFirstSeen.unmappedMalRows[0].rawRank = 2
  assert.ok(certifiedTopMALUniverseIssues(forgedFirstSeen).includes('mal_source_selection_invalid:2'))

  const missingRawRank = JSON.parse(JSON.stringify(topLibrary))
  delete missingRawRank.entries[0].malRawRank
  assert.ok(certifiedTopMALUniverseIssues(missingRawRank).includes('mal_entry_partition_invalid:1001'))

  const retiredSource = JSON.parse(JSON.stringify(topLibrary))
  retiredSource.malRanking.source = 'jikan'
  assert.ok(certifiedTopMALUniverseIssues(retiredSource).includes('mal_ranking_header_invalid'))

  const retiredStability = JSON.parse(JSON.stringify(topLibrary))
  retiredStability.malRanking.sourceStability = { version: 'mal-ranking-stability-v1' }
  assert.ok(certifiedTopMALUniverseIssues(retiredStability).includes('mal_ranking_header_invalid'))

  const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-probe-filename-selftest-'))
  try {
    fs.writeFileSync(path.join(probeDir, 'probe-1.json'), '{}')
    fs.writeFileSync(path.join(probeDir, 'probe-index.json'), '{}')
    assert.deepEqual(probeFilenameIssues(probeDir), [])
    fs.writeFileSync(path.join(probeDir, 'probe-01.json'), '{}')
    const filenameIssues = probeFilenameIssues(probeDir)
    assert.ok(filenameIssues.includes('noncanonical_probe_filename:probe-01.json'))
    assert.ok(filenameIssues.some((issue) => issue.startsWith('duplicate_probe_identity:1:')))
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true })
  }
  await probeCheckpointSelftest()
  benchmarkLaunchLeaseSelftest()
  strictBenchmarkLockSelftest()
  console.log('Certified library self-test: MUSIC exclusion, MAL partitions, launch lease, mapping provenance, and atomic probe checkpoints passed')
}

/** Validate an exhaustive, source-pinned partition only for the top-MAL exporter schema. */
function certifiedMALRawFetchCeiling (limit) {
  return Math.ceil((limit + Math.max(CERTIFIED_MAL_PAGE_SIZE, Math.ceil(limit * 0.1))) / CERTIFIED_MAL_PAGE_SIZE) * CERTIFIED_MAL_PAGE_SIZE
}

function certifiedTopMALUniverseIssues (library) {
  const ranking = library?.malRanking
  if (ranking == null) return []
  if (!hasExactKeys(library, [
    'schemaVersion', 'exportedAt', 'viewer', 'seedId', 'statuses', 'format', 'count',
    'malRanking', 'unmappedMalRows', 'ambiguousMalRows', 'entries'
  ])) return ['mal_library_shape_invalid']
  const rawSourceRows = ranking?.rawSourceRows
  const rows = ranking?.sourceRows
  const entries = library?.entries
  const unmappedRows = library?.unmappedMalRows
  const ambiguousRows = library?.ambiguousMalRows
  const deduplication = ranking?.deduplication
  const rawFetchedThrough = deduplication?.rawFetchedThrough
  const rawFetchCeiling = deduplication?.rawFetchCeiling
  const rawSelectionThrough = deduplication?.rawSelectionThrough
  const duplicateRowsSkipped = deduplication?.duplicateRowsSkipped
  if (
    !hasExactKeys(ranking, [
      'version', 'source', 'requestedLimit', 'ordering', 'deduplication', 'rawSourceRows', 'sourceRows'
    ]) ||
    ranking?.version !== CERTIFIED_MAL_RANKING_VERSION ||
    ranking?.source !== 'mal' ||
    ranking?.ordering !== CERTIFIED_MAL_RANKING_ORDER ||
    !hasExactKeys(library?.viewer, ['source', 'orderedBy']) ||
    library.viewer.source !== 'mal-top-members+anilist+anizip' ||
    library.viewer.orderedBy !== 'MAL page order; first MAL ID occurrence wins' ||
    library?.seedId !== null ||
    !Array.isArray(library?.statuses) || library.statuses.length !== 1 || library.statuses[0] !== 'PLANNING' ||
    library?.format !== 'ALL' ||
    !Array.isArray(rawSourceRows) ||
    !Array.isArray(rows) ||
    !hasExactKeys(deduplication, [
      'version', 'rawFetchedThrough', 'rawFetchCeiling', 'rawSelectionThrough',
      'duplicateRowsSkipped', 'rawRowsSha256', 'selectedRowsSha256'
    ]) ||
    deduplication?.version !== CERTIFIED_MAL_DEDUPLICATION_VERSION ||
    !Number.isSafeInteger(ranking?.requestedLimit) || ranking.requestedLimit <= 0 ||
    ranking.requestedLimit !== rows.length ||
    !Array.isArray(entries) ||
    !Array.isArray(unmappedRows) ||
    !Array.isArray(ambiguousRows) ||
    !Number.isSafeInteger(library?.count) || library.count !== entries.length ||
    entries.some((entry) => entry?.listStatus !== 'PLANNING' || entry?.progress !== 0) ||
    !Number.isSafeInteger(rawFetchedThrough) || rawFetchedThrough !== rawSourceRows.length || rawFetchedThrough % CERTIFIED_MAL_PAGE_SIZE !== 0 ||
    !Number.isSafeInteger(rawFetchCeiling) || rawFetchCeiling !== certifiedMALRawFetchCeiling(rows.length) ||
    rawFetchCeiling < rawFetchedThrough || rawFetchCeiling % CERTIFIED_MAL_PAGE_SIZE !== 0 ||
    !Number.isSafeInteger(rawSelectionThrough) || rawSelectionThrough < rows.length || rawSelectionThrough > rawFetchedThrough ||
    !Number.isSafeInteger(duplicateRowsSkipped) || duplicateRowsSkipped < 0 ||
    rawSelectionThrough !== rows.length + duplicateRowsSkipped ||
    deduplication?.rawRowsSha256 !== jsonSha256(rawSourceRows) ||
    deduplication?.selectedRowsSha256 !== jsonSha256(rows)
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
      !hasExactKeys(row, ['malId', 'rawRank', 'members', 'title', 'type', 'episodes', 'startDate']) ||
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
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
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
      !hasExactKeys(row, ['malId', 'rank', 'rawRank', 'members', 'title', 'type', 'episodes', 'startDate']) ||
      !Number.isSafeInteger(id) || id <= 0 || sourceById.has(id) ||
      rank !== index + 1 || sourceRanks.has(rank) || !Number.isSafeInteger(rawRank) || rawRank <= 0 ||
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
  const selectedRawRank = rows.length ? rows.at(-1)?.rawRank : 0
  if (reconstructedRows.length < rows.length || selectedRawRank !== rawSelectionThrough) {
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
        entry.malMembers !== source.members || entry?.malType !== source.type ||
        entry?.malTitle !== source.title || entry?.malEpisodes !== source.episodes ||
        !sameMalStartDate(entry?.malStartDate, source.startDate) ||
        accountedIds.has(id) || accountedRanks.has(rank) || !validTopMalMapping(entry?.malMapping, entry)) {
      issues.push(`mal_entry_partition_invalid:${entry?.id ?? 'unknown'}`)
      continue
    }
    accountedIds.add(id)
    accountedRanks.add(rank)
  }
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
  }
  for (const row of ambiguousRows) {
    const id = row?.malId
    const rank = row?.rank
    const rawRank = row?.rawRank
    const source = sourceById.get(id)
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(rank) || rank <= 0 ||
        !Number.isSafeInteger(rawRank) || rawRank <= 0 || !Number.isSafeInteger(row?.members) || row.members <= 0 ||
        !source || source.rank !== rank || source.rawRank !== rawRank || row.members !== source.members ||
        row?.title !== source.title || row?.type !== source.type ||
        row?.episodes !== source.episodes || !sameMalStartDate(row?.startDate, source.startDate) ||
        accountedIds.has(id) || accountedRanks.has(rank) || !validAniListAmbiguityResolution(row?.anilistResolution, id)) {
      issues.push(`mal_ambiguous_partition_invalid:${id || 'unknown'}`)
      continue
    }
    accountedIds.add(id)
    accountedRanks.add(rank)
  }
  if (accountedIds.size !== rows.length || accountedRanks.size !== rows.length ||
      [...sourceById.keys()].some((id) => !accountedIds.has(id)) ||
      [...sourceRanks].some((rank) => !accountedRanks.has(rank))) {
    issues.push('mal_universe_not_exhaustively_partitioned')
  }
  return issues
}

function sha256File (file) {
  return sha256(fs.readFileSync(file))
}

// A long top-N run is only a measurement of the source that started it. A Git commit alone
// is insufficient because historical runs mixed uncommitted edits into one directory. Hash
// the explicit runtime surface as well as recording the clean Git tree.
const BENCHMARK_COMMON_SOURCE_FILES = [
  'scripts/benchmark-targeted-scope.mjs',
  'scripts/windows-fs-retry.mjs',
  'common/package.json',
  '.local/scripts/library-search-audit.mjs',
  '.local/scripts/strict-autograb-transport.mjs',
  '.local/scripts/strict-relations-artifact.mjs',
  '.local/scripts/strict-benchmark-lock.mjs',
  '.local/scripts/benchmark-lanes.mjs',
  // Transport v11: the served retry policy and its checks, the response store and the per-host
  // pacer. Each decides which answers a row is built from.
  'scripts/strict-transport-v11.mjs',
  'scripts/strict-response-store.mjs',
  'scripts/strict-host-pacing.mjs',
  'scripts/strict-replay.mjs',
  // The end-of-run transient retry: which miss rows are probed again, and what a retried row records.
  'scripts/strict-transient-retry.mjs',
  // C1: the per-show contexts (in-process concurrency) and the shared modules' scope seam.
  'scripts/strict-show-context.mjs',
  'common/modules/scopedState.js',
  // C2: the benchmark egress pool, its wiring, the cross-run torrent store and the whole SeaDex
  // listing (loaded only with --egress-pool / --seadex-whole-db; each decides how answers are obtained).
  '.local/scripts/strict-egress.mjs',
  '.local/scripts/egress-pool.mjs',
  '.local/scripts/torrent-store.mjs',
  '.local/scripts/strict-seadex-database.mjs',
  // Speed pass S2: the multi-process coordinator (which rows a process probes, and its pacing of the laptop's IP).
  '.local/scripts/benchmark-processes.mjs',
  '.local/scripts/anilist-auth.mjs',
  '.local/scripts/ui-stub.mjs',
  // Keep the gate classifier and harness self-check in the same before-and-after source
  // fingerprint; either can change the meaning of a recorded row.
  '.local/scripts/probe-gates.mjs',
  // The gate's binary verdict and its labels.
  'scripts/benchmark-verdict.mjs',
  'common/modules/seasonal/grab/reasons.js',
  '.local/scripts/harness-selfcheck.mjs',
  'scripts/shiru-node-hooks.mjs',
  'scripts/ensure-anitomyscript-vendor.mjs',
  'scripts/shiru-resolve-hook.mjs',
  'scripts/ui-stub.mjs',
  'scripts/settings-stub.mjs',
  // The report is part of the certification mechanism, not an after-the-fact viewer. Pin it
  // with the probe runtime so a changed reporter cannot certify a corpus it did not define.
  'scripts/seasonal-benchmark-report.mjs',
  'scripts/benchmark-seeder-trace.mjs',
  // v17's NZB fallback: what the probe records and the report replays and certifies.
  'scripts/strict-usenet-fallback.mjs',
  'scripts/benchmark-scope.mjs',
  'scripts/benchmark-streaming-io.mjs',
  'electron/src/main/seasonal/providerHealth.js',
  'electron/src/main/seasonal/providerSeeders.js',
  'package.json',
  'pnpm-lock.yaml',
  'common/modules/seasonal/defaults.js',
  'common/modules/seasonal/settings.js',
  'common/modules/settings.js',
  'common/modules/networking.js',
  'common/modules/seasonal/grab/titleNormalize.js',
  'common/modules/seasonal/grab/episodeMapping.js',
  'common/modules/seasonal/grab/airing.js',
  'common/modules/seasonal/grab/baselineOrSearch.js',
  'common/modules/seasonal/grab/resolve.js',
  'common/modules/seasonal/grab/identity.js',
  'common/modules/seasonal/grab/filters.js',
  'common/modules/seasonal/grab/rankCandidates.js',
  'common/modules/seasonal/grab/sortEngine.js',
  'common/modules/seasonal/grab/pick.js',
  'common/modules/seasonal/grab/verifiedSelection.js',
  'common/modules/seasonal/grab/candidateInspection.js',
  'common/modules/seasonal/grab/mergeByHash.js',
  'common/modules/seasonal/grab/client.js',
  'common/modules/seasonal/grab/workQueue.js',
  'common/modules/seasonal/grab/relations.js',
  'common/modules/seasonal/grab/nsfwHosts.js',
  'common/modules/seasonal/grab/hashRematch.js',
  'common/modules/seasonal/grab/fansubTier.js',
  'common/modules/seasonal/grab/fansubGroups.js',
  'common/modules/seasonal/grab/fansubGroups.json',
  'common/modules/seasonal/grab/groupAffinity.js',
  'common/modules/seasonal/grab/groupFold.js',
  'common/modules/seasonal/grab/episodeField.js',
  'common/modules/seasonal/grab/officialUpload.js',
  'common/modules/seasonal/grab/releaseQuality.js',
  'common/modules/seasonal/grab/hydrateSeeders.js',
  'common/modules/seasonal/grab/seederScrape.js',
  'client/lib/seederScrapeFetch.js',
  'common/modules/seasonal/grab/peerSeed.js',
  'client/lib/peerSeedProbe.js',
  'capacitor/src/preload/preload.js',
  'common/modules/seasonal/grab/usenetReady.js',
  'common/modules/seasonal/grab/variety.js',
  'common/modules/seasonal/grab/torrentId.js',
  'common/modules/seasonal/grab/curatedSize.js',
  'common/modules/seasonal/grab/deliveryPlan.js',
  'common/modules/seasonal/grab/benchmarkVerifier.js',
  'common/modules/seasonal/grab/releaseIndexProof.js',
  'common/modules/seasonal/grab/releaseIndexSearch.js',
  // Canonical names and the alias-ownership check decide identity verdicts.
  'common/modules/seasonal/grab/aliasOwnership.js',
  // Other catalogs' names a target answers to (match and proof titles).
  'common/modules/seasonal/grab/catalogAliases.js',
  'common/modules/seasonal/grab/catalogAliases.json',
  'common/modules/seasonal/grab/catalogReference.js',
  // `verifyBenchmarkTorrentManifest` replays the worker's all-files executable/script veto.
  // A source change here changes whether a selected torrent can be certified.
  'common/modules/torrentSafety.js',
  'common/modules/seasonal/grab/enqueue.js',
  'common/modules/seasonal/grab/torrentPayload.js',
  'common/modules/anime/anitomyParse.js',
  'common/modules/anime/anitomyGroup.js',
  'common/modules/anime/anime.js',
  'common/modules/providers/anilist/anilist.js',
  'common/modules/anime/seadex.js',
  'common/modules/anime/releaseLanguage.js',
  'common/modules/anime/episodeFromName.js',
  'common/modules/anime/videoFiles.js',
  'common/modules/torrent.js',
  'common/modules/library/lists.js',
  'common/modules/util.js',
  'electron/src/main/seasonal/animetoshoParse.js',
  'electron/src/main/seasonal/animetosho.js',
  // Anime Tosho NEW's Torznab route, nyaa's search URLs and retry policy, and the nyaa
  // deletion check: each decides which rows reach the picker, whether the cascade
  // defers, or which release may be delivered.
  'electron/src/main/seasonal/torznabParse.js',
  'electron/src/main/seasonal/nyaa.js',
  'common/modules/seasonal/grab/animetoshoHosts.js',
  'common/modules/seasonal/grab/nyaaCache.js',
  'common/modules/seasonal/grab/nyaaRetry.js',
  'common/modules/seasonal/grab/nyaaExistence.js',
  'electron/src/main/seasonal/http.js',
  'electron/src/main/seasonal/ipc.js',
  'electron/src/main/seasonal/nyaaHtmlParse.js',
  'common/modules/bridge.js',
  'electron/src/preload/preload.js',
  'client/core/webtorrent.js',
  'client/lib/catalogReferenceFetch.js',
  'client/lib/seasonalInspection.js',
  'client/lib/announceScrape.js',
  'client/lib/seasonalInspectionCache.js'
]

function benchmarkCorpusSourceFiles (library) {
  if (library?.malRanking) {
    return [
      ...BENCHMARK_COMMON_SOURCE_FILES,
      '.local/scripts/export-mal-top.mjs',
      // These static scripts define the MAL export/resume contract and the child process that
      // actually owns the corpus. Both are evidence for top-MAL runs, but irrelevant to a
      // user-list corpus.
      '.local/scripts/run-top-coverage.ps1',
      '.local/scripts/run-top-coverage-worker.ps1'
    ]
  }
  if (library?.malUserList) {
    return [...BENCHMARK_COMMON_SOURCE_FILES, '.local/scripts/export-mal-user.mjs']
  }
  return BENCHMARK_COMMON_SOURCE_FILES.slice()
}

function gitOutput (args) {
  try {
    return execFileSync('git', args, { cwd: REPOSITORY_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

/**
 * Return the immutable provenance for one certified corpus.
 *
 * `runtimeClock` is deliberately an argument rather than a hidden call to `Date.now()`.
 * The first process captures it and a resumed process installs the manifest's exact value
 * before it derives either targets or the provenance fingerprint.  Otherwise a checkpoint
 * taken around midnight (or after a remake-year boundary) could mix two different picker
 * decisions beneath one apparently stable run manifest.
 */
function currentBenchmarkProvenance (libraryPath, library, runtimeClock = strictRuntimeClockSnapshot(), targetedScope = null) {
  // The year table normally lives under ignored `.local`, so it needs an explicit entry in
  // the source fingerprint whenever it exists. Record absence too: creating it halfway
  // through a run is a source change just like editing a tracked matcher module.
  const shortTitleYears = readShortTitleYearsSnapshot().source
  const sourcePaths = [
    ...benchmarkCorpusSourceFiles(library),
    ...(shortTitleYears.present ? [shortTitleYears.path] : [])
  ]
  const sourceFiles = sourcePaths.map((relativePath) => {
    const absolutePath = path.join(REPOSITORY_ROOT, relativePath)
    if (!fs.existsSync(absolutePath)) throw new Error(`benchmark source missing: ${relativePath}`)
    return { path: relativePath.replace(/\\/g, '/'), sha256: sha256File(absolutePath) }
  })
  const gitHead = gitOutput(['rev-parse', 'HEAD'])
  const gitStatus = gitOutput(['status', '--porcelain=v1'])
  const sourceTreeSha256 = sha256(JSON.stringify(sourceFiles))
  const canonicalRuntimeClock = createStrictRuntimeClock(runtimeClock)
  if (!canonicalRuntimeClock) throw new Error('benchmark_runtime_clock_invalid')
  const subset = loadBenchmarkSubset(libraryPath, library)
  const immutable = {
    version: 'benchmark-run-v9',
    ...(targetedScope ? { targetedScope } : {}),
    ...(subset ? { subset: { version: subset.version, format: subset.format, sha256: subset.sha256, count: subset.count, sourceLibrarySha256: subset.sourceLibrarySha256 } } : {}),
    scope: STRICT_AUTOGRAB_SCOPE,
    strictAutograbProfileVersion: STRICT_AUTOGRAB_PROFILE_VERSION,
    strictAutograbReplayVersion: STRICT_AUTOGRAB_REPLAY_VERSION,
    strictAutograbTransportVersion: strictStandaloneShow.transport.version,
    strictAutograbDeliveryScope: STRICT_AUTOGRAB_DELIVERY_SCOPE,
    strictAutograbPolicy: strictAutograbPolicy(),
    runtimeClock: canonicalRuntimeClock,
    targetBuilderVersion: TARGET_BUILDER_VERSION,
    targetEvidenceVersion: TARGET_EVIDENCE_VERSION,
    library: {
      sha256: sha256File(libraryPath),
      entries: Array.isArray(library?.entries) ? library.entries.length : 0,
      schemaVersion: library?.schemaVersion || null
    },
    sources: {
      gitHead,
      // Never write paths/content of a dirty tree into the artifact; the boolean is enough
      // to refuse certification and the explicit source hashes make the exact cause clear.
      cleanGitTree: gitStatus === '',
      sourceTreeSha256,
      files: sourceFiles,
      shortTitleYears
    },
    node: process.version
  }
  return { ...immutable, fingerprint: sha256(JSON.stringify(immutable)) }
}

function readRunManifest (progressDir) {
  const manifestPath = path.join(progressDir, 'benchmark-manifest.json')
  if (!fs.existsSync(manifestPath)) return null
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch {
    throw new Error(`invalid benchmark run manifest: ${manifestPath}`)
  }
}

/**
 * Pinned mode (--reuse-from) replays the source run's strict runtime clock along with its answers:
 * ranking freshness and the airing date read the clock, so identical answers on a later day must
 * still be scored on the source run's day. Read from the source progress directory's validated
 * benchmark-manifest.json; a source without one cannot be pinned.
 * @param {string} reuseFrom
 */
function reuseSourceRuntimeClock (reuseFrom) {
  const storeDir = resolveReuseStoreDir(reuseFrom)
  const sourceProgress = path.basename(storeDir) === RESPONSE_STORE_DIRECTORY ? path.dirname(storeDir) : null
  const manifest = sourceProgress ? readRunManifest(sourceProgress) : null
  const clock = manifest ? createStrictRuntimeClock(manifest.runtimeClock) : null
  if (!clock || JSON.stringify(clock) !== JSON.stringify(manifest.runtimeClock)) {
    throw new Error(`--reuse-from: ${sourceProgress || storeDir} has no valid benchmark-manifest.json runtime clock; ` +
      'a pinned run replays the clock of its source run (reuse the progress directory of a certified run)')
  }
  return clock
}

/**
 * Install the source run's clock for a pinned run, before provenance is computed. A resumed pinned
 * corpus must already carry that clock.
 * @returns {any} the installed clock, or null outside pinned mode
 */
function installPinnedRuntimeClock (args) {
  if (!args.reuseFrom || args.dry) return null
  const clock = reuseSourceRuntimeClock(args.reuseFrom)
  const existing = readRunManifest(args.progress)
  if (existing && JSON.stringify(existing.runtimeClock) !== JSON.stringify(clock)) {
    throw new Error('This corpus was started on another runtime clock than its --reuse-from source; start a new progress directory.')
  }
  setStrictRuntimeClock(clock)
  return clock
}

function prepareCertifiedRunManifest (args, library) {
  // One-off probes are development diagnostics; a corpus/batch is a public-measurement
  // candidate and must have frozen provenance from its first row onward.
  if (!(args.probeAll || args.probeBatch > 0 || args.certifiedProbeIds)) return null
  certifiedLibrarySummary(library, { requireMalUniverse: args.requireMalUniverse })
  // Read/install a checkpoint's clock *before* calculating its provenance.  The exact
  // clock is part of the fingerprint, so an invalid/missing legacy clock cannot be quietly
  // replaced by this process's wall clock on resume.
  const existing = readRunManifest(args.progress)
  if (existing) {
    const installed = createStrictRuntimeClock(existing.runtimeClock)
    if (!installed || JSON.stringify(installed) !== JSON.stringify(existing.runtimeClock)) {
      throw new Error('Benchmark manifest has an invalid or non-canonical runtime clock; start a fresh certified corpus.')
    }
    setStrictRuntimeClock(installed)
  }
  const targetedScope = args.certifiedProbeIds ? readTargetedScope(args.certifiedProbeIds, args.library, library) : null
  const current = currentBenchmarkProvenance(args.library, library, strictRuntimeClockSnapshot(), targetedScope)
  if (!current.sources.gitHead || !current.sources.cleanGitTree) {
    throw new Error('Refusing a benchmark corpus from a dirty or non-Git source tree. Commit/stash changes and run from a clean pinned worktree.')
  }
  if (existing) {
    if (existing.fingerprint !== current.fingerprint) {
      throw new Error('Benchmark provenance differs from the existing corpus. Use a new progress directory or --reset; never resume across source/library changes.')
    }
    return existing
  }
  const manifest = { ...current, createdAt: new Date().toISOString() }
  writeJsonAtomically(path.join(args.progress, 'benchmark-manifest.json'), manifest)
  return manifest
}

function assertRunManifestStillCurrent (manifest, args, library) {
  if (!manifest) return
  const manifestClock = createStrictRuntimeClock(manifest.runtimeClock)
  if (!manifestClock || JSON.stringify(manifestClock) !== JSON.stringify(manifest.runtimeClock) ||
    JSON.stringify(strictRuntimeClockSnapshot()) !== JSON.stringify(manifestClock)) {
    throw new Error('Benchmark runtime clock changed or is invalid while the corpus was running. Stop here; resume only from the original pinned clock.')
  }
  const targetedScope = args.certifiedProbeIds ? readTargetedScope(args.certifiedProbeIds, args.library, library) : null
  const current = currentBenchmarkProvenance(args.library, library, manifestClock, targetedScope)
  if (!current.sources.cleanGitTree || current.fingerprint !== manifest.fingerprint) {
    throw new Error('Benchmark source changed while the corpus was running. Stop here; resume only from the original clean source state or start a new corpus.')
  }
}

function benchmarkSourceStatSignature (absolutePath) {
  try {
    const stat = fs.statSync(absolutePath)
    return `file:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
  } catch (error) {
    if (error?.code === 'ENOENT') return 'absent'
    throw error
  }
}

/**
 * Capture a cheap, process-local early-warning seal for the files already cryptographically
 * pinned by the run manifest. This is intentionally not the certificate: start/resume/final
 * boundaries and the independent report still recalculate every SHA-256 and Git state. The
 * seal only avoids doing that expensive work twice for every one of ten thousand targets.
 */
function createBenchmarkSourceStatSeal (manifest, libraryPath, targetedIdsPath = null) {
  if (!manifest) return null
  const relativePaths = new Set((manifest?.sources?.files || []).map((row) => String(row?.path || '')))
  const shortTitleYearsPath = String(manifest?.sources?.shortTitleYears?.path || '')
  if (shortTitleYearsPath) relativePaths.add(shortTitleYearsPath)
  const absolutePaths = [
    path.resolve(libraryPath),
    ...(targetedIdsPath ? [path.resolve(targetedIdsPath)] : []),
    benchmarkSubsetPath(libraryPath),
    ...[...relativePaths].filter(Boolean).map((relativePath) => path.join(REPOSITORY_ROOT, relativePath))
  ]
  return absolutePaths.map((absolutePath) => ({
    absolutePath,
    signature: benchmarkSourceStatSignature(absolutePath)
  }))
}

function assertBenchmarkSourceStatSealStillCurrent (seal) {
  if (!seal) return
  for (const entry of seal) {
    if (benchmarkSourceStatSignature(entry.absolutePath) !== entry.signature) {
      throw new Error(
        `Benchmark source/library filesystem state changed while probing: ${entry.absolutePath}. ` +
        'Stop here; the final cryptographic source check cannot certify a mixed run.'
      )
    }
  }
}

function benchmarkSourceStatSealSelftest () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-source-stat-seal-'))
  try {
    const existing = path.join(root, 'existing.mjs')
    const absent = path.join(root, 'absent.json')
    fs.writeFileSync(existing, 'before')
    const seal = [existing, absent].map((absolutePath) => ({
      absolutePath,
      signature: benchmarkSourceStatSignature(absolutePath)
    }))
    assert.doesNotThrow(() => assertBenchmarkSourceStatSealStillCurrent(seal))
    fs.writeFileSync(existing, 'after-with-a-different-size')
    assert.throws(() => assertBenchmarkSourceStatSealStillCurrent(seal), /filesystem state changed/)
    const absentSeal = [{ absolutePath: absent, signature: benchmarkSourceStatSignature(absent) }]
    fs.writeFileSync(absent, '{}')
    assert.throws(() => assertBenchmarkSourceStatSealStillCurrent(absentSeal), /filesystem state changed/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

function nextPending (library, catalog, deferred = new Set()) {
  for (const e of library.entries) {
    if (!deferred.has(Number(e.id)) && !entryTerminal(catalog.entries[String(e.id)])) return e
  }
  return null
}

/**
 * bittorrent-tracker 11.2.3 reads an HTTP tracker's response body outside its try (`await res.arrayBuffer()`), so a
 * client destroyed while a body is still arriving rejects that read with an AbortError nothing awaits. The request was
 * cancelled by the destroy and its answer is discarded either way, but Anitomy's Emscripten runtime rethrows every
 * unhandled rejection, which ended a whole run (exit 7) on a busy machine. Exactly that rejection is ignored; any other
 * still ends the process as before.
 */
function installTrackerAbortGuard () {
  for (const listener of process.listeners('unhandledRejection')) {
    if (String(listener).replace(/\s+/g, '') === 'function(a){throwa;}') process.removeListener('unhandledRejection', listener)
  }
  process.on('unhandledRejection', (reason) => {
    if (reason?.name === 'AbortError' && /[\\/]bittorrent-tracker[\\/]lib[\\/]client[\\/]http-tracker\.js/.test(String(reason?.stack || ''))) {
      console.warn('[harness] ignored a tracker request cancelled by its own client destroy (bittorrent-tracker body-read race)')
      return
    }
    throw reason
  })
}

/**
 * Hard-link (or copy, across volumes) every file of `source` into `target`. A re-execution's
 * scratch directory gets the run's immutable evidence this way: what it writes lands in the
 * scratch, never in the corpus.
 * @param {string} source @param {string} target
 */
function linkEvidenceTree (source, target) {
  if (!fs.existsSync(source)) return
  fs.mkdirSync(target, { recursive: true })
  for (const item of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, item.name)
    const to = path.join(target, item.name)
    if (item.isDirectory()) linkEvidenceTree(from, to)
    else if (item.isFile() && !fs.existsSync(to)) {
      try { fs.linkSync(from, to) } catch { fs.copyFileSync(from, to) }
    }
  }
}

/** The evidence a probe reads back from its progress directory: relations artifact, torrent metadata. */
const STRICT_REPLAY_EVIDENCE_DIRECTORIES = Object.freeze(['evidence', 'selected-torrent-metadata',
  'selected-torrent-metadata-index', TORRENT_MANIFEST_CACHE_DIRECTORY])

/**
 * R6: re-execute strict v11 rows offline. Each row's probe runs again (ani.zip, cascade, delivery
 * walk) against a replay-only answer store that serves every request what the row recorded for it
 * (scripts/strict-replay.mjs), with the network blocked; the result is the row's re-execution
 * summary and the requests the row has no answer for. The strict report compares the summary
 * with the recorded row. Read-only on the corpus: the probe's own writes go to a scratch copy
 * of its evidence directories (hard links), removed afterwards.
 * @param {{ progress: string, library: string, out: string, ids?: number[] | null, scratch?: string | null }} opts
 */
async function strictReplayProbes ({ progress, library, out, ids = null, scratch = null }) {
  await assertBenchmarkNetworking()
  const lib = loadLibrary(library)
  const mediaById = new Map(lib.entries.map((e) => [Number(e.id), e]))
  const resolveMedia = (id) => mediaById.get(Number(id)) || null
  const aliasOwnership = listAliasOwnershipIndex(lib.entries)
  const wanted = ids || fs.readdirSync(progress).map(file => numericProbeFilename(file)?.id).filter(id => id != null)
  const rows = {}
  let archive = null
  let archiveError = null
  try {
    // Only the answers these rows can be served: a lane holds its own rows' answers, not the run's.
    const keys = new Set()
    for (const rawId of wanted) {
      try {
        const row = JSON.parse(fs.readFileSync(path.join(progress, `probe-${Number(rawId)}.json`), 'utf8'))
        if (strictRowReexecutable(row)) for (const key of strictReplayPlan(row).keys()) keys.add(key)
      } catch {}
    }
    archive = openResponseStoreArchive(path.join(progress, RESPONSE_STORE_DIRECTORY), { keys })
  } catch (error) {
    archiveError = `response_store_unreadable:${String(error?.message || error).slice(0, 160)}`
  }
  const scratchDir = scratch || `${path.resolve(progress)}.replay-${process.pid}-${Date.now()}`
  if (fs.existsSync(scratchDir)) throw new Error(`replay scratch exists: ${scratchDir}`)
  fs.mkdirSync(scratchDir, { recursive: true })
  try {
    for (const name of STRICT_REPLAY_EVIDENCE_DIRECTORIES) linkEvidenceTree(path.join(progress, name), path.join(scratchDir, name))
    // The relations artifact is bound to the journal row that captured it (strict-relations-artifact.mjs).
    const journal = path.join(progress, 'entries.jsonl')
    if (fs.existsSync(journal)) {
      try { fs.linkSync(journal, path.join(scratchDir, 'entries.jsonl')) } catch { fs.copyFileSync(journal, path.join(scratchDir, 'entries.jsonl')) }
    }
    const replayStore = archive ? createReplayAnswerStore(archive) : null
    for (const rawId of wanted) {
      const id = Number(rawId)
      const result = { version: STRICT_REEXECUTION_VERSION }
      rows[String(id)] = result
      let row = null
      try {
        row = JSON.parse(fs.readFileSync(path.join(progress, `probe-${id}.json`), 'utf8'))
      } catch (error) {
        result.error = `probe_unreadable:${String(error?.message || error).slice(0, 120)}`
        continue
      }
      if (!strictRowReexecutable(row)) {
        result.skipped = 'not_reexecutable'
        continue
      }
      if (!replayStore) {
        result.error = archiveError
        continue
      }
      const entry = mediaById.get(id)
      if (!entry) {
        result.error = 'library_entry_missing'
        continue
      }
      try {
        setStrictRuntimeClock(row.strictReplay.runtimeClock)
        replayStore.beginRow(row)
        useStrictAnswerStore(replayStore, null)
        const replayed = await probeEntryStrictAutograb(entry, {
          resolveMedia,
          aliasOwnership,
          progressDir: scratchDir,
          runManifestFingerprint: row.runManifestFingerprint ?? null
        })
        result.summary = strictReexecutionSummary(replayed)
        result.misses = replayStore.takeMisses()
        result.relations = replayed.strictReplay?.runtimeCache?.relations?.mode ?? null
      } catch (error) {
        result.error = String(error?.message || error).slice(0, 300)
        result.misses = replayStore.takeMisses()
      }
      console.log(`REEXECUTED ${id} ${result.error ? `error=${result.error}` : `misses=${result.misses.length} status=${result.summary.status}`}`)
    }
  } finally {
    // Only the scratch directory this call created: links and the probe's own writes.
    fs.rmSync(scratchDir, { recursive: true, force: true })
  }
  const body = JSON.stringify({ version: STRICT_REEXECUTION_VERSION, rows }, null, 2)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  const staged = `${out}.${process.pid}.partial`
  fs.writeFileSync(staged, body)
  fs.renameSync(staged, out)
  return rows
}

/**
 * A strict probe (and its offline re-execution) runs without the app's outage monitor: the
 * resolve hook serves the always-online stub for common/modules/networking.js
 * (scripts/benchmark-stubs/networking.mjs; shiru-node-env.mjs turns it on for this script). With
 * the real monitor, a failed ping at process start makes every offline-gated lookup (SeaDex)
 * return empty without a request, so a row's pool would depend on it. Refuse to probe without it.
 */
async function assertBenchmarkNetworking () {
  const networking = await import('../../common/modules/networking.js')
  if (networking.BENCHMARK_NETWORKING_STUB !== true) {
    throw new Error('strict probes need the benchmark networking stub: run this script itself under ' +
      'node --import ./scripts/shiru-node-hooks.mjs (or set SHIRU_BENCHMARK_NETWORKING_STUB=1)')
  }
}

async function main () {
  installTrackerAbortGuard()
  const args = parseArgs(process.argv.slice(2))
  // v84: only a probe run asks ameNZB; selftests and the offline re-execution (`--strict-replay-probes`) never spend the account's calls.
  strictAmenzbLive = !args.strictReplayOut && !!(args.probeAll || args.probeBatch > 0 || args.probeNext || args.probeId || args.probeIds || args.certifiedProbeIds)
  if (args.strictReplayOut) {
    if (!args.progress || !args.library) throw new Error('--strict-replay-probes needs --progress and --library')
    const raw = args.replayIds == null ? null
      : (fs.existsSync(args.replayIds) ? fs.readFileSync(args.replayIds, 'utf8') : args.replayIds)
    const ids = raw == null ? null : [...new Set(raw.split(/[\s,[\]]+/).map(Number).filter(n => Number.isSafeInteger(n) && n > 0))]
    await strictReplayProbes({ progress: args.progress, library: args.library, out: args.strictReplayOut, ids, scratch: args.replayScratch })
    return
  }
  if (args.metadataResolverSelftest) {
    await metadataResolverSelftest()
    return
  }
  if (args.verifiedSelectionSelftest) {
    await verifiedSelectionHarnessSelftest()
    return
  }
  if (args.strictRuntimeCacheSelftest) {
    await strictRuntimeCacheSelftest()
    return
  }
  if (args.certifiedLibrarySelftest) {
    benchmarkSourceStatSealSelftest()
    await certifiedLibrarySelftest()
    return
  }
  // A launcher calls this standalone before it opens a watcher or grants --reset authority.
  // Keep it side-effect free so a stale/legacy library cannot archive a resumable corpus just
  // before the strict runner correctly discovers that it is unfit for certification.
  if (args.validateCertifiedLibrary) {
    const validationLibrary = loadLibrary(args.library)
    const workload = scopedBenchmarkLibrary(args.library, validationLibrary, args.targetFormat)
    console.log(JSON.stringify({ ...certifiedLibrarySummary(validationLibrary, {
      requireMalUniverse: args.requireMalUniverse
    }), workloadEntries: workload.entries.length, targetFormat: args.targetFormat }))
    return
  }
  // Resolve a default year-export directory before taking the lock. All later state writes
  // must be covered by the lock that names their real directory.
  const yearCoverage = resolveYearCoveragePaths(args)
  if (args.probeAll || args.probeBatch > 0 || args.certifiedProbeIds) {
    // Defense in depth for callers that do not use the PowerShell launchers: schema/input
    // validation must precede reset/archive as well as manifest creation later in the run.
    certifiedLibrarySummary(loadLibrary(args.library), { requireMalUniverse: args.requireMalUniverse })
    scopedBenchmarkLibrary(args.library, loadLibrary(args.library), args.targetFormat)
    if (args.certifiedProbeIds) {
      const library = loadLibrary(args.library)
      if (loadBenchmarkSubset(args.library, library)) throw new Error('targeted_scope_requires_full_library')
      readTargetedScope(args.certifiedProbeIds, args.library, library)
    }
  }
  assertBenchmarkLaunchLease(args.progress)
  const laneWorker = isLaneWorker()
  if (laneWorker) {
    if (args.lanes < 2 || args.reset || args.status) throw new Error('lane worker started outside a lanes scan')
    assertLaneWorkerLease(args.progress, process.env[LANE_LOCK_TOKEN_ENV])
  }
  // Speed pass S2: a child of a multi-process run probes its shard under its coordinator's lock.
  const processWorker = isProcessWorker()
  const processCoordinator = args.processes > 1 && !processWorker
  if (processWorker) {
    if (args.processes < 2 || args.reset || args.status) throw new Error('process worker started outside a multi-process scan')
    assertLaneWorkerLease(args.progress, process.env[PROCESS_LOCK_TOKEN_ENV])
    // A coordinator that goes away cannot record this child's rows: its traffic reaches its ledger, then it exits.
    startProcessWorker({ onOrphaned: () => { try { strictEgress?.persistTrafficSync() } catch (_) {} } })
  }
  // A lane worker runs under its coordinator's lock (benchmark-lanes.mjs), and so does a process worker.
  const benchmarkLock = laneWorker || processWorker
    ? { token: null, release () {} }
    : acquireStrictBenchmarkLock(args.progress, {
        command: process.argv.slice(2).join(' ')
      })
  const releaseBenchmarkLockOnSignal = () => {
    // C2: the pool's traffic so far reaches the ledger before the process goes (its `finally` never runs).
    try { strictEgress?.persistTrafficSync() } catch (_) {}
    benchmarkLock.release()
    process.exit(130)
  }
  process.once('SIGINT', releaseBenchmarkLockOnSignal)
  process.once('SIGTERM', releaseBenchmarkLockOnSignal)
  // S2: what a process worker reports to its coordinator when it is done.
  let processWorkerSummary = {}
  try {

  const filenameIssues = probeFilenameIssues(args.progress)
  if (filenameIssues.length && !args.reset) {
    throw new Error(
      `Non-canonical or duplicate numeric probe artifacts found (${filenameIssues.slice(0, 6).join(', ')}). ` +
      'Use --reset to archive the contaminated checkpoint before continuing.'
    )
  }

  if (args.reset) {
    // Archive rather than leave behind: stale probe-*.json from an earlier run look
    // identical to fresh ones, and analysis scripts silently read the wrong numbers.
    try {
      const stale = fs.readdirSync(args.progress).filter((f) => numericProbeFilename(f) != null)
      // Raw `.torrent` evidence belongs to the exact probe set it authenticated. Leaving it
      // in place after --reset is not a correctness hole (the raw-byte hash still has to
      // match), but it obscures provenance and can make a later audit look like one run.
      const evidenceDirs = [
        'selected-torrent-metadata',
        'selected-torrent-metadata-index',
        TORRENT_MANIFEST_CACHE_DIRECTORY,
        'evidence',
        // The response store holds this run's answers; a reset run starts with none.
        RESPONSE_STORE_DIRECTORY
      ]
        .filter((name) => fs.existsSync(path.join(args.progress, name)))
      if (stale.length || evidenceDirs.length) {
        const dir = path.join(args.progress, 'archive-' + new Date().toISOString().replace(/[:.]/g, '-'))
        fs.mkdirSync(dir, { recursive: true })
        for (const f of stale) fs.renameSync(path.join(args.progress, f), path.join(dir, f))
        for (const name of evidenceDirs) fs.renameSync(path.join(args.progress, name), path.join(dir, name))
        console.log(`Archived ${stale.length} probe files and ${evidenceDirs.length} evidence directories -> ${path.basename(dir)}`)
      }
    } catch (e) {
      // A partial archive makes a later report indistinguishable from a blended old/new
      // corpus. Stop before deleting derived views or launching a new run.
      throw new Error('probe archive failed: ' + String(e?.message || e))
    }
    // These are derived views of the archived probe set. Leaving one behind is enough for a
    // dashboard or report to blend the old run into the new one. `probe-all.log` is omitted
    // deliberately: the PowerShell launcher owns and may currently have that append-only
    // transcript open while this child performs the reset.
    for (const file of [
      'catalog.json', 'entries.jsonl', 'benchmark-manifest.json', 'probe-index.json',
      'stats.jsonl', 'stats-latest.json', 'live-now.json', 'PROGRESS.md',
      // A prior READY report beside a reset / partial probe corpus is worse than no report:
      // it looks current in the launcher directory even though its evidence was archived.
      'benchmark-verification-report.json'
    ]) {
      const target = path.join(args.progress, file)
      if (fs.existsSync(target)) fs.unlinkSync(target)
    }
    for (const f of fs.readdirSync(args.progress)) {
      if (numericProbeFilename(f) != null || f === 'live-verify.json') {
        fs.unlinkSync(path.join(args.progress, f))
      }
    }
    console.log(`Reset audit state under ${args.progress}`)
    if (!args.export && !args.probeAll && !args.probeBatch && !args.probeNext && !args.probeId && !args.probeIds && !args.certifiedProbeIds && !args.status) {
      return
    }
  }

  if (args.export) {
    const token = readToken()
    const lib = await exportLibrary(token, args.library, { user: args.user, allFormats: args.allFormats })
    const catalog = loadCatalog(args.progress)
    writeProgressMd(args.progress, lib, catalog)
    // Match --export-years: allow --probe-all / batch / id flags to continue in the same process.
    if (!args.probeAll && !args.probeBatch && !args.probeNext && !args.probeId && !args.probeIds) {
      return
    }
  }

  if (args.exportYears) {
    const { range, automaticDirectory } = yearCoverage || resolveYearCoveragePaths(args)
    if (automaticDirectory) {
      console.log(`Using year-coverage progress dir → ${args.progress}`)
    }
    const token = readToken()
    const lib = await exportYearRange(token, args.library, {
      startYear: range.start,
      endYear: range.end,
      allFormats: args.allFormats,
      nonTv: args.nonTv,
      includeMusic: args.includeMusic
    })
    const catalog = loadCatalog(args.progress)
    writeProgressMd(args.progress, lib, catalog)
    if (!args.probeAll && !args.probeBatch && !args.probeNext && !args.probeId && !args.probeIds) {
      return
    }
  }

  if (args.status) {
    const lib = loadLibrary(args.library)
    const workload = scopedBenchmarkLibrary(args.library, lib, args.targetFormat)
    const catalog = loadCatalog(args.progress)
    reconcileProbeCheckpoints(args.progress, lib, catalog, readRunManifest(args.progress))
    writeProgressMd(args.progress, workload, catalog)
    const pending = workload.entries.filter((e) => !entryTerminal(catalog.entries[String(e.id)])).length
    console.log(`total=${workload.entries.length} pending=${pending} terminal=${workload.entries.length - pending}`)
    return
  }

  const lib = loadLibrary(args.library)
  const catalog = loadCatalog(args.progress)
  const pinnedClock = installPinnedRuntimeClock(args)
  const runManifest = prepareCertifiedRunManifest(args, lib) || readRunManifest(args.progress)
  if (runManifest?.targetedScope) {
    if (!args.certifiedProbeIds) throw new Error('targeted_scope_requires_explicit_selector')
    assertTargetedProbeIds(runManifest.targetedScope, fs.readdirSync(args.progress).map(file => numericProbeFilename(file)?.id).filter(id => id != null))
  }
  // A process worker never writes the derived views (its coordinator is their one writer).
  reconcileProbeCheckpoints(args.progress, lib, catalog, runManifest || readRunManifest(args.progress), { save: !processWorker })
  // R5: every answer a probe is served is kept in `<progress>/responses/` and asked for again
  // only when it is missing there (and, in pinned mode, from the --reuse-from store), so a
  // resumed or deferred row refetches nothing it was answered. The store's mode is fixed when it
  // is created (a lane coordinator creates it before forking); each probing process appends to
  // its own index and takes per-host politeness slots from the run's one pacer.
  if (!args.dry) {
    await assertBenchmarkNetworking()
    const storeOptions = { dir: path.join(args.progress, RESPONSE_STORE_DIRECTORY), reuseFrom: args.reuseFrom,
      maxResponseAgeMs: args.maxResponseAgeMs, runtimeClock: pinnedClock }
    const storeMeta = prepareResponseStore(storeOptions)
    // S2: a multi-process coordinator probes nothing itself: each child opens its own pool (its block).
    if ((args.egressPool || args.seadexWholeDb) && !processCoordinator) await openStrictEgress(args)
    // Fix pass 3: a live pass learns its egresses' exit addresses before the first show (never inside a
    // request that already holds a pacer slot); an egress not learned is taken out of service, and none
    // learned stops the pool. A pinned rerun (--reuse-from) is served from its store and sends nothing.
    if (strictEgress && !args.reuseFrom && !strictEgress.stopped) await strictEgress.learnExitAddresses()
    // Fix pass 3: load the WebTorrent runtime once before any show runs, so no row's dynamic import of it
    // races another module graph loading the same CommonJS dependency (a Node 22 ERR_INTERNAL_ASSERTION
    // crashed a probe process of the live arm at 4db23c8e). A failure here is retried by the first magnet.
    if (!processCoordinator) {
      try { await metadataOnlyWebTorrentRuntime() } catch (_) {}
    }
    if (processWorker) {
      // S2: this child's IPs are its own (paced here); the laptop's own IP is paced by the coordinator's one pacer.
      // A throttle another child saw holds this child's pooled queue too, and steps its S4 down once (no rotation).
      useStrictAnswerStore(openResponseStore({ ...storeOptions, lane: processWriterName() }),
        createProcessRunHostPacer(strictRunPacing(args), { pausedUntil: readHostPauses(storeOptions.dir) },
          { onRelayedThrottle: () => { strictEgress?.adaptive?.throttle() } }))
    } else if (!processCoordinator && (args.lanes <= 1 || laneWorker)) {
      // A host's Retry-After pause outlives the pass that saw it: the next pass waits it out too.
      const pacerOptions = laneWorker ? {} : {
        pausedUntil: readHostPauses(storeOptions.dir),
        onPause: (group, until) => writeHostPause(storeOptions.dir, group, until)
      }
      useStrictAnswerStore(openResponseStore({ ...storeOptions, lane: laneWriterName() }), createRunHostPacer(strictRunPacing(args), pacerOptions))
    }
    if (strictAnswerStore?.stats) {
      // Sized at start-up: a pass that runs out of heap names how much it held.
      const stats = strictAnswerStore.stats()
      console.log(`[responses] ${processWorker ? processWriterName() : laneWriterName()}: ${stats.entries} answers indexed`)
    }
    if (!laneWorker && !processWorker) {
      console.log(`[responses] ${storeMeta.mode} store ${storeOptions.dir}` +
        (storeMeta.reuseFrom ? ` reusing ${storeMeta.reuseFrom}${storeMeta.reuseNotBefore ? ` (answers since ${storeMeta.reuseNotBefore})` : ''}` : ''))
    }
  }
  // C1: from here every probe runs as its own show (scripts/strict-show-context.mjs); a call that
  // reaches the transport, fetch, localStorage, the settings store or a scoped cache outside one
  // is a bug and throws instead of using process state.
  forbidStandaloneStrictContext()
  const runSourceStatSeal = createBenchmarkSourceStatSeal(runManifest, args.library, args.certifiedProbeIds)
  const scopedLibrary = scopedBenchmarkLibrary(args.library, lib, args.targetFormat)
  // A targeted scope runs in library order (MAL rank on a top-N library), not in its sorted-ID
  // order: a 9,655-row full scope then measures the top ranks first, and an interrupted run
  // has a meaningful prefix. The scope's IDs were validated against the library above.
  const targetedIds = runManifest?.targetedScope ? new Set(runManifest.targetedScope.ids) : null
  const workload = targetedIds
    ? { ...scopedLibrary, entries: scopedLibrary.entries.filter(entry => targetedIds.has(entry.id)) }
    : scopedLibrary
  if (targetedIds && workload.entries.length !== targetedIds.size) throw new Error('targeted_scope_id_outside_library')
  // The end-of-run transient retry (scripts/strict-transient-retry.mjs): the one writer plans it once
  // and sets each planned row's first probe aside, so the scan below probes those rows again.
  if (args.transientRetry && !laneWorker && !processWorker) {
    const { plan, pending } = prepareTransientRetry({
      progress: args.progress,
      ids: workload.entries.map(entry => Number(entry.id)),
      readRow: id => readProbeCheckpoint(args.progress, id),
      reexecutable: strictRowReexecutable
    })
    reconcileProbeCheckpoints(args.progress, lib, catalog, runManifest || readRunManifest(args.progress))
    console.log(`[transient-retry] plan ${plan.createdAt}: ${plan.ids.length} miss row(s) whose magnet swarm did not answer; ${pending.length} to probe again`)
  }
  // Every process reads the plan: a planned row it probes is the retry (its stored silences asked again, its row labelled).
  const transientRetryPlan = args.dry ? null : readTransientRetryPlan(args.progress)
  const mediaById = new Map(lib.entries.map((e) => [Number(e.id), e]))
  const resolveMedia = (id) => mediaById.get(Number(id)) || null
  // The one ledger definition (`listAliasOwnershipIndex`): AniList titles and synonyms of
  // every library entry and of their relation nodes, as the app builds it over the user's
  // list and the report replays it. Each target looks its own titles up in it.
  const aliasOwnership = listAliasOwnershipIndex(lib.entries)
  let pendingDerivedViewUpdates = 0
  const flushDerivedViews = () => {
    saveCatalog(args.progress, catalog)
    writeProgressMd(args.progress, workload, catalog)
    pendingDerivedViewUpdates = 0
  }
  // Console-only tally of the latest binary verdict per entry this process printed; a
  // retried entry replaces its earlier RETRYING verdict instead of being counted twice.
  const printedVerdicts = new Map()
  const printedVerdictSummary = () => {
    const tally = emptyVerdictTally()
    for (const verdict of printedVerdicts.values()) addVerdict(tally, verdict)
    const s = tally.states
    return {
      line: `PASS=${s.PASS} NOT PASS=${s.NOT_PASS} UNREACHABLE=${s.UNREACHABLE} RETRYING=${s.RETRYING}`,
      headline: formatHeadline(verdictHeadline(tally), { compact: true, passNote: 'this process' })
    }
  }

  function recordSavedRow (result) {
    if (entryTerminal(result)) catalog.entries[String(result.id)] = compactCatalogRecord(result)
    else delete catalog.entries[String(result.id)]
    appendJsonl(args.progress, result)
    pendingDerivedViewUpdates++
    if (pendingDerivedViewUpdates >= DERIVED_VIEW_CHECKPOINT_EVERY) flushDerivedViews()
  }

  /**
   * @param {any} entry
   */
  async function probeAndSave (entry) {
    let result
    // A planned row is probed only as its retry: its first probe was set aside by the plan.
    const retryPlanned = transientRetryPlan?.rows?.[String(entry.id)] || null
    try {
      const checkpoint = readProbeCheckpoint(args.progress, entry.id)
      result = checkpoint?.status === RETRYABLE_METADATA_FAILURE_STATUS
        ? await retrySelectedMetadataCheckpoint(checkpoint, entry, {
            dry: args.dry,
            progressDir: args.progress,
            runManifestFingerprint: runManifest ? runManifest.fingerprint : null
          })
        : await probeEntry(entry, {
            dry: args.dry,
            resolveMedia,
            aliasOwnership,
            progressDir: args.progress,
            runManifestFingerprint: runManifest ? runManifest.fingerprint : null,
            transientRetry: !!retryPlanned
          })
      if (retryPlanned) result.transientRetry = transientRetryLabel(retryPlanned)
    } catch (error) {
      if (error instanceof RetryableUpstreamError) {
        console.log(`RETRYABLE_PROBE id=${Number(entry.id)} status=${RETRYABLE_SOURCE_FAILURE_STATUS}`)
      }
      throw error
    }
    assertBenchmarkSourceStatSealStillCurrent(runSourceStatSeal)
    if (runManifest?.fingerprint) result.runManifestFingerprint = runManifest.fingerprint
    // The per-entry artifact is the resume checkpoint and the report's evidence. Publish it
    // atomically before touching either derived catalog view, so a crash can never advance
    // the resume cursor past a missing probe file.
    writeProbeCheckpoint(args.progress, entry.id, result)
    // A lane worker hands the row to its coordinator, the only writer of the derived views.
    if (laneWorker) sendLaneRow(result)
    else if (processWorker) sendProcessRow(result)
    else recordSavedRow(result)
    const gate = classifyProbeGates(result)
    console.log(`\nSaved probe-${entry.id}.json · status=${result.status} miss=${result.missClass}`)
    printedVerdicts.set(Number(result.id), gate.verdict)
    // One verdict line (RESULT <id> PASS | NOT PASS reason=<code> | <label> | UNREACHABLE … |
    // RETRYING …), then the gate diagnostics on their own line for the full log.
    console.log(formatResultLine(result.id, gate.verdict))
    console.log(
      `  gates outcome=${gate.outcome} ` +
      `accept=${gate.accept} pick=${gate.pick} listing=${gate.title === 'unproven' ? 'inconclusive' : gate.title} ` +
      `selected-file=${gate.files === 'pass' ? 'verified' : gate.files === 'unproven' ? 'inconclusive' : gate.files} ` +
      `why=${gate.why}`
    )
    return result
  }

  if (args.probeAll || args.probeBatch > 0 || args.certifiedProbeIds) {
    const completeScan = args.probeAll || !!args.certifiedProbeIds
    const limit = completeScan ? Infinity : args.probeBatch
    let done = 0
    let misses = 0
    let oks = 0
    const deferred = new Set()
    // S2 coordinator: the pool stop a child reported, and the children that crashed.
    let coordinatorStopped = null
    let crashedProcesses = []
    // S2: a process stopped on its own share (of the traffic cap, or of the IPs) while the run has more: resume (75).
    let processShareStopped = false
    const probeWithRetries = async (entry) => {
      let result
      for (let attempt = 1; attempt <= (completeScan ? 3 : 1); attempt++) {
        try {
          result = await probeAndSave(entry)
          if (!retryableProbeStatus(result)) break
        } catch (error) {
          if (!completeScan || !(error instanceof RetryableUpstreamError)) throw error
        }
        // The egress pool stopped the run (traffic cap): the row stays deferred for the resumed run.
        if (strictEgress?.stopped) break
        if (completeScan && attempt < 3) {
          console.log(`RETRYING #${entry.id} in ${attempt * 15}s | evidence unavailable | attempt ${attempt + 1}/3`)
          await sleep(attempt * 15000)
        }
      }
      return result
    }
    if (laneWorker) {
      // Probe whatever the coordinator hands out; it keeps the tallies and derived views.
      const byId = new Map(workload.entries.map((e) => [Number(e.id), e]))
      for (let id = await nextLaneEntryId(); id != null; id = await nextLaneEntryId()) {
        const entry = byId.get(id)
        if (!entry) throw new Error(`lane worker got an id outside the workload: ${id}`)
        await probeWithRetries(entry)
        await reportLaneResult(id)
      }
      assertRunManifestStillCurrent(runManifest, args, lib)
      finishLaneWorker()
      return
    }
    // One finished entry (after its retries): the same accounting for a serial scan and for
    // a lanes coordinator. Returns an exit code when the scan must stop here.
    const accountEntry = (entry, result) => {
      done++
      if (completeScan && (!result || retryableProbeStatus(result))) {
        deferred.add(Number(entry.id))
        misses++
        // Every attempt threw before a checkpoint was saved, so probeAndSave recorded no
        // verdict. The entry is still reachable and not PASS: count it as RETRYING, or the
        // "Probe complete" headline would leave it out of reachable and inflate the %.
        if (!result) printedVerdicts.set(Number(entry.id), retryingVerdict('source_timeout'))
        flushDerivedViews()
        console.log(`RETRYING #${entry.id} | deferred after 3 attempts; checkpoint remains pending; continuing catalog`)
        return null
      }
      if (retryableProbeStatus(result)) {
        console.log(`RETRYABLE_PROBE id=${result.id} status=${result.status}`)
        console.log(`  (retry later) ${result.missClass} for id=${result.id}; checkpoint remains pending`)
        flushDerivedViews()
        assertRunManifestStillCurrent(runManifest, args, lib)
        return 75
      }
      if (result.status === 'ok' || result.status === 'not_yet_released' || result.status === 'cancelled' || result.status === 'unsupported_format_music') {
        oks++
        return null
      }
      misses++
      // --probe-all continues through misses (full library test). Batch stops.
      if (!completeScan) {
        flushDerivedViews()
        console.log(`\nBatch stopped on miss id=${result.id} class=${result.missClass}`)
        assertRunManifestStillCurrent(runManifest, args, lib)
        return 2
      }
      console.log(`  (continue) miss tally=${misses} ok=${oks} done=${done}`)
      return null
    }
    if (args.lanes > 1) {
      // benchmark-lanes.mjs: workers probe, this process keeps every tally and derived view.
      // nextPending's order, all at once: every non-terminal entry in workload order.
      const order = workload.entries.filter((e) => !entryTerminal(catalog.entries[String(e.id)])).map((e) => Number(e.id))
      const byId = new Map(workload.entries.map((e) => [Number(e.id), e]))
      // Only what the accounting reads (a full row is ~0.65 MB), dropped once its entry is accounted.
      const lastRow = new Map()
      let stopCode = null
      console.log(`[lanes] ${args.lanes} workers over ${order.length} pending entries; one search cascade at a time`)
      const { failed } = await runProbeLanes({
        lanes: args.lanes,
        ids: order,
        lockToken: benchmarkLock.token,
        onRow: (row) => {
          lastRow.set(Number(row.id), accountedRow(row))
          recordSavedRow(row)
          printedVerdicts.set(Number(row.id), classifyProbeGates(row).verdict)
        },
        onResult: (id) => {
          // The row its last attempt saved (null when every attempt threw first), as the
          // serial loop's `result`.
          const code = accountEntry(byId.get(id), lastRow.get(id) ?? null)
          if (!entryTerminal(lastRow.get(id))) lastRow.delete(id)
          if (code != null && stopCode == null) stopCode = code
          return code != null
        },
        // The corpus's relations artifact is captured by its first terminal row; until then
        // only one row is in flight, exactly as in a serial scan.
        holdUntil: (id) => entryTerminal(lastRow.get(id)),
        ...(args.dry ? {} : {
          hostPausedUntil: readHostPauses(path.join(args.progress, RESPONSE_STORE_DIRECTORY)),
          onHostPause: (group, until) => writeHostPause(path.join(args.progress, RESPONSE_STORE_DIRECTORY), group, until)
        })
      })
      if (failed) {
        flushDerivedViews()
        throw new Error(`probe lane ${failed.lane} exited with ${failed.signal || `code ${failed.code}`}`)
      }
      if (stopCode != null) {
        process.exitCode = stopCode
        return
      }
      if (deferred.size) console.log(`Scan finished; ${deferred.size} entries deferred with unresolved evidence.`)
      else if (nextPending(workload, catalog)) throw new Error('lanes finished with pending entries left')
      else console.log('All entries terminal.')
    } else if (processCoordinator) {
      // Speed pass S2 (benchmark-processes.mjs): P children, each a full engine over its own shard of the
      // pending rows (position i of this order goes to process i mod P) and its own block of egress IPs.
      // This process keeps every tally and derived view, and the one pacer of the laptop's own IP.
      const order = workload.entries.filter((e) => !entryTerminal(catalog.entries[String(e.id)])).map((e) => Number(e.id))
      const byId = new Map(workload.entries.map((e) => [Number(e.id), e]))
      // Only what the accounting reads (a full row is ~0.65 MB), dropped once its entry is accounted.
      const lastRow = new Map()
      const plan = await planProcessEgress(args)
      let runTrafficBytes = null
      try {
        if (plan.remainingBytes != null && plan.remainingBytes <= 0) {
          coordinatorStopped = 'EGRESS_TRAFFIC_CAP'
          console.log(`[egress] the run's traffic cap is already used up (${(plan.usedBytes / 1e6).toFixed(1)} MB): no process was started`)
        } else {
          const storeDir = path.join(args.progress, RESPONSE_STORE_DIRECTORY)
          console.log(`[processes] ${args.processes} processes, each up to ${args.concurrency} show(s) at once, over ${order.length} pending entries` +
            (plan.blocks.length ? `; egress blocks ${plan.blocks.map(block => `dc-${block[0]}..dc-${block.at(-1)} (${block.length})`).join(', ')}` : ''))
          const { failures, summaries } = await runProbeProcesses({
            processes: args.processes,
            shards: splitProcessShards(order, args.processes),
            lockToken: benchmarkLock.token,
            envFor: plan.envFor,
            hostPacing: strictRunPacing(args),
            hostPausedUntil: readHostPauses(storeDir),
            onHostPause: (group, until) => writeHostPause(storeDir, group, until),
            onRow: (row) => {
              lastRow.set(Number(row.id), accountedRow(row))
              recordSavedRow(row)
              printedVerdicts.set(Number(row.id), classifyProbeGates(row).verdict)
            },
            // The row its last attempt saved (null when every attempt threw first), as the serial loop's `result`.
            onResult: (id) => {
              accountEntry(byId.get(id), lastRow.get(id) ?? null)
              lastRow.delete(id)
            }
          })
          crashedProcesses = failures
          if (args.seadexWholeDb) foldSeadexListingTraces((await import('./strict-seadex-database.mjs')).mergeSeadexListingTraces, args.progress)
          coordinatorStopped = summaries.find(summary => summary?.stopped)?.stopped ?? null
          // Every process's own pool ran out of IPs: the run's whole block is retired (exit 76). One block
          // alone is not the run's: the next pass leases a fresh block (exit 75, below).
          if (coordinatorStopped === 'EGRESS_POOL_EXHAUSTED' && !summaries.every(summary => summary?.stopped === 'EGRESS_POOL_EXHAUSTED')) {
            console.log(`[egress] a process ran out of live IPs in its own block; the next pass leases a fresh block`)
            coordinatorStopped = null
            processShareStopped = true
          }
          summaries.forEach((summary, index) => {
            if (summary?.resources) console.log(`[processes] process ${index}: ${formatProcessResources(summary.resources)}`)
          })
        }
      } finally {
        plan.release()
        if (args.egressPool) {
          try {
            const { mergeProcessTrafficLedgers } = await import('./strict-egress.mjs')
            const { totalWireBytes } = mergeProcessTrafficLedgers(args.progress, { capBytes: args.egressTrafficCapMb * 1000 * 1000 })
            runTrafficBytes = totalWireBytes
            console.log(`[egress] run total ${(totalWireBytes / 1e6).toFixed(2)} / ${args.egressTrafficCapMb} MB through the pool (every process's ledger folded in)`)
          } catch (error) {
            console.warn(`[egress] child ledgers not folded (the next pass folds them): ${String(error?.code || error?.message || error).slice(0, 160)}`)
          }
        }
      }
      // A process stops at its SHARE of the remaining cap (planProcessEgress); the run's cap is reached only when
      // the folded run total is (or what is left could not carry another process's row). Otherwise this pass
      // exits 75 (resume: the next pass splits what is left again), never 76 with "raise the cap".
      if (coordinatorStopped === 'EGRESS_TRAFFIC_CAP' && runTrafficBytes != null) {
        const capBytes = args.egressTrafficCapMb * 1000 * 1000
        if (capBytes - runTrafficBytes >= args.processes * PROCESS_MIN_TRAFFIC_SHARE_BYTES) {
          console.log(`[egress] a process used its share of the traffic cap; the run has ${((capBytes - runTrafficBytes) / 1e6).toFixed(1)} MB left: ` +
            'resume the run (the next pass shares what is left)')
          coordinatorStopped = null
          processShareStopped = true
        }
      }
      if (crashedProcesses.length) {
        console.log(`[processes] ${crashedProcesses.length} process(es) crashed (${crashedProcesses.map(row => `process ${row.index}: ${row.signal || `code ${row.code}`}`).join('; ')}); ` +
          'every finished row is checkpointed: the next pass resumes the rows still pending')
      } else if (coordinatorStopped) {
        console.log(`[egress] the pool stopped the scan (${coordinatorStopped}): rows not finished stay pending. Resume the run (a higher --egress-traffic-cap-mb for the traffic cap).`)
      } else if (processShareStopped) {
        console.log('[processes] a process stopped on its own share; the next pass resumes the rows still pending')
      } else if (deferred.size) console.log(`Scan finished; ${deferred.size} entries deferred with unresolved evidence.`)
      else if (nextPending(workload, catalog)) console.log('Processes finished with pending entries left; the next pass resumes them.')
      else console.log('All entries terminal.')
    } else {
      // One engine (C1): up to `--concurrency` shows in flight in this process, each in its own
      // context; 1 is the serial scan. Entries start in nextPending's order. Until one row of
      // this scan is terminal only one is in flight, so the corpus's pinned relations artifact is
      // captured by exactly one row, as in a serial scan and in lanes.
      // S2: a process worker runs the same scheduler over its own shard (in the run's order); process 0
      // is the one that starts alone, the others start once the coordinator releases them.
      const concurrency = args.concurrency
      if (concurrency > 1) console.log(`[concurrency] up to ${concurrency} shows at once in ${processWorker ? `process ${processWorkerIndex()}` : 'one process'}`)
      const inFlight = new Map()
      let released = concurrency <= 1
      let stopCode = null
      let failure = null
      let scanEnded = false
      let sentTerminal = false
      let leading = false
      let nextEntry = (exclude) => nextPending(workload, catalog, exclude)
      if (processWorker) {
        const byId = new Map(workload.entries.map((e) => [Number(e.id), e]))
        const shard = (await receiveProcessShard()).map((id) => {
          const entry = byId.get(id)
          if (!entry) throw new Error(`process worker got an id outside the workload: ${id}`)
          return entry
        })
        console.log(`[processes] process ${processWorkerIndex()}: ${shard.length} entries in its shard`)
        let cursor = 0
        nextEntry = () => cursor < shard.length ? shard[cursor++] : null
        // The coordinator's answer: lead (one show in flight until this process's first terminal row, which
        // releases the others; process 0 first, then whoever the lead passes to) or run at full width.
        const { lead } = await awaitProcessRelease()
        leading = lead
        released = !lead || concurrency <= 1
        if (lead && processWorkerIndex() > 0) console.log(`[processes] process ${processWorkerIndex()} leads: one show in flight until its first terminal row`)
      }
      // S4: the shows kept in flight follow the share of the pool's IPs in use (all of them unless nyaa throttles).
      const showLimit = () => {
        const adaptive = strictEgress?.adaptive
        return adaptive ? Math.max(1, Math.ceil(concurrency * adaptive.activeFraction)) : concurrency
      }
      let wakeScan = null
      const offAdaptive = strictEgress?.adaptive?.onChange(() => {
        console.log(`[egress-adapt] shows in flight up to ${showLimit()} of ${concurrency}`)
        wakeScan?.()
      })
      const launch = (entry) => {
        const id = Number(entry.id)
        inFlight.set(id, probeWithRetries(entry).then(async (result) => {
          if (processWorker) {
            done++
            if (!sentTerminal && leading && entryTerminal(result)) {
              sentTerminal = true
              reportProcessTerminal(id)
            }
            await reportProcessResult(id, result ?? null)
            inFlight.delete(id)
            if (!released && entryTerminal(result)) released = true
            return
          }
          inFlight.delete(id)
          if (failure || stopCode != null) return
          const code = accountEntry(entry, result)
          if (code != null) stopCode = code
          if (!released && entryTerminal(result)) released = true
        }, (error) => {
          inFlight.delete(id)
          failure = failure || error
        }))
      }
      try {
        for (;;) {
          while (failure == null && stopCode == null && !scanEnded && done + inFlight.size < limit && !strictEgress?.stopped &&
            inFlight.size < (released ? showLimit() : 1)) {
            const entry = nextEntry(inFlight.size ? new Set([...deferred, ...inFlight.keys()]) : deferred)
            if (!entry) {
              scanEnded = inFlight.size === 0
              break
            }
            launch(entry)
          }
          if (!inFlight.size) break
          await Promise.race([...inFlight.values(), new Promise((resolve) => { wakeScan = resolve })])
          wakeScan = null
        }
      } finally {
        offAdaptive?.()
      }
      if (processWorker) {
        if (failure) throw failure
        if (strictEgress?.stopped) console.log(`[egress] the pool stopped process ${processWorkerIndex()} (${strictEgress.stopped.code}): no new show was started`)
        console.log(`[processes] process ${processWorkerIndex()} finished: ${done} entries probed`)
        assertRunManifestStillCurrent(runManifest, args, lib)
        processWorkerSummary = { stopped: strictEgress?.stopped?.code ?? null, entries: done }
        return
      }
      if (failure) {
        flushDerivedViews()
        throw failure
      }
      if (stopCode != null) {
        process.exitCode = stopCode
        return
      }
      if (strictEgress?.stopped) {
        console.log(`[egress] the pool stopped the scan (${strictEgress.stopped.code}): no new show was started; ` +
          `${deferred.size} in-flight entries deferred. Resume the run (a higher --egress-traffic-cap-mb for the traffic cap).`)
      } else if (done < limit) console.log(deferred.size ? `Scan finished; ${deferred.size} entries deferred with unresolved evidence.` : 'All entries terminal.')
    }
    flushDerivedViews()
    const verdictSummary = printedVerdictSummary()
    console.log(`\nProbe complete · probed ${done} ok=${oks} miss=${misses} · ${verdictSummary.line} deferred=${deferred.size}`)
    for (const headlineLine of verdictSummary.headline) console.log(`  ${headlineLine}`)
    assertRunManifestStillCurrent(runManifest, args, lib)
    const poolStopped = processCoordinator ? coordinatorStopped : strictEgress?.stopped?.code ?? null
    const unfinished = crashedProcesses.length > 0 || processShareStopped || (processCoordinator && !poolStopped && !deferred.size && !!nextPending(workload, catalog))
    if (args.certifiedProbeIds) assertTargetedProbeIds(runManifest.targetedScope,
      fs.readdirSync(args.progress).map(file => numericProbeFilename(file)?.id).filter(id => id != null),
      { requireComplete: deferred.size === 0 && !poolStopped && !unfinished })
    process.exitCode = poolStopped ? strictEgressStopExitCode : deferred.size > 0 || unfinished ? 75 : (misses > 0 ? 2 : 0)
    return
  }

  let entry = null
  if (args.probeIds) {
    // Re-probe a fixed set in one process - re-running a whole library to re-check a
    // few hundred known failures costs an hour of requests for no new information.
    const raw = fs.existsSync(args.probeIds)
      ? fs.readFileSync(args.probeIds, 'utf8')
      : args.probeIds
    const ids = [...new Set(raw.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0))]
    const targets = ids.map((id) => workload.entries.find((e) => e.id === id)).filter(Boolean)
    console.log(`Re-probing ${targets.length} of ${ids.length} requested ids`)
    let nowOk = 0
    let stillMissing = 0
    let retryableFailures = 0
    for (const target of targets) {
      const r = await probeAndSave(target)
      if (r.status === 'ok') nowOk++
      else {
        stillMissing++
        if (retryableProbeStatus(r)) retryableFailures++
      }
    }
    flushDerivedViews()
    const reprobeVerdicts = printedVerdictSummary()
    console.log(`
Re-probe complete - now ok=${nowOk} still-missing=${stillMissing} · ${reprobeVerdicts.line}`)
    for (const headlineLine of reprobeVerdicts.headline) console.log(`  ${headlineLine}`)
    assertRunManifestStillCurrent(runManifest, args, lib)
    process.exitCode = retryableFailures > 0 ? 75 : (stillMissing > 0 ? 2 : 0)
    return
  }

  if (args.probeId) {
    entry = workload.entries.find((e) => e.id === args.probeId)
    if (!entry) throw new Error(`id ${args.probeId} not in library`)
  } else if (args.probeNext) {
    entry = nextPending(workload, catalog)
    if (!entry) {
      console.log('All entries terminal.')
      writeProgressMd(args.progress, lib, catalog)
      return
    }
  } else {
    console.log('Usage: --export | --export-years <2020-now> | --reset | --probe-next | --probe-id <id> | --probe-batch <n> | --probe-all | --status | --validate-certified-library | --metadata-resolver-selftest | --strict-runtime-cache-selftest | --certified-library-selftest')
    return
  }

  const result = await probeAndSave(entry)
  flushDerivedViews()
  assertRunManifestStillCurrent(runManifest, args, lib)
  process.exitCode = retryableProbeStatus(result) ? 75 : (result.status === 'ok' ? 0 : 2)
  } finally {
    process.removeListener('SIGINT', releaseBenchmarkLockOnSignal)
    process.removeListener('SIGTERM', releaseBenchmarkLockOnSignal)
    await closeStrictEgress()
    benchmarkLock.release()
    // Speed pass S6: this process's CPU and memory (one line per process: coordinator, workers, single).
    if (args.probeAll || args.certifiedProbeIds) {
      const resources = processResources()
      const role = processWorker ? `process ${processWorkerIndex()}` : processCoordinator ? 'coordinator' : 'probe'
      console.log(`[resources] ${role} pid ${process.pid}: ${formatProcessResources(resources)}`)
      if (processWorker) await finishProcessWorker({ ...processWorkerSummary, resources })
    } else if (processWorker) await finishProcessWorker(processWorkerSummary)
  }
}

/** What a coordinator's accounting reads of a saved row (`accountEntry`, `entryTerminal`): never the whole row. */
function accountedRow (row) {
  return row == null ? null : { id: row.id, status: row.status, missClass: row.missClass ?? null }
}

/**
 * Below this much traffic cap left per process, a pass cannot carry another row (a row moves ~0.3 MB through
 * the pool, a heavy one a few MB): a process that stopped on its share then means the run's cap is reached.
 */
const PROCESS_MIN_TRAFFIC_SHARE_BYTES = 5 * 1000 * 1000

/** Wall time, CPU (user + system, and as a share of one core) and peak RSS of this process so far. */
function processResources () {
  const wallSeconds = process.uptime()
  const cpu = process.cpuUsage()
  const cpuSeconds = (cpu.user + cpu.system) / 1e6
  return { wallSeconds: Math.round(wallSeconds * 10) / 10, cpuUserSeconds: Math.round(cpu.user / 1e5) / 10, cpuSystemSeconds: Math.round(cpu.system / 1e5) / 10,
    cpuPercentOfOneCore: wallSeconds > 0 ? Math.round(1000 * cpuSeconds / wallSeconds) / 10 : null, maxRssMiB: Math.round(process.resourceUsage().maxRSS / 1024) }
}

/** @param {ReturnType<typeof processResources>} r */
function formatProcessResources (r) {
  return `wall ${r.wallSeconds} s, cpu ${r.cpuUserSeconds} s user + ${r.cpuSystemSeconds} s system (${r.cpuPercentOfOneCore} % of one core), peak RSS ${r.maxRssMiB} MiB`
}

/** Fold the per-process SeaDex listing traces into the run's (logged, never fatal: provenance only). */
function foldSeadexListingTraces (merge, progressDir) {
  try {
    const { merged } = merge(progressDir)
    if (merged) console.log(`[seadex] folded ${merged} per-process listing trace(s) into the run's`)
  } catch (error) {
    console.warn(`[seadex] per-process listing traces not folded: ${String(error?.code || error?.message || error).slice(0, 120)}`)
  }
}
/** The probe's exit code when the egress pool stopped the scan (set by `openStrictEgress`). */
let strictEgressStopExitCode = 76

/**
 * S2/S3: a multi-process coordinator's egress plan. It leases the run's block of K ports (the next free
 * block, or the explicit `--egress-first-port` range) for its whole life, cuts it into one disjoint block
 * per child (each child checks its leases name this coordinator), and gives each child an equal share of
 * the traffic cap the run has left, after folding in any crashed pass's child ledgers (fail-closed).
 * Labels and numbers only reach the children (never a credential).
 * @param {ReturnType<typeof parseArgs>} args
 */
async function planProcessEgress (args) {
  if (!args.egressPool) return { blocks: [], remainingBytes: null, usedBytes: 0, release () {}, envFor: () => ({}) }
  const egressModule = await import('./strict-egress.mjs')
  const capBytes = args.egressTrafficCapMb * 1000 * 1000
  const { totalWireBytes, merged } = egressModule.mergeProcessTrafficLedgers(args.progress, { capBytes })
  if (merged) console.log(`[processes] folded ${merged} child traffic ledger(s) of an earlier pass into the run's ledger`)
  let leases = null
  let ports
  if (args.egressPool === 'decodo-dc') {
    const { egressPortRange } = await import('./egress-pool.mjs')
    const dir = egressModule.defaultEgressLeaseDir()
    leases = args.egressFirstPort != null
      ? egressModule.acquireEgressPortLeases({ dir, ports: Array.from({ length: args.egressSize }, (_, index) => args.egressFirstPort + index) })
      : egressModule.allocateEgressPortBlock({ dir, size: args.egressSize, range: egressPortRange() })
    ports = [...leases.ports]
  } else {
    const first = args.egressFirstPort ?? 10001
    ports = Array.from({ length: args.egressSize }, (_, index) => first + index)
  }
  const blocks = splitProcessPorts(ports, args.processes)
  const remainingBytes = capBytes - totalWireBytes
  const share = Math.max(1, Math.floor(remainingBytes / args.processes))
  return {
    blocks,
    remainingBytes,
    usedBytes: totalWireBytes,
    release: () => leases?.release(),
    envFor: (index) => ({ [PROCESS_EGRESS_ENV]: JSON.stringify({ ports: blocks[index], leaseToken: leases?.token ?? null,
      trafficCapBytes: share, runCapBytes: capBytes }) })
  }
}

/**
 * The run's politeness (R5): one show at a time keeps today's (nyaa); several shows (C1) or processes
 * (S2) also bound Anime Tosho's feed and cap every direct host (S5, `STRICT_DIRECT_HOST_CAPS`); over the
 * egress pool (C2) nyaa and the feed are budgeted per IP, and nyaa's starts across every IP of the run are
 * capped at `--egress-nyaa-rate` per second (split over the P processes). @param {ReturnType<typeof parseArgs>} args
 */
function strictRunPacing (args) {
  if (args.egressPool) return strictEgressHostPacing({ processes: args.processes, nyaaStartsPerSecond: args.egressNyaaRate })
  if (args.concurrency > 1 || args.processes > 1) return STRICT_CONCURRENT_HOST_PACING
  return undefined
}

/**
 * C2 (`--egress-pool`, `--seadex-whole-db`): open the run's egress pool, the cross-run torrent store
 * and the whole SeaDex listing before any show transport is created. Benchmark only.
 * @param {ReturnType<typeof parseArgs>} args
 */
async function openStrictEgress (args) {
  if (STRICT_REPLAY_PROCESS) throw new Error('strict_egress_in_replay_process')
  if (args.egressPool) {
    const egressModule = await import('./strict-egress.mjs')
    strictEgressStopExitCode = egressModule.STRICT_EGRESS_STOP_EXIT_CODE
    const capBytes = args.egressTrafficCapMb * 1000 * 1000
    // The run's ledger (<progress>/egress-traffic.json) is read fail-closed and persisted as the
    // meter grows, so a pass that dies without its `finally` still counts toward the cap; a real
    // pool also leases its ports machine-wide (one pooled run per IP on this machine).
    // S2: a child of a multi-process run takes the block its coordinator leased for it (checked, never
    // re-leased), its share of the run's remaining traffic cap and a ledger of its own, which the
    // coordinator folds into the run's. S3: any other run leases the next free block of K ports.
    const block = isProcessWorker() ? processWorkerEgress() : null
    if (isProcessWorker() && !block) throw new Error('process worker without its egress block')
    strictEgress = await egressModule.createStrictEgress({
      kind: args.egressPool, size: args.egressSize,
      ...(block ? { ports: block.ports, ...(args.egressPool === 'decodo-dc' ? { heldLeases: { token: block.leaseToken, pid: process.ppid } } : {}),
        trafficLedgerFile: egressModule.processTrafficFile(processWorkerIndex()), trafficRunCapBytes: block.runCapBytes }
        : args.egressFirstPort != null ? { firstPort: args.egressFirstPort } : {}),
      trafficCapBytes: block ? block.trafficCapBytes : capBytes, trafficLedgerDir: args.progress,
      rawFetch: strictRawFetch, attemptTimeoutMs: SERVED_RETRY_POLICY.attemptTimeoutMs,
      // S4 is on by default; SHIRU_EGRESS_ADAPTIVE=off keeps every IP active (the fake-network harness,
      // whose fault mix is far above any live baseline, uses it to exercise the full pool width).
      ...(String(process.env.SHIRU_EGRESS_ADAPTIVE || '').toLowerCase() === 'off' ? { adaptive: false } : {}),
      log: (line) => console.log(line)
    })
    strictTorrentCache = egressModule.createStrictTorrentCache(args.torrentStore ? { root: args.torrentStore } : {})
    const labels = strictEgress.labels
    const earlierBytes = strictEgress.ledger?.earlierBytes ?? 0
    const mb = bytes => (bytes / 1e6).toFixed(1)
    console.log(`[egress] ${args.egressPool}: ${labels.length} egress(es) ${labels[0]}..${labels.at(-1)} for nyaa, sukebei and feed.animetosho.net, ` +
      `each request on the IP that can start it soonest; ` +
      (block ? `this process's share of the traffic cap ${mb(block.trafficCapBytes)} MB (run cap ${args.egressTrafficCapMb} MB` :
        `traffic cap ${args.egressTrafficCapMb} MB (${mb(earlierBytes)} MB used by earlier passes`) +
      `${strictEgress.ledger?.interruptedPasses ? `, ${strictEgress.ledger.interruptedPasses} of them interrupted` : ''}); torrent store ${strictTorrentCache.root}`)
    // A run whose earlier passes used up the cap starts stopped: no show is launched (resumable).
    if (strictEgress.stopped) console.log(`[egress] the run's traffic cap is already used up (${mb(earlierBytes)} MB)`)
  }
  if (args.seadexWholeDb) {
    const { createTransportSeadexDatabase, appendSeadexListingTrace, mergeSeadexListingTraces } = await import('./strict-seadex-database.mjs')
    // The listing pages are served (retried until served) and stored like every answer, through a
    // transport of their own outside any show: a FRESH one per load, so a load whose page ran out
    // of patience fails only itself (its deferred out-of-run log is never reused) and the next
    // show's request starts a new load. The run's answer store and host pacer are the shows' own.
    // Each load's out-of-run trace is kept in <progress>/seadex-listing-trace.json.
    // S2: each process writes its own file (`seadex-listing-trace.proc-<n>.json`; no two writers of one file),
    // and the coordinator (or the next single-process pass) folds them into the run's.
    const processIndex = isProcessWorker() ? processWorkerIndex() : null
    if (processIndex == null) foldSeadexListingTraces(mergeSeadexListingTraces, args.progress)
    strictSeadexDatabase = createTransportSeadexDatabase({
      newTransport: () => createStrictShowTransport(),
      headers: { Accept: 'application/json', 'User-Agent': UA },
      onLoad: (load) => {
        try {
          appendSeadexListingTrace(args.progress, { endedAt: new Date().toISOString(), ok: load.ok, error: load.error, trace: load.trace },
            { processIndex })
        } catch (error) {
          console.warn(`[seadex] listing trace not written: ${String(error?.code || error?.message || error).slice(0, 120)}`)
        }
        if (!load.ok) console.log(`[seadex] whole listing load failed (${load.error}); the next show's request starts a new load`)
      }
    })
    console.log('[seadex] whole listing once per run (each show is answered from it)')
  }
}

/** Close this pass's pool: its summary goes into `<progress>/egress-traffic.json` (the ledger), and is printed. */
async function closeStrictEgress () {
  if (!strictEgress) return
  const egress = strictEgress
  strictEgress = null
  try {
    const extra = { torrentStore: strictTorrentCache?.summary() ?? null, seadexDatabase: strictSeadexDatabase?.summary() ?? null }
    const summary = { ...egress.summary(), ...extra }
    try {
      await egress.close(extra)
    } catch (error) {
      console.warn(`[egress] ledger not closed: ${String(error?.code || error?.message || error).slice(0, 120)}`)
    }
    const mb = bytes => (bytes / 1e6).toFixed(2)
    const meter = summary.meter
    console.log(`[egress] this pass ${mb(meter.thisPassWireBytes)} MB through the pool; run total ${mb(meter.totalWireBytes)} / ${mb(meter.capBytes)} MB` +
      `${summary.stopped ? ` (stopped: ${summary.stopped.code})` : ''}; retired: ${summary.retired.length ? summary.retired.join(', ') : 'none'}`)
    for (const [host, row] of Object.entries(meter.byHost)) console.log(`[egress]   ${host}: ${row.requests} requests, ${mb(row.wireBytes)} MB`)
    for (const row of summary.egresses) {
      const hosts = Object.entries(row.hosts).map(([host, lane]) => `${host} ${lane.started} (max ${lane.maxInFlightSeen} in flight, min gap ${lane.minStartGapSeenMs ?? '-'} ms)`).join('; ')
      if (row.attempts) console.log(`[egress]   ${row.egress}: ${row.attempts} attempts, ${mb(meter.byEgress[row.egress]?.wireBytes || 0)} MB; ${hosts}`)
    }
    if (summary.torrentStore) console.log(`[egress]   torrent store: ${summary.torrentStore.hits} of ${summary.torrentStore.lookups} lookups served, ${summary.torrentStore.remembered} kept`)
  } catch (error) {
    console.warn(`[egress] summary not printed: ${String(error?.code || error?.message || error).slice(0, 120)}`)
  }
}

/** The probe and its answer store, for scripts/strict-replay-selftest.mjs (no network: the test's own fetch). */
const strictReplaySelftestSeams = Object.freeze({ probeEntryStrictAutograb, useStrictAnswerStore, reuseSourceRuntimeClock,
  installPinnedRuntimeClock, strictRuntimeClockSnapshot, createStrictRuntimeClock, setStrictRuntimeClock,
  strictAnnounceScrape, strictMagnetManifest, transport: strictAutoGrabTransport,
  createMetadataResolverBudget, closeMetadataResolverBudget, waitWithinMetadataBudget, waitForTorrentMetadataSlot, withStrictProbeShow })

export { verifySelectedTorrentFiles, normalizeTorrentManifest, installTrackerAbortGuard, strictReplayProbes, strictReplaySelftestSeams }

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((e) => {
    console.error(e)
    process.exit(e instanceof RetryableUpstreamError ? 75 : 1)
  })
}
