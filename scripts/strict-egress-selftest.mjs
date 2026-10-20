/**
 * The strict benchmark's egress pool wiring (SPEC-CONCURRENCY.md C2), with no network: a fake
 * origin stands behind the pool (`requestImpl`) and fake credentials stand in for the real ones.
 * Covers: the legacy show -> egress binding and (speed pass S1) any free IP serving the next pooled
 * request, the one the pacer can start soonest; per-egress politeness through the transport
 * and the run's pacer (nyaa 2 in flight, 600 ms between starts on EACH egress); a Retry-After that
 * pauses one egress only; identical answers and store keys over K=1 and K=3; the cross-run torrent
 * store (by expected info hash and by an immutable nyaa URL; a body of another hash is never kept);
 * the traffic cap as a clean, resumable stop (the row deferred, no new show); a retired egress whose
 * show moves deterministically; no credential in any summary or trace; and the whole SeaDex
 * listing answering each show's request exactly as a per-show answer would. Speed pass: the next free
 * port block per run (S3), the adaptive active-IP count (S4), child-process ledgers (S2) and the
 * polite caps of direct hosts (S5).
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/strict-egress-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import bencode from 'bencode'

const { createStrictEgress, createStrictTorrentCache, readEgressTraffic, STRICT_EGRESS_STOP } = await import('../.local/scripts/strict-egress.mjs')
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
const { torrentInfoHashes } = await import('../.local/scripts/torrent-store.mjs')
const { createSeadexDatabase, createTransportSeadexDatabase, seadexShowRequestAnilistId, seadexDatabasePageUrl } = await import('../.local/scripts/strict-seadex-database.mjs')
const { createHostPacer, STRICT_EGRESS_HOST_PACING, egressScheduleGroup } = await import('./strict-host-pacing.mjs')
const { openResponseStore } = await import('./strict-response-store.mjs')
const { servedRequestIssue: requestIssue, servedRetryPolicy, storedAnswerIssue } = await import('./strict-transport-v11.mjs')
const { spawnSync } = await import('node:child_process')
const servedRequestIssue = (record) => requestIssue(record, { policy: servedRetryPolicy(FAST_POLICY) })
const { seadexTorrentsFromResponse } = await import('../common/modules/anime/seadex.js')

const FAKE = Object.freeze({ host: 'proxy-host.fake.invalid', username: 'fake-user-q7', password: 'fake-pass-z9', stickyPorts: { first: 10001, last: 10100 } })
const FAST_POLICY = { baseDelayMs: 5, maxDelayMs: 20 }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'strict-egress-'))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const torrentOf = (name) => Buffer.from(bencode.encode({ announce: 'http://tracker.invalid/announce',
  info: { name, length: 1234, 'piece length': 16384, pieces: Buffer.alloc(20, name.length) } }))

/** The fake origin behind the pool: answers per URL, records every wire attempt per egress. */
function fakeOrigin ({ latency = () => 30, failFor = () => null } = {}) {
  const calls = []
  const inFlight = new Map()
  const torrents = new Map([['77', torrentOf('show-77.mkv')], ['78', torrentOf('show-78.mkv')]])
  async function requestImpl (url, { dispatcher, method, headers, signal }) {
    const label = dispatcher.label
    const startedAt = Date.now()
    const now = (inFlight.get(label) || 0) + 1
    inFlight.set(label, now)
    calls.push({ url, label, startedAt, inFlight: now, headers })
    try {
      const failure = failFor(url, label, calls)
      if (failure === 'proxy') throw Object.assign(new Error(`connect ECONNREFUSED ${FAKE.host}:10001 user ${FAKE.username}`), { code: 'ECONNREFUSED' })
      await sleep(latency(url))
      if (signal?.aborted) throw signal.reason
      let status = 200
      let body
      let type = 'text/html'
      const extra = {}
      const parsed = new URL(url)
      if (failure === '429') { status = 429; body = Buffer.from('slow down'); extra['retry-after'] = '1' } else if (parsed.pathname.startsWith('/view/')) body = Buffer.from(`<html><title>${parsed.pathname}</title></html>`)
      else if (parsed.pathname.startsWith('/download/')) {
        body = torrents.get(parsed.pathname.split('/')[2].replace('.torrent', ''))
        type = 'application/x-bittorrent'
        if (!body) { status = 404; body = Buffer.from('Not Found') }
      } else body = Buffer.from('[]')
      const gzip = String(headers['accept-encoding'] || '').includes('gzip')
      const wire = gzip ? zlib.gzipSync(body) : body
      return {
        statusCode: status,
        headers: { 'content-type': type, 'content-length': String(wire.length), ...(gzip ? { 'content-encoding': 'gzip' } : {}), ...extra },
        body: (async function * () { yield wire })()
      }
    } finally {
      inFlight.set(label, inFlight.get(label) - 1)
    }
  }
  return { requestImpl, calls, torrents }
}

const directCalls = []
const directFetch = async (input) => {
  directCalls.push(String(input?.url || input))
  return new Response('direct', { status: 200 })
}

async function openEgress (origin, extra = {}) {
  return createStrictEgress({ kind: 'decodo-dc', size: 3, credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: directFetch, attemptTimeoutMs: 5000, ...extra })
}

function showTransport ({ egress, id, store, pacer, torrentCache = null, seadexDatabase = null, now = null }) {
  return createStrictAutoGrabTransport({ deterministic: true, fetchImpl: directFetch, rawFetchImpl: directFetch,
    servedRetryPolicy: FAST_POLICY, responseStore: store, hostPacer: pacer, ...(now ? { now } : {}),
    ...(egress ? { egress: egress.forShow(id) } : {}), ...(torrentCache ? { torrentCache } : {}), ...(seadexDatabase ? { seadexDatabase } : {}) })
}

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`ok ${name}`)
}

await ok('a show is bound to `ports[id mod K]`; only nyaa, sukebei and the AT feed are routed', async () => {
  const egress = await openEgress(fakeOrigin())
  assert.deepEqual(egress.labels, ['dc-10001', 'dc-10002', 'dc-10003'])
  assert.equal(egress.forShow(7).route('nyaa.si'), 'dc-10002')
  assert.equal(egress.forShow(9).route('sukebei.nyaa.si'), 'dc-10001')
  assert.equal(egress.forShow(5).route('feed.animetosho.net'), 'dc-10003')
  for (const host of ['releases.moe', 'api.ani.zip', 'storage.animetosho.org', 'tracker.opentrackr.org', 'api.tsukihime.org']) {
    assert.equal(egress.forShow(5).route(host), null, host)
  }
  assert.equal(egressScheduleGroup('nyaa.si', STRICT_EGRESS_HOST_PACING, 'dc-10003'), 'nyaa@dc-10003')
  assert.equal(egressScheduleGroup('releases.moe', STRICT_EGRESS_HOST_PACING, 'dc-10003'), 'host:releases.moe')
  await egress.close()
})

