// The hosted release index's client (releaseIndexClient.js): asked first and never waited on, an outage counts as 0 rows, the
// search hooks read its answer from memory, the shared seeder counts go both ways, and the index's existence check stands in only
// when nyaa cannot answer.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/release-index-client-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createReleaseIndexClient, connectReleaseIndex, followShiruSource, shareMeasuredSeeders, releaseIndexBase, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL, METADATA_DEFAULT_URL, scheduleMetadataBase, releaseIndexManifest, connectedSourceTrackers } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { releaseIndexSearchRows } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
import { applySeederCheck } from '../common/modules/seasonal/grab/modalView.js'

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
// The server's per-episode files (GET /anime/anilist/{id}/{ep}.json): the episode's entry flattened, plus header fields the app ignores.
const ep5 = { anilistId: 70, episode: 5, count: 2, releases: answer.releases }
const ep4 = { anilistId: 70, episode: 4, count: 0, releases: [] }
const P5 = '/anime/anilist/70/5.json'
const P4 = '/anime/anilist/70/4.json'
/** Every whole-show file read any scripted index saw (none, ever: owner, no backwards compatibility). */
const wholeFileReads = []
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A scripted index: `routes[path]` -> { status, body } | 'hang' | 'throw'. */
function fakeIndex (routes) {
  const calls = []
  // Bucket reads are kept apart so a check can assert none happens (one layout: the per-id file).
  const bucketCalls = []
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname
    if (/^\/anime\/anilist\/\d+\.json$/.test(path)) wholeFileReads.push(path)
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
  const idx = fakeIndex({ [P5]: { status: 200, body: ep5 }, [P4]: { status: 200, body: ep4 } })
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: idx.fetch, now: () => now })
  const job = client.prefetch(T)
  assert.equal(client.status(T), 'pending')
  assert.deepEqual(client.rows(T), [], 'a search that reads before the answer arrives gets none, and does not wait')
  await job
  assert.equal(client.status(T), 'ok')
  assert.deepEqual(client.rows(T).map((r) => [r.btih[0], r.nyaa, r.existence?.status ?? null]), [['a', 11, 'present'], ['b', 12, null]])
  await client.prefetch(T)
  assert.equal(idx.calls.length, 1, 'a fresh answer is not asked again')
  // A release event for the episode: the answer in hand is dropped and the next read asks again (other episodes are kept).
  await client.prefetch({ anilistId: 70, nextEpisode: 4 })
  client.forget(T)
  assert.equal(client.status(T), 'idle')
  await client.prefetch(T)
  await client.prefetch({ anilistId: 70, nextEpisode: 4 })
  assert.deepEqual(idx.calls.splice(1).map((c) => new URL(c.url).pathname), [P4, P5], 'only the forgotten episode is read again')
  now += 11 * 60 * 1000
  assert.equal(client.status(T), 'idle', 'past the TTL the answer is not used')
  await client.prefetch(T)
  assert.equal(idx.calls.length, 2)
  // A target without an id or episode is never asked.
  await client.prefetch({ anilistId: 70 })
  assert.equal(idx.calls.length, 2)
  // Each episode is its own file: episode 4 (judged, nothing matched) is one more read, of its own path.
  await client.prefetch({ anilistId: 70, nextEpisode: 4 })
  assert.equal(idx.calls.length, 3)
  assert.deepEqual(idx.calls.map((c) => new URL(c.url).pathname), [P5, P5, P4], 'the per-episode path is read')
  assert.equal(client.status({ anilistId: 70, nextEpisode: 4 }), 'ok')
  assert.deepEqual(client.rows({ anilistId: 70, nextEpisode: 4 }), [])
  // Two searches of one episode at once share one read; two episodes of one id are read side by side.
  const idx2 = fakeIndex({ [P5]: { status: 200, body: ep5 }, [P4]: { status: 200, body: ep4 } })
  const client2 = createReleaseIndexClient({ base: 'https://index.test', fetch: idx2.fetch, now: () => now })
  await Promise.all([client2.prefetch(T), client2.prefetch(T), client2.prefetch({ anilistId: 70, nextEpisode: 4 })])
  assert.deepEqual(idx2.calls.map((c) => new URL(c.url).pathname).sort(), [P4, P5])
}

