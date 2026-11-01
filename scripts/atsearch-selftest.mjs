/**
 * Anime Tosho search sources: nyaa.si alone (retried with backoff, never a mirror) in the app and
 * NyaaCacheV2 as nyaa.si's error fallback in the strict benchmark transport only, seeder hints, the nyaa
 * deletion check, Anime Tosho NEW's Torznab route, the removed `.org` archive and the Anime
 * Tosho host breakers. No network: Electron's `net` and every IPC answer are scripted.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/atsearch-selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { readFileSync } from 'node:fs'

// —— Scripted Electron `net`: each request is answered by `globalThis.__atsearchNet(url)` ——
const electronStub = `
import { EventEmitter } from 'node:events'
export const requests = []
export const net = {
  request: (opts) => {
    requests.push(opts.url)
    const req = new EventEmitter()
    req.setHeader = () => {}
    req.abort = () => { req.aborted = true }
    req.end = () => setImmediate(() => {
      const answer = globalThis.__atsearchNet(opts.url)
      if (answer.hang) return
      if (answer.error) { req.emit('error', new Error(answer.error)); return }
      const res = new EventEmitter()
      res.statusCode = answer.status
      res.headers = answer.headers || {}
      req.emit('response', res)
      setImmediate(() => { if (answer.body != null) res.emit('data', Buffer.from(answer.body)); res.emit('end') })
    })
    return req
  }
}
export const ipcMain = { handle () {}, on () {} }
export const app = { getPath: () => '.' }
export default { net, ipcMain, app }
`
const stubUrl = 'data:text/javascript,' + encodeURIComponent(electronStub)
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve (specifier, context, next) {
  if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(stubUrl)} }
  return next(specifier, context)
}`))
globalThis.fetch = async () => { throw new Error('atsearch selftest: network disabled') }

// The cascade reads `window.seasonal` once at import; install a scripted IPC surface first.
const seasonal = { calls: [] }
globalThis.window = globalThis
globalThis.seasonal = seasonal

const electron = await import(stubUrl)
const cache = await import('../common/modules/seasonal/grab/nyaaCache.js')
const existence = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { parseAnimetoshoTorznab, animetoshoTorznabUrl } = await import('../electron/src/main/seasonal/torznabParse.js')
const { mapAnimetoshoRow, withNzbVariants } = await import('../electron/src/main/seasonal/animetoshoParse.js')
const { createHostCircuitBreaker, hostBreakerFailureKind } = await import('../electron/src/main/seasonal/providerHealth.js')
const { mergeByHash } = await import('../common/modules/seasonal/grab/mergeByHash.js')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const { fetchSeederScrape, seederAvailability } = await import('../common/modules/seasonal/grab/seederScrape.js')
const { selectVerifiedRelease, screenNzbDelivery, screenNzbFallback, nzbSourceListed, nzbSourceListings, IN_BAND_UNUSABLE_REASONS } = await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { deliveryWalkFailureReason, reasonInfo } = await import('../common/modules/seasonal/grab/reasons.js')
const { fetchHostForTest, animetoshoTorznabRequest, timedFetchHost, cascadeSearch, resetHostBreakers, nyaaHealthForTest, settleNyaaSearchesForTest } = await import('../common/modules/seasonal/grab/cascadeSearch.js')
const retry = await import('../common/modules/seasonal/grab/nyaaRetry.js')
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
const nyaa = await import('../electron/src/main/seasonal/nyaa.js')
const { existenceGateProfile, deliveryTallyKey } = await import('./tv-selection-replay.mjs')

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

const HASH_A = 'a'.repeat(40)
const HASH_B = 'b'.repeat(40)
const rssItem = ({ title, link, guid, hash, seeders = 0, trusted = 'No' }) => `<item>
<title>${title}</title>
<link>${link}</link>
<guid isPermaLink="true">${guid}</guid>
<pubDate>Thu, 30 Apr 2026 20:46:07 -0000</pubDate>
<nyaa:seeders>${seeders}</nyaa:seeders>
<nyaa:leechers>0</nyaa:leechers>
<nyaa:downloads>0</nyaa:downloads>
<nyaa:infoHash>${hash}</nyaa:infoHash>
<nyaa:categoryId>1_2</nyaa:categoryId>
<nyaa:category>Anime - English-translated</nyaa:category>
<nyaa:size>988.7 MiB</nyaa:size>
<nyaa:comments>0</nyaa:comments>
<nyaa:trusted>${trusted}</nyaa:trusted>
<nyaa:remake>No</nyaa:remake>
</item>`
const rss = (...items) => `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:nyaa="https://nyaa.si/xmlns/nyaa" version="2.0">
<channel><title>Nyaa</title><link>https://nyaa.si/</link>
${items.join('\n')}
</channel></rss>`
const ORIGIN_ROW = rssItem({ title: '[Group] Boundary Show - 01 (1080p)', link: 'https://nyaa.si/download/2104724.torrent',
  guid: 'https://nyaa.si/view/2104724', hash: HASH_A, seeders: 12 })
const CACHE_ROW = rssItem({ title: '[Group] Boundary Show - 01 (1080p)', link: 'https://storage.animetosho.net/nyaasi_archive/201/d94.torrent',
  guid: 'https://cache.animetosho.net/nyaasi/view/2104724', hash: HASH_A, seeders: 0 })

console.log('nyaa search URLs: nyaa.si only; recorded NyaaCacheV2 traces still read')

/**
 * A NyaaCacheV2 row as recorded v9/v10 runs carry it (the transport's former normalisation):
 * the canonical nyaa view URL, the storage .torrent link, the stale count only as a hint.
 * @param {Record<string, any>} item
 */
const recordedCacheRow = item => {
  const identity = cache.nyaaIdentity(item)
  return { ...item, ...(identity ? { guid: identity.viewUrl, nyaaUrl: identity.viewUrl } : {}), seeders: null,
    seedersHint: item.seeders ?? null, discoveredVia: cache.NYAA_CACHE_PROVENANCE }
}

await ok('no search router is left for NyaaCacheV2: nyaa.si URLs only, recorded cache URLs and rows still read', async () => {
  for (const gone of ['nyaaSearchWithCacheFallback', 'normalizeNyaaCacheItem', 'nyaaOriginTimeoutMs', 'nyaaCacheTimeoutMs',
    'nyaaCacheFallbackEligible', 'NYAA_ORIGIN_TIMEOUT_MS', 'NYAA_CACHE_TIMEOUT_MS', 'NYAA_CACHE_MIN_BUDGET_MS', 'NYAA_CACHE_BREAKER_KEY']) {
    assert.equal(cache[gone], undefined, `nyaaCache.js no longer exports ${gone}`)
  }
  assert.equal(cache.nyaaRssUrl({ via: 'cache', domain: 'nyaa.si', category: '1_2', filter: '0', q: 'Boundary Show' }),
    'https://nyaa.si/?page=rss&c=1_2&f=0&q=Boundary%20Show', 'a search URL is nyaa.si, whatever a caller asks')
  assert.equal(cache.nyaaRssUrl({ domain: 'sukebei.nyaa.si', category: '1_1', filter: '2', q: 'x' }), 'https://sukebei.nyaa.si/?page=rss&c=1_1&f=2&q=x')
  // The report reads v9/v10 traces that carry cache requests, and their pools' cache rows.
  assert.deepEqual(cache.classifyNyaaSearchUrl('https://cache.animetosho.net/nyaasi/?page=rss&c=1_2&f=0&q=x'), { via: 'cache', host: 'nyaa', kind: 'rss' })
  const row = recordedCacheRow({ guid: 'https://cache.animetosho.net/nyaasi/view/7', infoHash: HASH_A, host: 'nyaa', seeders: 0 })
  assert.deepEqual([row.guid, row.seeders, row.seedersHint, row.discoveredVia], ['https://nyaa.si/view/7', null, 0, 'nyaa_cache'])
  assert.ok(existence.nyaaExistenceApplies(row), 'a recorded cache row still names the nyaa listing the deletion check asks')
})

console.log('app: nyaa.si only, retried with backoff, otherwise the next poll')

/**
 * The Electron retry loop without real waits (jitter pinned to its midpoint). Each wait
 * resolves at once and moves the client's clock to when it would have woken: `now()` is the
 * real clock plus that skip, so waits that overlap in real time overlap here too, and the
 * cascade's deadlines (real clock) are spent by them as they would be. Backoffs land in
 * `sleeps`, the host gate's pacing waits in `gateWaits`.
 */
function fakeRetryClock () {
  const clock = { sleeps: [], gateWaits: [], skew: 0, now: () => Date.now() + clock.skew }
  nyaa.setNyaaRetryDepsForTest({
    now: clock.now,
    sleep: async (ms, why) => {
      ;(why === 'gate' ? clock.gateWaits : clock.sleeps).push(ms)
      clock.skew = Math.max(clock.skew, clock.now() + Math.max(0, ms) - Date.now())
    },
    random: () => 0.5
  })
  return clock
}
/**
 * Real waits on a clock running `factor` times faster: concurrent searches really overlap and
 * interleave, as they would in the app, in a tenth of the time. A deadline taken from the real
 * clock when the run starts is reached at the same point of the fast clock.
 */
function dilatedRetryClock (factor = 10, random = () => 0.5) {
  const t0 = Date.now()
  const clock = { sleeps: [], gateWaits: [], now: () => t0 + (Date.now() - t0) * factor }
  nyaa.setNyaaRetryDepsForTest({
    now: clock.now,
    random,
    sleep: (ms, why) => {
      ;(why === 'gate' ? clock.gateWaits : clock.sleeps).push(ms)
      return new Promise(resolve => setTimeout(resolve, Math.max(0, ms) / factor))
    }
  })
  return clock
}
const CACHE_HOST = 'https://cache.animetosho.net/'
const AT_ROW = { title: '[SubsPlease] Boundary Show - 01 (1080p)', infoHash: HASH_B, link: `magnet:?xt=urn:btih:${HASH_B}`,
  guid: '417698', host: 'animetosho', seeders: 25, size: '1000000000', kind: 'torrent', trusted: true, episodeAddressed: true }
const AUTOGRAB_TARGET = { anilistId: 4242, anidbEid: 7, anidbAid: 8, titles: ['Boundary Show'], rawSearchTitles: ['Boundary Show'],
  displayTitle: 'Boundary Show', nextEpisode: 1, episodes: 12, latestAired: 12, seasonHint: 1, format: 'TV', resolution: '1080', duration: 24 }
const AUTOGRAB_SETTINGS = { enabled: true, resolution: '1080', groups: [], groupAllow: [], groupDeny: [], allowUntrustedDownloads: true,
  usenet: { enabled: false } }
const electronSearch = async (q, opts) => {
  try { return { ok: true, items: await nyaa.searchNyaa(q, opts) } } catch (error) { return { ok: false, items: [], error: String(error?.message || error) } }
}
const electronTop = async (q, opts) => {
  try { return { ok: true, items: await nyaa.searchNyaaTop(q, opts) } } catch (error) { return { ok: false, items: [], error: String(error?.message || error) } }
}

await ok('retry policy: 429/5xx/timeouts/network errors back off 1s, 2s, 4s with jitter, honour Retry-After, and stop', async () => {
  assert.equal(retry.parseRetryAfterMs('3'), 3000)
  assert.equal(retry.parseRetryAfterMs(new Date(15_000).toUTCString(), 10_000), 5000, 'an HTTP date counts from now')
  assert.equal(retry.parseRetryAfterMs('soon'), null)
  assert.equal(retry.parseRetryAfterMs(undefined), null)
  for (const status of [429, 500, 502, 503, 504]) assert.ok(retry.nyaaSearchRetryable({ status }), `HTTP ${status} is retried`)
  for (const status of [400, 403, 404]) assert.equal(retry.nyaaSearchRetryable({ status }), false, `HTTP ${status} is an answer`)
  assert.ok(retry.nyaaSearchRetryable(new Error('timeout 6000ms')))
  assert.ok(retry.nyaaSearchRetryable(new Error('net::ERR_CONNECTION_RESET')))
  assert.equal(retry.nyaaSearchRetryable({ code: 'HOST_DEADLINE_ABORTED' }), false)
  // Jitter stays within ±25% of 1s, 2s, 4s, and the cap holds.
  assert.deepEqual([1, 2, 3, 4].map(n => retry.nyaaRetryBackoffMs(n, retry.NYAA_RETRY_POLICY, () => 0.5)), [1000, 2000, 4000, 4000])
  assert.deepEqual([1, 2, 3].map(n => retry.nyaaRetryBackoffMs(n, retry.NYAA_RETRY_POLICY, () => 0)), [750, 1500, 3000])
  assert.deepEqual([1, 2, 3].map(n => retry.nyaaRetryBackoffMs(n, retry.NYAA_RETRY_POLICY, () => 1)), [1250, 2500, 5000])

  let clock = 0
  const sleeps = []
  const deps = { now: () => clock, sleep: async ms => { sleeps.push(ms); clock += ms }, random: () => 0.5 }
  const attempts = []
  const failing = (error) => async (timeoutMs, n) => { attempts.push({ n, timeoutMs }); throw error() }
  // Exhausted: four attempts, three waits, the last error rethrown with its count.
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, attempt: failing(() => Object.assign(new Error('HTTP 503'), { status: 503 })) }),
    error => error.message === 'HTTP 503' && error.attempts === 4 && error.gaveUp === 'exhausted')
  assert.deepEqual(sleeps, [1000, 2000, 4000])
  assert.deepEqual(attempts.map(a => a.timeoutMs), [6000, 6000, 6000, 6000], 'each attempt gets its own bounded timeout')
  // Retry-After longer than the backoff wins; one shorter never shortens it.
  sleeps.length = 0
  let calls = 0
  const recovered = await retry.nyaaSearchWithRetry({ ...deps, attempt: async () => {
    calls++
    if (calls === 1) throw Object.assign(new Error('HTTP 429'), { status: 429, retryAfterMs: 3000 })
    if (calls === 2) throw Object.assign(new Error('HTTP 503'), { status: 503, retryAfterMs: 500 })
    return ['row']
  } })
  assert.deepEqual(recovered, { items: ['row'], attempts: 3 })
  assert.deepEqual(sleeps, [3000, 2000])
  // A Retry-After past the cap ends the search now: the next poll asks again.
  sleeps.length = 0
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, attempt: async () => { throw Object.assign(new Error('HTTP 429'), { status: 429, retryAfterMs: 120_000 }) } }),
    error => error.gaveUp === 'retry_after' && error.attempts === 1)
  assert.deepEqual(sleeps, [])
  // An answer status is never retried.
  calls = 0
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, attempt: async () => { calls++; throw Object.assign(new Error('HTTP 404'), { status: 404 }) } }),
    error => error.gaveUp === 'not_retryable')
  assert.equal(calls, 1)
  // The deadline bounds the waits and caps each attempt: no retry starts without time to answer.
  attempts.length = 0
  sleeps.length = 0
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, deadlineAt: clock + 5000, attempt: failing(() => Object.assign(new Error('HTTP 502'), { status: 502 })) }),
    error => error.gaveUp === 'deadline' && error.message === 'HTTP 502' && error.attempts === 3)
  assert.deepEqual(sleeps, [1000, 2000], 'a third wait (4s) would leave no room for an attempt')
  assert.ok(attempts.every(a => a.timeoutMs <= 5000))
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, deadlineAt: clock, attempt: async () => { throw new Error('never') } }),
    error => error.code === 'HOST_DEADLINE_ABORTED' && error.attempts === 0)
})

await ok('retry loop: an attempt cut short by the caller\'s deadline is the caller\'s budget, a real nyaa failure before it is not', async () => {
  let clock = 0
  const deps = { now: () => clock, sleep: async ms => { clock += ms }, random: () => 0.5 }
  const timeout = (ms) => Object.assign(new Error(`timeout ${ms}ms`), { code: 'NYAA_TIMEOUT' })
  // Started with 2s of a 15s ladder left: the 2s attempt times out on the cut → host_deadline_aborted.
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, deadlineAt: clock + 2000,
    attempt: async (timeoutMs) => { clock += timeoutMs; throw timeout(timeoutMs) } }),
  error => error.code === 'HOST_DEADLINE_ABORTED' && error.message === 'host_deadline_aborted' && error.gaveUp === 'deadline' && /timeout/.test(error.cause.message))
  // A full 6s attempt that timed out is nyaa failing, even when the retry is then cut.
  clock = 0
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, deadlineAt: 12_000,
    attempt: async (timeoutMs) => { clock += timeoutMs; throw timeout(timeoutMs) } }),
  error => error.code === 'NYAA_TIMEOUT' && error.attempts === 2 && error.gaveUp === 'deadline')
  // A 429 first, then an attempt cut by the deadline: the 429 stands.
  clock = 0
  let n = 0
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, deadlineAt: 3000, attempt: async (timeoutMs) => {
    if (++n === 1) throw Object.assign(new Error('HTTP 429'), { status: 429 })
    clock += timeoutMs
    throw timeout(timeoutMs)
  } }), error => error.code === 'NYAA_TIMEOUT' && error.attempts === 2)
  // A cut attempt that answers is the answer.
  clock = 0
  assert.deepEqual(await retry.nyaaSearchWithRetry({ ...deps, deadlineAt: 1500, attempt: async () => ['row'] }), { items: ['row'], attempts: 1 })
  assert.equal(retry.nyaaAttemptTimedOut(timeout(5)), true)
  assert.equal(retry.nyaaAttemptTimedOut(Object.assign(new Error('HTTP 503'), { status: 503 })), false)
})

await ok('cascade result: only a deferral recorded before 2026-11-01 reads as nyaa_unavailable; a noted nyaa outage is no hold', async () => {
  assert.equal(retry.cascadeNyaaUnavailable({ ok: false, reason: retry.NYAA_UNAVAILABLE_REASON }), true)
  assert.equal(retry.cascadeNyaaUnavailable({ ok: false, pick: { deferred: retry.NYAA_UNAVAILABLE_REASON } }), true)
  for (const result of [{ ok: false, reason: 'no_result' }, { ok: false, reason: 'modal_no_pick', nyaaFailures: [{ host: 'nyaa', role: 'or', error: 'HTTP 503' }] },
    { ok: true, item: {}, nyaaFailures: [{ host: 'nyaa', role: 'or', error: 'HTTP 503' }] }, { ok: true, item: {} }, null]) {
    assert.equal(retry.cascadeNyaaUnavailable(result), false)
  }
})

await ok('cascade: a nyaa search still open when its host budget ran out is waited for before the cascade decides', async () => {
  const health = nyaaHealthForTest()
  let finish
  const open = new Promise(resolve => { finish = resolve }).then(() => { health.failures.push({ host: 'nyaa', role: 'or', error: 'HTTP 503 (4 attempts)' }) })
  health.pending.add(open)
  open.finally(() => health.pending.delete(open))
  setTimeout(() => finish(), 30)
  await settleNyaaSearchesForTest(health, 2000)
  assert.deepEqual(health.failures.map(f => f.error), ['HTTP 503 (4 attempts)'], 'the late failure counts')
  // One that never answers counts as failed once the wait is over.
  const hung = nyaaHealthForTest()
  hung.pending.add(new Promise(() => {}))
  await settleNyaaSearchesForTest(hung, 20)
  assert.equal(hung.failures.length, 1)
  assert.equal(hung.failures[0].role, 'unsettled')
})

