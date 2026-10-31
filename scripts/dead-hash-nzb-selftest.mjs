/**
 * Self-test for the v2 NZB fallback (profile v30): Anime Tosho's NZB of a dead torrent the pool holds no NZB row of.
 *
 * Real case (fixtures/deadHashNzb.corpus.mjs, AniList 5256): every accepted release is a dead nyaa torrent and Anime Tosho search never
 * returned their rows, so no NZB was in the pool; the exact-hash record of the [ENG DUB][HEVC] pack names its NZB and its three files,
 * one named for this special. The probe records the lookups as receipts, and the report's replay rebuilds the same delivery from them.
 * Guards: every existing refusal stays (nyaa deleted, unconfirmed existence, a torrent the walk proved wrong), a record without an NZB,
 * bound to another hash or without the torrent's file list adds nothing, at most MAX_DEAD_HASH_NZB_LOOKUPS are asked, a v1 profile asks
 * nothing, and a forged or missing receipt or added row fails the replay closed.
 */
import assert from 'node:assert/strict'

const { runUsenetFallback, replayUsenetFallback, usenetFallbackWalk, usenetFallbackDeadHashLookups, STRICT_USENET_FALLBACK_DEAD_HASH_VERSION } =
  await import('./strict-usenet-fallback.mjs')
const { deadHashNzbRows, deadTorrentHashes, MAX_DEAD_HASH_NZB_LOOKUPS, NZB_FALLBACK_DEAD_HASH_VERSION } =
  await import('../common/modules/seasonal/grab/verifiedSelection.js')
const { createNyaaExistenceChecker } = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { mapAnimetoshoRow } = await import('../electron/src/main/seasonal/animetoshoParse.js')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const fx = await import('../common/modules/seasonal/grab/fixtures/deadHashNzb.corpus.mjs')

let checks = 0
async function ok (name, fn) {
  await fn()
  checks++
  console.log(`  ok ${name}`)
}

const PROFILE = 'all_content_verified_selection_v30'
const PACK = fx.skips[0].hash
const binding = { strictTransportVersion: 'strict-autograb-transport-v11', cascadeRunId: 'dead-hash-selftest', notBefore: '2026-10-30T00:00:00.000Z' }
const checkedAt = Date.parse('2026-10-30T01:00:00.000Z')
const ledger = { isSeenHash: () => false, isClaimed: () => false, confirmListingZeros: true, packSizeBySelectedFiles: true }
const nyaa = (status = 200) => createNyaaExistenceChecker({ binding, now: () => checkedAt,
  request: async () => status === 'error' ? { error: 'fetch failed' } : { status } })
const atFetch = records => async url => {
  const body = records[/hash=([a-f\d]{40})$/.exec(url)?.[1]]
  const bytes = new TextEncoder().encode(body ? JSON.stringify(body) : '{}')
  return { status: body ? 200 : 404, url, body: null, arrayBuffer: async () => bytes.buffer }
}
const probe = async ({ records = fx.records, status = 200, walk = usenetFallbackWalk({ reason: 'no_seeders' }), skips = fx.skips, deadHashes = skips } = {}) =>
  runUsenetFallback({ walk, items: fx.items, target: fx.target, settings: fx.settings, ledger, confirmExists: nyaa(status),
    fetchImpl: atFetch(records), fullPoolResult: null, deadHashes })
const replay = (record, { walk = usenetFallbackWalk({ reason: 'no_seeders' }), deadHashes = fx.skips } = {}) => replayUsenetFallback({
  record, profileVersion: PROFILE, items: fx.items, walk, target: fx.target, settings: fx.settings, ledger, fullPoolResult: null, binding, deadHashes })

