// The fansub list at app start (owner rule C2): the bundled fansubdb list is loaded once at app start, no remote is fetched by
// default (the GitHub repo that served it was taken down), an optionally configured remote fails quietly to the bundled list, and
// the bundled list holds only real groups (no placeholders, shows consistent with groups).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  loadFansubGroupsAtStart, ensureFansubGroups, isFansubGroup, isValidFansubPayload, resetFansubGroupsForTest,
  setFansubSourceUrl, fansubSourceUrl, fansubGroupsForShow
} from './fansubTier.js'
import { FANSUB_GROUPS } from './fansubGroups.js'

const tierSource = fs.readFileSync(new URL('./fansubTier.js', import.meta.url), 'utf8')
const realFetch = globalThis.fetch
try {
  // 1. No remote by default, and no GitHub URL anywhere in the tier.
  assert.equal(fansubSourceUrl(), '')
  assert.ok(!/https?:\/\//.test(tierSource.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'no URL in the tier\'s code')
  assert.ok(!/raw\.githubusercontent|github\.com/i.test(tierSource), 'no GitHub source')

  // 2. App start loads the bundled list once, without touching the network.
  resetFansubGroupsForTest()
  let fetches = 0
  globalThis.fetch = async () => { fetches++; throw new Error('must not fetch') }
  const first = loadFansubGroupsAtStart()
  assert.equal(first, loadFansubGroupsAtStart(), 'repeat calls share the one startup load')
  await first
  const sweep = await ensureFansubGroups() // the AutoGrab sweep's own call
  assert.equal(sweep.source, 'seed')
  assert.equal(fetches, 0, 'no request without a configured source')
  assert.equal(sweep.groups, new Set([...FANSUB_GROUPS, 'MiniMTBB'].map((g) => g.toLowerCase().replace(/[^a-z0-9]/g, ''))).size)
  assert.ok(isFansubGroup('Commie'))
  // A stored copy from an older remote is not read when no source is configured.
  resetFansubGroupsForTest()
  localStorage.setItem('seasonalFansubGroups', JSON.stringify({ payload: { groups: ['StaleRemoteOnly'], shows: {} }, fetchedAt: Date.now() }))
  await ensureFansubGroups()
  assert.ok(!isFansubGroup('StaleRemoteOnly') && isFansubGroup('Commie'))

  // 3. An optional configured source: one fetch of it, installs a good payload; a failure never rejects and keeps the bundle.
  resetFansubGroupsForTest()
  setFansubSourceUrl('https://fansub-source.test/fansubGroups.json')
  /** @type {string[]} */
  const fetched = []
  globalThis.fetch = async (u) => {
    fetched.push(String(u))
    return { ok: true, json: async () => ({ groups: ['Commie', 'RemoteGroup'], shows: {} }) }
  }
  await loadFansubGroupsAtStart()
  await ensureFansubGroups()
  assert.deepEqual(fetched, ['https://fansub-source.test/fansubGroups.json'])
  assert.ok(isFansubGroup('RemoteGroup'))
  for (const stub of [async () => { throw new Error('offline') }, async () => ({ ok: false, status: 404 })]) {
    resetFansubGroupsForTest()
    globalThis.fetch = stub
    await assert.doesNotReject(loadFansubGroupsAtStart())
    assert.ok(isFansubGroup('Commie') && !isFansubGroup('RemoteGroup'), 'the bundled list stays in force')
  }
  // Clearing the source goes back to the bundled list.
  setFansubSourceUrl('')
  await ensureFansubGroups()
  assert.ok(!isFansubGroup('RemoteGroup'))
} finally {
  globalThis.fetch = realFetch
  setFansubSourceUrl('')
  resetFansubGroupsForTest()
}

// 4. App start calls it, once, inside onMount, with errors swallowed.
const app = fs.readFileSync(new URL('../../../App.svelte', import.meta.url), 'utf8')
assert.equal((app.match(/loadFansubGroupsAtStart\s*\(/g) || []).length, 1, 'App.svelte calls it exactly once')
const onMount = app.slice(app.indexOf('onMount(() => {'), app.indexOf('onDestroy('))
assert.match(onMount, /import\('@\/modules\/seasonal\/grab\/fansubTier\.js'\)\.then\(\(\{ loadFansubGroupsAtStart \}\) => loadFansubGroupsAtStart\(\)\)\.catch\(/)

// 5. The bundled list: valid payload, no placeholder names, every show's group is a listed group, header counts match.
const payload = JSON.parse(fs.readFileSync(new URL('./fansubGroups.json', import.meta.url), 'utf8'))
assert.ok(isValidFansubPayload(payload))
assert.deepEqual(Object.keys(payload).sort(), ['groups', 'shows'])
const placeholders = new Set(['anonymous', 'anon', 'unknown', 'unknown group', 'n/a', 'na', 'none', 'tba', 'tbd', 'various'])
for (const g of payload.groups) assert.ok(!placeholders.has(g.toLowerCase().trim()), `${g} is not a group`)
assert.ok(payload.groups.includes('/a/nonymous'), 'a real group whose name folds to "anonymous" stays')
assert.equal(new Set(payload.groups).size, payload.groups.length, 'groups are unique')
const groupSet = new Set(payload.groups)
for (const [key, groups] of Object.entries(payload.shows)) {
  assert.ok(Array.isArray(groups) && groups.length, `${key} lists groups`)
  for (const g of groups) assert.ok(groupSet.has(g), `${key}: ${g} is in groups`)
}
assert.ok(fansubGroupsForShow(['Steins;Gate']).length)
const header = fs.readFileSync(new URL('./fansubGroups.js', import.meta.url), 'utf8')
assert.match(header, new RegExp(`\\b${payload.groups.length} groups and ${Object.keys(payload.shows).length} shows\\b`))
assert.match(header, /scripts\/scrape-fansubdb\.mjs/)
assert.match(header, /unless every group for the show is struck/)
assert.ok(fs.existsSync(new URL('../../../../scripts/scrape-fansubdb.mjs', import.meta.url)), 'the scraper is tracked')

console.log('fansubTier selftest: ok')
