/**
 * Self-test for v17's Usenet fallback in the strict benchmark (scripts/strict-usenet-fallback.mjs): what the probe records after a
 * torrent walk that delivered nothing, the report's replay of that record, and the certificate both compute.
 *
 * Real cases: a torrent whose metadata never arrives and whose Usenet post Anime Tosho's file list proves (certified, replayed from
 * its receipts alone); a dead torrent whose NZB names no listing of its own (checked against the torrent's). Guards: an NZB of a
 * torrent the walk proved wrong never passes, a delivered walk never runs the fallback, a listing-only delivery is not certified,
 * and every forged or missing receipt fails the replay closed.
 */
import assert from 'node:assert/strict'

const {
  runUsenetFallback, replayUsenetFallback, usenetFallbackWalk, usenetFallbackCertified, usenetFallbackUnconfirmed, usenetDeliveryCertification,
  USENET_FALLBACK_PROFILES
} = await import('./strict-usenet-fallback.mjs')
const { createNyaaExistenceChecker } = await import('../common/modules/seasonal/grab/nyaaExistence.js')
const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')
const { nzbSourceListings } = await import('../common/modules/seasonal/grab/verifiedSelection.js')

let checks = 0
async function ok (name, fn) {
  await fn()
  checks++
  console.log(`  ok ${name}`)
}

