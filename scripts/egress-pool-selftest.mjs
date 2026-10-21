// Egress pool (.local/scripts/egress-pool.mjs) on a virtual clock with a fake network: no sockets, no credentials file.
// Checks: per-egress per-host pacing (nyaa/sukebei never >2 in flight or starts <600 ms apart, AT bucket), hosts it does not
// route, 429/5xx backoff with Retry-After and deterministic jitter, proxy-failure retirement and re-binding, the pure
// show binding, the traffic meter and its typed cap, gzip, and that no credential, proxy URL or IP reaches any output.
import assert from 'node:assert/strict'
import util from 'node:util'
import zlib from 'node:zlib'
import {
  createEgressPool, bindPort, backoffDelayMs, jitterFraction, parseRetryAfterMs, routeFor, createRedactor,
  EgressPoolError, isTrafficCapError, EGRESS_TRAFFIC_CAP, EGRESS_REQUEST_FAILED, EGRESS_RETIRED, EGRESS_POOL_EXHAUSTED,
  EGRESS_CREDENTIALS_INVALID, BACKOFF_CAP_MS
} from '../.local/scripts/egress-pool.mjs'

const FAKE = Object.freeze({
  host: 'proxy-host.example-secret.test',
  username: 'spUserSecret42',
  password: 'pAssW0rd-Very=Secret',
  rotatingPort: 10000,
  stickyPorts: { first: 10001, last: 10100 }
})
const FAKE_IPS = new Map(Array.from({ length: 20 }, (_, i) => [10001 + i, `203.0.113.${10 + i}`]))

/** Virtual clock: timers fire in (time, insertion) order once the event loop is idle. */
function createVirtualClock () {
  let now = 1_000_000
  let seq = 0
  const timers = new Map()
  const idle = async () => { for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve)) }
  return {
    now: () => now,
    setTimeout (fn, ms) {
      const id = ++seq
      timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn, id })
      return id
    },
    clearTimeout (id) { timers.delete(id) },
    sleep (ms) { return new Promise((resolve) => this.setTimeout(resolve, ms)) },
    /** Drive the clock until `promise` settles. */
    async run (promise) {
      let settled = false
      promise.then(() => { settled = true }, () => { settled = true })
      for (;;) {
        await idle()
        if (settled) return promise
        let next = null
        for (const timer of timers.values()) if (!next || timer.at < next.at || (timer.at === next.at && timer.id < next.id)) next = timer
        if (!next) throw new Error('virtual clock deadlock: nothing scheduled and the promise is pending')
        timers.delete(next.id)
        now = Math.max(now, next.at)
        next.fn()
      }
    }
  }
}

/**
 * Fake undici: `script(ctx)` decides each answer. Records every start with its port and host
 * and tracks in-flight counts per (port, host).
 */
function createFakeNet (clock, script) {
  const starts = []
  const inFlight = new Map()
  const maxInFlight = new Map()
  const dispatchers = []
  const dispatcherFactory = ({ port, label }) => {
    const dispatcher = { port, label, closed: false, close: async () => { dispatcher.closed = true } }
    dispatchers.push(dispatcher)
    return dispatcher
  }
  async function requestImpl (url, { dispatcher, method, headers, signal }) {
    const host = new URL(url).hostname
    const lane = `${dispatcher.port} ${host}`
    starts.push({ at: clock.now(), port: dispatcher.port, host, url, headers })
    inFlight.set(lane, (inFlight.get(lane) || 0) + 1)
    maxInFlight.set(lane, Math.max(maxInFlight.get(lane) || 0, inFlight.get(lane)))
    try {
      const answer = await script({ url, host, port: dispatcher.port, method, headers, n: starts.length, clock })
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      if (answer.throw) throw answer.throw
      const body = Buffer.from(answer.body ?? '')
      return {
        statusCode: answer.status ?? 200,
        headers: answer.headers ?? {},
        body: (async function * () { if (body.length) yield body })()
      }
    } finally {
      inFlight.set(lane, inFlight.get(lane) - 1)
    }
  }
  return { requestImpl, dispatcherFactory, starts, maxInFlight, dispatchers }
}

