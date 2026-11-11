// Releases listed on Sukebei (common/modules/seasonal/grab/sukebei.js; audit 2026-11-11, item 8). The server names such a row
// `sukebei: <number>`, `nyaa: null`, source ['sukebei']. The app gives it Sukebei's links, never nyaa.si ones built from its
// number, and with adult content off it is neither listed nor taken (owner rule: adult releases never reach a viewer who has adult
// content off). A Nyaa row, an Anime Tosho row and a row with neither number are as they were.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/sukebei-rows-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sukebeiIdOf, sukebeiLinks, isSukebeiRow, isSukebeiUrl, isAdultRow, adultAllowed } from '../common/modules/seasonal/grab/sukebei.js'
import { releaseIndexSearchRows, setReleaseIndexCandidateSource } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
import { rankedDeliveryFor } from '../common/modules/seasonal/grab/servedDelivery.js'
import { rankedModalView } from '../common/modules/seasonal/grab/rankedModal.js'
import { eventLead } from '../common/modules/seasonal/grab/releaseIndexEvents.js'
import { releaseHostLabel } from '../common/modules/seasonal/grab/modalView.js'
import { directTorrentMetadataUrls } from '../common/modules/seasonal/grab/torrentId.js'

const hex = (c) => c.repeat(40)
const T = { anilistId: 70, nextEpisode: 5 }
const NYAA = { btih: hex('a'), name: '[Grp] Show - 05 (1080p)', size: 1e9, nyaa: 1234567, uploaded: '2026-11-01T00:00:00Z' }
// The server's row for a Sukebei copy, field for field (held-replay 2026-11-11, index branch claude/sukebei-row-site 77fc9395).
const SUKEBEI = { btih: hex('b'), name: '[Grp] Show - 05 (Uncensored 1080p)', size: 1e9, nyaa: null, sukebei: 4321987, source: ['sukebei'], adult: true, uploaded: '2026-11-01T00:00:00Z' }
const TOSHO = { btih: hex('c'), name: '[Grp] Show - 05 (720p)', size: 5e8, atId: 777, uploaded: '2026-11-01T00:00:00Z' }
const NEITHER = { btih: hex('d'), name: '[Grp] Show - 05 (480p)', size: 2e8 }

// --- the pieces ---
assert.equal(sukebeiIdOf(SUKEBEI), 4321987)
for (const row of [NYAA, TOSHO, NEITHER, {}, null, { sukebei: 0 }, { sukebei: 'x' }, { sukebei: null }]) assert.equal(sukebeiIdOf(row), null)
assert.deepEqual(sukebeiLinks(4321987), { link: 'https://sukebei.nyaa.si/download/4321987.torrent', pageUrl: 'https://sukebei.nyaa.si/view/4321987' })
assert.equal(isSukebeiUrl('https://sukebei.nyaa.si/view/1'), true)
for (const url of ['https://nyaa.si/view/1', 'https://example.org/?u=sukebei.nyaa.si', '', null, 'magnet:?xt=urn:btih:' + hex('a')]) assert.equal(isSukebeiUrl(url), false, String(url))
assert.equal(adultAllowed({ adult: 'none' }), false)
assert.equal(adultAllowed({}), false)
assert.equal(adultAllowed(null), false)
assert.equal(adultAllowed({ adult: 'adult' }), true)
assert.equal(adultAllowed({ adult: 'hentai' }), true)

// The server's adult flag alone hides and refuses too: a release it flags `adult: true` with no Sukebei mark (a Nyaa row, a /rank
// row with an empty page link) is an adult release all the same.
assert.equal(isAdultRow(SUKEBEI), true)
assert.equal(isAdultRow({ ...NYAA, adult: true }), true)
assert.equal(isAdultRow({ kind: 'torrent', hash: hex('e'), host: 'sukebei', link: '', pageUrl: '' }), true)
for (const row of [NYAA, TOSHO, NEITHER, { ...NYAA, adult: false }, { ...NYAA, adult: 'true' }, null, {}]) assert.equal(isAdultRow(row), false)
{
  setReleaseIndexCandidateSource(() => [{ ...NYAA, adult: true }, TOSHO])
  assert.deepEqual(releaseIndexSearchRows(T, { primary: true }).map((r) => r.infoHash), [hex('c')], 'adult content off: a flagged Nyaa row is not among the rows')
  assert.deepEqual(releaseIndexSearchRows(T, { primary: true, allowAdult: true }).map((r) => r.infoHash), [hex('a'), hex('c')])
  const flagged = { key: 'kf', kind: 'torrent', hash: hex('a'), title: NYAA.name, host: 'nyaa', link: 'https://nyaa.si/download/1234567.torrent', pageUrl: '', adult: true, size: 1e9 }
  const body = { pick: { btih: hex('a'), pass: true, name: NYAA.name }, sections: { recommended: [flagged], unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: [flagged] } }
  assert.equal(rankedDeliveryFor({ body, rows: [] }).reason, 'adult_blocked')
  assert.equal(rankedDeliveryFor({ body, rows: [], allowAdult: true }).decision, 'take')
  assert.equal(rankedModalView(body, { episode: 5 }).results.length + rankedModalView(body, { episode: 5 }).rawResults.length, 0)
  assert.equal(rankedModalView(body, { episode: 5, allowAdult: true }).results.length, 1)
  setReleaseIndexCandidateSource(null)
}