// 2. An index that is down, failing or slow is an outage: 0 rows and recorded; nothing pauses, the next search asks again (owner 2026-11-02).
for (const route of ['throw', { status: 503, body: {} }, 'hang']) {
  let now = Date.parse('2026-11-01T12:00:00Z')
  const idx = fakeIndex({ [P5]: route })
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: idx.fetch, timeoutMs: 20, now: () => now, schedule: () => {} })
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
// 2b. "Too many requests" (429) on a read is the server asking to wait, not an outage: the read waits what the server states and
// is made again; still refused after three reads it is 'busy'; nothing is counted as an outage (2026-11-11: a read of an episode
// the server has not judged counts against the caller's allowance, so a long waiting list meets this at every start).
{
  const now = Date.parse('2026-11-11T12:00:00Z')
  /** A server that answers 429 to the first `refusals` reads of each path, then the file. */
  const limited = (refusals, retryAfter) => {
    const seen = {}
    const reads = []
    const fetch = async (url) => {
      const path = new URL(url).pathname
      reads.push(path)
      seen[path] = (seen[path] || 0) + 1
      if (seen[path] <= refusals) return new Response(JSON.stringify({ error: 'too many requests' }), { status: 429, headers: retryAfter == null ? {} : { 'retry-after': String(retryAfter) } })
      return new Response(JSON.stringify(path === P5 ? ep5 : ep4), { status: 200 })
    }
    return { fetch, reads }
  }
  const clientOf = (server) => {
    const pauses = []
    const client = createReleaseIndexClient({ base: 'https://index.test', fetch: server.fetch, now: () => now, schedule: () => {}, pause: async (ms) => { pauses.push(ms) } })
    return { client, pauses }
  }
  // Refused once, with the wait stated: one wait of that length, then the answer.
  let server = limited(1, 7)
  let { client, pauses } = clientOf(server)
  await client.prefetch(T)
  assert.deepEqual(server.reads, [P5, P5])
  assert.deepEqual(pauses, [7000], 'the wait the server stated')
  assert.equal(client.status(T), 'ok')
  assert.equal(client.rows(T).length, 2, 'the answer arrived after the wait')
  assert.equal(client.outages().count, 0, 'a refusal for "too many requests" is not an outage')
  // No wait stated: 3 s. A wait of 15 minutes stated: a minute at most.
  server = limited(1, null); ({ client, pauses } = clientOf(server))
  await client.prefetch(T)
  assert.deepEqual(pauses, [3000])
  server = limited(1, 900); ({ client, pauses } = clientOf(server))
  await client.prefetch(T)
  assert.deepEqual(pauses, [60_000])
  // Refused every time: three reads, then busy. Not an outage, no rows, and the next search of it reads again.
  server = limited(99, 2); ({ client, pauses } = clientOf(server))
  await client.prefetch(T)
  assert.deepEqual(server.reads, [P5, P5, P5])
  assert.equal(client.status(T), 'busy')
  assert.deepEqual(client.rows(T), [])
  assert.equal(client.answer(T), null)
  assert.deepEqual(client.outages(), { count: 0, lastError: null, lastAt: null })
  // Another episode's read right after waits for the moment the server named before it asks.
  pauses.length = 0
  await client.peek({ anilistId: 70, nextEpisode: 4 })
  assert.equal(pauses[0], 2000, 'the next read waits first')
  assert.equal(client.status({ anilistId: 70, nextEpisode: 4 }), 'busy')
  await client.prefetch(T)
  assert.equal(server.reads.filter((p) => p === P5).length, 6, 'a busy episode is read again on its next search')
  // Once the server answers, busy is over.
  server = limited(4, 1); ({ client, pauses } = clientOf(server))
  await client.prefetch(T)
  assert.equal(client.status(T), 'busy')
  await client.prefetch(T)
  assert.equal(client.status(T), 'ok')
  // A 503 on the read stays what it was: an outage.
  const down = createReleaseIndexClient({ base: 'https://index.test', fetch: async () => new Response('{}', { status: 503 }), now: () => now, schedule: () => {}, pause: async () => { throw new Error('no wait for an outage') } })
  await down.prefetch(T)
  assert.equal(down.status(T), 'outage')
  assert.equal(down.outages().count, 1)
}
// A 404 is an answer of no rows, not an outage.
{
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: fakeIndex({}).fetch, schedule: () => {} })
  await client.prefetch(T)
  assert.equal(client.status(T), 'ok')
  assert.deepEqual(client.rows(T), [])
}

