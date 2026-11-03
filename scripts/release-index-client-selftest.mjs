// The hosted release index's client (releaseIndexClient.js): asked first and never waited on, an outage counts as 0 rows, the
// search hooks read its answer from memory, the shared seeder counts go both ways, and the index's existence check stands in only
// when nyaa cannot answer.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/release-index-client-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createReleaseIndexClient, connectReleaseIndex, releaseIndexBase, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { releaseIndexSearchRows, releaseIndexFacts } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
import { releaseIndexProofs } from '../common/modules/seasonal/grab/releaseIndexProof.js'
import { indexExistenceStandIn, RELEASE_INDEX_EXISTENCE_FRESH_MS } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { mergeSeederChecks, applySeederCheck } from '../common/modules/seasonal/grab/modalView.js'

const hex = (c) => c.repeat(40)
const T = { anilistId: 70, nextEpisode: 5 }
const answer = {
  releases: [
    {
      btih: hex('a'),
      name: '[G] Show - 05 (1080p)',
      size: 100,
      nyaa: 11,
      uploaded: '2026-11-01T00:00:00.000Z',
      file: '[G] Show - 05 (1080p).mkv',
      tier: 1,
      seeders: 14,
      source: ['nyaa', 'animetosho'],
      existence: { status: 'present', checkedAt: '2026-11-01T10:00:00.000Z' },
      seedersShared: { seeders: 9, leechers: 1, checkedAt: '2026-11-01T11:00:00.000Z', source: 'app' }
    },
    { btih: hex('b'), name: '[H] Show - 05', size: 200, nyaa: 12, uploaded: null, file: '[H] Show - 05.mkv', tier: 5 }
  ]
}
const idFile = { work: { title: 'Show' }, episodes: { 5: { count: 2, releases: answer.releases }, 4: { count: 0, releases: [] } } }
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A scripted index: `routes[path]` -> { status, body } | 'hang' | 'throw'. */
function fakeIndex (routes) {
  const calls = []
  // Bucket reads are kept apart: an index without `routes` for them answers 404, the per-id layout the checks below count.
  const bucketCalls = []
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname
    if (path.startsWith('/anime/bucket/') || path === '/health.json') bucketCalls.push(path)
    else calls.push({ url, method: init.method || 'GET', body: init.body })
    const r = routes[path] ?? { status: 404, body: { error: 'not found' } }
    if (r === 'throw') throw new Error('connect ECONNREFUSED')
    if (r === 'hang') {
      return new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
    }
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
  }
  return { fetch, calls, bucketCalls }
}

// 1. Asked first, never waited on: nothing in hand while the answer is on its way, then the answer, reused within the TTL.
{
  let now = Date.parse('2026-11-01T12:00:00Z')
  const idx = fakeIndex({ '/anime/anilist/70.json': { status: 200, body: idFile } })
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: idx.fetch, now: () => now })
  const job = client.prefetch(T)
  assert.equal(client.status(T), 'pending')
  assert.deepEqual(client.rows(T), [], 'a search that reads before the answer arrives gets none, and does not wait')
  await job
  assert.equal(client.status(T), 'ok')
  assert.deepEqual(client.rows(T).map((r) => [r.btih[0], r.nyaa, r.existence?.status ?? null]), [['a', 11, 'present'], ['b', 12, null]])
  assert.deepEqual(client.proofs(T), [{ btih: hex('a'), file: '[G] Show - 05 (1080p).mkv', size: null }], 'only tier 1-2 answers prove a file, by its name')
  await client.prefetch(T)
  assert.equal(idx.calls.length, 1, 'a fresh answer is not asked again')
  now += 11 * 60 * 1000
  assert.equal(client.status(T), 'idle', 'past the TTL the answer is not used')
  await client.prefetch(T)
  assert.equal(idx.calls.length, 2)
  assert.deepEqual(client.sharedSeederChecks(), { [hex('a')]: { seeders: 9, at: Date.parse('2026-11-01T11:00:00.000Z') } })
  // A target without an id or episode is never asked.
  await client.prefetch({ anilistId: 70 })
  assert.equal(idx.calls.length, 2)
  // One file answers every episode of the id: episode 4 (judged, nothing matched) needs no second read.
  await client.prefetch({ anilistId: 70, nextEpisode: 4 })
  assert.equal(idx.calls.length, 2, 'the id file already answered episode 4')
  assert.equal(client.status({ anilistId: 70, nextEpisode: 4 }), 'ok')
}

