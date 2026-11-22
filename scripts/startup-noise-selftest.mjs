/**
 * Fresh signed-out start must not toast "A download ran into a problem" on uTP port-bind EACCES/EADDRINUSE
 * and must not hammer GitHub Releases 11x on 404 (item 11.31).
 *
 * Run: node --experimental-default-type=module scripts/startup-noise-selftest.mjs
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { createChangelogFetcher, mapLogs, CHANGELOG_COOLDOWN_MS, CHANGELOG_NOT_FOUND_COOLDOWN_MS } from '../common/modules/changelogFetch.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// --- Half 1: WebTorrent ConnPool uTP bind EACCES / EADDRINUSE + TorrentClient.dispatchError ---
{
  const patch = read('patches/webtorrent@3.0.21.patch')
  assert.match(patch, /\+\+\+ b\/lib\/conn-pool\.js/, 'patch includes lib/conn-pool.js uTP bind fix')
  assert.match(patch, /this\.utpServer\.listen\(0\)/, 'patch retries uTP once on ephemeral port 0 when torrentPort === 0')

  // Load ConnPool through the same patch hook as webtorrent-patch-selftest.mjs and simulate uTP bind EACCES.
  const list = []
  let file = null
  let change = null
  for (const line of patch.replace(/\n$/, '').split('\n')) {
    if (line.startsWith('+++ b/')) file = line.slice('+++ b/'.length)
    if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
      change = null
    } else if (line.startsWith('@@')) {
      change = { file, before: [], after: [] }
      list.push(change)
    } else if (change) {
      if (!line.startsWith('+')) change.before.push(line.slice(1))
      if (!line.startsWith('-')) change.after.push(line.slice(1))
    }
  }
  const all = list.map(({ file: f, before, after }) => ({ file: f, before: before.join('\n'), after: after.join('\n') }))
  register(new URL('./webtorrent-patch-node-hook.mjs', import.meta.url), { data: all })
  const { default: ConnPool } = await import('../client/node_modules/webtorrent/lib/conn-pool.js')

  const emittedErrors = []
  let listened = 0
  const client = Object.assign(new EventEmitter(), {
    torrentPort: 0,
    utp: true,
    listening: false,
    _onListening () { this.listening = true; listened++ },
    _destroy (err) { emittedErrors.push(err) }
  })
  client.on('error', (err) => emittedErrors.push(err))

  const pool = new ConnPool(client)
  try {
    // Wait for TCP listen callback to create utpServer, then simulate EACCES on uTP bind twice.
    await new Promise((r) => setTimeout(r, 80))
    // Simulate a fresh un-listened state with a fake utpServer to test retry-once then silent TCP fallback.
    client.listening = false
    client.utp = true
    listened = 0
    pool._utpBindRetried = false
    const listenCalls = []
    const realUtp = pool.utpServer
    pool.utpServer = Object.assign(new EventEmitter(), {
      listen (p) { listenCalls.push(p) },
      close (cb) { cb?.() }
    })
    const eacces = Object.assign(new Error('bind EACCES 0.0.0.0:12345'), { code: 'EACCES' })
    pool._onUTPError(eacces)
    assert.deepEqual(listenCalls, [0], 'first EACCES retries uTP once on ephemeral port 0')
    assert.equal(emittedErrors.length, 0, 'first EACCES does not emit fatal client error')
    assert.equal(client.utp, true, 'uTP stays enabled for the port-0 retry')

    pool._onUTPError(eacces)
    assert.deepEqual(listenCalls, [0], 'second EACCES does not loop retrying')
    assert.equal(emittedErrors.length, 0, 'second EACCES falls back to TCP without emitting fatal client error')
    assert.equal(client.utp, false, 'uTP is disabled cleanly after fallback')
    assert.equal(listened, 1, 'client transitions to listening over TCP')

    // Restore real utpServer so destroy() cleans up cleanly.
    pool.utpServer = realUtp
  } finally {
    await new Promise((resolve) => pool.destroy(resolve))
  }

  // Verify TorrentClient.dispatchError also suppresses non-fatal bind EACCES / EADDRINUSE.
  const wtSrc = read('client/core/webtorrent.js')
  assert.match(wtSrc, /bind\|listen.*EACCES\|EADDRINUSE/, 'dispatchError filters non-fatal bind EACCES/EADDRINUSE')
  assert.match(wtSrc, /!this\.torrents\?\.length && .*EACCES\|EADDRINUSE/, 'dispatchError suppresses bind EACCES/EADDRINUSE when idle')
}

// --- Half 2: Changelog.svelte deduplication, 404 handling, and cooldown ---
{
  // mapLogs handles non-arrays safely.
  assert.deepEqual(mapLogs({ message: 'Not Found' }), [])
  assert.deepEqual(mapLogs(null), [])

  // 404 returns [] cleanly, does not trigger transient retry callback, and negative-caches for cooldown.
  let t = 1_000_000
  let calls = 0
  let transientErrors = 0
  let releaseFetch = null
  const fetcher404 = createChangelogFetcher({
    now: () => t,
    onTransientError: () => { transientErrors++ },
    fetchFn: () => {
      calls++
      return new Promise((resolve) => {
        releaseFetch = () => resolve(new Response(JSON.stringify({ message: 'Not Found' }), { status: 404, headers: { 'content-type': 'application/json' } }))
      })
    }
  })
  // 5 concurrent callers (boot + updateChannel + online) coalesce into 1 fetch.
  const p = Array.from({ length: 5 }, () => fetcher404.fetchReleases())
  assert.equal(calls, 1, 'concurrent boot calls deduplicate to 1 fetch')
  releaseFetch()
  for (const res of await Promise.all(p)) assert.deepEqual(res, [])
  assert.equal(transientErrors, 0, '404 does not trigger transient retry')

  // Subsequent calls during 404 cooldown make 0 network requests.
  t += CHANGELOG_NOT_FOUND_COOLDOWN_MS - 1000
  assert.deepEqual(await fetcher404.fetchReleases(), [])
  assert.equal(calls, 1, '404 negative cache prevents hammering GitHub')

  // Non-array 200 body does not throw json.map is not a function.
  let badCalls = 0
  const fetcherBad = createChangelogFetcher({
    now: () => t,
    fetchFn: async () => {
      badCalls++
      return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
  })
  assert.deepEqual(await fetcherBad.fetchReleases(), [])
  assert.equal(badCalls, 1)

  // Successful response is cached across cooldown and returns mapped entries.
  let okCalls = 0
  const fetcherOk = createChangelogFetcher({
    now: () => t,
    fetchFn: async () => {
      okCalls++
      return new Response(JSON.stringify([{ tag_name: 'v1.0.0', body: 'hi', published_at: '2026-11-01', assets: [], html_url: 'https://example.com', prerelease: false }]), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }
  })
  const first = await fetcherOk.fetchReleases()
  assert.equal(first.length, 1)
  assert.equal(first[0].version, 'v1.0.0')
  assert.equal((await fetcherOk.fetchReleases()).length, 1)
  assert.equal(okCalls, 1, 'cached ok response avoids redundant fetches within cooldown')
  t += CHANGELOG_COOLDOWN_MS + 1
  await fetcherOk.fetchReleases()
  assert.equal(okCalls, 2, 'fetches again after cooldown expires')

  // Wiring check in Changelog.svelte
  const clSrc = read('common/routes/settings/components/Changelog.svelte')
  assert.match(clSrc, /createChangelogFetcher/, 'Changelog.svelte uses deduplicated changelogFetcher')
  assert.match(clSrc, /const nextChannel = value\.updateChannel \?\? 'stable'/, 'Changelog.svelte normalizes undefined updateChannel on fresh profile')
}

console.log('startup-noise selftest: ok')
process.exit(0)
