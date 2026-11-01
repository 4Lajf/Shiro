/**
 * Self-test for owner rule I3 (2026-10-31: a delivery whose seeders nobody measured is no pass; send it to Usenet), spec audit item 5:
 * a verified torrent the walk delivers with its swarm uncounted (`verified_delivery_availability_unknown`) is followed by the NZB
 * screen (verifiedSelection.js `screenNzbFallback`, ledger `unknownSwarmUsenet`), and a Usenet post its own files prove replaces it.
 *
 * Cases: an Anime Tosho post of the same files, proven by the NZB it reads, replaces the torrent; a post proven by its listing alone
 * does not (`nzb_not_file_proven`, the torrent stays); without the flag, without the files screen, or after any other delivery
 * nothing runs; the unmeasured torrent's own hash is asked first. Benchmark: profile v65 records the screen after such a walk,
 * replays it from the record, and certifies the post; an older profile still refuses to follow a delivery.
 */
import assert from 'node:assert/strict'

const { screenNzbFallback, AVAILABILITY_UNKNOWN_REASON, NZB_NOT_FILE_PROVEN_REASON, NZB_FALLBACK_UNKNOWN_SWARM_VERSION } =
  await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { nzbManifestFromXml } = await import('../common/modules/seasonal/grab/nzbManifest.js')
const { createNyaaExistenceChecker } = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')
const { runUsenetFallback, replayUsenetFallback, usenetFallbackWalk, usenetFallbackAfterUnknownSwarm, unknownSwarmDelivery,
  strictUsenetFallbackLedger, USENET_FALLBACK_PROFILES, usenetFallbackReadsNzb, usenetFallbackDeadHashLookups,
  NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION } = await import('./strict-usenet-fallback.mjs')

let checks = 0
async function ok (name, fn) {
  await fn()
  checks++
  console.log(`  ok ${name}`)
}

const MiB = 1024 ** 2
const settings = { ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: true, allowRemake: true, autoGrabSize: 'standard',
  groupPriority: 'equivalent', usenet: { ...DEFAULT_SEASONAL.usenet, enabled: true, preferDelivery: 'auto', clientUrl: 'http://sab.invalid', clientApiKey: 'k' } }
const target = { anilistId: 2, displayTitle: 'Pipeline Show', title: 'Pipeline Show', titles: ['Pipeline Show'], rawSearchTitles: ['Pipeline Show'],
  nextEpisode: 1, episodes: 12, latestAired: 12, format: 'TV', seasonHint: 1, resolution: '1080', duration: 24 }
const file = '[ASW] Pipeline Show - 01 [1080p].mkv'
const torrent = { title: '[ASW] Pipeline Show - 01 [1080p]', infoHash: '5'.repeat(40), host: 'nyaa', guid: 'https://nyaa.si/view/5',
  link: 'https://nyaa.si/download/5.torrent', kind: 'torrent', trusted: true, seeders: null, size: String(500 * MiB) }
const post = { ...torrent, kind: 'nzb', host: 'animetosho', guid: 'nzb:https://nyaa.si/view/5', link: 'https://feed.animetosho.net/nzb/5',
  nzbUrl: 'https://feed.animetosho.net/nzb/5', seeders: null, trusted: false, sourceNyaaUrl: torrent.guid }
const postXml = `<?xml version="1.0" encoding="utf-8"?><nzb xmlns="http://www.newzbin.com/DTD/2003/nzb"><head><meta type="title">${post.title}</meta></head>` +
  `<file poster="p" date="1" subject="${post.title} [1/1] - &quot;${file}&quot; yEnc (1/1) ${500 * MiB}"><groups><group>a.b.test</group></groups>` +
  `<segments><segment bytes="${Math.ceil(500 * MiB * 1.02)}" number="1">m1@x</segment></segments></file></nzb>`
const manifest = nzbManifestFromXml(postXml)
const unmeasured = { ok: true, reason: AVAILABILITY_UNKNOWN_REASON, result: { item: torrent },
  attempts: [{ reason: AVAILABILITY_UNKNOWN_REASON, result: { item: torrent } }] }
const ledger = { isSeenHash: () => false, isClaimed: () => false, nzbFilesPending: true, usenetFileProof: true, nzbManifestPending: true,
  unknownSwarmUsenet: true }
const exists = createNyaaExistenceChecker({ request: async () => ({ status: 200 }) })

