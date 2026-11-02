/**
 * Self-test for the Usenet indexer (ameNZB) in AutoGrab: usenetIndexers.js, newznabParse.js, the dead-hash path and the NZB screen.
 *
 * Credentials: the key goes to ameNZB's own host only. Anime Tosho's NZBs (and any lookalike host) are fetched without one, and no row
 * keeps it: ameNZB writes the caller's key into every link it answers (guid, link, enclosure), so the parser strips it, and decodes the
 * feed's `&amp;` / `&#39;` (a link kept with `&amp;id=` asks for no id at all).
 *
 * Budget (owner, 2026-10-31): ameNZB allows 10,000 API requests and 100 NZB downloads a day, reset at 00:00 UTC. The app counts its
 * own use per UTC day and stops at 9,500 and 90.
 *
 * Report: after a download, ameNZB's download-client callback (`t=report&id=<x-nzb-id>&status=success|repair|failure`) is sent, checked
 * here against a fake server. aniNZB is retired (it no longer answers): never scheduled, never asked.
 *
 * Screen: an indexer's NZB is proven only by its own files, exactly as a torrent's file list: an unsafe file refuses it, another
 * episode's file refuses it, an NZB whose files cannot be read is refused (no Anime Tosho list, no title proof to fall back on), and a
 * big post is ordered after the posts that fit, never excluded. A dead torrent's post asked by its hash (an indexer that states hashes;
 * ameNZB does not) carries the torrent's trust, and nyaa's deletion check asks about the torrent's listing.
 */
import assert from 'node:assert/strict'
import http from 'node:http'

const { nzbIndexerOf, nzbApiKeyFor, indexerApiKey, configuredIndexers, hashIndexers, indexerHashRows, isUsenetIndexer, USENET_INDEXER_IDS,
  USENET_INDEXERS, stripApiKey, createIndexerBudget, nzbIdOf, indexerReportStatus, reportIndexerDownload, INDEXER_DAILY_LIMIT } =
  await import('../common/modules/seasonal/grab/usenetIndexers.js')
const { AMENZB_BASE, parseNewznabXml, mapNewznabItem } = await import('../electron/src/main/seasonal/newznabParse.js')
const { nzbManifestFromXml, archiveSetComplete } = await import('../common/modules/seasonal/grab/nzbManifest.js')
const { nzbPostIdentity } = await import('../common/modules/seasonal/grab/candidateInspection.js')
const { screenNzbFallback, screenNzbDelivery, deadHashNzbRows, nzbDeliveryInspection } = await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const { createNyaaExistenceChecker } = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { searchIndexerHash } = await import('../common/modules/seasonal/grab/cascadeSearch.js')
const { hostsFor } = await import('../common/modules/seasonal/grab/nsfwHosts.js')
const { SEASONAL } = await import('../common/modules/bridge.js')
const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')

let checks = 0
async function ok (name, fn) {
  await fn()
  checks++
  console.log(`  ok ${name}`)
}

const MiB = 1024 ** 2
const GiB = 1024 ** 3
const usenet = { ...DEFAULT_SEASONAL.usenet, enabled: true, clientUrl: 'http://sab.invalid', clientApiKey: 'client', amenzbApiKey: 'AME-KEY' }
const settings = { ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: true, allowRemake: true, autoGrabSize: 'standard',
  groupPriority: 'equivalent', usenet }