// 2. An index that is down, failing or slow is an outage: 0 rows and recorded; nothing pauses, the next search asks again (owner 2026-11-02).
for (const route of ['throw', { status: 503, body: {} }, 'hang']) {
  let now = Date.parse('2026-11-01T12:00:00Z')
  const idx = fakeIndex({ '/anime/anilist/70.json': route })
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: idx.fetch, timeoutMs: 20, now: () => now, schedule: () => {} })
  const reads = () => idx.calls.filter((c) => c.method === 'GET').length
  await client.prefetch(T)
  assert.equal(client.status(T), 'outage', JSON.stringify(route))
  assert.deepEqual(client.rows(T), [])
  assert.equal(client.outages().count, 1)
  if (route === 'hang') assert.match(client.outages().lastError, /timeout 20ms/)
  await client.prefetch({ anilistId: 71, nextEpisode: 1 })
  assert.equal(reads(), 2, 'another episode is asked right after a failure')
  now += 1000
  await client.prefetch(T)
  assert.equal(reads(), 3, 'the failed episode is asked again on its next search')
}
// A 404 is an answer of no rows, not an outage.
{
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: fakeIndex({}).fetch, schedule: () => {} })
  await client.prefetch(T)
  assert.equal(client.status(T), 'ok')
  assert.deepEqual(client.rows(T), [])
}

// 2b. On demand (owner 2026-11-02: the app relies on the index): an episode the file does not list is asked for, once per gap, and
// the file is read again after the index's retryAfterSeconds.
{
  let now = Date.parse('2026-11-01T12:00:00Z')
  const routes = { '/anime/anilist/70.json': { status: 200, body: { episodes: { 4: { count: 0, releases: [] } } } }, '/requests': { status: 202, body: { queued: true, retryAfterSeconds: 90 } } }
  const idx = fakeIndex(routes)
  const timers = []
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: idx.fetch, now: () => now, schedule: (fn, ms) => timers.push({ fn, ms }) })
  await client.prefetch(T)
  await settle()
  const posted = idx.calls.filter((c) => c.method === 'POST')
  assert.equal(posted.length, 1)
  assert.equal(posted[0].url, 'http://index.test/requests')
  assert.deepEqual(JSON.parse(posted[0].body), { anilistId: 70, episode: 5 })
  assert.deepEqual(client.rows(T), [], 'no rows while the index judges it')
  assert.deepEqual(timers.map((t) => t.ms), [90000], 're-read after the index\'s retryAfterSeconds')
  await client.prefetch({ anilistId: 70, nextEpisode: 6 })
  await settle()
  // The index answered meanwhile: the re-read finds the episode.
  routes['/anime/anilist/70.json'] = { status: 200, body: idFile }
  timers[0].fn()
  await settle(); await settle()
  assert.deepEqual(client.rows(T).map((r) => r.btih[0]), ['a', 'b'])
  now += 60000
  client.prefetch({ anilistId: 70, nextEpisode: 9 })
  await settle(); await settle()
  assert.equal(idx.calls.filter((c) => c.method === 'POST' && JSON.parse(c.body).episode === 5).length, 1, 'never asked twice within the gap')
}

// 3. Seeder counts: posted only for a release the index listed, as JSON; a failure answers false and never throws.
{
  const idx = fakeIndex({ '/anime/anilist/70.json': { status: 200, body: idFile }, [`/releases/${hex('a')}/seeders`]: { status: 200, body: { accepted: true } } })
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: idx.fetch })
  assert.equal(await client.postSeeders(hex('a'), { seeders: 4 }), false, 'nothing listed yet')
  await client.prefetch(T)
  assert.equal(await client.postSeeders(hex('a'), { seeders: 4, leechers: 2, downloads: 37, checkedAt: '2026-11-01T12:00:00.000Z' }), true)
  const sent = idx.calls.find((c) => c.method === 'POST')
  assert.equal(sent.url, `http://index.test/releases/${hex('a')}/seeders`)
  assert.deepEqual(JSON.parse(sent.body), { seeders: 4, leechers: 2, downloads: 37, checkedAt: '2026-11-01T12:00:00.000Z' })
  assert.equal(await client.postSeeders(hex('c'), { seeders: 4 }), false, 'a release the index never listed')
  assert.equal(await client.postSeeders(hex('a'), { seeders: -1 }), false)
  assert.equal(await client.postSeeders(hex('b'), { seeders: 1 }), false, 'the index refusing it (404) answers false')
}

