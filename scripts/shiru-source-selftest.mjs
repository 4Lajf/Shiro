// The built-in Shiru source (shiruSource.js) and AutoGrab's pool over the extension results (candidatePool.js): the release index
// first, the small fallback only when the index is down or has no rows, rows from installed extensions never trusted on their say-so.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/shiru-source-selftest.mjs
import assert from 'node:assert/strict'
import { SEASONAL } from '../common/modules/bridge.js'
import { connectReleaseIndex } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { fallbackNyaaQuery, sameEpisodeRows, shiruSourceEnabled, shiruSourceItems, SHIRU_SOURCE_KEY } from '../common/modules/extensions/shiruSource.js'
import { extensionPoolRow, searchCandidatePool } from '../common/modules/seasonal/grab/candidatePool.js'
import { createNyaaExistenceChecker, INDEX_EXISTENCE_MAX_AGE_S } from '../common/modules/seasonal/grab/nyaaExistence.js'
import { ensureSeasonalSettings } from '../common/modules/seasonal/settings.js'
import { settings } from '@/modules/settings.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'
import { judgeModalResults } from '../common/modules/seasonal/grab/modalJudge.js'
import { sortModalResults } from '../common/modules/seasonal/grab/modalList.js'
import { possiblyInaccurateBadge, possiblyInaccurateTone, possiblyInaccurateWhy, lastSeenDay, STALE_REASON } from '../common/modules/seasonal/grab/possiblyInaccurate.js'

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

const hex = (c) => c.repeat(40)
const T = { anilistId: 70, nextEpisode: 5, absoluteEpisode: 17, anidbEid: 9001, titles: ['Show', 'show'], rawSearchTitles: ['Show: The Tale.', 'Shou "Monogatari"'] }
const nyaaRow = (title, c) => ({ title, infoHash: hex(c), link: `https://nyaa.si/download/${c.charCodeAt(0)}.torrent`, guid: `https://nyaa.si/view/${c.charCodeAt(0)}`,
  host: 'nyaa', kind: 'torrent', seeders: 3, trusted: false, remake: false })