await ok('real case: the dead pack\'s Anime Tosho NZB, proven by its own file list, is certified', async () => {
  assert.ok(!fx.items.some(item => item.kind === 'nzb' && item.infoHash === PACK), 'the pool never held this NZB')
  const record = await probe()
  assert.equal(record.version, STRICT_USENET_FALLBACK_DEAD_HASH_VERSION)
  assert.equal(record.screenVersion, NZB_FALLBACK_DEAD_HASH_VERSION)
  assert.deepEqual(record.addedNzbRows.map(row => [row.infoHash, row.link]), [[PACK, 'https://feed.animetosho.net/nzb/138979']])
  assert.equal(record.addedNzbRows[0].sourceNyaaUrl, 'https://nyaa.si/view/899345', 'deletion is checked on the torrent\'s own listing')
  assert.deepEqual(record.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.deepEqual(record.screen.listedFilesFetches.map(receipt => receipt.url), fx.skips.map(skip => `https://feed.animetosho.net/json?show=torrent&hash=${skip.hash}`))
  const accepted = record.screen.attempts.at(-1)
  assert.equal(accepted.index, fx.items.length, 'an added row is indexed after the pool')
})

await ok('real case: the report\'s replay rebuilds the same delivery from the receipts alone', async () => {
  const record = await probe()
  const replayed = await replay(record)
  assert.deepEqual(replayed.issues, [])
  assert.deepEqual(replayed.certification, record.certification)
})

await ok('nyaa deleted the pack\'s listing: its Usenet post is refused like the torrent', async () => {
  const record = await probe({ status: 404 })
  assert.notEqual(record.certification.verdict, 'certified')
  assert.equal(record.screen.attempts[0].reason, 'deleted_on_nyaa')
})

await ok('nyaa cannot vouch for the listing: nothing is delivered, the next poll asks again', async () => {
  const record = await probe({ status: 'error' })
  assert.equal(record.screen.reason, 'existence_unconfirmed')
  assert.notEqual(record.certification.verdict, 'certified')
})

await ok('a torrent the walk proved wrong is never asked about', async () => {
  const walk = usenetFallbackWalk({ reason: 'candidate_pool_exhausted', attempts: [{ reason: 'contradicted_delivery', infoHash: PACK }] })
  const record = await probe({ walk })
  assert.ok(!record.screen.listedFilesFetches.some(receipt => receipt.url.endsWith(PACK)))
  assert.deepEqual(record.addedNzbRows, [])
  assert.notEqual(record.certification.verdict, 'certified')
})

await ok('a record without an NZB, bound to another hash or without the torrent\'s file list adds nothing', async () => {
  const pack = fx.records[PACK]
  for (const forged of [{ ...pack, nzb_url: null }, { ...pack, info_hash: '0'.repeat(40) }, { ...pack, files: [] }]) {
    const record = await probe({ records: { ...fx.records, [PACK]: forged } })
    assert.deepEqual(record.addedNzbRows, [])
    assert.notEqual(record.certification.verdict, 'certified')
  }
})

await ok('a hash the pool already holds an NZB of is not asked again; at most MAX_DEAD_HASH_NZB_LOOKUPS are asked', async () => {
  const asked = []
  const lookup = async hash => { asked.push(hash); return null }
  const covered = [{ kind: 'nzb', infoHash: 'a'.repeat(40) }]
  const hashes = ['a', 'b', 'c', 'd', 'e', 'f', '1', '2', '3'].map(c => c.repeat(40))
  const { asked: n } = await deadHashNzbRows(covered, hashes, lookup)
  assert.equal(n, MAX_DEAD_HASH_NZB_LOOKUPS)
  assert.deepEqual(asked, hashes.slice(1, 1 + MAX_DEAD_HASH_NZB_LOOKUPS))
  assert.deepEqual(deadTorrentHashes([{ reason: 'no_seeders', hash: 'B'.repeat(40) }, { reason: 'wrong_episode', hash: 'c'.repeat(40) }],
    [{ reason: 'dead_swarm', infoHash: 'd'.repeat(40) }, { reason: 'dead_swarm', result: { item: { infoHash: 'b'.repeat(40) } } }]),
  ['b'.repeat(40), 'd'.repeat(40)])
})

await ok('profiles v30, v43, v44 and v47 ask; v28 and v34 records keep the v1 shape and ask nothing', async () => {
  assert.equal(usenetFallbackDeadHashLookups(PROFILE), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v43'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v44'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v46'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v47'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v41'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v52'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v37'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v59'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v49'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v60'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v62'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v42'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v54'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v38'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v53'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v64'), true)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v28'), false)
  assert.equal(usenetFallbackDeadHashLookups('all_content_verified_selection_v34'), false)
  const record = await probe({ deadHashes: null })
  assert.equal(record.version, 'strict-usenet-fallback-v1')
  assert.equal(record.screen, null)
  assert.ok(!Object.hasOwn(record, 'addedNzbRows'))
})

await ok('a forged added row, a missing receipt or a v1-shaped record fails the replay closed', async () => {
  const record = await probe()
  const forged = { ...record, addedNzbRows: [{ ...record.addedNzbRows[0], link: 'https://example.invalid/evil.nzb' }] }
  assert.ok((await replay(forged)).issues.includes('usenet_added_nzb_rows_mismatch'))
  const missing = { ...record, screen: { ...record.screen, listedFilesFetches: record.screen.listedFilesFetches.slice(1) } }
  assert.notDeepEqual((await replay(missing)).issues, [])
  const { addedNzbRows, ...v1shape } = record
  assert.deepEqual((await replay(v1shape)).issues, ['usenet_fallback_record_invalid'])
})

await ok('app: with a Usenet downloader ready, the pick over the dead pool plus the added row takes the proven NZB', async () => {
  // The pick-fails-no_seeders state: the accepted releases, every one dead.
  const dead = fx.items.filter(item => fx.skips.some(skip => skip.hash === item.infoHash))
  const lookup = async hash => fx.records[hash] ? mapAnimetoshoRow(fx.records[hash]) : null
  const { rows } = await deadHashNzbRows(dead, deadTorrentHashes(fx.skips), lookup)
  assert.deepEqual(rows.map(row => row.infoHash), [PACK])
  const settings = { ...fx.settings, usenet: { ...fx.settings.usenet, enabled: true, preferDelivery: 'auto', clientUrl: 'http://sab.invalid', clientApiKey: 'k' } }
  assert.equal((await pickAcceptableRelease(dead, fx.target, settings, ledger)).reason, 'no_seeders')
  const pick = await pickAcceptableRelease([...dead, ...rows], fx.target, settings, ledger)
  assert.equal(pick.ok, true)
  assert.equal(pick.item.kind, 'nzb')
  assert.equal(pick.item.infoHash, PACK)
})

console.log(`dead-hash nzb selftest: ${checks} checks passed`)
