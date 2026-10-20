// Probe lanes (.local/scripts/benchmark-lanes.mjs): this file is the coordinator and, forked, its own stub worker.
// Checks: every id probed once, cascade-token intervals never overlap, nothing else starts before the first row is
// terminal (the pinned relations artifact), rows reach the coordinator before their entry's result, and a worker that
// dies fails the run and stops the others.
import assert from 'node:assert/strict'
import {
  isLaneWorker, withCascadeToken, nextLaneEntryId, sendLaneRow, reportLaneResult, finishLaneWorker, runProbeLanes,
  createRunHostPacer, laneWriterName
} from '../.local/scripts/benchmark-lanes.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

if (isLaneWorker() && process.env.LANES_SELFTEST_PAUSE) {
  // A Retry-After one lane saw pauses that host for every lane (the coordinator's pacer).
  const pacer = createRunHostPacer()
  let first = true
  for (let id = await nextLaneEntryId(); id != null; id = await nextLaneEntryId()) {
    if (first && id === Number(process.env.LANES_SELFTEST_PAUSE)) {
      pacer.noteOutcome('feed.animetosho.net', { failed: true, retryAfterMs: 300 })
      await sleep(20)
    }
    first = false
    const release = await pacer.acquire('feed.animetosho.net', null, { reportsStart: true })
    const acquiredAt = Date.now()
    release.started()
    release()
    sendLaneRow({ id, acquiredAt })
    await reportLaneResult(id)
  }
  finishLaneWorker()
} else if (isLaneWorker() && process.env.LANES_SELFTEST_PACING) {
  // Every row makes paced (nyaa.si) and unpaced attempts at once, through the run's shared pacer.
  const pacer = createRunHostPacer()
  for (let id = await nextLaneEntryId(); id != null; id = await nextLaneEntryId()) {
    const starts = []
    const attempt = async (host, lateMs) => {
      const release = await pacer.acquire(host, null, { reportsStart: true })
      // A worker busy with a cascade acts on its grant late; the next grant waits for its send.
      await sleep(lateMs)
      // As the transport does: the grant's `notBefore` is in this worker's clock, which records the start and end.
      while (Number.isFinite(release.notBefore) && Date.now() < release.notBefore) await sleep(1)
      const at = Date.now()
      starts.push(at)
      release.started(at)
      await sleep(8)
      release(Date.now())
    }
    const unpacedStarted = Date.now()
    const releaseUnpaced = await pacer.acquire('feed.animetosho.net')
    const unpacedWait = Date.now() - unpacedStarted
    releaseUnpaced()
    await Promise.all([attempt('nyaa.si', 0), attempt('nyaa.si', 30), attempt('nyaa.si', 5)])
    sendLaneRow({ id, lane: laneWriterName(), unpacedWait, starts })
    await reportLaneResult(id)
  }
  finishLaneWorker()
} else if (isLaneWorker()) {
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

  // Per-host politeness across lanes: every worker's nyaa attempts share the coordinator's one
  // pacer (at most 2 in flight, a start gap between grants); unpaced hosts never wait for it.
  delete process.env.LANES_SELFTEST_CRASH_ON
  process.env.LANES_SELFTEST_PACING = '1'
  const grants = []
  const paced = new Map()
  const pacing = await runProbeLanes({
    lanes: 3, ids: ids.slice(0, 9), lockToken: 'selftest', onRow: (row) => paced.set(row.id, row), onResult () {},
    hostPacing: { groups: { nyaa: { hosts: ['nyaa.si'], maxInFlight: 2, startGapMs: 20 } } },
    onHostGrant: (group, at, inFlight) => grants.push({ group, at, inFlight })
  })
  delete process.env.LANES_SELFTEST_PACING
  assert.equal(pacing.failed, null)
  assert.equal(grants.length, 9 * 3, 'every nyaa attempt of every lane went through the one pacer, nothing else did')
  assert.ok(grants.every(grant => grant.group === 'nyaa' && grant.inFlight <= 2), 'never more than 2 nyaa attempts in flight across lanes')
  for (let i = 1; i < grants.length; i++) assert.ok(grants[i].at - grants[i - 1].at >= 20, `grant gap ${grants[i].at - grants[i - 1].at} ms`)
  assert.ok(new Set([...paced.values()].map(row => row.lane)).size > 1, 'more than one lane asked')
  assert.ok([...paced.values()].every(row => /^lane-[0-2]$/.test(row.lane)), 'each worker knows its lane (its store index file)')
  assert.ok([...paced.values()].every(row => row.unpacedWait < 100), 'an unpaced host that has not failed waits for no gap')
  // The gap holds between the attempts' actual sends across workers, however late a worker sends, in the
  // milliseconds the workers recorded (the grant's `notBefore` relays the last recorded start).
  const sends = [...paced.values()].flatMap(row => row.starts).sort((a, b) => a - b)
  assert.equal(sends.length, 9 * 3)
  for (let i = 1; i < sends.length; i++) assert.ok(sends[i] - sends[i - 1] >= 20, `send gap ${sends[i] - sends[i - 1]} ms`)

  // A host's Retry-After, seen by one lane, holds every lane's next attempt to it until then.
  process.env.LANES_SELFTEST_PAUSE = String(ids[0])
  const pauses = []
  const pausedRows = new Map()
  const paused = await runProbeLanes({
    lanes: 3, ids: ids.slice(0, 6), lockToken: 'selftest', onRow: (row) => pausedRows.set(row.id, row), onResult () {},
    holdUntil: (id) => pausedRows.has(id),
    onHostPause: (group, until) => pauses.push({ group, until })
  })
  delete process.env.LANES_SELFTEST_PAUSE
  assert.equal(paused.failed, null)
  assert.equal(pauses.length, 1, 'the pause reached the coordinator once')
  assert.equal(pauses[0].group, 'host:feed.animetosho.net')
  assert.equal(pausedRows.size, 6)
  for (const row of pausedRows.values()) assert.ok(row.acquiredAt >= pauses[0].until - 20, `row ${row.id} asked ${pauses[0].until - row.acquiredAt} ms inside the pause`)
  console.log('Probe lanes selftest passed: ids once, one cascade at a time, first row alone, rows before results, a dead worker fails the run, lanes share one host pacer and its Retry-After pauses.')
}
