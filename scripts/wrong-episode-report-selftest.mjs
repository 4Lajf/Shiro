/**
 * A "wrong episode" mark is also sent to the release server's log (owner 2026-11-13, R346), in the shape of the server's route
 * (anime-release-index 7a2bb380: POST /releases/{btih}/wrong-episode { anilistId, episode, appVersion? }).
 * - common/modules/library/wrongEpisodeReportCore.js: what one report says, and that a failure never throws.
 * - common/modules/seasonal/grab/releaseIndexClient.js `postWrongEpisode`: the one request, against a stand-in fetch.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/wrong-episode-report-selftest.mjs
 */
import assert from 'node:assert/strict'
import { wrongEpisodeReport, reportVersion, createWrongEpisodeReporter } from '../common/modules/library/wrongEpisodeReportCore.js'
import { createReleaseIndexClient } from '../common/modules/seasonal/grab/releaseIndexClient.js'

const H = 'ab'.repeat(20)

// What one report says: the download, the show, the episode, the app's version; nothing else.
assert.deepEqual(wrongEpisodeReport({ hash: H.toUpperCase(), mediaId: 21, episode: 1170 }, '6.4.2'),
  { btih: H, body: { anilistId: 21, episode: 1170, appVersion: '6.4.2' } })
assert.equal(wrongEpisodeReport({ hash: 'nope', mediaId: 21, episode: 1 }), null)
assert.equal(wrongEpisodeReport({ hash: H, mediaId: 0, episode: 1 }), null)
assert.equal(wrongEpisodeReport({ hash: H, mediaId: 21, episode: 1.5 }), null)
assert.equal(reportVersion('6.4.2-beta.1+x'), '6.4.2-beta.1+x')
for (const bad of [null, '', 'v 6', 'x'.repeat(25), 7]) assert.equal(reportVersion(bad), null, String(bad))

// The reporter: one post per mark; no server, a bad mark or a failing request sends nothing and never throws.
{
  const posts = []
  const r = createWrongEpisodeReporter({ post: async (btih, body) => { posts.push([btih, body]); return true }, version: async () => '6.4.2' })
  assert.equal(await r.send({ hash: H, mediaId: 21, episode: 3 }), true)
  assert.deepEqual(posts, [[H, { anilistId: 21, episode: 3, appVersion: '6.4.2' }]])
  assert.equal(await r.send({ hash: 'x', mediaId: 21, episode: 3 }), false)
  assert.equal(posts.length, 1)
  assert.equal(await createWrongEpisodeReporter({ post: null, version: async () => '1' }).send({ hash: H, mediaId: 1, episode: 1 }), false)
  assert.equal(await createWrongEpisodeReporter({ post: async () => { throw new Error('down') }, version: async () => '1' }).send({ hash: H, mediaId: 1, episode: 1 }), false)
  const noVersion = []
  await createWrongEpisodeReporter({ post: async (b, body) => { noVersion.push(body); return true }, version: async () => { throw new Error('x') } }).send({ hash: H, mediaId: 1, episode: 2 })
  assert.deepEqual(noVersion, [{ anilistId: 1, episode: 2, appVersion: null }])
}

// The request itself: POST /releases/{btih}/wrong-episode with the JSON body the server reads.
{
  const calls = []
  const fetchImpl = async (url, init) => { calls.push({ url, method: init?.method, type: init?.headers?.['content-type'], body: init?.body ? JSON.parse(init.body) : null }); return { ok: true, status: 200, json: async () => ({ ok: true }) } }
  const client = createReleaseIndexClient({ base: 'https://server.example', fetch: fetchImpl })
  assert.equal(typeof client.postWrongEpisode, 'function')
  assert.equal(await client.postWrongEpisode(H, { anilistId: 21, episode: 1170, appVersion: '6.4.2' }), true)
  assert.equal(await client.postWrongEpisode(H, { anilistId: 21, episode: 1170, appVersion: null }), true)
  assert.equal(await client.postWrongEpisode('x', { anilistId: 21, episode: 1 }), false)
  assert.equal(await client.postWrongEpisode(H, { anilistId: 21, episode: 0 }), false)
  const reports = calls.filter((c) => c.url.includes('/wrong-episode'))
  assert.deepEqual(reports, [
    { url: `https://server.example/releases/${H}/wrong-episode`, method: 'POST', type: 'application/json', body: { anilistId: 21, episode: 1170, appVersion: '6.4.2' } },
    { url: `https://server.example/releases/${H}/wrong-episode`, method: 'POST', type: 'application/json', body: { anilistId: 21, episode: 1170 } }
  ])
  const failing = createReleaseIndexClient({ base: 'https://server.example', fetch: async () => { throw new Error('down') } })
  assert.equal(await failing.postWrongEpisode(H, { anilistId: 1, episode: 1 }), false)
}

console.log('wrong-episode-report selftest: ok')
