import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const { createProviderBackoff, sourceDeliveryHealth } = await import(process.env.SHIRU_PROVIDER_HEALTH_PATH
  ? pathToFileURL(path.resolve(process.env.SHIRU_PROVIDER_HEALTH_PATH)).href : '../electron/src/main/seasonal/providerHealth.js')
import { createTsukihimeTextRequester } from '../electron/src/main/seasonal/tsukihimeResponse.js'
import { createStrictAutoGrabTransport } from '../.local/scripts/strict-autograb-transport.mjs'
import { measuredSeederCount } from '../electron/src/main/seasonal/providerSeeders.js'
import { mapTsukihimeTorrent } from '../electron/src/main/seasonal/tsukihimeParse.js'
import { mapTorrentioStream } from '../electron/src/main/seasonal/torrentioParse.js'
import { parseNyaaRssXml } from '../electron/src/main/seasonal/nyaaHtmlParse.js'

for (const value of [undefined, null, '', 'unknown', '1.5', -1, NaN, Infinity, true]) {
  assert.equal(measuredSeederCount(value), null)
  assert.equal(mapTsukihimeTorrent({ name: 'Title - 01', seeders: value }).seeders, null)
}
for (const value of [0, '0', 4, '4']) assert.equal(measuredSeederCount(value), Number(value))
assert.equal(mapTorrentioStream({ infoHash: 'a'.repeat(40), title: 'Title - 01' }).seeders, null)
for (const [seeders, expected] of [['', null], ['<nyaa:seeders>0</nyaa:seeders>', 0], ['<nyaa:seeders>bad</nyaa:seeders>', null]]) {
  const xml = `<rss><channel><item><title>Title - 01</title><link>https://nyaa.si/download/1.torrent</link><nyaa:infoHash>${'a'.repeat(40)}</nyaa:infoHash>${seeders}</item></channel></rss>`
  assert.equal(parseNyaaRssXml(xml)[0].seeders, expected)
}

let time = 100_000
const backoff = createProviderBackoff({ now: () => time })
for (const error of [new Error('HTTP 522'), new Error('invalid_tokyotosho_rss_response')]) {
  backoff.enter('tokyotosho'); backoff.failure('tokyotosho', error)
}
assert.throws(() => backoff.enter('tokyotosho'), { code: 'PROVIDER_BACKOFF' })
time += 60_000
assert.deepEqual(backoff.enter('tokyotosho'), { halfOpen: true })
assert.throws(() => backoff.enter('tokyotosho'), { code: 'PROVIDER_BACKOFF' })
backoff.success('tokyotosho')
assert.equal(backoff.enter('tokyotosho'), null)

const missingUrl = 'https://api.tsukihime.org/v1/animes/anilist/384'
const missingBody = JSON.stringify({ detail: "Tsukihime API Error: URL '/api/v1/animes/anilist/384' does not exist." })
for (const [status, body, controlWorks, expected] of [
  [200, '{"data":null}', true, 'empty'],
  [404, missingBody, true, 'empty'],
  [404, missingBody, false, 'failure'],
  [404, '<html>Not Found</html>', true, 'failure'],
  [404, '{"detail":"Not Found"}', true, 'failure'],
  [500, '{}', true, 'failure']
]) {
  const calls = []
  const receipts = []
  const fetchText = createTsukihimeTextRequester({ now: () => time, request: async url => {
    calls.push(url)
    return url === missingUrl ? { status, body } : { status: controlWorks ? 200 : 404, body: controlWorks ? '{"id":2020}' : missingBody }
  }, onSemantic404: (_, receipt) => receipts.push(receipt) })
  if (expected === 'failure') await assert.rejects(fetchText(missingUrl), /HTTP/)
  else assert.equal(await fetchText(missingUrl), '{"data":null}')
  assert.equal(receipts.length, status === 404 && expected === 'empty' ? 1 : 0)
  assert.ok(calls.length <= 2)
}

const hash = 'a'.repeat(40)
const health = { verdict: 'unproven', failures: [{ host: 'tokyotosho', reason: 'timeout' }] }
const selection = { ok: true, selected: { infoHash: hash, seeders: 3 }, operationalFinality: { verdict: 'verified_measured_seeders', reason: 'source_measured_live_seeders', seeders: 3 },
  selectedFileVerification: { fetchStatus: 'fetched', manifest: { infoHash: hash, files: [{ path: 'Show - 01.mkv', length: 12 }] },
    torrentSha256: 'b'.repeat(64), manifestSha256: 'c'.repeat(64), deliverySelectedFileIndexes: [0], verification: { verdict: 'verified' } } }
for (const absent of [undefined, null, {}, { ok: false, selected: null },
  { ...selection, ok: false, selected: null }, { ...selection, selected: undefined }]) {
  const result = await sourceDeliveryHealth(health, absent)
  assert.equal(result.verdict, 'unproven', 'an outage with no selection must remain unproven without throwing')
  assert.equal(result.fileProven, false)
  assert.equal(result.measuredSeeders, false, 'stale measured finality cannot establish liveness without a selected item')
}
assert.equal((await sourceDeliveryHealth(health, selection)).verdict, 'optional_source_degraded')
for (const mutate of [s => delete s.selectedFileVerification, s => { s.selected.seeders = null }, s => { s.operationalFinality.seeders = 0 },
  s => { s.selectedFileVerification.deliverySelectedFileIndexes = [] }, s => { s.operationalFinality.reason = 'invented' }, s => { s.selectedFileVerification.fetchStatus = 'unavailable' }]) {
  const changed = structuredClone(selection); mutate(changed)
  assert.equal((await sourceDeliveryHealth(health, changed)).verdict, 'unproven')
}
let networkCalls = 0
const transport = createStrictAutoGrabTransport({ fetchImpl: async () => {
  networkCalls++; return new Response('<html>maintenance</html>', { status: 200 })
} })
for (let index = 0; index < 4; index++) {
  const run = transport.beginRun({ targetId: index + 1 })
  const result = await transport.seasonal.searchTokyoTosho({ q: `Title ${index}` })
  assert.equal(result.ok, false)
  const trace = await transport.endRun(run)
  assert.equal(trace.sourceHealth.verdict, 'unproven')
  assert.equal(trace.requests[0].skipped, undefined)
  if (index >= 2) assert.equal(trace.requests[0].providerBackoff.version, 'provider-backoff-v1')
  transport.releaseRun(run)
}
assert.equal(networkCalls, 2, 'persistent malformed provider responses back off across target runs')
const semanticTransport = createStrictAutoGrabTransport({ fetchImpl: async url => new Response(url === missingUrl ? missingBody : '{"id":2020}', { status: url === missingUrl ? 404 : 200 }) })
const run = semanticTransport.beginRun({ targetId: 384 })
assert.deepEqual(await semanticTransport.seasonal.searchTsukihime({ anilistId: 384, episode: 1 }), { ok: true, items: [] })
const trace = await semanticTransport.endRun(run)
assert.equal(trace.sourceHealth.verdict, 'healthy')
assert.equal(trace.requests[0].status, 404, 'semantic absence never rewrites the original HTTP evidence')
assert.equal(trace.requests[0].ok, false)
assert.equal(trace.requests.length, 2)
delete trace.requests[0].semanticNotFound.control
const { strictSearchSourceHealth } = await import('../.local/scripts/strict-autograb-transport.mjs')
assert.equal(strictSearchSourceHealth(trace).verdict, 'unproven')
console.log('provider-health selftest passed')
