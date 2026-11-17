/**
 * "Not this Usenet post" (owner 2026-11-14, R471: "the same as the torrent report: in the right-click menu, local, logged on the
 * server"):
 * - common/modules/seasonal/grab/notThisPost.js: which posts can be marked, the marks per episode and their caps, what one report
 *   says and that a failure never throws;
 * - common/modules/seasonal/grab/releaseIndexClient.js `postNotThisPost`: the one request, against a stand-in fetch;
 * - the release window's row menu has the entry for a Usenet row only (TorrentCard.svelte).
 * That AutoGrab skips a marked post is checked end to end in scripts/autograb-poll-selftest.mjs.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/not-this-post-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  NOT_THIS_POST, postIdentity, addPostMark, markedPostsIn, notThisPostReport, createNotThisPostReporter, markNotThisPost, notThisPostsFor,
  MAX_MARKS_PER_EPISODE, MAX_EPISODES
} from '../common/modules/seasonal/grab/notThisPost.js'
import { createReleaseIndexClient } from '../common/modules/seasonal/grab/releaseIndexClient.js'

const POST = 'nzb:animetosho:664474'
assert.equal(NOT_THIS_POST, 'Not this Usenet post')

// Only a post the app's own Usenet rule takes (usenetIndexers.js servedNzbIdentity).
assert.deepEqual(postIdentity(POST), { indexer: 'animetosho', id: '664474' })
for (const bad of ['', 'animetosho:1', 'nzb:nowhere:1', 'nzb:animetosho:', null, 7, 'magnet:?xt=urn:btih:' + 'a'.repeat(40)]) assert.equal(postIdentity(bad), null, String(bad))

// Marks: per episode of a show, each post once, newest kept.
{
  let m = addPostMark({}, { post: POST, mediaId: 21, episode: 3 }, 1)
  m = addPostMark(m, { post: POST, mediaId: 21, episode: 3 }, 2)
  assert.deepEqual(markedPostsIn(m, 21, 3), [POST])
  assert.deepEqual(markedPostsIn(m, 21, 4), [], 'another episode is not marked')
  assert.deepEqual(markedPostsIn(m, 22, 3), [], 'another show is not marked')
  assert.deepEqual(addPostMark(m, { post: 'nope', mediaId: 21, episode: 3 }), m, 'a bad post changes nothing')
  assert.deepEqual(addPostMark(m, { post: POST, mediaId: 0, episode: 3 }), m, 'no show changes nothing')
  for (let i = 0; i < MAX_MARKS_PER_EPISODE + 5; i++) m = addPostMark(m, { post: `nzb:animetosho:${1000 + i}`, mediaId: 21, episode: 3 }, 10 + i)
  const kept = markedPostsIn(m, 21, 3)
  assert.equal(kept.length, MAX_MARKS_PER_EPISODE)
  assert.equal(kept[kept.length - 1], `nzb:animetosho:${1000 + MAX_MARKS_PER_EPISODE + 4}`, 'the newest is kept')
  let many = {}
  for (let i = 0; i < MAX_EPISODES + 3; i++) many = addPostMark(many, { post: POST, mediaId: 21, episode: i + 1 }, i)
  assert.equal(Object.keys(many).length, MAX_EPISODES)
  assert.deepEqual(markedPostsIn(many, 21, 1), [], 'the oldest episode goes first')
  assert.deepEqual(markedPostsIn(many, 21, MAX_EPISODES + 3), [POST])
}

// Kept in this install's storage; no storage: nothing marked, nothing thrown.
{
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: undefined })
    assert.deepEqual(notThisPostsFor(21, 3), [])
    const store = new Map()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)) } } })
    assert.equal(markNotThisPost({ post: POST, mediaId: 21, episode: 3 }), true)
    assert.equal(markNotThisPost({ post: 'nope', mediaId: 21, episode: 3 }), false)
    assert.deepEqual(notThisPostsFor(21, 3), [POST])
    assert.deepEqual([...store.keys()], ['shiru.notThisPost'])
    store.set('shiru.notThisPost', '{broken')
    assert.deepEqual(notThisPostsFor(21, 3), [], 'a broken store reads as no marks')
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had)
    else delete globalThis.localStorage
  }
}

// What one report says: the post, the show, the episode, the app's version; nothing else.
assert.deepEqual(notThisPostReport({ post: POST, mediaId: 21, episode: 3 }, '6.4.2'),
  { indexer: 'animetosho', id: '664474', body: { anilistId: 21, episode: 3, appVersion: '6.4.2' } })
assert.equal(notThisPostReport({ post: POST, mediaId: 21, episode: 3 }, 'v 6').body.appVersion, null)
assert.equal(notThisPostReport({ post: 'nope', mediaId: 21, episode: 3 }), null)
assert.equal(notThisPostReport({ post: POST, mediaId: 21, episode: 0 }), null)

// The reporter: one post per mark; no server, a bad mark or a failing request sends nothing and never throws.
{
  const sent = []
  const r = createNotThisPostReporter({ post: async (indexer, id, body) => { sent.push([indexer, id, body]); return true }, version: async () => '6.4.2' })
  assert.equal(await r.send({ post: POST, mediaId: 21, episode: 3 }), true)
  assert.deepEqual(sent, [['animetosho', '664474', { anilistId: 21, episode: 3, appVersion: '6.4.2' }]])
  assert.equal(await r.send({ post: 'x', mediaId: 21, episode: 3 }), false)
  assert.equal(sent.length, 1)
  assert.equal(await createNotThisPostReporter({ post: null, version: async () => '1' }).send({ post: POST, mediaId: 1, episode: 1 }), false)
  assert.equal(await createNotThisPostReporter({ post: async () => { throw new Error('down') }, version: async () => '1' }).send({ post: POST, mediaId: 1, episode: 1 }), false)
}

// The request itself: POST /usenet/{indexer}/{id}/not-this-post with the JSON body.
{
  const calls = []
  const fetchImpl = async (url, init) => { calls.push({ url, method: init?.method, type: init?.headers?.['content-type'], body: init?.body ? JSON.parse(init.body) : null }); return { ok: true, status: 200, json: async () => ({ ok: true }) } }
  const client = createReleaseIndexClient({ base: 'https://server.example', fetch: fetchImpl })
  assert.equal(await client.postNotThisPost('animetosho', '664474', { anilistId: 21, episode: 3, appVersion: '6.4.2' }), true)
  assert.equal(await client.postNotThisPost('animetosho', '664474', { anilistId: 21, episode: 3, appVersion: null }), true)
  assert.equal(await client.postNotThisPost('Bad Site', '1', { anilistId: 21, episode: 3 }), false)
  assert.equal(await client.postNotThisPost('animetosho', '', { anilistId: 21, episode: 3 }), false)
  assert.equal(await client.postNotThisPost('animetosho', '1', { anilistId: 21, episode: 0 }), false)
  assert.deepEqual(calls.filter((c) => c.url.includes('/not-this-post')), [
    { url: 'https://server.example/usenet/animetosho/664474/not-this-post', method: 'POST', type: 'application/json', body: { anilistId: 21, episode: 3, appVersion: '6.4.2' } },
    { url: 'https://server.example/usenet/animetosho/664474/not-this-post', method: 'POST', type: 'application/json', body: { anilistId: 21, episode: 3 } }
  ])
  const failing = createReleaseIndexClient({ base: 'https://server.example', fetch: async () => { throw new Error('down') } })
  assert.equal(await failing.postNotThisPost('animetosho', '1', { anilistId: 1, episode: 1 }), false)
  const refused = createReleaseIndexClient({ base: 'https://server.example', fetch: async () => ({ ok: false, status: 404 }) })
  assert.equal(await refused.postNotThisPost('animetosho', '1', { anilistId: 1, episode: 1 }), false, 'a server without the route: false, nothing else')
}

// The row menu: the entry on a Usenet row with a post, the show and an episode; its words are the module's.
{
  const card = readFileSync(new URL('../common/modals/torrent/components/TorrentCard.svelte', import.meta.url), 'utf8')
  const line = card.split('\n').find((l) => l.includes('{NOT_THIS_POST}'))
  assert.ok(line, 'the menu has the entry')
  assert.match(line, /\{#if hasNzb && postOf\(result\) && media\?\.id && Number\(episode\) > 0\}/)
  assert.match(line, /notThisPost\(\{ post: postOf\(result\), mediaId: media\.id, episode: Number\(episode\) \}\)/)
  assert.ok(card.indexOf('{NOT_THIS_POST}') > card.indexOf('Download (Usenet)'), 'below the Usenet download')
}

console.log('not-this-post selftest: ok')
