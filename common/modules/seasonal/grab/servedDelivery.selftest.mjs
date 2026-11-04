// AutoGrab takes the index server's answer (servedDelivery.js, port audit 6 G1): the served delivery is taken as served, a served
// "nothing deliverable" stands, private-only and dangerous selections are refused, continuity sends a listed other line to the
// local path, and an episode without a usable answer goes local (until POST /rank).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { servedDeliveryFor } from './servedDelivery.js'

const hex = (c) => c.repeat(40)
const row = (c, title, extra = {}) => ({ infoHash: hex(c), title, kind: 'torrent', link: `https://nyaa.si/download/${c.charCodeAt(0)}.torrent`, ...extra })
const rows = [row('a', '[SubsPlease] Show - 05 (1080p) [ABCD].mkv'), row('b', '[Erai-raws] Show - 05 [720p][Multiple Subtitle].mkv')]
const answer = {
  v: 3, pass: true, kind: 'torrent',
  delivered: { hash: hex('a'), attempt: 0, via: 'torrent' },
  group: 'SubsPlease',
  pick: { ok: true, winner: { hash: hex('a'), group: 'SubsPlease', matchedEpisode: 5 }, ranked: [{ hash: hex('a'), group: 'SubsPlease', title: rows[0].title }, { hash: hex('b'), group: 'Erai-raws', title: rows[1].title }] },
  selectedFiles: [{ index: 0, path: '[SubsPlease] Show - 05 (1080p) [ABCD].mkv' }],
  handoff: { torrentUrl: 'https://nyaa.si/download/97.torrent', wantedEpisodes: [5], fileIndexHints: [], seasonHint: null, runtimeProof: null },
  privatelyAvailable: []
}

// The served delivery is taken: its own row, the hand-off, the proven files, the group, the matched episode.
{
  const got = servedDeliveryFor({ answer, rows })
  assert.equal(got.decision, 'take')
  assert.equal(got.item, rows[0])
  assert.equal(got.handoff.torrentUrl, 'https://nyaa.si/download/97.torrent')
  assert.deepEqual(got.selectedFiles, answer.selectedFiles)
  assert.deepEqual([got.group, got.matchedEpisode], ['SubsPlease', 5])
  // The same group as last time: taken.
  assert.equal(servedDeliveryFor({ answer, rows, prefs: { lastPlayedGroup: 'SubsPlease', lastPlayedLine: { resolution: 1080 } } }).decision, 'take')
}

// No answer, or one the app cannot act on: the local path (until /rank).
assert.deepEqual(servedDeliveryFor({ answer: null, rows }), { decision: 'local', reason: 'no_served_answer' })
assert.equal(servedDeliveryFor({ answer: { ...answer, delivered: { hash: hex('c'), via: 'torrent' } }, rows }).reason, 'served_row_missing',
  'a delivered release the served rows no longer list (deleted since)')
assert.equal(servedDeliveryFor({ answer: { ...answer, delivered: { hash: 'nope', via: 'torrent' } }, rows }).reason, 'served_delivery_unnamed')

// The server answered "nothing deliverable": that answer stands, with its reason; nothing local runs.
{
  const failed = { ...answer, delivered: null, pass: false, failureReason: 'no_seeders', reasonInfo: { summary: 'Every release is dead.' }, retry: { transient: false } }
  const got = servedDeliveryFor({ answer: failed, rows })
  assert.equal(got.decision, 'refuse')
  assert.equal(got.reason, 'no_seeders')
  assert.equal(got.detail.message, 'Every release is dead.')
  assert.equal(got.detail.served, true)
  assert.equal(servedDeliveryFor({ answer: { ...failed, failureReason: 'nyaa_existence_unconfirmed', retry: { transient: true } }, rows }).detail.transient, true)
}

// Private-tracker-only: never auto-downloaded (owner 2026-11-03).
assert.deepEqual(servedDeliveryFor({ answer: { ...answer, privatelyAvailable: [{ hash: hex('a'), title: 'x', trackerHosts: ['bakabt.me'] }] }, rows }).reason, 'private_tracker_only')

// A dangerous file in the served selection refuses the release (R32: the file screens run on every release).
{
  const got = servedDeliveryFor({ answer: { ...answer, selectedFiles: [{ index: 0, path: 'Show - 05.mkv' }, { index: 1, path: 'setup.exe' }] }, rows })
  assert.equal(got.decision, 'refuse')
  assert.equal(got.reason, 'unsafe_torrent')
  assert.deepEqual(got.detail.dangerousFiles, ['setup.exe'])
}

// Continuity first (owner 2026-11-01): the show's last group wins where the answer lists it; otherwise the served release is taken.
assert.deepEqual(servedDeliveryFor({ answer, rows, prefs: { lastPlayedGroup: 'Erai-raws' } }), { decision: 'local', reason: 'continuity_elsewhere' })
assert.equal(servedDeliveryFor({ answer, rows, prefs: { lastPlayedGroup: 'SubsPlease', lastPlayedLine: { resolution: 720 } } }).decision, 'take',
  'no 720p SubsPlease release is listed: the served one is taken')
assert.equal(servedDeliveryFor({ answer, rows, prefs: { lastPlayedGroup: 'Judas' } }).decision, 'take', 'a last group the answer does not list')

// A Usenet delivery is taken by its post identity.
{
  const nzbRow = { kind: 'nzb', guid: 'nzb:amenzb:abc', title: '[G] Show - 05 [NZB]', nzb: { indexer: 'amenzb', id: 'abc' }, infoHash: '' }
  const usenet = { ...answer, kind: 'nzb', delivered: { hash: null, via: 'usenet' }, selectedFiles: [],
    usenet: { delivered: { nzb: { indexer: 'amenzb', id: 'abc' }, nzbSelectedFiles: ['Show - 05.mkv'] } } }
  const got = servedDeliveryFor({ answer: usenet, rows: [...rows, nzbRow] })
  assert.equal(got.decision, 'take')
  assert.equal(got.item, nzbRow)
  assert.deepEqual(got.selectedFiles, [{ index: 0, path: 'Show - 05.mkv' }])
  assert.equal(servedDeliveryFor({ answer: usenet, rows }).reason, 'served_row_missing')
}

// AutoGrab asks the served answer before its own search, and every local pick/walk call is tagged for the G1-G10 deletion.
{
  const client = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
  assert.ok(client.indexOf('servedDeliveryFor(') > 0 && client.indexOf('servedDeliveryFor(') < client.indexOf('await searchCandidatePool('), 'served answer first')
  for (const call of ['await searchCandidatePool(', 'await pickAcceptableRelease(', 'await screenNzbDelivery({', 'await selectVerifiedRelease({',
    'await TORRENT.inspectSeasonalCandidate({', 'await screenNzbFallback({', 'SEASONAL.toshoByHash(', 'SEASONAL.nzbManifest(']) {
    const lines = client.split('\n').filter((l) => l.includes(call))
    assert.ok(lines.length && lines.every((l) => l.includes('G1-local-until-rank')), `every call tagged: ${call}`)
  }
  const enqueue = readFileSync(new URL('./enqueue.js', import.meta.url), 'utf8')
  assert.match(enqueue, /served\.selectedFiles\.map\(\(f\) => f\.index\)/, 'the served proven files are the worker\'s file hints')
}

console.log('servedDelivery selftest: ok')