/**
 * Six shows at once, three nyaa views each, through K egresses; returns what the run stored.
 * `clockOffset(id)`: the ms a show's transport records ahead of (or behind) the pacer's clock.
 */
async function sixShows (size, label, { clockOffset = null, latency = () => 40 + Math.floor(Math.random() * 120) } = {}) {
  const origin = fakeOrigin({ latency })
  const egress = await openEgress(origin, { size })
  const store = openResponseStore({ dir: path.join(tmp, label), lane: 'main' })
  const pacer = createHostPacer(STRICT_EGRESS_HOST_PACING)
  const results = await Promise.all([1, 2, 3, 4, 5, 6].map(async (id) => {
    const offset = clockOffset ? clockOffset(id) : 0
    const transport = showTransport({ egress, id, store, pacer, ...(offset ? { now: () => Date.now() + offset } : {}) })
    transport.takeOutOfRunTrace({ rowStart: true, rowId: id })
    const bodies = []
    for (const view of [1, 2, 3]) {
      const response = await transport.fetchPostCascadeVerification(`https://nyaa.si/view/${id * 10 + view}`, { headers: { 'User-Agent': 'selftest' } })
      bodies.push(await response.text())
    }
    return { id, bodies, log: transport.takeOutOfRunTrace() }
  }))
  await egress.close()
  return { origin, egress, results, store }
}

await ok('each egress carries the laptop\'s nyaa politeness: <= 2 in flight, >= 600 ms between starts, per IP', async () => {
  const before = directCalls.length
  const { origin, egress, results } = await sixShows(3, 'k3')
  assert.equal(directCalls.length, before, 'nothing pooled went direct')
  assert.equal(origin.calls.length, 18)
  // S1: any free IP serves the next pooled request (the one whose schedule starts it soonest); each IP
  // still carries exactly the laptop's politeness, and every IP takes a share.
  for (const label of egress.labels) {
    const starts = origin.calls.filter(call => call.label === label).map(call => call.startedAt).sort((a, b) => a - b)
    assert.ok(starts.length >= 1, `${label} serves requests`)
    for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 590, `${label} gap ${starts[i] - starts[i - 1]} ms`)
    assert.ok(Math.max(...origin.calls.filter(call => call.label === label).map(call => call.inFlight)) <= 2, `${label} in flight`)
  }
  for (const { id, bodies, log } of results) {
    assert.deepEqual(bodies, [1, 2, 3].map(view => `<html><title>/view/${id * 10 + view}</title></html>`), 'gzip is decoded')
    for (const record of log.requests) {
      assert.ok(egress.labels.includes(record.egress), `${record.egress} is one of the pool's IPs`)
      assert.equal(servedRequestIssue(record), null)
    }
  }
  for (const call of origin.calls) assert.match(String(call.headers['accept-encoding']), /gzip/)
  const summary = egress.summary()
  for (const row of summary.egresses) {
    assert.equal(row.hosts.nyaa.maxInFlightSeen <= 2, true)
    assert.ok(row.hosts.nyaa.minStartGapSeenMs >= 590)
  }
})

await ok('per egress, the trace\'s own recorded starts keep >= 600 ms and <= 2 in flight when shows record a few ms off the pacer', async () => {
  // Two shows share each IP (id mod 3); one records 30 ms ahead of the pacer's clock, the other 30 ms behind it. The
  // grant's `notBefore` is in the recorded clock per schedule group (nyaa@dc-x), so the politeness gate, which reads the
  // trace's startedAt/finishedAt per egress, sees the exact gap and bound. Latency > 2 gaps: the bound holds the third.
  const { egress, results } = await sixShows(3, 'k3-recorded-clock', { clockOffset: id => id <= 3 ? 30 : -30, latency: () => 1300 })
  const perEgress = new Map()
  for (const { log } of results) {
    for (const record of log.requests) {
      for (const attempt of record.attempts) {
        if (!perEgress.has(record.egress)) perEgress.set(record.egress, [])
        perEgress.get(record.egress).push({ start: Date.parse(attempt.startedAt), end: Date.parse(attempt.finishedAt) })
      }
    }
  }
  assert.deepEqual([...perEgress.keys()].sort(), egress.labels)
  for (const [label, attempts] of perEgress) {
    assert.equal(attempts.length, 6, label)
    const starts = attempts.map(a => a.start).sort((a, b) => a - b)
    const gaps = starts.slice(1).map((at, i) => at - starts[i])
    assert.ok(gaps.every(gap => gap >= 600), `${label} recorded start gaps ${gaps.join(',')}`)
    const events = attempts.flatMap(a => [[a.start, 1], [a.end, -1]]).sort((x, y) => x[0] - y[0] || x[1] - y[1])
    let current = 0
    let peak = 0
    for (const [, delta] of events) { current += delta; peak = Math.max(peak, current) }
    assert.ok(peak <= 2, `${label} recorded in flight ${peak}`)
  }
})

await ok('K=1 and K=3 store the same answers under the same keys (an egress never changes an answer)', async () => {
  const k1 = await sixShows(1, 'k1')
  const k3b = await sixShows(3, 'k3b')
  assert.deepEqual(k1.results.map(row => row.bodies), k3b.results.map(row => row.bodies))
  const keys = (row) => row.log.requests.map(record => [record.store.key, record.store.bodySha256])
  assert.deepEqual(k1.results.map(keys), k3b.results.map(keys))
  assert.deepEqual(new Set(k1.results.flatMap(row => row.log.requests.map(record => record.egress))), new Set(['dc-10001']))
})

await ok('a Retry-After on one egress pauses that egress only', async () => {
  let throttled = false
  const origin = fakeOrigin({ failFor: (url, label) => (!throttled && label === 'dc-10001' && (throttled = true)) ? '429' : null })
  const egress = await openEgress(origin)
  const store = openResponseStore({ dir: path.join(tmp, 'retry-after'), lane: 'main' })
  const pacer = createHostPacer(STRICT_EGRESS_HOST_PACING)
  const transport = showTransport({ egress, id: 3, store, pacer })
  transport.takeOutOfRunTrace({ rowStart: true, rowId: 3 })
  const response = await transport.fetchPostCascadeVerification('https://nyaa.si/view/300')
  assert.equal(response.status, 200)
  const stats = pacer.stats()
  assert.ok(stats['nyaa@dc-10001'].pausedUntil != null, 'dc-10001 paused')
  const other = showTransport({ egress, id: 4, store, pacer })
  other.takeOutOfRunTrace({ rowStart: true, rowId: 4 })
  await other.fetchPostCascadeVerification('https://nyaa.si/view/400')
  assert.equal(pacer.stats()['nyaa@dc-10002'].pausedUntil, null, 'dc-10002 is not paused')
  const record = transport.takeOutOfRunTrace().requests[0]
  assert.equal(record.attempts.length, 2)
  assert.equal(record.attempts[0].status, 429)
  // S1: the retry went out on another, free IP; each attempt's own label is kept (the politeness gate's input).
  assert.deepEqual(record.egressAttempts, ['dc-10001', 'dc-10002'])
  assert.equal(record.egress, 'dc-10002')
  assert.equal(servedRequestIssue(record), null)
  await egress.close()
})

