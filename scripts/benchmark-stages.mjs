// Separate offline component benchmarks. Neither is end-to-end certification.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { corpusAliasOwnership, upgradeTargetSnapshot } from './target-snapshot-upgrade.mjs'

export async function benchmarkRelease (probe, target, { pick, verifyTitle, scrape }) {
  const pool = structuredClone(probe.strictReplay.cascade.candidatePool)
    .map(row => ({ ...row, _queryRoles: row.queryRoles || [] }))
  const result = await pick(pool, target, probe.benchmarkPolicy.settings,
    { isSeenHash: () => false, isClaimed: () => false, scrapeSeeders: scrape })
  const titleProof = result.ok && result.item ? verifyTitle(result.item, target) : null
  return { outcome: result.ok ? 'picked' : 'no_pick', reason: result.reason,
    hash: result.item?.infoHash || null, title: result.item?.title || null,
    listingVerdict: titleProof?.verdict || null,
    conflicts: titleProof?.conflicts || [], uncertainties: titleProof?.uncertainties || [],
    savedInitialHash: probe.strictReplay.cascade.pick?.winner?.hash || null }
}

export async function benchmarkFiles (probe, target, { inspect, offlineFetch }) {
  const selection = probe.productionSelection
  // Keep failed attempts too: using only successful final picks biases the corpus.
  const attempts = selection?.deliverySelection?.attempts?.length
    ? selection.deliverySelection.attempts
    : selection?.selected ? [{ selected: selection.selected, pick: selection.pick,
        selectedFileVerification: selection.selectedFileVerification }] : []
  const rows = []
  for (const [index, attempt] of attempts.entries()) {
    const saved = attempt.selectedFileVerification
    const base = { attempt: index + 1, hash: attempt.selected?.infoHash || null }
    if (!saved?.manifest || !attempt.selected) {
      rows.push({ ...base, outcome: 'missing_manifest' })
      continue
    }
    const result = await inspect(attempt.selected, target, saved.manifest, {
      matchedEpisode: attempt.pick?.winner?.matchedEpisode,
      catalogReference: saved.catalogReference, fetchImpl: offlineFetch
    })
    rows.push({ ...base, outcome: result.verification.verdict,
      indexes: result.deliverySelectedFileIndexes,
      savedIndexes: saved.deliverySelectedFileIndexes || [],
      conflicts: result.verification.conflicts || [],
      uncertainties: result.verification.uncertainties || [] })
  }
  return rows
}

/**
 * The target a saved probe replays against. A snapshot from another target builder carries
 * other evidence (`collidedAliasKeys` before `aliasOwners`, absolute numbers built without
 * own-count renumbering, owner rows without their numbering `reach`); the current verifier
 * would read it as a target with no ownership facts and return verdicts neither builder's code
 * gives, so a MEASUREMENT replay (this stage replay, tv-selection-replay) refuses it.
 *
 * Label-replay policy: an independent-label check (tv-independent-labels-selftest,
 * tv-independent-remake-selftest, tv-residual-independent-selftest) and the picker-only
 * benchmark-tsukihime-ablation diagnostic may replay an older snapshot as it is. They assert
 * facts fixed by an exact-hash catalog receipt or a hand label (which file index is the
 * episode, which indexes must never verify), not a rate across builders. Without ledger rows
 * the verifier reads the snapshot under the empty ledger, the strictest reading of its
 * ledger-independent doubts; their labelled corpora cannot be re-recorded offline.
 *
 * `upgrade` (the CLI's `--upgrade-target-snapshots`): the workspace functions and the corpus
 * ledger `upgradeTargetSnapshot` needs. An older builder's snapshot (audit-target-v13 and later)
 * is then upgraded offline to the current builder and marked `upgradedFrom`, instead of refused.
 */
export function replayTargetSnapshot (probe, builderVersion, upgrade = null) {
  const snapshot = probe?.targetSnapshot
  if (snapshot && upgrade && snapshot.builderVersion !== builderVersion) return upgradeTargetSnapshot(snapshot, { ...upgrade, builderVersion }).target
  if (!snapshot || snapshot.builderVersion !== builderVersion) throw new Error('target_snapshot_builder_version_mismatch')
  return structuredClone(snapshot)
}

