// AutoGrab takes the index server's pick (servedDelivery.js, port audit G1): the served delivery is taken as served, a served
// "nothing deliverable" stands, private-only and dangerous selections are refused, continuity on another listed line, a release
// already tried or no usable answer send the episode to POST /rank, whose pick (`rankedDeliveryFor`) is taken with the same rules.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { servedDeliveryFor, rankedDeliveryFor, itemOfRankRow, pickTitle } from './servedDelivery.js'
import { takenLineOf } from './releaseLine.js'
import { servedPreflight, liveSeedersOf, servedExistenceOf } from './servedPreflight.js'
import { TRACKER_CHECK_DEADLINE_MS } from './trackerHealth.js'
import { servedNzbIdentity, servedNzbUrl, KEYLESS_NZB_SITES, SERVED_NZB_INDEXERS } from './usenetIndexers.js'
import { reasonInfo } from './reasons.js'
import { nzbBlockedReason } from './usenetReady.js'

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

// No answer, or one the app cannot act on: POST /rank's.
assert.deepEqual(servedDeliveryFor({ answer: null, rows }), { decision: 'rank', reason: 'no_served_answer' })
assert.deepEqual(servedDeliveryFor({ answer, rows, excludeHashes: [hex('A')] }), { decision: 'rank', reason: 'served_delivery_tried' }, 'a release already tried')
assert.equal(servedDeliveryFor({ answer: { ...answer, delivered: { hash: hex('c'), via: 'torrent' } }, rows }).reason, 'served_row_missing',
  'a delivered release the served rows no longer list (deleted since)')
assert.equal(servedDeliveryFor({ answer: { ...answer, delivered: { hash: 'nope', via: 'torrent' } }, rows }).reason, 'served_delivery_unnamed')

// The server answered "nothing deliverable": that answer stands, with its reason; nothing local runs.
{
  const failed = { ...answer, delivered: null, pass: false, failureReason: 'no_seeders', reasonInfo: { summary: 'Every release is dead.' }, retry: { transient: false } }
  const got = servedDeliveryFor({ answer: failed, rows })
  assert.equal(got.decision, 'refuse')
  assert.equal(got.reason, 'no_seeders')
  assert.equal(got.detail.message, null, 'the app words the code itself, not the server summary')
  assert.equal(servedDeliveryFor({ answer: { ...failed, failureReason: 'wrong_group', detail: { message: 'Waiting for SubsPlease.' } }, rows }).detail.message,
    'Waiting for SubsPlease.', 'the detail message (the groups waited for) still passes')
  assert.equal(got.detail.served, true)
  assert.equal(servedDeliveryFor({ answer: { ...failed, failureReason: 'nyaa_existence_unconfirmed', retry: { transient: true } }, rows }).detail.transient, true)
}

// Private-tracker-only: never auto-downloaded (session safety addition).
assert.deepEqual(servedDeliveryFor({ answer: { ...answer, privatelyAvailable: [{ hash: hex('a'), title: 'x', trackerHosts: ['bakabt.me'] }] }, rows }).reason, 'private_tracker_only')

// A dangerous file in the served selection refuses the release (R32: the file screens run on every release).
{
  const got = servedDeliveryFor({ answer: { ...answer, selectedFiles: [{ index: 0, path: 'Show - 05.mkv' }, { index: 1, path: 'setup.exe' }] }, rows })
  assert.equal(got.decision, 'refuse')
  assert.equal(got.reason, 'unsafe_torrent')
  assert.deepEqual(got.detail.dangerousFiles, ['setup.exe'])
}

// Continuity first (owner 2026-11-01): the show's last group wins where the answer lists it; otherwise the served release is taken.
assert.deepEqual(servedDeliveryFor({ answer, rows, prefs: { lastPlayedGroup: 'Erai-raws' } }), { decision: 'rank', reason: 'continuity_elsewhere' })
assert.equal(servedDeliveryFor({ answer, rows, prefs: { lastPlayedGroup: 'SubsPlease', lastPlayedLine: { resolution: 720 } } }).decision, 'take',
  'no 720p SubsPlease release is listed: the served one is taken')
assert.equal(servedDeliveryFor({ answer, rows, prefs: { lastPlayedGroup: 'Judas' } }).decision, 'take', 'a last group the answer does not list')