await ok('real case: an unmeasured torrent whose Anime Tosho post its own NZB proves is replaced by that post', async () => {
  const screen = await screenNzbFallback({ walk: unmeasured, items: [torrent, post], target, settings, ledger, confirmExists: exists,
    fetchNzbManifest: async () => manifest })
  assert.equal(screen.ok, true)
  assert.equal(screen.result.item.kind, 'nzb')
  assert.deepEqual(screen.result.item.nzbSelection, { source: 'nzb', archive: false, files: [file] })
  assert.deepEqual(screen.attempts.map((a) => [a.decision, a.reason, a.files?.verdict]), [['accepted', 'nzb_delivery', 'accepted']])
})

await ok('guard: a post proven by its listing alone never replaces the torrent: nzb_not_file_proven, nothing delivered by the screen', async () => {
  const screen = await screenNzbFallback({ walk: unmeasured, items: [torrent, post], target, settings, ledger, confirmExists: exists,
    fetchNzbManifest: async () => null })
  assert.equal(screen.ok, false)
  assert.equal(screen.reason, NZB_NOT_FILE_PROVEN_REASON)
  assert.equal(screen.result, null)
  // The screen did deliver it on the listing (the first-pick screen would), so the attempt is kept for the record.
  assert.deepEqual(screen.attempts.map((a) => [a.decision, a.reason]), [['accepted', 'nzb_delivery']])
  // nyaa could not vouch for the post: the torrent stays (the screen ends existence_unconfirmed, ok false).
  const unconfirmed = await screenNzbFallback({ walk: unmeasured, items: [torrent, post], target, settings, ledger,
    confirmExists: createNyaaExistenceChecker({ request: async () => ({ error: 'timeout' }) }), fetchNzbManifest: async () => manifest })
  assert.equal(unconfirmed.ok, false)
  assert.equal(unconfirmed.reason, 'existence_unconfirmed')
})

await ok('guard: a file-proven post nobody vouched for (untrusted, no confirmed nyaa listing) never replaces the torrent', async () => {
  // Kamen no Maid Guy (3616) in the 2026-11-01 replay: an Anime Tosho post of a torrent with no nyaa listing displaced a verified torrent.
  const atTorrent = { ...torrent, host: 'animetosho', guid: 'at-5', link: `magnet:?xt=urn:btih:${torrent.infoHash}` }
  const bare = { ...post, sourceNyaaUrl: undefined }
  delete bare.sourceNyaaUrl
  const walk = { ...unmeasured, result: { item: atTorrent }, attempts: [{ reason: AVAILABILITY_UNKNOWN_REASON, result: { item: atTorrent } }] }
  // The post names no listing, so its deletion check reads Anime Tosho's record of its hash (G1): another tracker's torrent, never on
  // nyaa, so nothing confirms it (no lookup at all would end the screen existence_unconfirmed, keeping the torrent too).
  const exists = createNyaaExistenceChecker({ request: async () => ({ status: 200 }),
    lookupByHash: async () => ({ status: 200, json: JSON.stringify({ id: 5, info_hash: torrent.infoHash, source: 'nekobt', nyaa_id: -5 }) }) })
  const screen = await screenNzbFallback({ walk, items: [atTorrent, bare], target, settings, ledger, confirmExists: exists,
    fetchNzbManifest: async () => manifest })
  assert.equal(screen.ok, false)
  assert.equal(screen.reason, NZB_NOT_FILE_PROVEN_REASON)
  assert.deepEqual(screen.attempts.map((a) => [a.decision, a.files?.verdict]), [['accepted', 'accepted']], 'proven by its files, but not trusted')
  // The same post marked trusted by its tracker does replace it.
  const trusted = await screenNzbFallback({ walk, items: [atTorrent, { ...bare, trusted: true }], target, settings, ledger, confirmExists: exists,
    fetchNzbManifest: async () => manifest })
  assert.equal(trusted.ok, true)
})

await ok('guard: no flag, no files screen, or any other delivered walk: nothing runs', async () => {
  const run = (walk, l) => screenNzbFallback({ walk, items: [torrent, post], target, settings, ledger: l, confirmExists: exists,
    fetchNzbManifest: async () => manifest })
  assert.equal(await run(unmeasured, { ...ledger, unknownSwarmUsenet: false }), null)
  assert.equal(await run(unmeasured, { ...ledger, usenetFileProof: false }), null)
  assert.equal(await run({ ...unmeasured, reason: 'verified_delivery' }, ledger), null)
  assert.equal(await run({ ...unmeasured, ok: false }, ledger), null, 'an unknown-availability ending is never a failed walk')
})

