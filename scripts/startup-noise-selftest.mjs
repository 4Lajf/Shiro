/**
 * Fresh signed-out start must not toast "A download ran into a problem" on uTP port-bind EACCES/EADDRINUSE
 * and must not hammer GitHub Releases 11x on 404 (item 11.31).
 *
 * Run: node --experimental-default-type=module scripts/startup-noise-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createChangelogFetcher, mapLogs, CHANGELOG_COOLDOWN_MS, CHANGELOG_NOT_FOUND_COOLDOWN_MS } from '../common/modules/changelogFetch.js'
import { engineSource } from './sourceOf.mjs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// --- Half 1: TorrentClient.dispatchError suppresses non-fatal uTP/port bind EACCES / EADDRINUSE ---
{
  // WebTorrent's own ConnPool._onUTPError already disables uTP and keeps TCP running, then emits client 'error'.
  // Verify TorrentClient.dispatchError filters non-fatal bind/listen EACCES/EADDRINUSE (and idle EACCES/EADDRINUSE)
  // so fresh signed-out start never toasts "A download ran into a problem".
  const wtSrc = engineSource()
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

  // A refused or stalled read keeps the entries of the last good one, and a returning connection asks at once.
  let mode = 'ok'
  let flakyCalls = 0
  const flaky = createChangelogFetcher({
    now: () => t,
    timeoutMs: 30,
    fetchFn: async () => {
      flakyCalls++
      if (mode === 'stalled') return new Promise(() => {})
      return mode === 'ok' ? new Response(JSON.stringify([{ tag_name: `v1.0.${flakyCalls}` }])) : new Response('no', { status: 403 })
    }
  })
  assert.equal((await flaky.fetchReleases())[0].version, 'v1.0.1')
  for (mode of ['refused', 'stalled']) {
    t += CHANGELOG_COOLDOWN_MS + 1
    assert.equal((await flaky.fetchReleases())[0]?.version, 'v1.0.1', `${mode}: what was there stays`)
  }
  mode = 'ok'
  assert.equal((await flaky.fetchReleases())[0].version, 'v1.0.1', 'within the pause nothing is asked')
  assert.equal((await flaky.fetchReleases({ afterFailure: true }))[0].version, 'v1.0.4', 'the connection is back')
  await flaky.fetchReleases({ afterFailure: true })
  assert.equal(flakyCalls, 4, 'a good answer is not asked for again')

  // Wiring check in Changelog.svelte
  const clSrc = read('common/routes/settings/components/Changelog.svelte')
  assert.match(clSrc, /createChangelogFetcher/, 'Changelog.svelte uses deduplicated changelogFetcher')
  assert.match(clSrc, /const nextChannel = value\.updateChannel \?\? 'stable'/, 'Changelog.svelte normalizes undefined updateChannel on fresh profile')
}

console.log('startup-noise selftest: ok')
process.exit(0)