const latency = (clock, n) => clock.sleep(80 + ((n * 137) % 1500))

async function newPool (clock, net, extra = {}) {
  return createEgressPool({
    credentials: FAKE, clock, requestImpl: net.requestImpl, dispatcherFactory: net.dispatcherFactory, ...extra
  })
}

// ---- pure helpers -----------------------------------------------------------------------------
{
  const ports = [10001, 10002, 10003, 10004]
  for (let id = 0; id < 50; id++) assert.equal(bindPort(id, ports, new Set()), ports[id % 4])
  const retired = new Set([10002])
  for (let id = 0; id < 50; id++) {
    const port = bindPort(id, ports, retired)
    assert.notEqual(port, 10002)
    if (ports[id % 4] !== 10002) assert.equal(port, ports[id % 4], 'a show on a live egress never moves')
    assert.equal(port, bindPort(id, ports, new Set([10002])), 'pure in (showId, retired set)')
  }
  assert.throws(() => bindPort(3, ports, new Set(ports)), (error) => error.code === EGRESS_POOL_EXHAUSTED)

  assert.equal(jitterFraction('k', 1), jitterFraction('k', 1))
  assert.notEqual(jitterFraction('k', 1), jitterFraction('k', 2))
  const delays = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((level) => backoffDelayMs({ key: 'GET x', level, baseMs: 1000 }))
  assert.deepEqual(delays, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((level) => backoffDelayMs({ key: 'GET x', level, baseMs: 1000 })), 'jitter is deterministic')
  for (const [i, delay] of delays.entries()) {
    const expo = Math.min(BACKOFF_CAP_MS, 1000 * 2 ** i)
    assert.ok(delay >= expo / 2 && delay <= expo, `level ${i + 1} delay ${delay} within [${expo / 2}, ${expo}]`)
  }
  assert.ok(delays.every((delay) => delay <= BACKOFF_CAP_MS))
  assert.equal(backoffDelayMs({ key: 'k', level: 1, baseMs: 1000, retryAfterMs: 7000 }), 7000, 'Retry-After is a floor')
  assert.equal(backoffDelayMs({ key: 'k', level: 1, baseMs: 1000, retryAfterMs: 600000 }), BACKOFF_CAP_MS, 'capped at 60 s')
  assert.equal(parseRetryAfterMs('5', 0), 5000)
  assert.equal(parseRetryAfterMs(new Date(10_000).toUTCString(), 4000), 6000)
  assert.equal(parseRetryAfterMs('soon', 0), null)
  assert.equal(routeFor('nyaa.si').maxInFlight, 2)
  assert.equal(routeFor('sukebei.nyaa.si').minStartGapMs, 600)
  assert.equal(routeFor('feed.animetosho.net').bucket.refillMs, 1000)
  assert.equal(routeFor('example.com'), null)
  assert.equal(routeFor('ip.decodo.com'), null, 'diagnostic host only on request')
}

