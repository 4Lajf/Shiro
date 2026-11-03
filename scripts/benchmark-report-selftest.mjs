/**
 * Regression cover for the seasonal benchmark report's evidence checks.
 *
 * The matcher selftest proves the verifier's verdicts. Nothing proved that the report still
 * replays stored target/query/torrent evidence after matcher changes instead of discarding a
 * whole long-running corpus. This builds throwaway corpora under the OS temp directory and
 * asserts the reporter's answer; it never writes inside the repository.
 *
 * Usage: node scripts/benchmark-report-selftest.mjs
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { readTargetedScope } from './benchmark-targeted-scope.mjs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BENCHMARK_FILE_VERIFIER_VERSION,
  BENCHMARK_TORRENT_EVIDENCE_VERSION,
  BENCHMARK_VERIFIER_VERSION,
  aliasOwnersFor,
  benchmarkRelatedTitleSnapshot,
  listAliasOwnershipIndex,
  verifyBenchmarkCandidate,
  verifyBenchmarkTorrentManifest
} from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import {
  deliveryFileIndexHintsForCandidate,
  seasonalManifestDeliverySelection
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
  extrasParentMedia,
  mappedEpisodeFromMappings,
  priorPartOffset,
  resolveAbsoluteEpisodeForTarget,
  resolveExtrasParentSeasonHint,
  resolveSeasonHint,
  resolveTvSlotEpisodeForTarget
} from '../common/modules/seasonal/grab/episodeMapping.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'
import { CURATED_SIZE_REPLAY_SNAPSHOT_VERSION } from '../common/modules/seasonal/grab/curatedSize.js'
import {
  RELATIONS_REPLAY_SNAPSHOT_VERSION,
  relationsReplaySnapshotFromText
} from '../common/modules/seasonal/grab/relations.js'
import { writeRelationsArtifact } from '../.local/scripts/strict-relations-artifact.mjs'
import { strictSearchSourceHealth } from '../.local/scripts/strict-autograb-transport.mjs'
import { sourceDeliveryHealth } from '../electron/src/main/seasonal/providerHealth.js'
import { toTorrentFile } from 'parse-torrent'
import { OPENTRACKR_UDP_ENDPOINT, OPENTRACKR_SCRAPE_BUDGET_MS, OPENTRACKR_SCRAPE_VERSION } from '../common/modules/seasonal/grab/seederScrape.js'
import bencode from 'bencode'
import { CATALOG_REFERENCE_VERSION, ANIMETOSHO_CATALOG_REFERENCE_VERSION, animetoshoCatalogReferenceUrl } from '../common/modules/seasonal/grab/catalogReference.js'
import { DURATION_REFERENCE_VERSION, applyDurationVeto } from '../common/modules/seasonal/grab/durationVeto.js'
import { addCatalogAliases } from '../common/modules/seasonal/grab/catalogAliases.js'
import { createBenchmarkSubset } from './benchmark-scope.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const reportPath = process.env.SHIRU_REPORT_PATH ? path.resolve(process.env.SHIRU_REPORT_PATH) : path.join(here, 'seasonal-benchmark-report.mjs')
const STRICT_SCOPE = 'episode_one_catalog_stress_replay_v1'
const STRICT_POLICY_PROFILE = 'all_content_serial_picker_v1'
const STRICT_REPLAY_VERSION = 'strict-autograb-replay-v8'
const STRICT_TRANSPORT_VERSION = 'strict-autograb-transport-v8'
// Profile v9 (deletion safety) is recorded with transport v9, profile v10 (v9 without Tokyo
// Toshokan) with transport v10; every older profile with v8.
const V9_PROFILE = 'all_content_verified_selection_v9'
const V9_TRANSPORT_VERSION = 'strict-autograb-transport-v9'
const V10_PROFILE = 'all_content_verified_selection_v10'
const V10_TRANSPORT_VERSION = 'strict-autograb-transport-v10'
const transportVersionFor = profileVersion => profileVersion === V10_PROFILE ? V10_TRANSPORT_VERSION
  : profileVersion === V9_PROFILE ? V9_TRANSPORT_VERSION : STRICT_TRANSPORT_VERSION
const STRICT_SOURCE_HEALTH_VERSION = 'strict-search-source-health-v1'
const STRICT_RUNTIME_INPUTS_VERSION = 'strict_runtime_inputs_v2'
const STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES = 12 * 1024 * 1024
const LIBRARY_SCHEMA_VERSION = 'audit-library-v4-certified-mal-universe'
const TOP_MAL_LIBRARY_SCHEMA_VERSION = 'audit-library-v6-certified-mal-universe'
const CERTIFIED_MAL_RANKING_VERSION = 'mal-top-members-v4-first-seen-unique'
const CERTIFIED_MAL_RANKING_ORDER = 'mal_page_order_first_seen_unique'
const CERTIFIED_MAL_DEDUPLICATION_VERSION = 'mal-id-first-seen-v1'
const ANIZIP_MAPPINGS_ENDPOINT = 'https://api.ani.zip/mappings'
const ANIZIP_TARGET_MAPPING_FETCH_VERSION = 'ani-zip-target-mapping-fetch-v1'
const CERTIFIED_MAL_USER_LIST_VERSION = 'mal-user-list-v1'
const CERTIFIED_MAL_USER_LIST_SOURCE = 'myanimelist-load-json'
const CERTIFIED_MAL_USER_VIEWER_SOURCE = 'myanimelist+anizip+anilist'
const SELECTED_TORRENT_METADATA_VERSION = 'selected-torrent-metadata-v7'
/** Transport v9 runs record the v8 metadata resolver (Anime Tosho rows carry `nyaaUrl`). */
const V9_SELECTED_TORRENT_METADATA_VERSION = 'selected-torrent-metadata-v8'
const TORRENT_METADATA_RESOLVER_BUDGET_MS = 45_000

let passed = 0
const failures = []

function check (name, condition) {
  if (condition) passed++
  else failures.push(name)
  console.log(`  ${condition ? '✓' : '✗'} ${name}`)
}

function sha256 (value) {
  return createHash('sha256').update(value).digest('hex')
}

function targetMappingFetchReceipt (anilistId, mappings) {
  const bytes = Buffer.from(JSON.stringify(mappings))
  return {
    version: ANIZIP_TARGET_MAPPING_FETCH_VERSION,
    endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?anilist_id=${anilistId}`,
    anilistId,
    outcome: 'response',
    httpStatus: 200,
    attempts: 1,
    responseSha256: sha256(bytes),
    responseBytes: bytes.byteLength,
    parsedMappingSha256: sha256(JSON.stringify(mappings))
  }
}

function localDateFor (timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(timestamp))
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function fixtureRelationsSourceText () {
  const lines = []
  for (let id = 1; id <= 128; id++) {
    lines.push(`# Selftest relation ${id}`)
    lines.push(`${id}:${id}:${id}|1-1 -> ${id + 1000}:${id + 1000}:${id + 1000}|1-1`)
  }
  return `${lines.join('\n')}\n`
}

function strictPolicy (profileVersion = STRICT_POLICY_PROFILE) {
  // Every fixture profile predates v94 (`continuityOrder`) and the viewing rows (`viewingFactors`): it ran without the Fansub,
  // Surround, Uncensored, Chapters, Hardsub and Dub only weights, and the report's canonical policy for it
  // (`canonicalStrictAutograbPolicy(profileVersion)`) leaves them out.
  const { fansub, surround, uncensored, chapters, hardsub, dubOnly, ...weights } = DEFAULT_SEASONAL.sortEngine.weights
  const settings = JSON.parse(JSON.stringify({
    ...DEFAULT_SEASONAL,
    sortEngine: { ...DEFAULT_SEASONAL.sortEngine, weights },
    enabled: true,
    autoGrab: true,
    allowUntrustedDownloads: false,
    allowRemake: true,
    autoGrabSize: 'standard',
    groupPriority: 'equivalent',
    usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' }
  }))
  const policy = {
    mode: 'catalog_stress_picker_replay',
    profileVersion,
    workload: {
      kind: 'synthetic_catalog_stress',
      targetEpisode: 1,
      listState: 'planning_progress_zero',
      latestAired: 'declared_episode_count_or_one',
      queueEligibility: 'not_evaluated',
      cascade: 'serial_non_modal',
      content: 'all_including_hentai'
    },
    settings,
    globalSettings: {
      adult: 'hentai',
      torrentStreamedDownload: true,
      usenet: { enabled: false }
    },
    deliveryScope: 'fresh_isolated_streamed_stage_v1',
    ledger: 'neutral',
    groupAffinity: 'neutral',
    runtimeCache: 'per_entry_with_pinned_relations_raw_source_v2'
  }
  return { ...policy, policySha256: sha256(JSON.stringify(policy)) }
}

function fixtureRuntimeClock () {
  const airingEvaluatedAt = Date.parse('2026-09-01T00:00:00.000Z')
  const airingTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return {
    version: 'strict-runtime-clock-v1',
    airingEvaluatedAt,
    rankingNow: airingEvaluatedAt,
    airingTimeZone,
    airingLocalDate: localDateFor(airingEvaluatedAt, airingTimeZone),
    evaluationYear: Number(localDateFor(airingEvaluatedAt, airingTimeZone).slice(0, 4))
  }
}

function strictRunManifest (libraryPath, policy = strictPolicy(), runtimeClock = fixtureRuntimeClock()) {
  const librarySha256 = sha256(fs.readFileSync(libraryPath))
  const library = JSON.parse(fs.readFileSync(libraryPath, 'utf8'))
  const immutable = {
    version: 'benchmark-run-v9',
    scope: STRICT_SCOPE,
    strictAutograbProfileVersion: policy.profileVersion,
    strictAutograbReplayVersion: STRICT_REPLAY_VERSION,
    strictAutograbTransportVersion: transportVersionFor(policy.profileVersion),
    strictAutograbDeliveryScope: 'fresh_isolated_streamed_stage_v1',
    strictAutograbPolicy: policy,
    runtimeClock,
    targetBuilderVersion: 'audit-target-v57',
    targetEvidenceVersion: 'benchmark-target-evidence-v17',
    library: { sha256: librarySha256, entries: library.entries.length, schemaVersion: library.schemaVersion },
    // The ordinary report checks this source shape only with --require-current-source.
    sources: { cleanGitTree: true, gitHead: 'selftest', sourceTreeSha256: sha256('[]'), files: [], shortTitleYears: { present: false, path: '.local/downloads/cyndninja-coverage/short-title-years.json', sha256: null } },
    node: process.version
  }
  return { ...immutable, fingerprint: sha256(JSON.stringify(immutable)) }
}

function strictReplay (selection, candidatePool) {
  const startedAt = '2026-09-01T00:00:00.000Z'
  const endedAt = '2026-09-01T00:00:01.000Z'
  const responseBody = 'selftest-search-result'
  const responseSha256 = sha256(responseBody)
  const relationsBody = fixtureRelationsSourceText()
  const relationsSha256 = sha256(relationsBody)
  const attempt = {
    attempt: 1,
    maxAttempts: 1,
    startedAt,
    finishedAt: endedAt,
    durationMs: 1000,
    status: 200,
    byteLength: Buffer.byteLength(responseBody),
    sha256: responseSha256,
    ok: true,
    timeout: false,
    error: null,
    retryable: null,
    retryDelayMs: null
  }
  const replay = {
    version: STRICT_REPLAY_VERSION,
    runtimeClock: fixtureRuntimeClock(),
    targetMutations: [],
    // `attachStrictRuntimeArtifacts` fills the source-bound artifact receipt once the
    // enclosing row exists, so source tampering can be tested against an immutable file.
    runtimeCache: null,
    cascade: {
      modal: false,
      serial: true,
      candidatePoolVersion: 'strict-candidate-pool-v2',
      itemCount: candidatePool.length,
      candidatePoolCount: candidatePool.length,
      candidatePoolSha256: sha256(JSON.stringify(candidatePool)),
      candidatePool,
      debug: {
        serial: true,
        itemCount: candidatePool.length,
        hostsScheduled: ['nyaa'],
        hostsSkipped: [],
        waves: [],
        timings: [],
        timedOutHosts: [],
        queryHits: [],
        waveEGate: { policy: 'english_primary_final_picker_v1', pickable: true }
      },
      pick: selection.pick,
      skips: selection.skips
    },
    transport: {
      version: transportVersionFor(selection?.policy),
      runId: 'selftest-1',
      startedAt,
      endedAt,
      meta: { targetId: 1 },
      requestDeadlineMs: 15_000,
      maxResponseBytes: 4 * 1024 * 1024,
      runtimeInputs: {
        version: STRICT_RUNTIME_INPUTS_VERSION,
        maxResponseBytes: STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES,
        requestIds: [2],
        untracedFetches: 0
      },
      requests: [{
        id: 1,
        host: 'nyaa',
        method: 'GET',
        transportMethod: 'searchNyaa',
        url: 'https://nyaa.si/?page=rss&c=1_2&q=Example',
        request: { payload: { query: 'Example' }, options: {} },
        startedAt,
        finishedAt: endedAt,
        durationMs: 1000,
        status: attempt.status,
        byteLength: attempt.byteLength,
        sha256: attempt.sha256,
        parsedItemCount: 1,
        ok: attempt.ok,
        timeout: attempt.timeout,
        error: attempt.error,
        retryPolicy: { kind: 'no_retry', retries: 0, baseDelayMs: 0 },
        attemptCount: 1,
        attempts: [attempt]
      }, {
        id: 2,
        host: 'raw.githubusercontent.com',
        method: 'GET',
        transportMethod: 'globalFetch',
        source: 'cascade_runtime_input',
        runtimeInput: {
          kind: 'anime_relations',
          binding: 'strict_cascade_run',
          runId: 'selftest-1'
        },
        url: 'https://raw.githubusercontent.com/erengy/anime-relations/master/anime-relations.txt',
        request: { payload: { kind: 'anime_relations' }, options: {} },
        startedAt,
        finishedAt: endedAt,
        durationMs: 1000,
        status: 200,
        byteLength: Buffer.byteLength(relationsBody),
        sha256: relationsSha256,
        parsedItemCount: null,
        ok: true,
        timeout: false,
        error: null,
        retryPolicy: { kind: 'no_retry', retries: 0, baseDelayMs: 0 },
        attemptCount: 1,
        attempts: [{
          attempt: 1,
          maxAttempts: 1,
          startedAt,
          finishedAt: endedAt,
          durationMs: 1000,
          status: 200,
          byteLength: Buffer.byteLength(relationsBody),
          sha256: relationsSha256,
          ok: true,
          timeout: false,
          error: null,
          retryable: null,
          retryDelayMs: null
        }]
      }]
    }
  }
  replay.transport.sourceHealth = strictSearchSourceHealth(replay.transport)
  return replay
}

function attachStrictRuntimeArtifacts (row, dir, manifest) {
  const relationsRequest = row.strictReplay.transport.requests.find((request) => request?.runtimeInput?.kind === 'anime_relations')
  const rawSourceText = fixtureRelationsSourceText()
  const snapshot = relationsReplaySnapshotFromText(rawSourceText)
  if (!snapshot) throw new Error('selftest relations snapshot failed to parse')
  const source = {
    entryId: row.id,
    targetId: row.targetSnapshot.anilistId,
    runId: row.strictReplay.transport.runId,
    requestId: relationsRequest.id,
    runManifestFingerprint: manifest.fingerprint,
    benchmarkScope: STRICT_SCOPE,
    policySha256: row.benchmarkPolicy.policySha256,
    method: 'GET',
    responseSha256: relationsRequest.sha256,
    responseByteLength: relationsRequest.byteLength,
    url: relationsRequest.url
  }
  const artifactContext = {
    runManifestFingerprint: manifest.fingerprint,
    benchmarkScope: STRICT_SCOPE,
    policySha256: row.benchmarkPolicy.policySha256
  }
  const receipt = writeRelationsArtifact(dir, snapshot, rawSourceText, source, artifactContext)
  const curatedSnapshot = { version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION, entries: [] }
  row.strictReplay.runtimeCache = {
    version: 'strict-runtime-cache-v3',
    policy: 'per_entry_with_pinned_relations_raw_source_v2',
    isolation: 'per_entry',
    resets: [
      'host_breakers',
      'seadex_memory',
      'relations_memory_and_local_storage_then_pinned_snapshot',
      'curated_size_memory',
      'fansub_tier_committed_seed_and_local_storage'
    ],
    relations: {
      mode: 'captured_artifact',
      artifactVersion: 'strict-relations-artifact-v2',
      snapshotVersion: RELATIONS_REPLAY_SNAPSHOT_VERSION,
      ...receipt
    },
    curatedSize: {
      mode: 'per_entry_snapshot',
      snapshotVersion: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
      snapshotSha256: sha256(JSON.stringify(curatedSnapshot)),
      snapshot: curatedSnapshot
    }
  }
}

/** A source-shaped target/evidence pair, deliberately independent from a live API. */
function fixtureTargetSnapshot () {
  const runtimeClock = fixtureRuntimeClock()
  const { airingEvaluatedAt, airingTimeZone, airingLocalDate, rankingNow, evaluationYear } = runtimeClock
  const media = {
    id: 1,
    title: {
      romaji: 'Example Saga Season 2',
      english: 'Example Saga Season 2',
      native: null,
      userPreferred: 'Example Saga Season 2'
    },
    synonyms: [],
    format: 'TV',
    episodes: 12,
    duration: 24,
    isAdult: false,
    genres: ['Action'],
    mediaStatus: 'FINISHED',
    listStatus: 'CURRENT',
    endDate: { year: 2024, month: 6, day: 30 },
    progress: 0,
    relations: { edges: [] }
  }
  const mappings = {
    mappings: { anilist_id: 1 },
    titles: {},
    episodes: { '1': { seasonNumber: 2, episodeNumber: 1 } }
  }
  const episode = 1
  const seasonHint = resolveSeasonHint(media, mappings, episode)
  const mappingTitles = titlesFromAniMappings(mappings)
  const { searchPriority, matchTitles } = collectTitleSources(media, {}, {
    mappingTitles,
    localeTitleKeys: localeTitleKeys(mappings)
  })
  const expanded = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: seasonHint || undefined
  })
  const mediaTitles = [media.title.romaji, media.title.english, media.title.userPreferred].filter(Boolean)
  const { priorPartEpisodes, priorChainComplete } = priorPartOffset(media, {
    resolveMedia: () => null,
    titles: mediaTitles
  })
  const absoluteEpisode = resolveAbsoluteEpisodeForTarget({
    mappings,
    episode,
    titles: mediaTitles,
    format: media.format,
    episodes: media.episodes,
    priorPartEpisodes,
    priorChainComplete,
    seasonHint
  })
  const evidence = {
    version: 'benchmark-target-evidence-v17',
    requestedEpisode: episode,
    aliasOwners: [],
    media,
    aniZipMapping: mappings,
    aniZipMappingFetch: targetMappingFetchReceipt(media.id, mappings),
    extrasParentMedia: null,
    parentAniZipMapping: null,
    parentAniZipMappingFetch: null,
    prequelGraph: { resolverAvailable: true, truncated: false, media: [], unresolvedIds: [] },
    sequelGraph: { resolverAvailable: true, media: [], unresolvedIds: [] },
    year: { source: 'none', value: null },
    runtimeTarget: {
      displayTitle: 'Example Saga Season 2',
      title: 'Example Saga Season 2',
      english: 'Example Saga Season 2',
      enabled: true,
      behind: 0,
      listStatus: 'CURRENT',
      duration: 24,
      groupScope: 'autograb',
      airing: false,
      airingEvaluatedAt,
      airingTimeZone,
      airingLocalDate,
      rankingNow,
      evaluationYear,
      mediaIsAdult: false,
      mediaGenres: ['Action'],
      airedAt: null
    }
  }
  const target = {
    builderVersion: 'audit-target-v57',
    anilistId: 1,
    aliasOwners: [],
    displayTitle: 'Example Saga Season 2',
    title: 'Example Saga Season 2',
    english: 'Example Saga Season 2',
    enabled: true,
    behind: 0,
    listStatus: 'CURRENT',
    rawSearchTitles: ['Example Saga Season 2'],
    titles: expanded.titles,
    mappingTitles,
    searchPriority,
    searchQueries: expanded.searchQueries,
    format: 'TV',
    episodes: 12,
    nextEpisode: episode,
    latestAired: 12,
    progress: 0,
    mappedEpisode: mappedEpisodeFromMappings(mappings, episode),
    mappedSeason: Number(mappings?.episodes?.[episode]?.seasonNumber) || null,
    absoluteEpisode,
    absoluteEpisodePrior: null,
    tvSlotEpisode: resolveTvSlotEpisodeForTarget({ titles: mediaTitles, format: media.format, episodes: media.episodes }),
    episodeNumbering: null,
    episodeOffset: null,
    partHint: null,
    seasonHint,
    extrasParentSeasonHint: null,
    anidbAid: null,
    anidbEid: null,
    year: null,
    duration: 24,
    airing: false,
    airingEvaluatedAt,
    airingTimeZone,
    airingLocalDate,
    rankingNow,
    evaluationYear,
    mediaIsAdult: false,
    mediaGenres: ['Action'],
    airedAt: null,
    groupScope: 'autograb',
    preferredGroup: null,
    resolution: '1080',
    nativeTitles: nativeTitlesFor(media, mappings),
    relatedTitles: [],
    sequelChain: [],
    mappingSha256: sha256(JSON.stringify(mappings)),
    parentMappingSha256: null,
    relationSnapshotSha256: sha256(JSON.stringify([])),
    targetEvidence: evidence,
    targetEvidenceSha256: sha256(JSON.stringify(evidence))
  }
  target.allowedEpisodes = allowedSearchEpisodes(target)
  // The search adds AniList id 1's catalog aliases to the built target (`addCatalogAliases`), as on a live run.
  return addCatalogAliases(target)
}

/**
 * A source-valid parent-extra target. Its file oracle can establish that the manifest is an
 * OVA, while the WebTorrent worker must still suppress an automatic local mapping: the
 * runtime proof intentionally has no direct ordinary-TV season fact. This is the regression
 * shape behind the OVA/Season-2 false certificate found during the strict audit.
 */
function fixtureRuntimeExtraTargetSnapshot () {
  const runtimeClock = fixtureRuntimeClock()
  const { airingEvaluatedAt, airingTimeZone, airingLocalDate, rankingNow, evaluationYear } = runtimeClock
  const parent = {
    id: 2,
    type: 'ANIME',
    format: 'TV',
    episodes: 12,
    title: {
      romaji: 'Example Saga Season 2',
      english: 'Example Saga Season 2',
      native: null,
      userPreferred: 'Example Saga Season 2'
    }
  }
  const media = {
    id: 1,
    title: {
      romaji: 'Example Saga OVA',
      english: 'Example Saga OVA',
      native: null,
      userPreferred: 'Example Saga OVA'
    },
    synonyms: [],
    format: 'OVA',
    episodes: 1,
    duration: 24,
    isAdult: false,
    genres: ['Action'],
    mediaStatus: 'FINISHED',
    listStatus: 'CURRENT',
    endDate: { year: 2024, month: 6, day: 30 },
    progress: 0,
    relations: { edges: [{ relationType: 'PARENT', node: parent }] }
  }
  const mappings = { mappings: { anilist_id: 1 }, titles: {}, episodes: {} }
  const parentMappings = {
    mappings: { anilist_id: 2 },
    titles: {},
    episodes: { '1': { seasonNumber: 2, episodeNumber: 1 } }
  }
  const episode = 1
  const seasonHint = resolveSeasonHint(media, mappings, episode)
  const extrasParentSeasonHint = resolveExtrasParentSeasonHint(media, parentMappings)
  const mappingTitles = titlesFromAniMappings(mappings)
  const { searchPriority, matchTitles } = collectTitleSources(media, {}, {
    mappingTitles,
    localeTitleKeys: localeTitleKeys(mappings)
  })
  const expanded = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: seasonHint || undefined
  })
  const mediaTitles = [media.title.romaji, media.title.english, media.title.userPreferred].filter(Boolean)
  const { priorPartEpisodes, priorChainComplete } = priorPartOffset(media, {
    resolveMedia: () => null,
    titles: mediaTitles
  })
  const absoluteEpisode = resolveAbsoluteEpisodeForTarget({
    mappings,
    episode,
    titles: mediaTitles,
    format: media.format,
    episodes: media.episodes,
    priorPartEpisodes,
    priorChainComplete,
    seasonHint
  })
  const relatedTitles = [{
    id: parent.id,
    nodeType: 'ANIME',
    relationType: 'PARENT',
    format: parent.format,
    episodes: parent.episodes,
    year: null,
    titles: [parent.title.romaji]
  }]
  const evidence = {
    version: 'benchmark-target-evidence-v17',
    requestedEpisode: episode,
    aliasOwners: [],
    media,
    aniZipMapping: mappings,
    aniZipMappingFetch: targetMappingFetchReceipt(media.id, mappings),
    extrasParentMedia: extrasParentMedia(media),
    parentAniZipMapping: parentMappings,
    parentAniZipMappingFetch: targetMappingFetchReceipt(parent.id, parentMappings),
    prequelGraph: { resolverAvailable: true, truncated: false, media: [], unresolvedIds: [] },
    sequelGraph: { resolverAvailable: true, media: [], unresolvedIds: [] },
    year: { source: 'none', value: null },
    runtimeTarget: {
      displayTitle: 'Example Saga OVA',
      title: 'Example Saga OVA',
      english: 'Example Saga OVA',
      enabled: true,
      behind: 0,
      listStatus: 'CURRENT',
      duration: 24,
      groupScope: 'autograb',
      airing: false,
      airingEvaluatedAt,
      airingTimeZone,
      airingLocalDate,
      rankingNow,
      evaluationYear,
      mediaIsAdult: false,
      mediaGenres: ['Action'],
      airedAt: null
    }
  }
  const target = {
    builderVersion: 'audit-target-v57',
    anilistId: 1,
    aliasOwners: [],
    displayTitle: 'Example Saga OVA',
    title: 'Example Saga OVA',
    english: 'Example Saga OVA',
    enabled: true,
    behind: 0,
    listStatus: 'CURRENT',
    rawSearchTitles: ['Example Saga OVA'],
    titles: expanded.titles,
    mappingTitles,
    searchPriority,
    searchQueries: expanded.searchQueries,
    format: media.format,
    episodes: media.episodes,
    nextEpisode: episode,
    latestAired: media.episodes,
    progress: 0,
    mappedEpisode: mappedEpisodeFromMappings(mappings, episode),
    mappedSeason: Number(mappings?.episodes?.[episode]?.seasonNumber) || null,
    absoluteEpisode,
    absoluteEpisodePrior: null,
    tvSlotEpisode: resolveTvSlotEpisodeForTarget({ titles: mediaTitles, format: media.format, episodes: media.episodes }),
    episodeNumbering: null,
    episodeOffset: null,
    partHint: null,
    seasonHint,
    extrasParentSeasonHint,
    anidbAid: null,
    anidbEid: null,
    year: null,
    duration: 24,
    airing: false,
    airingEvaluatedAt,
    airingTimeZone,
    airingLocalDate,
    rankingNow,
    evaluationYear,
    mediaIsAdult: false,
    mediaGenres: ['Action'],
    airedAt: null,
    groupScope: 'autograb',
    preferredGroup: null,
    resolution: '1080',
    nativeTitles: nativeTitlesFor(media, mappings),
    relatedTitles,
    sequelChain: [],
    mappingSha256: sha256(JSON.stringify(mappings)),
    parentMappingSha256: sha256(JSON.stringify(parentMappings)),
    relationSnapshotSha256: sha256(JSON.stringify(relatedTitles)),
    targetEvidence: evidence,
    targetEvidenceSha256: sha256(JSON.stringify(evidence))
  }
  // The parent relation node answers to the OVA's head (`Example Saga Season 2`).
  attachFixtureAliasOwners(target)
  rehashTargetEvidence(target)
  target.allowedEpisodes = allowedSearchEpisodes(target)
  // The search adds AniList id 1's catalog aliases to the built target (`addCatalogAliases`), as on a live run.
  return addCatalogAliases(target)
}

/**
 * The runtime proof keeps at most 32 related-title records. The thirty-third source-valid
 * sibling is intentionally the one a Torrentio path hint points at, so the renderer's broad
 * target rejects that hint while the worker's normalized proof would otherwise accept it.
 */
function fixtureRuntimeProofRelationTruncationTargetSnapshot () {
  const target = fixtureTargetSnapshot()
  const edges = Array.from({ length: 33 }, (_, index) => {
    const title = index === 32 ? 'Wrong Sibling' : `Unrelated Sibling ${index + 1}`
    return {
      relationType: 'SIDE_STORY',
      node: {
        id: index + 2,
        type: 'ANIME',
        format: 'TV',
        episodes: 12,
        title: { romaji: title, english: title, native: null, userPreferred: title }
      }
    }
  })
  const relatedTitles = edges.map((edge) => ({
    id: edge.node.id,
    nodeType: 'ANIME',
    relationType: edge.relationType,
    format: edge.node.format,
    episodes: edge.node.episodes,
    year: null,
    titles: [edge.node.title.romaji]
  }))
  target.targetEvidence.media.relations = { edges }
  target.relatedTitles = relatedTitles
  target.relationSnapshotSha256 = sha256(JSON.stringify(relatedTitles))
  rehashTargetEvidence(target)
  return target
}

function rehashTargetEvidence (target) {
  target.targetEvidenceSha256 = sha256(JSON.stringify(target.targetEvidence))
}

function addFrozenAliasCollision (library) {
  const collision = JSON.parse(JSON.stringify(library.entries[0]))
  collision.id = 2
  collision.malRank = 2
  collision.title = {
    romaji: 'Example Saga',
    english: 'Example Saga',
    native: null,
    userPreferred: 'Example Saga'
  }
  collision.synonyms = ['Example Saga Season 2']
  library.entries.push(collision)
}

function frozenShortTitleYearOverride (value = 2001) {
  return {
    source: 'short_title_override',
    value,
    shortTitleYearOverride: {
      anilistId: 1,
      value,
      tablePath: '.local/downloads/cyndninja-coverage/short-title-years.json',
      tableSha256: 'a'.repeat(64)
    }
  }
}

function bindAniDbTitleMutation (row, after = 42) {
  const transport = row.strictReplay.transport
  const base = transport.requests[0]
  const request = {
    ...base,
    id: transport.requests.length + 1,
    host: 'animetosho',
    transportMethod: 'searchAnimetosho',
    url: 'https://feed.animetosho.net/json?q=Example',
    request: { payload: { route: 'title', title: 'Example Saga Season 2', episode: 1 },
      options: { deadlineAt: Date.parse(base.startedAt) + 15_000 } },
    responseFacts: { anidbAid: after }
  }
  transport.requests.push(request)
  transport.sourceHealth = strictSearchSourceHealth(transport)
  row.strictReplay.targetMutations = [{
    field: 'anidbAid',
    before: null,
    after,
    source: 'animetosho_title_result',
    sourceRequestId: request.id
  }]
}

/** Add one canonical curated-size cache outcome and its exact bounded runtime GET receipt. */
function bindCuratedSizeRuntimeInput (row) {
  const transport = row.strictReplay.transport
  const source = transport.requests[1]
  const url = 'https://metadata.example.test/example.torrent'
  const body = 'selftest-curated-torrent-metadata'
  const byteLength = Buffer.byteLength(body)
  const request = JSON.parse(JSON.stringify(source))
  request.id = transport.requests.length + 1
  request.host = 'metadata.example.test'
  request.method = 'GET'
  request.transportMethod = 'globalFetch'
  request.source = 'cascade_runtime_input'
  request.runtimeInput = {
    kind: 'curated_torrent_metadata',
    binding: 'strict_cascade_run',
    runId: transport.runId
  }
  request.url = url
  request.request = { payload: { caller: 'globalThis.fetch', inputKind: 'curated_torrent_metadata' }, options: { method: 'GET' } }
  request.status = 200
  request.byteLength = byteLength
  request.sha256 = sha256(body)
  request.ok = true
  request.timeout = false
  request.error = null
  request.parsedItemCount = 0
  request.attemptCount = 1
  request.attempts = [{
    attempt: 1,
    maxAttempts: 1,
    startedAt: request.startedAt,
    finishedAt: request.finishedAt,
    durationMs: request.durationMs,
    status: 200,
    byteLength,
    sha256: sha256(body),
    ok: true,
    timeout: false,
    error: null,
    retryable: null,
    retryDelayMs: null
  }]
  transport.requests.push(request)
  transport.runtimeInputs.requestIds = [...transport.runtimeInputs.requestIds, request.id]

  const entry = {
    cacheKey: `${url} :: example.mkv`,
    metadataUrl: url,
    basename: 'example.mkv',
    requestMethod: 'GET',
    outcome: 'parsed',
    status: 200,
    parsedBytes: 700_000_000
  }
  const snapshot = {
    version: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    entries: [entry]
  }
  row.strictReplay.runtimeCache.curatedSize = {
    mode: 'per_entry_snapshot',
    snapshotVersion: CURATED_SIZE_REPLAY_SNAPSHOT_VERSION,
    snapshotSha256: sha256(JSON.stringify(snapshot)),
    snapshot
  }
  return { entry, request }
}

function bindSeadexCandidate (row, { sourceAnilistId = 1, requestTargetId = 1, duplicateRequest = false } = {}) {
  const selection = row.productionSelection
  const selected = selection.selected
  const input = row.strictReplay.cascade.candidatePool[0]
  input.host = 'seadex'
  input.seadex = true
  input.sourceAnilistId = sourceAnilistId
  input.size = 700_000_000
  input.sizeIsPerFile = true
  row.strictReplay.cascade.candidatePoolSha256 = sha256(JSON.stringify(row.strictReplay.cascade.candidatePool))
  selected.host = 'seadex'
  selected.seadex = true
  selected.sourceAnilistId = sourceAnilistId
  selected.size = 700_000_000
  selected.sizeIsPerFile = true
  selected.strictCandidateInput = input
  selection.verification = verifyBenchmarkCandidate(selected, row.targetSnapshot)
  const fileRecord = selection.selectedFileVerification
  const delivery = seasonalManifestDeliverySelection(row.targetSnapshot, selected.title, fileRecord.manifest, {
    resolvedEpisode: selected.matchedEpisode,
    fileIndexHints: deliveryFileIndexHintsForCandidate(selected)
  })
  fileRecord.verification = verifyBenchmarkTorrentManifest(selected, row.targetSnapshot, fileRecord.manifest, delivery)

  const transport = row.strictReplay.transport
  const makeRequest = () => {
    const request = JSON.parse(JSON.stringify(transport.requests[0]))
    request.id = transport.requests.length + 1
    // globalFetch records the URL hostname, unlike named provider bridge calls.
    request.host = 'releases.moe'
    request.method = 'GET'
    request.transportMethod = 'globalFetch'
    request.url = `https://releases.moe/api/collections/entries/records?expand=trs&filter=alID=${requestTargetId}&perPage=50`
    request.request = { payload: { caller: 'globalThis.fetch', inputKind: 'seadex_api' }, options: { method: 'GET' } }
    request.source = 'cascade_runtime_input'
    request.runtimeInput = {
      kind: 'seadex_api',
      binding: 'strict_cascade_run',
      runId: transport.runId
    }
    request.sourceValidation = {
      version: 'seadex-source-validation-v1',
      targetAnilistId: requestTargetId,
      valid: true,
      reason: null,
      entryCount: 1
    }
    transport.requests.push(request)
    transport.runtimeInputs.requestIds = [...transport.runtimeInputs.requestIds, request.id]
    return request
  }
  const request = makeRequest()
  const duplicate = duplicateRequest ? makeRequest() : null
  transport.sourceHealth = strictSearchSourceHealth(transport)
  return { input, selected, request, duplicate }
}

function bindNoSelection (row) {
  const selection = row.productionSelection
  selection.ok = false
  selection.reason = 'no_result'
  selection.selected = null
  selection.selectedCandidateIndex = null
  selection.verification = null
  selection.selectedFileManifestAvailable = false
  selection.selectedFileVerification = null
  selection.pick = {
    preferredGroups: [...row.benchmarkPolicy.settings.groups],
    attempts: [{
      group: null,
      resolution: row.targetSnapshot.resolution || 'any',
      rejected: 0,
      reasons: {}
    }]
  }
  selection.skips = []
  row.strictReplay.cascade.candidatePool = []
  row.strictReplay.cascade.itemCount = 0
  row.strictReplay.cascade.candidatePoolCount = 0
  row.strictReplay.cascade.candidatePoolSha256 = sha256(JSON.stringify([]))
  row.strictReplay.cascade.debug.itemCount = 0
  row.strictReplay.cascade.pick = selection.pick
  row.strictReplay.cascade.skips = selection.skips
  row.strictReplay.transport.requests[0].parsedItemCount = 0
}

