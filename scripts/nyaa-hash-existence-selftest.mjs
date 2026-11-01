// Deletion safety for torrents that name no nyaa listing of their own (owner rule G1: releases deleted from nyaa can be
// malware, fail closed). Anime Tosho's record of the hash names the listing to check, says the torrent came from another
// tracker, or does not answer; and the strict report replays each receipt against the torrent it gated.
import assert from 'node:assert/strict'
import {
  createNyaaExistenceChecker, nyaaExistenceAttemptOutcome, nyaaExistenceReceiptIssues, nyaaHashLookupUrl, nyaaHashLookupApplies,
  NYAA_HASH_EXISTENCE_VERSION, NYAA_DELETED_REASON, NYAA_EXISTENCE_UNCONFIRMED_REASON
} from '../common/modules/seasonal/grab/nyaaExistence.js'

const HASH = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const atRow = { host: 'animetosho', animetoshoListed: true, infoHash: HASH, title: '[G] Show - 01 [1080p].mkv' }
const seadexRow = { host: 'seadex', infoHash: HASH, title: '[G] Show S01 [BD 1080p]', link: 'https://example.org/torrents/1' }
const nyaaRow = { host: 'nyaa', infoHash: HASH, nyaaUrl: 'https://nyaa.si/view/7' }
const lookupUrl = nyaaHashLookupUrl(atRow)
assert.equal(lookupUrl, `https://feed.animetosho.net/json?show=torrent&hash=${HASH}`)

/** A checker whose Anime Tosho answers `record` (an object, `{}` for a miss, or a thrown error) and nyaa `status`. */
function checker ({ record, status = 200, lookup = true }) {
  const asked = { nyaa: [], tosho: [] }
  const check = createNyaaExistenceChecker({
    now: () => Date.parse('2026-10-31T00:00:00Z'),
    request: async url => { asked.nyaa.push(url); return { status } },
    lookupByHash: lookup
      ? async url => {
        asked.tosho.push(url)
        if (record instanceof Error) throw record
        if (record === 'http500') return { status: 500, error: 'http_500' }
        return { status: 200, json: JSON.stringify(record) }
      }
      : null
  })
  return { check, asked }
}

// 1. AT's record names the nyaa listing: that listing is checked, a deleted one refused.
{
  const { check, asked } = checker({ record: { id: 1, info_hash: HASH, source: 'nyaa', nyaa_id: 42, nyaa_subdom: null }, status: 404 })
  const receipt = await check(atRow)
  assert.equal(receipt.version, NYAA_HASH_EXISTENCE_VERSION)
  assert.equal(receipt.lookup, 'listed')
  assert.equal(receipt.url, 'https://nyaa.si/view/42')
  assert.equal(receipt.verdict, 'deleted')
  assert.deepEqual(asked, { tosho: [lookupUrl], nyaa: ['https://nyaa.si/view/42'] })
  assert.deepEqual(nyaaExistenceAttemptOutcome(receipt), { decision: 'rejected', reason: NYAA_DELETED_REASON })
  assert.deepEqual(nyaaExistenceReceiptIssues(receipt, atRow), [])
  // The same receipt cannot stand for another torrent, nor claim a listing its record does not name.
  assert.deepEqual(nyaaExistenceReceiptIssues(receipt, { ...atRow, infoHash: OTHER }), ['nyaa_existence_receipt_identity_mismatch'])
  assert.deepEqual(nyaaExistenceReceiptIssues({ ...receipt, url: 'https://nyaa.si/view/43', nyaaId: 43 }, atRow), ['nyaa_existence_receipt_identity_mismatch'])
  assert.deepEqual(nyaaExistenceReceiptIssues({ ...receipt, verdict: 'exists' }, atRow), ['nyaa_existence_receipt_verdict_mismatch'])
  // One lookup per hash per run.
  await check(atRow)
  assert.equal(asked.tosho.length, 1)
}

// 2. A sukebei listing is checked on sukebei; an unknown subdomain names no listing it can check (fail closed).
{
  const { check } = checker({ record: { id: 1, info_hash: HASH, source: 'nyaa', nyaa_id: 42, nyaa_subdom: 'sukebei' } })
  const receipt = await check(atRow)
  assert.equal(receipt.url, 'https://sukebei.nyaa.si/view/42')
  assert.equal(receipt.verdict, 'exists')
  assert.equal(nyaaExistenceAttemptOutcome(receipt), null)
  const odd = await checker({ record: { id: 1, info_hash: HASH, source: 'nyaa', nyaa_id: 42, nyaa_subdom: 'other' } }).check(atRow)
  assert.equal(odd.verdict, 'unknown')
  assert.deepEqual(nyaaExistenceAttemptOutcome(odd), { decision: 'unproven', reason: NYAA_EXISTENCE_UNCONFIRMED_REASON })
  assert.deepEqual(nyaaExistenceReceiptIssues(odd, atRow), [])
}

