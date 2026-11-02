/**
 * Strict benchmark transport v11 (answer-driven, auto/determinism R1-R4 and R8). No network:
 * every answer is scripted.
 *
 *   R1  no NyaaCacheV2 route in benchmark mode, whatever the caller asks;
 *   R2  one retry-until-served policy (backoff, Retry-After, parse failures, patience -> deferral)
 *       for searches, cascade runtime inputs and the out-of-run fetches;
 *   R3  an answer-driven cascade over slow, flaky hosts builds the same pool and pick on every run;
 *   R4  no breaker outlives a row;
 *   R8  the version strings, and the app's default transport (v10) untouched.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/strict-transport-v11-selftest.mjs
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import bencode from 'bencode'

const realNow = Date.now.bind(Date)
// The cascade reads `window.seasonal` once at import: start from the bridge's own defaults and
// assign each transport's surface onto it per run.
globalThis.window = globalThis
delete globalThis.seasonal
globalThis.fetch = async (url) => { throw new Error(`strict-transport-v11 selftest: network disabled (${url})`) }

const v11 = await import('./strict-transport-v11.mjs')
const {
  SERVED_RETRY_POLICY, STRICT_AUTOGRAB_TRANSPORT_V11, STRICT_SOURCE_HEALTH_V3, REQUEST_DEFERRED_REASON, RUN_DEFERRED_SKIP_REASON,
  servedRetryPolicy, servedRetryDelay, servedRetryDelayValid, parseRetryAfterMs, isServedRetryableStatus, isServedRetryableError,
  servedRequestIssue, answerDrivenTraceIssues, answerDrivenSearchRouteIssue, answerDrivenSearchFailureReason, nyaaSearchQueryRefused,
  servedChainMs, STRICT_UNANSWERED_MIN_ATTEMPTS, STRICT_UNANSWERED_WINDOWS, STRICT_TRACKER_DEADLINE_MS, STRICT_TRACKER_DEADLINE_REASON,
  STRICT_TRACKER_OUTAGE_REASON, STRICT_TRACKER_OUTAGE_COOLDOWN_MS,
  answerDrivenUndecidedRowIssues, answerDrivenCascadeNyaaUnavailable, ANSWER_DRIVEN_UNDECIDED_STATUS,
  outOfRunTransportIssues, answerDrivenRowDeferred, answerDrivenSeadexLookupIssue
} = v11
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
const { fetchSeederScrape } = await import('../common/modules/seasonal/grab/seederScrape.js')
const { validateBenchmarkSeederTrace } = await import('./benchmark-seeder-trace.mjs')
const { SEASONAL } = await import('../common/modules/bridge.js')
const { cascadeSearch, resetHostBreakers } = await import('../common/modules/seasonal/grab/cascadeSearch.js')

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

const sha1 = text => createHash('sha1').update(String(text)).digest('hex')
const rssItem = ({ title, id, hash, seeders = 10 }) => `<item>
<title>${title}</title>
<link>https://nyaa.si/download/${id}.torrent</link>
<guid isPermaLink="true">https://nyaa.si/view/${id}</guid>
<pubDate>Thu, 30 Apr 2026 20:46:07 -0000</pubDate>
<nyaa:seeders>${seeders}</nyaa:seeders>
<nyaa:leechers>0</nyaa:leechers>
<nyaa:downloads>0</nyaa:downloads>
<nyaa:infoHash>${hash}</nyaa:infoHash>
<nyaa:categoryId>1_2</nyaa:categoryId>
<nyaa:category>Anime - English-translated</nyaa:category>
<nyaa:size>1.3 GiB</nyaa:size>
<nyaa:comments>0</nyaa:comments>
<nyaa:trusted>Yes</nyaa:trusted>
<nyaa:remake>No</nyaa:remake>
</item>`
const rss = (...items) => `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:nyaa="https://nyaa.si/xmlns/nyaa" version="2.0">
<channel><title>Nyaa</title><link>https://nyaa.si/</link>
${items.join('\n')}
</channel></rss>`
const ONE_ROW = rss(rssItem({ title: '[Group] Boundary Show - 01 (1080p)', id: 2104724, hash: 'a'.repeat(40) }))
const nyaaUrl = q => `https://nyaa.si/?page=rss&c=1_2&f=0&q=${encodeURIComponent(q)}`

/** A Response, or a fetch that hangs until its signal aborts, or a network error. */
const reply = (status, body = '', headers = {}) => new Response(body, { status, headers })
const hang = (signal) => new Promise((_resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason)
  signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
})

/**
 * A v11 transport over scripted answers. `answer(url, n, init)` gets the URL's 1-based attempt
 * number and returns a Response, 'hang' or an Error to throw. A logical clock advances by every
 * retry delay, so patience is exercised without waiting.
 */
function servedHarness ({ answer, policy = {}, random = () => 0, realClock = false }) {
  let clock = Date.UTC(2026, 9, 19, 12)
  const sleeps = []
  const seen = []
  const attemptsByUrl = new Map()
  const fetchImpl = async (input, init = {}) => {
    const url = String(input?.url || input)
    seen.push(url)
    const n = (attemptsByUrl.get(url) || 0) + 1
    attemptsByUrl.set(url, n)
    const out = await answer(url, n, init)
    if (out === 'hang') return hang(init.signal)
    if (out instanceof Error) throw out
    if (out && !out.url) Object.defineProperty(out, 'url', { value: url })
    return out
  }
  const testPolicy = servedRetryPolicy({ attemptTimeoutMs: 60, ...policy })
  const transport = createStrictAutoGrabTransport({
    deterministic: true,
    fetchImpl,
    rawFetchImpl: fetchImpl,
    // Receipts written by production code (a scrape's) carry real times; their tests use the real clock.
    now: realClock ? realNow : () => clock,
    random,
    servedRetryPolicy: testPolicy,
    sleepImpl: async (ms) => { sleeps.push(ms); clock += ms },
    // v74: each harness its own tracker breaker (production shares one per process).
    trackerOutages: new Map()
  })
  return { transport, sleeps, seen, policy: testPolicy, tick: ms => { clock += ms } }
}

console.log('strict transport v11: retry until served')

await ok('R2 policy: exponential 1, 2, 4 ... s capped at 60 s, upward jitter only, Retry-After honoured', async () => {
  const P = SERVED_RETRY_POLICY
  assert.deepEqual({ ...P }, { kind: 'retry_until_served_v1', attemptTimeoutMs: 30_000, patienceMs: 900_000, baseDelayMs: 1_000, maxDelayMs: 60_000, jitterRatio: 0.25 })
  assert.deepEqual([1, 2, 3, 4, 6, 7, 20].map(n => servedRetryDelay(P, n, null, () => 0).delayMs), [1000, 2000, 4000, 8000, 32000, 60000, 60000])
  assert.equal(servedRetryDelay(P, 1, null, () => 1).delayMs, 1250, 'jitter lengthens by at most 25%')
  assert.equal(servedRetryDelay(P, 7, null, () => 1).delayMs, 60_000, 'jitter never passes the cap')
  assert.deepEqual(servedRetryDelay(P, 1, 5000, () => 0), { backoffMs: 1000, retryAfterMs: 5000, delayMs: 5000 })
  assert.equal(servedRetryDelay(P, 1, 120_000, () => 1).delayMs, 120_000, 'a Retry-After past the cap is honoured as given')
  assert.equal(servedRetryDelay(P, 3, 500, () => 0).delayMs, 4000, 'a shorter Retry-After never shortens the backoff')
  for (const [n, ra, r] of [[1, null, 0], [1, null, 1], [5, 3000, 0.4], [2, 200_000, 0], [9, null, 0.9]]) {
    assert.ok(servedRetryDelayValid(P, n, servedRetryDelay(P, n, ra, () => r)), `delay ${n}/${ra}/${r} is recognised`)
  }
  assert.equal(servedRetryDelayValid(P, 2, { backoffMs: 2000, retryAfterMs: null, delayMs: 1999 }), false)
  assert.equal(servedRetryDelayValid(P, 2, { backoffMs: 2000, retryAfterMs: null, delayMs: 2501 }), false)
  assert.equal(servedRetryDelayValid(P, 2, { backoffMs: 1000, retryAfterMs: null, delayMs: 1000 }), false)
  assert.equal(parseRetryAfterMs('3', 0), 3000)
  assert.equal(parseRetryAfterMs(new Date(10_000).toUTCString(), 4000), 6000)
  assert.equal(parseRetryAfterMs('soon', 0), null)
  assert.equal(parseRetryAfterMs(null, 0), null)
  assert.ok([408, 425, 429, 500, 502, 503, 599].every(status => isServedRetryableStatus(status)))
  assert.ok(![200, 301, 400, 403, 404, 410].some(status => isServedRetryableStatus(status)))
  assert.ok(isServedRetryableStatus(403, new Headers({ 'cf-mitigated': 'challenge' })), 'a Cloudflare challenge is not an answer yet')
  assert.ok(!isServedRetryableStatus(403, new Headers({ server: 'cloudflare' })))
  assert.ok(isServedRetryableError(new TypeError('fetch failed')))
  assert.ok(isServedRetryableError(Object.assign(new Error('timeout:30000ms'), { code: 'ATTEMPT_TIMEOUT' })))
  assert.ok(!isServedRetryableError(new Error('response_too_large')))
  assert.throws(() => servedRetryPolicy({ patienceMs: 0 }), /served_retry_policy_invalid/)
})