const v1 = { isSeenHash: () => false, isClaimed: () => false, packSizeBySelectedFiles: true, nzbFilesPending: true }
const v2 = { ...v1, usenetFileProof: true, nzbManifestPending: true }
const pipeline = { anilistId: 2, displayTitle: 'Pipeline Show', title: 'Pipeline Show', titles: ['Pipeline Show'], rawSearchTitles: ['Pipeline Show'],
  nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV', seasonHint: 1, resolution: '1080', duration: 24 }

const HASH = '7'.repeat(40)
const title = '[Group] Pipeline Show - 01 [1080p]'
const torrent = { title, infoHash: HASH, host: 'nyaa', guid: 'https://nyaa.si/view/7', link: 'https://nyaa.si/download/7.torrent', kind: 'torrent',
  trusted: true, seeders: 0, size: String(500 * MiB) }
/** An indexer's NZB row of the dead torrent, as a hash-stating indexer would answer `info_hash=` (newznabParse.js `mapNewznabItem`). */
const answer = (extra = {}) => ({ title, link: `${AMENZB_BASE}/api?t=get&id=77`, nzbUrl: `${AMENZB_BASE}/api?t=get&id=77`, guid: `${AMENZB_BASE}/api?t=get&id=77`,
  pubDate: '', seeders: 0, trusted: true, remake: false, infoHash: HASH, size: String(500 * MiB), kind: 'nzb', host: 'amenzb', ...extra })
const deadWalk = { ok: false, reason: 'candidate_pool_exhausted', sizeBandHold: null, attempts: [{ reason: 'dead_swarm', result: { item: torrent } }] }

const postXml = (name, files, id = '') => `<?xml version="1.0" encoding="utf-8"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"><head><meta type="title">${name}</meta>` +
  (id ? `<meta type="x-nzb-id">${id}</meta>` : '') + '</head>' +
  files.map(([file, bytes], i) => `<file poster="p" date="1" subject="${name} [${i + 1}/${files.length}] - &quot;${file}&quot; yEnc (1/1) ${bytes}"><groups><group>a.b.test</group></groups>` +
    `<segments><segment bytes="${Math.ceil(bytes * 1.02)}" number="1">m${i}@x</segment></segments></file>`).join('') + '</nzb>'
const post = (files) => nzbManifestFromXml(postXml(title, files))

/** The dead-hash fallback as AutoGrab runs it, with the indexer's row answered for the dead hash and the NZB read as `manifest`. */
async function fallback ({ ledger = v2, manifest = post([[`${title}.mkv`, 500 * MiB]]), rows = [answer()], pool = [torrent], walk = deadWalk,
  status = 200, s = settings } = {}) {
  const asked = []
  const existence = []
  const confirmExists = createNyaaExistenceChecker({ request: async (url) => { existence.push(url); return { status } } })
  const screened = await screenNzbFallback({ walk, items: pool, target: pipeline, settings: s, ledger, confirmExists,
    fetchNzbManifest: async (item) => { asked.push(item.link); return manifest },
    lookupHash: async (hash) => indexerHashRows(rows, hash, 'amenzb', pool)[0] ?? null })
  return { screened, asked, existence }
}

await ok('keys: the key goes to ameNZB\'s own host only; Anime Tosho, aniNZB, lookalikes and plain http get none', async () => {
  assert.deepEqual(USENET_INDEXER_IDS, ['amenzb'])
  assert.equal(AMENZB_BASE, 'https://amenzb.moe')
  assert.equal(nzbApiKeyFor('https://amenzb.moe/api?t=get&id=1', usenet), 'AME-KEY')
  assert.equal(nzbApiKeyFor('https://api.amenzb.moe/getnzb/1.nzb', usenet), 'AME-KEY', 'a subdomain is the same indexer')
  for (const url of ['https://feed.animetosho.net/nzb/269775', 'https://aninzb.moe/api?t=get&id=1', 'https://amenzb.moe.example.com/getnzb/1.nzb',
    'https://notamenzb.moe/x', 'http://amenzb.moe/getnzb/1.nzb', '', null, 'not a url']) {
    assert.equal(nzbApiKeyFor(url, usenet), '', String(url))
  }
  assert.equal(indexerApiKey({ amenzbApiKey: '  AME  ' }, 'amenzb'), 'AME')
  assert.equal(indexerApiKey(usenet, 'animetosho'), '')
  assert.equal(isUsenetIndexer('animetosho'), false)
  assert.equal(nzbIndexerOf('https://feed.animetosho.net/nzb/1'), null)
})

await ok('rows never keep the key: ameNZB\'s answer is decoded and every link stripped of the apikey it writes in', async () => {
  // The shape ameNZB answers (2026-10-31, anime_id search): the caller's key in guid, link and enclosure, `&amp;` and `&#39;` encoded.
  const xml = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/"><channel>' +
    '<newznab:response offset="0" total="1"/><item><title>Mobile Suit Gundam 0083 E11 &#39;la Vie En Rose&#39; - [OZC]Mobile_Suit_Gundam_0083_E11</title>' +
    '<guid isPermaLink="true">https://amenzb.moe/api?t=get&amp;id=175323501&amp;apikey=SECRET</guid>' +
    '<link>https://amenzb.moe/api?t=get&amp;id=175323501&amp;apikey=SECRET</link><pubDate>Thu, 30 Jul 2026 05:38:02 +0000</pubDate>' +
    '<enclosure url="https://amenzb.moe/api?t=get&amp;id=175323501&amp;apikey=SECRET" length="46367065" type="application/x-nzb"/>' +
    '<newznab:attr name="size" value="46367065"/><newznab:attr name="guid" value="175323501"/></item></channel></rss>'
  const [row] = parseNewznabXml(xml)
  assert.equal(row.title, "Mobile Suit Gundam 0083 E11 'la Vie En Rose' - [OZC]Mobile_Suit_Gundam_0083_E11")
  assert.equal(row.link, 'https://amenzb.moe/api?t=get&id=175323501')
  assert.equal(row.guid, 'https://amenzb.moe/api?t=get&id=175323501')
  assert.ok(!JSON.stringify(mapNewznabItem(row, 'amenzb')).includes('SECRET'))
  assert.equal(stripApiKey('https://x/api?apikey=K&t=get&id=1'), 'https://x/api?t=get&id=1')
  assert.equal(stripApiKey('https://x/api?t=get&apikey=K'), 'https://x/api?t=get')
  assert.equal(stripApiKey('https://x/api?apikey=K'), 'https://x/api')
  assert.equal(stripApiKey('https://x/nzb/1'), 'https://x/nzb/1')
})

await ok('aniNZB is retired: never scheduled whatever the saved toggle, never configured, the old settings fields still read', async () => {
  for (const aninzbOn of [true, false]) {
    const { hosts, skipped } = hostsFor({ nsfwMode: 'sfw', anilistId: 1, usenetOn: true, amenzbKey: 'k', aninzbOn })
    assert.ok(hosts.includes('amenzb'))
    assert.ok(!hosts.includes('aninzb'))
    assert.deepEqual(skipped.find((s) => s.host === 'aninzb'), { host: 'aninzb', reason: aninzbOn ? 'retired' : 'disabled' })
  }
  assert.equal(DEFAULT_SEASONAL.usenet.aninzb, false)
  assert.deepEqual(configuredIndexers(DEFAULT_SEASONAL.usenet), [], 'off by default')
  assert.deepEqual(configuredIndexers({ ...usenet, aninzb: true, aninzbApiKey: 'x' }), ['amenzb'])
  assert.deepEqual(configuredIndexers({ ...usenet, amenzbApiKey: '' }), [])
})

await ok('ameNZB states no torrent hash: the app never spends its budget asking by one', async () => {
  assert.equal(USENET_INDEXERS.amenzb.statesInfoHash, false)
  assert.deepEqual(hashIndexers(usenet), [])
  const calls = []
  const original = SEASONAL.searchNewznab
  SEASONAL.searchNewznab = async (opts) => { calls.push([opts.indexer, opts.apikey, opts.infoHash]); return { ok: true, items: [answer()] } }
  try {
    // Asked directly, the request carries ameNZB's own key; a daily-limit answer is no rows.
    assert.equal((await searchIndexerHash(HASH, 'amenzb', usenet, [torrent])).rows.length, 1)
    SEASONAL.searchNewznab = async () => ({ ok: false, code: INDEXER_DAILY_LIMIT, items: [] })
    assert.deepEqual(await searchIndexerHash(HASH, 'amenzb', usenet, [torrent]), { ok: false, rows: [], error: 'newznab failed' })
  } finally {
    SEASONAL.searchNewznab = original
  }
  assert.deepEqual(calls, [['amenzb', 'AME-KEY', HASH]])
})

await ok('budget: counted per UTC day, refused at 9,500 API requests and 90 NZBs (caps 10,000 / 100), reset at 00:00 UTC', async () => {
  let state = null
  let now = Date.parse('2026-10-31T23:59:00Z')
  const budget = createIndexerBudget({ load: () => state, save: (next) => { state = next }, now: () => now })
  assert.deepEqual(USENET_INDEXERS.amenzb.limits, { api: 10000, nzb: 100 })
  for (let i = 0; i < 90; i++) assert.equal(budget.take('amenzb', 'nzb'), true)
  assert.equal(budget.take('amenzb', 'nzb'), false, 'the 91st download of the day is not made')
  assert.equal(budget.used('amenzb', 'nzb'), 90)
  state = { ...state, used: { amenzb: { api: 9499, nzb: 90 } } }
  assert.equal(budget.take('amenzb', 'api'), true)
  assert.equal(budget.take('amenzb', 'api'), false)
  assert.equal(budget.allows('amenzb', 'api'), false)
  assert.equal(budget.take('animetosho', 'nzb'), true, 'other hosts are not counted')
  now = Date.parse('2026-11-01T00:00:01Z')
  assert.equal(budget.allows('amenzb', 'nzb'), true, 'a new UTC day')
  assert.equal(budget.take('amenzb', 'nzb'), true)
  assert.deepEqual(state, { day: '2026-11-01', used: { amenzb: { api: 0, nzb: 1 } } })
  // A store that cannot be read starts the day empty rather than blocking forever.
  assert.equal(createIndexerBudget({ load: () => { throw new Error('corrupt') } }).take('amenzb', 'api'), true)
})

await ok('report: success / failure reach a fake ameNZB with the NZB\'s x-nzb-id; nothing for results that say nothing about the post', async () => {
  const seen = []
  const server = http.createServer((req, res) => { seen.push(new URL(req.url, 'http://x')); res.end('<?xml version="1.0"?><response/>') })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const fetchText = async (url) => { const res = await fetch(url); if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.text() }
  const nzb = postXml(title, [[`${title}.mkv`, 500 * MiB]], '175323501')
  let state = null
  const budget = createIndexerBudget({ load: () => state, save: (next) => { state = next } })
  try {
    const nzbUrl = 'https://amenzb.moe/api?t=get&id=175323501'
    const sent = await reportIndexerDownload({ nzbUrl, nzb, result: { ok: true, path: 'x' }, apikey: 'AME-KEY', budget, fetchText, base })
    assert.deepEqual(sent, { reported: true, status: 'success', id: '175323501' })
    const failed = await reportIndexerDownload({ nzbUrl, nzb, result: { ok: false, reason: 'incomplete' }, apikey: 'AME-KEY', budget, fetchText, base })
    assert.equal(failed.status, 'failure')
    assert.deepEqual(seen.map((u) => [u.pathname, u.searchParams.get('t'), u.searchParams.get('id'), u.searchParams.get('status'), u.searchParams.get('apikey')]),
      [['/api', 'report', '175323501', 'success', 'AME-KEY'], ['/api', 'report', '175323501', 'failure', 'AME-KEY']])
    assert.equal(budget.used('amenzb', 'api'), 2, 'each report is one API request of the day')
    for (const result of [{ ok: false, reason: 'no_provider' }, { ok: false, reason: 'aborted' }, { ok: false, reason: 'unsafe_file' }, { ok: false, reason: 'transport' }]) {
      assert.equal((await reportIndexerDownload({ nzbUrl, nzb, result, apikey: 'AME-KEY', budget, fetchText, base })).reported, false, result.reason)
    }
    assert.equal((await reportIndexerDownload({ nzbUrl: 'https://feed.animetosho.net/nzb/1', nzb, result: { ok: true }, apikey: 'AME-KEY', fetchText })).reason, 'not_an_indexer')
    assert.equal((await reportIndexerDownload({ nzbUrl, nzb, result: { ok: true }, apikey: '', fetchText, base })).reason, 'no_api_key')
    state = { day: new Date().toISOString().slice(0, 10), used: { amenzb: { api: 9500, nzb: 0 } } }
    assert.equal((await reportIndexerDownload({ nzbUrl, nzb, result: { ok: true }, apikey: 'AME-KEY', budget, fetchText, base })).reason, INDEXER_DAILY_LIMIT)
    assert.equal(seen.length, 2, 'nothing else reached the server')
  } finally {
    server.close()
  }
  assert.equal(nzbIdOf(nzb), '175323501')
  assert.equal(nzbIdOf('<nzb/>', 'https://amenzb.moe/api?t=get&id=42'), '42', 'the id of the t=get link when the head has none')
  assert.equal(nzbIdOf('<nzb/>', 'https://amenzb.moe/x'), '')
  assert.equal(indexerReportStatus({ ok: true, repaired: true }), 'repair')
  assert.equal(indexerReportStatus({ ok: false, reason: 'corrupt' }), 'failure')
})

await ok('an indexer row is the torrent\'s only when the indexer states that hash; its trust is the torrent\'s own', async () => {
  const rows = indexerHashRows([answer(), answer({ infoHash: '' }), answer({ infoHash: '8'.repeat(40) }), answer({ nzbUrl: '', link: '' })], HASH, 'amenzb', [torrent])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].trusted, true)
  assert.equal(rows[0].kind, 'nzb')
  const untrusted = indexerHashRows([answer()], HASH, 'amenzb', [{ ...torrent, trusted: false }])
  assert.equal(untrusted[0].trusted, false, 'the indexer never grants trust the listing lacks')
  assert.equal(indexerHashRows([answer()], HASH, 'amenzb', [])[0].trusted, false)
})

