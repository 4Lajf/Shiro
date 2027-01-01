// Selftest for neutral local ranking over structured release lists returned by installed extensions (`source.list(query)`).
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/extensions/extensionList.selftest.mjs
import assert from 'node:assert/strict'
import {
  isListFilePayload,
  isRankResponsePayload,
  isStructuredListPayload,
  hashesMissingSeeders,
  hashesWithOldCounts,
  rankExtensionList,
  listSettingsKey,
  chooseExtensionListDownload
} from './extensionList.js'
import { rankPrefsFor } from '../seasonal/grab/rankPrefs.js'
import { playRelease, createCountdown, createDownloadCounts, createPresses, createReleaseFilter, namesOneEpisode, rowsNotListed, unairedEpisode, withoutWrongFirst } from '../../modals/torrent/releaseWindow.js'

// "Hasn't aired yet" goes by the clock: a show's data can be from before its next episode came out.
{
  const now = Date.UTC(2027, 0, 1)
  const show = (episode, hours) => ({ nextAiringEpisode: { episode, airingAt: now / 1000 + hours * 3600 } })
  const o = { aired: 4, isSeries: true, now }
  assert.deepEqual(unairedEpisode(show(5, 2), 5, o), { what: 'Episode 5', at: now + 7_200_000 })
  assert.equal(unairedEpisode(show(5, -2), 5, o), null, 'it aired two hours ago')
  assert.deepEqual(unairedEpisode(show(5, -2), 6, o), { what: 'Episode 6', at: null }, 'the one after it: no day is known')
  assert.equal(unairedEpisode(show(5, 2), 4, o), null)
  assert.deepEqual(unairedEpisode({}, 1, { aired: 0, isSeries: false, now }), { what: null, at: null })
  assert.equal(unairedEpisode(show(5, -24 * 8), 7, o), null, 'data of weeks ago says nothing')
  assert.equal(unairedEpisode({ status: 'RELEASING' }, 5, o), null, 'no count and no schedule: nobody knows')
  assert.deepEqual(unairedEpisode(show(5, 2), 5, { ...o, nameOf: (count) => count - 1 }), { what: 'Episode 4', at: now + 7_200_000 }, 'a show that starts at 0')
}

const HEX = (c) => c.repeat(40)

// Minimal valid `.list.json` v2 payload (matching listOrderRules.js / orderedList.js schema).
function sampleListFile () {
  const h1 = HEX('a')
  const h2 = HEX('b')
  const h3 = HEX('c')
  return {
    v: 2,
    anilistId: 154587,
    episode: 1,
    builtAt: '2026-11-25T00:00:00Z',
    releases: [
      {
        key: `torrent:${h1}`,
        hash: h1,
        kind: 'torrent',
        title: '[GroupA] Sample Show - 01 (1080p) [11111111].mkv',
        link: `magnet:?xt=urn:btih:${h1}`,
        size: 1_400_000_000,
        seeders: 45,
        downloads: 500,
        uploaded: '2026-11-20T12:00:00Z',
        group: 'GroupA',
        groupName: 'GroupA',
        displayName: '[GroupA] Sample Show - 01 (1080p)',
        trusted: true,
        seadex: false,
        seadexBest: false,
        adult: false,
        episodesCovered: 1,
        section: 'recommended',
        ladderSection: 'simulcast'
      },
      {
        key: `torrent:${h2}`,
        hash: h2,
        kind: 'torrent',
        title: '[GroupB] Sample Show - 01 (720p) [22222222].mkv',
        link: `magnet:?xt=urn:btih:${h2}`,
        size: 700_000_000,
        seeders: null,
        downloads: 120,
        uploaded: '2026-11-20T12:05:00Z',
        group: 'GroupB',
        groupName: 'GroupB',
        displayName: '[GroupB] Sample Show - 01 (720p)',
        trusted: true,
        seadex: false,
        seadexBest: false,
        adult: false,
        episodesCovered: 1,
        section: 'recommended',
        ladderSection: 'simulcast'
      },
      {
        key: `torrent:${h3}`,
        hash: h3,
        kind: 'torrent',
        title: '[AdultGrp] Sample Show - 01 (1080p) [33333333].mkv',
        link: `magnet:?xt=urn:btih:${h3}`,
        size: 1_200_000_000,
        seeders: 20,
        uploaded: '2026-11-20T12:10:00Z',
        group: 'AdultGrp',
        groupName: 'AdultGrp',
        displayName: '[AdultGrp] Sample Show - 01 (1080p)',
        trusted: false,
        adult: true,
        episodesCovered: 1,
        section: 'recommended',
        ladderSection: 'recent'
      }
    ],
    facts: {},
    proofs: {},
    judgements: {},
    downloadRows: [
      {
        key: `torrent:${h1}`,
        btih: h1,
        kind: 'torrent',
        name: '[GroupA] Sample Show - 01 (1080p) [11111111].mkv',
        size: 1_400_000_000,
        seeders: 45,
        trusted: true,
        adult: false,
        resolution: '1080',
        group: 'GroupA',
        verified: true
      },
      {
        key: `torrent:${h2}`,
        btih: h2,
        kind: 'torrent',
        name: '[GroupB] Sample Show - 01 (720p) [22222222].mkv',
        size: 700_000_000,
        seeders: 12,
        trusted: true,
        adult: false,
        resolution: '720',
        group: 'GroupB',
        verified: true
      }
    ]
  }
}

// 1. Payload type detection
assert.equal(isListFilePayload(sampleListFile()), true)
assert.equal(isRankResponsePayload(sampleListFile()), false)
assert.equal(isStructuredListPayload(sampleListFile()), true)
assert.equal(isRankResponsePayload({ sections: { recommended: [] } }), true)
assert.equal(isStructuredListPayload({ sections: { recommended: [] } }), true)
assert.equal(isStructuredListPayload(null), false)
assert.equal(isStructuredListPayload([]), false)
assert.equal(isStructuredListPayload({ v: 1, releases: [] }), false)

