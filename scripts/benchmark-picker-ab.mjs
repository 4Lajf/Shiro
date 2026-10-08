// Paired diagnostic: immutable saved A receipts versus current B on the same discovery pool.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import parseTorrent from 'parse-torrent'
import { verifySelectedTorrentFiles, normalizeTorrentManifest } from '../.local/scripts/library-search-audit.mjs'
import { selectVerifiedRelease } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { inspectCandidateManifest } from '../common/modules/seasonal/grab/candidateInspection.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { installRelationsSnapshotForReplay, resetRelationsCacheForTest } from '../common/modules/seasonal/grab/relations.js'
import { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } from '../common/modules/seasonal/grab/curatedSize.js'
import { settings as appSettings } from '@/modules/settings.js'

const [baselineArg, outputArg, limitArg = '100'] = process.argv.slice(2)
if (!baselineArg || !outputArg) throw new Error('Usage: benchmark-picker-ab.mjs <baseline-directory> <new-output-directory> [limit]')
const baseline = path.resolve(baselineArg)
const output = path.resolve(outputArg)
if (baseline === output || output.startsWith(baseline + path.sep)) throw new Error('Output must be separate from baseline')
if (fs.existsSync(path.join(output, 'ab-summary.json'))) throw new Error('Use a new output directory to preserve the previous paired run')
const sha = value => createHash('sha256').update(value).digest('hex')
const clone = value => JSON.parse(JSON.stringify(value))
const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baselineManifest = JSON.parse(fs.readFileSync(path.join(baseline, 'benchmark-manifest.json')))
const manifestSourceFiles = (baselineManifest.sources?.files || []).map(({ path: relative }) => {
  if (typeof relative !== 'string' || !path.resolve(sourceRoot, relative).startsWith(sourceRoot + path.sep)) {
    throw new Error('Invalid baseline source path')
  }
  return relative
})
const sourceFiles = [...new Set(['scripts/benchmark-picker-ab.mjs', '.local/scripts/library-search-audit.mjs', ...manifestSourceFiles,
  ...fs.readdirSync(path.join(sourceRoot, 'common/modules/seasonal/grab'))
    .filter(name => name.endsWith('.js')).map(name => `common/modules/seasonal/grab/${name}`)])].sort()
const sourceDigests = () => Object.fromEntries(sourceFiles.map(name => [name, sha(fs.readFileSync(path.join(sourceRoot, name)))]))
const safeRead = (directory, relative) => {
  const file = path.resolve(directory, relative)
  if (!file.startsWith(directory + path.sep)) throw new Error('Evidence path escaped source directory')
  return fs.readFileSync(file)
}
fs.mkdirSync(output, { recursive: true })
fs.mkdirSync(path.join(output, 'attempts'), { recursive: true })
const probes = fs.readdirSync(baseline).filter(name => /^probe-\d+\.json$/.test(name))
  .map(name => { const bytes = fs.readFileSync(path.join(baseline, name)); return { name, sha256: sha(bytes), probe: JSON.parse(bytes) } })
  .sort((a, b) => String(a.probe.probedAt).localeCompare(String(b.probe.probedAt)))
  .slice(0, Math.max(1, Number(limitArg)))
// Copy only immutable metadata evidence/cache. New routes never write into A's directory.
for (const name of ['selected-torrent-metadata', 'selected-torrent-metadata-cache']) {
  const source = path.join(baseline, name)
  if (fs.existsSync(source)) fs.cpSync(source, path.join(output, name), { recursive: true, errorOnExist: false })
}
const receipts = new Map()
for (const { probe } of probes) {
  const selected = probe.productionSelection?.selected
  const record = probe.productionSelection?.selectedFileVerification
  if (selected?.infoHash && record?.manifest && record.torrentEvidencePath) {
    receipts.set(selected.infoHash.toLowerCase(), { record, selected, probeId: probe.id })
  }
}
const rows = []
const summary = { diagnosticOnly: true, baselineDirectory: baseline, startedAt: new Date().toISOString(),
  bSourceDigestsAtStart: sourceDigests(),
  methodology: 'A uses saved original selection/proof unchanged. B reranks its identical saved discovery pool with current code and bounded shared delivery selection. A is also checked with B oracle on its original selected indexes and saved reference. Metadata bytes are hash-checked before reuse; new metadata goes to this output only. A timing is historical; B CPU/wall/network measurements are separate. Neither arm is new certification.',
  inputs: probes.map(({ name, sha256, probe }) => ({ name, sha256, id: probe.id, runManifestFingerprint: probe.runManifestFingerprint })), rows }
