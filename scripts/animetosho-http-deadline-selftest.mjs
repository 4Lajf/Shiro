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