// 2. Collecting hashes missing seeders (for native TORRENT.scrape)
{
  // A list made more than a day ago: its first counts are made again, and take the place of the old ones in both forms.
  const made = Date.parse('2026-11-25T00:00:00Z')
  const o = { anilistId: 154587, episode: 1, now: made + 30 * 86400_000 }
  const list = sampleListFile()
  assert.deepEqual(hashesWithOldCounts(list, o), [HEX('a')])
  assert.deepEqual(hashesWithOldCounts(list, { ...o, now: made + 3600_000 }), [], 'not of a new one')
  assert.deepEqual(hashesWithOldCounts({ ...list, builtAt: undefined }, o), [], 'nor of one that does not say')
  const checks = (seeders) => ({ [HEX('a')]: { seeders, at: o.now, isRecount: true } })
  const rowOf = (view) => view.rawResults.find((row) => row.hash === HEX('a'))
  assert.equal(rowOf(rankExtensionList(list, { ...o, checks: checks(3) }).view).seeders, 3)
  const gone = rankExtensionList(list, { ...o, checks: checks(0) }).view
  assert.equal(gone.results.some((row) => row.hash === HEX('a')), false)
  assert.equal(list.releases[0].seeders, 45, 'the list itself stays as it came')
  const row = (c, seeders) => ({ key: c, hash: HEX(c), kind: 'torrent', title: c, seeders })
  const ranked = { builtAt: list.builtAt, autoplay: 'a', sections: { recommended: [row('a', 45), row('d', 9)], unseeded: [], raw: [row('a', 45), row('d', 9)] } }
  const { view } = rankExtensionList(ranked, { ...o, checks: checks(0) })
  assert.deepEqual([view.results.map((r) => r.key), view.deadResults.map((r) => r.key), view.autoplay?.key], [['d'], ['a'], 'd'])

  // The same for one that brings its order along, made for just these settings: that order is of the old counts.
  const { lastUsed, lastSelected, excludeHashes, userInitiated, ...profile } = rankPrefsFor({ anilistId: o.anilistId, seasonal: {}, app: {} })
  const release = (c, group, seeders) => ({ ...list.releases[0], key: c, hash: HEX(c), title: `[${group}] Sample Show - 01 (1080p).mkv`, group, groupName: group, seeders })
  const releases = [release('a', 'GroupA', 45), release('d', 'GroupD', 9), { ...release('e', 'GroupE', 5), key: 'secret' }]
  const proof = { verification: { verdict: 'verified' }, files: ['Sample Show - 01.mkv'] }
  const ready = {
    ...list, releases, downloadRows: releases.slice(0, 2), facts: {}, proofs: { [`${HEX('a')}|1`]: proof, [`${HEX('d')}|1`]: proof }, profile,
    default: { sections: { recommended: [0, 1], usenet: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], private: [2] }, rows: {}, pickIndex: 0, autoplayIndex: 0, pick: { btih: HEX('a'), pass: true } }
  }
  const shown = (c) => { const { view } = rankExtensionList(ready, { ...o, checks: c }); return [view.results[0]?.hash[0], view.autoplay?.hash[0], view.results.some((r) => r.seeders === 0)] }
  assert.deepEqual([shown({}), shown(checks(0))], [['a', 'a', false], ['d', 'd', false]])
  const taken = (c) => { const { sections, autoplay } = chooseExtensionListDownload(ready, { ...o, seederChecks: c }); return sections.recommended.find((r) => r.key === autoplay)?.hash ?? sections.recommended[0].hash }
  assert.deepEqual([taken({}), taken(checks(0))], [HEX('a'), HEX('d')], 'nor is it downloaded by itself')
}
assert.deepEqual(hashesMissingSeeders(sampleListFile()), [HEX('b')], 'only torrent rows with null/missing seeders are collected')
assert.deepEqual(hashesMissingSeeders({
  sections: {
    recommended: [
      { hash: HEX('d'), kind: 'torrent', seeders: null },
      { hash: HEX('e'), kind: 'nzb', seeders: null },
      { hash: HEX('f'), kind: 'torrent', seeders: 5 }
    ]
  }
}), [HEX('d')], 'skips NZBs and already-counted torrents in RankResponse')

// 3. Ranking a pre-sectioned RankResponse (including adult filtering & seeder checks)
{
  const h1 = HEX('1')
  const h2 = HEX('2')
  const res = rankExtensionList({
    sections: {
      recommended: [
        { key: `torrent:${h1}`, hash: h1, kind: 'torrent', title: '[Sub] Show - 01 (1080p)', link: `magnet:?xt=urn:btih:${h1}`, seeders: null, adult: false },
        { key: `torrent:${h2}`, hash: h2, kind: 'torrent', title: '[Adult] Show - 01 (1080p)', link: `magnet:?xt=urn:btih:${h2}`, seeders: 10, adult: true }
      ],
      raw: [
        { key: `torrent:${h1}`, hash: h1, kind: 'torrent', title: '[Sub] Show - 01 (1080p)', link: `magnet:?xt=urn:btih:${h1}`, seeders: null, adult: false }
      ]
    },
    autoplay: `torrent:${h1}`
  }, {
    anilistId: 154587,
    episode: 1,
    app: { adult: 'none' },
    checks: { [h1]: { seeders: 18, at: Date.now() } }
  })
  assert.equal(res?.status, 'ok')
  assert.equal(res?.source, 'extension-rank')
  assert.equal(res?.view?.results?.length, 1, 'adult row is filtered when adult=none')
  assert.equal(res?.view?.results?.[0]?.seeders, 18, 'native TORRENT.scrape seeder checks apply to unmeasured rows')
  assert.equal(res?.view?.autoplay?.hash, h1, 'autoplay resolves by key')
}

// 4. Invalid payloads return null cleanly
assert.equal(rankExtensionList(null, { anilistId: 1, episode: 1 }), null)
assert.equal(chooseExtensionListDownload({ sections: { recommended: [] } }, { anilistId: 1, episode: 1 }), null)

