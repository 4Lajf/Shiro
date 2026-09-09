// Diagnostic only: direct production provider bodies, isolated from saved discovery receipts.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { createStrictAutoGrabTransport } from '../.local/scripts/strict-autograb-transport.mjs'
const nativeFetch = globalThis.fetch
const { verifySelectedTorrentFiles } = await import('../.local/scripts/library-search-audit.mjs')
const { selectVerifiedRelease } = await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const { mergeByHash } = await import('../common/modules/seasonal/grab/mergeByHash.js')
const { installRelationsSnapshotForReplay, resetRelationsCacheForTest } = await import('../common/modules/seasonal/grab/relations.js')
const { installCuratedSizeCacheSnapshotForReplay, resetCuratedSizeCacheForTest } = await import('../common/modules/seasonal/grab/curatedSize.js')
const { settings } = await import('@/modules/settings.js')
const root = process.cwd()
const baseline = 'D:/Projekty/Shiru-benchmark-audit/.local/downloads/mal-top-deadline-v8'
const current = path.join(root, '.local/downloads/picker-ab-general-v3-100')
const output = path.join(root, '.local/downloads/extended-rescue-five')
if (fs.existsSync(output)) throw new Error('Use a new diagnostic output; existing evidence is immutable')
fs.mkdirSync(path.join(output, 'raw'), { recursive: true })
const sha = value => createHash('sha256').update(value).digest('hex')
const clone = value => JSON.parse(JSON.stringify(value))
const sourcePath = path.join(root, 'common/modules/seasonal/grab/cascadeSearch.js')
const originalSource = fs.readFileSync(sourcePath, 'utf8')
// Expose the existing private provider dispatcher only in a clearly separate diagnostic copy.
const copy = originalSource.replace("import { SEASONAL } from '@/modules/bridge.js'", 'const SEASONAL = globalThis.__extendedDiagnosticSeasonal')
  .replace(/from (['"])(\.[^'"]+)\1/g, (_all, quote, relative) => `from ${quote}${pathToFileURL(path.resolve(path.dirname(sourcePath), relative)).href}${quote}`)
  + '\nexport { fetchHost as diagnosticFetchHost }\n'
const copyPath = path.join(output, 'cascade-diagnostic-copy.mjs')
fs.writeFileSync(copyPath, copy)
let activeTransport
globalThis.__extendedDiagnosticSeasonal = new Proxy({}, { get: (_target, name) => (...args) => activeTransport.seasonal[name](...args) })
const { diagnosticFetchHost, timedFetchHost } = await import(pathToFileURL(copyPath))
for (const name of ['selected-torrent-metadata', 'selected-torrent-metadata-cache']) {
  const from = path.join(current, name)
  if (fs.existsSync(from)) fs.cpSync(from, path.join(output, name), { recursive: true })
}
const c = JSON.parse(fs.readFileSync(path.join(current, 'ab-summary.json')))
const failed = c.rows.filter(row => !row.B.ok)
const summary = { diagnosticOnly: true, runtimeFallbackImplemented: false, startedAt: new Date().toISOString(),
  sourceSha256: sha(originalSource), diagnosticCopySha256: sha(copy), baseline, parentDiagnostic: current,
  methodology: 'Only production Tokyo/Tsuki dispatchers, each isolated under normal 15s host budget; no primary or fansub. New hashes exclude the complete original pool. Shared cap6 inspection uses warmed metadata cache. Raw responses, traces, candidates and inspection receipts are retained separately. No certification claim.', rows: [] }
for (const row of failed) {
  const probeBytes = fs.readFileSync(path.join(baseline, `probe-${row.id}.json`))
  if (sha(probeBytes) !== row.inputSha256) throw new Error('parent_probe_digest_mismatch')
  const probe = JSON.parse(probeBytes)
  const target = JSON.parse(fs.readFileSync(path.join(current, 'attempts', `${row.id}.json`))).target
  settings.value = clone(probe.benchmarkPolicy.globalSettings)
  resetRelationsCacheForTest(); resetCuratedSizeCacheForTest()
  localStorage.removeItem('shiru:lastGroupByMedia')
  const relation = probe.strictReplay.runtimeCache.relations
  const bytes = fs.readFileSync(path.join(baseline, relation.artifactPath))
  if (sha(bytes) !== relation.artifactSha256 || !installRelationsSnapshotForReplay(JSON.parse(bytes).snapshot).ok) throw new Error('relations_invalid')
  const curated = probe.strictReplay.runtimeCache.curatedSize
  if (sha(JSON.stringify(curated.snapshot)) !== curated.snapshotSha256 || !installCuratedSizeCacheSnapshotForReplay(curated.snapshot).ok) throw new Error('curated_invalid')
  const originalHashes = new Set(probe.strictReplay.cascade.candidatePool.map(item => String(item.infoHash || '').toLowerCase()))
  const hostResults = []
  for (const host of ['tokyotosho', 'tsukihime']) {
    const captures = [], pending = []
    const captureFetch = async (url, init) => {
      const response = await nativeFetch(url, init)
      const receipt = { url: String(url), status: response.status, bodyPath: `raw/${row.id}-${host}-${captures.length}.body` }
      captures.push(receipt)
      const reader = response.clone().body?.getReader()
      pending.push((async () => {
        const chunks = []; let size = 0
        try { if (reader) while (true) { const next = await reader.read(); if (next.done) break; size += next.value.byteLength; if (size > 4 * 1024 * 1024) { receipt.capped = true; await reader.cancel(); break } chunks.push(Buffer.from(next.value)) } }
        catch (error) { receipt.error = error.message }
        const body = Buffer.concat(chunks); receipt.sha256 = sha(body); receipt.bytes = body.length
        fs.writeFileSync(path.join(output, receipt.bodyPath), body)
      })())
      return response
    }
    activeTransport = createStrictAutoGrabTransport({ fetchImpl: captureFetch, rawFetchImpl: nativeFetch, timeoutMs: 15000 })
    const run = activeTransport.beginRun({ diagnostic: 'extended_rescue', targetId: row.id, host })
    const result = await timedFetchHost(host, (partial, deadlineAt) => diagnosticFetchHost(host, target, {
      nsfwMode: 'sfw', ep: target.nextEpisode, seasonalSettings: probe.benchmarkPolicy.settings,
      hostTimeoutMs: 15000, partial, deadlineAt, serial: true, requestGapMs: 600
    }), 15000)
    const trace = await activeTransport.endRun(run)
    activeTransport.releaseRun(run)
    await Promise.allSettled(pending)
    hostResults.push({ ...result, trace, rawResponses: captures })
    console.log(`${row.id} ${host} rows=${result.items.length} timeout=${result.timedOut} ms=${result.ms}`)
  }
  const hashes = items => [...new Set(items.map(item => String(item.infoHash || '').toLowerCase()).filter(hash => /^[a-f0-9]{40}$/.test(hash)))]
  const merged = hostResults.reduce((items, host) => mergeByHash(items, host.items), [])
  const novel = merged.filter(item => /^[a-f0-9]{40}$/i.test(item.infoHash || '') && !originalHashes.has(item.infoHash.toLowerCase()))
  const ledger = { isSeenHash: () => false, isClaimed: () => false }
  const initialResult = await pickAcceptableRelease(novel, target, probe.benchmarkPolicy.settings, ledger)
  const started = performance.now(), cpu = process.cpuUsage()
  const selection = await selectVerifiedRelease({ items: novel, target, settings: probe.benchmarkPolicy.settings, initialResult, ledger,
    inspectCandidate: (item, result) => verifySelectedTorrentFiles({ ...item, matchedEpisode: result.pick?.winner?.matchedEpisode }, target, { progressDir: output, fetchImpl: nativeFetch }) })
  const usage = process.cpuUsage(cpu)
  fs.writeFileSync(path.join(output, `${row.id}.json`), JSON.stringify({ parentProbeSha256: row.inputSha256, originalPoolSha256: sha(JSON.stringify(probe.strictReplay.cascade.candidatePool)), target, hostResults, novelCandidates: novel, selection }))
  summary.rows.push({ id: row.id, title: row.title, hosts: hostResults.map(host => ({ host: host.host, milliseconds: host.ms, timedOut: host.timedOut,
    rows: host.items.length, uniqueHashes: hashes(host.items).length, novelHashes: hashes(host.items).filter(hash => !originalHashes.has(hash)).length,
    requests: host.trace.requests.length, failedRequests: host.trace.requests.filter(request => !request.ok).length })),
    novelHashes: hashes(novel).length, initialAcceptable: initialResult.ok, verifiedRescue: selection.ok, reason: selection.reason,
    attempts: selection.attempts.length, inspectionWallMs: performance.now() - started, inspectionCpuMs: (usage.user + usage.system) / 1000 })
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(`${row.id} novel=${novel.length} acceptable=${initialResult.ok} verified=${selection.ok}`)
}
summary.finishedAt = new Date().toISOString()
summary.sourceUnchanged = sha(fs.readFileSync(sourcePath)) === summary.sourceSha256
fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2))
