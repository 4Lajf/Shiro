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
const { STRICT_CONCURRENT_HOST_PACING, STRICT_EGRESS_HOST_PACING } = await import('./strict-host-pacing.mjs')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

if (process.argv.includes('--child')) {
  // ---------------------------------------------------------------- child
  if (!isProcessWorker()) throw new Error('child without the worker marker')
  startProcessWorker()
  const index = processWorkerIndex()
  const mode = process.env.SELFTEST_MODE
  const ids = await receiveProcessShard()
  if (mode === 'zero-exits' && index === 0) process.exit(5)
  const release = await awaitProcessRelease()
  const lead = release ? release.lead === true : index === 0
  const pacer = createProcessRunHostPacer(STRICT_CONCURRENT_HOST_PACING)
  if (mode === 'relay') {
    // A throttle on process 0's IP holds process 1's pooled queue too (relayed by the coordinator).
    let relayed = 0
    const pooledPacer = createProcessRunHostPacer(STRICT_EGRESS_HOST_PACING, {}, { onRelayedThrottle: () => { relayed++ } })
    if (index === 0) {
      reportProcessTerminal(ids[0])
      await sleep(100)
      const slot = await pooledPacer.acquire('nyaa.si', null, { egress: () => ['dc-10001'] })
      slot()
      const at = Date.now()
      pooledPacer.noteOutcome('nyaa.si', { failed: true, retryAfterMs: 800, egress: slot.egress, throttled: true })
      sendProcessRow({ id: ids[0], process: 0, at })
    } else {
      await sleep(400)
      const slot = await pooledPacer.acquire('nyaa.si', null, { egress: () => ['dc-10011', 'dc-10012'] })
      const at = Date.now()
      slot()
      sendProcessRow({ id: ids[0], process: 1, at, relayed })
    }
    for (const id of ids) await reportProcessResult(id, true)
    await finishProcessWorker({ index, entries: ids.length })
    process.exit(0)
  }
  if (mode === 'neutral') {
    // F1: a tracker refusing connections (a neutral outcome) never grows the coordinator's back-off for its
    // host; relayed as neutral, not as a failure (5 failures would hold the next start for 16 s).
    const host = 'refusing.tracker.example'
    if (index === 0) {
      reportProcessTerminal(ids[0])
      for (let i = 0; i < 5; i++) pacer.noteOutcome(host, { failed: true, neutral: true })
      const starts = []
      for (let i = 0; i < 2; i++) {
        const release = await pacer.acquire(host, null, { reportsStart: true })
        const at = Date.now()
        release.started(at)
        starts.push(at)
        release(Date.now())
      }
      sendProcessRow({ id: ids[0], process: 0, gapMs: starts[1] - starts[0] })
    }
    for (const id of ids) await reportProcessResult(id, true)
    await finishProcessWorker({ index, entries: ids.length })
    process.exit(0)
  }
  if (mode === 'lead-crash') {
    // The scan's own rule (library-search-audit.mjs): a leading process runs one show at a time until its
    // first terminal row, any other two at once. Process 0 dies inside its first show (before any terminal
    // row); process 1's first row is not terminal (still one at a time), its second is.
    let released = !lead
    let sentTerminal = false
    let cursor = 0
    const inFlight = new Set()
    const runShow = async (id, position) => {
      sendProcessRow({ id, phase: 'start', process: index, at: Date.now() })
      if (index === 0) { await sleep(200); process.exit(5) }
      await sleep(150)
      const terminal = !(index === 1 && position === 0)
      sendProcessRow({ id, phase: 'end', process: index, at: Date.now(), terminal })
      if (lead && !sentTerminal && terminal) { sentTerminal = true; reportProcessTerminal(id) }
      if (terminal) released = true
      await reportProcessResult(id, true)
    }
    while (cursor < ids.length || inFlight.size) {
      while (cursor < ids.length && inFlight.size < (released ? 2 : 1)) {
        const show = runShow(ids[cursor], cursor).finally(() => inFlight.delete(show))
        inFlight.add(show)
        cursor++
      }
      await Promise.race(inFlight)
    }
    await finishProcessWorker({ index, entries: ids.length })
    process.exit(0)
  }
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

await ok('process 0 exiting before any terminal row hands the lead to the next process (which still finishes its shard)', async () => {
  const ids = [31, 32, 33, 34]
  const { failures, results } = await run('zero-exits', ids, 2)
  assert.deepEqual(failures.map(row => [row.index, row.code]), [[0, 5]])
  assert.deepEqual(results, [32, 34])
})

await ok('the leading process crashing mid-row: at most ONE show in flight run-wide until a terminal row is saved (one relations capture)', async () => {
  const ids = [41, 42, 43, 44, 45, 46, 47, 48, 49]
  const { failures, rows } = await run('lead-crash', ids)
  assert.deepEqual(failures.map(row => [row.index, row.code]), [[0, 5]])
  const firstTerminal = Math.min(...rows.filter(row => row.phase === 'end' && row.terminal).map(row => row.at))
  assert.ok(Number.isFinite(firstTerminal))
  const ends = new Map(rows.filter(row => row.phase === 'end').map(row => [row.id, row.at]))
  // A show of the crashed process 0 ends when the process dies (200 ms after its start).
  const shows = rows.filter(row => row.phase === 'start').map(row => ({ ...row, end: ends.get(row.id) ?? row.at + 200 }))
  const early = shows.filter(show => show.at < firstTerminal).sort((a, b) => a.at - b.at)
  assert.ok(early.length >= 3, "process 0's crashed show and process 1's first two ran before the first terminal row")
  for (let i = 1; i < early.length; i++) {
    assert.ok(early[i].at >= early[i - 1].end - 5, `before the first terminal row, show ${early[i].id} (process ${early[i].process}) started while ${early[i - 1].id} (process ${early[i - 1].process}) was in flight`)
  }
  assert.deepEqual([...new Set(early.map(show => show.process))], [0, 1], 'process 1 took the lead; process 2 waited')
  assert.ok(shows.filter(show => show.process === 2).every(show => show.at >= firstTerminal), 'process 2 starts after the terminal row')
  assert.equal(shows.filter(show => show.process === 2).length, 3)
})

await ok('no rotation across processes: a throttle on one IP holds the pooled queue of every other process (relayed)', async () => {
  const { failures, rows } = await run('relay', [51, 52], 2)
  assert.deepEqual(failures, [])
  const throttled = rows.find(row => row.process === 0)
  const other = rows.find(row => row.process === 1)
  assert.equal(other.relayed, 1, 'process 1 heard the throttle (its S4 steps down too)')
  assert.ok(other.at - throttled.at >= 700, `process 1's next pooled grant waited out the throttle (${other.at - throttled.at} ms)`)
})

await ok('F1: a neutral outcome (a refused tracker connection) is relayed as neutral and never grows the run pacer back-off', async () => {
  const { failures, rows } = await run('neutral', [61, 62], 2)
  assert.deepEqual(failures, [])
  const row = rows.find(each => each.process === 0)
  assert.ok(row.gapMs < 1000, `the next start waited only the host's own gap (${row.gapMs} ms), no back-off`)
})

console.log(`benchmark processes self-test passed (${passed} checks)`)