await ok('dead torrent, indexer NZB: proven by its own files, its episode file selected, deletion checked on the torrent\'s listing', async () => {
  const { screened, asked, existence } = await fallback()
  assert.equal(screened.ok, true)
  assert.deepEqual(screened.added.map((row) => [row.host, row.infoHash]), [['amenzb', HASH]])
  assert.deepEqual(asked, [`${AMENZB_BASE}/api?t=get&id=77`])
  assert.deepEqual(screened.result.item.nzbSelection, { source: 'nzb', archive: false, files: [`${title}.mkv`] })
  assert.deepEqual(screened.attempts.map((a) => [a.reason, a.files?.source, a.files?.verdict]), [['nzb_delivery', 'nzb', 'accepted']])
  assert.equal(screened.attempts[0].existence?.url, torrent.guid)
  assert.ok(existence.length >= 1)
  const deleted = await fallback({ status: 404 })
  assert.equal(deleted.screened.ok, false, 'nyaa deleted the listing: its post is refused like the torrent')
})

await ok('refused by its files: an unsafe file, another episode\'s file, or an NZB whose files cannot be read', async () => {
  const unsafe = await fallback({ manifest: post([[`${title}.mkv`, 500 * MiB], ['codec installer.exe', 2 * MiB]]) })
  assert.equal(unsafe.screened.ok, false)
  assert.deepEqual(unsafe.screened.attempts.map((a) => [a.reason, a.files?.verdict]), [['unread_delivery_unverified', 'rejected']])
  const other = await fallback({ manifest: post([['[Group] Pipeline Show - 02 [1080p].mkv', 500 * MiB]]) })
  assert.equal(other.screened.ok, false)
  assert.equal(other.screened.attempts[0].reason, 'unread_delivery_unverified')
  // The title names episode 01, but nothing read the files: no proof, no delivery.
  const unread = await fallback({ manifest: null })
  assert.equal(unread.screened.ok, false)
  assert.equal(unread.screened.attempts[0].reason, 'unread_delivery_unverified')
})