await ok('Electron searchNyaa: a failing nyaa.si is retried (Retry-After honoured) and never answered by cache.animetosho.net', async () => {
  const clock = fakeRetryClock()
  try {
    nyaa.resetNyaaResponseCacheForTest()
    const url = 'https://nyaa.si/?page=rss&c=1_2&f=0&q=Boundary%20Show%2002'
    globalThis.__atsearchNet = u => u === url ? { status: 503, body: '' } : { status: 200, body: rss(CACHE_ROW) }
    electron.requests.length = 0
    await assert.rejects(nyaa.searchNyaa('Boundary Show 02'), /HTTP 503 \(4 attempts\)/)
    assert.deepEqual(electron.requests, [url, url, url, url], 'four attempts at nyaa.si, nothing else')
    assert.deepEqual(clock.sleeps, [1000, 2000, 4000])

    // 429 with Retry-After: 3 → the first wait is 3s, not 1s; then it answers.
    nyaa.resetNyaaHostGateForTest()
    clock.sleeps.length = 0
    let n = 0
    const limited = 'https://nyaa.si/?page=rss&c=1_2&f=0&q=Boundary%20Show%2003'
    globalThis.__atsearchNet = u => u !== limited ? { status: 404, body: '' }
      : ++n === 1 ? { status: 429, body: '', headers: { 'retry-after': '3' } } : { status: 200, body: rss(ORIGIN_ROW) }
    electron.requests.length = 0
    const rows = await nyaa.searchNyaa('Boundary Show 03')
    assert.deepEqual(clock.sleeps, [3000])
    assert.deepEqual(electron.requests, [limited, limited])
    assert.equal(rows[0].guid, 'https://nyaa.si/view/2104724')
    assert.equal(rows[0].seeders, 12)
    assert.equal(rows[0].discoveredVia, undefined)

    // Network errors and sukebei are retried the same way, on their own host only.
    nyaa.resetNyaaHostGateForTest()
    const sukebei = 'https://sukebei.nyaa.si/?page=rss&c=1_1&f=0&q=Boundary%20Show'
    globalThis.__atsearchNet = () => ({ error: 'net::ERR_CONNECTION_RESET' })
    electron.requests.length = 0
    await assert.rejects(nyaa.searchNyaa('Boundary Show', { domain: 'sukebei.nyaa.si' }), /ERR_CONNECTION_RESET/)
    assert.deepEqual(electron.requests, [sukebei, sukebei, sukebei, sukebei])

    // A 400 (over-long or malformed query) is nyaa's answer about the query: one request.
    nyaa.resetNyaaHostGateForTest()
    const bad = 'https://nyaa.si/?page=rss&c=1_2&f=0&q=Bad%20Query'
    globalThis.__atsearchNet = () => ({ status: 400, body: '' })
    electron.requests.length = 0
    assert.deepEqual(await nyaa.searchNyaa('Bad Query'), [])
    assert.deepEqual(electron.requests, [bad])

    // The seeder-sorted HTML listing is retried too, and never mirrored either.
    nyaa.resetNyaaHostGateForTest()
    globalThis.__atsearchNet = () => ({ status: 502, body: '' })
    electron.requests.length = 0
    await assert.rejects(nyaa.searchNyaaTop('Boundary Show'), /HTTP 502/)
    assert.equal(electron.requests.length, 4)
    assert.ok(electron.requests.every(u => u.startsWith('https://nyaa.si/')))
  } finally {
    nyaa.setNyaaRetryDepsForTest()
  }
})

await ok('Electron searchNyaa: a recovered retry is cached like a first-try answer; a failure is never cached', async () => {
  const clock = fakeRetryClock()
  try {
    nyaa.resetNyaaResponseCacheForTest()
    const url = 'https://nyaa.si/?page=rss&c=1_2&f=0&q=Recovering%20Show'
    let nyaaUp = false
    globalThis.__atsearchNet = u => u !== url ? { status: 404, body: '' } : nyaaUp ? { status: 200, body: rss(ORIGIN_ROW) } : { status: 503, body: '' }
    electron.requests.length = 0
    await assert.rejects(nyaa.searchNyaa('Recovering Show'), /HTTP 503/)
    nyaa.resetNyaaHostGateForTest()
    nyaaUp = true
    electron.requests.length = 0
    const again = await nyaa.searchNyaa('Recovering Show')
    assert.deepEqual(electron.requests, [url], 'the failure was not remembered: nyaa.si is asked again at once')
    assert.equal(again[0].seeders, 12)
    // Recovered on attempt 2 → remembered exactly like a first-try success.
    nyaa.resetNyaaResponseCacheForTest()
    let n = 0
    globalThis.__atsearchNet = u => u !== url ? { status: 404, body: '' } : ++n === 1 ? { error: 'net::ERR_TIMED_OUT' } : { status: 200, body: rss(ORIGIN_ROW) }
    electron.requests.length = 0
    clock.sleeps.length = 0
    const recovered = await nyaa.searchNyaa('Recovering Show')
    assert.deepEqual(recovered, again)
    assert.deepEqual(clock.sleeps, [1000])
    electron.requests.length = 0
    assert.deepEqual(await nyaa.searchNyaa('Recovering Show'), again)
    assert.deepEqual(electron.requests, [], 'served from the 5-minute response cache')
  } finally {
    nyaa.setNyaaRetryDepsForTest()
  }
})

await ok('Electron searchNyaa: the cascade deadline bounds the retries; nothing is sent past it', async () => {
  try {
    nyaa.resetNyaaResponseCacheForTest()
    const url = 'https://nyaa.si/?page=rss&c=1_2&f=0&q=Deadline%20Show'
    globalThis.__atsearchNet = u => u === url ? { hang: true } : { status: 200, body: rss(CACHE_ROW) }
    electron.requests.length = 0
    const started = Date.now()
    // Only the deadline cut it short: the ladder's budget ran out, nyaa did not fail.
    await assert.rejects(nyaa.searchNyaa('Deadline Show', { deadlineAt: started + 300 }), error => error.message === 'host_deadline_aborted')
    assert.ok(Date.now() - started < 2000, 'the attempt timeout is capped by the deadline')
    assert.deepEqual(electron.requests, [url], 'no retry starts without time left to answer, and no mirror is asked')
    electron.requests.length = 0
    await assert.rejects(nyaa.searchNyaa('Deadline Show', { deadlineAt: Date.now() - 1 }), /host_deadline_aborted/)
    assert.deepEqual(electron.requests, [], 'nothing is sent past the deadline')
    // Through the ladder: a search the deadline cut is not a nyaa failure (no deferral), as before.
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    globalThis.__atsearchNet = u => u.startsWith('https://nyaa.si/') ? { hang: true } : { status: 404, body: '' }
    const health = nyaaHealthForTest()
    const rows = await fetchHostForTest('nyaa', { ...AUTOGRAB_TARGET, anilistId: 4301, titles: ['Deadline Show'], rawSearchTitles: ['Deadline Show'] },
      { mergeAllQueries: false, seasonalSettings: {}, deadlineAt: Date.now() + 300, nyaaHealth: health, pickBest: true })
    assert.deepEqual(rows, [])
    assert.deepEqual(health.failures, [], 'a truncated ladder is not "nyaa unavailable"')
  } finally {
    nyaa.setNyaaRetryDepsForTest()
  }
  // The strict benchmark's answer-driven cascade is an explicit opt-in the app never sets.
  const cascadeSource = readFileSync(new URL('../common/modules/seasonal/grab/cascadeSearch.js', import.meta.url), 'utf8')
  assert.match(cascadeSource, /const answerDriven = !modal && opts\.answerDriven === true/, 'answer-driven is an explicit opt-in')
})

await ok('no app nyaa search path asks NyaaCacheV2: Electron client, cascade ladders, modal, wizard, prior-episode probe', async () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  const electronNyaa = read('electron/src/main/seasonal/nyaa.js')
  assert.doesNotMatch(electronNyaa, /nyaaSearchWithCacheFallback|via: 'cache'|cacheBreaker|NYAA_CACHE|cache\.animetosho/)
  for (const file of ['common/modules/seasonal/grab/cascadeSearch.js', 'common/modules/seasonal/grab/client.js',
    'common/modules/seasonal/grab/torrentSearch.js', 'common/routes/seasonal/components/PerShowOverridesPanel.svelte',
    'common/modules/seasonal/grab/priorProbe.js']) {
    assert.doesNotMatch(read(file), /nyaaCacheFallback|cacheFallback/, `${file} carries no cache-fallback flag any more`)
  }
  // Behaviour, not just source: a hanging and a failing nyaa.si through the real ladder.
  const clock = fakeRetryClock()
  try {
    nyaa.resetNyaaResponseCacheForTest()
    for (const answer of [{ status: 503, body: '' }, { error: 'net::ERR_NAME_NOT_RESOLVED' }]) {
      nyaa.resetNyaaHostGateForTest()
      globalThis.__atsearchNet = url => url.startsWith(CACHE_HOST) ? { status: 200, body: rss(CACHE_ROW) } : answer
      seasonal.searchNyaa = electronSearch
      seasonal.searchNyaaTop = electronTop
      electron.requests.length = 0
      const health = nyaaHealthForTest()
      const rows = await fetchHostForTest('nyaa', { ...AUTOGRAB_TARGET, anilistId: 4300 }, { mergeAllQueries: false, seasonalSettings: {},
        deadlineAt: Date.now() + 15_000, nyaaHealth: health })
      assert.deepEqual(rows, [])
      assert.ok(health.failures.length > 0, 'the failure is recorded, not read as "no rows"')
      assert.ok(electron.requests.length > 0 && electron.requests.every(url => !url.startsWith(CACHE_HOST)))
    }
  } finally {
    nyaa.setNyaaRetryDepsForTest()
  }
})

