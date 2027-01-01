// Adaptive Home row order & bidirectional Today/Airing <-> Continue Watching combining tests.
// Run: node --experimental-default-type=module scripts/home-layout-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { computeHomeRowPlan } from '../common/modules/homeLayout.js'
import { downloadMissing } from '../common/routes/home/missingDownloads.js'

// 1. Active seasonal watcher WITH rich Continue Watching -> two separate populated rows: Today -> Continue Watching -> Releases.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 12, todayCount: 0, upcomingCount: 12, catchUpCount: 5, loaded: true }),
  { order: ['today', 'catchUp', 'releases'], combineMode: 'none' }
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 5, todayCount: 2, upcomingCount: 3, catchUpCount: 4, loaded: true }),
  { order: ['today', 'catchUp', 'releases'], combineMode: 'none' }
)

// 2. Active seasonal watcher with EMPTY Continue Watching (the reported bug!) -> NEVER emit empty 'catchUp' row.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 12, todayCount: 2, upcomingCount: 10, catchUpCount: 0, loaded: true }),
  { order: ['today', 'releases'], combineMode: 'none' }
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 6, todayCount: 0, upcomingCount: 6, catchUpCount: 0, loaded: true }),
  { order: ['today', 'releases'], combineMode: 'none' }
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 2, todayCount: 2, upcomingCount: 0, catchUpCount: 0, loaded: true }),
  { order: ['today', 'releases'], combineMode: 'none' }
)

// 3. Bidirectional combining — Direction A ('today-with-catchUp'):
//    a) Sparse Today/Airing (1–3 total airing with >= 1 airing today) + any Continue Watching -> combined Today + Continue Watching row.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 2, todayCount: 1, upcomingCount: 1, catchUpCount: 6, loaded: true }),
  { order: ['today', 'releases'], combineMode: 'today-with-catchUp' }
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 2, todayCount: 2, upcomingCount: 0, catchUpCount: 4, loaded: true }),
  { order: ['today', 'releases'], combineMode: 'today-with-catchUp' }
)
//    b) Compact Today/Airing (<= 4) + sparse Continue Watching (1–2 shows) -> combined Today + Continue Watching row.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 4, todayCount: 2, upcomingCount: 2, catchUpCount: 2, loaded: true }),
  { order: ['today', 'releases'], combineMode: 'today-with-catchUp' }
)

// 4. Bidirectional combining — Direction B ('catchUp-with-airing'):
//    a) Nothing airing today (today === 0), sparse upcoming (1–3), compact Continue Watching (1–4) -> combined Continue Watching + Airing next row.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 2, todayCount: 0, upcomingCount: 2, catchUpCount: 3, loaded: true }),
  { order: ['catchUp', 'releases'], combineMode: 'catchUp-with-airing' }
)
//    b) Nothing airing today (today === 0), sparse Continue Watching (1–2), even with many upcoming shows -> Continue Watching leads into Airing next.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 8, todayCount: 0, upcomingCount: 8, catchUpCount: 2, loaded: true }),
  { order: ['catchUp', 'releases'], combineMode: 'catchUp-with-airing' }
)
//    c) Nothing airing today (today === 0), sparse upcoming (1–3), rich Continue Watching (>= 5) -> separate rows so upcoming isn't buried off-screen.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 2, todayCount: 0, upcomingCount: 2, catchUpCount: 6, loaded: true }),
  { order: ['catchUp', 'today', 'releases'], combineMode: 'none' }
)

// 5. Light airing with 0 Continue Watching -> Releases first, then Today (no empty Continue Watching row).
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 1, todayCount: 0, upcomingCount: 1, catchUpCount: 0, loaded: true }),
  { order: ['releases', 'today'], combineMode: 'none' }
)

// 6. No airing shows on list (loaded): hide empty Today strip; Continue Watching -> Releases (or Releases only if both empty).
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 0, todayCount: 0, upcomingCount: 0, catchUpCount: 6, loaded: true }),
  { order: ['catchUp', 'releases'], combineMode: 'none' }
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 0, todayCount: 0, upcomingCount: 0, catchUpCount: 0, loaded: true }),
  { order: ['releases'], combineMode: 'none' }
)

// 7. Loading & partial-load transitions: never flash an empty settled row while the other side is still loading.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 0, todayCount: 0, catchUpCount: 0, loaded: false }).order,
  ['today', 'catchUp', 'releases']
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 6, todayCount: 0, catchUpCount: 0, todayLoaded: false, catchUpLoaded: true }),
  { order: ['today', 'releases'], combineMode: 'none' }
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 0, todayCount: 0, catchUpCount: 4, todayLoaded: true, catchUpLoaded: true }),
  { order: ['catchUp', 'releases'], combineMode: 'none' }
)