function bindSearchSourceOutage (row, { declare = true } = {}) {
  bindNoSelection(row)
  const transport = row.strictReplay.transport
  const request = transport.requests[0]
  const attempt = request.attempts.at(-1)
  const body = 'temporarily unavailable'
  const responseSha256 = sha256(body)
  Object.assign(attempt, {
    status: 503,
    byteLength: Buffer.byteLength(body),
    sha256: responseSha256,
    ok: false,
    timeout: false,
    error: 'HTTP 503',
    retryable: false,
    retryDelayMs: null
  })
  Object.assign(request, {
    status: attempt.status,
    byteLength: attempt.byteLength,
    sha256: attempt.sha256,
    parsedItemCount: 0,
    ok: attempt.ok,
    timeout: attempt.timeout,
    error: attempt.error
  })
  transport.sourceHealth = strictSearchSourceHealth(transport)
  row.status = declare ? 'unproven_source_failure' : 'miss'
  row.missClass = declare ? 'source_failure_retryable' : 'no_result'
}

/**
 * The top-MAL launcher has a stronger input contract than a personal/year corpus: every
 * ranked MAL row must be represented exactly once by a mappable AniList target or a pinned
 * explicit no-mapping result. Keep a small mixed fixture here so the reporter cannot quietly
 * regress to scoring only the mappable subset.
 */