await ok('R2: a nyaa search is retried through 429 (Retry-After), 503, a timeout, a network error and an unparsable 200 until served', async () => {
  const url = nyaaUrl('Boundary Show')
  const script = [
    () => reply(429, 'slow down', { 'retry-after': '3' }),
    () => reply(503, 'unavailable'),
    () => 'hang',
    () => new TypeError('fetch failed'),
    () => reply(200, '<html>challenge</html>'),
    () => reply(200, ONE_ROW)
  ]
  const h = servedHarness({ answer: (u, n) => (u === url ? script[n - 1]() : reply(404)) })
  const run = h.transport.beginRun({ targetId: 1 })
  const searched = await h.transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2', cacheFallback: true, deadlineAt: realNow() + 15_000 })
  const trace = await h.transport.endRun(run)
  assert.equal(searched.ok, true)
  assert.equal(searched.items.length, 1)
  assert.deepEqual(h.seen, Array(6).fill(url), 'six attempts, all to nyaa.si, none to the cache')
  assert.deepEqual(h.sleeps, [3000, 2000, 4000, 8000, 16000], 'Retry-After 3 s, then 2, 4, 8, 16 s')
  assert.equal(trace.version, STRICT_AUTOGRAB_TRANSPORT_V11)
  assert.equal(trace.requestDeadlineMs, h.policy.attemptTimeoutMs)
  const [record] = trace.requests
  assert.deepEqual(record.attempts.map(a => [a.status, a.retryable, a.timeout]),
    [[429, true, false], [503, true, false], [null, true, true], [null, true, false], [200, true, false], [200, false, false]])
  assert.equal(record.attempts[0].retryAfterMs, 3000)
  assert.equal(record.attempts[4].error, 'parse:invalid_nyaa_rss_response')
  assert.equal(record.ok, true)
  assert.equal(record.error, null)
  assert.equal(record.parsedItemCount, 1)
  assert.equal(record.request.options.deadlineAt, undefined, 'no host deadline rides on a v11 request')
  assert.equal(servedRequestIssue(record, { policy: h.policy }), null)
  assert.equal(answerDrivenSearchRouteIssue(record), null)
  assert.deepEqual(answerDrivenTraceIssues(trace, { policy: h.policy }), [])
  assert.equal(trace.sourceHealth.version, STRICT_SOURCE_HEALTH_V3)
  assert.equal(trace.sourceHealth.verdict, 'healthy')
  // The report's chain check catches a tampered chain.
  const tamper = (mutate) => { const copy = structuredClone(record); mutate(copy); return servedRequestIssue(copy, { policy: h.policy }) }
  assert.equal(tamper(r => { r.attempts[1].retryDelayMs = 500 }), 'transport_retry_chain_invalid')
  assert.equal(tamper(r => { r.attempts[0].retryAfterMs = null }), 'transport_retry_chain_invalid')
  assert.equal(tamper(r => { r.attempts.pop(); r.attemptCount-- }), 'transport_final_attempt_retry_delay_invalid')
  assert.equal(tamper(r => { r.retryPolicy.patienceMs = 1 }), 'transport_retry_policy_invalid')
  assert.equal(tamper(r => { r.sha256 = '0'.repeat(64) }), 'transport_final_attempt_mismatch')
  assert.equal(servedRequestIssue(record), 'transport_retry_policy_invalid', 'a certified trace must carry the default policy')
})

await ok('R2: a request that runs out of patience defers its row; later requests of that run are not sent; the next run starts clean', async () => {
  let healthy = false
  const h = servedHarness({ policy: { patienceMs: 10_000 }, answer: () => (healthy ? reply(200, ONE_ROW) : reply(503)) })
  const run = h.transport.beginRun({ targetId: 1 })
  const first = await h.transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2' })
  const second = await h.transport.seasonal.searchNyaa('Boundary Show 2', { domain: 'nyaa.si', category: '1_2' })
  const trace = await h.transport.endRun(run)
  assert.equal(first.ok, false)
  assert.equal(second.ok, false)
  assert.equal(h.seen.length, 4, 'four attempts (1 + 2 + 4 s of backoff); the next 8 s would pass 10 s of patience')
  assert.deepEqual(h.sleeps, [1000, 2000, 4000])
  const [deferred, skipped] = trace.requests
  assert.deepEqual(deferred.deferred, { reason: REQUEST_DEFERRED_REASON, patienceMs: 10_000, elapsedMs: 7000, nextDelayMs: 8000 })
  assert.deepEqual(trace.deferred, { requestId: 1, host: 'nyaa', reason: REQUEST_DEFERRED_REASON })
  assert.equal(skipped.skipped, RUN_DEFERRED_SKIP_REASON)
  assert.equal(skipped.attempts.length, 0)
  assert.equal(skipped.url, nyaaUrl('Boundary Show 2'), 'the unsent request is named')
  assert.ok(answerDrivenRowDeferred(trace))
  assert.equal(trace.sourceHealth.verdict, 'unproven')
  assert.deepEqual(trace.sourceHealth.failures.map(f => f.reason), [REQUEST_DEFERRED_REASON, RUN_DEFERRED_SKIP_REASON])
  assert.deepEqual(trace.requests.map(r => servedRequestIssue(r, { policy: h.policy })), [null, null])
  assert.deepEqual(answerDrivenTraceIssues(trace, { policy: h.policy }), [])
  const tamperTrace = (mutate) => { const copy = structuredClone(trace); mutate(copy); return answerDrivenTraceIssues(copy, { policy: h.policy }) }
  assert.deepEqual(tamperTrace(t => { t.deferred = null }), ['transport_run_deferral_invalid'], 'a deferral the run does not name')
  const tamper = (mutate) => { const copy = structuredClone(deferred); mutate(copy); return servedRequestIssue(copy, { policy: h.policy }) }
  assert.equal(tamper(r => { r.deferred.elapsedMs = 1000 }), 'transport_request_deferral_invalid', 'deferred with patience left')
  assert.equal(tamper(r => { r.deferred = null }), 'transport_retry_abandoned', 'a retryable failure may not be the final answer')
  // R4: the deferral belonged to that row only.
  healthy = true
  const next = h.transport.beginRun({ targetId: 2 })
  const again = await h.transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2' })
  const nextTrace = await h.transport.endRun(next)
  assert.equal(again.ok, true)
  assert.equal(nextTrace.deferred, null)
  assert.equal(nextTrace.sourceHealth.verdict, 'healthy')
})

