import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import * as verdict from './benchmark-verdict.mjs'

// Exercise the actual full-scan loop with no network or real delays.
const source = fs.readFileSync(new URL('../.local/scripts/library-search-audit.mjs', import.meta.url), 'utf8')
const start = source.indexOf('    const completeScan = args.probeAll || !!args.certifiedProbeIds')
const end = source.indexOf('\n  let entry = null', start)
assert.ok(start >= 0 && end > start, 'full-scan loop anchors changed')
const loop = source.slice(start, end).replace(/\n  }\s*$/, '')
// The real console tally, so the "Probe complete" headline is measured, not stubbed.
const tallyStart = source.indexOf('  const printedVerdicts = new Map()')
const tallyEnd = source.indexOf('\n  /**', tallyStart)
assert.ok(tallyStart >= 0 && tallyEnd > tallyStart, 'printedVerdicts tally anchors changed')
const tally = source.slice(tallyStart, tallyEnd)
// One engine (C1): the serial scan is `--concurrency 1`; the same loop with several shows in flight
// must keep every one of these properties.
for (const [throws, concurrency] of [[false, 1], [true, 1], [false, 3], [true, 3]]) {
  const calls = []
  const lines = []
  const catalog = new Set()
  const context = {
    // The serial scan: not a lanes coordinator (args.lanes) nor a lane worker (benchmark-lanes.mjs), nor a
    // multi-process coordinator or worker (speed pass S2, benchmark-processes.mjs).
    args: { probeAll: true, lanes: 1, concurrency }, laneWorker: false, processCoordinator: false, processWorker: false, lib: {}, workload: {}, catalog, runManifest: {},
    entryTerminal: r => r?.status === 'ok',
    console: { log (line) { lines.push(String(line)) } }, process: {},
    RetryableUpstreamError: class extends Error {},
    retryableProbeStatus: r => r.status === 'retry',
    nextPending: (_, done, deferred) => [1, 2].find(id => !done.has(id) && !deferred.has(id))
      ? { id: [1, 2].find(id => !done.has(id) && !deferred.has(id)) } : null,
    sleep: async () => {}, flushDerivedViews () {}, assertRunManifestStillCurrent () {},
    // No egress pool (C2): the default scan.
    strictEgress: null, strictEgressStopExitCode: 76,
    ...verdict
  }
  // Mirrors probeAndSave: only a SAVED result records a verdict; a throw records nothing.
  context.probeAndSaveStub = async entry => {
    calls.push(entry.id)
    if (entry.id === 1) {
      if (throws) throw new context.RetryableUpstreamError('ani_zip_target_mapping_unavailable')
      context.recordVerdict(1, verdict.retryingVerdict('source_timeout'))
      return { id: 1, status: 'retry' }
    }
    catalog.add(entry.id)
    context.recordVerdict(entry.id, verdict.passVerdict())
    return { id: entry.id, status: 'ok' }
  }
  await vm.runInNewContext(`(async () => {${tally}
  recordVerdict = (id, v) => printedVerdicts.set(id, v)
  const probeAndSave = probeAndSaveStub
${loop}})()`, context)
  assert.deepEqual(calls, [1, 1, 1, 2])
  assert.equal(catalog.has(1), false, 'outage must stay pending')
  assert.equal(context.process.exitCode, 75, 'deferred scan must report retryable completion')
  // A deferral is reachable and not PASS whether the attempts returned or threw: the
  // headline must read 1 / 2, the same denominator as the final report.
  const complete = lines.find(line => line.includes('Probe complete'))
  assert.match(String(complete), /PASS=1 NOT PASS=0 UNREACHABLE=0 RETRYING=1 deferred=1/, `thrown=${throws}: ${complete}`)
  assert.ok(lines.some(line => /PASS 1 \/ reachable 2 = 50\.00%/.test(line)),
    `thrown=${throws}: deferred entry must stay in reachable\n${lines.join('\n')}`)
}
// C2: the egress pool stopping the run (its traffic cap) ends the scan cleanly: the row in flight is
// not retried, no further show starts, the scan exits 76 (resumable) and the row stays pending.
for (const concurrency of [1, 3]) {
  const calls = []
  const lines = []
  const catalog = new Set()
  const context = {
    args: { probeAll: true, lanes: 1, concurrency }, laneWorker: false, processCoordinator: false, processWorker: false, lib: {}, workload: {}, catalog, runManifest: {},
    entryTerminal: r => r?.status === 'ok',
    console: { log (line) { lines.push(String(line)) } }, process: {},
    RetryableUpstreamError: class extends Error {},
    retryableProbeStatus: r => r.status === 'retry',
    nextPending: (_, done, deferred) => [1, 2, 3].find(id => !done.has(id) && !deferred.has(id))
      ? { id: [1, 2, 3].find(id => !done.has(id) && !deferred.has(id)) } : null,
    sleep: async () => {}, flushDerivedViews () {}, assertRunManifestStillCurrent () {},
    strictEgress: { stopped: null }, strictEgressStopExitCode: 76,
    ...verdict
  }
  context.probeAndSaveStub = async entry => {
    calls.push(entry.id)
    // The first show's pooled request meets the cap: the pool stops, the row is deferred.
    context.strictEgress.stopped = { code: 'EGRESS_TRAFFIC_CAP' }
    context.recordVerdict(entry.id, verdict.retryingVerdict('source_timeout'))
    return { id: entry.id, status: 'retry' }
  }
  await vm.runInNewContext(`(async () => {${tally}
  recordVerdict = (id, v) => printedVerdicts.set(id, v)
  const probeAndSave = probeAndSaveStub
${loop}})()`, context)
  assert.deepEqual(calls, [1], `concurrency ${concurrency}: no retry and no new show after the pool stopped`)
  assert.equal(catalog.has(1), false)
  assert.equal(context.process.exitCode, 76)
  assert.ok(lines.some(line => /the pool stopped the scan \(EGRESS_TRAFFIC_CAP\)/.test(line)), lines.join('\n'))
}
console.log('Retry regression passed: three attempts, continue next entry, unresolved stays pending (returned and thrown failures), and the deferral stays in the PASS / reachable headline.')