// 8. Signed out: Releases -> Today when airing/today exists or loading; hide empty Today when loaded with 0 shows.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: false, airingCount: 10, todayCount: 5, catchUpCount: 0, loaded: true }),
  { order: ['releases', 'today'], combineMode: 'none' }
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: false, airingCount: 0, todayCount: 0, catchUpCount: 0, loaded: true }),
  { order: ['releases'], combineMode: 'none' }
)
assert.deepEqual(
  computeHomeRowPlan({ signedIn: false, airingCount: 0, todayCount: 0, catchUpCount: 0, loaded: false }),
  { order: ['releases', 'today'], combineMode: 'none' }
)

// 9. Respects hasReleases: false.
assert.deepEqual(
  computeHomeRowPlan({ signedIn: true, airingCount: 0, todayCount: 0, catchUpCount: 2, loaded: true, hasReleases: false }).order,
  ['catchUp']
)

// 10. Exhaustive invariant sweep over all settled signed-in combinations (today 0..6 x upcoming 0..6 x catchUp 0..6):
//     - Never emit 'catchUp' when catchUp === 0.
//     - Never emit 'today' when today + upcoming === 0.
//     - Combined rows never duplicate 'today' and 'catchUp' as two separate sections.
//     - Leading segment in any combined row is always <= 4 cards so the divider stays in view.
for (let today = 0; today <= 6; today++) {
  for (let upcoming = 0; upcoming <= 6; upcoming++) {
    for (let catchUp = 0; catchUp <= 6; catchUp++) {
      const totalAiring = today + upcoming
      const plan = computeHomeRowPlan({
        signedIn: true,
        airingCount: totalAiring,
        todayCount: today,
        upcomingCount: upcoming,
        catchUpCount: catchUp,
        loaded: true
      })
      if (catchUp === 0) {
        assert.ok(!plan.order.includes('catchUp'), `Empty catchUp must never render (${today}/${upcoming}/${catchUp})`)
        assert.equal(plan.combineMode, 'none')
      }
      if (totalAiring === 0) {
        assert.ok(!plan.order.includes('today'), `Empty today must never render (${today}/${upcoming}/${catchUp})`)
        assert.equal(plan.combineMode, 'none')
      }
      if (plan.combineMode === 'today-with-catchUp') {
        assert.ok(plan.order.includes('today') && !plan.order.includes('catchUp'))
        assert.ok(totalAiring <= 4, `Leading Today/Airing segment must stay <= 4, got ${totalAiring}`)
      }
      if (plan.combineMode === 'catchUp-with-airing') {
        assert.ok(plan.order.includes('catchUp') && !plan.order.includes('today'))
        assert.ok(catchUp <= 4, `Leading Continue Watching segment must stay <= 4, got ${catchUp}`)
      }
    }
  }
}

// 11. Static wiring check: SeasonalSections must not render the dead empty Continue Watching placeholder on Home.
const seasonalSrc = readFileSync(new URL('../common/routes/home/components/SeasonalSections.svelte', import.meta.url), 'utf8')
assert.doesNotMatch(seasonalSrc, /caught up on finished shows/i, 'SeasonalSections must never render an empty Continue Watching placeholder on Home')
assert.match(seasonalSrc, /computeHomeRowPlan\s*\(/, 'SeasonalSections must use computeHomeRowPlan')

const timelineSrc = readFileSync(new URL('../common/routes/home/components/TodayTimelineRow.svelte', import.meta.url), 'utf8')
assert.match(timelineSrc, /combineMode === 'today-with-catchUp'/, 'TodayTimelineRow must support Today + Continue Watching combining')
assert.match(timelineSrc, /combineMode === 'catchUp-with-airing'/, 'TodayTimelineRow must support Continue Watching + Airing next combining')

// 12. "Download missing episodes": here, or sent to the paired PC, and something is always said about it.
{
  const press = async (where, { waiting = [], answers = () => ({ ok: true }), result = { ok: true, enqueued: 2 } } = {}) => {
    const did = []
    const said = await downloadMissing({
      choose: async () => where,
      here: async () => { did.push('here'); return result },
      waiting: async () => { if (waiting instanceof Error) throw waiting; return waiting },
      send: async (target) => { did.push(target); return answers(target) },
      pc: 'Den PC',
      limit: 2
    })
    return { did, said }
  }
  assert.deepEqual((await press('local')).did, ['here'])
  assert.equal((await press('local')).said.kind, 'success')
  assert.deepEqual(await press(null), { did: [], said: null }, 'cancelled: nothing starts')
  const sent = await press('remote', { waiting: [1, 2, 3] })
  assert.deepEqual(sent.did, [1, 2], 'one press sends no more than it may start')
  assert.deepEqual(sent.said, { kind: 'success', text: 'Queued 2 episodes on Den PC. Press again for more.' })
  assert.equal((await press('remote', { waiting: [1], answers: () => ({ ok: false }) })).said.kind, 'error')
  assert.equal((await press('remote')).said.kind, 'message', 'nothing waits')
  assert.equal((await press('remote', { waiting: new Error('no list') })).said.kind, 'error', 'a list that could not be read is not "nothing waits"')
}

console.log('home-layout selftest: PASS (incl. 343-state exhaustive invariant sweep)')