await ok('AutoGrab: after exhausted retries nyaa counts as no rows, Anime Tosho\'s row is picked and the outage is noted', async () => {
  const clock = fakeRetryClock()
  try {
    nyaa.resetNyaaResponseCacheForTest()
    resetHostBreakers()
    seasonal.searchAnimetosho = async opts => ({ ok: true, items: opts.eid ? [{ ...AT_ROW }] : [] })
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    // Control: nyaa.si answers (with nothing) → the Anime Tosho row is picked.
    globalThis.__atsearchNet = url => url.startsWith('https://nyaa.si/') ? { status: 200, body: rss() } : { status: 404, body: '' }
    const control = await cascadeSearch({ ...AUTOGRAB_TARGET }, AUTOGRAB_SETTINGS, { serial: true, requestGapMs: 1 })
    assert.equal(control.ok, true, `control picks the AT row (${control.reason})`)
    assert.equal(control.item.infoHash, HASH_B)

    nyaa.resetNyaaResponseCacheForTest()
    resetHostBreakers()
    globalThis.__atsearchNet = url => url.startsWith('https://nyaa.si/') ? { status: 503, body: '', headers: { 'retry-after': '2' } }
      : url.startsWith(CACHE_HOST) ? { status: 200, body: rss(CACHE_ROW) } : { status: 404, body: '' }
    electron.requests.length = 0
    clock.sleeps.length = 0
    const out = await cascadeSearch({ ...AUTOGRAB_TARGET }, AUTOGRAB_SETTINGS, { serial: true, requestGapMs: 1 })
    // The owner, 2026-11-01: "dont wait on any source just note the outage and return 0".
    assert.equal(out.ok, true, `the pick goes ahead without nyaa (${out.reason})`)
    assert.equal(out.item.infoHash, HASH_B, 'Anime Tosho\'s row')
    assert.equal(retry.cascadeNyaaUnavailable(out), false, 'no deferral')
    assert.equal(out.debug.deferred, undefined)
    assert.ok(out.sourceOutages.some(o => o.host === 'nyaa' && /HTTP 503/.test(o.error)), JSON.stringify(out.sourceOutages))
    assert.ok(out.nyaaFailures.some(f => /HTTP 503 \(4 attempts\)/.test(f.error)), JSON.stringify(out.nyaaFailures))
    // A search in flight beside it stops at its next attempt once the host gate opens.
    assert.ok(out.nyaaFailures.every(f => /HTTP 503 \([1-4] attempts\)|^HTTP 503$|nyaa failing, not asked/.test(f.error)), JSON.stringify(out.nyaaFailures))
    assert.ok(out.items.some(item => item.infoHash === HASH_B), 'the AT row was in the pool')
    assert.ok(clock.sleeps.length >= 3 && clock.sleeps.every(ms => ms >= 2000), 'every backoff honoured Retry-After: 2')
    assert.ok(electron.requests.every(url => !url.startsWith(CACHE_HOST)), 'cache.animetosho.net is never contacted')
    assert.ok(!out.debug.waves.some(w => w.wave === 'E' || w.wave === 'F'), 'no later wave runs on a broken nyaa')
    const firstQuery = electron.requests[0]
    assert.ok(electron.requests.filter(url => url === firstQuery).length === 4, 'the failing query was retried within the attempt')

    // The client writes no retry-next-poll event for it: the outage rides on the pick's own event.
    const client = readFileSync(new URL('../common/modules/seasonal/grab/client.js', import.meta.url), 'utf8')
    assert.ok(!/NYAA_UNAVAILABLE_REASON|nyaaUnavailable\(/.test(client), 'the client never defers for nyaa')
    assert.match(client, /sourceOutages: outages,/)
  } finally {
    nyaa.setNyaaRetryDepsForTest()
    resetHostBreakers()
  }
})

await ok('AutoGrab: with nyaa down, the release index\'s stored answer joins the pool; an index that is down or slow is a noted outage of 0 rows, never a hold', async () => {
  const clock = fakeRetryClock()
  const search = await import('../common/modules/seasonal/grab/releaseIndexSearch.js')
  const INDEX_HASH = 'e'.repeat(40)
  try {
    seasonal.searchAnimetosho = async opts => ({ ok: true, items: opts.eid ? [{ ...AT_ROW }] : [] })
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    globalThis.__atsearchNet = url => {
      if (url.startsWith('https://nyaa.si/')) return { status: 503, body: '', headers: { 'retry-after': '2' } }
      return url.startsWith(CACHE_HOST) ? { status: 200, body: rss(CACHE_ROW) } : { status: 404, body: '' }
    }
    const run = async (status, rows) => {
      nyaa.resetNyaaResponseCacheForTest()
      resetHostBreakers()
      search.setReleaseIndexCandidateSource(() => rows)
      search.setReleaseIndexStatus(() => status)
      return cascadeSearch({ ...AUTOGRAB_TARGET }, AUTOGRAB_SETTINGS, { serial: true, requestGapMs: 1 })
    }
    const answered = await run('ok', [{ btih: INDEX_HASH, name: `[Idx] ${AUTOGRAB_TARGET.titles?.[0] || 'Show'} - 0${AUTOGRAB_TARGET.nextEpisode || 1}`, nyaa: 77, size: 1 }])
    assert.equal(answered.ok, true, `the pick goes ahead (${answered.reason})`)
    assert.equal(answered.item.infoHash, HASH_B, 'a listed row first; the index row is a lead')
    assert.ok(answered.items.some(item => item.infoHash === INDEX_HASH && item.idLead), 'the index row is in the pool, as a lead')
    assert.ok(!answered.sourceOutages.some(o => o.host === 'releaseindex'), 'an answering index is no outage')
    assert.ok(answered.sourceOutages.some(o => o.host === 'nyaa'), 'nyaa\'s outage is noted')
    // The index down or not answered yet: 0 rows, the outage noted, and the pick goes ahead on what the hosts answered.
    for (const [status, error] of [['outage', 'release index unavailable'], ['pending', 'release index had not answered']]) {
      const out = await run(status, [])
      assert.equal(out.ok, true, `${status}: no hold (${out.reason})`)
      assert.equal(out.item.infoHash, HASH_B)
      assert.ok(out.sourceOutages.some(o => o.host === 'releaseindex' && o.error === error), `${status}: ${JSON.stringify(out.sourceOutages)}`)
      assert.ok(!out.items.some(item => item.releaseIndex), `${status}: 0 index rows`)
    }
  } finally {
    search.setReleaseIndexCandidateSource(null)
    search.setReleaseIndexStatus(null)
    nyaa.setNyaaRetryDepsForTest()
    resetHostBreakers()
    clock.sleeps.length = 0
  }
})

await ok('AutoGrab: a nyaa search that recovers on retry behaves exactly like a first-try success', async () => {
  const clock = fakeRetryClock()
  try {
    seasonal.searchAnimetosho = async opts => ({ ok: true, items: opts.eid ? [{ ...AT_ROW }] : [] })
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    const NYAA_ROW = rssItem({ title: '[Group] Boundary Show - 01 (1080p)', link: 'https://nyaa.si/download/2104724.torrent',
      guid: 'https://nyaa.si/view/2104724', hash: HASH_A, seeders: 40, trusted: 'Yes' })
    const run = async (failFirst) => {
      nyaa.resetNyaaResponseCacheForTest()
      resetHostBreakers()
      const seen = new Map()
      globalThis.__atsearchNet = url => {
        if (!url.startsWith('https://nyaa.si/')) return { status: 404, body: '' }
        const n = (seen.get(url) || 0) + 1
        seen.set(url, n)
        if (failFirst && n === 1) return { status: 503, body: '' }
        return { status: 200, body: rss(NYAA_ROW) }
      }
      clock.sleeps.length = 0
      const out = await cascadeSearch({ ...AUTOGRAB_TARGET }, AUTOGRAB_SETTINGS, { serial: true, requestGapMs: 1 })
      return { out, sleeps: clock.sleeps.slice() }
    }
    const first = await run(false)
    const recovered = await run(true)
    assert.deepEqual(first.sleeps, [])
    assert.ok(recovered.sleeps.length > 0 && recovered.sleeps.every(ms => ms === 1000), 'every query failed once and recovered on its first retry')
    assert.equal(first.out.ok, true)
    assert.equal(recovered.out.nyaaFailures, undefined)
    for (const key of ['ok', 'reason', 'item', 'items', 'skips', 'kind']) {
      assert.deepEqual(recovered.out[key], first.out[key], `same ${key}`)
    }
    assert.deepEqual(recovered.out.pick, first.out.pick)
    assert.deepEqual(recovered.out.debug.queryHits, first.out.debug.queryHits)
  } finally {
    nyaa.setNyaaRetryDepsForTest()
    resetHostBreakers()
  }
})

console.log('app: one nyaa host gate per process (pacing, Retry-After, fail fast)')

await ok('host gate: retries keep the start gap, a Retry-After holds back every search, a healthy host is not paced', async () => {
  const clock = 0
  const gate = retry.createNyaaHostGate()
  const P = retry.NYAA_GATE_POLICY
  // Healthy: first requests keep the ladder's own pacing (none added here).
  gate.started('nyaa', clock)
  assert.deepEqual(gate.plan('nyaa', { retry: false, nowMs: clock + 10 }), { startAt: clock + 10, cause: null, paced: false, at: clock + 10 })
  // A retry waits for the gap after the host's last start, whichever search made it.
  assert.deepEqual(gate.plan('nyaa', { retry: true, nowMs: clock + 10 }), { startAt: clock + P.minStartGapMs, cause: 'pacing', paced: true, at: clock + 10 })
  // A paced start (a retry) holds back a healthy host's first requests too: none lands next to it.
  gate.started('nyaa', clock + 700, { paced: true })
  assert.deepEqual(gate.plan('nyaa', { retry: false, nowMs: clock + 710 }), { startAt: clock + 700 + P.minStartGapMs, cause: 'pacing', paced: true, at: clock + 710 })
  assert.equal(gate.plan('nyaa', { retry: false, nowMs: clock + 1300 }).cause, null)
  // Failing: first requests are paced as well.
  gate.failed('nyaa', Object.assign(new Error('HTTP 503'), { status: 503 }), clock + 20)
  assert.equal(gate.plan('nyaa', { retry: false, nowMs: clock + 730 }).startAt, clock + 700 + P.minStartGapMs)
  // A Retry-After (or a bare 429) delays every search at that host, not other hosts.
  gate.failed('nyaa', Object.assign(new Error('HTTP 429'), { status: 429, retryAfterMs: 3000 }), clock + 40)
  assert.deepEqual(gate.plan('nyaa', { retry: false, nowMs: clock + 50 }), { startAt: clock + 3040, cause: 'retry_after', paced: true, at: clock + 50 })
  assert.deepEqual(gate.plan('sukebei', { retry: false, nowMs: clock + 50 }), { startAt: clock + 50, cause: null, paced: false, at: clock + 50 })
  gate.failed('sukebei', Object.assign(new Error('HTTP 429'), { status: 429 }), clock + 60)
  assert.equal(gate.plan('sukebei', { retry: false, nowMs: clock + 60 }).startAt, clock + 60 + P.rateLimitPauseMs)
  // An answer clears "failing" and an open gate; a Retry-After the host sent still stands.
  gate.answered('nyaa')
  assert.equal(gate.plan('nyaa', { retry: false, nowMs: clock + 3100 }).cause, null)
  assert.equal(gate.openError('nyaa', clock + 3100), null)
})

/**
 * A tiny scheduler for the retry loop: sleeps wake in time order on a virtual clock, so several
 * searches really interleave. `lateMs` makes every gate timer fire that much late (a busy event
 * loop), as a real timer can.
 */
function virtualScheduler ({ lateMs = 0 } = {}) {
  const v = { clock: 0, timers: [] }
  v.now = () => v.clock
  v.sleep = (ms, why) => new Promise(resolve => v.timers.push({ at: v.clock + Math.max(0, ms) + (why === 'gate' ? lateMs : 0), resolve }))
  v.drain = async (run) => {
    let settled = false
    run.finally(() => { settled = true })
    for (let spins = 0; spins < 5000 && !settled; spins++) {
      await new Promise(resolve => setImmediate(resolve))
      if (!v.timers.length) continue
      v.timers.sort((a, b) => a.at - b.at)
      const next = v.timers.shift()
      v.clock = Math.max(v.clock, next.at)
      next.resolve()
    }
    return run
  }
  return v
}

await ok('host gate: a Retry-After stops searches already waiting for their slot; every start is >= the gap after the last real send', async () => {
  const P = retry.NYAA_GATE_POLICY
  for (const lateMs of [0, 37]) {
    const v = virtualScheduler({ lateMs })
    const gate = retry.createNyaaHostGate()
    // The host is failing: every first request is paced 600 ms apart through the gate.
    gate.failed('nyaa', Object.assign(new Error('HTTP 503'), { status: 503 }), 0)
    const starts = []
    let first429At = null
    const attempt = async () => {
      starts.push(v.clock)
      if (first429At == null) {
        first429At = v.clock
        throw Object.assign(new Error('HTTP 429'), { status: 429, retryAfterMs: 4000 })
      }
      return ['row']
    }
    // Six searches hold gate slots (planned 600 ms apart) when the first one gets 429 Retry-After: 4.
    const run = Promise.allSettled(Array.from({ length: 6 }, () =>
      retry.nyaaSearchWithRetry({ now: v.now, sleep: v.sleep, random: () => 0.5, gate, attempt, deadlineAt: 25_000 })))
    const results = await v.drain(run)
    assert.ok(results.every(r => r.status === 'fulfilled'), JSON.stringify(results.map(r => r.reason?.message)))
    const inside = starts.filter(at => at > first429At && at < first429At + 4000)
    assert.deepEqual(inside, [], `lateMs=${lateMs}: starts ${starts.join(',')} inside the Retry-After pause after ${first429At}`)
    const gaps = starts.slice(1).map((at, i) => at - starts[i])
    assert.ok(gaps.every(gap => gap >= P.minStartGapMs), `lateMs=${lateMs}: gaps ${gaps.join(',')} (each measured from the real send)`)
  }
})

await ok('host gate: the start gap holds in the whole milliseconds the gate records, whatever the clock reads between plan and send', async () => {
  const P = retry.NYAA_GATE_POLICY
  const v = virtualScheduler()
  v.clock = 10_000
  const gate = retry.createNyaaHostGate()
  // The host is failing: every first request is paced through the gate.
  gate.failed('nyaa', Object.assign(new Error('HTTP 503'), { status: 503 }), v.clock)
  // A clock that reads fractions of a millisecond and now and then a little earlier than its last read (a process clock
  // resyncing): a start recorded on a read after the plan landed 599.x ms after the last one (the live arm saw 599 ms).
  const jitter = [0.4, -0.9, 0.2, -0.6, 0.95, -0.3]
  let reads = 0
  const now = () => v.clock + jitter[reads++ % jitter.length]
  const recorded = []
  const attempt = async () => { recorded.push(gate.snapshot('nyaa').lastStartAt); return ['row'] }
  const results = await v.drain(Promise.allSettled(Array.from({ length: 8 }, () =>
    retry.nyaaSearchWithRetry({ now, sleep: v.sleep, random: () => 0.5, gate, attempt, deadlineAt: 70_000 }))))
  assert.ok(results.every(r => r.status === 'fulfilled'), JSON.stringify(results.map(r => r.reason?.message)))
  assert.equal(recorded.length, 8)
  assert.ok(recorded.every(Number.isInteger), `whole milliseconds: ${recorded.join(',')}`)
  const gaps = recorded.slice(1).map((at, i) => at - recorded[i])
  assert.ok(gaps.every(gap => gap >= P.minStartGapMs), `recorded gaps ${gaps.join(',')}`)
})

await ok('host gate: after a success, a healthy host\'s first request never lands next to another search\'s retry', async () => {
  const v = virtualScheduler()
  const gate = retry.createNyaaHostGate()
  const P = retry.NYAA_GATE_POLICY
  const starts = []
  let n = 0
  // Search A fails once (503), then answers on its retry; B, C and D are first requests that a
  // ladder launches 300 ms apart (as an unpaced caller could), after A's answer cleared "failing".
  const attemptA = async () => { starts.push(['A', v.clock]); if (++n === 1) throw Object.assign(new Error('HTTP 503'), { status: 503 }); return ['a'] }
  const first = (name) => async () => { starts.push([name, v.clock]); return [name] }
  const a = retry.nyaaSearchWithRetry({ now: v.now, sleep: v.sleep, random: () => 0.5, gate, attempt: attemptA, deadlineAt: 60_000 })
  const later = (name, at) => new Promise(resolve => v.timers.push({ at, resolve })).then(() =>
    retry.nyaaSearchWithRetry({ now: v.now, sleep: v.sleep, random: () => 0.5, gate, attempt: first(name), deadlineAt: 60_000 }))
  const run = Promise.all([a, later('B', 1100), later('C', 1300), later('D', 5000)])
  await v.drain(run)
  const at = Object.fromEntries(starts.map(([name, t]) => [name, t]))
  assert.ok(at.B - starts.filter(([name]) => name === 'A')[1][1] >= P.minStartGapMs, `B after A's retry: ${JSON.stringify(starts)}`)
  assert.ok(at.C - at.B >= P.minStartGapMs, `C after B, which the gate held back: ${JSON.stringify(starts)}`)
  assert.equal(at.D, 5000, 'nothing paced recently: a healthy host is not slowed')
})

await ok('host gate: two searches failing side by side never start closer than the gap; a Retry-After to one delays the other', async () => {
  let clock = 0
  const deps = { now: () => clock, random: () => 0.5 }
  const gate = retry.createNyaaHostGate()
  // A tiny scheduler: sleeps wake in time order, so the two searches really interleave.
  const timers = []
  const sleep = ms => new Promise(resolve => timers.push({ at: clock + Math.max(0, ms), resolve }))
  const starts = []
  let n = 0
  const attempt = async () => {
    starts.push(clock)
    if (++n === 1) throw Object.assign(new Error('HTTP 429'), { status: 429, retryAfterMs: 2500 })
    throw Object.assign(new Error('HTTP 503'), { status: 503 })
  }
  const run = Promise.allSettled([
    retry.nyaaSearchWithRetry({ ...deps, sleep, gate, attempt, deadlineAt: 60_000 }),
    retry.nyaaSearchWithRetry({ ...deps, sleep, gate, attempt, deadlineAt: 60_000 })
  ])
  for (let spins = 0; spins < 200; spins++) {
    await new Promise(resolve => setImmediate(resolve))
    if (!timers.length) continue
    timers.sort((a, b) => a.at - b.at)
    const next = timers.shift()
    clock = Math.max(clock, next.at)
    next.resolve()
  }
  const [a, b] = await run
  assert.equal(a.status, 'rejected')
  assert.equal(b.status, 'rejected')
  const gaps = starts.slice(1).map((at, i) => at - starts[i])
  // The two first requests left together (the ladder paces those); every later start is a
  // retry, paced through the host's gate.
  assert.ok(gaps.slice(1).every(gap => gap >= retry.NYAA_GATE_POLICY.minStartGapMs), `starts ${starts.join(',')}`)
  assert.ok(starts[2] >= 2500, 'the second search waited out the Retry-After the first one received')
})

await ok('host gate: once a search gave up on a failing host, the next ones fail at once without a request', async () => {
  let clock = 0
  const deps = { now: () => clock, sleep: async ms => { clock += ms }, random: () => 0.5 }
  const gate = retry.createNyaaHostGate()
  let requests = 0
  const failing = async () => { requests++; throw Object.assign(new Error('HTTP 503'), { status: 503 }) }
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, gate, attempt: failing }), error => error.gaveUp === 'exhausted' && error.attempts === 4)
  assert.equal(requests, 4)
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, gate, attempt: failing }),
    error => error.code === 'NYAA_GATE_OPEN' && error.gaveUp === 'gate_open' && /nyaa failing, not asked for 30s \(after: HTTP 503 \(4 attempts\)\)/.test(error.message))
  assert.equal(requests, 4, 'nothing sent while the gate is open')
  // Other host untouched; after openMs the host is asked again, and an answer closes the gate.
  assert.deepEqual(await retry.nyaaSearchWithRetry({ ...deps, gate, host: 'sukebei', attempt: async () => ['row'] }), { items: ['row'], attempts: 1 })
  clock += retry.NYAA_GATE_POLICY.openMs
  assert.deepEqual(await retry.nyaaSearchWithRetry({ ...deps, gate, attempt: async () => { requests++; return ['row'] } }), { items: ['row'], attempts: 1 })
  assert.equal(requests, 5)
  // A Retry-After past what one search waits for opens the gate for that long (capped).
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, gate, attempt: async () => { throw Object.assign(new Error('HTTP 429'), { status: 429, retryAfterMs: 120_000 }) } }),
    error => error.gaveUp === 'retry_after')
  clock += 60_000
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, gate, attempt: failing }), error => error.code === 'NYAA_GATE_OPEN')
  // A Retry-After that outlasts a later search's budget fails it (nyaa asked us to wait), never a silent deadline.
  const g2 = retry.createNyaaHostGate()
  g2.failed('nyaa', Object.assign(new Error('HTTP 429'), { status: 429, retryAfterMs: 20_000 }), clock)
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, gate: g2, deadlineAt: clock + 5000, attempt: async () => ['never'] }),
    error => error.code === 'NYAA_RETRY_AFTER' && error.gaveUp === 'retry_after')
  // The host's pacing alone running past the budget is the caller's deadline, as before.
  const g3 = retry.createNyaaHostGate()
  g3.failed('nyaa', Object.assign(new Error('HTTP 503'), { status: 503 }), clock)
  g3.started('nyaa', clock + 10_000)
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, gate: g3, deadlineAt: clock + 5000, attempt: async () => ['never'] }),
    error => error.code === 'HOST_DEADLINE_ABORTED')
  // A 4xx nyaa will not retry neither opens the gate nor counts as the host failing.
  const g4 = retry.createNyaaHostGate()
  await assert.rejects(retry.nyaaSearchWithRetry({ ...deps, gate: g4, attempt: async () => { throw Object.assign(new Error('HTTP 403'), { status: 403 }) } }),
    error => error.gaveUp === 'not_retryable')
  assert.equal(g4.openError('nyaa', clock), null)
})

await ok('Electron ladder: retries are paced through the host gate (no two nyaa.si starts closer than the 600ms ladder gap)', async () => {
  // Jitter alternating high and low, so two searches' retries converge (the review's probe).
  let flip = 0
  const clock = dilatedRetryClock(10, () => (flip++ % 2 === 0 ? 1 : 0))
  try {
    nyaa.resetNyaaResponseCacheForTest()
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    const starts = []
    globalThis.__atsearchNet = url => {
      if (!url.startsWith('https://nyaa.si/')) return { status: 404, body: '' }
      // The start the host gate recorded for this send (every request records one before it is sent): read here, on the fast
      // clock, a send's few real milliseconds of event-loop hops would read as tens of milliseconds and flake the gap.
      starts.push(nyaa.nyaaHostGateSnapshotForTest('nyaa').lastStartAt)
      return { status: 503, body: '' }
    }
    const health = nyaaHealthForTest()
    // The ladder's own 600ms start gap, on the fast clock (60ms real).
    await fetchHostForTest('nyaa', { ...AUTOGRAB_TARGET, anilistId: 4302, nextEpisode: 3, titles: ['Boundary Show', 'Kyoukai Show'] },
      { mergeAllQueries: true, seasonalSettings: {}, deadlineAt: Date.now() + 15_000, nyaaHealth: health, pickBest: true, requestGapMs: 60, serial: true })
    assert.ok(starts.length >= 5, `${starts.length} requests`)
    const gaps = starts.slice(1).map((at, i) => at - starts[i])
    // Before the gate: 97ms between two searches' retries (or 0: a send the gate never recorded). The ladder's own real-timer gap
    // aside (60ms real, whole milliseconds on the fast clock), >= 600.
    assert.ok(Math.min(...gaps) >= 550, `starts ${starts.map(at => at - starts[0]).join(',')}`)
    assert.ok(clock.gateWaits.length > 0, 'some retry waited for the host gate')
    assert.ok(health.failures.length >= 1)
  } finally {
    nyaa.setNyaaRetryDepsForTest()
  }
})

await ok('modal on a failing nyaa: one search\'s retries, then the listing stops asking (not every query four times)', async () => {
  const clock = dilatedRetryClock(10)
  try {
    nyaa.resetNyaaResponseCacheForTest()
    resetHostBreakers()
    seasonal.searchAnimetosho = async () => ({ ok: true, items: [] })
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    globalThis.__atsearchNet = url => url.includes('nyaa.si/') ? { status: 503, body: '' } : { status: 404, body: '' }
    electron.requests.length = 0
    const out = await cascadeSearch({ ...AUTOGRAB_TARGET, nextEpisode: 3, titles: ['Boundary Show', 'Kyoukai Show'] }, AUTOGRAB_SETTINGS, { modal: true })
    const nyaaRequests = electron.requests.filter(url => url.includes('nyaa.si/'))
    const distinct = new Set(nyaaRequests).size
    console.log(`    modal: ${nyaaRequests.length} nyaa requests for ${distinct} queries, ${out.nyaaFailures?.length} failures`)
    assert.ok(out.nyaaFailures.length >= 1)
    assert.ok(out.sourceOutages.some(o => o.host === 'nyaa'), 'the listing names nyaa as down')
    assert.equal(retry.cascadeNyaaUnavailable(out), false, 'a listing never defers')
    // Before: every query of every wave, each four times (40 requests for 10 queries). Now the
    // first wave (4 queries in flight together) is all that is sent, and its retries stop once
    // one search has given up (the host gate), so no query is asked four times but that one.
    assert.ok(distinct <= 4, `${distinct} queries: no later wave asks a failing nyaa`)
    assert.ok(nyaaRequests.length < 4 * distinct, `${nyaaRequests.length} requests for ${distinct} queries`)
    const perQuery = [...new Set(nyaaRequests)].map(url => nyaaRequests.filter(u => u === url).length)
    assert.ok(perQuery.filter(count => count === retry.NYAA_RETRY_POLICY.maxAttempts).length <= 1, `per query ${perQuery}`)
    assert.ok(clock.gateWaits.length > 0, 'retries were paced by the host gate')
  } finally {
    nyaa.setNyaaRetryDepsForTest()
    resetHostBreakers()
  }
})

await ok('a query nyaa refuses (HTTP 400/404) reads as no rows, loudly, and never defers the show; a 403 still does, visibly', async () => {
  const clock = fakeRetryClock()
  try {
    nyaa.resetNyaaResponseCacheForTest()
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    for (const status of [400, 404]) {
      nyaa.resetNyaaHostGateForTest()
      globalThis.__atsearchNet = url => url.startsWith('https://nyaa.si/') ? { status, body: '' } : { status: 404, body: '' }
      electron.requests.length = 0
      const health = nyaaHealthForTest()
      const rows = await fetchHostForTest('nyaa', { ...AUTOGRAB_TARGET, anilistId: 4303 + status }, {
        mergeAllQueries: true, seasonalSettings: {}, deadlineAt: Date.now() + 15_000, nyaaHealth: health, pickBest: true
      })
      assert.deepEqual(rows, [])
      assert.deepEqual(health.failures, [], `HTTP ${status} on every poll must not defer the show forever`)
      assert.ok(electron.requests.length > 0)
      assert.equal(new Set(electron.requests).size, electron.requests.length, 'each query asked once')
      assert.equal(nyaa.nyaaHostGateSnapshotForTest('nyaa').openUntil, 0)
      assert.deepEqual(await nyaa.searchNyaaTop('Refused Show'), [])
    }
    assert.deepEqual(clock.sleeps, [])
    // 403: nyaa will not serve us at all. Not retried, and the show waits, with the status in the log.
    nyaa.resetNyaaHostGateForTest()
    globalThis.__atsearchNet = url => url.startsWith('https://nyaa.si/') ? { status: 403, body: '' } : { status: 404, body: '' }
    const health = nyaaHealthForTest()
    await fetchHostForTest('nyaa', { ...AUTOGRAB_TARGET, anilistId: 4310 }, {
      mergeAllQueries: true, seasonalSettings: {}, deadlineAt: Date.now() + 15_000, nyaaHealth: health, pickBest: true
    })
    assert.ok(health.failures.length >= 1 && health.failures.every(f => f.error === 'HTTP 403 (not retried)'), JSON.stringify(health.failures))
  } finally {
    nyaa.setNyaaRetryDepsForTest()
  }
})

await ok('cascade: a search aborted by the whole cascade\'s budget (benchmark cascade_deadline_aborted) is not a nyaa failure', async () => {
  for (const error of ['cascade_deadline_aborted', 'host_deadline_aborted']) {
    seasonal.searchNyaa = async () => ({ ok: false, items: [], error })
    const health = nyaaHealthForTest()
    await fetchHostForTest('nyaa', { ...AUTOGRAB_TARGET, anilistId: 4320 }, {
      mergeAllQueries: true, seasonalSettings: {}, deadlineAt: Date.now() + 15_000, nyaaHealth: health, pickBest: true
    })
    assert.deepEqual(health.failures, [], error)
  }
  let asked = 0
  seasonal.searchNyaa = async () => { asked++; return { ok: false, items: [], error: 'HTTP 503 (4 attempts)' } }
  const health = nyaaHealthForTest()
  await fetchHostForTest('nyaa', { ...AUTOGRAB_TARGET, anilistId: 4321 }, {
    mergeAllQueries: true, seasonalSettings: {}, deadlineAt: Date.now() + 15_000, nyaaHealth: health, requestGapMs: 1, serial: true
  })
  assert.ok(health.failures.length >= 1, 'a real failure is recorded')
  assert.ok(asked <= 2, `the ladder stops there, modal or not (${asked} asked)`)
  seasonal.searchNyaa = electronSearch
})

