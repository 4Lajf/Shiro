// The hosted release index's client (releaseIndexClient.js): asked first and never waited on, an outage counts as 0 rows, the
// search hooks read its answer from memory, the shared seeder counts go both ways, and the index's existence check stands in only
// when nyaa cannot answer.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/release-index-client-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createReleaseIndexClient, connectReleaseIndex, releaseIndexBase, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { releaseIndexSearch, releaseIndexSearchRows, releaseIndexFacts, prefetchReleaseIndex } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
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
      existence: { status: 'present', checkedAt: '2026-11-01T10:00:00.000Z' },
      seedersShared: { seeders: 9, leechers: 1, checkedAt: '2026-11-01T11:00:00.000Z', source: 'app' }
    },
    { btih: hex('b'), name: '[H] Show - 05', size: 200, nyaa: 12, uploaded: null, file: '[H] Show - 05.mkv', tier: 5 }
  ]
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A scripted index: `routes[path]` -> { status, body } | 'hang' | 'throw'. */
function fakeIndex (routes) {
  const calls = []
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body })
    const path = new URL(url).pathname
    const r = routes[path] ?? { status: 404, body: { error: 'not found' } }
    if (r === 'throw') throw new Error('connect ECONNREFUSED')
    if (r === 'hang') {
      return new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
    }
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
  }
  return { fetch, calls }
}

// 1. Asked first, never waited on: nothing in hand while the answer is on its way, then the answer, reused within the TTL.
{
  let now = Date.parse('2026-11-01T12:00:00Z')
  const idx = fakeIndex({ '/anime/anilist/70/episodes/5': { status: 200, body: answer } })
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
}

// 2. An index that is down, failing or slow is an outage: 0 rows, recorded, and not asked again for a minute.
for (const route of ['throw', { status: 503, body: {} }, 'hang']) {
  let now = Date.parse('2026-11-01T12:00:00Z')
  const idx = fakeIndex({ '/anime/anilist/70/episodes/5': route })
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: idx.fetch, timeoutMs: 20, now: () => now })
  await client.prefetch(T)
  assert.equal(client.status(T), 'outage', JSON.stringify(route))
  assert.deepEqual(client.rows(T), [])
  assert.equal(client.outages().count, 1)
  if (route === 'hang') assert.match(client.outages().lastError, /timeout 20ms/)
  await client.prefetch({ anilistId: 71, nextEpisode: 1 })
  assert.equal(idx.calls.length, 1, 'within the outage window nothing is asked')
  now += 61 * 1000
  await client.prefetch(T)
  assert.equal(idx.calls.length, 2, 'asked again after the window')
}
// A 404 is an answer of no rows, not an outage.
{
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: fakeIndex({}).fetch })
  await client.prefetch(T)
  assert.equal(client.status(T), 'ok')
  assert.deepEqual(client.rows(T), [])
}

// 3. Seeder counts: posted only for a release the index listed, as JSON; a failure answers false and never throws.
{
  const idx = fakeIndex({ '/anime/anilist/70/episodes/5': { status: 200, body: answer }, [`/releases/${hex('a')}/seeders`]: { status: 200, body: { accepted: true } } })
  const client = createReleaseIndexClient({ base: 'http://index.test', fetch: idx.fetch })
  assert.equal(await client.postSeeders(hex('a'), { seeders: 4 }), false, 'nothing listed yet')
  await client.prefetch(T)
  assert.equal(await client.postSeeders(hex('a'), { seeders: 4, leechers: 2, checkedAt: '2026-11-01T12:00:00.000Z' }), true)
  const sent = idx.calls.find((c) => c.method === 'POST')
  assert.equal(sent.url, `http://index.test/releases/${hex('a')}/seeders`)
  assert.deepEqual(JSON.parse(sent.body), { seeders: 4, leechers: 2, checkedAt: '2026-11-01T12:00:00.000Z' })
  assert.equal(await client.postSeeders(hex('c'), { seeders: 4 }), false, 'a release the index never listed')
  assert.equal(await client.postSeeders(hex('a'), { seeders: -1 }), false)
  assert.equal(await client.postSeeders(hex('b'), { seeders: 1 }), false, 'the index refusing it (404) answers false')
}