// 2b. On demand (owner 2026-11-02: the app relies on the index): an episode whose file is a 404 is asked for, once per gap, and
// its own file is read again after the index's retryAfterSeconds.
{
  let now = Date.parse('2026-11-01T12:00:00Z')
  const routes = { '/requests': { status: 202, body: { queued: true, retryAfterSeconds: 90 } } }
  const idx = fakeIndex(routes)
  const timers = []
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: idx.fetch, now: () => now, schedule: (fn, ms) => timers.push({ fn, ms }) })
  await client.prefetch(T)
  await settle()
  const posted = idx.calls.filter((c) => c.method === 'POST')
  assert.equal(posted.length, 1)
  assert.equal(posted[0].url, 'https://index.test/requests')
  assert.deepEqual(JSON.parse(posted[0].body), { anilistId: 70, episode: 5 })
  assert.deepEqual(client.rows(T), [], 'no rows while the index judges it')
  assert.deepEqual(timers.map((t) => t.ms), [90000], 're-read after the index\'s retryAfterSeconds')
  await client.prefetch({ anilistId: 70, nextEpisode: 6 })
  await settle()
  // The index answered meanwhile: the re-read of the episode's own file (the default poll path) finds it.
  routes[P5] = { status: 200, body: ep5 }
  timers[0].fn()
  await settle(); await settle()
  assert.deepEqual(client.rows(T).map((r) => r.btih[0]), ['a', 'b'])
  assert.equal(idx.calls.filter((c) => c.method === 'GET' && new URL(c.url).pathname === P5).length, 2, 'the 404 read, then the poll of the same path')
  now += 60000
  client.prefetch({ anilistId: 70, nextEpisode: 9 })
  await settle(); await settle()
  assert.equal(idx.calls.filter((c) => c.method === 'POST' && JSON.parse(c.body).episode === 5).length, 1, 'never asked twice within the gap')
}

// 3. Seeder counts: posted only for a release the index listed, as JSON; a failure answers false and never throws.
{
  const idx = fakeIndex({ [P5]: { status: 200, body: ep5 }, [`/releases/${hex('a')}/seeders`]: { status: 200, body: { accepted: true } } })
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: idx.fetch })
  assert.equal(await client.postSeeders(hex('a'), { seeders: 4 }), false, 'nothing listed yet')
  await client.prefetch(T)
  assert.equal(await client.postSeeders(hex('a'), { seeders: 4, leechers: 2, downloads: 37, checkedAt: '2026-11-01T12:00:00.000Z' }), true)
  const sent = idx.calls.find((c) => c.method === 'POST')
  assert.equal(sent.url, `https://index.test/releases/${hex('a')}/seeders`)
  assert.deepEqual(JSON.parse(sent.body), { seeders: 4, leechers: 2, downloads: 37, checkedAt: '2026-11-01T12:00:00.000Z' })
  assert.equal(await client.postSeeders(hex('c'), { seeders: 4 }), false, 'a release the index never listed')
  assert.equal(await client.postSeeders(hex('a'), { seeders: -1 }), false)
  assert.equal(await client.postSeeders(hex('b'), { seeders: 1 }), false, 'the index refusing it (404) answers false')
}