// --- the episode's rows, as AutoGrab reads them ---
setReleaseIndexCandidateSource(() => [NYAA, SUKEBEI, TOSHO, NEITHER])
const off = releaseIndexSearchRows(T, { primary: true })
const on = releaseIndexSearchRows(T, { primary: true, allowAdult: true })
// Adult content off (the default when the caller says nothing): the Sukebei row is not among the rows at all.
assert.deepEqual(off.map((r) => r.infoHash), [hex('a'), hex('c')])
assert.ok(!off.some(isSukebeiRow))
// Adult content on: it is there, with Sukebei's own links and host, and no nyaa.si link built from its number.
assert.deepEqual(on.map((r) => r.infoHash), [hex('a'), hex('b'), hex('c')])
const s = on.find((r) => r.infoHash === hex('b'))
assert.equal(s.host, 'sukebei')
assert.equal(s.link, 'https://sukebei.nyaa.si/download/4321987.torrent')
assert.equal(s.guid, 'https://sukebei.nyaa.si/view/4321987')
assert.equal(s.pageUrl, 'https://sukebei.nyaa.si/view/4321987')
assert.equal(s.nyaaUrl, undefined, 'not a Nyaa listing')
assert.equal(s.trusted, false, 'no Nyaa trusted flag')
assert.ok(!JSON.stringify(s).includes('//nyaa.si/'), 'nothing of it points at nyaa.si')
assert.equal(releaseHostLabel(s), 'Sukebei')
assert.deepEqual(directTorrentMetadataUrls(s), ['https://sukebei.nyaa.si/download/4321987.torrent'], 'the .torrent asked for is Sukebei\'s')
assert.equal(isSukebeiRow(s), true)
// What went wrong before: the Sukebei number in `nyaa` gave another release's nyaa.si page. The server's new row never does, even
// if a `nyaa` number were left beside `sukebei`.
setReleaseIndexCandidateSource(() => [{ ...SUKEBEI, nyaa: 4321987 }])
assert.equal(releaseIndexSearchRows(T, { primary: true, allowAdult: true })[0].link, 'https://sukebei.nyaa.si/download/4321987.torrent')
assert.deepEqual(releaseIndexSearchRows(T, { primary: true }), [])
// The other kinds are as they were.
setReleaseIndexCandidateSource(() => [NYAA, TOSHO, NEITHER])
for (const allowAdult of [false, true]) {
  const rows = releaseIndexSearchRows(T, { primary: true, allowAdult })
  const n = rows.find((r) => r.infoHash === hex('a'))
  assert.deepEqual([n.host, n.link, n.guid, n.nyaaUrl], ['nyaa', 'https://nyaa.si/download/1234567.torrent', 'https://nyaa.si/view/1234567', 'https://nyaa.si/view/1234567'])
  const t = rows.find((r) => r.infoHash === hex('c'))
  assert.deepEqual([t.host, t.link, t.guid], ['animetosho', `magnet:?xt=urn:btih:${hex('c')}`, '777'])
  assert.equal(rows.length, 2, 'a row with neither number is still not a row, as before')
  assert.ok(!rows.some(isSukebeiRow))
}
setReleaseIndexCandidateSource(null)

// --- the change file's entries ---
const lead = eventLead({ anilistId: 70, episode: 5, release: SUKEBEI })
assert.equal(lead.row.sukebei, 4321987)
assert.equal(lead.row.nyaa, null)
assert.ok(!('sukebei' in eventLead({ anilistId: 70, episode: 5, release: NYAA }).row), 'a Nyaa entry is byte for byte as before')

// --- a pick of POST /rank ---
const rankBody = (pick, rows = []) => ({ pick, sections: { recommended: rows, unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: [] } })
// A pick that is not among the rows gets its links from the pick's own fields.
const pickS = { btih: hex('b'), pass: true, name: SUKEBEI.name, size: 1e9, sukebei: 4321987, nyaa: null }
const refused = rankedDeliveryFor({ body: rankBody(pickS), rows: [] })
assert.deepEqual([refused.decision, refused.reason, refused.detail?.cause], ['refuse', 'adult_blocked', 'ranked_pick_sukebei'], 'adult content off: never taken')
const taken = rankedDeliveryFor({ body: rankBody(pickS), rows: [], allowAdult: true })
assert.equal(taken.decision, 'take')
assert.deepEqual([taken.item.host, taken.item.link, taken.item.guid], ['sukebei', 'https://sukebei.nyaa.si/download/4321987.torrent', 'https://sukebei.nyaa.si/view/4321987'])
// A pick listed as a /rank row whose host or links are Sukebei's: refused with adult content off, whatever the pick's own fields say.
const rowS = { key: 'k1', kind: 'torrent', hash: hex('b'), title: SUKEBEI.name, host: 'sukebei', link: 'https://sukebei.nyaa.si/download/4321987.torrent', pageUrl: 'https://sukebei.nyaa.si/view/4321987', size: 1e9 }
assert.equal(rankedDeliveryFor({ body: rankBody({ btih: hex('b'), pass: true, name: SUKEBEI.name }, [rowS]), rows: [] }).reason, 'adult_blocked')
assert.equal(rankedDeliveryFor({ body: rankBody({ btih: hex('b'), pass: true, name: SUKEBEI.name }, [rowS]), rows: [], allowAdult: true }).decision, 'take')
// A Nyaa pick is as it was, with adult content on or off.
const pickN = { btih: hex('a'), pass: true, name: NYAA.name, size: 1e9, nyaa: 1234567 }
for (const allowAdult of [false, true]) {
  const got = rankedDeliveryFor({ body: rankBody(pickN), rows: [], allowAdult })
  assert.equal(got.decision, 'take')
  assert.deepEqual([got.item.link, got.item.guid, got.item.nyaaUrl], ['https://nyaa.si/download/1234567.torrent', 'https://nyaa.si/view/1234567', 'https://nyaa.si/view/1234567'])
  assert.ok(!('host' in got.item) || got.item.host === '', 'no host is invented for it')
}

