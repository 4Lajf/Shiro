/**
 * Self-test for the Usenet indexers in the dead-hash path (ameNZB, aniNZB: usenetIndexers.js, `searchIndexerHash`, `deadHashNzbRows`).
 *
 * A dead torrent's NZB may come from one of the user's indexers (`info_hash=`) when Anime Tosho has none. It joins only a screen that
 * reads the NZB's own files (`usenetFileProof`), and that screen proves it exactly as it proves a torrent's file list: an unsafe file
 * refuses it, another episode's file refuses it, an NZB whose files cannot be read is refused (no Anime Tosho list, no title proof to
 * fall back on), and a big post is ordered after the posts that fit, never excluded. Its trust is the torrent's own, and nyaa's deletion
 * check asks about the torrent's listing.
 *
 * Credentials: each indexer's key goes to its own host only. Anime Tosho's NZBs (and any lookalike host) are fetched without one, and
 * one indexer's key never reaches the other.
 */
import assert from 'node:assert/strict'

const { nzbIndexerOf, nzbApiKeyFor, indexerApiKey, configuredIndexers, indexerHashRows, isUsenetIndexer, USENET_INDEXER_IDS } =
  await import('../common/modules/seasonal/grab/usenetIndexers.js')
const { AMENZB_BASE, ANINZB_BASE } = await import('../electron/src/main/seasonal/newznabParse.js')
const { nzbManifestFromXml } = await import('../common/modules/seasonal/grab/nzbManifest.js')
const { screenNzbFallback, deadHashNzbRows } = await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { createNyaaExistenceChecker } = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { searchIndexerHash } = await import('../common/modules/seasonal/grab/cascadeSearch.js')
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
const usenet = { ...DEFAULT_SEASONAL.usenet, enabled: true, clientUrl: 'http://sab.invalid', clientApiKey: 'client', amenzbApiKey: 'AME-KEY',
  aninzbApiKey: 'ANI-KEY' }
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
/** What ameNZB answers for `info_hash=` (newznabParse.js `mapNewznabItem`). */
const answer = (extra = {}) => ({ title, link: `${AMENZB_BASE}/getnzb/77.nzb`, nzbUrl: `${AMENZB_BASE}/getnzb/77.nzb`, guid: `${AMENZB_BASE}/details/77`,
  pubDate: '', seeders: 0, trusted: true, remake: false, infoHash: HASH, size: String(500 * MiB), kind: 'nzb', host: 'amenzb', ...extra })
const deadWalk = { ok: false, reason: 'candidate_pool_exhausted', sizeBandHold: null, attempts: [{ reason: 'dead_swarm', result: { item: torrent } }] }

const postXml = (name, files) => `<?xml version="1.0" encoding="utf-8"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"><head><meta type="title">${name}</meta></head>` +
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

await ok('keys: each indexer\'s key goes to its own host only; Anime Tosho, lookalikes and plain http get none', async () => {
  assert.deepEqual(USENET_INDEXER_IDS, ['amenzb', 'aninzb'])
  assert.equal(AMENZB_BASE, 'https://amenzb.moe')
  assert.equal(ANINZB_BASE, 'https://aninzb.moe')
  assert.equal(nzbApiKeyFor('https://amenzb.moe/getnzb/1.nzb', usenet), 'AME-KEY')
  assert.equal(nzbApiKeyFor('https://api.amenzb.moe/getnzb/1.nzb', usenet), 'AME-KEY', 'a subdomain is the same indexer')
  assert.equal(nzbApiKeyFor('https://aninzb.moe/api?t=get&id=1', usenet), 'ANI-KEY')
  for (const url of ['https://feed.animetosho.net/nzb/269775', 'https://amenzb.moe.example.com/getnzb/1.nzb', 'https://notamenzb.moe/x',
    'http://amenzb.moe/getnzb/1.nzb', '', null, 'not a url']) {
    assert.equal(nzbApiKeyFor(url, usenet), '', String(url))
  }
  assert.equal(indexerApiKey({ amenzbApiKey: '  AME  ' }, 'amenzb'), 'AME')
  assert.equal(indexerApiKey(usenet, 'animetosho'), '')
  assert.equal(isUsenetIndexer('animetosho'), false)
  assert.equal(nzbIndexerOf('https://aninzb.moe/api?t=get&id=1'), 'aninzb')
  assert.equal(nzbIndexerOf('https://feed.animetosho.net/nzb/1'), null)
})

await ok('keys: the search sends each indexer its own key, and aniNZB none when the user set none', async () => {
  const calls = []
  const original = SEASONAL.searchNewznab
  SEASONAL.searchNewznab = async (opts) => { calls.push([opts.indexer, opts.apikey, opts.infoHash]); return { ok: true, items: [answer()] } }
  try {
    await searchIndexerHash(HASH, 'amenzb', usenet, [torrent])
    await searchIndexerHash(HASH, 'aninzb', usenet, [torrent])
    await searchIndexerHash(HASH, 'aninzb', { ...usenet, aninzbApiKey: '' }, [torrent])
  } finally {
    SEASONAL.searchNewznab = original
  }
  assert.deepEqual(calls, [['amenzb', 'AME-KEY', HASH], ['aninzb', 'ANI-KEY', HASH], ['aninzb', undefined, HASH]])
})

await ok('settings: indexers are asked only with Usenet on, ameNZB only with its key, aniNZB unless switched off', async () => {
  assert.deepEqual(DEFAULT_SEASONAL.usenet.aninzbApiKey, '')
  assert.deepEqual(configuredIndexers(DEFAULT_SEASONAL.usenet), [], 'off by default')
  assert.deepEqual(configuredIndexers(usenet), ['amenzb', 'aninzb'])
  assert.deepEqual(configuredIndexers({ ...usenet, amenzbApiKey: '' }), ['aninzb'])
  assert.deepEqual(configuredIndexers({ ...usenet, aninzb: false }), ['amenzb'])
})

await ok('an indexer row is the torrent\'s only when the indexer states that hash; its trust is the torrent\'s own', async () => {
  const rows = indexerHashRows([answer(), answer({ infoHash: '' }), answer({ infoHash: '8'.repeat(40) }), answer({ nzbUrl: '', link: '' })], HASH, 'amenzb', [torrent])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].trusted, true)
  assert.equal(rows[0].kind, 'nzb')
  const untrusted = indexerHashRows([answer()], HASH, 'aninzb', [{ ...torrent, trusted: false }])
  assert.deepEqual([untrusted[0].trusted, untrusted[0].host], [false, 'aninzb'], 'the indexer never grants trust the listing lacks')
  assert.equal(indexerHashRows([answer()], HASH, 'amenzb', [])[0].trusted, false)
})

await ok('dead torrent, indexer NZB: proven by its own files, its episode file selected, deletion checked on the torrent\'s listing', async () => {
  const { screened, asked, existence } = await fallback()
  assert.equal(screened.ok, true)
  assert.deepEqual(screened.added.map((row) => [row.host, row.infoHash]), [['amenzb', HASH]])
  assert.deepEqual(asked, [`${AMENZB_BASE}/getnzb/77.nzb`])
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

console.log(`usenet-indexers: ${checks} checks passed`)