await ok('R1: nyaa.si is never answered by NyaaCacheV2 in benchmark mode; a definitive 404 is the host\'s answer, not retried', async () => {
  const h = servedHarness({
    policy: { patienceMs: 5_000 },
    answer: (url) => url.startsWith('https://cache.animetosho.net/') ? reply(200, ONE_ROW)
      : url.includes('Gone%20Show') ? reply(404, 'not here') : reply(503)
  })
  const run = h.transport.beginRun({ targetId: 1 })
  const failed = await h.transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2', cacheFallback: true, deadlineAt: realNow() + 15_000 })
  const trace = await h.transport.endRun(run)
  assert.equal(failed.ok, false)
  assert.ok(h.seen.length > 1 && h.seen.every(url => url.startsWith('https://nyaa.si/')), 'the cache is never asked, even when the caller allows it')
  assert.ok(trace.requests.every(r => r.recoveredBy == null && r.request.payload.route == null))
  const run2 = h.transport.beginRun({ targetId: 3 })
  h.seen.length = 0
  const gone = await h.transport.seasonal.searchNyaa('Gone Show', { domain: 'nyaa.si', category: '1_2' })
  const goneTrace = await h.transport.endRun(run2)
  // nyaa's 404 to a search is its answer about the query: no rows, as the app reads it (nyaaQueryRefused).
  assert.deepEqual(gone, { ok: true, items: [] })
  assert.equal(h.seen.length, 1, 'a 404 is not retried')
  assert.equal(goneTrace.requests[0].attempts[0].retryable, false)
  assert.equal(servedRequestIssue(goneTrace.requests[0], { policy: h.policy }), null)
  assert.equal(answerDrivenSearchFailureReason(goneTrace.requests[0]), null, 'a refused query is an answer, not a source failure')
  assert.equal(nyaaSearchQueryRefused(goneTrace.requests[0]), true)
  // 403: nyaa will not serve us at all. Still a failure (the row is retried, then deferred).
  const h403 = servedHarness({ policy: { patienceMs: 5_000 }, answer: () => reply(403, 'no') })
  const r403 = h403.transport.beginRun({ targetId: 5 })
  const forbidden = await h403.transport.seasonal.searchNyaa('Forbidden Show', { domain: 'nyaa.si', category: '1_2' })
  const forbiddenTrace = await h403.transport.endRun(r403)
  assert.equal(forbidden.ok, false)
  assert.equal(answerDrivenSearchFailureReason(forbiddenTrace.requests[0]), 'HTTP 403')
  assert.equal(nyaaSearchQueryRefused(forbiddenTrace.requests[0]), false)
  // The report refuses any cache route in a v11 trace.
  const cacheRecord = { ...structuredClone(goneTrace.requests[0]), url: 'https://cache.animetosho.net/nyaasi/?page=rss&c=1_2&f=0&q=Gone%20Show' }
  assert.equal(answerDrivenSearchRouteIssue(cacheRecord), 'transport_cache_route_forbidden')
  assert.equal(answerDrivenSearchRouteIssue({ ...cacheRecord, url: goneTrace.requests[0].url, recoveredBy: 2 }), 'transport_cache_route_forbidden')
  assert.equal(answerDrivenSearchRouteIssue({ ...cacheRecord, url: goneTrace.requests[0].url, request: { payload: { route: 'nyaa_cache_fallback' }, options: {} } }), 'transport_cache_route_forbidden')
  const withCache = structuredClone(goneTrace)
  withCache.requests[0].recoveredBy = 2
  assert.ok(answerDrivenTraceIssues(withCache, { policy: h.policy }).includes('transport_cache_route_forbidden'))
  const withDeadline = structuredClone(goneTrace)
  withDeadline.requests[0].request.options.deadlineAt = realNow()
  assert.ok(answerDrivenTraceIssues(withDeadline, { policy: h.policy }).includes('transport_host_deadline_invalid'))
  const withBreaker = structuredClone(goneTrace)
  Object.assign(withBreaker.requests[0], { skipped: 'host_breaker_open', attempts: [], attemptCount: 0 })
  assert.ok(answerDrivenTraceIssues(withBreaker, { policy: h.policy }).includes('transport_skip_reason_invalid'))
})

await ok('a nyaa 400 that is its Elasticsearch backend failing (not the query refused) is retried until served; the report refuses one kept as final', async () => {
  // The live body (speed pass, 33 of 450 searches at ~6 nyaa starts/s): nyaa's search backend timed out.
  const ES_TIMEOUT = "Elasticsearch has encountered an error: ConnectionTimeout caused by - ReadTimeoutError(HTTPConnectionPool(host='localhost', port=9200): Read timed out. (read timeout=10))"
  const ES_REFUSED = "Elasticsearch has encountered an error: RequestError(400, 'search_phase_execution_exception', 'Failed to parse query')"
  assert.equal(v11.nyaaBackendErrorAnswer({ url: nyaaUrl('x'), status: 400, bytes: new TextEncoder().encode(ES_TIMEOUT) }), true)
  assert.equal(v11.nyaaBackendErrorAnswer({ url: nyaaUrl('x'), status: 400, bytes: new TextEncoder().encode(ES_REFUSED) }), false, 'the query itself refused')
  assert.equal(v11.nyaaBackendErrorAnswer({ url: nyaaUrl('x'), status: 400, bytes: new TextEncoder().encode('<h1>Bad Request</h1>') }), false)
  assert.equal(v11.nyaaBackendErrorAnswer({ url: 'https://releases.moe/x', status: 400, bytes: new TextEncoder().encode(ES_TIMEOUT) }), false, 'nyaa and sukebei only')
  const url = nyaaUrl('Strained Show')
  const h = servedHarness({ answer: (u, n) => u === url ? (n === 1 ? reply(400, ES_TIMEOUT, { 'content-type': 'text/html' }) : reply(200, ONE_ROW)) : reply(404) })
  const run = h.transport.beginRun({ targetId: 7 })
  const searched = await h.transport.seasonal.searchNyaa('Strained Show', { domain: 'nyaa.si', category: '1_2' })
  const trace = await h.transport.endRun(run)
  assert.equal(searched.ok, true)
  assert.equal(searched.items.length, 1, 'the rows nyaa serves once its backend answers, never "no rows"')
  assert.deepEqual(h.seen, [url, url])
  const [record] = trace.requests
  assert.deepEqual(record.attempts.map(a => [a.status, a.retryable]), [[400, true], [200, false]])
  assert.match(record.attempts[0].error, /nyaa_backend_error/)
  assert.equal(servedRequestIssue(record, { policy: h.policy }), null)
  assert.equal(nyaaSearchQueryRefused(record), false)
  assert.equal(trace.sourceHealth.verdict, 'healthy')
  // A real refusal (the query itself) stays nyaa's answer: no rows, not retried.
  const hr = servedHarness({ answer: () => reply(400, ES_REFUSED) })
  const runR = hr.transport.beginRun({ targetId: 8 })
  const refused = await hr.transport.seasonal.searchNyaa('Odd Query', { domain: 'nyaa.si', category: '1_2' })
  const refusedTrace = await hr.transport.endRun(runR)
  assert.deepEqual(refused, { ok: true, items: [] })
  assert.equal(hr.seen.length, 1)
  assert.equal(nyaaSearchQueryRefused(refusedTrace.requests[0]), true)
  // The report reads the stored body of a final refusal: a backend failure kept as final is refused.
  const bodies = new Map([[createHash('sha256').update(ES_REFUSED).digest('hex'), new TextEncoder().encode(ES_REFUSED)],
    [createHash('sha256').update(ES_TIMEOUT).digest('hex'), new TextEncoder().encode(ES_TIMEOUT)]])
  const storedBody = sha => bodies.get(sha) || null
  assert.deepEqual(answerDrivenTraceIssues(refusedTrace, { policy: hr.policy, storedBody }), [])
  const forged = structuredClone(refusedTrace)
  const esSha = createHash('sha256').update(ES_TIMEOUT).digest('hex')
  Object.assign(forged.requests[0], { sha256: esSha, byteLength: ES_TIMEOUT.length })
  Object.assign(forged.requests[0].attempts[0], { sha256: esSha, byteLength: ES_TIMEOUT.length })
  assert.ok(answerDrivenTraceIssues(forged, { policy: hr.policy, storedBody }).includes('transport_nyaa_backend_error_final'))
  assert.ok(answerDrivenTraceIssues(forged, { policy: hr.policy, storedBody: () => null }).includes('transport_nyaa_refusal_body_missing'),
    'a refusal whose body cannot be read is not accepted on trust')
})

await ok('report: a v11 row given a verdict although its cascade ended nyaa_unavailable (or a request was deferred) is flagged', async () => {
  const v11Row = (status, { cascade = {}, deferred = null } = {}) => ({ status, strictReplay: {
    transport: { version: STRICT_AUTOGRAB_TRANSPORT_V11, deferred, outOfRun: { deferred: null } }, cascade } })
  const unavailable = { reason: 'nyaa_unavailable', debug: { deferred: 'nyaa_unavailable' }, pick: { deferred: 'nyaa_unavailable' } }
  assert.deepEqual(answerDrivenUndecidedRowIssues(v11Row('ok', { cascade: unavailable })), ['cascade_nyaa_unavailable_row_decided'])
  assert.deepEqual(answerDrivenUndecidedRowIssues(v11Row('no_result', { cascade: { pick: { deferred: 'nyaa_unavailable' } } })), ['cascade_nyaa_unavailable_row_decided'])
  assert.deepEqual(answerDrivenUndecidedRowIssues(v11Row('ok', { deferred: { requestId: 3, host: 'nyaa', reason: 'patience_exhausted' } })), ['transport_deferred_row_decided'])
  // Filed as the retryable hole it is: nothing to flag. A healthy row, and other transports, have nothing either.
  assert.deepEqual(answerDrivenUndecidedRowIssues(v11Row(ANSWER_DRIVEN_UNDECIDED_STATUS, { cascade: unavailable })), [])
  assert.deepEqual(answerDrivenUndecidedRowIssues(v11Row('ok', { cascade: { reason: 'picked' } })), [])
  assert.deepEqual(answerDrivenUndecidedRowIssues({ status: 'ok', strictReplay: { transport: { version: 'strict-autograb-transport-v10' }, cascade: unavailable } }), [])
  assert.equal(answerDrivenCascadeNyaaUnavailable(unavailable), true)
  // The report applies exactly this rule.
  const report = (await import('node:fs')).readFileSync(new URL('./seasonal-benchmark-report.mjs', import.meta.url), 'utf8')
  assert.match(report, /for \(const issue of answerDrivenUndecidedRowIssues\(row\)\)/)
})