await ok('size is never a refusal: a big indexer post is delivered when nothing fits', async () => {
  const big = '[Remux] Pipeline Show - 01 [BD 1080p Remux]'
  const { screened } = await fallback({ rows: [answer({ title: big, size: String(6 * GiB) })],
    pool: [{ ...torrent, title: big, size: String(6 * GiB) }], manifest: nzbManifestFromXml(postXml(big, [[`${big}.mkv`, 6 * GiB]])),
    walk: { ...deadWalk, attempts: [{ reason: 'dead_swarm', result: { item: { ...torrent, title: big } } }] } })
  assert.equal(screened.ok, true)
  assert.deepEqual(screened.result.item.nzbSelection.files, [`${big}.mkv`])
})

await ok('only a screen that reads NZB files takes indexer rows: v1 and a lookup with no manifest reader add nothing', async () => {
  const legacy = await fallback({ ledger: v1 })
  assert.deepEqual(legacy.screened?.added ?? [], [])
  assert.notEqual(legacy.screened?.ok, true)
  const lookup = async (hash) => indexerHashRows([answer()], hash, 'amenzb', [torrent])[0]
  assert.deepEqual((await deadHashNzbRows([torrent], [HASH], lookup)).rows, [], 'no ownManifest: no indexer row')
  assert.equal((await deadHashNzbRows([torrent], [HASH], lookup, { ownManifest: true })).rows.length, 1)
  // An indexer row bound to another hash is never the dead torrent's.
  assert.deepEqual((await deadHashNzbRows([torrent], [HASH], async () => answer({ infoHash: '8'.repeat(40) }), { ownManifest: true })).rows, [])
})