await ok('every listing path stops asking a failing nyaa: ladders (modal too), Wave F, the modal\'s serial fallback', async () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  const cascadeSrc = read('common/modules/seasonal/grab/cascadeSearch.js')
  assert.match(cascadeSrc, /const halted = \(\) => deadlineExpired\(\) \|\| nyaaFailed\(ctx\)/)
  assert.match(cascadeSrc, /if \(deadlineExpired\(\) \|\| nyaaFailed\(ctx\)\) break\r?\n\s+\/\/ The deadline bounds the client's retries/)
  assert.match(read('common/modules/seasonal/grab/torrentSearch.js'),
    /const res = await SEASONAL\.searchNyaa\(querySpecs\[i\]\.q, trackerOpts\)[\s\S]{0,300}res\?\.ok === false\) \{[\s\S]{0,200}break/)
})

console.log('seeder counts from mirrors are hints')

await ok('mergeByHash keeps a measured count over a mirror row\'s unset one, in either order', async () => {
  const cacheRow = recordedCacheRow({ title: 'X - 01', infoHash: HASH_A, host: 'nyaa', seeders: 0,
    guid: 'https://cache.animetosho.net/nyaasi/view/9', link: 'https://storage.animetosho.net/nyaasi_archive/1/2.torrent' })
  const mirror = { title: 'X - 01', infoHash: HASH_A, host: 'animetosho', seeders: 7, guid: 't1', link: `magnet:?xt=urn:btih:${HASH_A}` }
  assert.equal(mergeByHash([cacheRow], [mirror])[0].seeders, 7)
  assert.equal(mergeByHash([mirror], [cacheRow])[0].seeders, 7)
  const live = { title: 'X - 01', infoHash: HASH_A, host: 'nyaa', seeders: 5, guid: 'https://nyaa.si/view/9', link: 'https://nyaa.si/download/9.torrent' }
  for (const merged of [mergeByHash([live], [cacheRow])[0], mergeByHash([cacheRow], [live])[0]]) {
    assert.equal(merged.seeders, 5)
    assert.equal(merged.discoveredVia, undefined, 'a live-measured copy is no longer mirror provenance')
  }
  const torznabRow = { title: 'X - 01', infoHash: HASH_A, host: 'animetosho', seeders: null, seedersHint: 0, guid: '1', link: 'https://storage.animetosho.net/x.torrent' }
  assert.equal(mergeByHash([live], [torznabRow])[0].seeders, 5)
})

await ok('a hint of 0 is never a dead swarm: unmeasured rows are scraped, and a failed scrape leaves them unknown', async () => {
  assert.equal((await seederAvailability({ infoHash: HASH_A, seeders: null, seedersHint: 0 }, null)).status, 'unmeasured')
  const target = { anilistId: 42, titles: ['Boundary Show'], rawSearchTitles: ['Boundary Show'], nextEpisode: 1,
    episodes: 12, latestAired: 12, seasonHint: 1, format: 'TV', resolution: '1080', duration: 24 }
  const settings = { enabled: true, resolution: '1080', groupAllow: [], groupDeny: [] }
  const row = recordedCacheRow({ title: '[SubsPlease] Boundary Show - 01 (1080p)', infoHash: HASH_A, seeders: 0,
    trusted: true, size: '1 GiB', kind: 'torrent', host: 'nyaa', guid: 'https://cache.animetosho.net/nyaasi/view/5', link: 'https://storage.animetosho.net/a.torrent' })
  const failed = await pickAcceptableRelease([row], target, settings, {
    isSeenHash: () => false, isClaimed: () => false,
    scrapeSeeders: async hashes => fetchSeederScrape(hashes, { fetchImpl: async () => { throw new TypeError('fetch failed') } }) })
  assert.equal(failed.ok, true, 'a failed scrape leaves the release unknown, still pickable')
  assert.equal(failed.item.seeders, null)
  const body = count => Buffer.concat([Buffer.from('d5:filesd20:'), Buffer.from(HASH_A, 'hex'), Buffer.from(`d8:completei${count}eeee`)])
  const scrape = count => async hashes => fetchSeederScrape(hashes, { fetchImpl: async url => {
    const response = new Response(body(count))
    Object.defineProperty(response, 'url', { value: url })
    return response
  } })
  const live = await pickAcceptableRelease([row], target, settings, { isSeenHash: () => false, isClaimed: () => false, scrapeSeeders: scrape(9) })
  assert.equal(live.ok, true)
  assert.equal(live.pick.seederScrapes.length, 1, 'the live scrape measured the hinted row')
  const dead = await pickAcceptableRelease([row], target, settings, { isSeenHash: () => false, isClaimed: () => false, scrapeSeeders: scrape(0) })
  assert.equal(dead.ok, false, 'only the live tracker can call it dead')
})

console.log('deletion safety')

await ok('existence checker: 200 exists, 404/410 deleted, anything else unknown; one request per URL per run', async () => {
  const asked = []
  const statuses = { 1: 200, 2: 404, 3: 410, 4: 503 }
  const check = existence.createNyaaExistenceChecker({
    now: () => Date.parse('2026-10-10T00:00:00Z'),
    request: async url => {
      asked.push(url)
      const id = Number(url.split('/').pop())
      if (id === 5) throw new Error('fetch failed')
      if (id === 6) return { status: null, error: 'timeout 10000ms' }
      return { status: statuses[id] }
    }
  })
  const view = id => ({ guid: `https://nyaa.si/view/${id}`, infoHash: HASH_A, host: 'nyaa' })
  assert.equal((await check(view(1))).verdict, 'exists')
  assert.equal((await check(view(2))).verdict, 'deleted')
  assert.equal((await check(view(3))).verdict, 'deleted')
  assert.equal((await check(view(4))).verdict, 'unknown')
  const thrown = await check(view(5))
  assert.equal(thrown.verdict, 'unknown')
  assert.equal(thrown.status, null)
  assert.equal(thrown.error, 'fetch failed')
  assert.equal((await check(view(6))).verdict, 'unknown')
  await check(view(1))
  await check({ nyaaUrl: 'https://nyaa.si/view/1', guid: '417698', host: 'animetosho' })
  assert.equal(asked.filter(url => url === 'https://nyaa.si/view/1').length, 1, 'cached per run')
  // G1: a torrent naming no nyaa listing is not waved through. Without a hash lookup this checker cannot read Anime Tosho's
  // record of it, so it is never confirmed (fail closed); scripts/nyaa-hash-existence-selftest.mjs covers the lookup itself.
  const unlisted = await check({ guid: HASH_B, infoHash: HASH_B, link: `magnet:?xt=urn:btih:${HASH_B}`, host: 'seadex' })
  assert.equal(unlisted.verdict, 'unknown', 'no nyaa identity and no lookup: unconfirmed, not skipped')
  assert.equal(unlisted.error, 'no_hash_lookup')
  // An NZB naming no source listing goes through its torrent's hash the same way (G1, 2026-11-01): unconfirmed without a lookup.
  const unsourcedNzb = await check({ ...view(1), kind: 'nzb' })
  assert.equal(unsourcedNzb.verdict, 'unknown')
  assert.equal(unsourcedNzb.error, 'no_hash_lookup')
  // Only an NZB stating neither a source nor a hash stays outside the gate.
  assert.equal(await check({ guid: 'nzb:1', host: 'amenzb', kind: 'nzb', title: 'x' }), null)
  const sukebei = await check({ guid: 'https://cache.animetosho.net/nyaasi-sukebei/view/77', host: 'sukebei' })
  assert.equal(sukebei.url, 'https://sukebei.nyaa.si/view/77')
  // Receipts validate against the candidate they gated, and nothing else.
  const receipt = await check(view(2))
  assert.deepEqual(existence.nyaaExistenceReceiptIssues(receipt, view(2)), [])
  assert.deepEqual(existence.nyaaExistenceReceiptIssues(receipt, view(9)), ['nyaa_existence_receipt_identity_mismatch'])
  assert.deepEqual(existence.nyaaExistenceReceiptIssues({ ...receipt, verdict: 'exists' }, view(2)), ['nyaa_existence_receipt_verdict_mismatch'])
  assert.deepEqual(existence.nyaaExistenceReceiptIssues(null, view(2)), ['nyaa_existence_receipt_missing'])
  // A listing's receipt cannot stand in for the hash route of a torrent that names none.
  assert.deepEqual(existence.nyaaExistenceReceiptIssues(receipt, { guid: HASH_B, infoHash: HASH_B, host: 'animetosho' }), ['nyaa_existence_receipt_invalid'])
  // ...nor for an NZB, whose receipt is its torrent's hash route; one stating no hash has no receipt at all.
  assert.deepEqual(existence.nyaaExistenceReceiptIssues(receipt, { ...view(2), kind: 'nzb' }), ['nyaa_existence_receipt_invalid'])
  assert.deepEqual(existence.nyaaExistenceReceiptIssues(receipt, { guid: 'nzb:2', host: 'amenzb', kind: 'nzb' }), ['nyaa_existence_receipt_unexpected'])
})

await ok('Electron nyaaViewStatus: one status-only request to the canonical view URL', async () => {
  globalThis.__atsearchNet = url => url.endsWith('/404404') ? { status: 404, body: null } : { status: 200, body: null }
  electron.requests.length = 0
  assert.deepEqual(await nyaa.nyaaViewStatus('https://nyaa.si/view/2015894'), { ok: true, status: 200, error: null })
  assert.deepEqual(await nyaa.nyaaViewStatus('https://nyaa.si/view/404404'), { ok: true, status: 404, error: null })
  globalThis.__atsearchNet = () => ({ error: 'net::ERR_NAME_NOT_RESOLVED' })
  const failed = await nyaa.nyaaViewStatus('https://sukebei.nyaa.si/view/5')
  assert.equal(failed.status, null)
  assert.match(failed.error, /ERR_NAME_NOT_RESOLVED/)
  const refused = await nyaa.nyaaViewStatus('https://evil.test/view/1')
  assert.equal(refused.error, 'invalid_nyaa_view_url')
  assert.equal(electron.requests.length, 3, 'an invalid URL is never requested')
})

const walkItems = ['1', '2', '3'].map(id => ({ title: `Example ${id}`, seeders: 10, infoHash: id.repeat(40),
  guid: `https://nyaa.si/view/${id}`, host: 'nyaa' }))
const inspectedVerified = () => ({ manifest: { files: [{ path: 'Example S01E01.mkv' }] }, deliverySelectedFileIndexes: [0],
  deliveryWholePackFallback: false, verification: { verdict: 'verified' } })
const existenceFrom = statuses => existence.createNyaaExistenceChecker({ request: async url => {
  const status = statuses[url.split('/').pop()]
  if (status instanceof Error) throw status
  return { status }
} })

await ok('delivery walk: 200 delivers, recording the receipt on the attempt', async () => {
  const inspected = []
  const walk = await selectVerifiedRelease({ items: walkItems, picker: async pool => ({ ok: true, item: pool[0] }),
    confirmExists: existenceFrom({ 1: 200 }), inspectCandidate: async item => { inspected.push(item.guid); return inspectedVerified() } })
  assert.equal(walk.ok, true)
  assert.equal(walk.version, 'verified-selection-v20')
  assert.deepEqual(inspected, ['https://nyaa.si/view/1'])
  assert.equal(walk.attempts[0].existence.verdict, 'exists')
})

await ok('delivery walk: a 404 refuses that torrent uninspected and moves to the next candidate', async () => {
  const inspected = []
  const walk = await selectVerifiedRelease({ items: walkItems, picker: async pool => ({ ok: true, item: pool[0] }),
    confirmExists: existenceFrom({ 1: 404, 2: 200 }), inspectCandidate: async item => { inspected.push(item.guid); return inspectedVerified() } })
  assert.equal(walk.ok, true)
  assert.equal(walk.result.item.guid, 'https://nyaa.si/view/2')
  assert.deepEqual(walk.attempts.map(a => [a.decision, a.reason]), [['rejected', 'deleted_on_nyaa'], ['accepted', 'verified_delivery']])
  assert.equal(walk.attempts[0].inspection, null)
  assert.deepEqual(inspected, ['https://nyaa.si/view/2'], 'a deleted torrent is never inspected')
  assert.ok(IN_BAND_UNUSABLE_REASONS.includes('deleted_on_nyaa'), 'a deleted release is proven unusable')
})

await ok('delivery walk: a deleted in-band torrent takes its NZB twin with it, so the twin never holds the size band', async () => {
  const deleted = { title: '[G] Show - 01 [1080p]', kind: 'torrent', infoHash: 'a'.repeat(40), host: 'animetosho',
    link: 'https://storage.animetosho.net/x.torrent', nyaaUrl: 'https://nyaa.si/view/100', inBand: true }
  const twin = { ...deleted, kind: 'nzb', guid: 'nzb:100', link: 'https://feed.animetosho.net/nzb/100', sourceNyaaUrl: 'https://nyaa.si/view/100' }
  delete twin.nyaaUrl
  const oversized = { title: '[H] Show - 01 [BD Remux]', kind: 'torrent', infoHash: 'b'.repeat(40), host: 'nyaa',
    guid: 'https://nyaa.si/view/200', inBand: false }
  const pools = []
  const picker = async (pool, target, settings, ledger) => {
    pools.push(pool.map(row => `${row.kind}:${row.title}`))
    const inBand = pool.find(row => row.inBand)
    if (inBand) return { ok: true, item: inBand, pick: { sizeFallback: false } }
    const over = pool.find(row => !row.inBand && row.kind !== 'nzb')
    if (over && ledger.oversizeFallback !== false) return { ok: true, item: over, pick: { sizeFallback: true } }
    return { ok: false, reason: 'over_size_band' }
  }
  const inspected = []
  const walk = await selectVerifiedRelease({ items: [deleted, twin, oversized], target: {}, settings: { autoGrabSize: true },
    initialResult: { ok: true, item: deleted, pick: { sizeFallback: false } }, picker,
    confirmExists: existenceFrom({ 100: 404, 200: 200 }),
    inspectCandidate: async item => { inspected.push(item.title); return inspectedVerified() } })
  assert.equal(walk.ok, true)
  assert.equal(walk.reason, 'verified_delivery_availability_unknown')
  assert.equal(walk.result.item, oversized, 'the oversized live release is delivered, not a held band')
  assert.equal(walk.sizeBandHold, null)
  assert.notEqual(deliveryWalkFailureReason('over_size_band', walk.sizeBandHold), 'size_band_held_unchecked')
  assert.deepEqual(walk.attempts.map(a => a.reason), ['deleted_on_nyaa', 'availability_unproven'])
  assert.deepEqual(inspected, ['[H] Show - 01 [BD Remux]'], 'the deleted listing is never inspected')
  assert.ok(pools.flat().every(row => !row.includes('[G]')), 'the deleted listing is never re-picked or probed, in any form')
  // Fail-closed: with no other release, the walk ends undelivered rather than reaching for the twin.
  const alone = await selectVerifiedRelease({ items: [deleted, twin], target: {}, settings: { autoGrabSize: true },
    initialResult: { ok: true, item: deleted, pick: { sizeFallback: false } }, picker,
    confirmExists: existenceFrom({ 100: 404 }), inspectCandidate: async () => { throw new Error('nothing to inspect') } })
  assert.equal(alone.ok, false)
  assert.equal(alone.sizeBandHold, null)
  assert.equal(alone.reason, 'candidate_pool_exhausted')
})

await ok('delivery walk: an unconfirmed torrent stops the poll — nothing delivered, no re-pick, no oversized tier', async () => {
  for (const failure of [new Error('fetch failed'), 503, 302]) {
    const repicks = []
    const walk = await selectVerifiedRelease({
      items: walkItems,
      initialResult: { ok: true, item: walkItems[0] },
      settings: { autoGrabSize: 'standard' },
      ledger: {},
      picker: async (pool, target, settings, ledger) => { repicks.push(ledger); return { ok: true, item: pool[0], pick: { sizeFallback: { overCeiling: 1 } } } },
      confirmExists: existenceFrom({ 1: failure, 2: 200 }),
      inspectCandidate: async () => { throw new Error('an unconfirmed release must not be inspected') }
    })
    assert.equal(walk.ok, false)
    assert.equal(walk.reason, 'existence_unconfirmed')
    assert.equal(walk.result, null)
    assert.equal(walk.finalAttemptIndex, null)
    assert.deepEqual(walk.attempts.map(a => a.reason), ['existence_unconfirmed'])
    assert.equal(repicks.length, 0, 'no re-pick, so the oversized fallback tier never runs')
    assert.equal(deliveryWalkFailureReason(walk.reason, walk.sizeBandHold), 'nyaa_existence_unconfirmed')
  }
  assert.match(reasonInfo('nyaa_existence_unconfirmed').label, /confirm/i)
})

await ok('delivery walk: an unconfirmed later candidate refuses only itself; an earlier confirmed, files-verified one is delivered', async () => {
  const unmeasured = walkItems.map(item => ({ ...item, seeders: null }))
  const run = statuses => selectVerifiedRelease({ items: unmeasured, picker: async pool => ({ ok: true, item: pool[0] }),
    confirmExists: existenceFrom(statuses), inspectCandidate: async () => inspectedVerified() })
  const allOk = await run({ 1: 200, 2: 200, 3: 200 })
  assert.equal(allOk.ok, true)
  assert.equal(allOk.reason, 'verified_delivery_availability_unknown')
  assert.equal(allOk.result.item.guid, 'https://nyaa.si/view/1')
  const walk = await run({ 1: 200, 2: new Error('fetch failed'), 3: 200 })
  assert.equal(walk.ok, true, 'the confirmed earlier candidate is not thrown away')
  assert.equal(walk.reason, 'verified_delivery_availability_unknown')
  assert.equal(walk.result.item.guid, 'https://nyaa.si/view/1')
  assert.equal(walk.finalAttemptIndex, 0)
  assert.equal(walk.continuationReason, 'existence_unconfirmed')
  assert.deepEqual(walk.attempts.map(a => a.reason), ['availability_unproven', 'existence_unconfirmed'])
  assert.equal(walk.attempts.length, 2, 'the walk still stops at the unconfirmed torrent (no re-pick, no oversized tier)')
})

await ok('offline replay: the deletion gate follows the run\'s profile, not whether any attempt was recorded', async () => {
  assert.equal(existenceGateProfile('all_content_verified_selection_v9'), true)
  assert.equal(existenceGateProfile('all_content_verified_selection_v10'), true)
  assert.equal(existenceGateProfile('all_content_verified_selection_v11'), true)
  assert.equal(existenceGateProfile('all_content_verified_selection_v12'), true)
  assert.equal(existenceGateProfile('all_content_verified_selection_v13'), true)
  assert.equal(existenceGateProfile('all_content_verified_selection_v8'), false)
  assert.equal(existenceGateProfile(undefined), false)
})

