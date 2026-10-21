/**
 * Durable response store, resumable queue and per-host politeness of the strict benchmark
 * transport v11 (auto/determinism R5, R7). No network: every answer is scripted.
 *
 *   - the store itself: content-addressed gzip bodies written atomically, an fsynced append-only
 *     index whose torn last line is skipped and sealed, keys, age parsing, a fixed run mode;
 *   - the transport over the store: every answer it is served is stored and bound to its request
 *     record by body digest; an answered request is never asked again in the run (existence,
 *     scrapes and metadata included), refusals are; the report's checks catch a tampered binding;
 *   - crash then resume: a probe process killed mid-row, restarted on the same progress
 *     directory, asks the network only for what was not answered and ends with the same pool;
 *   - pinned mode (--reuse-from): identical answers with zero network requests, bounded by
 *     --max-response-age;
 *   - politeness: two lanes sharing one pacer never exceed nyaa's 2 in flight / start gap.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/strict-response-store-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import bencode from 'bencode'

const realNow = Date.now.bind(Date)
globalThis.window = globalThis
delete globalThis.seasonal
globalThis.fetch = async (url) => { throw new Error(`strict-response-store selftest: network disabled (${url})`) }

const {
  RESPONSE_STORE_VERSION, canonicalRequestUrl, responseStoreKey, parseMaxResponseAge, openResponseStore,
  openResponseStoreReader, readStoredBody, resolveReuseStoreDir
} = await import('./strict-response-store.mjs')
const { STRICT_HOST_PACING, createHostPacer, hostPacingGroup } = await import('./strict-host-pacing.mjs')
const { servedRetryPolicy, servedRequestIssue, answerDrivenTraceIssues, outOfRunTransportIssues, storedAnswerIssue } =
  await import('./strict-transport-v11.mjs')
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
const { fetchSeederScrape } = await import('../common/modules/seasonal/grab/seederScrape.js')
const { validateBenchmarkSeederTrace } = await import('./benchmark-seeder-trace.mjs')
const { SEASONAL } = await import('../common/modules/bridge.js')
const { cascadeSearch, resetHostBreakers } = await import('../common/modules/seasonal/grab/cascadeSearch.js')

const SELF = fileURLToPath(import.meta.url)
const CHILD_ENV = 'STRICT_RESPONSE_STORE_SELFTEST_CHILD'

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
const reply = (status, body = '', headers = {}) => new Response(body, { status, headers })
const hang = (signal) => new Promise((_resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason)
  signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
})

// ---------------------------------------------------------------- the answer-driven cascade row

/**
 * Fixed ANSWERS per URL, random TIMING per attempt (429, 503, hangs, latency), as in the R3
 * harness of strict-transport-v11-selftest. `onAnswer` sees every 2xx/4xx the network gives.
 */
function flakyNetwork (seed, { onAnswer = () => {}, counter = null } = {}) {
  let state = seed >>> 0
  const rand = () => { state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) >>> 0; return state / 2 ** 32 }
  const answers = (url) => {
    const { hostname, pathname, searchParams } = new URL(url)
    if (hostname === 'nyaa.si' && searchParams.get('page') === 'rss') {
      const q = searchParams.get('q') || ''
      const digest = sha1(q)
      if (digest[0] < '4') return reply(200, rss())
      const rows = [rssItem({ title: '[SubsPlease] Determinism Show - 01 (1080p) [ABCD1234]', id: 3000000 + parseInt(digest.slice(0, 5), 16) % 1000, hash: sha1(`a${q}`), seeders: 5 + parseInt(digest[1], 16) })]
      if (digest[2] > '8') rows.push(rssItem({ title: '[Erai-raws] Determinism Show - 01 [720p]', id: 4000000 + parseInt(digest.slice(5, 10), 16) % 1000, hash: sha1(`b${q}`), seeders: 3 }))
      return reply(200, rss(...rows))
    }
    if (hostname === 'feed.animetosho.net') return reply(200, '[]')
    if (hostname === 'api.tsukihime.org') return reply(200, pathname.startsWith('/v1/search/') ? '[]' : '{"data":null}')
    return reply(404, '')
  }
  return {
    fetchImpl: async (input, init = {}) => {
      const url = String(input?.url || input)
      counter?.(url)
      const roll = rand()
      await new Promise(resolve => setTimeout(resolve, Math.floor(rand() * 3)))
      if (roll < 0.15) return reply(429, '', { 'retry-after': '0' })
      if (roll < 0.25) return reply(503, '')
      if (roll < 0.3) return hang(init.signal)
      const out = answers(url)
      Object.defineProperty(out, 'url', { value: url })
      onAnswer(url)
      return out
    }
  }
}

const cascadeTarget = {
  titles: ['Determinism Show', 'Determinism no Show'], displayTitle: 'Determinism Show', rawSearchTitles: ['Determinism Show'],
  nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV', duration: 24, seasonHint: 1, anidbAid: 77, anidbEid: 88
}
const testPolicy = servedRetryPolicy({ attemptTimeoutMs: 40 })

/** One answer-driven row over `fetchImpl`, with the run's store (and pacer). */
async function cascadeRow ({ fetchImpl, store, hostPacer = null }) {
  const transport = createStrictAutoGrabTransport({
    deterministic: true, fetchImpl, rawFetchImpl: fetchImpl, now: realNow, servedRetryPolicy: testPolicy,
    sleepImpl: async () => {}, responseStore: store, hostPacer
  })
  const restore = transport.install({})
  const original = { ...SEASONAL }
  Object.assign(SEASONAL, transport.seasonal)
  resetHostBreakers()
  try {
    const run = transport.beginRun({ targetId: 1 })
    const result = await cascadeSearch({ ...cascadeTarget }, { groups: [], usenet: { enabled: false } },
      { modal: false, serial: true, requestGapMs: 1, answerDriven: true })
    const trace = await transport.endRun(run)
    return {
      pool: result.items.map(item => item.infoHash),
      pick: result.item?.infoHash || null,
      reason: result.reason || null,
      queries: result.debug.queryHits.map(hit => `${hit.role}:${hit.q}:${hit.count}`),
      trace
    }
  } finally {
    Object.assign(SEASONAL, original)
    restore()
  }
}

// A probe process killed mid-row: it answers `CRASH_AFTER` requests, then dies without closing
// anything (the store's writes are synchronous and fsynced, so nothing is buffered).
if (process.env[CHILD_ENV]) {
  const { dir, seed, crashAfter } = JSON.parse(process.env[CHILD_ENV])
  const store = openResponseStore({ dir, lane: 'main' })
  let answered = 0
  const net = flakyNetwork(seed, {
    onAnswer: () => {
      if (++answered > crashAfter) {
        // Die between an answer and its store write: the request in flight is lost, as in a crash.
        process.reallyExit ? process.reallyExit(137) : process.exit(137)
      }
    }
  })
  await cascadeRow({ fetchImpl: net.fetchImpl, store })
  process.exit(3) // the row should never finish
}

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-response-store-'))
const fresh = (name) => { const dir = path.join(tmpRoot, name); fs.mkdirSync(dir, { recursive: true }); return dir }
const listFiles = (dir) => fs.readdirSync(dir, { recursive: true }).map(String)