function topMalLibraryForTarget (target) {
  const rawSourceRows = [
    {
      malId: 101,
      rawRank: 1,
      members: 1_000,
      title: target.targetEvidence.media.title.romaji,
      type: target.targetEvidence.media.format,
      episodes: 12,
      startDate: { year: 2024, month: 1 }
    },
    {
      // A repeated direct-MAL row is deliberately retained in the raw witness. The selected
      // universe keeps its first occurrence and continues to the next unique MAL identity.
      malId: 101,
      rawRank: 2,
      members: 1_001,
      title: target.targetEvidence.media.title.romaji,
      type: target.targetEvidence.media.format,
      episodes: 12,
      startDate: { year: 2024, month: 1 }
    },
    {
      malId: 102,
      rawRank: 3,
      // Direct page order, not a fabricated atomic members sort, is the pinned ordering.
      members: 1_200,
      title: 'Unmapped Example Movie',
      type: 'MOVIE',
      episodes: 1,
      startDate: { year: 2020, month: 2 }
    },
    {
      // A trailing page row is fetched as evidence but does not change the N-row selection
      // or its duplicate count, which stops at rawSelectionThrough.
      malId: 101,
      rawRank: 4,
      members: 1_002,
      title: target.targetEvidence.media.title.romaji,
      type: target.targetEvidence.media.format,
      episodes: 12,
      startDate: { year: 2024, month: 1 }
    },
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
  const mappedRow = {
    malId: 101,
    rank: 1,
    rawRank: 1,
    members: 1_000,
    title: target.targetEvidence.media.title.romaji,
    type: target.targetEvidence.media.format,
    episodes: 12,
    startDate: { year: 2024, month: 1 }
  }
  const unmappedRow = {
    malId: 102,
    rank: 2,
    rawRank: 3,
    members: 1_200,
    title: 'Unmapped Example Movie',
    type: 'MOVIE',
    episodes: 1,
    startDate: { year: 2020, month: 2 }
  }
  const noMappingResponse = { mappings: { mal_id: unmappedRow.malId } }
  const sourceRows = [mappedRow, unmappedRow]
  const nativeCandidate = { id: target.targetEvidence.media.id, idMal: mappedRow.malId }
  return {
    schemaVersion: TOP_MAL_LIBRARY_SCHEMA_VERSION,
    exportedAt: null,
    viewer: { source: 'mal-top-members+anilist+anizip', orderedBy: 'MAL page order; first MAL ID occurrence wins' },
    seedId: null,
    statuses: ['PLANNING'],
    format: 'ALL',
    count: 1,
    malRanking: {
      version: CERTIFIED_MAL_RANKING_VERSION,
      source: 'mal',
      requestedLimit: sourceRows.length,
      ordering: CERTIFIED_MAL_RANKING_ORDER,
      deduplication: {
        version: CERTIFIED_MAL_DEDUPLICATION_VERSION,
        rawFetchedThrough: rawSourceRows.length,
        rawFetchCeiling: 100,
        rawSelectionThrough: 3,
        duplicateRowsSkipped: 1,
        rawRowsSha256: sha256(JSON.stringify(rawSourceRows)),
        selectedRowsSha256: sha256(JSON.stringify(sourceRows))
      },
      rawSourceRows,
      sourceRows
    },
    unmappedMalRows: [{
      ...unmappedRow,
      anizipResolution: {
        version: 1,
        outcome: 'unmapped',
        malId: unmappedRow.malId,
        anilistId: null,
        endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=${unmappedRow.malId}`,
        reason: 'ani_zip_no_valid_anilist_id',
        response: noMappingResponse,
        responseSha256: sha256(JSON.stringify(noMappingResponse))
      }
    }],
    ambiguousMalRows: [],
    entries: [{
      ...target.targetEvidence.media,
      idMal: mappedRow.malId,
      malRank: mappedRow.rank,
      malRawRank: mappedRow.rawRank,
      malMembers: mappedRow.members,
      malType: mappedRow.type,
      malTitle: mappedRow.title,
      malEpisodes: mappedRow.episodes,
      malStartDate: mappedRow.startDate,
      malMapping: {
        version: 'mal-mapping-v1',
        status: 'mapped',
        route: 'anilist_idMal_unique',
        malId: mappedRow.malId,
        anilistId: target.targetEvidence.media.id,
        evidence: {
          version: 'anilist-idmal-unique-v1',
          source: 'anilist_idMal_in_exhaustive',
          candidate: nativeCandidate,
          candidateSha256: sha256(JSON.stringify(nativeCandidate))
        }
      }
    }]
  }
}

/** A minimal unranked MAL corpus: one resolved row and one raw ani.zip no-map receipt. */
function userMalLibraryForTarget (target) {
  const mappedRow = { sourceIndex: 1, malId: 101, listStatus: 'CURRENT', progress: 0 }
  const unmappedRow = { sourceIndex: 2, malId: 202, listStatus: 'PLANNING', progress: 0 }
  const sourceRows = [mappedRow, unmappedRow]
  const noMapResponse = { mappings: { mal_id: unmappedRow.malId } }
  return {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    viewer: { source: CERTIFIED_MAL_USER_VIEWER_SOURCE },
    count: 1,
    malRows: sourceRows.length,
    malUnique: sourceRows.length,
    anilistMapped: 1,
    malUserList: {
      version: CERTIFIED_MAL_USER_LIST_VERSION,
      source: CERTIFIED_MAL_USER_LIST_SOURCE,
      sourceRowsSha256: sha256(JSON.stringify(sourceRows)),
      sourceRows
    },
    unmappedMalIds: [unmappedRow.malId],
    unmappedMalRows: [{
      ...unmappedRow,
      anizipResolution: {
        version: 1,
        endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=${unmappedRow.malId}`,
        malId: unmappedRow.malId,
        outcome: 'unmapped',
        anilistId: null,
        reason: 'ani_zip_no_valid_anilist_id',
        responseSha256: sha256(JSON.stringify(noMapResponse)),
        response: noMapResponse
      }
    }],
    entries: [{
      ...target.targetEvidence.media,
      idMal: mappedRow.malId,
      listStatus: mappedRow.listStatus,
      progress: mappedRow.progress
    }]
  }
}

function writeMetadataLookupEvidence (dir, kind, url, payload) {
  const bytes = Buffer.from(JSON.stringify(payload))
  const digest = sha256(bytes)
  const relativePath = `selected-torrent-metadata-index/${kind}-${digest}.json`
  const evidencePath = path.join(dir, ...relativePath.split('/'))
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
  fs.writeFileSync(evidencePath, bytes)
  return {
    version: 'selected-torrent-metadata-lookup-evidence-v1',
    kind,
    url,
    path: relativePath,
    sha256: digest,
    bytes: bytes.byteLength
  }
}

/**
 * Build one complete flat-hash -> EID -> direct-HTTP resolver proof.
 *
 * `nyaaId` puts Anime Tosho's `nyaa_id` on the flat row. A v8 resolver (transport v9) maps it
 * to the row's nyaa listing, so its inventory and ladder also carry nyaa's own
 * `/download/<id>.torrent` (`nyaaInInventory`); a v7 one was recorded before that field.
 */
function installEidEnrichmentMetadataTrace (row, dir, { nyaaId = null, version = SELECTED_TORRENT_METADATA_VERSION, nyaaInInventory = false, syncLedger = false } = {}) {
  const fileRecord = row.productionSelection.selectedFileVerification
  const selected = row.productionSelection.selected
  const expected = selected.infoHash
  const flatUrl = `https://feed.animetosho.net/json?show=torrent&hash=${expected}`
  const eid = 777
  const eidUrl = `https://feed.animetosho.net/json/v1/episodes/${eid}`
  const mirrorUrl = 'https://metadata.example.test/eid-enriched.torrent'
  const nyaaUrl = nyaaId ? `https://nyaa.si/download/${nyaaId}.torrent` : null
  const flatEvidence = writeMetadataLookupEvidence(dir, 'animetosho_exact_hash', flatUrl, {
    id: 77,
    info_hash: expected,
    anidb_eid: eid,
    title: selected.title,
    ...(nyaaId ? { source: 'nyaa', nyaa_id: nyaaId, nyaa_subdom: null } : {})
  })
  const inventory = nyaaUrl && nyaaInInventory ? [nyaaUrl, mirrorUrl] : [mirrorUrl]
  const eidEvidence = writeMetadataLookupEvidence(dir, 'animetosho_exact_hash_eid', eidUrl, {
    data: { releases: [{
      id: 77,
      info_hash: expected,
      title: selected.title,
      series: { anidb_eid: eid },
      ddl_mirrors: [{ provider: 'Fixture', url: mirrorUrl }]
    }] }
  })
  const lookup = {
    method: 'animetosho_exact_infohash_lookup',
    source: 'animetosho_hash_lookup',
    url: flatUrl,
    status: 'matched',
    reason: null,
    metadataUrls: inventory,
    sourceEvidence: flatEvidence,
    enrichments: [{
      eid,
      url: eidUrl,
      status: 'matched',
      reason: null,
      metadataUrls: [mirrorUrl],
      sourceEvidence: eidEvidence
    }]
  }
  fileRecord.metadataResolver = {
    version,
    expectedInfoHash: expected,
    budgetMs: TORRENT_METADATA_RESOLVER_BUDGET_MS,
    elapsedMs: 100,
    deadlineExhausted: false,
    attempts: [
      {
        method: 'candidate_direct_http',
        source: 'http_torrent',
        url: selected.link,
        status: 'invalid',
        reason: 'torrent_infohash_mismatch'
      },
      lookup,
      ...inventory.slice(0, -1).map(url => ({
        method: 'animetosho_exact_infohash_metadata',
        source: 'animetosho_hash_http',
        url,
        status: 'invalid',
        reason: 'torrent_infohash_mismatch'
      })),
      {
        method: 'animetosho_exact_infohash_metadata',
        source: 'animetosho_hash_http',
        url: mirrorUrl,
        status: 'fetched',
        reason: null
      }
    ]
  }
  fileRecord.source = 'animetosho_hash_http'
  fileRecord.url = mirrorUrl
  // A delivery ledger's final attempt carries the same file record as the selection.
  const finalAttempt = syncLedger ? row.productionSelection.deliverySelection?.attempts?.at(-1) : null
  if (finalAttempt) finalAttempt.selectedFileVerification = structuredClone(fileRecord)
  return lookup
}

/**
 * Deliberately take the old unsafe route: exhaust only the bounded portions of a larger
 * exact-hash inventory, then pretend a magnet is an acceptable final verifier.  The report
 * must reject this even though the raw torrent itself is perfectly well formed.
 */
function installOverflowedMetadataMagnetTrace (row, dir) {
  const fileRecord = row.productionSelection.selectedFileVerification
  const selected = row.productionSelection.selected
  const expected = selected.infoHash
  const flatUrl = `https://feed.animetosho.net/json?show=torrent&hash=${expected}`
  const eids = Array.from({ length: 9 }, (_, index) => 900 + index)
  const mirrorUrls = Array.from(
    { length: 17 },
    (_, index) => `https://metadata.example.test/overflow-${index + 1}.torrent`
  )
  const flatEvidence = writeMetadataLookupEvidence(
    dir,
    'animetosho_exact_hash',
    flatUrl,
    eids.map((eid) => ({
      id: eid,
      info_hash: expected,
      anidb_eid: eid,
      title: selected.title
    }))
  )
  const enrichments = eids.slice(0, 8).map((eid, index) => {
    const url = `https://feed.animetosho.net/json/v1/episodes/${eid}`
    const releases = index === 0
      ? [{
          id: eid,
          info_hash: expected,
          title: selected.title,
          series: { anidb_eid: eid },
          ddl_mirrors: mirrorUrls.map((mirrorUrl) => ({ provider: 'Fixture', url: mirrorUrl }))
        }]
      : []
    const sourceEvidence = writeMetadataLookupEvidence(dir, 'animetosho_exact_hash_eid', url, {
      data: { releases }
    })
    return {
      eid,
      url,
      status: index === 0 ? 'matched' : 'unavailable',
      reason: index === 0 ? null : 'animetosho_hash_not_found',
      metadataUrls: index === 0 ? mirrorUrls : [],
      sourceEvidence
    }
  })
  const lookup = {
    method: 'animetosho_exact_infohash_lookup',
    source: 'animetosho_hash_lookup',
    url: flatUrl,
    status: 'matched',
    reason: null,
    metadataUrls: mirrorUrls.slice(0, 16),
    sourceEvidence: flatEvidence,
    enrichments,
    enrichmentOverflow: eids.length,
    metadataUrlOverflow: mirrorUrls.length
  }
  const magnet = `magnet:?xt=urn:btih:${expected}`
  fileRecord.metadataResolver = {
    version: SELECTED_TORRENT_METADATA_VERSION,
    expectedInfoHash: expected,
    budgetMs: TORRENT_METADATA_RESOLVER_BUDGET_MS,
    elapsedMs: 100,
    deadlineExhausted: false,
    attempts: [
      {
        method: 'candidate_direct_http',
        source: 'http_torrent',
        url: selected.link,
        status: 'invalid',
        reason: 'torrent_infohash_mismatch'
      },
      lookup,
      ...mirrorUrls.slice(0, 16).map((url) => ({
        method: 'animetosho_exact_infohash_metadata',
        source: 'animetosho_hash_http',
        url,
        status: 'invalid',
        reason: 'torrent_infohash_mismatch'
      })),
      {
        method: 'magnet_metadata_only',
        source: 'magnet_metadata',
        url: magnet,
        status: 'fetched',
        reason: null
      }
    ]
  }
  fileRecord.source = 'magnet_metadata'
  fileRecord.url = magnet
}

function installRetryableEidMagnetFallback (row, dir, httpAttempts) {
  const lookup = installEidEnrichmentMetadataTrace(row, dir)
  const fileRecord = row.productionSelection.selectedFileVerification
  const expected = row.productionSelection.selected.infoHash
  const magnet = `magnet:?xt=urn:btih:${expected}`
  lookup.metadataUrls = []
  lookup.enrichments[0] = {
    eid: 777,
    url: 'https://feed.animetosho.net/json/v1/episodes/777',
    status: 'http_error',
    reason: 'http_503',
    metadataUrls: [],
    ...(Array.isArray(httpAttempts) ? { httpAttempts } : {})
  }
  fileRecord.metadataResolver.attempts[2] = {
    method: 'animetosho_exact_infohash_metadata',
    source: 'animetosho_hash_http',
    url: null,
    status: 'unavailable',
    reason: 'animetosho_hash_row_no_untried_direct_torrent_url'
  }
  fileRecord.metadataResolver.attempts.push({
    method: 'magnet_metadata_only',
    source: 'magnet_metadata',
    url: magnet,
    status: 'fetched',
    reason: null
  })
  fileRecord.source = 'magnet_metadata'
  fileRecord.url = magnet
}

function installDeadlineMetadataTrace (row) {
  const fileRecord = row.productionSelection.selectedFileVerification
  const selected = row.productionSelection.selected
  const expected = selected.infoHash
  const deadlineReason = 'metadata_resolver_deadline_exhausted'
  fileRecord.source = 'metadata_resolver'
  fileRecord.url = null
  fileRecord.fetchStatus = 'unavailable'
  fileRecord.fetchReason = deadlineReason
  fileRecord.manifest = null
  fileRecord.manifestSha256 = null
  fileRecord.torrentEvidencePath = null
  fileRecord.torrentSha256 = null
  fileRecord.torrentBytes = null
  fileRecord.metadataResolver = {
    version: SELECTED_TORRENT_METADATA_VERSION,
    expectedInfoHash: expected,
    budgetMs: TORRENT_METADATA_RESOLVER_BUDGET_MS,
    elapsedMs: 44_800,
    deadlineExhausted: true,
    attempts: [
      {
        method: 'candidate_direct_http',
        source: 'http_torrent',
        url: selected.link,
        status: 'aborted',
        reason: deadlineReason
      },
      {
        method: 'animetosho_exact_infohash_lookup',
        source: 'animetosho_hash_lookup',
        url: `https://feed.animetosho.net/json?show=torrent&hash=${expected}`,
        status: 'skipped',
        reason: deadlineReason
      },
      {
        method: 'animetosho_exact_infohash_metadata',
        source: 'animetosho_hash_http',
        url: null,
        status: 'skipped',
        reason: deadlineReason
      },
      {
        method: 'magnet_metadata_only',
        source: 'magnet_metadata',
        url: `magnet:?xt=urn:btih:${expected}`,
        status: 'skipped',
        reason: deadlineReason
      },
      {
        method: 'metadata_verification_incomplete',
        source: 'metadata_resolver',
        url: null,
        status: 'unavailable',
        reason: deadlineReason
      }
    ]
  }
}

function retryable503Receipts (first = 'http_error') {
  const firstRetryable = first === 'http_error'
  return [
    {
      attempt: 1,
      maxAttempts: 3,
      status: first,
      reason: firstRetryable ? 'http_503' : 'torrent_infohash_mismatch',
      retryDelayMs: 400
    },
    { attempt: 2, maxAttempts: 3, status: 'http_error', reason: 'http_503', retryDelayMs: 800 },
    { attempt: 3, maxAttempts: 3, status: 'http_error', reason: 'http_503', retryDelayMs: null }
  ]
}

function bindCanonicalExclusion (row, { status, format = null, mediaStatus = null }) {
  row.status = status
  row.missClass = status
  row.format = format
  row.mediaStatus = mediaStatus
  row.productionSelection = null
  delete row.targetSnapshot
  row.strictReplay = {
    version: STRICT_REPLAY_VERSION,
    runtimeClock: fixtureRuntimeClock(),
    runtimeCache: null,
    cascade: {
      modal: false,
      serial: true,
      skipped: status,
      itemCount: 0,
      candidatePoolVersion: 'strict-candidate-pool-v2',
      candidatePoolCount: 0,
      candidatePoolSha256: sha256('[]'),
      candidatePool: []
    },
    transport: null
  }
}

/** One fully proven picker row, used to make the report's delivery-proof gate executable. */
/**
 * The ledger rows the probe attaches for a fixture whose frozen library entry carries relation
 * nodes: `listAliasOwnershipIndex` adds those nodes' AniList titles (review round 1), so a
 * related work answering to the target's name is an owner the snapshot must record.
 */
function attachFixtureAliasOwners (target) {
  const owners = aliasOwnersFor(target.targetEvidence.media.id, target.rawSearchTitles, listAliasOwnershipIndex([target.targetEvidence.media]))
  target.aliasOwners = owners
  target.targetEvidence.aliasOwners = owners
}

function fixtureCatalogMovieTargetSnapshot () {
  const target = fixtureTargetSnapshot()
  const evidence = target.targetEvidence
  const media = evidence.media
  Object.assign(media, { idMal: 32281, format: 'MOVIE', episodes: 1, duration: 106,
    title: { romaji: 'Kimi no Na wa.', english: 'Your Name.', userPreferred: 'Kimi no Na wa.', native: null },
    relations: { edges: [{ relationType: 'CHARACTER', node: { id: 2, type: 'ANIME', format: 'SPECIAL', episodes: 1,
      title: { romaji: 'Suntory Promotional Anime' }, synonyms: ['Kimi no Na wa.', 'Your Name.'] } }] } })
  const mappings = { mappings: { anilist_id: 1 }, titles: {}, episodes: { '1': { episodeNumber: 1 } } }
  const { searchPriority, matchTitles } = collectTitleSources(media, {}, { mappingTitles: [], localeTitleKeys: [] })
  const expanded = expandTitleVariants(matchTitles, { forSearch: searchPriority })
  const relatedTitles = [{ id: 2, nodeType: 'ANIME', relationType: 'CHARACTER', format: 'SPECIAL', episodes: 1, year: null,
    titles: ['Suntory Promotional Anime', 'Kimi no Na wa.', 'Your Name.'] }]
  Object.assign(target, { idMal: 32281, title: media.title.romaji, english: media.title.english, displayTitle: media.title.romaji,
    format: 'MOVIE', episodes: 1, latestAired: 1, duration: 106, seasonHint: null, mappedEpisode: 1, mappedSeason: null, absoluteEpisode: null,
    rawSearchTitles: ['Kimi no Na wa.', 'Your Name.'], titles: expanded.titles, searchQueries: expanded.searchQueries,
    searchPriority, relatedTitles, relationSnapshotSha256: sha256(JSON.stringify(relatedTitles)), mappingSha256: sha256(JSON.stringify(mappings)) })
  Object.assign(evidence.runtimeTarget, { idMal: 32281, title: target.title, english: target.english, displayTitle: target.displayTitle, duration: 106 })
  evidence.aniZipMapping = mappings
  evidence.aniZipMappingFetch = targetMappingFetchReceipt(1, mappings)
  // The rewritten titles take the catalog aliases again, as the search adds them to a built target.
  addCatalogAliases(target)
  attachFixtureAliasOwners(target)
  rehashTargetEvidence(target)
  return target
}

/**
 * A target whose frozen relation nodes carry AniList start dates (audit-target-v36). The probe
 * stamps `premiered` (YYYYMMDD, day 00 when unknown) on a relation whose start month is known,
 * drops a node with no literal title and any non-ANIME node. The expected snapshot is written out
 * by hand here, not taken from the shared builder, so the report is held to the probe's format: a
 * report replaying an older builder (no `premiered`) failed 267 of 360 live rows on
 * `target_relatedTitles_mismatch` + `target_relationSnapshotSha256_mismatch`.
 */
function fixtureDatedRelationsTargetSnapshot () {
  const target = fixtureTargetSnapshot()
  const media = target.targetEvidence.media
  media.relations = { edges: [
    { relationType: 'SOURCE', node: { id: 30, type: 'MANGA', format: 'MANGA', episodes: null, startDate: { year: 1995, month: 4, day: 22 },
      title: { romaji: 'Lantern Chronicle', english: null, userPreferred: 'Lantern Chronicle' }, synonyms: [] } },
    { relationType: 'SIDE_STORY', node: { id: 31, type: 'ANIME', format: 'SPECIAL', episodes: 1, seasonYear: 2010, startDate: { year: 2010, month: 4, day: 2 },
      title: { romaji: 'Lantern Picture Drama', english: null, userPreferred: 'Lantern Picture Drama' }, synonyms: ['Lantern PD'] } },
    { relationType: 'ALTERNATIVE', node: { id: 32, type: 'ANIME', format: 'TV', episodes: 12, seasonYear: null, startDate: { year: 2023, month: 1, day: null },
      title: { romaji: 'Lantern Stampede', english: null, userPreferred: 'Lantern Stampede' }, synonyms: [] } },
    { relationType: 'SPIN_OFF', node: { id: 33, type: 'ANIME', format: 'ONA', episodes: 3, seasonYear: 2019, startDate: { year: 2019, month: null, day: null },
      title: { romaji: 'Lantern Shorts', english: null, userPreferred: 'Lantern Shorts' }, synonyms: [] } },
    { relationType: 'OTHER', node: { id: 34, type: 'ANIME', format: 'SPECIAL', episodes: 1, startDate: { year: 2011, month: 2, day: 3 },
      title: { romaji: null, english: null, userPreferred: null }, synonyms: [] } }
  ] }
  const relatedTitles = [
    { id: 31, nodeType: 'ANIME', relationType: 'SIDE_STORY', format: 'SPECIAL', episodes: 1, year: 2010, premiered: 20100402, titles: ['Lantern Picture Drama', 'Lantern PD'] },
    { id: 32, nodeType: 'ANIME', relationType: 'ALTERNATIVE', format: 'TV', episodes: 12, year: 2023, premiered: 20230100, titles: ['Lantern Stampede'] },
    { id: 33, nodeType: 'ANIME', relationType: 'SPIN_OFF', format: 'ONA', episodes: 3, year: 2019, titles: ['Lantern Shorts'] }
  ]
  target.relatedTitles = relatedTitles
  target.relationSnapshotSha256 = sha256(JSON.stringify(relatedTitles))
  attachFixtureAliasOwners(target)
  rehashTargetEvidence(target)
  return target
}

function fixtureSourceCatalogTargetSnapshot () {
  const target = JSON.parse(JSON.stringify(fixtureTargetSnapshot()).replaceAll('Example Saga', 'Arbor'))
  const evidence = target.targetEvidence
  const mappings = evidence.aniZipMapping
  mappings.mappings.anidb_id = 42
  const { searchPriority, matchTitles } = collectTitleSources(evidence.media, {}, { mappingTitles: [], localeTitleKeys: [] })
  const expanded = expandTitleVariants(matchTitles, { forSearch: searchPriority, seasonHint: target.seasonHint })
  evidence.media.relations = { edges: [{ relationType: 'ALTERNATIVE', node: { id: 3, type: 'ANIME', format: 'TV', episodes: 12,
    title: { romaji: 'Arbor Season 2' }, synonyms: [] } }] }
  const relatedTitles = [{ id: 3, nodeType: 'ANIME', relationType: 'ALTERNATIVE', format: 'TV', episodes: 12, year: null, titles: ['Arbor Season 2'] }]
  Object.assign(target, { anidbAid: 42, titles: expanded.titles, searchQueries: expanded.searchQueries,
    searchPriority, relatedTitles, relationSnapshotSha256: sha256(JSON.stringify(relatedTitles)), mappingSha256: sha256(JSON.stringify(mappings)) })
  evidence.aniZipMappingFetch = targetMappingFetchReceipt(1, mappings)
  // The rewritten titles take the catalog aliases again, as the search adds them to a built target.
  addCatalogAliases(target)
  attachFixtureAliasOwners(target)
  rehashTargetEvidence(target)
  return target
}

const isPlainCountRecord = value => value != null && typeof value === 'object' && !Array.isArray(value)

/**
 * The picker's `sizeFallback` for a lone oversized pick in these fixtures: no health
 * override, so the release that overshoots least is the one taken. Seeders are the count the
 * picker ranked it on; `syncOversizeEvidence` keeps them in step with the fixture's ranked row.
 */
function oversizeFallbackEvidence (bytes, { title, hash, seeders = null }) {
  const row = { title, hash, group: 'Group', bytesPerEpisode: bytes, seeders, trusted: false, seadexBest: false }
  return { ceiling: 'standard', overCeiling: 1, band: 'huge', bytesPerEpisode: bytes, episodesCovered: 1,
    ceilingBytesPerEpisode: 1_500_000_000, healthOverride: null, smallest: { ...row }, chosen: { ...row } }
}

/** With no override both evidence rows are the winner, so they carry its ranked count. */
function syncOversizeEvidence (pick) {
  const head = Array.isArray(pick?.ranked) ? pick.ranked[0] : null
  if (!head) return
  for (const evidence of [pick.sizeFallback, pick.winner?.sizeFallback]) {
    if (!evidence || evidence.healthOverride !== null) continue
    for (const key of ['smallest', 'chosen']) {
      if (evidence[key]?.hash === head.hash) evidence[key] = { ...evidence[key], seeders: head.seeders ?? null }
    }
  }
}

/**
 * The deletion-safety receipt production records for one candidate (nyaaExistence.js), built
 * here from the candidate's own nyaa view id so the report's replay is checked, not echoed.
 * @param {any} candidate strict picker input
 * @param {number | null} status
 */
function existenceReceiptFor (candidate, status, error = null, strictTransportVersion = V9_TRANSPORT_VERSION) {
  const id = Number(/^https:\/\/nyaa\.si\/view\/(\d+)$/.exec(String(candidate?.guid || ''))?.[1])
  if (!Number.isSafeInteger(id) || id <= 0) return null
  return {
    version: 'nyaa-existence-v1',
    domain: 'nyaa.si',
    nyaaId: id,
    url: `https://nyaa.si/view/${id}`,
    status,
    verdict: status === 200 ? 'exists' : status === 404 || status === 410 ? 'deleted' : 'unknown',
    error,
    checkedAt: '2026-09-01T00:00:03.000Z',
    // Bound to the fixture's strict run (transport v9 or v10, run `selftest-1`), as the harness records it.
    binding: 'strict_transport_explicit_get_only',
    strictTransportVersion,
    cascadeRunId: 'selftest-1'
  }
}

/**
 * Turn a v8-shaped verified-delivery fixture into the v9 ledger: transport v9 on every
 * post-cascade receipt, an existence receipt on every attempt, and optionally the gate's own
 * outcomes (`opts.existence`: 'deleted' refuses the only candidate, 'unconfirmed' ends the walk).
 */
function applyV9Existence (selection, initialSelection, opts) {
  const transportVersion = opts.v10Profile ? V10_TRANSPORT_VERSION : V9_TRANSPORT_VERSION
  const retarget = record => {
    if (record?.postCascadeTransport) {
      record.postCascadeTransport.strictTransportVersion = transportVersion
      record.postCascadeTransport.metadataResolverVersion = V9_SELECTED_TORRENT_METADATA_VERSION
    }
    if (record?.metadataResolver) record.metadataResolver.version = V9_SELECTED_TORRENT_METADATA_VERSION
  }
  retarget(selection.selectedFileVerification)
  const ledger = selection.deliverySelection
  for (const attempt of ledger.attempts) {
    retarget(attempt.selectedFileVerification)
    attempt.nyaaExistence = existenceReceiptFor(attempt.selected.strictCandidateInput, 200, null, transportVersion)
  }
  if (!opts.existence) return initialSelection
  const first = ledger.attempts[0]
  const outcome = opts.existence === 'deleted'
    ? { status: 404, error: null, decision: 'rejected', reason: 'deleted_on_nyaa', walk: 'candidate_pool_exhausted' }
    : { status: null, error: 'fetch failed', decision: 'unproven', reason: 'existence_unconfirmed', walk: 'existence_unconfirmed' }
  first.nyaaExistence = existenceReceiptFor(first.selected.strictCandidateInput, outcome.status, outcome.error, transportVersion)
  first.decision = outcome.decision
  first.reason = outcome.reason
  first.selectedFileVerification = {}
  ledger.attempts = [first]
  ledger.finalAttemptIndex = null
  ledger.reason = outcome.walk
  ledger.continuationReason = null
  ledger.terminalPick = null
  const initial = { ...selection, ok: true, reason: null }
  Object.assign(selection, { ok: false, reason: outcome.walk, selected: structuredClone(first.selected),
    selectedCandidateIndex: first.selectedCandidateIndex, pick: structuredClone(first.pick), selectedFileVerification: {} })
  return initial
}

/**
 * A v9 trace whose first nyaa.si search failed and NyaaCacheV2 answered the same query.
 * `mode` 'bound' records it as production does (both requests carry the cascade's nyaa host
 * deadline and the cache answered before it); 'other_query' asks the cache something else;
 * 'late' answers only after the host deadline; 'unbounded' records no host deadline at all.
 */
function recoverFirstSearchByCache (transport, mode) {
  const origin = transport.requests[0]
  const fallback = structuredClone(origin)
  Object.assign(origin, { status: 503, ok: false, error: 'HTTP 503', parsedItemCount: 0 })
  Object.assign(origin.attempts[0], { status: 503, ok: false, error: 'HTTP 503', retryable: true })
  const deadlineAt = mode === 'late' ? Date.parse('2026-09-01T00:00:00.500Z') : Date.parse('2026-09-01T00:00:15.000Z')
  const options = mode === 'unbounded' ? {} : { deadlineAt }
  origin.request = { ...origin.request, options: { ...options } }
  fallback.id = transport.requests.length + 1
  fallback.url = `https://cache.animetosho.net/nyaasi/?page=rss&c=1_2&q=${mode === 'other_query' ? 'Elsewhere' : 'Example'}`
  fallback.request = { payload: { query: 'Example', route: 'nyaa_cache_fallback', fallbackFor: origin.id }, options: { ...options } }
  origin.recoveredBy = fallback.id
  transport.requests.push(fallback)
  transport.sourceHealth = strictSearchSourceHealth(transport)
}

/** Append one more search request to a fixture trace (a clone of the nyaa search, then `fields`). */
function appendSearchRequest (transport, fields) {
  const record = structuredClone(transport.requests[0])
  delete record.recoveredBy
  Object.assign(record, { id: transport.requests.length + 1, parsedItemCount: 0 }, fields)
  transport.requests.push(record)
  transport.sourceHealth = strictSearchSourceHealth(transport)
  return record
}

const TORZNAB_FIXTURE_URL = 'https://feed.animetosho.net/api?t=tvsearch&malid=20&ep=1&limit=200'
const torznabRequest = (overrides = {}) => ({
  host: 'animetosho',
  transportMethod: 'searchAnimetosho',
  url: TORZNAB_FIXTURE_URL,
  request: { payload: { route: 'torznab', malId: 20, episode: 1, movie: false }, options: { deadlineAt: Date.parse('2026-09-01T00:00:10.000Z') } },
  ...overrides
})
const breakerSkip = (overrides = {}) => ({
  host: 'animetosho',
  transportMethod: 'searchAnimetosho',
  url: null,
  request: { payload: { eid: 7 }, options: {} },
  durationMs: 0,
  status: null,
  byteLength: null,
  sha256: null,
  ok: true,
  skipped: 'host_breaker_open',
  timeout: false,
  error: null,
  retryPolicy: { kind: 'no_retry', retries: 0, baseDelayMs: 0 },
  attemptCount: 0,
  attempts: [],
  ...overrides
})

function reportFileProof (tamper, opts = {}) {
  // v10 is v9 recorded without Tokyo Toshokan; v9 is v8's walk plus the deletion gate: every
  // v8 fixture path applies to both.
  if (opts.v10Profile) opts = { ...opts, v9Profile: true }
  if (opts.v9Profile) opts = { ...opts, v8Profile: true }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-benchmark-file-proof-'))
  try {
    const runtimeExtra = opts.runtimeExtraTarget || opts.runtimeOwnershipExtraTarget
    const target = runtimeExtra
      ? fixtureRuntimeExtraTargetSnapshot()
      : opts.runtimeProofRelationTruncation
        ? fixtureRuntimeProofRelationTruncationTargetSnapshot()
        : opts.catalogMovie ? fixtureCatalogMovieTargetSnapshot()
          : opts.sourceCatalog ? fixtureSourceCatalogTargetSnapshot()
            : opts.datedRelations ? fixtureDatedRelationsTargetSnapshot() : fixtureTargetSnapshot()
    if (opts.runtimeOwnershipExtraTarget) {
      const mappings = target.targetEvidence.aniZipMapping
      mappings.mappings.anidb_id = 42
      target.anidbAid = 42
      target.mappingSha256 = sha256(JSON.stringify(mappings))
      target.targetEvidence.aniZipMappingFetch = targetMappingFetchReceipt(target.anilistId, mappings)
      rehashTargetEvidence(target)
    }
    if (opts.topMalLibrary) {
      target.listStatus = 'PLANNING'
      target.progress = 0
      target.targetEvidence.media.listStatus = 'PLANNING'
      target.targetEvidence.media.progress = 0
      target.targetEvidence.runtimeTarget.listStatus = 'PLANNING'
      rehashTargetEvidence(target)
    }
    const library = opts.topMalLibrary
      ? topMalLibraryForTarget(target)
      : opts.userMalLibrary
        ? userMalLibraryForTarget(target)
        : {
            schemaVersion: LIBRARY_SCHEMA_VERSION,
            exportedAt: null,
            entries: [{ ...target.targetEvidence.media, malRank: 1 }]
          }
    if (opts.targetedScope) {
      const first = library.malRanking.sourceRows[0]
      const sourceRows = [first, ...Array.from({ length: 9999 }, (_, index) => ({ ...first,
        malId: 1000 + index, rank: index + 2, rawRank: index + 2, title: `Unmapped target ${index}` }))]
      const rawSourceRows = sourceRows.map(({ rank, ...row }) => row)
      Object.assign(library.malRanking, { requestedLimit: 10000, sourceRows, rawSourceRows,
        deduplication: { ...library.malRanking.deduplication, rawFetchedThrough: 10000, rawFetchCeiling: 11000,
          rawSelectionThrough: 10000, duplicateRowsSkipped: 0, rawRowsSha256: sha256(JSON.stringify(rawSourceRows)),
          selectedRowsSha256: sha256(JSON.stringify(sourceRows)) } })
      library.unmappedMalRows = sourceRows.slice(1).map(row => {
        const response = { mappings: { mal_id: row.malId } }
        return { ...row, anizipResolution: { ...library.unmappedMalRows[0].anizipResolution,
          malId: row.malId, endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=${row.malId}`,
          response, responseSha256: sha256(JSON.stringify(response)) } }
      })
    }
    if (typeof opts.libraryMutator === 'function') opts.libraryMutator(library, target)
    const libraryPath = path.join(dir, 'library-selftest.json')
    fs.writeFileSync(libraryPath, JSON.stringify(library, null, 2))
    const torrentName = runtimeExtra
      ? '[Group] Example Saga OVA Season 2 [1080p]'
      : opts.catalogMovie ? '[Group] Kimi no Na wa. [1080p]'
        : opts.sourceCatalog ? '[Group] Arbor Season 2 [1080p]' : '[Group] Example Saga Season 2 [1080p]'
    const primaryFileName = opts.primaryFileName ? opts.primaryFileName : runtimeExtra
      ? 'Example Saga OVA - 01.mkv'
      : opts.multipleExplicitRuntimeFiles
        ? 'Example Saga S02 - 01 [1080p].mkv'
        : opts.catalogMovie ? '[Group] Kimi no Na wa..mkv'
          : opts.sourceCatalog ? 'Arbor S02 - 01.mkv' : 'Example Saga S02 - 01.mkv'
    const torrentFiles = opts.legacyWorkerFileHashCollision
      ? [{
          length: 700_000_000,
          path: [Buffer.from('Season 01'), Buffer.from('Example Saga S02E01.mkv')]
        }, {
          length: 700_000_000,
          path: [Buffer.from('Season 02'), Buffer.from('Example Saga S02E01.mkv')]
        }]
      : opts.runtimeProofRelationTruncation
        ? [{
            length: 700_000_000,
            path: [Buffer.from('Video'), Buffer.from('Example Saga S02 - 01.mkv')]
          }, {
            length: 700_000_000,
            path: [Buffer.from('Video'), Buffer.from('Wrong Sibling - Feature.mkv')]
          }]
      : [{
          length: 700_000_000,
          path: [Buffer.from('Video'), Buffer.from(primaryFileName)]
        }]
    if (opts.multipleExplicitRuntimeFiles) {
      torrentFiles.push({
        length: 600_000_000,
        path: [Buffer.from('Video'), Buffer.from('Example Saga S02 - 01 [720p].mkv')]
      })
    }
    if (opts.dangerousTorrent) {
      // This file is deliberately outside the delivery plan. The raw manifest safety veto
      // must still prevent the otherwise correct episode from being certified.
      torrentFiles.push({ length: 1, path: [Buffer.from('install.exe')] })
    }
    const rawTorrent = toTorrentFile({
      ...(opts.udpFallback ? { announce: [OPENTRACKR_UDP_ENDPOINT] } : {}),
      info: {
        name: Buffer.from(torrentName),
        'piece length': 16_384,
        pieces: Buffer.alloc(20),
        files: torrentFiles
      }
    })
    // Derived once from the fixture's immutable `info` dictionary. The report subsequently
    // parses rawTorrent itself, so a drift here turns the ready fixture red immediately.
    const infoHash = createHash('sha1').update(bencode.encode(bencode.decode(rawTorrent).info)).digest('hex')
    const selected = {
      title: runtimeExtra
        ? '[Group] Example Saga OVA Season 2 - 01 [1080p]'
        : opts.catalogMovie ? '[Group] Your Name. (Dual Audio) (BD 1080p) | Kimi no Na wa. (v2)'
          : opts.sourceCatalog ? '[Group] Arbor S02E01 [1080p]' : '[Group] Example Saga S02E01 [1080p]',
      infoHash,
      guid: opts.catalogMovie ? 'https://nyaa.si/view/1426521' : opts.nyaaGuid ? 'https://nyaa.si/view/4242' : infoHash,
      link: 'https://example.test/download/1.torrent',
      host: 'nyaa',
      group: 'Group',
      isPack: false,
      seadex: false,
      seeders: 10,
      kind: 'torrent',
      matchedEpisode: 1
    }
    if (opts.runtimeProofRelationTruncation) {
      selected.fileIdx = 1
      selected.fileIdxPath = 'Wrong Sibling - Feature.mkv'
      selected.fileIdxSource = 'torrentio'
      selected.fileIdxConflict = []
    }
    const candidateInput = {
      title: selected.title,
      name: null,
      link: selected.link,
      guid: selected.guid,
      infoHash: selected.infoHash,
      infoHashV1: selected.infoHash,
      host: selected.host,
      kind: selected.kind,
      trusted: false,
      trustLevel: null,
      remake: false,
      seeders: selected.seeders,
      leechers: null,
      size: '',
      sizeIsPerFile: false,
      pubDate: null,
      date: null,
      isBatch: false,
      videoResolution: null,
      fallbackLanguage: !!opts.rawPool,
      languageLabel: opts.rawPool ? 'RAW' : null,
      seadex: false,
      seadexBest: false,
      releaseGroup: null,
      episodeAddressed: false,
      sourceAnilistId: null,
      toshoUrl: null,
      nyaaUrl: null,
      nzbUrl: null,
      mirrors: [],
      queryRoles: [],
      sourceFiles: [],
      fileIdx: selected.fileIdx ?? null,
      fileIdxPath: selected.fileIdxPath ?? null,
      fileIdxSource: selected.fileIdxSource ?? null,
      fileIdxConflict: []
    }
    selected.strictCandidateInput = candidateInput
    const torrentManifest = {
      infoHash,
      name: torrentName,
      files: [
        ...(opts.legacyWorkerFileHashCollision
          ? [
              { path: `${torrentName}/Season 01/Example Saga S02E01.mkv`, length: 700_000_000 },
              { path: `${torrentName}/Season 02/Example Saga S02E01.mkv`, length: 700_000_000 }
            ]
          : opts.runtimeProofRelationTruncation
            ? [
                { path: `${torrentName}/Video/Example Saga S02 - 01.mkv`, length: 700_000_000 },
                { path: `${torrentName}/Video/Wrong Sibling - Feature.mkv`, length: 700_000_000 }
              ]
          : [
              { path: `${torrentName}/Video/${primaryFileName}`, length: 700_000_000 },
              ...(opts.multipleExplicitRuntimeFiles
                ? [{ path: `${torrentName}/Video/Example Saga S02 - 01 [720p].mkv`, length: 600_000_000 }]
                : [])
            ]),
        ...(opts.dangerousTorrent ? [{ path: `${torrentName}/install.exe`, length: 1 }] : [])
      ]
    }
    const referenceHtml = `<div>Info hash:</div><div><kbd>${infoHash}</kbd></div><a href="/download/1426521.torrent">Torrent</a>` +
      '<div id="torrent-description">[Kimi no Na wa.](https://myanimelist.net/anime/32281/Kimi_no_Na_wa)</div>'
    const sourceJson = JSON.stringify({ info_hash: infoHash, anidb_aid: opts.sourceCatalogUnassigned ? null : 42, title: selected.title })
    const catalogReference = opts.catalogMovie ? { version: CATALOG_REFERENCE_VERSION, url: selected.guid,
      status: 'fetched', html: referenceHtml, sha256: sha256(referenceHtml) }
      : opts.sourceCatalog ? { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
          url: animetoshoCatalogReferenceUrl(selected), status: 'fetched', json: sourceJson, sha256: sha256(sourceJson) } : null
    const delivery = seasonalManifestDeliverySelection(target, selected.title, torrentManifest, {
      candidateGuid: selected.guid,
      catalogReference,
      resolvedEpisode: selected.matchedEpisode,
      fileIndexHints: deliveryFileIndexHintsForCandidate(selected)
    })
    const torrentSha256 = sha256(rawTorrent)
    const torrentEvidencePath = `selected-torrent-metadata/${infoHash}-${torrentSha256}.torrent`
    const evidencePath = path.join(dir, ...torrentEvidencePath.split('/'))
    fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
    fs.writeFileSync(evidencePath, rawTorrent)
    const fileRecord = {
      version: BENCHMARK_FILE_VERIFIER_VERSION,
      groupListing: [],
      catalogReference,
      source: 'http_torrent',
      url: selected.link,
      fetchStatus: 'fetched',
      fetchReason: null,
      metadataResolver: {
        version: SELECTED_TORRENT_METADATA_VERSION,
        expectedInfoHash: infoHash,
        budgetMs: TORRENT_METADATA_RESOLVER_BUDGET_MS,
        elapsedMs: 100,
        deadlineExhausted: false,
        attempts: [{
          method: 'candidate_direct_http',
          source: 'http_torrent',
          url: selected.link,
          status: 'fetched',
          reason: null
        }]
      },
      postCascadeTransport: {
        version: 'selected-torrent-post-cascade-verification-v1',
        binding: 'strict_transport_explicit_get_only',
        strictTransportVersion: STRICT_TRANSPORT_VERSION,
        cascadeRunId: 'selftest-1',
        cascadeTargetId: 1,
        expectedInfoHash: infoHash,
        metadataResolverVersion: SELECTED_TORRENT_METADATA_VERSION
      },
      manifest: torrentManifest,
      manifestSha256: sha256(JSON.stringify(torrentManifest)),
      torrentEvidenceVersion: BENCHMARK_TORRENT_EVIDENCE_VERSION,
      torrentEvidencePath,
      torrentSha256,
      torrentBytes: rawTorrent.byteLength,
      deliveryPlan: delivery.deliveryPlan,
      deliverySelectedFileIndexes: delivery.selectedFileIndexes,
      deliveryWholePackFallback: delivery.wholePackFallback,
      deliveryUsedFileIndexHint: !!delivery.usedFileIndexHint,
      deliveryFileIndexHintStatus: delivery.fileIndexHintStatus || null,
      verification: verifyBenchmarkTorrentManifest(selected, target, torrentManifest, { ...delivery, catalogReference })
    }
    if (opts.runtimeOwnershipExtraTarget) {
      const json = JSON.stringify({ info_hash: infoHash, anidb_aid: target.anidbAid })
      fileRecord.runtimeOwnershipCatalogReference = {
        version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
        url: animetoshoCatalogReferenceUrl(selected), status: 'fetched',
        json, sha256: sha256(json)
      }
    }
    const selection = {
      picker: 'cascadeSearch+pickAcceptableRelease',
      policy: STRICT_POLICY_PROFILE,
      ok: true,
      reason: null,
      selected,
      selectedCandidateIndex: 0,
      operationalFinality: {
        verdict: 'verified_measured_seeders',
        reason: 'source_measured_live_seeders',
        seeders: selected.seeders
      },
      pick: {
        winner: {
          releaseGroup: 'Group',
          preferredSlot: null,
          resolution: '1080',
          parsedEpisode: 1,
          matchedEpisode: 1,
          title: selected.title,
          hash: infoHash,
          kind: 'torrent',
          resolutionUsed: '1080'
        },
        ranked: [{
          title: selected.title,
          hash: infoHash,
          group: 'Group',
          seeders: 10,
          trusted: false,
          seadex: false,
          kind: 'torrent',
          qualityScore: 0,
          totalScore: 0,
          ladderSection: null
        }]
      },
      skips: [],
      selectedFileManifestAvailable: true,
      verification: verifyBenchmarkCandidate(selected, target),
      selectedFileVerification: fileRecord
    }
    if (opts.oversizeSelected) {
      // A 3 GB single above the 1.5 GB standard ceiling with nothing in band: the v8 picker
      // takes it as the smallest oversized release and records why; v2–v7 refuse it.
      candidateInput.size = 3_000_000_000
      selection.skips = [{ anilistId: target.anilistId, episode: 1, status: 'skipped', reason: 'over_size_band',
        title: selected.title, group: 'Group', hash: infoHash,
        sizePolicy: { ceiling: 'standard', band: 'huge', bytes: 3_000_000_000, bytesPerEpisode: 3_000_000_000,
          episodesCovered: 1, sizeIsPerFile: false, episodeMinutes: 24 } }]
      const sizeFallback = oversizeFallbackEvidence(3_000_000_000, { title: selected.title, hash: infoHash, seeders: selected.seeders })
      if (opts.oversizeNearPeer != null) {
        // A second oversized release 1.2x the selected one's size: within the health
        // override's reach. A peer short of the override's seeder bar leaves the smaller
        // selected release in place; a clearly healthier one makes the v8 picker take the
        // peer, and a recorded smallest-first pick no longer replays.
        selection.skips.push({ anilistId: target.anilistId, episode: 1, status: 'skipped', reason: 'over_size_band',
          title: selected.title.replace(/^\[Group\]/, '[Peer]'), group: 'Peer', hash: 'c'.repeat(40),
          sizePolicy: { ceiling: 'standard', band: 'huge', bytes: 3_600_000_000, bytesPerEpisode: 3_600_000_000,
            episodesCovered: 1, sizeIsPerFile: false, episodeMinutes: 24 } })
        sizeFallback.overCeiling = 2
      }
      selection.pick.winner.sizeFallback = { ...sizeFallback }
      selection.pick.sizeFallback = { ...sizeFallback }
    }
    const candidatePool = [candidateInput]
    if (opts.oversizeSelected && opts.oversizeNearPeer != null) {
      // Another group's release: the override never chooses between two releases of one group.
      candidatePool.push({ ...structuredClone(candidateInput), title: candidateInput.title.replace(/^\[Group\]/, '[Peer]'),
        infoHash: 'c'.repeat(40), infoHashV1: 'c'.repeat(40),
        guid: 'https://nyaa.si/view/998', link: 'https://nyaa.si/download/998.torrent', size: 3_600_000_000,
        seeders: opts.oversizeNearPeer })
    }
    const policy = strictPolicy(opts.v10Profile ? V10_PROFILE : opts.v9Profile ? V9_PROFILE : opts.v8Profile ? 'all_content_verified_selection_v8' : opts.v7Profile ? 'all_content_verified_selection_v7' : opts.v6Profile ? 'all_content_verified_selection_v6' : opts.v5Profile ? 'all_content_verified_selection_v5' : opts.seederProfile ? 'all_content_verified_selection_v4' : opts.verifiedDelivery ? opts.verifiedSix ? 'all_content_verified_selection_v3' : 'all_content_verified_selection_v2' : STRICT_POLICY_PROFILE)
    if (opts.verifiedDelivery) {
      selection.policy = policy.profileVersion
      selection.deliverySelection = {
        version: opts.v9Profile ? 'verified-selection-v8' : opts.v8Profile ? 'verified-selection-v7' : opts.v7Profile ? 'verified-selection-v6' : opts.v6Profile ? 'verified-selection-v5' : opts.v5Profile ? 'verified-selection-v4' : opts.seederProfile ? 'verified-selection-v3' : opts.verifiedSix ? 'verified-selection-v2' : 'verified-selection-v1', initialSelectedCandidateIndex: 0,
        attempts: [{ selected: structuredClone(selected), selectedCandidateIndex: 0, pick: structuredClone(selection.pick),
          skips: structuredClone(selection.skips), selectedFileVerification: structuredClone(fileRecord), decision: 'accepted', reason: 'verified_delivery' }],
        finalAttemptIndex: 0, reason: 'verified_delivery'
      }
      if (opts.v6Profile || opts.v7Profile || opts.v8Profile) selection.deliverySelection.continuationReason = null
    }
    let initialSelection = selection
    if (opts.verifiedRetry) {
      const rejectedAttempts = []
      const rejectedCount = opts.verifiedRetryCount || 1
      for (let index = 0; index < rejectedCount; index++) {
        const unsafeInfo = bencode.decode(rawTorrent).info
        const executable = `install-${index}.exe`
        if (opts.availabilityRetry) unsafeInfo.comment = Buffer.from(`availability-${index}`)
        else {
          // The episode itself is an executable (`- 01.mkv.exe`): nothing can be delivered with it left out, so the
          // all-files veto stands. An executable beside a real episode is left out instead (refusal audit N2).
          const video = unsafeInfo.files.find(file => Buffer.from(file.path.at(-1)).toString() === primaryFileName)
          video.path = [...video.path.slice(0, -1), Buffer.from(`${primaryFileName}.exe`)]
          unsafeInfo.files.push({ length: 1, path: [Buffer.from(executable)] })
        }
        const unsafeTorrent = toTorrentFile({ info: unsafeInfo })
        const unsafeHash = createHash('sha1').update(bencode.encode(unsafeInfo)).digest('hex')
        const first = JSON.parse(JSON.stringify(selection.deliverySelection.attempts[0]).replaceAll(infoHash, unsafeHash))
        first.selectedCandidateIndex = index
        first.selected.seeders = 20 + rejectedCount - index
        first.selected.strictCandidateInput.seeders = first.selected.seeders
        first.pick.ranked[0].seeders = first.selected.seeders
        const record = first.selectedFileVerification
        if (!opts.availabilityRetry) {
          const video = record.manifest.files.find(file => file.path.endsWith(`/${primaryFileName}`))
          video.path = `${video.path}.exe`
          record.manifest.files.push({ path: `${torrentName}/${executable}`, length: 1 })
        }
        record.manifestSha256 = sha256(JSON.stringify(record.manifest))
        record.torrentSha256 = sha256(unsafeTorrent)
        record.torrentBytes = unsafeTorrent.byteLength
        record.torrentEvidencePath = `selected-torrent-metadata/${unsafeHash}-${record.torrentSha256}.torrent`
        fs.writeFileSync(path.join(dir, ...record.torrentEvidencePath.split('/')), unsafeTorrent)
        const unsafeDelivery = seasonalManifestDeliverySelection(target, first.selected.title, record.manifest, { candidateGuid: first.selected.guid, resolvedEpisode: first.selected.matchedEpisode })
        Object.assign(record, { deliveryPlan: unsafeDelivery.deliveryPlan, deliverySelectedFileIndexes: unsafeDelivery.selectedFileIndexes,
          deliveryWholePackFallback: unsafeDelivery.wholePackFallback, deliveryUsedFileIndexHint: !!unsafeDelivery.usedFileIndexHint,
          deliveryFileIndexHintStatus: unsafeDelivery.fileIndexHintStatus || null,
          verification: verifyBenchmarkTorrentManifest(first.selected, target, record.manifest, unsafeDelivery) })
        first.decision = 'rejected'
        first.reason = 'unsafe_torrent'
        rejectedAttempts.push(first)
      }
      candidatePool.unshift(...rejectedAttempts.map(attempt => attempt.selected.strictCandidateInput))
      selection.selectedCandidateIndex = rejectedCount
      selection.deliverySelection.attempts[0].selectedCandidateIndex = rejectedCount
      selection.deliverySelection.attempts.unshift(...rejectedAttempts)
      selection.deliverySelection.finalAttemptIndex = rejectedCount
      initialSelection = { ...selection, ...rejectedAttempts[0] }
    }
    if (opts.verifiedAllRejected) {
      selection.deliverySelection.attempts[0].decision = 'rejected'
      selection.deliverySelection.attempts[0].reason = 'unsafe_torrent'
      selection.deliverySelection.finalAttemptIndex = null
      selection.deliverySelection.reason = 'candidate_pool_exhausted'
      initialSelection = { ...selection, ok: true, reason: null }
      selection.ok = false
      selection.reason = 'candidate_pool_exhausted'
    }
    if (opts.seederProfile) {
      selection.deliverySelection.terminalPick = null
      const receiptFor = (value, count) => {
        const hashes = (Array.isArray(value) ? value : [value]).sort()
        // `count` is one figure for every hash, or a { hash: figure } record.
        const countOf = hash => isPlainCountRecord(count) ? count[hash] : count
        const body = bencode.encode({ files: Object.fromEntries(hashes.map(hash => [hash, countOf(hash) == null ? {} : { complete: countOf(hash) }])) })
        const startedAt = '2026-09-01T00:00:02.000Z'
        const finishedAt = '2026-09-01T00:00:02.100Z'
        const endpoint = 'http://nyaa.tracker.wf:7777/scrape'
        return { version: 'seeder-scrape-v1', hashes, endpoint, budgetMs: 8000, startedAt, finishedAt,
          requests: [{ hashes, url: `${endpoint}?${hashes.map(hash => `info_hash=${hash.match(/../g).map(byte => `%${byte.toUpperCase()}`).join('')}`).join('&')}`,
            startedAt, finishedAt, status: 'fetched', httpStatus: 200,
            bodyBase64: Buffer.from(body).toString('base64'), bodySha256: sha256(body), reason: null }] }
      }
      const winner = selection.deliverySelection.attempts.at(-1)
      selected.seeders = candidateInput.seeders = selected.strictCandidateInput.seeders = null
      winner.selected.seeders = winner.selected.strictCandidateInput.seeders = null
      selection.pick.ranked[0].seeders = winner.pick.ranked[0].seeders = null
      const count = opts.seederUnknown ? null : 7
      fileRecord.seederScrape = receiptFor(infoHash, count)
      winner.selectedFileVerification.seederScrape = structuredClone(fileRecord.seederScrape)
      selection.pick.seederScrapes = winner.pick.seederScrapes = [structuredClone(fileRecord.seederScrape)]
      // The production picker projects a validated tracker measurement into its ranked
      // winner while preserving the original listing's unknown count. Keep that distinction
      // in the fixture so the report can verify both fields against the raw receipt.
      if (count != null) selection.pick.ranked[0].seeders = winner.pick.ranked[0].seeders = count
      if (opts.oversizeSelected && opts.oversizeNearPeer != null) {
        // The peer is unmeasured in the listing too, so the picker scrapes both oversized rows
        // in one request and the override is judged on the tracker's counts.
        const peerHash = candidatePool[1].infoHash
        candidatePool[1].seeders = null
        const pickReceipt = receiptFor([infoHash, peerHash], { [infoHash]: count, [peerHash]: opts.oversizeNearPeer })
        selection.pick.seederScrapes = winner.pick.seederScrapes = [structuredClone(pickReceipt)]
        // Delivery reuses the picker's measurement, so the inspection carries the same receipt.
        fileRecord.seederScrape = structuredClone(pickReceipt)
        winner.selectedFileVerification.seederScrape = structuredClone(pickReceipt)
      }
      selection.operationalFinality = count == null
        ? { verdict: 'unproven', reason: 'node_seeder_scrape_unavailable', seeders: null, productionBehavior: 'scrape_then_maybe_repick' }
        : { verdict: 'verified_tracker_seeders', reason: 'tracker_measured_live_seeders', seeders: count }
      if (opts.oversizeSelected && opts.oversizeDeliveryCount != null) {
        // The picker's own scrape returned no count for the oversized row; the inspection's
        // fresh tracker receipt is the first count. A live count below the seeder floor is
        // still a live swarm, so verified delivery accepts it in both tiers. The 'rejected'
        // variant records a rejection the verified manifest and live count do not support,
        // which the replay must refuse.
        selection.pick.seederScrapes = winner.pick.seederScrapes = [receiptFor(infoHash, null)]
        selection.pick.ranked[0].seeders = winner.pick.ranked[0].seeders = null
        fileRecord.seederScrape = receiptFor(infoHash, opts.oversizeDeliveryCount)
        winner.selectedFileVerification.seederScrape = structuredClone(fileRecord.seederScrape)
        selection.operationalFinality = { verdict: 'verified_tracker_seeders', reason: 'tracker_measured_live_seeders', seeders: opts.oversizeDeliveryCount }
        if (opts.oversizeDeliveryRecorded === 'rejected') {
          winner.decision = 'rejected'
          winner.reason = 'contradicted_delivery'
          selection.deliverySelection.finalAttemptIndex = null
          selection.deliverySelection.reason = 'candidate_pool_exhausted'
          if (opts.v8Profile) selection.deliverySelection.continuationReason = null
          initialSelection = { ...selection, ok: true, reason: null }
          selection.ok = false
          selection.reason = 'candidate_pool_exhausted'
        }
      }
      if (opts.seederZeroFirst) {
        const first = selection.deliverySelection.attempts[0]
        first.selectedFileVerification = { fetchReason: 'no_seeders', verification: { verdict: 'unavailable' }, seederScrape: receiptFor(first.selected.infoHash, 0) }
        first.decision = 'rejected'
        first.reason = 'dead_swarm'
        first.selected.seeders = first.selected.strictCandidateInput.seeders = null
        first.pick.ranked[0].seeders = null
        candidatePool[0].seeders = null
        first.pick.seederScrapes = [receiptFor(candidatePool.map(candidate => candidate.infoHash), null)]
      }
      if ((opts.v6Profile || opts.v7Profile || opts.v8Profile) && opts.seederUnknown) {
        winner.decision = 'unproven'
        winner.reason = 'availability_unproven'
        selection.deliverySelection.reason = 'verified_delivery_availability_unknown'
        selection.deliverySelection.continuationReason = candidatePool.length >= (opts.v7Profile || opts.v8Profile ? 7 : 6) ? 'delivery_attempt_limit' : 'candidate_pool_exhausted'
      }
      if (opts.availabilityRetry) {
        for (const first of selection.deliverySelection.attempts.slice(0, -1)) {
          first.selected.seeders = first.selected.strictCandidateInput.seeders = null
          candidatePool[first.selectedCandidateIndex].seeders = null
          first.pick.ranked[0].seeders = null
          first.pick.seederScrapes = [receiptFor(candidatePool.slice(first.selectedCandidateIndex).map(candidate => candidate.infoHash), null)]
          first.selectedFileVerification.seederScrape = receiptFor(first.selected.infoHash, null)
          first.decision = 'unproven'
          first.reason = 'availability_unproven'
        }
        if (opts.seederUnknown) {
          const first = selection.deliverySelection.attempts[0]
          Object.assign(selection, structuredClone(first))
          selection.verification = verifyBenchmarkCandidate(selection.selected, target)
          selection.deliverySelection.finalAttemptIndex = 0
        }
      }
      if (opts.udpFallback) {
        const timestamp = '2026-09-01T00:00:02.200Z'
        const packet = (action, transactionId, requestBytes, responseBytes) => ({
          action, transactionId, startedAt: timestamp, finishedAt: timestamp,
          requestBase64: requestBytes.toString('base64'), requestSha256: sha256(requestBytes),
          responseBase64: responseBytes.toString('base64'), responseSha256: sha256(responseBytes),
          responseAddress: '127.0.0.1', responsePort: 1337
        })
        const connection = Buffer.from('0102030405060708', 'hex')
        const connectRequest = Buffer.alloc(16)
        connectRequest.writeBigUInt64BE(0x41727101980n)
        connectRequest.writeUInt32BE(123, 12)
        const connectResponse = Buffer.alloc(16)
        connectResponse.writeUInt32BE(123, 4)
        connection.copy(connectResponse, 8)
        const scrapeRequest = Buffer.alloc(36)
        connection.copy(scrapeRequest)
        scrapeRequest.writeUInt32BE(2, 8)
        scrapeRequest.writeUInt32BE(456, 12)
        Buffer.from(infoHash, 'hex').copy(scrapeRequest, 16)
        const scrapeResponse = Buffer.alloc(20)
        scrapeResponse.writeUInt32BE(2)
        scrapeResponse.writeUInt32BE(456, 4)
        scrapeResponse.writeUInt32BE(opts.udpZero ? 0 : 7, 8)
        const udp = { version: OPENTRACKR_SCRAPE_VERSION, hashes: [infoHash], endpoint: OPENTRACKR_UDP_ENDPOINT,
          budgetMs: OPENTRACKR_SCRAPE_BUDGET_MS, startedAt: timestamp, finishedAt: timestamp,
          remoteAddress: '127.0.0.1', remotePort: 1337, torrentSha256: sha256(rawTorrent),
          packets: [packet(0, 123, connectRequest, connectResponse), packet(2, 456, scrapeRequest, scrapeResponse)] }
        fileRecord.seederScrape = udp
        winner.selectedFileVerification.seederScrape = structuredClone(udp)
        if (!opts.udpZero) {
          winner.decision = 'accepted'
          winner.reason = 'verified_delivery'
          selection.deliverySelection.reason = 'verified_delivery'
          selection.deliverySelection.continuationReason = null
          selection.operationalFinality = { verdict: 'verified_tracker_seeders', reason: 'tracker_measured_live_seeders', seeders: 7 }
        }
      }
      if (opts.inBandOutcome) {
        // v8 in-band outcome classes. The in-band winner's attempt ends in opts.inBandOutcome;
        // a real, verifiable 30 GB single of the same episode sits above the standard ceiling.
        // opts.tailOutcome says what the ledger records next: 'taken' (the oversized row is
        // re-picked with sizeFallback and verified) or 'refused' (the strict re-pick ends at
        // over_size_band, so the walk stops and production retries next poll). Production opens
        // the oversized tier only after a dead swarm or a contradicted/unsafe manifest.
        const ledger = selection.deliverySelection
        const first = ledger.attempts[0]
        const tailFileName = 'Example Saga S02 - 01.mkv'
        const tailInfo = { name: Buffer.from(torrentName), 'piece length': 16_384, pieces: Buffer.alloc(20),
          files: [{ length: 700_000_000, path: [Buffer.from('Video'), Buffer.from(tailFileName)] }],
          comment: Buffer.from('oversized-tail') }
        const tailTorrent = toTorrentFile({ info: tailInfo })
        const tailHash = createHash('sha1').update(bencode.encode(bencode.decode(tailTorrent).info)).digest('hex')
        const tailInput = { ...JSON.parse(JSON.stringify(candidateInput).replaceAll(infoHash, tailHash)), size: 30_000_000_000, seeders: 30,
          // opts.tailFallbackLanguage: the oversized row is a RAW (non-English) release while the
          // in-band winner is English, so the full-pool picker never reaches the RAW pass.
          ...(opts.tailFallbackLanguage ? { fallbackLanguage: true, languageLabel: 'RAW' } : {}) }
        const tailSelected = { ...JSON.parse(JSON.stringify(first.selected).replaceAll(infoHash, tailHash)), seeders: 30,
          strictCandidateInput: structuredClone(tailInput) }
        const tailRecord = JSON.parse(JSON.stringify(fileRecord).replaceAll(infoHash, tailHash))
        delete tailRecord.seederScrape
        tailRecord.manifest = { infoHash: tailHash, name: torrentName,
          files: [{ path: `${torrentName}/Video/${tailFileName}`, length: 700_000_000 }] }
        tailRecord.manifestSha256 = sha256(JSON.stringify(tailRecord.manifest))
        tailRecord.torrentSha256 = sha256(tailTorrent)
        tailRecord.torrentBytes = tailTorrent.byteLength
        tailRecord.torrentEvidencePath = `selected-torrent-metadata/${tailHash}-${tailRecord.torrentSha256}.torrent`
        fs.writeFileSync(path.join(dir, ...tailRecord.torrentEvidencePath.split('/')), tailTorrent)
        const tailDelivery = seasonalManifestDeliverySelection(target, tailSelected.title, tailRecord.manifest,
          { candidateGuid: tailSelected.guid, resolvedEpisode: tailSelected.matchedEpisode, fileIndexHints: deliveryFileIndexHintsForCandidate(tailSelected) })
        Object.assign(tailRecord, { deliveryPlan: tailDelivery.deliveryPlan, deliverySelectedFileIndexes: tailDelivery.selectedFileIndexes,
          deliveryWholePackFallback: tailDelivery.wholePackFallback, deliveryUsedFileIndexHint: !!tailDelivery.usedFileIndexHint,
          deliveryFileIndexHintStatus: tailDelivery.fileIndexHintStatus || null,
          verification: verifyBenchmarkTorrentManifest(tailSelected, target, tailRecord.manifest, { ...tailDelivery, catalogReference: null }) })
        candidatePool.push(tailInput)
        if (opts.hashlessInBand) {
          // An in-band row the walk can never attempt (no v1 hash), ranked below the winner.
          // Production's re-picks exclude it, yet the strict picker still accepts it, so the
          // band has a survivor and the oversized tier must stay shut (bandSurvivesOutsideWalk).
          candidatePool.push({ ...structuredClone(candidateInput), title: opts.hashlessInBand === true ? candidateInput.title.replace('[Group]', '[Other]') : opts.hashlessInBand,
            guid: `${candidateInput.guid}-hashless`, link: 'https://example.test/download/hashless.torrent',
            infoHash: null, infoHashV1: null, seeders: opts.hashlessSeeders ?? null })
        }
        const skip = { anilistId: target.anilistId, episode: 1, status: 'skipped', reason: 'over_size_band',
          title: tailInput.title, group: 'Group', hash: tailHash,
          sizePolicy: { ceiling: 'standard', band: 'huge', bytes: 30_000_000_000, bytesPerEpisode: 30_000_000_000,
            episodesCovered: 1, sizeIsPerFile: false, episodeMinutes: 24 } }
        // A RAW tail never enters the full-pool pick's accepted set (English rows exist), so
        // it is not even reported over the ceiling there.
        first.skips = opts.tailFallbackLanguage && !opts.rawPool ? [] : [structuredClone(skip)]
        if (opts.hashlessInBand && opts.hashlessSeeders === 0) {
          // The picker's zero-seed gate runs before the size tiers, so its skip comes first.
          const hashless = candidatePool.at(-1)
          first.skips.unshift({ anilistId: target.anilistId, episode: 1, status: 'skipped', reason: 'no_seeders',
            title: hashless.title, group: 'Other', hash: null, displayTitle: target.displayTitle, cover: target.cover })
        }
        const outcome = opts.inBandOutcome
        if (outcome === 'deadline') {
          // A metadata timeout: the bounded resolver closed its 45 s deadline with no manifest.
          installDeadlineMetadataTrace({ productionSelection: { selectedFileVerification: first.selectedFileVerification, selected: first.selected } })
          first.selectedFileVerification.verification = { verdict: 'unavailable' }
        } else if (outcome === 'unavailable') {
          // Metadata unavailable: every route tried, the magnet found no peers in its window.
          const holder = { productionSelection: { selectedFileVerification: first.selectedFileVerification, selected: first.selected } }
          installRetryableEidMagnetFallback(holder, dir, retryable503Receipts())
          const record = first.selectedFileVerification
          const last = record.metadataResolver.attempts.at(-1)
          Object.assign(last, { status: 'unavailable', reason: 'magnet_metadata_timeout_no_peers', peers: 0 })
          Object.assign(record, { fetchStatus: last.status, fetchReason: last.reason, manifest: null, manifestSha256: null,
            torrentEvidencePath: null, torrentSha256: null, torrentBytes: null, verification: { verdict: 'unavailable' } })
        } else if (outcome === 'dead') {
          // Unknown at pick time, a fresh scrape at inspection measured zero seeders.
          first.pick.seederScrapes = [receiptFor(candidatePool.filter(c => c.seeders == null).map(c => c.infoHash), null)]
          first.pick.ranked[0].seeders = null
          first.selectedFileVerification = { fetchReason: 'no_seeders', verification: { verdict: 'unavailable' }, seederScrape: receiptFor(infoHash, 0) }
        }
        const expected = { deadline: 'delivery_unavailable', unavailable: 'delivery_unavailable', dead: 'dead_swarm',
          unproven: 'delivery_unproven', contradicted: 'contradicted_delivery', unsafe: 'unsafe_torrent' }[outcome]
        // 'unproven', 'contradicted' and 'unsafe' come from the in-band torrent's own files
        // (opts.primaryFileName); derive the class from that real
        // manifest proof exactly as the replay will, so the fixture cannot drift silently.
        if (['unproven', 'contradicted', 'unsafe'].includes(outcome)) {
          const proof = first.selectedFileVerification.verification
          const actual = proof.torrentSafety?.verdict === 'rejected' ? 'unsafe_torrent'
            : proof.verdict === 'contradicted' ? 'contradicted_delivery'
            : proof.verdict === 'verified' && first.selectedFileVerification.deliverySelectedFileIndexes?.length > 0 &&
              first.selectedFileVerification.deliveryWholePackFallback !== true ? 'verified_delivery' : 'delivery_unproven'
          if (actual !== expected) throw new Error(`inBandOutcome fixture ${outcome} produced ${actual} (${proof.verdict})`)
        }
        first.decision = ['dead_swarm', 'contradicted_delivery', 'unsafe_torrent'].includes(expected) ? 'rejected' : 'unproven'
        first.reason = expected
        Object.assign(selection, structuredClone(first))
        delete selection.decision
        selection.reason = null
        initialSelection = { ...selection }
        ledger.continuationReason = null
        if (opts.tailOutcome === 'taken') {
          const sizeFallback = oversizeFallbackEvidence(30_000_000_000, { title: tailSelected.title, hash: tailHash, seeders: 30 })
          const tailPick = JSON.parse(JSON.stringify(selection.pick).replaceAll(infoHash, tailHash))
          tailPick.winner.sizeFallback = { ...sizeFallback }
          tailPick.ranked = [{ ...tailPick.ranked[0], seeders: 30 }]
          tailPick.seederScrapes = []
          tailPick.sizeFallback = { ...sizeFallback }
          const tailAttempt = { selected: tailSelected, selectedCandidateIndex: 1, pick: tailPick, skips: [structuredClone(skip)],
            selectedFileVerification: tailRecord, decision: 'accepted', reason: 'verified_delivery' }
          ledger.attempts.push(tailAttempt)
          ledger.finalAttemptIndex = 1
          ledger.reason = 'verified_delivery'
          ledger.terminalPick = null
          Object.assign(selection, { selected: structuredClone(tailSelected), selectedCandidateIndex: 1, pick: structuredClone(tailPick),
            skips: [structuredClone(skip)], selectedFileVerification: structuredClone(tailRecord), selectedFileManifestAvailable: true,
            verification: verifyBenchmarkCandidate(tailSelected, target),
            operationalFinality: { verdict: 'verified_measured_seeders', reason: 'source_measured_live_seeders', seeders: 30 } })
        } else {
          ledger.finalAttemptIndex = null
          ledger.reason = 'over_size_band'
          ledger.terminalPick = {
            preferredGroups: [...policy.settings.groups],
            attempts: [{ group: null, resolution: target.resolution || 'any', rejected: 0, reasons: {} }],
            overCeiling: 1
          }
          selection.ok = false
          selection.reason = 'over_size_band'
        }
      }
    }
    if (opts.oversizeTail) {
      // A second, oversized row left behind by an in-band winner whose swarm is unmeasured.
      // Production holds that verified in-band release and re-picks with the strict size
      // ceiling, so the oversized row ends the walk as a terminal over_size_band refusal.
      // opts.oversizeTail === 'displaced' instead records the ledger production no longer
      // writes: the oversized row taken as a second attempt over the held in-band release.
      const tailHash = 'b'.repeat(40)
      const tail = { ...structuredClone(candidatePool[0]), infoHash: tailHash, infoHashV1: tailHash,
        guid: 'https://nyaa.si/view/999', link: 'https://nyaa.si/download/999.torrent', size: 30_000_000_000, seeders: 30 }
      candidatePool.push(tail)
      const skip = { anilistId: target.anilistId, episode: 1, status: 'skipped', reason: 'over_size_band',
        title: tail.title, group: 'Group', hash: tailHash,
        sizePolicy: { ceiling: 'standard', band: 'huge', bytes: 30_000_000_000, bytesPerEpisode: 30_000_000_000,
          episodesCovered: 1, sizeIsPerFile: false, episodeMinutes: 24 } }
      selection.skips = [structuredClone(skip)]
      for (const attempt of selection.deliverySelection.attempts) attempt.skips = [structuredClone(skip)]
      selection.deliverySelection.continuationReason = 'over_size_band'
      selection.deliverySelection.terminalPick = {
        preferredGroups: [...policy.settings.groups],
        attempts: [{ group: null, resolution: target.resolution || 'any', rejected: 0, reasons: {} }],
        overCeiling: 1
      }
      if (opts.oversizeTail === 'displaced') {
        // The pre-9d192569 ledger: the oversized row re-picked over the held in-band release
        // and accepted as a second attempt.
        const ledger = selection.deliverySelection
        const held = ledger.attempts[0]
        const displacing = structuredClone(held)
        displacing.selected = { ...displacing.selected, infoHash: tailHash, infoHashV1: tailHash, guid: tail.guid,
          link: tail.link, size: tail.size, seeders: tail.seeders, strictCandidateInput: structuredClone(tail) }
        displacing.selectedCandidateIndex = 1
        const sizeFallback = oversizeFallbackEvidence(30_000_000_000, { title: tail.title, hash: tailHash, seeders: tail.seeders })
        displacing.pick = { ...displacing.pick, winner: { ...displacing.pick.winner, hash: tailHash, sizeFallback: { ...sizeFallback } },
          ranked: [{ ...displacing.pick.ranked[0], seeders: tail.seeders }], seederScrapes: [], sizeFallback: { ...sizeFallback } }
        displacing.decision = 'accepted'
        displacing.reason = 'verified_delivery'
        ledger.attempts.push(displacing)
        ledger.finalAttemptIndex = 1
        ledger.reason = 'verified_delivery'
        ledger.continuationReason = null
        ledger.terminalPick = null
        Object.assign(selection, { selected: structuredClone(displacing.selected), selectedCandidateIndex: 1,
          pick: structuredClone(displacing.pick), selectedFileVerification: structuredClone(displacing.selectedFileVerification) })
        initialSelection = { ...selection, ...structuredClone(held) }
      } else initialSelection = selection
    }
    for (const pick of [selection.pick, initialSelection?.pick, selection.deliverySelection?.terminalPick,
      ...(selection.deliverySelection?.attempts || []).map(attempt => attempt.pick)]) syncOversizeEvidence(pick)
    if (opts.v9Profile) initialSelection = applyV9Existence(selection, initialSelection, opts)
    const row = {
      id: 1,
      benchmarkScope: STRICT_SCOPE,
      benchmarkPolicy: policy,
      episode: 1,
      targetSnapshot: target,
      productionSelection: selection,
      strictReplay: strictReplay(initialSelection, candidatePool),
      status: 'ok'
    }
    if (opts.verifiedRetry || opts.inBandOutcome) row.strictReplay.transport.requests[0].parsedItemCount = candidatePool.length
    if (opts.seederProfile) {
      const transport = row.strictReplay.transport
      transport.meta = { ...transport.meta, profileVersion: policy.profileVersion }
      const receipt = row.strictReplay.cascade.pick.seederScrapes?.[0]
      if (receipt) {
      const request = receipt.requests[0]
      const trace = structuredClone(transport.requests[1])
      Object.assign(trace, { id: 3, host: 'nyaa.tracker.wf', url: request.url,
        runtimeInput: { kind: 'seeder_scrape', binding: 'strict_cascade_run', runId: transport.runId },
        request: { payload: { inputKind: 'seeder_scrape', caller: 'globalThis.fetch' }, options: {} },
        startedAt: request.startedAt, finishedAt: request.finishedAt, durationMs: 100,
        byteLength: Buffer.from(request.bodyBase64, 'base64').length, sha256: request.bodySha256 })
      Object.assign(trace.attempts[0], { startedAt: trace.startedAt, finishedAt: trace.finishedAt, durationMs: 100,
        byteLength: trace.byteLength, sha256: trace.sha256 })
      if (opts.seederPreflight) {
        const preflightReceipt = structuredClone(receipt)
        preflightReceipt.startedAt = '2026-09-01T00:00:01.500Z'
        preflightReceipt.finishedAt = '2026-09-01T00:00:01.600Z'
        Object.assign(preflightReceipt.requests[0], { startedAt: preflightReceipt.startedAt, finishedAt: preflightReceipt.finishedAt })
        row.strictReplay.cascade.debug.waveEGate.seederScrapes = [preflightReceipt]
        const preflightTrace = structuredClone(trace)
        Object.assign(preflightTrace, { startedAt: preflightReceipt.startedAt, finishedAt: preflightReceipt.finishedAt })
        Object.assign(preflightTrace.attempts[0], { startedAt: preflightReceipt.startedAt, finishedAt: preflightReceipt.finishedAt })
        transport.requests.push(preflightTrace)
        transport.runtimeInputs.requestIds.push(3)
        trace.id = 4
      }
      transport.requests.push(trace)
      transport.runtimeInputs.requestIds.push(trace.id)
      transport.endedAt = request.finishedAt
      transport.sourceHealth = strictSearchSourceHealth(transport)
      }
    }
    if (opts.degradedSource) {
      const transport = row.strictReplay.transport
      const failed = structuredClone(transport.requests[0])
      // Tokyo Toshokan was the optional source of every pre-v10 run; v10 has none such left, and
      // an Anime Tosho title search (one try, no retry, under its host deadline) stands in.
      const degradedHost = opts.degradedHost ?? (opts.v10Profile ? 'animetosho' : 'tokyotosho')
      const degradedRoute = degradedHost === 'tokyotosho'
        ? { transportMethod: 'searchTokyoTosho', url: 'https://www.tokyotosho.info/rss.php?terms=Example&type=1' }
        : { transportMethod: 'searchAnimetosho', url: 'https://feed.animetosho.net/json?q=Example',
            request: { payload: { route: 'title', title: 'Example', episode: 1 },
              options: { deadlineAt: Date.parse(failed.attempts[0].startedAt) + 15_000 } } }
      Object.assign(failed, { id: transport.requests.length + 1, host: degradedHost, ...degradedRoute, parsedItemCount: 0,
        status: 500, error: 'HTTP 500', ok: false, retryPolicy: { kind: 'no_retry', retries: 0, baseDelayMs: 0 } })
      Object.assign(failed.attempts[0], { maxAttempts: 1, status: 500, error: 'HTTP 500', ok: false, retryable: true })
      transport.requests.push(failed)
      transport.sourceHealth = strictSearchSourceHealth(transport)
      selection.sourceDeliveryHealth = { version: 'source-delivery-health-v1', verdict: 'optional_source_degraded', discoveryComplete: false,
        failures: transport.sourceHealth.failures, fileProven: true, measuredSeeders: true }
    }
    const manifest = strictRunManifest(libraryPath, policy)
    if (opts.targetedScope) {
      const idsPath = path.join(dir, 'targeted-ids.json')
      fs.writeFileSync(idsPath, '[1]')
      manifest.targetedScope = readTargetedScope(idsPath, libraryPath, library)
      const { fingerprint, ...immutable } = manifest
      manifest.fingerprint = sha256(JSON.stringify(immutable))
    }
    if (opts.tvSubset) {
      const subset = createBenchmarkSubset(fs.readFileSync(libraryPath), 'TV')
      const subsetBytes = JSON.stringify(subset)
      fs.writeFileSync(path.join(dir, 'benchmark-subset.json'), subsetBytes)
      manifest.subset = { version: subset.version, format: subset.format, sha256: sha256(subsetBytes), count: subset.count, sourceLibrarySha256: subset.sourceLibrarySha256 }
      const { fingerprint, ...immutable } = manifest
      manifest.fingerprint = sha256(JSON.stringify(immutable))
    }
    row.runManifestFingerprint = manifest.fingerprint
    if (opts.v9Profile && opts.existence === 'unconfirmed') row.status = opts.existenceStatus ?? 'unproven_source_failure'
    if (opts.v9Profile && opts.cacheRecovered) recoverFirstSearchByCache(row.strictReplay.transport, opts.cacheRecovered)
    attachStrictRuntimeArtifacts(row, dir, manifest)
    if (tamper) tamper({ row, dir, manifest, library })
    fs.writeFileSync(path.join(dir, 'probe-1.json'), opts.probeText ?? JSON.stringify(row, null, 2))
    // The immutable artifact's source witness is the append-only strict entry journal,
    // intentionally not the mutable probe checkpoint.
    if (!opts.omitEntryJournal) {
      fs.writeFileSync(path.join(dir, 'entries.jsonl'), `${JSON.stringify(row)}\n`)
    }
    fs.writeFileSync(path.join(dir, 'benchmark-manifest.json'), JSON.stringify(manifest, null, 2))
    const outPath = path.join(dir, 'report.json')
    if (opts.preexistingOutput != null) fs.writeFileSync(outPath, String(opts.preexistingOutput))
    const reportArgs = [reportPath, '--dir', dir, '--out', outPath]
    if (opts.targetedScope && !opts.omitTargetedIds) reportArgs.push('--ids-file', path.join(dir, 'targeted-ids.json'))
    if (opts.tvSubset) reportArgs.push('--format', 'TV')
    if (opts.requireCurrentSource) reportArgs.push('--require-current-source')
    else if (!opts.useDefaultSourceMode) reportArgs.push('--allow-stale-source')
    if (opts.requireMalUniverse) {
      reportArgs.push('--require-mal-universe')
      if (!opts.omitExpectedMalRows) {
        reportArgs.push('--expect', String(opts.expectedMalRows ?? library?.malRanking?.sourceRows?.length ?? 1))
      }
    }
    const env = opts.mutateBeforePublish
      ? { ...process.env, SHIRU_REPORT_SELFTEST_MUTATE_BEFORE_PUBLISH: '1', ...opts.env }
      : { ...process.env, ...opts.env }
    if (opts.workers) reportArgs.push('--workers', String(opts.workers))
    if (opts.compareWorkers) {
      // The same corpus reported by one process and by `compareWorkers` replay workers: the raw
      // outputs (report bytes, stdout, exit) are returned side by side for a byte comparison.
      const single = spawnSync(process.execPath, reportArgs, { encoding: 'utf8', env })
      const singleText = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null
      if (singleText != null) fs.rmSync(outPath)
      const parallel = spawnSync(process.execPath, [...reportArgs, '--workers', String(opts.compareWorkers)], { encoding: 'utf8', env })
      const parallelText = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null
      return { single: { status: single.status, stdout: single.stdout, stderr: single.stderr, text: singleText },
        parallel: { status: parallel.status, stdout: parallel.stdout, stderr: parallel.stderr, text: parallelText } }
    }
    const reported = spawnSync(process.execPath, reportArgs, { encoding: 'utf8', env })
    if (opts.expectProcessFailure) {
      return {
        status: reported.status,
        stdout: reported.stdout,
        stderr: reported.stderr,
        outputExists: fs.existsSync(outPath),
        outputText: fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null
      }
    }
    if (![0, 2].includes(reported.status)) {
      throw new Error(`report process failed unexpectedly (${reported.status}): ${reported.stderr || reported.stdout}`)
    }
    const report = JSON.parse(fs.readFileSync(outPath, 'utf8'))
    const expectedStatus = report.strictReady ? 0 : 2
    if (reported.status !== expectedStatus) {
      throw new Error(`report exit ${reported.status} disagrees with strictReady=${report.strictReady}`)
    }
    return report
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

console.log('benchmark report evidence checks')

function checkMetadataLedgerEvidence () {
  const unavailableMagnet = (row, dir) => {
    installRetryableEidMagnetFallback(row, dir, retryable503Receipts())
    const selection = row.productionSelection
    const record = selection.selectedFileVerification
    const attempt = record.metadataResolver.attempts.at(-1)
    Object.assign(attempt, { status: 'unavailable', reason: 'magnet_metadata_timeout_no_peers', peers: 0 })
    Object.assign(record, { fetchStatus: attempt.status, fetchReason: attempt.reason,
      manifest: null, manifestSha256: null, torrentEvidencePath: null, torrentSha256: null,
      torrentBytes: null, verification: { verdict: 'unavailable' } })
    selection.selectedFileManifestAvailable = false
    row.status = 'unproven_metadata_failure'
    row.missClass = 'metadata_failure_retryable'
  }
  const magnet = reportFileProof(({ row, dir }) => unavailableMagnet(row, dir))
  check('bounded magnet timeout does not require an HTTP retry ledger',
    !magnet.integrity.selectedMetadataResolverInvalidIds.includes(1))
  check('magnet timeout still has no verified file evidence',
    magnet.counts.certifiedSelections === 0 && magnet.counts.unprovenMetadataFailures === 1)
  const missingHttp = reportFileProof(({ row, dir }) => {
    unavailableMagnet(row, dir)
    Object.assign(row.productionSelection.selectedFileVerification.metadataResolver.attempts[0],
      { status: 'unavailable', reason: 'torrent_metadata_timeout:8000ms' })
  })
  check('an actual HTTP timeout without retry receipts remains invalid',
    missingHttp.integrity.selectedMetadataResolverInvalidIds.includes(1))
  const invalidBudget = reportFileProof(({ row, dir }) => {
    unavailableMagnet(row, dir)
    row.productionSelection.selectedFileVerification.metadataResolver.budgetMs = 1
  })
  check('magnet timeout still requires the exact bounded resolver receipt',
    invalidBudget.integrity.selectedMetadataResolverInvalidIds.includes(1))
  const fallback = reportFileProof(({ row, dir }) => {
    const first = row.productionSelection.deliverySelection.attempts[0]
    const temporary = { ...row, productionSelection: { ...row.productionSelection, ...first } }
    unavailableMagnet(temporary, dir)
    first.selectedFileVerification = temporary.productionSelection.selectedFileVerification
    first.decision = 'unproven'
    first.reason = 'delivery_unavailable'
  }, { verifiedDelivery: true, verifiedRetry: true })
  check('a bounded magnet failure can precede an independently verified fallback', fallback.counts.certifiedSelections === 1)
  const fabricatedHttp = reportFileProof(({ row, dir }) => {
    unavailableMagnet(row, dir)
    row.productionSelection.selectedFileVerification.metadataResolver.attempts.at(-1).httpAttempts = retryable503Receipts()
  })
  check('magnet attempts cannot claim fabricated HTTP retry receipts', fabricatedHttp.integrity.selectedMetadataResolverInvalidIds.includes(1))
}
// verified-selection-v7 opens the oversized tier only when no in-band release can work: an
// in-band attempt that ended dead (fresh measured zero), contradicted or unsafe. Any other in-band
// outcome (metadata unavailable or timed out, manifest unproven) keeps every later re-pick
// strict, so the walk ends at over_size_band. The replay must reproduce both, and refuse
// each ledger that swaps them.
const OVERSIZE_HOLD_UNPROVEN_FILE = 'Example Saga S02 - NCOP.mkv'
// The only file the delivery plan can select is not a video: a contradicted manifest.
const OVERSIZE_HOLD_CONTRADICTED_FILE = 'Example Saga S02 - 01.txt'
// The episode itself an executable: no file can be delivered with it left out, so the all-files veto stands.
const EXECUTABLE_EPISODE_FILE = 'Example Saga S02 - 01.mkv.exe'
function checkOversizeHoldEvidence () {
  const base = { verifiedDelivery: true, seederProfile: true, v8Profile: true }
  const replayIssues = report => [...Object.values(report.integrity.strictReplayIssues || {}).flat(),
    ...Object.values(report.integrity.strictPickerReplayIssues || {}).flat()]
  const run = (outcome, extra, tailOutcome) => reportFileProof(null, { ...base, ...extra, inBandOutcome: outcome, tailOutcome })
  const diagnose = (name, report) => console.log(`${name}:`, JSON.stringify(replayIssues(report)), JSON.stringify(report.counts))
  for (const [outcome, extra] of [['deadline', {}], ['unavailable', {}], ['unproven', { primaryFileName: OVERSIZE_HOLD_UNPROVEN_FILE }]]) {
    const held = run(outcome, extra, 'refused')
    if (replayIssues(held).length) diagnose(`hold ${outcome}`, held)
    check(`v8 replay keeps the strict ceiling after an in-band ${outcome} attempt (terminal over_size_band)`,
      !replayIssues(held).length && held.counts.selected === 0)
    // POSSIBLY INACCURATE: a NOT PASS row whose replayed walk read a release's files and could not
    // prove them is in the bucket, with that release; a metadata failure (nothing read) is not. The
    // bucket sits inside NOT PASS and moves no PASS / NOT PASS count.
    const inaccurate = held.rows[0]?.possiblyInaccurate
    check(`possibly inaccurate: an in-band ${outcome} attempt ${outcome === 'unproven' ? 'files' : 'does not file'} its release in the bucket`,
      held.rows[0]?.verdict === 'NOT_PASS' && (outcome === 'unproven'
        ? inaccurate?.length === 1 && inaccurate[0].reason === 'files_unproven' && /^[a-f0-9]{40}$/.test(inaccurate[0].infoHash) &&
          Array.isArray(inaccurate[0].uncertainties) &&
          held.verdicts.possiblyInaccurate === 1 && held.verdicts.possiblyInaccurateByGroup.insufficient_evidence === 1
        : inaccurate === undefined && held.verdicts.possiblyInaccurate === 0) &&
      held.verdicts.pass === 0 && held.verdicts.notPass === 1)
    const displaced = run(outcome, extra, 'taken')
    if (!replayIssues(displaced).includes('delivery_repick_mismatch')) diagnose(`displaced ${outcome}`, displaced)
    check(`v8 replay refuses an oversized release taken after an in-band ${outcome} attempt`,
      replayIssues(displaced).includes('delivery_repick_mismatch') && displaced.counts.certifiedSelections === 0)
    check(`possibly inaccurate: a refused replay of an in-band ${outcome} walk files nothing`,
      displaced.rows[0]?.possiblyInaccurate === undefined && displaced.verdicts.possiblyInaccurate === 0)
  }
  {
    // A walk the replay refused files nothing, though its recorded attempts still read unproven: only a
    // replay-confirmed walk is the report's own finding. The same held walk as above, with its first
    // attempt's picker skips forged so the re-pick no longer reproduces it.
    const forged = reportFileProof(({ row }) => {
      row.productionSelection.deliverySelection.attempts[0].skips = [{ reason: 'forged_skip', title: 'forged', hash: 'f'.repeat(40) }]
    }, { ...base, primaryFileName: OVERSIZE_HOLD_UNPROVEN_FILE, inBandOutcome: 'unproven', tailOutcome: 'refused' })
    const attempts = forged.rows[0] && replayIssues(forged)
    check('possibly inaccurate: a walk the replay refused files nothing, though its attempts read unproven',
      attempts.length > 0 && forged.rows[0].verdict === 'NOT_PASS' && forged.rows[0].possiblyInaccurate === undefined &&
      forged.verdicts.possiblyInaccurate === 0)
  }
  for (const [outcome, extra] of [['dead', {}], ['contradicted', { primaryFileName: OVERSIZE_HOLD_CONTRADICTED_FILE }], ['unsafe', { primaryFileName: EXECUTABLE_EPISODE_FILE }]]) {
    const taken = run(outcome, extra, 'taken')
    if (replayIssues(taken).length) diagnose(`taken ${outcome}`, taken)
    check(`v8 replay opens the oversized tier after an in-band ${outcome} attempt`,
      !replayIssues(taken).length && taken.counts.selected === 1 && taken.counts.selectedFileVerified === 1)
    const refused = run(outcome, extra, 'refused')
    if (!replayIssues(refused).length) diagnose(`refused ${outcome}`, refused)
    check(`v8 replay refuses a strict refusal recorded after an in-band ${outcome} attempt`, replayIssues(refused).length > 0)
  }
  // A dead/contradicted/unsafe in-band attempt does not open the tier while a hashless
  // in-band row the picker accepts is still in the pool: the replay must refuse the taken
  // tail and accept the strict refusal. A hashless row the strict picker refuses (here a
  // listed-dead one) holds nothing.
  for (const [outcome, extra] of [['contradicted', { primaryFileName: OVERSIZE_HOLD_CONTRADICTED_FILE }], ['unsafe', { primaryFileName: EXECUTABLE_EPISODE_FILE }]]) {
    const held = run(outcome, { ...extra, hashlessInBand: true }, 'refused')
    if (replayIssues(held).length) diagnose(`hashless hold ${outcome}`, held)
    check(`v8 replay keeps the strict ceiling after an in-band ${outcome} attempt while a hashless in-band row survives`,
      !replayIssues(held).length && held.counts.selected === 0)
    const displaced = run(outcome, { ...extra, hashlessInBand: true }, 'taken')
    if (!replayIssues(displaced).includes('delivery_repick_mismatch')) diagnose(`hashless displaced ${outcome}`, displaced)
    check(`v8 replay refuses an oversized release taken over a hashless in-band survivor after an in-band ${outcome} attempt`,
      replayIssues(displaced).includes('delivery_repick_mismatch') && displaced.counts.certifiedSelections === 0)
  }
  for (const tailOutcome of ['taken', 'refused']) {
    const dead = run('contradicted', { primaryFileName: OVERSIZE_HOLD_CONTRADICTED_FILE, hashlessInBand: true, hashlessSeeders: 0 }, tailOutcome)
    const clean = !replayIssues(dead).length
    if (clean !== (tailOutcome === 'taken')) diagnose(`hashless dead ${tailOutcome}`, dead)
    check(tailOutcome === 'taken'
      ? 'v8 replay opens the oversized tier when the only hashless in-band row is listed dead'
      : 'v8 replay refuses a strict refusal held only by a dead hashless row', tailOutcome === 'taken' ? clean : replayIssues(dead).some(issue => issue.startsWith('delivery_')))
  }
  // A narrowed re-pick falls through to the RAW pass once the English in-band row is gone, a
  // pass the full-pool pick never reaches while it holds an English row. The oversized tier
  // stays shut there: a RAW tail taken after a contradicted English winner is refused, the
  // strict refusal replays clean. When the whole pool is RAW (the full-pool pick itself came
  // from that pass) the tier opens exactly as for English.
  for (const tailOutcome of ['taken', 'refused']) {
    const raw = run('contradicted', { primaryFileName: OVERSIZE_HOLD_CONTRADICTED_FILE, tailFallbackLanguage: true }, tailOutcome)
    const issues = replayIssues(raw)
    if (tailOutcome === 'taken' ? !issues.includes('delivery_repick_mismatch') : issues.length) diagnose(`raw tail ${tailOutcome}`, raw)
    check(tailOutcome === 'taken'
      ? 'v8 replay refuses an oversized RAW release taken after the English in-band release was contradicted'
      : 'v8 replay keeps the strict ceiling on the RAW pass when the full pool held an English release',
    tailOutcome === 'taken' ? issues.includes('delivery_repick_mismatch') && raw.counts.certifiedSelections === 0
      : !issues.length && raw.counts.selected === 0)
    const allRaw = run('contradicted', { primaryFileName: OVERSIZE_HOLD_CONTRADICTED_FILE, tailFallbackLanguage: true, rawPool: true }, tailOutcome)
    const allRawIssues = replayIssues(allRaw)
    if ((tailOutcome === 'taken') === (allRawIssues.length > 0)) diagnose(`all-raw ${tailOutcome}`, allRaw)
    check(tailOutcome === 'taken'
      ? 'v8 replay opens the oversized tier on the RAW pass when the full-pool pick came from it'
      : 'v8 replay refuses a strict refusal on an all-RAW pool after a contradicted in-band release',
    tailOutcome === 'taken' ? !allRawIssues.length && allRaw.counts.selected === 1 : allRawIssues.length > 0)
  }
}
// Replay parity for the oversized-tier health override: the report replays through the same
// picker, so a recorded pick stands only if the override would make it. A peer 1.2x the size
// short of the override's seeder bar (10 tracker seeders against the selected release's 7,
// which needs 17) leaves the smaller release in place; a clearly healthier one (300) takes the
// pick, and the recorded smallest-first selection is refused as a winner mismatch.
function checkOversizeNearBandReplay () {
  const base = { verifiedDelivery: true, seederProfile: true, v8Profile: true, oversizeSelected: true }
  const tie = reportFileProof(null, { ...base, oversizeNearPeer: 10 })
  if (tie.counts.certifiedSelections !== 1) console.log('v8 near-band tie diagnostics:', JSON.stringify(tie.integrity.strictPickerReplayIssues))
  check('v8 profile replays a peer short of the override bar to the smaller oversized release', tie.counts.certifiedSelections === 1)
  const healthier = reportFileProof(null, { ...base, oversizeNearPeer: 300 })
  const issues = Object.values(healthier.integrity.strictPickerReplayIssues || {}).flat()
  if (!issues.includes('picker_replay_winner_mismatch')) console.log('v8 near-band healthier diagnostics:', JSON.stringify(issues))
  check('v8 profile refuses a smallest-first pick the health override would not make',
    healthier.counts.certifiedSelections === 0 && issues.includes('picker_replay_winner_mismatch'))
}
// Replay parity for a thin oversized delivery: an oversized pick the picker could not count,
// whose inspection receipt then measures 3 seeders. The seeder floor is a preference in both
// tiers, never a delivery-time refusal, so the report replays that delivery clean and refuses
// a ledger that rejected it on the count alone. At the floor it is delivered too.
function checkOversizeThinDeliveryReplay () {
  const base = { verifiedDelivery: true, seederProfile: true, v8Profile: true, oversizeSelected: true }
  const issuesOf = report => Object.values(report.integrity.strictPickerReplayIssues || {}).flat()
  const delivered = reportFileProof(null, { ...base, oversizeDeliveryCount: 3 })
  if (delivered.counts.certifiedSelections !== 1) console.log('v8 thin delivered diagnostics:', JSON.stringify(issuesOf(delivered)))
  check('v8 profile replays an oversized delivery whose own receipt counts a live swarm below the floor',
    delivered.counts.certifiedSelections === 1 && !issuesOf(delivered).length)
  const rejected = reportFileProof(null, { ...base, oversizeDeliveryCount: 3, oversizeDeliveryRecorded: 'rejected' })
  if (!issuesOf(rejected).includes('delivery_decision_mismatch')) console.log('v8 thin rejected diagnostics:', JSON.stringify(issuesOf(rejected)), JSON.stringify(rejected.counts))
  check('v8 profile refuses a ledger that rejected a live thin oversized swarm on its count alone',
    issuesOf(rejected).includes('delivery_decision_mismatch'))
  const atFloor = reportFileProof(null, { ...base, oversizeDeliveryCount: 6 })
  if (atFloor.counts.certifiedSelections !== 1) console.log('v8 at-floor diagnostics:', JSON.stringify(issuesOf(atFloor)))
  check('v8 profile delivers an oversized release whose receipt counts it at the floor', atFloor.counts.certifiedSelections === 1)
  const relabelled = reportFileProof(null, { ...base, oversizeDeliveryCount: 6, oversizeDeliveryRecorded: 'rejected' })
  check('v8 profile refuses a ledger that rejected a live oversized swarm at the floor',
    issuesOf(relabelled).includes('delivery_decision_mismatch'))
}
if (process.argv.includes('--oversize-thin-delivery-only')) {
  checkOversizeThinDeliveryReplay()
  console.log(`${passed} oversize thin delivery replay checks passed`)
  process.exit(failures.length ? 1 : 0)
}
if (process.argv.includes('--oversize-near-band-only')) {
  checkOversizeNearBandReplay()
  console.log(`${passed} oversize near-band replay checks passed`)
  process.exit(failures.length ? 1 : 0)
}
if (process.argv.includes('--oversize-hold-only')) {
  checkOversizeHoldEvidence()
  console.log(`${passed} oversize hold evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv.includes('--metadata-ledger-only')) {
  checkMetadataLedgerEvidence()
  console.log(`${passed} metadata ledger evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv.includes('--targeted-scope-only')) {
  const opts = { topMalLibrary: true, requireMalUniverse: true, targetedScope: true }
  const valid = reportFileProof(null, opts)
  check('targeted one-row replay preserves complete 10000-MAL universe', valid.frozenEvidenceReady && valid.counts.certifiedSelections === 1 && valid.cohort.entries === 1)
  const missing = reportFileProof(null, { ...opts, omitTargetedIds: true })
  check('targeted manifest requires exact report roster', missing.integrity.runManifestIssues.includes('targeted_scope_report_ids_mismatch'))
  const changed = reportFileProof(({ dir }) => fs.writeFileSync(path.join(dir, 'targeted-ids.json'), ' [1] '), opts)
  check('changed roster bytes fail even if IDs are unchanged', changed.integrity.runManifestIssues.includes('targeted_scope_report_ids_mismatch'))
  const subset = reportFileProof(({ dir }) => fs.writeFileSync(path.join(dir, 'targeted-ids.json'), '[]'), opts)
  check('targeted report cannot cherry-pick empty scope', subset.integrity.runManifestIssues.some(issue => issue.startsWith('targeted_scope_')))
  const extra = reportFileProof(({ dir }) => fs.writeFileSync(path.join(dir, 'probe-2.json'), '{}'), opts)
  check('targeted report rejects out-of-scope checkpoint', extra.integrity.runManifestIssues.includes('targeted_scope_extra_probe'))
  const alias = reportFileProof(({ dir }) => fs.writeFileSync(path.join(dir, 'probe-1e0.json'), '{}'), opts)
  check('targeted report rejects numeric aliases outside legacy inventory', alias.integrity.runManifestIssues.includes('targeted_scope_invalid_probe_filename'))
  const absent = reportFileProof(null, { ...opts, probeText: '{' })
  check('targeted report rejects missing readable checkpoint', !absent.frozenEvidenceReady && absent.integrity.missingProbeIds.includes(1))
  check('historical full-universe report retains prior behavior', reportFileProof(null, { topMalLibrary: true, requireMalUniverse: true }).frozenEvidenceReady)
  console.log(`${passed} targeted scope report checks passed`)
  if (!valid.frozenEvidenceReady) console.log(JSON.stringify(valid.integrity))
  process.exit(failures.length ? 1 : 0)
}

if (process.argv.includes('--availability-continuation-only')) {
  const opts = { v6Profile: true, verifiedDelivery: true, seederProfile: true }
  const issues = report => [...Object.values(report.integrity.strictReplayIssues || {}).flat(), ...Object.values(report.integrity.strictPickerReplayIssues || {}).flat()]
  const live = reportFileProof(null, opts)
  check('v6 measured live delivery certifies', live.counts.certifiedSelections === 1)
  const unknown = reportFileProof(null, { ...opts, seederUnknown: true })
  check('v6 unknown fallback replays but never certifies', !issues(unknown).length && unknown.counts.certifiedSelections === 0 && unknown.counts.selected === 1)
  const retry = { ...opts, verifiedRetry: true, availabilityRetry: true }
  const measured = reportFileProof(null, retry)
  check('v6 continues past unknown to measured live delivery', measured.counts.certifiedSelections === 1)
  const fallbackOpts = { ...retry, seederUnknown: true }
  const fallback = reportFileProof(null, fallbackOpts)
  check('v6 earlier fallback final index is independently replayed', !issues(fallback).length && fallback.counts.selected === 1 && fallback.counts.certifiedSelections === 0 && fallback.counts.selectedFileVerified === 1)
  const bounded = reportFileProof(null, { ...fallbackOpts, verifiedRetryCount: 5 })
  check('v6 six unknown attempts retain earliest proof at the bound', !issues(bounded).length && bounded.counts.selectedFileVerified === 1 && bounded.counts.certifiedSelections === 0)
  for (const [name, tamper] of [
    ['truncated continuation', row => row.productionSelection.deliverySelection.attempts.pop()],
    ['forged fallback index', row => { row.productionSelection.deliverySelection.finalAttemptIndex = 1 }],
    ['forged stop reason', row => { row.productionSelection.deliverySelection.continuationReason = 'delivery_attempt_limit' }],
    ['padded duplicate attempt', row => row.productionSelection.deliverySelection.attempts.push(structuredClone(row.productionSelection.deliverySelection.attempts[0]))],
    ['forged terminal pick', row => { row.productionSelection.deliverySelection.terminalPick = {} }]
  ]) check(`v6 rejects ${name}`, issues(reportFileProof(({ row }) => tamper(row), fallbackOpts)).length > 0)
  check('v6 live winner cannot claim continuation', issues(reportFileProof(({ row }) => {
    row.productionSelection.deliverySelection.continuationReason = 'candidate_pool_exhausted'
  }, opts)).length > 0)
  check('v6 cannot continue after measured live proof', issues(reportFileProof(({ row }) => {
    row.productionSelection.deliverySelection.attempts.push(structuredClone(row.productionSelection.deliverySelection.attempts[0]))
  }, retry)).includes('delivery_continued_after_accepted'))
  check('v6 unknown cannot certify through forged finality', reportFileProof(({ row }) => {
    row.productionSelection.operationalFinality = { verdict: 'verified_tracker_seeders', reason: 'tracker_measured_live_seeders', seeders: 7 }
  }, fallbackOpts).counts.certifiedSelections === 0)
  for (const [name, report] of [['live', live], ['unknown', unknown], ['retry', measured], ['fallback', fallback]]) {
    if (issues(report).length) console.log(name, JSON.stringify(issues(report)))
  }
  console.log(`${passed} availability continuation evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv.includes('--replay-reuse-only')) {
  for (const [name, opts] of [
    ['three-attempt legacy', { verifiedDelivery: true, verifiedRetry: true }],
    ['six-attempt legacy', { verifiedDelivery: true, verifiedSix: true, verifiedRetry: true }],
    ['tracker receipt', { verifiedDelivery: true, seederProfile: true, verifiedRetry: true, seederZeroFirst: true }],
    ['family-aware', { verifiedDelivery: true, seederProfile: true, v5Profile: true }],
    ['catalog movie', { verifiedDelivery: true, catalogMovie: true }],
    ['native catalog', { verifiedDelivery: true, sourceCatalog: true }]
  ]) {
    check(`${name} retains a verified delivery with local replay reuse`, reportFileProof(null, opts).counts.certifiedSelections === 1)
    check(`${name} cannot substitute final selected indexes after attempt proof`, reportFileProof(({ row }) => {
      row.productionSelection.selectedFileVerification.deliverySelectedFileIndexes = [999]
    }, opts).counts.certifiedSelections === 0)
    check(`${name} cannot replace the initial attempted pool input`, reportFileProof(({ row }) => {
      row.productionSelection.deliverySelection.attempts[0].selected.strictCandidateInput.title += ' Wrong Work'
    }, opts).counts.certifiedSelections === 0)
  }
  console.log(`${passed} bounded replay reuse evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

/**
 * --workers N: the replay steps run in N child processes and this process files every row from
 * their recordings. The published report must be the single-process report byte for byte (only
 * generatedAt differs; this fixture runs no offline re-execution, so no lane field), whatever the
 * row proves or fails to prove, and a worker that fails must fail the report.
 */
function checkParallelReport () {
  const unstamped = text => text == null ? null : text.replace(/"generatedAt": "[^"]*"/, '"generatedAt": null')
  const same = (label, tamper, opts) => {
    const run = reportFileProof(tamper, { ...opts, compareWorkers: 2 })
    const ok = [0, 2].includes(run.single.status) && run.single.text != null && run.parallel.status === run.single.status &&
      unstamped(run.parallel.text) === unstamped(run.single.text) && run.parallel.stdout === run.single.stdout
    if (!ok) console.log(label, run.single.status, run.parallel.status, run.parallel.stderr.slice(-600))
    check(`--workers 2 publishes the single-process report byte for byte: ${label}`, ok)
  }
  const v6 = { v6Profile: true, verifiedDelivery: true, seederProfile: true }
  same('certified streamed file proof', null, {})
  same('v6 measured live delivery', null, v6)
  same('v6 availability fallback after a retry', null, { ...v6, verifiedRetry: true, availabilityRetry: true, seederUnknown: true })
  same('a family-aware tracker-receipt delivery', null, { verifiedDelivery: true, seederProfile: true, v5Profile: true })
  same('a forged delivery fallback index', ({ row }) => { row.productionSelection.deliverySelection.finalAttemptIndex = 1 },
    { ...v6, verifiedRetry: true, availabilityRetry: true, seederUnknown: true })
  same('a substituted selected file index', ({ row }) => {
    row.productionSelection.selectedFileVerification.deliverySelectedFileIndexes = [999]
  }, { verifiedDelivery: true, seederProfile: true, v5Profile: true })
  same('a replaced initial pool input', ({ row }) => {
    row.productionSelection.deliverySelection.attempts[0].selected.strictCandidateInput.title += ' Wrong Work'
  }, { verifiedDelivery: true, seederProfile: true, v5Profile: true })
  same('a malformed probe', null, { probeText: '{' })
  same('an outside-corpus probe', ({ dir }) => fs.writeFileSync(path.join(dir, 'probe-999999.json'), '{}'), {})
  // Three rows, so two workers really run: rows 0 and 2 on worker 0, row 1 on worker 1, played
  // back interleaved. The two rows without a probe are filed as missing either way.
  const threeRows = (library) => {
    const [first] = library.entries
    library.entries.push({ ...first, id: first.id + 1000, malRank: 2 }, { ...first, id: first.id + 2000, malRank: 3 })
  }
  same('three rows sharded over two workers', null, { libraryMutator: threeRows })
  same('three rows, one of them proven, sharded over two workers', null, { ...v6, libraryMutator: threeRows })
  // A library listing one id twice is invalid, and both rows are filed as one process files them.
  same('a library listing one id twice', null, { libraryMutator: (library) => library.entries.push({ ...library.entries[0] }) })

  const sentinel = '{"sentinel":true}'
  const failed = (label, opts, pattern) => {
    const run = reportFileProof(null, { expectProcessFailure: true, preexistingOutput: sentinel, workers: 2, ...opts })
    const ok = run.status !== 0 && run.status !== 2 && run.outputText === sentinel && pattern.test(`${run.stderr}\n${run.stdout}`)
    if (!ok) console.log(label, run.status, run.stderr.slice(-600))
    check(`--workers 2 ${label}, publishing nothing`, ok)
  }
  failed('fails when a worker dies mid-run', { env: { SHIRU_REPORT_SELFTEST_WORKER_FAULT: 'crash' } }, /report_worker_failed:\d+:exit_13/)
  failed('fails when a worker recorded other replay steps', { env: { SHIRU_REPORT_SELFTEST_WORKER_FAULT: 'diverge' } },
    /report_worker_replay_divergence:/)
  failed('fails when a worker read other bytes of a file', { env: { SHIRU_REPORT_SELFTEST_WORKER_FAULT: 'read' } },
    /report_input_changed_during_generation:/)
  failed('still rejects a corpus changed before publication', { mutateBeforePublish: true },
    /report_(?:corpus|input)_changed_during_generation/)
  // Worker 1 dies while worker 0 is still alive: the report names worker 1 (the cause), never
  // worker 0, which it stopped because of it.
  failed('names the worker that died, not a worker it stopped',
    { env: { SHIRU_REPORT_SELFTEST_WORKER_FAULT: 'crash:1' }, libraryMutator: threeRows },
    /^(?![\s\S]*report_worker_failed:0:)[\s\S]*report_worker_failed:1:exit_13/)
  failed('fails, naming the step, when a step value is not plain data',
    { env: { SHIRU_REPORT_SELFTEST_WORKER_FAULT: 'untransferable' } }, /Error: report_worker_step_untransferable:[a-z_]+:URL \(row 1, worker 0\)/)
  failed('fails when a worker loaded other code than its parent',
    { env: { SHIRU_REPORT_SELFTEST_WORKER_FAULT: 'source' } }, /report_worker_source_changed:0:code/)
  failed('fails when a worker loaded another relations artifact than its parent',
    { env: { SHIRU_REPORT_SELFTEST_WORKER_FAULT: 'relations' } }, /report_worker_inputs_changed:0:relationsArtifact/)
  const manual = spawnSync(process.execPath, [reportPath, '--dir', os.tmpdir(), '--report-worker'], { encoding: 'utf8' })
  check('--report-worker is internal: refused without a parent report', manual.status !== 0 && /--report-worker is internal/.test(manual.stderr))
  const zero = spawnSync(process.execPath, [reportPath, '--dir', os.tmpdir(), '--workers', '0'], { encoding: 'utf8' })
  check('--workers 0 is refused', zero.status !== 0 && /--workers requires an integer/.test(zero.stderr))
}

if (process.argv.includes('--parallel-report-only')) {
  checkParallelReport()
  console.log(`${passed} parallel report checks passed`)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv.includes('--streaming-report-only')) {
  check('streamed ordinary file evidence retains frozen readiness', reportFileProof(null).frozenEvidenceReady === true)
  const malformed = reportFileProof(null, { probeText: '{' })
  check('malformed target is both missing and explicitly malformed', malformed.integrity.missingProbeIds.includes(1) &&
    malformed.integrity.malformedProbeFiles.some(issue => issue.file === 'probe-1.json'))
  const malformedExtra = reportFileProof(({ dir }) => fs.writeFileSync(path.join(dir, 'probe-999999.json'), '{'))
  check('malformed outside-corpus probe retains original classification',
    malformedExtra.integrity.malformedProbeFiles.some(issue => issue.file === 'probe-999999.json') &&
    !malformedExtra.integrity.outOfCorpusProbeIds.includes(999999))
  const validExtra = reportFileProof(({ dir }) => fs.writeFileSync(path.join(dir, 'probe-999999.json'), '{}'))
  check('valid outside-corpus probe remains an integrity failure', validExtra.integrity.outOfCorpusProbeIds.includes(999999))
  const alias = reportFileProof(({ dir }) => fs.writeFileSync(path.join(dir, 'probe-01.json'), '{}'))
  check('noncanonical alias cannot overwrite the canonical target', alias.integrity.malformedProbeFiles.some(issue =>
    issue.file === 'probe-01.json' && issue.error === 'noncanonical_probe_filename'))
  const sentinel = '{"sentinel":true}'
  const mutation = reportFileProof(null, { expectProcessFailure: true, mutateBeforePublish: true, preexistingOutput: sentinel })
  check('full final seals reject mutation and preserve prior publication', mutation.status !== 0 && mutation.outputText === sentinel &&
    /report_(?:corpus|input)_changed_during_generation/.test(`${mutation.stderr}\n${mutation.stdout}`))
  console.log(`${passed} streaming report evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv.includes('--tv-remediation-only')) {
  const opts = { v5Profile: true, verifiedDelivery: true, seederProfile: true }
  const udpOpts = { ...opts, v6Profile: true, seederUnknown: true, udpFallback: true }
  const udpPositive = reportFileProof(null, udpOpts)
  if (udpPositive.counts.certifiedSelections !== 1) console.log('UDP diagnostics:', JSON.stringify(udpPositive.integrity))
  check('v3 announced exact-hash UDP receipt satisfies availability with existing file/runtime gates',
    udpPositive.counts.certifiedSelections === 1 && udpPositive.counts.selectedAvailabilityVerified === 1)
  check('v3 exact torrent receipt can settle an optional search outage without skipping file proof',
    reportFileProof(null, { ...udpOpts, degradedSource: true }).counts.certifiedSelections === 1)
  check('v3 zero from one alternate tracker stays unproven', reportFileProof(null, { ...udpOpts, udpZero: true }).counts.certifiedSelections === 0)
  for (const [label, mutate] of [
    ['wrong endpoint', receipt => { receipt.endpoint = 'udp://evil.invalid:1337/announce' }],
    ['wrong transaction', receipt => { receipt.packets[1].transactionId++ }],
    ['tampered response', receipt => { receipt.packets[1].responseSha256 = '0'.repeat(64) }]
  ]) check(`v3 rejects ${label}`, reportFileProof(({ row }) => {
    const receipt = row.productionSelection.selectedFileVerification.seederScrape
    mutate(receipt)
    row.productionSelection.deliverySelection.attempts[0].selectedFileVerification.seederScrape = structuredClone(receipt)
  }, udpOpts).counts.certifiedSelections === 0)
  check('v3 availability cannot repair contradictory file evidence', reportFileProof(({ row }) => {
    row.productionSelection.selectedFileVerification.verification.verdict = 'contradicted'
    row.productionSelection.deliverySelection.attempts[0].selectedFileVerification.verification.verdict = 'contradicted'
  }, udpOpts).counts.certifiedSelections === 0)
  const positive = reportFileProof(null, opts)
  if (positive.counts.certifiedSelections !== 1) console.log(JSON.stringify(positive.integrity))
  check('v5 exact tracker and file evidence certifies', positive.counts.certifiedSelections === 1)
  check('v5 retains separate availability proof', positive.counts.selectedAvailabilityVerified === 1)
  check('ranked tracker count cannot disagree with its raw picker receipt', reportFileProof(({ row }) => {
    row.productionSelection.pick.ranked[0].seeders = 999
  }, opts).counts.certifiedSelections === 0)
  check('ranked tracker count requires its picker receipt', reportFileProof(({ row }) => {
    row.productionSelection.pick.seederScrapes = []
  }, opts).counts.certifiedSelections === 0)
  const degraded = reportFileProof(null, { ...opts, degradedSource: true })
  if (degraded.counts.certifiedSelections !== 1) console.log(JSON.stringify(degraded.integrity))
  check('optional provider outage retains independently proven v5 delivery', degraded.counts.certifiedSelections === 1 && degraded.counts.optionalSourceDegraded === 1)
  const deferV5 = ({ row }) => {
    row.status = 'unproven_source_failure'
    row.missClass = 'source_failure_retryable'
    const selection = row.productionSelection
    const receipt = structuredClone(selection.selectedFileVerification.seederScrape)
    const body = bencode.encode({ files: { [selection.selected.infoHash]: { complete: 0 } } })
    receipt.requests[0].bodyBase64 = Buffer.from(body).toString('base64')
    receipt.requests[0].bodySha256 = sha256(body)
    const file = { fetchReason: 'no_seeders', verification: { verdict: 'unavailable' }, seederScrape: receipt }
    Object.assign(selection, { ok: false, reason: 'candidate_pool_exhausted', selectedFileVerification: file,
      operationalFinality: { verdict: 'unproven', reason: 'no_seeders', seeders: 0 } })
    Object.assign(selection.deliverySelection, { finalAttemptIndex: null, reason: 'candidate_pool_exhausted' })
    Object.assign(selection.deliverySelection.attempts[0], { selectedFileVerification: structuredClone(file), decision: 'rejected', reason: 'dead_swarm' })
    Object.assign(selection.sourceDeliveryHealth, { verdict: 'unproven', fileProven: false, measuredSeeders: false })
  }
  const deferredOpts = { ...opts, degradedSource: true, seederUnknown: true }
  const deferred = reportFileProof(deferV5, deferredOpts)
  if (deferred.integrity.strictPickerReplayMismatchIds.length) console.log(JSON.stringify(deferred.integrity.strictPickerReplayIssues))
  check('v5 failed inspection stays deferred without a false source-health mismatch',
    deferred.integrity.sourceHealthMismatchIds.length === 0 && deferred.integrity.strictPickerReplayMismatchIds.length === 0 &&
    deferred.counts.unprovenSourceFailures === 1 && deferred.counts.eligible === 0 && deferred.counts.certifiedSelections === 0)
  const forgedDeferred = reportFileProof(context => {
    deferV5(context)
    context.row.productionSelection.deliverySelection.attempts[0].reason = 'unsafe_torrent'
  }, deferredOpts)
  check('deferred v5 attempts are independently replayed and reject forged decisions',
    forgedDeferred.integrity.strictPickerReplayMismatchIds.includes(1) && forgedDeferred.counts.certifiedSelections === 0)
  check('deferred v5 source-health receipts cannot be forged', reportFileProof(context => {
    deferV5(context)
    context.row.productionSelection.sourceDeliveryHealth.measuredSeeders = true
  }, deferredOpts).integrity.sourceHealthMismatchIds.includes(1))
  check('degraded source cannot certify absent file evidence', reportFileProof(({ row }) => {
    delete row.productionSelection.selectedFileVerification
  }, { ...opts, degradedSource: true }).counts.certifiedSelections === 0)
  check('degraded source cannot certify unmeasured availability', reportFileProof(({ row }) => {
    row.productionSelection.operationalFinality.seeders = null
  }, { ...opts, degradedSource: true }).counts.certifiedSelections === 0)
  check('degraded source receipt is independently recomputed', reportFileProof(({ row }) => {
    row.productionSelection.sourceDeliveryHealth.fileProven = false
  }, { ...opts, degradedSource: true }).integrity.sourceHealthMismatchIds.includes(1))
  check('malformed source trace cannot use optional degradation', reportFileProof(({ row }) => {
    row.strictReplay.transport.sourceHealth.failures = []
  }, { ...opts, degradedSource: true }).counts.certifiedSelections === 0)
  const subset = reportFileProof(null, { ...opts, tvSubset: true })
  check('sealed TV subset preserves full-library evidence and certifies', subset.counts.certifiedSelections === 1 && subset.cohort.format === 'TV' && subset.cohort.entries === 1)
  const tampered = reportFileProof(({ dir }) => {
    const file = path.join(dir, 'benchmark-subset.json')
    const subset = JSON.parse(fs.readFileSync(file)); subset.ids = []
    fs.writeFileSync(file, JSON.stringify(subset))
  }, { ...opts, tvSubset: true, expectProcessFailure: true })
  check('subset omissions are rejected before publishing', tampered.status === 1 && !tampered.outputExists)
  console.log(`${passed} TV remediation evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

function checkSeederProfileEvidence () {
  const opts = { verifiedDelivery: true, seederProfile: true }
  const diagnostics = report => Object.fromEntries(Object.entries(report.integrity).filter(([, value]) =>
    Array.isArray(value) ? value.length : value && (typeof value !== 'object' || Object.keys(value).length)))
  const positive = reportFileProof(null, opts)
  if (positive.counts.certifiedSelections !== 1) console.log('Seeder profile diagnostics:', JSON.stringify(diagnostics(positive)))
  check('v4 raw tracker measurement certifies an originally unknown source count', positive.counts.certifiedSelections === 1)
  check('v4 binds distinct preliminary and final picker scrape calls',
    reportFileProof(null, { ...opts, seederPreflight: true }).counts.certifiedSelections === 1)
  check('v4 refuses an omitted preliminary picker scrape receipt', reportFileProof(({ row }) => {
    delete row.strictReplay.cascade.debug.waveEGate.seederScrapes
  }, { ...opts, seederPreflight: true }).counts.certifiedSelections === 0)
  const zero = reportFileProof(null, { ...opts, verifiedRetry: true, seederZeroFirst: true })
  if (zero.counts.certifiedSelections !== 1) console.log('Zero-swarm diagnostics:', JSON.stringify(diagnostics(zero)))
  check('v4 measured zero records dead_swarm before a verified repick', zero.counts.certifiedSelections === 1)
  const unknown = reportFileProof(null, { ...opts, seederUnknown: true })
  check('v4 omitted tracker complete field remains unproven', unknown.counts.certifiedSelections === 0 &&
    unknown.integrity.selectedOperationalFinalityUnprovenIds.includes(1) &&
    unknown.integrity.strictPickerReplayMismatchIds.length === 0 && unknown.integrity.strictPickerReplayUnprovenIds.length === 0)
  for (const [label, mutate] of [
    ['changed raw response digest', r => { r.requests[0].bodySha256 = '0'.repeat(64) }],
    ['changed requested hash', r => { r.hashes[0] = 'b'.repeat(40) }],
    ['changed tracker URL', r => { r.requests[0].url = 'https://example.test/scrape' }],
    ['omitted request receipt', r => { r.requests.pop() }],
    ['extra request receipt', r => { r.requests.push(structuredClone(r.requests[0])) }]
  ]) {
    check(`v4 refuses ${label}`, reportFileProof(({ row }) => {
      const selection = row.productionSelection
      mutate(selection.selectedFileVerification.seederScrape)
      selection.deliverySelection.attempts[0].selectedFileVerification.seederScrape = structuredClone(selection.selectedFileVerification.seederScrape)
    }, opts).counts.certifiedSelections === 0)
  }
  for (const [label, mutate] of [
    ['missing terminal pick field', d => { delete d.terminalPick }],
    ['extra terminal picker receipt after acceptance', d => { d.terminalPick = structuredClone(d.attempts[0].pick) }],
    ['omitted attempt receipt', d => { d.attempts = [] }],
    ['extra attempt receipt after acceptance', d => { d.attempts.push(structuredClone(d.attempts[0])) }]
  ]) check(`v4 refuses ${label}`, reportFileProof(({ row }) => mutate(row.productionSelection.deliverySelection), opts).counts.certifiedSelections === 0)
  for (const [label, mutate] of [
    ['omitted initial picker scrape', pick => { delete pick.seederScrapes }],
    ['unused extra initial picker scrape', pick => { pick.seederScrapes.push(structuredClone(pick.seederScrapes[0])) }]
  ]) check(`v4 refuses ${label}`, reportFileProof(({ row }) => {
    mutate(row.strictReplay.cascade.pick)
    row.productionSelection.pick = structuredClone(row.strictReplay.cascade.pick)
    row.productionSelection.deliverySelection.attempts[0].pick = structuredClone(row.strictReplay.cascade.pick)
  }, opts).counts.certifiedSelections === 0)
}

if (process.argv.includes('--seeder-profile-only')) {
  checkSeederProfileEvidence()
  console.log(`${passed} seeder profile evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv.includes('--year-only')) {
  checkPremiereYearEvidence()
  console.log(`${passed} year evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv.includes('--host-deadline-only')) {
  checkHostDeadlineEvidence()
  console.log(`${passed} host deadline evidence checks passed`)
  process.exit(failures.length ? 1 : 0)
}

const catalogReport = reportFileProof(null, { catalogMovie: true })
if (!catalogReport.frozenEvidenceReady) console.log('Catalog fixture diagnostics:', JSON.stringify(catalogReport.integrity))
check('a hash-bound MAL description resolves a shared movie alias through report and worker replay', catalogReport.frozenEvidenceReady === true)
check('catalog page edits without the retained byte digest are rejected', reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.catalogReference.html += 'edited'
}, { catalogMovie: true }).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('a rehashed reference to another MAL work cannot retain a movie certificate', reportFileProof(({ row }) => {
  const reference = row.productionSelection.selectedFileVerification.catalogReference
  reference.html = reference.html.replace('/anime/32281/', '/anime/100/')
  reference.sha256 = sha256(reference.html)
}, { catalogMovie: true }).frozenEvidenceReady === false)
check('a rehashed reference for another torrent cannot retain a movie certificate', reportFileProof(({ row }) => {
  const reference = row.productionSelection.selectedFileVerification.catalogReference
  reference.html = reference.html.replace(row.productionSelection.selected.infoHash, 'b'.repeat(40))
  reference.sha256 = sha256(reference.html)
}, { catalogMovie: true }).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('a forged target MAL id is checked against frozen catalog metadata', reportFileProof(({ row }) => {
  row.targetSnapshot.idMal = 100
  row.targetSnapshot.targetEvidence.runtimeTarget.idMal = 100
  rehashTargetEvidence(row.targetSnapshot)
}, { catalogMovie: true }).integrity.targetIdentityEvidenceMismatchIds.includes(1))
check('removing catalog evidence cannot leave a shared-alias movie certified', reportFileProof(({ row }) => {
  delete row.productionSelection.selectedFileVerification.catalogReference
}, { catalogMovie: true }).frozenEvidenceReady === false)

const sourceCatalogReport = reportFileProof(null, { sourceCatalog: true })
const unassignedSourceReport = reportFileProof(null, { sourceCatalog: true, sourceCatalogUnassigned: true })
check('an explicitly unassigned catalog ID remains unproven without claiming malformed evidence',
  unassignedSourceReport.frozenEvidenceReady === false &&
  unassignedSourceReport.integrity.selectedFileVerificationReplayMismatchIds.length === 0)
if (!sourceCatalogReport.frozenEvidenceReady) console.log('Source catalog diagnostics:', JSON.stringify(sourceCatalogReport.integrity))
check('an exact-hash AniDB source reference proves a short TV alias through report and worker replay',
  sourceCatalogReport.frozenEvidenceReady === true)
check('source-reference bytes cannot change without their retained digest', reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.catalogReference.json += ' '
}, { sourceCatalog: true }).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
for (const [field, value] of [['anidb_aid', 99], ['info_hash', 'b'.repeat(40)]]) {
  check(`a rehashed source reference with a different ${field} cannot certify`, reportFileProof(({ row }) => {
    const reference = row.productionSelection.selectedFileVerification.catalogReference
    reference.json = JSON.stringify({ ...JSON.parse(reference.json), [field]: value })
    reference.sha256 = sha256(reference.json)
  }, { sourceCatalog: true }).frozenEvidenceReady === false)
}
check('the source reference must use its exact hash endpoint', reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.catalogReference.url += '&id=42'
}, { sourceCatalog: true }).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('target AniDB identity is independently reconstructed from frozen mapping evidence', reportFileProof(({ row }) => {
  row.targetSnapshot.anidbAid = 99
  rehashTargetEvidence(row.targetSnapshot)
}, { sourceCatalog: true }).frozenEvidenceReady === false)
check('removing source identity proof cannot leave the short TV alias certified', reportFileProof(({ row }) => {
  delete row.productionSelection.selectedFileVerification.catalogReference
}, { sourceCatalog: true }).frozenEvidenceReady === false)

const runtimeOwnershipReport = reportFileProof(null, { runtimeOwnershipExtraTarget: true })
if (!runtimeOwnershipReport.frozenEvidenceReady) console.log('Runtime ownership fixture diagnostics:', JSON.stringify(runtimeOwnershipReport.integrity))
check('a separate exact-hash ownership receipt maps a file-verified OVA without changing its delivery proof',
  runtimeOwnershipReport.frozenEvidenceReady === true &&
  runtimeOwnershipReport.counts.selectedFileVerified === 1 &&
  runtimeOwnershipReport.counts.selectedRuntimeFileMappingUnproven === 0)
check('a missing supplemental receipt leaves OVA runtime mapping unproven', reportFileProof(({ row }) => {
  delete row.productionSelection.selectedFileVerification.runtimeOwnershipCatalogReference
}, { runtimeOwnershipExtraTarget: true }).counts.selectedRuntimeFileMappingUnproven === 1)
check('supplemental receipt bytes are bound to their digest', reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.runtimeOwnershipCatalogReference.json += ' '
}, { runtimeOwnershipExtraTarget: true }).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('a supplemental ownership receipt for another AniDB work cannot map the target', reportFileProof(({ row }) => {
  const reference = row.productionSelection.selectedFileVerification.runtimeOwnershipCatalogReference
  reference.json = JSON.stringify({ ...JSON.parse(reference.json), anidb_aid: 99 })
  reference.sha256 = sha256(reference.json)
}, { runtimeOwnershipExtraTarget: true }).counts.selectedRuntimeFileMappingUnproven === 1)
check('a supplemental ownership receipt for another hash is rejected', reportFileProof(({ row }) => {
  const reference = row.productionSelection.selectedFileVerification.runtimeOwnershipCatalogReference
  reference.json = JSON.stringify({ ...JSON.parse(reference.json), info_hash: 'b'.repeat(40) })
  reference.sha256 = sha256(reference.json)
}, { runtimeOwnershipExtraTarget: true }).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('an incorrect supplemental endpoint is rejected by independent replay', reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.runtimeOwnershipCatalogReference.url += '&id=42'
}, { runtimeOwnershipExtraTarget: true }).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('a supplemental receipt cannot be attached to a non-extra target', reportFileProof(({ row }) => {
  const json = JSON.stringify({ info_hash: row.productionSelection.selected.infoHash, anidb_aid: 42 })
  row.productionSelection.selectedFileVerification.runtimeOwnershipCatalogReference = {
    version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
    url: animetoshoCatalogReferenceUrl(row.productionSelection.selected), status: 'fetched', json, sha256: sha256(json)
  }
}).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
// The selected file's exact-hash length receipt (durationVeto.js) is replayed: a fitting length leaves the proof as it was, a
// contradicting one turns it into a contradiction the record must carry, and its bytes are bound to their digest.
const durationReceipt = (row, minutes) => {
  const record = row.productionSelection.selectedFileVerification
  const files = record.manifest.files.map(file => ({ filename: file.path, size: file.length, info: { mediainfo: `General\nDuration : ${minutes} min` } }))
  const json = JSON.stringify({ info_hash: record.manifest.infoHash, deleted: false, files })
  return { version: DURATION_REFERENCE_VERSION, url: animetoshoCatalogReferenceUrl(row.productionSelection.selected), status: 'fetched', json, sha256: sha256(json) }
}
const durationFitting = reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.durationReference = durationReceipt(row, 24)
})
check('a fitting duration receipt leaves a verified selection verified',
  durationFitting.frozenEvidenceReady === true && durationFitting.counts.selectedFileVerified === 1)
const durationVetoed = reportFileProof(({ row }) => {
  const record = row.productionSelection.selectedFileVerification
  record.durationReference = durationReceipt(row, 2)
  record.verification = applyDurationVeto(record.verification, record.durationReference, row.productionSelection.selected,
    { duration: 24 }, record.manifest, record.deliverySelectedFileIndexes)
})
check('a contradicting duration receipt replays as a contradicted selection',
  durationVetoed.counts.selectedFileContradicted === 1 && durationVetoed.integrity.selectedFileVerificationReplayMismatchIds.length === 0)
check('a contradicting duration receipt the record ignores is a replay mismatch', reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.durationReference = durationReceipt(row, 2)
}).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('duration receipt bytes are bound to their digest', reportFileProof(({ row }) => {
  const reference = durationReceipt(row, 24)
  row.productionSelection.selectedFileVerification.durationReference = { ...reference, json: `${reference.json} ` }
}).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
// The group listing the probe inspected with is replayed from the candidate pool, never taken from the record.
check('a recorded group listing the candidate pool does not hold is rejected', reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.groupListing = ['[Forged] Listing Row - 00']
}).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('a current file record without its group listing is rejected', reportFileProof(({ row }) => {
  delete row.productionSelection.selectedFileVerification.groupListing
}).integrity.selectedFileVerificationReplayMismatchIds.includes(1))
check('a strict-file-v92 record, inspected before listings were recorded, replays without one', reportFileProof(({ row }) => {
  row.productionSelection.selectedFileVerification.version = 'strict-file-v92'
  delete row.productionSelection.selectedFileVerification.groupListing
}).integrity.selectedFileVerificationReplayMismatchIds.length === 0)

if (process.argv.includes('--catalog-only')) {
  if (failures.length) console.error(failures.join('\n'))
  process.exit(failures.length ? 1 : 0)
}

check('a complete top-MAL source universe certifies its mapped and explicitly unmapped rows together',
  reportFileProof(null, { topMalLibrary: true, requireMalUniverse: true }).frozenEvidenceReady === true)

check('top-MAL v4 headers reject requested-limit and dedup-counter numeric strings',
  [
    (library) => { library.malRanking.requestedLimit = String(library.malRanking.requestedLimit) },
    ...['rawFetchedThrough', 'rawFetchCeiling', 'rawSelectionThrough', 'duplicateRowsSkipped'].map((field) =>
      (library) => { library.malRanking.deduplication[field] = String(library.malRanking.deduplication[field]) })
  ].every((libraryMutator) => reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator
  }).integrity.libraryUniverseIssues.includes('mal_ranking_header_invalid')))

check('top-MAL v4 rows reject rehashed numeric strings for MAL ids, ranks, and members',
  [
    ...['malId', 'rawRank', 'members'].map((field) => (library) => {
      library.malRanking.rawSourceRows[0][field] = String(library.malRanking.rawSourceRows[0][field])
      library.malRanking.deduplication.rawRowsSha256 = sha256(JSON.stringify(library.malRanking.rawSourceRows))
    }),
    ...['malId', 'rank', 'rawRank', 'members'].map((field) => (library) => {
      library.malRanking.sourceRows[0][field] = String(library.malRanking.sourceRows[0][field])
      library.malRanking.deduplication.selectedRowsSha256 = sha256(JSON.stringify(library.malRanking.sourceRows))
    })
  ].every((libraryMutator) => {
    const report = reportFileProof(null, { topMalLibrary: true, requireMalUniverse: true, libraryMutator })
    return report.integrity.libraryUniverseIssues.some((issue) =>
      issue === 'mal_raw_source_row_invalid:1' || issue === 'mal_source_row_invalid:1')
  }))

check('top-MAL v4 rows enforce exact shape, native text/counts, and bounded integer dates',
  [
    (row) => { row.extra = false },
    (row) => { row.title = 123 },
    (row) => { row.type = 123 },
    (row) => { row.members = 1.5 },
    (row) => { row.startDate.year = '2024' },
    (row) => { row.startDate.year = 1899 },
    (row) => { row.startDate.year = 3001 },
    (row) => { row.startDate.month = 1.5 }
  ].every((mutate) => {
    const report = reportFileProof(null, {
      topMalLibrary: true,
      requireMalUniverse: true,
      libraryMutator: (library) => {
        mutate(library.malRanking.rawSourceRows[0])
        library.malRanking.deduplication.rawRowsSha256 = sha256(JSON.stringify(library.malRanking.rawSourceRows))
      }
    })
    return report.integrity.libraryUniverseIssues.includes('mal_raw_source_row_invalid:1')
  }) && reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      library.malRanking.sourceRows[0].extra = false
      library.malRanking.deduplication.selectedRowsSha256 = sha256(JSON.stringify(library.malRanking.sourceRows))
    }
  }).integrity.libraryUniverseIssues.includes('mal_source_row_invalid:1') && reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => { library.malRanking.deduplication.rawSelectionThrough = 3.5 }
  }).integrity.libraryUniverseIssues.includes('mal_ranking_header_invalid'))

check('top-MAL certification requires an independently supplied intended row count',
  (() => {
    const refused = reportFileProof(null, {
      topMalLibrary: true,
      requireMalUniverse: true,
      omitExpectedMalRows: true,
      expectProcessFailure: true
    })
    return refused.status === 1 && refused.outputExists === false &&
      /--expect N is required/.test(`${refused.stderr}\n${refused.stdout}`)
  })())

check('a self-consistent but wrong top-MAL row count cannot certify',
  (() => {
    const report = reportFileProof(null, {
      topMalLibrary: true,
      requireMalUniverse: true,
      expectedMalRows: 3
    })
    return report.frozenEvidenceReady === false &&
      report.library.expectedMalRows === 3 &&
      report.integrity.libraryUniverseIssues.includes('mal_expected_limit_mismatch')
  })())

check('every mapped top-MAL row carries a hash-pinned MAL-to-AniList route',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => { delete library.entries[0].malMapping }
  }).integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1'))

check('episode-one mapping binds MAL source facts and rejects incompatible formats, counts, dates, and identities',
  (() => {
    const candidateSummary = (id, month, day, title, episodes) => ({
      id,
      idMal: 101,
      title: { romaji: title, english: null, native: null, userPreferred: title },
      format: 'TV',
      status: 'FINISHED',
      episodes,
      startDate: { year: 2024, month, day }
    })
    const run = ({ precision, tamper = null }) => reportFileProof(null, {
      topMalLibrary: true,
      requireMalUniverse: true,
      libraryMutator: (library) => {
        const entry = library.entries[0]
        const candidateEpisodes = precision === 'month' ? 6 : 4
        const candidates = precision === 'month'
          ? [
              candidateSummary(entry.id, 1, 10, 'Example', candidateEpisodes),
              candidateSummary(2002, 2, 10, 'Example Part 2', candidateEpisodes)
            ]
          : [
              candidateSummary(entry.id, 1, 10, 'Example', candidateEpisodes),
              candidateSummary(2002, 1, 11, 'Example Part 2', candidateEpisodes),
              candidateSummary(2003, 1, 12, 'Example Part 3', candidateEpisodes)
            ]
        const detailDay = precision === 'day' ? 10 : 15
        const detailResponseBody = `<html><head>
          <link href="https://myanimelist.net/anime/${entry.idMal}/Example" rel="canonical">
          <meta content="https://myanimelist.net/anime/${entry.idMal}/Example" property="og:url">
        </head><div><span class="dark_text">Aired:</span> Jan ${detailDay}, 2024 to Mar 27, 2024 </div></html>`
        const detail = {
          version: 'mal-anime-detail-start-v1',
          endpoint: `https://myanimelist.net/anime/${entry.idMal}`,
          malId: entry.idMal,
          fetchedAt: '2026-09-05T00:00:00.000Z',
          responseSha256: sha256(detailResponseBody),
          responseBody: detailResponseBody,
          airedText: `Jan ${detailDay}, 2024 to Mar 27, 2024`,
          startDate: { year: 2024, month: 1, day: detailDay }
        }
        entry.malMapping = {
          version: 'mal-mapping-v1',
          status: 'mapped',
          route: 'anilist_idMal_episode_one_start_date',
          malId: entry.idMal,
          anilistId: entry.id,
          evidence: {
            version: 'anilist-idmal-episode-one-start-date-v2',
            source: 'anilist_idMal_in_exhaustive',
            projection: 'mal_entry_episode_one',
            malId: entry.idMal,
            selectedId: entry.id,
            precision,
            rankingSource: {
              title: entry.malTitle,
              type: entry.malType,
              episodes: entry.malEpisodes,
              startDate: entry.malStartDate
            },
            sourceStart: { year: 2024, month: 1, day: detailDay },
            detail,
            candidatesSha256: sha256(JSON.stringify(candidates)),
            candidates
          }
        }
        if (tamper === 'tie') {
          const field = precision === 'month' ? 'month' : 'day'
          entry.malMapping.evidence.candidates[1].startDate[field] = precision === 'month' ? 1 : 10
          entry.malMapping.evidence.candidatesSha256 = sha256(JSON.stringify(entry.malMapping.evidence.candidates))
        } else if (tamper === 'digest') {
          entry.malMapping.evidence.candidatesSha256 = '0'.repeat(64)
        } else if (tamper === 'type') {
          entry.malMapping.evidence.selectedId = String(entry.malMapping.evidence.selectedId)
        } else if (tamper === 'wrong_precision') {
          entry.malMapping.evidence.precision = 'month'
        } else if (tamper === 'detail_digest') {
          entry.malMapping.evidence.detail.responseBody = entry.malMapping.evidence.detail.responseBody.replace('Jan 10', 'Jan 11')
        } else if (tamper === 'detail_identity') {
          const detail = entry.malMapping.evidence.detail
          detail.responseBody = detail.responseBody.replaceAll(`/anime/${entry.idMal}/`, '/anime/999/')
          detail.responseSha256 = sha256(detail.responseBody)
        } else if (tamper === 'detail_aired') {
          const detail = entry.malMapping.evidence.detail
          detail.responseBody = detail.responseBody.replace('Jan 10, 2024', 'Jan 11, 2024')
          detail.responseSha256 = sha256(detail.responseBody)
        } else if (tamper === 'detail_tail') {
          const detail = entry.malMapping.evidence.detail
          detail.responseBody = detail.responseBody.replace('to Mar 27, 2024', 'to Mar 27, 2024 forged-tail')
          detail.responseSha256 = sha256(detail.responseBody)
          detail.airedText = `Jan ${detailDay}, 2024 to Mar 27, 2024 forged-tail`
        } else if (tamper === 'ranking_title') {
          entry.malMapping.evidence.rankingSource.title = 'Different MAL title'
        } else if (tamper === 'format') {
          entry.malMapping.evidence.candidates[0].format = 'OVA'
          entry.malMapping.evidence.candidatesSha256 = sha256(JSON.stringify(entry.malMapping.evidence.candidates))
        } else if (tamper === 'selected_episodes') {
          entry.malMapping.evidence.candidates[0].episodes = 13
          entry.malMapping.evidence.candidatesSha256 = sha256(JSON.stringify(entry.malMapping.evidence.candidates))
        } else if (tamper === 'aggregate_episodes' || tamper === 'ongoing_aggregate') {
          entry.malMapping.evidence.candidates[1].episodes += 1
          if (tamper === 'ongoing_aggregate') entry.malMapping.evidence.candidates[1].status = 'RELEASING'
          entry.malMapping.evidence.candidatesSha256 = sha256(JSON.stringify(entry.malMapping.evidence.candidates))
        } else if (tamper === 'unknown_source_type') {
          entry.malType = 'Experimental'
          entry.malMapping.evidence.rankingSource.type = 'Experimental'
          for (const row of library.malRanking.rawSourceRows) {
            if (row.malId === entry.idMal) row.type = 'Experimental'
          }
          library.malRanking.sourceRows[0].type = 'Experimental'
          library.malRanking.deduplication.rawRowsSha256 = sha256(JSON.stringify(library.malRanking.rawSourceRows))
          library.malRanking.deduplication.selectedRowsSha256 = sha256(JSON.stringify(library.malRanking.sourceRows))
        } else if (tamper === 'later') {
          entry.malMapping.evidence.candidates[0].startDate.day = 11
          entry.malMapping.evidence.candidates[1].startDate.day = 10
          entry.malMapping.evidence.sourceStart.day = 11
          const detail = entry.malMapping.evidence.detail
          detail.responseBody = detail.responseBody.replace('Jan 10, 2024', 'Jan 11, 2024')
          detail.responseSha256 = sha256(detail.responseBody)
          detail.airedText = detail.airedText.replace('Jan 10, 2024', 'Jan 11, 2024')
          detail.startDate.day = 11
          entry.malMapping.evidence.candidatesSha256 = sha256(JSON.stringify(entry.malMapping.evidence.candidates))
        } else if (tamper === 'unknown_nyr' || tamper === 'unknown_finished') {
          entry.malMapping.evidence.candidates[2].startDate = { year: null, month: null, day: null }
          entry.malMapping.evidence.candidates[2].status = tamper === 'unknown_nyr' ? 'NOT_YET_RELEASED' : 'FINISHED'
          entry.malMapping.evidence.candidatesSha256 = sha256(JSON.stringify(entry.malMapping.evidence.candidates))
        }
      }
    })
    const month = run({ precision: 'month' })
    const day = run({ precision: 'day' })
    const forgedMonth = run({ precision: 'month', tamper: 'tie' })
    const forgedDay = run({ precision: 'day', tamper: 'tie' })
    const forgedDigest = run({ precision: 'month', tamper: 'digest' })
    const forgedType = run({ precision: 'month', tamper: 'type' })
    const wrongPrecision = run({ precision: 'day', tamper: 'wrong_precision' })
    const staleDetailDigest = run({ precision: 'day', tamper: 'detail_digest' })
    const forgedDetailIdentity = run({ precision: 'day', tamper: 'detail_identity' })
    const forgedDetailAired = run({ precision: 'day', tamper: 'detail_aired' })
    const forgedDetailTail = run({ precision: 'day', tamper: 'detail_tail' })
    const forgedRankingTitle = run({ precision: 'day', tamper: 'ranking_title' })
    const incompatibleFormat = run({ precision: 'day', tamper: 'format' })
    const selectedEpisodesExceedAggregate = run({ precision: 'day', tamper: 'selected_episodes' })
    const aggregateEpisodeContradiction = run({ precision: 'day', tamper: 'aggregate_episodes' })
    const ongoingAggregate = run({ precision: 'day', tamper: 'ongoing_aggregate' })
    const unknownSourceType = run({ precision: 'day', tamper: 'unknown_source_type' })
    const laterCandidate = run({ precision: 'day', tamper: 'later' })
    const unknownNotYetReleased = run({ precision: 'day', tamper: 'unknown_nyr' })
    const unknownFinished = run({ precision: 'day', tamper: 'unknown_finished' })
    return month.frozenEvidenceReady === true && day.frozenEvidenceReady === true &&
      forgedMonth.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      forgedDay.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      forgedDigest.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      forgedType.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      wrongPrecision.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      staleDetailDigest.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      forgedDetailIdentity.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      forgedDetailAired.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      forgedDetailTail.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      forgedRankingTitle.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      incompatibleFormat.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      selectedEpisodesExceedAggregate.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      aggregateEpisodeContradiction.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      ongoingAggregate.frozenEvidenceReady === true &&
      unknownSourceType.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      laterCandidate.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1') &&
      unknownNotYetReleased.frozenEvidenceReady === true &&
      unknownFinished.integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1')
  })())

check('a top-MAL ani.zip mapping binds both identities even after its response is rehashed',
  (() => {
    const fallbackLibrary = (responseMalId) => reportFileProof(null, {
      topMalLibrary: true,
      requireMalUniverse: true,
      libraryMutator: (library) => {
        const entry = library.entries[0]
        const response = { mappings: { mal_id: responseMalId, anilist_id: entry.id } }
        entry.malMapping = {
          version: 'mal-mapping-v1',
          status: 'mapped',
          route: 'ani_zip_unique',
          malId: entry.idMal,
          anilistId: entry.id,
          evidence: {
            version: 'ani-zip-mapping-v1',
            endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=${entry.idMal}`,
            malId: entry.idMal,
            anilistId: entry.id,
            response,
            responseSha256: sha256(JSON.stringify(response))
          }
        }
      }
    })
    return fallbackLibrary(101).frozenEvidenceReady === true &&
      fallbackLibrary(999).integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1')
  })())

check('ambiguous AniList mappings remain source-accounted but block certification',
  (() => {
    const makeAmbiguous = (tamperCandidate = false) => reportFileProof(null, {
      topMalLibrary: true,
      requireMalUniverse: true,
      libraryMutator: (library) => {
        const source = library.malRanking.sourceRows[1]
        const candidates = [{ id: 2001, idMal: source.malId }, { id: 2002, idMal: source.malId }]
        if (tamperCandidate) candidates[1].idMal = 999
        library.unmappedMalRows = []
        library.ambiguousMalRows = [{
          ...source,
          anilistResolution: {
            version: 'anilist-idmal-ambiguity-v1',
            source: 'anilist_idMal_in_exhaustive',
            outcome: 'ambiguous',
            malId: source.malId,
            reason: 'anilist_idMal_one_to_many',
            candidateIds: candidates.map((candidate) => candidate.id),
            candidatesSha256: sha256(JSON.stringify(candidates)),
            candidates
          }
        }]
      }
    })
    const valid = makeAmbiguous()
    const forged = makeAmbiguous(true)
    return valid.frozenEvidenceReady === false &&
      valid.integrity.libraryUniverseIssues.includes('mal_ambiguous_rows_unresolved') &&
      valid.library.mappedMalRows === 1 &&
      valid.library.noEquivalentMalRows === 0 &&
      valid.library.ambiguousMalRows === 1 &&
      valid.library.accountedMalRows === 2 &&
      valid.library.ambiguousMalIdsSha256 === sha256(JSON.stringify([102])) &&
      valid.metrics.malSourceAccountability?.pct === 100 &&
      valid.metrics.eligibleTargetCoverage?.denominator === 2 &&
      forged.integrity.libraryUniverseIssues.includes('mal_ambiguous_partition_invalid:102')
  })())

check('the top-MAL report gate refuses a generic v4 library without a ranked source universe',
  reportFileProof(null, { requireMalUniverse: true })
    .integrity.libraryUniverseIssues.includes('mal_ranking_missing'))

check('a source row cannot be rehashed into a different mapped AniList partition',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      library.malRanking.rawSourceRows[0].type = 'MOVIE'
      library.malRanking.sourceRows[0].type = 'MOVIE'
      library.malRanking.deduplication.rawRowsSha256 = sha256(JSON.stringify(library.malRanking.rawSourceRows))
      library.malRanking.deduplication.selectedRowsSha256 = sha256(JSON.stringify(library.malRanking.sourceRows))
    }
  }).integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1'))

check('a top-MAL source universe requires an explicit, pinned no-mapping ledger',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      library.unmappedMalRows[0].anizipResolution.reason = 'unverified_absence'
    }
  }).integrity.libraryUniverseIssues.includes('mal_unmapped_partition_invalid:102'))

check('a top-MAL source universe accepts a hash-pinned ani.zip 404 no-map receipt',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      const response = { httpStatus: 404, body: '"Not Found"' }
      const evidence = library.unmappedMalRows[0].anizipResolution
      evidence.reason = 'ani_zip_http_404'
      evidence.response = response
      evidence.responseSha256 = sha256(JSON.stringify(response))
    }
  }).frozenEvidenceReady === true)

check('a top-MAL source universe never accepts an ani.zip 500 as no-map evidence',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      const response = { httpStatus: 500, body: 'server error' }
      const evidence = library.unmappedMalRows[0].anizipResolution
      evidence.reason = 'ani_zip_http_404'
      evidence.response = response
      evidence.responseSha256 = sha256(JSON.stringify(response))
    }
  }).integrity.libraryUniverseIssues.includes('mal_unmapped_partition_invalid:102'))

check('a top-MAL source universe requires its authoritative unmapped row ledger',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => { delete library.unmappedMalRows }
  }).integrity.libraryUniverseIssues.includes('mal_ranking_header_invalid'))

check('a top-MAL source universe rejects removed duplicate counter and ID fields',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      library.malRows = library.malRanking.sourceRows.length
      library.unmappedMalIds = library.unmappedMalRows.map((row) => row.malId)
    }
  }).integrity.libraryUniverseIssues.includes('mal_ranking_header_invalid'))

check('a top-MAL source universe independently rejects a forged first-seen selection',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      library.malRanking.sourceRows[1].rawRank = 2
      library.malRanking.deduplication.selectedRowsSha256 = sha256(JSON.stringify(library.malRanking.sourceRows))
      library.unmappedMalRows[0].rawRank = 2
    }
  }).integrity.libraryUniverseIssues.includes('mal_source_selection_invalid:2'))

check('a top-MAL source universe rejects a retired Jikan provenance source',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      library.malRanking.source = 'jikan'
    }
  }).integrity.libraryUniverseIssues.includes('mal_ranking_header_invalid'))

check('a top-MAL source universe rejects a forged synthetic workload header',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      library.statuses = ['CURRENT']
      library.entries[0].progress = 1
    }
  }).integrity.libraryUniverseIssues.includes('mal_ranking_header_invalid'))

check('a top-MAL source universe rejects the retired stability receipt shape',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => {
      library.malRanking.sourceStability = { version: 'mal-ranking-stability-v1' }
    }
  }).integrity.libraryUniverseIssues.includes('mal_ranking_header_invalid'))

check('a mapped top-MAL entry must carry its selected raw MAL rank',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => { delete library.entries[0].malRawRank }
  }).integrity.libraryUniverseIssues.includes('mal_entry_partition_invalid:1'))

check('a generic MAL user-list ledger requires its raw, hash-pinned no-map receipt',
  (() => {
    const valid = reportFileProof(null, { userMalLibrary: true })
    const forged = reportFileProof(null, {
      userMalLibrary: true,
      libraryMutator: (library) => {
        const receipt = library.unmappedMalRows[0].anizipResolution
        receipt.response.mappings.anilist_id = 303
        receipt.responseSha256 = sha256(JSON.stringify(receipt.response))
      }
    })
    const missing = reportFileProof(null, {
      userMalLibrary: true,
      libraryMutator: (library) => { delete library.unmappedMalRows[0].anizipResolution }
    })
    return valid.frozenEvidenceReady === true &&
      forged.frozenEvidenceReady === false &&
      forged.integrity.libraryUserListIssues.includes('mal_user_unmapped_partition_invalid:202') &&
      missing.frozenEvidenceReady === false &&
      missing.integrity.libraryUserListIssues.includes('mal_user_unmapped_partition_invalid:202')
  })())

check('a mapped ani.zip receipt binds both the MAL source id and AniList target id',
  (() => {
    const reportForResponseMalId = (responseMalId) => reportFileProof(null, {
      libraryMutator: (library) => {
        const entry = library.entries[0]
        const malId = 101
        const response = { mappings: { mal_id: responseMalId, anilist_id: entry.id } }
        entry.idMal = malId
        entry.malIdentityEvidence = {
          version: 'ani-zip-mapping-v1',
          malId,
          anilistId: entry.id,
          endpoint: `${ANIZIP_MAPPINGS_ENDPOINT}?mal_id=${malId}`,
          response,
          responseSha256: sha256(JSON.stringify(response))
        }
      }
    })
    const valid = reportForResponseMalId(101)
    const wrongSource = reportForResponseMalId(999)
    return valid.frozenEvidenceReady === true &&
      wrongSource.frozenEvidenceReady === false &&
      wrongSource.integrity.libraryCertifiedInputIssues['1']
        ?.includes('fallback_mal_identity_evidence_invalid')
  })())

check('a legacy manifest is rejected rather than scored as a strict replay',
  reportFileProof(({ manifest }) => {
    manifest.scope = 'episode_one_modal_discovery_relaxed'
  }).integrity.runManifestIssues.includes('run_manifest_scope_mismatch'))

check('the strict-only manifest rejects the retired mode discriminator',
  reportFileProof(({ manifest }) => {
    manifest.mode = 'strict-autograb'
  }).integrity.runManifestIssues.includes('run_manifest_legacy_mode_present'))

check('an active benchmark write lease prevents a mid-run corpus from certifying',
  (() => {
    const refused = reportFileProof(({ dir }) => {
      fs.writeFileSync(path.join(dir, 'benchmark-run.lock'), 'active strict benchmark')
    }, { expectProcessFailure: true })
    return refused.status === 1 && refused.outputExists === false &&
      /benchmark lock/i.test(`${refused.stderr}\n${refused.stdout}`)
  })())

check('a final corpus mutation aborts publication and preserves the prior atomic report',
  (() => {
    const sentinel = '{"sentinel":true}'
    const refused = reportFileProof(null, {
      expectProcessFailure: true,
      mutateBeforePublish: true,
      preexistingOutput: sentinel
    })
    return refused.status !== 0 && refused.outputText === sentinel &&
      /report_(?:corpus|input)_changed_during_generation/.test(`${refused.stderr}\n${refused.stdout}`)
  })())

check('the atomic publisher replaces a complete prior report',
  reportFileProof(null, { preexistingOutput: '{"stale":true}' }).frozenEvidenceReady === true)

check('a noncanonical numeric probe alias is rejected instead of overwriting its identity',
  (() => {
    const report = reportFileProof(({ dir }) => {
      fs.writeFileSync(path.join(dir, 'probe-01.json'), '{}')
    })
    return report.frozenEvidenceReady === false &&
      report.integrity.malformedProbeFiles.some((issue) =>
        issue.file === 'probe-01.json' && issue.error === 'noncanonical_probe_filename')
  })())

check('older verifier labels cannot certify as current evidence',
  (() => {
    const report = reportFileProof(({ row }) => {
      row.productionSelection.verification.version = 'strict-title-v1'
      row.productionSelection.selectedFileVerification.version = 'strict-file-v0'
      row.productionSelection.selectedFileVerification.torrentEvidenceVersion = 'torrent-evidence-v0'
      row.productionSelection.selectedFileVerification.verification.version = 'strict-file-v0'
    })
    return report.frozenEvidenceReady === false &&
      report.integrity.selectionReplayMismatchIds.includes(1)
  })())

check('current-source validation is the default certification mode',
  reportFileProof(null, { useDefaultSourceMode: true })
    .integrity.currentSourceProvenanceIssues.includes('run_manifest_source_shape_invalid'))

check('explicit stale-source mode remains diagnostic even when frozen evidence is complete',
  (() => {
    const report = reportFileProof()
    return report.frozenEvidenceReady === true && report.strictReady === false &&
      report.run.sourceFreshnessMode === 'historical_diagnostic_only'
  })())

check('an incompatible benchmark scope remains rejected',
  reportFileProof(({ row }) => {
    row.benchmarkScope = 'whole-series'
  }).integrity.scopeMismatchIds.includes(1))

check('the prior v1 strict corpus cannot be relabelled as current evidence',
  reportFileProof(({ row, manifest }) => {
    row.benchmarkScope = 'episode_one_strict_autograb_replay_v1'
    manifest.version = 'benchmark-run-v3'
  }).integrity.scopeMismatchIds.includes(1))

check('the canonical catalog-stress policy digest prevents per-row profile drift',
  reportFileProof(({ row }) => {
    row.benchmarkPolicy.settings.allowUntrustedDownloads = true
  }).integrity.strictPolicyMismatchIds.includes(1))

check('the synthetic workload cannot be relabelled even with a recomputed digest',
  reportFileProof(({ row }) => {
    row.benchmarkPolicy.workload.queueEligibility = 'live_queue'
    const { policySha256, ...payload } = row.benchmarkPolicy
    row.benchmarkPolicy.policySha256 = sha256(JSON.stringify(payload))
  }).integrity.strictPolicyMismatchIds.includes(1))

// The standalone-extra corpus alias index is retired. A probe without the field replays exactly
// as recorded; a probe claiming it was recorded under the index cannot be replayed under the
// same rules, so it is rejected (whatever digest it names).
check('a probe recorded without the retired standalone-extra index replays with no policy issue',
  (() => {
    const report = reportFileProof()
    return report.frozenEvidenceReady === true && !report.integrity.strictPolicyMismatchIds.includes(1) &&
      !Object.hasOwn(report.integrity.strictPolicyIssues, '1')
  })())

for (const digest of ['d2a81227ffdc191ef365f20e574586a15e261301cac119ff22958bc46d56cdd3', null]) {
  check(`a probe recorded under the retired standalone-extra index is rejected (${digest ? 'pinned digest' : 'null'})`,
    (() => {
      const report = reportFileProof(({ row }) => {
        row.standaloneExtraIndexSha256 = digest
      })
      return report.frozenEvidenceReady === false && report.strictReady === false &&
        report.integrity.strictPolicyIssues['1']?.includes('standalone_extra_index_retired') === true
    })())
}

check('a shared or non-streamed swarm profile cannot certify as isolated AutoGrab delivery',
  reportFileProof(({ row }) => {
    row.benchmarkPolicy.globalSettings.torrentStreamedDownload = false
  }).integrity.strictPolicyMismatchIds.includes(1))

check('a policy with a hidden ranking-default drift is not accepted merely by recomputing its digest',
  reportFileProof(({ row }) => {
    row.benchmarkPolicy.settings.trustedFirst = false
    const { policySha256, ...payload } = row.benchmarkPolicy
    row.benchmarkPolicy.policySha256 = sha256(JSON.stringify(payload))
  }).integrity.strictPolicyMismatchIds.includes(1))

check('a strict row must declare per-entry runtime-cache isolation',
  reportFileProof(({ row }) => {
    row.benchmarkPolicy.runtimeCache = 'warm_process_cache'
    const { policySha256, ...payload } = row.benchmarkPolicy
    row.benchmarkPolicy.policySha256 = sha256(JSON.stringify(payload))
  }).integrity.strictPolicyMismatchIds.includes(1))

check('the frozen manifest pins the strict replay implementation version',
  reportFileProof(({ manifest }) => {
    manifest.strictAutograbReplayVersion = 'legacy-replay'
  }).integrity.runManifestIssues.includes('run_manifest_strict_replay_version_mismatch'))

check('a resumable corpus cannot mix an unpinned wall clock into a strict replay row',
  reportFileProof(({ row }) => {
    row.strictReplay.runtimeClock = { ...row.strictReplay.runtimeClock, rankingNow: row.strictReplay.runtimeClock.rankingNow + 1 }
  }).integrity.strictReplayRuntimeClockMismatchIds.includes(1))

check('the manifest clock must retain its frozen local-calendar derivation',
  reportFileProof(({ manifest }) => {
    manifest.runtimeClock.evaluationYear = 1999
  }).integrity.runManifestIssues.includes('run_manifest_runtime_clock_invalid'))

check('a transport trace is bound to the target it searched',
  reportFileProof(({ row }) => {
    row.strictReplay.transport.meta.targetId = 2
  }).integrity.strictReplayTransportMismatchIds.includes(1))

check('a logical transport request needs at least one completed attempt',
  reportFileProof(({ row }) => {
    const request = row.strictReplay.transport.requests[0]
    request.attempts = []
    request.attemptCount = 0
  }).integrity.strictReplayTransportMismatchIds.includes(1))

check('a retry trace cannot exceed the app retry budget',
  reportFileProof(({ row }) => {
    const request = row.strictReplay.transport.requests[0]
    request.retryPolicy = { kind: 'electron_http_fetchText_v1', retries: 2, baseDelayMs: 400 }
    request.attempts = Array.from({ length: 4 }, (_, index) => ({
      ...request.attempts[0],
      attempt: index + 1,
      maxAttempts: 3,
      retryable: index < 3,
      retryDelayMs: index < 3 ? 400 * (index + 1) : null
    }))
    request.attemptCount = request.attempts.length
  }).integrity.strictReplayTransportMismatchIds.includes(1))

check('the top-level transport result must bind its final attempt',
  reportFileProof(({ row }) => {
    row.strictReplay.transport.requests[0].attempts[0].sha256 = 'a'.repeat(64)
  }).integrity.strictReplayTransportMismatchIds.includes(1))

function hostDeadlineReport (kind = 'active', mutate) {
  return reportFileProof(({ row }) => {
    const transport = row.strictReplay.transport
    const base = transport.requests[0]
    const start = Date.parse(base.startedAt)
    const deadline = start + 500
    const synthetic = kind !== 'active'
    const attempt = {
      ...base.attempts[0],
      attempt: kind === 'retry' ? 2 : 1,
      maxAttempts: kind === 'retry' ? 3 : 1,
      startedAt: new Date(synthetic ? deadline : start).toISOString(),
      finishedAt: new Date(synthetic ? deadline : start + 1000).toISOString(),
      durationMs: synthetic ? 0 : 1000,
      status: null, byteLength: null, sha256: null,
      ok: false, timeout: true, error: 'host_deadline_aborted',
      retryable: false, retryDelayMs: null,
      ...(synthetic ? { terminal: 'host_deadline_aborted' } : {})
    }
    const attempts = kind === 'retry' ? [{
      ...base.attempts[0], attempt: 1, maxAttempts: 3,
      finishedAt: new Date(start + 100).toISOString(), durationMs: 100,
      status: 503, ok: false, error: 'HTTP 503', retryable: true, retryDelayMs: 400
    }, attempt] : [attempt]
    const request = {
      ...base, id: transport.requests.length + 1, host: 'animetosho',
      transportMethod: 'searchAnimetosho', url: 'https://feed.animetosho.net/json?q=Example',
      request: { payload: { route: 'title', title: 'Example Saga Season 2', episode: 1 }, options: { deadlineAt: deadline } },
      finishedAt: attempt.finishedAt, durationMs: Date.parse(attempt.finishedAt) - start,
      status: null, byteLength: null, sha256: null, parsedItemCount: 0,
      ok: false, timeout: true, error: 'host_deadline_aborted',
      retryPolicy: kind === 'retry'
        ? { kind: 'electron_http_fetchText_v1', retries: 2, baseDelayMs: 400 }
        : { kind: 'no_retry', retries: 0, baseDelayMs: 0 },
      attempts, attemptCount: attempts.length
    }
    if (mutate) mutate(request, attempt, deadline)
    transport.requests.push(request)
    transport.sourceHealth = strictSearchSourceHealth(transport)
    row.status = 'unproven_source_failure'
    row.missClass = 'source_failure_retryable'
  })
}

function checkHostDeadlineEvidence () {
  for (const kind of ['active', 'synthetic', 'retry']) {
    const report = hostDeadlineReport(kind)
    check(`an AnimeTosho ${kind} host deadline is an auditable unproven source failure`,
      report.integrity.unprovenSourceFailureIds.includes(1) &&
      !report.integrity.strictReplayTransportMismatchIds.includes(1) &&
      !report.integrity.sourceHealthMismatchIds.includes(1) && report.counts.eligible === 0)
  }
  const invalid = [
    ['wrong host', request => { request.host = 'nyaa' }],
    ['missing deadline', request => { delete request.request.options.deadlineAt }],
    ['early abort', (request, attempt, deadline) => {
      attempt.finishedAt = request.finishedAt = new Date(deadline - 1).toISOString()
      attempt.durationMs = request.durationMs = 499
    }],
    ['post-deadline network start', (request, attempt, deadline) => {
      attempt.startedAt = new Date(deadline).toISOString()
      attempt.durationMs = 500
    }]
  ]
  for (const [name, mutate] of invalid) {
    const report = hostDeadlineReport('active', mutate)
    if (!report.integrity.strictReplayTransportMismatchIds.includes(1)) console.log(name, JSON.stringify(report.integrity.strictReplayIssues))
    check(`host deadline evidence rejects ${name}`,
      report.integrity.strictReplayTransportMismatchIds.includes(1))
  }
  check('a cascade terminal cannot replace the sole zero-network host closure',
    hostDeadlineReport('synthetic', (request, attempt) => {
      attempt.terminal = attempt.error = request.error = 'cascade_deadline_aborted'
    }).integrity.strictReplayTransportMismatchIds.includes(1))
}

checkHostDeadlineEvidence()

check('a bounded retry trace ending at the cascade deadline is retryable, not measured',
  (() => {
    const report = reportFileProof(({ row }) => {
    const transport = row.strictReplay.transport
    const request = {
      ...transport.requests[0],
      id: transport.requests.length + 1
    }
    transport.requests.push(request)
    const failedAttempt = {
      ...request.attempts[0],
      attempt: 1,
      maxAttempts: 3,
      status: 503,
      ok: false,
      timeout: false,
      error: 'HTTP 503',
      retryable: true,
      retryDelayMs: 400
    }
    const terminalAttempt = {
      ...failedAttempt,
      attempt: 2,
      terminal: 'cascade_deadline_aborted',
      status: null,
      byteLength: null,
      sha256: null,
      ok: false,
      timeout: true,
      error: 'cascade_deadline_aborted',
      retryable: false,
      retryDelayMs: null
    }
    request.retryPolicy = { kind: 'electron_http_fetchText_v1', retries: 2, baseDelayMs: 400 }
    request.attempts = [failedAttempt, terminalAttempt]
    request.attemptCount = 2
    request.status = terminalAttempt.status
    request.byteLength = terminalAttempt.byteLength
    request.sha256 = terminalAttempt.sha256
    request.ok = terminalAttempt.ok
    request.timeout = terminalAttempt.timeout
    request.error = terminalAttempt.error
      transport.sourceHealth = strictSearchSourceHealth(transport)
      row.status = 'unproven_source_failure'
      row.missClass = 'source_failure_retryable'
    })
    return report.integrity.unprovenSourceFailureIds.includes(1) &&
      !report.integrity.sourceHealthMismatchIds.includes(1) &&
      report.counts.eligible === 0
  })())

check('an untraced runtime fetch prevents strict replay certification',
  reportFileProof(({ row }) => {
    row.strictReplay.transport.runtimeInputs.untracedFetches = 1
  }).integrity.strictReplayRuntimeInputMismatchIds.includes(1))

check('runtime-input traces pin the independent 12 MiB response ceiling',
  reportFileProof(({ row }) => {
    row.strictReplay.transport.runtimeInputs.maxResponseBytes = 4 * 1024 * 1024
  }).integrity.strictReplayRuntimeInputMismatchIds.includes(1))

check('a non-GET curated metadata fetch is unknown input, never valid cache evidence',
  reportFileProof(({ row }) => {
    const transport = row.strictReplay.transport
    const relationRequest = transport.requests[1]
    transport.requests.push({
      ...relationRequest,
      id: 3,
      host: 'nyaa.si',
      method: 'POST',
      url: 'https://nyaa.si/download/42',
      request: { payload: { caller: 'globalThis.fetch', inputKind: 'unknown_global_fetch' }, options: { method: 'POST' } },
      runtimeInput: {
        kind: 'curated_torrent_metadata',
        binding: 'strict_cascade_run',
        runId: transport.runId
      }
    })
    transport.runtimeInputs.requestIds = [2, 3]
  }).integrity.strictReplayRuntimeInputMismatchIds.includes(1))

check('a missing per-entry cache-reset receipt prevents strict replay certification',
  reportFileProof(({ row }) => {
    row.strictReplay.runtimeCache = null
  }).integrity.strictReplayRuntimeCacheMismatchIds.includes(1))

check('a canonical curated-size v2 snapshot binds its exact traced metadata GET',
  reportFileProof(({ row }) => {
    bindCuratedSizeRuntimeInput(row)
  }).frozenEvidenceReady === true)

check('a curated-size cache entry cannot point to an untraced metadata URL',
  reportFileProof(({ row }) => {
    const { request } = bindCuratedSizeRuntimeInput(row)
    request.url = 'https://metadata.example.test/substituted.torrent'
  }).integrity.strictReplayRuntimeCacheMismatchIds.includes(1))

check('a raw-source relation artifact needs its immutable entry-journal source witness',
  reportFileProof(null, { omitEntryJournal: true })
    .integrity.strictRelationsArtifactIssues.includes('relations_artifact_orphaned'))

check('a relation artifact cannot replace its raw source with an unparsed HTML body',
  reportFileProof(({ row, dir }) => {
    const receipt = row.strictReplay.runtimeCache.relations
    const artifactPath = path.join(dir, ...receipt.artifactPath.split('/'))
    const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'))
    artifact.rawSourceText = '<html>not anime relations</html>'
    fs.writeFileSync(artifactPath, JSON.stringify(artifact, null, 2))
  }).integrity.strictRelationsArtifactIssues.includes('relations_artifact_invalid'))

check('a row must bind the exact immutable relation artifact identity it replayed',
  reportFileProof(({ row }) => {
    row.strictReplay.runtimeCache.relations.artifactId = 'a'.repeat(64)
  }).integrity.strictReplayRuntimeCacheMismatchIds.includes(1))

check('a traced SeaDex runtime input is bound to the same sealed cascade run',
  reportFileProof(({ row }) => {
    const transport = row.strictReplay.transport
    const base = transport.requests[0]
    const runtimeRequest = {
      ...base,
      id: 3,
      host: 'seadex',
      transportMethod: 'globalFetch',
      url: 'https://releases.moe/api/collections/entries/records?expand=trs&filter=alID=1&perPage=50',
      request: { payload: { anilistId: 1 }, options: {} },
      source: 'cascade_runtime_input',
      runtimeInput: {
        kind: 'seadex_api',
        binding: 'strict_cascade_run',
        runId: transport.runId
      },
      sourceValidation: {
        version: 'seadex-source-validation-v1',
        targetAnilistId: 1,
        valid: true,
        reason: null,
        entryCount: 0
      }
    }
    transport.requests.push(runtimeRequest)
    transport.runtimeInputs.requestIds = [2, 3]
    transport.sourceHealth = strictSearchSourceHealth(transport)
  }).frozenEvidenceReady === true)

check('a title-route AniDB enrichment is replayed from its hash-pinned transport response',
  reportFileProof(({ row }) => {
    bindAniDbTitleMutation(row)
  }).frozenEvidenceReady === true)

check('a target mutation cannot point at an unrecorded transport request',
  reportFileProof(({ row }) => {
    bindAniDbTitleMutation(row)
    row.strictReplay.targetMutations[0].sourceRequestId = 2
  }).integrity.strictReplayTargetMutationMismatchIds.includes(1))

check('a target mutation cannot substitute an AniDB aid absent from its response facts',
  reportFileProof(({ row }) => {
    bindAniDbTitleMutation(row)
    row.strictReplay.targetMutations[0].after = 43
  }).integrity.strictReplayTargetMutationMismatchIds.includes(1))

check('a strict replay must explicitly declare that no target mutation occurred',
  reportFileProof(({ row }) => {
    delete row.strictReplay.targetMutations
  }).integrity.strictReplayTargetMutationMismatchIds.includes(1))

check('the stored candidate pool is hash-pinned before selection can certify',
  reportFileProof(({ row }) => {
    row.strictReplay.cascade.candidatePool[0].title = 'Substituted candidate'
  }).integrity.strictReplayCascadeMismatchIds.includes(1))

check('a candidate host must be structurally possible in the sealed transport trace',
  reportFileProof(({ row }) => {
    row.strictReplay.cascade.candidatePool[0].host = 'untraced-indexer'
    row.strictReplay.cascade.candidatePoolSha256 = sha256(JSON.stringify(row.strictReplay.cascade.candidatePool))
  }).integrity.strictReplayCandidatePoolTraceMismatchIds.includes(1))

check('a SeaDex candidate binds its target id to one exact traced API request',
  reportFileProof(({ row }) => {
    bindSeadexCandidate(row)
  }).frozenEvidenceReady === true)

check('a SeaDex candidate accepts the historical logical provider host',
  reportFileProof(({ row }) => {
    bindSeadexCandidate(row).request.host = 'seadex'
  }).frozenEvidenceReady === true)

check('a SeaDex candidate cannot bind an unrelated transport host',
  reportFileProof(({ row }) => {
    bindSeadexCandidate(row).request.host = 'unrelated.example'
  }).integrity.strictReplayCandidatePoolTraceMismatchIds.includes(1))

check('a SeaDex candidate cannot omit its source AniList id',
  (() => {
    const report = reportFileProof(({ row }) => {
      const binding = bindSeadexCandidate(row)
      binding.input.sourceAnilistId = null
      binding.selected.sourceAnilistId = null
      row.productionSelection.verification = verifyBenchmarkCandidate(binding.selected, row.targetSnapshot)
      row.strictReplay.cascade.candidatePoolSha256 = sha256(JSON.stringify(row.strictReplay.cascade.candidatePool))
    })
    return report.integrity.strictReplayCandidatePoolTraceMismatchIds.includes(1) &&
      report.integrity.strictReplayIssues['1']?.includes('candidate_pool_seadex_source_id_mismatch')
  })())

check('a SeaDex candidate cannot bind a request filtered for another target',
  (() => {
    const report = reportFileProof(({ row }) => {
      bindSeadexCandidate(row, { requestTargetId: 2 })
    })
    return report.integrity.strictReplayCandidatePoolTraceMismatchIds.includes(1) &&
      report.integrity.strictReplayIssues['1']?.includes('candidate_pool_seadex_request_binding_invalid')
  })())

check('a SeaDex candidate cannot claim two successful source requests',
  (() => {
    const report = reportFileProof(({ row }) => {
      bindSeadexCandidate(row, { duplicateRequest: true })
    })
    return report.integrity.strictReplayCandidatePoolTraceMismatchIds.includes(1) &&
      report.integrity.strictReplayIssues['1']?.includes('candidate_pool_seadex_request_binding_invalid')
  })())

check('the selected release must occupy its recorded production-cascade pool slot',
  reportFileProof(({ row }) => {
    row.productionSelection.selectedCandidateIndex = 7
  }).integrity.selectionPickerTraceMismatchIds.includes(1))

check('the selected release cannot change its original cascade download link',
  reportFileProof(({ row }) => {
    row.productionSelection.selected.link = 'https://attacker.test/substituted.torrent'
  }).integrity.selectionPickerTraceMismatchIds.includes(1))

check('an absent provider file hint binds null rather than being coerced to file zero',
  reportFileProof(({ row }) => {
    delete row.productionSelection.selected.fileIdx
    row.strictReplay.cascade.candidatePool[0].fileIdx = null
    row.strictReplay.cascade.candidatePoolSha256 = sha256(JSON.stringify(row.strictReplay.cascade.candidatePool))
  }).frozenEvidenceReady === true)

check('a Node-only pick without measured seeder finality cannot certify',
  reportFileProof(({ row }) => {
    row.productionSelection.operationalFinality = { verdict: 'unproven' }
  }).integrity.selectedOperationalFinalityUnprovenIds.includes(1))

check('a forged measured-seeder verdict must bind the selected source count',
  reportFileProof(({ row }) => {
    row.productionSelection.operationalFinality.seeders = 999
  }).integrity.selectedOperationalFinalityUnprovenIds.includes(1))

check('a fully hash-pinned selected file can satisfy strict delivery certification',
  reportFileProof().frozenEvidenceReady === true)

check('the report exposes every rate with its exact numerator and denominator',
  (() => {
    const report = reportFileProof(null, { topMalLibrary: true, requireMalUniverse: true })
    return report.metrics.malSourceMappingCoverage?.numerator === 1 &&
      report.metrics.malSourceMappingCoverage?.denominator === 2 &&
      report.metrics.malSourceMappingCoverage?.pct === 50 &&
      report.metrics.eligibleTargetCoverage?.numerator === 1 &&
      report.metrics.eligibleTargetCoverage?.denominator === 2 &&
      report.metrics.eligibleMappedTargetCoverage?.numerator === 1 &&
      report.metrics.eligibleMappedTargetCoverage?.denominator === 1 &&
      report.metrics.certifiedPickCoverage?.numerator === 1 &&
      report.metrics.certifiedPickCoverage?.denominator === 1 &&
      report.metrics.certifiedSelectionPrecision?.numerator === 1 &&
      report.metrics.certifiedSelectionPrecision?.denominator === 1
  })())

check('the binary headline is PASS / reachable; the unmapped MAL row is unreachable, not a miss',
  (() => {
    const report = reportFileProof(null, { topMalLibrary: true, requireMalUniverse: true })
    return report.metrics.passOfReachable?.numerator === 1 &&
      report.metrics.passOfReachable?.denominator === 1 &&
      report.unreachable?.unmapped === 1 &&
      report.verdicts?.pass === 1 && report.verdicts?.notPass === 0 &&
      report.rows[0]?.verdict === 'PASS' && report.rows[0]?.notPassReason === null &&
      // The binary headline is additive: strict certification keeps its own verdict.
      report.frozenEvidenceReady === true
  })())

check('a pick without measured seeders is NOT PASS (insufficient evidence) and strict stays NOT READY',
  (() => {
    const report = reportFileProof(({ row }) => {
      row.productionSelection.operationalFinality = { verdict: 'unproven' }
    })
    return report.rows[0]?.verdict === 'NOT_PASS' &&
      report.rows[0]?.notPassReason === 'seeders_unmeasured' &&
      report.rows[0]?.verdictGroup === 'insufficient_evidence' &&
      report.metrics.passOfReachable?.numerator === 0 &&
      report.metrics.passOfReachable?.denominator === 1 &&
      report.strictReady === false
  })())

check('production-unsupported MUSIC is a named exclusion, not an AutoGrab target',
  (() => {
    const report = reportFileProof(
      ({ row }) => bindCanonicalExclusion(row, {
        status: 'unsupported_format_music',
        format: 'MUSIC',
        mediaStatus: 'FINISHED'
      }),
      { libraryMutator: (library) => { library.entries[0].format = 'MUSIC' } }
    )
    return report.frozenEvidenceReady === true &&
      report.counts.excluded === 1 &&
      report.counts.excludedUnsupportedMusic === 1 &&
      report.counts.eligible === 0 &&
      report.metrics.eligibleTargetCoverage?.numerator === 0 &&
      report.metrics.eligibleTargetCoverage?.denominator === 1 &&
      report.rows[0]?.verdict === 'UNREACHABLE' &&
      report.rows[0]?.verdictReason === 'music' &&
      report.metrics.passOfReachable?.denominator === 0
  })())

check('an excluded library row cannot hide a search or selected release',
  (() => {
    const report = reportFileProof(
      ({ row }) => { row.format = 'MUSIC' },
      { libraryMutator: (library) => { library.entries[0].format = 'MUSIC' } }
    )
    return report.frozenEvidenceReady === false &&
      report.integrity.excludedProbeInvalidIds.includes(1) &&
      report.integrity.excludedProbeIssues['1']?.includes('excluded_probe_contains_search_or_selection')
  })())

check('an OVA file identity can certify while worker placement remains diagnostic',
  (() => {
    const report = reportFileProof(null, { runtimeExtraTarget: true })
    return report.frozenEvidenceReady === true &&
      report.counts.certifiedSelections === 1 &&
      report.counts.selectedFileAmbiguous === 0 &&
      report.diagnostics.runtimeFileMappingUnprovenIds.includes(1) &&
      report.diagnostics.runtimeFileMappingIssues['1']
        ?.includes('runtime_mapping_worker_extra_target_requires_relation_proof')
  })())

check('two valid selected encodes certify their identity without claiming unique worker placement',
  (() => {
    const report = reportFileProof(null, { multipleExplicitRuntimeFiles: true })
    return report.frozenEvidenceReady === true &&
      report.counts.certifiedSelections === 1 &&
      report.diagnostics.runtimeFileMappingUnprovenIds.includes(1) &&
      report.diagnostics.runtimeFileMappingIssues['1']
        ?.includes('runtime_mapping_worker_multiple_explicit_target_files')
  })())

check('a legacy worker-file collision stays diagnostic after file identity certifies',
  (() => {
    const report = reportFileProof(null, { legacyWorkerFileHashCollision: true })
    return report.frozenEvidenceReady === true &&
      report.counts.certifiedSelections === 1 &&
      report.diagnostics.runtimeFileMappingUnprovenIds.includes(1) &&
      report.diagnostics.runtimeFileMappingIssues['1']
        ?.includes('runtime_mapping_worker_legacy_file_hash_collision')
  })())

check('worker proof truncation does not redefine a hash-pinned provider-selected file',
  (() => {
    const report = reportFileProof(null, { runtimeProofRelationTruncation: true })
    return report.frozenEvidenceReady === true &&
      report.counts.certifiedSelections === 1 &&
      report.diagnostics.runtimeFileMappingUnprovenIds.includes(1) &&
      report.diagnostics.runtimeFileMappingIssues['1']
        ?.includes('runtime_mapping_worker_selected_files_mismatch')
  })())

check('a dangerous file outside the delivery plan is left out: the selected episode still certifies',
  (() => {
    const report = reportFileProof(null, { dangerousTorrent: true })
    return report.frozenEvidenceReady === true && report.counts.certifiedSelections === 1 &&
      report.integrity.selectedTorrentSafetyRejectedIds.length === 0 && report.counts.selectedTorrentSafetyRejected === 0
  })())

check('an episode that is itself an executable vetoes the torrent',
  (() => {
    const report = reportFileProof(null, { primaryFileName: EXECUTABLE_EPISODE_FILE })
    return report.frozenEvidenceReady === false &&
      report.integrity.selectedTorrentSafetyRejectedIds.includes(1) &&
      report.counts.selectedTorrentSafetyRejected === 1
  })())

check('selected torrent metadata must retain the v7 bounded production fallback trace',
  reportFileProof(({ row }) => {
    row.productionSelection.selectedFileVerification.metadataResolver.version = 'selected-torrent-metadata-v3'
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('an honestly closed 45-second metadata deadline remains auditable but cannot certify a file',
  (() => {
    const report = reportFileProof(({ row }) => installDeadlineMetadataTrace(row))
    return report.frozenEvidenceReady === false &&
      !report.integrity.selectedMetadataResolverInvalidIds.includes(1) &&
      report.counts.selectedFileUnavailable === 1
  })())

check('a deadline trace cannot omit an untried metadata route',
  reportFileProof(({ row }) => {
    installDeadlineMetadataTrace(row)
    row.productionSelection.selectedFileVerification.metadataResolver.attempts.splice(2, 1)
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('a deadline trace must pin the one production budget',
  reportFileProof(({ row }) => {
    installDeadlineMetadataTrace(row)
    row.productionSelection.selectedFileVerification.metadataResolver.budgetMs = 60_000
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('a resolver claiming to exceed its total deadline is rejected',
  reportFileProof(({ row }) => {
    installDeadlineMetadataTrace(row)
    row.productionSelection.selectedFileVerification.metadataResolver.elapsedMs = 45_001
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('selected metadata must bind the explicit post-cascade GET-only transport boundary',
  reportFileProof(({ row }) => {
    row.productionSelection.selectedFileVerification.postCascadeTransport.cascadeRunId = 'forged-run'
  }).integrity.selectedPostCascadeTransportInvalidIds.includes(1))

check('a selected torrent cannot skip its candidate-carried direct metadata URL before fallback',
  reportFileProof(({ row }) => {
    row.productionSelection.selectedFileVerification.metadataResolver.attempts = [{
      method: 'magnet_metadata_only',
      source: 'magnet_metadata',
      url: 'magnet:?xt=urn:btih:28ac3b9c3a941fb1a34e124419682568ecbcfa5a',
      status: 'fetched',
      reason: null
    }]
    row.productionSelection.selectedFileVerification.source = 'magnet_metadata'
    row.productionSelection.selectedFileVerification.url = 'magnet:?xt=urn:btih:28ac3b9c3a941fb1a34e124419682568ecbcfa5a'
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('a flat exact-hash row must replay its rich EID inventory before direct metadata succeeds',
  reportFileProof(({ row, dir }) => {
    installEidEnrichmentMetadataTrace(row, dir)
  }).frozenEvidenceReady === true)

check('a flat exact-hash row cannot silently omit an EID enrichment before magnet/direct fallback',
  reportFileProof(({ row, dir }) => {
    const lookup = installEidEnrichmentMetadataTrace(row, dir)
    lookup.enrichments = []
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('EID and exact-hash direct-route overflow cannot be bypassed with a metadata magnet',
  (() => {
    const report = reportFileProof(({ row, dir }) => {
      installOverflowedMetadataMagnetTrace(row, dir)
    })
    return report.frozenEvidenceReady === false && report.integrity.selectedMetadataResolverInvalidIds.includes(1)
  })())

check('an explicit bounded EID HTTP failure remains visible before a later magnet fallback',
  reportFileProof(({ row, dir }) => {
    installRetryableEidMagnetFallback(row, dir, retryable503Receipts())
  }).frozenEvidenceReady === true)

check('a metadata magnet remains bound to the selected info hash',
  reportFileProof(({ row, dir }) => {
    installRetryableEidMagnetFallback(row, dir, retryable503Receipts())
    const fileRecord = row.productionSelection.selectedFileVerification
    const magnet = fileRecord.metadataResolver.attempts.at(-1)
    magnet.url = 'magnet:?xt=urn:btih:0000000000000000000000000000000000000000'
    fileRecord.url = magnet.url
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('a retryable metadata terminal cannot omit its bounded HTTP retry receipts',
  reportFileProof(({ row, dir }) => {
    installRetryableEidMagnetFallback(row, dir)
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('a non-retryable HTTP intermediate cannot masquerade as a retry before fallback',
  reportFileProof(({ row, dir }) => {
    installRetryableEidMagnetFallback(row, dir, retryable503Receipts('invalid'))
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('a non-matching exact-hash lookup cannot hide a direct mirror before magnet metadata',
  reportFileProof(({ row }) => {
    const fileRecord = row.productionSelection.selectedFileVerification
    const expected = row.productionSelection.selected.infoHash
    const magnet = `magnet:?xt=urn:btih:${expected}`
    fileRecord.metadataResolver.attempts = [
      {
        method: 'candidate_direct_http',
        source: 'http_torrent',
        url: row.productionSelection.selected.link,
        status: 'invalid',
        reason: 'torrent_infohash_mismatch'
      },
      {
        method: 'animetosho_exact_infohash_lookup',
        source: 'animetosho_hash_lookup',
        url: `https://feed.animetosho.net/json?show=torrent&hash=${expected}`,
        status: 'unavailable',
        reason: 'animetosho_hash_not_found',
        metadataUrls: ['https://metadata.example.test/untried.torrent']
      },
      {
        method: 'magnet_metadata_only',
        source: 'magnet_metadata',
        url: magnet,
        status: 'fetched',
        reason: null
      }
    ]
    fileRecord.source = 'magnet_metadata'
    fileRecord.url = magnet
  }).integrity.selectedMetadataResolverInvalidIds.includes(1))

check('a legacy target snapshot without frozen source facts cannot certify',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence = null
    row.targetSnapshot.targetEvidenceSha256 = null
  }).integrity.missingTargetEvidenceIds.includes(1))

check('the report rejects an omitted literal alias collision found in the complete frozen library',
  (() => {
    const report = reportFileProof(null, {
      libraryMutator: (library) => addFrozenAliasCollision(library)
    })
    return report.integrity.targetIdentityEvidenceMismatchIds.includes(1) &&
      report.integrity.targetEvidenceIssues['1'].includes('target_evidence_alias_owners_mismatch') &&
      report.integrity.targetEvidenceIssues['1'].includes('target_aliasOwners_mismatch')
  })())

check('a v9 evidence block (strong-key collidedAliasKeys, no aliasOwners) fails on its version, not as an owners mismatch',
  (() => {
    const report = reportFileProof(({ row }) => {
      const evidence = row.targetSnapshot.targetEvidence
      evidence.version = 'benchmark-target-evidence-v9'
      evidence.collidedAliasKeys = ['examplesaga']
      delete evidence.aliasOwners
      rehashTargetEvidence(row.targetSnapshot)
    })
    const issues = report.integrity.targetEvidenceIssues['1'] || []
    return report.integrity.malformedTargetEvidenceIds.includes(1) &&
      issues.includes('target_evidence_version_invalid') &&
      !issues.includes('target_evidence_alias_owners_mismatch')
  })())

check('a target snapshot from the step-2 builder (audit-target-v15) fails on its builder version',
  (() => {
    const report = reportFileProof(({ row }) => {
      row.targetSnapshot.builderVersion = 'audit-target-v15'
    })
    return report.integrity.malformedTargetEvidenceIds.includes(1) &&
      (report.integrity.targetEvidenceIssues['1'] || []).includes('target_builder_version_invalid')
  })())

check('the report rejects a forged alias owner absent from the complete frozen library',
  (() => {
    const report = reportFileProof(({ row }) => {
      const forged = [{ key: 'examplesaga|2|1', id: 2, episodes: 12, year: 2001, format: 'TV', spellings: ['0'] }]
      row.targetSnapshot.aliasOwners = forged
      row.targetSnapshot.targetEvidence.aliasOwners = forged
      rehashTargetEvidence(row.targetSnapshot)
    })
    return report.integrity.targetIdentityEvidenceMismatchIds.includes(1) &&
      report.integrity.targetEvidenceIssues['1'].includes('target_evidence_alias_owners_mismatch') &&
      report.integrity.targetEvidenceIssues['1'].includes('target_aliasOwners_mismatch')
  })())

check('a non-dry target requires a pinned ani.zip mapping transport receipt',
  reportFileProof(({ row }) => {
    delete row.targetSnapshot.targetEvidence.aniZipMappingFetch
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.malformedTargetEvidenceIds.includes(1))

check('the ani.zip mapping receipt binds the exact endpoint, identity, outcome, status, attempts, hash, and size',
  reportFileProof(({ row }) => {
    const receipt = row.targetSnapshot.targetEvidence.aniZipMappingFetch
    receipt.endpoint = `${ANIZIP_MAPPINGS_ENDPOINT}?anilist_id=999`
    receipt.anilistId = 999
    receipt.outcome = 'http_404'
    receipt.httpStatus = 503
    receipt.attempts = 4
    receipt.responseSha256 = 'not-a-sha256'
    receipt.responseBytes = 3 * 1024 * 1024
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.malformedTargetEvidenceIds.includes(1))

check('the parsed ani.zip mapping is hash-bound to its transport receipt',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.aniZipMappingFetch.parsedMappingSha256 = '0'.repeat(64)
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.malformedTargetEvidenceIds.includes(1))

check('a required extras-parent mapping has its own identity-bound ani.zip receipt',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.parentAniZipMappingFetch = null
    rehashTargetEvidence(row.targetSnapshot)
  }, { runtimeExtraTarget: true }).integrity.targetParentEvidenceMismatchIds.includes(1))

check('a short-title year override carries its exact frozen source record',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.year = frozenShortTitleYearOverride()
    row.targetSnapshot.year = 2001
    rehashTargetEvidence(row.targetSnapshot)
  }).frozenEvidenceReady === true)

function checkPremiereYearEvidence () {
check('release identity uses a December premiere before the next catalog season year',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.media.startDate = { year: 2020, month: 12, day: 7 }
    row.targetSnapshot.targetEvidence.media.seasonYear = 2021
    row.targetSnapshot.targetEvidence.year = { source: 'media_start_date_year', value: 2020 }
    row.targetSnapshot.year = 2020
    // The complete premiere date is also the target's calendar fact (audit-target-v21).
    row.targetSnapshot.startAirDate = '2020-12-06T15:00:00.000Z'
    rehashTargetEvidence(row.targetSnapshot)
  }, { libraryMutator: library => {
    library.entries[0].startDate = { year: 2020, month: 12, day: 7 }
    library.entries[0].seasonYear = 2021
  } }).frozenEvidenceReady === true)

check('a catalog season year cannot override an available premiere year',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.media.startDate = { year: 2020, month: 12, day: 7 }
    row.targetSnapshot.targetEvidence.media.seasonYear = 2021
    row.targetSnapshot.targetEvidence.year = { source: 'media_season_year', value: 2021 }
    row.targetSnapshot.year = 2021
    rehashTargetEvidence(row.targetSnapshot)
  }, { libraryMutator: library => {
    library.entries[0].startDate = { year: 2020, month: 12, day: 7 }
    library.entries[0].seasonYear = 2021
  } }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('a missing premiere year retains catalog season year as explicit fallback',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.media.startDate = { year: null }
    row.targetSnapshot.targetEvidence.media.seasonYear = 2021
    row.targetSnapshot.targetEvidence.year = { source: 'media_season_year', value: 2021 }
    row.targetSnapshot.year = 2021
    rehashTargetEvidence(row.targetSnapshot)
  }, { libraryMutator: library => {
    library.entries[0].startDate = { year: null }
    library.entries[0].seasonYear = 2021
  } }).frozenEvidenceReady === true)
}

checkPremiereYearEvidence()

check('a bare short-title override cannot certify without its frozen source record',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.year = { source: 'short_title_override', value: 2001 }
    row.targetSnapshot.year = 2001
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('a short-title override for another AniList id cannot certify',
  reportFileProof(({ row }) => {
    const override = frozenShortTitleYearOverride()
    override.shortTitleYearOverride.anilistId = 2
    row.targetSnapshot.targetEvidence.year = override
    row.targetSnapshot.year = 2001
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('a changed raw mapping season is replayed instead of trusting the stored season hint',
  reportFileProof(({ row }) => {
   row.targetSnapshot.targetEvidence.aniZipMapping.episodes['1'].seasonNumber = 1
    // Remove the title's explicit declaration too: this makes the frozen mapping the source
    // of the season hint, exactly the case that used to be invisible behind mappingSha256.
    row.targetSnapshot.targetEvidence.media.title.romaji = 'Example Saga'
    row.targetSnapshot.targetEvidence.media.title.english = 'Example Saga'
    row.targetSnapshot.targetEvidence.media.title.userPreferred = 'Example Saga'
    row.targetSnapshot.targetEvidence.aniZipMappingFetch = targetMappingFetchReceipt(
      row.targetSnapshot.targetEvidence.media.id,
      row.targetSnapshot.targetEvidence.aniZipMapping
    )
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetEpisodeEvidenceMismatchIds.includes(1))

check('the frozen duration is replayed from target evidence',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.runtimeTarget.duration = 12
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('a non-AutoGrab target scope is rejected even with a valid evidence digest',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.runtimeTarget.groupScope = 'modal'
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.malformedTargetEvidenceIds.includes(1))

check('the frozen local airing date cannot be changed under a fixed timestamp and timezone',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.runtimeTarget.airingLocalDate = '2000-01-01'
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.malformedTargetEvidenceIds.includes(1))

check('the ranking year is derived from frozen ranking time in the frozen IANA timezone',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.runtimeTarget.evaluationYear = 1999
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.malformedTargetEvidenceIds.includes(1))

check('the target cannot substitute a report-host ranking clock after evidence is frozen',
  reportFileProof(({ row }) => {
    row.targetSnapshot.rankingNow = Date.parse('2000-01-01T00:00:00.000Z')
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('a personal preferred group cannot leak into the neutral strict picker target',
  reportFileProof(({ row }) => {
    row.targetSnapshot.preferredGroup = 'SomeGroup'
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('adult/genre host-routing inputs are replayed from frozen AniList facts',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.runtimeTarget.mediaGenres = ['Hentai']
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

check('a target-evidence edit without its frozen digest is refused',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.aniZipMapping.episodes['1'].seasonNumber = 1
  }).integrity.targetEvidenceDigestMismatchIds.includes(1))

check('a changed frozen source title cannot retain the old verifier identity',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.media.title.romaji = 'Different Franchise Season 2'
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetIdentityEvidenceMismatchIds.includes(1))

function checkDatedRelationSnapshot () {
  const relationIssues = (report) => (report.integrity.targetEvidenceIssues['1'] || []).filter((issue) => /relatedTitles|sequelChain|relationSnapshot/.test(issue))
  const dated = reportFileProof(null, { datedRelations: true })
  if (!dated.frozenEvidenceReady) console.log('Dated relation diagnostics:', JSON.stringify(dated.integrity))
  check('a relation snapshot stamped with premiere dates (audit-target-v36) replays clean',
    dated.frozenEvidenceReady === true && !dated.integrity.targetIdentityEvidenceMismatchIds.includes(1) && relationIssues(dated).length === 0)
  const undated = reportFileProof(({ row }) => {
    // The pre-v36 snapshot of the same frozen media: what a stale replay builder would expect.
    for (const relation of row.targetSnapshot.relatedTitles) delete relation.premiered
    row.targetSnapshot.relationSnapshotSha256 = sha256(JSON.stringify(row.targetSnapshot.relatedTitles))
  }, { datedRelations: true })
  check('a relation snapshot missing the premiere dates its frozen nodes carry is a target identity mismatch',
    undated.integrity.targetIdentityEvidenceMismatchIds.includes(1) &&
      relationIssues(undated).includes('target_relatedTitles_mismatch') && relationIssues(undated).includes('target_relationSnapshotSha256_mismatch'))
  const forgedDate = reportFileProof(({ row }) => {
    row.targetSnapshot.relatedTitles[0].premiered = 20100403
    row.targetSnapshot.relationSnapshotSha256 = sha256(JSON.stringify(row.targetSnapshot.relatedTitles))
  }, { datedRelations: true })
  check('a premiere date the frozen relation node does not carry is a target identity mismatch',
    forgedDate.integrity.targetIdentityEvidenceMismatchIds.includes(1) && relationIssues(forgedDate).includes('target_relatedTitles_mismatch'))
  const movedNode = reportFileProof(({ row }) => {
    // The decision's target kept the old date while the frozen media moved under it.
    row.targetSnapshot.targetEvidence.media.relations.edges[1].node.startDate = { year: 2010, month: 5, day: 2 }
    rehashTargetEvidence(row.targetSnapshot)
  }, { datedRelations: true })
  check('a frozen relation start date that moved under the recorded snapshot is a target identity mismatch',
    movedNode.integrity.targetIdentityEvidenceMismatchIds.includes(1) && relationIssues(movedNode).includes('target_relatedTitles_mismatch'))
  const untitled = reportFileProof(({ row }) => {
    row.targetSnapshot.relatedTitles.push({ id: 34, nodeType: 'ANIME', relationType: 'OTHER', format: 'SPECIAL', episodes: 1, year: 2011, premiered: 20110203, titles: [] })
    row.targetSnapshot.relationSnapshotSha256 = sha256(JSON.stringify(row.targetSnapshot.relatedTitles))
  }, { datedRelations: true })
  check('a relation with no literal title is not part of the replayed snapshot',
    untitled.integrity.targetIdentityEvidenceMismatchIds.includes(1) && relationIssues(untitled).includes('target_relatedTitles_mismatch'))
  const auditSource = fs.readFileSync(new URL('../.local/scripts/library-search-audit.mjs', import.meta.url), 'utf8')
  check('the probe freezes relations with the builder the report replays (benchmarkRelatedTitleSnapshot)',
    /function relatedTitleSnapshot \(entry, resolveMedia\) \{\s*return benchmarkRelatedTitleSnapshot\(entry, resolveMedia\)\s*\}/.test(auditSource) &&
    /\.\.\.relatedTitleSnapshot\(entry, resolveMedia\)/.test(auditSource))
  // A serial sequel's own serial sequel is the sequel chain, replayed from the frozen sequel graph (audit-target-v45); a graph that
  // leaves the direct serial sequel unaccounted for cannot replay it.
  const later = { id: 36, type: 'ANIME', format: 'TV', episodes: 12, startDate: { year: 2014, month: 4, day: 5 }, title: { romaji: 'Lantern Ledger' }, synonyms: [] }
  const sequel = { id: 35, type: 'ANIME', format: 'TV', episodes: 12, startDate: { year: 2012, month: 4, day: 6 }, title: { romaji: 'Lantern Ledger Two' }, synonyms: [],
    relations: { edges: [{ relationType: 'SEQUEL', node: later }] } }
  const withSequel = (graph) => reportFileProof(({ row }) => {
    const target = row.targetSnapshot
    target.targetEvidence.media.relations.edges.push({ relationType: 'SEQUEL', node: { ...sequel, relations: undefined } })
    target.targetEvidence.sequelGraph = graph
    Object.assign(target, benchmarkRelatedTitleSnapshot(target.targetEvidence.media, (id) => graph.media.find((node) => node.id === id) || null))
    target.relationSnapshotSha256 = sha256(JSON.stringify(target.relatedTitles))
    rehashTargetEvidence(target)
  }, { datedRelations: true })
  const resolved = withSequel({ resolverAvailable: true, media: [sequel], unresolvedIds: [] })
  check('a sequel graph holding the serial sequel replays its own serial sequel', relationIssues(resolved).length === 0 &&
    !(resolved.integrity.targetEvidenceIssues['1'] || []).some((issue) => /sequel_graph/.test(issue)))
  const unaccounted = withSequel({ resolverAvailable: true, media: [], unresolvedIds: [] })
  check('a sequel graph leaving the serial sequel unaccounted for is malformed evidence',
    (unaccounted.integrity.targetEvidenceIssues['1'] || []).some((issue) => /sequel_graph_edge_unaccounted_for/.test(issue)))
}

checkDatedRelationSnapshot()

check('the selected parent relation is replayed rather than accepted as a bare hash',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.extrasParentMedia = { id: 99, format: 'TV', episodes: 12 }
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.targetParentEvidenceMismatchIds.includes(1))

check('a prequel edge cannot be omitted from frozen absolute-episode evidence',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.media.relations = {
      edges: [{ relationType: 'PREQUEL', node: { id: 2, format: 'TV', episodes: 12 } }]
    }
    rehashTargetEvidence(row.targetSnapshot)
  }).integrity.malformedTargetEvidenceIds.includes(1))

check('a real cascade no-result remains a valid measured outcome, not a certification',
  (() => {
    const report = reportFileProof(({ row }) => {
      bindNoSelection(row)
    })
    return report.frozenEvidenceReady === true && report.counts.noSelection === 1 && report.counts.certifiedSelections === 0
  })())

check('a declared search-source outage is retryable and excluded from every matcher denominator',
  (() => {
    const report = reportFileProof(({ row }) => bindSearchSourceOutage(row))
    return report.frozenEvidenceReady === false &&
      report.counts.eligible === 0 &&
      report.counts.noSelection === 0 &&
      report.counts.unprovenSourceFailures === 1 &&
      report.byRank['1-100']?.unprovenSourceFailures === 1 &&
      report.integrity.unprovenSourceFailureIds.includes(1) &&
      !report.integrity.sourceHealthMismatchIds.includes(1)
  })())

check('a malformed conflicts / skips list finishes the report (written, NOT PASS row), never crashes it',
  (() => {
    // Base behaviour: the row is flagged and the report finishes. The per-row binary verdict
    // runs in a `finally`; a non-iterable list must not replace that handling with a
    // TypeError and exit 1 without a report.
    const results = [
      ({ row }) => { bindSearchSourceOutage(row); row.productionSelection.verification = { conflicts: 1 } },
      ({ row }) => { bindNoSelection(row); row.productionSelection.reason = 'no_seeders'; row.productionSelection.skips = 1 }
    ].map(tamper => reportFileProof(tamper, { expectProcessFailure: true }))
    return results.every(result => {
      if (![0, 2].includes(result.status) || !result.outputExists || /TypeError/.test(result.stderr)) return false
      const row = JSON.parse(result.outputText).rows.find(r => Number(r.id) === 1)
      return row?.verdict === 'NOT_PASS'
    })
  })())

check('a swallowed source outage cannot be mislabeled as a measured miss',
  (() => {
    const report = reportFileProof(({ row }) => bindSearchSourceOutage(row, { declare: false }))
    return report.frozenEvidenceReady === false &&
      report.counts.eligible === 0 &&
      report.counts.noSelection === 0 &&
      report.counts.unprovenSourceFailures === 0 &&
      report.integrity.sourceHealthMismatchIds.includes(1)
  })())

check('an unavailable selected-metadata proof is a named retryable corpus row',
  (() => {
    const report = reportFileProof(({ row }) => {
      const fileRecord = row.productionSelection.selectedFileVerification
      row.status = 'unproven_metadata_failure'
      row.missClass = 'metadata_failure_retryable'
      row.productionSelection.selectedFileManifestAvailable = false
      fileRecord.fetchStatus = 'unavailable'
      fileRecord.fetchReason = 'metadata_resolver_deadline_exhausted'
      fileRecord.manifest = null
      fileRecord.manifestSha256 = null
      fileRecord.verification = { verdict: 'unavailable' }
    })
    return report.frozenEvidenceReady === false &&
      report.counts.eligible === 1 &&
      report.counts.selected === 1 &&
      report.counts.unprovenMetadataFailures === 1 &&
      report.byRank['1-100']?.unprovenMetadataFailures === 1 &&
      report.integrity.unprovenMetadataFailureIds.includes(1) &&
      !report.integrity.metadataFailureStatusMismatchIds.includes(1)
  })())

check('a metadata retry status cannot hide a completed selected-file proof',
  reportFileProof(({ row }) => {
    row.status = 'unproven_metadata_failure'
    row.missClass = 'metadata_failure_retryable'
  }).integrity.metadataFailureStatusMismatchIds.includes(1))

check('a missing selected-file proof is an integrity failure',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification = null })
    .integrity.missingSelectedFileVerificationIds.includes(1))

check('a deterministic unavailable manifest is terminal but still cannot certify',
  (() => {
    const report = reportFileProof(({ row }) => {
      row.productionSelection.selectedFileManifestAvailable = false
      row.productionSelection.selectedFileVerification.manifest = null
      row.productionSelection.selectedFileVerification.manifestSha256 = null
      row.productionSelection.selectedFileVerification.fetchStatus = 'unavailable'
    })
    return report.integrity.selectedFileManifestUnavailableIds.includes(1) &&
      !report.integrity.metadataFailureStatusMismatchIds.includes(1) &&
      report.frozenEvidenceReady === false
  })())

check('an edited torrent manifest cannot retain its old proof hash',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.manifest.files[0].path = 'Video/Example Saga S03 - 01.mkv' })
    .integrity.selectedFileManifestHashMismatchIds.includes(1))

check('a hand-edited delivery selection is replayed and refused',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.deliverySelectedFileIndexes = [] })
    .integrity.selectedFileDeliveryPlanMismatchIds.includes(1))

check('a hand-edited provider-hint selection record is replayed and refused',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.deliveryUsedFileIndexHint = true })
    .integrity.selectedFileDeliveryHintMismatchIds.includes(1))

check('a picker selection that no longer matches its recorded winner is refused',
  reportFileProof(({ row }) => { row.productionSelection.pick.winner.title = 'A different release' })
    .integrity.selectionPickerTraceMismatchIds.includes(1))

check('a missing raw torrent evidence is refused',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification.torrentEvidencePath = null })
    .integrity.missingSelectedTorrentEvidenceIds.includes(1))

check('tampered raw torrent metadata is refused by its byte hash',
  reportFileProof(({ row, dir }) => {
    const record = row.productionSelection.selectedFileVerification
    fs.writeFileSync(path.join(dir, ...record.torrentEvidencePath.split('/')), Buffer.from('not a torrent'))
  }).integrity.selectedTorrentEvidenceHashMismatchIds.includes(1))

check('a different valid torrent manifest cannot be substituted',
  reportFileProof(({ row, dir }) => {
    const record = row.productionSelection.selectedFileVerification
    const alternate = toTorrentFile({
      info: {
        name: Buffer.from('[Group] Example Saga Season 3 [1080p]'),
        'piece length': 16_384,
        pieces: Buffer.alloc(20),
        files: [{
          length: 700_000_000,
          path: [Buffer.from('Video'), Buffer.from('Example Saga S03 - 01.mkv')]
        }]
      }
    })
    fs.writeFileSync(path.join(dir, ...record.torrentEvidencePath.split('/')), alternate)
    record.torrentSha256 = sha256(alternate)
    record.torrentBytes = alternate.byteLength
  }).integrity.selectedTorrentEvidenceManifestMismatchIds.includes(1))

check('verified selection profile independently accepts its first delivery',
  reportFileProof(null, { verifiedDelivery: true }).counts.certifiedSelections === 1)
check('verified selection rejects an unsafe first swarm and independently accepts the second',
  reportFileProof(null, { verifiedDelivery: true, verifiedRetry: true }).counts.certifiedSelections === 1)
const allRejectedReport = reportFileProof(null, { verifiedDelivery: true, verifiedAllRejected: true, primaryFileName: EXECUTABLE_EPISODE_FILE })
check('exhausted unsafe attempts remain a valid no-selection outcome', allRejectedReport.counts.noSelection === 1 && allRejectedReport.integrity.strictPickerReplayMismatchIds.length === 0)
for (const [label, mutate] of [
  ['omitted failed first attempt', ledger => { ledger.attempts.shift(); ledger.initialSelectedCandidateIndex = 1; ledger.finalAttemptIndex = 0 }],
  ['reordered attempts', ledger => { ledger.attempts.reverse() }],
  ['relabelled unsafe attempt as unproven', ledger => { ledger.attempts[0].decision = 'unproven'; ledger.attempts[0].reason = 'delivery_unproven' }],
  ['forged first attempt evidence', ledger => { ledger.attempts[0].selectedFileVerification.torrentSha256 = 'b'.repeat(64) }]
]) check(`retry proof refuses ${label}`, reportFileProof(({ row }) => mutate(row.productionSelection.deliverySelection), { verifiedDelivery: true, verifiedRetry: true }).counts.certifiedSelections === 0)
for (const [label, mutate] of [
  ['missing ledger', selection => { delete selection.deliverySelection }],
  ['wrong ledger version', selection => { selection.deliverySelection.version = 'future' }],
  ['omitted first attempt', selection => { selection.deliverySelection.attempts = [] }],
  ['fabricated candidate index', selection => { selection.deliverySelection.attempts[0].selectedCandidateIndex = 7 }],
  ['forged rejected decision', selection => { selection.deliverySelection.attempts[0].decision = 'rejected' }],
  ['continued after a valid first attempt', selection => { selection.deliverySelection.attempts.push(structuredClone(selection.deliverySelection.attempts[0])) }],
  ['over budget', selection => { selection.deliverySelection.attempts = Array.from({ length: 4 }, () => structuredClone(selection.deliverySelection.attempts[0])) }],
  ['tampered inspection manifest', selection => { selection.deliverySelection.attempts[0].selectedFileVerification.manifest.files[0].path = 'Wrong Work - 01.mkv' }],
  ['tampered raw evidence receipt', selection => { selection.deliverySelection.attempts[0].selectedFileVerification.torrentSha256 = 'a'.repeat(64) }],
  ['incorrect final attempt', selection => { selection.deliverySelection.finalAttemptIndex = null }]
]) check(`verified delivery refuses ${label}`, reportFileProof(({ row }) => mutate(row.productionSelection), { verifiedDelivery: true }).counts.certifiedSelections === 0)

check('six-attempt profile independently accepts its first verified release',
  reportFileProof(null, { verifiedDelivery: true, verifiedSix: true }).counts.certifiedSelections === 1)
check('six-attempt profile independently rejects five unsafe swarms before accepting the sixth',
  reportFileProof(null, { verifiedDelivery: true, verifiedSix: true, verifiedRetry: true, verifiedRetryCount: 5 }).counts.certifiedSelections === 1)
check('seven-attempt profile independently accepts its first verified release',
  reportFileProof(null, { verifiedDelivery: true, seederProfile: true, v7Profile: true }).counts.certifiedSelections === 1)
const sevenRetryOpts = { verifiedDelivery: true, seederProfile: true, v7Profile: true, verifiedRetry: true, verifiedRetryCount: 6 }
let sevenRetryReceiptAfterCascade = false
const sevenLast = reportFileProof(({ row }) => {
  const retryReceipt = row.productionSelection.deliverySelection.attempts.at(-1).pick.seederScrapes[0]
  sevenRetryReceiptAfterCascade = Date.parse(retryReceipt.startedAt) > Date.parse(row.strictReplay.transport.endedAt)
}, sevenRetryOpts)
if (sevenLast.counts.certifiedSelections !== 1) console.log('Seven-attempt diagnostics:', JSON.stringify(sevenLast.integrity))
check('seven-attempt profile independently rejects six unsafe swarms before accepting the seventh after cascade closure',
  sevenRetryReceiptAfterCascade && sevenLast.counts.certifiedSelections === 1)
check('seven-attempt profile rejects a forged post-cascade tracker receipt', reportFileProof(({ row }) => {
  row.productionSelection.deliverySelection.attempts.at(-1).pick.seederScrapes[0].requests[0].bodySha256 = '0'.repeat(64)
}, sevenRetryOpts).counts.certifiedSelections === 0)
check('v8 profile independently accepts its first verified release',
  reportFileProof(null, { verifiedDelivery: true, seederProfile: true, v8Profile: true }).counts.certifiedSelections === 1)
const v8Oversize = reportFileProof(null, { verifiedDelivery: true, seederProfile: true, v8Profile: true, oversizeSelected: true })
if (v8Oversize.counts.certifiedSelections !== 1) console.log('v8 oversize diagnostics:', JSON.stringify(v8Oversize.integrity))
check('v8 profile independently replays its smallest-oversize fallback pick', v8Oversize.counts.certifiedSelections === 1)
checkOversizeNearBandReplay()
checkOversizeThinDeliveryReplay()
const v8HoldOpts = { verifiedDelivery: true, seederProfile: true, v8Profile: true, seederUnknown: true }
// Availability stays unknown, so finality (not the replay) keeps these rows uncertified; the
// replay must still reproduce the held selection exactly as it does with no oversized row.
const v8HoldClean = report => report.counts.selected === 1 && report.counts.selectedFileVerified === 1 &&
  !Object.keys(report.integrity.strictPickerReplayIssues).length && !report.integrity.strictPickerReplayMismatchIds.length
const v8Hold = reportFileProof(null, { ...v8HoldOpts, oversizeTail: true })
if (!v8HoldClean(v8Hold)) console.log('v8 in-band hold diagnostics:', JSON.stringify(v8Hold.integrity.strictPickerReplayIssues))
check('v8 profile replays the strict ceiling once a verified in-band release is held (terminal over_size_band)',
  v8HoldClean(reportFileProof(null, v8HoldOpts)) && v8HoldClean(v8Hold))
// Negative: the ledger 9d192569 removed, where the oversized row displaced the held in-band
// release, must fail at the re-pick itself, because the replay runs it under the strict ceiling.
const v8Displaced = reportFileProof(null, { ...v8HoldOpts, oversizeTail: 'displaced' })
check('v8 profile refuses an oversized release that displaced a held verified in-band release',
  v8Displaced.counts.certifiedSelections === 0 &&
  JSON.stringify(v8Displaced.integrity.strictPickerReplayIssues).includes('delivery_repick_mismatch'))
check('v8 profile refuses a hold ledger whose terminal pick omits the strict refusal', !v8HoldClean(reportFileProof(({ row }) => {
  delete row.productionSelection.deliverySelection.terminalPick.overCeiling
}, { ...v8HoldOpts, oversizeTail: true })))
checkOversizeHoldEvidence()
const v7Oversize = reportFileProof(null, { verifiedDelivery: true, seederProfile: true, v7Profile: true, oversizeSelected: true })
// Under v7 the strict picker refuses before the recorded tracker scrape, so the receipt the
// oversized pick consumed is left unused and the replay cannot reproduce the selection.
check('v7 profile replays the strict size refusal, so the same oversized pick cannot certify under it',
  v7Oversize.counts.certifiedSelections === 0 &&
  v7Oversize.integrity.strictPickerReplayMismatchIds.length + v7Oversize.integrity.strictPickerReplayUnprovenIds.length === 1)
check('v8 profile cannot certify an oversized pick that omits its fallback evidence', reportFileProof(({ row }) => {
  delete row.productionSelection.pick.winner.sizeFallback
  delete row.productionSelection.deliverySelection.attempts[0].pick.winner.sizeFallback
}, { verifiedDelivery: true, seederProfile: true, v8Profile: true, oversizeSelected: true }).counts.certifiedSelections === 0)
const v8WrongVersion = reportFileProof(({ row }) => { row.productionSelection.deliverySelection.version = 'verified-selection-v6' },
  { verifiedDelivery: true, seederProfile: true, v8Profile: true })
check('v8 profile cannot adopt the v7 profile receipt version', v8WrongVersion.counts.certifiedSelections === 0 &&
  JSON.stringify(v8WrongVersion.integrity.strictPickerReplayIssues).includes('delivery_ledger_invalid'))
check('historical six-attempt availability profile still accepts its first verified release',
  reportFileProof(null, { verifiedDelivery: true, seederProfile: true, v6Profile: true }).counts.certifiedSelections === 1)
check('historical six-attempt availability profile rejects a seventh attempt',
  reportFileProof(null, { verifiedDelivery: true, seederProfile: true, v6Profile: true, verifiedRetry: true, verifiedRetryCount: 6 }).counts.certifiedSelections === 0)
check('seven-attempt profile cannot adopt the historical six-attempt receipt version',
  reportFileProof(({ row }) => { row.productionSelection.deliverySelection.version = 'verified-selection-v5' },
    { verifiedDelivery: true, seederProfile: true, v7Profile: true }).counts.certifiedSelections === 0)
check('historical three-attempt profile still accepts its third verified release',
  reportFileProof(null, { verifiedDelivery: true, verifiedRetry: true, verifiedRetryCount: 2 }).counts.certifiedSelections === 1)
check('historical three-attempt profile cannot adopt the six-attempt receipt version',
  reportFileProof(({ row }) => { row.productionSelection.deliverySelection.version = 'verified-selection-v2' }, { verifiedDelivery: true }).counts.certifiedSelections === 0)
for (const [label, mutate] of [
  ['a seventh attempt', selection => { selection.deliverySelection.attempts = Array.from({ length: 7 }, () => structuredClone(selection.deliverySelection.attempts[0])) }],
  ['continuing after a verified first attempt', selection => { selection.deliverySelection.attempts.push(structuredClone(selection.deliverySelection.attempts[0])) }],
  ['the historical receipt version under the new profile', selection => { selection.deliverySelection.version = 'verified-selection-v1' }]
]) check(`six-attempt profile refuses ${label}`, reportFileProof(({ row }) => mutate(row.productionSelection), { verifiedDelivery: true, verifiedSix: true }).counts.certifiedSelections === 0)

// Deletion safety (profile v9, verified-selection-v8) and transport v9's search routes.
const v9Base = { verifiedDelivery: true, seederProfile: true, v9Profile: true, nyaaGuid: true }
const replayIssuesOf = report => JSON.stringify({ ...report.integrity.strictPickerReplayIssues, ...report.integrity.strictReplayIssues })
const v9Ok = reportFileProof(null, v9Base)
if (v9Ok.counts.certifiedSelections !== 1) console.log('v9 diagnostics:', JSON.stringify(v9Ok.integrity))
check('v9 profile certifies a delivery whose nyaa existence receipt confirms the torrent', v9Ok.counts.certifiedSelections === 1)
check('v9 profile certifies a candidate without a nyaa identity, whose receipt is null',
  reportFileProof(null, { verifiedDelivery: true, seederProfile: true, v9Profile: true }).counts.certifiedSelections === 1)
for (const [label, mutate, issue] of [
  ['a missing existence receipt', attempt => { delete attempt.nyaaExistence }, 'delivery_existence_receipt_missing'],
  ['a 404 relabelled as existing', attempt => { attempt.nyaaExistence.status = 404 }, 'delivery_nyaa_existence_receipt_verdict_mismatch'],
  ['a receipt for another torrent', attempt => { attempt.nyaaExistence.nyaaId = 1; attempt.nyaaExistence.url = 'https://nyaa.si/view/1' },
    'delivery_nyaa_existence_receipt_identity_mismatch'],
  ['an unexpected receipt field', attempt => { attempt.nyaaExistence.note = 'x' }, 'delivery_nyaa_existence_receipt_invalid'],
  ['a null receipt for a nyaa torrent', attempt => { attempt.nyaaExistence = null }, 'delivery_nyaa_existence_receipt_missing']
]) {
  const report = reportFileProof(({ row }) => mutate(row.productionSelection.deliverySelection.attempts[0]), v9Base)
  check(`v9 profile refuses ${label}`, report.counts.certifiedSelections === 0 && replayIssuesOf(report).includes(issue))
}
const v8WithReceipt = reportFileProof(({ row }) => { row.productionSelection.deliverySelection.attempts[0].nyaaExistence = null },
  { verifiedDelivery: true, seederProfile: true, v8Profile: true })
check('v8 profile refuses an existence receipt it never recorded',
  v8WithReceipt.counts.certifiedSelections === 0 && replayIssuesOf(v8WithReceipt).includes('delivery_existence_receipt_unexpected'))
const v9OldTransport = reportFileProof(({ row }) => { row.strictReplay.transport.version = STRICT_TRANSPORT_VERSION }, v9Base)
check('v9 profile refuses a trace recorded by the v8 transport',
  v9OldTransport.counts.certifiedSelections === 0 && replayIssuesOf(v9OldTransport).includes('transport_version_invalid'))

// Profile v10 / transport v10: v9 without Tokyo Toshokan. Old corpora keep replaying their
// Tokyo Toshokan requests and rows as recorded and are named in the diagnostics; a v10 run
// that still carries one is invalid evidence, never a silent pass.
const v10Base = { ...v9Base, v10Profile: true }
const v10Ok = reportFileProof(null, v10Base)
if (v10Ok.counts.certifiedSelections !== 1) console.log('v10 diagnostics:', JSON.stringify(v10Ok.integrity))
check('v10 profile certifies the same delivery v9 does', v10Ok.counts.certifiedSelections === 1 &&
  v10Ok.diagnostics.legacyRemovedHostIds.length === 0)
const v10OnV9Transport = reportFileProof(({ row }) => { row.strictReplay.transport.version = V9_TRANSPORT_VERSION }, v10Base)
check('v10 profile refuses a trace recorded by the v9 transport',
  v10OnV9Transport.counts.certifiedSelections === 0 && replayIssuesOf(v10OnV9Transport).includes('transport_version_invalid'))
const v9OnV10Transport = reportFileProof(({ row }) => { row.strictReplay.transport.version = V10_TRANSPORT_VERSION }, v9Base)
check('v9 profile refuses a trace recorded by the v10 transport',
  v9OnV10Transport.counts.certifiedSelections === 0 && replayIssuesOf(v9OnV10Transport).includes('transport_version_invalid'))
const v10Degraded = reportFileProof(null, { ...v10Base, degradedSource: true })
if (v10Degraded.counts.certifiedSelections !== 1) console.log('v10 degraded diagnostics:', JSON.stringify(v10Degraded.integrity))
check('v10 optional provider outage retains an independently proven delivery',
  v10Degraded.counts.certifiedSelections === 1 && v10Degraded.counts.optionalSourceDegraded === 1)
const v10TokyoTosho = reportFileProof(null, { ...v10Base, degradedSource: true, degradedHost: 'tokyotosho' })
check('v10 refuses a trace that still asked Tokyo Toshokan',
  v10TokyoTosho.counts.certifiedSelections === 0 && replayIssuesOf(v10TokyoTosho).includes('transport_removed_host_request') &&
  v10TokyoTosho.diagnostics.legacyRemovedHostIds.length === 0)
const v10TokyoToshoRow = reportFileProof(({ row }) => {
  for (const item of row.strictReplay.cascade.candidatePool) item.host = 'tokyotosho'
}, v10Base)
check('v10 refuses a candidate row attributed to Tokyo Toshokan',
  v10TokyoToshoRow.counts.certifiedSelections === 0 && replayIssuesOf(v10TokyoToshoRow).includes('candidate_pool_removed_host_row'))
const v9TokyoTosho = reportFileProof(null, { ...v9Base, degradedSource: true })
if (v9TokyoTosho.counts.certifiedSelections !== 1) console.log('v9 legacy Tokyo Toshokan diagnostics:', JSON.stringify(v9TokyoTosho.integrity))
check('a v9 corpus replays its Tokyo Toshokan outage as recorded and names the row as legacy',
  v9TokyoTosho.counts.certifiedSelections === 1 && v9TokyoTosho.counts.optionalSourceDegraded === 1 &&
  !replayIssuesOf(v9TokyoTosho).includes('transport_removed_host_request') &&
  JSON.stringify(v9TokyoTosho.diagnostics.legacyRemovedHostIds) === '[1]' &&
  v9TokyoTosho.diagnostics.legacyRemovedHostSelectionIds.length === 0)
const v9TokyoToshoRow = reportFileProof(({ row }) => {
  for (const item of row.strictReplay.cascade.candidatePool) item.host = 'tokyotosho'
}, v9Base)
check('a v9 Tokyo Toshokan row is bound to its own requests, not refused as removed',
  !replayIssuesOf(v9TokyoToshoRow).includes('candidate_pool_removed_host_row') &&
  replayIssuesOf(v9TokyoToshoRow).includes('candidate_pool_host_not_trace_bound'))

const deleted = reportFileProof(null, { ...v9Base, existence: 'deleted' })
if (deleted.counts.noSelection !== 1) console.log('v9 deleted diagnostics:', JSON.stringify(deleted.integrity))
check('v9 profile replays a torrent nyaa deleted as refused, never inspected, leaving the pool exhausted',
  deleted.counts.noSelection === 1 && deleted.counts.selected === 0 && deleted.integrity.strictPickerReplayMismatchIds.length === 0)
const deletedInspected = reportFileProof(({ row }) => {
  row.productionSelection.deliverySelection.attempts[0].selectedFileVerification = { fetchReason: 'forged' }
}, { ...v9Base, existence: 'deleted' })
check('v9 profile refuses a deleted torrent that was inspected anyway',
  replayIssuesOf(deletedInspected).includes('delivery_existence_gate_inspected'))
const deletedRelabelled = reportFileProof(({ row }) => {
  row.productionSelection.deliverySelection.attempts[0].nyaaExistence.status = 200
  row.productionSelection.deliverySelection.attempts[0].nyaaExistence.verdict = 'exists'
}, { ...v9Base, existence: 'deleted' })
check('v9 profile refuses a refusal whose receipt says the torrent exists',
  deletedRelabelled.integrity.strictPickerReplayMismatchIds.includes(1))

const unconfirmed = reportFileProof(null, { ...v9Base, existence: 'unconfirmed' })
if (unconfirmed.counts.nyaaExistenceUnconfirmed !== 1) console.log('v9 unconfirmed diagnostics:', JSON.stringify(unconfirmed.integrity))
check('v9 profile files an unconfirmed existence check as its own retryable hole, not a miss and not a source timeout',
  unconfirmed.counts.nyaaExistenceUnconfirmed === 1 && unconfirmed.integrity.nyaaExistenceUnconfirmedIds.includes(1) &&
  unconfirmed.counts.unprovenSourceFailures === 0 && !unconfirmed.integrity.unprovenSourceFailureIds.includes(1) &&
  unconfirmed.counts.noSelection === 0 &&
  unconfirmed.counts.eligible === 0 && unconfirmed.strictReady === false &&
  unconfirmed.integrity.strictPickerReplayMismatchIds.length === 0 && unconfirmed.integrity.sourceHealthMismatchIds.length === 0)
const unconfirmedRow = unconfirmed.rows.find(row => row.id === 1)
check('v9 profile: the unconfirmed row verdict names the nyaa check, never "Source timed out"',
  unconfirmedRow?.verdict === 'NOT_PASS' && unconfirmedRow?.verdictReason === 'nyaa_existence_unconfirmed')
const unconfirmedMiss = reportFileProof(null, { ...v9Base, existence: 'unconfirmed', existenceStatus: 'ok' })
check('v9 profile refuses an unconfirmed existence check filed as a miss',
  unconfirmedMiss.counts.noSelection === 0 && unconfirmedMiss.integrity.selectionReplayMismatchIds.includes(1))
const unconfirmedContinued = reportFileProof(({ row }) => {
  row.productionSelection.deliverySelection.reason = 'candidate_pool_exhausted'
}, { ...v9Base, existence: 'unconfirmed', existenceStatus: 'ok' })
check('v9 profile refuses a walk that claims to continue past an unconfirmed candidate',
  replayIssuesOf(unconfirmedContinued).includes('delivery_reason_mismatch'))

// Unconfirmed existence on a search source that was not healthy either: the row is deferred
// only with the delivery-health receipt `deferredDelivery` is bound to, matching the replay.
{
  const holed = ({ row }) => { appendSearchRequest(row.strictReplay.transport, breakerSkip()) }
  const unconfirmedOpts = { ...v9Base, existence: 'unconfirmed' }
  let captured = null
  reportFileProof(args => { holed(args); captured = structuredClone(args.row) }, unconfirmedOpts)
  const receipt = await sourceDeliveryHealth(captured.strictReplay.transport.sourceHealth, captured.productionSelection)
  const bound = reportFileProof(args => {
    holed(args)
    args.row.productionSelection.sourceDeliveryHealth = structuredClone(receipt)
  }, unconfirmedOpts)
  if (replayIssuesOf(bound).includes('delivery_attempts_after_unproven_source')) console.log('v9 bound-unconfirmed diagnostics:', replayIssuesOf(bound))
  check('v9 profile defers an unconfirmed existence check on an unproven source when its delivery-health receipt matches',
    receipt.verdict === 'unproven' && bound.counts.unprovenSourceFailures === 1 && bound.counts.nyaaExistenceUnconfirmed === 1 &&
    !replayIssuesOf(bound).includes('delivery_attempts_after_unproven_source'))
  for (const [label, tamper] of [
    ['a tampered', selection => { selection.sourceDeliveryHealth = { ...structuredClone(receipt), verdict: 'optional_source_degraded' } }],
    ['no', selection => { delete selection.sourceDeliveryHealth }]
  ]) {
    const report = reportFileProof(args => { holed(args); tamper(args.row.productionSelection) }, unconfirmedOpts)
    check(`v9 profile refuses an unconfirmed existence check on an unproven source with ${label} delivery-health receipt`,
      replayIssuesOf(report).includes('delivery_attempts_after_unproven_source'))
  }
}

const recovered = reportFileProof(null, { ...v9Base, cacheRecovered: 'bound' })
if (recovered.counts.certifiedSelections !== 1) console.log('v9 cache-recovery diagnostics:', JSON.stringify(recovered.integrity))
check('transport v9: a failed nyaa.si search answered by its NyaaCacheV2 fallback is healthy evidence',
  recovered.counts.certifiedSelections === 1)
const strayCache = reportFileProof(null, { ...v9Base, cacheRecovered: 'other_query' })
check('transport v9: a cache request for another query is not a fallback',
  strayCache.counts.certifiedSelections === 0 && /transport_nyaa_(?:cache_fallback_unbound|recovery_invalid)/.test(replayIssuesOf(strayCache)))
const forgedRecovery = reportFileProof(({ row }) => { row.strictReplay.transport.requests[0].recoveredBy = 2 }, { ...v9Base, cacheRecovered: 'bound' })
check('transport v9: a recovery naming a non-cache request is refused', forgedRecovery.counts.certifiedSelections === 0)
const cacheFirst = reportFileProof(({ row }) => {
  row.strictReplay.transport.requests[0].url = 'https://cache.animetosho.net/nyaasi/?page=rss&c=1_2&q=Example'
}, v9Base)
check('transport v9: the cache is never the primary search',
  cacheFirst.counts.certifiedSelections === 0 && replayIssuesOf(cacheFirst).includes('transport_nyaa_cache_fallback_unbound'))
const archiveUrl = reportFileProof(({ row }) => {
  Object.assign(row.strictReplay.transport.requests[0], { host: 'animetosho', transportMethod: 'searchAnimetosho',
    url: 'https://animetosho.org/feed/json?aid=3', request: { payload: { route: 'archive', aid: 3 }, options: { deadlineAt: Date.parse('2026-09-01T00:00:10.000Z') } } })
}, v9Base)
check('transport v9: the removed .org archive route is refused', replayIssuesOf(archiveUrl).includes('transport_animetosho_url_invalid') &&
  archiveUrl.diagnostics.legacyRemovedRouteIds.length === 0)
// Transport v8 still asked the `.org` archive: the row replays as recorded and is named as
// legacy, since the current app can no longer reproduce what the archive added.
{
  const v8Opts = { verifiedDelivery: true, seederProfile: true, v8Profile: true }
  // A cloned nyaa record with the archive route; Anime Tosho searches carry the host deadline.
  const appendArchive = (transport, url = 'https://animetosho.org/feed/json?aid=3', payload = { route: 'archive', aid: 3 }) => {
    const record = appendSearchRequest(transport, { host: 'animetosho', transportMethod: 'searchAnimetosho', url })
    const deadlineAt = Date.parse(record.attempts[0].startedAt) + 15_000
    record.request = { ...record.request, payload, options: { ...record.request?.options, deadlineAt } }
    return record
  }
  const v8Archive = reportFileProof(({ row }) => { appendArchive(row.strictReplay.transport) }, v8Opts)
  if (v8Archive.counts.certifiedSelections !== 1) console.log('v8 archive diagnostics:', JSON.stringify(v8Archive.integrity))
  check('a v8 row that asked the .org archive replays as recorded and is named as legacy',
    v8Archive.counts.certifiedSelections === 1 &&
    JSON.stringify(v8Archive.diagnostics.legacyRemovedRouteIds) === '[1]' &&
    v8Archive.diagnostics.legacyRemovedRouteSelectionIds.length === 0 &&
    v8Archive.diagnostics.legacyRemovedHostIds.length === 0)
  const v8ArchiveByUrl = reportFileProof(({ row }) => {
    appendArchive(row.strictReplay.transport, 'https://feed.animetosho.org/json?eid=7', { eid: 7 })
  }, v8Opts)
  check('a v8 archive request is recognised by its animetosho.org URL alone',
    JSON.stringify(v8ArchiveByUrl.diagnostics.legacyRemovedRouteIds) === '[1]')
  const v8ArchiveDelivered = reportFileProof(({ row }) => {
    appendArchive(row.strictReplay.transport)
    row.productionSelection.selected.host = 'animetosho'
  }, v8Opts)
  check('a v8 row that asked the archive and delivered an Anime Tosho release is listed as possibly archive-supplied',
    JSON.stringify(v8ArchiveDelivered.diagnostics.legacyRemovedRouteSelectionIds) === '[1]')
  const v8YearGate = reportFileProof(({ row }) => {
    appendSearchRequest(row.strictReplay.transport, breakerSkip({ skipped: 'archive_year_gate', retryPolicy: undefined,
      request: { payload: { title: 'Example', archive: true }, options: {} } }))
  }, v8Opts)
  check('a v8 archive year-gate skip asked nothing and is not named', v8YearGate.diagnostics.legacyRemovedRouteIds.length === 0)
  check('a v8 row without an archive request is not named',
    reportFileProof(null, v8Opts).diagnostics.legacyRemovedRouteIds.length === 0)
}

// An unconfirmed later candidate refuses only itself: the earlier confirmed, files-verified
// candidate (swarm unmeasured) is delivered, and the walk stops there (no re-pick).
const fallbackV9 = { ...v9Base, verifiedRetry: true, availabilityRetry: true, seederUnknown: true }
const unconfirmAfterFallback = ({ row }) => {
  const ledger = row.productionSelection.deliverySelection
  const last = ledger.attempts.at(-1)
  last.nyaaExistence = existenceReceiptFor(last.selected.strictCandidateInput, null, 'fetch failed')
  last.decision = 'unproven'
  last.reason = 'existence_unconfirmed'
  last.selectedFileVerification = {}
  ledger.continuationReason = 'existence_unconfirmed'
  ledger.terminalPick = null
}
const fallbackBase = reportFileProof(null, fallbackV9)
check('v9 profile replays an availability-unknown fallback walk', replayIssuesOf(fallbackBase) === '{}' && fallbackBase.counts.selected === 1)
const keptFallback = reportFileProof(unconfirmAfterFallback, fallbackV9)
if (replayIssuesOf(keptFallback) !== '{}') console.log('v9 kept-fallback diagnostics:', replayIssuesOf(keptFallback))
check('v9 profile: an unconfirmed later candidate still delivers the earlier confirmed, files-verified one',
  replayIssuesOf(keptFallback) === '{}' && keptFallback.counts.selected === 1 && keptFallback.counts.selectedFileVerified === 1 &&
  keptFallback.counts.certifiedSelections === 0)
const droppedFallback = reportFileProof(args => {
  unconfirmAfterFallback(args)
  args.row.productionSelection.deliverySelection.continuationReason = 'candidate_pool_exhausted'
}, fallbackV9)
check('v9 profile refuses a kept fallback that hides the unconfirmed stop', replayIssuesOf(droppedFallback).includes('delivery_reason_mismatch'))

// A cache recovery only counts when the cascade could use it: inside the recorded host deadline.
const lateRecovery = reportFileProof(null, { ...v9Base, cacheRecovered: 'late' })
// The fixture row still claims a delivery, so the report's own source-health replay (unproven)
// shows up as a delivery made after an unproven source, never as a broken route.
check('transport v9: a cache answer that landed after the nyaa host deadline is still a source failure',
  lateRecovery.counts.certifiedSelections === 0 && replayIssuesOf(lateRecovery).includes('delivery_attempts_after_unproven_source') &&
  !/transport_nyaa_(?:cache_fallback_unbound|recovery_invalid)/.test(replayIssuesOf(lateRecovery)))
const unboundedRecovery = reportFileProof(null, { ...v9Base, cacheRecovered: 'unbounded' })
check('transport v9: a cache recovery with no recorded host deadline is a source failure (fail closed)',
  unboundedRecovery.counts.certifiedSelections === 0 && replayIssuesOf(unboundedRecovery).includes('delivery_attempts_after_unproven_source') &&
  !/transport_nyaa_(?:cache_fallback_unbound|recovery_invalid)/.test(replayIssuesOf(unboundedRecovery)))
const healedLate = reportFileProof(({ row }) => {
  const transport = row.strictReplay.transport
  transport.sourceHealth = { ...transport.sourceHealth, verdict: 'healthy', failures: [] }
}, { ...v9Base, cacheRecovered: 'late' })
check('transport v9: a late recovery relabelled healthy is a source-health mismatch',
  healedLate.counts.certifiedSelections === 0 && healedLate.integrity.sourceHealthMismatchIds.includes(1))
const v9Health = reportFileProof(({ row }) => { row.strictReplay.transport.sourceHealth.version = 'strict-search-source-health-v1' }, v9Base)
check('transport v9 traces carry source-health v2, not the v1 rules',
  v9Health.counts.certifiedSelections === 0 && v9Health.integrity.sourceHealthMismatchIds.includes(1))
const nyaaDeadlineV8 = reportFileProof(({ row }) => {
  row.strictReplay.transport.requests[0].request.options.deadlineAt = Date.parse('2026-09-01T00:00:15.000Z')
}, { verifiedDelivery: true, seederProfile: true, v8Profile: true })
check('a v8 trace cannot carry a nyaa host deadline', replayIssuesOf(nyaaDeadlineV8).includes('transport_host_deadline_invalid'))

// Anime Tosho NEW Torznab: the recorded URL must be the one its payload names.
// The fixture target gets a MAL id (catalog media, runtime target and snapshot agree), as the
// app only asks Torznab for a target that has one.
const withTargetMalId = (row, malId = 20) => {
  row.targetSnapshot.idMal = malId
  row.targetSnapshot.targetEvidence.media.idMal = malId
  row.targetSnapshot.targetEvidence.runtimeTarget.idMal = malId
  rehashTargetEvidence(row.targetSnapshot)
}
const torznabOk = reportFileProof(({ row }) => { withTargetMalId(row); appendSearchRequest(row.strictReplay.transport, torznabRequest()) }, v9Base)
if (torznabOk.counts.certifiedSelections !== 1) console.log('v9 torznab diagnostics:', JSON.stringify(torznabOk.integrity))
check('transport v9: a Torznab request bound to its MAL id and episode is accepted', torznabOk.counts.certifiedSelections === 1)
// ...and bound to the TARGET, not only to its own payload.
for (const [label, mutate, issue] of [
  ['another MAL id than the target', row => withTargetMalId(row, 21), 'transport_torznab_target_mal_id_mismatch'],
  ['a target without a MAL id', () => {}, 'transport_torznab_target_mal_id_missing'],
  ['a movie request for a TV target', row => {
    withTargetMalId(row)
    Object.assign(row.strictReplay.transport.requests.at(-1), { url: 'https://feed.animetosho.net/api?t=movie&malid=20&limit=200',
      request: { payload: { route: 'torznab', malId: 20, episode: null, movie: true }, options: { deadlineAt: Date.parse('2026-09-01T00:00:10.000Z') } } })
  }, 'transport_torznab_target_format_mismatch'],
  ['another episode than the cascade asked', row => {
    withTargetMalId(row)
    Object.assign(row.strictReplay.transport.requests.at(-1), { url: TORZNAB_FIXTURE_URL.replace('ep=1', 'ep=2'),
      request: { payload: { route: 'torznab', malId: 20, episode: 2, movie: false }, options: { deadlineAt: Date.parse('2026-09-01T00:00:10.000Z') } } })
  }, 'transport_torznab_target_episode_mismatch']
]) {
  const report = reportFileProof(({ row }) => { appendSearchRequest(row.strictReplay.transport, torznabRequest()); mutate(row) }, v9Base)
  check(`transport v9 refuses a Torznab request for ${label}`,
    report.counts.certifiedSelections === 0 && replayIssuesOf(report).includes(issue))
}
{
  // The Anime Tosho host ran (an eid search) for a target with a MAL id, but Torznab was never asked.
  const report = reportFileProof(({ row }) => {
    withTargetMalId(row)
    appendSearchRequest(row.strictReplay.transport, torznabRequest({ url: 'https://feed.animetosho.net/json/v1/episodes/7',
      request: { payload: { route: 'eid', eid: 7 }, options: { deadlineAt: Date.parse('2026-09-01T00:00:10.000Z') } } }))
  }, v9Base)
  check('transport v9 refuses an Anime Tosho search that skipped the Torznab route for a target with a MAL id',
    report.counts.certifiedSelections === 0 && replayIssuesOf(report).includes('transport_torznab_request_missing'))
}
for (const [label, fields] of [
  ['another MAL id than its payload', torznabRequest({ url: TORZNAB_FIXTURE_URL.replace('malid=20', 'malid=21') })],
  ['another episode than its payload', torznabRequest({ url: TORZNAB_FIXTURE_URL.replace('ep=1', 'ep=2') })],
  ['a movie URL for an episodic payload', torznabRequest({ url: 'https://feed.animetosho.net/api?t=movie&malid=20&limit=200' })],
  ['a JSON URL claiming the Torznab route', torznabRequest({ url: 'https://feed.animetosho.net/json?q=Example' })],
  ['a Torznab URL without the Torznab route', torznabRequest({ request: { payload: { title: 'Example' }, options: { deadlineAt: Date.parse('2026-09-01T00:00:10.000Z') } } })]
]) {
  const report = reportFileProof(({ row }) => { appendSearchRequest(row.strictReplay.transport, fields) }, v9Base)
  check(`transport v9 refuses a Torznab request with ${label}`,
    report.counts.certifiedSelections === 0 && replayIssuesOf(report).includes('transport_animetosho_url_invalid'))
}

// Host breaker skips: only the Anime Tosho feed's search is breakered, and a skip is a hole.
const skipOk = reportFileProof(({ row }) => { appendSearchRequest(row.strictReplay.transport, breakerSkip()) }, v9Base)
check('transport v9: a recorded Anime Tosho breaker skip is valid evidence of an unasked source',
  skipOk.counts.certifiedSelections === 0 && replayIssuesOf(skipOk).includes('delivery_attempts_after_unproven_source') &&
  !/transport_(?:breaker_skip_invalid|route_version_mismatch)/.test(replayIssuesOf(skipOk)))
for (const [label, fields] of [
  ['on the nyaa host', breakerSkip({ host: 'nyaa' })],
  ['on a nyaa search', breakerSkip({ host: 'nyaa', transportMethod: 'searchNyaa' })]
]) {
  const report = reportFileProof(({ row }) => { appendSearchRequest(row.strictReplay.transport, fields) }, v9Base)
  check(`transport v9 refuses a breaker skip ${label}`,
    report.counts.certifiedSelections === 0 && replayIssuesOf(report).includes('transport_breaker_skip_invalid'))
}

// v9 skips a search for exactly two reasons; the removed `.org` archive's year gate is not one.
for (const [label, fields] of [
  ['the removed archive year gate', breakerSkip({ skipped: 'archive_year_gate', request: { payload: { title: 'Example', archive: true }, options: {} } })],
  ['an unknown reason on a nyaa search', breakerSkip({ host: 'nyaa', transportMethod: 'searchNyaa', skipped: 'not_asked' })],
  ['a URL-length skip on the Anime Tosho feed', breakerSkip({ skipped: 'url_too_long:1200>1100' })]
]) {
  const report = reportFileProof(({ row }) => { appendSearchRequest(row.strictReplay.transport, fields) }, v9Base)
  check(`transport v9 refuses a skipped search for ${label}`,
    report.counts.certifiedSelections === 0 && replayIssuesOf(report).includes('transport_skip_reason_invalid'))
}
{
  const report = reportFileProof(({ row }) => {
    appendSearchRequest(row.strictReplay.transport, breakerSkip({ host: 'nyaa', transportMethod: 'searchNyaa', skipped: 'url_too_long:1200>1100',
      request: { payload: { query: 'Example' }, options: {} } }))
  }, v9Base)
  check('transport v9 accepts the nyaa URL-length skip the transport records',
    !replayIssuesOf(report).includes('transport_skip_reason_invalid'))
}
{
  const report = reportFileProof(({ row }) => {
    appendSearchRequest(row.strictReplay.transport, torznabRequest({ retryPolicy: { kind: 'electron_http_fetchText_v1', retries: 2, baseDelayMs: 400 } }))
  }, v9Base)
  check('transport v9 refuses a retried Torznab request (one short attempt, as in the app)',
    report.counts.certifiedSelections === 0 && replayIssuesOf(report).includes('transport_torznab_retry_policy_invalid'))
}

// v8 traces predate every v9 route.
for (const [label, mutate] of [
  ['a Torznab request', transport => appendSearchRequest(transport, torznabRequest())],
  ['a NyaaCacheV2 fallback request', transport => appendSearchRequest(transport, {
    url: 'https://cache.animetosho.net/nyaasi/?page=rss&c=1_2&q=Example',
    request: { payload: { query: 'Example', route: 'nyaa_cache_fallback', fallbackFor: 1 }, options: {} } })],
  ['a host breaker skip', transport => appendSearchRequest(transport, breakerSkip())]
]) {
  const report = reportFileProof(({ row }) => mutate(row.strictReplay.transport), { verifiedDelivery: true, seederProfile: true, v8Profile: true })
  check(`a v8 trace containing ${label} is refused`,
    report.counts.certifiedSelections === 0 && replayIssuesOf(report).includes('transport_route_version_mismatch'))
}

// Existence receipts are bound to the strict run that recorded them.
for (const [label, mutate] of [
  ['another run id', receipt => { receipt.cascadeRunId = 'another-run' }],
  ['another transport version', receipt => { receipt.strictTransportVersion = STRICT_TRANSPORT_VERSION }],
  ['a check made before the run\'s search ended', receipt => { receipt.checkedAt = '2026-08-31T23:59:59.000Z' }],
  ['no binding at all (a hand-written app receipt)', receipt => { delete receipt.binding; delete receipt.strictTransportVersion; delete receipt.cascadeRunId }]
]) {
  const report = reportFileProof(({ row }) => mutate(row.productionSelection.deliverySelection.attempts[0].nyaaExistence), v9Base)
  check(`v9 profile refuses an existence receipt with ${label}`,
    report.counts.certifiedSelections === 0 && /delivery_nyaa_existence_receipt_(?:binding_invalid|invalid)/.test(replayIssuesOf(report)))
}

// Selected-torrent metadata v7 receipts replay against the mapper they were recorded with.
const v7NyaaId = reportFileProof(({ row, dir }) => { installEidEnrichmentMetadataTrace(row, dir, { nyaaId: 5151 }) })
check('a v7 exact-hash lookup whose Anime Tosho row has a nyaa_id still replays (recorded before nyaaUrl)',
  v7NyaaId.frozenEvidenceReady === true && !v7NyaaId.integrity.selectedMetadataResolverInvalidIds.includes(1))
const v9Plain = { verifiedDelivery: true, seederProfile: true, v9Profile: true }
const v8NyaaId = reportFileProof(({ row, dir }) => {
  installEidEnrichmentMetadataTrace(row, dir, { nyaaId: 5151, version: V9_SELECTED_TORRENT_METADATA_VERSION, nyaaInInventory: true, syncLedger: true })
}, v9Plain)
if (v8NyaaId.integrity.selectedMetadataResolverInvalidIds.includes(1)) console.log('v8 metadata diagnostics:', JSON.stringify(v8NyaaId.integrity))
check('a v8 exact-hash lookup carries nyaa\'s download URL for an Anime Tosho row with a nyaa_id',
  !v8NyaaId.integrity.selectedMetadataResolverInvalidIds.includes(1) && v8NyaaId.counts.certifiedSelections === 1)
const v8Missing = reportFileProof(({ row, dir }) => {
  installEidEnrichmentMetadataTrace(row, dir, { nyaaId: 5151, version: V9_SELECTED_TORRENT_METADATA_VERSION, syncLedger: true })
}, v9Plain)
check('a v8 exact-hash lookup that omits the nyaa download URL is refused',
  v8Missing.counts.certifiedSelections === 0 && replayIssuesOf(v8Missing).includes('selected_metadata_exact_hash_inventory_evidence_mismatch'))
const v8AsV7 = reportFileProof(({ row, dir }) => {
  installEidEnrichmentMetadataTrace(row, dir, { nyaaId: 5151, version: SELECTED_TORRENT_METADATA_VERSION, syncLedger: true })
}, v9Plain)
check('a transport v9 run cannot present a v7 metadata resolver',
  v8AsV7.counts.certifiedSelections === 0 && /selected_(?:metadata_resolver_missing_or_malformed|post_cascade_transport_binding_invalid)/.test(replayIssuesOf(v8AsV7)))

checkSeederProfileEvidence()
checkMetadataLedgerEvidence()
checkParallelReport()

{
  // The delivery replay is the probe's own inspection over the probe's own candidate object, and
  // the picker replay gives back the Anime Tosho listing flag the pool projection predates.
  const reportSource = fs.readFileSync(reportPath, 'utf8')
  const auditSource = fs.readFileSync(new URL('../.local/scripts/library-search-audit.mjs', import.meta.url), 'utf8')
  check('the report replays a delivery inspection only through the shared manifestInspection over inspectedCandidate',
    !/seasonalManifestDeliverySelection\(|verifyBenchmarkTorrentManifest\(/.test(reportSource) &&
      /manifestInspection\(item, target, record\.manifest/.test(reportSource) && /const item = inspectedCandidate\(selected\)/.test(reportSource))
  check('the probe inspects a selection through the same inspectedCandidate, listed from its pool as the report replays it',
    /return frozenJson\(listedCandidate\(inspectedCandidate\(selected\), /.test(auditSource) &&
      /const listed = listedCandidate\(item, /.test(reportSource))
  check('a pool row from an Anime Tosho parser replays as a listed release',
    /clone\.kind !== 'nzb' && \(clone\.host === 'animetosho' \|\| clone\.toshoUrl\)\) clone\.animetoshoListed = true/.test(reportSource))
}

console.log(`\n${passed} assertions passed`)
if (failures.length) {
  console.error(`${failures.length} failed:\n  ${failures.join('\n  ')}`)
  process.exitCode = 1
}
