/**
 * The strict benchmark's egress pool wiring (SPEC-CONCURRENCY.md C2), with no network: a fake
 * origin stands behind the pool (`requestImpl`) and fake credentials stand in for the real ones.
 * Covers: the deterministic show -> egress binding; per-egress politeness through the transport
 * and the run's pacer (nyaa 2 in flight, 600 ms between starts on EACH egress); a Retry-After that
 * pauses one egress only; identical answers and store keys over K=1 and K=3; the cross-run torrent
 * store (by expected info hash and by an immutable nyaa URL; a body of another hash is never kept);
 * the traffic cap as a clean, resumable stop (the row deferred, no new show); a retired egress whose
 * show moves deterministically; no credential in any summary or trace; and the whole SeaDex
 * listing answering each show's request exactly as a per-show answer would.
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/strict-egress-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import bencode from 'bencode'

const { createStrictEgress, createStrictTorrentCache, STRICT_EGRESS_STOP } = await import('../.local/scripts/strict-egress.mjs')
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
const { torrentInfoHashes } = await import('../.local/scripts/torrent-store.mjs')
const { createSeadexDatabase, seadexShowRequestAnilistId, seadexDatabasePageUrl } = await import('../.local/scripts/strict-seadex-database.mjs')
const { createHostPacer, STRICT_EGRESS_HOST_PACING, egressScheduleGroup } = await import('./strict-host-pacing.mjs')
const { openResponseStore } = await import('./strict-response-store.mjs')
const { servedRequestIssue: requestIssue, servedRetryPolicy } = await import('./strict-transport-v11.mjs')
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

function showTransport ({ egress, id, store, pacer, torrentCache = null, seadexDatabase = null }) {
  return createStrictAutoGrabTransport({ deterministic: true, fetchImpl: directFetch, rawFetchImpl: directFetch,
    servedRetryPolicy: FAST_POLICY, responseStore: store, hostPacer: pacer,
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

/** Six shows at once, three nyaa views each, through K egresses; returns what the run stored. */
async function sixShows (size, label) {
  const origin = fakeOrigin({ latency: () => 40 + Math.floor(Math.random() * 120) })
  const egress = await openEgress(origin, { size })
  const store = openResponseStore({ dir: path.join(tmp, label), lane: 'main' })
  const pacer = createHostPacer(STRICT_EGRESS_HOST_PACING)
  const results = await Promise.all([1, 2, 3, 4, 5, 6].map(async (id) => {
    const transport = showTransport({ egress, id, store, pacer })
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
  for (const label of egress.labels) {
    const starts = origin.calls.filter(call => call.label === label).map(call => call.startedAt).sort((a, b) => a - b)
    assert.equal(starts.length, 6, label)
    for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 590, `${label} gap ${starts[i] - starts[i - 1]} ms`)
    assert.ok(Math.max(...origin.calls.filter(call => call.label === label).map(call => call.inFlight)) <= 2, `${label} in flight`)
  }
  for (const { id, bodies, log } of results) {
    assert.deepEqual(bodies, [1, 2, 3].map(view => `<html><title>/view/${id * 10 + view}</title></html>`), 'gzip is decoded')
    for (const record of log.requests) {
      assert.equal(record.egress, `dc-${10001 + (id % 3)}`)
      assert.equal(servedRequestIssue(record), null)
    }
  }
  for (const call of origin.calls) assert.match(String(call.headers['accept-encoding']), /gzip/)
  const summary = egress.summary()
  for (const row of summary.egresses) {
    assert.equal(row.hosts['nyaa.si'].maxInFlightSeen <= 2, true)
    assert.ok(row.hosts['nyaa.si'].minStartGapSeenMs >= 590)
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
  assert.equal(record.egress, 'dc-10003', '3 mod 2 live egresses (dc-10002, dc-10003)')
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

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`strict egress self-test passed (${passed} checks)`)