await ok('offline replay: deliveries replayed without the deletion gate are tallied apart, never as gated passes', async () => {
  const gated = { ok: true, reason: 'verified_delivery', existenceGate: 'recorded_receipts' }
  assert.equal(deliveryTallyKey(gated), 'retained_delivery_diagnostic_ok')
  assert.equal(deliveryTallyKey({ ...gated, existenceGate: 'not_recorded_live_only' }), 'retained_delivery_diagnostic_ok_ungated')
  assert.equal(deliveryTallyKey({ ok: true, reason: 'verified_delivery' }), 'retained_delivery_diagnostic_ok_ungated',
    'a row journaled before the gate existed is ungated')
  assert.equal(deliveryTallyKey({ ...gated, reason: 'verified_delivery_availability_unknown' }), 'file_verified_availability_unknown')
  assert.equal(deliveryTallyKey({ ok: true, reason: 'verified_delivery_availability_unknown', existenceGate: 'not_recorded_live_only' }),
    'file_verified_availability_unknown_ungated')
  assert.equal(deliveryTallyKey({ ok: false, reason: 'existence_unconfirmed', existenceGate: 'recorded_receipts' }), 'delivery_existence_unconfirmed')
  const source = readFileSync(new URL('./tv-selection-replay.mjs', import.meta.url), 'utf8')
  assert.equal(source.match(/count\(deliveryTallyKey\(row\.delivery\)\)/g)?.length, 2, 'live loop and resumed rows use the same split')
  assert.match(source, /methodology: '[^']*live-only gate[^']*_ungated/)
})

await ok('delivery walk without a checker is unchanged (no receipts)', async () => {
  const walk = await selectVerifiedRelease({ items: walkItems, picker: async pool => ({ ok: true, item: pool[0] }),
    inspectCandidate: async () => inspectedVerified() })
  assert.equal(walk.ok, true)
  assert.equal(Object.hasOwn(walk.attempts[0], 'existence'), false)
})

const nzbOf = (torrent, n) => ({ ...withNzbVariants([{ ...torrent, nzbUrl: `https://feed.animetosho.net/nzb/${n}` }])[1] })
const nzbPool = (() => {
  const t1 = { title: '[G1] Example - 01 [1080p]', infoHash: '1'.repeat(40), guid: '11', host: 'animetosho', nyaaUrl: 'https://nyaa.si/view/1', kind: 'torrent' }
  const t2 = { title: '[G2] Example - 01 [720p]', infoHash: '2'.repeat(40), guid: '22', host: 'animetosho', nyaaUrl: 'https://nyaa.si/view/2', kind: 'torrent' }
  const t3 = { title: '[G3] Example - 01 [480p]', infoHash: '3'.repeat(40), guid: '33', host: 'animetosho', kind: 'torrent' }
  return { t1, n1: nzbOf(t1, 1), t2, n2: nzbOf(t2, 2), t3, n3: nzbOf(t3, 3) }
})()
// An NZB is delivered on its listing alone (`listingRefusal`): these rows name the target's episode.
const nzbTarget = { anilistId: 1, titles: ['Example'], rawSearchTitles: ['Example'], nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV' }
const countingExistence = statuses => {
  const asked = []
  const check = existence.createNyaaExistenceChecker({ request: async url => {
    asked.push(url)
    const status = statuses[url.split('/').pop()]
    if (status instanceof Error) throw status
    return { status }
  } })
  return { asked, check }
}

await ok('NZB delivery: its source listing passes the deletion check before the Usenet downloader gets it (200)', async () => {
  const { n1, t1 } = nzbPool
  const { asked, check } = countingExistence({ 1: 200 })
  const screened = await screenNzbDelivery({ target: nzbTarget, items: [n1, t1], initialResult: { ok: true, item: n1 }, confirmExists: check,
    picker: async () => { throw new Error('a confirmed NZB is not re-picked') } })
  assert.equal(screened.ok, true)
  assert.equal(screened.result.item, n1)
  assert.deepEqual(asked, ['https://nyaa.si/view/1'])
  assert.equal(screened.attempts[0].existence.verdict, 'exists')
})

await ok('NZB delivery: a deleted source refuses the NZB and its torrent, and the pick moves to the next release', async () => {
  const { n1, t1, n2, t2 } = nzbPool
  const picks = []
  const { asked, check } = countingExistence({ 1: 404, 2: 200 })
  const screened = await screenNzbDelivery({ target: nzbTarget, items: [n1, t1, n2, t2], initialResult: { ok: true, item: n1 }, confirmExists: check,
    picker: async pool => { picks.push(pool.map(row => row.guid)); return { ok: true, item: pool[0] } } })
  assert.equal(screened.ok, true)
  assert.equal(screened.result.item, n2, 'the next NZB is screened in turn')
  assert.deepEqual(picks, [['nzb:22', '22']], 'every row naming the deleted listing leaves the pool')
  assert.deepEqual(screened.attempts.map(a => [a.decision, a.reason]), [['rejected', 'deleted_on_nyaa'], ['accepted', 'nzb_delivery']])
  assert.deepEqual(asked, ['https://nyaa.si/view/1', 'https://nyaa.si/view/2'])
  // A torrent re-pick is handed back for the verified walk, with the narrowed pool.
  const toTorrent = await screenNzbDelivery({ target: nzbTarget, items: [n1, t1, t2], initialResult: { ok: true, item: n1 },
    confirmExists: countingExistence({ 1: 410 }).check, picker: async pool => ({ ok: true, item: pool[0] }) })
  assert.equal(toTorrent.ok, true)
  assert.equal(toTorrent.result.item, t2)
  assert.deepEqual(toTorrent.items, [t2])
  // Nothing left: refused, never delivered.
  const exhausted = await screenNzbDelivery({ target: nzbTarget, items: [n1, t1], initialResult: { ok: true, item: n1 },
    confirmExists: countingExistence({ 1: 404 }).check, picker: async () => { throw new Error('nothing to re-pick') } })
  assert.equal(exhausted.ok, false)
  assert.equal(exhausted.reason, 'candidate_pool_exhausted')
  assert.equal(reasonInfo('nyaa_deleted').label, 'Release was deleted on Nyaa')
})

await ok('NZB fallback: a walk that ran out of deliverable torrents screens the pool\'s NZBs, never one it proved wrong', async () => {
  const { t1, n1, t2, n2 } = nzbPool
  const picker = async pool => ({ ok: true, item: pool[0] })
  const attempt = (item, reason) => ({ result: { item }, reason })
  // t1's swarm is dead: its Usenet post of the same files is screened and delivered.
  const dead = { ok: false, reason: 'no_seeders', attempts: [attempt(t1, 'dead_swarm')] }
  const delivered = await screenNzbFallback({ walk: dead, items: [t1, n1, t2], target: nzbTarget, confirmExists: countingExistence({ 1: 200 }).check, picker })
  assert.equal(delivered.ok, true)
  assert.equal(delivered.result.item, n1)
  // t1's files contradicted the target: its NZB stays out, the next NZB is screened.
  const wrong = { ok: false, reason: 'candidate_pool_exhausted', attempts: [attempt(t1, 'contradicted_delivery')] }
  const next = await screenNzbFallback({ walk: wrong, items: [t1, n1, t2, n2], target: nzbTarget, confirmExists: countingExistence({ 2: 200 }).check, picker })
  assert.equal(next.result.item, n2)
  // A deleted listing on nyaa refuses the fallback NZB as it would a first pick.
  const deleted = await screenNzbFallback({ walk: dead, items: [t1, n1], target: nzbTarget, confirmExists: countingExistence({ 1: 404 }).check, picker })
  assert.equal(deleted.ok, false)
  // No fallback: a delivered walk, one waiting on nyaa, one held by an in-band torrent still pending, or a pool without NZBs.
  for (const walk of [{ ok: true }, { ok: false, reason: 'existence_unconfirmed' }, { ok: false, reason: 'over_size_band', sizeBandHold: 'attempt' }]) {
    assert.equal(await screenNzbFallback({ walk, items: [t1, n1], target: nzbTarget, confirmExists: countingExistence({ 1: 200 }).check, picker }), null)
  }
  assert.equal(await screenNzbFallback({ walk: dead, items: [t1, t2], target: nzbTarget, confirmExists: countingExistence({}).check, picker }), null)
  // An in-band NZB the walk could not attempt held the band: it is what the fallback screens.
  const held = await screenNzbFallback({ walk: { ok: false, reason: 'over_size_band', sizeBandHold: 'undeliverable', attempts: [] }, items: [t1, n1],
    target: nzbTarget, confirmExists: countingExistence({ 1: 200 }).check, picker })
  assert.equal(held.result.item, n1)
})

await ok('NZB fallback: an NZB whose row names no nyaa listing is checked against its torrent\'s, as strictly as the torrent', async () => {
  const { t1, t2, n2 } = nzbPool
  const picker = async pool => ({ ok: true, item: pool[0] })
  const dead = { ok: false, reason: 'no_seeders', attempts: [{ result: { item: t1 }, reason: 'dead_swarm' }] }
  // Anime Tosho's row named no nyaa source; the nyaa row merged under the same hash does.
  const bare = { ...nzbPool.n1 }
  delete bare.sourceNyaaUrl
  assert.equal(existence.nyaaExistenceIdentity(bare), null, 'the bare NZB has no identity of its own')
  assert.equal(nzbSourceListed(bare, nzbSourceListings([t1, bare])).sourceNyaaUrl, 'https://nyaa.si/view/1')
  // nyaa deleted that listing: the NZB is refused, as its torrent would be, and the next NZB is screened.
  const deletedProbe = countingExistence({ 1: 404, 2: 200 })
  const next = await screenNzbFallback({ walk: dead, items: [t1, bare, t2, n2], target: nzbTarget, confirmExists: deletedProbe.check, picker })
  assert.deepEqual(next.attempts.map(a => [a.decision, a.reason]), [['rejected', 'deleted_on_nyaa'], ['accepted', 'nzb_delivery']])
  assert.equal(next.result.item, n2)
  assert.deepEqual(deletedProbe.asked, ['https://nyaa.si/view/1', 'https://nyaa.si/view/2'])
  // Confirmed: delivered on that receipt. The row handed on is the pool's own, not the copy the check read.
  const confirmed = await screenNzbFallback({ walk: dead, items: [t1, bare], target: nzbTarget, confirmExists: countingExistence({ 1: 200 }).check, picker })
  assert.equal(confirmed.ok, true)
  assert.equal(confirmed.attempts[0].existence.url, 'https://nyaa.si/view/1')
  assert.equal(Object.hasOwn(confirmed.result.item, 'sourceNyaaUrl'), false)
  // The first-pick screen borrows the listing from its own pool the same way; unconfirmed still waits.
  const first = await screenNzbDelivery({ target: nzbTarget, items: [bare, t1], initialResult: { ok: true, item: bare },
    confirmExists: countingExistence({ 1: 503 }).check, picker: async () => { throw new Error('an unconfirmed NZB is not re-picked') } })
  assert.equal(first.ok, false)
  assert.equal(first.reason, 'existence_unconfirmed')
  // No torrent of that hash names a listing: the post is checked through Anime Tosho's record of its torrent's hash, as that torrent
  // would be (G1, 2026-11-01). Another tracker's torrent was never on nyaa: delivered, nyaa never asked.
  const { t3, n3 } = nzbPool
  const asked = []
  const otherTracker = existence.createNyaaExistenceChecker({ request: async url => { asked.push(url); return { status: 200 } },
    lookupByHash: async () => ({ status: 200, json: JSON.stringify({ id: 3, info_hash: '3'.repeat(40), source: 'nekobt', nyaa_id: -3 }) }) })
  const other = await screenNzbFallback({ walk: dead, items: [t3, n3], target: nzbTarget, confirmExists: otherTracker, picker })
  assert.equal(other.ok, true)
  assert.equal(other.attempts[0].existence.verdict, 'unlisted')
  assert.deepEqual(asked, [])
  // The record names a nyaa listing nyaa deleted: refused as the torrent is.
  const deletedListing = existence.createNyaaExistenceChecker({ request: async () => ({ status: 404 }),
    lookupByHash: async () => ({ status: 200, json: JSON.stringify({ id: 3, info_hash: '3'.repeat(40), source: 'nyaa', nyaa_id: 33 }) }) })
  const refused = await screenNzbFallback({ walk: dead, items: [t3, n3], target: nzbTarget, confirmExists: deletedListing, picker })
  assert.equal(refused.ok, false)
  assert.deepEqual(refused.attempts.map(a => [a.reason, a.existence?.url]), [['deleted_on_nyaa', 'https://nyaa.si/view/33']])
  // No lookup, or no answer: the post waits, as an unconfirmed torrent does.
  const unanswered = await screenNzbFallback({ walk: dead, items: [t3, n3], target: nzbTarget, confirmExists: countingExistence({}).check, picker })
  assert.equal(unanswered.ok, false)
  assert.equal(unanswered.reason, 'existence_unconfirmed')
})

await ok('NZB delivery: a screen ending on a listing refusal ends for that reason, not a deletion', async () => {
  const { t1 } = nzbPool
  // Episode 2 for the episode-1 target: the listing contradicts it, so nyaa is never asked.
  const n9 = nzbOf({ ...t1, title: '[G1] Example - 02 [1080p]', guid: '19', infoHash: '9'.repeat(40) }, 9)
  const { asked, check } = countingExistence({})
  const refused = await screenNzbDelivery({ target: nzbTarget, items: [n9], initialResult: { ok: true, item: n9 }, confirmExists: check })
  assert.equal(refused.ok, false)
  assert.equal(refused.reason, 'wrong_episode')
  assert.deepEqual(asked, [])
  assert.equal(reasonInfo('unread_delivery_unverified').label, 'Usenet release not proven')
})

await ok('NZB delivery: an unconfirmed source waits for the next poll - no re-pick, so no oversized stand-in', async () => {
  const { n1, t1, t2 } = nzbPool
  for (const failure of [new Error('fetch failed'), 503]) {
    const repicks = []
    const screened = await screenNzbDelivery({ target: nzbTarget, items: [n1, t1, t2], initialResult: { ok: true, item: n1 },
      settings: { autoGrabSize: 'standard' }, confirmExists: countingExistence({ 1: failure }).check,
      picker: async (pool, target, settings, ledger) => { repicks.push(ledger); return { ok: true, item: pool[0], pick: { sizeFallback: { overCeiling: 1 } } } } })
    assert.equal(screened.ok, false)
    assert.equal(screened.reason, 'existence_unconfirmed')
    assert.equal(screened.result, null)
    assert.equal(repicks.length, 0)
  }
})

await ok('NZB delivery: a deleted English NZB never turns an oversized RAW row into a pick (screen and walk)', async () => {
  const { n1, t1 } = nzbPool
  const raw = { title: 'Example RAW', infoHash: '9'.repeat(40), guid: '99', host: 'nyaa', nyaaUrl: 'https://nyaa.si/view/9', kind: 'torrent' }
  // pick.js semantics: the RAW row is only reachable through the fallback-language pass's
  // oversized tier, which `fallbackLanguageOversize: false` keeps shut.
  const ledgers = []
  const picker = async (pool, target, settings, ledger) => {
    ledgers.push(ledger)
    const english = pool.find(row => row !== raw)
    if (english) return { ok: true, item: english }
    if (ledger?.fallbackLanguageOversize === false) return { ok: false, reason: 'over_size_band' }
    return { ok: true, item: { ...raw, fallbackLanguage: true }, pick: { sizeFallback: { overCeiling: 1 } } }
  }
  const settings = { autoGrabSize: 'standard' }
  const screened = await screenNzbDelivery({ target: nzbTarget, items: [n1, t1, raw], initialResult: { ok: true, item: n1 }, settings,
    ledger: { isSeenHash: () => false }, confirmExists: countingExistence({ 1: 404 }).check, picker })
  assert.equal(screened.ok, false, 'the RAW oversized row is refused, not delivered')
  assert.equal(ledgers.length, 1)
  assert.equal(ledgers[0].fallbackLanguageOversize, false, 'the narrowed re-pick keeps the RAW oversized tier shut')
  assert.equal(typeof ledgers[0].isSeenHash, 'function', 'the caller ledger is kept')
  // The full-pool pick came from the RAW pass itself: the re-pick may open it there.
  ledgers.length = 0
  await screenNzbDelivery({ target: nzbTarget, items: [n1, t1, raw], initialResult: { ok: true, item: { ...n1, fallbackLanguage: true } }, settings,
    confirmExists: countingExistence({ 1: 404 }).check, picker })
  assert.equal(ledgers[0].fallbackLanguageOversize, undefined)
  // No size preference: no oversized tier to keep shut.
  ledgers.length = 0
  await screenNzbDelivery({ target: nzbTarget, items: [n1, t1, raw], initialResult: { ok: true, item: n1 },
    confirmExists: countingExistence({ 1: 404 }).check, picker })
  assert.equal(ledgers[0].fallbackLanguageOversize, undefined)
  // The walk is handed the full-pool pick as the language reference, not the screen's re-pick.
  ledgers.length = 0
  const rawPick = { ok: true, item: { ...raw, fallbackLanguage: true } }
  const other = { title: 'Example RAW 2', infoHash: '8'.repeat(40), guid: '88', host: 'nyaa', kind: 'torrent' }
  const walk = await selectVerifiedRelease({ items: [raw, other], initialResult: rawPick, fullPoolResult: { ok: true, item: n1 }, settings,
    picker: async (pool, target, s, ledger) => { ledgers.push(ledger); return { ok: false, reason: 'over_size_band' } },
    inspectCandidate: async () => ({ verification: { verdict: 'contradicted' } }) })
  assert.equal(walk.ok, false)
  assert.equal(ledgers[0]?.fallbackLanguageOversize, false, 'an English full-pool pick keeps the walk re-picks shut too')
  ledgers.length = 0
  await selectVerifiedRelease({ items: [raw, other], initialResult: rawPick, settings,
    picker: async (pool, target, s, ledger) => { ledgers.push(ledger); return { ok: false, reason: 'over_size_band' } },
    inspectCandidate: async () => ({ verification: { verdict: 'contradicted' } }) })
  assert.equal(ledgers[0]?.fallbackLanguageOversize, undefined, 'without fullPoolResult, initialResult stays the reference')
})

await ok('NZB delivery: an NZB of another tracker\'s torrent and a torrent pick pass through, nyaa unasked', async () => {
  const { n3, t3, t1 } = nzbPool
  const { asked, check } = countingExistence({})
  // G1: the post names no nyaa source, so Anime Tosho's record of its torrent's hash is read; it names another tracker.
  const nekoRecord = existence.createNyaaExistenceChecker({ request: async url => { asked.push(url); return { status: 200 } },
    lookupByHash: async () => ({ status: 200, json: JSON.stringify({ id: 3, info_hash: '3'.repeat(40), source: 'nekobt', nyaa_id: -3 }) }) })
  const fromNeko = await screenNzbDelivery({ target: nzbTarget, items: [n3, t3], initialResult: { ok: true, item: n3 }, confirmExists: nekoRecord })
  assert.equal(fromNeko.ok, true)
  assert.equal(fromNeko.result.item, n3)
  const torrent = await screenNzbDelivery({ target: nzbTarget, items: [t1], initialResult: { ok: true, item: t1 }, confirmExists: check })
  assert.equal(torrent.ok, true)
  assert.deepEqual(torrent.attempts, [])
  assert.deepEqual(asked, [])
})

await ok('AutoGrab screens an NZB pick before enqueueing it, then walks a torrent re-pick', async () => {
  const source = readFileSync(new URL('../common/modules/seasonal/grab/client.js', import.meta.url), 'utf8')
  const screen = source.indexOf('await screenNzbDelivery(')
  const walk = source.indexOf('await selectVerifiedRelease(')
  const enqueue = source.indexOf('await enqueueCandidate(')
  assert.ok(screen > 0 && screen < walk && walk < enqueue, 'screen, then verified walk, then enqueue')
  assert.match(source.slice(screen, walk), /screened\.reason === 'existence_unconfirmed' \? 'nyaa_existence_unconfirmed'/)
  assert.match(source.slice(screen, walk), /ranOut \? \(allDeleted \? 'nyaa_deleted' : 'delivery_unproven'\) : UNREAD_DELIVERY_UNVERIFIED/,
    'a listing refusal is no deletion, and a pool that ran out is one only when every NZB tried was deleted')
  assert.match(source.slice(walk, enqueue), /initialResult: walkInitial/)
  assert.match(source.slice(walk, enqueue), /fullPoolResult: result,/, 'the walk language reference is the full-pool pick')
})

await ok('benchmark parity: the strict profile has no Usenet, so no NZB is ever delivered there, and the report refuses one', async () => {
  // The NZB screen is app-only because the strict benchmark profile cannot pick an NZB at all
  // (Usenet disabled -> pick.js skips kind 'nzb'); the report refuses any non-torrent selection.
  const audit = readFileSync(new URL('../.local/scripts/library-search-audit.mjs', import.meta.url), 'utf8')
  assert.match(audit, /usenet: \{ \.\.\.DEFAULT_SEASONAL\.usenet, enabled: false/)
  const report = readFileSync(new URL('./seasonal-benchmark-report.mjs', import.meta.url), 'utf8')
  assert.match(report, /normalizedPickerKind\(selected\.kind\) !== 'torrent'[^\n]*\n\s*summary\.integrity\.selectedWithoutTorrentIds\.push\(id\)/)
  const { n1 } = nzbPool
  const picked = await pickAcceptableRelease([n1], { anilistId: 1, titles: ['Example 1'], rawSearchTitles: ['Example 1'], nextEpisode: 1,
    episodes: 12, latestAired: 12, format: 'TV' }, { usenet: { enabled: false } }, {})
  assert.notEqual(picked?.item?.kind, 'nzb')
})

console.log('Anime Tosho NEW Torznab')

const TORZNAB = `<?xml version="1.0" encoding="utf-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><title>Anime Tosho</title><newznab:response offset="0" total="2"/>
<item><title>[Group] Naruto - Episode 001 [Dual Audio]</title><link>https://animetosho.net/view/417698</link><comments>https://animetosho.net/view/417698</comments><enclosure url="https://storage.animetosho.net/legacy_tosho/storage/torrents/faa/6918.torrent?filename=x.torrent" type="application/x-bittorrent" length="5429859701"/><source url="https://nyaa.si/view/1649249">Nyaa.si</source><pubDate>Thu, 16 Mar 2023 00:22:01 +0000</pubDate><guid isPermaLink="true">https://animetosho.net/view/417698</guid><newznab:attr name="size" value="5429859701"/><torznab:attr name="category" value="5070"/><torznab:attr name="size" value="5429859701"/><torznab:attr name="files" value="1"/><torznab:attr name="episode" value="1"/><torznab:attr name="seeders" value="0"/><torznab:attr name="leechers" value="2"/><torznab:attr name="infohash" value="${HASH_A.toUpperCase()}"/><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:${HASH_A}"/></item>
<item><title>[Other] Naruto 001 &amp; More</title><link>https://animetosho.net/view/9</link><enclosure url="https://storage.animetosho.net/b.torrent" type="application/x-bittorrent" length="100"/><pubDate>Thu, 16 Mar 2023 00:22:01 +0000</pubDate><guid isPermaLink="true">https://animetosho.net/view/9</guid><torznab:attr name="seeders" value="35"/><torznab:attr name="infohash" value="${HASH_B}"/><torznab:attr name="files" value="3"/></item>
</channel></rss>`

await ok('Torznab XML parses into the AT row shape, seeders as hints, nyaa source as identity', async () => {
  const [first, second] = parseAnimetoshoTorznab(TORZNAB)
  assert.equal(first.title, '[Group] Naruto - Episode 001 [Dual Audio]')
  assert.equal(first.infoHash, HASH_A)
  assert.equal(first.host, 'animetosho')
  assert.equal(first.kind, 'torrent')
  assert.equal(first.link, 'https://storage.animetosho.net/legacy_tosho/storage/torrents/faa/6918.torrent?filename=x.torrent')
  assert.equal(first.guid, '417698', 'named by its Anime Tosho id, like a JSON-API row')
  assert.equal(first.toshoUrl, 'https://animetosho.net/view/417698')
  assert.equal(first.size, '5429859701')
  assert.equal(first.fileCount, 1)
  assert.equal(first.seeders, null)
  assert.equal(first.seedersHint, 0)
  assert.equal(first.nyaaUrl, 'https://nyaa.si/view/1649249')
  assert.equal(first.episodeAddressed, undefined, 'AniDB tagging is evidence, never identity proof')
  assert.equal(second.title, '[Other] Naruto 001 & More')
  assert.equal(second.seedersHint, 35)
  assert.equal(second.nyaaUrl, undefined)
  assert.equal(second.fileCount, 3)
  assert.deepEqual(parseAnimetoshoTorznab('<?xml version="1.0"?><rss version="2.0"><channel><title>Anime Tosho</title></channel></rss>'), [])
  assert.throws(() => parseAnimetoshoTorznab('<error code="100" description="Incorrect user credentials"/>'), /invalid_animetosho_torznab_response:error_100/)
  assert.throws(() => parseAnimetoshoTorznab('<html>maintenance</html>'), /invalid_animetosho_torznab_response/)
  assert.throws(() => parseAnimetoshoTorznab(TORZNAB.replace('<title>[Other] Naruto 001 &amp; More</title>', '')), /malformed_item/)
  assert.equal(hostBreakerFailureKind(Object.assign(new Error('invalid_animetosho_torznab_response'), { code: 'INVALID_PROVIDER_RESPONSE' })), 'malformed_response')
})

const HASH_C = 'c'.repeat(40)
const HASH_D = 'd'.repeat(40)
const TORZNAB_NZB = `<?xml version="1.0" encoding="utf-8"?><rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><title>Anime Tosho</title>
<item><title>[Erai-raws] Fresh Show - 10 [1080p]</title><link>https://animetosho.net/view/614755</link><enclosure url="https://feed.animetosho.net/nzb/614755" type="application/x-nzb" length="814428979"/><source url="https://nyaa.si/view/2120008">Nyaa.si</source><pubDate>Tue, 09 Jun 2026 21:03:37 +0000</pubDate><guid isPermaLink="true">https://animetosho.net/view/614755</guid><torznab:attr name="size" value="814428979"/><torznab:attr name="seeders" value="0"/><torznab:attr name="infohash" value="${HASH_C}"/><torznab:attr name="magneturl" value="magnet:?xt=urn:btih:${HASH_C}&amp;dn=x"/><torznab:attr name="nzburl" value="https://feed.animetosho.net/nzb/614755"/></item>
<item><title>[Shibe] Old Show - 001-220 [DVD]</title><link>https://animetosho.net/view/409347</link><enclosure url="https://storage.animetosho.net/legacy_tosho/storage/torrents/c49/b8e4.torrent?filename=x.torrent" type="application/x-bittorrent" length="100"/><enclosure url="https://feed.animetosho.net/nzb/409347" type="application/x-nzb" length="100"/><source url="https://nyaa.si/view/1500000">Nyaa.si</source><guid isPermaLink="true">https://animetosho.net/view/409347</guid><torznab:attr name="infohash" value="${HASH_D}"/></item>
<item><title>Usenet Only - 01</title><link>https://animetosho.net/view/77</link><enclosure url="https://feed.animetosho.net/nzb/77" type="application/x-nzb" length="100"/><guid isPermaLink="true">https://animetosho.net/view/77</guid></item>
<item><title>Usenet From Nyaa - 02</title><link>https://animetosho.net/view/78</link><enclosure url="https://feed.animetosho.net/nzb/78" type="application/x-nzb" length="100"/><source url="https://nyaa.si/view/1999999">Nyaa.si</source><guid isPermaLink="true">https://animetosho.net/view/78</guid></item>
</channel></rss>`

await ok('Torznab enclosures: only a bittorrent enclosure is a torrent link; NZBs become nzbUrl and NZB rows', async () => {
  const [nzbOnly, both, usenet, usenetFromNyaa] = parseAnimetoshoTorznab(TORZNAB_NZB)
  assert.equal(nzbOnly.kind, 'torrent', 'an infohash without a stored torrent file is still a torrent')
  assert.equal(nzbOnly.link, `magnet:?xt=urn:btih:${HASH_C}&dn=x`, 'the NZB is never the torrent link')
  assert.equal(nzbOnly.nzbUrl, 'https://feed.animetosho.net/nzb/614755')
  assert.equal(nzbOnly.nyaaUrl, 'https://nyaa.si/view/2120008')
  assert.equal(both.link, 'https://storage.animetosho.net/legacy_tosho/storage/torrents/c49/b8e4.torrent?filename=x.torrent')
  assert.equal(both.nzbUrl, 'https://feed.animetosho.net/nzb/409347', 'every enclosure is read, not just the first')
  assert.equal(usenet.kind, 'nzb')
  assert.equal(usenet.link, 'https://feed.animetosho.net/nzb/77')
  assert.equal(usenet.guid, 'nzb:77')
  assert.equal(usenet.nyaaUrl, undefined)
  assert.equal(usenet.sourceNyaaUrl, undefined, 'no <source>, no listing to ask about')
  assert.equal(existence.nyaaExistenceIdentity(usenet), null)
  assert.equal(usenetFromNyaa.kind, 'nzb')
  assert.equal(usenetFromNyaa.nyaaUrl, undefined, 'an NZB-only row is not the nyaa torrent')
  assert.equal(cache.nyaaIdentity(usenetFromNyaa), null)
  assert.equal(usenetFromNyaa.sourceNyaaUrl, 'https://nyaa.si/view/1999999', 'but its nyaa source rides along for the deletion check')
  assert.equal(existence.nyaaExistenceIdentity(usenetFromNyaa).viewUrl, 'https://nyaa.si/view/1999999')
  const rows = withNzbVariants(parseAnimetoshoTorznab(TORZNAB_NZB))
  assert.deepEqual(rows.map(row => `${row.kind}:${row.guid}`),
    ['torrent:614755', 'nzb:nzb:614755', 'torrent:409347', 'nzb:nzb:409347', 'nzb:nzb:77', 'nzb:nzb:78'])
  assert.equal(existence.nyaaExistenceIdentity(rows.at(-1)).viewUrl, 'https://nyaa.si/view/1999999', 'withNzbVariants keeps it')
  assert.ok(rows.filter(row => row.kind === 'nzb').every(row => row.nyaaUrl === undefined && /\/nzb\/\d+$/.test(row.link)))
  // The JSON API names the same release's NZB identically, so the two routes merge.
  const json = withNzbVariants([mapAnimetoshoRow({ id: 614755, title: '[Erai-raws] Fresh Show - 10 [1080p]', info_hash: HASH_C,
    nzb_url: 'https://feed.animetosho.net/nzb/614755', source: 'nyaa', nyaa_id: 2120008,
    ddl_mirrors: [{ provider: 'GoFile', url: 'https://gofile.io/d/x' }] })])
  const merged = mergeByHash(rows.slice(0, 2), json)
  assert.equal(merged.length, 2)
  assert.equal(merged.find(row => row.kind === 'torrent').trustLevel, 3, 'the JSON copy\'s mirror rank survives the merge')
  assert.equal(merged.find(row => row.kind === 'torrent').trusted, false, 'a mirror is no trust: only the listing check makes a row trusted')
})

await ok('Torznab URLs: tvsearch by MAL id and episode, movie for films, nothing without a MAL id', async () => {
  assert.equal(animetoshoTorznabUrl({ malId: 20, episode: 1 }), 'https://feed.animetosho.net/api?t=tvsearch&malid=20&ep=1&limit=200')
  assert.equal(animetoshoTorznabUrl({ malId: 199, episode: 1, movie: true }), 'https://feed.animetosho.net/api?t=movie&malid=199&limit=200')
  assert.equal(animetoshoTorznabUrl({ malId: null, episode: 1 }), '')
  assert.deepEqual(animetoshoTorznabRequest({ idMal: 20, format: 'TV' }, 3), { torznab: true, malId: 20, episode: 3, movie: false })
  assert.deepEqual(animetoshoTorznabRequest({ idMal: 199, format: 'MOVIE' }, 1), { torznab: true, malId: 199, movie: true })
  assert.equal(animetoshoTorznabRequest({ format: 'TV' }, 1), null)
})

await ok('AT JSON rows name their nyaa listing; nekoBT rows and NZB variants do not', async () => {
  const fromNyaa = mapAnimetoshoRow({ id: 1, title: 'A - 01', info_hash: HASH_A, source: 'nyaa', nyaa_id: 2015894 })
  assert.equal(fromNyaa.nyaaUrl, 'https://nyaa.si/view/2015894')
  assert.equal(mapAnimetoshoRow({ id: 2, title: 'A - 01', info_hash: HASH_B, source: 'nekobt', nyaa_id: -1788969325 }).nyaaUrl, undefined)
  const [, nzb] = withNzbVariants([{ ...fromNyaa, nzbUrl: 'https://feed.animetosho.net/nzb/1' }])
  assert.equal(nzb.nyaaUrl, undefined)
  assert.equal(cache.nyaaIdentity(nzb), null, 'the NZB is not the torrent: no identity, no metadata URL')
  assert.equal(nzb.sourceNyaaUrl, 'https://nyaa.si/view/2015894', 'but the listing it posts rides along for the deletion check')
  assert.equal(existence.nyaaExistenceIdentity(nzb).viewUrl, 'https://nyaa.si/view/2015894')
  assert.equal(existence.nyaaExistenceApplies(nzb), false, 'the torrent walk\'s receipts are unchanged')
  const [, nekoNzb] = withNzbVariants([{ ...mapAnimetoshoRow({ id: 2, title: 'A - 01', info_hash: HASH_B, source: 'nekobt', nyaa_id: -1 }),
    nzbUrl: 'https://feed.animetosho.net/nzb/2' }])
  assert.equal(nekoNzb.sourceNyaaUrl, undefined)
  assert.equal(mapAnimetoshoRow({ id: 3, title: 'A - 01', info_hash: HASH_A, source: 'nyaa', nyaa_id: 5, nyaa_subdom: null }).nyaaUrl,
    'https://nyaa.si/view/5')
  assert.equal(mapAnimetoshoRow({ id: 3, title: 'A - 01', info_hash: HASH_A, source: 'nyaa', nyaa_id: 5, nyaa_subdom: 'sukebei' }).nyaaUrl,
    'https://sukebei.nyaa.si/view/5', 'a sukebei row names the sukebei listing, not nyaa.si\'s torrent with the same number')
  assert.equal(mapAnimetoshoRow({ id: 3, title: 'A - 01', info_hash: HASH_A, source: 'nyaa', nyaa_id: 5, nyaa_subdom: 'other' }).nyaaUrl,
    undefined, 'an unknown subdomain names no listing (fail closed)')
})

await ok('cascade: Torznab by MAL id is asked first and merged with the AniDB routes, never instead of them', async () => {
  const answer = new Map()
  seasonal.searchAnimetosho = async opts => {
    seasonal.calls.push(opts)
    const key = opts.torznab ? 'torznab' : opts.eid ? 'eid' : opts.aid ? 'aid' : 'title'
    return answer.get(key) || { ok: true, items: [] }
  }
  const row = parseAnimetoshoTorznab(TORZNAB)[0]
  const target = { idMal: 20, format: 'TV', anidbEid: 7, anidbAid: 8, nextEpisode: 1, titles: ['Naruto'], displayTitle: 'Naruto' }
  const routes = () => seasonal.calls.map(opts => opts.torznab ? `torznab:${opts.movie ? 'movie' : opts.episode}` : opts.eid ? 'eid' : opts.aid ? 'aid' : 'title')
  const batch = { title: '[Group] Naruto (001-220) [Batch]', infoHash: HASH_B, host: 'animetosho', kind: 'torrent', guid: '5',
    link: 'https://storage.animetosho.net/batch.torrent', seeders: null, trusted: true, trustLevel: 3, mirrors: [{ label: 'GoFile', url: 'https://gofile.io/d/b' }] }
  const jsonCopy = { ...row, guid: '417698', trusted: true, trustLevel: 3, releaseGroup: 'Group', mirrors: [{ label: 'GoFile', url: 'https://gofile.io/d/a' }] }
  delete jsonCopy.discoveredVia

  answer.set('torznab', { ok: true, items: [row] })
  answer.set('eid', { ok: true, items: [jsonCopy] })
  answer.set('aid', { ok: true, items: [batch] })
  seasonal.calls.length = 0
  const hit = await fetchHostForTest('animetosho', target, {})
  assert.deepEqual(routes(), ['torznab:1', 'eid', 'aid'], 'the AniDB routes run even when Torznab answered')
  assert.deepEqual(hit.map(item => item.infoHash).sort(), [HASH_A, HASH_B], 'the season batch from the aid route is kept')
  const merged = hit.find(item => item.infoHash === HASH_A)
  assert.equal(merged.trusted, true, 'the JSON copy\'s mirror trust wins the merge')
  assert.equal(merged.trustLevel, 3)
  assert.equal(merged.releaseGroup, 'Group')
  assert.equal(merged.seeders, null, 'no stale count is invented')

  answer.set('torznab', { ok: true, items: [] })
  answer.set('eid', { ok: true, items: [] })
  seasonal.calls.length = 0
  const fallback = await fetchHostForTest('animetosho', target, {})
  assert.deepEqual(routes(), ['torznab:1', 'eid', 'aid'])
  assert.equal(fallback.length, 1)

  answer.set('torznab', { ok: false, error: 'host_breaker_open:animetosho_feed', items: [] })
  seasonal.calls.length = 0
  await fetchHostForTest('animetosho', target, {})
  assert.deepEqual(routes(), ['torznab:1', 'eid', 'aid'], 'a failed Torznab route changes nothing for the AniDB routes')

  seasonal.calls.length = 0
  await fetchHostForTest('animetosho', { ...target, idMal: undefined }, {})
  assert.deepEqual(routes(), ['eid', 'aid'], 'no MAL id, no Torznab request')

  // No AniDB mapping: Torznab rows do not stand in for the title route, which still runs (it
  // reaches the series-wide shelf and teaches the target its aid); both merge.
  answer.set('torznab', { ok: true, items: [row] })
  answer.set('title', { ok: true, items: [batch], anidbAid: 8 })
  seasonal.calls.length = 0
  const unmapped = { idMal: 20, format: 'TV', nextEpisode: 1, titles: ['Naruto'], displayTitle: 'Naruto' }
  const titled = await fetchHostForTest('animetosho', unmapped, {})
  assert.deepEqual(routes(), ['torznab:1', 'title'])
  assert.deepEqual(titled.map(item => item.infoHash).sort(), [HASH_A, HASH_B])
  assert.equal(unmapped.anidbAid, 8)

  seasonal.calls.length = 0
  await fetchHostForTest('animetosho', { ...target, format: 'MOVIE' }, {})
  assert.deepEqual(routes(), ['torznab:movie', 'eid', 'aid'])
  assert.ok(seasonal.calls.every(opts => !opts.archive), 'the .org archive route is gone')
})

await ok('cascade: a stalled Torznab never starves the AniDB routes (sent together, not ahead of them)', async () => {
  const sent = []
  const eidRow = { title: '[Grp] Show - 01 [1080p]', infoHash: HASH_B, link: `magnet:?xt=urn:btih:${HASH_B}`, guid: '1',
    host: 'animetosho', seeders: 5, size: '1000000000', kind: 'torrent', episodeAddressed: true }
  let torznabAnswer
  seasonal.searchAnimetosho = async opts => {
    const route = opts.torznab ? 'torznab' : opts.eid ? 'eid' : opts.aid ? 'aid' : 'title'
    sent.push({ route, at: Date.now() })
    if (route === 'torznab') return torznabAnswer(opts)
    return route === 'eid' ? { ok: true, items: [eidRow] } : { ok: true, items: [] }
  }
  const target = { idMal: 20, format: 'TV', anidbEid: 100, anidbAid: 10, nextEpisode: 1, titles: ['Show'], displayTitle: 'Show' }

  // Torznab hangs until the host deadline (the reviewed failure): eid and aid still go out at
  // once, and their rows survive as the host's partial answer.
  torznabAnswer = async opts => {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, opts.deadlineAt - Date.now())))
    return { ok: false, error: 'host_deadline_aborted', items: [] }
  }
  const started = Date.now()
  const partial = []
  await assert.rejects(fetchHostForTest('animetosho', target, { partial, deadlineAt: started + 300 }),
    error => error.code === 'HOST_DEADLINE_ABORTED')
  assert.deepEqual(sent.map(call => call.route), ['torznab', 'eid', 'aid'])
  assert.ok(sent.every(call => call.at - started < 100), 'eid and aid are sent with Torznab, not after it')
  assert.deepEqual(partial.map(item => item.infoHash), [HASH_B], 'the eid row is kept although Torznab never answered')

  // The real Torznab request gives up on its own short timeout: the host answers normally,
  // well before its deadline, with the AniDB routes' rows.
  sent.length = 0
  torznabAnswer = async () => {
    await new Promise(resolve => setTimeout(resolve, 50))
    return { ok: false, error: `timeout ${cache.ANIMETOSHO_TORZNAB_TIMEOUT_MS}ms`, items: [] }
  }
  const t0 = Date.now()
  const rows = await fetchHostForTest('animetosho', target, { partial: [], deadlineAt: t0 + 15000 })
  assert.deepEqual(rows.map(item => item.infoHash), [HASH_B])
  assert.ok(Date.now() - t0 < 1000)
  assert.deepEqual(sent.map(call => call.route), ['torznab', 'eid', 'aid'], 'no title route: an id route answered')
})

