// A SeaDex failure is a failed source, not an answer of nothing (owner spec audit item 7, E3), and nothing waits for it (owner,
// 2026-11-01: "dont wait on any source just note the outage and return 0"). `fetchSeadexTorrents` with `reportFailure` throws when
// SeaDex cannot answer for the id and nothing is cached; the cascade's SeaDex host passes it, so the wave records `ok: false` with
// the error, the failure counts as no rows, AutoGrab picks from the other hosts' rows, and both the AutoGrab result and the modal's
// listing name the outage (`sourceOutages`), which the poster and the modal's notice show (`sourceOutageText`).
//   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/seadexFailure.selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fetchSeadexTorrents, resetSeadexCacheForTest, SeaDexUnavailableError } from '../../anime/seadex.js'
import { status } from '../../networking.js'
import { settings } from '@/modules/settings.js'
import { parseReleaseTitle } from '@/modules/anime/anitomyParse.js'
import { fetchHostForTest, timedFetchHost } from './cascadeSearch.js'
import { sourceOutageText } from './reasons.js'
import { setReleaseIndexCandidateSource } from './releaseIndexSearch.js'

// The title parser loads its WASM through `fetch` once: load it before `fetch` answers as SeaDex.
assert.ok(await parseReleaseTitle('[ASW] Latency Show - 01 [1080p]'), 'the parser is ready')
const realFetch = globalThis.fetch
/** @type {(url: string) => Response | Promise<Response>} */
let answer = () => new Response('', { status: 500 })
// `answer` is SeaDex's; anything else the cascade asks (the anime-relations list, ...) is not there.
globalThis.fetch = async (input) => {
  const url = String(input?.url || input)
  return url.startsWith('https://releases.moe/') ? answer(url) : new Response('', { status: 404 })
}
const online = () => { status.value = 'online' }
const listing = (id) => ({ page: 1, perPage: 50, totalItems: 1, totalPages: 1,
  items: [{ alID: id, expand: { trs: [{ infoHash: 'ab'.repeat(20), isBest: true, releaseGroup: 'Grp', tracker: 'Nyaa', url: 'https://nyaa.si/view/1',
    files: [{ name: '[Grp] Example Saga - 01.mkv', length: 5e8 }] }] } }] })
const empty = { page: 1, perPage: 50, totalItems: 0, totalPages: 0, items: [] }
// The host timeout's timer does not hold the process open (it is unref'd): a hung SeaDex request would otherwise end the run.
const keepAlive = setInterval(() => {}, 1000)

