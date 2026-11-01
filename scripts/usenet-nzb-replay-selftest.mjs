/**
 * Self-test for spec audit item 10 (2026-11-01): the benchmark's Usenet screen reads each post's own NZB, as AutoGrab does, from
 * receipts the report replays (scripts/strict-usenet-fallback.mjs, profile v66).
 *
 * Real case: the YakuboEncodes Cowboy Bebop pack NZB (scripts/usenet-file-proof.fixture.nzb). Its receipt rebuilds exactly the
 * manifest the NZB itself gives (`nzbManifestFromXml`); with Anime Tosho holding no file list of its torrent, v66 proves episode 1 by
 * the NZB's own files and certifies it, where v64 has only the batch listing and delivers nothing (`unread_delivery_unverified`). Guards:
 * a forged, dropped, extra or rebound receipt fails the replay closed; an older profile's record carries no NZB stream.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const { runUsenetFallback, replayUsenetFallback, usenetFallbackWalk, fetchUsenetNzbManifestReceipt, nzbManifestFromReceipt,
  usenetNzbManifestReceiptIssues, usenetFallbackReadsNzb, strictUsenetFallbackLedger, USENET_FALLBACK_PROFILES, NZB_FALLBACK_NZB_READ_VERSION } =
  await import('./strict-usenet-fallback.mjs')
const { nzbManifestFromXml } = await import('../common/modules/seasonal/grab/nzbManifest.js')
const { createNyaaExistenceChecker } = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')

let checks = 0
async function ok (name, fn) {
  await fn()
  checks++
  console.log(`  ok ${name}`)
}

const xml = readFileSync(new URL('./usenet-file-proof.fixture.nzb', import.meta.url), 'utf8')
const settings = { ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: false, allowRemake: true, autoGrabSize: 'standard',
  groupPriority: 'equivalent', usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' } }
const target = { anilistId: 1, displayTitle: 'Cowboy Bebop', title: 'Cowboy Bebop', titles: ['Cowboy Bebop'], rawSearchTitles: ['Cowboy Bebop'],
  nextEpisode: 1, episodes: 26, latestAired: 26, format: 'TV', seasonHint: 1, resolution: '1080', duration: 24 }
const title = '[YakuboEncodes] Cowboy Bebop - 01 ~ 26 + Movie [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1]'
const torrent = { title, infoHash: '9fb439a81e07747607a8266376afae6dbe0b78ee', host: 'nyaa', guid: 'https://nyaa.si/view/1250000',
  link: 'https://nyaa.si/download/1250000.torrent', kind: 'torrent', trusted: true, seeders: 0, size: '10614521872', isBatch: true }
const post = { ...torrent, kind: 'nzb', host: 'animetosho', guid: 'nzb:269775', link: 'https://feed.animetosho.net/nzb/269775',
  nzbUrl: 'https://feed.animetosho.net/nzb/269775', seeders: null, trusted: false, sourceNyaaUrl: torrent.guid }
const ep01 = '[YakuboEncodes] Cowboy Bebop - 01 [BD 1080p 10bit][x265 HEVC][Dual Audio 5.1].mkv'
const binding = { strictTransportVersion: 'strict-autograb-transport-v11', cascadeRunId: 'nzb-replay', notBefore: '2026-11-01T00:00:00.000Z' }
const nyaa = () => createNyaaExistenceChecker({ binding, now: () => Date.parse('2026-11-01T01:00:00.000Z'), request: async () => ({ status: 200 }) })
/** Anime Tosho has no record of the torrent (404); the NZB URL serves `nzbBody`. */
const transport = (nzbBody = xml) => async (url) => {
  const body = url === post.nzbUrl ? nzbBody : null
  const bytes = new TextEncoder().encode(body ?? '{}')
  return { status: body ? 200 : 404, url, body: null, arrayBuffer: async () => bytes.buffer }
}
const base = { isSeenHash: () => false, isClaimed: () => false, packSizeBySelectedFiles: true }
const walk = usenetFallbackWalk({ reason: 'no_seeders' })
const PROFILE = 'all_content_verified_selection_v66'
const run = (profile, fetchImpl = transport()) => runUsenetFallback({ walk, items: [torrent, post], target, settings, ledger: base, confirmExists: nyaa(),
  fetchImpl, fullPoolResult: { ok: false }, deadHashes: [], screenVersion: USENET_FALLBACK_PROFILES[profile] })
const projected = [torrent, post].map((item) => { const copy = { ...item }; delete copy.sourceNyaaUrl; return copy })
const replay = (record, profile = PROFILE) => replayUsenetFallback({ record, profileVersion: profile, items: projected, walk, target, settings,
  ledger: base, walkExistence: [], fullPoolResult: { ok: false }, binding, deadHashes: [] })

