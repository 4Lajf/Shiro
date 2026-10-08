import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { createStrictAutoGrabTransport, strictSearchSourceHealth } from '../.local/scripts/strict-autograb-transport.mjs'
const adapter = createStrictAutoGrabTransport()
adapter.install(globalThis.window || globalThis)
const experimental = await import('../common/modules/seasonal/grab/cascadeSearch.js')
const { settings } = await import('@/modules/settings.js')
const { resetSeadexCacheForTest } = await import('@/modules/anime/seadex.js')
const { resetFansubGroupsForTest } = await import('../common/modules/seasonal/grab/fansubTier.js')
const { installRelationsSnapshotForReplay, resetRelationsCacheForTest } = await import('../common/modules/seasonal/grab/relations.js')
const { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } = await import('../common/modules/seasonal/grab/curatedSize.js')
const baselineDirectory = 'D:/Projekty/Shiru-benchmark-general/.local/downloads/mal-top-general-v3'
const output = '.local/experiments/live-primary-comparison-isolated'
if (fs.existsSync(output)) throw new Error('Use a fresh output directory')
fs.mkdirSync(output, { recursive: true })
const sourceFile = path.resolve('common/modules/seasonal/grab/cascadeSearch.js')
let source = execFileSync('git', ['show', '62d0477c:common/modules/seasonal/grab/cascadeSearch.js'], { encoding: 'utf8' })
source = source.replace(/from (['"])(\.[^'"]+)\1/g, (_all, quote, relative) => `from ${quote}${pathToFileURL(path.resolve(path.dirname(sourceFile), relative)).href}${quote}`)
const serialFile = path.resolve(output, 'serial-cascade.mjs')
fs.writeFileSync(serialFile, source)
const baseline = await import(pathToFileURL(serialFile))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const summary = { diagnosticOnly: true, startedAt: new Date().toISOString(),
  methodology: 'Three targets, six live cascades, alternating arm order. Identical frozen target/settings/runtime caches; same provider query pacing. Live response latency/content may differ, so observed timings are not a controlled causal speedup.',
  experimentalSourceSha256: sha(fs.readFileSync(sourceFile)), rows: [] }
for (const [index, id] of [1535, 5114, 16498].entries()) {
  const bytes = fs.readFileSync(path.join(baselineDirectory, `probe-${id}.json`))
  const probe = JSON.parse(bytes)
  const results = {}
  for (const arm of index % 2 ? ['concurrent', 'serial'] : ['serial', 'concurrent']) {
    const module = arm === 'serial' ? baseline : experimental
    resetRelationsCacheForTest(); resetCuratedSizeCacheForTest(); module.resetHostBreakers()
    resetSeadexCacheForTest(); resetFansubGroupsForTest()
    settings.value = structuredClone(probe.benchmarkPolicy.globalSettings)
    localStorage.removeItem('shiru:lastGroupByMedia')
    const relation = probe.strictReplay.runtimeCache.relations
    const artifact = fs.readFileSync(path.join(baselineDirectory, relation.artifactPath))
    if (sha(artifact) !== relation.artifactSha256 || !installRelationsSnapshotForReplay(JSON.parse(artifact).snapshot).ok) throw new Error('relations_invalid')
    if (!installCuratedSizeCacheSnapshotForReplay(probe.strictReplay.runtimeCache.curatedSize.snapshot).ok) throw new Error('curated_invalid')
    const target = structuredClone(probe.targetSnapshot)
    const run = adapter.beginRun({ targetId: id, episode: target.nextEpisode, diagnostic: 'primary_host_concurrency', arm })
    const start = performance.now(), cpu = process.cpuUsage()
    let cascade
    try { cascade = await module.cascadeSearch(target, probe.benchmarkPolicy.settings, { serial: true, modal: false, ledger: { isSeenHash: () => false, isClaimed: () => false } }) }
    finally {
      const trace = await adapter.endRun(run); adapter.releaseRun(run)
      const usage = process.cpuUsage(cpu)
      results[arm] = { milliseconds: performance.now() - start, cpuMs: (usage.user + usage.system) / 1000,
        sourceHealth: strictSearchSourceHealth(trace), cascade, trace }
    }
    console.log(`${id} ${arm} ms=${Math.round(results[arm].milliseconds)} rows=${cascade.items.length} healthy=${results[arm].sourceHealth.verdict}`)
  }
  fs.writeFileSync(path.join(output, `${id}.json`), JSON.stringify({ probeSha256: sha(bytes), ...results }))
  const requests = result => result.trace.requests.map(r => `${r.transportMethod} ${r.url}`).sort()
  const hashes = result => result.cascade.items.map(item => item.infoHash).filter(Boolean).sort()
  summary.rows.push({ id, serialMs: results.serial.milliseconds, concurrentMs: results.concurrent.milliseconds,
    serialCpuMs: results.serial.cpuMs, concurrentCpuMs: results.concurrent.cpuMs,
    sameRequestInventory: JSON.stringify(requests(results.serial)) === JSON.stringify(requests(results.concurrent)),
    sameHashPool: JSON.stringify(hashes(results.serial)) === JSON.stringify(hashes(results.concurrent)),
    sameWinner: results.serial.cascade.item?.infoHash === results.concurrent.cascade.item?.infoHash,
    serialHealth: results.serial.sourceHealth.verdict, concurrentHealth: results.concurrent.sourceHealth.verdict })
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2))
}
summary.finishedAt = new Date().toISOString()
summary.sourceUnchanged = sha(fs.readFileSync(sourceFile)) === summary.experimentalSourceSha256
fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2))
