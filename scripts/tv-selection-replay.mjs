// Retained-evidence diagnostics. Never fetch discovery, metadata, or fresh liveness.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { shouldDiagnoseSavedExclusions } from './tv-selection-replay-post-cap.mjs'
import { deliveryTallyKey } from './replay-delivery-tally.mjs'
import { corpusAliasOwnership, upgradeTargetSnapshot } from './target-snapshot-upgrade.mjs'

export { deliveryTallyKey }

// benchmark-unresolved-run.mjs --boot prelink sets SHIRU_REPLAY_PRELINK to a manifest whose
// `entries` map each module this script imports to a copy with hook-resolved specifiers (see
// benchmark-prelink.mjs); the child then runs without loader hooks. Otherwise import normally.
const prelinkedEntries = process.env.SHIRU_REPLAY_PRELINK ? JSON.parse(fs.readFileSync(process.env.SHIRU_REPLAY_PRELINK, 'utf8')).entries : null
const importModule = specifier => {
  if (!prelinkedEntries) return import(specifier)
  if (!Object.hasOwn(prelinkedEntries, specifier)) throw new Error('prelink_entry_missing:' + specifier)
  return import(prelinkedEntries[specifier])
}
const { readRetainedManifest } = await importModule(new URL('./tv-retained-metadata-index.mjs', import.meta.url).href)

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
let blocked = 0
const blockedFetch = async () => { blocked++; throw new Error('offline_evidence_missing') }
const runtimes = new Map()

/**
 * Import the replay's module graph once per workspace. A warm worker
 * (tv-selection-replay-worker.mjs) calls this at startup; the CLI calls it after creating its
 * journal, exactly where it used to import. The blocked fetch is installed first, as before,
 * so any module that captures `fetch` at import time captures the offline stub.
 */
/**
 * Whether runs recorded under this benchmark profile had the nyaa deletion check
 * (`all_content_verified_selection_v9` and later).
 * @param {unknown} profileVersion
 */
export function existenceGateProfile (profileVersion) {
  const match = /^all_content_verified_selection_v(\d+)$/.exec(String(profileVersion || ''))
  return !!match && Number(match[1]) >= 9
}

export function loadReplayRuntime (workspace) {
  globalThis.fetch = blockedFetch
  let pending = runtimes.get(workspace)
  if (!pending) {
    const moduleAt = relative => importModule(pathToFileURL(path.join(workspace, relative)).href)
    pending = (async () => {
      const { pickAcceptableRelease } = await moduleAt('common/modules/seasonal/grab/pick.js')
      const { selectVerifiedRelease } = await moduleAt('common/modules/seasonal/grab/verifiedSelection.js')
      const existenceModule = await moduleAt('common/modules/seasonal/grab/nyaaExistence.js')
      // A torrent naming no listing is checked through Anime Tosho's record of its hash where the commit has that route,
      // so an unrecorded one replays as unconfirmed there too.
      const nyaaExistenceApplies = (/** @type {any} */ item) => existenceModule.nyaaExistenceApplies(item) ||
        !!existenceModule.nyaaHashLookupApplies?.(item)
      const { inspectCandidateManifest } = await moduleAt('common/modules/seasonal/grab/candidateInspection.js')
      const { verifyBenchmarkCandidate, BENCHMARK_TARGET_BUILDER_VERSION, aliasOwnersFor, listAliasOwnershipIndex } = await moduleAt('common/modules/seasonal/grab/benchmarkVerifier.js')
      const { allowedSearchEpisodes, ownEpisodeRenumbering, targetCalendarFacts, mappedEpisodeFromMappings, absoluteFromMappings, ownMappedEpisode, aniListKeyedMappings } = await moduleAt('common/modules/seasonal/grab/episodeMapping.js')
      const { validateSeederScrapeReceipt } = await moduleAt('common/modules/seasonal/grab/seederScrape.js')
      const { installRelationsSnapshotForReplay, resetRelationsCacheForTest } = await moduleAt('common/modules/seasonal/grab/relations.js')
      const { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } = await moduleAt('common/modules/seasonal/grab/curatedSize.js')
      const { settings: globalSettings } = await importModule('@/modules/settings.js')
      return {
        pickAcceptableRelease,
        selectVerifiedRelease,
        nyaaExistenceApplies,
        inspectCandidateManifest,
        verifyBenchmarkCandidate,
        BENCHMARK_TARGET_BUILDER_VERSION,
        aliasOwnersFor,
        listAliasOwnershipIndex,
        allowedSearchEpisodes,
        ownEpisodeRenumbering,
        targetCalendarFacts,
        mappedEpisodeFromMappings,
        absoluteFromMappings,
        ownMappedEpisode,
        aniListKeyedMappings,
        validateSeederScrapeReceipt,
        installRelationsSnapshotForReplay,
        resetRelationsCacheForTest,
        installCuratedSizeCacheSnapshotForReplay,
        resetCuratedSizeCacheForTest,
        globalSettings
      }
    })()
    runtimes.set(workspace, pending)
    pending.catch(() => runtimes.delete(workspace))
  }
  return pending
}

