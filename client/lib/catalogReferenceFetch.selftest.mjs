import assert from 'node:assert/strict'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { fetchCatalogReferencePage } from './catalogReferenceFetch.js'

const originalGet = https.get
const hash = 'a'.repeat(40)
const sourceUrl = `https://feed.animetosho.net/json?show=torrent&hash=${hash}`
const calls = []
let statusCode = 200
https.get = (url, options, onResponse) => {
  calls.push({ url, options })
  const response = new PassThrough()
  response.statusCode = statusCode
  response.headers = { location: 'https://other.example/redirect' }
  onResponse(response)
  response.end('{}')
  return new EventEmitter()
}
syncBuiltinESMExports()
try {
  for (const url of [
    sourceUrl.replace('https:', 'http:'),
    sourceUrl.replace('feed.animetosho.net', 'feed.animetosho.net.evil.test'),
    sourceUrl.replace('/json?', '/json/?'),
    sourceUrl + '&aid=1', sourceUrl + '#fragment',
    sourceUrl.replace('show=torrent&', ''),
    sourceUrl.replace(hash, 'g'.repeat(40)),
    sourceUrl.replace(hash, 'a'.repeat(39)),
    sourceUrl.replace(hash, 'A'.repeat(40)),
    'https://feed.animetosho.net/json?show=anime&id=1',
    'https://nyaa.si.evil.test/view/1'
  ]) await assert.rejects(fetchCatalogReferencePage(url), /Invalid catalog reference URL/)
  assert.equal(calls.length, 0, 'Rejected catalog URLs must never reach native networking')
  const controller = new AbortController()
  const source = await fetchCatalogReferencePage(sourceUrl, { signal: controller.signal })
  assert.equal(source.url, sourceUrl)
  assert.equal(source.status, 200)
  assert.equal(await new Response(source.body).text(), '{}')
  assert.equal(calls[0].options.signal, controller.signal, 'Caller deadline and closure abort reach native request')
  assert.equal(calls[0].options.headers.Accept, 'application/json')
  assert.equal(calls[0].options.headers['Accept-Encoding'], 'identity')
  const nyaa = await fetchCatalogReferencePage('https://nyaa.si/view/1')
  await new Response(nyaa.body).text()
  assert.equal(calls[1].options.headers.Accept, 'text/html')
  statusCode = 302
  const redirected = await fetchCatalogReferencePage(sourceUrl)
  await new Response(redirected.body).text()
  assert.equal(redirected.status, 302)
  assert.equal(calls.length, 3, 'Native adapter exposes redirects for rejection without following them')
} finally {
  https.get = originalGet
  syncBuiltinESMExports()
}
console.log('Catalog native adapter tests passed: exact URLs, abort propagation, JSON/HTML requests and no redirects')