/** A v11 transport over scripted answers and a logical clock, with the run's store. */
function storeHarness ({ answer, store, hostPacer = null, policy = {}, realClock = false }) {
  let clock = Date.UTC(2026, 9, 19, 12)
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
  const harnessPolicy = servedRetryPolicy({ attemptTimeoutMs: 60, ...policy })
  const transport = createStrictAutoGrabTransport({
    // Receipts written by production code (a scrape's) carry real times; their tests use the real clock.
    deterministic: true, fetchImpl, rawFetchImpl: fetchImpl, now: realClock ? realNow : () => clock, random: () => 0,
    servedRetryPolicy: harnessPolicy, sleepImpl: async (ms) => { clock += ms }, responseStore: store, hostPacer
  })
  return { transport, seen, policy: harnessPolicy, tick: ms => { clock += ms } }
}

try {
  console.log('strict response store (R5)')

  await ok('keys, ages and the stored answer: content-addressed gzip bodies, atomic writes, only the headers that matter', async () => {
    assert.equal(canonicalRequestUrl('https://Nyaa.si/?q=b&page=rss#frag'), canonicalRequestUrl('https://nyaa.si/?page=rss&q=b'))
    assert.equal(responseStoreKey({ url: 'https://nyaa.si/?q=b&page=rss' }), responseStoreKey({ method: 'get', url: 'https://nyaa.si/?page=rss&q=b' }))
    assert.notEqual(responseStoreKey({ url: 'https://nyaa.si/?q=b' }), responseStoreKey({ method: 'HEAD', url: 'https://nyaa.si/?q=b' }))
    assert.notEqual(responseStoreKey({ url: 'https://nyaa.si/?q=b' }), responseStoreKey({ url: 'https://nyaa.si/?q=c' }))
    assert.deepEqual(['7d', '90m', '12h', '30s', '1500'].map(parseMaxResponseAge), [604_800_000, 5_400_000, 43_200_000, 30_000, 1500])
    assert.throws(() => parseMaxResponseAge('7 days'), /max-response-age/)
    assert.throws(() => parseMaxResponseAge('0'), /positive/)
    const dir = fresh('primitives')
    const store = openResponseStore({ dir, lane: 'main' })
    const url = 'https://nyaa.si/?page=rss&q=x'
    const key = responseStoreKey({ url })
    const bytes = new TextEncoder().encode(ONE_ROW)
    const entry = store.put({ key, method: 'GET', url, status: 200, bytes, attempts: 2,
      headers: new Headers({ 'content-type': 'application/rss+xml', 'set-cookie': 'secret=1', 'retry-after': '3' }) })
    assert.deepEqual(entry.headers, { 'content-type': 'application/rss+xml' }, 'cookies and transient headers are never stored')
    assert.equal(entry.bodySha256, createHash('sha256').update(bytes).digest('hex'))
    const files = listFiles(dir)
    assert.ok(files.some(f => f.endsWith(`${entry.bodySha256}.gz`)), 'the body is content-addressed')
    assert.ok(!files.some(f => f.includes('.tmp-')), 'no temp file is left behind')
    assert.equal(fs.readFileSync(path.join(dir, 'bodies', entry.bodySha256.slice(0, 2), `${entry.bodySha256}.gz`))[0], 0x1f, 'gzip on disk')
    assert.deepEqual(readStoredBody(dir, entry.bodySha256), bytes)
    const hit = store.lookup(key)
    assert.equal(hit.from, 'run')
    assert.equal(new TextDecoder().decode(hit.bytes), ONE_ROW)
    assert.equal(store.lookup(responseStoreKey({ url: 'https://nyaa.si/?page=rss&q=y' })), null)
    assert.throws(() => store.put({ key, method: 'GET', url, status: 503, bytes, attempts: 1 }), /entry_status_invalid/, 'a 503 is never an answer')
    assert.throws(() => store.put({ key, method: 'GET', url, status: 429, bytes, attempts: 1 }), /entry_status_invalid/, 'a 429 is never an answer')
    assert.throws(() => store.put({ key, method: 'GET', url, status: 408, bytes, attempts: 1 }), /entry_status_invalid/, 'a 408 is never an answer')
    store.close()
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'store.json'), 'utf8'))
    assert.deepEqual([meta.version, meta.mode, meta.reuseFrom, meta.maxResponseAgeMs], [RESPONSE_STORE_VERSION, 'live', null, null])
  })

  await ok('crash safety: a torn index line is skipped and sealed, a corrupt body is a miss, the run mode is fixed', async () => {
    const dir = path.join(tmpRoot, 'primitives')
    const indexPath = path.join(dir, 'index-main.jsonl')
    fs.appendFileSync(indexPath, '{"v":1,"key":"abc') // the crash landed mid-append
    const store = openResponseStore({ dir, lane: 'main' })
    const url = 'https://nyaa.si/?page=rss&q=x'
    assert.equal(store.lookup(responseStoreKey({ url })).from, 'run', 'the line before the torn one is intact')
    const second = 'https://nyaa.si/view/1'
    const entry = store.put({ key: responseStoreKey({ url: second }), method: 'GET', url: second, status: 404, bytes: new Uint8Array(0), attempts: 1 })
    const lines = fs.readFileSync(indexPath, 'utf8').split('\n')
    assert.equal(lines.length, 4, 'entry, sealed torn line, new entry, trailing newline')
    assert.equal(lines[1], '{"v":1,"key":"abc')
    assert.equal(openResponseStoreReader(dir).size(), 2, 'readers skip the torn line')
    // Another lane's index is read too (lanes share one run store).
    const lane = openResponseStore({ dir, lane: 'lane-1' })
    assert.equal(lane.lookup(responseStoreKey({ url: second })).entry.status, 404)
    const third = 'https://nyaa.si/view/2'
    lane.put({ key: responseStoreKey({ url: third }), method: 'GET', url: third, status: 200, bytes: new TextEncoder().encode('page'), attempts: 1 })
    assert.equal(store.lookup(responseStoreKey({ url: third }))?.from, 'run', 'a write by another lane is found on a miss')
    // A body that no longer hashes to its name is never served.
    fs.writeFileSync(path.join(dir, 'bodies', entry.bodySha256.slice(0, 2), `${entry.bodySha256}.gz`), 'garbage')
    assert.equal(openResponseStore({ dir, lane: 'lane-2' }).lookup(responseStoreKey({ url: second })), null)
    store.close(); lane.close()
    const elsewhere = fresh('elsewhere')
    openResponseStore({ dir: elsewhere }).close()
    assert.throws(() => openResponseStore({ dir, lane: 'main', reuseFrom: elsewhere }), /mode differs/)
    assert.throws(() => openResponseStore({ dir: fresh('reuse-missing'), reuseFrom: fresh('not-a-store') }), /no response store/)
    assert.throws(() => openResponseStore({ dir, reuseFrom: dir }), /another run/)
    assert.throws(() => openResponseStore({ dir: fresh('age-only'), maxResponseAgeMs: 1000 }), /needs --reuse-from/)
    assert.throws(() => openResponseStore({ dir, lane: 'Main!' }), /lane invalid/)
    assert.equal(resolveReuseStoreDir(path.dirname(dir) + path.sep + 'primitives'), dir, 'a store directory resolves to itself')
    const progress = fresh('progress-with-store')
    openResponseStore({ dir: path.join(progress, 'responses') }).close()
    assert.equal(resolveReuseStoreDir(progress), path.join(progress, 'responses'), 'a progress directory resolves to its responses/')
    assert.throws(() => resolveReuseStoreDir(fresh('empty')), /no response store/)
  })

  await ok('the transport stores every answer it is served (refusals included) and never asks for it again in the run', async () => {
    const dir = fresh('transport')
    const store = openResponseStore({ dir, lane: 'main' })
    const search = 'https://nyaa.si/?page=rss&c=1_2&f=0&q=Boundary%20Show'
    const view = 'https://nyaa.si/view/2104724'
    const refused = 'https://example.org/x.torrent'
    const hash = 'ff'.repeat(20)
    const scrapeBody = bencode.encode({ files: { [hash]: { complete: 5 } } })
    const h = storeHarness({
      store,
      realClock: true,
      answer: (url, n) => url === search ? (n === 1 ? reply(503) : reply(200, ONE_ROW, { 'content-type': 'application/rss+xml' }))
        : url === view ? reply(404, 'deleted')
          : url === refused ? reply(403, 'no')
            : url.startsWith('http://nyaa.tracker.wf:7777/scrape') ? reply(200, scrapeBody)
              : reply(404)
    })
    const window = {}
    const restore = h.transport.install(window)
    const rows = []
    try {
      for (const row of [1, 2]) {
        h.transport.takeOutOfRunTrace()
        const run = h.transport.beginRun({ targetId: row })
        const searched = await h.transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2' })
        const receipt = await fetchSeederScrape([hash])
        const trace = await h.transport.endRun(run)
        const existence = await h.transport.fetchPostCascadeVerification(view, { redirect: 'manual' })
        const refusal = await h.transport.fetchPostCascadeVerification(refused)
        const log = h.transport.takeOutOfRunTrace()
        rows.push({ searched, receipt, trace, existence, refusal, log })
      }
    } finally { restore() }
    const [first, second] = rows
    assert.equal(first.searched.items.length, 1)
    assert.deepEqual(second.searched.items, first.searched.items, 'the stored answer parses to the same rows')
    assert.equal(second.existence.status, 404, 'R7: a stored "deleted" answer is still the definitive 404')
    assert.equal(await second.existence.text(), 'deleted')
    assert.equal(second.receipt.requests[0].status, 'fetched', 'R7: a stored scrape still makes a valid receipt')
    for (const { trace, receipt } of rows) {
      assert.deepEqual(await validateBenchmarkSeederTrace(trace, [receipt], 'all_content_verified_selection_v14'), [],
        'the scrape receipt binds to its (network or stored) transport record')
    }
    assert.equal(h.seen.filter(u => u === search).length, 2, 'the search was asked twice in row 1 (503, then 200) and never in row 2')
    assert.equal(h.seen.filter(u => u === view).length, 1, 'existence asked once')
    assert.equal(h.seen.filter(u => u.startsWith('http://nyaa.tracker.wf')).length, 1, 'the scrape asked once')
    assert.equal(h.seen.filter(u => u === refused).length, 1, 'a 403 is the answer of the mirror: kept, so a resumed row gets the same refusal')
    assert.equal(second.refusal.status, 403)
    const [s1, s2] = [first.trace.requests[0], second.trace.requests[0]]
    assert.equal(s1.store.from, 'network')
    assert.equal(s1.attempts.length, 2)
    assert.equal(s2.store.from, 'run')
    assert.deepEqual(s2.attempts.map(a => [a.status, a.ok, a.durationMs, a.retryable]), [[200, true, 0, false]])
    assert.equal(s2.sha256, s1.sha256)
    assert.equal(s2.store.bodySha256, s1.sha256, 'every record carries its stored body digest')
    assert.equal(s2.store.fetchedAt, s1.store.fetchedAt)
    assert.equal(first.log.requests[1].store.from, 'network', 'the refusal is a stored answer')
    assert.equal(second.log.requests[1].store.from, 'run')
    assert.deepEqual(first.trace.responseStore, { version: RESPONSE_STORE_VERSION, mode: 'live', maxResponseAgeMs: null })
    for (const { trace, log } of rows) {
      assert.ok(trace.requests.every(r => servedRequestIssue(r, { policy: h.policy }) === null))
      assert.deepEqual(answerDrivenTraceIssues(trace, { policy: h.policy, requireStore: true }), [])
      assert.deepEqual(outOfRunTransportIssues(log, { policy: h.policy, requireStore: true }), [])
    }
    const storeless = structuredClone(second.trace)
    delete storeless.responseStore
    for (const r of storeless.requests) delete r.store
    assert.deepEqual(answerDrivenTraceIssues(storeless, { policy: h.policy, requireStore: true }), ['transport_response_store_missing'],
      'the report requires the answers of a certified row to be stored')
    const storelessLog = structuredClone(second.log)
    delete storelessLog.responseStore
    for (const r of storelessLog.requests) delete r.store
    assert.deepEqual(outOfRunTransportIssues(storelessLog, { policy: h.policy, requireStore: true }), ['out_of_run_transport_response_store_missing'])
    // The report's binding checks catch a tampered record.
    const declared = second.trace.responseStore
    const tamper = (mutate) => { const copy = structuredClone(s2); mutate(copy); return storedAnswerIssue(copy, declared) }
    assert.equal(tamper(() => {}), null)
    assert.equal(tamper(r => { delete r.store }), 'transport_stored_answer_missing')
    assert.equal(tamper(r => { r.store.bodySha256 = '0'.repeat(64) }), 'transport_stored_answer_mismatch')
    assert.equal(tamper(r => { r.store.from = 'reuse' }), 'transport_stored_answer_reuse_unpinned')
    assert.equal(tamper(r => { r.store.key = '1'.repeat(64) }), 'transport_stored_answer_key_mismatch')
    assert.equal(tamper(r => { r.attempts[0].durationMs = 5 }), 'transport_stored_answer_mismatch')
    assert.equal(tamper(r => { r.store.extra = 1 }), 'transport_stored_answer_malformed')
    assert.equal(storedAnswerIssue(s2, null), 'transport_stored_answer_undeclared')
    const undeclared = structuredClone(second.trace)
    undeclared.responseStore = { version: RESPONSE_STORE_VERSION, mode: 'live', maxResponseAgeMs: 5 }
    assert.ok(answerDrivenTraceIssues(undeclared, { policy: h.policy }).includes('transport_response_store_invalid'))
    const unbound = structuredClone(second.log)
    delete unbound.requests[0].store
    assert.deepEqual(outOfRunTransportIssues(unbound, { policy: h.policy }), ['out_of_run_transport_stored_answer_missing'])
    store.close()
  })

  await ok('a stored redirect keeps no credential: Location and recorded URLs are redacted (passkey, pid, uid, sid, key)', async () => {
    const dir = fresh('redaction')
    const store = openResponseStore({ dir, lane: 'main' })
    const h = storeHarness({ store, answer: () => reply(302, '', { location: 'https://cdn.example.org/t.torrent?token=SECRET1&passkey=SECRET2&key=SECRET3&id=7' }) })
    h.transport.takeOutOfRunTrace()
    const response = await h.transport.fetchPostCascadeVerification('https://mirror.example.org/get?uid=SECRET4&pid=SECRET5&id=7', { redirect: 'manual' })
    assert.equal(response.status, 302)
    const log = h.transport.takeOutOfRunTrace()
    const onDisk = fs.readFileSync(path.join(dir, 'index-main.jsonl'), 'utf8') + JSON.stringify(log)
    for (const secret of ['SECRET1', 'SECRET2', 'SECRET3', 'SECRET4', 'SECRET5']) assert.ok(!onDisk.includes(secret), `${secret} never stored`)
    assert.ok(onDisk.includes('id=7'), 'non-secret parameters are kept')
    store.close()
  })

  await ok('identical requests in flight at once ask the network once', async () => {
    const store = openResponseStore({ dir: fresh('single-flight'), lane: 'main' })
    let release
    const gate = new Promise(resolve => { release = resolve })
    const h = storeHarness({ store, answer: async () => { await gate; return reply(200, ONE_ROW) } })
    const run = h.transport.beginRun({ targetId: 1 })
    const both = Promise.all([1, 2].map(() => h.transport.seasonal.searchNyaa('Boundary Show', { domain: 'nyaa.si', category: '1_2' })))
    await new Promise(resolve => setTimeout(resolve, 10))
    release()
    const [a, b] = await both
    const trace = await h.transport.endRun(run)
    assert.equal(h.seen.length, 1)
    assert.deepEqual(a.items, b.items)
    assert.deepEqual(trace.requests.map(r => r.store.from), ['network', 'run'])
    store.close()
  })

  await ok('two lanes missing one key at once: one network answer, which every lane, pass and reader serves', async () => {
    const dir = fresh('lane-race')
    const url = 'https://feed.animetosho.net/json?show=torrent&id=123'
    const key = responseStoreKey({ url })
    let release
    const gate = new Promise(resolve => { release = resolve })
    const lanes = [9, 7].map((seeders, lane) => storeHarness({
      store: openResponseStore({ dir, lane: `lane-${lane}` }),
      realClock: true,
      answer: async () => { await gate; return reply(200, JSON.stringify({ seeders })) }
    }))
    const asked = Promise.all(lanes.map(h => h.transport.fetchPostCascadeVerification(url).then(r => r.text())))
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.ok(fs.existsSync(path.join(dir, 'claims', key)), 'the first lane to miss holds the run-wide claim on the key')
    release()
    const [a, b] = await asked
    assert.equal(lanes[0].seen.length + lanes[1].seen.length, 1, 'the key was asked of the network once across lanes')
    assert.equal(a, b, 'both lanes serve the one answer')
    assert.ok(!fs.existsSync(path.join(dir, 'claims', key)), 'the claim is released once the answer is stored')
    // An unrelated miss (which absorbs every lane's index) never flips what a lane serves.
    const raceLogs = lanes.map(h => h.transport.takeOutOfRunTrace())
    assert.deepEqual(raceLogs.map(log => log.requests[0]?.store?.from), ['network', 'run'])
    assert.equal(raceLogs[1].requests[0].store.bodySha256, raceLogs[0].requests[0].store.bodySha256)
    await lanes[1].transport.fetchPostCascadeVerification('https://feed.animetosho.net/json?show=torrent&id=124').catch(() => {})
    const again = await (await lanes[1].transport.fetchPostCascadeVerification(url)).text()
    assert.equal(again, a)
    for (const h of lanes) h.transport.responseStore.close()
    const reader = openResponseStoreReader(dir)
    assert.equal(new TextDecoder().decode(reader.readBody(reader.get(key).bodySha256)), a, 'a --reuse-from reader serves it')
    const resumed = openResponseStore({ dir, lane: 'lane-1' })
    assert.equal(new TextDecoder().decode(resumed.lookup(key).bytes), a, 'a resumed lane serves it')
    // A claim whose holder died (a crashed pass) is taken over; a live holder's is not.
    const orphan = responseStoreKey({ url: 'https://nyaa.si/view/9' })
    fs.writeFileSync(path.join(dir, 'claims', orphan), JSON.stringify({ pid: 2 ** 30 + 7, lane: 'lane-0', at: new Date().toISOString() }))
    assert.equal(resumed.claim(orphan), true, "a dead holder's claim is taken over")
    const other = openResponseStore({ dir, lane: 'lane-0' })
    assert.equal(other.claim(orphan), false, 'a live holder keeps its claim')
    assert.equal(other.claimHeld(orphan), true)
    resumed.releaseClaim(orphan)
    assert.equal(other.claimHeld(orphan), false)
    resumed.close(); other.close()
  })

  await ok('crash mid-row, then resume on the same store: nothing answered is asked again, and the pool is the same', async () => {
    const seed = 7
    const clean = await cascadeRow({ fetchImpl: flakyNetwork(seed).fetchImpl, store: openResponseStore({ dir: fresh('clean'), lane: 'main' }) })
    assert.ok(clean.pool.length > 0)
    const dir = fresh('crash')
    const child = spawnSync(process.execPath, [...process.execArgv, SELF], {
      env: { ...process.env, [CHILD_ENV]: JSON.stringify({ dir, seed, crashAfter: 6 }) }, encoding: 'utf8', timeout: 120_000
    })
    assert.equal(child.status, 137, `the probe process died mid-row (${child.status}): ${child.stderr}`)
    const before = openResponseStoreReader(dir)
    const answeredBefore = new Set(before.entries().map(entry => entry.url))
    assert.ok(answeredBefore.size > 0 && answeredBefore.size <= 6, `answers made durable before the crash: ${answeredBefore.size}`)
    // The crash may also have torn the next index line.
    fs.appendFileSync(path.join(dir, 'index-main.jsonl'), '{"v":1,"key":"')
    const asked = []
    const resumed = await cascadeRow({ fetchImpl: flakyNetwork(seed, { counter: url => asked.push(url) }).fetchImpl, store: openResponseStore({ dir, lane: 'main' }) })
    assert.ok(!asked.some(url => answeredBefore.has(url)), 'no request answered before the crash went to the network again')
    assert.ok(resumed.trace.requests.filter(r => r.store?.from === 'run').length >= answeredBefore.size)
    assert.ok(asked.length > 0, 'the requests not answered before the crash were asked')
    assert.deepEqual([resumed.pool, resumed.pick, resumed.reason, resumed.queries], [clean.pool, clean.pick, clean.reason, clean.queries])
    // A second resume of the finished row asks nothing at all.
    const none = []
    const again = await cascadeRow({ fetchImpl: flakyNetwork(seed, { counter: url => none.push(url) }).fetchImpl, store: openResponseStore({ dir, lane: 'main' }) })
    assert.deepEqual(none, [])
    assert.deepEqual(again.pool, clean.pool)
  })

  await ok('pinned mode (--reuse-from): identical answers with zero network requests; --max-response-age bounds what is reused', async () => {
    const live = fresh('arm-1')
    const first = await cascadeRow({ fetchImpl: flakyNetwork(11).fetchImpl, store: openResponseStore({ dir: live, lane: 'main' }) })
    const offline = async (url) => { throw Object.assign(new Error(`network used in pinned mode: ${url}`), { servedRetryable: false }) }
    const pinnedDir = fresh('arm-2')
    const pinnedStore = openResponseStore({ dir: pinnedDir, lane: 'lane-0', reuseFrom: live })
    const second = await cascadeRow({ fetchImpl: offline, store: pinnedStore })
    assert.deepEqual([second.pool, second.pick, second.reason, second.queries], [first.pool, first.pick, first.reason, first.queries])
    assert.ok(second.trace.requests.every(r => r.store?.from === 'reuse'), 'every answer came from the earlier run')
    assert.deepEqual(second.trace.responseStore, { version: RESPONSE_STORE_VERSION, mode: 'pinned', maxResponseAgeMs: null })
    const answers = trace => trace.requests.filter(r => r.ok).map(r => `${r.url} ${r.sha256}`).sort()
    assert.deepEqual(answers(second.trace), answers(first.trace), 'the same answers, request for request')
    assert.equal(second.trace.requests.length, first.trace.requests.filter(r => r.ok).length)
    // The reused answers are now this run's own: a resume reads them from the run's store.
    const resumed = await cascadeRow({ fetchImpl: offline, store: openResponseStore({ dir: pinnedDir, lane: 'lane-0', reuseFrom: live }) })
    assert.ok(resumed.trace.requests.every(r => r.store?.from === 'run'))
    assert.deepEqual(resumed.pool, first.pool)
    // The age bound is fixed when the run's store is created: older answers are not reused.
    const url = 'https://nyaa.si/view/9'
    const old = openResponseStore({ dir: fresh('old'), lane: 'main', now: () => Date.UTC(2026, 0, 1) })
    old.put({ key: responseStoreKey({ url }), method: 'GET', url, status: 404, bytes: new Uint8Array(0), attempts: 1 })
    old.close()
    const bounded = openResponseStore({ dir: fresh('bounded'), lane: 'main', reuseFrom: path.join(tmpRoot, 'old'), maxResponseAgeMs: parseMaxResponseAge('7d') })
    assert.equal(bounded.lookup(responseStoreKey({ url })), null, 'an answer older than --max-response-age is asked again')
    const unbounded = openResponseStore({ dir: fresh('unbounded'), lane: 'main', reuseFrom: path.join(tmpRoot, 'old') })
    assert.equal(unbounded.lookup(responseStoreKey({ url }))?.from, 'reuse')
    bounded.close(); unbounded.close()
  })

  console.log('per-host politeness (R5)')

  await ok('the pacer keeps a gap timer referenced while attempts wait on it, and clears it when its queue empties', async () => {
    // An unref'd timer let the event loop drain (the probe exited 0 mid-run) when every show
    // waited on a gap, a back-off or a pause.
    const timers = []
    const setTimer = (fn, ms) => { const timer = setTimeout(fn, ms); timers.push({ timer, unrefCalls: 0 }); const t = timers.at(-1); timer.unref = () => { t.unrefCalls++; return timer }; return timer }
    const pacing = { groups: { nyaa: { hosts: ['nyaa.si'], maxInFlight: 1, startGapMs: 30 } } }
    const pacer = createHostPacer(pacing, { setTimer })
    const first = await pacer.acquire('nyaa.si')
    first()
    const second = pacer.acquire('nyaa.si')
    assert.equal(timers.length, 1, 'the second attempt waits on the gap timer')
    ;(await second)()
    assert.ok(timers.every(t => t.unrefCalls === 0), 'the gap timer is never unref-ed')
    // A waiter that aborts leaves an empty queue: its timer is cleared, so an idle process is never held.
    const held = pacer.acquire('nyaa.si')
    ;(await held)()
    const aborted = new AbortController()
    const waiting = pacer.acquire('nyaa.si', aborted.signal)
    aborted.abort(new Error('row_closed'))
    await assert.rejects(waiting, /row_closed/)
    assert.equal(pacer.stats().nyaa.queued, 0)
  })

  await ok('the pacer: nyaa at most 2 in flight with a start gap, FIFO, unpaced hosts never wait, an abandoned wait leaves the queue', async () => {
    assert.equal(hostPacingGroup('nyaa.si'), 'nyaa')
    assert.equal(hostPacingGroup('sukebei.nyaa.si'), 'nyaa')
    assert.equal(hostPacingGroup('feed.animetosho.net'), null)
    assert.deepEqual(STRICT_HOST_PACING.groups.nyaa.maxInFlight, 2)
    assert.deepEqual(STRICT_HOST_PACING.groups.nyaa.startGapMs, 600)
    const pacing = { groups: { nyaa: { hosts: ['nyaa.si', 'sukebei.nyaa.si'], maxInFlight: 2, startGapMs: 25 } } }
    const starts = []
    const pacer = createHostPacer(pacing, { onGrant: (_group, at) => starts.push(at) })
    let inFlight = 0
    let maxInFlight = 0
    const one = async (host, ms) => {
      const release = await pacer.acquire(host)
      maxInFlight = Math.max(maxInFlight, ++inFlight)
      await new Promise(resolve => setTimeout(resolve, ms))
      inFlight--
      release()
    }
    const t0 = realNow()
    const free = await pacer.acquire('feed.animetosho.net')
    assert.ok(realNow() - t0 < 5)
    free()
    const runs = [one('nyaa.si', 60), one('sukebei.nyaa.si', 60), one('nyaa.si', 10), one('nyaa.si', 10)]
    // Queued behind full slots, then its row closes: it leaves the queue without a slot.
    const aborted = new AbortController()
    const waiting = pacer.acquire('nyaa.si', aborted.signal)
    const queued = pacer.stats().nyaa.queued
    assert.ok(queued >= 2, 'the others wait for a slot or for the start gap')
    aborted.abort(new Error('row closed'))
    await assert.rejects(waiting, /row closed/)
    assert.equal(pacer.stats().nyaa.queued, queued - 1)
    await Promise.all(runs)
    assert.ok(maxInFlight <= 2, `in flight ${maxInFlight}`)
    for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 25, `start gap ${starts[i] - starts[i - 1]} ms`)
    assert.equal(pacer.stats().nyaa.queued, 0)
  })

  await ok('a caller that reports its start holds the next grant until it sends, and the gap runs from the send', async () => {
    const pacing = { groups: { nyaa: { hosts: ['nyaa.si'], maxInFlight: 2, startGapMs: 30 } } }
    const grants = []
    const pacer = createHostPacer(pacing, { onGrant: (_group, at) => grants.push(at) })
    const first = await pacer.acquire('nyaa.si', null, { reportsStart: true })
    const t0 = realNow()
    let secondAt = null
    const second = pacer.acquire('nyaa.si', null, { reportsStart: true }).then((release) => { secondAt = realNow(); return release })
    // The first holder is slow to send (a lane worker busy with a cascade): no second grant meanwhile.
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.equal(secondAt, null, 'the next grant waits for the first start')
    const sentAt = realNow()
    first.started()
    const release = await second
    assert.ok(secondAt - sentAt >= 28, `gap from the send: ${secondAt - sentAt} ms`)
    assert.ok(secondAt - t0 >= 100, 'and so it starts at least the gap after the late send')
    release.started()
    release()
    first()
    // A grant released without a start report frees the next grant too; unpaced hosts have a no-op `started`.
    const third = await pacer.acquire('nyaa.si', null, { reportsStart: true })
    third()
    const fourth = await Promise.race([pacer.acquire('nyaa.si', null, { reportsStart: true }), new Promise(resolve => setTimeout(() => resolve(null), 500))])
    assert.ok(fourth, 'a release counts as the start')
    fourth()
    const unpaced = await pacer.acquire('feed.animetosho.net', null, { reportsStart: true })
    assert.equal(typeof unpaced.started, 'function')
    unpaced.started()
    unpaced()
    assert.equal(grants.length, 4)
  })

  await ok('host-wide back-off and Retry-After: a failing host slows every request to it, a Retry-After pauses it, an answer resets it', async () => {
    const pacing = { groups: { nyaa: { hosts: ['nyaa.si', 'sukebei.nyaa.si'], maxInFlight: 2, startGapMs: 5 } } }
    const pauses = []
    const pacer = createHostPacer(pacing, { backoff: { baseMs: 40, maxMs: 80 }, onPause: (group, until) => pauses.push({ group, until }) })
    const timed = async (host) => { const t = realNow(); const release = await pacer.acquire(host); release(); return realNow() - t }
    assert.ok(await timed('feed.animetosho.net') < 20, 'a healthy unpaced host waits for nothing')
    pacer.noteOutcome('feed.animetosho.net', { failed: true })
    assert.ok(await timed('feed.animetosho.net') >= 25, 'after a failure the next start waits the back-off')
    pacer.noteOutcome('feed.animetosho.net', { failed: true })
    pacer.noteOutcome('feed.animetosho.net', { failed: true })
    assert.equal(pacer.stats()['host:feed.animetosho.net'].backoffMs, 80, 'doubling, capped')
    pacer.noteOutcome('feed.animetosho.net', { failed: false })
    assert.ok(await timed('feed.animetosho.net') < 20, 'an answer resets the back-off')
    assert.ok(await timed('releases.moe') < 20, 'another host is not affected')
    // A 429 with Retry-After on nyaa.si pauses the whole nyaa group (sukebei too), for every caller.
    pacer.noteOutcome('nyaa.si', { failed: true, retryAfterMs: 150 })
    assert.equal(pauses.length, 1)
    assert.equal(pauses[0].group, 'nyaa')
    assert.deepEqual(Object.keys(pacer.pauses()), ['nyaa'])
    assert.ok(await timed('sukebei.nyaa.si') >= 120, 'sukebei waits out nyaa.si\'s Retry-After')
    // A later pass seeds the pauses an earlier one recorded.
    const seeded = createHostPacer(pacing, { pausedUntil: { nyaa: realNow() + 120 } })
    const t = realNow()
    ;(await seeded.acquire('nyaa.si'))()
    assert.ok(realNow() - t >= 90, 'a seeded pause holds the first attempt of the next pass')
    // Through the transport: one request's 429 Retry-After holds a concurrent request to the same host.
    const store = openResponseStore({ dir: fresh('retry-after'), lane: 'main' })
    const sendTimes = []
    const transportPacer = createHostPacer(pacing, { backoff: { baseMs: 1, maxMs: 2 } })
    const h = storeHarness({
      store, hostPacer: transportPacer, realClock: true,
      answer: (url, n) => {
        sendTimes.push({ url, at: realNow() })
        return url.endsWith('/1') && n === 1 ? reply(429, '', { 'retry-after': '1' }) : reply(404, '')
      }
    })
    const t0 = realNow()
    const first = h.transport.fetchPostCascadeVerification('https://nyaa.si/view/1', { redirect: 'manual' })
    await new Promise(resolve => setTimeout(resolve, 30))
    const second = h.transport.fetchPostCascadeVerification('https://nyaa.si/view/2', { redirect: 'manual' })
    await Promise.all([first, second])
    const secondSent = sendTimes.find(s => s.url.endsWith('/2')).at
    assert.ok(secondSent - t0 >= 900, `the other request waited for the Retry-After (${secondSent - t0} ms)`)
    store.close()
  })

  await ok('two lanes sharing the run\'s pacer never exceed it, store hits take no slot', async () => {
    const pacing = { groups: { nyaa: { hosts: ['nyaa.si'], maxInFlight: 2, startGapMs: 15 } } }
    // The grant is the attempt's start; the pacer reports it (and how many were in flight).
    const starts = []
    let peak = 0
    const shared = createHostPacer(pacing, { onGrant: (_group, at, inFlight) => { starts.push(at); peak = Math.max(peak, inFlight) } })
    const counting = { acquire: (host, signal) => shared.acquire(host, signal) }
    const dir = fresh('lanes')
    // Each lane: a row of concurrent nyaa searches, then its existence checks (the work lanes
    // overlap today), all to slow hosts, over its own transport and store writer.
    const laneRow = async (lane, fetchImpl) => {
      const h = storeHarness({ store: openResponseStore({ dir, lane: `lane-${lane}` }), hostPacer: counting, answer: fetchImpl })
      const run = h.transport.beginRun({ targetId: lane })
      const queries = Array.from({ length: 6 }, (_, i) => `Lane ${lane} Show ${i}`)
      await Promise.all(queries.map(q => h.transport.seasonal.searchNyaa(q, { domain: 'nyaa.si', category: '1_2' })))
      await h.transport.endRun(run)
      await Promise.all([1, 2, 3, 4].map(i => h.transport.fetchPostCascadeVerification(`https://nyaa.si/view/${lane * 10 + i}`, { redirect: 'manual' })))
      await Promise.all([1, 2].map(i => h.transport.fetchPostCascadeVerification(`https://feed.animetosho.net/json?eid=${lane * 10 + i}`)))
      return h
    }
    const slow = async (url, n) => {
      await new Promise(resolve => setTimeout(resolve, 20))
      if (url.includes('/view/')) return reply(n === 1 ? 503 : 404, '')
      if (url.includes('animetosho')) return reply(200, '[]')
      return reply(200, ONE_ROW)
    }
    await Promise.all([0, 1].map(lane => laneRow(lane, slow)))
    assert.ok(starts.length >= 20, `the lanes really asked nyaa (${starts.length})`)
    assert.ok(peak <= 2, `nyaa attempts in flight across lanes: ${peak}`)
    assert.equal(peak, 2, 'and the budget was used')
    const sorted = starts.slice().sort((a, b) => a - b)
    for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i] - sorted[i - 1] >= 15, `start gap ${sorted[i] - sorted[i - 1]} ms`)
    const before = starts.length
    await laneRow(0, async (url) => { throw Object.assign(new Error(`asked ${url}`), { servedRetryable: false }) })
    assert.equal(starts.length, before, 'a row answered entirely from the store takes no politeness slot')
  })

  await ok('the start gap and in-flight bound hold in the clocks the lanes record, a few ms apart from the pacer\'s and each other\'s', async () => {
    // The first live arm recorded 4 of 3,336 nyaa starts 599 ms apart: each lane worker records its attempts in its own
    // process clock, which can sit a millisecond or two off the coordinator's. Here lane 0 records 4 ms ahead of the
    // pacer, lane 1 2 ms behind it; the gate reads the recorded starts and ends, as harness/a5-politeness-gate.cjs does.
    const gap = 40
    const pacing = { groups: { nyaa: { hosts: ['nyaa.si'], maxInFlight: 2, startGapMs: gap } } }
    const shared = createHostPacer(pacing)
    const dir = fresh('recorded-clock')
    const recorded = []
    const lane = async (index, offsetMs) => {
      const store = openResponseStore({ dir, lane: `lane-${index}` })
      const fetchImpl = async (input) => {
        // Longer than two gaps: the in-flight bound, not the gap, holds the third attempt back.
        await new Promise(resolve => setTimeout(resolve, 100))
        return Object.defineProperty(reply(404, ''), 'url', { value: String(input?.url || input) })
      }
      const transport = createStrictAutoGrabTransport({
        deterministic: true, fetchImpl, rawFetchImpl: fetchImpl, now: () => realNow() + offsetMs, random: () => 0,
        servedRetryPolicy: servedRetryPolicy({ attemptTimeoutMs: 2000 }), responseStore: store, hostPacer: shared
      })
      transport.takeOutOfRunTrace({ rowStart: true, rowId: 100 + index })
      await Promise.all([1, 2, 3, 4, 5, 6].map(i => transport.fetchPostCascadeVerification(`https://nyaa.si/view/${index * 100 + i}`, { redirect: 'manual' })))
      const log = transport.takeOutOfRunTrace()
      for (const request of log.requests || []) {
        for (const attempt of request.attempts || []) recorded.push({ start: Date.parse(attempt.startedAt), end: Date.parse(attempt.finishedAt) })
      }
      store.close()
    }
    await Promise.all([lane(0, 4), lane(1, -2)])
    assert.equal(recorded.length, 12, 'every request made one network attempt')
    const starts = recorded.map(a => a.start).sort((a, b) => a - b)
    const gaps = starts.slice(1).map((at, i) => at - starts[i])
    assert.ok(gaps.every(g => g >= gap), `recorded start gaps ${gaps.join(',')}`)
    // Ends before starts at the same millisecond, as the gate counts them.
    const events = recorded.flatMap(a => [[a.start, 1], [a.end, -1]]).sort((x, y) => x[0] - y[0] || x[1] - y[1])
    let current = 0
    let peak = 0
    for (const [, delta] of events) { current += delta; peak = Math.max(peak, current) }
    assert.ok(peak <= 2, `recorded in flight ${peak}`)
  })

  await ok('two rows measuring one fresh key (a shared tracker) each keep their own answer, live and pinned', async () => {
    const liveDir = path.join(fresh('fresh-live'), 'responses')
    const pinDir = path.join(fresh('fresh-pinned'), 'responses')
    let clock = Date.UTC(2026, 9, 20, 12)
    const now = () => clock
    const transportOver = (store) => {
      const t = createStrictAutoGrabTransport({ deterministic: true, fetchImpl: async () => { throw new Error('no fetch') },
        now, random: () => 0, sleepImpl: async (ms) => { clock += ms } })
      t.useAnswerStore({ store })
      return t
    }
    const url = `udp://tracker.shared.example:6969/scrape?info_hash=${'cd'.repeat(20)}`
    let asks = 0
    const ask = (t, behaviour) => t.servedOperation({ method: 'UDP', url, kind: 'announce_scrape', freshness: true, unansweredAfterMs: 20_000,
      operate: async () => {
        asks++
        if (behaviour === 'never') throw Object.assign(new Error('a pinned row asked the network'), { servedRetryable: false })
        clock += 10_000
        if (behaviour === 'silent') throw new Error('network: udp timeout')
        return { status: 200, bytes: new TextEncoder().encode(JSON.stringify({ packets: ['c', 's'], remoteAddress: '1.2.3.4' })) }
      } })
    const read = async (response) => response.status === 410 ? 'silence' : `answer ${response.status}`
    {
      const store = openResponseStore({ dir: liveDir, now })
      const live = transportOver(store)
      live.takeOutOfRunTrace({ rowStart: true, rowId: 'A' })
      assert.equal(await read(await ask(live, 'silent')), 'silence', 'row A: the tracker was silent')
      assert.equal(await read(await ask(live, 'never')), 'silence', 'row A asks again: its own stored outcome')
      clock += 10 * 60_000
      live.takeOutOfRunTrace({ rowStart: true, rowId: 'B' })
      assert.equal(await read(await ask(live, 'answers')), 'answer 200', 'row B, later: the tracker answered')
      live.takeOutOfRunTrace()
      store.close()
    }
    const liveAsks = asks
    {
      // The pinned arm, rows in another order: each row reads the measurement made for it.
      const store = openResponseStore({ dir: pinDir, reuseFrom: liveDir, now })
      const pinned = transportOver(store)
      pinned.takeOutOfRunTrace({ rowStart: true, rowId: 'B' })
      assert.equal(await read(await ask(pinned, 'never')), 'answer 200')
      pinned.takeOutOfRunTrace({ rowStart: true, rowId: 'A' })
      assert.equal(await read(await ask(pinned, 'never')), 'silence', 'row A replays its own silence, not row B\'s later answer')
      assert.equal(pinned.takeOutOfRunTrace().requests[0].store.from, 'reuse')
      // A row that never measured the key (in the source run) asks the network, never another row's answer.
      pinned.takeOutOfRunTrace({ rowStart: true, rowId: 'C' })
      await assert.rejects(ask(pinned, 'never'), /a pinned row asked the network/)
      pinned.takeOutOfRunTrace()
      store.close()
    }
    assert.equal(asks, liveAsks + 1, 'the pinned rows A and B asked nothing')
    // A store written before row scopes (no `scope` on its entries) still serves its one answer.
    const legacyDir = path.join(fresh('fresh-legacy'), 'responses')
    {
      const store = openResponseStore({ dir: legacyDir, now })
      const t = transportOver(store)
      t.takeOutOfRunTrace({ rowStart: true })
      assert.equal(await read(await ask(t, 'answers')), 'answer 200')
      store.close()
      const reader = openResponseStoreReader(legacyDir)
      const key = responseStoreKey({ method: 'UDP', url })
      assert.ok(reader.get(key, 'A'), 'an unscoped answer is shared')
    }
  })

  await ok('F1: a tracker that refuses the connection across its 20 s window is a stored refusal: validated, replayed pinned and in re-execution', async () => {
    const { STRICT_UNANSWERED_WINDOWS, STRICT_AUTOGRAB_TRANSPORT_V11 } = await import('./strict-transport-v11.mjs')
    const { createReplayAnswerStore } = await import('./strict-replay.mjs')
    const { openResponseStoreArchive } = await import('./strict-response-store.mjs')
    const { isUnansweredOutcome } = await import('../.local/scripts/strict-autograb-transport.mjs')
    const liveDir = path.join(fresh('refused-live'), 'responses')
    const pinDir = path.join(fresh('refused-pinned'), 'responses')
    let clock = Date.UTC(2026, 9, 21, 12)
    const now = () => clock
    const transportOver = (store) => {
      const t = createStrictAutoGrabTransport({ deterministic: true, fetchImpl: async () => { throw new Error('no fetch') },
        now, random: () => 0, sleepImpl: async (ms) => { clock += ms } })
      t.useAnswerStore({ store })
      return t
    }
    const httpUrl = `http://refusing.tracker.example:6969/scrape?info_hash=${'%AB'.repeat(20)}`
    const udpUrl = `udp://refusing.tracker.example:6969/scrape?info_hash=${'ab'.repeat(20)}`
    let asks = 0
    const ask = (t, method, behaviour) => t.servedOperation({ method, url: method === 'UDP' ? udpUrl : httpUrl, kind: 'announce_scrape',
      freshness: true, unansweredAfterMs: STRICT_UNANSWERED_WINDOWS.announce_scrape, refusalIsOutcome: true,
      operate: async () => {
        asks++
        if (behaviour === 'never') throw Object.assign(new Error('a replayed row asked the network'), { servedRetryable: false })
        clock += 2_600
        throw new Error(method === 'UDP' ? 'network: udp send ECONNREFUSED' : 'network: http ECONNREFUSED')
      } })
    const read = async (response) => isUnansweredOutcome(response.status, new Uint8Array(await response.clone().arrayBuffer())) ? 'refused' : `answer ${response.status}`
    let liveLog
    {
      const store = openResponseStore({ dir: liveDir, now })
      const live = transportOver(store)
      live.takeOutOfRunTrace({ rowStart: true, rowId: 'A' })
      assert.equal(await read(await ask(live, 'GET', 'refuses')), 'refused')
      // 2.6 s per attempt plus 1, 2 and 4 s of delays: the fourth attempt ends the 20 s window (never after two).
      assert.equal(asks, 4, 'the same served window as a silence, not two attempts and not retry-until-patience')
      assert.equal(await read(await ask(live, 'UDP', 'refuses')), 'refused', 'a UDP refusal (ECONNREFUSED) too')
      assert.equal(asks, 8)
      assert.equal(await read(await ask(live, 'GET', 'never')), 'refused', 'the row asks again: its stored outcome')
      liveLog = live.takeOutOfRunTrace()
      store.close()
    }
    const [httpRecord, udpRecord, again] = liveLog.requests
    for (const record of [httpRecord, udpRecord]) {
      assert.equal(record.unanswered.reason, 'tracker_refused')
      assert.equal(record.attempts.length, 4)
      assert.equal(record.unanswered.patienceMs, STRICT_UNANSWERED_WINDOWS.announce_scrape)
      assert.ok(record.unanswered.elapsedMs + record.unanswered.nextDelayMs > STRICT_UNANSWERED_WINDOWS.announce_scrape)
    }
    assert.equal(again.store.from, 'run')
    assert.equal(liveLog.deferred, null, 'a refusing tracker never defers the row')
    assert.deepEqual(outOfRunTransportIssues(liveLog, { requireStore: true }), [], 'the report accepts it with the production window')
    // Forgeries the report refuses: a refusal after a silence, a refusal decided before its window ended,
    // another kind, a padded window.
    const forged = (mutate) => { const log = structuredClone(liveLog); mutate(log.requests[0]); return outOfRunTransportIssues(log, { requireStore: true }) }
    const refusedInvalid = ['out_of_run_transport_request_unanswered_invalid']
    assert.deepEqual(forged(r => { r.attempts[0].error = 'network: http ETIMEDOUT' }), refusedInvalid)
    assert.deepEqual(forged(r => { r.request.payload.kind = 'magnet_metadata' }), refusedInvalid)
    assert.deepEqual(forged(r => { r.unanswered.elapsedMs += 1 }), refusedInvalid)
    assert.deepEqual(forged(r => { r.unanswered.patienceMs = 60_000 }), refusedInvalid)
    assert.deepEqual(forged(r => {
      // Decided after three attempts (14.8 s served, next delay 4 s): the window had not ended (fix pass 3).
      r.attempts.pop()
      const last = r.attempts.at(-1)
      r.unanswered.nextDelayMs = last.retryDelayMs
      last.retryDelayMs = null
      r.attemptCount = r.attempts.length
      r.unanswered.elapsedMs = r.attempts.reduce((sum, a) => sum + a.durationMs + (a.retryDelayMs || 0), 0)
    }), refusedInvalid)
    const liveAsks = asks
    {
      // Pinned: the refusal replays from the source run's store; no network attempt.
      const store = openResponseStore({ dir: pinDir, reuseFrom: liveDir, now })
      const pinned = transportOver(store)
      pinned.takeOutOfRunTrace({ rowStart: true, rowId: 'A' })
      assert.equal(await read(await ask(pinned, 'GET', 'never')), 'refused')
      assert.equal(await read(await ask(pinned, 'UDP', 'never')), 'refused')
      const log = pinned.takeOutOfRunTrace()
      assert.deepEqual(log.requests.map(r => r.store.from), ['reuse', 'reuse'])
      store.close()
    }
    {
      // Re-execution (the report's replay-only store): the row's own recorded refusal, nothing asked.
      const replay = createReplayAnswerStore(openResponseStoreArchive(liveDir))
      replay.beginRow({ strictReplay: { transport: { version: STRICT_AUTOGRAB_TRANSPORT_V11, requests: [], outOfRun: liveLog, responseStore: liveLog.responseStore } } })
      const t = transportOver(replay)
      t.takeOutOfRunTrace({ rowStart: true, rowId: 'A' })
      assert.equal(await read(await ask(t, 'GET', 'never')), 'refused')
      assert.equal(await read(await ask(t, 'UDP', 'never')), 'refused')
      assert.equal(replay.takeMisses().length, 0)
      t.takeOutOfRunTrace()
    }
    assert.equal(asks, liveAsks, 'pinned and re-executed rows asked nothing')
  })

  await ok('a nyaa Elasticsearch-backend 400 is never kept as an answer, and one an older store kept is never served', async () => {
    const ES_TIMEOUT = 'Elasticsearch has encountered an error: ConnectionTimeout caused by - ReadTimeoutError(Read timed out. (read timeout=10))'
    const bytes = new TextEncoder().encode(ES_TIMEOUT)
    const url = 'https://nyaa.si/?page=rss&c=1_2&f=0&q=strained'
    const key = responseStoreKey({ url })
    const dir = fresh('backend-error')
    const store = openResponseStore({ dir, lane: 'main' })
    assert.throws(() => store.put({ key, method: 'GET', url, status: 400, bytes, attempts: 1 }), /response_store_entry_backend_error/)
    assert.equal(store.lookup(key), null)
    store.close()
    // An older store kept one (written by hand here, as a9a31872..f6e4cf33 did): a miss, so the network is asked.
    const sha = createHash('sha256').update(bytes).digest('hex')
    fs.mkdirSync(path.join(dir, 'bodies', sha.slice(0, 2)), { recursive: true })
    fs.writeFileSync(path.join(dir, 'bodies', sha.slice(0, 2), `${sha}.gz`), (await import('node:zlib')).gzipSync(bytes))
    fs.appendFileSync(path.join(dir, 'index-old.jsonl'), JSON.stringify({ v: 1, key, method: 'GET', url, status: 400, headers: {}, finalUrl: null,
      bodySha256: sha, byteLength: bytes.byteLength, fetchedAt: new Date(realNow()).toISOString(), attempts: 1, origin: 'network', lane: 'old' }) + '\n')
    const again = openResponseStore({ dir, lane: 'main' })
    assert.equal(again.lookup(key), null, 'never served from the run store')
    again.close()
    const pinnedDir = path.join(fresh('backend-error-pinned'), 'responses')
    const pinned = openResponseStore({ dir: pinnedDir, lane: 'main', reuseFrom: dir })
    assert.equal(pinned.lookup(key), null, 'never served from a --reuse-from store')
    pinned.close()
  })
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
}

console.log(`strict response store self-test passed (${passed} checks)`)
// common/modules/networking.js's offline monitor keeps the process alive; every check passed.
process.exit(0)