await ok('archive sets: only a whole set is proven by its name; one part of a set (ameNZB lists each part as a release) never is', async () => {
  // Volumes of a split: full-size parts, the last one short (`short`), or every part full-size (`full`: the set goes on).
  const vols = (names, last = 'short') => names.map((name, i) => ({ name, length: i === names.length - 1 && last === 'short' && names.length > 1 ? 40 : 100 }))
  for (const [parts, whole] of [
    [vols(['[G] Show - 01.part1.rar', '[G] Show - 01.part2.rar', '[G] Show - 01.part3.rar']), true],
    [vols(['[G] Show - 01.part1.rar', '[G] Show - 01.part2.rar'], 'full'), false],
    [vols(['[G] Show - 01.part2.rar']), false],
    [vols(['[G] Show - 01.part1.rar']), false],
    [vols(['[G] Show - 01.part1.rar', '[G] Show - 01.part3.rar']), false],
    [vols(['[G] Show - 01.rar', '[G] Show - 01.r00', '[G] Show - 01.r01']), true],
    [vols(['[G] Show - 01.rar']), true],
    [vols(['[G] Show - 01.rar', '[G] Show - 01.r01']), false],
    [vols(['[G] Show - 01.r00', '[G] Show - 01.r01']), false],
    [vols(['[G] Show - 01.7z.001', '[G] Show - 01.7z.002']), true],
    [vols(['[G] Show - 01.7z.001']), false],
    [vols(['[G] Show - 01.7z.002']), false],
    [vols(['[ILA]_Eat-Man_-_01.mkv.006']), false],
    [vols(['[ILA]_Eat-Man_-_01.mkv.001']), false],
    [vols(['[ILA]_Eat-Man_-_01.mkv.001', '[ILA]_Eat-Man_-_01.mkv.002'], 'full'), false],
    [vols(['[G] Show - 01.7z']), true],
    [vols(['[G] Show - 01.z01', '[G] Show - 01.zip']), true],
    [vols(['[G] Show - 01.part1.rar', '[G] Other - 02.part1.rar']), false],
    [[{ name: '[G] Show - 01.part1.rar', length: 100 }, { name: '[G] Show - 01.part2.rar', length: 0 }], false]
  ]) assert.equal(archiveSetComplete(parts, parts.map(() => '')), whole, parts.map((p) => p.name).join(' '))
  // A post whose subjects count five files but holds three is missing parts.
  const set = vols(['[G] Show - 01.part1.rar', '[G] Show - 01.part2.rar', '[G] Show - 01.part3.rar'])
  assert.equal(archiveSetComplete(set, set.map((p, i) => `[G] Show - 01 [${i + 1}/5] - "${p.name}" yEnc (1/1)`)), false)
  assert.equal(archiveSetComplete(set, set.map((p, i) => `[G] Show - 01 [${i + 1}/3] - "${p.name}" yEnc (1/1)`)), true)
  // The real shape: ameNZB's release `Eat - Man - 01 ,464p_ ~bY ILA` is the sixth split part of the episode alone.
  const fragment = nzbManifestFromXml('<nzb><head><meta type="x-nzb-id">1</meta></head><file poster="p" date="1" subject="Eat - Man - 01 ,464p|.mkv ~bY ILA - &#34;[ILA]_Eat-Man_-_01.mkv.006&#34; yEnc (1/34) 26214400 bytes"><groups><group>a.b.m.anime</group></groups><segments><segment bytes="400000" number="1">a@b</segment></segments></file></nzb>', 'Eat - Man - 01')
  assert.equal(fragment.archive.complete, false)
  // The episode's first part with its whole PAR2 set (ameNZB release `Eat - Man - 01 ,464p_.mkv ~bY ILA`): .002 onward are other
  // releases, the full-size .001 says the set goes on, and the recovery data (~26 MB) cannot rebuild the rest.
  const firstPart = nzbManifestFromXml('<nzb><head><meta type="x-nzb-id">721296</meta></head>' +
    ['[ILA]_Eat-Man_-_01.mkv.001" yEnc (031/100) 24960000', '[ILA]_Eat-Man_-_01.mkv.vol063+37.par2" yEnc (38/38) 9317592'].map((tail, i) =>
      `<file poster="p" date="1" subject="Eat - Man - 01 ,464p|.mkv ~bY ILA - &#34;${tail.replace('"', '&#34;')} bytes"><groups><group>a.b.m.anime</group></groups><segments>` +
      Array.from({ length: i ? 38 : 100 }, (_, n) => `<segment bytes="250000" number="${n + 1}">s${i}-${n}@x</segment>`).join('') + '</segments></file>').join('') + '</nzb>',
  'Eat - Man - 01 ,464p_.mkv ~bY ILA')
  assert.equal(firstPart.archive.complete, false)
  const eatMan = { anilistId: 1704, displayTitle: 'EAT-MAN', title: 'EAT-MAN', titles: ['EAT-MAN', 'Eat-Man'], rawSearchTitles: ['EAT-MAN'], nextEpisode: 1,
    episodes: 12, latestAired: 12, format: 'TV', seasonHint: 1, duration: 24 }
  assert.equal(nzbDeliveryInspection({ title: 'Eat - Man - 01 ,464p_ ~bY ILA - [ILA]_Eat-Man_-_01', kind: 'nzb', host: 'amenzb' }, eatMan, { manifest: fragment }).verdict,
    'unproven', 'one part is no delivery, however well its set is named')
  const whole = post([[`${title}.part1.rar`, 300 * MiB], [`${title}.part2.rar`, 200 * MiB]])
  assert.equal(whole.archive.complete, true)
  assert.equal(nzbDeliveryInspection({ title, kind: 'nzb', host: 'amenzb' }, pipeline, { manifest: whole }).verdict, 'accepted')
})

await ok('an indexer\'s own post (no torrent hash) is proven by its NZB\'s files, bound by its own post identity', async () => {
  // ameNZB's rows carry no torrent hash (2026-10-31: `[Moozzi2] ... - 01 (BD ...)` posted as one .mkv and its PAR2 set). Without an
  // identity of its own, every such post failed the torrent check `manifest_infohash_invalid`, whatever its files said.
  const row = { title, kind: 'nzb', host: 'amenzb', link: `${AMENZB_BASE}/api?t=get&id=901`, nzbUrl: `${AMENZB_BASE}/api?t=get&id=901`,
    guid: `${AMENZB_BASE}/api?t=get&id=901`, infoHash: '', size: String(500 * MiB), seeders: 0, trusted: true }
  const manifest = nzbManifestFromXml(postXml(title, [[`${title}.mkv`, 500 * MiB], [`${title}.par2`, 40000], [`${title}.vol0+1.par2`, 40000]], '901'), title)
  const files = nzbDeliveryInspection(row, pipeline, { manifest })
  assert.equal(files.verdict, 'accepted')
  assert.ok(!files.inspection.verification.conflicts.includes('manifest_infohash_invalid'))
  const initialResult = await pickAcceptableRelease([row], pipeline, settings, v2)
  const screened = await screenNzbDelivery({ items: [row], target: pipeline, settings, initialResult, ledger: v2,
    confirmExists: createNyaaExistenceChecker({ request: async () => { throw new Error('a post with no nyaa listing asks nyaa nothing') } }),
    fetchNzbManifest: async () => manifest })
  assert.equal(screened.ok, true)
  assert.deepEqual(screened.result.item.nzbSelection.files, [`${title}.mkv`])
  assert.equal(screened.result.item.infoHash, '', 'the identity binds the inspection only; the row keeps no hash')
  // Its files still decide: another episode, an unsafe file.
  const other = nzbManifestFromXml(postXml(title, [['[Group] Pipeline Show - 02 [1080p].mkv', 500 * MiB]]), title)
  assert.notEqual(nzbDeliveryInspection(row, pipeline, { manifest: other }).verdict, 'accepted')
  const unsafe = nzbManifestFromXml(postXml(title, [[`${title}.mkv`, 500 * MiB], ['setup.exe', MiB]]), title)
  assert.equal(nzbDeliveryInspection(row, pipeline, { manifest: unsafe }).verdict, 'rejected')
  // Identity: 40 hex, stable, one per post.
  assert.match(nzbPostIdentity(row), /^[a-f\d]{40}$/)
  assert.equal(nzbPostIdentity(row), nzbPostIdentity({ ...row }))
  assert.notEqual(nzbPostIdentity(row), nzbPostIdentity({ ...row, guid: `${AMENZB_BASE}/api?t=get&id=902` }))
})

