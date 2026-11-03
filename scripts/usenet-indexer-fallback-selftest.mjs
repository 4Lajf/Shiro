/**
 * Self-test for profile v84 (dead-swarm-usenet, 2026-11-02): after a walk and a screen that delivered nothing, the benchmark's Usenet
 * fallback asks the owner's ameNZB as the app does (cascadeSearch.js `amenzbQueries`: the AniDB id, then each spelling alone) and
 * screens its posts, each proven by its own NZB (scripts/strict-usenet-fallback.mjs `indexer` stage, scripts/strict-usenet-indexer.mjs).
 *
 * Measured case behind it: 278 final-run NOT PASS shows with no seeded release; the run never asked ameNZB (benchmark Usenet off). ameNZB
 * posts proven by their own NZB files at 5a572371: 10740, 20644, 21205, 2393, 116982 among them, plus 2569, 3256, 5688, 6069, 113864
 * outside that group. Here: the recorded Cowboy Bebop pack NZB (scripts/usenet-file-proof.fixture.nzb) as an ameNZB post.
 *
 * Guards: the key never reaches a receipt (ameNZB writes it into every link it answers); the day's count stops requests; no key file
 * asks nothing; the stage runs only after a walk and a screen that delivered nothing; the replay fails closed on a dropped, extra,
 * rebound or forged receipt; v77 records carry no stage.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { runUsenetFallback, replayUsenetFallback, usenetFallbackWalk, usenetFallbackAsksIndexer, usenetIndexerSearchReceiptIssues, USENET_FALLBACK_PROFILES,
  NZB_FALLBACK_INDEXER_VERSION, usenetFallbackUnconfirmed } = await import('./strict-usenet-fallback.mjs')
const { createAmenzbIndexer, USENET_INDEXER_SEARCH_RECEIPT_VERSION } = await import('./strict-usenet-indexer.mjs')
const { amenzbQueries, titleQueries } = await import('../common/modules/seasonal/grab/cascadeSearch.js')
const { createNyaaExistenceChecker } = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')

let checks = 0
async function ok (name, fn) {
  await fn()
  checks++
  console.log(`  ok ${name}`)
}

const KEY = 'SELFTEST-AMENZB-KEY-0123456789'
const nzbXml = fs.readFileSync(new URL('./usenet-file-proof.fixture.nzb', import.meta.url), 'utf8')
const settings = { ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: false, allowRemake: true, autoGrabSize: 'standard',
  groupPriority: 'equivalent', usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' } }
const target = { anilistId: 1, anidbAid: 23, displayTitle: 'Cowboy Bebop', title: 'Cowboy Bebop', titles: ['Cowboy Bebop'], rawSearchTitles: ['Cowboy Bebop'],
  nextEpisode: 1, episodes: 26, latestAired: 26, format: 'TV', seasonHint: 1, resolution: '1080', duration: 24 }
const postTitle = '[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1]'
const ep01 = '[YakuboEncodes] Cowboy Bebop - 01 [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1].mkv'
// A dead nyaa torrent of the same pack: the walk ends no_seeders, the pool holds no NZB, so the screen delivers nothing.
const torrent = { title: postTitle, infoHash: '9fb439a81e07747607a8266376afae6dbe0b78ee', host: 'nyaa', guid: 'https://nyaa.si/view/1250000',
  link: 'https://nyaa.si/download/1250000.torrent', kind: 'torrent', trusted: true, seeders: 0, size: '10614521872', isBatch: true }
const binding = { strictTransportVersion: 'strict-autograb-transport-v11', cascadeRunId: 'indexer-stage', notBefore: '2026-11-02T00:00:00.000Z' }
const nyaa = () => createNyaaExistenceChecker({ binding, now: () => Date.parse('2026-11-02T01:00:00.000Z'), request: async () => ({ status: 200 }) })
const base = { isSeenHash: () => false, isClaimed: () => false, packSizeBySelectedFiles: true }
const walk = usenetFallbackWalk({ reason: 'no_seeders' })
const PROFILE = 'all_content_verified_selection_v84'
const noAnimetosho = async (url) => ({ status: 404, url, body: null, arrayBuffer: async () => new ArrayBuffer(0) })

/**
 * Post 8 is the same pack with French subtitles only, a language the app's tagger reads (`tagForeignReleases`; "Dual Audio" would
 * name an English track beside it, so its title drops it); post 7 is English.
 */