// 3b. A clicked seeder count (R457) is sent even for a row no episode page listed here (the release window's `/rank` rows); the
// server's answer still decides, and an unclicked count keeps today's rule.
{
  const idx = fakeIndex({ [`/releases/${hex('d')}/seeders`]: { status: 200, body: { accepted: true } } })
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: idx.fetch })
  assert.equal(await client.postSeeders(hex('d'), { seeders: 7 }), false, 'not clicked, not listed: not sent')
  assert.equal(idx.calls.length, 0)
  assert.equal(await client.postSeeders(hex('d'), { seeders: 7, checkedAt: '2026-11-17T21:00:00.000Z' }, { clicked: true }), true, 'clicked: sent')
  const sent = idx.calls.find((c) => c.method === 'POST')
  assert.equal(sent.url, `https://index.test/releases/${hex('d')}/seeders`)
  assert.equal(JSON.parse(sent.body).seeders, 7)
  assert.equal(await client.postSeeders(hex('e'), { seeders: 1 }, { clicked: true }), false, 'clicked, the server refusing it (404): false')
  assert.equal(await client.postSeeders(hex('e'), { seeders: -1 }, { clicked: true }), false, 'a bad count is never sent')
  assert.equal(idx.calls.filter((c) => c.url.endsWith(`${hex('e')}/seeders`)).length, 1, 'only the good count was sent')
  // The release window: the badge click passes `clicked`, and the scrape's post hands it on.
  const win = readFileSync(new URL('../common/modals/torrent/components/ReleaseSearch.svelte', import.meta.url), 'utf8')
  assert.match(win, /async function scrapeRow \(row\) \{[\s\S]*?await scrapeHashes\(\[hash\], scrapePool\(\), \{ clicked: true \}\)/, 'the badge click is marked clicked')
  assert.match(win, /postSeeders\(h, \{[^\n]*\}, \{ clicked \}\)/, 'the post carries the click')
}

// 4. Connected: the search rows read the client's answer; the events stream is the same base; an empty url disconnects.
{
  assert.equal(RELEASE_INDEX_DEFAULT_URL, '', 'no release index is connected by default (BYO custom source URL)')
  assert.equal(METADATA_DEFAULT_URL, '', 'no hardcoded metadata server is connected by default')
  assert.equal(scheduleMetadataBase(), '', 'schedule metadata stays off while no release index is connected')
  assert.deepEqual(['', 'ftp://x', 'not a url', ' https://index.test/ '].map(releaseIndexBase), ['', '', '', 'https://index.test'])
  // Plain http is used only to this computer: anywhere else, whoever sits on the network in between could answer for the server.
  for (const local of ['http://localhost:8787', 'http://LOCALHOST:8787/', 'http://dev.localhost', 'http://127.0.0.1:8787', 'http://127.8.9.10', 'http://[::1]:8787']) {
    assert.equal(releaseIndexBase(local), local.replace(/\/+$/, ''), local)
  }
  for (const elsewhere of ['http://index.test', 'http://anime.anithing.moe', 'http://192.168.1.10:8787', 'http://10.0.0.2', 'http://localhost.evil.example', 'http://127.0.0.1.evil.example',
    'http://evil.example/localhost', 'http://localhost@evil.example', 'http://[::2]:8787', 'http://0.0.0.0:8787']) {
    assert.equal(releaseIndexBase(elsewhere), '', elsewhere)
  }
  // Such an address connects nothing: no client, and not one request leaves.
  {
    const asked = []
    const fetchSpy = async (url) => { asked.push(String(url)); return new Response('{}', { status: 200 }) }
    assert.equal(connectReleaseIndex({ url: 'http://index.test', fetch: fetchSpy }), null)
    assert.equal(followShiruSource({ enabled: true, url: 'http://192.168.1.10:8787', fetch: fetchSpy }), null)
    assert.equal(releaseIndexClient(), null)
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(asked, [], 'nothing was asked over plain http')
  }
  assert.equal(connectReleaseIndex({ url: '' }), null)
  assert.equal(releaseIndexClient(), null)
  const idx = fakeIndex({
    [P5]: { status: 200, body: ep5 },
    '/latest.json': { status: 503, body: {} },
    '/site.json': {
      status: 200,
      body: {
        brand: { name: 'CustomIndex' },
        copy: { curatedTip: 'Listed on SeaDex', trustedUploaderTip: 'Trusted on Nyaa' },
        trackers: ['http://nyaa.tracker.wf:7777/announce', 'udp://tracker.example.org:6969/announce', 'javascript:alert(1)']
      }
    }
  })
  const client = connectReleaseIndex({ url: 'https://index.test/', fetch: idx.fetch })
  assert.equal(releaseIndexClient(), client)
  const job = client.prefetch(T)
  assert.equal(client.status(T), 'pending')
  assert.deepEqual(releaseIndexSearchRows(T), [])
  await job
  await settle(); await settle()
  assert.equal(client.status(T), 'ok')
  assert.deepEqual(releaseIndexSearchRows(T).map((r) => [r.infoHash[0], r.seeders]), [['a', null], ['b', null]], 'leads; the swarm is the walk\'s to measure')
  assert.ok(releaseIndexSearchRows(T).every((r) => !('idLead' in r)), 'no row carries the unread idLead flag')
  // The built-in Shiru source reads them as the listing itself: no lead, the index's tracker count, Anime Tosho's listing.
  assert.deepEqual(releaseIndexSearchRows(T, { primary: true }).map((r) => [r.infoHash[0], r.seeders, r.animetoshoListed]),
    [['a', 14, true], ['b', null, undefined]])
  assert.ok(idx.calls.some((c) => c.url === 'https://index.test/latest.json'), 'the events file is read from the same base')
  assert.ok(idx.calls.some((c) => c.url === 'https://index.test/site.json'), 'the site manifest is read from the connected base')
  assert.equal(releaseIndexManifest.value?.brand?.name, 'CustomIndex', 'manifest brand is exposed')
  assert.equal(releaseIndexManifest.value?.copy?.curatedTip, 'Listed on SeaDex', 'manifest tooltip copy is exposed')
  assert.deepEqual(connectedSourceTrackers(), ['http://nyaa.tracker.wf:7777/announce', 'udp://tracker.example.org:6969/announce'], 'valid trackers from /site.json are kept; unsafe URLs rejected')
  connectReleaseIndex({ url: '' })
  assert.deepEqual(releaseIndexSearchRows(T), [])
  assert.equal(releaseIndexClient(), null)
  assert.deepEqual(releaseIndexManifest.value, { brand: null, features: null, endpoints: null, trackers: [], copy: {} }, 'disconnecting clears manifest')
  assert.deepEqual(connectedSourceTrackers(), [], 'disconnecting clears source trackers')
}