// ---- pacing across many concurrent callers ------------------------------------------------------
{
  const clock = createVirtualClock()
  const net = createFakeNet(clock, async ({ clock, n }) => { await latency(clock, n); return { status: 200, body: '<rss/>' } })
  const pool = await newPool(clock, net, { size: 3 })
  const jobs = []
  for (let showId = 0; showId < 12; showId++) {
    for (let q = 0; q < 6; q++) {
      const host = q % 3 === 2 ? 'sukebei.nyaa.si' : 'nyaa.si'
      jobs.push(pool.request({ url: `https://${host}/?page=rss&q=s${showId}q${q}`, showId }))
    }
    for (let q = 0; q < 3; q++) jobs.push(pool.request({ url: `https://feed.animetosho.net/json?aid=${showId}&r=${q}`, showId }))
  }
  const results = await clock.run(Promise.all(jobs))
  assert.equal(results.length, 108)
  assert.ok(results.every((result) => result.routed && result.status === 200))
  for (const result of results) {
    const showId = Number(new URL(result.url).searchParams.get('q')?.match(/^s(\d+)/)?.[1] ?? new URL(result.url).searchParams.get('aid'))
    assert.equal(result.egress, pool.bindingFor(showId), 'every request of a show uses its bound egress')
  }
  const byLane = new Map()
  for (const start of net.starts) {
    const lane = `${start.port} ${start.host}`
    if (!byLane.has(lane)) byLane.set(lane, [])
    byLane.get(lane).push(start.at)
  }
  for (const [lane, times] of byLane) {
    if (lane.endsWith('animetosho.net')) continue
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 600, `${lane}: starts ${times[i] - times[i - 1]} ms apart`)
    assert.ok(net.maxInFlight.get(lane) <= 2, `${lane}: ${net.maxInFlight.get(lane)} in flight`)
  }
  assert.ok([...net.maxInFlight.entries()].some(([lane, max]) => !lane.endsWith('animetosho.net') && max === 2), 'two in flight is reached')
  // Anime Tosho: burst of 3, then the bucket refills one start per second; never more than 3 in flight.
  for (const [lane, times] of byLane) {
    if (!lane.endsWith('animetosho.net')) continue
    assert.ok(net.maxInFlight.get(lane) <= 3)
    // Bucket of 3 refilling 1/s: any k+1 consecutive starts span at least (k + 1 - 3) seconds.
    for (let i = 0; i < times.length; i++) {
      for (let j = 0; j < i; j++) assert.ok(times[i] - times[j] >= (i - j + 1 - 3) * 1000, `${lane}: ${i - j + 1} starts within ${times[i] - times[j]} ms`)
    }
    assert.ok(times[2] - times[0] < 1000, `${lane}: today's 3-route burst still goes out at once`)
  }
  // Different egresses run in parallel: the run took far less than serial pacing on one IP would.
  const nyaaStarts = net.starts.filter((start) => start.host === 'nyaa.si').map((start) => start.at)
  assert.ok(Math.max(...nyaaStarts) - Math.min(...nyaaStarts) < (nyaaStarts.length - 1) * 600 / 2, 'egresses pace independently')
  const summary = pool.summary()
  assert.equal(summary.meter.byHost['nyaa.si'].requests, 48)
  assert.ok(summary.egresses.every((egress) => egress.hosts.nyaa.minStartGapSeenMs >= 600))
  assert.ok(net.starts.every((start) => start.headers['accept-encoding'] === 'gzip'), 'text asks for gzip')
}

// ---- not routed, https only, gzip, binary --------------------------------------------------------
{
  const clock = createVirtualClock()
  const gz = zlib.gzipSync(Buffer.from('<rss>hello</rss>'))
  const net = createFakeNet(clock, async ({ url }) => url.endsWith('.torrent')
    ? { status: 200, body: 'd4:infod4:name1:xee' }
    : { status: 200, headers: { 'content-encoding': 'gzip' }, body: gz })
  const pool = await newPool(clock, net, { size: 2 })
  assert.deepEqual(await pool.request({ url: 'https://seadex.example/api', showId: 1 }), { routed: false, reason: 'host_not_routed', host: 'seadex.example' })
  assert.deepEqual(await pool.request({ url: 'https://tracker.example:443/scrape', showId: 1 }), { routed: false, reason: 'host_not_routed', host: 'tracker.example' })
  await assert.rejects(pool.request({ url: 'http://nyaa.si/', showId: 1 }), /only https/)
  await assert.rejects(pool.request({ url: 'https://nyaa.si/', showId: 1, method: 'POST' }), /only GET/)
  const text = await clock.run(pool.request({ url: 'https://nyaa.si/?page=rss', showId: 1 }))
  assert.equal(text.body.toString(), '<rss>hello</rss>')
  assert.equal(text.bodyWireBytes, gz.length, 'the meter counts compressed bytes')
  const file = await clock.run(pool.request({ url: 'https://nyaa.si/download/1.torrent', showId: 1, kind: 'binary' }))
  assert.equal(file.body.toString(), 'd4:infod4:name1:xee')
  assert.equal(net.starts.at(-1).headers['accept-encoding'], 'identity')
  const meter = pool.summary().meter
  assert.equal(meter.byHost['nyaa.si'].bodyWireBytes, gz.length + 19)
  assert.equal(meter.byHost['nyaa.si'].decodedBytes, 16 + 19)
  assert.equal(meter.totalWireBytes, meter.byEgress['dc-10002'].wireBytes, 'show 1 is on dc-10002')
}