// 4. Connected: the search hooks read the client's answer; the events stream is the same base; an empty url disconnects.
{
  assert.equal(RELEASE_INDEX_DEFAULT_URL, '', 'nothing connects until the index is hosted (deploy waits for the owner)')
  assert.deepEqual(['', 'ftp://x', 'not a url', ' http://index.test/ '].map(releaseIndexBase), ['', '', '', 'http://index.test'])
  assert.equal(connectReleaseIndex({ url: '' }), null)
  assert.deepEqual(releaseIndexSearch(T), { rows: [], error: null }, 'nothing connected: no rows, no outage')
  const idx = fakeIndex({ '/anime/anilist/70/episodes/5': { status: 200, body: answer }, '/events': { status: 503, body: {} } })
  const client = connectReleaseIndex({ url: 'http://index.test/', fetch: idx.fetch })
  assert.equal(releaseIndexClient(), client)
  prefetchReleaseIndex(T)
  // Read before the answer arrives: no rows and a noted outage, never a wait (the owner: "dont wait on any source").
  assert.deepEqual(releaseIndexSearch(T), { rows: [], error: 'release index had not answered' })
  await settle(); await settle(); await settle()
  assert.equal(releaseIndexSearch(T).error, null)
  assert.deepEqual(releaseIndexSearchRows(T).map((r) => [r.infoHash[0], r.idLead, r.seeders]), [['a', true, null], ['b', true, null]], 'leads; the swarm is the walk\'s to measure')
  assert.deepEqual(releaseIndexProofs(T).map((r) => r.btih[0]), ['a'])
  assert.deepEqual(releaseIndexFacts(T, hex('a').toUpperCase()), { existence: answer.releases[0].existence, seedersShared: answer.releases[0].seedersShared })
  assert.deepEqual(releaseIndexFacts(T, hex('b')), { existence: null, seedersShared: null })
  assert.ok(idx.calls.some((c) => c.url === 'http://index.test/events'), 'the events stream connects to the same base')
  // An index that is down: 0 rows and the outage noted.
  const down = connectReleaseIndex({ url: 'http://index.test', fetch: fakeIndex({ '/anime/anilist/70/episodes/5': 'throw', '/events': 'throw' }).fetch })
  await down.prefetch(T)
  assert.deepEqual(releaseIndexSearch(T), { rows: [], error: 'release index unavailable' })
  connectReleaseIndex({ url: '' })
  assert.deepEqual(releaseIndexSearch(T), { rows: [], error: null })
  assert.equal(releaseIndexClient(), null)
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
  assert.match(modal, /mergeSeederChecks\(readSeederChecks\(\), releaseIndexClient\(\)\?\.sharedSeederChecks\(\) \|\| \{\}\)/, 'shared counts reach the modal')
  assert.match(modal, /releaseIndexClient\(\)\?\.postSeeders\(h, /, 'a hand check is shared')
}

// 7. App start connects it from the setting; the cascade asks it first and reads it without waiting.
{
  const client = readFileSync(new URL('../common/modules/seasonal/grab/client.js', import.meta.url), 'utf8')
  assert.match(client, /connectReleaseIndex\(\{ url: appSettings\.value\?\.releaseIndexUrl \?\? RELEASE_INDEX_DEFAULT_URL, wake: wakeForReleaseIndexEvent \}\)/)
  const cascade = readFileSync(new URL('../common/modules/seasonal/grab/cascadeSearch.js', import.meta.url), 'utf8')
  assert.ok(cascade.indexOf('prefetchReleaseIndex(target)') < cascade.indexOf('const nsfwMode = classifyNsfwMode'), 'asked before any host')
  assert.ok(!/await\s+prefetchReleaseIndex/.test(cascade), 'never awaited')
}

console.log('release-index-client selftest: ok')