// 5. Asking the installed sources (handler.js), with a stand-in for the manager that runs them: one that is down is a source that
// did not answer, never no source; and what one part of a source found stands when another part failed.
{
  const { register } = await import('node:module')
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    '/common/modules/settings.js': stub('export const settings = globalThis.__h.settings'),
    '/common/modules/util.js': stub('export const sleep = async () => {}; export const isValidNumber = Number.isFinite'),
    '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { title: () => "Show" }'),
    '/common/modules/anime/anime.js': stub('export const getMediaMaxEp = () => 12'),
    '/common/modules/anime/aniIds.js': stub('export const resolveAniMappings = async () => ({})'),
    '/common/components/MediaHandler.svelte': stub('export const checkForZero = async () => false'),
    '/common/modules/networking.js': stub('export const status = { value: "online" }'),
    '/common/modules/support.js': stub('export const SUPPORTS = {}'),
    '/common/modules/bridge.js': stub('export const TORRENT = { scrape: async () => [] }'),
    '/common/modules/cache.js': stub('export const caches = { EXTENSIONS: "e" }; export const cache = { getEntry: () => globalThis.__h.sources }'),
    '/common/modules/extensions/manager.js': stub('export const extensionManager = globalThis.__h.manager'),
    '/common/modules/extensions/sourceConflict.js': stub('export const installedExtensionsMayRun = () => true'),
    '/common/modules/extensions/extensionResults.js': stub('export const parseExtensionResults = async (rows) => rows')
  }
  register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier.startsWith('@/')) for (const [suffix, url] of Object.entries(stubs)) if (suffix === '/common/' + specifier.slice(2)) return { shortCircuit: true, url }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))
  const active = {}
  const inactive = {}
  const rechecked = []
  const h = globalThis.__h = {
    sources: { a: { id: 'a', name: 'Source A' } },
    settings: { value: { adult: 'none', extensionsNew: { a: { enabled: true }, b: { enabled: true } } } },
    manager: {
      whenReady: { promise: Promise.resolve(true) },
      inactiveWorkers: { value: inactive },
      whenExtensionReady: async (key) => active[key] || null,
      validateExtension: async (key) => { rechecked.push(key) }
    }
  }
  const { getExtensionListResults, hasEnabledListExtension, getTorrentResults } = await import('./handler.js')
  const ask = (episode = 1) => getExtensionListResults({ media: { id: 7, title: {} }, episode })
  const loaded = (hasList, more = {}) => ({ hasBadModule: async () => false, hasList: async () => hasList, ...more })

  // Its site could not be reached at the start: asked for twelve episodes, it is checked again once.
  inactive.a = loaded(true)
  for (let ep = 1; ep <= 12; ep++) {
    const res = await ask(ep)
    assert.deepEqual([res.hasListSource, res.list, res.errors.map((e) => e.message)], [true, null, ['Source Source A is currently unavailable']])
  }
  assert.equal(await hasEnabledListExtension(), true, 'it is there, only down')
  assert.deepEqual(rechecked, ['a'], 'not once per episode')
  // Its code never loaded: not known to have no list, so still a source that did not answer.
  delete inactive.a
  assert.equal((await ask()).hasListSource, true)
  // Known to have no list, or switched off: no source for this.
  inactive.a = loaded(false)
  assert.deepEqual([(await ask()).hasListSource, await hasEnabledListExtension()], [false, false])
  inactive.a = loaded(true)
  h.settings.value.extensionsNew.a.enabled = false
  assert.equal((await ask()).hasListSource, false)
  h.settings.value.extensionsNew.a.enabled = true
  // Another source answers while this one is down.
  h.sources = { ...h.sources, b: { id: 'b', name: 'Source B' } }
  active.b = loaded(true, { queryList: async () => ({ list: sampleListFile(), errors: [] }) })
  const both = await ask()
  assert.deepEqual([both.sourceKey, both.list?.releases?.length > 0], ['b', true])

  // "Fix the search" goes into every search, whoever asks: the release window asks without naming it.
  const queries = []
  h.settings.value.seasonal = { perShow: { 7: { titleOverrides: ['Its other name'], episodeNumbering: 'offset', episodeOffset: 25 } } }
  active.b = loaded(true, { queryList: async (o) => { queries.push(o); return { list: sampleListFile(), errors: [] } }, query: async (o) => { queries.push(o); return { results: [], errors: [] } } })
  await ask(1)
  await (await getTorrentResults({ media: { id: 7, title: {} }, episode: 1, batch: false, movie: false, resolution: '' })).get('b').promise
  assert.deepEqual(queries.map((o) => [o.episode, o.titles[0]]), [[26, 'Its other name'], [26, 'Its other name']])
  await getExtensionListResults({ media: { id: 8, title: {} }, episode: 1 })
  assert.deepEqual([queries[2].episode, queries[2].titles], [1, []], 'another show has none of it')
  delete h.settings.value.seasonal

  // A source that answers that it has nothing does not keep the next one from being asked; with nothing anywhere, that is the answer.
  const askedOf = []
  const says = (key, list, errors = []) => loaded(true, { queryList: async () => { askedOf.push(key); return { list, errors } } })
  for (const nothing of [{ v: 2, releases: [] }, { sections: {} }, { sections: { recommended: [], raw: [] } }]) {
    active.a = says('a', nothing)
    active.b = says('b', sampleListFile())
    const second = await ask()
    assert.deepEqual([second.sourceKey, second.list?.releases?.length], ['b', 3])
    active.b = says('b', { v: 2, releases: [] })
    const none = await ask()
    assert.deepEqual([none.hasListSource, none.sourceKey, none.list], [true, 'a', nothing])
    active.b = says('b', null, [{ message: 'no answer' }])
    assert.deepEqual((await ask()).errors, [{ message: 'no answer' }], 'the one that failed is still told of')
  }
  askedOf.length = 0
  active.a = says('a', sampleListFile())
  assert.equal((await ask()).sourceKey, 'a')
  assert.deepEqual(askedOf, ['a'], 'the first one with releases is enough')
  delete active.a

  // A release window's search: the single episode was found, the search for whole seasons failed.
  h.sources = { b: { id: 'b', name: 'Source B' } }
  const found = [{ title: 'Show - 01', seeders: 3, leechers: 0 }]
  const answers = async (results, errors) => {
    active.b = loaded(false, { query: async () => ({ results, errors }) })
    const map = await getTorrentResults({ media: { id: 7, title: {} }, episode: 1, batch: true, movie: false, resolution: '1080' })
    return map.get('b').promise
  }
  assert.deepEqual(await answers(found, ['batch failed']), found)
  assert.equal((await answers([], ['batch failed'])).errors[0].message, 'batch failed')

  // Releases that state no fingerprint: none of them takes the count of another, in this search or the next.
  h.settings.value.torrentAutoScrape = true
  const counts = async (rows) => (await answers(rows, [])).map((r) => r.seeders)
  assert.deepEqual(await counts([{ title: 'A - 01', hash: '', seeders: null, leechers: null }, { title: 'B - 07', hash: '', seeders: 500, leechers: 9 }]), [null, 500])
  assert.deepEqual(await counts([{ title: 'C - 03', hash: '', seeders: 2, leechers: 0 }, { title: 'D - 03', seeders: null, leechers: null }]), [2, null])

  // Every call to a worker ends (workerLink.js), also one that was stopped or broke down. The worker here is a message channel: closed, it says nothing.
  const { linkWorker } = await import('./workerLink.js')
  const { expose, proxy, wrap } = await import('comlink')
  const never = () => new Promise(() => {})
  const within = (promise, ms = 2000) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve('no answer'), ms))])
  const nameOf = (promise) => within(promise.then(() => 'answered', (error) => error.name))
  const channels = []
  const start = (api, o) => {
    const { port1, port2 } = new MessageChannel()
    channels.push(port1)
    expose({ hasBadModule: () => false, hasList: () => true, ...api }, port2)
    port1.terminate = () => port1.close()
    return Object.assign(linkWorker(port1, wrap(port1), o), { port: port1 })
  }
  const calls = ['initialize', 'validate', 'updateSettings', 'hasBadModule', 'hasList', 'query', 'queryList']
  const hangs = start(Object.fromEntries(calls.map((name) => [name, never])))
  const asked = calls.map((name) => nameOf(hangs[name]()))
  setTimeout(() => hangs.terminate(), 20)
  assert.deepEqual(await Promise.all(asked), calls.map(() => 'WorkerClosedError'), 'stopped while it was asked')
  assert.deepEqual(await Promise.all(calls.map((name) => nameOf(hangs[name]()))), calls.map(() => 'WorkerClosedError'), 'asked after it was stopped')
  // One that only hangs on a site is given up and stays; what it reports meanwhile is a sign of its work; one that is gone is told of.
  let crashes = 0
  const quick = { silentMs: 120, pingMs: 120, onCrash: () => crashes++ }
  const slow = start({ query: never, queryList: async (_options, _online, _o, tell) => { for (let i = 0; i < 5; i++) { await new Promise((resolve) => setTimeout(resolve, 50)); tell(i) } return 'found' } }, quick)
  const told = []
  assert.equal(await within(slow.queryList({}, true, {}, proxy((n) => told.push(n)))), 'found')
  assert.deepEqual(told, [0, 1, 2, 3, 4])
  assert.equal(await nameOf(slow.query()), 'TimeoutError')
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.deepEqual([slow.isClosed, crashes, await slow.hasList()], [false, 0, true])
  slow.port.dispatchEvent(new Event('error')) // an error of its own code, and it goes on
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(slow.isClosed, false)
  const broke = start({}, { ...quick, silentMs: 60_000 })
  broke.port.postMessage = () => {}
  const lost = nameOf(broke.queryList())
  broke.port.dispatchEvent(new Event('error'))
  assert.deepEqual([await lost, broke.hasCrashed, crashes], ['WorkerClosedError', true, 1])

  // An update takes a source's worker while it is asked: the new one is. Switched off or broken down: it did not answer.
  const before = h.manager.whenExtensionReady
  h.settings.value.torrentAutoScrape = false
  for (const method of ['hasList', 'queryList', 'query']) {
    const old = start({ [method]: () => { old.terminate(); active.b = fresh; return never() } })
    const fresh = start({ queryList: () => ({ list: sampleListFile(), errors: [] }), query: () => ({ results: found, errors: [] }) })
    active.b = old
    const answer = method === 'query'
      ? within(getTorrentResults({ media: { id: 7, title: {} }, episode: 1, batch: false, movie: false, resolution: '1080' }).then((map) => map.get('b').promise)).then((rows) => rows.length)
      : within(ask()).then((res) => res.list?.releases?.length)
    assert.equal(await answer, method === 'query' ? 1 : 3, method)
    const alone = start({ [method]: () => { alone.terminate(); delete active.b; return never() } })
    active.b = alone
    if (method === 'query') {
      const map = await getTorrentResults({ media: { id: 7, title: {} }, episode: 1, batch: false, movie: false, resolution: '1080' })
      assert.deepEqual((await within(map.get('b').promise)).errors, [{ message: 'Source Source B is currently unavailable' }])
    } else {
      const res = await within(ask())
      assert.deepEqual([res.hasListSource, res.list, res.errors], [true, null, [{ message: 'Source Source B is currently unavailable' }]], method)
    }
  }
  assert.equal(h.manager.whenExtensionReady, before)
  for (const port of channels) port.close()
}