// ---- 429/5xx backoff, Retry-After, deterministic jitter -------------------------------------------
{
  async function scenario () {
    const clock = createVirtualClock()
    let calls = 0
    const net = createFakeNet(clock, async () => {
      calls++
      if (calls === 1) return { status: 429, headers: { 'retry-after': '7' } }
      if (calls === 2) return { status: 503 }
      return { status: 200, body: 'ok' }
    })
    const pool = await newPool(clock, net, { size: 1 })
    const result = await clock.run(pool.request({ url: 'https://nyaa.si/?q=backoff', showId: 0, key: 'row-7:nyaa:q1' }))
    return { result, starts: net.starts.map((start) => start.at - net.starts[0].at) }
  }
  const one = await scenario()
  const two = await scenario()
  assert.equal(one.result.status, 200)
  assert.deepEqual(one.result.attempts.map((attempt) => attempt.status), [429, 503, 200])
  assert.equal(one.result.attempts[0].retryAfterMs, 7000)
  assert.ok(one.starts[1] >= 7000, `Retry-After honoured (${one.starts[1]} ms)`)
  const second = backoffDelayMs({ key: 'row-7:nyaa:q1', level: 2, baseMs: 1000 })
  assert.equal(one.result.attempts[1].backoffMs, second)
  assert.ok(one.starts[2] - one.starts[1] >= second, 'second backoff waited')
  assert.deepEqual(one.starts, two.starts, 'same request sequence waits the same (no Math.random)')
  assert.deepEqual(one.result.attempts, two.result.attempts)

  // The backoff is per egress lane: a 429 on dc-10001's nyaa lane does not slow dc-10002 or AT on dc-10001.
  const clock = createVirtualClock()
  let first = true
  const net = createFakeNet(clock, async ({ port, host }) => {
    if (first && port === 10001 && host === 'nyaa.si') { first = false; return { status: 429, headers: { 'retry-after': '30' } } }
    return { status: 200, body: 'ok' }
  })
  const pool = await newPool(clock, net, { size: 2 })
  const t0 = clock.now()
  const [a, b, c] = await clock.run(Promise.all([
    pool.request({ url: 'https://nyaa.si/?q=a', egress: 'dc-10001' }),
    pool.request({ url: 'https://nyaa.si/?q=b', egress: 'dc-10002' }),
    (async () => { await clock.sleep(10); return pool.request({ url: 'https://feed.animetosho.net/json?aid=1', egress: 'dc-10001' }) })()
  ]))
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  assert.equal(c.status, 200)
  const startOf = (q) => net.starts.find((start) => start.url.includes(q)).at - t0
  assert.ok(startOf('q=b') < 1000 && startOf('aid=1') < 1000, 'other lanes are not held by one lane\'s backoff')
  assert.ok(net.starts.filter((start) => start.url.includes('q=a'))[1].at - t0 >= 30000, 'the throttled lane waited Retry-After')
  // A final 429 after maxAttempts is still an origin answer, returned, not thrown.
  const clock2 = createVirtualClock()
  const net2 = createFakeNet(clock2, async () => ({ status: 429 }))
  const pool2 = await newPool(clock2, net2, { size: 1 })
  const final = await clock2.run(pool2.request({ url: 'https://nyaa.si/?q=always429', showId: 0, maxAttempts: 3 }))
  assert.equal(final.status, 429)
  assert.equal(final.attempts.length, 3)
  const waits = net2.starts.map((start, i) => i ? start.at - net2.starts[i - 1].at : 0)
  assert.ok(waits[2] >= waits[1] / 2, 'exponential levels')
}