// —— Any Newznab indexer (owner 2026-11-01): the user's own list, presets, caps, per-indexer budget, keys per host ——
const generic = await import('../common/modules/seasonal/grab/usenetIndexers.js')
const { parseNewznabCaps, newznabSearchUrl } = await import('../electron/src/main/seasonal/newznabParse.js')
const { fetchUserIndexers, fetchNewznab, amenzbQueries, AMENZB_ID_ROWS, titleQueries: titleQueriesOf } = await import('../common/modules/seasonal/grab/cascadeSearch.js')
const myIndexers = [
  { preset: 'nzbfinder', name: 'NZBFinder', baseUrl: 'https://nzbfinder.ws', apiKey: 'FINDER-KEY', apiPerDay: 25, nzbPerDay: 5, enabled: true },
  { name: 'My indexer', baseUrl: 'https://api.example-nzb.net/api/', apiKey: 'MINE-KEY', apiPerDay: 200, nzbPerDay: 20 },
  { name: 'plain http', baseUrl: 'http://insecure.example', apiKey: 'NOPE' },
  { name: 'no key', baseUrl: 'https://nokey.example' },
  { name: 'switched off', baseUrl: 'https://off.example', apiKey: 'OFF', enabled: false },
  { name: 'same host again', baseUrl: 'https://nzbfinder.ws/', apiKey: 'DUP' },
  { name: 'ameNZB twice', baseUrl: 'https://amenzb.moe', apiKey: 'AME-AGAIN' }
]
const withIndexers = { ...usenet, indexers: myIndexers }

await ok('user indexers: https base + key + on; presets keep their published free caps; duplicates and ameNZB stay out', async () => {
  const specs = generic.userIndexers(withIndexers)
  assert.deepEqual(specs.map((s) => [s.id, s.base, s.key, s.limits, s.stop]), [
    ['nzbfinder', 'https://nzbfinder.ws', 'FINDER-KEY', { api: 25, nzb: 5 }, { api: 23, nzb: 4 }],
    ['custom:api.example-nzb.net', 'https://api.example-nzb.net', 'MINE-KEY', { api: 200, nzb: 20 }, { api: 190, nzb: 18 }]
  ])
  assert.deepEqual(Object.keys(generic.INDEXER_PRESETS), ['nzbfinder', 'nzbplanet', 'nzbsu', 'ninjacentral'])
  // A preset with no caps of its own takes the preset's; a free tier with no API (0) asks nothing.
  const planet = generic.userIndexers({ indexers: [{ preset: 'nzbplanet', apiKey: 'K' }] })[0]
  assert.deepEqual([planet.base, planet.limits, planet.stop], ['https://api.nzbplanet.net', { api: 0, nzb: 10 }, { api: 0, nzb: 9 }])
  assert.equal(generic.normalizeIndexerBase('https://user:pw@x.example/api'), '')
  assert.equal(generic.normalizeIndexerBase('http://x.example'), '')
  assert.equal(generic.normalizeIndexerBase('https://x.example/newznab/api/'), 'https://x.example/newznab')
  assert.equal(generic.isUsenetIndexer(generic.NEWZNAB_HOST), true)
})

await ok('keys per host: each user indexer\'s key goes only to its own host; ameNZB keeps its own; Anime Tosho and lookalikes get none', async () => {
  const finder = generic.nzbFetchAuth('https://nzbfinder.ws/getnzb/abc.nzb', withIndexers)
  assert.deepEqual(finder, { apikey: 'FINDER-KEY', indexer: { id: 'nzbfinder', baseUrl: 'https://nzbfinder.ws', limits: { api: 25, nzb: 5 } } })
  assert.equal(generic.nzbFetchAuth('https://dl.api.example-nzb.net/x', withIndexers).apikey, 'MINE-KEY', 'a subdomain of its host')
  assert.equal(generic.nzbFetchAuth('https://amenzb.moe/api?t=get&id=1', withIndexers).apikey, 'AME-KEY')
  for (const url of ['https://feed.animetosho.net/nzb/1', 'https://nzbfinder.ws.evil.example/x', 'http://nzbfinder.ws/x', 'https://insecure.example/x', 'https://off.example/x']) {
    assert.deepEqual(generic.nzbFetchAuth(url, withIndexers), {}, url)
  }
  // The main process adds a key only when the link is on the spec's own host: a spec handed over with another host's link gets none.
  const spec = finder.indexer
  assert.equal(generic.keyedNzbUrl('https://nzbfinder.ws/getnzb/abc.nzb', 'FINDER-KEY', spec), 'https://nzbfinder.ws/getnzb/abc.nzb?apikey=FINDER-KEY')
  assert.equal(generic.keyedNzbUrl('https://feed.animetosho.net/nzb/1', 'FINDER-KEY', spec), 'https://feed.animetosho.net/nzb/1')
  assert.equal(generic.keyedNzbUrl('https://api.example-nzb.net/x', 'FINDER-KEY', spec), 'https://api.example-nzb.net/x')
  assert.equal(generic.indexerForUrl('https://feed.animetosho.net/nzb/1', spec), null)
  assert.equal(generic.indexerForUrl('https://amenzb.moe/api?t=get&id=1').id, 'amenzb')
})

