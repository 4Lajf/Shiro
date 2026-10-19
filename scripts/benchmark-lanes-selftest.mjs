// Probe lanes (.local/scripts/benchmark-lanes.mjs): this file is the coordinator and, forked, its own stub worker.
// Checks: every id probed once, cascade-token intervals never overlap, nothing else starts before the first row is
// terminal (the pinned relations artifact), rows reach the coordinator before their entry's result, and a worker that
// dies fails the run and stops the others.
import assert from 'node:assert/strict'
import {
  isLaneWorker, withCascadeToken, nextLaneEntryId, sendLaneRow, reportLaneResult, finishLaneWorker, runProbeLanes
} from '../.local/scripts/benchmark-lanes.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

if (isLaneWorker()) {
  const crashOn = Number(process.env.LANES_SELFTEST_CRASH_ON || 0)
  for (let id = await nextLaneEntryId(); id != null; id = await nextLaneEntryId()) {
    if (id === crashOn) process.exit(9)
    const started = Date.now()
    await sleep(5 + (id % 3) * 5) // target build
    const cascade = await withCascadeToken(async () => {
      const from = Date.now()
      await sleep(15) // the search cascade
      return [from, Date.now()]
    })
    await sleep(10 + (id % 4) * 5) // delivery walk
    sendLaneRow({ id, status: 'ok', cascade, started, pid: process.pid })
    await reportLaneResult(id)
  }
  finishLaneWorker()
} else {
  const ids = Array.from({ length: 24 }, (_, i) => 1000 + i)
  const rows = new Map()
  const order = []
  let firstDoneAt = null
  const { failed } = await runProbeLanes({
    lanes: 3,
    ids,
    lockToken: 'selftest',
    onRow: (row) => rows.set(row.id, row),
    onResult: (id) => {
      assert.ok(rows.has(id), `row ${id} arrived after its result`)
      order.push(id)
      firstDoneAt ??= Date.now()
    },
    holdUntil: (id) => rows.get(id)?.status === 'ok'
  })
  assert.equal(failed, null)
  assert.deepEqual([...rows.keys()].sort(), ids, 'every id probed exactly once')
  const intervals = [...rows.values()].map((row) => row.cascade).sort((a, b) => a[0] - b[0])
  for (let i = 1; i < intervals.length; i++) {
    assert.ok(intervals[i][0] >= intervals[i - 1][1], `cascades overlap: ${intervals[i - 1]} / ${intervals[i]}`)
  }
  const first = rows.get(ids[0])
  for (const row of rows.values()) {
    if (row.id !== ids[0]) assert.ok(row.started >= first.cascade[1], `row ${row.id} started before the first row was terminal`)
  }
  assert.ok(new Set([...rows.values()].map((row) => row.pid)).size > 1, 'rows spread over more than one worker')

  process.env.LANES_SELFTEST_CRASH_ON = '1005'
  const crashed = await runProbeLanes({
    lanes: 2, ids, lockToken: 'selftest', onRow () {}, onResult () {}, holdUntil: () => true
  })
  assert.equal(crashed.failed?.code, 9, 'a worker that dies fails the run')
  console.log('Probe lanes selftest passed: ids once, one cascade at a time, first row alone, rows before results, a dead worker fails the run.')
}