// 3. AT's record names another tracker (nekoBT): never on nyaa, the trust rules decide; nyaa is not asked.
{
  const { check, asked } = checker({ record: { id: 1, info_hash: HASH, source: 'nekobt', nyaa_id: -178896 } })
  const receipt = await check(atRow)
  assert.equal(receipt.lookup, 'unlisted')
  assert.equal(receipt.verdict, 'unlisted')
  assert.equal(nyaaExistenceAttemptOutcome(receipt), null)
  assert.deepEqual(asked.nyaa, [])
  assert.deepEqual(nyaaExistenceReceiptIssues(receipt, atRow), [])
  // A receipt claiming "unlisted" over a record that names a nyaa listing is refused.
  assert.deepEqual(nyaaExistenceReceiptIssues({ ...receipt, lookupRecord: { source: 'nyaa', nyaaId: 5, nyaaSubdom: null } }, atRow),
    ['nyaa_existence_receipt_verdict_mismatch'])
}

// 4. AT has no record of the hash: a SeaDex row on another tracker was never on nyaa; a row AT listed itself is no answer.
{
  const seadex = await checker({ record: {} }).check(seadexRow)
  assert.equal(seadex.lookup, 'not_indexed')
  assert.equal(seadex.verdict, 'unlisted')
  assert.equal(nyaaExistenceAttemptOutcome(seadex), null)
  assert.deepEqual(nyaaExistenceReceiptIssues(seadex, seadexRow), [])
  const listed = await checker({ record: {} }).check(atRow)
  assert.equal(listed.lookup, 'not_indexed')
  assert.equal(listed.verdict, 'unknown')
  assert.deepEqual(nyaaExistenceAttemptOutcome(listed), { decision: 'unproven', reason: NYAA_EXISTENCE_UNCONFIRMED_REASON })
  assert.deepEqual(nyaaExistenceReceiptIssues(listed, atRow), [])
  // The SeaDex reading cannot be replayed onto the Anime Tosho row.
  assert.deepEqual(nyaaExistenceReceiptIssues(seadex, atRow), ['nyaa_existence_receipt_verdict_mismatch'])
}

// 5. No answer: a failed lookup, an HTTP error, another torrent's record, or no lookup at all fails closed.
for (const [label, opts, row] of [
  ['thrown', { record: new Error('socket hang up') }, seadexRow],
  ['http 500', { record: 'http500' }, seadexRow],
  ['other torrent', { record: { id: 1, info_hash: OTHER, source: 'nyaa', nyaa_id: 42 } }, seadexRow],
  ['no lookup', { record: {}, lookup: false }, seadexRow],
  ['no hash', { record: {} }, { host: 'seadex', title: 'x' }]
]) {
  const { check, asked } = checker(opts)
  const receipt = await check(row)
  assert.equal(receipt.verdict, 'unknown', label)
  assert.equal(receipt.lookup, 'unknown', label)
  assert.ok(receipt.error, label)
  assert.deepEqual(nyaaExistenceAttemptOutcome(receipt), { decision: 'unproven', reason: NYAA_EXISTENCE_UNCONFIRMED_REASON }, label)
  assert.deepEqual(asked.nyaa, [], label)
  if (row.infoHash) assert.deepEqual(nyaaExistenceReceiptIssues(receipt, row), [], label)
}

// 6. A row naming its own listing keeps the direct check (no lookup); an NZB naming neither a source nor a hash stays outside
// the gate.
{
  const { check, asked } = checker({ record: {} })
  const receipt = await check(nyaaRow)
  assert.equal(receipt.version, 'nyaa-existence-v1')
  assert.deepEqual(asked.tosho, [])
  assert.equal(await check({ kind: 'nzb', host: 'amenzb', title: '[G] Show - 01 [1080p]' }), null)
  assert.equal(nyaaHashLookupApplies({ kind: 'nzb', host: 'animetosho', infoHash: HASH, sourceNyaaUrl: 'https://nyaa.si/view/7' }), false)
  // Recorded runs before the hash route carried no receipt for these rows; that stays readable.
  assert.deepEqual(nyaaExistenceReceiptIssues(null, atRow), [])
  // A run whose profile has the hash route (v46) must carry the receipt.
  const strict = { strictTransportVersion: 'v11', cascadeRunId: 'r', notBefore: '2026-10-31T00:00:00Z', requireHashReceipt: true }
  assert.deepEqual(nyaaExistenceReceiptIssues(null, atRow, strict), ['nyaa_existence_receipt_missing'])
  assert.deepEqual(nyaaExistenceReceiptIssues(null, { kind: 'nzb', host: 'amenzb', title: 'x' }, strict), [])
  // A v1 receipt cannot stand in for the hash route.
  assert.deepEqual(nyaaExistenceReceiptIssues(receipt, atRow), ['nyaa_existence_receipt_invalid'])
}