await ok('the unmeasured torrent\'s own hash is asked first, then the pick\'s dead torrents, each once', async () => {
  const asked = []
  await screenNzbFallback({ walk: unmeasured, items: [torrent], target, settings, ledger, confirmExists: exists, fetchNzbManifest: async () => manifest,
    deadHashes: [{ reason: 'no_seeders', hash: '6'.repeat(40) }, { reason: 'no_seeders', hash: torrent.infoHash }],
    lookupHash: async (hash) => { asked.push(hash); return null } })
  assert.deepEqual(asked, [torrent.infoHash, '6'.repeat(40)])
})

await ok('benchmark v65: the screen after an unmeasured delivery is recorded, replayed from its record and certified', async () => {
  const PROFILE = 'all_content_verified_selection_v65'
  assert.equal(USENET_FALLBACK_PROFILES[PROFILE], NZB_FALLBACK_UNKNOWN_SWARM_VERSION)
  assert.equal(usenetFallbackAfterUnknownSwarm(PROFILE), true)
  assert.equal(usenetFallbackAfterUnknownSwarm('all_content_verified_selection_v64'), false)
  assert.equal(unknownSwarmDelivery(unmeasured, PROFILE), true)
  assert.equal(unknownSwarmDelivery({ ...unmeasured, reason: 'verified_delivery' }, PROFILE), false)
  assert.equal(strictUsenetFallbackLedger({}, NZB_FALLBACK_UNKNOWN_SWARM_VERSION).unknownSwarmUsenet, true)
  const binding = { strictTransportVersion: 'strict-autograb-transport-v11', cascadeRunId: 'unknown-swarm', notBefore: '2026-11-01T00:00:00.000Z' }
  const nyaa = createNyaaExistenceChecker({ binding, now: () => Date.parse('2026-11-01T01:00:00.000Z'), request: async () => ({ status: 200 }) })
  // Anime Tosho's file list of the torrent the post mirrors (the benchmark reads no NZB itself).
  const record = JSON.stringify({ id: 9005, title: torrent.title, torrent_name: torrent.title, info_hash: torrent.infoHash,
    files: [{ filename: file, size: 500 * MiB }] })
  const fetchImpl = async (url) => ({ status: 200, url, body: null, arrayBuffer: async () => new TextEncoder().encode(record).buffer })
  const strict = { ...settings, usenet: { ...settings.usenet, enabled: false } }
  const base = { isSeenHash: () => false, isClaimed: () => false, packSizeBySelectedFiles: true }
  const ran = await runUsenetFallback({ walk: unmeasured, items: [torrent, post], target, settings: strict, ledger: base, confirmExists: nyaa,
    fetchImpl, fullPoolResult: { ok: true, item: torrent }, deadHashes: [], screenVersion: NZB_FALLBACK_UNKNOWN_SWARM_VERSION })
  assert.deepEqual(ran.walk, { reason: AVAILABILITY_UNKNOWN_REASON, sizeBandHold: null, delivered: torrent.infoHash })
  assert.equal(ran.screen.ok, true)
  assert.deepEqual(ran.screen.attempts.map((a) => [a.reason, a.files?.source, a.files?.verdict]), [['nzb_delivery', 'listed', 'accepted']])
  assert.deepEqual(ran.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  const walk = usenetFallbackWalk({ reason: AVAILABILITY_UNKNOWN_REASON, delivered: torrent.infoHash,
    attempts: [{ reason: AVAILABILITY_UNKNOWN_REASON, infoHash: torrent.infoHash }] })
  const projected = [torrent, post].map((item) => { const copy = { ...item }; delete copy.sourceNyaaUrl; return copy })
  const replayed = await replayUsenetFallback({ record: ran, profileVersion: PROFILE, items: projected, walk, target, settings: strict, ledger: base,
    walkExistence: [], fullPoolResult: { ok: true, item: torrent }, binding, deadHashes: [] })
  assert.deepEqual(replayed, { issues: [], certification: ran.certification })
  // A record claiming another delivered torrent no longer matches the walk the report rebuilds.
  const moved = await replayUsenetFallback({ record: { ...ran, walk: { ...ran.walk, delivered: '7'.repeat(40) } }, profileVersion: PROFILE,
    items: projected, walk, target, settings: strict, ledger: base, walkExistence: [], fullPoolResult: { ok: true, item: torrent }, binding, deadHashes: [] })
  assert.deepEqual(moved.issues, ['usenet_fallback_walk_mismatch'])
  // An older profile's fallback never follows a delivery.
  await assert.rejects(runUsenetFallback({ walk: unmeasured, items: [torrent, post], target, settings: strict, ledger: base, confirmExists: nyaa,
    fetchImpl, fullPoolResult: { ok: true, item: torrent }, deadHashes: [], screenVersion: USENET_FALLBACK_PROFILES.all_content_verified_selection_v64 }),
  /usenet_fallback_after_delivery/)
})

await ok('benchmark v67 (v66 + v65): one screen reads the post\'s own NZB after an unmeasured delivery, recorded and replayed', async () => {
  const PROFILE = 'all_content_verified_selection_v67'
  assert.equal(USENET_FALLBACK_PROFILES[PROFILE], NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION)
  assert.equal(usenetFallbackAfterUnknownSwarm(PROFILE), true)
  assert.equal(usenetFallbackReadsNzb(PROFILE), true)
  assert.equal(usenetFallbackDeadHashLookups(PROFILE), true)
  assert.deepEqual(Object.entries(strictUsenetFallbackLedger({}, NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION)).sort(),
    [['nzbFilesPending', true], ['nzbManifestPending', true], ['unknownSwarmUsenet', true], ['usenetFileProof', true]])
  // v65 and v66 keep their own screens.
  assert.equal(usenetFallbackReadsNzb('all_content_verified_selection_v65'), false)
  assert.equal(usenetFallbackAfterUnknownSwarm('all_content_verified_selection_v66'), false)
  const binding = { strictTransportVersion: 'strict-autograb-transport-v11', cascadeRunId: 'unknown-swarm-v67', notBefore: '2026-11-01T00:00:00.000Z' }
  const nyaa = createNyaaExistenceChecker({ binding, now: () => Date.parse('2026-11-01T01:00:00.000Z'), request: async () => ({ status: 200 }) })
  // Anime Tosho lists no files of the torrent (404); the post's own NZB is served.
  const fetchImpl = async (url) => {
    const body = url === post.nzbUrl ? postXml : null
    const bytes = new TextEncoder().encode(body ?? '{}')
    return { status: body ? 200 : 404, url, body: null, arrayBuffer: async () => bytes.buffer }
  }
  const strict = { ...settings, usenet: { ...settings.usenet, enabled: false } }
  const base = { isSeenHash: () => false, isClaimed: () => false, packSizeBySelectedFiles: true }
  const ran = await runUsenetFallback({ walk: unmeasured, items: [torrent, post], target, settings: strict, ledger: base, confirmExists: nyaa,
    fetchImpl, fullPoolResult: { ok: true, item: torrent }, deadHashes: [], screenVersion: NZB_FALLBACK_NZB_READ_UNKNOWN_SWARM_VERSION })
  assert.deepEqual(ran.walk, { reason: AVAILABILITY_UNKNOWN_REASON, sizeBandHold: null, delivered: torrent.infoHash })
  assert.deepEqual(ran.screen.attempts.map((a) => [a.reason, a.files?.source, a.files?.verdict]), [['nzb_delivery', 'nzb', 'accepted']])
  assert.equal(ran.screen.nzbManifestFetches.length, 1)
  assert.deepEqual(ran.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  const walk = usenetFallbackWalk({ reason: AVAILABILITY_UNKNOWN_REASON, delivered: torrent.infoHash,
    attempts: [{ reason: AVAILABILITY_UNKNOWN_REASON, infoHash: torrent.infoHash }] })
  const projected = [torrent, post].map((item) => { const copy = { ...item }; delete copy.sourceNyaaUrl; return copy })
  assert.deepEqual(await replayUsenetFallback({ record: ran, profileVersion: PROFILE, items: projected, walk, target, settings: strict, ledger: base,
    walkExistence: [], fullPoolResult: { ok: true, item: torrent }, binding, deadHashes: [] }), { issues: [], certification: ran.certification })
})

console.log(`unknown swarm usenet selftest ok (${checks} checks)`)