// 4. Connected: the search rows read the client's answer; the events stream is the same base; an empty url disconnects.
{
  assert.equal(RELEASE_INDEX_DEFAULT_URL, 'https://anime-release-index.szymonkoziarz12.workers.dev', 'the hosted index (owner 2026-11-02: "okay than do it")')
  assert.deepEqual(['', 'ftp://x', 'not a url', ' http://index.test/ '].map(releaseIndexBase), ['', '', '', 'http://index.test'])
  assert.equal(connectReleaseIndex({ url: '' }), null)
  assert.equal(releaseIndexClient(), null)
  const idx = fakeIndex({ '/anime/anilist/70.json': { status: 200, body: idFile }, '/latest.json': { status: 503, body: {} } })
  const client = connectReleaseIndex({ url: 'http://index.test/', fetch: idx.fetch })
  assert.equal(releaseIndexClient(), client)
  const job = client.prefetch(T)
  assert.equal(client.status(T), 'pending')
  assert.deepEqual(releaseIndexSearchRows(T), [])
  await job
  assert.equal(client.status(T), 'ok')
  assert.deepEqual(releaseIndexSearchRows(T).map((r) => [r.infoHash[0], r.idLead, r.seeders]), [['a', true, null], ['b', true, null]], 'leads; the swarm is the walk\'s to measure')
  // The built-in Shiru source reads them as the listing itself: no lead, the index's tracker count, Anime Tosho's listing.
  assert.deepEqual(releaseIndexSearchRows(T, { primary: true }).map((r) => [r.infoHash[0], r.idLead, r.seeders, r.animetoshoListed]),
    [['a', undefined, 14, true], ['b', undefined, null, undefined]])
  assert.deepEqual(releaseIndexProofs(T).map((r) => r.btih[0]), ['a'])
  assert.deepEqual(releaseIndexFacts(T, hex('a').toUpperCase()), { existence: answer.releases[0].existence, seedersShared: answer.releases[0].seedersShared })
  assert.deepEqual(releaseIndexFacts(T, hex('b')), { existence: null, seedersShared: null })
  assert.ok(idx.calls.some((c) => c.url === 'http://index.test/latest.json'), 'the events file is read from the same base')
  connectReleaseIndex({ url: '' })
  assert.deepEqual(releaseIndexSearchRows(T), [])
  assert.equal(releaseIndexClient(), null)
}

// 4b. The bucket layout (index worker/README.md, Layout): an id is read through /anime/bucket/{id % 2048}.json, inline or by the
// path its entry names; an id its bucket lacks is not served (asked for); a bucket path that answers 404 falls back to the per-id file.
{
  const T2 = { anilistId: 2118, nextEpisode: 5 } // 2118 % 2048 = 70: the same bucket as T
  const bucket = { v: 1, buckets: 2048, bucket: 70, ids: { 70: idFile, 2118: { file: '/anime/anilist/2118.json' } } }
  const idx = fakeIndex({ '/anime/bucket/70.json': { status: 200, body: bucket }, '/anime/anilist/2118.json': { status: 200, body: idFile },
    '/requests': { status: 202, body: { retryAfterSeconds: 90 } } })
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: idx.fetch, schedule: () => {} })
  await client.prefetch(T)
  assert.deepEqual(client.releases(T).map((r) => r.btih[0]), ['a', 'b'], 'inline entry')
  assert.equal(idx.calls.length, 0, 'no per-id read for an inline entry')
  await client.prefetch(T2)
  assert.deepEqual(client.releases(T2).map((r) => r.btih[0]), ['a', 'b'], 'pointer entry')
  assert.deepEqual(idx.calls.map((c) => new URL(c.url).pathname), ['/anime/anilist/2118.json'])
  assert.deepEqual(idx.bucketCalls, ['/anime/bucket/70.json'], 'the bucket is read once and reused for both ids')
  // An id the bucket lacks: not served, no per-id read, the episode is asked for.
  const T3 = { anilistId: 4166, nextEpisode: 2 } // 4166 % 2048 = 70
  await client.prefetch(T3)
  assert.deepEqual(client.releases(T3), [])
  assert.equal(client.status(T3), 'ok')
  assert.deepEqual(idx.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /anime/anilist/2118.json', 'POST /requests'])
  // Another bucket count: health.json's layout names it, and the id's bucket under that count is read.
  const idx2 = fakeIndex({ '/anime/bucket/70.json': { status: 200, body: { v: 1, buckets: 4096, bucket: 70, ids: {} } },
    '/health.json': { status: 200, body: { layout: { buckets: 4096 } } },
    '/anime/bucket/2118.json': { status: 200, body: { v: 1, buckets: 4096, bucket: 2118, ids: { 2118: idFile } } } })
  const client2 = createReleaseIndexClient({ base: 'http://index.test', fetch: idx2.fetch, schedule: () => {} })
  await client2.prefetch(T2)
  assert.deepEqual(client2.releases(T2).map((r) => r.btih[0]), ['a', 'b'])
  assert.deepEqual(idx2.bucketCalls, ['/anime/bucket/70.json', '/health.json', '/anime/bucket/2118.json'])
  // A bucket that fails (not 404) is an outage, as an id file failing was.
  const idx3 = fakeIndex({ '/anime/bucket/70.json': { status: 503, body: {} } })
  const client3 = createReleaseIndexClient({ base: 'http://index.test', fetch: idx3.fetch, schedule: () => {} })
  await client3.prefetch(T)
  assert.equal(client3.status(T), 'outage')
}

