// Offline re-execution pacing (R6): the strict report's re-execution keeps the probe's request-spacing
// waits (the cascade's serial start gaps, the scrape batch gap) on a virtual clock
// (scripts/strict-replay.mjs `createReplayPacingClock`), so a re-executed row no longer waits real time
// between requests that are all served from its recording. Everything else still waits them in real
// time: the app, every live or pinned probe (no `pacing`), and any cascade that is not answer-driven
// even when handed one. The paced requests start in the same order either way and decide the same.
import assert from 'node:assert/strict'
import { cascadeSearch, resetHostBreakers, runPacedExtendedHosts, runPooled } from '../common/modules/seasonal/grab/cascadeSearch.js'
import { fetchSeederScrape } from '../common/modules/seasonal/grab/seederScrape.js'
import { SEASONAL } from '../common/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { createReplayPacingClock } from './strict-replay.mjs'

const GAP = 60
/** Timer slack: a start is never measurably earlier than its gap, give or take clock granularity. */
const SLACK = 3
const tick = () => new Promise(resolve => setImmediate(resolve))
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

// ---------------------------------------------------------------- 2. runPooled / runPacedExtendedHosts
/** @param {any} [pacing] */
async function pooledStarts (pacing) {
  const order = []
  const real = []
  const virtual = []
  const t0 = performance.now()
  await runPooled([0, 1, 2, 3, 4], 2, async (item) => {
    order.push(item)
    real.push(performance.now())
    if (pacing) virtual.push(pacing.now())
    await tick()
  }, GAP, ...(pacing ? [pacing] : []))
  return { order, real, virtual, elapsed: performance.now() - t0 }
}
{
  const live = await pooledStarts()
  assert.deepEqual(live.order, [0, 1, 2, 3, 4])
  assert.ok(gaps(live.real).every(gap => gap >= GAP - SLACK), `live: every start waits the real gap (${gaps(live.real).map(Math.round)})`)
  assert.ok(live.elapsed >= 4 * GAP - SLACK, 'live: the pool takes at least its gaps in wall time')
  const clock = createReplayPacingClock(1_000_000)
  const replay = await pooledStarts(clock)
  assert.deepEqual(replay.order, live.order, 'replay: the same start order')
  assert.ok(gaps(replay.virtual).every(gap => gap >= GAP), `replay: every start keeps the gap on the virtual clock (${gaps(replay.virtual)})`)
  assert.ok(replay.elapsed < 4 * GAP - SLACK, `replay: the pool does not wait the gaps in wall time (${Math.round(replay.elapsed)} ms)`)
  assert.ok(clock.waitedMs() >= 4 * GAP - 4, 'replay: the clock skipped the gaps')

  const extended = async (pacing) => {
    const real = []
    const t0 = performance.now()
    const hosts = await runPacedExtendedHosts(['torrentio', 'tsukihime', 'nekobt'], {
      serial: true, requestGapMs: GAP, ...(pacing ? { pacing } : {}),
      launch: host => { real.push(performance.now()); return host }
    })
    return { hosts, real, elapsed: performance.now() - t0 }
  }
  const liveHosts = await extended()
  assert.ok(gaps(liveHosts.real).every(gap => gap >= GAP - SLACK), 'live: extended hosts keep the real start gap')
  const hostClock = createReplayPacingClock()
  const replayHosts = await extended(hostClock)
  assert.deepEqual(replayHosts.hosts, liveHosts.hosts)
  assert.ok(replayHosts.elapsed < 2 * GAP - SLACK, 'replay: extended hosts do not wait the gap in wall time')
  assert.equal(hostClock.waitedMs(), 2 * GAP)
  console.log('  runPooled / runPacedExtendedHosts: live waits the real gap; a virtual clock keeps the order and skips the wait')
}