// Port audit 9 G5: the line is group, resolution AND size band per episode (owner 2026-11-01: "the same sub group size preferences
// etc"), read as releaseLine.js `lineContinuityRank` reads it; an unknown size is no difference.
{
  const GB = 1_000_000_000
  const MB = 1_000_000
  const mini = row('1', '[SubsPlease] Show - 05 (1080p) [HEVC].mkv', { size: 400 * MB })
  const std = row('2', '[SubsPlease] Show - 05 (1080p) [AVC].mkv', { size: 1.4 * GB })
  const big = row('3', '[SubsPlease] Show - 05 (1080p) [BD].mkv', { size: 2.5 * GB })
  const servedOf = (r, releaseLine) => ({
    ...answer,
    delivered: { hash: r.infoHash, via: 'torrent' },
    group: 'SubsPlease',
    pick: { ok: true, winner: { hash: r.infoHash, group: 'SubsPlease', matchedEpisode: 5 }, ranked: [] },
    ...(releaseLine ? { releaseLine } : {})
  })
  const prefs = { lastPlayedGroup: 'SubsPlease', lastPlayedLine: { resolution: '1080', bytesPerEpisode: 1.4 * GB } }
  const decide = (served, listed, o = {}) => servedDeliveryFor({ answer: served, rows: listed.map((r) => ({ ...r, releaseGroup: 'SubsPlease' })), prefs, ...o })
  // Served in another size band (mini) while the remembered standard encode is listed: /rank's, with `lastUsed`.
  assert.deepEqual(decide(servedOf(mini, { resolution: '1080', bytesPerEpisode: 400 * MB }), [mini, std]), { decision: 'rank', reason: 'continuity_elsewhere' })
  // Its size from the row itself when the served answer states no line (a single episode: its own size).
  assert.deepEqual(decide(servedOf({ ...mini, episodesCovered: 1 }), [{ ...mini, episodesCovered: 1 }, std]), { decision: 'rank', reason: 'continuity_elsewhere' })
  // The same band: taken. The remembered band not listed: the served one is taken.
  assert.equal(decide(servedOf(std, { resolution: '1080', bytesPerEpisode: 1.4 * GB }), [mini, std]).decision, 'take')
  assert.equal(decide(servedOf(mini, { resolution: '1080', bytesPerEpisode: 400 * MB }), [mini, big]).decision, 'take', 'no standard SubsPlease row: served taken')
  // The served release's size unknown (no span, no served line): no difference, taken.
  assert.equal(decide(servedOf(mini), [mini, std]).decision, 'take', 'unknown served size is no difference')
  // A listed row of unknown size counts as the line (an unmeasured size is no difference).
  assert.deepEqual(decide(servedOf(mini, { resolution: '1080', bytesPerEpisode: 400 * MB }), [mini, { ...std, size: '' }]), { decision: 'rank', reason: 'continuity_elsewhere' })
  // A remembered line with no size: resolution only, as before.
  assert.equal(decide(servedOf(mini, { resolution: '1080', bytesPerEpisode: 400 * MB }), [mini, std], { prefs: { ...prefs, lastPlayedLine: { resolution: '1080' } } }).decision, 'take')
  // The runtime scales the bands as everywhere else: 2.5 GB is "huge" at 24 minutes, "standard" (as 1.4 GB) at 48.
  assert.deepEqual(decide(servedOf(big, { resolution: '1080', bytesPerEpisode: 2.5 * GB }), [big, std]), { decision: 'rank', reason: 'continuity_elsewhere' })
  assert.equal(decide(servedOf(big, { resolution: '1080', bytesPerEpisode: 2.5 * GB }), [big, std], { episodeMinutes: 48 }).decision, 'take')
  // Resolution still decides: a 720p served release while the 1080p line is listed.
  const r720 = row('7', '[SubsPlease] Show - 05 (720p).mkv', { size: 700 * MB })
  assert.deepEqual(decide(servedOf(r720, { resolution: '720', bytesPerEpisode: 700 * MB }), [r720, std]), { decision: 'rank', reason: 'continuity_elsewhere' })
  // AutoGrab passes the show's runtime.
  assert.match(readFileSync(new URL('./client.js', import.meta.url), 'utf8'), /servedDeliveryFor\(\{[^}]*episodeMinutes: target\.duration/)
}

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

// POST /rank's pick: its row from the served rows (else the list's own), the served hand-off only for the same release, the
// private-only, stale and dangerous refusals, and the server's reason when it delivers nothing.
{
  const rankRow = (c, title, extra = {}) => ({ key: `torrent:${hex(c)}`, hash: hex(c), title, kind: 'torrent', link: `https://nyaa.si/download/${c.charCodeAt(0)}.torrent`,
    pageUrl: `https://nyaa.si/view/${c.charCodeAt(0)}`, host: 'nyaa', size: 5, episodesCovered: 1, seeders: 3, group: title.slice(1, title.indexOf(']')), stale: false, ...extra })
  const body = (pick, sections = {}) => ({ pick, sections: { recommended: [rankRow('a', rows[0].title), rankRow('b', rows[1].title)], usenet: [], private: [], foreign: [], possible: [],
    unseeded: [], unconfirmed: [], raw: [], ...sections } })
  const pick = (c, extra = {}) => ({ btih: hex(c), pass: true, unknownSwarm: false, reason: null, via: 'shiru', kind: 'torrent', selectedFiles: [{ index: 2, path: 'x.mkv' }], ...extra })

  const other = rankedDeliveryFor({ body: body(pick('b')), answer, rows })
  assert.equal(other.decision, 'take')
  assert.equal(other.item, rows[1], 'the served row of the release')
  assert.deepEqual([other.handoff, other.selectedFiles, other.group, other.matchedEpisode], [null, [{ index: 2, path: 'x.mkv' }], 'Erai-raws', null], 'no hand-off of another release')
  const same = rankedDeliveryFor({ body: body(pick('a')), answer, rows })
  assert.deepEqual([same.item, same.handoff, same.selectedFiles, same.matchedEpisode], [rows[0], answer.handoff, answer.selectedFiles, 5], 'the served release keeps its hand-off')
  // A release the served rows do not list: the list's own row, as an enqueueable item.
  const unlisted = rankedDeliveryFor({ body: body(pick('c'), { recommended: [rankRow('c', '[Judas] Show - 05 [1080p].mkv', { episodesCovered: 12 })] }), answer, rows })
  assert.equal(unlisted.decision, 'take')
  assert.deepEqual([unlisted.item.infoHash, unlisted.item.link, unlisted.item.nyaaUrl, unlisted.item.episodesCovered, unlisted.group], [hex('c'), 'https://nyaa.si/download/99.torrent', 'https://nyaa.si/view/99', 12, 'Judas'])
  assert.deepEqual(rankedDeliveryFor({ body: body(pick('d')), answer, rows }), { decision: 'refuse', reason: 'no_match', detail: { cause: 'ranked_pick_unlisted', ranked: true } })
  // Nothing delivered: the server's reason stands.
  assert.deepEqual(rankedDeliveryFor({ body: body({ btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders' }), answer, rows }),
    { decision: 'refuse', reason: 'no_seeders', detail: { cause: 'no_seeders', ranked: true } })
  // Private-only (the list's Private section, or the served answer's record), stale, dangerous: refused.
  assert.equal(rankedDeliveryFor({ body: body(pick('b'), { private: [{ key: 'p', hash: hex('b'), title: 'x', trackerHosts: ['example.org'], private: true }] }), answer, rows }).reason, 'private_tracker_only')
  assert.equal(rankedDeliveryFor({ body: body(pick('b')), answer: { ...answer, privatelyAvailable: [{ hash: hex('b') }] }, rows }).reason, 'private_tracker_only')
  assert.equal(rankedDeliveryFor({ body: body(pick('b'), { recommended: [rankRow('b', rows[1].title, { stale: true })] }), answer, rows }).detail.cause, 'ranked_pick_stale')
  const bad = rankedDeliveryFor({ body: body(pick('b', { selectedFiles: [{ index: 0, path: 'Show - 05.mkv' }, { index: 1, path: 'Show - 05.scr' }] })), answer, rows })
  assert.deepEqual([bad.decision, bad.reason, bad.detail.dangerousFiles], ['refuse', 'unsafe_torrent', ['Show - 05.scr']])
  assert.equal(rankedDeliveryFor({ body: body(pick('b', { selectedFiles: [], file: 'run.exe' })), answer, rows }).reason, 'unsafe_torrent', 'the picked file too')
  // A Usenet pick by its post identity.
  const nzbRow = { kind: 'nzb', guid: 'nzb:amenzb:abc', title: '[G] Show - 05 [NZB]', nzb: { indexer: 'amenzb', id: 'abc' }, infoHash: '' }
  const usenet = rankedDeliveryFor({ body: body({ btih: null, pass: true, unknownSwarm: false, reason: null, via: 'usenet', kind: 'nzb', nzb: { indexer: 'amenzb', id: 'abc' }, nzbSelectedFiles: ['Show - 05.mkv'] }),
    answer, rows: [...rows, nzbRow] })
  assert.deepEqual([usenet.decision, usenet.item, usenet.selectedFiles, usenet.handoff], ['take', nzbRow, [{ index: 0, path: 'Show - 05.mkv' }], null])
  assert.deepEqual(itemOfRankRow({ kind: 'nzb', title: 'T', nzb: { indexer: 'AmeNZB', id: 7 } }).guid, 'nzb:amenzb:7')
}

// AutoGrab's continuity keeps the size per episode of what it took (owner: "AutoGrab's continuity line drops the size per episode
// when the release's episode span is unknown (phase 1)"). The served rows (the index's id file) state no span; the /rank row and
// the served answer's own line do. An unknown span leaves the size out, never the whole pack's.
{
  const GB = 1_000_000_000
  const listed = [row('c', '[SubsPlease] Show - 05 (1080p) [ABCD].mkv', { size: 1.4 * GB }), row('d', '[Judas] Show (01-12) [1080p].mkv', { size: 12 * GB }),
    row('e', '[Judas] Show Season 1 [1080p].mkv', { size: 12 * GB })]
  const rankRow = (r, extra = {}) => ({ key: `torrent:${r.infoHash}`, hash: r.infoHash, title: r.title, kind: 'torrent', host: 'nyaa', size: r.size, seeders: 3,
    group: r.title.slice(1, r.title.indexOf(']')), stale: false, ...extra })
  const body = (r, extra) => ({ pick: { btih: r.infoHash, pass: true, reason: null, via: 'shiru', kind: 'torrent', selectedFiles: [] },
    sections: { recommended: [rankRow(r, extra)] } })
  const take = (r, extra) => rankedDeliveryFor({ body: body(r, extra), answer: null, rows: listed })

  const single = take(listed[0], { episodesCovered: 1 })
  assert.equal(single.item, listed[0], 'the served row, which states no span')
  assert.deepEqual(takenLineOf(single.item, single), { resolution: '1080', bytesPerEpisode: 1.4 * GB }, 'a single episode keeps its size line')
  const pack = take(listed[1], { episodesCovered: 12 })
  assert.deepEqual(takenLineOf(pack.item, pack), { resolution: '1080', bytesPerEpisode: 1 * GB }, 'a pack: its size over the episodes its /rank row states')
  const unknown = take(listed[2], { episodesCovered: null })
  assert.deepEqual(takenLineOf(unknown.item, unknown), { resolution: '1080' }, 'no span anywhere: no size, never the whole pack\'s')

  // The served delivery: the answer's own line for the release it delivered (the server's `releaseLineOf` over the span it read).
  const servedAnswer = { ...answer, delivered: { hash: listed[0].infoHash, via: 'torrent' }, pick: { ok: true, winner: { hash: listed[0].infoHash, group: 'SubsPlease' }, ranked: [] },
    releaseLine: { resolution: '1080', bytesPerEpisode: 1.4 * GB } }
  const served = servedDeliveryFor({ answer: servedAnswer, rows: listed })
  assert.equal(served.decision, 'take')
  assert.deepEqual(takenLineOf(served.item, served), { resolution: '1080', bytesPerEpisode: 1.4 * GB }, 'the served answer\'s line is remembered')
  const junk = servedDeliveryFor({ answer: { ...servedAnswer, releaseLine: { resolution: '<b>', bytesPerEpisode: 'x' } }, rows: listed })
  assert.deepEqual(takenLineOf(junk.item, junk), { resolution: '1080' }, 'a malformed served line adds nothing')
  // /rank's pick of the served release: its row's span first, the served line when the row states none.
  const sameRank = rankedDeliveryFor({ body: body(listed[0], { episodesCovered: null }), answer: servedAnswer, rows: listed })
  assert.deepEqual(takenLineOf(sameRank.item, sameRank), { resolution: '1080', bytesPerEpisode: 1.4 * GB })

  const client = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
  assert.match(client, /rememberGroup\(target\.anilistId, served\.group, target\.nextEpisode, takenLineOf\(item, served\)\)/, 'AutoGrab remembers that line')
}

// The app's live seeder check before a served download (session safety check, R57; not an owner rule): 0 measured is not
// taken; an unmeasured count (failed, timed out, no worker) never blocks, and nothing waits past the
// check's deadline (owner 2026-11-01: never wait on a source).
{
  const item = { kind: 'torrent', infoHash: hex('a'), title: 'x' }
  const asked = []
  const scrapeOf = (rows) => async (id, hashes) => { asked.push(hashes); return rows }
  assert.deepEqual(await servedPreflight({ item, scrape: scrapeOf([{ hash: hex('a'), complete: 0, incomplete: 3 }]) }),
    { take: false, reason: 'release_no_seeders', detail: { cause: 'served_live_scrape_zero', hash: hex('a'), seeders: 0, transient: true, served: true } })
  assert.deepEqual(asked, [[hex('a')]], 'the release\'s own hash is scraped')
  assert.deepEqual(await servedPreflight({ item, scrape: scrapeOf([{ hash: hex('a'), complete: 7 }]) }), { take: true, seeders: 7, existence: null })
  assert.deepEqual(await servedPreflight({ item, scrape: scrapeOf([]) }), { take: true, seeders: null, existence: null }, 'the tracker did not answer: unknown, taken')
  assert.deepEqual(await servedPreflight({ item, scrape: async () => { throw new Error('worker gone') } }), { take: true, seeders: null, existence: null })
  assert.deepEqual(await servedPreflight({ item, scrape: async () => undefined }), { take: true, seeders: null, existence: null }, 'a build with no torrent worker')
  assert.deepEqual(await servedPreflight({ item, scrape: null }), { take: true, seeders: null, existence: null })
  const t0 = Date.now()
  assert.deepEqual(await servedPreflight({ item, scrape: () => new Promise(() => {}), deadlineMs: 50 }), { take: true, seeders: null, existence: null }, 'a hung scrape ends at the deadline')
  assert.ok(Date.now() - t0 < 1000)
  assert.deepEqual(await servedPreflight({ item: { kind: 'nzb', title: 'x' }, scrape: scrapeOf([]) }), { take: true, seeders: null, existence: null }, 'a Usenet post has no swarm')
  assert.equal(await liveSeedersOf('nope', { scrape: scrapeOf([]) }), null)
  assert.equal(TRACKER_CHECK_DEADLINE_MS, 20_000, 'the default deadline is the tracker check\'s budget')
}

// Before a served download the server is asked whether the upload is still on Nyaa (port audit G3: a deleted upload can be harmful).
// Gone: not taken, asked again next check. Unknown (not served, unreachable, stale, malformed): taken, the never-wait rule.
{
  const item = { kind: 'torrent', infoHash: hex('a'), title: 'x' }
  const live = async (id, hashes) => hashes.map((hash) => ({ hash, complete: 5 }))
  const asked = []
  const says = (body) => async (btih) => { asked.push(btih); return body }
  assert.deepEqual(await servedPreflight({ item, scrape: live, existence: says({ nyaa: 11, status: 'deleted', checkedAt: 'x' }) }),
    { take: false, reason: 'nyaa_deleted', detail: { cause: 'served_existence_gone', hash: hex('a'), transient: true, served: true } })
  assert.deepEqual(asked, [hex('a')], 'the release\'s own hash is asked')
  assert.deepEqual(await servedPreflight({ item, scrape: live, existence: says({ status: 'present' }) }), { take: true, seeders: 5, existence: 'present' })
  for (const unknown of [null, { status: null }, { status: 'deleted', stale: true }, { status: 'weird' }]) {
    assert.deepEqual(await servedPreflight({ item, scrape: live, existence: says(unknown) }), { take: true, seeders: 5, existence: null }, JSON.stringify(unknown))
  }
  assert.deepEqual(await servedPreflight({ item, scrape: live, existence: async () => { throw new Error('down') } }), { take: true, seeders: 5, existence: null })
  assert.equal((await servedPreflight({ item, scrape: async () => [], existence: says({ status: 'deleted' }) })).reason, 'nyaa_deleted', 'gone wins over an unknown count')
  assert.equal(await servedExistenceOf('nope', { existence: says({ status: 'deleted' }) }), null, 'no hash, no question')
  // Owner 2026-11-05 (port audit 8 N3): "Yes, download anyway". A stale answer, whatever it says, is taken: fail open; only a
  // confirmed 'deleted' is refused.
  for (const stale of [{ status: 'deleted', stale: true }, { status: 'present', stale: true }, { status: null, stale: true }]) {
    assert.equal((await servedPreflight({ item, scrape: live, existence: says(stale) })).take, true, `stale is taken: ${JSON.stringify(stale)}`)
  }
  const client = readFileSync(new URL('./releaseIndexClient.js', import.meta.url), 'utf8')
  const existenceDoc = client.slice(client.indexOf('The index\'s check of a release\'s nyaa listing'), client.indexOf('async existence ('))
  assert.doesNotMatch(existenceDoc, /fail closed/, 'the existence doc no longer says fail closed')
  assert.match(existenceDoc, /fails\s+\*?\s*open/)
  assert.match(existenceDoc, /Yes,\s+\*?\s*download anyway/)
}

// AutoGrab: the served answer first, then POST /rank; no pick, walk or search of its own (scripts/no-local-ranking-selftest.mjs holds
// the imports), and the served proven files are the worker's file hints.
{
  const client = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
  const served = client.indexOf('servedDeliveryFor(')
  // /rank goes through rankCached (an earlier answer for the same show, episode, preferences and served file is reused; a viewer's own
  // grab always asks afresh).
  const ranked = client.indexOf('await rankCached(indexClient, ')
  assert.ok(served > 0 && served < ranked && ranked < client.indexOf('rankedDeliveryFor('), 'served answer, then /rank, then its pick')
  assert.match(client, /if \(target\.userInitiated\) return indexClient\.rank\(target, prefs\)/, 'a viewer\'s own grab never reuses a /rank answer')
  for (const call of ['searchCandidatePool(', 'pickAcceptableRelease(', 'screenNzbDelivery(', 'selectVerifiedRelease(', 'inspectSeasonalCandidate(', 'screenNzbFallback(',
    'SEASONAL.toshoByHash(', 'SEASONAL.nzbManifest(', 'G1-local-until-rank']) {
    assert.ok(!client.includes(call), `no ${call} in AutoGrab`)
  }
  const enqueue = readFileSync(new URL('./enqueue.js', import.meta.url), 'utf8')
  assert.match(enqueue, /fileIndexHints: servedFileIndexHints\(served\.selectedFiles\)/, 'the served proven files are the worker\'s file hints')
}

// A served Usenet delivery (port audit 8 N1; shape agreed by UI main with index-deploy: `{ indexer, id }`, the indexer one of five
// sites, never a hostname). The app builds every link itself from the site and its id; a served `nzbUrl` is never used. The old
// 40-hex fingerprint is not deliverable, and a Usenet pick the app cannot name is never swapped for the torrent it replaced.
{
  assert.deepEqual([...SERVED_NZB_INDEXERS], ['animetosho', 'amenzb', 'nzbking', 'nzbindex', 'binsearch'])
  // Each site's builder, with its own id check (the generic check lives in each).
  const url = (indexer, id, usenet = {}) => servedNzbUrl({ indexer, id }, usenet)
  assert.equal(url('animetosho', '123456'), 'https://feed.animetosho.net/nzb/123456')
  assert.equal(url('binsearch', 'abc123,DEF-456'), 'https://binsearch.info/nzb?abc123=on&DEF-456=on')
  assert.equal(url('nzbking', 'x1'), 'https://www.nzbking.com/nzb:x1/')
  assert.equal(url('nzbindex', 'a-1'), 'https://nzbindex.com/api/download/a-1.nzb')
  assert.equal(url('amenzb', 'abc'), '', 'ameNZB without the user\'s key: no link')
  assert.equal(url('amenzb', 'abc', { amenzbApiKey: 'k' }), 'https://amenzb.moe/api?t=get&id=abc', 'ameNZB keeps its keyed t=get path (the key added by the fetch)')
  for (const [indexer, id] of [['animetosho', 'abc'], ['animetosho', '12.5'], ['binsearch', 'a b'], ['binsearch', 'a,,b'], ['binsearch', 'x&y=1'],
    ['nzbking', 'a/b'], ['nzbindex', 'a b'], ['amenzb', 'a b'], ['constructor', '1'], ['toString', '1']]) {
    assert.equal(url(indexer, id), '', `${indexer} ${id}`)
  }
  // binsearch: at most 64 collections of at most 32 characters each (the server's rule, index f8d6164).
  assert.match(KEYLESS_NZB_SITES.binsearch(Array.from({ length: 64 }, (_, i) => `c${i}`).join(',')), /^https:\/\/binsearch\.info\/nzb\?c0=on&/)
  assert.equal(KEYLESS_NZB_SITES.binsearch(Array.from({ length: 65 }, (_, i) => `c${i}`).join(',')), '', 'too many collections')
  assert.equal(KEYLESS_NZB_SITES.binsearch('a'.repeat(32)), `https://binsearch.info/nzb?${'a'.repeat(32)}=on`)
  assert.equal(KEYLESS_NZB_SITES.binsearch('a'.repeat(33)), '', 'a collection id over 32 characters')
  // The identity: one of the five sites with its own id shape; a hostname, an odd id or the fingerprint names nothing.
  assert.deepEqual(servedNzbIdentity({ indexer: 'binsearch', id: 'abc,def', nzbUrl: 'https://evil.example/x.nzb' }), { indexer: 'binsearch', id: 'abc,def' }, 'the wire link is dropped')
  assert.deepEqual(servedNzbIdentity({ indexer: 'animetosho', id: 42 }), { indexer: 'animetosho', id: '42' })
  for (const unnamed of [hex('f'), null, { indexer: 'amenzb' }, { id: 'abc' }, { indexer: 'amenzb.moe', id: 'abc' }, { indexer: 'nzbking.com', id: 'x1' },
    { indexer: 'animetosho', id: 'abc' }, { indexer: 'binsearch', id: 'a b' }, { indexer: 'newznab', id: '1' }]) {
    assert.equal(servedNzbIdentity(unnamed), null, JSON.stringify(unnamed))
  }

  // The served answer: a named post finds its row (no wire link kept); the fingerprint goes to /rank.
  const nzbRow = { kind: 'nzb', guid: 'nzb:binsearch:abc,def', title: '[G] Show - 05 [NZB]', nzb: { indexer: 'binsearch', id: 'abc,def' }, infoHash: '', nzbUrl: '' }
  const served = (nzb) => ({
    ...answer,
    kind: 'nzb',
    delivered: { hash: null, via: 'usenet' },
    selectedFiles: [],
    usenet: { delivered: { nzb, nzbSelectedFiles: ['Show - 05.mkv'] } }
  })
  const got = servedDeliveryFor({ answer: served({ indexer: 'binsearch', id: 'abc,def', nzbUrl: 'https://evil.example/x.nzb' }), rows: [...rows, nzbRow] })
  assert.equal(got.decision, 'take')
  assert.deepEqual([got.item, got.item.nzbUrl], [nzbRow, ''])
  assert.deepEqual(servedDeliveryFor({ answer: served(hex('f')), rows: [...rows, nzbRow] }), { decision: 'rank', reason: 'served_usenet_unnamed' })
  assert.deepEqual(servedDeliveryFor({ answer: served({ indexer: 'amenzb.moe', id: 'abc' }), rows: [...rows, nzbRow] }).reason, 'served_usenet_unnamed')

  // /rank: a Usenet pick whose btih is the dead torrent it replaced and whose post is the fingerprint or a hostname: refused, retried,
  // never the torrent.
  const body = (pick, usenet = []) => ({ pick, sections: { recommended: [], usenet, private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [] } })
  for (const nzb of [hex('f'), { indexer: 'amenzb.moe', id: 'q9' }, undefined]) {
    const dead = rankedDeliveryFor({ body: body({ btih: hex('a'), via: 'usenet', kind: 'nzb', nzb, name: '[G] Show - 05 [NZB]' }), answer, rows })
    assert.deepEqual([dead.decision, dead.reason, dead.detail?.transient, dead.item], ['refuse', 'usenet_unnamed', true, undefined], JSON.stringify(nzb))
  }
  // Named, listed only in /rank's own Usenet section: taken as that post, its link built by the app (the row's own is ignored).
  const rankNzb = {
    key: 'nzb:animetosho:777',
    kind: 'nzb',
    title: '[G] Show - 05 [NZB]',
    nzb: { indexer: 'animetosho', id: '777' },
    hash: hex('a'),
    size: 9,
    nzbUrl: 'https://evil.example/777.nzb',
    link: 'https://evil.example/777.nzb'
  }
  const named = rankedDeliveryFor({ body: body({ btih: hex('a'), via: 'usenet', kind: 'nzb', nzb: { indexer: 'animetosho', id: '777' } }, [rankNzb]), answer, rows })
  assert.equal(named.decision, 'take')
  assert.deepEqual([named.item.kind, named.item.guid, named.item.nzbUrl, named.item.link, named.item.nzb], ['nzb', 'nzb:animetosho:777', '', '', { indexer: 'animetosho', id: '777' }])
  assert.equal(servedNzbUrl(named.item.nzb, {}), 'https://feed.animetosho.net/nzb/777')
  assert.equal(itemOfRankRow({ kind: 'nzb', title: 'T', nzb: { indexer: 'nzbking.com', id: '7' } }).nzb, null, 'a hostname indexer names no post')
  // And the reason the poster shows is plain words.
  assert.equal(reasonInfo('usenet_unnamed').label, 'Usenet copy not ready, retrying next check')
}

// Port audit 9 G2: a Usenet post is a copy of a torrent; that source confirmed deleted from Nyaa is never auto-fetched (owner rule 7),
// unknown existence is taken ("Yes, download anyway"). No swarm is counted for a post.
{
  const post = { kind: 'nzb', title: 'x', infoHash: hex('5'), nzb: { indexer: 'animetosho', id: '664474' } }
  const asked = []
  const says = (body) => async (btih) => { asked.push(btih); return body }
  const noScrape = async () => { throw new Error('a post has no swarm to scrape') }
  assert.deepEqual(await servedPreflight({ item: post, scrape: noScrape, existence: says({ status: 'deleted', checkedAt: 'x' }) }),
    { take: false, reason: 'nyaa_deleted', detail: { cause: 'served_nzb_source_gone', hash: hex('5'), transient: true, served: true } })
  assert.deepEqual(asked, [hex('5')], 'the source torrent is asked about')
  assert.deepEqual(await servedPreflight({ item: post, scrape: noScrape, existence: says({ status: 'present' }) }), { take: true, seeders: null, existence: 'present' })
  for (const unknown of [null, { status: 'deleted', stale: true }, { status: null }]) {
    assert.deepEqual(await servedPreflight({ item: post, scrape: noScrape, existence: says(unknown) }), { take: true, seeders: null, existence: null }, JSON.stringify(unknown))
  }
  assert.deepEqual(await servedPreflight({ item: post, scrape: noScrape, existence: async () => { throw new Error('down') } }), { take: true, seeders: null, existence: null })
  asked.length = 0
  assert.deepEqual(await servedPreflight({ item: { ...post, infoHash: '' }, scrape: noScrape, existence: says({ status: 'deleted' }) }), { take: true, seeders: null, existence: null }, 'no source named: unknown, taken')
  assert.deepEqual(asked, [], 'and nothing asked')
  // A /rank pick known only by its name keeps the source hash its `btih` names (pipeline.mjs usenetRow).
  const named = rankedDeliveryFor({ body: { pick: { btih: hex('5'), via: 'usenet', kind: 'nzb', nzb: { indexer: 'animetosho', id: '664474' }, name: '[G] Show - 05 [NZB]' }, sections: {} }, rows: [] })
  assert.equal(named.item.infoHash, hex('5'))
  // The server's displayName (Nyaa's title for a release the store names by a file) is what AutoGrab shows; the hash still decides.
  const filePick = {
    btih: hex('6'),
    pass: true,
    via: 'shiru',
    kind: 'torrent',
    nyaa: 1234,
    name: 'Information - 01.mkv',
    displayName: '[KH] Maken-ki! S1+S2+OVAs+SP',
    selectedFiles: []
  }
  const shown = rankedDeliveryFor({ body: { pick: filePick, sections: {} }, rows: [] })
  assert.equal(shown.decision, 'take')
  assert.equal(shown.item.title, '[KH] Maken-ki! S1+S2+OVAs+SP')
  assert.equal(shown.item.infoHash, hex('6'))
  assert.equal(pickTitle({ name: 'Information - 01.mkv', displayName: '  ' }), 'Information - 01.mkv', 'a blank displayName keeps the name')
  assert.equal(pickTitle({ name: 'Show - 05.mkv' }), 'Show - 05.mkv')
  // Live 198706 ep 46: a pick named by its release keeps the full name; displayName is the card's short one, without the group.
  const leoName = '[LeoSubs] The Great Ruler - Episode 98 - 1080p HEVC 10Bit - 60FPS - ENG'
  assert.equal(pickTitle({ name: leoName, displayName: 'The Great Ruler - Episode 98 - ENG' }), leoName)
  // Live 15565 ep 1: the pick is listed, and its row's title is the store's file name too; AutoGrab still reads Nyaa's title.
  const listedRow = { key: `torrent:${hex('6')}`, hash: hex('6'), title: 'Information - 01', kind: 'torrent', displayName: '[KH] Maken-ki! S1+S2+OVAs+SP' }
  const listed = rankedDeliveryFor({ body: { pick: filePick, sections: { recommended: [listedRow] } }, rows: [] })
  assert.equal(listed.decision, 'take')
  assert.equal(listed.item.title, '[KH] Maken-ki! S1+S2+OVAs+SP')
  assert.equal(named.item.title, '[G] Show - 05 [NZB]', 'no displayName: the name, as before')
}

// Port audit 9 G1/G3: whether this viewer can download a served post. Only the key's presence is read.
{
  const ready = { enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' }
  const at = { kind: 'nzb', nzb: { indexer: 'animetosho', id: '664474' }, nzbUrl: '', link: '' }
  const ame = { kind: 'nzb', nzb: { indexer: 'amenzb', id: 'post-42' }, nzbUrl: '', link: '' }
  assert.equal(nzbBlockedReason(at, { enabled: false, clientUrl: 'u', clientApiKey: 'k' }), 'usenet_not_ready', 'Usenet off')
  assert.equal(nzbBlockedReason(at, { enabled: true, clientUrl: '', clientApiKey: '' }), 'usenet_not_ready', 'on, no download client')
  assert.equal(nzbBlockedReason(at, ready), null, 'a keyless site')
  assert.equal(nzbBlockedReason(ame, ready), 'usenet_key_missing')
  assert.equal(nzbBlockedReason(ame, { ...ready, amenzbApiKey: ' ' }), 'usenet_key_missing', 'a blank key is none')
  assert.equal(nzbBlockedReason(ame, { ...ready, amenzbApiKey: 'mine' }), null)
  // The served answer of a post this viewer cannot download is not its pick: POST /rank decides.
  const nzbRow = { kind: 'nzb', guid: 'nzb:amenzb:post-42', title: '[G] Show - 05 [NZB]', nzb: { indexer: 'amenzb', id: 'post-42' }, infoHash: '', nzbUrl: '', link: '' }
  const usenetAnswer = { ...answer, kind: 'nzb', delivered: { hash: null, via: 'usenet' }, selectedFiles: [], usenet: { delivered: { nzb: { indexer: 'amenzb', id: 'post-42' }, nzbSelectedFiles: [] } } }
  assert.deepEqual(servedDeliveryFor({ answer: usenetAnswer, rows: [...rows, nzbRow], nzbBlocked: (item) => nzbBlockedReason(item, ready) }), { decision: 'rank', reason: 'served_usenet_key_missing' })
  assert.deepEqual(servedDeliveryFor({ answer: usenetAnswer, rows: [...rows, nzbRow], nzbBlocked: (item) => nzbBlockedReason(item, {}) }), { decision: 'rank', reason: 'served_usenet_not_ready' })
  assert.equal(servedDeliveryFor({ answer: usenetAnswer, rows: [...rows, nzbRow], nzbBlocked: (item) => nzbBlockedReason(item, { ...ready, amenzbApiKey: 'mine' }) }).decision, 'take')
  for (const code of ['usenet_not_ready', 'usenet_key_missing']) {
    const info = reasonInfo(code)
    for (const text of [info.label, info.summary, ...info.steps]) assert.doesNotMatch(text, /\b(index|server|API|HTTP|rank|request|enqueue)\b/i, text)
  }
}

console.log('servedDelivery selftest: ok')