await ok('a nyaa .torrent crosses the pool once across runs; the store serves exactly what the URL served', async () => {
  const origin = fakeOrigin()
  const torrentCache = createStrictTorrentCache({ root: path.join(tmp, 'torrent-store') })
  const hash77 = torrentInfoHashes(origin.torrents.get('77')).v1
  const runA = await openEgress(origin)
  const a = showTransport({ egress: runA, id: 11, store: openResponseStore({ dir: path.join(tmp, 'run-a'), lane: 'main' }),
    pacer: createHostPacer(STRICT_EGRESS_HOST_PACING), torrentCache })
  a.takeOutOfRunTrace({ rowStart: true, rowId: 11 })
  const first = Buffer.from(await (await a.fetchPostCascadeVerification('https://nyaa.si/download/77.torrent')).arrayBuffer())
  assert.deepEqual(first, origin.torrents.get('77'))
  // Not an immutable torrent URL: never kept, never served from the store.
  assert.equal(torrentCache.candidate('https://storage.animetosho.org/torrents/x/1.torrent'), false)
  assert.equal(torrentCache.candidate('https://nyaa.si/view/77'), false)
  const poolCalls = origin.calls.length
  // Another run (its own response store): served from the torrent store, no pool traffic.
  const runB = await openEgress(origin)
  const b = showTransport({ egress: runB, id: 12, store: openResponseStore({ dir: path.join(tmp, 'run-b'), lane: 'main' }),
    pacer: createHostPacer(STRICT_EGRESS_HOST_PACING), torrentCache })
  b.takeOutOfRunTrace({ rowStart: true, rowId: 12 })
  const again = Buffer.from(await (await b.fetchPostCascadeVerification('https://nyaa.si/download/77.torrent')).arrayBuffer())
  assert.deepEqual(again, first)
  assert.equal(origin.calls.length, poolCalls, 'no second trip through the pool')
  const recordB = b.takeOutOfRunTrace().requests[0]
  assert.equal(recordB.torrentStore.infoHash, hash77)
  assert.equal(recordB.egress, undefined, 'no egress carried it')
  assert.equal(servedRequestIssue(recordB), null)
  // A stored file that no longer hashes to its key is never served: the network is asked again.
  const file = path.join(tmp, 'torrent-store', 'v1', hash77.slice(0, 2), `${hash77}.torrent`)
  fs.writeFileSync(file, Buffer.concat([first.subarray(0, first.length - 2), Buffer.from('xe')]))
  const c = showTransport({ egress: runB, id: 13, store: openResponseStore({ dir: path.join(tmp, 'run-c'), lane: 'main' }),
    pacer: createHostPacer(STRICT_EGRESS_HOST_PACING), torrentCache })
  c.takeOutOfRunTrace({ rowStart: true, rowId: 13 })
  const repaired = Buffer.from(await (await c.fetchPostCascadeVerification('https://nyaa.si/download/77.torrent')).arrayBuffer())
  assert.deepEqual(repaired, first)
  assert.equal(origin.calls.length, poolCalls + 1)
  await runA.close(); await runB.close()
})

await ok('the traffic cap stops the run cleanly: the request ends unserved, its row is deferred, no show starts', async () => {
  const origin = fakeOrigin()
  const egress = await openEgress(origin, { trafficCapBytes: 200 })
  const stops = []
  egress.onStop(stop => stops.push(stop.code))
  const store = openResponseStore({ dir: path.join(tmp, 'cap'), lane: 'main' })
  const transport = showTransport({ egress, id: 21, store, pacer: createHostPacer(STRICT_EGRESS_HOST_PACING) })
  transport.takeOutOfRunTrace({ rowStart: true, rowId: 21 })
  await transport.fetchPostCascadeVerification('https://nyaa.si/view/2101')
  await assert.rejects(transport.fetchPostCascadeVerification('https://nyaa.si/view/2102'),
    (error) => error.code === 'STRICT_REQUEST_DEFERRED' && error.egressStop === 'EGRESS_TRAFFIC_CAP')
  const log = transport.takeOutOfRunTrace()
  assert.deepEqual(log.deferred, { requestId: 2, host: 'nyaa.si', reason: 'egress_egress_traffic_cap' })
  assert.equal(log.requests[1].egressStop, 'EGRESS_TRAFFIC_CAP')
  assert.equal(servedRequestIssue(log.requests[1]), null)
  assert.deepEqual(stops, ['EGRESS_TRAFFIC_CAP'])
  assert.equal(egress.stopped.code, 'EGRESS_TRAFFIC_CAP')
  assert.throws(() => egress.forShow(99).route('nyaa.si'), error => error.code === STRICT_EGRESS_STOP)
  assert.throws(() => egress.forShow(99).choices('nyaa.si'), error => error.code === STRICT_EGRESS_STOP)
  assert.equal(egress.forShow(99).choices('releases.moe'), null, 'a direct host has no egress choice')
  assert.equal(egress.forShow(99).route('releases.moe'), null, 'direct hosts are unaffected')
  // A resumed pass whose earlier passes used the cap up starts stopped.
  const resumed = await openEgress(origin, { trafficCapBytes: 200, trafficUsedBytes: 200 })
  assert.equal(resumed.stopped.code, 'EGRESS_TRAFFIC_CAP')
  assert.ok(egress.summary().meter.totalWireBytes >= 200)
  await egress.close(); await resumed.close()
})

await ok('an egress that keeps failing at the proxy is retired; its show moves deterministically and is still served', async () => {
  const origin = fakeOrigin({ failFor: (_url, label) => label === 'dc-10001' ? 'proxy' : null })
  const egress = await openEgress(origin, { retireAfter: 1 })
  const transport = showTransport({ egress, id: 3, store: openResponseStore({ dir: path.join(tmp, 'retire'), lane: 'main' }),
    pacer: createHostPacer(STRICT_EGRESS_HOST_PACING) })
  transport.takeOutOfRunTrace({ rowStart: true, rowId: 3 })
  const response = await transport.fetchPostCascadeVerification('https://nyaa.si/view/31')
  assert.equal(await response.text(), '<html><title>/view/31</title></html>')
  const record = transport.takeOutOfRunTrace().requests[0]
  assert.equal(record.attempts.length, 2)
  assert.match(record.attempts[0].error, /^egress_failed:EGRESS_REQUEST_FAILED:ECONNREFUSED$/)
  assert.equal(record.egress, 'dc-10002', 'the retry goes out through the first live egress that is free (S1)')
  assert.equal(servedRequestIssue(record), null)
  const summary = egress.summary()
  assert.deepEqual(summary.retired, ['dc-10001'])
  // No credential, proxy host or address in anything the run keeps.
  for (const text of [JSON.stringify(summary), JSON.stringify(record)]) {
    for (const secret of [FAKE.host, FAKE.username, FAKE.password]) assert.ok(!text.includes(secret), 'secret leaked')
  }
  await egress.close()
})