fs.writeFileSync(path.join(output, 'ab-summary.json'), JSON.stringify(summary, null, 2))
const nativeFetch = globalThis.fetch
const shape = (result, inspection) => ({ hash: result?.item?.infoHash || null, title: result?.item?.title || null,
  verdict: inspection?.verification?.verdict || 'unavailable', indexes: inspection?.deliverySelectedFileIndexes || [] })
for (const { probe, sha256 } of probes) {
  const started = performance.now()
  const cpu = process.cpuUsage()
  const network = { requests: 0, milliseconds: 0, bytes: 0, failures: 0 }
  const measuredFetch = async (url, init) => {
    network.requests++
    const began = performance.now()
    let done = false
    const finish = () => { if (!done) { done = true; network.milliseconds += performance.now() - began } }
    try {
      const response = await nativeFetch(url, init)
      if (!response.body) { finish(); return response }
      const reader = response.body.getReader()
      const body = new ReadableStream({
        async pull (controller) {
          try {
            const next = await reader.read()
            if (next.done) { finish(); controller.close() } else { network.bytes += next.value.byteLength; controller.enqueue(next.value) }
          } catch (error) { network.failures++; finish(); controller.error(error) }
        },
        async cancel () { finish(); await reader.cancel() }
      })
      return { status: response.status, ok: response.ok, url: response.url, headers: response.headers, body,
        arrayBuffer: () => new Response(body).arrayBuffer(), text: () => new Response(body).text() }
    } catch (error) { network.failures++; finish(); throw error }
  }
  try {
    resetRelationsCacheForTest()
    resetCuratedSizeCacheForTest()
    localStorage.removeItem('shiru:lastGroupByMedia')
    appSettings.value = clone(probe.benchmarkPolicy.globalSettings)
    const relation = probe.strictReplay.runtimeCache.relations
    const artifactBytes = safeRead(baseline, relation.artifactPath)
    if (sha(artifactBytes) !== relation.artifactSha256) throw new Error('relations_artifact_digest_mismatch')
    const artifact = JSON.parse(artifactBytes)
    if (!installRelationsSnapshotForReplay(artifact.snapshot).ok) throw new Error('relations_snapshot_invalid')
    const curated = probe.strictReplay.runtimeCache.curatedSize
    if (sha(JSON.stringify(curated.snapshot)) !== curated.snapshotSha256 || !installCuratedSizeCacheSnapshotForReplay(curated.snapshot).ok) throw new Error('curated_snapshot_invalid')
    const target = clone(probe.targetSnapshot)
    for (const mutation of probe.strictReplay.targetMutations || []) {
      const request = probe.strictReplay.transport.requests.find(request => request.id === mutation.sourceRequestId)
      if (mutation.field !== 'anidbAid' || request?.responseFacts?.anidbAid !== mutation.after) throw new Error('unbound_target_mutation')
      target.anidbAid = mutation.after
    }
    const pool = clone(probe.strictReplay.cascade.candidatePool).map(row => ({ ...row, _queryRoles: row.queryRoles || [] }))
    const aSelection = probe.productionSelection.selected
    const aRecord = probe.productionSelection.selectedFileVerification
    const aOracle = aRecord?.manifest ? verifyBenchmarkTorrentManifest(aSelection, target, aRecord.manifest, {
      selectedFileIndexes: aRecord.deliverySelectedFileIndexes, wholePackFallback: aRecord.deliveryWholePackFallback,
      catalogReference: aRecord.catalogReference
    }) : null
    const initialResult = await pickAcceptableRelease(pool, target, probe.benchmarkPolicy.settings,
      { isSeenHash: () => false, isClaimed: () => false })
    const inspectCandidate = async (item, result) => {
      const hash = item.infoHash?.toLowerCase()
      const saved = receipts.get(hash)
      if (saved) {
        const bytes = safeRead(baseline, saved.record.torrentEvidencePath)
        if (sha(bytes) !== saved.record.torrentSha256) throw new Error('baseline_torrent_digest_mismatch')
        const manifest = normalizeTorrentManifest(await parseTorrent(bytes))
        if (manifest.infoHash?.toLowerCase() !== hash || JSON.stringify(manifest) !== JSON.stringify(saved.record.manifest)) throw new Error('baseline_manifest_mismatch')
        const inspection = await inspectCandidateManifest(item, target, manifest, {
          matchedEpisode: result.pick?.winner?.matchedEpisode, catalogReference: saved.record.catalogReference,
          fetchImpl: measuredFetch
        })
        return { ...saved.record, ...inspection, abEvidence: { source: 'baseline_verified_bytes', probeId: saved.probeId,
          torrentSha256: saved.record.torrentSha256, path: saved.record.torrentEvidencePath } }
      }
      return verifySelectedTorrentFiles({ ...item, matchedEpisode: result.pick?.winner?.matchedEpisode }, target,
        { progressDir: output, fetchImpl: measuredFetch })
    }
    const b = await selectVerifiedRelease({ items: pool, target, settings: probe.benchmarkPolicy.settings,
      initialResult, ledger: { isSeenHash: () => false, isClaimed: () => false }, inspectCandidate })
    const last = b.attempts.at(-1)
    const row = { id: probe.id, title: probe.title, inputSha256: sha256,
      sourceHealth: probe.strictReplay.transport.sourceHealth?.verdict,
      A: { hash: aSelection?.infoHash, title: aSelection?.title, verdict: aRecord?.verification?.verdict || 'unavailable',
        indexes: aRecord?.deliverySelectedFileIndexes || [],
        attemptCount: probe.productionSelection?.deliverySelection?.attempts?.length ?? (aSelection ? 1 : 0),
        historicalSourceMilliseconds: (probe.strictReplay.cascade.debug.timings || []).reduce((sum, timing) => sum + timing.ms, 0) },
      aUnderCurrentOracle: { verdict: aOracle?.verdict || 'unavailable', conflicts: aOracle?.conflicts || [], uncertainties: aOracle?.uncertainties || [] },
      B: { ...shape(b.result || last?.result, b.inspection || last?.inspection), ok: b.ok, reason: b.reason,
        initialHash: initialResult.item?.infoHash || null, attemptCount: b.attempts.length,
        attempts: b.attempts.map(attempt => ({ ...shape(attempt.result, attempt.inspection), decision: attempt.decision, reason: attempt.reason })) } }
    const elapsedCpu = process.cpuUsage(cpu)
    row.timing = { wallMs: performance.now() - started, cpuMs: (elapsedCpu.user + elapsedCpu.system) / 1000, network }
    fs.writeFileSync(path.join(output, 'attempts', `${probe.id}.json`), JSON.stringify({ inputSha256: sha256, target,
      initialPick: initialResult.pick, attempts: b.attempts.map(attempt => ({ selected: attempt.result.item,
        pick: attempt.result.pick, inspection: attempt.inspection, decision: attempt.decision, reason: attempt.reason })) }))
    rows.push(row)
    console.log(`${rows.length}/${probes.length} ${probe.id} A=${row.A.verdict} B=${row.B.verdict} attempts=${row.B.attemptCount} HTTP=${network.requests}`)
  } catch (error) {
    rows.push({ id: probe.id, title: probe.title, error: error.message })
    console.log(`${rows.length}/${probes.length} ${probe.id} ERROR ${error.message}`)
  }
  summary.counts = rows.reduce((counts, row) => {
    if (row.error) counts.errors++
    else { counts.aVerified += Number(row.A.verdict === 'verified'); counts.bVerified += Number(row.B.ok); counts.aCurrentOracleVerified += Number(row.aUnderCurrentOracle.verdict === 'verified'); counts.hashChanged += Number(row.A.hash !== row.B.hash) }
    return counts
  }, { aVerified: 0, bVerified: 0, aCurrentOracleVerified: 0, hashChanged: 0, errors: 0 })
  summary.updatedAt = new Date().toISOString()
  fs.writeFileSync(path.join(output, 'ab-summary.json'), JSON.stringify(summary, null, 2))
}
summary.finishedAt = new Date().toISOString()
summary.bSourceDigestsAtEnd = sourceDigests()
summary.bSourceFilesChangedDuringRun = sourceFiles.filter(name => summary.bSourceDigestsAtStart[name] !== summary.bSourceDigestsAtEnd[name])
fs.writeFileSync(path.join(output, 'ab-summary.json'), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary.counts))