async function main () {
  const upgradeSnapshots = process.argv.includes('--upgrade-target-snapshots')
  const [stage, directoryArg, outputArg] = process.argv.slice(2).filter(arg => arg !== '--upgrade-target-snapshots')
  if (!['release', 'files'].includes(stage) || !directoryArg || !outputArg) {
    throw new Error('Usage: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/benchmark-stages.mjs <release|files> <saved-probes> <new-output.json> [--upgrade-target-snapshots]')
  }
  const directory = path.resolve(directoryArg)
  const output = path.resolve(outputArg)
  if (output === directory || output.startsWith(directory + path.sep)) throw new Error('Output must be outside the input directory')
  if (fs.existsSync(output)) throw new Error('Output exists; choose a new output file')
  let blockedRequests = 0
  const offlineFetch = async () => { blockedRequests++; throw new Error('offline_evidence_missing') }
  globalThis.fetch = offlineFetch
  const sha = bytes => createHash('sha256').update(bytes).digest('hex')
  const readEvidence = relative => {
    const file = path.resolve(directory, relative)
    if (!file.startsWith(directory + path.sep)) throw new Error('Evidence path escapes input directory')
    return fs.readFileSync(file)
  }
  const { pickAcceptableRelease } = stage === 'release' ? await import('../common/modules/seasonal/grab/pick.js') : {}
  const { verifyBenchmarkCandidate } = stage === 'release' ? await import('../common/modules/seasonal/grab/benchmarkVerifier.js') : {}
  const { BENCHMARK_TARGET_BUILDER_VERSION, aliasOwnersFor, listAliasOwnershipIndex } = await import('../common/modules/seasonal/grab/benchmarkVerifier.js')
  const { allowedSearchEpisodes, ownEpisodeRenumbering, targetCalendarFacts, mappedEpisodeFromMappings, absoluteFromMappings, ownMappedEpisode, aniListKeyedMappings } = await import('../common/modules/seasonal/grab/episodeMapping.js')
  const upgrade = upgradeSnapshots
    ? { aliasOwnership: corpusAliasOwnership(directory, listAliasOwnershipIndex, { readFileSync: fs.readFileSync, existsSync: fs.existsSync, join: path.join }), aliasOwnersFor, ownEpisodeRenumbering, allowedSearchEpisodes, targetCalendarFacts, mappedEpisodeFromMappings, absoluteFromMappings, ownMappedEpisode, aniListKeyedMappings }
    : null
  const { inspectCandidateManifest } = stage === 'files' ? await import('../common/modules/seasonal/grab/candidateInspection.js') : {}
  const { settings } = await import('@/modules/settings.js')
  const { installRelationsSnapshotForReplay, resetRelationsCacheForTest } = await import('../common/modules/seasonal/grab/relations.js')
  const { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } = await import('../common/modules/seasonal/grab/curatedSize.js')
  const rows = []
  const started = performance.now()
  for (const name of fs.readdirSync(directory).filter(name => /^probe-\d+\.json$/.test(name)).sort()) {
    const bytes = fs.readFileSync(path.join(directory, name))
    const probe = JSON.parse(bytes)
    const began = performance.now()
    blockedRequests = 0
    const row = { id: probe.id, input: name, sha256: sha(bytes) }
    try {
      const target = replayTargetSnapshot(probe, BENCHMARK_TARGET_BUILDER_VERSION, upgrade)
      if (target.upgradedFrom) row.targetUpgradedFrom = target.upgradedFrom
      for (const mutation of probe.strictReplay.targetMutations || []) {
        const request = probe.strictReplay.transport.requests.find(row => row.id === mutation.sourceRequestId)
        if (mutation.field !== 'anidbAid' || request?.responseFacts?.anidbAid !== mutation.after) throw new Error('unbound_target_mutation')
        target.anidbAid = mutation.after
      }
      if (stage === 'release') {
        settings.value = structuredClone(probe.benchmarkPolicy.globalSettings)
        resetRelationsCacheForTest()
        resetCuratedSizeCacheForTest()
        const relations = probe.strictReplay.runtimeCache.relations
        const relationBytes = readEvidence(relations.artifactPath)
        if (sha(relationBytes) !== relations.artifactSha256 ||
            !installRelationsSnapshotForReplay(JSON.parse(relationBytes).snapshot).ok) throw new Error('invalid_relations_evidence')
        const curated = probe.strictReplay.runtimeCache.curatedSize
        if (sha(JSON.stringify(curated.snapshot)) !== curated.snapshotSha256 ||
            !installCuratedSizeCacheSnapshotForReplay(curated.snapshot).ok) throw new Error('invalid_size_evidence')
        const receipts = probe.strictReplay.cascade.pick?.seederScrapes || []
        let receiptIndex = 0
        const scrape = async () => {
          if (!receipts[receiptIndex]) throw new Error('missing_tracker_evidence')
          return receipts[receiptIndex++]
        }
        Object.assign(row, await benchmarkRelease(probe, target, { pick: pickAcceptableRelease,
          verifyTitle: verifyBenchmarkCandidate, scrape }))
        row.unusedTrackerReceipts = receipts.length - receiptIndex
      } else {
        row.cases = await benchmarkFiles(probe, target, { inspect: inspectCandidateManifest, offlineFetch })
      }
    } catch (error) { row.error = error.message }
    row.blockedRequests = blockedRequests
    row.wallMs = performance.now() - began
    rows.push(row)
  }
  const counts = {}
  for (const row of rows) {
    const outcomes = row.error ? ['error'] : row.blockedRequests ? ['needs_offline_evidence']
      : stage === 'release' ? [row.outcome] : row.cases.length ? row.cases.map(item => item.outcome) : ['no_attempts']
    for (const outcome of outcomes) counts[outcome] = (counts[outcome] || 0) + 1
  }
  const report = { stage, diagnosticOnly: true, capturedAt: new Date().toISOString(),
    inputDirectory: directory, upgradeTargetSnapshots: upgradeSnapshots, probeCount: rows.length, wallMs: performance.now() - started, counts,
    methodology: stage === 'release'
      ? 'One production picker invocation per saved pool; no file inspection or delivery fallback. Saved size/tracker facts only. Picked is coverage, listingVerdict is the current title oracle, neither is labeled accuracy.'
      : 'Fixed saved candidate/target/manifest cases, including rejected attempts. No discovery or ranking. Current selector/verifier with retained references only. Missing evidence is separate; verified is not human ground truth.',
    limitation: 'Diagnostic input hashes, not full certificate replay. No network. Live probe files are read individually. File cases are per attempt, release cases per target.', rows }
  fs.writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' })
  console.log(JSON.stringify({ stage, probeCount: rows.length, wallMs: report.wallMs, counts, output }))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1 })
}