try {
  // 1. The lookup: HTTP errors, network errors, offline and an answer for another id throw under `reportFailure`; without it they
  // read as none, as every other caller expects.
  for (const [label, fail, offline] of [['HTTP 500', () => new Response('', { status: 500 })], ['HTTP 429', () => new Response('', { status: 429 })],
    ['network error', () => { throw new TypeError('fetch failed') }], ['another id', () => new Response(JSON.stringify(listing(999)), { status: 200 })],
    ['offline', () => new Response(JSON.stringify(listing(21)), { status: 200 }), true]]) {
    resetSeadexCacheForTest()
    answer = fail
    status.value = offline ? 'offline' : 'online'
    await assert.rejects(fetchSeadexTorrents(21, { reportFailure: true }), (e) => e instanceof SeaDexUnavailableError && e.code === 'SEADEX_UNAVAILABLE', label)
    status.value = offline ? 'offline' : 'online'
    assert.deepEqual(await fetchSeadexTorrents(21), [], `${label}: no flag, none`)
  }
  // A real answer, then a failed refresh: the cached answer stands, flag or not.
  resetSeadexCacheForTest()
  answer = () => new Response(JSON.stringify(listing(21)), { status: 200 })
  online()
  const fresh = await fetchSeadexTorrents(21, { reportFailure: true })
  assert.equal(fresh.length, 1)
  // An empty answer is an answer: nothing listed, no failure.
  answer = () => new Response(JSON.stringify(empty), { status: 200 })
  online()
  assert.deepEqual(await fetchSeadexTorrents(22, { reportFailure: true }), [])

  // 2. The cascade's SeaDex host: a failure reaches the wave as `ok: false` with its error; an answer stays `ok: true`.
  const hostTarget = { anilistId: 30, nextEpisode: 1, episodes: 12, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], format: 'TV' }
  resetSeadexCacheForTest()
  answer = () => new Response('', { status: 503 })
  online()
  const failed = await timedFetchHost('seadex', () => fetchHostForTest('seadex', hostTarget, {}), 5000)
  assert.equal(failed.ok, false, 'a failed SeaDex is recorded as failed')
  assert.equal(failed.count, 0)
  assert.match(failed.error, /seadex_http_503/)
  answer = () => new Response(JSON.stringify(listing(30)), { status: 200 })
  online()
  const answered = await timedFetchHost('seadex', () => fetchHostForTest('seadex', hostTarget, {}), 5000)
  assert.equal(answered.ok, true)
  assert.equal(answered.count, 1)
  assert.equal(answered.items[0].host, 'seadex')

  // 3. The whole cascade, its other hosts answering a release (a copy of the module whose `fetchHost` hands SeaDex to the real host
  // and the rest to a stub): a timeout, an error, an empty answer and a cached one all let AutoGrab pick; a timeout or an error is
  // noted as SeaDex's outage, on the AutoGrab result and on the modal's listing alike.
  const sourceFile = 'common/modules/seasonal/grab/cascadeSearch.js'
  const source = fs.readFileSync(sourceFile, 'utf8')
    .replace(/from (['"])(\.[^'"]+)\1/g, (_all, quote, relative) => `from ${quote}${pathToFileURL(path.resolve(path.dirname(sourceFile), relative)).href}${quote}`)
    .replace('async function fetchHost (host, target, ctx) {', 'async function fetchHost (host, target, ctx) { return globalThis.__seadexFailureHostMock(host, target, ctx);')
  assert.ok(source.includes('__seadexFailureHostMock'), 'the fetchHost seam is still there')
  fs.mkdirSync('.local/experiments', { recursive: true })
  const copy = path.resolve('.local/experiments/seadex-failure-cascade.mjs')
  fs.writeFileSync(copy, source)
  const cascade = await import(pathToFileURL(copy).href)
  settings.value = { ...settings.value, adult: 'hentai' }
  const target = {
    anilistId: 41,
    anidbAid: 2,
    anidbEid: 3,
    titles: ['Latency Show'],
    rawSearchTitles: ['Latency Show'],
    displayTitle: 'Latency Show',
    nextEpisode: 1,
    episodes: 12,
    latestAired: 12,
    format: 'TV',
    seasonHint: 1,
    resolution: '1080'
  }
  const config = { groups: [], autoGrabSize: false, usenet: { enabled: false } }
  const release = (host) => ({
    host,
    infoHash: 'c'.repeat(40),
    title: '[ASW] Latency Show - 01 [1080p]',
    guid: 'https://nyaa.si/view/7',
    link: 'magnet:?xt=urn:btih:' + 'c'.repeat(40),
    size: '500 MiB',
    seeders: 12,
    trusted: true
  })
  globalThis.__seadexFailureHostMock = async (host, current, ctx) => host === 'seadex' ? fetchHostForTest('seadex', current, ctx) : host === 'nyaa' ? [release(host)] : []
  const run = async (seadex, opts = {}) => {
    cascade.resetHostBreakers()
    answer = seadex
    online()
    return cascade.cascadeSearch(structuredClone(target), config, { serial: true, hostTimeoutMs: 1000, ...opts })
  }
  const cases = [
    ['timeout', () => new Promise(() => {}), true],
    ['error', () => new Response('', { status: 502 }), true],
    ['empty answer', () => new Response(JSON.stringify(empty), { status: 200 }), false]
  ]
  const seadexOutage = (result) => (result.sourceOutages || []).find((o) => o.host === 'seadex')
  for (const [label, seadex, down] of cases) {
    resetSeadexCacheForTest()
    const result = await run(seadex)
    assert.ok(result.debug.waves.some((w) => w.host === 'seadex'), `${label}: SeaDex was asked`)
    assert.equal(result.ok, true, `${label}: AutoGrab picks without waiting (${result.reason})`)
    assert.equal(result.item.infoHash, 'c'.repeat(40), label)
    assert.equal(result.debug.deferred, undefined, `${label}: no deferral`)
    assert.equal(!!seadexOutage(result), down, `${label}: SeaDex's outage is noted`)
    if (down) {
      assert.equal(seadexOutage(result).timedOut, label === 'timeout', label)
      if (label === 'error') assert.match(seadexOutage(result).error, /seadex_http_502/)
      assert.match(sourceOutageText(result.sourceOutages), /^SeaDex \((timed out|seadex_http_502)\) did not answer this check; its releases were not considered\.$/)
    }
    // The modal lists the other hosts' rows either way, and names the outage for its notice.
    resetSeadexCacheForTest()
    const listed = await run(seadex, { modal: true })
    assert.ok(listed.items.some((it) => it.infoHash === 'c'.repeat(40)), `${label}: the modal lists the release`)
    assert.equal(listed.reason, 'modal_no_pick', label)
    assert.equal(!!seadexOutage(listed), down, `${label}: the modal's outage`)
    assert.equal(listed.debug.waves.find((w) => w.host === 'seadex').ok, !down, `${label}: the modal's SeaDex wave`)
  }
  // A cache hit: SeaDex answered for the id within the cache's life, and its later failure is not asked about.
  resetSeadexCacheForTest()
  answer = () => new Response(JSON.stringify(listing(target.anilistId)), { status: 200 })
  online()
  assert.equal((await fetchSeadexTorrents(target.anilistId, { reportFailure: true })).length, 1)
  let asked = 0
  const cachedRun = await run(() => { asked++; return new Response('', { status: 503 }) })
  assert.equal(asked, 0, 'the cache answered')
  assert.equal(seadexOutage(cachedRun), undefined, 'a cache hit is no outage')
  assert.equal(cachedRun.ok, true, 'a cached answer lets AutoGrab pick')
  assert.ok(cachedRun.items.some((it) => it.host === 'seadex'), 'the cached SeaDex row is in the pool')

  // 4. Any other source the same way: a release index that throws is an outage beside the pick, never a hold.
  setReleaseIndexCandidateSource(() => { throw new Error('index_http_500') })
  resetSeadexCacheForTest()
  const indexDown = await run(() => new Response(JSON.stringify(empty), { status: 200 }))
  assert.equal(indexDown.ok, true, `the index's outage holds nothing (${indexDown.reason})`)
  assert.deepEqual(indexDown.sourceOutages, [{ host: 'releaseindex', error: 'index_http_500', timedOut: false }])
  assert.equal(sourceOutageText(indexDown.sourceOutages), 'Release index (index_http_500) did not answer this check; its releases were not considered.')
} finally {
  setReleaseIndexCandidateSource(null)
  clearInterval(keepAlive)
  globalThis.fetch = realFetch
  resetSeadexCacheForTest()
}
console.log('seadexFailure selftest: ok')