// ---- retirement on consecutive proxy failures, deterministic re-binding ---------------------------
{
  async function scenario () {
    const clock = createVirtualClock()
    const net = createFakeNet(clock, async ({ port, clock }) => {
      await clock.sleep(50)
      if (port === 10002) return { throw: Object.assign(new Error(`connect ECONNREFUSED ${FAKE_IPS.get(port)}:${port} via ${FAKE.host}`), { code: 'ECONNREFUSED' }) }
      return { status: 200, body: 'ok' }
    })
    const pool = await newPool(clock, net, { size: 3, retireAfter: 3, maxAttempts: 6 })
    assert.equal(pool.bindingFor(4), 'dc-10002')
    const results = await clock.run(Promise.all([1, 4, 7, 10, 2, 3].map((showId) => pool.request({ url: `https://nyaa.si/?q=show${showId}`, showId }))))
    return { pool, results, net }
  }
  const { pool, results, net } = await scenario()
  const again = await scenario()
  assert.deepEqual(pool.summary().retired, ['dc-10002'])
  assert.deepEqual(pool.liveLabels, ['dc-10001', 'dc-10003'])
  assert.ok(results.every((result) => result.status === 200), 'shows of a retired egress are served by the others')
  // Homes: id mod 3 -> [dc-10001, dc-10002, dc-10003]; dc-10002's shows go to live[id mod 2] of [dc-10001, dc-10003].
  assert.equal(pool.bindingFor(4), 'dc-10001', 'home dc-10002 retired -> live[4 mod 2]')
  assert.equal(pool.bindingFor(1), 'dc-10003', 'home dc-10002 retired -> live[1 mod 2]')
  assert.equal(pool.bindingFor(7), 'dc-10003', 'home dc-10002 retired -> live[7 mod 2]')
  assert.equal(pool.bindingFor(10), 'dc-10001', 'home dc-10002 retired -> live[10 mod 2]')
  assert.equal(pool.bindingFor(2), 'dc-10003', 'shows on live egresses do not move')
  assert.equal(pool.bindingFor(3), 'dc-10001', 'shows on live egresses do not move')
  assert.deepEqual(results.map((result) => result.egress), ['dc-10003', 'dc-10001', 'dc-10003', 'dc-10001', 'dc-10003', 'dc-10001'])
  assert.deepEqual(results.map((result) => result.egress), again.results.map((result) => result.egress), 'same retirement, same moves')
  assert.equal(net.starts.filter((start) => start.port === 10002).length, 3, 'retired after exactly retireAfter proxy failures')
  const egress2 = pool.summary().egresses.find((egress) => egress.egress === 'dc-10002')
  assert.equal(egress2.proxyFailures, 3)
  await assert.rejects(pool.request({ url: 'https://nyaa.si/', egress: 'dc-10002' }), (error) => error.code === EGRESS_RETIRED)

  // Origin answers (any status) reset the count: 404s and 500s never retire an egress.
  const clock = createVirtualClock()
  let n = 0
  const flaky = createFakeNet(clock, async () => {
    n++
    if (n % 2) return { throw: Object.assign(new Error('Proxy response (502) !== 200 when HTTP Tunneling'), { code: 'UND_ERR_ABORTED' }) }
    return { status: n % 4 ? 404 : 500 }
  })
  const pool3 = await newPool(clock, flaky, { size: 1, retireAfter: 2, maxAttempts: 2 })
  for (let i = 0; i < 6; i++) await clock.run(pool3.request({ url: `https://nyaa.si/view/${i}`, showId: 0 }))
  assert.deepEqual(pool3.liveLabels, ['dc-10001'], 'alternating proxy failure / origin answer never retires')

  // All egresses failing: a typed error, then an exhausted pool.
  const clock4 = createVirtualClock()
  const dead = createFakeNet(clock4, async () => ({ throw: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) }))
  const pool4 = await newPool(clock4, dead, { size: 2, retireAfter: 2, maxAttempts: 3 })
  const failure = await clock4.run(pool4.request({ url: 'https://nyaa.si/', showId: 0 })).catch((error) => error)
  assert.ok(failure instanceof EgressPoolError)
  assert.equal(failure.code, EGRESS_REQUEST_FAILED)
  assert.equal(failure.causeCode, 'ECONNRESET')
  await clock4.run(pool4.request({ url: 'https://nyaa.si/', showId: 1, maxAttempts: 4 })).catch(() => {})
  const exhausted = await clock4.run(pool4.request({ url: 'https://nyaa.si/', showId: 0 })).catch((error) => error)
  assert.equal(exhausted.code, EGRESS_POOL_EXHAUSTED)
}

