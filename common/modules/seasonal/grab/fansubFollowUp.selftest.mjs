// The targeted fansub follow-up (owner rule C2): one query per group known to have subbed the show whose release of the requested
// episode is not already among the results; bounded, in fansubdb's order, deduped, never for a group already present.
import assert from 'node:assert/strict'
import { ensureFansubGroups, resetFansubGroupsForTest, setFansubSourceUrl } from './fansubTier.js'
import { fansubGroupsToQuery, fetchFansubFollowUp, MAX_FANSUB_FOLLOWUP_GROUPS } from './cascadeSearch.js'
import { SEASONAL } from '@/modules/bridge.js'

const SHOW = 'Test Show Alpha'
const KNOWN = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Semi;Colon', ':v', 'ALPHA']
const row = (title, hash = title) => ({ title, infoHash: hash, seeders: 1, trusted: true, remake: false, link: '', guid: '', pubDate: '' })
const target = (o = {}) => ({ anilistId: 1, nextEpisode: 4, titles: [SHOW], displayTitle: SHOW, searchQueries: [], ...o })

const realFetch = globalThis.fetch
const realSearch = SEASONAL.searchNyaa
try {
  // A list of our own, installed through the (optional) remote-source path.
  resetFansubGroupsForTest()
  setFansubSourceUrl('https://fansub-source.test/fansubGroups.json')
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ groups: KNOWN, shows: { testshowalpha: KNOWN } }) })
  assert.equal((await ensureFansubGroups({ force: true })).source, 'network')

  // 1. Nothing in the pool: the first groups in list order, capped; `:v` (no query can carry it) and the `ALPHA` duplicate skipped.
  assert.equal(MAX_FANSUB_FOLLOWUP_GROUPS, 6)
  assert.deepEqual(fansubGroupsToQuery([SHOW], [], 4), ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'])
  assert.deepEqual(fansubGroupsToQuery([SHOW], [], 4, { cap: 2 }), ['Alpha', 'Bravo'])

  // 2. Present with the episode: not asked. Present with another episode only: still asked.
  const pool = [
    row(`[ALPHA] ${SHOW} - 04 [1080p]`), // case-folded group, wanted episode
    row(`[Bravo] ${SHOW} - 03 [1080p]`), // other episode: Bravo's 04 is missing
    row(`[Charlie] ${SHOW} [01-12] [BD 1080p]`), // a range that covers 4
    row(`[Delta] ${SHOW} (BD 1080p)`), // states no episode: a batch, taken to cover it
    row(`[Echo] ${SHOW} [13-24]`), // a range that does not cover 4
    row(`[Erai-raws] ${SHOW} - 04 [1080p]`) // not a known group
  ]
  assert.deepEqual(fansubGroupsToQuery([SHOW], pool, 4), ['Bravo', 'Echo', 'Foxtrot', 'Golf', 'Semi;Colon'])

  // A spaced dash is the episode separator, not a range: `0 - 04` is episode 4.
  assert.deepEqual(fansubGroupsToQuery([SHOW], [row(`[Foxtrot] ${SHOW} 0 - 04`)], 2, { cap: 10 }).includes('Foxtrot'), true)
  assert.deepEqual(fansubGroupsToQuery([SHOW], [row(`[Foxtrot] ${SHOW} 0 - 04`)], 4, { cap: 10 }).includes('Foxtrot'), false)

  // Any wanted number counts (seasonal or absolute), and no wanted episode means any row of the group counts.
  assert.ok(!fansubGroupsToQuery([SHOW], [row(`[Alpha] ${SHOW} - 16`)], [4, 16]).includes('Alpha'))
  assert.ok(fansubGroupsToQuery([SHOW], [row(`[Alpha] ${SHOW} - 16`)], [4]).includes('Alpha'))
  assert.ok(!fansubGroupsToQuery([SHOW], [row(`[Alpha] ${SHOW} - 16`)], []).includes('Alpha'))

  // Every known group present: nothing to ask. A show fansubdb does not list: nothing to ask.
  const everyone = KNOWN.map((g, i) => row(`[${g}] ${SHOW} - 04`, `h${i}`))
  assert.deepEqual(fansubGroupsToQuery([SHOW], everyone, 4), [])
  assert.deepEqual(fansubGroupsToQuery(['Totally Not A Real Show 9999'], [], 4), [])

  // 3. The wave itself: one request per missing group, in order, none for a present group.
  /** @type {string[]} */
  const asked = []
  SEASONAL.searchNyaa = async (q) => {
    asked.push(q)
    return { ok: true, items: [row(`[Bravo] ${SHOW} - 04 [1080p]`, `answer-${asked.length}`)] }
  }
  // Per group is the search modal's form (groupScope 'modal'); AutoGrab is checked below.
  const res = await fetchFansubFollowUp(pool, target({ groupScope: 'modal' }), {})
  assert.deepEqual(asked, [
    `("${SHOW}") (Bravo)`,
    `("${SHOW}") (Echo)`,
    `("${SHOW}") (Foxtrot)`,
    `("${SHOW}") (Golf)`,
    `"${SHOW}" "Semi;Colon"`
  ])
  assert.deepEqual(res.specs.map((s) => s.groups), [['Bravo'], ['Echo'], ['Foxtrot'], ['Golf'], ['Semi;Colon']])
  assert.equal(res.items.length, 5)

  asked.length = 0
  const filled = await fetchFansubFollowUp(everyone, target({ groupScope: 'modal' }), {})
  assert.equal(filled.skipped, 'tier_filled')
  assert.equal(asked.length, 0)

  // AutoGrab (any other target): once, only when no fansub row came back. The pool above holds
  // some known groups already, so AutoGrab spends nothing on it (bacc5a12 replay: 537 shows had
  // asked nyaa a new per-group question; nyaa is the live bottleneck).
  asked.length = 0
  const autograb = await fetchFansubFollowUp(pool, target(), {})
  assert.equal(autograb.skipped, 'tier_filled')
  assert.equal(asked.length, 0)
  asked.length = 0
  const autograbBare = await fetchFansubFollowUp([], target({ groupScope: 'autograb' }), {})
  assert.ok(autograbBare.specs.length >= 1 && autograbBare.specs.length < MAX_FANSUB_FOLLOWUP_GROUPS,
    `AutoGrab asks the known groups together, not one each: ${autograbBare.specs.length} specs`)
  assert.equal(asked.length, autograbBare.specs.length)

  asked.length = 0
  const unknown = await fetchFansubFollowUp([], target({ titles: ['Totally Not A Real Show 9999'], displayTitle: 'Totally Not A Real Show 9999' }), {})
  assert.equal(unknown.skipped, 'no_known_groups')
  assert.equal(asked.length, 0)

  // Never more than the cap, however many groups are missing.
  asked.length = 0
  await fetchFansubFollowUp([], target({ groupScope: 'modal' }), {})
  assert.equal(asked.length, MAX_FANSUB_FOLLOWUP_GROUPS)
} finally {
  globalThis.fetch = realFetch
  SEASONAL.searchNyaa = realSearch
  setFansubSourceUrl('')
  resetFansubGroupsForTest()
}

console.log('fansub follow-up selftest: ok')