await ok('R1 contrast: the legacy transport (v10) asks no mirror either, but a failed nyaa.si is its one attempt (v11 retries until served)', async () => {
  const seen = []
  const fetchImpl = async (url) => {
    seen.push(String(url))
    return String(url).startsWith('https://cache.animetosho.net/') ? reply(200, ONE_ROW) : reply(503)
  }
  const transport = createStrictAutoGrabTransport({ fetchImpl, rawFetchImpl: fetchImpl, timeoutMs: 500 })
  assert.equal(transport.version, 'strict-autograb-transport-v10')
  assert.equal(transport.deterministic, false)
  const run = transport.beginRun({ targetId: 1 })
  const searched = await transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2', deadlineAt: realNow() + 15_000 })
  const trace = await transport.endRun(run)
  assert.equal(searched.ok, false)
  assert.equal(seen.length, 1, 'one attempt')
  assert.ok(seen.every(url => url.startsWith('https://nyaa.si/')), 'no mirror is asked')
  assert.equal(trace.version, 'strict-autograb-transport-v10')
  assert.equal(trace.retryPolicy, undefined, 'a v10 trace keeps its v10 shape')
  assert.equal(trace.requests[0].recoveredBy, undefined)
  assert.equal(trace.sourceHealth.verdict, 'unproven')
})

await ok('R4: no Anime Tosho breaker in v11 — failures in one row never skip a request in the next', async () => {
  const h = servedHarness({ answer: (url) => url.includes('/episodes/') ? reply(404, 'gone') : reply(200, '[]') })
  for (const targetId of [1, 2]) {
    const run = h.transport.beginRun({ targetId })
    for (const eid of [101, 102, 103, 104, 105]) {
      assert.equal((await h.transport.seasonal.searchAnimetosho({ eid, deadlineAt: realNow() + 30_000 })).ok, false)
    }
    const trace = await h.transport.endRun(run)
    assert.equal(trace.requests.length, 5)
    assert.ok(trace.requests.every(r => !r.skipped && r.attempts.length === 1 && r.request.options.deadlineAt === undefined))
    assert.ok(trace.requests.every(r => servedRequestIssue(r, { policy: h.policy }) === null))
  }
  assert.equal(h.seen.length, 10, 'every request of both rows was sent')
  // Contrast: v10's process-wide breaker opens after three failures and skips the fourth.
  const fetchImpl = async () => { throw new TypeError('fetch failed') }
  const v10 = createStrictAutoGrabTransport({ fetchImpl, rawFetchImpl: fetchImpl, timeoutMs: 200 })
  const run = v10.beginRun({ targetId: 1 })
  for (const eid of [101, 102, 103, 104]) await v10.seasonal.searchAnimetosho({ eid, deadlineAt: realNow() + 30_000 })
  const v10Trace = await v10.endRun(run)
  assert.equal(v10Trace.requests.at(-1).skipped, 'host_breaker_open')
})

await ok('R2: cascade runtime inputs are retried until served; the caller gets the served Response and keeps its own abort', async () => {
  const seadex = 'https://releases.moe/api/collections/entries/records?filter=alID%3D1&expand=trs'
  const slow = 'https://releases.moe/api/collections/entries/records?filter=alID%3D2&expand=trs'
  const h = servedHarness({
    answer: (url, n) => url === seadex ? (n === 1 ? reply(500, 'oops') : n === 2 ? reply(200, 'not json') : reply(200, '{"items":[]}'))
      : url === slow ? 'hang' : reply(404)
  })
  const window = {}
  const restore = h.transport.install(window)
  try {
    const run = h.transport.beginRun({ targetId: 1 })
    const res = await fetch(seadex)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { items: [] }, 'the served body reaches the caller unread')
    const budget = new AbortController()
    const mine = new Error('my_budget')
    setTimeout(() => budget.abort(mine), 20)
    await assert.rejects(fetch(slow, { signal: budget.signal }), (error) => error === mine, 'the caller sees its own abort reason')
    const trace = await h.transport.endRun(run)
    const [served, aborted] = trace.requests
    assert.deepEqual(served.attempts.map(a => [a.status, a.error]), [[500, 'HTTP 500'], [200, 'parse:invalid_json'], [200, null]])
    assert.equal(served.sourceValidation?.valid, true)
    assert.equal(aborted.error, 'caller_aborted')
    assert.ok(trace.requests.every(r => servedRequestIssue(r, { policy: h.policy }) === null))
    assert.deepEqual(trace.runtimeInputs.requestIds, [1, 2])
  } finally { restore() }
})

await ok('a v11 row whose cascade scheduled SeaDex must carry its SeaDex lookup (an offline-gated [] without a request is an integrity failure)', async () => {
  const h = servedHarness({ answer: () => reply(200, '{"page":1,"perPage":50,"totalItems":0,"totalPages":0,"items":[]}') })
  const restore = h.transport.install({})
  let asked, silent
  try {
    let run = h.transport.beginRun({ targetId: 21 })
    await fetch('https://releases.moe/api/collections/entries/records?expand=trs&filter=alID=21&perPage=50')
    asked = await h.transport.endRun(run)
    run = h.transport.beginRun({ targetId: 21 })
    silent = await h.transport.endRun(run)
  } finally { restore() }
  const debug = { hostsScheduled: ['seadex', 'nyaa'], hostsSkipped: [{ host: 'animetosho', reason: 'missing_eid' }] }
  assert.equal(answerDrivenSeadexLookupIssue({ transport: asked, cascade: { debug } }, 21), null)
  assert.equal(answerDrivenSeadexLookupIssue({ transport: silent, cascade: { debug } }, 21), 'candidate_pool_seadex_lookup_missing')
  assert.equal(answerDrivenSeadexLookupIssue({ transport: asked, cascade: { debug } }, 22), 'candidate_pool_seadex_lookup_missing', 'the lookup of another target does not count')
  assert.equal(answerDrivenSeadexLookupIssue({ transport: silent, cascade: { debug: { hostsScheduled: ['nyaa'], hostsSkipped: [] } } }, 21), null, 'not scheduled, not required')
  assert.equal(answerDrivenSeadexLookupIssue({ transport: { ...silent, version: 'strict-autograb-transport-v10' }, cascade: { debug } }, 21), null, 'v10 rows keep their old checks')
})

await ok('R2: a transient 408 (or a Cloudflare challenge) on a curated .torrent is retried, so the curated size is the torrent size', async () => {
  const { hydrateCuratedUnknownSizes } = await import('../common/modules/seasonal/grab/curatedSize.js')
  const torrent = bencode.encode({ announce: 'http://nyaa.tracker.wf:7777/announce',
    info: { name: 'Boundary Show - 01.mkv', length: 1_400_000_000, 'piece length': 16384, pieces: Buffer.alloc(20) } })
  for (const [first, headers] of [[200, {}], [408, {}], [403, { 'cf-mitigated': 'challenge' }]]) {
    const h = servedHarness({ answer: (_url, n) => n === 1 && first !== 200 ? reply(first, 'try later', headers) : reply(200, torrent) })
    const restore = h.transport.install({})
    try {
      const run = h.transport.beginRun({ selftest: `curated-${first}` })
      const item = { title: 'Boundary Show - 01', host: 'seadex', seadex: true, size: 0, link: `https://nyaa.si/view/${2104724 + first}` }
      await hydrateCuratedUnknownSizes([item], { unbounded: true })
      const trace = await h.transport.endRun(run)
      const request = trace.requests.find(r => /download/.test(r.url))
      assert.equal(item.size, 1_400_000_000, `first answer ${first}: the size is the torrent's`)
      assert.equal(request.attempts.length, first === 200 ? 1 : 2)
      assert.equal(trace.deferred, null)
    } finally { restore() }
  }
})