// ---- traffic meter and its hard cap --------------------------------------------------------------
{
  const clock = createVirtualClock()
  const net = createFakeNet(clock, async () => ({ status: 200, body: 'x'.repeat(4000) }))
  const pool = await newPool(clock, net, { size: 2, trafficCapBytes: 10000 })
  const first = await clock.run(pool.request({ url: 'https://nyaa.si/?q=1', showId: 0 }))
  const second = await clock.run(pool.request({ url: 'https://nyaa.si/?q=2', showId: 1 }))
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  assert.equal(pool.meter.capReached, false)
  await clock.run(pool.request({ url: 'https://nyaa.si/?q=3', showId: 0 }))
  assert.equal(pool.meter.capReached, true)
  const capped = await clock.run(pool.request({ url: 'https://nyaa.si/?q=4', showId: 1 })).catch((error) => error)
  assert.ok(isTrafficCapError(capped))
  assert.equal(capped.code, EGRESS_TRAFFIC_CAP)
  // Queued requests are refused too when the cap is reached while they wait.
  const clock2 = createVirtualClock()
  const net2 = createFakeNet(clock2, async () => ({ status: 200, body: 'y'.repeat(6000) }))
  const pool2 = await newPool(clock2, net2, { size: 1, trafficCapBytes: 10000 })
  const settled = await clock2.run(Promise.allSettled([1, 2, 3, 4].map((q) => pool2.request({ url: `https://nyaa.si/?q=${q}`, showId: 0 }))))
  assert.deepEqual(settled.map((row) => row.status), ['fulfilled', 'fulfilled', 'rejected', 'rejected'])
  assert.ok(settled.slice(2).every((row) => row.reason.code === EGRESS_TRAFFIC_CAP))
  assert.equal(net2.starts.length, 2, 'nothing starts past the cap')
  const meter = pool2.summary().meter
  assert.equal(meter.capRejections, 2)
  assert.equal(meter.byEgress['dc-10001'].bodyWireBytes, 12000)
  assert.equal(meter.totalWireBytes, meter.byHost['nyaa.si'].wireBytes)
  assert.ok(meter.totalWireBytes > 12000, 'request and header bytes are counted too')
}

