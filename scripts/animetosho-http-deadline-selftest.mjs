import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import * as parsers from '../electron/src/main/seasonal/animetoshoParse.js'
import * as hosts from '../common/modules/seasonal/grab/animetoshoHosts.js'
import * as torznab from '../electron/src/main/seasonal/torznabParse.js'
import * as nyaaCache from '../common/modules/seasonal/grab/nyaaCache.js'
import { createHostCircuitBreaker, hostBreakerOpenError } from '../electron/src/main/seasonal/providerHealth.js'

// Execute the production HTTP implementation with only Electron's native network
// primitive replaced. No real requests or copied retry implementation.
const httpSource = readFileSync(new URL('../electron/src/main/seasonal/http.js', import.meta.url), 'utf8')
  .replace("import { net } from 'electron'", '').replace(/^export /gm, '')
let requests = 0
let aborted = 0
let respond = () => {}
const net = { request () {
  requests++
  const request = new EventEmitter()
  request.setHeader = () => {}
  request.abort = () => { aborted++ }
  request.end = () => queueMicrotask(() => respond(request))
  return request
} }
const { fetchText, createTtlCache } = new Function('net', `${httpSource}\nreturn { fetchText, createTtlCache }`)(net)
const deadlineError = error => error.code === 'HOST_DEADLINE_ABORTED' && error.message === 'host_deadline_aborted'
const reply = (request, status, body = 'ok') => {
  const response = new EventEmitter()
  response.statusCode = status
  request.emit('response', response)
  response.emit('data', Buffer.from(body))
  response.emit('end')
}

await assert.rejects(fetchText('https://example.test', { deadlineAt: Date.now() - 1 }), deadlineError)
assert.equal(requests, 0, 'Expired work must never start a request')
let deadlineAt = Date.now() + 25
await assert.rejects(fetchText('https://example.test', { deadlineAt }), deadlineError)
assert.ok(Date.now() >= deadlineAt)
assert.equal(requests, 1)
assert.equal(aborted, 1, 'A hung request is actively aborted at the shared deadline')

requests = 0
respond = request => reply(request, 503)
deadlineAt = Date.now() + 25
await assert.rejects(fetchText('https://example.test', { deadlineAt }), deadlineError)
assert.ok(Date.now() >= deadlineAt, 'A clipped retry delay ends at the deadline, not before it')
assert.equal(requests, 1, 'A 400ms retry cannot start after a 25ms remaining budget')

requests = 0
respond = request => reply(request, requests === 1 ? 503 : 200)
assert.equal(await fetchText('https://example.test'), 'ok')
assert.equal(requests, 2, 'Hosts without a shared deadline retain ordinary retry recovery')

