// The release window's list of one episode ordered locally from `.list.json` (common/modules/seasonal/grab/episodeList.js).
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/episode-list-selftest.mjs
import assert from 'node:assert/strict'
import { loadEpisodeList, viewerOf, orderedList, chosenDownload, LIST_MESSAGES, LIST_MAX_READS, LIST_WAIT_SECONDS } from '../common/modules/seasonal/grab/episodeList.js'
import { createReleaseIndexClient } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'

const hex = (c) => c.repeat(40)
const rel = (c, group, res = '1080p', more = {}) => ({
  key: `torrent:${hex(c)}`,
  hash: hex(c),
  title: `[${group}] Show - 01 (${res})`,
  kind: 'torrent',
  group,
  link: `magnet:?xt=urn:btih:${hex(c)}`,
  seeders: 20,
  size: 1_000_000_000,
  crown: null,
  labels: [],
  ...more
})
const FILE = {
  v: 2,
  anilistId: 7,
  episode: 1,
  releases: [rel('a', 'Alpha', '1080p'), rel('b', 'Beta', '720p'), rel('c', 'Gamma', '1080p')]
}

const seen = []
const order = (file, viewer) => {
  seen.push(viewer)
  const idx = file.releases.map((_r, i) => i)
  const g = viewer.lastUsed?.group
  if (g) idx.sort((a, b) => (file.releases[b].group === g ? 1 : 0) - (file.releases[a].group === g ? 1 : 0))
  return {
    sections: { recommended: idx },
    rows: g ? { [idx[0]]: { crown: 'lastUsed', labels: [{ text: 'Last used', cls: 'chip-neutral' }] } } : {},
    pick: idx[0],
    autoplay: idx[0]
  }
}

function server ({ file = FILE, appearsAfter = 0 } = {}) {
  const asked = { gets: 0, posts: [], other: [] }
  const fetch = async (url, init = {}) => {
    const method = init.method || 'GET'
    const path = new URL(url).pathname
    if (method === 'GET' && path === '/anime/anilist/7/1.list.json') {
      asked.gets++
      const ready = file && asked.gets > appearsAfter
      return new Response(ready ? JSON.stringify(file) : '{}', { status: ready ? 200 : 404, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'POST' && path === '/requests') {
      asked.posts.push('POST /requests')
      return new Response(JSON.stringify({ queued: true, retryAfterSeconds: 20 }), { status: 202, headers: { 'content-type': 'application/json' } })
    }
    asked.other.push(`${method} ${path}`)
    return new Response('{}', { status: 404 })
  }
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch, schedule: () => {} })
  return { client, asked }
}

const open = (s, more = {}) => loadEpisodeList({
  client: s.client,
  order,
  anilistId: 7,
  episode: 1,
  seasonal: DEFAULT_SEASONAL,
  app: {},
  now: 1_800_000_000_000,
  wait: async () => {},
  ...more
})

// 1. Opening with different preferences re-orders locally with ZERO POST /rank requests (and reuses the cached file).
{
  const s = server()
  let got = await open(s)
  assert.equal(got.status, 'ok')
  assert.equal(got.source, 'file')
  assert.deepEqual(got.view.results.map((r) => r.hash), [hex('a'), hex('b'), hex('c')])
  got = await open(s, { lastUsed: { group: 'Gamma', resolution: '1080', episode: 4 } })
  assert.deepEqual(got.view.results.map((r) => r.hash), [hex('c'), hex('a'), hex('b')], "the remembered group's release leads")
  assert.equal(got.view.results[0].served.crown, 'lastUsed')
  assert.equal(got.view.autoplay?.hash, hex('c'))
  assert.equal(got.list.pick.btih, hex('c'), 'and it is the pick')
  got = await open(s, { resolution: '720', lastSelected: hex('B') })
  assert.equal(got.status, 'ok')
  assert.deepEqual([s.asked.gets, s.asked.posts, s.asked.other.filter((p) => /rank/.test(p))], [1, [], []], 'three openings: one file read cached in memory, zero POST /rank')
}