// ---------------------------------------------------------------- 3. the cascade
const originalSettings = settings.value
const originalSeasonal = { ...SEASONAL }
const target = {
  titles: ['Pacing Show', 'Pacing Show Alt'], displayTitle: 'Pacing Show',
  nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV', anilistId: 0
}
const release = (q, index) => ({
  title: `[Group${index}] Pacing Show - 01 [1080p]`, link: `https://nyaa.si/view/${100 + index}`,
  infoHash: String(index + 1).padStart(40, String(index % 10)), seeders: 10 + index, leechers: 1, downloads: 5,
  size: '1.1 GiB', date: '2026-04-05T00:00:00Z', trusted: true, query: q
})
/**
 * One cascade over stub hosts, with every nyaa search start timed.
 * @param {any} opts cascadeSearch options
 */
async function cascadeRun (opts) {
  const nyaa = []
  let index = 0
  for (const name of Object.keys(SEASONAL)) {
    if (typeof SEASONAL[name] === 'function') SEASONAL[name] = async () => ({ ok: true, items: [] })
  }
  SEASONAL.searchNyaa = async (q) => {
    nyaa.push({ q: String(q), at: performance.now() })
    await tick()
    return { ok: true, items: [release(q, index++)] }
  }
  resetHostBreakers()
  const t0 = performance.now()
  const result = await cascadeSearch(target, { groups: [], usenet: { enabled: false } }, {
    modal: false, serial: true, requestGapMs: GAP,
    ledger: { isSeenHash: () => false, isClaimed: () => false },
    ...opts
  })
  return { result, nyaa, elapsed: performance.now() - t0 }
}
try {
  settings.value = { ...originalSettings, adult: 'none' }
  const live = await cascadeRun({ answerDriven: true })
  assert.ok(live.nyaa.length >= 2, `the stub cascade asks nyaa more than once (${live.nyaa.length})`)
  assert.ok(gaps(live.nyaa.map(row => row.at)).every(gap => gap >= GAP - SLACK),
    `live (answer-driven, no pacing): every nyaa start waits the real gap (${gaps(live.nyaa.map(row => row.at)).map(Math.round)})`)

  const clock = createReplayPacingClock()
  const replay = await cascadeRun({ answerDriven: true, pacing: clock })
  assert.deepEqual(replay.nyaa.map(row => row.q), live.nyaa.map(row => row.q), 'replay: the same nyaa searches, in the same order')
  assert.deepEqual(replay.result.items.map(item => item.infoHash), live.result.items.map(item => item.infoHash), 'replay: the same pool')
  assert.equal(replay.result.ok, live.result.ok)
  assert.equal(replay.result.reason, live.result.reason)
  assert.equal(replay.result.item?.infoHash, live.result.item?.infoHash, 'replay: the same pick')
  assert.ok(clock.waitedMs() >= (live.nyaa.length - 1) * GAP - SLACK, 'replay: the gaps were kept on the virtual clock')
  assert.ok(replay.elapsed < live.elapsed - (live.nyaa.length - 1) * GAP / 2,
    `replay: the cascade does not wait the gaps in wall time (${Math.round(replay.elapsed)} ms against ${Math.round(live.elapsed)} ms)`)

  // A cascade that is not answer-driven (the app's AutoGrab poll) never takes another clock.
  const ignored = createReplayPacingClock()
  const app = await cascadeRun({ pacing: ignored })
  assert.equal(ignored.waitedMs(), 0, 'app: a pacing clock is ignored without answerDriven')
  assert.ok(app.nyaa.length >= 2 && gaps(app.nyaa.map(row => row.at)).every(gap => gap >= GAP - SLACK), 'app: every nyaa start still waits the real gap')
  console.log(`  cascade: live waits ${live.nyaa.length - 1} real gaps (${Math.round(live.elapsed)} ms); replay asks the same ${replay.nyaa.length} searches in ${Math.round(replay.elapsed)} ms with the same pool and pick; the app ignores the clock`)
} finally {
  settings.value = originalSettings
  Object.assign(SEASONAL, originalSeasonal)
  resetHostBreakers()
}

// ---------------------------------------------------------------- 4. the seeder scrape batch gap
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