await ok('--egress-pool simulated refuses to run outside the fake-network harness', async () => {
  await assert.rejects(createStrictEgress({ kind: 'simulated', size: 2, rawFetch: directFetch }), /only inside the fake-network harness/)
  await assert.rejects(createStrictEgress({ kind: 'socks', size: 2, rawFetch: directFetch }), /--egress-pool must be one of/)
})

await ok('the whole SeaDex listing answers each show exactly as its own per-show answer would', async () => {
  const trs = (hash) => [{ infoHash: hash, isBest: true, releaseGroup: 'G', dualAudio: false, tracker: 'Nyaa', url: 'https://nyaa.si/view/1', created: '2024-01-01', files: [{ name: 'a.mkv', length: 5 }] }]
  const a = { id: 'a', alID: 5, incomplete: false, expand: { trs: trs('1'.repeat(40)) } }
  const b = { id: 'b', alID: 6, incomplete: false, expand: { trs: trs('2'.repeat(40)) } }
  const c = { id: 'c', alID: 5, incomplete: false, expand: { trs: trs('3'.repeat(40)) } }
  const pages = {
    [seadexDatabasePageUrl(1)]: { page: 1, perPage: 500, totalItems: 3, totalPages: 2, items: [a, b] },
    [seadexDatabasePageUrl(2)]: { page: 2, perPage: 500, totalItems: 3, totalPages: 2, items: [b, c] }
  }
  const fetched = []
  const database = createSeadexDatabase({ fetchPage: async (url) => { fetched.push(url); return Buffer.from(JSON.stringify(pages[url])) } })
  const showUrl = id => `https://releases.moe/api/collections/entries/records?expand=trs&filter=alID=${id}&perPage=50`
  assert.equal(seadexShowRequestAnilistId(showUrl(5)), 5)
  assert.equal(seadexShowRequestAnilistId(`${showUrl(5)}&sort=id`), null)
  const perShow = { page: 1, perPage: 50, totalItems: 2, totalPages: 1, items: [a, c] }
  const synthesised = JSON.parse(Buffer.from(await database.responseFor(showUrl(5))).toString('utf8'))
  assert.deepEqual(seadexTorrentsFromResponse(synthesised, 5), seadexTorrentsFromResponse(perShow, 5))
  assert.deepEqual(seadexTorrentsFromResponse(JSON.parse(Buffer.from(await database.responseFor(showUrl(7))).toString('utf8')), 7), [])
  assert.deepEqual(fetched, [seadexDatabasePageUrl(1), seadexDatabasePageUrl(2)], 'the listing is fetched once')
  // Through the transport: the show's request is recorded once, answered without the network.
  const before = directCalls.length
  const transport = showTransport({ id: 5, store: openResponseStore({ dir: path.join(tmp, 'seadex'), lane: 'main' }), pacer: createHostPacer(), seadexDatabase: database })
  transport.beginRun({ runId: 'seadex-run' })
  const response = await transport.globalFetch(showUrl(5), { method: 'GET', headers: { Accept: 'application/json' } })
  assert.deepEqual(seadexTorrentsFromResponse(await response.json(), 5), seadexTorrentsFromResponse(perShow, 5))
  const trace = await transport.endRun('seadex-run')
  assert.equal(directCalls.length, before)
  const record = trace.requests[0]
  assert.equal(record.runtimeInput.kind, 'seadex_api')
  assert.equal(record.sourceValidation.valid, true)
  assert.deepEqual(record.seadexDatabase, { version: 'strict-seadex-database-v1' })
  assert.equal(servedRequestIssue(record), null)
})

// ---------------------------------------------------------------- fix pass (review of 50f40783)

const showUrl = id => `https://releases.moe/api/collections/entries/records?expand=trs&filter=alID=${id}&perPage=50`
/** A show transport with its own served policy (patience in ms) over a shared store and pacer. */
function policyTransport ({ policy, store, pacer, fetchImpl = directFetch, ...extra }) {
  return createStrictAutoGrabTransport({ deterministic: true, fetchImpl, rawFetchImpl: fetchImpl, servedRetryPolicy: policy,
    responseStore: store, hostPacer: pacer, ...extra })
}
/** An origin behind the pool scripted per (egress label, url, attempt number). */
function scriptedPool (script) {
  const calls = []
  const requestImpl = async (url, { dispatcher, headers }) => {
    const label = dispatcher.label
    const n = calls.filter(call => call.url === url).length + 1
    calls.push({ url, label, at: Date.now(), headers })
    await sleep(15)
    const answer = script({ url, label, n }) || { status: 200, body: 'ok' }
    const body = Buffer.isBuffer(answer.body) ? answer.body : Buffer.from(String(answer.body ?? ''))
    return { statusCode: answer.status ?? 200, headers: { 'content-type': 'text/html', ...(answer.headers || {}) }, body: (async function * () { yield body })() }
  }
  return { requestImpl, calls }
}

await ok('a SeaDex listing load out of patience fails only itself: a later show loads the listing again once releases.moe is back', async () => {
  let healthy = false
  const page = { page: 1, perPage: 500, totalItems: 1, totalPages: 1, items: [{ id: 'a', alID: 5, incomplete: false, expand: { trs: [] } }] }
  const asked = []
  const origin = async (input) => {
    asked.push(healthy)
    return healthy
      ? new Response(JSON.stringify(page), { status: 200, headers: { 'content-type': 'application/json' } })
      : new Response('down', { status: 503 })
  }
  const store = openResponseStore({ dir: path.join(tmp, 'seadex-outage'), lane: 'main' })
  const pacer = createHostPacer()
  const loads = []
  // The listing's patience (150 ms) is far shorter than the outage: every load during it fails.
  const database = createTransportSeadexDatabase({
    newTransport: () => policyTransport({ policy: { baseDelayMs: 5, maxDelayMs: 20, patienceMs: 150 }, store, pacer, fetchImpl: origin }),
    onLoad: load => loads.push(load)
  })
  const show = async (runId) => {
    const transport = policyTransport({ policy: { baseDelayMs: 5, maxDelayMs: 50, patienceMs: 1200 }, store, pacer, fetchImpl: origin, seadexDatabase: database })
    transport.beginRun({ runId })
    let outcome
    try { outcome = (await transport.globalFetch(showUrl(5), { method: 'GET' })).status } catch (error) { outcome = error?.code }
    return { outcome, trace: await transport.endRun(runId) }
  }
  const during = await show('seadex-outage-a')
  assert.equal(during.outcome, 'STRICT_REQUEST_DEFERRED', 'the show asking during the outage is deferred')
  assert.ok(loads.length >= 2 && loads.every(load => !load.ok), 'each of its retries started a new load')
  assert.ok(loads.every(load => load.trace.deferred?.reason === 'patience_exhausted'), 'each failed load deferred only its own log')
  healthy = true
  const after = await show('seadex-outage-b')
  assert.equal(after.outcome, 200, 'a show after the recovery is served (before the fix: run_deferred forever)')
  assert.equal(loads.at(-1).ok, true)
  assert.equal(loads.at(-1).trace.deferred, null)
  assert.equal(after.trace.requests[0].attempts.at(-1).ok, true)
  assert.equal(database.summary().failedLoads, loads.length - 1)
})