await ok('per-indexer budget: each counted against its own caps, stopped at 95% / 90%, and by its own stated count', async () => {
  let state = null
  const budget = createIndexerBudget({ load: () => state, save: (next) => { state = next }, now: () => Date.parse('2026-11-01T12:00:00Z') })
  const limits = { api: 25, nzb: 5 }
  for (let i = 0; i < 23; i++) assert.equal(budget.take('nzbfinder', 'api', limits), true)
  assert.equal(budget.take('nzbfinder', 'api', limits), false, 'the 24th of 25 is not made')
  for (let i = 0; i < 4; i++) assert.equal(budget.take('nzbfinder', 'nzb', limits), true)
  assert.equal(budget.take('nzbfinder', 'nzb', limits), false)
  assert.equal(budget.take('custom:api.example-nzb.net', 'api', { api: 200, nzb: 20 }), true, 'another indexer has its own count')
  assert.equal(budget.take('nzbplanet', 'api', { api: 0, nzb: 10 }), false, 'a free tier with no API asks nothing')
  // The key may be used outside the app: the indexer's own count stops it as well.
  budget.observe('custom:api.example-nzb.net', generic.parseApiLimits('<newznab:apilimits apiCurrent="190" apiMax="200" grabCurrent="2" grabMax="20"/>'))
  assert.equal(budget.allows('custom:api.example-nzb.net', 'api', { api: 200, nzb: 20 }), false)
  assert.equal(budget.allows('custom:api.example-nzb.net', 'nzb', { api: 200, nzb: 20 }), true)
  assert.equal(budget.take('amenzb', 'api'), true, 'ameNZB keeps its preset caps')
})

await ok('caps: limits, search functions and their parameters, the anime category, and the stated daily caps', async () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?><caps><server title="Example"/><limits max="100" default="50"/>' +
    '<apilimits apiCurrent="3" apiMax="25" grabCurrent="0" grabMax="5"/><registration available="yes" open="yes"/>' +
    '<searching><search available="yes" supportedParams="q"/><tv-search available="yes" supportedParams="q,rid,tvdbid,season,ep"/>' +
    '<movie-search available="no" supportedParams="q,imdbid"/></searching><categories><category id="2000" name="Movies"/>' +
    '<category id="5000" name="TV"><subcat id="5030" name="SD"/><subcat id="5070" name="Anime"/></category></categories></caps>'
  const caps = parseNewznabCaps(xml)
  assert.deepEqual(caps.limits, { max: 100, default: 50 })
  assert.deepEqual(caps.searching.search, { available: true, params: ['q'] })
  assert.deepEqual(caps.searching['tv-search'].params, ['q', 'rid', 'tvdbid', 'season', 'ep'])
  assert.equal(caps.searching['movie-search'].available, false)
  assert.equal(caps.animeCategory, '5070')
  assert.deepEqual(caps.apilimits, { apiCurrent: 3, apiMax: 25, grabCurrent: 0, grabMax: 5 })
  assert.equal(parseNewznabCaps('<error code="100" description="Incorrect user credentials"/>'), null)
  assert.equal(newznabSearchUrl({ baseUrl: 'https://nzbfinder.ws', apikey: 'K', t: 'caps' }), 'https://nzbfinder.ws/api?t=caps&o=xml&apikey=K')
  assert.equal(newznabSearchUrl({ baseUrl: 'https://nzbfinder.ws', q: 'Show', cat: '5070', limit: 100 }), 'https://nzbfinder.ws/api?t=search&o=xml&q=Show&cat=5070&limit=100')
})

await ok('search: each user indexer on its own base with its own key, by title in its anime category; a spent one is skipped', async () => {
  // A fake Newznab server per host behind the IPC bridge: it answers only a request on its own base with its own key.
  const servers = {
    'https://nzbfinder.ws': { key: 'FINDER-KEY', caps: { searching: { search: { available: true, params: ['q'] } }, animeCategory: '5070' },
      rows: (q) => q === 'Pipeline Show' ? [] : [{ title, link: 'https://nzbfinder.ws/getnzb/1.nzb', guid: 'https://nzbfinder.ws/details/1', kind: 'nzb', infoHash: '' }] },
    'https://api.example-nzb.net': { key: 'MINE-KEY', caps: null, rows: () => [{ title, link: 'https://api.example-nzb.net/getnzb/9.nzb', guid: 'https://api.example-nzb.net/9', kind: 'nzb', infoHash: '' }] }
  }
  const seen = []
  const original = { caps: SEASONAL.newznabCaps, search: SEASONAL.searchNewznab }
  SEASONAL.newznabCaps = async ({ indexer, apikey }) => {
    const server = servers[indexer.baseUrl]
    seen.push(['caps', indexer.id, apikey === server?.key])
    return { ok: true, caps: server?.caps ?? null }
  }
  SEASONAL.searchNewznab = async ({ indexer, apikey, q, cat, t }) => {
    const server = servers[indexer.baseUrl]
    seen.push(['search', indexer.id, apikey === server?.key, q, cat ?? null, t])
    if (apikey !== server?.key) return { ok: false, error: 'wrong key', items: [] }
    return { ok: true, items: server.rows(q) }
  }
  try {
    const target = { ...pipeline, rawSearchTitles: ['Pipeline Show', 'Pipeline Show TV'], titles: ['Pipeline Show', 'Pipeline Show TV'] }
    const rows = await fetchUserIndexers(target, { usenet: withIndexers, requestGapMs: 0 })
    assert.deepEqual(rows.map((r) => [r.host, r.indexer, r.link]).sort(), [
      ['newznab', 'custom:api.example-nzb.net', 'https://api.example-nzb.net/getnzb/9.nzb'], ['newznab', 'nzbfinder', 'https://nzbfinder.ws/getnzb/1.nzb']])
    assert.ok(seen.every((call) => call[2] === true), 'every request carried its own indexer\'s key')
    // NZBFinder: anime category from its caps, the second spelling only after the first answered nothing; the other: no category.
    assert.deepEqual(seen.filter((c) => c[0] === 'search').map((c) => [c[1], c[3], c[4]]), [
      ['nzbfinder', 'Pipeline Show', '5070'], ['nzbfinder', titleQueriesOf(target)[1], '5070'], ['custom:api.example-nzb.net', 'Pipeline Show', null]])
    // One indexer's day is spent: the other still answers, and with every one spent the host fails rather than answering nothing.
    seen.length = 0
    SEASONAL.newznabCaps = async ({ indexer }) => indexer.id === 'nzbfinder' ? { ok: false, code: INDEXER_DAILY_LIMIT, caps: null } : { ok: true, caps: null }
    const partial = await fetchUserIndexers(target, { usenet: withIndexers, requestGapMs: 0 })
    assert.deepEqual(partial.map((r) => r.indexer), ['custom:api.example-nzb.net'])
    SEASONAL.newznabCaps = async () => ({ ok: false, code: INDEXER_DAILY_LIMIT, caps: null })
    await assert.rejects(fetchUserIndexers(target, { usenet: withIndexers, requestGapMs: 0 }), (e) => e.code === INDEXER_DAILY_LIMIT)
  } finally {
    SEASONAL.newznabCaps = original.caps
    SEASONAL.searchNewznab = original.search
  }
})

