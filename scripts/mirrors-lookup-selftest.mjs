// The Mirrors dialog asks the index for a release's direct-download mirrors when its row lists none (index `GET
// /releases/{btih}/mirrors`, docs/api.md): releaseIndexClient `mirrors` reads 200 / 410 / everything else, and mirrorsLookup.js
// (what the dialog shows) lists the links, says "removed" on 410, and falls back to the row's own list on any error.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/mirrors-lookup-selftest.mjs
import assert from 'node:assert/strict'
import { createReleaseIndexClient, RELEASE_INDEX_TIMEOUT_MS, RELEASE_INDEX_MIRRORS_TIMEOUT_MS } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { mirrorsFor, rowMirrors, knownMirrorCount, lookedUpMirrors, REMOVED_HIDES_MS, MIRROR_FAILURE_LINES } from '../common/modules/seasonal/grab/mirrorsLookup.js'

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

const H = 'ab'.repeat(20)
/** A scripted index: `routes[path]` -> { status, body, delayMs? } | 'throw' | 'hang'; records the paths asked. */
function index (routes) {
  const asked = []
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname
    asked.push(path)
    const r = routes[path] ?? { status: 404, body: { error: 'not found' } }
    if (r === 'throw') throw new Error('connect ECONNREFUSED')
    if (r === 'hang') return new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    if (r.delayMs) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, r.delayMs)
        init.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')) })
      })
    }
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
  }
  return { fetch, asked }
}
const found = {
  btih: H,
  source: 'animetosho',
  found: true,
  mirrors: [{ label: 'Gofile', host: 'gofile.io', url: 'https://gofile.io/d/x1' }, { label: 'Bad', host: 'x', url: 'javascript:alert(1)' }],
  // The route's own shape (index src/live/mirrors.mjs): an object, never a bare string.
  viewPage: { url: 'https://animetosho.net/view/show-01-1080p.n1234567', fetched: false, reason: 'not fetched' },
  fetchedAt: '2026-11-05T06:00:00Z',
  existenceChecked: true,
  cached: false
}