await ok('a row-scoped (fresh) request never waits on another show\'s claim of the same URL; a claim wait never spends patience', async () => {
  async function scenario (withOther, url, label) {
    let firstOnB = true
    const origin = scriptedPool(({ label: egressLabel }) => {
      if (egressLabel === 'dc-10001') return { status: 503, body: 'busy' } // show 2's IP: throttled throughout
      if (firstOnB) { firstOnB = false; return { status: 429, body: 'slow', headers: { 'retry-after': '1' } } } // show 3's IP: one 429
      return { status: 200, body: '<html>view</html>' }
    })
    // S1: a show is no longer bound to an IP, so each show here gets a one-IP pool of its own (show 2 on
    // dc-10001, throttled throughout; show 3 on dc-10002), sharing the run's pacer, store and claims.
    const open = (firstPort) => createStrictEgress({ kind: 'decodo-dc', size: 1, firstPort, credentials: FAKE, requestImpl: origin.requestImpl,
      dispatcherFactory: ({ label: dispatcherLabel }) => ({ label: dispatcherLabel }), rawFetch: directFetch, attemptTimeoutMs: 5000 })
    const egresses = { 2: await open(10001), 3: await open(10002) }
    const egress = { close: async () => { for (const pool of Object.values(egresses)) await pool.close() } }
    const store = openResponseStore({ dir: path.join(tmp, label), lane: 'main' })
    const pacer = createHostPacer(STRICT_EGRESS_HOST_PACING)
    const storeInflight = new Map()
    const run = async (id) => {
      const transport = policyTransport({ policy: { baseDelayMs: 50, maxDelayMs: 200, patienceMs: 2500 }, store, pacer, storeInflight, egress: egresses[id].forShow(id) })
      transport.takeOutOfRunTrace({ rowStart: true, rowId: String(id) })
      let outcome
      try { outcome = (await transport.fetchPostCascadeVerification(url)).status } catch (error) { outcome = error?.code }
      return { id, outcome, record: transport.takeOutOfRunTrace().requests[0] }
    }
    const other = withOther ? run(2) : null
    await sleep(50)
    const b = await run(3)
    const a = other ? await other : null
    await egress.close()
    return { a, b }
  }
  // Fresh (a nyaa view: row-scoped): B never waits for A.
  const freshSerial = await scenario(false, 'https://nyaa.si/view/4242', 'claim-fresh-serial')
  const freshShared = await scenario(true, 'https://nyaa.si/view/4242', 'claim-fresh-shared')
  assert.equal(freshSerial.b.outcome, 200)
  assert.equal(freshShared.b.outcome, 200, 'B is served exactly as serially (before the fix: deferred on A\'s claim)')
  assert.equal(freshShared.a.outcome, 'STRICT_REQUEST_DEFERRED', 'A is deferred by its own IP')
  assert.ok(Date.parse(freshShared.b.record.attempts[0].startedAt) - Date.parse(freshShared.b.record.startedAt) < 1000, 'B asked at once')
  // Not fresh (a search answer, shared by every row): B waits for A's claim, then asks itself with its own full patience.
  const sharedKey = await scenario(true, 'https://nyaa.si/?page=rss&q=claim', 'claim-shared-key')
  assert.equal(sharedKey.a.outcome, 'STRICT_REQUEST_DEFERRED')
  assert.equal(sharedKey.b.outcome, 200, 'the wait on A\'s claim is not B\'s patience')
  assert.equal(sharedKey.b.record.deferred, undefined)
  assert.ok(Date.parse(sharedKey.b.record.attempts[0].startedAt) - Date.parse(sharedKey.b.record.startedAt) >= 2000, 'B did wait on A\'s claim')
})

await ok('a torrent-store answer keeps its own provenance (store.from torrent-store) and passes the report\'s binding checks', async () => {
  const torrent = torrentOf('provenance.mkv')
  let deleted = false
  const origin = async () => deleted ? new Response('Not Found', { status: 404 }) : new Response(torrent, { status: 200, headers: { 'content-type': 'application/x-bittorrent' } })
  const torrentCache = createStrictTorrentCache({ root: path.join(tmp, 'torrent-store-provenance') })
  const fetchOnce = async (label) => {
    const transport = policyTransport({ policy: FAST_POLICY, store: openResponseStore({ dir: path.join(tmp, label), lane: 'main' }), pacer: createHostPacer(), fetchImpl: origin, torrentCache })
    transport.takeOutOfRunTrace({ rowStart: true, rowId: '1' })
    const response = await transport.fetchPostCascadeVerification('https://nyaa.si/download/4321.torrent')
    const log = transport.takeOutOfRunTrace()
    return { status: response.status, record: log.requests[0], log }
  }
  const first = await fetchOnce('provenance-1')
  assert.equal(first.record.store.from, 'network')
  assert.equal(first.record.torrentStore, undefined)
  deleted = true // nyaa deletes the torrent: the documented deviation still answers it from the store
  const second = await fetchOnce('provenance-2')
  assert.equal(second.status, 200)
  assert.equal(second.record.store.from, 'torrent-store', 'never reported as a network answer')
  assert.equal(second.record.torrentStore.infoHash, torrentInfoHashes(torrent).v1)
  assert.equal(storedAnswerIssue(second.record, second.log.responseStore), null)
  assert.equal(servedRequestIssue(second.record), null)
  assert.equal(storedAnswerIssue({ ...second.record, torrentStore: undefined }, second.log.responseStore), 'transport_stored_answer_malformed')
  assert.equal(storedAnswerIssue({ ...first.record, torrentStore: { infoHash: 'f'.repeat(40) } }, first.log.responseStore), 'transport_stored_answer_malformed')
  // SHIRU_TORRENT_STORE is honoured when no root is given.
  const previous = process.env.SHIRU_TORRENT_STORE
  process.env.SHIRU_TORRENT_STORE = path.join(tmp, 'torrent-store-env')
  try {
    assert.equal(createStrictTorrentCache().root, path.resolve(tmp, 'torrent-store-env'))
  } finally {
    if (previous == null) delete process.env.SHIRU_TORRENT_STORE
    else process.env.SHIRU_TORRENT_STORE = previous
  }
})

