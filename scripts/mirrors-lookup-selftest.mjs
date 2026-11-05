// The Mirrors dialog asks the index for a release's direct-download mirrors when its row lists none (index `GET
// /releases/{btih}/mirrors`, docs/api.md): releaseIndexClient `mirrors` reads 200 / 410 / everything else, and mirrorsLookup.js
// (what the dialog shows) lists the links, says "removed" on 410, and falls back to the row's own list on any error.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/mirrors-lookup-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createReleaseIndexClient } from '../common/modules/seasonal/grab/releaseIndexClient.js'
import { mirrorsFor, rowMirrors } from '../common/modules/seasonal/grab/mirrorsLookup.js'

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

const H = 'ab'.repeat(20)
/** A scripted index: `routes[path]` -> { status, body } | 'throw' | 'hang'; records the paths asked. */
function index (routes) {
  const asked = []
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname
    asked.push(path)
    const r = routes[path] ?? { status: 404, body: { error: 'not found' } }
    if (r === 'throw') throw new Error('connect ECONNREFUSED')
    if (r === 'hang') return new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
  }
  return { fetch, asked }
}
const found = {
  btih: H,
  source: 'animetosho',
  found: true,
  mirrors: [{ label: 'Gofile', host: 'gofile.io', url: 'https://gofile.io/d/x1' }, { label: 'Bad', host: 'x', url: 'javascript:alert(1)' }],
  viewPage: 'https://animetosho.org/view/x',
  fetchedAt: '2026-11-05T06:00:00Z',
  existenceChecked: true,
  cached: false
}

try {
  await ok('client: 200 lists the http(s) links with their host labels; 410 is "deleted"; 404/503/502/unreachable/timeout are null', async () => {
    const path = `/releases/${H}/mirrors`
    const ask = async (route) => createReleaseIndexClient({ base: 'http://index.test', fetch: index({ [path]: route }).fetch, timeoutMs: 30, schedule: () => {} }).mirrors(H)
    assert.deepEqual(await ask({ status: 200, body: found }), { status: 'ok', mirrors: [{ label: 'Gofile', host: 'gofile.io', url: 'https://gofile.io/d/x1' }], viewPage: 'https://animetosho.org/view/x' })
    assert.deepEqual(await ask({ status: 410, body: { error: 'deleted on nyaa' } }), { status: 'deleted' })
    for (const status of [404, 503, 502]) assert.equal(await ask({ status, body: { error: 'x' } }), null, `${status} -> null`)
    assert.equal(await ask('throw'), null, 'unreachable -> null')
    assert.equal(await ask('hang'), null, 'timeout -> null')
    const idx = index({})
    assert.equal(await createReleaseIndexClient({ base: 'http://index.test', fetch: idx.fetch, schedule: () => {} }).mirrors('not-a-hash'), null)
    assert.deepEqual(idx.asked, [], 'a bad hash asks nothing')
  })

  await ok('dialog: a row without mirrors shows the index\'s links; 410 shows "removed" with no links; errors keep the row\'s list', async () => {
    const row = { hash: H, title: '[G] Show - 01', mirrors: [] }
    const client = (answer) => ({ asked: 0, async mirrors () { this.asked++; if (answer instanceof Error) throw answer; return answer } })
    assert.deepEqual(await mirrorsFor(row, { client: client({ status: 'ok', mirrors: found.mirrors }), sourceOn: true }),
      { mirrors: [found.mirrors[0]], removed: false })
    assert.deepEqual(await mirrorsFor(row, { client: client({ status: 'deleted' }), sourceOn: true }), { mirrors: [], removed: true })
    for (const answer of [null, new Error('boom')]) {
      assert.deepEqual(await mirrorsFor(row, { client: client(answer), sourceOn: true }), { mirrors: [], removed: false }, 'falls back: today\'s "No mirrors found."')
    }
    const own = { hash: H, mirrors: [{ label: 'Own', url: 'https://host.example/f' }] }
    const c = client({ status: 'deleted' })
    assert.deepEqual(await mirrorsFor(own, { client: c, sourceOn: true }), { mirrors: rowMirrors(own), removed: false }, 'a row with its own links keeps them')
    assert.equal(c.asked, 0, 'and the index is not asked')
    const off = client({ status: 'ok', mirrors: found.mirrors })
    assert.deepEqual(await mirrorsFor(row, { client: off, sourceOn: false }), { mirrors: [], removed: false }, 'Shiru source off: nothing asked')
    assert.equal(off.asked, 0)
    const nzb = client({ status: 'ok', mirrors: found.mirrors })
    await mirrorsFor({ kind: 'nzb', hash: H }, { client: nzb, sourceOn: true })
    assert.equal(nzb.asked, 0, 'a Usenet row has no torrent mirrors to ask for')
  })

  await ok('the Mirrors dialog uses the lookup, says plainly when Nyaa removed the upload, and keeps one third-party warning', async () => {
    const src = readFileSync(new URL('../common/modals/torrent/components/TorrentResults.svelte', import.meta.url), 'utf8')
    assert.match(src, /const found = await mirrorsFor\(result\)/)
    assert.match(src, /\{#if mirrorsRemoved\}[\s\S]*?Removed from Nyaa/)
    assert.equal((src.match(/Third-party sites\. Watch for fake download buttons and installers\./g) || []).length, 1)
  })

  console.log(`mirrors-lookup-selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exit(1)
}