console.log('AniDB episode route')

// A `/json/v1/episodes/<eid>` answer as AT NEW recorded it in the full run (full-d4dac591,
// eid 125315), trimmed to the fields the parsers read.
const RECORDED_EID_BODY = JSON.stringify({
  ok: true,
  data: {
    anidb_aid: 8014,
    anidb_eid: 125315,
    episode_number: 1,
    title: 'Unrequited Love',
    releases: [
      { is_seadex: false, date_added: '2013-05-19T06:46:02Z', ddl_mirrors: [], file_count: 1, id: 33987,
        info_hash: '8943A4C6FCC08D71F1461C5668E8F57C10C3CD44', is_batch: false, leechers: 0,
        magnet: 'magnet:?xt=urn:btih:RFB2JRX4YCGXD4KGDRLGR2HVPQIMHTKE', nyaa_id: 184073, nzb_url: null, release_group: 'gg',
        resolution: null, seeders: 0, size_bytes: 379980256, source: 'nyaa', source_id: '184073', source_label: 'Nyaa',
        series: { anidb_aid: 8014, anidb_eid: 125315, anidb_gid: 2812, episode_number: null, episode_offset: 0, tvdb_season: 2, tvdbid: 117801 },
        title: '[gg]_Kimi_ni_Todoke_2nd_Season_-_00_[BF735BC4].mkv', torrent_url: null,
        urls: { source: 'https://nyaa.si/view/184073', view: 'https://animetosho.net/view/33987' } },
      { is_seadex: false, date_added: '2012-08-21T02:58:02Z', ddl_mirrors: [], file_count: 1, id: 42215,
        info_hash: 'FCFDF7705AEC29B04BB3B71FE665A7E5FF6CA26D', is_batch: false, leechers: 0,
        magnet: 'magnet:?xt=urn:btih:7T67O4C25QU3AS5TW4P6MZNH4X7WZITN', nyaa_id: 344104, nzb_url: null, release_group: 'm.3.3.w',
        resolution: null, seeders: 0, size_bytes: 330641848, source: 'nyaa', source_id: '344104', source_label: 'Nyaa',
        series: { anidb_aid: 8014, anidb_eid: 125315, anidb_gid: 3187, episode_number: null, episode_offset: 0, tvdb_season: 2, tvdbid: 117801 },
        title: '[m.3.3.w]_Kimi_ni_Todoke_2nd_Season_-_00v2_(H.264)_[5C66A4B9].mkv', torrent_url: null,
        urls: { source: 'https://nyaa.si/view/344104', view: 'https://animetosho.net/view/42215' } }
    ]
  },
  meta: { count: 2, limit: 50, offset: 0, total: 2 }
})
const RECORDED_EID_URL = 'https://feed.animetosho.net/json/v1/episodes/125315'
const RECORDED_EID_HASHES = ['8943a4c6fcc08d71f1461c5668e8f57c10c3cd44', 'fcfdf7705aec29b04bb3b71fe665a7e5ff6ca26d']

