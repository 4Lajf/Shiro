// The release index's instant events as AutoGrab leads (`releaseIndexEvents.js`): a local Server-Sent Events server stands in for
// the index's `GET /events`. Each valid event becomes a release-index search row of its (AniList id, episode) (the same path as the
// index's answers: an untrusted, unmeasured Nyaa row with `idLead`), AutoGrab is woken once per new lead, a malformed event is
// skipped, a dropped stream resumes after the last event seen (Last-Event-ID), and closing removes the leads' source.
import assert from 'node:assert/strict'
import http from 'node:http'
import { createSseParser, eventLead, createLeadStore, connectReleaseIndexEvents } from '../common/modules/seasonal/grab/releaseIndexEvents.js'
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
  shiru: { commit: 'c', identity: 'v' },
  ...extra
})
const frame = (e) => `id: ${e.id}\nevent: release\ndata: ${JSON.stringify(e)}\n\n`

// 1. The parser: any chunking, CRLF, comments, multi-line data, retry.
{
  const got = []
  const p = createSseParser((m) => got.push(m))
  const text = ': hello\r\nretry: 1500\r\n\r\nid: 7\nevent: release\ndata: {"a":\ndata: 1}\n\nevent: other\ndata: x\n\n'
  for (const ch of text) p.feed(ch)
  assert.equal(got.length, 2)
  assert.deepEqual({ id: got[0].id, event: got[0].event, data: got[0].data }, { id: '7', event: 'release', data: '{"a":\n1}' })
  assert.equal(got[1].event, 'other')
  assert.equal(got[1].id, '7', 'the last event id carries over')
}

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

// 4. End to end over HTTP: events become rows, wake is called once per new lead, the stream resumes after a drop.
const sent = [ev(1, 101, 5, hex('a')), ev(2, 101, 5, hex('b')), { ...ev(3, 202, 1, hex('c')), release: { btih: 'bad' } }, ev(4, 202, 1, hex('d'))]
const lastIds = []
let connections = 0
const server = http.createServer((req, res) => {
  connections++
  const after = Number(req.headers['last-event-id'] || 0)
  lastIds.push(after)
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write('retry: 50\n\n')
  // The first connection sends two events and drops; the second sends the rest after the client's Last-Event-ID.
  const batch = connections === 1 ? sent.slice(0, 2) : sent.filter((e) => e.id > after)
  for (const e of batch) res.write(frame(e))
  if (connections === 1) res.end()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${server.address().port}/events`

setReleaseIndexCandidateSource((t) => (t.anilistId === 303 ? [{ btih: hex('e'), name: '[Idx] Other - 02', nyaa: 9 }] : []))
const woken = []
const conn = connectReleaseIndexEvents({ url, wake: (t) => woken.push(t), wakeGapMs: 60000, retryMs: 50 })
assert.equal(conn.connected, true)
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((resolve) => setTimeout(resolve, 20)) } }
await until(() => conn.store.size() === 3)
await until(() => woken.length === 2)

assert.deepEqual(lastIds, [0, 2], 'the second connection resumes after event 2')
const rows = releaseIndexSearchRows({ anilistId: 101, nextEpisode: 5 })
assert.deepEqual(rows.map((r) => r.infoHash), [hex('a'), hex('b')])
for (const r of rows) {
  assert.equal(r.host, 'nyaa')
  assert.equal(r.idLead, true)
  assert.equal(r.releaseIndex, true)
  assert.equal(r.trusted, false)
  assert.equal(r.seeders, null)
  assert.match(r.link, /^https:\/\/nyaa\.si\/download\/\d+\.torrent$/)
}
assert.deepEqual(releaseIndexSearchRows({ anilistId: 202, nextEpisode: 1 }).map((r) => r.infoHash), [hex('d')], 'the malformed event is skipped')
assert.deepEqual(releaseIndexSearchRows({ anilistId: 303, nextEpisode: 2 }).map((r) => r.infoHash), [hex('e')], 'the main source still answers beside the events')
// Two leads of (101, 5) wake once; (202, 1) once.
assert.deepEqual(woken, [{ anilistId: 101, episode: 5 }, { anilistId: 202, episode: 1 }])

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
  assert.deepEqual([r.host, r.link, r.toshoUrl, r.animetoshoListed, r.trusted, r.nyaaUrl, r.kind, r.idLead],
    ['animetosho', `magnet:?xt=urn:btih:${hex('f')}`, 'https://animetosho.net/view/712345', true, false, undefined, 'torrent', true])
  setReleaseIndexCandidateSource(null)
}

// 6. No URL: nothing connects.
assert.equal(connectReleaseIndexEvents({}).connected, false)
console.log('release-index-events selftest: ok')
