import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import * as parsers from '../electron/src/main/seasonal/animetoshoParse.js'
import * as hosts from '../common/modules/seasonal/grab/animetoshoHosts.js'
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

// The exact provider implementation carries the caller's absolute deadline through the episode-id route (the built-in
// Shiru source's fallback, the one search route left).
const providerSource = readFileSync(new URL('../electron/src/main/seasonal/animetosho.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export \{.*$/gm, '').replace(/^export /gm, '')
const calls = []
const fakeFetchText = async (url, options) => {
  calls.push({ url, options })
  return JSON.stringify(['a', 'b', 'c'].map(char => ({ info_hash: char.repeat(40), title: 'Deadline Show', anidb_aid: 42 })))
}
const values = { ...parsers, ...hosts, ...nyaaCache, createHostCircuitBreaker, hostBreakerOpenError }
const names = Object.keys(values)
const provider = new Function('Debug', 'fetchText', 'createTtlCache', ...names,
  `${providerSource}\nreturn { searchAnimetoshoByEid }`)(
  () => () => {}, fakeFetchText, createTtlCache, ...names.map(name => values[name]))
deadlineAt = Date.now() + 15000
await provider.searchAnimetoshoByEid(1, { deadlineAt })
assert.equal(calls.length, 1)
assert.equal(calls[0].url, 'https://feed.animetosho.net/json/v1/episodes/1')
assert.equal(calls[0].options.deadlineAt, deadlineAt, 'the route preserves the original absolute deadline')
// The search carries its own request timeout, well under a 15s budget, with the ordinary retries.
assert.ok(calls[0].options.timeoutMs === nyaaCache.ANIMETOSHO_FEED_TIMEOUT_MS && calls[0].options.retries == null)
assert.ok(nyaaCache.ANIMETOSHO_FEED_TIMEOUT_MS * 2 < 15000, 'it fails well inside a 15s budget')

// A feed host that accepts connections and never answers opens the breaker. JSON route whose retry the deadline cuts short:
// the deadline abort carries the attempt's own timeout as `hostFailure`, and that counts. A lone attempt the deadline alone cut
// (budget below the request timeout) proves nothing about the host and does not count. Real http.js and animetosho.js; only
// Electron's net is scripted, and the timeout shrunk to keep this fast.
{
  respond = () => {}
  requests = 0
  const json = new Function('Debug', 'fetchText', 'createTtlCache', ...names,
    `${providerSource}
return { searchAnimetoshoByEid }`)(
    () => () => {}, fetchText, createTtlCache,
    ...names.map(name => ({ ...values, ANIMETOSHO_FEED_TIMEOUT_MS: 40 })[name]))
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
new Function('ipcMain', 'searchAnimetoshoByEid', 'debug', ipcSource)(
  { handle (_, callback) { handler = callback } },
  async (eid, options) => { forwarded.push({ eid, ...options }); return [] },
  () => {})
assert.equal((await handler(null, { eid: 1, deadlineAt })).ok, true)
assert.deepEqual(forwarded, [{ eid: 1, deadlineAt }], 'IPC preserves the shared deadline')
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
