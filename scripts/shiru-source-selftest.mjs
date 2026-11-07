// The built-in Shiru source (shiruSource.js) and the index's rows AutoGrab's served path reads (client.js: the id file, then
// `releaseIndexSearchRows(target, { primary: true })`): the release index's rows and nothing else (port audit 6 G4: no fallback
// search of the app's own), and the display helpers its rows feed.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/shiru-source-selftest.mjs
import assert from 'node:assert/strict'
import { SEASONAL } from '../common/modules/bridge.js'
import { connectReleaseIndex, releaseIndexClient } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { releaseIndexSearchRows } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
import { shiruSourceEnabled, SHIRU_SOURCE_KEY } from '../common/modules/extensions/shiruSource.js'
import { ensureSeasonalSettings } from '../common/modules/seasonal/settings.js'
import { settings } from '@/modules/settings.js'
import { possiblyInaccurateBadge, possiblyInaccurateTone, possiblyInaccurateWhy, lastSeenDay, STALE_REASON } from '../common/modules/seasonal/grab/possiblyInaccurate.js'

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

const hex = (c) => c.repeat(40)
const T = { anilistId: 70, nextEpisode: 5 }

/** The index's rows for a target as AutoGrab reads them (client.js `processTargetBody`): the id file, then the served rows. */
async function servedItems (target) {
  const client = releaseIndexClient()
  await client.prefetch(target)
  const status = client.status(target)
  const items = status === 'ok' ? releaseIndexSearchRows(target, { primary: true }) : []
  return { items, via: 'index', indexStatus: status === 'ok' && !items.length ? 'empty' : status }
}

/** A scripted index (`routes[path]` -> { status, body } | 'throw'). */
function world (routes) {
  const calls = { index: [] }
  const fetch = async (url, init = {}) => {
    calls.index.push(`${init.method || 'GET'} ${new URL(url).pathname}`)
    const r = routes[new URL(url).pathname] ?? { status: 404, body: { error: 'not found' } }
    if (r === 'throw') throw new Error('connect ECONNREFUSED')
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
  }
  connectReleaseIndex({ url: 'http://index.test', fetch })
  return calls
}
const answerFile = { episodes: { 5: { count: 1, releases: [{ btih: hex('f'), name: '[G] Show - 05 (1080p)', size: 100, nyaa: 11, seeders: 7, source: ['nyaa', 'animetosho'] }] } } }