// 2. What the ordering rules are given: the viewer's settings as the rules read them, what is remembered, and now.
{
  seen.length = 0
  const s = server()
  await open(s, { resolution: '720', lastUsed: { group: ' Gamma ', resolution: 1080, bytesPerEpisode: 300_000_000.4, episode: 4 }, lastSelected: hex('B'), checks: { [hex('a')]: { seeders: 5, at: 1 } } })
  const v = seen[0]
  assert.equal(v.settings.resolution, '720')
  assert.equal(v.settings.untrustedDownloads, 'last')
  assert.deepEqual(v.lastUsed, { group: 'Gamma', resolution: '1080', bytesPerEpisode: 300_000_000 }, 'the group and its copy; not the episode it was taken at')
  assert.equal(v.lastSelected, hex('b'))
  assert.deepEqual(v.excludeHashes, [])
  assert.deepEqual(v.seederChecks, { [hex('a')]: { seeders: 5, at: 1 } })
  assert.deepEqual([v.userInitiated, v.now], [false, 1_800_000_000_000])
  for (const k of ['lastUsed', 'lastSelected', 'excludeHashes', 'userInitiated']) assert.ok(!(k in v.settings), `${k} is not a setting`)
  const byHand = viewerOf({ anilistId: 7, seasonal: DEFAULT_SEASONAL, excludeHashes: [hex('D')], userInitiated: true, now: 5 })
  assert.deepEqual([byHand.excludeHashes, byHand.userInitiated, byHand.lastUsed, byHand.lastSelected], [[hex('d')], true, null, null])
}

// 3. No file yet: the server is asked ONCE to look at the episode, and the file is read again until it is there.
{
  const s = server({ appearsAfter: 2 })
  const waits = []
  const said = []
  const got = await open(s, { wait: async (ms) => { waits.push(ms) }, onLooking: (sec) => said.push(sec) })
  assert.equal(got.status, 'ok')
  assert.equal(s.asked.gets, 3, 'read, read again, there')
  assert.equal(s.asked.posts.filter((p) => p === 'POST /requests').length, 1, 'asked once to make it')
  assert.deepEqual([waits, said], [[LIST_WAIT_SECONDS * 1000, LIST_WAIT_SECONDS * 1000], [LIST_WAIT_SECONDS, LIST_WAIT_SECONDS]])
  // Never there: it says so after its reads, and still asked once.
  const never = server({ file: null })
  const out = await open(never)
  assert.deepEqual(out, { status: 'looking', message: LIST_MESSAGES.looking })
  assert.equal(never.asked.gets, LIST_MAX_READS)
  assert.equal(never.asked.posts.filter((p) => p === 'POST /requests').length, 1)
  // The window moved on: nothing more is read.
  const gone = server({ file: null })
  let wanted = true
  await open(gone, { stillWanted: () => wanted, wait: async () => { wanted = false } })
  assert.equal(gone.asked.gets, 1)
}

// 4. No client; rules that give no order, or one that does not fit the file: said in plain words, never half a list.
{
  const noClient = await loadEpisodeList({ client: null, order, anilistId: 7, episode: 1 })
  assert.deepEqual(noClient, { status: 'unreachable', message: LIST_MESSAGES.unreachable })
  for (const broken of [() => null, () => { throw new Error('boom') }, () => ({ sections: { recommended: [0, 99] } }), () => ({})]) {
    const s = server()
    assert.deepEqual(await open(s, { order: broken }), { status: 'order', message: LIST_MESSAGES.order })
  }
  assert.equal(orderedList(FILE, viewerOf({ anilistId: 7 }), order).sections.recommended.length, 3)
  for (const line of Object.values(LIST_MESSAGES)) assert.ok(!/rank|json|file|request|server|http/i.test(line), line)
}

// 5. The automatic download's choice is its own answer (the shared choice rules), not the first row of the window's order.
{
  const viewer = viewerOf({ anilistId: 7, seasonal: DEFAULT_SEASONAL, lastUsed: { group: 'Gamma' }, excludeHashes: [hex('c')], now: 5 })
  const choose = (file, v) => { const i = file.releases.findIndex((r) => !v.excludeHashes.includes(r.hash) && r.group === 'Beta'); return { pick: i, pickFiles: [{ index: 0, path: 'b.mkv' }] } }
  const body = chosenDownload(FILE, viewer, choose)
  assert.equal(body.pick.btih, hex('b'))
  assert.equal(orderedList(FILE, viewer, order).pick.btih, hex('c'), "the window's order leads with another release: the two are separate")
  assert.equal(chosenDownload(FILE, viewer, () => ({ pick: null, reason: 'no_seeders' })).pick.reason, 'no_seeders')
  for (const broken of [() => null, () => { throw new Error('boom') }, () => ({ pick: 99 })]) assert.equal(chosenDownload(FILE, viewer, broken), null)
}

console.log('episode-list selftest: ok')
