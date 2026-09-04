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
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BENCHMARK_FILE_VERIFIER_VERSION,
  BENCHMARK_TORRENT_EVIDENCE_VERSION,
  BENCHMARK_VERIFIER_VERSION,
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
import { shouldSearchUntagged } from '../common/modules/seasonal/grab/showAliases.js'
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
import { toTorrentFile } from 'parse-torrent'

const here = path.dirname(fileURLToPath(import.meta.url))
const reportPath = path.join(here, 'seasonal-benchmark-report.mjs')
const STRICT_SCOPE = 'episode_one_strict_autograb_replay_v7'
const STRICT_POLICY_PROFILE = 'stock_autograb_v6'
const STRICT_REPLAY_VERSION = 'strict-autograb-replay-v7'
const STRICT_TRANSPORT_VERSION = 'strict-autograb-transport-v5'
const STRICT_RUNTIME_INPUTS_VERSION = 'strict_runtime_inputs_v2'
const STRICT_RUNTIME_INPUT_MAX_RESPONSE_BYTES = 12 * 1024 * 1024
const LIBRARY_SCHEMA_VERSION = 'audit-library-v4-certified-mal-universe'
const CERTIFIED_MAL_RANKING_VERSION = 'mal-top-members-v3-first-seen-unique'
const CERTIFIED_MAL_RANKING_ORDER = 'mal_page_order_first_seen_unique'
const CERTIFIED_MAL_DEDUPLICATION_VERSION = 'mal-id-first-seen-v1'
const ANIZIP_MAPPINGS_ENDPOINT = 'https://api.ani.zip/mappings'
const CERTIFIED_MAL_USER_LIST_VERSION = 'mal-user-list-v1'
const CERTIFIED_MAL_USER_LIST_SOURCE = 'myanimelist-load-json'
const CERTIFIED_MAL_USER_VIEWER_SOURCE = 'myanimelist+anizip+anilist'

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