// 6. An open list is laid out again only for a setting its order follows, never for another write of the settings (R8).
{
  const app = { adult: 'none', audioLanguage: 'jpn', rssAutoplay: false, showTrackPrefs: {}, seasonal: { resolution: '1080', blacklistGroups: [], perShow: {} } }
  const key = (change = {}, o = {}) => { const now = { ...app, ...change }; return listSettingsKey({ anilistId: 7, seasonal: now.seasonal, app: now, resolution: '1080', strictResolution: false, ...o }) }
  const seasonal = (change) => ({ seasonal: { ...app.seasonal, ...change } })
  const at = key()
  for (const same of [{ rssAutoplay: true }, { showTrackPrefs: { 7: { audio: 'x' } } }, { remoteServer: { url: 'http://example.com' } }, seasonal({ perShow: { 7: { whenAvailable: true }, 8: { preferredGroup: 'B' } } })]) assert.equal(key(same), at, JSON.stringify(same))
  for (const other of [{ adult: 'hentai' }, { audioLanguage: 'eng' }, seasonal({ blacklistGroups: ['GroupA'] }), seasonal({ perShow: { 7: { preferredGroup: 'GroupB' } } })]) assert.notEqual(key(other), at, JSON.stringify(other))
  assert.notEqual(key({}, { resolution: '720' }), at)
  assert.notEqual(key({}, { strictResolution: true }), at)
}

// 7. The countdown to playing: drawn again many times a second it takes as long, plays once what is first at the end, and ends at 0.
{
  let timers = []
  const shown = []
  const played = []
  const countdown = createCountdown({ seconds: 5, show: (left) => shown.push(left), done: (row) => played.push(row),
    setTimer: (fn) => { timers.push(fn); return fn }, clearTimer: (fn) => { timers = timers.filter((one) => one !== fn) } })
  const second = () => { const due = timers; timers = []; for (const fn of due) fn() }
  for (let s = 0; s < 5; s++) {
    for (let drawn = 0; drawn < 6; drawn++) countdown.towards(`list ${s}.${drawn}`)
    assert.equal(timers.length, 1)
    second()
  }
  assert.deepEqual([shown, played], [[4, 3, 2, 1, 0], ['list 4.5']])
  countdown.towards('drawn after it failed')
  second()
  assert.deepEqual([shown.at(-1), played.length, timers.length], [0, 1, 0], 'never below 0, never twice')
  countdown.reset()
  countdown.towards('next episode')
  second()
  countdown.pause()
  second()
  assert.equal(shown.at(-1), 4)
}

// 8. The counts the window asked for stay when the list is laid out again, and nothing is asked for twice.
{
  const counts = createDownloadCounts({ hashOf: (row) => row.hash })
  const rows = () => [{ hash: 'A1', downloads: null }, { hash: 'b2', downloads: 7 }, { hash: 'c3', downloads: null }, { hash: 'd4', kind: 'nzb' }]
  const first = rows()
  counts.fill('7:1', first)
  assert.deepEqual(counts.take(first), ['a1', 'c3'])
  counts.found('7:1', { a1: 40 })
  const again = rows()
  counts.fill('7:1', again)
  assert.deepEqual(again.map((row) => row.downloads), [40, 7, null, undefined])
  assert.deepEqual(counts.take([...again, { hash: 'e5' }]), ['e5'], 'only what is new')
  counts.failed('7:1', ['e5'])
  assert.deepEqual(counts.take([{ hash: 'e5' }]), ['e5'], 'a failed ask is asked again')
  // Another episode, and an answer that comes late for the one before it.
  counts.fill('7:2', rows())
  counts.found('7:1', { a1: 41 })
  const other = rows()
  assert.equal(counts.fill('7:2', other), 0)
  assert.deepEqual(counts.take(other), ['a1', 'c3'])
}