await ok('R2: out-of-run fetches (existence, metadata, ani.zip) use the same policy and are saved with the row', async () => {
  const view = 'https://nyaa.si/view/2104724'
  const h = servedHarness({ policy: { patienceMs: 5_000 }, answer: (url, n) => url === view ? (n < 3 ? reply(503) : reply(404, 'deleted')) : reply(503) })
  h.transport.takeOutOfRunTrace()
  const run = h.transport.beginRun({ targetId: 1 })
  await assert.rejects(h.transport.fetchPostCascadeVerification(view, { redirect: 'manual' }), /during_active_run/)
  const trace = await h.transport.endRun(run)
  const existence = await h.transport.fetchPostCascadeVerification(view, { redirect: 'manual' })
  assert.equal(existence.status, 404, 'a nyaa view 404 is a definitive answer (deleted), returned to the caller')
  const log = h.transport.takeOutOfRunTrace()
  assert.equal(log.requests.length, 1)
  assert.equal(log.requests[0].cascadeRunId, trace.runId)
  assert.equal(log.requests[0].attempts.length, 3)
  assert.deepEqual(outOfRunTransportIssues(log, { cascadeRunId: trace.runId, policy: h.policy }), [])
  assert.deepEqual(outOfRunTransportIssues(log, { cascadeRunId: 'another-run', policy: h.policy }), ['out_of_run_transport_request_identity_invalid'])
  assert.equal(answerDrivenRowDeferred({ ...trace, outOfRun: log }), false)
  // Patience runs out on a metadata mirror: the row is deferred and nothing else is sent.
  await assert.rejects(h.transport.fetchPostCascadeVerification('https://nyaa.si/download/2104724.torrent'), /request_deferred/)
  await assert.rejects(h.transport.fetchPostCascadeVerification('https://example.org/x.torrent'), /request_deferred:run_deferred/)
  const deferredLog = h.transport.takeOutOfRunTrace()
  assert.equal(deferredLog.deferred.requestId, 1)
  assert.equal(deferredLog.requests[1].skipped, RUN_DEFERRED_SKIP_REASON)
  assert.deepEqual(outOfRunTransportIssues(deferredLog, { policy: h.policy }), [])
  assert.ok(answerDrivenRowDeferred({ deferred: null, outOfRun: deferredLog }))
  assert.equal(h.transport.takeOutOfRunTrace().requests.length, 0, 'taking the log starts the next row clean')
})