await ok('an http URL on a pooled host stays direct (served exactly as without the pool)', async () => {
  const origin = scriptedPool(() => ({ status: 200, body: '<html>pooled</html>' }))
  const egress = await createStrictEgress({ kind: 'decodo-dc', size: 2, credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: directFetch, attemptTimeoutMs: 5000 })
  const transport = policyTransport({ policy: FAST_POLICY, store: openResponseStore({ dir: path.join(tmp, 'http-direct'), lane: 'main' }),
    pacer: createHostPacer(STRICT_EGRESS_HOST_PACING), egress: egress.forShow(7) })
  transport.takeOutOfRunTrace({ rowStart: true, rowId: '7' })
  const before = directCalls.length
  const response = await transport.fetchPostCascadeVerification('http://nyaa.si/view/123')
  assert.equal(response.status, 200)
  assert.equal(directCalls.length, before + 1, 'went direct')
  assert.equal(origin.calls.length, 0, 'never offered to the pool')
  const record = transport.takeOutOfRunTrace().requests[0]
  assert.equal(record.egress, undefined)
  assert.equal(servedRequestIssue(record), null)
  await egress.close()
})

await ok('a pooled answer over the request\'s size limit is final (response_too_large), never retried through the pool', async () => {
  const origin = scriptedPool(() => ({ status: 200, body: Buffer.alloc(13 * 1024 * 1024, 0x61), headers: { 'content-type': 'application/octet-stream' } }))
  const egress = await createStrictEgress({ kind: 'decodo-dc', size: 1, credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: directFetch, attemptTimeoutMs: 5000 })
  const transport = policyTransport({ policy: FAST_POLICY, store: openResponseStore({ dir: path.join(tmp, 'too-large'), lane: 'main' }),
    pacer: createHostPacer(STRICT_EGRESS_HOST_PACING), egress: egress.forShow(1) })
  transport.takeOutOfRunTrace({ rowStart: true, rowId: '1' })
  await assert.rejects(transport.fetchPostCascadeVerification('https://nyaa.si/download/99.torrent'), /response_too_large/)
  const record = transport.takeOutOfRunTrace().requests[0]
  assert.equal(record.attempts.length, 1)
  assert.equal(record.attempts[0].retryable, false)
  assert.equal(origin.calls.length, 1, 'one trip through the metered pool')
  await egress.close()
})

await ok('redirects: a hop off the pool is a paced direct request; past the redirect limit the request fails like fetch', async () => {
  const origin = scriptedPool(({ url }) => {
    if (url.endsWith('/view/700')) return { status: 302, body: '', headers: { location: 'https://storage.example.org/file/700' } }
    if (url.endsWith('/view/701')) return { status: 302, body: '', headers: { location: 'https://nyaa.si/view/701' } }
    return { status: 200, body: 'x' }
  })
  const egress = await createStrictEgress({ kind: 'decodo-dc', size: 1, credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: async () => { throw new Error('the pool must not fetch a hop itself') }, attemptTimeoutMs: 5000 })
  const pacer = createHostPacer(STRICT_EGRESS_HOST_PACING)
  const transport = policyTransport({ policy: { baseDelayMs: 5, maxDelayMs: 20, patienceMs: 300 }, store: openResponseStore({ dir: path.join(tmp, 'redirects'), lane: 'main' }),
    pacer, egress: egress.forShow(1) })
  transport.takeOutOfRunTrace({ rowStart: true, rowId: '1' })
  const before = directCalls.length
  const response = await transport.fetchPostCascadeVerification('https://nyaa.si/view/700')
  assert.equal(await response.text(), 'direct')
  assert.equal(directCalls.at(-1), 'https://storage.example.org/file/700')
  assert.equal(directCalls.length, before + 1)
  assert.equal(pacer.stats()['host:storage.example.org'].granted, 1, 'the direct hop took its own host\'s pacing slot')
  await assert.rejects(transport.fetchPostCascadeVerification('https://nyaa.si/view/701'), error => error.code === 'STRICT_REQUEST_DEFERRED')
  const loop = transport.takeOutOfRunTrace().requests[1]
  assert.ok(loop.attempts.every(attempt => attempt.status == null && /fetch failed/.test(attempt.error)), 'never answered with the 3xx')
  assert.equal(origin.calls.filter(call => call.url.endsWith('/view/701')).length % 21, 0, 'each attempt followed 20 redirects, as fetch does')
  await egress.close()
})

await ok('a pooled answer carrying an IP literal is never stored or traced: retried, only the egress label is kept', async () => {
  const leaked = '198.51.100.77'
  const origin = scriptedPool(({ url, n }) => {
    if (url.endsWith('/view/800')) return n === 1 ? { status: 403, body: `<html>Blocked: your address ${leaked}</html>` } : { status: 403, body: '<html>Forbidden</html>' }
    if (url.endsWith('/view/801')) return n === 1 ? { status: 200, body: 'ok', headers: { 'content-disposition': `inline; filename="${leaked}.html"` } } : { status: 200, body: 'ok' }
    return { status: 200, body: 'ok' }
  })
  const egress = await createStrictEgress({ kind: 'decodo-dc', size: 1, credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: directFetch, attemptTimeoutMs: 5000 })
  const dir = path.join(tmp, 'ip-in-answer')
  const transport = policyTransport({ policy: FAST_POLICY, store: openResponseStore({ dir, lane: 'main' }), pacer: createHostPacer(STRICT_EGRESS_HOST_PACING), egress: egress.forShow(1) })
  transport.takeOutOfRunTrace({ rowStart: true, rowId: '1' })
  assert.equal((await transport.fetchPostCascadeVerification('https://nyaa.si/view/800')).status, 403)
  assert.equal((await transport.fetchPostCascadeVerification('https://nyaa.si/view/801')).status, 200)
  const log = transport.takeOutOfRunTrace()
  for (const record of log.requests) {
    assert.equal(record.attempts.length, 2)
    assert.equal(record.attempts[0].error, 'egress_failed:EGRESS_IP_IN_ANSWER')
    assert.equal(record.egress, 'dc-10001')
    assert.equal(servedRequestIssue(record), null)
  }
  assert.ok(!JSON.stringify(log).includes(leaked), 'the trace holds no address')
  const files = fs.readdirSync(dir, { recursive: true }).map(name => path.join(dir, String(name))).filter(file => fs.statSync(file).isFile())
  for (const file of files) {
    const raw = fs.readFileSync(file)
    let text = raw.toString('latin1')
    try { text += zlib.gunzipSync(raw).toString('latin1') } catch (_) {}
    assert.ok(!text.includes(leaked), `${path.basename(file)} holds no address`)
  }
  await egress.close()
})