await ok('episode route: a recorded episodes/<eid> answer comes back episode-addressed from the app and the benchmark transport', async () => {
  // App: Electron net answers the episode endpoint with the recorded body.
  const at = await import('../electron/src/main/seasonal/animetosho.js')
  globalThis.__atsearchNet = url => url === RECORDED_EID_URL ? { status: 200, body: RECORDED_EID_BODY } : { status: 404, body: '' }
  electron.requests.length = 0
  const appRows = (await at.searchAnimetoshoByEid(125315)).filter(item => item.kind !== 'nzb')
  assert.deepEqual(electron.requests, [RECORDED_EID_URL], 'one request, to the episode endpoint')
  assert.deepEqual(appRows.map(item => item.infoHash), RECORDED_EID_HASHES)
  assert.ok(appRows.every(item => item.episodeAddressed === true), 'the endpoint filtered to one AniDB episode')
  assert.ok(appRows.every(item => Number(item.anidbEid) === 125315))

  // Benchmark: the strict transport sends, records and parses the same request the same way.
  const seen = []
  const fetchImpl = async url => {
    seen.push(String(url))
    return String(url) === RECORDED_EID_URL
      ? new Response(RECORDED_EID_BODY, { status: 200, headers: { 'content-type': 'application/json' } })
      : new Response('', { status: 404 })
  }
  const transport = createStrictAutoGrabTransport({ fetchImpl, rawFetchImpl: fetchImpl, timeoutMs: 1000 })
  const run = transport.beginRun({ targetId: 1 })
  const answer = await transport.seasonal.searchAnimetosho({ eid: 125315, deadlineAt: Date.now() + 15_000 })
  assert.equal(answer.ok, true)
  const benchRows = answer.items.filter(item => item.kind !== 'nzb')
  assert.deepEqual(benchRows.map(item => item.infoHash), RECORDED_EID_HASHES)
  assert.ok(benchRows.every(item => item.episodeAddressed === true))
  assert.deepEqual(seen, [RECORDED_EID_URL])
  const trace = await transport.endRun(run)
  const recorded = trace.requests.filter(request => request.url === RECORDED_EID_URL)
  assert.equal(recorded.length, 1, 'the episode request is in the run\'s transport record')
  assert.equal(recorded[0].request.payload.route, 'eid')
  assert.equal(recorded[0].request.payload.eid, 125315)
})

await ok('episode route: an eid is always asked beside aid and Torznab; without one, the aid shelf is asked and tied by AniDB\'s own episode number', async () => {
  const answer = new Map()
  seasonal.searchAnimetosho = async opts => {
    seasonal.calls.push(opts)
    const key = opts.torznab ? 'torznab' : opts.eid ? 'eid' : opts.aid ? 'aid' : 'title'
    return answer.get(key) || { ok: true, items: [] }
  }
  const routes = () => seasonal.calls.map(opts => opts.torznab ? 'torznab' : opts.eid ? `eid:${opts.eid}` : opts.aid ? `aid:${opts.aid}` : 'title')
  const HASH_C = 'c'.repeat(40)
  const row = (infoHash, extra) => ({ title: `[Grp] Show - ${infoHash.slice(0, 2)} [1080p]`, infoHash, link: `magnet:?xt=urn:btih:${infoHash}`,
    guid: infoHash.slice(0, 6), host: 'animetosho', kind: 'torrent', seeders: null, ...extra })
  const ep1 = row(HASH_A, { anidbAid: 8, anidbEid: 70, anidbEpisodeNumber: 1 })
  const ep2 = row(HASH_B, { anidbAid: 8, anidbEid: 71, anidbEpisodeNumber: 2 })
  const batch = row(HASH_C, { anidbAid: 8, anidbEid: null, anidbEpisodeNumber: null, isBatch: true })

  // The aid shelf already holds episode 1: the episode endpoint is asked all the same.
  answer.set('aid', { ok: true, items: [ep1, ep2, batch] })
  answer.set('eid', { ok: true, items: [] })
  seasonal.calls.length = 0
  const withEid = await fetchHostForTest('animetosho', { idMal: 20, format: 'TV', anidbEid: 70, anidbAid: 8, nextEpisode: 1, titles: ['Show'] }, {})
  assert.deepEqual(routes(), ['torznab', 'eid:70', 'aid:8'])
  assert.deepEqual(withEid.filter(item => item.episodeAddressed).map(item => item.infoHash), [HASH_A], 'only the row AniDB filed under the wanted eid')

  // No eid for the episode: the aid route still runs, never an eid request, and AniDB's own
  // episode number ties the episode-1 row (never the batch, never episode 2).
  seasonal.calls.length = 0
  const noEid = await fetchHostForTest('animetosho', { idMal: 20, format: 'TV', anidbAid: 8, nextEpisode: 1, titles: ['Show'] }, {})
  assert.deepEqual(routes(), ['torznab', 'aid:8'])
  assert.deepEqual(noEid.filter(item => item.episodeAddressed).map(item => item.infoHash), [HASH_A])
  assert.deepEqual(noEid.map(item => item.infoHash).sort(), [HASH_A, HASH_B, HASH_C], 'every shelf row stays a candidate for the verifier')
})

await ok('episode route: an eid row stays episode-addressed when it dedupes with the title results, in either merge order', async () => {
  const eidCopy = { ...AT_ROW }
  // A copy from a title search, as a host that states the field would send it.
  const titleCopy = { ...AT_ROW, host: 'nyaa', guid: 'https://nyaa.si/view/2104724', link: 'https://nyaa.si/download/2104724.torrent',
    seeders: 40, episodeAddressed: false }
  for (const [a, b] of [[[eidCopy], [titleCopy]], [[titleCopy], [eidCopy]]]) {
    const merged = mergeByHash(a, b)
    assert.equal(merged.length, 1, 'one row per info hash')
    assert.equal(merged[0].episodeAddressed, true, 'the index tied this torrent to the episode, whichever copy came second')
  }
  const neither = mergeByHash([{ ...titleCopy }], [{ ...titleCopy, host: 'animetosho' }])
  assert.equal(neither[0].episodeAddressed, false, 'nothing is invented when no copy was episode-addressed')

  // Through the cascade: Anime Tosho's eid answer and nyaa's title listing name the same torrent.
  const clock = fakeRetryClock()
  try {
    nyaa.resetNyaaResponseCacheForTest()
    resetHostBreakers()
    seasonal.searchAnimetosho = async opts => ({ ok: true, items: opts.eid ? [{ ...AT_ROW }] : [] })
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    const NYAA_TWIN = rssItem({ title: AT_ROW.title, link: 'https://nyaa.si/download/2104724.torrent',
      guid: 'https://nyaa.si/view/2104724', hash: HASH_B, seeders: 40, trusted: 'Yes' })
    globalThis.__atsearchNet = url => url.startsWith('https://nyaa.si/') ? { status: 200, body: rss(NYAA_TWIN) } : { status: 404, body: '' }
    const out = await cascadeSearch({ ...AUTOGRAB_TARGET }, AUTOGRAB_SETTINGS, { serial: true, requestGapMs: 1 })
    const twins = out.items.filter(item => item.infoHash === HASH_B && (item.kind || 'torrent') === 'torrent')
    assert.equal(twins.length, 1, 'deduped by info hash with the title results')
    assert.equal(twins[0].episodeAddressed, true)
    assert.equal(twins[0].seeders, 40, 'the nyaa listing\'s measured swarm is kept')
    assert.equal(out.ok, true, out.reason)
    assert.equal(out.item.infoHash, HASH_B)
  } finally {
    nyaa.setNyaaRetryDepsForTest()
    resetHostBreakers()
  }
})

console.log('archive removal and host breakers')

await ok('the frozen .org archive is gone from the app, the transport and the hosts module', async () => {
  const files = ['electron/src/main/seasonal/ipc.js', 'electron/src/main/seasonal/animetosho.js', 'electron/src/main/seasonal/animetoshoParse.js',
    'common/modules/seasonal/grab/cascadeSearch.js', 'common/modules/seasonal/grab/animetoshoHosts.js', '.local/scripts/strict-autograb-transport.mjs']
  for (const file of files) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
    assert.doesNotMatch(text, /searchAnimetoshoArchive|ANIMETOSHO_ARCHIVE_FEED|ORG_ARCHIVE_MAX_YEAR|archiveWorthAsking|animetosho\.org\/feed/, file)
  }
})

await ok('host breaker: three consecutive failures skip the host for ten minutes, then half-open', async () => {
  let now = 0
  const breaker = createHostCircuitBreaker({ now: () => now, threshold: 3, openMs: 10 * 60_000 })
  const timeout = new Error('timeout 5000ms')
  breaker.failure('h', timeout)
  breaker.failure('h', timeout)
  assert.equal(breaker.allow('h'), true)
  breaker.failure('h', Object.assign(new Error('host_deadline_aborted'), { code: 'HOST_DEADLINE_ABORTED' }))
  breaker.failure('h', new Error('HTTP 404'))
  assert.equal(breaker.allow('h'), true, 'the caller\'s deadline and a 404 say nothing about the host')
  breaker.failure('h', new Error('HTTP 503'))
  assert.equal(breaker.allow('h'), false)
  now += 10 * 60_000 - 1
  assert.equal(breaker.allow('h'), false)
  now += 1
  assert.equal(breaker.allow('h'), true, 'half-open after ten minutes')
  breaker.failure('h', timeout)
  assert.equal(breaker.allow('h'), false, 'one more failure re-opens it')
  now += 10 * 60_000
  breaker.success('h')
  breaker.failure('h', timeout)
  assert.equal(breaker.allow('h'), true, 'a success closes it')
  assert.equal(hostBreakerFailureKind(new TypeError('fetch failed')), 'timeout_or_network')
  const cut = cause => Object.assign(new Error('host_deadline_aborted'), { code: 'HOST_DEADLINE_ABORTED', hostFailure: cause })
  assert.equal(hostBreakerFailureKind(cut(new Error('timeout 6000ms'))), 'timeout_or_network',
    'a retry the deadline cut short after the host timed out on its own counts')
  assert.equal(hostBreakerFailureKind(cut(new Error('HTTP 503'))), 'http_transient')
  assert.equal(hostBreakerFailureKind(cut(new Error('HTTP 404'))), null, 'a cause that says nothing about the host still says nothing')
  assert.equal(hostBreakerFailureKind(cut(cut(undefined))), null)
})

await ok('host breaker: the app (Electron net) and the benchmark (Node fetch) count one outage the same way', async () => {
  for (const message of ['net::ERR_CONNECTION_REFUSED', 'net::ERR_NAME_NOT_RESOLVED', 'net::ERR_CONNECTION_RESET',
    'net::ERR_CONNECTION_CLOSED', 'net::ERR_INTERNET_DISCONNECTED', 'net::ERR_CONNECTION_TIMED_OUT',
    'net::ERR_CERT_DATE_INVALID', 'net::ERR_SSL_PROTOCOL_ERROR']) {
    assert.ok(hostBreakerFailureKind(new Error(message)), `${message} counts against the host`)
  }
  assert.equal(hostBreakerFailureKind(new Error('HTTP 403')), 'http_refused')
  assert.equal(hostBreakerFailureKind(new SyntaxError('Unexpected token < in JSON at position 0')), 'malformed_response')
  assert.equal(hostBreakerFailureKind(new Error('HTTP 400')), null, 'an over-long query is ours, not the host\'s')
  assert.equal(hostBreakerFailureKind(new Error('HTTP 404')), null)
  for (const [app, bench] of [[new Error('net::ERR_NAME_NOT_RESOLVED'), new TypeError('fetch failed')],
    [new Error('net::ERR_CONNECTION_REFUSED'), Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })]]) {
    const appBreaker = createHostCircuitBreaker({ now: () => 0 })
    const benchBreaker = createHostCircuitBreaker({ now: () => 0 })
    for (let i = 0; i < 3; i++) {
      appBreaker.failure('animetosho_feed', app)
      benchBreaker.failure('animetosho_feed', bench)
    }
    assert.deepEqual(appBreaker.snapshot('animetosho_feed'), benchBreaker.snapshot('animetosho_feed'))
    assert.equal(appBreaker.snapshot('animetosho_feed').open, true)
  }
})

await ok('strict transport (legacy v10): a failed nyaa.si is never asked of a mirror; recorded recoveries still check; Torznab first, breaker skips recorded', async () => {
  const seen = []
  const replies = new Map()
  const fetchImpl = async url => {
    seen.push(url)
    const reply = replies.get(url) || { status: 500, body: '' }
    if (reply.throw) throw new TypeError('fetch failed')
    return new Response(reply.body, { status: reply.status })
  }
  const transport = createStrictAutoGrabTransport({ fetchImpl, rawFetchImpl: fetchImpl, timeoutMs: 1000 })
  const originUrl = 'https://nyaa.si/?page=rss&c=1_2&f=0&q=Boundary%20Show'
  const cacheUrl = 'https://cache.animetosho.net/nyaasi/?page=rss&c=1_2&f=0&q=Boundary%20Show'
  replies.set(originUrl, { status: 503, body: '' })
  replies.set(cacheUrl, { status: 200, body: rss(CACHE_ROW) })
  const run = transport.beginRun({ targetId: 1 })
  const hostDeadline = Date.now() + 30_000
  const searched = await transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2', deadlineAt: hostDeadline })
  assert.equal(searched.ok, false)
  assert.deepEqual(seen, [originUrl], 'nyaa.si alone: no mirror is asked')
  const trace = await transport.endRun(run)
  assert.equal(trace.version, 'strict-autograb-transport-v10')
  assert.equal(trace.sourceHealth.version, 'strict-search-source-health-v2')
  assert.equal(trace.requests.length, 1)
  assert.equal(trace.requests[0].recoveredBy, undefined)
  assert.equal(trace.requests[0].request.options.deadlineAt, hostDeadline, 'the search records its host deadline')
  assert.equal(trace.sourceHealth.verdict, 'unproven', 'a failed nyaa.si search is a source hole')
  // A recorded v9/v10 recovery (the failed search names the cache request that answered it).
  const recorded = [structuredClone(trace.requests[0]), {
    ...structuredClone(trace.requests[0]), id: 2, url: cacheUrl, ok: true, status: 200, error: null, timeout: false,
    request: { payload: { query: 'Boundary Show', route: 'nyaa_cache_fallback', fallbackFor: 1 }, options: { ...trace.requests[0].request.options } },
    finishedAt: new Date(hostDeadline - 1000).toISOString()
  }]
  recorded[0].recoveredBy = 2
  assert.ok(cache.nyaaSearchRecovered(recorded[0], recorded))
  const late = structuredClone(recorded)
  late[1].finishedAt = new Date(hostDeadline).toISOString()
  assert.equal(cache.nyaaSearchRecovered(late[0], late), false, 'a cache answer at or after the host deadline recovers nothing')
  const unbounded = structuredClone(recorded)
  for (const request of unbounded) delete request.request.options.deadlineAt
  assert.equal(cache.nyaaSearchRecovered(unbounded[0], unbounded), false, 'no recorded deadline, no recovery (fail closed)')

  replies.set(originUrl, { status: 200, body: rss() })
  seen.length = 0
  const emptyRun = transport.beginRun({ targetId: 1 })
  assert.deepEqual((await transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2' })).items, [])
  await transport.endRun(emptyRun)
  assert.deepEqual(seen, [originUrl], 'an empty nyaa.si answer is the answer')

  const torznabUrl = 'https://feed.animetosho.net/api?t=tvsearch&malid=20&ep=1&limit=200'
  replies.set(torznabUrl, { status: 200, body: TORZNAB })
  const atRun = transport.beginRun({ targetId: 1 })
  const torznab = await transport.seasonal.searchAnimetosho({ torznab: true, malId: 20, episode: 1, movie: false, deadlineAt: Date.now() + 30_000 })
  assert.equal(torznab.ok, true)
  assert.equal(torznab.items.length, 2)
  const atTrace = await transport.endRun(atRun)
  assert.deepEqual(atTrace.requests[0].request.payload, { route: 'torznab', malId: 20, episode: 1, movie: false })
  assert.equal(atTrace.requests[0].url, torznabUrl)

  const breakerRun = transport.beginRun({ targetId: 1 })
  for (const eid of [101, 102, 103]) {
    replies.set(`https://feed.animetosho.net/json/v1/episodes/${eid}`, { throw: true })
    assert.equal((await transport.seasonal.searchAnimetosho({ eid, deadlineAt: Date.now() + 30_000 })).ok, false)
  }
  seen.length = 0
  const skipped = await transport.seasonal.searchAnimetosho({ eid: 104, deadlineAt: Date.now() + 30_000 })
  assert.equal(skipped.ok, false)
  assert.deepEqual(seen, [], 'the open breaker sends nothing')
  const breakerTrace = await transport.endRun(breakerRun)
  assert.equal(breakerTrace.requests.at(-1).skipped, 'host_breaker_open')
  assert.ok(breakerTrace.sourceHealth.failures.some(failure => failure.reason === 'host_breaker_open'),
    'a breaker skip leaves the source unasked: the row is a retryable source failure')
})

await ok('strict transport (legacy v10): a hanging nyaa.si times out at the host deadline and stays failed; nothing starts past it', async () => {
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push(url)
    if (url.startsWith('https://nyaa.si/')) {
      return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))
    }
    return new Response(rss(CACHE_ROW), { status: 200 })
  }
  const transport = createStrictAutoGrabTransport({ fetchImpl, rawFetchImpl: fetchImpl, timeoutMs: 5000 })
  const run = transport.beginRun({ targetId: 1 })
  const started = Date.now()
  const hung = await transport.seasonal.searchNyaa('Hanging Show', { domain: 'nyaa.si', category: '1_2', deadlineAt: started + 600 })
  const trace = await transport.endRun(run)
  assert.equal(hung.ok, false)
  assert.ok(Date.now() - started < 4000, 'the host deadline bounds the attempt')
  assert.equal(seen.length, 1, 'one attempt, and no mirror')
  assert.equal(trace.requests[0].timeout, true)
  assert.equal(trace.sourceHealth.verdict, 'unproven', 'the timed-out search stays a retryable source hole')
  seen.length = 0
  const pastRun = transport.beginRun({ targetId: 1 })
  assert.equal((await transport.seasonal.searchNyaa('Hanging Show 2', { domain: 'nyaa.si', category: '1_2', deadlineAt: Date.now() - 1 })).error, 'host_deadline_aborted')
  await transport.endRun(pastRun)
  assert.deepEqual(seen, [], 'nothing is sent past the deadline')
})

