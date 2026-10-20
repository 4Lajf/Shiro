/**
 * Speed pass S2: the multi-process probe coordinator (.local/scripts/benchmark-processes.mjs), with real
 * child processes (this file, forked with `--child`) and no network.
 * Covers: the deterministic id split and the disjoint IP blocks; every row reaches the coordinator
 * before its result; process 0 runs alone until its first terminal row; the laptop-IP hosts share the
 * coordinator's ONE pacer across processes (S5: at most 4 in flight, >= 250 ms between starts for
 * ani.zip); a crashed child never blocks its siblings (the old lanes deadlock: one lane exited and the
 * other idled forever); process 0 exiting before any terminal row still releases the others.
 * Run: node --experimental-default-type=module scripts/benchmark-processes-selftest.mjs
 */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const {
  splitProcessShards, splitProcessPorts, runProbeProcesses, isProcessWorker, processWorkerIndex, startProcessWorker,
  receiveProcessShard, awaitProcessRelease, sendProcessRow, reportProcessResult, reportProcessTerminal, finishProcessWorker,
  createProcessRunHostPacer
} = await import('../.local/scripts/benchmark-processes.mjs')
const { STRICT_CONCURRENT_HOST_PACING } = await import('./strict-host-pacing.mjs')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

if (process.argv.includes('--child')) {
  // ---------------------------------------------------------------- child
  if (!isProcessWorker()) throw new Error('child without the worker marker')
  startProcessWorker()
  const index = processWorkerIndex()
  const mode = process.env.SELFTEST_MODE
  const ids = await receiveProcessShard()
  if (mode === 'zero-exits' && index === 0) process.exit(5)
  await awaitProcessRelease()
  const pacer = createProcessRunHostPacer(STRICT_CONCURRENT_HOST_PACING)
  const grants = []
  for (const [position, id] of ids.entries()) {
    if (mode === 'crash' && index === 1 && position === 1) process.exit(3)
    // Each row asks ani.zip three times at once through the run's one pacer.
    await Promise.all([0, 1, 2].map(async () => {
      const release = await pacer.acquire('api.ani.zip', null, { reportsStart: true })
      const at = Date.now()
      release.started(at)
      grants.push(at)
      await sleep(30)
      release(Date.now())
    }))
    sendProcessRow({ id, status: 'ok', process: index, grants: grants.splice(0) })
    if (index === 0 && position === 0) {
      await sleep(300) // the others must still be waiting
      reportProcessTerminal(id)
    }
    await reportProcessResult(id, true)
  }
  await finishProcessWorker({ index, entries: ids.length })
  process.exit(0)
}

// ---------------------------------------------------------------- coordinator
let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`ok ${name}`)
}

const script = fileURLToPath(import.meta.url)
async function run (mode, ids, processes = 3) {
  const rows = []
  const results = []
  const order = []
  const outcome = await runProbeProcesses({
    processes,
    shards: splitProcessShards(ids, processes),
    lockToken: 'selftest',
    script,
    argv: ['--child'],
    envFor: () => ({ SELFTEST_MODE: mode }),
    hostPacing: STRICT_CONCURRENT_HOST_PACING,
    onRow: (row) => { rows.push(row); order.push(`row:${row.id}`) },
    onResult: (id) => { results.push(id); order.push(`result:${id}`) },
    log: () => {}
  })
  return { ...outcome, rows, results, order }
}

await ok('the id split is deterministic (position i -> process i mod P) and the IP blocks are disjoint', async () => {
  assert.deepEqual(splitProcessShards([5, 6, 7, 8, 9], 2), [[5, 7, 9], [6, 8]])
  assert.deepEqual(splitProcessShards([5, 6, 7, 8, 9], 2), splitProcessShards([5, 6, 7, 8, 9], 2))
  assert.deepEqual(splitProcessPorts([10021, 10022, 10023, 10024, 10025], 2), [[10021, 10022, 10023], [10024, 10025]])
  assert.throws(() => splitProcessPorts([10001], 2), /each process needs its own IPs/)
})

await ok('rows reach the coordinator before their result; process 0 runs alone until its first terminal row; one pacer for the laptop IP', async () => {
  const ids = [11, 12, 13, 14, 15, 16, 17, 18, 19]
  const { failures, rows, results, order, summaries } = await run('normal', ids)
  assert.deepEqual(failures, [])
  assert.deepEqual([...results].sort((a, b) => a - b), ids)
  assert.deepEqual(summaries.map(summary => summary.entries), [3, 3, 3])
  for (const id of ids) assert.ok(order.indexOf(`row:${id}`) < order.indexOf(`result:${id}`), `row ${id} before its result`)
  // Process 0's first row (id 11) is the first row the coordinator sees: nobody else started before its release.
  assert.equal(rows[0].id, 11)
  const firstOther = Math.min(...rows.filter(row => row.process !== 0).flatMap(row => row.grants))
  assert.ok(firstOther > Math.max(...rows[0].grants) + 250, 'the others waited for process 0\'s terminal row')
  // S5 across processes: ani.zip starts >= 250 ms apart in the coordinator's one pacer.
  const starts = rows.flatMap(row => row.grants).sort((a, b) => a - b)
  assert.equal(starts.length, ids.length * 3)
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 245, `gap ${starts[i] - starts[i - 1]} ms`)
})

await ok('a crashed child never blocks its siblings: they finish their shards and the coordinator returns (no lanes deadlock)', async () => {
  const ids = [21, 22, 23, 24, 25, 26]
  const { failures, results } = await run('crash', ids)
  assert.deepEqual(failures.map(row => [row.index, row.code]), [[1, 3]])
  assert.deepEqual([...results].sort((a, b) => a - b), [21, 22, 23, 24, 25, 26].filter(id => id !== 25), 'process 1 finished id 22 only')
})

await ok('process 0 exiting before any terminal row still releases the others', async () => {
  const ids = [31, 32, 33, 34]
  const { failures, results } = await run('zero-exits', ids, 2)
  assert.deepEqual(failures.map(row => [row.index, row.code]), [[0, 5]])
  assert.deepEqual(results, [32, 34])
})

console.log(`benchmark processes self-test passed (${passed} checks)`)