// 5. The index's existence check stands in only when nyaa cannot answer, only for a recent "present", never over nyaa's verdict.
{
  const now = Date.parse('2026-11-01T12:00:00Z')
  const unknown = { verdict: 'unknown', error: 'timeout' }
  const fresh = { status: 'present', checkedAt: new Date(now - 3600000).toISOString() }
  const stood = indexExistenceStandIn(unknown, fresh, now)
  assert.deepEqual(stood, { verdict: 'exists', vouchedBy: 'release-index', checkedAt: fresh.checkedAt, nyaa: unknown })
  assert.equal(indexExistenceStandIn(unknown, { status: 'present', checkedAt: new Date(now - RELEASE_INDEX_EXISTENCE_FRESH_MS - 1).toISOString() }, now), unknown, 'a stale check does not')
  assert.equal(indexExistenceStandIn(unknown, { status: 'deleted', checkedAt: fresh.checkedAt }, now), unknown)
  assert.equal(indexExistenceStandIn(unknown, null, now), unknown)
  assert.equal(indexExistenceStandIn(unknown, { status: 'present', checkedAt: new Date(now + 3600000).toISOString() }, now), unknown, 'a check from the future does not')
  for (const verdict of ['exists', 'deleted', 'unlisted']) {
    const r = { verdict }
    assert.equal(indexExistenceStandIn(r, fresh, now), r, `nyaa's ${verdict} stands`)
  }
  const walk = readFileSync(new URL('../common/modules/seasonal/grab/verifiedSelection.js', import.meta.url), 'utf8')
  assert.match(walk, /existence = await existenceOf\(confirmExists, result\.item, target\)/, 'the torrent walk passes its target')
}

// 6. The modal's counts: the user's own check or a shared one, the more recent wins; a listing's own count above zero stands.
{
  const merged = mergeSeederChecks({ [hex('a')]: { seeders: 3, at: 100 }, [hex('b')]: { seeders: 5, at: 300 } }, { [hex('a')]: { seeders: 9, at: 200 }, [hex('b')]: { seeders: 1, at: 250 } })
  assert.deepEqual(merged, { [hex('a')]: { seeders: 9, at: 200 }, [hex('b')]: { seeders: 5, at: 300 } })
  const now = Date.now()
  const row = applySeederCheck({ infoHash: hex('a'), seeders: null }, { [hex('a')]: { seeders: 9, at: now } }, now)
  assert.deepEqual([row.seeders, row.seedersCheckedAt], [9, now])
  assert.equal(applySeederCheck({ infoHash: hex('a'), seeders: 40 }, { [hex('a')]: { seeders: 9, at: now } }, now).seeders, 40)
  const modal = readFileSync(new URL('../common/modals/torrent/components/TorrentResults.svelte', import.meta.url), 'utf8')
  // The modal's list (and the web search's) is sorted in modalList.js.
  const modalList = readFileSync(new URL('../common/modules/seasonal/grab/modalList.js', import.meta.url), 'utf8')
  assert.match(modal, /sortModalResults\(/, 'the modal sorts through modalList.js')
  assert.match(modalList, /mergeSeederChecks\(readSeederChecks\(\), releaseIndexClient\(\)\?\.sharedSeederChecks\(\) \|\| \{\}\)/, 'shared counts reach the modal')
  assert.match(modal, /releaseIndexClient\(\)\?\.postSeeders\(h, /, 'a hand check is shared')
  assert.match(modal, /shareMeasuredSeeders\(h, hit\.seeders/, 'the Raw list\'s tracker counts go through the hourly queue')
}

// 7. App start connects it from the setting; the built-in Shiru source waits for its answer and falls back only without rows.
{
  const client = readFileSync(new URL('../common/modules/seasonal/grab/client.js', import.meta.url), 'utf8')
  assert.match(client, /connectReleaseIndex\(\{ url: appSettings\.value\?\.releaseIndexUrl \?\? RELEASE_INDEX_DEFAULT_URL, wake: wakeForReleaseIndexEvent \}\)/)
  const source = readFileSync(new URL('../common/modules/extensions/shiruSource.js', import.meta.url), 'utf8')
  assert.ok(source.indexOf('await client.prefetch(target)') < source.indexOf('await fallbackItems(target)'), 'the index is asked before the fallback')
  assert.match(source, /if \(rows\.length\) \{/, 'rows from the index end the search')
}

console.log('release-index-client selftest: ok')
