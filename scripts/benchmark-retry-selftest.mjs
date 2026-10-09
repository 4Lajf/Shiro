import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'

// Exercise the actual full-scan loop with no network or real delays.
const source = fs.readFileSync(new URL('../.local/scripts/library-search-audit.mjs', import.meta.url), 'utf8')
const start = source.indexOf('    const completeScan = args.probeAll || !!args.certifiedProbeIds')
const end = source.indexOf('\n  let entry = null', start)
assert.ok(start >= 0 && end > start, 'full-scan loop anchors changed')
const loop = source.slice(start, end).replace(/\n  }\s*$/, '')
for (const throws of [false, true]) {
  const calls = []
  const catalog = new Set()
  const context = {
    args: { probeAll: true }, lib: {}, workload: {}, catalog, runManifest: {},
    console: { log () {} }, process: {},
    RetryableUpstreamError: class extends Error {},
    retryableProbeStatus: r => r.status === 'retry',
    nextPending: (_, done, deferred) => [1, 2].find(id => !done.has(id) && !deferred.has(id))
      ? { id: [1, 2].find(id => !done.has(id) && !deferred.has(id)) } : null,
    sleep: async () => {}, flushDerivedViews () {}, assertRunManifestStillCurrent () {},
    printedVerdictSummary: () => ({ line: 'PASS=0 NOT PASS=0 UNREACHABLE=0 RETRYING=0', headline: [] })
  }
  context.probeAndSave = async entry => {
    calls.push(entry.id)
    if (entry.id === 1) {
      if (throws) throw new context.RetryableUpstreamError('outage')
      return { id: 1, status: 'retry' }
    }
    catalog.add(entry.id)
    return { id: entry.id, status: 'ok' }
  }
  await vm.runInNewContext(`(async () => {${loop}})()`, context)
  assert.deepEqual(calls, [1, 1, 1, 2])
  assert.equal(catalog.has(1), false, 'outage must stay pending')
  assert.equal(context.process.exitCode, 75, 'deferred scan must report retryable completion')
}
console.log('Retry regression passed: three attempts, continue next entry, unresolved stays pending (returned and thrown failures).')