// The exact provider implementation carries one absolute deadline through every
// addressing route, including the nested title-to-anime lookup.
const providerSource = readFileSync(new URL('../electron/src/main/seasonal/animetosho.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export \{.*$/gm, '').replace(/^export /gm, '')
const calls = []
const TORZNAB_XML = '<?xml version="1.0"?><rss version="2.0"><channel><title>Anime Tosho</title></channel></rss>'
const fakeFetchText = async (url, options) => {
  calls.push({ url, options })
  if (url.includes('/api?')) return TORZNAB_XML
  return JSON.stringify(['a', 'b', 'c'].map(char => ({ info_hash: char.repeat(40), title: 'Deadline Show', anidb_aid: 42 })))
}
const values = { ...parsers, ...hosts, ...torznab, ...nyaaCache, createHostCircuitBreaker, hostBreakerOpenError }
const names = Object.keys(values)
const provider = new Function('Debug', 'fetchText', 'createTtlCache', ...names,
  `${providerSource}\nreturn { searchAnimetoshoByEid, searchAnimetoshoByAid, searchAnimetoshoByTitle, searchAnimetoshoTorznab }`)(
  () => () => {}, fakeFetchText, createTtlCache, ...names.map(name => values[name]))
deadlineAt = Date.now() + 15000
await provider.searchAnimetoshoTorznab({ malId: 3, episode: 1, deadlineAt })
await provider.searchAnimetoshoByEid(1, { deadlineAt })
await provider.searchAnimetoshoByAid(2, { deadlineAt })
await provider.searchAnimetoshoByTitle({ title: 'Deadline Show', episode: 1, deadlineAt })
assert.equal(calls.length, 5)
assert.equal(calls[0].url, 'https://feed.animetosho.net/api?t=tvsearch&malid=3&ep=1&limit=200')
assert.ok(calls.every(call => call.options.deadlineAt === deadlineAt), 'Every route preserves the original absolute deadline')
assert.ok(calls.at(-1).url.includes('/anime/42?'), 'Title inference really performs the nested anime lookup')
// Searches carry their own request timeout, well under the 15s host budget: Torznab one
// short attempt, the JSON routes the feed timeout with the ordinary retries.
assert.equal(calls[0].options.timeoutMs, nyaaCache.ANIMETOSHO_TORZNAB_TIMEOUT_MS)
assert.equal(calls[0].options.retries, 0, 'Torznab is one attempt')
assert.ok(calls.slice(1).every(call => call.options.timeoutMs === nyaaCache.ANIMETOSHO_FEED_TIMEOUT_MS && call.options.retries == null))
assert.ok(nyaaCache.ANIMETOSHO_TORZNAB_TIMEOUT_MS < nyaaCache.ANIMETOSHO_FEED_TIMEOUT_MS &&
  nyaaCache.ANIMETOSHO_FEED_TIMEOUT_MS * 2 < 15000, 'both fail well inside the Anime Tosho host budget')

// A feed host that accepts connections and never answers opens the breaker: each stalled
// search fails on its own request timeout (not on the caller's deadline, which the breaker
// ignores), and after three of them the fourth is refused without a request. Real http.js and
// animetosho.js; only Electron's net is scripted, and the timeouts shrunk to keep this fast.
{
  respond = () => {}
  requests = 0
  const compile = () => new Function('Debug', 'fetchText', 'createTtlCache', ...names,
    `${providerSource}
return { searchAnimetoshoByEid, searchAnimetoshoTorznab }`)(
    () => () => {}, fetchText, createTtlCache,
    ...names.map(name => ({ ...values, ANIMETOSHO_FEED_TIMEOUT_MS: 40, ANIMETOSHO_TORZNAB_TIMEOUT_MS: 30 })[name]))
  const stalled = compile()
  for (const episode of [1, 2, 3]) {
    await assert.rejects(stalled.searchAnimetoshoTorznab({ malId: 20, episode, deadlineAt: Date.now() + 15000 }), /timeout 30ms/)
  }
  assert.equal(requests, 3, 'Torznab never retries')
  await assert.rejects(stalled.searchAnimetoshoTorznab({ malId: 20, episode: 4, deadlineAt: Date.now() + 15000 }),
    error => error.code === 'HOST_BREAKER_OPEN')
  assert.equal(requests, 3, 'three stalled requests opened the breaker: the fourth is never sent')

  // JSON route whose retry the deadline cuts short: the deadline abort carries the attempt's
  // own timeout as `hostFailure`, and that counts. A lone attempt the deadline alone cut
  // (budget below the request timeout) proves nothing about the host and does not count.
  const json = compile()
  requests = 0
  for (const eid of [1, 2]) {
    await assert.rejects(json.searchAnimetoshoByEid(eid, { deadlineAt: Date.now() + 20 }),
      error => deadlineError(error) && !error.hostFailure)
  }
  for (const eid of [3, 4, 5]) {
    await assert.rejects(json.searchAnimetoshoByEid(eid, { deadlineAt: Date.now() + 150 }),
      error => deadlineError(error) && /timeout 40ms/.test(error.hostFailure?.message))
  }
  const sent = requests
  await assert.rejects(json.searchAnimetoshoByEid(6, { deadlineAt: Date.now() + 150 }), error => error.code === 'HOST_BREAKER_OPEN')
  assert.equal(requests, sent, 'the two deadline-only aborts did not count; the three timed-out requests did')
  // The metadata lookups (`breaker: false`, as fetchAnimetoshoByHash's eid enrichment) stay
  // outside the search breaker and keep the plain fetch defaults.
  respond = request => reply(request, 200, '[]')
  assert.deepEqual(await json.searchAnimetoshoByEid(7, { breaker: false }), [])
  assert.equal(requests, sent + 1, 'metadata lookups still go out while the search breaker is open')
}

const ipcSource = readFileSync(new URL('../electron/src/main/seasonal/ipc.js', import.meta.url), 'utf8')
  .match(/  ipcMain.handle\('seasonal:searchAnimetosho',[\s\S]*?\n  \}\)/)?.[0]
assert.ok(ipcSource)
let handler
const forwarded = []
new Function('ipcMain', 'searchAnimetoshoByEid', 'searchAnimetoshoByAid', 'searchAnimetoshoTorznab',
  'searchAnimetoshoByTitle', 'debug', ipcSource)(
  { handle (_, callback) { handler = callback } },
  async (_, options) => { forwarded.push(options); return [] },
  async (_, options) => { forwarded.push(options); return [] },
  async options => { forwarded.push(options); return [] },
  async options => { forwarded.push(options); return { items: [], anidbAid: null } },
  () => {})
for (const route of [{ eid: 1 }, { aid: 2 }, { torznab: true, malId: 3, episode: 1 }, { title: 'Deadline Show' }]) {
  assert.equal((await handler(null, { ...route, deadlineAt })).ok, true)
}
assert.equal(forwarded.length, 4)
assert.ok(forwarded.every(options => options.deadlineAt === deadlineAt), 'IPC preserves the shared deadline on all routes')
console.log('AnimeTosho HTTP deadline tests passed: abort, retry budget, unchanged ordinary retries and route propagation')

// The mirror scrape reads the release's own view page. Anime Tosho NEW serves rows whose
// `urls.view` is on animetosho.net, so a host guard that knew only .xyz/.org returned no mirrors
// for every current row. The guard's own pattern, read from the source, must accept all three.
{
  const animetoshoSource = readFileSync(new URL('../electron/src/main/seasonal/animetosho.js', import.meta.url), 'utf8')
  const guard = animetoshoSource.match(/export async function fetchAnimetoshoMirrors[\s\S]*?if \(!(\/\^https[^\n]*?\/)\.test\(page\)\)/)
  assert.ok(guard, 'fetchAnimetoshoMirrors keeps its view-page guard')
  const viewPage = new Function(`return ${guard[1]}`)()
  for (const host of ['animetosho.net', 'animetosho.xyz', 'animetosho.org']) assert.ok(viewPage.test(`https://${host}/view/123456`), host)
  assert.equal(viewPage.test('https://evil.example/view/1'), false)
  console.log('Mirror scrape accepts Anime Tosho NEW (.net) view pages')
}