// 9. A play that is refused, at its link check or by the viewer's answer, changes nothing: what the player has on stays what it is, and
// the release is not remembered as used. One that starts is the player's before its files are asked for.
{
  const world = async ({ id = 'magnet:b', says = true }) => {
    const log = []
    const player = { media: 'A', episode: 5 }
    let answer
    const question = new Promise((resolve) => { answer = resolve })
    const playing = playRelease({
      check: async () => ({ id }),
      refused: () => log.push('refused'),
      // As torrent.js `add`: the viewer is asked, then the player is told, then the engine.
      start: async () => {
        if (!(await question)) return false
        Object.assign(player, { media: 'B', episode: 3 })
        log.push(`files for ${player.media} ${player.episode}`)
        return true
      },
      handedOver: () => log.push('closed'),
      started: () => log.push('remembered')
    })
    await new Promise((resolve) => setImmediate(resolve))
    const meanwhile = { ...player }
    const before = [...log]
    answer(says)
    return { plays: await playing, player, meanwhile, before, log }
  }
  const no = await world({ says: false })
  assert.deepEqual([no.plays, no.player, no.log], [false, { media: 'A', episode: 5 }, ['closed']])
  const bad = await world({ id: '' })
  assert.deepEqual([bad.plays, bad.player, bad.log], [false, { media: 'A', episode: 5 }, ['refused']])
  const yes = await world({})
  assert.deepEqual([yes.meanwhile, yes.before], [{ media: 'A', episode: 5 }, ['closed']], 'while the viewer is asked')
  assert.deepEqual([yes.plays, yes.player, yes.log], [true, { media: 'B', episode: 3 }, ['closed', 'files for B 3', 'remembered']])
}

// 10. The same in the window itself, its own code with stand-ins for what it imports: the player is not told of a release that does not
// play, whether its link leads elsewhere or the viewer says no to mobile data or to the folder question.
{
  const { createRequire } = await import('node:module')
  const { readFileSync } = await import('node:fs')
  const { pathToFileURL } = await import('node:url')
  const require = createRequire(new URL('../../package.json', import.meta.url))
  const { compile } = await import(pathToFileURL(require.resolve('svelte/compiler')).href)
  const { writable } = await import(pathToFileURL(require.resolve('svelte/store')).href)
  const real = ['@/modules/seasonal/grab/rankPrefs.js', '@/modules/seasonal/grab/askedEpisode.js', '@/modules/mediaSources.js', '@/modals/torrent/releaseWindow.js']
  const store = (value) => { const own = writable(value); return { ...own, set: (next) => { value = next; own.set(next) }, update: (fn) => { value = fn(value); own.set(value) }, get value () { return value } } }
  /** Stands in for any import: a function, a store with nothing in it, or a part of the page that draws nothing. */
  const anything = () => new Proxy(function () {}, { apply: () => undefined, get: (_, name) => name === 'then' ? undefined : name === 'subscribe' ? (fn) => { fn(undefined); return () => {} } : name === Symbol.toPrimitive ? () => '' : anything() })
  const nowPlaying = store(null)
  const kept = []
  let card = null
  let says = true
  let link = 'magnet:b'
  const given = {
    nowPlaying,
    settings: store({ seasonal: {}, extensionsNew: {} }),
    offlineEpisodes: store({ x: { id: 'x', anilistId: 2, episode: 3, name: 'saved' } }),
    SUPPORTS: { isAndroid: true },
    writable: store,
    status: store('online'),
    waitPromiseFor: async () => null,
    onlineTvDevices: store([]),
    audioTracksForEpisode: () => [],
    privatelyAvailableFor: () => [],
    onDestroy: () => {}, // it stays open
    getHash: () => [],
    shiroSourceEnabled: () => false,
    isAuthorized: () => false,
    noExtensionSearchState: () => ({ lines: [] }),
    cache: { getEntry: () => ({}), setEntry: (_, name) => kept.push(name) },
    rememberGroup: () => kept.push('group'),
    clickedRowPayload: async () => ({ id: link }),
    rememberPlayedFile: (hash, asked) => kept.push(`file of ${asked.media.id}:${asked.episode}`),
    add: async (_id, search) => { kept.push('add'); if (says) nowPlaying.set({ media: search.media, episode: search.episode }); return says },
    TorrentCard: { $$render: (_result, props) => { card = props; return '' } }
  }
  const file = new URL('../../modals/torrent/components/ReleaseSearch.svelte', import.meta.url)
  globalThis.__window = { given, anything, real: Object.fromEntries(await Promise.all(real.map(async (name) => [name, await import(name)]))) }
  const code = compile(readFileSync(file, 'utf8'), { generate: 'ssr', filename: 'ReleaseSearch.svelte' }).js.code
    .replace(/^import\s+(\w+)?\s*,?\s*(?:\{([^}]*)\})?\s*from\s*["']([^"']+)["'];?/gm, (whole, main, names, from) => {
      if (from === 'svelte/internal') return whole.replace(from, pathToFileURL(require.resolve(from)).href)
      const all = [...(main ? [[main, main]] : []), ...(names || '').split(',').map((one) => one.trim().split(/\s+as\s+/)).filter(([one]) => one).map(([one, as = one]) => [one, as])]
      return all.map(([one, as]) => `const ${as} = globalThis.__window.real[${JSON.stringify(from)}]?.${one} ?? globalThis.__window.given.${one} ?? globalThis.__window.anything();`).join(' ')
    })
  const { default: ReleaseSearch } = await import('data:text/javascript,' + encodeURIComponent(code))
  const play = async () => {
    nowPlaying.set({ media: { id: 1 }, episode: 5 })
    kept.length = 0
    let closed = 0
    ReleaseSearch.render({ search: { media: { id: 2, title: {}, status: 'RELEASING' }, episode: 3, choose: true }, close: () => closed++ })
    await card.play({ title: 'Show - 03', link: 'magnet:b', hash: HEX('b'), parseObject: { episode_number: '03' } })
    return [nowPlaying.value.media.id, nowPlaying.value.episode, [...kept], closed]
  }
  assert.deepEqual(await play(), [2, 3, ['file of 2:3', 'add', 'group', 'lastMagnet'], 1], 'a play that starts is the player\'s')
  says = false
  assert.deepEqual(await play(), [1, 5, ['file of 2:3', 'add'], 1], 'the viewer said no')
  says = true
  link = ''
  assert.deepEqual(await play(), [1, 5, [], 0], 'its link leads to another file')
  delete globalThis.__window
}

// 11. What is at work is not started a second time, and can be started again once it is over.
{
  const presses = createPresses()
  const release = presses.take('a')
  assert.equal(presses.take('a'), null)
  assert.ok(presses.take('b'), 'another row is its own')
  release()
  assert.ok(presses.take('a'))
  const view = { results: [{ hash: HEX('a') }], deadResults: [{ hash: HEX('b') }], resolution: null }
  assert.deepEqual(rowsNotListed(view, [{ hash: HEX('A') }, { hash: HEX('b') }, { hash: HEX('c') }]), [{ hash: HEX('c') }], 'in any section, in capitals or not')
}