await ok('the traffic ledger is persisted as the meter grows: a killed pass still counts, a corrupt ledger fails closed, the true total is kept', async () => {
  const origin = scriptedPool(() => ({ status: 200, body: Buffer.alloc(40 * 1024, 0x62) }))
  const run = path.join(tmp, 'ledger-run')
  const open = (extra = {}) => createStrictEgress({ kind: 'decodo-dc', size: 1, credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: directFetch, attemptTimeoutMs: 5000, trafficLedgerDir: run, trafficCapBytes: 10_000_000, ...extra })
  const pass1 = await open()
  const transport = policyTransport({ policy: FAST_POLICY, store: openResponseStore({ dir: path.join(run, 'responses'), lane: 'main' }),
    pacer: createHostPacer(STRICT_EGRESS_HOST_PACING), egress: pass1.forShow(1) })
  transport.takeOutOfRunTrace({ rowStart: true, rowId: '1' })
  for (const id of [1, 2, 3]) await transport.fetchPostCascadeVerification(`https://nyaa.si/download/${id}.torrent`)
  // Without any close: within the persist interval the ledger already holds this pass's bytes.
  await sleep(2300)
  const during = readEgressTraffic(run)
  assert.ok(during.totalWireBytes >= 3 * 40 * 1024, `persisted while running (${during.totalWireBytes})`)
  assert.equal(during.totalWireBytes, pass1.meter.totalBytes)
  assert.equal(during.passes.at(-1).endedAt, null)
  // The process dies here (heap, SIGKILL): a copy of its ledger is all the next pass sees.
  const killed = path.join(tmp, 'ledger-killed')
  fs.mkdirSync(killed, { recursive: true })
  fs.copyFileSync(path.join(run, 'egress-traffic.json'), path.join(killed, 'egress-traffic.json'))
  await pass1.close({})
  const pass2 = await open({ trafficLedgerDir: killed })
  assert.equal(pass2.ledger.earlierBytes, during.totalWireBytes, 'the killed pass is counted')
  assert.equal(pass2.ledger.interruptedPasses, 1)
  await pass2.close({})
  const closed = readEgressTraffic(killed)
  assert.equal(closed.passes.length, 2)
  assert.equal(closed.passes[0].interrupted, true)
  assert.ok(closed.passes[1].endedAt)
  // A cap below what was used: stopped at once, and the ledger keeps the true total (not min(total, cap)).
  const over = await open({ trafficLedgerDir: killed, trafficCapBytes: 1000 })
  assert.equal(over.stopped.code, 'EGRESS_TRAFFIC_CAP')
  assert.equal(over.ledger.earlierBytes, during.totalWireBytes)
  await over.close({})
  assert.equal(readEgressTraffic(killed).totalWireBytes, during.totalWireBytes)
  // A ledger that exists but cannot be read: the pool refuses to start.
  fs.writeFileSync(path.join(killed, 'egress-traffic.json'), '{"totalWireBytes": ')
  await assert.rejects(open({ trafficLedgerDir: killed }), /strict_egress_traffic_ledger_unreadable/)
})

await ok('egress ports are leased machine-wide: a second pooled run on the same IPs fails closed; disjoint ranges and dead owners work', async () => {
  const origin = scriptedPool(() => ({ status: 200, body: 'ok' }))
  const leaseDir = path.join(tmp, 'leases')
  const open = (extra) => createStrictEgress({ kind: 'decodo-dc', credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: directFetch, attemptTimeoutMs: 5000, leaseDir, ...extra })
  const first = await open({ size: 2 })
  assert.deepEqual(first.leasedPorts, [10001, 10002])
  // An explicit range over a held port fails closed.
  await assert.rejects(open({ size: 3, firstPort: 10001 }), /dc-10001 is in use by another pooled run/)
  const disjoint = await open({ size: 2, firstPort: 10003 })
  assert.deepEqual(disjoint.labels, ['dc-10003', 'dc-10004'])
  // S3: without a range a run leases the NEXT free block (after the last block, skipping held ports).
  const next = await open({ size: 2 })
  assert.deepEqual(next.leasedPorts, [10005, 10006])
  await next.close()
  fs.rmSync(path.join(leaseDir, 'next-block.json'))
  // A lease left by a process that is gone is reclaimed.
  const dead = spawnSync(process.execPath, ['-e', '']).pid
  fs.writeFileSync(path.join(leaseDir, 'dc-10005.lease'), JSON.stringify({ version: 'strict-egress-lease-v1', port: 10005, pid: dead, token: 'a'.repeat(32) }))
  const reclaimed = await open({ size: 1, firstPort: 10005 })
  assert.deepEqual(reclaimed.leasedPorts, [10005])
  // An unreadable lease fails closed, and a failed acquisition keeps nothing it took.
  fs.writeFileSync(path.join(leaseDir, 'dc-10008.lease'), 'garbage')
  await assert.rejects(open({ size: 2, firstPort: 10007 }), /unreadable lease/)
  assert.equal(fs.existsSync(path.join(leaseDir, 'dc-10007.lease')), false)
  await first.close()
  const again = await open({ size: 2 })
  assert.deepEqual(again.leasedPorts, [10001, 10002], 'a closed pool releases its ports')
  for (const pool of [again, disjoint, reclaimed]) await pool.close()
  assert.deepEqual(fs.readdirSync(leaseDir).sort(), ['dc-10008.lease', 'next-block.json'])
  // A test seam (fake credentials) without a lease directory takes no lease; the simulated pool never does.
  const seam = await createStrictEgress({ kind: 'decodo-dc', size: 1, credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: directFetch })
  assert.equal(seam.leasedPorts, null)
  await seam.close()
})