/**
 * One replay run over a roster: what this script did top to bottom before it was importable.
 * `argv` is the CLI argument list. `options.log` replaces console.log; `options.processEmulation`
 * lets a warm worker report each row's `blockedRequests` as a fresh process would have.
 */
export async function replayRoster (argv, options = {}) {
  const log = options.log || console.log
  const emulation = options.processEmulation?.() || null
  // The standalone-extra corpus alias index was retired; refuse the old flag rather than
  // silently replaying without what the caller asked for.
  if (argv.some(arg => arg.startsWith('--standalone-extra-index'))) throw new Error('standalone_extra_index_retired')
  const [workspaceArg, rosterArg, outputArg, cohortArg = '1/1'] = argv
  if (!workspaceArg || !rosterArg || !outputArg) throw new Error('Usage: node --import <workspace>/scripts/shiru-node-hooks.mjs scripts/tv-selection-replay.mjs <workspace> <roster.json> <new-output.json>')
  const workspace = path.resolve(workspaceArg)
  const output = path.resolve(outputArg)
  if (fs.existsSync(output)) throw new Error('Choose a new output filename')
  const rosterBytes = fs.readFileSync(rosterArg)
  const roster = JSON.parse(rosterBytes)
  const [cohort, cohorts] = cohortArg.split('/').map(Number)
  if (!Number.isSafeInteger(cohort) || !Number.isSafeInteger(cohorts) || cohort < 1 || cohort > cohorts) throw new Error('Invalid cohort, use 1/3')
  const targetIdsArg = argv.find(arg => arg.startsWith('--target-ids='))?.slice('--target-ids='.length)
  const targetIdsBytes = targetIdsArg ? fs.readFileSync(targetIdsArg) : null
  const targetIds = targetIdsBytes ? new Set(JSON.parse(targetIdsBytes).ids) : null
  if (targetIds && [...targetIds].some(id => !roster.rows.some(row => row.id === id))) throw new Error('Target IDs must belong to the sealed roster')
  const entries = roster.rows.filter((row, index) => index % cohorts === cohort - 1 && (!targetIds || targetIds.has(row.id)))
  const metadataArg = argv.find(arg => arg.startsWith('--metadata-index='))?.slice('--metadata-index='.length)
  const metadataBytes = metadataArg ? fs.readFileSync(metadataArg) : null
  const metadataIndex = metadataBytes ? JSON.parse(metadataBytes) : null
  if (metadataIndex && (metadataIndex.version !== 'tv-retained-raw-metadata-index-v1' || metadataIndex.rosterSha256 !== sha(rosterBytes))) throw new Error('Metadata index must bind this roster')
  const metadataIndexSha256 = metadataBytes ? sha(metadataBytes) : null
  const journal = output + '.rows.ndjson'
  const sourceManifest = path.resolve(workspace, '..', 'source-files.json')
  const sourceManifestSha256 = fs.existsSync(sourceManifest) ? sha(fs.readFileSync(sourceManifest)) : null
  const runnerSha256 = sha(fs.readFileSync(fileURLToPath(import.meta.url)))
  const scopePolicySha256 = sha(fs.readFileSync(new URL('./tv-selection-replay-post-cap.mjs', import.meta.url)))
  const targetIdsSha256 = targetIdsBytes ? sha(targetIdsBytes) : null
  const allFormats = argv.includes('--all-formats')
  // `--upgrade-target-snapshots`: replay a snapshot of an older target builder (audit-target-v13
  // and later) upgraded offline to the current one (scripts/target-snapshot-upgrade.mjs), its
  // rows tallied apart; without it such a snapshot is refused.
  const upgradeSnapshots = argv.includes('--upgrade-target-snapshots')
  const runIdentity = { type: 'run', workspace, sourceManifestSha256, runnerSha256, scopePolicySha256,
    rosterSha256: sha(rosterBytes), cohort: cohortArg, metadataIndexSha256, targetIdsSha256, allFormats,
    ...(upgradeSnapshots ? { upgradeSnapshots } : {}) }
  const resume = argv.includes('--resume')
  let resumedRows = []
  fs.mkdirSync(path.dirname(output), { recursive: true })
  if (resume && fs.existsSync(journal)) {
    const lines = fs.readFileSync(journal, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    if (JSON.stringify(lines.shift()) !== JSON.stringify(runIdentity)) throw new Error('Resume source, runner, roster or cohort changed')
    resumedRows = lines
    const ids = new Set()
    for (const row of resumedRows) {
      if (ids.has(row.id) || !entries.some(entry => entry.id === row.id && entry.sha256 === row.sourceSha256)) throw new Error('Invalid resume row')
      ids.add(row.id)
    }
  } else fs.writeFileSync(journal, JSON.stringify(runIdentity) + '\n', { flag: 'wx' })
  blocked = 0
  const {
    pickAcceptableRelease,
    selectVerifiedRelease,
    nyaaExistenceApplies,
    inspectCandidateManifest,
    verifyBenchmarkCandidate,
    BENCHMARK_TARGET_BUILDER_VERSION,
    aliasOwnersFor,
    listAliasOwnershipIndex,
    allowedSearchEpisodes,
    ownEpisodeRenumbering,
    targetCalendarFacts,
    mappedEpisodeFromMappings,
    absoluteFromMappings,
    ownMappedEpisode,
    aniListKeyedMappings,
    validateSeederScrapeReceipt,
    installRelationsSnapshotForReplay,
    resetRelationsCacheForTest,
    installCuratedSizeCacheSnapshotForReplay,
    resetCuratedSizeCacheForTest,
    globalSettings
  } = await loadReplayRuntime(workspace)
  const rows = [...resumedRows]
  const started = Date.now()
  const counts = {}
  const cache = new Map()
  const ledgers = new Map()
  const sharedMetadataCache = new Map()
  const count = key => { counts[key] = (counts[key] || 0) + 1 }
  for (const row of resumedRows) {
    if (row.targetUpgradedFrom) count('target_snapshot_upgraded')
    if (row.skipped) count('skipped')
    else if (row.error) count(`error_${row.error}`)
    else {
      count(row.release.ok ? 'release_picked' : `release_${row.release.reason}`)
      count(deliveryTallyKey(row.delivery))
    }
  }
  const resumedIds = new Set(resumedRows.map(row => row.id))
  const savedAttempts = probe => probe.productionSelection?.deliverySelection?.attempts?.length
    ? probe.productionSelection.deliverySelection.attempts
    : probe.productionSelection?.selected ? [probe.productionSelection] : []
  const brief = result => ({ ok: !!result?.ok, reason: result?.reason || null, hash: result?.item?.infoHash || null,
    title: result?.item?.title || null, resolutionFallback: !!result?.event?.resolutionFallback,
    sizeBlocked: result?.pick?.overCeiling || (result?.skips || []).filter(row => row.reason === 'over_size_band').length })

  for (const entry of entries) {
    if (resumedIds.has(entry.id)) continue
    if (entry.format !== 'TV' && !argv.includes('--all-formats')) throw new Error('TV-only roster required; explicit --all-formats enables retained diagnostics for other formats')
    const row = { id: entry.id, baseline: entry.outcome, partition: entry.partition, sourceSha256: entry.sha256 }
    blocked = 0
    emulation?.rowStart()
    try {
      const bytes = fs.readFileSync(entry.file)
      if (sha(bytes) !== entry.sha256) throw new Error('probe_digest_mismatch')
      const probe = JSON.parse(bytes)
      if (entry.outcome === 'skipped') { row.skipped = true; count('skipped'); rows.push(row); fs.appendFileSync(journal, JSON.stringify(row) + '\n'); continue }
      // A snapshot from another target builder carries other evidence (`collidedAliasKeys`
      // before `aliasOwners`, absolute numbers built without own-count renumbering); this
      // verifier would read it as a target with no ownership facts. A workspace older than the
      // constant replays the snapshots of its own era unchecked. This is a measurement replay;
      // independent-label checks follow the label-replay policy in benchmark-stages.mjs. With
      // `--upgrade-target-snapshots` an older snapshot is upgraded offline instead.
      let target
      if (BENCHMARK_TARGET_BUILDER_VERSION && probe.targetSnapshot?.builderVersion !== BENCHMARK_TARGET_BUILDER_VERSION) {
        if (!upgradeSnapshots) throw new Error('target_snapshot_builder_version_mismatch')
        const upgraded = upgradeTargetSnapshot(probe.targetSnapshot, { builderVersion: BENCHMARK_TARGET_BUILDER_VERSION,
          aliasOwnership: corpusAliasOwnership(entry.sourceDirectory, listAliasOwnershipIndex, { readFileSync: fs.readFileSync, existsSync: fs.existsSync, join: path.join }, ledgers),
          aliasOwnersFor, ownEpisodeRenumbering, allowedSearchEpisodes, targetCalendarFacts, mappedEpisodeFromMappings, absoluteFromMappings, ownMappedEpisode, aniListKeyedMappings })
        target = upgraded.target
        row.targetUpgradedFrom = upgraded.upgradedFrom
        count('target_snapshot_upgraded')
      } else target = structuredClone(probe.targetSnapshot)
      for (const mutation of probe.strictReplay.targetMutations || []) {
        const request = probe.strictReplay.transport.requests.find(row => row.id === mutation.sourceRequestId)
        if (mutation.field !== 'anidbAid' || request?.responseFacts?.anidbAid !== mutation.after) throw new Error('unbound_target_mutation')
        target.anidbAid = mutation.after
      }
      globalSettings.value = structuredClone(probe.benchmarkPolicy.globalSettings)
      resetRelationsCacheForTest()
      resetCuratedSizeCacheForTest()
      const relations = probe.strictReplay.runtimeCache.relations
      const relationPath = path.resolve(entry.sourceDirectory, relations.artifactPath)
      if (!relationPath.startsWith(path.resolve(entry.sourceDirectory) + path.sep)) throw new Error('evidence_path_escape')
      let relationSnapshot = cache.get(relationPath)
      if (!relationSnapshot) {
        const bytes = fs.readFileSync(relationPath)
        relationSnapshot = { sha256: sha(bytes), snapshot: JSON.parse(bytes).snapshot }
        cache.set(relationPath, relationSnapshot)
      }
      if (relationSnapshot.sha256 !== relations.artifactSha256 || !installRelationsSnapshotForReplay(relationSnapshot.snapshot).ok) throw new Error('invalid_relations_evidence')
      const curated = probe.strictReplay.runtimeCache.curatedSize
      if (sha(JSON.stringify(curated.snapshot)) !== curated.snapshotSha256 || !installCuratedSizeCacheSnapshotForReplay(curated.snapshot).ok) throw new Error('invalid_size_evidence')
      const attempts = savedAttempts(probe)
      const receipts = [...(probe.strictReplay.cascade.pick?.seederScrapes || []),
        ...(probe.productionSelection?.pick?.seederScrapes || []),
        ...(probe.productionSelection?.deliverySelection?.terminalResult?.pick?.seederScrapes || []),
        ...attempts.flatMap(a => [...(a.pick?.seederScrapes || []), ...(a.selectedFileVerification?.seederScrape ? [a.selectedFileVerification.seederScrape] : [])])]
      const measurements = new Map()
      let invalidReceipts = 0
      // All retained observations are permitted offline ranking inputs. Newer valid
      // tracker observations override older ones; listing measurements stay intact.
      for (const receipt of receipts.sort((a, b) => Date.parse(a.finishedAt) - Date.parse(b.finishedAt))) {
        const decoded = await validateSeederScrapeReceipt(receipt, receipt.hashes)
        if (!decoded.ok) { invalidReceipts++; continue }
        for (const [hash, value] of decoded.counts) measurements.set(hash, value)
      }
      const pool = structuredClone(probe.strictReplay.cascade.candidatePool).map(item => ({ ...item,
        _queryRoles: item.queryRoles || [],
        ...(item.seeders == null && measurements.has(item.infoHash?.toLowerCase())
          ? { sourceSeeders: item.seeders, seeders: measurements.get(item.infoHash.toLowerCase()), offlineTrackerMeasurement: true } : {}) }))
      const settings = probe.benchmarkPolicy.settings
      const ledger = { isSeenHash: () => false, isClaimed: () => false }
      const initial = await pickAcceptableRelease(pool, target, settings, ledger)
      row.release = brief(initial)
      if (initial.item) row.release.listingVerdict = verifyBenchmarkCandidate(initial.item, target).verdict
      row.availability = { listingLive: pool.filter(i => !i.offlineTrackerMeasurement && i.seeders > 0).length,
        listingZero: pool.filter(i => !i.offlineTrackerMeasurement && i.seeders === 0).length,
        trackerLive: pool.filter(i => i.offlineTrackerMeasurement && i.seeders > 0).length,
        trackerZero: pool.filter(i => i.offlineTrackerMeasurement && i.seeders === 0).length,
        unknown: pool.filter(i => i.seeders == null).length, invalidReceipts }
      row.retainedAttempts = attempts.map((a, index) => ({ attempt: index + 1, hash: a.selected?.infoHash,
        reason: a.reason, savedVerdict: a.selectedFileVerification?.verification?.verdict || null,
        hasManifest: !!a.selectedFileVerification?.manifest }))
      const byHash = new Map(attempts.filter(a => a.selected?.infoHash).map(a => [a.selected.infoHash.toLowerCase(), a]))
      const missing = new Set()
      const reusedMetadata = []
      // Deletion safety is a live-only gate: nyaa is never asked offline. A run recorded under
      // a profile that has the gate (v9 on) replays its own receipts, and a nyaa torrent it never
      // checked replays as unconfirmed rather than as checked, even when the run recorded no
      // attempt at all. Older profiles never had the gate and say so in `existenceGate`, so
      // their deliveries are not mistaken for deletion-checked ones.
      const recordedGate = existenceGateProfile(probe.benchmarkPolicy?.profileVersion) ||
        attempts.some(a => Object.hasOwn(a, 'nyaaExistence'))
      const recordedExistence = new Map(attempts.filter(a => Object.hasOwn(a, 'nyaaExistence') && a.selected?.infoHash)
        .map(a => [a.selected.infoHash.toLowerCase(), a.nyaaExistence]))
      const confirmExists = recordedGate ? async item => {
        const hash = String(item.infoHash || '').toLowerCase()
        if (recordedExistence.has(hash)) return recordedExistence.get(hash)
        return nyaaExistenceApplies(item) ? { verdict: 'unknown', error: 'existence_not_recorded' } : null
      } : null
      const delivery = await selectVerifiedRelease({ items: pool, target, settings, ledger, initialResult: initial, confirmExists,
        inspectCandidate: async (item, picked) => {
          const saved = byHash.get(item.infoHash.toLowerCase())?.selectedFileVerification
          let manifest = saved?.manifest
          if (manifest && argv.includes('--validate-raw-metadata')) {
            manifest = (await readRetainedManifest(entry.sourceDirectory, saved, item.infoHash)).manifest
          }
          const shared = metadataIndex?.partitions?.[entry.partition]?.[item.infoHash.toLowerCase()]
          if (!manifest && shared && !shared.conflict) {
            const key = `${entry.partition}:${item.infoHash.toLowerCase()}`
            let raw = sharedMetadataCache.get(key)
            if (!raw) {
              const source = shared.sources[0]
              const owner = roster.rows.find(row => row.id === source.targetId && row.partition === entry.partition)
              if (!owner || owner.sha256 !== source.probeSha256 || path.resolve(owner.file) !== path.resolve(source.probePath)) throw new Error('shared_metadata_owner_mismatch')
              const ownerBytes = fs.readFileSync(owner.file)
              if (sha(ownerBytes) !== owner.sha256) throw new Error('shared_metadata_probe_digest_mismatch')
              const record = savedAttempts(JSON.parse(ownerBytes))[source.attempt - 1]?.selectedFileVerification
              raw = await readRetainedManifest(owner.sourceDirectory, record, item.infoHash)
              if (raw.manifestSha256 !== shared.manifestSha256) throw new Error('shared_metadata_manifest_digest_mismatch')
              sharedMetadataCache.set(key, raw)
            }
            manifest = raw.manifest
            reusedMetadata.push({ hash: item.infoHash, evidencePath: raw.file, torrentSha256: raw.torrentSha256 })
          }
          if (!manifest) {
            missing.add(item.infoHash.toLowerCase())
            return { verification: { verdict: 'unavailable' }, reason: 'retained_manifest_missing' }
          }
          return inspectCandidateManifest(item, target, manifest, { matchedEpisode: picked.pick?.winner?.matchedEpisode,
            catalogReference: saved?.catalogReference, fetchImpl: globalThis.fetch })
        } })
      row.delivery = { ...brief(delivery.result), ok: delivery.ok, reason: delivery.reason,
        finalAttemptIndex: delivery.finalAttemptIndex ?? null,
        continuationReason: delivery.continuationReason ?? null,
        existenceGate: recordedGate ? 'recorded_receipts' : 'not_recorded_live_only',
        availabilityStatus: 'historical_observations_only_not_fresh_availability',
        attempts: delivery.attempts.map(a => ({ hash: a.result.item.infoHash, decision: a.decision, reason: a.reason,
          missingRetainedManifest: missing.has(a.result.item.infoHash.toLowerCase()),
          ...(a.inspection?.error ? { inspectionError: a.inspection.error } : {}) })),
        indexes: delivery.inspection?.deliverySelectedFileIndexes || [], missingRetainedManifests: missing.size,
        ...(metadataIndex ? { reusedMetadata } : {}) }
      // Keep the original terminal exclusions fixed when diagnosing why the saved run
      // stopped. This separates policy loss from verifier changes and attempt order.
      if (shouldDiagnoseSavedExclusions({ baselineOutcome: entry.outcome, deliveryReason: delivery.reason })) {
        const excluded = new Set(attempts.map(a => a.selected?.infoHash?.toLowerCase()).filter(Boolean))
        const remaining = pool.filter(item => !excluded.has(item.infoHash?.toLowerCase()))
        row.afterSavedAttempts = brief(await pickAcceptableRelease(remaining, target, settings, ledger))
        if (!row.afterSavedAttempts.ok && row.afterSavedAttempts.reason === 'over_size_band') {
          row.broaderSizeDiagnostic = brief(await pickAcceptableRelease(remaining, target, { ...settings, autoGrabSize: 'huge' }, ledger))
        }
      }
      row.blockedRequests = blocked + (emulation ? emulation.blockedAdjustment() : 0)
      count(row.release.ok ? 'release_picked' : `release_${row.release.reason}`)
      count(deliveryTallyKey(row.delivery))
    } catch (error) { row.error = error.message; count(`error_${error.message}`) }
    rows.push(row)
    fs.appendFileSync(journal, JSON.stringify(row) + '\n')
    if (rows.length % 50 === 0) log(JSON.stringify({ completed: rows.length, total: entries.length, seconds: Math.round((Date.now() - started) / 1000), counts }))
  }
  const report = { diagnosticOnly: true, stage: `${allFormats ? 'All-format' : 'TV'} release selection, fixed saved exclusions and bounded delivery with retained manifests`,
    workspace, sourceManifestSha256, runnerSha256, scopePolicySha256,
    metadataIndexSha256, targetIdsSha256, cohort: cohortArg, rosterSha256: sha(rosterBytes), counts, elapsedMs: Date.now() - started,
    methodology: 'Release coverage and saved-manifest delivery diagnostics, not certification or labeled accuracy. All raw validated saved tracker observations supplement only missing listing counts; no fresh liveness. Unknown remains unknown. All retained attempts listed, rejected attempts included. Fixed original exclusions diagnose saved terminal policies, including current capped failures with historically certified baselines. Huge size is diagnostic only. A newly selected hash without retained metadata remains unproven. The nyaa deletion check is a live-only gate: profiles before all_content_verified_selection_v9 recorded no existence receipts and replay without it, so their deliveries are tallied apart with an _ungated suffix (row.delivery.existenceGate not_recorded_live_only); v9+ runs replay their recorded receipts, and an unrecorded nyaa torrent replays as unconfirmed.' +
      (upgradeSnapshots ? ' Target snapshots of an older builder were upgraded offline to the current one (row.targetUpgradedFrom, counts.target_snapshot_upgraded): own-count renumbering re-applied from the frozen media evidence, alias-ownership rows rebuilt over the corpus library-all.json.' : ''), rows }
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' })
  log(JSON.stringify({ output, counts, elapsedMs: report.elapsedMs }))
  return report
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await replayRoster(process.argv.slice(2))