await ok('R2/R7: served operations (magnet metadata, UDP scrapes) are retried until served, stored, and defer the row when patience runs out', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { openResponseStore } = await import('./strict-response-store.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-served-ops-'))
  try {
    const store = openResponseStore({ dir })
    const h = servedHarness({ answer: () => reply(404) })
    h.transport.useAnswerStore({ store })
    const magnet = `magnet:?xt=urn:btih:${'ab'.repeat(20)}`
    let joins = 0
    // A swarm that answers on the third join: two timeouts are not an answer, the metadata is.
    const operate = async () => {
      joins++
      if (joins < 3) throw Object.assign(new Error('timeout:magnet_metadata_timeout_no_peers'), { code: 'MAGNET_TIMEOUT' })
      return { status: 200, bytes: new TextEncoder().encode('d4:infod4:name1:xee') }
    }
    h.transport.takeOutOfRunTrace({ rowStart: true })
    const served = await h.transport.servedOperation({ method: 'MAGNET', url: magnet, kind: 'magnet_metadata', operate })
    assert.equal(await served.text(), 'd4:infod4:name1:xee')
    const again = await h.transport.servedOperation({ method: 'MAGNET', url: magnet, kind: 'magnet_metadata', operate })
    assert.equal(await again.text(), 'd4:infod4:name1:xee')
    assert.equal(joins, 3, 'stored: the second ask joined no swarm')
    const log = h.transport.takeOutOfRunTrace()
    assert.deepEqual(log.requests.map(r => [r.method, r.transportMethod, r.attempts.length, r.store?.from]),
      [['MAGNET', 'outOfRunOperation', 3, 'network'], ['MAGNET', 'outOfRunOperation', 1, 'run']])
    assert.deepEqual(outOfRunTransportIssues(log, { policy: h.policy, requireStore: true }), [])
    const forged = structuredClone(log)
    forged.requests[0].url = 'magnet:?xt=urn:btih:abc&tr=http://tracker.example/announce?passkey=1'
    assert.deepEqual(outOfRunTransportIssues(forged, { policy: h.policy }), ['out_of_run_transport_request_identity_invalid'])
    // A UDP operation that never answers (no tracker kind: v74's deadline is for trackers): retried until patience runs out,
    // then the row is deferred.
    h.transport.takeOutOfRunTrace({ rowStart: true })
    const silent = h.transport.servedOperation({ method: 'UDP', url: `udp://probe.example.org:1337/scrape?info_hash=${'cd'.repeat(20)}`,
      kind: 'udp_probe', freshness: true, operate: async () => { throw new Error('network: udp timeout') } })
    await assert.rejects(silent, /request_deferred:patience_exhausted/)
    await assert.rejects(h.transport.servedOperation({ method: 'MAGNET', url: magnet, kind: 'magnet_metadata', operate }), /run_deferred/)
    const deferred = h.transport.takeOutOfRunTrace()
    assert.equal(deferred.deferred.requestId, 1)
    assert.ok(deferred.requests[0].attempts.length > 3)
    assert.deepEqual(outOfRunTransportIssues(deferred, { policy: h.policy }), [])
    assert.ok(answerDrivenRowDeferred({ deferred: null, outOfRun: deferred }))
    // v74: a tracker check is never a wait. A tracker that never answers ends at the wall-clock deadline
    // (STRICT_TRACKER_DEADLINE_MS, waits included), recorded and stored as `tracker_deadline`: its count unknown, never a deferral.
    const { isUnansweredOutcome } = await import('../.local/scripts/strict-autograb-transport.mjs')
    h.transport.takeOutOfRunTrace({ rowStart: true })
    let deadAsked = 0
    const deadTracker = (n = 0) => h.transport.servedOperation({ method: 'UDP', url: `udp://dead.example.org:6969/scrape?info_hash=${String(n).padStart(2, '0').repeat(20)}`,
      kind: 'announce_scrape', freshness: true, unansweredAfterMs: 120_000, operate: async () => { deadAsked++; throw new Error('network: udp deadline') } })
    const silence = await deadTracker()
    assert.ok(isUnansweredOutcome(silence.status, new Uint8Array(await silence.arrayBuffer())), 'the silence is the recorded outcome')
    const again2 = await deadTracker()
    assert.ok(isUnansweredOutcome(again2.status, new Uint8Array(await again2.arrayBuffer())), 'and it is served again from the store')
    const silentLog = h.transport.takeOutOfRunTrace()
    assert.equal(silentLog.deferred, null, 'a dead tracker never defers the row')
    assert.equal(silentLog.requests[0].unanswered.reason, STRICT_TRACKER_DEADLINE_REASON)
    assert.equal(silentLog.requests[0].unanswered.patienceMs, STRICT_TRACKER_DEADLINE_MS)
    assert.ok(silentLog.requests[0].unanswered.elapsedMs + silentLog.requests[0].unanswered.nextDelayMs >= STRICT_TRACKER_DEADLINE_MS)
    assert.ok(silentLog.requests[0].attempts.length >= 1)
    assert.equal(silentLog.requests[1].store.from, 'run')
    assert.deepEqual(outOfRunTransportIssues(silentLog, { policy: h.policy, requireStore: true }), [])
    const forgedSilence = structuredClone(silentLog)
    forgedSilence.requests[0].unanswered.patienceMs = 10 * h.policy.patienceMs
    assert.deepEqual(outOfRunTransportIssues(forgedSilence, { policy: h.policy }), ['out_of_run_transport_request_unanswered_invalid'])
    const otherKind = structuredClone(silentLog)
    otherKind.requests[0].request.payload.kind = 'existence'
    assert.deepEqual(outOfRunTransportIssues(otherKind, { policy: h.policy }), ['out_of_run_transport_request_unanswered_invalid'])
    const early = structuredClone(silentLog)
    early.requests[0].unanswered.elapsedMs = 1
    early.requests[0].unanswered.nextDelayMs = 0
    assert.deepEqual(outOfRunTransportIssues(early, { policy: h.policy }), ['out_of_run_transport_request_unanswered_invalid'],
      'a deadline recorded before the deadline is refused')
    // Three checks in a row past the deadline open the breaker: the next check asks nothing (`tracker_outage`, no attempt).
    h.transport.takeOutOfRunTrace({ rowStart: true })
    await deadTracker(1)
    await deadTracker(2)
    const askedBefore = deadAsked
    const skipped = await deadTracker(3)
    assert.ok(isUnansweredOutcome(skipped.status, new Uint8Array(await skipped.arrayBuffer())))
    assert.equal(deadAsked, askedBefore, 'an open breaker asks nothing')
    const outageLog = h.transport.takeOutOfRunTrace()
    const outage = outageLog.requests.at(-1)
    assert.equal(outage.unanswered.reason, STRICT_TRACKER_OUTAGE_REASON)
    assert.equal(outage.attempts.length, 0)
    assert.deepEqual(outOfRunTransportIssues(outageLog, { policy: h.policy, requireStore: true }), [])
    const forgedOutage = structuredClone(outageLog)
    forgedOutage.requests.at(-1).attempts = structuredClone(outageLog.requests[0].attempts)
    forgedOutage.requests.at(-1).attemptCount = forgedOutage.requests.at(-1).attempts.length
    assert.notDeepEqual(outOfRunTransportIssues(forgedOutage, { policy: h.policy }), [], 'an outage that asked is refused')
    // The cool-down ends: the tracker is asked again.
    h.tick(STRICT_TRACKER_OUTAGE_COOLDOWN_MS + 1)
    h.transport.takeOutOfRunTrace({ rowStart: true })
    const askedAtEnd = deadAsked
    await deadTracker(4)
    assert.ok(deadAsked > askedAtEnd, 'asked again after the cool-down')
    h.transport.takeOutOfRunTrace()
    // One join with a 1 ms window: the transport asks at least twice, and a forged one-attempt silence is refused.
    h.transport.takeOutOfRunTrace({ rowStart: true })
    let oneJoin = 0
    await h.transport.servedOperation({ method: 'MAGNET', url: `magnet:?xt=urn:btih:${'ef'.repeat(20)}`, kind: 'magnet_metadata', unansweredAfterMs: 1,
      operate: async () => { oneJoin++; h.tick(5); throw Object.assign(new Error('timeout:magnet_metadata_timeout_no_peers'), { code: 'MAGNET_TIMEOUT' }) } })
    const shortLog = h.transport.takeOutOfRunTrace()
    assert.equal(oneJoin, STRICT_UNANSWERED_MIN_ATTEMPTS, 'a silence is recorded only after the minimum number of attempts')
    assert.deepEqual(outOfRunTransportIssues(shortLog, { policy: h.policy, requireStore: true }), ['out_of_run_transport_request_unanswered_invalid'],
      'a 1 ms magnet window is not the 60 s one the report requires')
    assert.deepEqual(outOfRunTransportIssues(shortLog, { policy: h.policy, requireStore: true, unansweredWindows: { magnet_metadata: 1 } }), [])
    const oneAttempt = structuredClone(shortLog)
    const [first, last] = oneAttempt.requests[0].attempts
    oneAttempt.requests[0].attempts = [{ ...last, attempt: 1, startedAt: first.startedAt }]
    oneAttempt.requests[0].attemptCount = 1
    oneAttempt.requests[0].unanswered.elapsedMs = servedChainMs(oneAttempt.requests[0].attempts)
    assert.deepEqual(outOfRunTransportIssues(oneAttempt, { policy: h.policy, unansweredWindows: { magnet_metadata: 1 } }),
      ['out_of_run_transport_request_unanswered_invalid'], 'a one-attempt silence is refused')
    // Live mode: a measurement of now (freshness) from an earlier row is asked again; a magnet is not.
    h.tick(60_000)
    h.transport.takeOutOfRunTrace({ rowStart: true })
    let udpAsks = 0
    const udpOp = () => h.transport.servedOperation({ method: 'UDP', url: `udp://tracker.example.org:1337/scrape?info_hash=${'ef'.repeat(20)}`,
      kind: 'announce_scrape', freshness: true, operate: async () => { udpAsks++; return { status: 200, bytes: new TextEncoder().encode('{"packets":[]}') } } })
    await udpOp()
    await udpOp()
    assert.equal(udpAsks, 1, 'within one row the measurement is stored')
    h.tick(60_000)
    h.transport.takeOutOfRunTrace({ rowStart: true })
    await udpOp()
    await h.transport.servedOperation({ method: 'MAGNET', url: magnet, kind: 'magnet_metadata', operate })
    assert.equal(udpAsks, 2, 'the next row measures again')
    assert.equal(joins, 3, 'immutable metadata is never asked again')
    store.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

await ok('R4 / v74: a v4 tracker that answers its second attempt is served; a host back-off pushing it past the deadline of its check leaves its count unknown', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { openResponseStore } = await import('./strict-response-store.mjs')
  const { createHostPacer } = await import('./strict-host-pacing.mjs')
  const { isUnansweredOutcome } = await import('../.local/scripts/strict-autograb-transport.mjs')
  const outcome = async (priorFailures) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-tracker-backoff-'))
    try {
      let clock = Date.UTC(2026, 9, 20, 12)
      const now = () => clock
      const pacer = createHostPacer(undefined, { now, setTimer: (fn, ms) => { clock += Math.max(0, ms); const t = setTimeout(fn, 0); return t } })
      const host = 'flaky.tracker.example'
      // Earlier rows: the tracker did not reply to their attempts, so its back-off grew (to 32 s and beyond).
      for (let i = 0; i < priorFailures; i++) {
        const release = await pacer.acquire(host, null, { reportsStart: true })
        release.started()
        release()
        pacer.noteOutcome(host, { failed: true })
      }
      const transport = createStrictAutoGrabTransport({ deterministic: true, fetchImpl: async () => { throw new Error('no fetch') },
        now, random: () => 0, sleepImpl: async (ms) => { clock += ms }, trackerOutages: new Map() })
      const store = openResponseStore({ dir })
      transport.useAnswerStore({ store, hostPacer: pacer })
      transport.takeOutOfRunTrace({ rowStart: true, rowId: 1 })
      let n = 0
      const response = await transport.servedOperation({
        method: 'UDP', url: `udp://${host}:6969/scrape?info_hash=${'ab'.repeat(20)}`, kind: 'announce_scrape', pacingHost: host,
        freshness: true, unansweredAfterMs: STRICT_UNANSWERED_WINDOWS.announce_scrape,
        operate: async () => {
          n++
          if (n === 1) { clock += 10_000; throw new Error('network: udp timeout') }
          clock += 300
          return { status: 200, bytes: new TextEncoder().encode(JSON.stringify({ packets: ['a', 'b'], remoteAddress: '1.2.3.4' })) }
        }
      })
      const bytes = new Uint8Array(await response.arrayBuffer())
      const log = transport.takeOutOfRunTrace()
      store.close()
      assert.deepEqual(outOfRunTransportIssues(log, { requireStore: true, policy: log.retryPolicy }), [])
      return { attempts: n, outcome: isUnansweredOutcome(response.status, bytes) ? 'silence' : `answer ${response.status}` }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  const fresh = await outcome(0)
  const backedOff = await outcome(6)
  assert.deepEqual(fresh, { attempts: 2, outcome: 'answer 200' })
  // v74 (owner 2026-11-01, "dont wait on any source"): the tracker's check ends at its wall-clock deadline, waits included, so a
  // back-off past it leaves the count unknown (`tracker_deadline`) instead of holding the row.
  assert.deepEqual(backedOff, { attempts: 1, outcome: 'silence' }, 'a back-off past the deadline is no longer waited out')
})

await ok('F1: a refused tracker is labelled so only after the same 20 s window as a silence; only a refusal or a timeout is neutral for the host back-off; search hosts unchanged', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { openResponseStore } = await import('./strict-response-store.mjs')
  const { createHostPacer } = await import('./strict-host-pacing.mjs')
  const { isUnansweredOutcome } = await import('../.local/scripts/strict-autograb-transport.mjs')
  const { servedRefusalError, servedNoReplyAttempt, STRICT_REFUSED_REASON } = v11
  // The classifier: connection-level, definitive failures only. A lost route is this machine's own network
  // (never a refusal); a UDP reset never reaches Node on Windows (a closed UDP port is a silence there).
  for (const [error, method, refused] of [
    ['network: http ECONNREFUSED', 'GET', true], ['network: http EHOSTUNREACH', 'GET', false], ['network: http ENETUNREACH', 'GET', false],
    ['network: udp send ENETUNREACH 198.51.100.9:6969', 'UDP', false],
    ['network: http ERR_TLS_CERT_ALTNAME_INVALID', 'GET', true], ['network: http CERT_HAS_EXPIRED', 'GET', true], ['network: http EPROTO', 'GET', true],
    ['network: udp recvmsg ECONNRESET', 'UDP', false], ['network: udp send ECONNREFUSED', 'UDP', true],
    ['network: http ECONNRESET', 'GET', false], ['network: http ETIMEDOUT', 'GET', false], ['network: udp deadline', 'UDP', false],
    ['network: dns EAI_AGAIN', 'UDP', false], ['HTTP 521', 'GET', false], ['timeout:10000ms', 'GET', false], ['ECONNREFUSED', 'GET', false]
  ]) assert.equal(servedRefusalError(error, method), refused, `${error} (${method})`)
  // No reply: a refusal or a timeout only (these alone are neutral for the host back-off).
  for (const [attempt, method, noReply] of [
    [{ error: 'network: http ECONNREFUSED' }, 'GET', true], [{ error: 'network: udp deadline' }, 'UDP', true],
    [{ error: 'network: http ABORT_ERR' }, 'GET', true], [{ error: 'network: http TimeoutError' }, 'GET', true],
    [{ error: 'network: http ETIMEDOUT' }, 'GET', true], [{ error: 'timeout:30000ms', timeout: true }, 'GET', true],
    [{ error: 'network: http ECONNRESET' }, 'GET', false], [{ error: 'network: http EPIPE' }, 'GET', false],
    [{ error: 'network: http fetch_failed' }, 'GET', false], [{ error: 'network: udp send ENETUNREACH' }, 'UDP', false],
    [{ error: 'HTTP 521', status: 521 }, 'GET', false], [{ error: 'network: http ECONNREFUSED', status: 200 }, 'GET', false]
  ]) assert.equal(servedNoReplyAttempt(attempt, method), noReply, `${attempt.error} (${method})`)
  const run = async ({ errors, priorFailures = 0 }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-tracker-refused-'))
    try {
      let clock = Date.UTC(2026, 9, 21, 12)
      const now = () => clock
      const pacer = createHostPacer(undefined, { now, setTimer: (fn, ms) => { clock += Math.max(0, ms); return setTimeout(fn, 0) } })
      const host = 'refusing.tracker.example'
      for (let i = 0; i < priorFailures; i++) {
        const release = await pacer.acquire(host, null, { reportsStart: true })
        release.started()
        release()
        pacer.noteOutcome(host, { failed: true })
      }
      const before = pacer.stats()[`host:${host}`]?.backoffMs ?? 0
      const transport = createStrictAutoGrabTransport({ deterministic: true, fetchImpl: async () => { throw new Error('no fetch') },
        now, random: () => 0, sleepImpl: async (ms) => { clock += ms }, trackerOutages: new Map() })
      const store = openResponseStore({ dir })
      transport.useAnswerStore({ store, hostPacer: pacer })
      transport.takeOutOfRunTrace({ rowStart: true, rowId: 1 })
      let n = 0
      const response = await transport.servedOperation({
        method: 'GET', url: `http://${host}:6969/scrape?info_hash=${'%CD'.repeat(20)}`, kind: 'announce_scrape', pacingHost: host,
        freshness: true, unansweredAfterMs: STRICT_UNANSWERED_WINDOWS.announce_scrape, refusalIsOutcome: true,
        operate: async () => {
          const error = errors[Math.min(n, errors.length - 1)]
          n++
          clock += error === 'network: http ETIMEDOUT' ? 10_000 : /ECONNREFUSED|ECONNRESET|ENETUNREACH/.test(String(error)) ? 3 : 2_600
          // A number is an HTTP answer with that status (a 5xx: the tracker answered, overloaded).
          if (typeof error === 'number') return { status: error, bytes: new TextEncoder().encode('busy') }
          throw new Error(error)
        }
      })
      const bytes = new Uint8Array(await response.arrayBuffer())
      const log = transport.takeOutOfRunTrace()
      store.close()
      assert.deepEqual(outOfRunTransportIssues(log, { requireStore: true }), [])
      return { attempts: n, silence: isUnansweredOutcome(response.status, bytes), reason: log.requests[0].unanswered?.reason,
        backoffBefore: before, backoffAfter: pacer.stats()[`host:${host}`].backoffMs }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
  // A tracker refusing every connection (anidex.moe live): labelled `tracker_refused` when the same served
  // window as a silence ends (fast refusals: 1+2+4+8 s of delays, five asks), never after two asks.
  const refused = await run({ errors: ['network: http ECONNREFUSED'] })
  assert.deepEqual(refused, { attempts: 5, silence: true, reason: STRICT_REFUSED_REASON, backoffBefore: 0, backoffAfter: 0 })
  const refusedAfterBackoff = await run({ errors: ['network: http ECONNREFUSED'], priorFailures: 4 })
  assert.equal(refusedAfterBackoff.backoffAfter, refusedAfterBackoff.backoffBefore, 'a refusal neither grows nor resets the back-off')
  // v74: the back-off grown by earlier rows pushes the next ask past the check's wall-clock deadline: the count reads unknown.
  assert.deepEqual({ attempts: refusedAfterBackoff.attempts, silence: refusedAfterBackoff.silence, reason: refusedAfterBackoff.reason },
    { attempts: 2, silence: true, reason: STRICT_TRACKER_DEADLINE_REASON })
  // A tracker that refuses for about a second (a restart) and then answers: its answer is used.
  const restart = await run({ errors: ['network: http ECONNREFUSED', 'network: http ECONNREFUSED', 200] })
  assert.deepEqual({ attempts: restart.attempts, silence: restart.silence, reason: restart.reason }, { attempts: 3, silence: false, reason: undefined })
  // This machine losing its route for a second is no refusal, and the tracker's later answer is used.
  const blip = await run({ errors: ['network: http ENETUNREACH', 'network: http ENETUNREACH', 200] })
  assert.deepEqual({ attempts: blip.attempts, silence: blip.silence }, { attempts: 3, silence: false })
  const lostRoute = await run({ errors: ['network: http ENETUNREACH'] })
  assert.equal(lostRoute.reason, REQUEST_DEFERRED_REASON, 'a lost route is a silence, never a refusal')
  // An overloaded tracker resetting connections fast still backs its host off (politeness), every row.
  const resetting = await run({ errors: ['network: http ECONNRESET'] })
  assert.equal(resetting.reason, REQUEST_DEFERRED_REASON)
  assert.ok(resetting.backoffAfter > resetting.backoffBefore, 'a fast ECONNRESET grows the back-off')
  const resettingAfterBackoff = await run({ errors: ['network: http ECONNRESET'], priorFailures: 3 })
  assert.ok(resettingAfterBackoff.backoffAfter > resettingAfterBackoff.backoffBefore, 'a fast ECONNRESET keeps growing the back-off')
  // A silence first, then refusals: not a refusal; the silence window decides (served time, 20 s).
  const mixed = await run({ errors: ['network: http ETIMEDOUT', 'network: http ECONNREFUSED'] })
  assert.equal(mixed.reason, REQUEST_DEFERRED_REASON)
  assert.ok(mixed.attempts > 2)
  // No reply at all (a silence) is neutral for the back-off too: the window, not the back-off, bounds the asks.
  const silent = await run({ errors: ['network: http ETIMEDOUT'], priorFailures: 2 })
  assert.equal(silent.reason, REQUEST_DEFERRED_REASON)
  assert.equal(silent.backoffAfter, silent.backoffBefore, 'a silent tracker neither grows nor resets the back-off')
  // A tracker that answers 5xx (overloaded) still backs its host off.
  const busy = await run({ errors: [521] })
  assert.equal(busy.reason, REQUEST_DEFERRED_REASON)
  assert.ok(busy.backoffAfter > busy.backoffBefore, 'an HTTP 5xx answer grows the back-off')
  // Only the tracker kinds opt in; a search, a magnet or an existence check keeps retry-until-served.
  const h = servedHarness({ answer: () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }),
    policy: { patienceMs: 5_000 } })
  await assert.rejects(h.transport.servedOperation({ method: 'MAGNET', url: `magnet:?xt=urn:btih:${'12'.repeat(20)}`, kind: 'magnet_metadata',
    unansweredAfterMs: 60_000, refusalIsOutcome: true, operate: async () => { throw new Error('network: http ECONNREFUSED') } }), /strict_transport_refusal_outcome_invalid/)
  h.transport.takeOutOfRunTrace({ rowStart: true })
  await assert.rejects(h.transport.fetchPostCascadeVerification('https://nyaa.si/view/1'), /request_deferred:patience_exhausted/)
  const searchLog = h.transport.takeOutOfRunTrace()
  assert.ok(searchLog.requests[0].attempts.length > 2 && searchLog.requests[0].unanswered == null, 'nyaa keeps retry-until-served')
})