function strictPolicy () {
  const settings = JSON.parse(JSON.stringify({
    ...DEFAULT_SEASONAL,
    enabled: true,
    autoGrab: true,
    allowUntrustedDownloads: false,
    allowRemake: true,
    autoGrabSize: 'standard',
    groupPriority: 'equivalent',
    usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' }
  }))
  const policy = {
    mode: 'strict_autograb_replay',
    profileVersion: STRICT_POLICY_PROFILE,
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
  const immutable = {
    version: 'benchmark-run-v9',
    scope: STRICT_SCOPE,
    mode: 'strict-autograb',
    strictAutograbProfileVersion: STRICT_POLICY_PROFILE,
    strictAutograbReplayVersion: STRICT_REPLAY_VERSION,
    strictAutograbTransportVersion: STRICT_TRANSPORT_VERSION,
    strictAutograbDeliveryScope: 'fresh_isolated_streamed_stage_v1',
    strictAutograbPolicy: policy,
    runtimeClock,
    targetBuilderVersion: 'audit-target-v10',
    targetEvidenceVersion: 'benchmark-target-evidence-v7',
    library: { sha256: librarySha256, entries: 1, schemaVersion: LIBRARY_SCHEMA_VERSION },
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
  return {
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
      version: STRICT_TRANSPORT_VERSION,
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
    mappings: {},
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
    seasonHint: shouldSearchUntagged(media.id) ? undefined : (seasonHint || undefined)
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
    version: 'benchmark-target-evidence-v7',
    requestedEpisode: episode,
    media,
    aniZipMapping: mappings,
    extrasParentMedia: null,
    parentAniZipMapping: null,
    prequelGraph: { resolverAvailable: true, truncated: false, media: [], unresolvedIds: [] },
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
    builderVersion: 'audit-target-v10',
    anilistId: 1,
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
    mappingSha256: sha256(JSON.stringify(mappings)),
    parentMappingSha256: null,
    relationSnapshotSha256: sha256(JSON.stringify([])),
    targetEvidence: evidence,
    targetEvidenceSha256: sha256(JSON.stringify(evidence))
  }
  target.allowedEpisodes = allowedSearchEpisodes(target)
  return target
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
  const mappings = { mappings: {}, titles: {}, episodes: {} }
  const parentMappings = {
    mappings: {},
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
    seasonHint: shouldSearchUntagged(media.id) ? undefined : (seasonHint || undefined)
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
    version: 'benchmark-target-evidence-v7',
    requestedEpisode: episode,
    media,
    aniZipMapping: mappings,
    extrasParentMedia: extrasParentMedia(media),
    parentAniZipMapping: parentMappings,
    prequelGraph: { resolverAvailable: true, truncated: false, media: [], unresolvedIds: [] },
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
    builderVersion: 'audit-target-v10',
    anilistId: 1,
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
    mappingSha256: sha256(JSON.stringify(mappings)),
    parentMappingSha256: sha256(JSON.stringify(parentMappings)),
    relationSnapshotSha256: sha256(JSON.stringify(relatedTitles)),
    targetEvidence: evidence,
    targetEvidenceSha256: sha256(JSON.stringify(evidence))
  }
  target.allowedEpisodes = allowedSearchEpisodes(target)
  return target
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
    url: 'https://feed.animetosho.xyz/json?q=Example',
    request: { payload: { route: 'title', title: 'Example Saga Season 2', episode: 1 }, options: {} },
    responseFacts: { anidbAid: after }
  }
  transport.requests.push(request)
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
      type: target.targetEvidence.media.format
    },
    {
      // A repeated direct-MAL row is deliberately retained in the raw witness. The selected
      // universe keeps its first occurrence and continues to the next unique MAL identity.
      malId: 101,
      rawRank: 2,
      members: 1_001,
      title: target.targetEvidence.media.title.romaji,
      type: target.targetEvidence.media.format
    },
    {
      malId: 102,
      rawRank: 3,
      // Direct page order, not a fabricated atomic members sort, is the pinned ordering.
      members: 1_200,
      title: 'Unmapped Example Movie',
      type: 'MOVIE'
    },
    {
      // A trailing page row is fetched as evidence but does not change the N-row selection
      // or its duplicate count, which stops at rawSelectionThrough.
      malId: 101,
      rawRank: 4,
      members: 1_002,
      title: target.targetEvidence.media.title.romaji,
      type: target.targetEvidence.media.format
    },
    ...Array.from({ length: 46 }, (_, index) => ({
      malId: 1_000 + index,
      rawRank: 5 + index,
      members: 900 - index,
      title: `Trailing raw page row ${index + 5}`,
      type: 'TV'
    }))
  ]
  const mappedRow = {
    malId: 101,
    rank: 1,
    rawRank: 1,
    members: 1_000,
    title: target.targetEvidence.media.title.romaji,
    type: target.targetEvidence.media.format
  }
  const unmappedRow = {
    malId: 102,
    rank: 2,
    rawRank: 3,
    members: 1_200,
    title: 'Unmapped Example Movie',
    type: 'MOVIE'
  }
  const noMappingResponse = { mappings: { mal_id: unmappedRow.malId } }
  const sourceRows = [mappedRow, unmappedRow]
  return {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    exportedAt: null,
    limit: sourceRows.length,
    count: 1,
    malRows: sourceRows.length,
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
    unmappedMalIds: [unmappedRow.malId],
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
    entries: [{
      ...target.targetEvidence.media,
      idMal: mappedRow.malId,
      malRank: mappedRow.rank,
      malRawRank: mappedRow.rawRank,
      malMembers: mappedRow.members,
      malType: mappedRow.type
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

/** Build one complete v6 flat-hash -> EID -> direct-HTTP resolver proof. */
function installEidEnrichmentMetadataTrace (row, dir) {
  const fileRecord = row.productionSelection.selectedFileVerification
  const selected = row.productionSelection.selected
  const expected = selected.infoHash
  const flatUrl = `https://feed.animetosho.xyz/json?show=torrent&hash=${expected}`
  const eid = 777
  const eidUrl = `https://feed.animetosho.xyz/json/v1/episodes/${eid}`
  const mirrorUrl = 'https://metadata.example.test/eid-enriched.torrent'
  const flatEvidence = writeMetadataLookupEvidence(dir, 'animetosho_exact_hash', flatUrl, {
    id: 77,
    info_hash: expected,
    anidb_eid: eid,
    title: selected.title
  })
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
    metadataUrls: [mirrorUrl],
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
    version: 'selected-torrent-metadata-v6',
    expectedInfoHash: expected,
    attempts: [
      {
        method: 'candidate_direct_http',
        source: 'http_torrent',
        url: selected.link,
        status: 'invalid',
        reason: 'torrent_infohash_mismatch'
      },
      lookup,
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
  const flatUrl = `https://feed.animetosho.xyz/json?show=torrent&hash=${expected}`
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
    const url = `https://feed.animetosho.xyz/json/v1/episodes/${eid}`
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
    version: 'selected-torrent-metadata-v6',
    expectedInfoHash: expected,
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
    url: 'https://feed.animetosho.xyz/json/v1/episodes/777',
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

/** One fully proven picker row, used to make the report's delivery-proof gate executable. */
function reportFileProof (tamper, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-benchmark-file-proof-'))
  try {
    const target = opts.runtimeExtraTarget
      ? fixtureRuntimeExtraTargetSnapshot()
      : opts.runtimeProofRelationTruncation
        ? fixtureRuntimeProofRelationTruncationTargetSnapshot()
        : fixtureTargetSnapshot()
    const library = opts.topMalLibrary
      ? topMalLibraryForTarget(target)
      : opts.userMalLibrary
        ? userMalLibraryForTarget(target)
        : {
            schemaVersion: LIBRARY_SCHEMA_VERSION,
            exportedAt: null,
            entries: [{ ...target.targetEvidence.media, malRank: 1 }]
          }
    if (typeof opts.libraryMutator === 'function') opts.libraryMutator(library)
    const libraryPath = path.join(dir, 'library-selftest.json')
    fs.writeFileSync(libraryPath, JSON.stringify(library, null, 2))
    const torrentName = opts.runtimeExtraTarget
      ? '[Group] Example Saga OVA Season 2 [1080p]'
      : '[Group] Example Saga Season 2 [1080p]'
    const primaryFileName = opts.runtimeExtraTarget
      ? 'Example Saga OVA - 01.mkv'
      : opts.multipleExplicitRuntimeFiles
        ? 'Example Saga S02 - 01 [1080p].mkv'
        : 'Example Saga S02 - 01.mkv'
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
      info: {
        name: Buffer.from(torrentName),
        'piece length': 16_384,
        pieces: Buffer.alloc(20),
        files: torrentFiles
      }
    })
    // Derived once from the fixture's immutable `info` dictionary. The report subsequently
    // parses rawTorrent itself, so a drift here turns the ready fixture red immediately.
    const infoHash = opts.dangerousTorrent
      ? 'ba31ab6b9b9bc667a911c7058cc1f1da5bc1cea0'
      : opts.runtimeExtraTarget
        ? '74e9cb9bb2e309dd629884af6085ec7ec55b5c73'
        : opts.runtimeProofRelationTruncation
          ? '87b2e13d87a486f9086e24a7d2429ed46ceac6b2'
        : opts.legacyWorkerFileHashCollision
          ? 'b6d7a1427c5054cfe63894eea2c455771b8e96cf'
        : opts.multipleExplicitRuntimeFiles
          ? 'cd698a6d7d5e596a70e96257094e6aa937d92904'
          : '28ac3b9c3a941fb1a34e124419682568ecbcfa5a'
    const selected = {
      title: opts.runtimeExtraTarget
        ? '[Group] Example Saga OVA Season 2 - 01 [1080p]'
        : '[Group] Example Saga S02E01 [1080p]',
      infoHash,
      guid: infoHash,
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
      guid: selected.infoHash,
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
      fallbackLanguage: false,
      languageLabel: null,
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
    const delivery = seasonalManifestDeliverySelection(target, selected.title, torrentManifest, {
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
      source: 'http_torrent',
      url: selected.link,
      fetchStatus: 'fetched',
      fetchReason: null,
      metadataResolver: {
        version: 'selected-torrent-metadata-v6',
        expectedInfoHash: infoHash,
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
        metadataResolverVersion: 'selected-torrent-metadata-v6'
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
      verification: verifyBenchmarkTorrentManifest(selected, target, torrentManifest, delivery)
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
          kind: 'torrent'
        },
        ranked: [{
          title: selected.title,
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
    const candidatePool = [candidateInput]
    const policy = strictPolicy()
    const row = {
      id: 1,
      benchmarkScope: STRICT_SCOPE,
      benchmarkPolicy: policy,
      episode: 1,
      targetSnapshot: target,
      productionSelection: selection,
      strictReplay: strictReplay(selection, candidatePool),
      status: 'ok'
    }
    const manifest = strictRunManifest(libraryPath, policy)
    row.runManifestFingerprint = manifest.fingerprint
    attachStrictRuntimeArtifacts(row, dir, manifest)
    if (tamper) tamper({ row, dir, manifest, library })
    fs.writeFileSync(path.join(dir, 'probe-1.json'), JSON.stringify(row, null, 2))
    // The immutable artifact's source witness is the append-only strict entry journal,
    // intentionally not the mutable probe checkpoint.
    if (!opts.omitEntryJournal) {
      fs.writeFileSync(path.join(dir, 'entries.jsonl'), `${JSON.stringify(row)}\n`)
    }
    fs.writeFileSync(path.join(dir, 'benchmark-manifest.json'), JSON.stringify(manifest, null, 2))
    const outPath = path.join(dir, 'report.json')
    const reportArgs = [reportPath, '--dir', dir, '--out', outPath]
    if (opts.requireCurrentSource) reportArgs.push('--require-current-source')
    if (opts.requireMalUniverse) reportArgs.push('--require-mal-universe')
    execFileSync(process.execPath, reportArgs, { stdio: 'ignore' })
    return JSON.parse(fs.readFileSync(outPath, 'utf8'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

console.log('benchmark report evidence checks')

check('a complete top-MAL source universe certifies its mapped and explicitly unmapped rows together',
  reportFileProof(null, { topMalLibrary: true, requireMalUniverse: true }).strictReady === true)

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
  }).strictReady === true)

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

check('a top-MAL source universe cannot omit an empty-or-nonempty unmapped identity list',
  reportFileProof(null, {
    topMalLibrary: true,
    requireMalUniverse: true,
    libraryMutator: (library) => { delete library.unmappedMalIds }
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
    return valid.strictReady === true &&
      forged.strictReady === false &&
      forged.integrity.libraryUserListIssues.includes('mal_user_unmapped_partition_invalid:202') &&
      missing.strictReady === false &&
      missing.integrity.libraryUserListIssues.includes('mal_user_unmapped_partition_invalid:202')
  })())

check('a legacy manifest is rejected rather than scored as a strict replay',
  reportFileProof(({ manifest }) => {
    manifest.scope = 'episode_one_modal_discovery_relaxed'
  }).integrity.runManifestIssues.includes('run_manifest_scope_mismatch'))

check('an active benchmark write lease prevents a mid-run corpus from certifying',
  reportFileProof(({ dir }) => {
    fs.writeFileSync(path.join(dir, 'benchmark-run.lock'), 'active strict benchmark')
  }).integrity.runManifestIssues.includes('benchmark_run_lock_present'))

check('older verifier labels are replayed instead of invalidating the whole corpus',
  (() => {
    const report = reportFileProof(({ row }) => {
      row.productionSelection.verification.version = 'strict-title-v1'
      row.productionSelection.selectedFileVerification.version = 'strict-file-v0'
      row.productionSelection.selectedFileVerification.torrentEvidenceVersion = 'torrent-evidence-v0'
      row.productionSelection.selectedFileVerification.verification.version = 'strict-file-v0'
    })
    return report.strictReady === true
  })())

check('current-runtime certification refuses a corpus whose source snapshot is not current',
  reportFileProof(null, { requireCurrentSource: true })
    .integrity.currentSourceProvenanceIssues.includes('run_manifest_source_shape_invalid'))

check('an incompatible benchmark scope remains rejected',
  reportFileProof(({ row }) => {
    row.benchmarkScope = 'whole-series'
  }).integrity.scopeMismatchIds.includes(1))

check('the prior v1 strict corpus cannot be relabelled as current evidence',
  reportFileProof(({ row, manifest }) => {
    row.benchmarkScope = 'episode_one_strict_autograb_replay_v1'
    manifest.version = 'benchmark-run-v3'
  }).integrity.scopeMismatchIds.includes(1))

check('the canonical AutoGrab policy digest prevents per-row profile drift',
  reportFileProof(({ row }) => {
    row.benchmarkPolicy.settings.allowUntrustedDownloads = true
  }).integrity.strictPolicyMismatchIds.includes(1))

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

check('a bounded retry trace can end in one explicit cascade-deadline closure',
  reportFileProof(({ row }) => {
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
  }).strictReady === true)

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
  }).strictReady === true)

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
      url: 'https://releases.moe/api/entries',
      request: { payload: { anilistId: 1 }, options: {} },
      source: 'cascade_runtime_input',
      runtimeInput: {
        kind: 'seadex_api',
        binding: 'strict_cascade_run',
        runId: transport.runId
      }
    }
    transport.requests.push(runtimeRequest)
    transport.runtimeInputs.requestIds = [2, 3]
  }).strictReady === true)

check('a title-route AniDB enrichment is replayed from its hash-pinned transport response',
  reportFileProof(({ row }) => {
    bindAniDbTitleMutation(row)
  }).strictReady === true)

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
  }).strictReady === true)