// 11b. Episode 0 is one episode; the filter looks at a name once for what is typed; a release marked as the wrong episode goes last and is
// not started, and nothing is started when no release may be taken by itself.
{
  assert.deepEqual([0, '0', '03', 7, '', null, undefined, ['1', '2']].map((episode_number) => namesOneEpisode({ parseObject: { episode_number } })), [true, true, true, true, false, false, false, false])
  const looked = []
  const filter = createReleaseFilter((text, title) => { looked.push(title); return title.includes(text) })
  const rows = [{ title: 'ab' }, { title: 'b' }, { title: 'c' }]
  assert.equal(filter(rows, ''), rows)
  assert.deepEqual(filter(undefined, 'b'), [])
  for (let list = 0; list < 4; list++) assert.deepEqual(filter([...rows], 'b'), rows.slice(0, 2))
  assert.deepEqual(looked, ['ab', 'b', 'c'])
  assert.deepEqual(filter(rows, 'a'), [rows[0]], 'another text is looked at anew')
  const [a, b] = ['a', 'b'].map((c) => ({ title: c, hash: HEX(c), seeders: 5, served: { crown: 'lastUsed', cardType: 'best', labels: [{ text: 'Last used' }, { text: 'Fansub' }] } }))
  const view = withoutWrongFirst({ results: [a, b], autoplay: a }, [HEX('A')])
  assert.deepEqual([view.results, view.autoplay], [[b, a], b])
  assert.deepEqual([a.served.crown, a.served.cardType, a.served.labels.map((l) => l.text)], [null, 'default', ['Wrong episode', 'Fansub']])
  const other = { title: 'x', hash: HEX('c'), possibleMatch: true }
  assert.equal(withoutWrongFirst({ results: [other], autoplay: other }, null).autoplay, null)
  assert.equal(withoutWrongFirst(null, []), null)
}