// ---- redaction: errors, summaries, JSON and inspection never hold secrets or IPs ----------------
{
  const secretsAndIps = [FAKE.username, FAKE.password, FAKE.host, `${FAKE.username}:${FAKE.password}`,
    Buffer.from(`${FAKE.username}:${FAKE.password}`).toString('base64'), `http://${FAKE.host}:10001`, ...FAKE_IPS.values()]
  const assertClean = (text, where) => {
    for (const secret of secretsAndIps) assert.ok(!String(text).includes(secret), `${where} leaks a secret or an IP`)
    assert.ok(!/\b\d{1,3}(?:\.\d{1,3}){3}\b/.test(String(text)), `${where} holds an IP literal`)
  }
  const clock = createVirtualClock()
  const net = createFakeNet(clock, async ({ port }) => ({
    throw: Object.assign(new Error(`connect ECONNREFUSED ${FAKE_IPS.get(port)}:${port} http://${FAKE.username}:${FAKE.password}@${FAKE.host}:${port}`), {
      code: 'ECONNREFUSED', cause: { message: FAKE.password }
    })
  }))
  const pool = await newPool(clock, net, { size: 2, retireAfter: 2, maxAttempts: 2 })
  const error = await clock.run(pool.request({ url: 'https://nyaa.si/?q=leak', showId: 0 })).catch((err) => err)
  assert.equal(error.code, EGRESS_REQUEST_FAILED)
  assert.equal(error.cause, undefined, 'no cause chain')
  for (const [where, text] of [
    ['message', error.message], ['stack', error.stack], ['error JSON', JSON.stringify(error)], ['inspect(error)', util.inspect(error, { depth: 9 })],
    ['summary', JSON.stringify(pool.summary())], ['pool JSON', JSON.stringify(pool)], ['inspect(pool)', util.inspect(pool, { depth: 9 })],
    ['String(pool)', String(Object.keys(pool))]
  ]) assertClean(text, where)
  const redact = createRedactor(FAKE)
  const dirty = `GET via http://${FAKE.username}:${FAKE.password}@${FAKE.host}:10003 from 198.51.100.7 and 2001:db8::1 token ${Buffer.from(`${FAKE.username}:${FAKE.password}`).toString('base64')}`
  assertClean(redact.redact(dirty), 'redact()')
  assert.ok(!redact.redact(dirty).includes('2001:db8::1'))
  assert.throws(() => redact.assertRedacted(dirty), (err) => err.code === 'EGRESS_SECRET_LEAK' && !err.message.includes(FAKE.password) && !err.message.includes('198.51'))
  assert.equal(redact.assertRedacted('dc-10003 nyaa.si 429'), 'dc-10003 nyaa.si 429')
  // Bad credentials files: a typed error that never quotes the file.
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-pool-selftest-'))
  const bad = path.join(dir, 'credentials-dc.json')
  fs.writeFileSync(bad, `{"username":"${FAKE.username}","password":"${FAKE.password}",`)
  const loadError = await createEgressPool({ credentialsPath: bad, requestImpl: net.requestImpl, dispatcherFactory: net.dispatcherFactory }).catch((err) => err)
  assert.equal(loadError.code, EGRESS_CREDENTIALS_INVALID)
  assertClean(loadError.message + loadError.stack, 'credentials parse error')
  fs.writeFileSync(bad, JSON.stringify({ username: FAKE.username, password: FAKE.password }))
  const shapeError = await createEgressPool({ credentialsPath: bad, requestImpl: net.requestImpl, dispatcherFactory: net.dispatcherFactory }).catch((err) => err)
  assert.equal(shapeError.code, EGRESS_CREDENTIALS_INVALID)
  assertClean(shapeError.message, 'credentials shape error')
  fs.rmSync(dir, { recursive: true, force: true })
  // The pool never uses the rotating port and never leaves the fixed range.
  await assert.rejects(createEgressPool({ credentials: FAKE, size: 10, firstPort: 10095, requestImpl: net.requestImpl, dispatcherFactory: net.dispatcherFactory }), /fixed-IP range/)
  await assert.rejects(createEgressPool({ credentials: { ...FAKE, stickyPorts: { first: 10000, last: 10100 } }, size: 2, firstPort: 10000, requestImpl: net.requestImpl, dispatcherFactory: net.dispatcherFactory }), /rotating port/)
  const defaults = await createEgressPool({ credentials: FAKE, requestImpl: net.requestImpl, dispatcherFactory: net.dispatcherFactory })
  assert.deepEqual(defaults.labels, Array.from({ length: 10 }, (_, i) => `dc-${10001 + i}`), 'default K=10 from the first fixed port')
  await pool.close()
  assert.ok(net.dispatchers.every((dispatcher) => dispatcher.closed))
}

