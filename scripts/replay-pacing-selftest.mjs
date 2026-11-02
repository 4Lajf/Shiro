// Offline re-execution pacing (R6): the strict report's re-execution keeps the probe's request-spacing
// waits (the scrape batch gap) on a virtual clock
// (scripts/strict-replay.mjs `createReplayPacingClock`), so a re-executed row no longer waits real time
// between requests that are all served from its recording. Everything else still waits them in real
// time: the app, and every live or pinned probe (no `pacing`). The paced requests start in the same order either way
// and decide the same.
import assert from 'node:assert/strict'
import { fetchSeederScrape } from '../common/modules/seasonal/grab/seederScrape.js'
import { createReplayPacingClock } from './strict-replay.mjs'

/** Timer slack: a start is never measurably earlier than its gap, give or take clock granularity. */
const SLACK = 3
const gaps = (starts) => starts.slice(1).map((at, index) => at - starts[index])

// ---------------------------------------------------------------- 1. the virtual clock itself
{
  const clock = createReplayPacingClock(5_000)
  assert.equal(clock.virtual, true)
  assert.equal(clock.now(), 5_000)
  const started = performance.now()
  await clock.sleep(10 * 60_000)
  assert.ok(performance.now() - started < 1_000, 'a ten-minute virtual wait resumes at once')
  assert.equal(clock.now(), 5_000 + 10 * 60_000, 'and moves the clock by its length')
  await clock.sleep(-5)
  await clock.sleep(Number.NaN)
  assert.equal(clock.now(), 5_000 + 10 * 60_000, 'a negative or unreadable wait does not move it')
  assert.equal(clock.waitedMs(), 10 * 60_000)
  console.log('  virtual clock: a wait advances virtual time and resumes after one turn of the event loop')
}

// ---------------------------------------------------------------- 2. the seeder scrape batch gap
{
  const hashes = Array.from({ length: 40 }, (_, index) => index.toString(16).padStart(40, 'a'))
  const scrape = async (pacing) => {
    const starts = []
    const t0 = performance.now()
    const receipt = await fetchSeederScrape(hashes, {
      fetchImpl: async () => { starts.push(performance.now()); return new Response('', { status: 404 }) },
      ...(pacing ? { pacing } : {})
    })
    return { receipt, starts, elapsed: performance.now() - t0 }
  }
  const live = await scrape()
  assert.ok(live.starts.length >= 3, `the scrape needs several batches (${live.starts.length})`)
  assert.ok(gaps(live.starts).every(gap => gap >= 200 - SLACK), `live: every batch waits the real 200 ms gap (${gaps(live.starts).map(Math.round)})`)
  const clock = createReplayPacingClock()
  const replay = await scrape(clock)
  assert.equal(replay.starts.length, live.starts.length)
  assert.deepEqual(replay.receipt.requests.map(row => [row.url, row.reason, row.httpStatus]),
    live.receipt.requests.map(row => [row.url, row.reason, row.httpStatus]), 'replay: the same batches and outcomes')
  assert.equal(clock.waitedMs(), 200 * (live.starts.length - 1))
  assert.ok(replay.elapsed < 200, `replay: the batches do not wait in wall time (${Math.round(replay.elapsed)} ms)`)
  console.log('  seeder scrape: live waits 200 ms between batches; replay keeps the batches and skips the wait')
}

console.log('Replay pacing tests passed')