await ok('R2/R8: a tracker scrape retried until served still binds to its receipt (profile v14)', async () => {
  const hash = 'ff'.repeat(20)
  const body = bencode.encode({ files: { [hash]: { complete: 5 } } })
  const h = servedHarness({ realClock: true, answer: (_url, n) => (n === 1 ? reply(503) : reply(200, body)) })
  const restore = h.transport.install({})
  let receipt, trace
  try {
    const run = h.transport.beginRun({ selftest: 'scrape' })
    receipt = await fetchSeederScrape([hash])
    trace = await h.transport.endRun(run)
  } finally { restore() }
  assert.equal(receipt.requests[0].status, 'fetched')
  assert.equal(trace.requests[0].attempts.length, 2)
  assert.deepEqual(await validateBenchmarkSeederTrace(trace, [receipt], 'all_content_verified_selection_v14'), [])
  const wrong = structuredClone(trace)
  wrong.requests[0].attempts.at(-1).sha256 = '0'.repeat(64)
  assert.ok((await validateBenchmarkSeederTrace(wrong, [receipt], 'all_content_verified_selection_v14')).includes('seeder_trace_attempt_mismatch'))
})

console.log('answer-driven cascade (R3)')

/**
 * A fake network with fixed ANSWERS and random TIMING: each attempt may be a 429, a 503 or a
 * hang, and every answer moves the cascade's clock forward by up to 9 s (a slow host). The
 * transport keeps its own real clock, so its patience is not consumed by the simulated waits.
 */