await ok('S1: the pacer grants a pooled attempt on the egress that can start soonest (ties by label order), per-IP politeness intact', async () => {
  const pacer = createHostPacer(STRICT_EGRESS_HOST_PACING)
  const labels = ['dc-10001', 'dc-10002', 'dc-10003']
  assert.equal(egressScheduleGroup('nyaa.si', STRICT_EGRESS_HOST_PACING, labels), 'nyaa@*')
  // Six at once: each IP is free, so the first three go to three IPs in label order; each IP's 600 ms gap then spaces its second.
  const grants = []
  const slots = await Promise.all([0, 1, 2, 3, 4, 5].map(async () => {
    const release = await pacer.acquire('nyaa.si', null, { egress: () => labels })
    grants.push({ egress: release.egress, at: Date.now() })
    return release
  }))
  assert.deepEqual(grants.slice(0, 3).map(row => row.egress), labels, 'the first three go to three free IPs, in label order')
  for (const label of labels) {
    const starts = grants.filter(row => row.egress === label).map(row => row.at).sort((a, b) => a - b)
    assert.equal(starts.length, 2, label)
    assert.ok(starts[1] - starts[0] >= 595, `${label} gap ${starts[1] - starts[0]}`)
  }
  for (const release of slots) release()
  // A paused IP is skipped; an aborted waiter leaves the pooled queue.
  pacer.pauseUntil('nyaa@dc-10001', Date.now() + 60_000)
  const skipped = await pacer.acquire('sukebei.nyaa.si', null, { egress: labels })
  assert.notEqual(skipped.egress, 'dc-10001')
  skipped()
  const controller = new AbortController()
  const pending = pacer.acquire('nyaa.si', controller.signal, { egress: ['dc-10001'] })
  controller.abort()
  await assert.rejects(pending)
  assert.equal(pacer.stats()['nyaa@*'].queued, 0)
  // A direct host (S5) is capped at 4 in flight, with a 250 ms gap for the named hosts.
  const direct = []
  const releases = await Promise.all([0, 1, 2, 3].map(() => pacer.acquire('api.ani.zip').then(release => { direct.push(Date.now()); return release })))
  const fifth = pacer.acquire('api.ani.zip').then(release => { direct.push(Date.now()); return release })
  await sleep(1200)
  assert.equal(direct.length, 4, 'the fifth waits for a free slot')
  assert.ok(direct[3] - direct[0] >= 3 * 245, `ani.zip starts ${direct.map(at => at - direct[0]).join(',')} ms`)
  releases[0]()
  ;(await fifth)()
  for (const release of releases.slice(1)) release()
  assert.equal(pacer.stats()['host:api.ani.zip'].maxInFlight, 4)
})

await ok('S3: each run leases the next free block of K ports, wrapping around; a child runs on its coordinator\'s held leases', async () => {
  const { allocateEgressPortBlock, assertEgressPortLeasesHeld } = await import('../.local/scripts/strict-egress.mjs')
  const dir = path.join(tmp, 'blocks')
  const range = { first: 10001, last: 10010, rotatingPort: null }
  const a = allocateEgressPortBlock({ dir, size: 4, range })
  const b = allocateEgressPortBlock({ dir, size: 4, range })
  assert.deepEqual([[...a.ports], [...b.ports]], [[10001, 10002, 10003, 10004], [10005, 10006, 10007, 10008]])
  a.release()
  // Wraps around past the end, skipping b's live ports.
  const c = allocateEgressPortBlock({ dir, size: 4, range })
  assert.deepEqual([...c.ports], [10009, 10010, 10001, 10002])
  assert.throws(() => allocateEgressPortBlock({ dir, size: 3, range }), /only 2 of the 3 egress ports needed are free/)
  assertEgressPortLeasesHeld({ dir, ports: [...c.ports], token: c.token, pid: process.pid })
  assert.throws(() => assertEgressPortLeasesHeld({ dir, ports: [...c.ports], token: b.token, pid: process.pid }), /not leased by this run's live coordinator/)
  b.release()
  c.release()
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.lease')), [])
})

await ok('S4: nyaa throttling above the baseline lowers the active IPs step by step; a clean window raises them again', async () => {
  const lines = []
  const origin = scriptedPool(() => ({ status: 200, body: 'ok' }))
  const egress = await createStrictEgress({ kind: 'decodo-dc', size: 8, credentials: FAKE, requestImpl: origin.requestImpl,
    dispatcherFactory: ({ label }) => ({ label }), rawFetch: directFetch, attemptTimeoutMs: 5000, log: line => lines.push(line) })
  const active = () => egress.choices('nyaa.si')()
  assert.equal(active().length, 8)
  for (let i = 0; i < 20; i++) egress.noteOutcome({ host: 'nyaa.si', status: i % 4 === 0 ? 429 : 200 })
  assert.equal(egress.adaptive.active, 6, '5/20 throttled (25 %) trips one step of 2')
  assert.deepEqual(active(), ['dc-10001', 'dc-10002', 'dc-10003', 'dc-10004', 'dc-10005', 'dc-10006'])
  for (let i = 0; i < 20; i++) egress.noteOutcome({ host: 'sukebei.nyaa.si', status: i % 3 === 0 ? null : 200, timeout: i % 3 === 0 })
  assert.equal(egress.adaptive.active, 4, 'timeouts count too')
  // The AT feed and proxy failures (no status) never count.
  for (let i = 0; i < 40; i++) egress.noteOutcome({ host: 'feed.animetosho.net', status: 503 })
  for (let i = 0; i < 40; i++) egress.noteOutcome({ host: 'nyaa.si', status: null })
  assert.equal(egress.adaptive.active, 4)
  for (let i = 0; i < 59; i++) egress.noteOutcome({ host: 'nyaa.si', status: 200 })
  assert.equal(egress.adaptive.active, 4, 'only a full clean window raises it')
  egress.noteOutcome({ host: 'nyaa.si', status: 200 })
  assert.equal(egress.adaptive.active, 6)
  assert.equal(lines.length, 3)
  assert.match(lines[0], /^\[egress-adapt\] nyaa 429\/5xx\/timeout 5\/20 .*active IPs 8 -> 6 of 8$/)
  assert.deepEqual(egress.summary().adaptive.changes.map(row => [row.from, row.to]), [[8, 6], [6, 4], [4, 6]])
  await egress.close()
})

await ok('S2: a child process\'s ledger folds into the run\'s ledger; a crashed child still counts', async () => {
  const { mergeProcessTrafficLedgers, openEgressTrafficLedger, processTrafficFile } = await import('../.local/scripts/strict-egress.mjs')
  const run = path.join(tmp, 'merge-run')
  const first = openEgressTrafficLedger(run, { capBytes: 1000 })
  first.close(100, { egresses: [] })
  const p0 = openEgressTrafficLedger(run, { capBytes: 450, file: processTrafficFile(0), runCapBytes: 1000 })
  p0.close(300, { egresses: [] })
  const p1 = openEgressTrafficLedger(run, { capBytes: 450, file: processTrafficFile(1), runCapBytes: 1000 })
  p1.note(200, { force: true }) // killed before it closed
  assert.deepEqual(mergeProcessTrafficLedgers(run), { totalWireBytes: 600, merged: 2 })
  const ledger = readEgressTraffic(run, { strict: true })
  assert.equal(ledger.totalWireBytes, 600)
  assert.deepEqual(ledger.passes.map(pass => [pass.process ?? null, pass.wireBytes, pass.interrupted === true]),
    [[null, 100, false], ['proc-0', 300, false], ['proc-1', 200, true]])
  assert.deepEqual(fs.readdirSync(run).filter(name => name.startsWith('egress-traffic.proc-')), [])
  assert.deepEqual(mergeProcessTrafficLedgers(run), { totalWireBytes: 600, merged: 0 })
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`strict egress self-test passed (${passed} checks)`)