check('a Node-only pick without measured seeder finality cannot certify',
  reportFileProof(({ row }) => {
    row.productionSelection.operationalFinality = { verdict: 'unproven' }
  }).integrity.selectedOperationalFinalityUnprovenIds.includes(1))

check('a forged measured-seeder verdict must bind the selected source count',
  reportFileProof(({ row }) => {
    row.productionSelection.operationalFinality.seeders = 999
  }).integrity.selectedOperationalFinalityUnprovenIds.includes(1))

check('a fully hash-pinned selected file can satisfy strict delivery certification',
  reportFileProof().strictReady === true)

check('an OVA file oracle result cannot outrun the worker runtime-proof mapping gate',
  (() => {
    const report = reportFileProof(null, { runtimeExtraTarget: true })
    return report.strictReady === false &&
      report.integrity.selectedRuntimeFileMappingUnprovenIds.includes(1) &&
      report.integrity.selectedRuntimeFileMappingIssues['1']
        ?.includes('runtime_mapping_worker_extra_target_requires_relation_proof')
  })())

check('two individually valid selected encodes cannot become one worker target mapping',
  (() => {
    const report = reportFileProof(null, { multipleExplicitRuntimeFiles: true })
    return report.strictReady === false &&
      report.integrity.selectedRuntimeFileMappingUnprovenIds.includes(1) &&
      report.integrity.selectedRuntimeFileMappingIssues['1']
        ?.includes('runtime_mapping_worker_multiple_explicit_target_files')
  })())