// 4b. One layout (owner 2026-11-03: no backwards compatibility): an episode is read from /anime/anilist/{id}/{ep}.json only, never a
// bucket or the whole-show file. The server answers POST /requests itself: 200 { episode } is kept at once; 202 { retryAfterSeconds,
// poll, queue } re-reads `poll` once after the wait (5-300 s); 503 is not asked again before its retry-after.
{
  const T5 = { anilistId: 2118, nextEpisode: 5 }
  // 200: the answer itself.
  const idx = fakeIndex({ '/requests': { status: 200, body: { episode: { count: 2, releases: answer.releases } } } })
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: idx.fetch, schedule: () => {} })
  await client.prefetch(T5)
  await settle(); await settle()
  assert.deepEqual(client.releases(T5).map((r) => r.btih[0]), ['a', 'b'], '200 { episode }: used at once')
  assert.deepEqual(idx.bucketCalls, [], 'no bucket or health.json read, ever')
  assert.deepEqual(idx.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /anime/anilist/2118/5.json', 'POST /requests'])
  // 202: the poll file after the server's wait, clamped to 5-300 s.
  for (const [seconds, ms] of [[40, 40000], [1, 5000], [9999, 300000], [undefined, 5000]]) {
    const routes = { '/requests': { status: 202, body: { queued: true, retryAfterSeconds: seconds, poll: '/anime/anilist/2118/5.json', queue: { position: 3, estimatedWaitSeconds: 40 } } } }
    const idx2 = fakeIndex(routes)
    const timers = []
    const client2 = createReleaseIndexClient({ base: 'https://index.test', fetch: idx2.fetch, schedule: (fn, wait) => timers.push({ fn, wait }) })
    await client2.prefetch(T5)
    await settle(); await settle()
    assert.deepEqual(timers.map((t) => t.wait), [ms], `retryAfterSeconds ${seconds}`)
    assert.deepEqual(client2.releases(T5), [], 'queued: no rows until the poll file answers')
    // R224: the place the server named is kept for the release window until the episode's answer comes.
    assert.deepEqual(client2.queuePlace(T5), { ahead: 3, waitSeconds: 40 }, 'the queue place the 202 named')
    assert.equal(client2.queuePlace({ anilistId: 2118, nextEpisode: 6 }), null, 'another episode has none')
    routes['/anime/anilist/2118/5.json'] = { status: 200, body: { count: 2, releases: answer.releases } }
    timers[0].fn()
    await settle(); await settle()
    assert.deepEqual(client2.releases(T5).map((r) => r.btih[0]), ['a', 'b'], 'the poll file answers the episode')
    assert.equal(client2.queuePlace(T5), null, 'answered: no queue place any more')
    assert.ok(idx2.calls.filter((c) => c.url === 'https://index.test/anime/anilist/2118/5.json').length === 2, 'the poll path the server named')
  }
  // The release window's own ask: `prefetch` does not wait for `POST /requests`; `asked` does, so the place is there to read
  // (the review of 23:15: read at once, it was still null).
  {
    let release
    const slow = new Promise((resolve) => { release = resolve })
    const base = fakeIndex({}).fetch
    const fetch = async (url, init = {}) => {
      if (new URL(url).pathname !== '/requests') return base(url, init)
      await slow
      return new Response(JSON.stringify({ queued: true, retryAfterSeconds: 30, poll: '/anime/anilist/2118/5.json', queue: { position: 0, estimatedWaitSeconds: null } }), { status: 202, headers: { 'content-type': 'application/json' } })
    }
    const client6 = createReleaseIndexClient({ base: 'https://index.test', fetch, schedule: () => {} })
    await client6.prefetch(T5)
    assert.equal(client6.queuePlace(T5), null, 'the request is still on its way')
    const waited = client6.asked(T5)
    release()
    await waited
    assert.deepEqual(client6.queuePlace(T5), { ahead: 0, waitSeconds: null }, 'after asked(): the place the server named')
    await client6.asked({ anilistId: 1, nextEpisode: 1 })
  }
  // The waited-for episodes' read (`peek`, no request) came first: its empty answer is still fresh when the release window's
  // prefetch comes, and the window's prefetch asks for the episode then (the look of 18 Nov 20:58: no POST /requests was sent).
  {
    const idx7 = fakeIndex({ '/requests': { status: 202, body: { queued: true, retryAfterSeconds: 30, poll: '/anime/anilist/2118/5.json', queue: { position: 2, estimatedWaitSeconds: 120 } } } })
    const client7 = createReleaseIndexClient({ base: 'https://index.test', fetch: idx7.fetch, schedule: () => {} })
    const posts = () => idx7.calls.filter((c) => new URL(c.url).pathname === '/requests').length
    await client7.peek(T5)
    assert.equal(posts(), 0, 'a peek does not ask for the episode')
    await client7.prefetch(T5)
    await client7.asked(T5)
    assert.equal(posts(), 1, 'the window\'s prefetch after a peek asks once')
    assert.deepEqual(client7.queuePlace(T5), { ahead: 2, waitSeconds: 120 }, 'and its queue place is there')
    await client7.prefetch(T5)
    await client7.asked(T5)
    assert.equal(posts(), 1, 'asked again within ten minutes: not sent again')
  }
  // A poll naming the old whole-show file is not followed: the episode's own file is read.
  {
    const routes = { '/requests': { status: 202, body: { queued: true, retryAfterSeconds: 5, poll: '/anime/anilist/2118.json?episode=5' } } }
    const idx3 = fakeIndex(routes)
    const timers = []
    const client5 = createReleaseIndexClient({ base: 'https://index.test', fetch: idx3.fetch, schedule: (fn, wait) => timers.push({ fn, wait }) })
    await client5.prefetch(T5)
    await settle(); await settle()
    routes['/anime/anilist/2118/5.json'] = { status: 200, body: { count: 2, releases: answer.releases } }
    timers[0].fn()
    await settle(); await settle()
    assert.deepEqual(client5.releases(T5).map((r) => r.btih[0]), ['a', 'b'])
    assert.deepEqual(idx3.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /anime/anilist/2118/5.json', 'POST /requests', 'GET /anime/anilist/2118/5.json'])
  }
  // 503: the publish guard refuses; not asked again within its retry-after, asked again after it.
  let now = Date.parse('2026-11-04T00:00:00Z')
  const refused = fakeIndex({ '/requests': { status: 503, body: { reasons: ['parity'] } } })
  const fetch503 = async (url, init) => {
    const res = await refused.fetch(url, init)
    return new URL(url).pathname === '/requests' ? new Response(await res.text(), { status: 503, headers: { 'retry-after': '3600' } }) : res
  }
  const client3 = createReleaseIndexClient({ base: 'https://index.test', fetch: fetch503, now: () => now, ttlMs: 1, schedule: () => {} })
  const posts = () => refused.calls.filter((c) => c.method === 'POST').length
  await client3.prefetch(T5); await settle()
  assert.equal(posts(), 1)
  now += 30 * 60 * 1000
  await client3.prefetch(T5); await settle()
  assert.equal(posts(), 1, 'within the hour the server asked for: not asked')
  now += 31 * 60 * 1000
  await client3.prefetch(T5); await settle()
  assert.equal(posts(), 2, 'after it: asked again')
  // 503 "the served build is loading" (index vps-server.mjs BUILD_LOADING, retry-after 30): asked again after ~30 s,
  // not after the usual 10-minute gap or the guard's hour.
  {
    let at = Date.parse('2026-11-06T00:00:00Z')
    const loading = fakeIndex({ '/requests': { status: 503, body: { error: 'the served build is loading', retryAfterSeconds: 30 } } })
    const fetchLoading = async (url, init) => {
      const res = await loading.fetch(url, init)
      return new URL(url).pathname === '/requests' ? new Response(await res.text(), { status: 503, headers: { 'retry-after': '30' } }) : res
    }
    const client6 = createReleaseIndexClient({ base: 'https://index.test', fetch: fetchLoading, now: () => at, ttlMs: 1, schedule: () => {} })
    const asked = () => loading.calls.filter((c) => c.method === 'POST').length
    await client6.prefetch(T5); await settle()
    assert.equal(asked(), 1)
    at += 20 * 1000
    await client6.prefetch(T5); await settle()
    assert.equal(asked(), 1, 'within the 30 s it asked for: not asked')
    at += 11 * 1000
    await client6.prefetch(T5); await settle()
    assert.equal(asked(), 2, 'after ~30 s: asked again')
  }
  // A failing episode file (not 404) is an outage.
  const idx4 = fakeIndex({ [P5]: { status: 503, body: {} } })
  const client4 = createReleaseIndexClient({ base: 'https://index.test', fetch: idx4.fetch, schedule: () => {} })
  await client4.prefetch(T)
  assert.equal(client4.status(T), 'outage')
}

// 6. The modal's counts: the user's own check fills a row with no count; a listing's own count above zero stands.
{
  const now = Date.now()
  const row = applySeederCheck({ infoHash: hex('a'), seeders: null }, { [hex('a')]: { seeders: 9, at: now } }, now)
  assert.deepEqual([row.seeders, row.seedersCheckedAt], [9, now])
  assert.equal(applySeederCheck({ infoHash: hex('a'), seeders: 40 }, { [hex('a')]: { seeders: 9, at: now } }, now).seeders, 40)
}

// 7b. The Shiru source switch off (owner 2026-11-04 15:45: "when the plugin is disalbed the entire app doesnt break"; the app relies on
// the server for release search alone): no client and no request at all. No events file, no seeder sharing, no existence check,
// no release rows. Turning it on connects; turning it off disconnects and drops the counts still queued.
{
  connectReleaseIndex({ url: '' })
  const idx = fakeIndex({ [P5]: { status: 200, body: ep5 }, '/latest.json': { status: 200, body: { lastId: 0, events: [] } } })
  const off = (url = 'https://index.test') => followShiruSource({ enabled: false, url, fetch: idx.fetch })
  assert.equal(off(), null)
  assert.equal(releaseIndexClient(), null, 'switch off at start: no client')
  shareMeasuredSeeders(hex('a'), 5)
  assert.deepEqual(releaseIndexSearchRows(T), [])
  await settle()
  assert.equal(idx.calls.length, 0, 'not one request with the switch off')

  // On: connected, the events file read; the same setting again keeps the same client.
  const on = followShiruSource({ enabled: true, url: 'https://index.test/', fetch: idx.fetch })
  assert.ok(on && releaseIndexClient() === on)
  assert.equal(followShiruSource({ enabled: true, url: 'https://index.test', fetch: idx.fetch }), on, 'an unrelated settings change does not reconnect')
  await settle()
  assert.ok(idx.calls.some((c) => c.url === 'https://index.test/latest.json'))
  // Off again: disconnected; a count measured and queued before is never sent, nor one measured after.
  shareMeasuredSeeders(hex('a'), 7)
  const before = idx.calls.length
  assert.equal(off(), null)
  assert.equal(releaseIndexClient(), null)
  shareMeasuredSeeders(hex('b'), 3)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(idx.calls.length, before, 'nothing asked after turning it off')
  assert.ok(!idx.calls.some((c) => /\/seeders$/.test(new URL(c.url).pathname)), 'no seeder count shared')
}

// 8. Release search only (owner 2026-11-04 15:45): episode titles are the app's own, so the client offers no
// titles read of the id file.
{
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: fakeIndex({}).fetch, schedule: () => {} })
  for (const k of ['episodeTitles', 'loadEpisodeTitles']) assert.equal(k in client, false, k)
}