// --- the release window ---
const mirrors = [{ label: 'Sukebei', host: 'sukebei', url: 'https://sukebei.nyaa.si/view/4321987' }, { label: 'Anime Tosho', host: 'animetosho', url: 'https://animetosho.org/view/777' }]
const rowN = { key: 'k0', kind: 'torrent', hash: hex('a'), title: NYAA.name, host: 'nyaa', link: 'https://nyaa.si/download/1234567.torrent', pageUrl: 'https://nyaa.si/view/1234567', size: 1e9, mirrors }
const body = { sections: { recommended: [rowN, rowS], unconfirmed: [], usenet: [], private: [], foreign: [{ ...rowS, key: 'k2' }], possible: [{ ...rowS, key: 'k3' }], unseeded: [{ ...rowS, key: 'k4' }], raw: [rowN, { ...rowS, key: 'k5' }] }, autoplay: 'k1', pick: null }
const lists = ['results', 'unmeasuredResults', 'usenetResults', 'privateResults', 'foreignResults', 'possibleResults', 'deadResults', 'rawResults']
const hidden = rankedModalView(body, { episode: 5 })
for (const k of lists) assert.ok(!hidden[k].some(isSukebeiRow), `adult content off: no Sukebei row in ${k}`)
assert.equal(lists.reduce((n, k) => n + hidden[k].length, 0), 2, 'only the Nyaa row is left (Recommended and the Raw list)')
assert.equal(hidden.autoplay, null, 'a hidden row is not the autoplay row')
assert.deepEqual(hidden.results[0].mirrors.map((m) => m.host), ['animetosho'], 'nor is a Sukebei mirror of a shown row listed')
const shown = rankedModalView(body, { episode: 5, allowAdult: true })
assert.equal(lists.reduce((n, k) => n + shown[k].filter(isSukebeiRow).length, 0), 5)
assert.equal(shown.autoplay?.hash, hex('b'))
assert.equal(releaseHostLabel(shown.results.find((r) => r.hash === hex('b'))), 'Sukebei')
assert.equal(shown.results[0].mirrors.length, 2)
// A body with no Sukebei row gives the same view with adult content on or off.
const plain = { sections: { recommended: [rowN], unconfirmed: [], usenet: [], private: [], foreign: [], possible: [], unseeded: [], raw: [rowN] }, autoplay: 'k0', pick: null }
const noMirrors = (v) => JSON.stringify(v, (k, x) => (k === 'mirrors' ? undefined : x))
assert.equal(noMirrors(rankedModalView(plain, { episode: 5, now: 1 })), noMirrors(rankedModalView(plain, { episode: 5, now: 1, allowAdult: true })))

// --- the app hands the viewer's adult setting to each of these ---
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const client = read('../common/modules/seasonal/grab/client.js')
assert.ok(client.includes('const allowAdult = adultAllowed(appSettings.value)'))
assert.ok(client.includes('releaseIndexSearchRows(target, { primary: true, allowAdult })'))
assert.equal((client.match(/rankedDeliveryFor\(\{ body: ranked\.body, answer, rows, allowAdult \}\)/g) || []).length, 2)
assert.ok(!/rankedDeliveryFor\(\{ body: ranked\.body, answer, rows \}\)/.test(client))
const modal = read('../common/modules/seasonal/grab/rankedModal.js')
assert.equal((modal.match(/rankedModalView\((file|got\.body), \{ episode, checks, allowAdult \}\)/g) || []).length, 2)
assert.ok(modal.includes('const allowAdult = adultAllowed(app)'))
assert.ok(read('../common/modules/seasonal/grab/releaseIndexClient.js').includes('sukebei: Number.isSafeInteger(r.sukebei) && r.sukebei > 0 ? r.sukebei : null,'))
assert.ok(read('../common/modules/seasonal/grab/releaseIndexClient.js').includes('...(r.adult === true ? { adult: true } : {}),'), "the server's adult flag reaches the rows AutoGrab reads")

console.log('sukebei-rows selftest: PASS')