try {
  await ok('on unless turned off', () => {
    assert.equal(SHIRU_SOURCE_KEY, 'shiru')
    assert.equal(shiruSourceEnabled({ extensionsNew: {} }), true)
    assert.equal(shiruSourceEnabled({ extensionsNew: { shiru: { enabled: true } } }), true)
    assert.equal(shiruSourceEnabled({ extensionsNew: { shiru: { enabled: false } } }), false)
  })

  await ok('the index answered: its rows are the listing; the main process has no search to ask', async () => {
    const calls = world({ '/anime/anilist/70/5.json': { status: 200, body: answerFile.episodes[5] } })
    const got = await servedItems(T)
    assert.equal(got.via, 'index')
    assert.deepEqual(got.items.map((r) => [r.infoHash[0], r.seeders, r.animetoshoListed, r.trusted]), [['f', 7, true, false]])
    assert.deepEqual(calls.index.filter((c) => c !== 'GET /latest.json'), ['GET /anime/anilist/70/5.json'], 'only the index is asked')
    assert.deepEqual([SEASONAL.searchNyaa, SEASONAL.searchAnimetosho], [undefined, undefined], 'no search channel on the bridge')
  })

  await ok('an index file row only Anime Tosho lists is a candidate: an Anime Tosho row, untrusted, no nyaa listing', async () => {
    const tosho = { btih: hex('7'), name: '[AT] Show - 05 (1080p)', size: 200, nyaa: null, atId: 712345, seeders: null, source: ['animetosho'] }
    world({ '/anime/anilist/70/5.json': { status: 200, body: { count: 2, releases: [...answerFile.episodes[5].releases, tosho] } } })
    const got = await servedItems(T)
    const row = got.items.find((r) => r.infoHash === hex('7'))
    assert.deepEqual([row.host, row.link, row.animetoshoListed, row.trusted, row.nyaaUrl, row.seeders],
      ['animetosho', `magnet:?xt=urn:btih:${hex('7')}`, true, false, undefined, null])
  })

  await ok('Nyaa\'s trusted flag from the index: only `nyaaTrusted: true` on a nyaa listing is trusted; false, null and absent fail closed', async () => {
    const rel = (c, extra) => ({ btih: hex(c), name: `[G] Show - 05 (${c})`, size: 100, nyaa: c.charCodeAt(0), seeders: 1, source: ['nyaa', 'animetosho'], ...extra })
    const releases = [rel('1', { nyaaTrusted: true }), rel('2', { nyaaTrusted: false }), rel('3', { nyaaTrusted: null }), rel('4', {}),
      { ...rel('5', { nyaaTrusted: true }), nyaa: null, atId: 99 }]
    world({ '/anime/anilist/70/5.json': { status: 200, body: { count: releases.length, releases } } })
    const got = await servedItems(T)
    assert.deepEqual(got.items.map((r) => [r.infoHash[0], r.trusted]), [['1', true], ['2', false], ['3', false], ['4', false], ['5', false]])
  })

  await ok('stale rows (owner 2026-11-03): never a listed row; the Stale chip and its last sighting', async () => {
    const live = { btih: hex('1'), name: '[G] Show - 05 (1080p)', size: 100, nyaa: 11, seeders: 7, source: ['nyaa', 'animetosho'] }
    // A stale row in `releases[]` too (fail safe): still never a candidate.
    const strayStale = { btih: hex('2'), name: '[J] Show - 05 (1080p)', size: 100, nyaa: 12, seeders: 40, source: ['nyaa'], stale: true }
    const stale = { btih: hex('3'), name: '[K] Show - 05 (1080p)', size: 300, nyaa: 13, seeders: 2, stale: true, lastSeenAt: '2026-10-12T04:00:00Z' }
    const nameOnly = { btih: hex('4'), name: '[L] Show - 05', size: 50, nyaa: 14 }
    world({ '/anime/anilist/70/5.json': { status: 200, body: { count: 2, releases: [live, strayStale], possiblyInaccurate: [nameOnly, stale] } } })
    const got = await servedItems(T)
    assert.deepEqual(got.items.map((r) => r.infoHash[0]), ['1'], 'only the live row is a candidate')
    const staleRow = { lastSeenAt: '2026-10-12T04:00:00Z' }
    assert.deepEqual([possiblyInaccurateBadge(STALE_REASON), possiblyInaccurateTone(STALE_REASON), possiblyInaccurateTone('files_unproven')], ['Stale', 'chip-bad', 'chip-warn'])
    assert.equal(possiblyInaccurateWhy(STALE_REASON, [], staleRow), `Not seen since ${lastSeenDay('2026-10-12T04:00:00Z')}`)
    assert.equal(lastSeenDay('2026-10-12T04:00:00Z', new Date('2026-11-03T00:00:00Z')), '12 Oct')
    assert.equal(lastSeenDay('2025-10-12T04:00:00Z', new Date('2026-11-03T00:00:00Z')), '12 Oct 2025')
    assert.equal(possiblyInaccurateWhy(STALE_REASON, [], {}), '', 'no date, no hover')
    // The hover is worded from the server's `staleReason` (index staleReasonOf), in the index's words (anime-release-index
    // claude/stale-label-on-8d7b1be cd8530f). The 2026-11-06 stale audit found all 35 served stale rows still listed, where "Not seen
    // since" was false; no code or raw reason is ever shown (owner 2026-11-05).
    const day = lastSeenDay('2026-10-12T04:00:00Z')
    const why = (staleReason) => possiblyInaccurateWhy(STALE_REASON, [], { ...staleRow, staleReason })
    assert.equal(why('still found, another copy was picked'), `Last picked ${day}. Still listed, but a newer check picked another copy.`)
    assert.equal(why('still found, nothing was selected'), `Last picked ${day}. Still listed, but the newest check picked nothing for this episode.`)
    assert.equal(why('refused: no_seeders'), `Last picked ${day}. The newest check found no seeders.`)
    assert.equal(why('refused: wrong_episode'), `Last picked ${day}. The newest check turned it down.`)
    assert.equal(why('tried, not delivered: enqueue_failed'), `Last picked ${day}. The newest check opened it and could not confirm the episode.`)
    assert.equal(why('no longer found'), `Last picked ${day}. The newest check no longer finds it.`)
    assert.equal(why('not in the newest Shiru answer'), `Not seen since ${day}`, 'an older reason keeps the older words')
    assert.equal(possiblyInaccurateWhy(STALE_REASON, [], { staleReason: 'refused: no_seeders' }), 'The newest check found no seeders.')
    for (const raw of ['refused: some_new_code', 'tried, not delivered: stage_timeout', 'something new']) assert.doesNotMatch(why(raw), /_|refused|tried, not|:/, raw)
  })

  await ok('private-tracker-only releases (owner 2026-11-03): their own section, the tracker\'s domain only, never downloadable, never AutoGrab', async () => {
    const live = { btih: hex('1'), name: '[G] Show - 05 (1080p)', size: 100, nyaa: 11, seeders: 7, source: ['nyaa', 'animetosho'] }
    // The served shape (index master src/live/answer-detail.mjs privateRow, under episodes[n].answer).
    const priv = { key: `private:${hex('6')}`, hash: hex('6'), title: '[Kametsu] Show - 05 (BD 1080p)', size: 900, trackerHosts: ['tracker.bakabt.me'], private: true }
    const noTracker = { key: `private:${hex('7')}`, hash: hex('7'), title: '[X] Show - 05', size: 1, trackerHosts: [], private: true }
    world({ '/anime/anilist/70/5.json': { status: 200, body: { count: 1, releases: [live], answer: { privatelyAvailable: [priv, noTracker] } } } })
    const got = await servedItems(T)
    assert.deepEqual(got.items.map((r) => r.infoHash[0]), ['1'], 'never a candidate')
  })

  await ok('index-served Usenet posts (port audit 6 U9): kept by identity, no link served, the user\'s key builds the link at fetch time', async () => {
    const { releaseIndexSearchRows } = await import('../common/modules/seasonal/grab/releaseIndexSearch.js')
    const { servedNzbUrl } = await import('../common/modules/seasonal/grab/usenetIndexers.js')
    const live = { btih: hex('1'), name: '[G] Show - 05 (1080p)', size: 100, nyaa: 11, seeders: 7, source: ['nyaa'] }
    const post = { btih: null, name: '[G] Show - 05 (1080p) [NZB]', size: 120, source: ['amenzb'], nzb: { indexer: 'amenzb', id: 'abc123', guid: 'g' }, files: [{ name: 'a.mkv' }] }
    const bad = { btih: null, name: 'x', nzb: { indexer: 'amenzb', id: '../../etc' } }
    world({ '/anime/anilist/70/5.json': { status: 200, body: { count: 3, releases: [live, post, bad] } } })
    await servedItems(T)
    const rows = releaseIndexSearchRows(T)
    const nzbRow = rows.find((r) => r.kind === 'nzb')
    assert.deepEqual([nzbRow?.guid, nzbRow?.host, nzbRow?.nzbUrl, nzbRow?.link, nzbRow?.nzb], ['nzb:amenzb:abc123', 'amenzb', '', '', { indexer: 'amenzb', id: 'abc123' }])
    assert.equal(rows.filter((r) => r.kind === 'nzb').length, 1, 'a post id that is not a plain id is dropped')
    assert.ok(rows.some((r) => r.infoHash === hex('1')), 'torrent rows unchanged')
    assert.equal(servedNzbUrl(nzbRow.nzb, { amenzbApiKey: '' }), '', 'no key, no link')
    assert.match(servedNzbUrl(nzbRow.nzb, { amenzbApiKey: 'k' }), /\/api\?t=get&id=abc123$/, 'the key is added by the fetch, never in the link')
    // N11 (coordinator ruling 2026-11-04): the fetch and the outcome report (electron newznab.js reportNzbDownload) use the user's own
    // key; the app never calls the server's /usenet/nzb routes (the server's key is never used for users' downloads).
    const { nzbFetchAuth } = await import('../common/modules/seasonal/grab/usenetIndexers.js')
    const { readFileSync } = await import('node:fs')
    assert.equal(nzbFetchAuth(servedNzbUrl(nzbRow.nzb, { amenzbApiKey: 'k' }), { amenzbApiKey: 'k' }).apikey, 'k', 'the user\'s key fetches and reports it')
    // NZBKing and nzbindex (index src/live/nzb-sites.mjs) need no key: their own public NZB link, never keyed.
    assert.equal(servedNzbUrl({ indexer: 'nzbking', id: '6ac8e7b4831f64560a8ba978' }, {}), 'https://www.nzbking.com/nzb:6ac8e7b4831f64560a8ba978/')
    assert.equal(servedNzbUrl({ indexer: 'nzbindex', id: '711ed520-888d-3b73-9c29-e90baba88fee' }, { amenzbApiKey: 'k' }), 'https://nzbindex.com/api/download/711ed520-888d-3b73-9c29-e90baba88fee.nzb')
    assert.equal(servedNzbUrl({ indexer: 'nzbking', id: 'a.b' }, {}), '', 'not NZBKing\'s id shape: no link')
    for (const inherited of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      assert.equal(servedNzbUrl({ indexer: inherited, id: 'abc' }, {}), '', `an indexer named like an Object method (${inherited}) gets no link`)
    }
    assert.deepEqual(nzbFetchAuth(servedNzbUrl({ indexer: 'nzbking', id: 'abc' }, { amenzbApiKey: 'k' }), { amenzbApiKey: 'k' }), {}, 'no key ever goes to these sites')
    world({ '/anime/anilist/70/5.json': { status: 200, body: { count: 1, releases: [{ btih: null, name: '[G] Show - 05 [NZB]', size: 9, nzb: { indexer: 'nzbking', id: 'ab12' } }] } } })
    await servedItems(T)
    const king = releaseIndexSearchRows(T).find((r) => r.kind === 'nzb')
    assert.deepEqual([king?.host, king?.nzb], ['nzbking', { indexer: 'nzbking', id: 'ab12' }], 'an NZBKing post is kept by identity like any served post')
    const appSources = ['../common/modules/seasonal/grab/enqueue.js', '../common/modals/torrent/components/TorrentResults.svelte', '../common/modules/seasonal/grab/releaseIndexClient.js']
    for (const rel of appSources) assert.doesNotMatch(readFileSync(new URL(rel, import.meta.url), 'utf8'), /usenet\/nzb/, `${rel} calls no server NZB route`)
  })

  await ok('the server\'s "New on Shiru" row (an extra beside the user\'s RSS rows, scripts/rss-feeds-selftest.mjs): one card per episode, newest first', async () => {
    const { createLeadStore, eventLead, feedEpisodes } = await import('../common/modules/seasonal/grab/releaseIndexEvents.js')
    let now = 1000
    const store = createLeadStore({ now: () => now })
    const event = (id, ep, c, uploaded) => ({ anilistId: id, episode: ep, release: { btih: hex(c), name: `[G${c}] Show ${id} - ${ep}`, nyaa: 5, uploaded } })
    store.add(eventLead(event(1, 3, 'a', '2026-11-03T10:00:00Z')))
    now = 2000
    store.add(eventLead(event(2, 7, 'b', '2026-11-03T12:00:00Z')))
    store.add(eventLead(event(1, 3, 'c', '2026-11-03T11:00:00Z')))
    assert.deepEqual(store.recent().map((r) => [r.anilistId, r.episode, r.row.btih[0]]), [[1, 3, 'c'], [2, 7, 'b'], [1, 3, 'a']], 'newest kept first')
    const episodes = feedEpisodes(store.recent())
    assert.deepEqual(episodes.map((e) => [e.anilistId, e.episode, e.name]), [[2, 7, '[Gb] Show 2 - 7'], [1, 3, '[Gc] Show 1 - 3']], 'one card per episode, by upload time')
  })

  await ok('the index count carries when it was measured (session design: show an old count as old); an unknown count has no time', async () => {
    const rel = (c, extra) => ({ btih: hex(c), name: `[G] Show - 05 (${c})`, size: 100, nyaa: c.charCodeAt(0), source: ['nyaa', 'animetosho'], ...extra })
    const releases = [rel('1', { seeders: 7, scrapedAt: '2026-10-01T00:00:00Z' }), rel('2', { seeders: null, scrapedAt: '2026-10-01T00:00:00Z' })]
    world({ '/anime/anilist/70/5.json': { status: 200, body: { count: 2, releases } } })
    const got = await servedItems(T)
    assert.deepEqual(got.items.map((r) => [r.infoHash[0], r.seeders, r.seedersAt]), [['1', 7, '2026-10-01T00:00:00Z'], ['2', null, null]])
  })

  await ok('extensions (owner 2026-11-03): never beside the built-in source, either way; with it off their rows come unranked', async () => {
    const { canEnableSource, installedExtensionsMayRun, enabledInstalledExtensions } = await import('../common/modules/extensions/sourceConflict.js')
    const { extensionModalView } = await import('../common/modules/extensions/extensionResults.js')
    const fs = await import('node:fs')
    const on = { extensionsNew: { shiru: { enabled: true }, 'ext/one': { enabled: false } } }
    const both = { extensionsNew: { shiru: { enabled: true }, 'ext/one': { enabled: true } } }
    const off = { extensionsNew: { shiru: { enabled: false }, 'ext/one': { enabled: true } } }
    assert.equal(canEnableSource('ext/one', on).ok, false, 'an extension is refused while Shiru is on')
    assert.equal(canEnableSource('ext/one', on).blockedBy, 'shiru')
    assert.equal(canEnableSource('shiru', off).ok, false, 'and Shiru is refused while an extension is on')
    assert.equal(canEnableSource('shiru', { extensionsNew: { shiru: { enabled: false } } }).ok, true)
    assert.equal(canEnableSource('ext/one', off).ok, true)
    assert.deepEqual([installedExtensionsMayRun(on), installedExtensionsMayRun(both), installedExtensionsMayRun(off)], [false, false, true], 'a saved switch beside Shiru never runs')
    assert.deepEqual(enabledInstalledExtensions(both), ['ext/one'])
    // The handler reads the same rule before it asks any installed extension.
    const handlerSrc = fs.readFileSync(new URL('../common/modules/extensions/handler.js', import.meta.url), 'utf8')
    assert.match(handlerSrc, /const allExtensionKeys = type === 'torrent' && !installedExtensionsMayRun\(\) \? \[\]/)
    assert.ok(!/installedExtensionResults/.test(handlerSrc), 'nothing hands installed rows to AutoGrab')
    // The modal with Shiru off: rows as they came, duplicates merged, no crown.
    const rows = [{ title: '[B] Show - 05', hash: hex('b'), link: 'magnet:b', seeders: 1 }, { title: '[A] Show - 05', hash: hex('a'), link: 'magnet:a', seeders: 90 },
      { title: '[B] Show - 05', hash: hex('b'), link: 'magnet:b', seeders: 1 }]
    const list = extensionModalView(rows)
    assert.deepEqual(list.results.map((r) => [r.hash[0], r.type]), [['b', 'alt'], ['a', 'alt']], 'arrival order, never "best"')
    assert.deepEqual(list.privateResults, [])
    assert.equal(list.autoplay, list.results[0], 'autoplay takes the first row as it came')
  })

  await ok('the index lacks the episode: it is asked to judge it (POST /requests); no rows now, and no search of the app\'s own', async () => {
    const calls = world({ '/anime/anilist/70/4.json': { status: 200, body: { count: 1, releases: answerFile.episodes[5].releases } }, '/requests': { status: 202, body: { retryAfterSeconds: 90 } } })
    const got = await servedItems(T)
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual([got.via, got.items.length], ['index', 0])
    assert.ok(calls.index.includes('POST /requests'), 'the miss request fired')
    assert.deepEqual(calls.index.filter((c) => !c.startsWith('GET /anime/') && c !== 'POST /requests' && c !== 'GET /latest.json'), [], 'nothing else asked')
  })

  await ok('the index unreachable: the status says outage and nothing is listed (the server\'s error, never a local search)', async () => {
    world({ '/anime/anilist/70/5.json': 'throw' })
    const got = await servedItems(T)
    assert.deepEqual([got.via, got.indexStatus, got.items.length], ['index', 'outage', 0])
  })

  await ok('own Newznab indexers are gone (owner 2026-11-05: "drop it"); the ameNZB key still builds and keys its served NZB', async () => {
    const indexers = await import('../common/modules/seasonal/grab/usenetIndexers.js')
    const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')
    const { readFileSync } = await import('node:fs')
    const gone = ['userIndexers', 'userIndexerOf', 'INDEXER_PRESETS', 'normalizeIndexerBase', 'indexerStop', 'NEWZNAB_HOST', 'ANINZB_BASE', 'RETIRED_INDEXERS']
    for (const name of gone) assert.equal(name in indexers, false, `usenetIndexers.js exports no ${name}`)
    assert.equal('indexers' in DEFAULT_SEASONAL.usenet, false, 'no default list of own indexers')
    assert.equal(DEFAULT_SEASONAL.usenet.amenzbApiKey, '', 'the ameNZB key setting stays')
    const tab = readFileSync(new URL('../common/routes/seasonal/settings/SeasonalTab.svelte', import.meta.url), 'utf8')
    assert.doesNotMatch(tab, /usenet\.indexers|INDEXER_PRESETS|normalizeIndexerBase|Add indexer|Other \(Newznab\)/, 'no setting for own indexers')
    assert.match(tab, /amenzbApiKey: e\.currentTarget\.value\.trim\(\)/, 'the ameNZB key field stays')
    for (const rel of ['../common/modules/seasonal/defaults.js', '../common/modules/seasonal/types.js', '../electron/src/main/seasonal/newznab.js',
      '../electron/src/main/seasonal/ipc.js']) {
      assert.doesNotMatch(readFileSync(new URL(rel, import.meta.url), 'utf8'), /userIndexers|ANINZB_BASE|opts\.indexer\b|indexers:/, `${rel} keeps no own-indexer path`)
    }
    // ameNZB: the served post's link is built only with the user's key, and the key is added for ameNZB's host only.
    const usenet = { amenzbApiKey: ' key-1 ' }
    const url = indexers.servedNzbUrl({ indexer: 'amenzb', id: 'abc123' }, usenet)
    assert.equal(url, 'https://amenzb.moe/api?t=get&id=abc123')
    assert.deepEqual(indexers.nzbFetchAuth(url, usenet), { apikey: 'key-1' }, "the user's key, nothing else")
    assert.equal(indexers.keyedNzbUrl(url, 'key-1'), 'https://amenzb.moe/api?t=get&id=abc123&apikey=key-1')
    assert.deepEqual(indexers.indexerForUrl(url), { id: 'amenzb', base: 'https://amenzb.moe' })
    assert.equal(indexers.servedNzbUrl({ indexer: 'amenzb', id: 'abc123' }, {}), '', 'no key, no link')
    // A former own indexer: no link, no key, no budget, even with its old entry still in the settings object.
    const old = { amenzbApiKey: 'key-1', indexers: [{ preset: 'nzbfinder', baseUrl: 'https://nzbfinder.ws', apiKey: 'own', enabled: true }] }
    assert.equal(indexers.servedNzbUrl({ indexer: 'nzbfinder', id: '1' }, old), '')
    assert.deepEqual(indexers.nzbFetchAuth('https://nzbfinder.ws/api?t=get&id=1', old), {})
    assert.equal(indexers.keyedNzbUrl('https://nzbfinder.ws/api?t=get&id=1', 'own'), 'https://nzbfinder.ws/api?t=get&id=1', 'never keyed')
    assert.equal(indexers.indexerForUrl('https://nzbfinder.ws/api?t=get&id=1'), null)
    // The daily budget: ameNZB stops at 90 NZBs (of its 100); any other id is never counted.
    let state = null
    const budget = indexers.createIndexerBudget({ load: () => state, save: (next) => { state = next }, now: () => Date.parse('2026-11-05T12:00:00Z') })
    for (let i = 0; i < 90; i++) assert.equal(budget.take('amenzb', 'nzb'), true)
    assert.equal(budget.take('amenzb', 'nzb'), false, "stopped below ameNZB's cap")
    assert.equal(budget.take('custom:nzbfinder.ws', 'nzb'), true)
    assert.deepEqual(Object.keys(state.used), ['amenzb'], 'nothing counted for a former own indexer')
  })

  await ok('saved settings from before the removal load: the retired keys are dropped quietly, the rest kept', async () => {
    const ownIndexer = { preset: 'nzbfinder', baseUrl: 'https://nzbfinder.ws', apiKey: 'own', enabled: true }
    const usenet = { enabled: true, clientUrl: 'http://sab.test', amenzbApiKey: 'K', aninzb: true, aninzbApiKey: 'x', indexers: [ownIndexer] }
    const seasonal = { enabled: true, hostTimeoutMs: 9000, resolution: '720', usenet }
    const before = settings.value
    try {
      settings.value = { ...before, seasonal }
      const merged = ensureSeasonalSettings()
      assert.equal('hostTimeoutMs' in merged, false)
      // aniNZB (retired 2026-10-31) and the user's own Newznab indexers (owner 2026-11-05: "drop it").
      for (const key of ['aninzb', 'aninzbApiKey', 'indexers']) assert.equal(key in merged.usenet, false, key)
      assert.equal('indexers' in settings.value.seasonal.usenet, false, 'the saved indexers list is dropped too')
      // The user's ameNZB key stays (owner 2026-11-03, R15): it downloads an NZB the index names.
      assert.equal(merged.usenet.amenzbApiKey, 'K')
      assert.deepEqual([merged.resolution, merged.usenet.enabled, merged.usenet.clientUrl], ['720', true, 'http://sab.test'])
      assert.equal('hostTimeoutMs' in settings.value.seasonal, false, 'and saved without them')
    } finally {
      settings.value = before
    }
  })

  await ok('the trust setting says plainly what trusted means (owner 2026-11-06: "SeaDex is trusted (also make that clear in the trust settings)")', async () => {
    const { readFileSync } = await import('node:fs')
    const tab = readFileSync(new URL('../common/routes/seasonal/settings/SeasonalTab.svelte', import.meta.url), 'utf8')
    const card = /<SettingCard title="Trusted Releases" description="([^"]*)"/.exec(tab)?.[1] || ''
    assert.match(card, /Nyaa trusted uploader/, 'Nyaa\'s trusted uploaders')
    assert.match(card, /listed on SeaDex/, 'SeaDex releases')
    assert.match(card, /a group you add here/, 'the user\'s groups')
    assert.match(card, /matched only by the name in the release, so anyone can upload under it/, 'the name-match warning stays')
    assert.doesNotMatch(card, /\b(index|server|API|rank|flag|trustedBy|hash)\b/i, 'plain words')
    for (const rel of ['../common/modules/seasonal/defaults.js', '../common/modules/seasonal/types.js']) {
      assert.match(readFileSync(new URL(rel, import.meta.url), 'utf8'), /SeaDex is trusted/, `${rel} describes the three ways a release is trusted`)
    }
    assert.match(readFileSync(new URL('../common/modals/torrent/components/TorrentCard.svelte', import.meta.url), 'utf8'), /trustedBy === 'seadex' \? 'Listed on SeaDex'/,
      'the card says why a SeaDex release is trusted')
  })
} finally {
  connectReleaseIndex({ url: '' })
}

console.log(`shiru source selftest ok (${passed} checks)`)
process.exit(0)