// 9. The server's whole answer per episode: kept as served. Its candidate pool file is never read: no screen shows it.
{
  const now = Date.parse('2026-11-01T12:00:00Z')
  const served = {
    v: 3, pass: true, kind: 'torrent', delivered: { hash: hex('a'), attempt: 0, via: 'torrent' },
    pick: { ok: true, winner: { hash: hex('a'), group: 'G' }, ranked: [{ hash: hex('a') }, { hash: hex('b') }] },
    attempts: [{ index: 0, hash: hex('a'), decision: 'accepted', reason: 'verified_delivery', selectedFiles: [{ index: 0, path: 'a.mkv' }] }],
    handoff: { torrentUrl: 'https://nyaa.si/download/11.torrent', mirrors: [] },
    privatelyAvailable: [],
    pool: { file: '/anime/pool/7.json', key: '70:5', count: 2 }
  }
  const idx = fakeIndex({
    [P5]: { status: 200, body: { anilistId: 70, episode: 5, count: 2, releases: answer.releases, answer: served } },
    [P4]: { status: 200, body: ep4 },
    '/anime/pool/7.json': { status: 200, body: { v: 1, buckets: 64, bucket: 7, pools: { '70:5': [{ hash: hex('a'), title: 'A' }, { hash: hex('b'), title: 'B', refused: { reason: 'wrong_group' } }] } } }
  })
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: idx.fetch, now: () => now, schedule: () => {} })
  assert.equal(client.answer(T), null, 'nothing before the read')
  await client.prefetch(T)
  assert.deepEqual(client.answer(T), served)
  assert.equal(client.answer(T).handoff.torrentUrl, 'https://nyaa.si/download/11.torrent')
  assert.equal(client.answer({ anilistId: 70, nextEpisode: 4 }), null, 'an episode without an answer has none')
  assert.deepEqual(idx.calls.filter((c) => new URL(c.url).pathname.startsWith('/anime/pool/')), [], 'the pool file is not read')
  for (const k of ['loadPool', 'sharedSeederChecks', 'queue']) assert.equal(k in client, false, k)
}

// 10. No whole-show file is read by any client here (owner: no backwards compatibility; the server deletes
// /anime/anilist/{id}.json after the switch).
{
  assert.deepEqual(wholeFileReads, [], 'no whole-show file read')
}

console.log('release-index-client selftest: ok')