await ok('scheduling: the one Newznab host is asked only with Usenet on and an indexer set up; without one nothing is recorded', async () => {
  const on = hostsFor({ nsfwMode: 'sfw', anilistId: 1, usenetOn: true, amenzbKey: '', newznabIndexers: 2 })
  assert.ok(on.hosts.includes('newznab'))
  for (const opts of [{ usenetOn: true, newznabIndexers: 0 }, { usenetOn: false, newznabIndexers: 2 }]) {
    const { hosts, skipped } = hostsFor({ nsfwMode: 'sfw', anilistId: 1, amenzbKey: '', ...opts })
    assert.ok(!hosts.includes('newznab') && !skipped.some((s) => s.host === 'newznab'), JSON.stringify(opts))
  }
})

await ok('screen: a user indexer\'s post is proven by its own NZB\'s files, never by its title', async () => {
  const row = { title, kind: 'nzb', host: 'newznab', indexer: 'nzbfinder', link: 'https://nzbfinder.ws/getnzb/1.nzb', nzbUrl: 'https://nzbfinder.ws/getnzb/1.nzb',
    guid: 'https://nzbfinder.ws/details/1', infoHash: '', size: String(500 * MiB), seeders: 0, trusted: true }
  const manifest = nzbManifestFromXml(postXml(title, [[`${title}.mkv`, 500 * MiB], [`${title}.par2`, 40000]]), title)
  const screenWith = async (m) => {
    const initialResult = await pickAcceptableRelease([row], pipeline, settings, v2)
    return screenNzbDelivery({ items: [row], target: pipeline, settings, initialResult, ledger: v2,
      confirmExists: createNyaaExistenceChecker({ request: async () => { throw new Error('no nyaa listing to ask') } }), fetchNzbManifest: async () => m })
  }
  const proven = await screenWith(manifest)
  assert.equal(proven.ok, true)
  assert.deepEqual(proven.result.item.nzbSelection.files, [`${title}.mkv`])
  const unread = await screenWith(null)
  assert.equal(unread.ok, false)
  assert.equal(unread.attempts[0].reason, 'unread_delivery_unverified')
})

await ok('search: ameNZB by its AniDB id alone (100 rows), then each spelling without the id, the next only on an empty answer', async () => {
  // ameNZB ignores `q` beside `anime_id` (measured 2026-11-02): the id is asked once, and a post filed under no id needs a title alone.
  const target = { ...pipeline, anidbAid: 4242, rawSearchTitles: ['Pipeline Show', 'Pipeline Show TV'], titles: ['Pipeline Show', 'Pipeline Show TV'] }
  assert.deepEqual(amenzbQueries(target), [{ animeId: 4242, limit: AMENZB_ID_ROWS }, ...titleQueriesOf(target).map((q) => ({ q }))])
  assert.deepEqual(amenzbQueries({ ...target, anidbAid: null }), titleQueriesOf(target).map((q) => ({ q })))
  const original = SEASONAL.searchNewznab
  const seen = []
  const answer = { title, link: `${AMENZB_BASE}/getnzb/7.nzb`, guid: `${AMENZB_BASE}/details/7`, kind: 'nzb', infoHash: '' }
  let answers = (opts) => opts.animeId ? [] : opts.q === titleQueriesOf(target)[1] ? [answer] : []
  SEASONAL.searchNewznab = async (opts) => { seen.push({ animeId: opts.animeId, q: opts.q, limit: opts.limit, apikey: opts.apikey }); return { ok: true, items: answers(opts) } }
  try {
    const rows = await fetchNewznab('amenzb', target, { usenet, requestGapMs: 0 })
    assert.deepEqual(rows, [answer])
    assert.deepEqual(seen.map(({ animeId, q, limit }) => [animeId ?? null, q ?? null, limit ?? null]),
      [[4242, null, AMENZB_ID_ROWS], [null, titleQueriesOf(target)[0], null], [null, titleQueriesOf(target)[1], null]])
    assert.ok(seen.every((call) => call.apikey === 'AME-KEY'))
    seen.length = 0
    answers = (opts) => opts.animeId ? [answer] : []
    assert.deepEqual(await fetchNewznab('amenzb', target, { usenet, requestGapMs: 0 }), [answer])
    assert.equal(seen.length, 1, 'the id answered: no title is asked')
  } finally {
    SEASONAL.searchNewznab = original
  }
})

console.log(`usenet-indexers: ${checks} checks passed`)
