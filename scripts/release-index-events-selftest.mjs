// The release index's instant events as AutoGrab leads (`releaseIndexEvents.js`): a local server stands in for the index's
// `latest.json`. Each valid event becomes a release-index search row of its (AniList id, episode) (the same path as the index's
// answers: an untrusted, unmeasured Nyaa row), AutoGrab is woken once per new lead, a malformed event is skipped, a re-read hands
// over only events newer than the last one seen, and closing removes the leads' source.
import assert from 'node:assert/strict'
import http from 'node:http'
import { eventLead, createLeadStore, connectReleaseIndexEvents, answerChanged, feedEpisodes } from '../common/modules/seasonal/grab/releaseIndexEvents.js'
import { releaseIndexSearchRows, setReleaseIndexCandidateSource } from '../common/modules/seasonal/grab/releaseIndexSearch.js'

const hex = (c) => c.repeat(40)
const ev = (id, anilistId, episode, btih, extra = {}) => ({
  id,
  at: '2026-11-01T00:00:00Z',
  anilistId,
  episode,
  work: 'adb:1',
  key: String(episode),
  release: { btih, name: `[Grp] Show - ${String(episode).padStart(2, '0')} (1080p)`, size: 1.4e9, nyaa: 2181000 + id, uploaded: '2026-11-01T00:00:00Z', file: 'x.mkv' },
  proof: { by: 'name' },
  via: 'instant',
  source: 'instant:nyaa',
  shiro: { commit: 'c', identity: 'v' },
  ...extra
})
// 2. Validation: a lead needs ids, a hash, a Nyaa id and a name.
assert.equal(eventLead(ev(1, 101, 5, hex('a'))).row.btih, hex('a'))
for (const bad of [ev(1, 0, 5, hex('a')), ev(1, 101, 0, hex('a')), ev(1, 101, 5, 'nothex'), { ...ev(1, 101, 5, hex('a')), release: { btih: hex('a'), name: 'x', nyaa: null } },
  { ...ev(1, 101, 5, hex('a')), release: { btih: hex('a'), name: ' ', nyaa: 3 } }, null]) assert.equal(eventLead(bad), null)
assert.equal(eventLead(ev(1, 101, 5, hex('A'))).row.btih, hex('a'), 'hashes fold to lower case')
// A release only Anime Tosho NEW lists (no nyaa id, its Anime Tosho id instead) is a lead too.
{
  const tosho = { ...ev(1, 101, 5, hex('b')), release: { btih: hex('b'), name: '[Grp] Show - 05 (1080p)', size: 1e9, nyaa: null, atId: 712345 } }
  assert.deepEqual(eventLead(tosho).row, { btih: hex('b'), name: '[Grp] Show - 05 (1080p)', size: 1e9, nyaa: null, atId: 712345, uploaded: null })
  assert.equal(eventLead({ ...tosho, release: { ...tosho.release, atId: 0 } }), null, 'neither id: no lead')
}

// 3. The lead store: by (id, episode), a repeat is not new, old leads expire.
{
  let t = 0
  const store = createLeadStore({ ttlMs: 1000, now: () => t })
  assert.equal(store.add(eventLead(ev(1, 101, 5, hex('a')))), true)
  assert.equal(store.add(eventLead(ev(2, 101, 5, hex('a')))), false)
  assert.equal(store.rowsFor({ anilistId: 101, nextEpisode: 5 }).length, 1)
  assert.equal(store.rowsFor({ anilistId: 101, nextEpisode: 6 }).length, 0)
  assert.equal(store.rowsFor({ anilistId: 1010, nextEpisode: 5 }).length, 0, 'id 101 is not a prefix of 1010')
  t = 2000
  assert.equal(store.rowsFor({ anilistId: 101, nextEpisode: 5 }).length, 0)
}

// 4. End to end over HTTP: events become rows, wake is called once per new lead, a re-read hands over only the newer events.
const sent = [ev(1, 101, 5, hex('a')), ev(2, 101, 5, hex('b')), { ...ev(3, 202, 1, hex('c')), release: { btih: 'bad' } }, ev(4, 202, 1, hex('d'))]
let reads = 0
const server = http.createServer((req, res) => {
  reads++
  // The first read lists two events; later reads list all four (the newest 200, as the index writes them).
  const events = reads === 1 ? sent.slice(0, 2) : sent
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ lastId: events.at(-1).id, updatedAt: '2026-11-01T00:00:00Z', events }))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${server.address().port}/latest.json`

setReleaseIndexCandidateSource((t) => (t.anilistId === 303 ? [{ btih: hex('e'), name: '[Idx] Other - 02', nyaa: 9 }] : []))
const woken = []
const conn = connectReleaseIndexEvents({ url, wake: (t) => woken.push(t), wakeGapMs: 60000, intervalMs: 50 })
assert.equal(conn.connected, true)
const until = async (fn, ms = 600_000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((resolve) => setTimeout(resolve, 20)) } }
await until(() => conn.store.size() === 3)
await until(() => woken.length === 2)

assert.ok(reads >= 2, 'latest.json is re-read')
const rows = releaseIndexSearchRows({ anilistId: 101, nextEpisode: 5 })
assert.deepEqual(rows.map((r) => r.infoHash), [hex('a'), hex('b')])
for (const r of rows) {
  assert.equal(r.host, 'nyaa')
  assert.equal(r.releaseIndex, true)
  assert.equal(r.trusted, false)
  assert.equal(r.seeders, null)
  assert.match(r.link, /^https:\/\/nyaa\.si\/download\/\d+\.torrent$/)
}
assert.deepEqual(releaseIndexSearchRows({ anilistId: 202, nextEpisode: 1 }).map((r) => r.infoHash), [hex('d')], 'the malformed event is skipped')
assert.deepEqual(releaseIndexSearchRows({ anilistId: 303, nextEpisode: 2 }).map((r) => r.infoHash), [hex('e')], 'the main source still answers beside the events')
// Two leads of (101, 5) wake once; (202, 1) once.
assert.deepEqual(woken, [{ anilistId: 101, episode: 5 }, { anilistId: 202, episode: 1 }])

// 4b. A read that never ends (the connection is accepted, or the content stops half-way) is given up, and the next one is made.
for (const begin of [false, true]) {
  let asks = 0
  const stalling = http.createServer((req, res) => {
    if (++asks > 1) return res.end(JSON.stringify({ lastId: 1, events: [ev(1, 404, 2, hex('f'))] }))
    if (begin) { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"lastId":') }
  })
  await new Promise((resolve) => stalling.listen(0, '127.0.0.1', resolve))
  const held = connectReleaseIndexEvents({ url: `http://127.0.0.1:${stalling.address().port}/latest.json`, intervalMs: 20, readLimitMs: 300 })
  await until(() => held.store.size() === 1, 20_000)
  held.close()
  stalling.closeAllConnections()
  stalling.close()
}