const FRENCH = 8
const frenchTitle = '[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p 10bit][x265 HEVC][VOSTFR]'
const titleOfPost = (n) => n === FRENCH ? frenchTitle : postTitle
/** ameNZB's answer: the id knows no post, the first spelling finds the pack. Every link carries the caller's key, as ameNZB writes it. */
const answerXml = (key, rows) => `<?xml version="1.0"?><rss><channel><newznab:response offset="0" total="${rows.length}"/>${rows.map((n) =>
  `<item><title>${titleOfPost(n)}</title><guid>https://amenzb.moe/details/${n}?apikey=${key}</guid><link>https://amenzb.moe/getnzb/${n}.nzb?id=${n}&amp;apikey=${key}</link>` +
  `<enclosure url="https://amenzb.moe/getnzb/${n}.nzb?id=${n}&amp;apikey=${key}" length="${n === FRENCH ? 1000000000 : 10614521872}" type="application/x-nzb"/></item>`).join('')}</channel></rss>`
/** A fake ameNZB server behind `createAmenzbIndexer`'s `get`: answers only requests carrying the key; `posts` are the title search's rows. */
function server (calls, posts = [7]) {
  return async (url) => {
    calls.push(url)
    const u = new URL(url)
    if (u.searchParams.get('apikey') !== KEY) return { status: 200, bytes: new TextEncoder().encode('<error code="100" description="Incorrect user credentials"/>') }
    if (u.pathname.startsWith('/getnzb/')) return { status: 200, bytes: new TextEncoder().encode(nzbXml) }
    const rows = u.searchParams.get('q') === titleQueries(target)[0] ? posts : []
    return { status: 200, bytes: new TextEncoder().encode(answerXml(KEY, rows)) }
  }
}
function client ({ withKey = true, apiStop = 100, nzbStop = 100, posts = [7] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amenzb-selftest-'))
  const keyFile = path.join(dir, 'amenzb.key')
  if (withKey) fs.writeFileSync(keyFile, KEY + '\n')
  const calls = []
  const indexer = createAmenzbIndexer({ keyFile, usageFile: path.join(dir, 'usage.json'), get: server(calls, posts), gapMs: 0, apiStop, nzbStop })
  return { indexer, calls, usage: () => JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8')) }
}
const run = (profile, indexer, items = [torrent]) => runUsenetFallback({ walk, items, target, settings, ledger: base, confirmExists: nyaa(),
  fetchImpl: noAnimetosho, fullPoolResult: { ok: false }, deadHashes: [], screenVersion: USENET_FALLBACK_PROFILES[profile], indexer })
const replay = (record, profile = PROFILE, items = [torrent]) => replayUsenetFallback({ record, profileVersion: profile, items, walk, target, settings,
  ledger: base, walkExistence: [], fullPoolResult: { ok: false }, binding, deadHashes: [] })

await ok('only v84 asks ameNZB, in the app\'s order: the AniDB id with 100 rows, then each spelling alone', async () => {
  assert.equal(USENET_FALLBACK_PROFILES[PROFILE], NZB_FALLBACK_INDEXER_VERSION)
  assert.equal(usenetFallbackAsksIndexer(PROFILE), true)
  assert.equal(usenetFallbackAsksIndexer('all_content_verified_selection_v77'), false)
  // v91 (v86 + this stage) and the v93 bundle ask it too.
  assert.equal(usenetFallbackAsksIndexer('all_content_verified_selection_v91'), true)
  assert.equal(usenetFallbackAsksIndexer('all_content_verified_selection_v93'), true)
  assert.equal(usenetFallbackAsksIndexer('all_content_verified_selection_v94'), true)
  assert.equal(usenetFallbackAsksIndexer('all_content_verified_selection_v95'), true)
  assert.equal(usenetFallbackAsksIndexer('all_content_verified_selection_v96'), true)
  assert.equal(usenetFallbackAsksIndexer('all_content_verified_selection_v97'), true)
  assert.equal(usenetFallbackAsksIndexer('all_content_verified_selection_v98'), true)
  assert.deepEqual(amenzbQueries(target)[0], { animeId: 23, limit: 100 })
})

await ok('the client: the key goes on the request only; receipts, rows and NZBs never hold it; every request is counted', async () => {
  const { indexer, calls, usage } = client()
  const empty = await indexer.search({ animeId: 23, limit: 100 })
  assert.equal(empty.status, 'fetched')
  assert.deepEqual(empty.items, [])
  const found = await indexer.search({ q: 'Cowboy Bebop' })
  assert.equal(found.version, USENET_INDEXER_SEARCH_RECEIPT_VERSION)
  assert.deepEqual(found.items.map((row) => [row.title, row.link]), [[postTitle, 'https://amenzb.moe/getnzb/7.nzb?id=7']])
  assert.deepEqual(usenetIndexerSearchReceiptIssues(found, { q: 'Cowboy Bebop' }), [])
  assert.deepEqual(usenetIndexerSearchReceiptIssues(found, { q: 'Cowboy Bebop TV' }), ['usenet_indexer_search_receipt_unbound'])
  const nzb = await indexer.fetchNzb(found.items[0].link)
  assert.equal(nzb.url, 'https://amenzb.moe/getnzb/7.nzb?id=7')
  assert.equal(new TextDecoder().decode(await nzb.arrayBuffer()), nzbXml)
  assert.ok(!JSON.stringify([empty, found]).includes(KEY))
  assert.ok(calls.every((url) => url.includes(`apikey=${KEY}`)), 'every request carried the key')
  assert.deepEqual(Object.values(usage())[0], { api: 2, nzb: 1 })
  // Another host's NZB is never fetched with the key (no request at all).
  assert.equal((await indexer.fetchNzb('https://feed.animetosho.net/nzb/1')).status, 404)
  assert.equal(calls.length, 3)
})

await ok('the client: past the day\'s stop, or with no key file, nothing is asked', async () => {
  const spent = client({ apiStop: 1, nzbStop: 0 })
  assert.equal((await spent.indexer.search({ animeId: 23, limit: 100 })).status, 'fetched')
  assert.deepEqual(await spent.indexer.search({ q: 'Cowboy Bebop' }), { version: USENET_INDEXER_SEARCH_RECEIPT_VERSION, indexer: 'amenzb',
    query: { q: 'Cowboy Bebop' }, url: 'https://amenzb.moe/api?t=search&o=xml&q=Cowboy+Bebop', status: 'unavailable', reason: 'daily_budget' })
  assert.equal((await spent.indexer.fetchNzb('https://amenzb.moe/getnzb/7.nzb?id=7')).status, 429)
  assert.equal(spent.calls.length, 1)
  const keyless = client({ withKey: false })
  assert.equal((await keyless.indexer.search({ animeId: 23, limit: 100 })).reason, 'no_key')
  assert.equal(keyless.calls.length, 0)
})

await ok('a dead torrent and no NZB in the pool: v84 finds the post on ameNZB, proves episode 1 by its NZB and certifies it; v77 delivers nothing', async () => {
  const { indexer } = client()
  const record = await run(PROFILE, indexer)
  assert.equal(record.screen, null, 'the pool holds no NZB to screen')
  assert.deepEqual(record.indexer.searches.map((s) => [s.query, s.items.length]), [[{ animeId: 23, limit: 100 }, 0], [{ q: 'Cowboy Bebop' }, 1]])
  assert.deepEqual(record.indexer.screen.attempts.map((a) => [a.decision, a.reason, a.files?.source, a.files?.verdict]), [['accepted', 'nzb_delivery', 'nzb', 'accepted']])
  assert.equal(record.indexer.screen.attempts[0].files.selected.at(-1).split('/').at(-1), ep01)
  assert.deepEqual(record.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.ok(!JSON.stringify(record).includes(KEY), 'no key in the record')
  assert.deepEqual(await replay(record), { issues: [], certification: record.certification })
  const older = await run('all_content_verified_selection_v77', indexer)
  assert.equal(Object.hasOwn(older, 'indexer'), false)
  assert.notEqual(older.certification.verdict, 'certified')
  assert.deepEqual((await replay(older, 'all_content_verified_selection_v77')).issues, [])
})

await ok('language order as the walk\'s: an English post before a foreign one listed first; a foreign post alone in the fallback pass', async () => {
  // ameNZB lists the French copy first, and it is the one inside the size band (1 GB against the English pack's 10.6 GB): the English
  // pass still screens and delivers the English post; without the app's tagging the French row read as English and won on size.
  const both = await run(PROFILE, client({ posts: [FRENCH, 7] }).indexer)
  assert.deepEqual(both.indexer.screen.attempts.map((a) => [a.index, a.decision]), [[1, 'accepted']])
  assert.equal(both.indexer.searches[1].items[both.indexer.screen.attempts[0].index].title, postTitle)
  assert.deepEqual(both.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.deepEqual((await replay(both)).issues, [])
  // Only the French copy: the fallback-language pass delivers it, as the walk would a foreign torrent with no English one.
  const frenchOnly = await run(PROFILE, client({ posts: [FRENCH] }).indexer)
  assert.equal(frenchOnly.indexer.searches[1].items[frenchOnly.indexer.screen.attempts[0].index].title, frenchTitle)
  assert.deepEqual(frenchOnly.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.deepEqual((await replay(frenchOnly)).issues, [])
})

await ok('no client or no key: the stage records its unavailable search and delivers nothing, and replays', async () => {
  const record = await run(PROFILE, client({ withKey: false }).indexer)
  assert.deepEqual(record.indexer.searches.map((s) => [s.status, s.reason]), [['unavailable', 'no_key']])
  assert.equal(record.indexer.screen, null)
  assert.notEqual(record.certification.verdict, 'certified')
  assert.deepEqual((await replay(record)).issues, [])
  const dry = await run(PROFILE, null)
  assert.equal(dry.indexer.searches[0].reason, 'no_client')
  assert.deepEqual((await replay(dry)).issues, [])
})

await ok('a stage the day\'s count refused leaves the row to retry after 00:00 UTC, never a scored miss', async () => {
  // The id search spends the last request: the title search is refused, so nothing was asked that could have found the post.
  const spent = await run(PROFILE, client({ apiStop: 1 }).indexer)
  assert.deepEqual(spent.indexer.searches.map((s) => s.reason ?? s.status), ['fetched', 'daily_budget'])
  assert.equal(usenetFallbackUnconfirmed(spent), true)
  assert.deepEqual((await replay(spent)).issues, [])
  // The NZB refused by the count (429) likewise.
  const noNzb = await run(PROFILE, client({ nzbStop: 0 }).indexer)
  assert.equal(noNzb.indexer.screen.nzbManifestFetches[0].reason, 'http_429')
  assert.equal(usenetFallbackUnconfirmed(noNzb), true)
  // A certified stage, or one that asked everything, is the row's answer.
  assert.equal(usenetFallbackUnconfirmed(await run(PROFILE, client().indexer)), false)
  assert.equal(usenetFallbackUnconfirmed(await run(PROFILE, client({ withKey: false }).indexer)), false)
})

await ok('the stage never runs after a delivered walk, nor after a screen that delivered', async () => {
  const post = { ...torrent, kind: 'nzb', host: 'animetosho', guid: 'nzb:269775', link: 'https://feed.animetosho.net/nzb/269775',
    nzbUrl: 'https://feed.animetosho.net/nzb/269775', seeders: null, trusted: false, sourceNyaaUrl: torrent.guid }
  const { indexer, calls } = client()
  const atServes = async (url) => {
    const bytes = new TextEncoder().encode(url === post.nzbUrl ? nzbXml : '{}')
    return { status: url === post.nzbUrl ? 200 : 404, url, body: null, arrayBuffer: async () => bytes.buffer }
  }
  const record = await runUsenetFallback({ walk, items: [torrent, post], target, settings, ledger: base, confirmExists: nyaa(), fetchImpl: atServes,
    fullPoolResult: { ok: false }, deadHashes: [], screenVersion: NZB_FALLBACK_INDEXER_VERSION, indexer })
  assert.equal(record.screen.ok, true)
  assert.equal(record.indexer, null)
  assert.equal(calls.length, 0, 'ameNZB was not asked')
})

await ok('replay fails closed: a dropped, extra, rebound or forged ameNZB receipt', async () => {
  const record = await run(PROFILE, client().indexer)
  const tamper = (fn) => { const copy = structuredClone(record); fn(copy); return copy }
  assert.ok((await replay(tamper((r) => { r.indexer.searches.pop() }))).issues.includes('usenet_indexer_search_receipt_missing'))
  assert.ok((await replay(tamper((r) => { r.indexer.searches.push(r.indexer.searches[1]) }))).issues.includes('usenet_indexer_search_receipt_unused'))
  assert.ok((await replay(tamper((r) => { r.indexer.searches[1].query = { q: 'Cowboy Bebop Movie' } }))).issues.includes('usenet_indexer_search_receipt_unbound'))
  assert.ok((await replay(tamper((r) => { r.indexer.searches[1].items[0].link += '&apikey=x' }))).issues.includes('usenet_indexer_search_receipt_invalid'))
  const forged = await replay(tamper((r) => {
    const files = r.indexer.screen.nzbManifestFetches[0].files
    const at = files.findIndex((f) => f.subject.includes('Bebop - 01 [BD') && f.subject.includes('.mkv'))
    assert.ok(at >= 0)
    files[at].subject = files[at].subject.replace('Bebop - 01 [BD', 'Bebop - 02 [BD')
  }))
  assert.ok(forged.issues.includes('usenet_indexer_mismatch'), JSON.stringify(forged.issues))
  // The stage applies, so a record without it has no receipt for the first search.
  assert.deepEqual(await replay(tamper((r) => { r.indexer = null })), { issues: ['usenet_indexer_search_receipt_missing'], certification: null })
  assert.deepEqual((await replay(tamper((r) => { delete r.indexer }))).issues, ['usenet_fallback_record_invalid'])
})

console.log(`usenet indexer fallback selftest ok (${checks} checks)`)