// ---- nyaa.si and sukebei.nyaa.si are ONE operator: one lane per egress; starts are reported at the wire ----
{
  const clock = createVirtualClock()
  const net = createFakeNet(clock, async ({ clock, n }) => { await latency(clock, n); return { status: 200, body: 'ok' } })
  const pool = await newPool(clock, net, { size: 1 })
  const reported = []
  const jobs = []
  for (let q = 0; q < 12; q++) {
    const host = q % 2 ? 'sukebei.nyaa.si' : 'nyaa.si'
    jobs.push(pool.request({ url: `https://${host}/?q=${q}`, showId: 0, onStart: () => reported.push(clock.now()) }))
  }
  await clock.run(Promise.all(jobs))
  const starts = net.starts.map((start) => start.at)
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 600, `nyaa+sukebei on one egress: starts ${starts[i] - starts[i - 1]} ms apart`)
  const lanes = pool.summary().egresses[0].hosts
  assert.ok(lanes.nyaa.maxInFlightSeen <= 2, 'both hosts together never exceed 2 in flight on the IP')
  assert.equal(lanes['sukebei.nyaa.si'], undefined, 'no separate sukebei lane')
  // onStart fires when the lane lets the wire attempt begin (not when the request was handed over).
  assert.deepEqual(reported, starts, 'each start is reported at its wire start')
  assert.ok(reported.at(-1) - reported[0] >= 11 * 600)
}

// ---- size limits: per request, and on the decoded body (a decompression bomb never expands) ---------
{
  const clock = createVirtualClock()
  const bomb = zlib.gzipSync(Buffer.alloc(64 * 1024 * 1024))
  assert.ok(bomb.length < 1024 * 1024, 'a small wire body')
  const net = createFakeNet(clock, async ({ url }) => {
    if (url.includes('bomb')) return { status: 200, headers: { 'content-encoding': 'gzip' }, body: bomb }
    if (url.includes('big')) return { status: 200, body: Buffer.alloc(3000, 0x61) }
    return { status: 200, body: 'small' }
  })
  const pool = await newPool(clock, net, { size: 1, maxResponseBytes: 16 * 1024 * 1024 })
  const before = process.memoryUsage().rss
  const bombError = await clock.run(pool.request({ url: 'https://nyaa.si/?q=bomb', showId: 0 })).catch((error) => error)
  assert.equal(bombError.code, 'EGRESS_RESPONSE_TOO_LARGE')
  assert.match(bombError.message, /response_too_large/)
  assert.ok(process.memoryUsage().rss - before < 48 * 1024 * 1024, 'the 64 MB body was never decoded in full')
  assert.equal(net.starts.filter((start) => start.url.includes('bomb')).length, 1, 'too large is final: not retried')
  const bigError = await clock.run(pool.request({ url: 'https://nyaa.si/?q=big', showId: 0, maxResponseBytes: 1000 })).catch((error) => error)
  assert.equal(bigError.code, 'EGRESS_RESPONSE_TOO_LARGE', 'the request\'s own limit applies at the wire')
  const small = await clock.run(pool.request({ url: 'https://nyaa.si/?q=small', showId: 0, maxResponseBytes: 1000 }))
  assert.equal(small.body.toString(), 'small')
}

console.log('Egress pool selftest passed: per-egress nyaa/sukebei 2 in flight + 600 ms gap and AT bucket across 108 concurrent requests, nyaa+sukebei one lane per IP with wire-start reports, size limits (per request, decoded body), not-routed hosts, gzip metering, Retry-After and deterministic jittered backoff per lane, retirement and pure re-binding, traffic cap typed errors, redaction of errors/summary/JSON/inspect.')