function flakyNetwork (seed) {
  let state = seed >>> 0
  const rand = () => { state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) >>> 0; return state / 2 ** 32 }
  const answers = (url) => {
    const { hostname, searchParams } = new URL(url)
    if (hostname === 'nyaa.si' && searchParams.get('page') === 'rss') {
      const q = searchParams.get('q') || ''
      const digest = sha1(q)
      // Some queries find nothing; the others one or two releases, fixed by the query text.
      if (digest[0] < '4') return reply(200, rss())
      const rows = [rssItem({ title: '[SubsPlease] Determinism Show - 01 (1080p) [ABCD1234]', id: 3000000 + parseInt(digest.slice(0, 5), 16) % 1000, hash: sha1(`a${q}`), seeders: 5 + parseInt(digest[1], 16) })]
      if (digest[2] > '8') rows.push(rssItem({ title: '[Erai-raws] Determinism Show - 01 [720p]', id: 4000000 + parseInt(digest.slice(5, 10), 16) % 1000, hash: sha1(`b${q}`), seeders: 3 }))
      return reply(200, rss(...rows))
    }
    // NyaaCacheV2 (asked only by today's transport) holds an older listing: one cache-only release.
    if (hostname === 'cache.animetosho.net') {
      const q = searchParams.get('q') || ''
      return reply(200, rss(rssItem({ title: '[OldGroup] Determinism Show - 01 [480p]', id: 5000000 + parseInt(sha1(q).slice(0, 5), 16) % 1000, hash: sha1(`c${q}`), seeders: 40 })))
    }
    if (hostname === 'feed.animetosho.net') return reply(200, '[]')
    return reply(404, '')
  }
  let logicalClock = realNow()
  return {
    now: () => logicalClock,
    fetchImpl: async (input, init = {}) => {
      const url = String(input?.url || input)
      const roll = rand()
      await new Promise(resolve => setTimeout(resolve, Math.floor(rand() * 4)))
      if (roll < 0.15) return reply(429, '', { 'retry-after': '0' })
      if (roll < 0.25) return reply(503, '')
      if (roll < 0.3) return hang(init.signal)
      logicalClock += Math.floor(rand() * 9_000)
      const out = answers(url)
      Object.defineProperty(out, 'url', { value: url })
      return out
    }
  }
}

const cascadeTarget = {
  titles: ['Determinism Show', 'Determinism no Show'], displayTitle: 'Determinism Show', rawSearchTitles: ['Determinism Show'],
  nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV', duration: 24, seasonHint: 1, anidbAid: 77, anidbEid: 88
}
const cascadeSettings = { groups: [], usenet: { enabled: false } }

/** One row: a fresh transport over the flaky network, the cascade over that transport. */
async function cascadeRow (seed, { answerDriven }) {
  const net = flakyNetwork(seed)
  const transport = createStrictAutoGrabTransport(answerDriven
    ? { deterministic: true, fetchImpl: net.fetchImpl, rawFetchImpl: net.fetchImpl, now: realNow, servedRetryPolicy: servedRetryPolicy({ attemptTimeoutMs: 40 }), sleepImpl: async () => {} }
    : { fetchImpl: net.fetchImpl, rawFetchImpl: net.fetchImpl, now: realNow, timeoutMs: 40 })
  const restore = transport.install({})
  const original = { ...SEASONAL }
  Object.assign(SEASONAL, transport.seasonal)
  const asked = []
  const searchNyaa = SEASONAL.searchNyaa
  SEASONAL.searchNyaa = (q, opts) => { asked.push(opts); return searchNyaa(q, opts) }
  Date.now = net.now
  resetHostBreakers()
  try {
    const run = transport.beginRun({ targetId: seed })
    const result = await cascadeSearch({ ...cascadeTarget }, cascadeSettings, { modal: false, serial: true, requestGapMs: 1, answerDriven })
    const trace = await transport.endRun(run)
    return {
      pool: result.items.map(item => item.infoHash),
      pick: result.item?.infoHash || null,
      reason: result.reason || null,
      queries: result.debug.queryHits.map(hit => `${hit.role}:${hit.q}:${hit.count}`),
      served: trace.requests.filter(r => r.ok).map(r => r.url).sort(),
      trace,
      asked
    }
  } finally {
    Date.now = realNow
    Object.assign(SEASONAL, original)
    restore()
  }
}

await ok('R3: two answer-driven runs over the same answers, with random latencies, 429s, 5xx and timeouts, build the same pool and pick', async () => {
  const runs = []
  for (const seed of [1, 2, 3, 4]) runs.push(await cascadeRow(seed, { answerDriven: true }))
  for (const run of runs) {
    assert.ok(run.pool.length > 0, 'the fixture has releases')
    assert.ok(run.trace.requests.some(r => r.attempts.length > 1), 'the network really was flaky')
    assert.ok(run.trace.requests.every(r => !String(r.url || '').startsWith('https://cache.animetosho.net/')), 'R1: no cache route')
    assert.ok(run.asked.length > 0 && run.asked.every(opts => !Object.hasOwn(opts, 'cacheFallback') && opts.deadlineAt === undefined),
      'every nyaa search the cascade makes carries no cache flag (no mirror is asked) and no deadline')
    assert.ok(run.trace.requests.every(r => servedRequestIssue(r, { policy: run.trace.retryPolicy }) === null))
    assert.equal(run.trace.sourceHealth.verdict, 'healthy')
    assert.equal(run.trace.deferred, null)
  }
  for (const run of runs.slice(1)) {
    assert.deepEqual(run.pool, runs[0].pool, 'same pool, same order')
    assert.equal(run.pick, runs[0].pick, 'same pick')
    assert.equal(run.reason, runs[0].reason)
    assert.deepEqual(run.queries, runs[0].queries, 'same ladder, same answers, same order')
    assert.deepEqual(run.served, runs[0].served, 'same set of answered requests')
  }
})

await ok('R3 contrast: today\'s cascade and transport over the same harness do not agree with themselves (and the app path is unchanged)', async () => {
  const runs = []
  for (const seed of [1, 2, 3, 4]) runs.push(await cascadeRow(seed, { answerDriven: false }))
  const signature = run => JSON.stringify([run.pool, run.pick, run.queries])
  if (process.env.V11_DEBUG) for (const run of runs) console.log(signature(run), run.trace.requests.map(r => `${r.host}:${r.status}:${r.error}`).join(' '))
  assert.ok(new Set(runs.map(signature)).size > 1, 'timing changed the pool, the ladder or the pick')
  assert.ok(runs.every(run => run.asked.every(opts => !Object.hasOwn(opts, 'cacheFallback'))), 'the app path carries no cache flag either (it asks no mirror)')
  assert.ok(runs.every(run => run.trace.version === 'strict-autograb-transport-v10'))
})

console.log(`strict transport v11 self-test passed (${passed} checks)`)
// The disabled network leaves common/modules/networking.js's offline monitor polling forever;
// every check above has already passed (a failure throws before reaching this line).
process.exit(0)