await ok('a receipt rebuilds the manifest the NZB itself gives, and is bound to its post', async () => {
  const receipt = await fetchUsenetNzbManifestReceipt(post, transport())
  assert.equal(receipt.status, 'fetched')
  assert.equal(receipt.files.length, 18)
  assert.equal(receipt.title, title)
  assert.deepEqual(nzbManifestFromReceipt(receipt, post), nzbManifestFromXml(xml, post.title))
  assert.deepEqual(usenetNzbManifestReceiptIssues(receipt, post), [])
  assert.deepEqual(usenetNzbManifestReceiptIssues(receipt, { ...post, nzbUrl: 'https://feed.animetosho.net/nzb/1' }), ['usenet_nzb_manifest_receipt_unbound'])
  assert.deepEqual(usenetNzbManifestReceiptIssues({ ...receipt, files: [{ ...receipt.files[0], segments: 0 }] }, post), ['usenet_nzb_manifest_receipt_invalid'])
  assert.deepEqual(usenetNzbManifestReceiptIssues({ ...receipt, sha256: 'x' }, post), ['usenet_nzb_manifest_receipt_invalid'])
  // A failed fetch is a receipt too, and no manifest.
  const failed = await fetchUsenetNzbManifestReceipt(post, transport(null))
  assert.deepEqual(failed, { version: 'usenet-nzb-manifest-v1', url: post.nzbUrl, status: 'unavailable', reason: 'http_404' })
  assert.equal(nzbManifestFromReceipt(failed, post), null)
  assert.deepEqual(usenetNzbManifestReceiptIssues(failed, post), [])
})

await ok('real case: Anime Tosho lists no files of the torrent; v66 proves episode 1 by the NZB itself and certifies it, v64 cannot', async () => {
  assert.equal(usenetFallbackReadsNzb(PROFILE), true)
  assert.equal(usenetFallbackReadsNzb('all_content_verified_selection_v64'), false)
  assert.equal(strictUsenetFallbackLedger({}, NZB_FALLBACK_NZB_READ_VERSION).nzbManifestPending, true)
  const record = await run(PROFILE)
  assert.equal(record.screenVersion, NZB_FALLBACK_NZB_READ_VERSION)
  assert.deepEqual(record.screen.attempts.map((a) => [a.decision, a.reason, a.files?.source, a.files?.verdict]), [['accepted', 'nzb_delivery', 'nzb', 'accepted']])
  assert.equal(record.screen.attempts[0].files.selected.at(-1).split('/').at(-1), ep01)
  assert.equal(record.screen.nzbManifestFetches.length, 1)
  assert.deepEqual(record.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.deepEqual(await replay(record), { issues: [], certification: record.certification })
  // v64 reads no NZB: Anime Tosho's missing list leaves the batch listing, which proves no episode: nothing is delivered.
  const older = await run('all_content_verified_selection_v64')
  assert.equal(Object.hasOwn(older.screen, 'nzbManifestFetches'), false)
  assert.deepEqual(older.certification, { verdict: 'not_delivered', reason: 'unread_delivery_unverified' })
  assert.deepEqual((await replay(older, 'all_content_verified_selection_v64')).issues, [])
})

await ok('an NZB that cannot be fetched leaves the screen where v64 is, and replays', async () => {
  const record = await run(PROFILE, transport(null))
  assert.equal(record.screen.nzbManifestFetches[0].status, 'unavailable')
  assert.deepEqual(record.certification, { verdict: 'not_delivered', reason: 'unread_delivery_unverified' })
  assert.deepEqual((await replay(record)).issues, [])
})

await ok('replay fails closed: a forged, dropped, extra or misplaced NZB receipt', async () => {
  const record = await run(PROFILE)
  const tamper = (fn) => { const copy = structuredClone(record); fn(copy); return copy }
  // Episode 1's file renamed to episode 2 in the receipt: the replayed screen no longer matches what was recorded.
  const forged = await replay(tamper((r) => { r.screen.nzbManifestFetches[0].files[1].subject = r.screen.nzbManifestFetches[0].files[1].subject.replace('Bebop - 01 [BD', 'Bebop - 02 [BD') }))
  assert.ok(forged.issues.includes('usenet_screen_mismatch'), JSON.stringify(forged.issues))
  assert.deepEqual((await replay(tamper((r) => { r.screen.nzbManifestFetches = [] }))).issues[0], 'usenet_nzb_manifest_receipt_missing')
  assert.ok((await replay(tamper((r) => { r.screen.nzbManifestFetches.push(r.screen.nzbManifestFetches[0]) }))).issues.includes('usenet_nzb_manifest_receipt_unused'))
  assert.equal((await replay(tamper((r) => { r.screen.nzbManifestFetches[0].url = 'https://feed.animetosho.net/nzb/1' }))).issues[0], 'usenet_nzb_manifest_receipt_unbound')
  // The stream belongs to v66 only: dropped from a v66 record, or carried by an older one, the record is invalid.
  assert.deepEqual((await replay(tamper((r) => { delete r.screen.nzbManifestFetches }))).issues, ['usenet_fallback_record_invalid'])
  const older = await run('all_content_verified_selection_v64')
  older.screen.nzbManifestFetches = []
  assert.deepEqual((await replay(older, 'all_content_verified_selection_v64')).issues, ['usenet_fallback_record_invalid'])
})

console.log(`usenet nzb replay selftest ok (${checks} checks)`)