check('a legacy basename-and-size collision suppresses the worker mapping certificate',
  (() => {
    const report = reportFileProof(null, { legacyWorkerFileHashCollision: true })
    return report.strictReady === false &&
      report.integrity.selectedRuntimeFileMappingUnprovenIds.includes(1) &&
      report.integrity.selectedRuntimeFileMappingIssues['1']
        ?.includes('runtime_mapping_worker_legacy_file_hash_collision')
  })())

check('worker proof truncation cannot change a provider-hinted selected file silently',
  (() => {
    const report = reportFileProof(null, { runtimeProofRelationTruncation: true })
    return report.strictReady === false &&
      report.integrity.selectedRuntimeFileMappingUnprovenIds.includes(1) &&
      report.integrity.selectedRuntimeFileMappingIssues['1']
        ?.includes('runtime_mapping_worker_selected_files_mismatch')
  })())

check('a dangerous file anywhere in the raw torrent vetoes an otherwise correct delivery',
  (() => {
    const report = reportFileProof(null, { dangerousTorrent: true })
    return report.strictReady === false &&
      report.integrity.selectedTorrentSafetyRejectedIds.includes(1) &&
      report.counts.selectedTorrentSafetyRejected === 1
  })())

check('selected torrent metadata must retain the v6 production fallback trace',
  reportFileProof(({ row }) => {
    row.productionSelection.selectedFileVerification.metadataResolver.version = 'selected-torrent-metadata-v3'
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
  }).strictReady === true)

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
    return report.strictReady === false && report.integrity.selectedMetadataResolverInvalidIds.includes(1)
  })())