const PROFILE = 'all_content_verified_selection_v17'
const settings = { ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: false, allowRemake: true,
  autoGrabSize: 'standard', groupPriority: 'equivalent', usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' } }
const ledger = { isSeenHash: () => false, isClaimed: () => false, confirmListingZeros: true, packSizeBySelectedFiles: true }
const target = { anilistId: 1, displayTitle: 'Pipeline Show', titles: ['Pipeline Show'], rawSearchTitles: ['Pipeline Show'],
  nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', seasonHint: 1, resolution: '1080' }
const binding = { strictTransportVersion: 'strict-autograb-transport-v11', cascadeRunId: 'usenet-selftest', notBefore: '2026-10-28T00:00:00.000Z' }
const checkedAt = Date.parse('2026-10-28T01:00:00.000Z')

const torrent = (n, extra = {}) => ({ title: `[ASW] Pipeline Show - 01 [1080p]${n === 1 ? '' : ` (v${n})`}`, infoHash: String(n).repeat(40),
  host: 'nyaa', guid: `https://nyaa.si/view/${n}`, link: `https://nyaa.si/download/${n}.torrent`, kind: 'torrent', trusted: true,
  seeders: 100, size: '500 MiB', ...extra })
const nzbOf = (row, extra = {}) => ({ ...row, kind: 'nzb', host: 'animetosho', guid: `nzb:${row.guid}`, link: `https://feed.animetosho.net/nzb/${row.infoHash.slice(0, 1)}`,
  seeders: null, trusted: false, sourceNyaaUrl: row.guid, ...extra })
/** The pool as the report reads it back: the projection keeps neither field the NZB row carries for the screen. */
const projected = items => items.map(item => {
  const copy = { ...item }
  delete copy.sourceNyaaUrl
  delete copy.listedFiles
  return copy
})
const atRecord = (row, file) => JSON.stringify({ id: 9000 + Number(row.infoHash[0]), title: row.title, torrent_name: row.title,
  info_hash: row.infoHash, files: [{ filename: file, size: 524288000 }] })
const atFetch = records => async url => {
  const body = records[/hash=([a-f\d]{40})$/.exec(url)?.[1]]
  const bytes = new TextEncoder().encode(body || '{}')
  return { status: body ? 200 : 404, url, body: null, arrayBuffer: async () => bytes.buffer }
}
// The deletion check's Anime Tosho hash lookup (a post naming no listing, G1) reads `hashRecords`, by hash.
const nyaa = (statuses, hashRecords = {}) => createNyaaExistenceChecker({ binding, now: () => checkedAt,
  request: async url => statuses[url.split('/').pop()] === 'error' ? { error: 'fetch failed' } : { status: statuses[url.split('/').pop()] ?? 200 },
  lookupByHash: async url => {
    const body = hashRecords[/hash=([a-f\d]{40})$/.exec(url)?.[1]]
    return body === 'error' ? { error: 'fetch failed' } : { status: 200, json: body || '{}' }
  } })

/** One probe run and its replay over the projected pool. */
async function roundTrip (items, { walk, statuses = {}, records = {}, hashRecords = {}, mutate = null, walkExistence = [], replayItems = projected(items) } = {}) {
  const record = await runUsenetFallback({ walk, items, target, settings, ledger, confirmExists: nyaa(statuses, hashRecords), fetchImpl: atFetch(records),
    fullPoolResult: { ok: false } })
  const tampered = structuredClone(record)
  mutate?.(tampered)
  const replayed = await replayUsenetFallback({ record: tampered, profileVersion: PROFILE, items: replayItems,
    walk: usenetFallbackWalk({ reason: walk.reason, sizeBandHold: walk.sizeBandHold, attempts: (walk.attempts || []).map(a => ({ reason: a.reason, infoHash: a.result?.item?.infoHash })) }),
    target, settings, ledger: { ...ledger, scrapeSeeders: async () => { throw new Error('no scrape') } }, walkExistence, fullPoolResult: { ok: false }, binding })
  return { record, replayed }
}

const t1 = torrent(1)
const n1 = nzbOf(t1)
const proven = { [t1.infoHash]: atRecord(t1, '[ASW] Pipeline Show - 01 [1080p].mkv') }
const metadataTimeout = { ok: false, reason: 'candidate_pool_exhausted', sizeBandHold: null,
  attempts: [{ reason: 'delivery_unavailable', result: { item: t1 } }] }

await ok('real case: a torrent whose metadata never arrives; its Usenet post, proven by Anime Tosho\'s file list, is certified and replays', async () => {
  const { record, replayed } = await roundTrip([t1, n1], { walk: metadataTimeout, records: proven })
  assert.equal(record.screen.ok, true)
  assert.deepEqual(record.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.equal(usenetFallbackCertified(record), true)
  assert.deepEqual(record.nzbRows, [{ index: 1, sourceNyaaUrl: t1.guid, listedFiles: null }])
  assert.equal(record.screen.listedFilesFetches[0].status, 'fetched')
  assert.deepEqual(replayed, { issues: [], certification: record.certification })
  assert.equal(USENET_FALLBACK_PROFILES[PROFILE], record.screenVersion)
})

await ok('real case: a dead torrent no walk tried; its bare NZB is checked against the torrent\'s listing (deleted: refused)', async () => {
  const dead = torrent(2, { seeders: 0 })
  const bare = nzbOf(dead)
  delete bare.sourceNyaaUrl
  const cascadeEnding = usenetFallbackWalk({ reason: 'no_seeders' })
  const records = { [dead.infoHash]: atRecord(dead, '[ASW] Pipeline Show - 01 [1080p] (v2).mkv') }
  const deleted = await roundTrip([dead, bare], { walk: cascadeEnding, statuses: { 2: 404 }, records })
  assert.deepEqual(deleted.record.screen.attempts.map(a => [a.reason, a.nyaaExistence?.url]), [['deleted_on_nyaa', dead.guid]])
  assert.equal(deleted.record.certification.verdict, 'not_delivered')
  assert.deepEqual(deleted.replayed.issues, [])
  const exists = await roundTrip([dead, bare], { walk: cascadeEnding, records })
  assert.deepEqual(exists.record.certification, { verdict: 'certified', reason: 'usenet_delivery' })
  assert.deepEqual(exists.replayed.issues, [])
  // Unconfirmed: the row waits, like a torrent nyaa could not vouch for.
  const waiting = await roundTrip([dead, bare], { walk: cascadeEnding, statuses: { 2: 'error' }, records })
  assert.equal(usenetFallbackUnconfirmed(waiting.record), true)
  assert.deepEqual(waiting.replayed.issues, [])
})

await ok('guard: an NZB of a torrent the walk proved wrong never passes, and a forged certificate is refused', async () => {
  const wrong = { ...metadataTimeout, attempts: [{ reason: 'contradicted_delivery', result: { item: t1 } }] }
  const { record, replayed } = await roundTrip([t1, n1], { walk: wrong, records: proven })
  assert.equal(record.screen, null)
  assert.deepEqual(record.certification, { verdict: 'not_applicable', reason: null })
  assert.deepEqual(replayed.issues, [])
  for (const reason of ['unsafe_torrent', 'deleted_on_nyaa', 'not_trusted']) {
    const refused = await roundTrip([t1, n1], { walk: { ...wrong, attempts: [{ reason, result: { item: t1 } }] }, records: proven })
    assert.equal(refused.record.screen, null, reason)
  }
  const forged = await roundTrip([t1, n1], { walk: wrong, records: proven,
    mutate: r => { r.certification = { verdict: 'certified', reason: 'usenet_delivery' } } })
  assert.deepEqual(forged.replayed.issues, ['usenet_certification_mismatch'])
  // ...and so is a record that hides the walk's refusal.
  const hidden = await replayUsenetFallback({ record: (await roundTrip([t1, n1], { walk: metadataTimeout, records: proven })).record, profileVersion: PROFILE,
    items: projected([t1, n1]), walk: usenetFallbackWalk({ reason: 'candidate_pool_exhausted', attempts: [{ reason: 'contradicted_delivery', infoHash: t1.infoHash }] }),
    target, settings, ledger, walkExistence: [], fullPoolResult: { ok: false }, binding })
  assert.deepEqual(hidden.issues, ['usenet_listed_files_receipt_unused', 'usenet_screen_mismatch', 'usenet_certification_mismatch'])
})

await ok('guard: a torrent delivery is never followed by an NZB, and no ending outside the fallback\'s runs it', async () => {
  await assert.rejects(runUsenetFallback({ walk: { ok: true, reason: 'verified_delivery' }, items: [t1, n1], target, settings, ledger,
    confirmExists: nyaa({}), fetchImpl: atFetch(proven) }), /usenet_fallback_after_delivery/)
  for (const reason of ['existence_unconfirmed', 'no_result', 'nyaa_unavailable']) {
    const { record } = await roundTrip([t1, n1], { walk: { ...metadataTimeout, reason }, records: proven })
    assert.equal(record.screen, null, reason)
  }
  // Held by an in-band torrent still pending: no fallback; held only by a row the walk can never attempt: the fallback runs.
  assert.equal((await roundTrip([t1, n1], { walk: { ...metadataTimeout, reason: 'over_size_band', sizeBandHold: 'attempt' }, records: proven })).record.screen, null)
  const undeliverable = await roundTrip([t1, n1], { walk: { ...metadataTimeout, reason: 'over_size_band', sizeBandHold: 'undeliverable' }, records: proven })
  assert.equal(undeliverable.record.certification.verdict, 'certified')
  assert.deepEqual(undeliverable.record.walk, { reason: 'over_size_band', sizeBandHold: 'undeliverable' })
})

await ok('guard: a delivery on the listing alone, or a list of other bytes, is no file proof', async () => {
  const listingOnly = await roundTrip([t1, n1], { walk: metadataTimeout, records: {} })
  assert.equal(listingOnly.record.screen.ok, true)
  assert.deepEqual(listingOnly.record.certification, { verdict: 'refused', reason: 'usenet_files_unproven' })
  assert.deepEqual(listingOnly.replayed.issues, [])
  // A file list whose bytes are not the NZB's (an indexer matched the hash by itself) proves nothing of it.
  const otherBytes = await roundTrip([t1, { ...n1, size: '5 GiB' }], { walk: metadataTimeout, records: proven })
  assert.notEqual(otherBytes.record.certification.verdict, 'certified')
  // Trust as for the torrent: without a nyaa listing to confirm, an NZB its tracker does not trust is not certified.
  const t3 = torrent(3, { host: 'animetosho', guid: 'at-3', link: 'magnet:?xt=urn:btih:' + '3'.repeat(40) })
  const n3 = { ...nzbOf(t3), sourceNyaaUrl: undefined, guid: 'nzb:at-3' }
  delete n3.sourceNyaaUrl
  const t3Records = { [t3.infoHash]: atRecord(t3, '[ASW] Pipeline Show - 01 [1080p] (v3).mkv') }
  // G1: the post names no listing, so its deletion check goes through Anime Tosho's record of its hash (here another tracker's).
  const otherTracker = { [t3.infoHash]: JSON.stringify({ id: 9003, info_hash: t3.infoHash, source: 'nekobt', nyaa_id: -3 }) }
  const untrusted = await roundTrip([t3, n3], { walk: { ...metadataTimeout, attempts: [] }, records: t3Records, hashRecords: otherTracker })
  assert.equal(untrusted.record.screen.ok, true)
  assert.equal(untrusted.record.screen.attempts[0].nyaaExistence.verdict, 'unlisted')
  assert.deepEqual(untrusted.record.certification, { verdict: 'refused', reason: 'usenet_not_trusted' })
  assert.deepEqual(untrusted.replayed.issues, [])
  assert.deepEqual(usenetDeliveryCertification(null, target, new Map()), { verdict: 'not_applicable', reason: null })
})

await ok('G1: a post naming no listing is deletion-checked through its torrent\'s hash, and the replay reads that receipt', async () => {
  const t3 = torrent(3, { host: 'animetosho', guid: 'at-3', link: 'magnet:?xt=urn:btih:' + '3'.repeat(40) })
  const n3 = { ...nzbOf(t3), guid: 'nzb:at-3' }
  delete n3.sourceNyaaUrl
  const records = { [t3.infoHash]: atRecord(t3, '[ASW] Pipeline Show - 01 [1080p] (v3).mkv') }
  const listed = { [t3.infoHash]: JSON.stringify({ id: 9003, info_hash: t3.infoHash, source: 'nyaa', nyaa_id: 33 }) }
  const walk = { ...metadataTimeout, attempts: [] }
  // nyaa deleted the listing Anime Tosho's record names: the post is that payload, refused.
  const deleted = await roundTrip([t3, n3], { walk, records, hashRecords: listed, statuses: { 33: 404 } })
  assert.deepEqual(deleted.record.screen.attempts.map(a => [a.reason, a.nyaaExistence?.lookup, a.nyaaExistence?.url]),
    [['deleted_on_nyaa', 'listed', 'https://nyaa.si/view/33']])
  assert.equal(deleted.record.certification.verdict, 'not_delivered')
  assert.deepEqual(deleted.replayed.issues, [])
  // A lookup that does not answer, or Anime Tosho's own post of a hash it has no record of, waits like an unconfirmed torrent.
  for (const hashRecords of [{ [t3.infoHash]: 'error' }, {}]) {
    const waiting = await roundTrip([t3, n3], { walk, records, hashRecords })
    assert.equal(usenetFallbackUnconfirmed(waiting.record), true)
    assert.deepEqual(waiting.replayed.issues, [])
  }
  // Still on nyaa: delivered; the replay rejects the receipt rebound to another hash, or dropped.
  const exists = await roundTrip([t3, n3], { walk, records, hashRecords: listed })
  assert.equal(exists.record.screen.ok, true)
  assert.deepEqual(exists.replayed.issues, [])
  const rebound = await roundTrip([t3, n3], { walk, records, hashRecords: listed, mutate: r => { r.screen.attempts[0].nyaaExistence.infoHash = '4'.repeat(40) } })
  assert.equal(rebound.replayed.issues[0], 'usenet_existence_receipt_missing')
  const dropped = await roundTrip([t3, n3], { walk, records, hashRecords: listed, mutate: r => { r.screen.attempts[0].nyaaExistence = null } })
  assert.equal(dropped.replayed.issues[0], 'usenet_existence_receipt_missing')
  const forged = await roundTrip([t3, n3], { walk, records, hashRecords: listed, statuses: { 33: 404 },
    mutate: r => { r.screen.attempts[0].nyaaExistence.status = 200; r.screen.attempts[0].nyaaExistence.verdict = 'exists' } })
  // A receipt rewritten to "exists" over a refusal no longer replays to the recorded screen.
  assert.ok(forged.replayed.issues.includes('usenet_screen_mismatch'), JSON.stringify(forged.replayed.issues))
})

await ok('replay fails closed: forged, missing or rebound receipts and listings', async () => {
  // Each forgery is refused by the issue that names it (the screen or certificate it changes may add more).
  const refusedBy = async (mutate, issue) => {
    const issues = (await roundTrip([t1, n1], { walk: metadataTimeout, records: proven, mutate })).replayed.issues
    assert.equal(issues[0], issue, JSON.stringify(issues))
  }
  await refusedBy(r => { r.screen.listedFilesFetches[0].json = r.screen.listedFilesFetches[0].json.replace('- 01', '- 02') }, 'usenet_listed_files_receipt_invalid')
  await refusedBy(r => { r.screen.listedFilesFetches = [] }, 'usenet_listed_files_receipt_missing')
  await refusedBy(r => { r.screen.listedFilesFetches.push(r.screen.listedFilesFetches[0]) }, 'usenet_listed_files_receipt_unused')
  await refusedBy(r => { r.screen.attempts[0].nyaaExistence = null }, 'usenet_existence_receipt_missing')
  await refusedBy(r => { r.screen.attempts[0].nyaaExistence.cascadeRunId = 'another-run' }, 'usenet_nyaa_existence_receipt_binding_invalid')
  await refusedBy(r => { r.screen.attempts[0].nyaaExistence.status = 404 }, 'usenet_nyaa_existence_receipt_verdict_mismatch')
  await refusedBy(r => { r.nzbRows[0].sourceNyaaUrl = 'https://nyaa.si/view/7' }, 'usenet_source_listing_conflict')
  await refusedBy(r => { r.nzbRows[0].index = 0 }, 'usenet_nzb_rows_invalid')
  await refusedBy(r => { r.walk.reason = 'no_seeders' }, 'usenet_fallback_walk_mismatch')
  await refusedBy(r => { r.screenVersion = 'nzb-fallback-v0' }, 'usenet_fallback_record_invalid')
  await refusedBy(r => { r.screen.attempts[0].decision = 'rejected' }, 'usenet_screen_mismatch')
  // A recorded absence of the NZB's own listing is filled from its torrent by the screen itself: the deletion check still runs.
  const { replayed } = await roundTrip([t1, n1], { walk: metadataTimeout, records: proven, mutate: r => { r.nzbRows = [] } })
  assert.deepEqual(replayed.issues, [])
  // The walk's receipts serve a listing the walk asked about; a conflicting second receipt for it is refused.
  const first = (await roundTrip([t1, n1], { walk: metadataTimeout, records: proven })).record.screen.attempts[0].nyaaExistence
  const conflicting = await roundTrip([t1, n1], { walk: metadataTimeout, records: proven, walkExistence: [{ ...first, checkedAt: '2026-10-28T02:00:00.000Z' }] })
  assert.deepEqual(conflicting.replayed.issues, ['usenet_existence_receipt_conflict'])
  // Older profiles carry no fallback.
  assert.deepEqual((await replayUsenetFallback({ record: {}, profileVersion: 'all_content_verified_selection_v16', items: [], walk: metadataTimeout,
    target, settings, ledger, binding })).issues, ['usenet_fallback_record_invalid'])
})

await ok('the listings the screen borrows come from the pool\'s torrents only', async () => {
  const listings = nzbSourceListings([t1, n1, { ...torrent(4), guid: 'at-4', link: 'magnet:?xt=urn:btih:' + '4'.repeat(40), host: 'animetosho' }])
  assert.deepEqual([...listings], [[t1.infoHash, t1.guid]])
  // The picker never ranks an NZB with Usenet off: the walk's own settings keep NZBs out of every torrent pick.
  const picked = await pickAcceptableRelease([n1], target, settings, ledger)
  assert.equal(picked.ok, false)
})

console.log(`strict usenet fallback selftest ok (${checks} checks)`)