/** A scripted index (`routes[path]` -> { status, body } | 'throw') and a scripted main process. */
function world (routes) {
  const calls = { index: [], at: [], nyaa: [] }
  const fetch = async (url, init = {}) => {
    calls.index.push(`${init.method || 'GET'} ${new URL(url).pathname}`)
    const r = routes[new URL(url).pathname] ?? { status: 404, body: { error: 'not found' } }
    if (r === 'throw') throw new Error('connect ECONNREFUSED')
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
  }
  connectReleaseIndex({ url: 'http://index.test', fetch })
  SEASONAL.searchAnimetosho = async (opts) => { calls.at.push(opts); return { ok: true, items: [{ ...nyaaRow('[AT] Show - 05 (1080p)', 'e'), host: 'animetosho', episodeAddressed: true }] } }
  SEASONAL.searchNyaa = async (q, opts) => {
    calls.nyaa.push({ q, opts })
    return { ok: true, items: [nyaaRow('[G] Show - 05 (1080p)', 'a'), nyaaRow('[G] Show - 06 (1080p)', 'b'), nyaaRow('[H] Show (01-12) [BD]', 'c'), nyaaRow('[I] Show - 17 [720p]', 'd')] }
  }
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

  await ok('the fallback query: each spelling with the episode in the phrase, both numberings, no trailing punctuation or quotes', () => {
    assert.equal(fallbackNyaaQuery(T), '"Show: The Tale - 05"|"Show: The Tale - 17"|"Shou Monogatari - 05"|"Shou Monogatari - 17"')
    assert.equal(fallbackNyaaQuery({ ...T, rawSearchTitles: [], titles: [] }), '')
    assert.equal(fallbackNyaaQuery({ ...T, rawSearchTitles: ['ＡＢＣ'], titles: [] }), '', 'no Latin spelling, no query')
  })

  await ok('the fallback keeps only rows whose parsed episode is the one asked for (a range holding it counts)', async () => {
    const kept = await sameEpisodeRows([nyaaRow('[G] Show - 05 (1080p)', 'a'), nyaaRow('[G] Show - 06 (1080p)', 'b'), nyaaRow('[H] Show (01-12) [BD]', 'c'),
      nyaaRow('[I] Show - 17 [720p]', 'd')], T)
    assert.deepEqual(kept.map((r) => r.infoHash[0]), ['a', 'c', 'd'])
  })

  await ok('the index answered: its rows are the listing, and no fallback request is sent', async () => {
    const calls = world({ '/anime/anilist/70.json': { status: 200, body: answerFile } })
    const got = await shiruSourceItems(T)
    assert.equal(got.via, 'index')
    assert.deepEqual(got.items.map((r) => [r.infoHash[0], r.idLead, r.seeders, r.animetoshoListed, r.trusted]), [['f', undefined, 7, true, false]])
    assert.deepEqual([calls.at.length, calls.nyaa.length], [0, 0])
  })

  await ok('an index file row only Anime Tosho lists is a candidate: an Anime Tosho row, untrusted, no nyaa listing', async () => {
    const tosho = { btih: hex('7'), name: '[AT] Show - 05 (1080p)', size: 200, nyaa: null, atId: 712345, seeders: null, source: ['animetosho'] }
    world({ '/anime/anilist/70.json': { status: 200, body: { episodes: { 5: { count: 2, releases: [...answerFile.episodes[5].releases, tosho] } } } } })
    const got = await shiruSourceItems(T)
    const row = got.items.find((r) => r.infoHash === hex('7'))
    assert.deepEqual([row.host, row.link, row.animetoshoListed, row.trusted, row.nyaaUrl, row.seeders, row.idLead],
      ['animetosho', `magnet:?xt=urn:btih:${hex('7')}`, true, false, undefined, null, undefined])
    const pool = await searchCandidatePool(T, { groups: [] }, { sources: { own: async () => got, installed: async () => [], ownEnabled: () => true } })
    assert.ok(pool.items.some((r) => r.infoHash === hex('7') && r.trusted === false), 'it reaches the pool AutoGrab ranks')
  })

  await ok('Nyaa\'s trusted flag from the index: only `nyaaTrusted: true` on a nyaa listing is trusted; false, null and absent fail closed', async () => {
    const rel = (c, extra) => ({ btih: hex(c), name: `[G] Show - 05 (${c})`, size: 100, nyaa: c.charCodeAt(0), seeders: 1, source: ['nyaa', 'animetosho'], ...extra })
    const releases = [rel('1', { nyaaTrusted: true }), rel('2', { nyaaTrusted: false }), rel('3', { nyaaTrusted: null }), rel('4', {}),
      { ...rel('5', { nyaaTrusted: true }), nyaa: null, atId: 99 }]
    world({ '/anime/anilist/70.json': { status: 200, body: { episodes: { 5: { count: releases.length, releases } } } } })
    const got = await shiruSourceItems(T)
    assert.deepEqual(got.items.map((r) => [r.infoHash[0], r.trusted]), [['1', true], ['2', false], ['3', false], ['4', false], ['5', false]])
  })

  await ok('stale rows (owner 2026-11-03): never in AutoGrab\'s pool, first in Possibly inaccurate with a Stale chip and its last sighting', async () => {
    const live = { btih: hex('1'), name: '[G] Show - 05 (1080p)', size: 100, nyaa: 11, seeders: 7, source: ['nyaa', 'animetosho'] }
    // A stale row in `releases[]` too (fail safe): still never a candidate.
    const strayStale = { btih: hex('2'), name: '[J] Show - 05 (1080p)', size: 100, nyaa: 12, seeders: 40, source: ['nyaa'], stale: true }
    const stale = { btih: hex('3'), name: '[K] Show - 05 (1080p)', size: 300, nyaa: 13, seeders: 2, stale: true, lastSeenAt: '2026-10-12T04:00:00Z' }
    const nameOnly = { btih: hex('4'), name: '[L] Show - 05', size: 50, nyaa: 14 }
    world({ '/anime/anilist/70.json': { status: 200, body: { episodes: { 5: { count: 2, releases: [live, strayStale], possiblyInaccurate: [nameOnly, stale] } } } } })
    const got = await shiruSourceItems(T)
    assert.deepEqual(got.items.map((r) => r.infoHash[0]), ['1'], 'only the live row is a candidate')
    const pool = await searchCandidatePool(T, { groups: [] }, { sources: { own: async () => got, installed: async () => [], ownEnabled: () => true } })
    assert.ok(!pool.items.some((r) => [hex('2'), hex('3')].includes(r.infoHash)), 'AutoGrab never sees a stale row')
    // The modal: the walk refused another release for lack of proof, so the section holds two rows; the stale one leads.
    const walkRecord = { infoHash: hex('5'), title: '[M] Show - 05 (1080p)', reason: 'files_unproven', size: 200, seeders: 3, seenAt: '2026-11-01T00:00:00Z' }
    const rows = await judgeModalResults([], { ...T, title: 'Show' }, { ...DEFAULT_SEASONAL }, { unproven: [walkRecord] })
    const staleRow = rows.find((r) => r.hash === hex('3'))
    assert.deepEqual([staleRow?.possibleMatch, staleRow?.rejectReason, staleRow?.lastSeenAt, staleRow?.title], [true, STALE_REASON, '2026-10-12T04:00:00Z', stale.name])
    assert.equal(staleRow?.dateKnown, false, 'no upload date: the card shows a dash, never an invented "now"')
    assert.equal(rows.find((r) => r.hash === hex('5'))?.dateKnown, false, 'a walk record has no date either')
    const list = sortModalResults(rows, 'best', true, '', { id: 70, episodes: 12 }, null, {})
    assert.deepEqual(list.possibleResults.map((r) => r.hash[0]), ['3', '5'], 'Stale first, then the rest')
    assert.ok(!list.results.some((r) => r.hash === hex('3')), 'never in the ranked list')
    assert.deepEqual([possiblyInaccurateBadge(STALE_REASON), possiblyInaccurateTone(STALE_REASON), possiblyInaccurateTone('files_unproven')], ['Stale', 'chip-bad', 'chip-warn'])
    assert.equal(possiblyInaccurateWhy(STALE_REASON, [], staleRow), `Not seen since ${lastSeenDay('2026-10-12T04:00:00Z')}`)
    assert.equal(lastSeenDay('2026-10-12T04:00:00Z', new Date('2026-11-03T00:00:00Z')), '12 Oct')
    assert.equal(lastSeenDay('2025-10-12T04:00:00Z', new Date('2026-11-03T00:00:00Z')), '12 Oct 2025')
    assert.equal(possiblyInaccurateWhy(STALE_REASON, [], {}), '', 'no date, no hover')
  })

  await ok('private-tracker-only releases (owner 2026-11-03): their own section, the tracker\'s domain only, never downloadable, never AutoGrab', async () => {
    const { trackerDomain } = await import('../common/modules/seasonal/grab/privateReleases.js')
    assert.equal(trackerDomain('https://tracker.bakabt.me:2710/announce?passkey=SECRET'), 'bakabt.me')
    assert.equal(trackerDomain('bakabt.me'), 'bakabt.me')
    assert.equal(trackerDomain('udp://user:pw@tracker.example.co.uk:80/announce'), 'example.co.uk')
    assert.equal(trackerDomain('not a host'), '')
    const live = { btih: hex('1'), name: '[G] Show - 05 (1080p)', size: 100, nyaa: 11, seeders: 7, source: ['nyaa', 'animetosho'] }
    // The served shape (index master src/live/answer-detail.mjs privateRow, under episodes[n].answer).
    const priv = { key: `private:${hex('6')}`, hash: hex('6'), title: '[Kametsu] Show - 05 (BD 1080p)', size: 900, trackerHosts: ['tracker.bakabt.me'], private: true }
    const noTracker = { key: `private:${hex('7')}`, hash: hex('7'), title: '[X] Show - 05', size: 1, trackerHosts: [], private: true }
    world({ '/anime/anilist/70.json': { status: 200, body: { episodes: { 5: { count: 1, releases: [live], answer: { privatelyAvailable: [priv, noTracker] } } } } } })
    const got = await shiruSourceItems(T)
    assert.deepEqual(got.items.map((r) => r.infoHash[0]), ['1'], 'never a candidate')
    const rows = await judgeModalResults([], { ...T, title: 'Show' }, { ...DEFAULT_SEASONAL }, {})
    const row = rows.find((r) => r.hash === hex('6'))
    assert.deepEqual([row?.privateTracker, row?.host, row?.link, row?.nzbUrl, row?.trusted], ['bakabt.me', 'bakabt.me', '', undefined, false])
    assert.ok(!rows.some((r) => r.hash === hex('7')), 'a row with no tracker domain is left out')
    assert.ok(!/passkey|announce|SECRET/.test(JSON.stringify(rows)), 'no announce URL or passkey reaches the modal')
    const list = sortModalResults(rows, 'best', true, '', { id: 70, episodes: 12 }, null, {})
    assert.deepEqual(list.privateResults.map((r) => r.hash[0]), ['6'])
    for (const key of ['results', 'usenetResults', 'deadResults', 'unmeasuredResults', 'foreignResults', 'possibleResults']) {
      assert.ok(!list[key].some((r) => r.hash === hex('6')), `not in ${key}`)
    }
    // No private row in the pool: the section is absent.
    assert.deepEqual(sortModalResults([], 'best', true, '', null, null, {}).privateResults, [])
  })

  await ok('index-served Usenet posts (port audit 6 U9): kept by identity, no link served, the user\'s key builds the link at fetch time', async () => {
    const { releaseIndexSearchRows } = await import('../common/modules/seasonal/grab/releaseIndexSearch.js')
    const { servedNzbUrl } = await import('../common/modules/seasonal/grab/usenetIndexers.js')
    const live = { btih: hex('1'), name: '[G] Show - 05 (1080p)', size: 100, nyaa: 11, seeders: 7, source: ['nyaa'] }
    const post = { btih: null, name: '[G] Show - 05 (1080p) [NZB]', size: 120, source: ['amenzb'], nzb: { indexer: 'amenzb', id: 'abc123', guid: 'g' }, files: [{ name: 'a.mkv' }] }
    const bad = { btih: null, name: 'x', nzb: { indexer: 'amenzb', id: '../../etc' } }
    world({ '/anime/anilist/70.json': { status: 200, body: { episodes: { 5: { count: 3, releases: [live, post, bad] } } } } })
    await shiruSourceItems(T)
    const rows = releaseIndexSearchRows(T)
    const nzbRow = rows.find((r) => r.kind === 'nzb')
    assert.deepEqual([nzbRow?.guid, nzbRow?.host, nzbRow?.nzbUrl, nzbRow?.link, nzbRow?.nzb], ['nzb:amenzb:abc123', 'amenzb', '', '', { indexer: 'amenzb', id: 'abc123' }])
    assert.equal(rows.filter((r) => r.kind === 'nzb').length, 1, 'a post id that is not a plain id is dropped')
    assert.ok(rows.some((r) => r.infoHash === hex('1')), 'torrent rows unchanged')
    assert.equal(servedNzbUrl(nzbRow.nzb, { indexers: [], amenzbApiKey: '' }), '', 'no key, no link')
    assert.match(servedNzbUrl(nzbRow.nzb, { amenzbApiKey: 'k' }), /\/api\?t=get&id=abc123$/, 'the key is added by the fetch, never in the link')
    // N11 (coordinator ruling 2026-11-04): the fetch and the outcome report (electron newznab.js reportNzbDownload) use the user's own
    // key; the app never calls the server's /usenet/nzb routes (the server's key is never used for users' downloads).
    const { nzbFetchAuth } = await import('../common/modules/seasonal/grab/usenetIndexers.js')
    const { readFileSync } = await import('node:fs')
    assert.equal(nzbFetchAuth(servedNzbUrl(nzbRow.nzb, { amenzbApiKey: 'k' }), { amenzbApiKey: 'k' }).apikey, 'k', 'the user\'s key fetches and reports it')
    const appSources = ['../common/modules/seasonal/grab/enqueue.js', '../common/modals/torrent/components/TorrentResults.svelte', '../common/modules/seasonal/grab/releaseIndexClient.js']
    for (const rel of appSources) assert.doesNotMatch(readFileSync(new URL(rel, import.meta.url), 'utf8'), /usenet\/nzb/, `${rel} calls no server NZB route`)
  })

  await ok('home feed (owner 2026-11-03: "Take from the server API - remove"): the server\'s events, one card per episode, newest first; no RSS search left', async () => {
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
    const fs = await import('node:fs')
    assert.match(fs.readFileSync(new URL('../common/modules/releaseFeed.js', import.meta.url), 'utf8'), /RELEASE_FEED_TITLE = 'New Releases'/)
    assert.equal(fs.existsSync(new URL('../common/modules/rss.js', import.meta.url)), false, 'the RSS module is gone')
    const sectionsSrc = fs.readFileSync(new URL('../common/modules/sections.js', import.meta.url), 'utf8')
    assert.ok(!/RSSManager|rssFeedsNew|getMediaForRSS\(page, perPage, url\)/.test(sectionsSrc), 'the home sections no longer read user RSS feeds')
  })

  await ok('the index count carries when it was measured (owner 2026-11-02: show an old count as old); an unknown count has no time', async () => {
    const rel = (c, extra) => ({ btih: hex(c), name: `[G] Show - 05 (${c})`, size: 100, nyaa: c.charCodeAt(0), source: ['nyaa', 'animetosho'], ...extra })
    world({ '/anime/anilist/70.json': { status: 200, body: { episodes: { 5: { count: 2, releases: [
      rel('1', { seeders: 7, scrapedAt: '2026-10-01T00:00:00Z' }), rel('2', { seeders: null, scrapedAt: '2026-10-01T00:00:00Z' })] } } } } })
    const got = await shiruSourceItems(T)
    assert.deepEqual(got.items.map((r) => [r.infoHash[0], r.seeders, r.seedersAt]), [['1', 7, '2026-10-01T00:00:00Z'], ['2', null, null]])
    const rows = await judgeModalResults(got.items, { ...T, title: 'Show' }, { ...DEFAULT_SEASONAL }, {})
    assert.equal(rows.find((r) => r.hash === hex('1'))?.seedersAt, '2026-10-01T00:00:00Z')
  })

  await ok('extensions (owner 2026-11-03): never beside the built-in source, either way; with it off their rows come unranked and AutoGrab never takes them', async () => {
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
    // AutoGrab: the built-in source only; off, nothing.
    let asked = 0
    const offPool = await searchCandidatePool(T, { groups: [] }, { sources: { own: async () => { asked++; return { items: [], via: 'index', failures: [] } }, ownEnabled: () => false } })
    assert.deepEqual([asked, offPool.items.length, offPool.debug.extensionRows], [0, 0, 0])
    // The modal with Shiru off: rows as they came, duplicates merged, no crown.
    const rows = [{ title: '[B] Show - 05', hash: hex('b'), link: 'magnet:b', seeders: 1 }, { title: '[A] Show - 05', hash: hex('a'), link: 'magnet:a', seeders: 90 },
      { title: '[B] Show - 05', hash: hex('b'), link: 'magnet:b', seeders: 1 }]
    const list = extensionModalView(rows)
    assert.deepEqual(list.results.map((r) => [r.hash[0], r.type]), [['b', 'alt'], ['a', 'alt']], 'arrival order, never "best"')
    assert.deepEqual(list.privateResults, [])
    assert.equal(list.autoplay, list.results[0], 'autoplay takes the first row as it came')
  })

  await ok('the index lacks the episode: it is asked to judge it (POST /requests), and the fallback answers now', async () => {
    const calls = world({ '/anime/anilist/70.json': { status: 200, body: { episodes: { 4: { count: 1, releases: answerFile.episodes[5].releases } } } }, '/requests': { status: 202, body: { retryAfterSeconds: 90 } } })
    const got = await shiruSourceItems(T)
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(got.via, 'fallback')
    assert.equal(got.indexStatus, 'empty')
    assert.ok(calls.index.includes('POST /requests'), 'the miss request fired')
    assert.deepEqual(calls.at.map((o) => o.eid), [9001], 'Anime Tosho by the episode id')
    assert.equal(calls.nyaa.length, 1, 'one Nyaa search')
    assert.equal(calls.nyaa[0].opts.domain, 'nyaa.si')
    assert.deepEqual(got.items.map((r) => r.infoHash[0]).sort(), ['a', 'c', 'd', 'e'])
  })

  await ok('the index unreachable: the fallback answers, and the status says outage', async () => {
    const calls = world({ '/anime/anilist/70.json': 'throw' })
    const got = await shiruSourceItems(T)
    assert.equal(got.via, 'fallback')
    assert.equal(got.indexStatus, 'outage')
    assert.equal(calls.nyaa.length, 1)
  })

  await ok('an installed extension\'s row is untrusted and unremade whatever it says; unknown counts stay null', () => {
    const row = extensionPoolRow({ title: '[X] Show - 05', link: 'magnet:?xt=urn:btih:' + hex('9'), hash: hex('9').toUpperCase(), seeders: 4, leechers: undefined,
      downloads: -1, size: 0, date: '2026-11-01T00:00:00Z', trusted: true, remake: true }, 'ext/one')
    assert.deepEqual([row.trusted, row.remake, row.seeders, row.leechers, row.downloads, row.size, row.host, row.infoHash], [false, false, 4, null, null, '', 'extension:ext/one', hex('9')])
    assert.equal(extensionPoolRow({ title: 'no hash', hash: 'nope' }, 'ext/one'), null)
  })

  await ok('the deletion check takes the index\'s fresh check of the same listing, and asks nyaa itself otherwise', async () => {
    const now = Date.parse('2026-11-03T01:00:00Z')
    const item = { infoHash: hex('a'), nyaaUrl: 'https://nyaa.si/view/11', guid: 'https://nyaa.si/view/11', link: 'https://nyaa.si/download/11.torrent', kind: 'torrent', host: 'nyaa' }
    const run = async (answer) => {
      const asked = []
      const check = createNyaaExistenceChecker({ request: async (url) => { asked.push(url); return { status: 200 } }, now: () => now,
        indexExistence: async () => answer })
      return { receipt: await check(item), asked: asked.length }
    }
    const fresh = new Date(now - 60_000).toISOString()
    const present = await run({ btih: hex('a'), nyaa: 11, status: 'present', checkedAt: fresh, rechecked: false })
    assert.deepEqual([present.receipt.verdict, present.receipt.vouchedBy, present.asked], ['exists', 'release-index', 0])
    const deleted = await run({ btih: hex('a'), nyaa: 11, status: 'deleted', checkedAt: fresh, rechecked: false })
    assert.deepEqual([deleted.receipt.verdict, deleted.asked], ['deleted', 0])
    for (const [why, answer] of [
      ['stale', { btih: hex('a'), nyaa: 11, status: 'present', checkedAt: fresh, stale: true, queued: true }],
      ['too old', { btih: hex('a'), nyaa: 11, status: 'present', checkedAt: new Date(now - (INDEX_EXISTENCE_MAX_AGE_S + 1) * 1000).toISOString() }],
      ['never checked', { btih: hex('a'), nyaa: 11, status: null, checkedAt: null, stale: true, queued: true }],
      ['another listing', { btih: hex('a'), nyaa: 12, status: 'present', checkedAt: fresh }],
      ['not served / unreachable', null]
    ]) {
      const r = await run(answer)
      assert.deepEqual([r.receipt.vouchedBy, r.asked, r.receipt.verdict], [undefined, 1, 'exists'], why)
    }
  })

  await ok('saved settings from before the removal load: the retired keys are dropped quietly, the rest kept', async () => {
    const before = settings.value
    try {
      settings.value = { ...before, seasonal: { enabled: true, hostTimeoutMs: 9000, resolution: '720',
        usenet: { enabled: true, clientUrl: 'http://sab.test', amenzbApiKey: 'K', aninzb: true, aninzbApiKey: 'x', indexers: [{ name: 'X' }] } } }
      const merged = ensureSeasonalSettings()
      assert.equal('hostTimeoutMs' in merged, false)
      for (const key of ['aninzb', 'aninzbApiKey']) assert.equal(key in merged.usenet, false, key)
      // The user's own indexer keys stay (owner 2026-11-03, R15): they download an NZB the index names.
      assert.deepEqual([merged.usenet.amenzbApiKey, merged.usenet.indexers], ['K', [{ name: 'X' }]])
      assert.deepEqual([merged.resolution, merged.usenet.enabled, merged.usenet.clientUrl], ['720', true, 'http://sab.test'])
      assert.equal('hostTimeoutMs' in settings.value.seasonal, false, 'and saved without them')
    } finally {
      settings.value = before
    }
  })

  await ok('AutoGrab: a source that failed is noted and counts as no rows; the pick never waits for it (owner 2026-11-01)', async () => {
    const failed = { items: [nyaaRow('[AT] Show - 05', 'e')], via: 'fallback', indexStatus: 'outage', failures: [{ host: 'nyaa', role: 'fallback', error: 'HTTP 503' }], toshoRows: 1 }
    const now = Date.parse('2026-11-02T12:00:00Z')
    const sources = { own: async () => failed, ownEnabled: () => true }
    // A fresh episode as much as an older one: the pool is picked from what answered, and the outage is kept for the log.
    for (const airedAt of [now - 3_600_000, now - 72 * 3_600_000]) {
      const found = await searchCandidatePool({ ...T, airedAt }, { groups: [] }, { sources, now })
      assert.equal(found.reason === 'nyaa_unavailable', false, 'never deferred')
      assert.deepEqual(found.outages, [{ host: 'nyaa', role: 'fallback', error: 'HTTP 503' }])
      assert.deepEqual(found.items.map((r) => r.infoHash[0]), ['e'], 'the rows that answered stay in the pool')
    }
    // Turned off: only the installed extensions are asked.
    let asked = 0
    const off = await searchCandidatePool(T, { groups: [] }, { sources: { own: async () => { asked++; return failed }, ownEnabled: () => false }, now })
    assert.equal(asked, 0)
    assert.deepEqual(off.items, [])
    assert.equal(off.debug.shiru.off, true)
  })
} finally {
  connectReleaseIndex({ url: '' })
}

console.log(`shiru source selftest ok (${passed} checks)`)
process.exit(0)