// 12. The window on a page: its own code, drawn into a small stand-in for the document, with stand-ins for the parts inside it.
{
  const { createRequire } = await import('node:module')
  const { readFileSync } = await import('node:fs')
  const { pathToFileURL } = await import('node:url')
  const require = createRequire(new URL('../../package.json', import.meta.url))
  const { compile } = await import(pathToFileURL(require.resolve('svelte/compiler')).href)
  const internalUrl = pathToFileURL(require.resolve('svelte/internal')).href
  const svelte = await import(internalUrl)
  const { writable } = await import(pathToFileURL(require.resolve('svelte/store')).href)

  class El {
    constructor (name) { this.name = name; this.childNodes = []; this.parentNode = null; this.attributes = {}; this.events = {}; this.classList = { toggle () {}, add () {}, remove () {} }; this.style = { setProperty () {} } }
    insertBefore (node, before) {
      node.parentNode?.removeChild(node)
      this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node)
      node.parentNode = this
      return node
    }
    appendChild (node) { return this.insertBefore(node, null) }
    removeChild (node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); node.parentNode = null }
    get nextSibling () { const all = this.parentNode?.childNodes || []; return all[all.indexOf(this) + 1] || null }
    get firstChild () { return this.childNodes[0] || null }
    setAttribute (key, value) { this.attributes[key] = value }
    getAttribute (key) { return this.attributes[key] ?? null }
    removeAttribute (key) { delete this.attributes[key] }
    addEventListener (type, fn) { this.events[type] = fn }
    removeEventListener () {}
    querySelector () { return null }
    closest () { return null }
    /** Everything in it, in the order it is drawn. */
    all () { return [this, ...this.childNodes.flatMap((one) => one.all())] }
  }
  const before = { document: globalThis.document, window: globalThis.window }
  globalThis.document = { createElement: (name) => new El(name), createElementNS: (_, name) => new El(name), createTextNode: (data) => Object.assign(new El('#text'), { data }), body: new El('body') }
  globalThis.window = { ...before.window, addEventListener () {}, removeEventListener () {} }

  /** A part that draws one thing, which has what it was given. */
  const part = (name) => class extends svelte.SvelteComponent {
    constructor (options) {
      super()
      let el
      svelte.init(this, options, (_self, props, invalidate) => { const given = { ...props }; this.$$set = (next) => { Object.assign(given, next); invalidate(0, given) }; return [given] },
        ([given]) => ({ c () { el = new El(name); el.given = given }, m (target, anchor) { target.insertBefore(el, anchor || null) }, p: svelte.noop, i: svelte.noop, o: svelte.noop, d () { el.parentNode?.removeChild(el) } }), svelte.safe_not_equal, {})
    }
  }
  const Blank = part('blank')
  /** A frame: it draws what is put inside it. */
  class Frame extends svelte.SvelteComponent {
    constructor (options) {
      super()
      svelte.init(this, options, (_self, props, invalidate) => { let scope = props.$$scope; this.$$set = (next) => { if (next.$$scope) invalidate(0, scope = next.$$scope) }; return [scope, props.$$slots || {}] },
        ([scope, slots]) => { const slot = svelte.create_slot(slots.default, [], scope, null); return { c () { slot.c() }, m (target, anchor) { slot.m(target, anchor) }, p (ctx, [dirty]) { svelte.update_slot_base(slot, slots.default, [], ctx[0], svelte.get_slot_changes(slots.default, ctx[0], dirty, null), null) }, i: () => svelte.transition_in(slot), o: svelte.noop, d: (detaching) => slot.d(detaching) } }, svelte.safe_not_equal, { $$scope: 0 })
    }
  }
  const store = (value) => { const own = writable(value); return { ...own, set: (next) => { value = next; own.set(next) }, update: (fn) => { value = fn(value); own.set(value) }, get value () { return value } } }
  const anything = () => new Proxy(function () {}, { apply: () => undefined, get: (_, name) => name === 'then' ? undefined : name === 'subscribe' ? (fn) => { fn(undefined); return () => {} } : name === Symbol.toPrimitive ? () => '' : anything() })
  const real = {}
  for (const name of ['@/modules/seasonal/grab/rankPrefs.js', '@/modules/seasonal/grab/askedEpisode.js', '@/modules/mediaSources.js', '@/modals/torrent/releaseWindow.js', '@/modules/extensions/resultDedupe.js',
    '@/modules/extensions/extensionList.js', '@/modules/seasonal/grab/rankedModal.js', '@/modules/seasonal/grab/modalView.js', '@/modules/util.js', '@/modules/seasonal/grab/releaseQuality.js']) real[name] = await import(name)
  real.svelte = svelte
  const { groupQueuedWords } = await import('@/modules/seasonal/grab/groupEpisodes.js')
  real['@/modules/extensions/extensionResults.js'] = await import('./extensionResults.js?page') // itself, not the stand-in of 5.
  real['@/modules/lib/tabsRow.js'] = { openingTab: (await import('@/modules/lib/tabsRow.js')).openingTab }
  // The seconds of the countdown pass when the test says so.
  let second = null
  real['@/modals/torrent/releaseWindow.js'] = { ...real['@/modals/torrent/releaseWindow.js'],
    createCountdown: (o) => createCountdown({ ...o, setTimer: (fn) => { second = fn; return fn }, clearTimer: () => { second = null } }) }
  const pass = (seconds) => { for (let s = 0; s < seconds; s++) { const due = second; second = null; due?.() } }

  const settings = store({ seasonal: { usenet: { provider: { host: 'news.example', user: 'u' } } }, extensionsNew: { ext: { enabled: true } }, torrentPathNew: 'C:/x', torrentStreamedDownload: true })
  const added = []
  const downloads = []
  let listAnswer = null
  let rowsAnswer = async () => []
  let groupAnswer = []
  let question = async () => 'local'
  let marked = []
  let staged = async () => ({ queued: true })
  const remembered = []
  const sent = []
  const given = {
    settings,
    wrongHashesFor: () => marked,
    stage: () => staged(),
    rememberGroup: (_show, group) => remembered.push(group),
    sendDownloadToRemote: async (payload, o) => { sent.push(o); return { ok: true } },
    buildRemoteDownloadPayload: () => ({}),
    Debug: () => () => {},
    SUPPORTS: { isAndroid: false },
    writable: store,
    readable: (value) => store(value),
    status: store('online'),
    offlineEpisodes: store({}),
    libraryDiskMap: store({}),
    onlineTvDevices: store([]),
    waitPromiseFor: async () => null,
    audioTracksForEpisode: () => [],
    privatelyAvailableFor: () => [],
    getHash: () => [],
    shiroSourceEnabled: () => false,
    isAuthorized: () => false,
    noExtensionSearchState: () => ({ lines: [] }),
    cache: { getEntry: (_, name) => name === 'extensionSources' ? { ext: { name: 'Source', id: 'ext' } } : {}, setEntry () {} },
    getExtensionListResults: (o) => listAnswer(o),
    getTorrentResults: async () => new Map([['ext', { name: 'Source', promise: rowsAnswer() }]]),
    clickedRowPayload: async (row) => ({ id: row.rejected ? '' : row.link }),
    chooseDownloadTarget: () => question(),
    add: async (id) => { added.push(id); return true },
    nzbRowBlocked: () => null,
    usenetDownloadReady: () => true,
    nzbDownloadUrl: (row) => row.nzbUrl,
    nzbFetchAuth: () => ({}),
    handQueueNzbSelection: () => null,
    collectGroupEpisodesFromList: () => groupAnswer,
    anitomyscript: async (titles) => titles.map(() => ({})),
    DialogShell: Frame,
    SoftModal: Frame,
    SEASONAL: {},
    groupQueuedWords,
    usenetJobOf: () => null,
    openUsenetJob: () => ({ id: 'job', run: () => new Promise((resolve) => downloads.push(resolve)), stop () {}, close () {} })
  }
  globalThis.__window = { given, anything, real, Blank, TorrentCard: part('card') }
  const load = async (path) => {
    const code = compile(readFileSync(new URL(path, import.meta.url), 'utf8'), { filename: path, css: 'external', discloseVersion: false }).js.code
      .replace(/^import\s+(\w+)?\s*,?\s*(?:\{([^}]*)\})?\s*from\s*["']([^"']+)["'];?/gm, (whole, main, names, from) => {
        if (from === 'svelte/internal') return whole.replace(from, internalUrl)
        const isPart = /\.svelte$|^lucide/.test(from)
        const all = [...(main ? [[main, main]] : []), ...(names || '').split(',').map((one) => one.trim().split(/\s+as\s+/)).filter(([one]) => one).map(([one, as = one]) => [one, as])]
        return all.map(([one, as]) => `const ${as} = globalThis.__window.${one === 'TorrentCard' || one === 'TorrentResults' ? one : 'nothing'} ?? globalThis.__window.real[${JSON.stringify(from)}]?.${one} ?? globalThis.__window.given.${one} ?? ${isPart && /^[A-Z]/.test(one) ? 'globalThis.__window.Blank' : 'globalThis.__window.anything()'};`).join(' ')
      })
    return (await import('data:text/javascript,' + encodeURIComponent(code))).default
  }
  const ReleaseSearch = await load('../../modals/torrent/components/ReleaseSearch.svelte')
  const settle = async () => { for (let i = 0; i < 12; i++) { await new Promise((resolve) => setImmediate(resolve)); svelte.flush() } }
  const open = async (search = {}) => {
    const target = new El('target')
    let closed = 0
    const page = new ReleaseSearch({ target, props: { search: { media: { id: 2, title: {}, status: 'RELEASING' }, episode: 3, choose: true, ...search }, close: () => { closed++ } } })
    await settle()
    const cards = (type) => target.all().filter((el) => el.name === 'card' && (el.given.type === 'error') === (type === 'error')).map((el) => el.given)
    return { page, cards, titles: () => cards().map((one) => one.result.title), closed: () => closed,
      refresh: () => target.all().find((el) => el.attributes['aria-label'] === 'Refresh') }
  }
  const nzbRow = { title: 'Show - 03 usenet', kind: 'nzb', nzbUrl: 'https://site.example/3.nzb', link: '' }
  const torrentRow = (c, title) => ({ title, link: `magnet:?xt=urn:btih:${HEX(c)}`, hash: HEX(c), seeders: 5, leechers: 0, size: 1e9, parseObject: {} })
  const extensionHasNoList = async () => ({ hasListSource: false, list: null, errors: [] })

  // An extension that breaks off after it had sent some: they stay, the error is said once, what the other way finds comes after them.
  {
    const partial = sampleListFile()
    let breakOff
    let answer
    listAnswer = async ({ onPartial }) => { await null; onPartial({ list: partial, sourceKey: 'ext', sourceName: 'Source' }); return new Promise((resolve) => { breakOff = () => resolve({ hasListSource: true, list: null, errors: [{ message: 'Source ext failed to load results:\nlost the connection' }] }) }) }
    rowsAnswer = () => new Promise((resolve) => { answer = resolve })
    const own = await open({ media: { id: 154587, title: {}, status: 'RELEASING' }, episode: 1 })
    const first = own.titles()
    assert.ok(first.length > 0)
    breakOff()
    await settle()
    assert.deepEqual(own.titles(), first, 'nothing moves while the rest is asked')
    answer([torrentRow('e', 'Found later'), { ...torrentRow('a', 'Listed already'), hash: HEX('A') }])
    await settle()
    assert.deepEqual(own.titles(), [...first, 'Found later'])
    assert.deepEqual(own.cards('error').map((one) => one.result.title), ['lost the connection'])
    assert.equal(own.refresh().disabled, false, 'it is over: the list can be asked for again')
    own.page.$destroy()

    // The other way fails as well: still said once.
    rowsAnswer = async () => ({ results: [], errors: [{ message: 'lost the connection' }] })
    const both = await open({ media: { id: 154587, title: {}, status: 'RELEASING' }, episode: 1 })
    breakOff()
    await settle()
    assert.deepEqual([both.titles(), both.cards('error').length, both.refresh().disabled], [first, 1, false])
    both.page.$destroy()
  }

  // A choice ends the countdown, also when the question that follows is answered with no.
  {
    listAnswer = extensionHasNoList
    rowsAnswer = async () => [torrentRow('a', 'Best'), torrentRow('b', 'Other')]
    const untouched = await open({ choose: false, autoplayBest: true })
    pass(6)
    await settle()
    assert.equal(added.length, 1, 'left alone it plays by itself')
    untouched.page.$destroy()
    added.length = 0
    const chosen = await open({ choose: false, autoplayBest: true })
    pass(2)
    question = async () => null
    await chosen.cards()[1].queue(chosen.cards()[1].result)
    await settle()
    pass(6)
    await settle()
    assert.deepEqual([added, chosen.closed()], [[], 0])
    question = async () => 'local'
    chosen.page.$destroy()
  }

  // A release marked as the wrong episode is not what the countdown starts, though it was the first.
  {
    added.length = 0
    marked = [HEX('a')]
    const own = await open({ choose: false, autoplayBest: true })
    assert.deepEqual(own.titles(), ['Other', 'Best'])
    pass(6)
    await settle()
    assert.deepEqual(added, [torrentRow('b').link])
    marked = []
    own.page.$destroy()
  }

  // Only a download that was really queued is the show's last used one: not one whose link leads elsewhere, nor after a "no".
  {
    const release = { ...torrentRow('a', 'Best'), parseObject: { release_group: 'Group', episode_number: '03' } }
    rowsAnswer = async () => [release]
    for (const [answer, link, expected] of [[{ queued: false }, release.link, []], [{ queued: true }, '', []], [{ queued: true }, release.link, ['Group']]]) {
      remembered.length = 0
      staged = async () => answer
      const own = await open()
      const [card] = own.cards()
      await card.queue({ ...card.result, link: link || 'x', parseObject: release.parseObject, ...(link ? {} : { rejected: true }) }, 'torrent')
      await settle()
      assert.deepEqual(remembered, expected)
      own.page.$destroy()
    }
  }

  // A group's episodes sent to the PC: each of them without a message of its own.
  {
    remembered.length = 0
    groupAnswer = [3, 4].map((episode) => ({ episode, result: torrentRow('a', `Show - ${episode}`) }))
    question = async () => 'remote'
    const own = await open()
    await own.cards()[0].openGroupEpisodes(null, 'Group')
    await settle()
    own.page.$$.root.all().find((el) => el.name === 'button' && el.all().some((one) => String(one.data).trim() === 'Download')).events.click()
    await settle()
    assert.deepEqual(sent, [{ quiet: true }, { quiet: true }])
    assert.deepEqual(remembered, ['Group'])
    question = async () => 'local'
    own.page.$destroy()
  }

  // A Usenet row pressed twice is downloaded once, also from a window opened again meanwhile; after a cancel or a failure it can be pressed again.
  {
    rowsAnswer = async () => [nzbRow]
    const own = await open()
    const press = async (page) => { const [card] = page.cards(); card.queue(card.result); card.play(card.result); await settle() }
    await press(own)
    await press(own)
    assert.equal(downloads.length, 1)
    own.page.$destroy()
    const again = await open()
    await press(again)
    assert.equal(downloads.length, 1, 'it is still at work')
    downloads[0]({ ok: false, reason: 'aborted' })
    await settle()
    await press(again)
    assert.equal(downloads.length, 2, 'after a cancel')
    downloads[1]({ ok: false, reason: 'incomplete' })
    await settle()
    await press(again)
    assert.equal(downloads.length, 3, 'after a failure')
    downloads[2]({ ok: true, path: 'C:/x/3.mkv', bytes: 1 })
    await settle()
    assert.equal(again.closed(), 1)
    again.page.$destroy()
  }

  // The same for a group's episodes: one button press at a time, an episode at work from its own row is not taken again, and a stopped
  // round does not free the button of the next one.
  {
    downloads.length = 0
    groupAnswer = [{ episode: 3, result: nzbRow }]
    const own = await open()
    const [card] = own.cards()
    const openGroup = async () => { await card.openGroupEpisodes(null, 'Group'); await settle() }
    const button = () => own.page.$$.root.all().find((el) => el.name === 'button' && el.all().some((one) => /^(Download|Queueing)$/.test(String(one.data).trim())))
    await openGroup()
    card.queue(card.result)
    await settle()
    button().events.click()
    await settle()
    assert.equal(downloads.length, 1, 'its own row has it')
    downloads[0]({ ok: false, reason: 'aborted' })
    await settle()
    button().events.click()
    button().events.click()
    await settle()
    assert.equal(downloads.length, 2)
    const closeIt = own.page.$$.root.all().find((el) => el.name === 'button' && el.all().some((one) => String(one.data).trim() === 'Cancel'))
    closeIt.events.click()
    await settle()
    groupAnswer = [{ episode: 4, result: { ...nzbRow, nzbUrl: 'https://site.example/4.nzb' } }]
    await openGroup()
    button().events.click()
    await settle()
    downloads[1]({ ok: false, reason: 'aborted' })
    await settle()
    assert.deepEqual([downloads.length, button().disabled], [3, true], 'the second round is at work')
    downloads[2]({ ok: false, reason: 'aborted' })
    await settle()
    own.page.$destroy()
  }

  // Another show in the open window starts clean; another episode of the same one stays in the same window.
  {
    const made = []
    globalThis.__window.TorrentResults = class extends part('window') { constructor (options) { super(options); made.push(options.props.search.media.id) } }
    given.modal = Object.assign(store({}), { TORRENT_MENU: 'torrent_menu' })
    const TorrentModal = await load('../../modals/torrent/TorrentModal.svelte')
    const page = new TorrentModal({ target: new El('target'), props: {} })
    for (const [id, episode] of [[1, 1], [1, 2], [2, 2]]) { given.modal.set({ torrent_menu: { data: { media: { id }, episode } } }); await settle() }
    assert.deepEqual(made, [1, 2])
    page.$destroy()
  }
  Object.assign(globalThis, before)
  delete globalThis.__window
}

console.log('extensionList selftest: ok')