check('an explicit bounded EID HTTP failure remains visible before a later magnet fallback',
  reportFileProof(({ row, dir }) => {
    installRetryableEidMagnetFallback(row, dir, retryable503Receipts())
  }).strictReady === true)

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
        url: `https://feed.animetosho.xyz/json?show=torrent&hash=${expected}`,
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

check('a short-title year override carries its exact frozen source record',
  reportFileProof(({ row }) => {
    row.targetSnapshot.targetEvidence.year = frozenShortTitleYearOverride()
    row.targetSnapshot.year = 2001
    rehashTargetEvidence(row.targetSnapshot)
  }).strictReady === true)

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
    })
    return report.strictReady === true && report.counts.noSelection === 1 && report.counts.certifiedSelections === 0
  })())

check('a missing selected-file proof is an integrity failure',
  reportFileProof(({ row }) => { row.productionSelection.selectedFileVerification = null })
    .integrity.missingSelectedFileVerificationIds.includes(1))

check('a selected torrent without a raw metadata manifest cannot certify',
  reportFileProof(({ row }) => {
    row.productionSelection.selectedFileManifestAvailable = false
    row.productionSelection.selectedFileVerification.manifest = null
    row.productionSelection.selectedFileVerification.manifestSha256 = null
    row.productionSelection.selectedFileVerification.fetchStatus = 'unavailable'
  }).integrity.selectedFileManifestUnavailableIds.includes(1))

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

console.log(`\n${passed} assertions passed`)
if (failures.length) {
  console.error(`${failures.length} failed:\n  ${failures.join('\n  ')}`)
  process.exitCode = 1
}
