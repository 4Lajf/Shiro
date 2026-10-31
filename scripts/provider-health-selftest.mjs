import assert from 'node:assert/strict'
import { hostBreakerFailureKind, sourceDeliveryHealth } from '../electron/src/main/seasonal/providerHealth.js'
import { createStrictAutoGrabTransport } from '../.local/scripts/strict-autograb-transport.mjs'
import { measuredSeederCount } from '../electron/src/main/seasonal/providerSeeders.js'
import { parseNyaaRssXml } from '../electron/src/main/seasonal/nyaaHtmlParse.js'

for (const value of [undefined, null, '', 'unknown', '1.5', -1, NaN, Infinity, true]) {
  assert.equal(measuredSeederCount(value), null)
}
for (const value of [0, '0', 4, '4']) assert.equal(measuredSeederCount(value), Number(value))
for (const [seeders, expected] of [['', null], ['<nyaa:seeders>0</nyaa:seeders>', 0], ['<nyaa:seeders>bad</nyaa:seeders>', null]]) {
  const xml = `<rss><channel><item><title>Title - 01</title><link>https://nyaa.si/download/1.torrent</link><nyaa:infoHash>${'a'.repeat(40)}</nyaa:infoHash>${seeders}</item></channel></rss>`
  assert.equal(parseNyaaRssXml(xml)[0].seeders, expected)
}

// Tokyo Toshokan's provider backoff went with the host; the Anime Tosho breaker keeps its own
// classification, and a breaker refusal still counts for nothing against the host.
assert.equal(hostBreakerFailureKind(new Error('HTTP 522')), 'http_transient')
assert.equal(hostBreakerFailureKind(Object.assign(new Error('host_breaker_open:animetosho'), { code: 'HOST_BREAKER_OPEN' })), null)

const hash = 'a'.repeat(40)
const health = { verdict: 'unproven', failures: [{ host: 'animetosho', reason: 'timeout' }] }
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
// The strict transport mirrors the app's source list: Tokyo Toshokan, TsukiHime and Torrentio are not in it.
const transport = createStrictAutoGrabTransport({ fetchImpl: async () => { throw new Error('no network expected') } })
assert.equal(transport.seasonal.searchTokyoTosho, undefined, 'the transport no longer offers Tokyo Toshokan')
assert.equal(transport.seasonal.searchTsukihime, undefined, 'the transport no longer offers TsukiHime')
assert.equal(transport.seasonal.searchTorrentio, undefined, 'the transport no longer offers Torrentio')
console.log('provider-health selftest passed')