try {
  await ok('client: 200 lists the http(s) links with their host labels; 410 is "deleted"; 404/429/502/503/unreachable/timeout name why they failed', async () => {
    const path = `/releases/${H}/mirrors`
    const ask = async (route) => createReleaseIndexClient({ base: 'https://index.test', fetch: index({ [path]: route }).fetch, timeoutMs: 30, mirrorsTimeoutMs: 30, schedule: () => {} }).mirrors(H)
    assert.deepEqual(await ask({ status: 200, body: found }), { status: 'ok', mirrors: [{ label: 'Gofile', host: 'gofile.io', url: 'https://gofile.io/d/x1' }], viewPage: 'https://animetosho.net/view/show-01-1080p.n1234567' })
    const view = async (viewPage) => (await ask({ status: 200, body: { ...found, viewPage } }))?.viewPage
    for (const host of ['animetosho.org', 'animetosho.xyz']) assert.equal(await view({ url: `https://${host}/view/a.n1` }), `https://${host}/view/a.n1`, host)
    assert.equal(await view(null), null, 'no page')
    assert.equal(await view('https://animetosho.net/view/show-01-1080p.n1234567'), null, 'a bare string is not the route\'s shape')
    assert.equal(await view({ url: 'http://animetosho.net/view/a.n1' }), null, 'http is refused')
    assert.equal(await view({ url: 'https://evil.example/view/a.n1' }), null, 'another host is refused')
    assert.equal(await view({ url: 'https://animetosho.net/search?q=a' }), null, 'not a /view/ page')
    assert.deepEqual(await ask({ status: 410, body: { error: 'deleted on nyaa' } }), { status: 'deleted' })
    // A failed lookup says why (R458): the dialog shows it instead of "No website links found.".
    const why = async (route) => { const got = await ask(route); assert.equal(got?.status, 'failed', JSON.stringify(route)); return got.why }
    assert.equal(await why({ status: 404, body: { error: 'the index does not serve this release' } }), 'not-served')
    assert.equal(await why({ status: 502, body: { error: 'Anime Tosho could not be asked; try again later' } }), 'tosho')
    assert.equal(await why({ status: 503, body: { error: 'x' } }), 'unreachable')
    assert.equal(await why({ status: 429, body: { error: 'the day\'s mirror lookups are used up', retryAfterSeconds: 40000 } }), 'used-up')
    assert.equal(await why({ status: 429, body: { error: 'too many requests', retryAfterSeconds: 3 } }), 'busy')
    assert.equal(await why('throw'), 'unreachable', 'unreachable')
    assert.equal(await why('hang'), 'unreachable', 'timeout')
    const idx = index({})
    // A lookup the server answers after the read limit (Anime Tosho asked live: measured up to 17.3 s on 2026-11-06) still arrives:
    // mirrors waits on its own, longer limit.
    const slow = createReleaseIndexClient({ base: 'https://index.test', fetch: index({ [path]: { status: 200, body: found, delayMs: 80 } }).fetch, timeoutMs: 30, mirrorsTimeoutMs: 300, schedule: () => {} })
    assert.equal((await slow.mirrors(H))?.status, 'ok', 'an answer slower than the read limit but inside the mirrors limit arrives')
    assert.ok(RELEASE_INDEX_MIRRORS_TIMEOUT_MS >= 20_000, 'the mirrors limit covers the measured 17.3 s lookup')
    assert.ok(RELEASE_INDEX_MIRRORS_TIMEOUT_MS > RELEASE_INDEX_TIMEOUT_MS, 'mirrors waits longer than a file read')
    assert.equal(await createReleaseIndexClient({ base: 'https://index.test', fetch: idx.fetch, schedule: () => {} }).mirrors('not-a-hash'), null)
    assert.deepEqual(idx.asked, [], 'a bad hash asks nothing')
  })

  await ok('client: 202 "still fetching" (index waits 4 s, then answers 202) is asked again after its retry time; past the limit, null', async () => {
    const path = `/releases/${H}/mirrors`
    const scripted = (answers) => {
      const asked = []
      const fetch = async (url) => {
        asked.push(new URL(url).pathname)
        const r = answers[Math.min(asked.length - 1, answers.length - 1)]
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
      }
      return { fetch, asked }
    }
    const pending = { status: 202, body: { btih: H, pending: true, mirrors: [], retryAfterSeconds: 1 } }
    const s = scripted([pending, { status: 200, body: found }])
    const got = await createReleaseIndexClient({ base: 'https://index.test', fetch: s.fetch, mirrorsTimeoutMs: 5000, schedule: () => {} }).mirrors(H)
    assert.equal(got?.status, 'ok')
    assert.deepEqual(s.asked, [path, path], 'asked twice: the 202, then the cached answer')
    const never = scripted([pending])
    assert.deepEqual(await createReleaseIndexClient({ base: 'https://index.test', fetch: never.fetch, mirrorsTimeoutMs: 1500, schedule: () => {} }).mirrors(H), { status: 'failed', why: 'still-asking' },
      'a lookup still pending at the limit says so (the row keeps its own list), never an empty list')
  })

  await ok('dialog: a row without mirrors shows the index\'s links; 410 shows "removed" with no links; errors keep the row\'s list', async () => {
    const row = { hash: H, title: '[G] Show - 01', mirrors: [] }
    const client = (answer) => ({ asked: 0, async mirrors () { this.asked++; if (answer instanceof Error) throw answer; return answer } })
    assert.deepEqual(await mirrorsFor(row, { client: client({ status: 'ok', mirrors: found.mirrors, viewPage: 'https://animetosho.net/view/show-01-1080p.n1234567' }), sourceOn: true }),
      { mirrors: [found.mirrors[0]], removed: false, viewPage: 'https://animetosho.net/view/show-01-1080p.n1234567', failed: null })
    assert.deepEqual(await mirrorsFor(row, { client: client({ status: 'deleted' }), sourceOn: true }), { mirrors: [], removed: true, viewPage: null, failed: null })
    assert.deepEqual(await mirrorsFor(row, { client: client(null), sourceOn: true }), { mirrors: [], removed: false, viewPage: null, failed: null }, 'no answer: today\'s "No website links found."')
    assert.deepEqual(await mirrorsFor(row, { client: client(new Error('boom')), sourceOn: true }), { mirrors: [], removed: false, viewPage: null, failed: MIRROR_FAILURE_LINES.unreachable }, 'a thrown lookup says the service was not reached')
    // Each reason the client names has its own line; one it does not know reads as not reached.
    for (const why of ['used-up', 'busy', 'tosho', 'still-asking', 'not-served', 'unreachable']) {
      const got = await mirrorsFor(row, { client: client({ status: 'failed', why }), sourceOn: true })
      assert.equal(got.failed, MIRROR_FAILURE_LINES[why], why)
      assert.ok(got.failed && got.failed !== 'No direct downloads found.', `${why} has its own words`)
    }
    assert.equal(new Set(Object.values(MIRROR_FAILURE_LINES)).size, Object.keys(MIRROR_FAILURE_LINES).length, 'no two reasons share their words')
    assert.equal((await mirrorsFor(row, { client: client({ status: 'failed', why: 'new-kind' }), sourceOn: true })).failed, MIRROR_FAILURE_LINES.unreachable)
    const own = { hash: H, mirrors: [{ label: 'Own', url: 'https://host.example/f' }] }
    const c = client({ status: 'deleted' })
    assert.deepEqual(await mirrorsFor(own, { client: c, sourceOn: true }), { mirrors: rowMirrors(own), removed: false, viewPage: null, failed: null }, 'a row with its own links keeps them')
    assert.equal(c.asked, 0, 'and the index is not asked')
    const off = client({ status: 'ok', mirrors: found.mirrors })
    assert.deepEqual(await mirrorsFor(row, { client: off, sourceOn: false }), { mirrors: [], removed: false, viewPage: null, failed: null }, 'Shiru source off: nothing asked')
    assert.equal(off.asked, 0)
    const nzb = client({ status: 'ok', mirrors: found.mirrors })
    await mirrorsFor({ kind: 'nzb', hash: H }, { client: nzb, sourceOn: true })
    assert.equal(nzb.asked, 0, 'a Usenet row has no torrent mirrors to ask for')
  })

  // Owner 2026-11-11: "doing anything as final is scary". A "taken down" answer set the row's count to 0 for the session, so its
  // Mirrors button stayed hidden until restart although the server's stored mark can be wrong.
  await ok('button: "taken down" hides a row\'s Mirrors button for ten minutes, then the server\'s own count shows again', async () => {
    const G = 'cd'.repeat(20)
    const row = { hash: G, title: '[G] Show - 02', mirrors: [], mirrorCount: 3 }
    const client = (answer) => ({ async mirrors () { return answer } })
    const t0 = 1_000_000
    assert.equal(knownMirrorCount(row, lookedUpMirrors.value, t0), 3, 'before any lookup: the server\'s count')
    assert.equal((await mirrorsFor(row, { client: client({ status: 'deleted' }), sourceOn: true, now: t0 })).removed, true)
    assert.equal(knownMirrorCount(row, lookedUpMirrors.value, t0 + 1), 0, 'hidden right after')
    assert.equal(knownMirrorCount(row, lookedUpMirrors.value, t0 + REMOVED_HIDES_MS - 1), 0)
    assert.equal(knownMirrorCount(row, lookedUpMirrors.value, t0 + REMOVED_HIDES_MS), 3, 'ten minutes later the count is back, and a click asks again')
    // Asked again and found: the links count, at once.
    await mirrorsFor(row, { client: client({ status: 'deleted' }), sourceOn: true, now: t0 + REMOVED_HIDES_MS })
    assert.equal(knownMirrorCount(row, lookedUpMirrors.value, t0 + REMOVED_HIDES_MS + 5), 0, 'still taken down: hidden again')
    await mirrorsFor(row, { client: client({ status: 'ok', mirrors: found.mirrors }), sourceOn: true, now: t0 + REMOVED_HIDES_MS + 10 })
    assert.equal(knownMirrorCount(row, lookedUpMirrors.value, t0 + REMOVED_HIDES_MS + 11), 1, 'found after all: shown')
  })

  console.log(`mirrors-lookup-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