// 5. Closing removes the events' rows; the main source stays.
conn.close()
assert.deepEqual(releaseIndexSearchRows({ anilistId: 101, nextEpisode: 5 }), [])
assert.equal(releaseIndexSearchRows({ anilistId: 303, nextEpisode: 2 }).length, 1)
setReleaseIndexCandidateSource(null)
server.closeAllConnections?.()
server.close()

// 5b. An Anime Tosho-only lead becomes the row Anime Tosho's own parser makes: a magnet, its listing page, Anime Tosho listed,
// no nyaa listing, untrusted.
{
  const store = createLeadStore()
  store.add(eventLead({ id: 9, anilistId: 404, episode: 3, release: { btih: hex('f'), name: '[AT] Tosho Show - 03', atId: 712345 } }))
  setReleaseIndexCandidateSource((t) => store.rowsFor(t))
  const [r] = releaseIndexSearchRows({ anilistId: 404, nextEpisode: 3 })
  assert.deepEqual([r.host, r.link, r.toshoUrl, r.animetoshoListed, r.trusted, r.nyaaUrl, r.kind],
    ['animetosho', `magnet:?xt=urn:btih:${hex('f')}`, 'https://animetosho.net/view/712345', true, false, undefined, 'torrent'])
  setReleaseIndexCandidateSource(null)
}

// 6. No URL: nothing connects.
assert.equal(connectReleaseIndexEvents({}).connected, false)

// 7. "Answer changed" entries (index branch claude/latest-answer-changed): no lead (they name no release), one wake per episode with
// its kind, a second entry for the same episode within the gap wakes nothing, a malformed one is skipped.
assert.deepEqual(answerChanged({ id: 1, at: 'x', kind: 'answer-changed', anilistId: 7, episode: 3 }), { anilistId: 7, episode: 3 })
for (const bad of [{ kind: 'answer-changed', anilistId: 0, episode: 3 }, { kind: 'answer-changed', anilistId: 7 }, { kind: 'other', anilistId: 7, episode: 3 }, null]) assert.equal(answerChanged(bad), null)
assert.equal(eventLead({ id: 1, kind: 'answer-changed', anilistId: 7, episode: 3 }), null, 'not a lead')
{
  const changedWoken = []
  const events = [
    { id: 1, at: '2026-11-11T00:00:00Z', kind: 'answer-changed', anilistId: 7, episode: 3 },
    { id: 2, at: '2026-11-11T00:00:01Z', kind: 'answer-changed', anilistId: 7, episode: 3 },
    { id: 3, at: '2026-11-11T00:00:02Z', kind: 'answer-changed', anilistId: -1, episode: 3 },
    { id: 4, at: '2026-11-11T00:00:03Z', kind: 'answer-changed', anilistId: 8, episode: 1 }
  ]
  const body = { lastId: 4, events }
  const fakeFetch = async () => ({ ok: true, json: async () => body })
  const c = connectReleaseIndexEvents({ url: 'http://stand-in/latest.json', fetch: fakeFetch, wake: (t) => changedWoken.push(t), wakeGapMs: 60000, intervalMs: 50 })
  const end = Date.now() + 10_000
  while (changedWoken.length < 2 && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20))
  await new Promise((resolve) => setTimeout(resolve, 200))
  c.close()
  assert.deepEqual(changedWoken, [{ anilistId: 7, episode: 3, kind: 'answer-changed' }, { anilistId: 8, episode: 1, kind: 'answer-changed' }])
  assert.equal(c.store.size(), 0, 'no lead kept')
}
// The home feed's cards of a show with an episode 0: the show's own number, and the index's, for a show whose numbers are found out later.
{
  const { noteEpisodeZero } = await import('../common/modules/anime/nextEpisode.js')
  const store = createLeadStore()
  store.add(eventLead(ev(1, 146065, 6, hex('a'))))
  const shown = () => feedEpisodes(store.recent()).map(({ episode, served }) => [episode, served])
  assert.deepEqual(shown(), [[6, 6]])
  noteEpisodeZero(146065, true)
  assert.deepEqual(shown(), [[5, 6]])
}
console.log('release-index-events selftest: ok')