// 6b. G1 (spec audit 2026-11-01): an NZB naming no source listing but stating its torrent's hash (an indexer's `info_hash=` post,
// an Anime Tosho post of a torrent whose row named no nyaa id) is checked through that hash, as the torrent would be.
{
  const indexerNzb = { kind: 'nzb', host: 'amenzb', infoHash: HASH, title: '[G] Show - 01 [1080p]', nzbUrl: 'https://amenzb.example/getnzb/1' }
  const atNzb = { kind: 'nzb', host: 'animetosho', animetoshoListed: true, infoHash: HASH, title: '[G] Show - 01 [1080p]' }
  assert.equal(nyaaHashLookupApplies(indexerNzb), true)
  // nyaa deleted the listing the record names: refused as the torrent is.
  const deleted = checker({ record: { id: 1, info_hash: HASH, source: 'nyaa', nyaa_id: 42 }, status: 404 })
  const gone = await deleted.check(indexerNzb)
  assert.equal(gone.version, NYAA_HASH_EXISTENCE_VERSION)
  assert.equal(gone.verdict, 'deleted')
  assert.deepEqual(deleted.asked.nyaa, ['https://nyaa.si/view/42'])
  assert.deepEqual(nyaaExistenceAttemptOutcome(gone), { decision: 'rejected', reason: NYAA_DELETED_REASON })
  assert.deepEqual(nyaaExistenceReceiptIssues(gone, indexerNzb), [])
  // Another tracker's torrent, or one Anime Tosho never saw, was never on nyaa: an indexer's post of it proceeds to the trust rules.
  assert.equal(nyaaExistenceAttemptOutcome(await checker({ record: { id: 1, info_hash: HASH, source: 'nekobt', nyaa_id: -1 } }).check(indexerNzb)), null)
  assert.equal(nyaaExistenceAttemptOutcome(await checker({ record: {} }).check(indexerNzb)), null)
  // Anime Tosho's own post of a hash it has no record of, or any lookup that does not answer, fails closed.
  assert.deepEqual(nyaaExistenceAttemptOutcome(await checker({ record: {} }).check(atNzb)), { decision: 'unproven', reason: NYAA_EXISTENCE_UNCONFIRMED_REASON })
  for (const opts of [{ record: new Error('socket hang up') }, { record: 'http500' }, { record: {}, lookup: false }]) {
    assert.deepEqual(nyaaExistenceAttemptOutcome(await checker(opts).check(indexerNzb)), { decision: 'unproven', reason: NYAA_EXISTENCE_UNCONFIRMED_REASON })
  }
  // A strict run that has the hash route must carry the post's receipt.
  const strict = { strictTransportVersion: 'v11', cascadeRunId: 'r', notBefore: '2026-10-31T00:00:00Z', requireHashReceipt: true }
  assert.deepEqual(nyaaExistenceReceiptIssues(null, indexerNzb, strict), ['nyaa_existence_receipt_missing'])
}

// 7. Bound receipts (strict benchmark) carry the run binding on the hash route too.
{
  const check = createNyaaExistenceChecker({
    now: () => Date.parse('2026-10-31T00:00:10Z'),
    binding: { strictTransportVersion: 'v11', cascadeRunId: 'run-1' },
    request: async () => ({ status: 200 }),
    lookupByHash: async () => ({ status: 200, json: JSON.stringify({ id: 9, info_hash: HASH, source: 'nyaa', nyaa_id: 3 }) })
  })
  const receipt = await check(atRow)
  const expected = { strictTransportVersion: 'v11', cascadeRunId: 'run-1', notBefore: '2026-10-31T00:00:00Z', nowMs: Date.parse('2026-11-01T00:00:00Z') }
  assert.deepEqual(nyaaExistenceReceiptIssues(receipt, atRow, expected), [])
  assert.deepEqual(nyaaExistenceReceiptIssues(receipt, atRow, { ...expected, cascadeRunId: 'run-2' }), ['nyaa_existence_receipt_binding_invalid'])
}

console.log('nyaa-hash-existence-selftest ok')