await ok('strict transport: a stalled feed host opens the breaker like the app (own timeouts, deadline-cut retries count)', async () => {
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push(url)
    return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))
  }
  // The transport's own request timeout (100ms here) stands in for the feed timeouts, which
  // only ever tighten it; the host deadline is far away.
  const transport = createStrictAutoGrabTransport({ fetchImpl, rawFetchImpl: fetchImpl, timeoutMs: 100 })
  const run = transport.beginRun({ targetId: 1 })
  for (const episode of [1, 2, 3]) {
    const answer = await transport.seasonal.searchAnimetosho({ torznab: true, malId: 20, episode, movie: false, deadlineAt: Date.now() + 15_000 })
    assert.equal(answer.ok, false)
    assert.match(answer.error, /timeout/)
  }
  assert.equal(seen.length, 3, 'Torznab is one attempt in the benchmark too')
  seen.length = 0
  const refused = await transport.seasonal.searchAnimetosho({ eid: 9, deadlineAt: Date.now() + 15_000 })
  assert.equal(refused.ok, false)
  assert.deepEqual(seen, [], 'the fourth request is refused by the open breaker')
  const trace = await transport.endRun(run)
  assert.ok(trace.requests.slice(0, 3).every(request => request.retryPolicy.kind === 'no_retry' && request.attempts.length === 1 &&
    request.attempts[0].timeout === true))
  assert.equal(trace.requests[3].skipped, 'host_breaker_open')

  // JSON route: the first attempt times out on its own, the host deadline cuts the retry
  // pause short. That request counts (hostFailure), exactly like electron http.js; a lone
  // attempt the deadline alone cut does not.
  const jsonTransport = createStrictAutoGrabTransport({ fetchImpl, rawFetchImpl: fetchImpl, timeoutMs: 100 })
  const jsonRun = jsonTransport.beginRun({ targetId: 1 })
  for (const eid of [1, 2]) {
    assert.equal((await jsonTransport.seasonal.searchAnimetosho({ eid, deadlineAt: Date.now() + 50 })).ok, false)
  }
  for (const eid of [3, 4, 5]) {
    assert.equal((await jsonTransport.seasonal.searchAnimetosho({ eid, deadlineAt: Date.now() + 300 })).ok, false)
  }
  seen.length = 0
  assert.equal((await jsonTransport.seasonal.searchAnimetosho({ eid: 6, deadlineAt: Date.now() + 300 })).ok, false)
  assert.deepEqual(seen, [], 'two deadline-only aborts did not count; three timed-out requests did')
  const jsonTrace = await jsonTransport.endRun(jsonRun)
  assert.equal(jsonTrace.requests.at(-1).skipped, 'host_breaker_open')
  assert.ok(jsonTrace.requests.slice(2, 5).every(request => request.attempts[0].error === 'timeout:100ms'))
})

await ok('feed breaker: three 200-but-malformed answers (maintenance page) open it, in the app and the benchmark', async () => {
  // App: Electron net answers every request with a 200 HTML page.
  const at = await import('../electron/src/main/seasonal/animetosho.js')
  globalThis.__atsearchNet = () => ({ status: 200, body: '<html>Down for maintenance</html>' })
  electron.requests.length = 0
  await assert.rejects(at.searchAnimetoshoTorznab({ malId: 20, episode: 1 }), /invalid_animetosho_torznab_response/)
  await assert.rejects(at.searchAnimetoshoByEid(9001), SyntaxError)
  await assert.rejects(at.searchAnimetoshoTorznab({ malId: 20, episode: 2 }), /invalid_animetosho_torznab_response/)
  assert.equal(electron.requests.length, 3)
  await assert.rejects(at.searchAnimetoshoByEid(9002), /host_breaker_open/)
  await assert.rejects(at.searchAnimetoshoTorznab({ malId: 20, episode: 3 }), /host_breaker_open/)
  assert.equal(electron.requests.length, 3, 'the open breaker sends nothing')

  // Benchmark: the strict transport counts the same three answers the same way.
  const seen = []
  const fetchImpl = async url => { seen.push(url); return new Response('<html>Down for maintenance</html>', { status: 200, headers: { 'content-type': 'text/html' } }) }
  const transport = createStrictAutoGrabTransport({ fetchImpl, rawFetchImpl: fetchImpl, timeoutMs: 1000 })
  const run = transport.beginRun({ targetId: 1 })
  const ask = opts => transport.seasonal.searchAnimetosho({ ...opts, deadlineAt: Date.now() + 15_000 })
  for (const opts of [{ torznab: true, malId: 20, episode: 1, movie: false }, { eid: 9001 }, { torznab: true, malId: 20, episode: 2, movie: false }]) {
    const answer = await ask(opts)
    assert.equal(answer.ok, false)
    assert.doesNotMatch(answer.error, /host_breaker_open/)
  }
  assert.equal(seen.length, 3)
  const refused = await ask({ eid: 9002 })
  assert.equal(refused.ok, false)
  assert.equal(seen.length, 3, 'the fourth request is refused by the open breaker')
  const trace = await transport.endRun(run)
  assert.equal(trace.requests.at(-1).skipped, 'host_breaker_open')
})

// Trust: nyaa / nekoBT's own flag, or an Anime Tosho NEW listing that nyaa still has and whose
// files torrentSafety passes (listedTrust.js). AutoGrab's gate admits the listing; the walk proves it.
const { listingTrusted, mayBeTrusted } = await import('../common/modules/seasonal/grab/listedTrust.js')
const { acceptCandidate } = await import('../common/modules/seasonal/grab/filters.js')
const strictTarget = { anilistId: 4242, airing: true, nextEpisode: 1, format: 'TV', title: 'Example', titles: ['Example'] }
// The strict gate: untrusted refused (`untrustedDownloads: 'never'`). By default an untrusted row is taken last instead (N3).
const strictSettings = { allowUntrustedDownloads: false, untrustedDownloads: 'never', allowRemake: true }
const listedRow = id => ({ title: '[Grp] Example - 01 [1080p]', seeders: 10, infoHash: String(id).repeat(40).slice(0, 40),
  guid: String(id), host: 'animetosho', kind: 'torrent', trusted: false, animetoshoListed: true, nyaaUrl: `https://nyaa.si/view/${id}` })
const strictGate = item => acceptCandidate(item, { episodeNumber: 1 }, strictTarget, strictSettings, { episodeResolved: true })
const strictWalk = (item, opts) => selectVerifiedRelease({ items: [item], target: strictTarget, settings: strictSettings,
  picker: async pool => pool.length ? { ok: true, item: pool[0] } : { ok: false, reason: 'no_result' }, ...opts })
const verifiedFiles = (paths, safety = 'accepted') => ({ manifest: { files: paths.map(path => ({ path })) }, deliverySelectedFileIndexes: [0],
  deliveryWholePackFallback: false, verification: { verdict: 'verified', torrentSafety: { verdict: safety, dangerousFiles: [] } } })

await ok('trust: the Anime Tosho parsers mark rows listed and keep a complete file list', async () => {
  const row = mapAnimetoshoRow({ title: 'Example - 01', info_hash: 'a'.repeat(40), nyaa_id: 5, files: [{ filename: 'Example - 01.mkv' }] })
  assert.equal(row.animetoshoListed, true)
  assert.deepEqual(row.fileNames, ['Example - 01.mkv'])
  assert.equal(mapAnimetoshoRow({ title: 'Example - 01', info_hash: 'a'.repeat(40), files: [{ filename: 'a.mkv' }, { size: 3 }] }).fileNames, undefined,
    'a file without a name leaves the list unknown')
  assert.equal(mapAnimetoshoRow({ title: 'Example - 01', info_hash: 'a'.repeat(40), nzb_url: 'https://x.test/a.nzb' }).animetoshoListed, true)
  const [torznab] = parseAnimetoshoTorznab(`<rss><channel><item><title>Example - 01</title><guid>https://animetosho.net/view/9</guid>
<torznab:attr name="infohash" value="${'b'.repeat(40)}"/><source url="https://nyaa.si/view/9">Nyaa</source></item></channel></rss>`)
  assert.equal(torznab.animetoshoListed, true)
  assert.equal(mayBeTrusted({ ...listedRow(1), kind: 'nzb' }), false, 'an NZB is not the listed torrent')
})

await ok('trust: AT-listed + still on nyaa + safe files -> trusted, and AutoGrab delivers it', async () => {
  const item = listedRow(1)
  assert.equal(listingTrusted(item, { verdict: 'exists' }, ['Example - 01.mkv']), true)
  assert.deepEqual(strictGate(item), { ok: true })
  assert.deepEqual(strictGate({ ...item, animetoshoListed: false }), { ok: false, reason: 'not_trusted' })
  assert.deepEqual(acceptCandidate({ ...item, animetoshoListed: false }, { episodeNumber: 1 }, strictTarget, { ...strictSettings, untrustedDownloads: undefined },
    { episodeResolved: true }), { ok: true, untrustedLast: true }, 'by default: taken after every trusted release')
  const walk = await strictWalk(item, { confirmExists: existenceFrom({ 1: 200 }), inspectCandidate: async () => verifiedFiles(['Example - 01.mkv']) })
  assert.equal(walk.ok, true)
  assert.deepEqual(walk.attempts.map(a => a.reason), ['verified_delivery'])
})

await ok('trust: AT-listed + deleted from nyaa -> not trusted, never inspected', async () => {
  const item = listedRow(2)
  assert.equal(listingTrusted(item, { verdict: 'deleted' }, ['Example - 01.mkv']), false)
  let inspected = 0
  const walk = await strictWalk(item, { confirmExists: existenceFrom({ 2: 404 }), inspectCandidate: async () => { inspected++; return verifiedFiles(['Example - 01.mkv']) } })
  assert.equal(walk.ok, false)
  assert.deepEqual(walk.attempts.map(a => a.reason), ['deleted_on_nyaa'])
  assert.equal(inspected, 0)
})

await ok('trust: AT-listed + unknown existence -> not trusted (fail closed)', async () => {
  const item = listedRow(3)
  assert.equal(listingTrusted(item, { verdict: 'unknown' }, ['Example - 01.mkv']), false)
  assert.equal(listingTrusted(item, null, ['Example - 01.mkv']), false)
  // No nyaa listing to ask about: the gate refuses it outright.
  assert.deepEqual(strictGate({ ...item, nyaaUrl: undefined, guid: '77' }), { ok: false, reason: 'not_trusted' })
  let inspected = 0
  const inspectCandidate = async () => { inspected++; return verifiedFiles(['Example - 01.mkv']) }
  const timedOut = await strictWalk(item, { confirmExists: existenceFrom({ 3: new Error('timeout') }), inspectCandidate })
  assert.equal(timedOut.ok, false)
  assert.equal(timedOut.reason, 'existence_unconfirmed')
  // A walk without nyaa's answer at all never trusts the listing.
  const unchecked = await strictWalk(item, { inspectCandidate })
  assert.equal(unchecked.ok, false)
  assert.deepEqual(unchecked.attempts.map(a => [a.decision, a.reason]), [['rejected', 'not_trusted']])
  assert.equal(inspected, 0)
  // Where untrusted downloads are allowed the listing is not needed, so nothing changes.
  const open = await selectVerifiedRelease({ items: [item], target: strictTarget, settings: { ...strictSettings, allowUntrustedDownloads: true },
    picker: async pool => ({ ok: true, item: pool[0] }), inspectCandidate })
  assert.equal(open.ok, true)
})

await ok('trust: AT-listed + a dangerous file -> blocked', async () => {
  const item = listedRow(4)
  assert.equal(listingTrusted(item, { verdict: 'exists' }, ['Example - 01.mkv', 'setup.exe']), false)
  assert.equal(listingTrusted(item, { verdict: 'exists' }, []), false, 'an unknown file list is not trusted')
  const unsafe = await strictWalk(item, { confirmExists: existenceFrom({ 4: 200 }),
    inspectCandidate: async () => ({ ...verifiedFiles(['Example - 01.mkv', 'setup.exe'], 'rejected'), verification: { verdict: 'verified', torrentSafety: { verdict: 'rejected', dangerousFiles: ['setup.exe'] } } }) })
  assert.equal(unsafe.ok, false)
  assert.deepEqual(unsafe.attempts.map(a => a.reason), ['unsafe_torrent'])
  // Even an inspector that forgot the safety verdict cannot deliver the listing with an .exe in it.
  const unscreened = await strictWalk(listedRow(5), { confirmExists: existenceFrom({ 5: 200 }),
    inspectCandidate: async () => ({ ...verifiedFiles(['Example - 01.mkv', 'setup.exe']), verification: { verdict: 'verified' } }) })
  assert.equal(unscreened.ok, false)
  assert.deepEqual(unscreened.attempts.map(a => a.reason), ['not_trusted'])
})

await ok('a failed nyaa search holds back no pick, fresh episode or old (owner 2026-11-01; F1\'s fresh window only dates the trace)', async () => {
  const { pastNyaaFreshWindow, NYAA_FRESH_WINDOW_MS } = await import('../common/modules/seasonal/grab/cascadeSearch.js')
  const now = Date.parse('2026-10-31T12:00:00Z')
  assert.equal(NYAA_FRESH_WINDOW_MS, 48 * 3600 * 1000)
  assert.equal(pastNyaaFreshWindow({ airedAt: now - 49 * 3600 * 1000 }, now), true)
  assert.equal(pastNyaaFreshWindow({ airedAt: now - 47 * 3600 * 1000 }, now), false)
  assert.equal(pastNyaaFreshWindow({ episodeAirDate: '2020-01-01' }, now), true, 'ani.zip\'s air date dates it when AniList has no schedule')
  assert.equal(pastNyaaFreshWindow({ airing: false }, now), true, 'an undated episode of a show known not to be airing is old')
  assert.equal(pastNyaaFreshWindow({ airing: true }, now), false, 'an undated episode of an airing show stays fresh')
  assert.equal(pastNyaaFreshWindow({}, now), false, 'a target that does not say keeps nyaa\'s veto')

  const clock = fakeRetryClock()
  const failingNyaa = url => url.startsWith('https://nyaa.si/') ? { status: 503, body: '' } : { status: 404, body: '' }
  const run = async (target, atItems) => {
    nyaa.resetNyaaResponseCacheForTest()
    resetHostBreakers()
    seasonal.searchAnimetosho = async opts => ({ ok: true, items: opts.eid ? atItems.map(row => ({ ...row })) : [] })
    seasonal.searchNyaa = electronSearch
    seasonal.searchNyaaTop = electronTop
    globalThis.__atsearchNet = failingNyaa
    return cascadeSearch(target, AUTOGRAB_SETTINGS, { serial: true, requestGapMs: 1, now })
  }
  try {
    // Older media: Anime Tosho answered, so its row is picked; the tolerated failures stay in the trace, and no later
    // nyaa wave is asked of a nyaa that already failed.
    const old = await run({ ...AUTOGRAB_TARGET, airedAt: now - 30 * 24 * 3600 * 1000 }, [AT_ROW])
    assert.equal(old.ok, true, `older media picks Anime Tosho's row (${old.reason})`)
    assert.equal(old.item.infoHash, HASH_B)
    assert.equal(retry.cascadeNyaaUnavailable(old), false, 'the client does not defer it')
    assert.ok(old.nyaaFailures.length > 0 && old.debug.pastNyaaFreshWindow === true)
    assert.ok(!old.debug.waves.some(w => w.wave === 'F'), 'no fansub follow-up on a failed nyaa')
    // No host answered with rows: the outage counts as no rows, so there is no release this check, not a wait.
    const empty = await run({ ...AUTOGRAB_TARGET, airedAt: now - 30 * 24 * 3600 * 1000 }, [])
    assert.equal(empty.ok, false)
    assert.notEqual(empty.reason, retry.NYAA_UNAVAILABLE_REASON)
    assert.ok(empty.sourceOutages.some(o => o.host === 'nyaa'))
    // A fresh episode (aired an hour ago) is picked from Anime Tosho's row too.
    const fresh = await run({ ...AUTOGRAB_TARGET, airedAt: now - 3600 * 1000 }, [AT_ROW])
    assert.equal(fresh.ok, true, `a fresh episode does not wait for nyaa (${fresh.reason})`)
    assert.equal(fresh.item.infoHash, HASH_B)
    assert.equal(fresh.debug.pastNyaaFreshWindow, false)
  } finally {
    nyaa.setNyaaRetryDepsForTest()
    resetHostBreakers()
  }
  void clock
})

console.log(`atsearch selftest ok (${passed} checks)`)
// The disabled network leaves common/modules/networking.js's offline monitor polling forever;
// every check above has already passed (a failure throws before reaching this line).
process.exit(0)
