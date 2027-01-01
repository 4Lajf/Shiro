/**
 * Selftest for "My calendar" (Stages 1 to 3 of the watch calendar plan).
 *
 * Run: node common/modules/seasonal/watchCalendar.selftest.mjs
 *
 * Two stages, each its own process so time zone and module stubs stay put:
 *  1. core:  the pure core (`watchCalendarCore.js`), `showCard.js` and the LAN protocol helpers, in plain Node, with the
 *            time zone fixed to Europe/Warsaw so daylight-saving changes are really crossed.
 *  2. shell: the storage/CRUD shell (`watchCalendar.js`), the leaf store and the LAN client wiring (`lanSync/client.js`),
 *            then (Stage 3) the playback and list watchers, fresh list reads, note saves and "Mark session watched",
 *            under the renderer hooks with the provider chain, notes, playback history and toasts stubbed.
 * Without WC_STAGE set, this file runs both stages as children and exits non-zero if either fails.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..')
const STAGE = process.env.WC_STAGE || ''
const TZ = 'Europe/Warsaw'

if (!STAGE) {
  const self = fileURLToPath(import.meta.url)
  const hooks = pathToFileURL(join(root, 'scripts', 'shiro-node-hooks.mjs')).href
  const runs = [
    { stage: 'core', args: [self] },
    { stage: 'shell', args: ['--import', hooks, self] }
  ]
  for (const run of runs) {
    const res = spawnSync(process.execPath, run.args, { cwd: root, stdio: 'inherit', env: { ...process.env, WC_STAGE: run.stage, TZ } })
    if (res.status !== 0) {
      console.error(`watchCalendar.selftest: ${run.stage} stage failed (exit ${res.status})`)
      process.exit(res.status || 1)
    }
  }
  console.log('watchCalendar.selftest: ok')
  process.exit(0)
}

let passed = 0
async function check (name, fn) {
  try {
    await fn()
  } catch (err) {
    console.error(`  FAIL - ${name}`)
    throw err
  }
  passed++
  console.log(`  ok - ${name}`)
}

const EM_DASH = '—'

if (STAGE === 'core') await runCore()
else if (STAGE === 'shell') await runShell()
process.exit(0)

// =====================================================================================================================
// Stage 1: pure core
// =====================================================================================================================
async function runCore () {
  const C = await import('./watchCalendarCore.js')
  const { showCardFromMedia } = await import('./showCard.js')
  const P = await import('../lanSync/protocol.js')
  const { at, sec, mediaR, basePlan } = fixtures(C)

  console.log('watchCalendar core (TZ ' + (process.env.TZ || '?') + ')')

  await check('local date math is DST-safe (Europe/Warsaw spring and autumn changes)', () => {
    // 2026-03-29: clocks go forward at 02:00; 2026-10-25: back at 03:00.
    assert.equal(C.localDateKey(C.addLocalDays(C.parseLocalDateKey('2026-03-28'), 1)), '2026-03-29')
    const after = C.addLocalDays(C.parseLocalDateKey('2026-03-28'), 2)
    assert.equal(C.localDateKey(after), '2026-03-30')
    assert.equal(after.getHours(), 0, 'a day step lands on local midnight, not 01:00')
    assert.equal(C.localDateTimeMs('2026-03-29', '20:00') - C.localDateTimeMs('2026-03-28', '20:00'), 23 * 3600_000)
    assert.equal(C.localDateTimeMs('2026-10-25', '20:00') - C.localDateTimeMs('2026-10-24', '20:00'), 25 * 3600_000)
    assert.equal(C.isoWeekday(C.parseLocalDateKey('2026-03-29')), 7, 'Sunday is 7')
    assert.equal(C.isoWeekday(C.parseLocalDateKey('2026-03-30')), 1, 'Monday is 1')
    const wk = C.localWeekBounds(C.parseLocalDateKey('2026-03-29'))
    assert.equal(wk.startKey, '2026-03-23')
    assert.equal(wk.endKey, '2026-03-29')
    assert.equal(wk.endMs - wk.startMs, 7 * C.DAY_MS - 3600_000, 'the spring week is an hour short and still ends on Monday midnight')
    assert.equal(C.localDateKey(wk.endMs), '2026-03-30')
    assert.equal(C.parseLocalDateKey('2026-02-30'), null)
    assert.equal(C.parseLocalDateKey('2026-13-01'), null)
    assert.equal(C.localDateTimeMs('2026-03-29', '24:00'), null)
    assert.equal(C.addDaysToKey('2026-10-24', 2), '2026-10-26')
    // A weekly slot keeps its local clock time across the change.
    const plan = basePlan({ weekdays: [6], time: '20:00', startDate: '2026-03-21', createdAt: at('2026-03-20', '12:00') })
    const slots = C.listPlanSlots(plan, '2026-03-21', '2026-04-04').map((s) => new Date(s.slotMs).getHours())
    assert.deepEqual(slots, [20, 20, 20])
  })

  await check('JST estimates step exact 7-day intervals across a local DST change', () => {
    const next = Math.floor(Date.UTC(2026, 2, 26, 15, 0) / 1000) // Thu 2026-03-26 16:00 local (CET)
    const m = { id: 9, status: 'RELEASING', cachedAt: 1, nextAiringEpisode: { episode: 3, airingAt: next } }
    const ep4 = C.episodeAirsAtMs(m, 4, next * 1000 - 1)
    assert.equal(ep4 - next * 1000, C.WEEK_MS)
    assert.equal(new Date(ep4).getHours(), 17, 'Japan has no DST: after the local change it airs at 17:00 local')
    assert.equal(C.localDateKey(ep4), '2026-04-02')
  })

  await check('2-week break: the episode before the next one has no estimate and counts as aired', () => {
    const now = at('2026-12-10', '12:00')
    const m = { id: 2, status: 'RELEASING', cachedAt: 1, nextAiringEpisode: { episode: 6, airingAt: sec(now + 10 * C.DAY_MS) } }
    assert.equal(C.episodeAirsAtMs(m, 5, now), null, 'estimate (3 days ahead) is not trusted')
    assert.equal(C.isEpisodeAiredBy(m, 5, now, now), true, 'airedNow for the episode before the next one')
    assert.equal(C.isEpisodeAiredBy(m, 6, now, now), false)
    const weekly = { ...m, nextAiringEpisode: { episode: 6, airingAt: sec(now + 3 * C.DAY_MS) } }
    assert.equal(C.episodeAirsAtMs(weekly, 5, now), now + 3 * C.DAY_MS - C.WEEK_MS, 'a normal week estimates it 7 days earlier')
    assert.equal(C.episodeAirsAtMs(weekly, 8, now), now + 3 * C.DAY_MS + 2 * C.WEEK_MS)
    assert.equal(C.episodeAirsAtMs(weekly, 3, now), null)
    const fromCachedAt = { id: 3, status: 'RELEASING', cachedAt: now - 1000, nextAiringEpisode: { episode: 2, timeUntilAiring: 3600 } }
    assert.equal(C.episodeAirsAtMs(fromCachedAt, 2, now), now - 1000 + 3600_000)
  })

  await check('isEpisodeAiredBy follows status rules', () => {
    const now = at('2026-12-10', '12:00')
    assert.equal(C.isEpisodeAiredBy({ status: 'FINISHED', episodes: 12 }, 12, now), true)
    assert.equal(C.isEpisodeAiredBy({ status: 'FINISHED', episodes: 12 }, 13, now), false)
    assert.equal(C.isEpisodeAiredBy({ status: 'CANCELLED', episodes: 4 }, 4, now), true)
    assert.equal(C.isEpisodeAiredBy({ status: 'HIATUS', nextAiringEpisode: { episode: 5 } }, 4, now), true)
    assert.equal(C.isEpisodeAiredBy({ status: 'HIATUS', nextAiringEpisode: { episode: 5 } }, 5, now), false)
    assert.equal(C.isEpisodeAiredBy({ status: 'NOT_YET_RELEASED' }, 1, now), false)
    assert.equal(C.isEpisodeAiredBy({ status: 'RELEASING' }, 1, now), false, 'an unhydrated LAN snapshot of a releasing show is not trusted')
    assert.equal(C.isEpisodeAiredBy({ status: 'RELEASING', cachedAt: 1, episodes: 3 }, 3, now), true)
    assert.equal(C.isEpisodeAiredBy(mediaR(), 7, at('2026-12-07', '17:00')), true, 'aired at its exact schedule time')
    assert.equal(C.isEpisodeAiredBy(mediaR(), 7, at('2026-12-07', '16:59')), false)
    assert.equal(C.isEpisodeAiredBy(null, 1, now), false)
  })

  await check('projection: Missed (newest only), superseded past slots, upcoming episodes, R256 dimmed without chips', () => {
    const now = at('2026-12-10', '12:00') // Thursday
    const plan = basePlan()
    const res = project(C, { plans: [plan], weekStart: now, now })
    const ents = res.columns.flatMap((c) => c.entries)
    assert.deepEqual(ents.map((e) => [e.dateKey, e.state, e.epStart, e.epEnd]), [
      ['2026-12-08', 'missed', 5, 6],
      ['2026-12-11', 'upcoming', 5, 6]
    ])
    const missed = ents[0]
    assert.equal(missed.chip, 'missed')
    assert.equal(missed.isMarkable, true, 'no session today: the Missed slot is the one to mark')
    assert.equal(ents[1].isMarkable, false)
    // The previous week: older past slots are dimmed with no chip and no episodes.
    const prev = project(C, { plans: [plan], weekStart: at('2026-12-01', '00:00'), now }).columns.flatMap((c) => c.entries)
    assert.deepEqual(prev.map((e) => [e.dateKey, e.state, e.dimmed, e.chip, e.epStart]), [
      ['2026-12-01', 'superseded', true, null, null],
      ['2026-12-04', 'superseded', true, null, null]
    ])
    // A watched session: dimmed, frozen range and time, no chip.
    const done = basePlan({ progressMode: 'plan', nextEpisode: 7, exceptions: { '2026-12-08': { action: 'done', toTime: '21:00', epStart: 5, epEnd: 6, updatedAt: at('2026-12-08', '22:00') } } })
    const de = project(C, { plans: [done], weekStart: now, now }).columns.flatMap((c) => c.entries)
    assert.deepEqual(de.map((e) => [e.dateKey, e.state, e.dimmed, e.chip, e.epStart, e.epEnd]), [
      ['2026-12-08', 'done', true, null, 5, 6],
      ['2026-12-11', 'upcoming', false, null, 7, 7]
    ], 'Episode 8 airs on 14 Dec, so Friday holds only Episode 7')
    assert.equal(new Date(de[0].airsAtMs).getHours(), 21, 'the frozen time is kept')
  })

  await check('entries with ready episodes carry their broadcast time (episodeAirsAtMs)', () => {
    const now = at('2026-12-10', '12:00')
    const ents = project(C, { plans: [basePlan()], weekStart: now, now }).columns.flatMap((c) => c.entries)
    const up = ents.find((e) => e.state === 'upcoming')
    assert.ok(up.readyCount > 0)
    assert.equal(up.episodeAirsAtMs, at('2026-11-23', '17:00'), 'episode 5 aired Mon 23 Nov 17:00')
    // Not yet aired by the slot: Ep 8 shows its air time and consumes nothing.
    const ahead = basePlan({ nextEpisode: 8, weekdays: [5] })
    const e8 = project(C, { plans: [ahead], weekStart: now, now }).columns.flatMap((c) => c.entries).find((e) => e.dateKey === '2026-12-11')
    assert.equal(e8.readyCount, 0)
    assert.equal(e8.epStart, 8)
    assert.equal(e8.episodeAirsAtMs, at('2026-12-14', '17:00'))
    assert.equal(e8.airedNow, false)
  })

  await check('lastResolvedMs: a future skip keeps the Missed Tuesday, a past skip settles the week', () => {
    const now = at('2026-12-10', '12:00')
    const futureSkip = basePlan({ exceptions: { '2026-12-11': { action: 'skip', updatedAt: now } } })
    assert.equal(C.lastResolvedMs(futureSkip, now), 0)
    const e1 = project(C, { plans: [futureSkip], weekStart: now, now }).columns.flatMap((c) => c.entries)
    assert.deepEqual(e1.map((e) => [e.dateKey, e.state]), [['2026-12-08', 'missed']])
    const pastSkip = basePlan({ exceptions: { '2026-12-08': { action: 'skip', updatedAt: now } } })
    assert.equal(C.lastResolvedMs(pastSkip, now), at('2026-12-08', '20:00'))
    const e2 = project(C, { plans: [pastSkip], weekStart: now, now }).columns.flatMap((c) => c.entries)
    assert.deepEqual(e2.map((e) => [e.dateKey, e.state]), [['2026-12-11', 'upcoming']])
    const pastMove = basePlan({ exceptions: { '2026-12-08': { action: 'move', toDate: '2026-12-12', updatedAt: now } } })
    assert.equal(C.lastResolvedMs(pastMove, now), at('2026-12-08', '20:00'))
    const futureMove = basePlan({ exceptions: { '2026-12-11': { action: 'move', toDate: '2026-12-12', updatedAt: now } } })
    assert.equal(C.lastResolvedMs(futureMove, now), 0)
  })

  await check('isMarkable priority: active today > newest Missed > first upcoming', () => {
    // (1) Tuesday 19:00: today's 20:00 session is markable, Friday's Missed one is not.
    const tue = at('2026-12-08', '19:00')
    const a = project(C, { plans: [basePlan()], weekStart: tue, now: tue }).columns.flatMap((c) => c.entries)
    const prevWeek = project(C, { plans: [basePlan()], weekStart: at('2026-12-01', '00:00'), now: tue }).columns.flatMap((c) => c.entries)
    assert.equal(a.find((e) => e.dateKey === '2026-12-08').isMarkable, true)
    assert.equal(prevWeek.find((e) => e.dateKey === '2026-12-04').state, 'missed')
    assert.equal(prevWeek.find((e) => e.dateKey === '2026-12-04').isMarkable, false)
    // (2) Thursday: the Missed Tuesday.
    const thu = at('2026-12-10', '12:00')
    const b = project(C, { plans: [basePlan()], weekStart: thu, now: thu }).columns.flatMap((c) => c.entries)
    assert.deepEqual(b.filter((e) => e.isMarkable).map((e) => e.dateKey), ['2026-12-08'])
    // (3) Created today: the first upcoming session only.
    const fresh = basePlan({ createdAt: at('2026-12-10', '10:00'), startDate: '2026-12-10' })
    const c = project(C, { plans: [fresh], weekStart: thu, now: thu, until: '2026-12-20' })
    const all = c.columns.flatMap((x) => x.entries)
    assert.deepEqual(all.filter((e) => e.isMarkable).map((e) => e.dateKey), ['2026-12-11'])
    const next = project(C, { plans: [fresh], weekStart: at('2026-12-14', '00:00'), now: thu }).columns.flatMap((x) => x.entries)
    assert.equal(next.some((e) => e.isMarkable), false, 'at most one markable slot per schedule')
    assert.deepEqual(next.map((e) => [e.dateKey, e.epStart, e.epEnd, e.readyCount]), [['2026-12-15', 7, 8, 2], ['2026-12-18', 9, 9, 0]], 'Episode 9 airs 21 Dec: shown, nothing consumed')
  })

  await check('timed grace crosses midnight; Anytime slots respect the creation day; sort order within a day', () => {
    const plan = basePlan({ weekdays: [3], time: '23:30', createdAt: at('2026-12-01', '12:00') })
    const now = at('2026-12-10', '00:10') // Thu 00:10, Wednesday 23:30 + 2 x 24 min still running
    const ents = project(C, { plans: [plan], weekStart: now, now }).columns.flatMap((c) => c.entries)
    const wed = ents.find((e) => e.dateKey === '2026-12-09')
    assert.equal(wed.state, 'active')
    assert.equal(wed.isMarkable, true)
    const later = at('2026-12-10', '00:20')
    assert.equal(project(C, { plans: [plan], weekStart: later, now: later }).columns.flatMap((c) => c.entries).find((e) => e.dateKey === '2026-12-09').state, 'missed')

    const created = at('2026-12-10', '23:59') + 30_000
    const anytime = basePlan({ weekdays: [4], time: null, createdAt: created, startDate: '2026-12-10' })
    const ae = project(C, { plans: [anytime], weekStart: created, now: created }).columns.flatMap((c) => c.entries)
    assert.deepEqual(ae.map((e) => [e.dateKey, e.state, e.airsAtMs]), [['2026-12-10', 'active', null]], 'created at 23:59:30 keeps today\'s Anytime slot')
    const timedLate = basePlan({ weekdays: [4], time: '20:00', createdAt: at('2026-12-10', '21:00'), startDate: '2026-12-10' })
    const te = project(C, { plans: [timedLate], weekStart: created, now: created }).columns.flatMap((c) => c.entries)
    assert.equal(te.length, 0, 'a timed slot before creation is ignored')

    const p1 = basePlan({ id: 'local:201', mediaId: 201, weekdays: [5], time: '20:00', meta: { title: { userPreferred: 'Bravo' } } })
    const p2 = basePlan({ id: 'local:202', mediaId: 202, weekdays: [5], time: null, meta: { title: { userPreferred: 'Zulu' } } })
    const p3 = basePlan({ id: 'local:203', mediaId: 203, weekdays: [5], time: '20:00', meta: { title: { userPreferred: 'Alpha' } } })
    const p4 = basePlan({ id: 'local:204', mediaId: 204, weekdays: [5], time: '18:00', meta: { title: { userPreferred: 'Yankee' } } })
    const thu = at('2026-12-10', '12:00')
    const fri = project(C, { plans: [p1, p2, p3, p4], weekStart: thu, now: thu, mediaOf: (p) => ({ ...mediaR(), id: p.mediaId, title: p.meta.title }) }).columns[4].entries
    assert.deepEqual(fri.map((e) => e.title), ['Zulu', 'Yankee', 'Alpha', 'Bravo'])
  })

  await check('partial sessions render the remaining range and finished partials dim', () => {
    const now = at('2026-12-11', '20:10')
    const plan = basePlan({ weekdays: [5], nextEpisode: 6, exceptions: { '2026-12-11': { action: 'partial', epStart: 5, epEnd: 6, updatedAt: now } } })
    const e = project(C, { plans: [plan], weekStart: now, now }).columns.flatMap((c) => c.entries).find((x) => x.dateKey === '2026-12-11')
    assert.deepEqual([e.state, e.epStart, e.epEnd], ['active', 6, 6])
    const ahead = basePlan({ weekdays: [5], nextEpisode: 7, exceptions: { '2026-12-11': { action: 'partial', epStart: 5, epEnd: 6, updatedAt: now } } })
    const d = project(C, { plans: [ahead], weekStart: now, now }).columns.flatMap((c) => c.entries).find((x) => x.dateKey === '2026-12-11')
    assert.deepEqual([d.state, d.dimmed, d.chip], ['completed', true, null])
  })

  await check('ended schedules: past one-time session and finished shows', () => {
    const now = at('2026-12-10', '12:00')
    const once = basePlan({ kind: 'once', weekdays: undefined, date: '2026-12-03', startDate: '2026-12-03', exceptions: { '2026-12-03': { action: 'done', epStart: 5, epEnd: 6, updatedAt: now } } })
    assert.equal(C.isPlanActive(once, { nowMs: now, cursor: 7, totalEps: 12 }), false)
    assert.equal(C.isPlanActive({ ...once, date: '2026-12-12', exceptions: {} }, { nowMs: now }), true)
    assert.equal(C.isPlanActive({ ...once, exceptions: { 'add:2026-12-14': { action: 'add', updatedAt: now } } }, { nowMs: now }), true)
    assert.equal(C.isPlanActive(basePlan(), { nowMs: now, cursor: 13, totalEps: 12 }), false)
    assert.equal(C.isPlanActive(basePlan(), { nowMs: now, cursor: 13, totalEps: 12, missedActive: true }), true)
    const res = project(C, { plans: [once], weekStart: now, now })
    assert.equal(res.hasActivePlans, false)
    const hist = project(C, { plans: [once], weekStart: at('2026-12-01', '00:00'), now })
    assert.equal(hist.hasActivePlans, true, 'a week still holding its card counts')
  })

  await check('accounts: visibility, selectPrimaryVisiblePlan, canRebindLocalPlan, cursor sources', () => {
    const own = basePlan({ id: 'ani:1:101', owner: 'ani:1', updatedAt: 10 })
    const local = basePlan({ id: 'local:101', owner: 'local', updatedAt: 50 })
    const other = basePlan({ id: 'ani:2:101', owner: 'ani:2', updatedAt: 90 })
    const mal = basePlan({ id: 'mal:3:101', owner: 'mal:3', updatedAt: 70 })
    assert.equal(C.isPlanVisibleOnDevice(other, 'ani:1'), false, 'another named account stays hidden')
    assert.equal(C.isPlanVisibleOnDevice(local, 'ani:1'), true)
    assert.equal(C.isPlanVisibleOnDevice(other, 'local'), true, 'signed-out companion sees named schedules')
    assert.equal(C.isPlanVisibleOnDevice(own, null), false)
    assert.equal(C.selectPrimaryVisiblePlan([other, local, own], 101, 'ani:1').id, 'ani:1:101')
    assert.equal(C.selectPrimaryVisiblePlan([other, local], 101, 'ani:1').id, 'local:101')
    assert.equal(C.selectPrimaryVisiblePlan([own, mal, other], 101, 'local').id, 'ani:2:101', 'newest updatedAt')
    const tieA = { ...own, id: 'ani:1:101', updatedAt: 5 }
    const tieB = { ...mal, id: 'mal:3:101', updatedAt: 5 }
    assert.equal(C.selectPrimaryVisiblePlan([tieB, tieA], 101, 'local').id, 'ani:1:101', 'then id')
    assert.equal(C.canRebindLocalPlan(local, [local, other], 'ani:1'), true, 'an unowned signed-out schedule moves')
    assert.equal(C.canRebindLocalPlan(other, [other], 'ani:1'), false, 'a named account schedule never moves')
    assert.equal(C.canRebindLocalPlan(local, [local, own], 'ani:1'), false, 'never onto a show the account already schedules')
    assert.equal(C.canRebindLocalPlan(local, [local], 'local'), false)
    const listPlan = basePlan({ progressMode: 'list', nextEpisode: undefined, owner: 'ani:1', id: 'ani:1:101' })
    assert.deepEqual(C.resolvePlanCursor({ plan: listPlan, activeOwner: 'ani:1', liveProgress: 4 }).cursor, 5)
    assert.deepEqual(C.resolvePlanCursor({ plan: listPlan, activeOwner: 'ani:1', lastSeen: 2 }).cursor, 3)
    assert.equal(C.resolvePlanCursor({ plan: listPlan, activeOwner: 'local' }).isOtherAccount, true)
    assert.equal(C.resolvePlanCursor({ plan: { ...listPlan, owner: 'local' }, activeOwner: 'local', signedOut: true }).cursor, 1)
    assert.equal(C.resolvePlanCursor({ plan: listPlan, activeOwner: 'ani:1', isAniAuth: true, aniListsReady: true }).isNotOnList, true)
    assert.equal(C.resolvePlanCursor({ plan: listPlan, activeOwner: 'ani:1', isAniAuth: true, aniListsReady: false }).isLoadingList, true)
    const malPlan = { ...listPlan, owner: 'mal:3' }
    assert.equal(C.resolvePlanCursor({ plan: malPlan, activeOwner: 'mal:3', isMal: true, media: { cachedAt: 1, idMal: 5, mediaListEntry: null } }).isNotOnList, true)
    assert.equal(C.resolvePlanCursor({ plan: malPlan, activeOwner: 'mal:3', isMal: true, media: { cachedAt: 1 } }).cursor, 1, 'a hydrated show MyAnimeList cannot know starts at 1')
    // Another account's card: no episodes, no "Loading".
    const thu = at('2026-12-10', '12:00')
    const oe = project(C, { plans: [listPlan], weekStart: thu, now: thu, owner: 'local' }).columns.flatMap((c) => c.entries)
    assert.ok(oe.length > 0)
    assert.ok(oe.every((e) => e.isOtherAccount && e.epStart == null && !e.isLoadingList && !e.isMarkable))
  })

  await check('list entries: attachLocalListEntry, normalizeMalListStatus, buildListStatusPayload', () => {
    const m = C.attachLocalListEntry({ id: 1, title: {} }, { status: 'CURRENT', progress: 3, customLists: ['Fav'] })
    assert.deepEqual(m.mediaListEntry.customLists, [{ name: 'Fav', enabled: true }])
    assert.equal(C.attachLocalListEntry({ id: 1 }, null).mediaListEntry, null)
    assert.deepEqual(C.normalizeMalListStatus({ status: 'watching', num_episodes_watched: 4, score: 8, comments: 'With Sam', is_rewatching: false }), { status: 'CURRENT', progress: 4, score: 8, repeat: 0, notes: 'With Sam' })
    assert.equal(C.normalizeMalListStatus({ status: 'completed', is_rewatching: true }).status, 'REPEATING')
    assert.equal(C.normalizeMalListStatus(null), null)
    const b = (o) => C.buildListStatusPayload({ epEnd: 6, maxEp: 12, mediaStatus: 'RELEASING', ...o })
    for (const prev of ['PLANNING', 'PAUSED', 'DROPPED', 'CURRENT']) assert.equal(b({ prevStatus: prev }).status, 'CURRENT', prev)
    assert.equal(b({ prevStatus: 'REPEATING' }).status, 'REPEATING', 'mid-rewatch stays a rewatch')
    assert.deepEqual(b({ prevStatus: 'REPEATING', prevRepeat: 2, epEnd: 12 }), { status: 'COMPLETED', payload: { episode: 12, repeat: 3 } })
    assert.deepEqual(b({ prevStatus: 'CURRENT', epEnd: 12 }), { status: 'COMPLETED', payload: { episode: 12 } })
    assert.equal(b({ prevStatus: 'CURRENT', epEnd: 12, mediaStatus: 'NOT_YET_RELEASED' }).status, 'CURRENT', 'never complete a show not out yet')
    assert.deepEqual(b({ prevStatus: 'CURRENT', isAniAuth: true, scoreRaw: 87 }).payload, { episode: 6, score: 87 }, 'AniList score passes raw')
    assert.deepEqual(b({ prevStatus: 'CURRENT', isAniAuth: false, scoreRaw: 87 }).payload, { episode: 6 })
  })

  await check('showCardFromMedia allowZero is opt-in and keeps aired / progress in list counts', () => {
    const media = { id: 5, mediaListEntry: { progress: 0 }, nextAiringEpisode: { episode: 4 } }
    const zero = showCardFromMedia(media, { episode: 0, progress: 0, aired: 3, allowZero: true })
    assert.equal(zero.targetEpisode, 0)
    assert.equal(zero.nextEpisode, 0)
    assert.equal(zero.latestAired, 3)
    assert.equal(zero.progress, 0)
    const plain = showCardFromMedia(media, { episode: 0, progress: 0, aired: 3 })
    assert.equal(plain.targetEpisode, null, 'episode 0 is ignored unless asked for')
    assert.equal(showCardFromMedia(media, { episode: null, allowZero: true }).targetEpisode, null, 'null is not episode 0')
    assert.equal(showCardFromMedia(media, { episode: '', allowZero: true }).targetEpisode, null)
    assert.equal(showCardFromMedia(media, { episode: 2 }).targetEpisode, 2)
  })

  await check('carrySlotMeta freezes the time on done and keeps partial details', () => {
    const plan = { time: '20:00' }
    assert.deepEqual(C.carrySlotMeta({ action: 'move', toDate: '2026-12-12', toTime: '21:00' }, '2026-12-11', 'done', plan), { action: 'done', toDate: '2026-12-12', toTime: '21:00' })
    assert.deepEqual(C.carrySlotMeta(null, '2026-12-11', 'done', plan), { action: 'done', toTime: '20:00' })
    assert.deepEqual(C.carrySlotMeta({ action: 'move', toDate: '2026-12-12', toTime: null }, '2026-12-11', 'done', plan), { action: 'done', toDate: '2026-12-12', toTime: null })
    assert.deepEqual(C.carrySlotMeta({ action: 'add', toTime: '18:00', episodes: 3 }, 'add:2026-12-12', 'partial', plan), { action: 'partial', toTime: '18:00', episodes: 3 })
  })

  await check('forward-only list watcher (listProgressTransition)', () => {
    const plan = basePlan({ id: 'ani:1:101', owner: 'ani:1', progressMode: 'list', nextEpisode: undefined, weekdays: [5] })
    const base = { plan, media: mediaR(), activeOwner: 'ani:1', nowMs: at('2026-12-11', '21:00') }
    assert.deepEqual(C.listProgressTransition({ ...base, liveProgress: 4, prevSeen: null }), { lastSeen: 4 }, 'first load seeds')
    assert.deepEqual(C.listProgressTransition({ ...base, liveProgress: 6, prevSeen: 4, source: 'remote' }), { lastSeen: 6 }, 'remote changes only update the memory')
    assert.deepEqual(C.listProgressTransition({ ...base, liveProgress: 3, prevSeen: 4, eventMs: base.nowMs }), { lastSeen: 3 }, 'a decrease is not reverted in v1')
    assert.equal(C.listProgressTransition({ ...base, liveProgress: 6, prevSeen: 4, isMarking: true }), null)
    assert.equal(C.listProgressTransition({ ...base, liveProgress: 6, prevSeen: 4, activeOwner: 'ani:2' }), null)
    assert.equal(C.listProgressTransition({ ...base, liveProgress: null, prevSeen: 4 }), null)
    const done = C.listProgressTransition({ ...base, liveProgress: 6, prevSeen: 4, eventMs: at('2026-12-11', '21:00') })
    assert.equal(done.lastSeen, 6)
    assert.equal(done.stamp.exKey, '2026-12-11')
    assert.deepEqual({ ...done.stamp.exception, updatedAt: 0 }, { action: 'done', toTime: '20:00', epStart: 5, epEnd: 6, updatedAt: 0 })
    const partial = C.listProgressTransition({ ...base, liveProgress: 5, prevSeen: 4, eventMs: at('2026-12-11', '20:30') })
    assert.equal(partial.stamp.exception.action, 'partial')
    assert.deepEqual([partial.stamp.exception.epStart, partial.stamp.exception.epEnd], [5, 6])
    const withPartial = { ...plan, exceptions: { '2026-12-11': { action: 'partial', epStart: 5, epEnd: 6, updatedAt: at('2026-12-11', '20:30') } } }
    const upgraded = C.listProgressTransition({ ...base, plan: withPartial, liveProgress: 6, prevSeen: 5, eventMs: at('2026-12-11', '21:00') })
    assert.equal(upgraded.stamp.exception.action, 'done')
    assert.deepEqual([upgraded.stamp.exception.epStart, upgraded.stamp.exception.epEnd], [5, 6], 'partial -> done keeps its range')
    assert.ok(upgraded.stamp.exception.updatedAt > withPartial.exceptions['2026-12-11'].updatedAt)
    const withDone = { ...plan, exceptions: { '2026-12-11': { action: 'done', epStart: 5, epEnd: 6, updatedAt: 1 } } }
    assert.deepEqual(C.listProgressTransition({ ...base, plan: withDone, liveProgress: 6, prevSeen: 5 }), { lastSeen: 6 }, 'already covered')
    // No session on the day: the newest Missed slot (Friday a week earlier) takes it.
    const missed = C.listProgressTransition({ ...base, liveProgress: 6, prevSeen: 4, eventMs: at('2026-12-10', '12:00'), nowMs: at('2026-12-10', '12:00') })
    assert.equal(missed.stamp.exKey, '2026-12-04')
  })

  await check('playback matching: 70% cap, upward crossing, reset, off-day solo, Friday batch, Sunday->Monday group', () => {
    assert.equal(C.playbackThreshold(85), 0.70, 'external players stop early: capped at 70%')
    assert.equal(C.playbackThreshold(60), 0.60)
    assert.equal(C.playbackThreshold(undefined), 0.70)
    const th = C.playbackThreshold(85)
    // Created on Saturday so the earlier Friday is not missed.
    const plan = basePlan({ weekdays: [5], createdAt: at('2026-12-05', '12:00'), startDate: '2026-12-05', nextEpisode: 5, nextEpisodeUpdatedAt: at('2026-12-05', '12:00') })
    const rec = (ms, ratio) => ({ currentTime: ratio * 1440, safeduration: 1440, updatedAt: ms })
    const tue = at('2026-12-08', '21:00')
    assert.equal(C.matchPlaybackToSession({ plan, media: mediaR(), eventMs: tue, episode: 5, records: { 5: rec(tue, 0.65) }, threshold: th }), null, '65% is not enough')
    const off = C.matchPlaybackToSession({ plan, media: mediaR(), eventMs: tue, episode: 5, records: { 5: rec(tue, 0.75) }, threshold: th })
    assert.deepEqual([off.kind, off.nextEpisode, off.stamp], ['offday', 6, undefined], 'Tuesday solo watch moves the next episode, no future done')
    assert.equal(C.matchPlaybackToSession({ plan, media: mediaR(), eventMs: tue, episode: 5, records: { 5: rec(tue, 0.995) }, seenRatios: { 5: 0.99 }, threshold: th }), null, 'a rewatch tick after the end never counts again')
    assert.equal(C.matchPlaybackToSession({ plan, media: mediaR(), eventMs: tue, episode: 5, records: { 5: rec(tue, 0.995) }, seenRatios: {}, threshold: th }).nextEpisode, 6, 'after a reset cleared 0.99 it counts')
    assert.equal(C.matchPlaybackToSession({ plan, media: mediaR(), eventMs: tue, episode: 5, records: { 5: { ...rec(tue, 0.9), safeduration: 50 } }, threshold: th }), null, 'clips under a minute never count')
    assert.equal(C.matchPlaybackToSession({ plan, media: mediaR(), eventMs: tue, episode: 5, records: { 5: rec(at('2026-12-05', '11:00'), 0.9) }, threshold: th }), null, 'watched before the floor')
    // Friday watch night: Episodes 6-7 after the Tuesday catch-up.
    const fri = { ...plan, nextEpisode: 6, nextEpisodeUpdatedAt: tue + 1000 }
    const f1 = at('2026-12-11', '20:40')
    const f2 = at('2026-12-11', '21:05')
    const records = { 5: rec(tue, 0.75), 6: rec(f1, 0.9), 7: rec(f2, 0.8) }
    const batch = C.matchPlaybackToSession({ plan: fri, media: mediaR(), eventMs: f2, episode: 7, records, seenRatios: { 5: 0.75 }, threshold: th })
    assert.deepEqual([batch.kind, batch.nextEpisode, batch.matched], ['done', 8, [6, 7]])
    assert.deepEqual([batch.stamp.exKey, batch.stamp.exception.epStart, batch.stamp.exception.epEnd, batch.stamp.exception.toTime], ['2026-12-11', 6, 7, '20:00'])
    const half = C.matchPlaybackToSession({ plan: fri, media: mediaR(), eventMs: f1, episode: 6, records: { 6: rec(f1, 0.9) }, threshold: th })
    assert.deepEqual([half.kind, half.nextEpisode], ['partial', 7])
    // Group night on Monday 00:10, started Sunday 23:55.
    const grp = basePlan({ weekdays: [1], time: '00:10', group: true, createdAt: at('2026-12-08', '12:00'), startDate: '2026-12-08', nextEpisode: 5, nextEpisodeUpdatedAt: at('2026-12-08', '12:00') })
    const sun = at('2026-12-13', '23:55')
    const g = C.matchPlaybackToSession({ plan: grp, media: mediaR(), eventMs: sun, episode: 5, records: { 5: rec(sun, 0.8) }, threshold: th, isGroup: true })
    assert.equal(g.kind, 'partial')
    assert.equal(g.stamp.exKey, '2026-12-14', 'matched the Monday session')
    const early = at('2026-12-13', '23:30')
    assert.equal(C.matchPlaybackToSession({ plan: grp, media: mediaR(), eventMs: early, episode: 5, records: { 5: rec(early, 0.8) }, threshold: th, isGroup: true }), null, 'more than 30 minutes early: not the session')
    const solo = C.matchPlaybackToSession({ plan: grp, media: mediaR(), eventMs: sun, episode: 5, records: { 5: rec(sun, 0.8) }, threshold: th })
    assert.equal(solo.kind, 'offday', 'solo on Sunday counts as an off-day watch')
    // A group schedule never matches a Missed slot.
    const missedGrp = basePlan({ weekdays: [2], group: true, nextEpisode: 5 })
    const thu = at('2026-12-10', '12:00')
    assert.equal(C.matchPlaybackToSession({ plan: missedGrp, media: mediaR(), eventMs: thu, episode: 5, records: { 5: rec(thu, 0.9) }, threshold: th, isGroup: true }), null)
    const missedSolo = C.matchPlaybackToSession({ plan: { ...missedGrp, group: false }, media: mediaR(), eventMs: thu, episode: 5, records: { 5: rec(thu, 0.9) }, threshold: th })
    assert.equal(missedSolo.stamp.exKey, '2026-12-08', 'solo matches the newest Missed slot')
  })

  await check('reminders: dedupe key, 15-minute lead, full "Episode" words, people, no em dashes', () => {
    const now = at('2026-12-11', '19:50')
    const plan = basePlan({ weekdays: [5] })
    const res = C.projectCalendarRange({ plans: [plan], fromKey: '2026-12-11', toKey: '2026-12-18', nowMs: now, activeOwner: 'local', mediaOf: () => mediaR() })
    const items = C.buildReminderItems({ entries: res.entries, nowMs: now, peopleOf: () => ['Sarah', 'Alex'] })
    const slotMs = at('2026-12-11', '20:00')
    assert.equal(items[0].id, `${plan.id}:2026-12-11:${slotMs}`)
    assert.equal(items[0].fireAtMs, slotMs - 15 * 60_000)
    assert.match(items[0].body, /^Episodes 5-6 at .+ · With Sarah, Alex$/)
    assert.match(items[1].body, /^Episodes 7-8 at /)
    for (const it of items) assert.ok(!it.body.includes(EM_DASH) && !it.title.includes(EM_DASH))
    const zero = C.projectCalendarRange({ plans: [plan], fromKey: '2026-12-11', toKey: '2026-12-11', nowMs: now, activeOwner: 'local', mediaOf: () => mediaR(), zeroOffsetOf: () => 1 })
    assert.match(C.buildReminderItems({ entries: zero.entries, nowMs: now })[0].body, /^Episodes 4-5 at /, 'Episode 0 shows shift by one')
    const single = basePlan({ weekdays: [5], episodesPerSession: 1 })
    const one = C.projectCalendarRange({ plans: [single], fromKey: '2026-12-11', toKey: '2026-12-11', nowMs: now, activeOwner: 'local', mediaOf: () => mediaR() })
    assert.match(C.buildReminderItems({ entries: one.entries, nowMs: now })[0].body, /^Episode 5 at /)
    const other = basePlan({ id: 'ani:2:101', owner: 'ani:2', progressMode: 'list', nextEpisode: undefined, weekdays: [5] })
    const oe = C.projectCalendarRange({ plans: [other], fromKey: '2026-12-11', toKey: '2026-12-11', nowMs: now, activeOwner: 'local', mediaOf: () => mediaR() })
    assert.match(C.buildReminderItems({ entries: oe.entries, nowMs: now })[0].body, /^Watch session at /)
    const tooLate = C.buildReminderItems({ entries: res.entries, nowMs: slotMs + 6 * 60_000 })
    assert.ok(!tooLate.some((i) => i.exKey === '2026-12-11'), 'more than 5 minutes after the start: no reminder')
  })

  await check('copy week text: heading, Anytime, Episode words, filter label, no em dashes', () => {
    const now = at('2026-12-10', '12:00')
    const p1 = basePlan({ weekdays: [5], episodesPerSession: 2 })
    const p2 = basePlan({ id: 'local:301', mediaId: 301, weekdays: [6], time: null, episodesPerSession: 1, nextEpisode: 3, meta: { title: { userPreferred: 'Beta' } } })
    const res = project(C, { plans: [p1, p2], weekStart: now, now, mediaOf: (p) => (p.mediaId === 301 ? { ...mediaR(), id: 301, title: { userPreferred: 'Beta' } } : mediaR()) })
    const text = C.formatCalendarWeekText({ columns: res.columns, weekStart: now, filterLabel: 'With Sarah' })
    const lines = text.split('\n')
    assert.match(lines[0], /^My calendar \(.+\) · With Sarah$/)
    assert.ok(text.includes('Alpha · Episodes 5-6'))
    assert.ok(text.includes('Anytime Beta · Episode 3'))
    assert.ok(!text.includes(EM_DASH))
    assert.ok(!text.includes('Ep '), 'copied text spells out Episode')
  })

  await check('timestamps: lagging clock, delete tombstone, owner-only group register, isOccupiedDate', () => {
    const plan = basePlan({ createdAt: 1000, updatedAt: 5000, nextEpisodeUpdatedAt: 7000, groupUpdatedAt: 6000, exceptions: { '2026-12-08': { action: 'skip', updatedAt: 9000 } } })
    assert.equal(C.nextPlanTimestamp(plan, 3000), 5001, 'a lagging clock still moves forward')
    assert.equal(C.nextPlanTimestamp(plan, 8000), 8000)
    assert.equal(C.nextFieldTimestamp(plan, 7000, 100), 7001)
    assert.equal(C.nextFieldTimestamp(plan, 0, 100), 1001)
    assert.equal(C.deleteTimestamp(plan, 100), 9001, 'newer than every exception')
    assert.equal(C.ownerGroupPatch(plan, 'ani:9', true, 100), null, 'only the owner writes group')
    assert.equal(C.ownerGroupPatch({ ...plan, owner: 'local', group: true }, 'local', true), null, 'unchanged: nothing written')
    assert.deepEqual(C.ownerGroupPatch({ ...plan, owner: 'local' }, 'local', true, 100), { group: true, groupUpdatedAt: 6001 })
    const p = basePlan({ exceptions: { '2026-12-08': { action: 'move', toDate: '2026-12-09', updatedAt: 1 }, '2026-12-11': { action: 'skip', updatedAt: 1 }, 'add:2026-12-12': { action: 'add', updatedAt: 1 }, 'add:2026-12-13': { action: 'cleared', updatedAt: 1 } } })
    assert.equal(C.isOccupiedDate(p, '2026-12-08'), false, 'moved away')
    assert.equal(C.isOccupiedDate(p, '2026-12-09'), true, 'moved here')
    assert.equal(C.isOccupiedDate(p, '2026-12-09', { excludeKey: '2026-12-08' }), false, 'the slot being moved')
    assert.equal(C.isOccupiedDate(p, '2026-12-11'), false, 'skipped')
    assert.equal(C.isOccupiedDate(p, '2026-12-12'), true, 'extra session')
    assert.equal(C.isOccupiedDate(p, '2026-12-13'), false, 'cleared extra')
    assert.equal(C.isOccupiedDate(p, '2026-12-15'), true, 'a plain Tuesday')
  })

  await check('protocol: permanent id with rebound owner, limits, delete dominance, register merge (summary)', () => {
    const plan = { ...basePlan({ id: 'local:101', owner: 'ani:1', createdAt: 100, updatedAt: 200, nextEpisodeUpdatedAt: 150 }) }
    assert.ok(P.sanitizeWatchPlan(plan), 'a rebound id keeps its local prefix')
    assert.equal(P.sanitizeWatchPlan({ ...plan, id: 'local:102' }), null, 'id must end in the show')
    assert.equal(P.sanitizeWatchPlan({ ...plan, id: 'anilist:1:101' }), null)
    const del = P.mergeWatchCalendars({ version: 1, plans: { [plan.id]: plan }, deleted: {} }, { version: 1, plans: {}, deleted: { [plan.id]: 200 } })
    assert.equal(del.watchCalendar.plans[plan.id], undefined, 'a tombstone as new as updatedAt removes it')
    const keep = P.mergeWatchCalendars({ version: 1, plans: { [plan.id]: { ...plan, exceptions: { '2026-12-08': { action: 'skip', updatedAt: 900 } } } }, deleted: {} }, { version: 1, plans: {}, deleted: { [plan.id]: 500 } })
    assert.ok(keep.watchCalendar.plans[plan.id] === undefined, 'exceptions never keep a schedule alive: only updatedAt counts')
  })

  await check('review fixes: cleared weekday, once moved or edited earlier, 45-minute group tail', () => {
    // A 'cleared' register on a day the schedule never had makes no slot.
    const plan = basePlan({ exceptions: { '2026-12-09': { action: 'cleared', updatedAt: 1 } } })
    assert.deepEqual(C.listPlanSlots(plan, '2026-12-07', '2026-12-13').map((s) => s.exKey), ['2026-12-08', '2026-12-11'])
    // A one-time session moved before its start day, or edited to a day before an old startDate, still shows.
    const now = at('2026-12-07', '12:00')
    const once = basePlan({ kind: 'once', weekdays: undefined, date: '2026-12-11', startDate: '2026-12-11', exceptions: { '2026-12-11': { action: 'move', toDate: '2026-12-09', updatedAt: 1 } } })
    const moved = C.projectCalendarRange({ plans: [once], fromKey: '2026-12-07', toKey: '2026-12-13', nowMs: now, activeOwner: 'local', mediaOf: () => mediaR() }).entries
    assert.deepEqual(moved.map((e) => [e.exKey, e.dateKey]), [['2026-12-11', '2026-12-09']])
    const edited = basePlan({ kind: 'once', weekdays: undefined, date: '2026-12-08', startDate: '2026-12-11' })
    assert.deepEqual(C.projectCalendarRange({ plans: [edited], fromKey: '2026-12-07', toKey: '2026-12-13', nowMs: now, activeOwner: 'local', mediaOf: () => mediaR() }).entries.map((e) => e.dateKey), ['2026-12-08'])
    // Group night: up to 45 minutes after the session's episodes still counts, 50 does not.
    assert.equal(C.GROUP_LATE_MS, 45 * 60_000)
    const grp = basePlan({ weekdays: [2], group: true })
    const rec = (t) => ({ currentTime: 0.8 * 1440, safeduration: 1440, updatedAt: t })
    const endOfEps = at('2026-12-08', '20:00') + 2 * 24 * 60_000
    const inTail = endOfEps + 40 * 60_000
    const g = C.matchPlaybackToSession({ plan: grp, media: mediaR(), eventMs: inTail, episode: 5, records: { 5: rec(inTail) }, threshold: 0.7, isGroup: true })
    assert.equal(g?.stamp?.exKey, '2026-12-08')
    const late = endOfEps + 50 * 60_000
    assert.equal(C.matchPlaybackToSession({ plan: grp, media: mediaR(), eventMs: late, episode: 5, records: { 5: rec(late) }, threshold: 0.7, isGroup: true }), null)
  })

  await check('review fixes: partial -> done keeps epStart, a done moved across the previous week shows once, airedNow gates marking', () => {
    const list = basePlan({ progressMode: 'list', nextEpisode: undefined, nextEpisodeUpdatedAt: undefined, exceptions: { '2026-12-04': { action: 'partial', epStart: 5, epEnd: 6, updatedAt: 10 } } })
    const t = C.listProgressTransition({ plan: list, media: mediaR(), liveProgress: 6, prevSeen: 5, eventMs: at('2026-12-04', '21:00'), nowMs: at('2026-12-04', '21:00'), activeOwner: 'local' })
    assert.deepEqual([t.stamp.exKey, t.stamp.exception.action, t.stamp.exception.epStart, t.stamp.exception.epEnd], ['2026-12-04', 'done', 5, 6])
    // A session first due on 1 Dec (the previous week) and watched on 26 Nov: one card, on the day it was watched.
    const old = basePlan({ createdAt: at('2026-11-16', '12:00'), startDate: '2026-11-16', exceptions: { '2026-12-01': { action: 'done', toDate: '2026-11-26', toTime: '20:00', epStart: 3, epEnd: 4, updatedAt: 5 } } })
    const range = C.projectCalendarRange({ plans: [old], fromKey: '2026-11-23', toKey: '2026-12-13', nowMs: at('2026-12-07', '12:00'), activeOwner: 'local', mediaOf: () => mediaR() })
    const cards = range.entries.filter((e) => e.exKey === '2026-12-01')
    assert.deepEqual(cards.map((e) => [e.dateKey, e.state]), [['2026-11-26', 'done']])
    // Episode 8 airs Monday 14 Dec 17:00; the 20:00 session that day is ready by then, but not markable before it airs.
    const mon = basePlan({ weekdays: [1], episodesPerSession: 1, nextEpisode: 8 })
    const cardAt = (now) => C.projectCalendarRange({ plans: [mon], fromKey: '2026-12-14', toKey: '2026-12-14', nowMs: now, activeOwner: 'local', mediaOf: () => mediaR() }).entries[0]
    const morning = cardAt(at('2026-12-14', '10:00'))
    assert.deepEqual([morning.state, morning.readyCount, morning.airedNow, morning.isMarkable], ['active', 1, false, false])
    const dayBefore = cardAt(at('2026-12-13', '12:00'))
    assert.deepEqual([dayBefore.state, dayBefore.readyCount, dayBefore.isMarkable], ['upcoming', 1, false])
    const evening = cardAt(at('2026-12-14', '18:00'))
    assert.deepEqual([evening.airedNow, evening.isMarkable], [true, true])
  })

  await check('markActionState: the Section 5.6 table', () => {
    const card = (plan, o = {}) => ({ isMarkable: true, readyCount: 2, plan, ...o })
    const listPlan = (owner) => basePlan({ id: `${owner}:101`, owner, progressMode: 'list', nextEpisode: undefined })
    const on = { activeOwner: 'ani:7', signedIn: true, isAniAuth: true, viewerId: 7, aniListsReady: true, offline: false }
    assert.deepEqual(C.markActionState(card(basePlan()), { activeOwner: 'local' }), { visible: true, disabled: false, reason: null }, 'plan mode marks the schedule only')
    assert.equal(C.markActionState(card(basePlan(), { readyCount: 0 })).visible, false)
    assert.equal(C.markActionState(card(basePlan(), { isMarkable: false })).visible, false)
    assert.equal(C.markActionState(card(listPlan('local')), on).reason, 'Signed-out list')
    assert.equal(C.markActionState(card(listPlan('mal:9')), on).reason, 'Other account')
    assert.equal(C.markActionState(card(listPlan('ani:7')), { ...on, offline: true }).reason, 'Offline')
    assert.equal(C.markActionState(card(listPlan('ani:7')), { ...on, aniListsReady: false }).reason, 'Loading…')
    assert.equal(C.markActionState(card(listPlan('ani:7')), { ...on, viewerId: null }).reason, 'Loading…')
    assert.equal(C.markActionState(card(listPlan('ani:7')), { ...on, activeOwner: null, viewerId: null }).reason, 'Loading…')
    assert.deepEqual(C.markActionState(card(listPlan('ani:7')), on), { visible: true, disabled: false, reason: null })
    assert.deepEqual(C.markActionState(card(listPlan('local')), { activeOwner: 'local', offline: true }), { visible: true, disabled: false, reason: null }, 'signed out works offline')
    for (const r of ['Signed-out list', 'Other account', 'Offline', 'Loading…']) assert.ok(!r.includes(EM_DASH))
  })

  await check('Any episodes per session (null): open slots stay at current next episode, episodeWords shows +, watchers extend same-day done sessions', () => {
    const plan = basePlan({ episodesPerSession: null, weekdays: [2, 5], time: '20:00', nextEpisode: 5 })
    const now = at('2026-12-08', '18:00')
    const { columns } = project(C, { plans: [plan], weekStart: at('2026-12-07', '00:00'), now })
    const tue = columns[1].entries[0]
    const fri = columns[4].entries[0]
    assert.deepEqual([tue.anyEpisodes, tue.epStart, tue.epEnd, tue.readyCount], [true, 5, 5, 1])
    assert.deepEqual([fri.anyEpisodes, fri.epStart, fri.epEnd, fri.readyCount], [true, 5, 5, 1], 'Any does not guess a fixed consumption across future slots')
    assert.equal(C.episodeWords(tue), 'Episode 5+')
    assert.equal(C.episodeWords({ ...tue, epStart: 12, epEnd: 12 }), 'Episode 12', 'finale omits +')
    assert.equal(C.episodeWords({ ...tue, state: 'done', epStart: 5, epEnd: 5 }), 'Episode 5', 'done session shows exact count')

    // Playback watcher: watching Ep 5 marks Tuesday done 5..5; continuing to Ep 6 on the same day (even as a group) extends to 5..6.
    const t1 = at('2026-12-08', '20:20')
    const rec5 = { safeduration: 1440, currentTime: 1300, updatedAt: t1 }
    const m1 = C.matchPlaybackToSession({ plan, media: mediaR(), eventMs: t1, episode: 5, records: { 5: rec5 }, seenRatios: {}, threshold: 0.7, isGroup: true })
    assert.deepEqual([m1.kind, m1.nextEpisode, m1.stamp.exception.epStart, m1.stamp.exception.epEnd], ['done', 6, 5, 5])
    const after1 = { ...plan, nextEpisode: m1.nextEpisode, exceptions: { [m1.stamp.exKey]: m1.stamp.exception } }
    const t2 = at('2026-12-08', '20:45')
    const rec6 = { safeduration: 1440, currentTime: 1300, updatedAt: t2 }
    const m2 = C.matchPlaybackToSession({ plan: after1, media: mediaR(), eventMs: t2, episode: 6, records: { 5: rec5, 6: rec6 }, seenRatios: { 5: 0.9 }, threshold: 0.7, isGroup: true })
    assert.deepEqual([m2.kind, m2.nextEpisode, m2.stamp.exception.epStart, m2.stamp.exception.epEnd], ['done', 7, 5, 6])

    // List watcher: advancing from 4 to 5 marks 5..5; continuing to 7 on the same day extends 5..7.
    const listPlan = { ...plan, progressMode: 'list' }
    delete listPlan.nextEpisode
    const l1 = C.listProgressTransition({ plan: listPlan, media: mediaR(), liveProgress: 5, prevSeen: 4, eventMs: t1, nowMs: t1, activeOwner: 'local' })
    assert.deepEqual([l1.stamp.exception.action, l1.stamp.exception.epStart, l1.stamp.exception.epEnd], ['done', 5, 5])
    const afterL1 = { ...listPlan, exceptions: { [l1.stamp.exKey]: l1.stamp.exception } }
    const l2 = C.listProgressTransition({ plan: afterL1, media: mediaR(), liveProgress: 7, prevSeen: 5, eventMs: t2, nowMs: t2, activeOwner: 'local' })
    assert.deepEqual([l2.stamp.exception.action, l2.stamp.exception.epStart, l2.stamp.exception.epEnd], ['done', 5, 7])
  })

  console.log(`watchCalendar core: ok (${passed} checks passed)`)
}

/** Shared fixtures (Europe/Warsaw). */
function fixtures (C) {
  const at = (key, hhmm) => C.localDateTimeMs(key, hhmm)
  const sec = (ms) => Math.floor(ms / 1000)
  // Airs Mondays 17:00 local from 26 Oct 2026 (winter time throughout): Episode 7 on 7 Dec, Episode 8 on 14 Dec.
  const ep1 = at('2026-10-26', '17:00')
  const mediaR = () => ({
    id: 101,
    status: 'RELEASING',
    format: 'TV',
    episodes: 12,
    duration: 24,
    cachedAt: 1,
    title: { userPreferred: 'Alpha' },
    nextAiringEpisode: { episode: 8, airingAt: sec(ep1 + 7 * C.WEEK_MS) },
    airingSchedule: { nodes: Array.from({ length: 12 }, (_, i) => ({ episode: i + 1, airingAt: sec(ep1 + i * C.WEEK_MS) })) }
  })
  const basePlan = (o = {}) => {
    const plan = {
      id: 'local:101',
      mediaId: 101,
      owner: 'local',
      kind: 'weekly',
      weekdays: [2, 5],
      time: '20:00',
      episodesPerSession: 2,
      progressMode: 'plan',
      nextEpisode: 5,
      nextEpisodeUpdatedAt: at('2026-11-30', '12:00'),
      startDate: '2026-11-30',
      exceptions: {},
      meta: { title: { userPreferred: 'Alpha' }, episodes: 12 },
      createdAt: at('2026-11-30', '12:00'),
      updatedAt: at('2026-11-30', '12:00'),
      ...o
    }
    for (const k of Object.keys(plan)) if (plan[k] === undefined) delete plan[k]
    return plan
  }
  return { at, sec, ep1, mediaR, basePlan }
}

/** Project one week with the default fixture show. */
function project (C, { plans, weekStart, now, owner = 'local', mediaOf, until }) {
  const res = C.projectCalendarWeek({
    plans,
    weekStart,
    nowMs: now,
    activeOwner: owner,
    mediaOf: mediaOf || (() => fixtures(C).mediaR())
  })
  if (until) {
    const more = C.projectCalendarRange({ plans, fromKey: res.columns[0].dateKey, toKey: until, nowMs: now, activeOwner: owner, mediaOf: mediaOf || (() => fixtures(C).mediaR()) })
    return { ...res, columns: [{ entries: more.entries }] }
  }
  return res
}

// =====================================================================================================================
// Stage 2: shell, store and LAN client (renderer hooks, provider chain stubbed)
// =====================================================================================================================
async function runShell () {
  const { register } = await import('node:module')
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    '/common/modules/cache.js': stub(`import { writable } from 'simple-store-svelte'
export const mediaCache = writable({})
export const caches = {}
export function mapStatus (s) { return s }
export const cache = { isReady: Promise.resolve(), requestMedia: async (id) => globalThis.__wc.requestMedia(id) }`),
    '/common/modules/networking.js': stub(`import { writable } from 'simple-store-svelte'
export const status = writable('online')`),
    '/common/modules/providers/anilist/anilist.js': stub(`import { writable } from 'simple-store-svelte'
export const anilistClient = {
  get userID () { return globalThis.__wc.aniUser },
  userLists: writable(),
  searchAllIDS: (v) => globalThis.__wc.searchAllIDS(v),
  tokenDropped: () => Boolean(globalThis.__wc.tokenDropped),
  listEntry: (v) => globalThis.__wc.listEntry(v),
  updateListEntry: (id, e) => globalThis.__wc.updateListEntry(id, e)
}`),
    '/common/modules/providers/myanimelist/myanimelist.js': stub(`import { writable } from 'simple-store-svelte'
export const malClient = { get userID () { return globalThis.__wc.malUser }, userLists: writable(), malRequest: (q) => globalThis.__wc.malRequest(q) }`),
    '/common/modules/anime/anime.js': stub(`export async function hasZeroEpisode (m, mappings) { return globalThis.__wc.hasZeroEpisode(m, mappings) }
export async function getAniMappings (m) { return globalThis.__wc.getAniMappings(m) }
export function setStatus (status, other, media, linked) { return globalThis.__wc.setStatus(status, other, media, linked) }
export function getMediaMaxEp (media) { return Math.max(Number(media?.episodes) || 0, media?.airingSchedule?.nodes?.at(-1)?.episode || 0) }`),
    '/common/modules/animeNotes.js': stub(`import { writable } from 'simple-store-svelte'
export const notesVersion = writable(0)
export function liveNoteOf (media) { return globalThis.__wc.notes[media?.id] ?? media?.mediaListEntry?.notes ?? '' }
export function saveAnimeNote (media, note) { return globalThis.__wc.saveAnimeNote(media, note) }
export function getLocalNotesSnapshot () { return globalThis.__wc.localNotesSnap ?? null }
export function applyRemoteLocalNotes (incoming) { globalThis.__wc.order.push('localNotes'); globalThis.__wc.lastRemoteNotes = incoming; return Boolean(incoming?.entries && Object.keys(incoming.entries).length) }
export function onLocalNotesChange (fn) { globalThis.__wc.on.notes = globalThis.__wc.on.notes || []; globalThis.__wc.on.notes.push(fn); return () => {} }`),
    '/common/modules/providers/helper.js': stub(`export default class Helper {
  static isAniAuth () { return globalThis.__wc.auth === 'ani' }
  static isMalAuth () { return globalThis.__wc.auth === 'mal' }
  static isAuthorized () { return globalThis.__wc.auth !== 'none' }
  static hasUserListData (res) { return Boolean(res?.data?.MediaListCollection?.lists || Array.isArray(res?.data?.MediaList)) }
}`),
    '/common/modules/bridge.js': stub(`export const LAN_SYNC = globalThis.__wc.LAN_SYNC
export const ANDROID = {}`),
    '/common/modules/support.js': stub('export const SUPPORTS = { isAndroid: false, isTV: false }'),
    '/common/modules/anime/animeprogress.js': stub(`export function getAllAnimeProgress () { return globalThis.__wc.progress.slice() }
export function getAnimeProgressResets () { return {} }
export function mergeRemoteAnimeProgress (list) { globalThis.__wc.order.push('progress'); return list.length }
export function mergeRemoteAnimeProgressResets (r) { globalThis.__wc.order.push('resets'); return Object.keys(r).length }
export function onAnimeProgressSaved (fn) { globalThis.__wc.on.saved.push(fn) }
export function onAnimeProgressMerged (fn) { globalThis.__wc.on.merged.push(fn) }
export function onAnimeProgressReset (fn) { globalThis.__wc.on.reset.push(fn) }`)
  }
  // Toasts are recorded so the copy can be checked.
  const sonner = stub(`const push = (kind) => (title, o) => { globalThis.__wc.toasts.push({ kind, title, description: o?.description, undo: o?.action?.onClick }) }
export const toast = Object.assign(push('default'), { error: push('error'), success: push('success'), info: push('info'), warning: push('warning'), dismiss () {} })
export const Toaster = () => {}`)
  const lanCalls = []
  let remoteHandler = null
  globalThis.__wc = {
    auth: 'none',
    aniUser: null,
    malUser: null,
    order: [],
    requested: [],
    searchAllIDS: async () => ({ data: { Page: { media: [] } } }),
    requestMedia: async (id) => { globalThis.__wc.requested.push(id); return null },
    hasZeroEpisode: async () => null,
    getAniMappings: async () => null,
    progress: [],
    on: { saved: [], merged: [], reset: [] },
    notes: {},
    toasts: [],
    tokenDropped: false,
    listEntry: async () => ({ data: { MediaList: null } }),
    updateListEntry: async () => {},
    malRequest: async () => ({}),
    setStatus: async () => ({ errors: [{ message: 'not set up' }] }),
    saveAnimeNote: async () => ({ ok: true }),
    LAN_SYNC: {
      supported: true,
      onPeersChange () {},
      onRemoteUpdate (fn) { remoteHandler = fn },
      configure: async () => ({ running: true, peers: [] }),
      syncSnapshot: async (snap) => { lanCalls.push(['snapshot', snap]) },
      broadcastDelta: async (delta) => { lanCalls.push(['delta', delta]) },
      triggerDiscovery: async () => true
    }
  }
  register(stub(`
const stubs = ${JSON.stringify(stubs)}
const here = ${JSON.stringify(import.meta.url)}
export async function resolve (specifier, context, next) {
  if (specifier === 'svelte-sonner') return { shortCircuit: true, url: ${JSON.stringify(sonner)} }
  const resolved = await next(specifier, context.parentURL?.startsWith('data:') ? { ...context, parentURL: here } : context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

  // A plan stored before the module loads is read synchronously on import.
  const C = await import('./watchCalendarCore.js')
  const { at, basePlan } = fixtures(C)
  const seeded = basePlan({ id: 'local:555', mediaId: 555 })
  globalThis.localStorage.setItem('shiro-watch-calendar-v1', JSON.stringify({ version: 1, plans: { [seeded.id]: seeded }, deleted: {} }))

  const W = await import('./watchCalendar.js')
  const S = await import('./watchCalendarStore.js')
  const P = await import('../lanSync/protocol.js')
  const { mediaCache } = await import('@/modules/cache.js')
  const { localList } = await import('@/modules/localList/index.js')
  const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
  const { status } = await import('@/modules/networking.js')
  const read = () => JSON.parse(globalThis.localStorage.getItem('shiro-watch-calendar-v1'))
  const changes = []
  W.onWatchCalendarChange((e) => changes.push(e.source))

  console.log('watchCalendar shell')

  await check('loads storage on import, publishes stores, starts nothing until initWatchCalendar', () => {
    assert.deepEqual(S.watchPlans.value.map((p) => p.id), ['local:555'])
    assert.equal(S.hasWatchPlan(555), true)
    assert.equal(S.aniListsReady.value, false)
    assert.equal(globalThis.__wc.requested.length, 0)
    S.openWatchPlanEditor({ mediaId: 555 })
    assert.deepEqual([S.watchPlanEditorState.value.planId, S.watchPlanEditorState.value.mode], ['local:555', 'edit'])
    S.openWatchPlanEditor({ mediaId: 556 })
    assert.deepEqual([S.watchPlanEditorState.value.planId, S.watchPlanEditorState.value.mode], [null, 'add'])
    S.closeWatchPlanEditor()
    assert.equal(W.removeWatchPlan('local:555', { quiet: true }).ok, true)
  })

  await check('activeOwner follows the signed-in account', () => {
    assert.equal(W.activeOwner(), 'local')
    globalThis.__wc.auth = 'ani'
    assert.equal(W.activeOwner(), null, 'account still loading')
    globalThis.__wc.aniUser = { viewer: { data: { Viewer: { id: 7 } } } }
    assert.equal(W.activeOwner(), 'ani:7')
    globalThis.__wc.auth = 'mal'
    globalThis.__wc.malUser = { viewer: { data: { Viewer: { id: 9 } } } }
    assert.equal(W.activeOwner(), 'mal:9')
    globalThis.__wc.auth = 'none'
  })

  let created
  await check('saveWatchPlan adds a schedule (one per show and account) and saves edits with monotonic stamps', () => {
    const t0 = at('2026-12-01', '10:00')
    mediaCache.set({ 101: { id: 101, idMal: 5, title: { userPreferred: 'Alpha' }, episodes: 12, status: 'RELEASING', format: 'TV' } })
    const r = W.saveWatchPlan({ mediaId: 101, kind: 'weekly', weekdays: [5, 2, 2], time: '20:00', episodesPerSession: 2, progressMode: 'plan', nextEpisode: 5, group: true }, { now: t0, quiet: true })
    assert.equal(r.ok, true)
    assert.equal(r.created, true)
    created = r.plan
    assert.deepEqual([created.id, created.owner, created.weekdays, created.createdAt, created.updatedAt, created.nextEpisodeUpdatedAt, created.groupUpdatedAt], ['local:101', 'local', [2, 5], t0, t0, t0, t0])
    assert.equal(created.meta.title.userPreferred, 'Alpha')
    assert.equal(read().plans['local:101'].nextEpisode, 5, 'stored')
    assert.equal(S.visiblePlansByMedia.value.get(101).id, 'local:101')
    assert.equal(changes.at(-1), 'local')
    // Adding the same show again edits it; a lagging clock still moves forward.
    const e = W.saveWatchPlan({ mediaId: 101, kind: 'weekly', weekdays: [5], time: '21:00', episodesPerSession: 1, progressMode: 'plan', nextEpisode: 5 }, { now: t0 - 60_000, quiet: true })
    assert.equal(e.created, false)
    assert.equal(e.plan.updatedAt, t0 + 1)
    assert.equal(e.plan.createdAt, t0)
    assert.equal(e.plan.nextEpisodeUpdatedAt, t0, 'an unchanged next episode keeps its register')
    // Switching to the list drops the plan-only register.
    const l = W.saveWatchPlan({ id: 'local:101', mediaId: 101, kind: 'weekly', weekdays: [5], time: '21:00', progressMode: 'list' }, { now: t0 + 10, quiet: true })
    assert.equal(l.plan.nextEpisode, undefined)
    const back = W.saveWatchPlan({ id: 'local:101', mediaId: 101, kind: 'weekly', weekdays: [5], time: '20:00', episodesPerSession: 2, progressMode: 'plan', nextEpisode: 5 }, { now: t0 + 20, quiet: true })
    assert.equal(back.plan.nextEpisode, 5)
    assert.ok(back.plan.nextEpisodeUpdatedAt > t0)
    assert.equal(W.saveWatchPlan({ mediaId: 101, kind: 'weekly', weekdays: [], progressMode: 'plan' }, { quiet: true }).reason, 'weekdays')
    // Any episodes (null) persists across saveWatchPlan, addExtraSession and moveSession, and notify uses toast.success.
    const anySave = W.saveWatchPlan({ mediaId: 109, kind: 'weekly', weekdays: [2], time: null, episodesPerSession: null, progressMode: 'plan', nextEpisode: 1 }, { now: t0 + 30 })
    assert.equal(anySave.ok, true)
    assert.equal(anySave.plan.episodesPerSession, null)
    assert.equal(globalThis.__wc.toasts.at(-1)?.kind, 'success')
    assert.equal(globalThis.__wc.toasts.at(-1)?.title, 'Added to calendar')
    const exAdd = W.addExtraSession('local:109', '2026-12-10', { time: null, episodes: null, quiet: true })
    assert.equal(exAdd.ok, true)
    assert.equal(W.getWatchPlan('local:109').exceptions['add:2026-12-10'].episodes, null)
    const exMove = W.moveSession('local:109', 'add:2026-12-10', '2026-12-12', null, { quiet: true })
    assert.equal(exMove.ok, true)
    assert.equal(W.getWatchPlan('local:109').exceptions['add:2026-12-12'].episodes, null)
    W.removeWatchPlan('local:109', { quiet: true })
  })

  await check('a change this device cannot store is taken back and said, and nothing says it was saved', () => {
    const before = JSON.stringify(W.getWatchPlan('local:101'))
    const toasts = globalThis.__wc.toasts
    const from = toasts.length
    const storage = globalThis.localStorage
    const full = { getItem: (key) => storage.getItem(key), removeItem: (key) => storage.removeItem(key), setItem: () => { throw new Error('QuotaExceededError') } }
    Object.defineProperty(globalThis, 'localStorage', { value: full, configurable: true, writable: true })
    try {
      assert.equal(W.saveWatchPlan({ mediaId: 101, kind: 'weekly', weekdays: [1], time: '09:00', progressMode: 'plan', nextEpisode: 9 }).ok, false)
      assert.equal(W.saveWatchPlan({ mediaId: 133, kind: 'weekly', weekdays: [1], progressMode: 'plan' }).ok, false)
      assert.equal(W.removeWatchPlan('local:101').ok, false)
      assert.equal(W.skipSession('local:101', '2026-12-11').ok, false)
      assert.equal(JSON.stringify(W.getWatchPlan('local:101')), before)
      assert.equal(W.getWatchPlan('local:133'), null)
      assert.deepEqual(toasts.slice(from).map((t) => t.kind), Array(4).fill('error'), 'each press is answered, once')
      assert.equal(W.applyRemoteWatchCalendar({ version: 1, plans: { 'local:134': basePlan({ id: 'local:134', mediaId: 134 }) }, deleted: {} }), false)
      assert.equal(toasts.length, from + 4, 'what nobody pressed for is not said again')
    } finally { Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true }) }
    assert.equal(W.applyRemoteWatchCalendar({ version: 1, plans: { 'local:134': basePlan({ id: 'local:134', mediaId: 134 }) }, deleted: {} }), true, 'it comes again')
    W.removeWatchPlan('local:134', { quiet: true })
  })

  await check('raising the next episode past a partly watched session finishes it', () => {
    const t = at('2026-12-11', '22:00')
    W.stampException('local:101', '2026-12-11', { action: 'partial', epStart: 5, epEnd: 6, updatedAt: t })
    const r = W.saveWatchPlan({ id: 'local:101', mediaId: 101, kind: 'weekly', weekdays: [5], time: '20:00', episodesPerSession: 2, progressMode: 'plan', nextEpisode: 7 }, { now: t + 1000, quiet: true })
    assert.deepEqual([r.plan.exceptions['2026-12-11'].action, r.plan.exceptions['2026-12-11'].epStart, r.plan.exceptions['2026-12-11'].epEnd], ['done', 5, 6])
  })

  await check('editing the days clears orphaned future skips and extras now on a scheduled day', () => {
    const now = Date.now()
    const day = (n) => C.localDateKey(C.addLocalDays(now, n))
    const future = C.addLocalDays(now, 14)
    const wd = C.isoWeekday(future)
    const other = wd === 7 ? 1 : wd + 1
    W.saveWatchPlan({ mediaId: 777, kind: 'weekly', weekdays: [wd], time: '20:00', progressMode: 'plan', nextEpisode: 1 }, { quiet: true })
    const id = 'local:777'
    assert.equal(W.skipSession(id, day(14), { quiet: true }).ok, true)
    assert.equal(W.addExtraSession(id, day(15), { quiet: true }).ok, true)
    const extraWd = C.isoWeekday(C.addLocalDays(now, 15))
    const r = W.saveWatchPlan({ id, mediaId: 777, kind: 'weekly', weekdays: [other === extraWd ? other : extraWd], time: '20:00', progressMode: 'plan', nextEpisode: 1 }, { quiet: true })
    assert.equal(r.plan.exceptions[day(14)].action, 'cleared', 'the skipped day is no longer scheduled')
    assert.equal(r.plan.exceptions[`add:${day(15)}`].action, 'cleared', 'the extra session now falls on a scheduled day')
    W.removeWatchPlan(id, { quiet: true })
  })

  await check('a one-time schedule made weekly shows from today on, its watched and moved sessions as they were', () => {
    const now = at('2026-12-01', '10:00')
    const week = (plan, monday) => C.projectCalendarWeek({ plans: [plan], weekStart: C.parseLocalDateKey(monday), nowMs: now, activeOwner: 'local', mediaOf: () => ({ id: 778, status: 'FINISHED', episodes: 12 }) }).columns.flatMap((c) => c.entries.map((e) => e.dateKey))
    const made = (date, o = {}) => W.saveWatchPlan({ mediaId: 778, kind: 'once', date, time: '20:00', progressMode: 'plan', nextEpisode: 1, ...o }, { now, quiet: true }).plan
    const weekly = () => W.saveWatchPlan({ id: 'local:778', mediaId: 778, kind: 'weekly', weekdays: [1, 5], time: '20:00', progressMode: 'plan', nextEpisode: 1 }, { now: now + 1000, quiet: true }).plan
    made('2027-02-10')
    const ahead = weekly()
    assert.equal(ahead.startDate, '2026-12-01')
    assert.deepEqual(week(ahead, '2026-12-07'), ['2026-12-07', '2026-12-11'])
    W.removeWatchPlan('local:778', { now: now + 2000, quiet: true })
    // A day already past keeps what was done on it; the weekly days count from now, not from that day.
    made('2026-11-25')
    const done = { action: 'done', epStart: 1, epEnd: 1, updatedAt: now + 3000 }
    W.stampException('local:778', '2026-11-25', done)
    const past = weekly()
    assert.deepEqual([past.startDate, past.exceptions['2026-11-25']], ['2026-12-01', done])
    assert.deepEqual(week(past, '2026-11-23'), ['2026-11-25'], 'no session of a day never planned')
    W.removeWatchPlan('local:778', { now: now + 9000, quiet: true })
  })

  await check('an edit: what becomes of sessions moved, skipped or added (settleEditedDays), the same on a peer', () => {
    const now = at('2026-12-18', '12:00') // a Friday
    let mediaId = 790
    let id = ''
    const media = { status: 'FINISHED', episodes: 24 }
    const cards = (from = '2026-12-07', to = '2026-12-31', nowMs = now + 5000) => C.projectCalendarRange({ plans: [W.getWatchPlan(id)], fromKey: from, toKey: to, nowMs, activeOwner: 'local', mediaOf: () => media })
      .entries.map((e) => [e.dateKey.slice(5), e.time, e.state].join(' '))
    const input = (o) => ({ id, mediaId, time: '20:00', episodesPerSession: 1, progressMode: 'plan', nextEpisode: 3, ...o })
    let peer
    const begin = (o, createdAt = at('2026-12-01', '12:00')) => {
      if (id) W.removeWatchPlan(id, { quiet: true })
      id = `local:${++mediaId}`
      const r = W.saveWatchPlan(input(o), { now: createdAt, quiet: true })
      assert.equal(r.ok, true)
    }
    const edit = (o, nowMs = now + 4000) => {
      peer = structuredClone(W.getWatchCalendarSnapshot())
      assert.equal(W.saveWatchPlan(input(o), { now: nowMs, quiet: true }).ok, true)
      // A peer holding the schedule from before the edit takes the edit whole, whichever side merges.
      const mine = W.getWatchCalendarSnapshot()
      assert.deepEqual(P.mergeWatchCalendars(peer, mine).watchCalendar.plans[id], mine.plans[id])
      assert.deepEqual(P.mergeWatchCalendars(mine, peer).watchCalendar.plans[id], mine.plans[id])
      return W.getWatchPlan(id)
    }
    const q = { quiet: true, now: now + 1000 }
    const once = (date, o) => ({ kind: 'once', date, ...o })
    const weekly = (weekdays, o) => ({ kind: 'weekly', weekdays, ...o })

    // One-time, moved: its day and time are the moved session's.
    begin(once('2026-12-25'))
    W.moveSession(id, '2026-12-25', '2026-12-26', '20:00', q)
    assert.deepEqual(C.oneTimeSession(W.getWatchPlan(id)), { date: '2026-12-26', time: '20:00', action: 'open' })
    const before = W.getWatchPlan(id)
    const same = edit(once('2026-12-26', { episodesPerSession: 2 }))
    assert.deepEqual([same.date, same.startDate, same.exceptions], [before.date, before.startDate, before.exceptions], 'nothing about the days changed')
    edit(once('2026-12-26', { time: '21:30' }))
    assert.deepEqual(cards(), ['12-26 21:30 upcoming'])
    begin(once('2026-12-25'))
    W.moveSession(id, '2026-12-25', '2026-12-26', '20:00', q)
    edit(once('2026-12-25'))
    assert.deepEqual(cards(), ['12-25 20:00 upcoming'], 'put back on its first day')
    begin(once('2026-12-17'))
    W.moveSession(id, '2026-12-17', '2026-12-20', '20:00', q)
    edit(once('2026-12-22'))
    assert.deepEqual(cards(), ['12-22 20:00 upcoming'], 'one session, also when the day it was moved from is past')

    // One-time, skipped: saving it puts it back. Watched or partly watched: kept.
    begin(once('2026-12-25'))
    W.skipSession(id, '2026-12-25', q)
    assert.deepEqual(cards(), [])
    edit(once('2026-12-25'))
    assert.deepEqual(cards(), ['12-25 20:00 upcoming'])
    W.stampException(id, '2026-12-25', { action: 'partial', epStart: 3, epEnd: 4, updatedAt: now + 4500 })
    const partly = edit(once('2026-12-27', { time: '19:00' }), now + 4800)
    assert.deepEqual(cards(), ['12-27 19:00 upcoming'])
    assert.deepEqual([partly.exceptions['2026-12-25'].epStart, partly.exceptions['2026-12-25'].epEnd], [3, 4])
    begin(once('2026-12-17'))
    const done = { action: 'done', epStart: 2, epEnd: 2, toTime: '20:00', updatedAt: now + 1 }
    W.stampException(id, '2026-12-17', done)
    edit(once('2026-12-17', { time: '21:00' }))
    assert.deepEqual(cards(), ['12-17 20:00 done'], 'a watched session is not planned again')
    edit(once('2026-12-22'), now + 4500)
    assert.deepEqual(cards(), ['12-17 20:00 done', '12-22 20:00 upcoming'])

    // Weekly: a new day counts from now on, and nothing that was never planned is missed.
    begin(weekly([1]))
    W.stampException(id, '2026-12-14', { ...done, updatedAt: now + 1 })
    edit(weekly([4]))
    assert.deepEqual(cards(), ['12-14 20:00 done', '12-24 20:00 upcoming', '12-31 20:00 upcoming'])
    begin(weekly([1]))
    edit(weekly([1, 4]))
    assert.deepEqual(cards('2026-12-07', '2026-12-24'), ['12-14 20:00 missed', '12-21 20:00 upcoming', '12-24 20:00 upcoming'], 'the Monday really missed stays')
    begin(weekly([1]))
    const late = edit(weekly([5], { time: '09:00' }))
    assert.deepEqual([late.startDate, cards('2026-12-14', '2026-12-25')], ['2026-12-19', ['12-25 09:00 upcoming']], 'today, but its time has passed')
    edit(weekly([5], { time: '22:00' }), now + 4500)
    assert.deepEqual(cards('2026-12-14', '2026-12-25'), ['12-18 22:00 active', '12-25 22:00 upcoming'], 'put right the same day')

    // Weekly: days as they were leave every session alone; one session a day otherwise.
    begin(weekly([1]))
    W.skipSession(id, '2026-12-21', q)
    assert.equal(W.addExtraSession(id, '2026-12-21', { ...q, time: '18:00' }).ok, true)
    W.moveSession(id, '2026-12-28', '2026-12-29', '20:00', q)
    const kept = W.getWatchPlan(id).exceptions
    assert.deepEqual(edit(weekly([1], { episodesPerSession: 2 })).exceptions, kept)
    edit(weekly([1, 3]), now + 4500)
    assert.deepEqual(cards('2026-12-19').filter((c) => !c.includes('12-2' + '3') && !c.includes('12-30')), ['12-21 18:00 upcoming', '12-29 20:00 upcoming'], 'the added one stays on a skipped day')
    edit(weekly([1, 2]), now + 4800)
    assert.deepEqual(cards('2026-12-19'), ['12-21 18:00 upcoming', '12-22 20:00 upcoming', '12-29 20:00 upcoming'], 'a moved one gives way to the day\'s own')
    edit(once('2026-12-28'), now + 4900)
    assert.deepEqual(cards('2026-12-22'), ['12-28 20:00 upcoming'])

    // A partly watched session moved to a day that then gets sessions of its own: one card, which keeps what was watched.
    begin(once('2026-12-17'))
    W.stampException(id, '2026-12-17', { action: 'partial', epStart: 3, epEnd: 4, updatedAt: now + 1 })
    edit(once('2026-12-26', { time: '21:00' }))
    const own = edit(weekly([6], { time: '21:30' }), now + 4500)
    assert.deepEqual(cards('2026-12-14', '2026-12-27'), ['12-19 21:30 upcoming', '12-26 21:30 upcoming'])
    assert.deepEqual([own.exceptions['2026-12-26'].action, own.exceptions['2026-12-26'].epStart, own.exceptions['2026-12-26'].epEnd], ['partial', 3, 4])
    W.removeWatchPlan(id, { quiet: true })
  })

  await check('a weekly schedule saved with its old one-time day as its start shows from today on; a start that was set stays', () => {
    const today = C.localDateKey(Date.now())
    const far = C.localDateKey(C.addLocalDays(Date.now(), 60))
    const t = Date.now() - 86_400_000
    const moved = { [far]: { action: 'move', toDate: C.addDaysToKey(far, 1), updatedAt: t + 2 } }
    const held = basePlan({ id: 'local:779', mediaId: 779, startDate: far, createdAt: t, updatedAt: t + 1000, exceptions: moved })
    const set = basePlan({ id: 'local:780', mediaId: 780, startDate: far, createdAt: t, updatedAt: t })
    assert.equal(W.applyRemoteWatchCalendar({ version: 1, plans: { [held.id]: held, [set.id]: set }, deleted: {} }), true)
    const fixed = W.getWatchPlan(held.id)
    assert.deepEqual([fixed.startDate, fixed.updatedAt, fixed.exceptions], [today, t + 1001, moved])
    assert.equal(read().plans[held.id].startDate, today, 'stored')
    assert.equal(W.getWatchPlan(set.id).startDate, far)
    W.applyRemoteWatchCalendar({ version: 1, plans: { [held.id]: held }, deleted: {} })
    assert.deepEqual([W.getWatchPlan(held.id).startDate, W.getWatchPlan(held.id).updatedAt], [today, t + 1001], 'the older copy of a peer does not bring it back')
    for (const id of [held.id, set.id]) W.removeWatchPlan(id, { quiet: true })
  })

  await check('removeWatchPlan + Undo keeps createdAt, beats the tombstone, and converges with a peer holding only the tombstone', () => {
    const before = W.getWatchPlan('local:101')
    const removed = W.removeWatchPlan('local:101', { now: before.updatedAt - 5000, quiet: true })
    const tomb = read().deleted['local:101']
    assert.ok(tomb > before.updatedAt, 'tombstone newer than every stamp, even on a lagging clock')
    assert.equal(S.hasWatchPlan(101), false)
    const peer = { version: 1, plans: {}, deleted: { 'local:101': tomb } }
    assert.equal(removed.undo(), true)
    const restored = W.getWatchPlan('local:101')
    assert.equal(restored.createdAt, before.createdAt)
    assert.ok(restored.updatedAt > tomb)
    for (const ex of Object.values(restored.exceptions)) assert.ok(ex.updatedAt > tomb)
    assert.equal(read().deleted['local:101'], undefined)
    const merged = P.mergeWatchCalendars(peer, W.getWatchCalendarSnapshot())
    assert.ok(merged.watchCalendar.plans['local:101'], 'the peer takes the restored schedule')
    assert.equal(merged.watchCalendar.deleted['local:101'], undefined)
    assert.equal(W.applyRemoteWatchCalendar(peer), false, 'the old tombstone changes nothing here')
  })

  await check('fresh recreate after a delete starts newer than the tombstone', () => {
    const plan = W.getWatchPlan('local:101')
    const far = plan.updatedAt + 10 * 86_400_000
    W.removeWatchPlan('local:101', { now: far, quiet: true })
    const tomb = read().deleted['local:101']
    const r = W.saveWatchPlan({ mediaId: 101, kind: 'weekly', weekdays: [5], time: '20:00', episodesPerSession: 2, progressMode: 'plan', nextEpisode: 3, startDate: '2026-11-30' }, { now: far - 1000, quiet: true })
    assert.equal(r.created, true)
    assert.equal(r.plan.createdAt, tomb + 1)
    assert.equal(r.plan.updatedAt, tomb + 1)
    assert.equal(r.plan.nextEpisodeUpdatedAt, tomb + 1)
    assert.deepEqual(r.plan.exceptions, {})
  })

  await check('skip / move / add with Undo, occupied days refused', () => {
    const id = 'local:101'
    const plan = W.getWatchPlan(id)
    const fri = '2026-12-11'
    const s = W.skipSession(id, fri, { quiet: true })
    const stamped = W.getWatchPlan(id).exceptions[fri]
    assert.equal(stamped.action, 'skip')
    assert.ok(stamped.updatedAt > plan.createdAt)
    const peerWithSkip = W.getWatchCalendarSnapshot()
    assert.equal(s.undo(), true)
    const undone = W.getWatchPlan(id).exceptions[fri]
    assert.equal(undone.action, 'cleared', 'Undo with no earlier exception opens the slot again')
    assert.ok(undone.updatedAt > stamped.updatedAt)
    assert.equal(P.mergeWatchCalendars(peerWithSkip, W.getWatchCalendarSnapshot()).watchCalendar.plans[id].exceptions[fri].action, 'cleared', 'the Undo wins on a peer that saw the skip')

    assert.equal(W.moveSession(id, fri, '2026-12-18', undefined, { quiet: true }).reason, 'occupied', 'another Friday session is there')
    const m = W.moveSession(id, fri, '2026-12-12', '18:30', { quiet: true })
    assert.equal(m.ok, true)
    assert.deepEqual(W.getWatchPlan(id).exceptions[fri].toDate, '2026-12-12')
    assert.equal(W.addExtraSession(id, '2026-12-12', { quiet: true }).reason, 'occupied', 'the moved session holds Saturday')
    m.undo()
    assert.equal(W.getWatchPlan(id).exceptions[fri].action, 'cleared')

    const a = W.addExtraSession(id, '2026-12-13', { time: null, episodes: 3, quiet: true })
    assert.deepEqual(W.getWatchPlan(id).exceptions['add:2026-12-13'], { action: 'add', toTime: null, episodes: 3, updatedAt: W.getWatchPlan(id).exceptions['add:2026-12-13'].updatedAt })
    const mv = W.moveSession(id, 'add:2026-12-13', '2026-12-14', undefined, { quiet: true })
    const ex = W.getWatchPlan(id).exceptions
    assert.equal(ex['add:2026-12-13'].action, 'cleared')
    assert.deepEqual([ex['add:2026-12-14'].action, ex['add:2026-12-14'].episodes, ex['add:2026-12-14'].toTime], ['add', 3, null])
    mv.undo()
    const back = W.getWatchPlan(id).exceptions
    assert.equal(back['add:2026-12-13'].action, 'add')
    assert.equal(back['add:2026-12-14'].action, 'cleared')
    a.undo()
    assert.equal(W.getWatchPlan(id).exceptions['add:2026-12-13'].action, 'cleared')
  })

  await check('rebindLocalPlan moves a signed-out schedule to the account (id kept) with Undo; never onto a duplicate', () => {
    globalThis.__wc.auth = 'ani'
    globalThis.__wc.aniUser = { viewer: { data: { Viewer: { id: 7 } } } }
    const r = W.rebindLocalPlan('local:101', { quiet: true })
    assert.equal(r.ok, true)
    assert.equal(W.getWatchPlan('local:101').owner, 'ani:7')
    assert.ok(P.sanitizeWatchPlan(W.getWatchPlan('local:101')), 'still a valid synced schedule')
    assert.equal(S.visiblePlansByMedia.value.get(101).owner, 'ani:7')
    assert.equal(r.undo(), true)
    assert.equal(W.getWatchPlan('local:101').owner, 'local')
    W.saveWatchPlan({ mediaId: 101, kind: 'once', date: '2026-12-20', time: null, progressMode: 'list' }, { quiet: true })
    assert.ok(W.getWatchPlan('ani:7:101'))
    assert.equal(W.rebindLocalPlan('local:101', { quiet: true }).ok, false)
    assert.equal(S.visiblePlansByMedia.value.get(101).id, 'ani:7:101', 'own schedule first')
    W.removeWatchPlan('ani:7:101', { quiet: true })
    globalThis.__wc.auth = 'none'
  })

  await check('owner-only group register: non-owners never write it, the owner writes without bumping the core stamp', () => {
    const plan = W.getWatchPlan('local:101')
    globalThis.__wc.auth = 'ani'
    assert.equal(W.observePlanGroup('local:101', !plan.group), false, 'another account observing the note writes nothing')
    globalThis.__wc.auth = 'none'
    assert.equal(W.observePlanGroup('local:101', plan.group), false, 'unchanged')
    assert.equal(W.observePlanGroup('local:101', !plan.group), true)
    const after = W.getWatchPlan('local:101')
    assert.equal(after.updatedAt, plan.updatedAt)
    assert.ok(after.groupUpdatedAt > (plan.groupUpdatedAt || 0))
    // Race: a peer wrote the group earlier; the later write wins on both sides.
    const peer = { version: 1, plans: { 'local:101': { ...plan, group: plan.group, groupUpdatedAt: after.groupUpdatedAt - 1 } }, deleted: {} }
    assert.equal(P.mergeWatchCalendars(peer, W.getWatchCalendarSnapshot()).watchCalendar.plans['local:101'].group, after.group)
    assert.equal(W.applyRemoteWatchCalendar(peer), false)
  })

  await check('applyRemoteWatchCalendar merges, persists and reports remote changes', () => {
    const remote = basePlan({ id: 'ani:3:202', mediaId: 202, owner: 'ani:3', createdAt: 10, updatedAt: 20, nextEpisodeUpdatedAt: 10 })
    changes.length = 0
    assert.equal(W.applyRemoteWatchCalendar({ version: 1, plans: { [remote.id]: remote }, deleted: {} }), true)
    assert.deepEqual(changes, ['remote'])
    assert.ok(read().plans['ani:3:202'])
    assert.equal(S.hasWatchPlan(202), true, 'signed out, named schedules are visible')
    assert.equal(W.applyRemoteWatchCalendar({ version: 1, plans: { [remote.id]: remote }, deleted: {} }), false)
  })

  await check('signed-out show data: resolveCalendarMedia and ensureLocalListInMediaCache', () => {
    localList.entry({ id: 101, status: 'CURRENT', episode: 4, lists: ['Fav'] })
    mediaCache.set({ ...mediaCache.value, 101: { ...mediaCache.value[101], mediaListEntry: null, cachedAt: 5 } })
    const media = W.resolveCalendarMedia(W.getWatchPlan('local:101'))
    assert.equal(media.mediaListEntry.progress, 4)
    assert.deepEqual(media.mediaListEntry.customLists, [{ name: 'Fav', enabled: true }])
    assert.equal(W.ensureLocalListInMediaCache([101, 999]), 1)
    assert.equal(mediaCache.value[101].mediaListEntry.progress, 4)
    assert.equal(W.ensureLocalListInMediaCache([101]), 0, 'nothing to patch twice')
    const fallback = W.resolveCalendarMedia(W.getWatchPlan('ani:3:202'))
    assert.equal(fallback.title.userPreferred, 'Alpha', 'from stored metadata')
    assert.equal(Number(fallback.cachedAt) > 0, false)
    assert.equal(W.cursorInfoFor({ ...W.getWatchPlan('local:101'), progressMode: 'list' }).cursor, 5, 'signed out: this device\'s list progress')
    globalThis.__wc.auth = 'ani'
    assert.equal(W.resolveCalendarMedia(W.getWatchPlan('local:101')).mediaListEntry.progress, 4, 'signed in reads the show data as is')
    globalThis.__wc.auth = 'none'
    localList.delete({ id: 101 })
  })

  await check('hydration batches lookups, falls back once per show, and skips when offline', async () => {
    const asked = []
    globalThis.__wc.searchAllIDS = async (v) => {
      asked.push([...v.id])
      mediaCache.set({ ...mediaCache.value, 202: { id: 202, status: 'FINISHED', cachedAt: 9, streamingEpisodes: [] } })
      return { data: { Page: { media: [{ id: 202 }] } } }
    }
    globalThis.__wc.requested.length = 0
    status.set('offline')
    assert.equal(await W.hydrateScheduledMedia(), 0)
    status.set('online')
    await W.hydrateScheduledMedia()
    assert.deepEqual(asked.map((ids) => ids.sort((x, y) => x - y)), [[101, 202]], 'one batch')
    assert.deepEqual(globalThis.__wc.requested, [101], 'the show the batch left out gets one single lookup')
    assert.equal(await W.hydrateScheduledMedia(), 0, 'not asked again right away')
  })

  await check('Episode 0 check: kept when found, "no" kept only with real mappings, 30-day reuse', async () => {
    const media = { id: 303, cachedAt: 1, streamingEpisodes: [] }
    globalThis.__wc.getAniMappings = async () => ({})
    globalThis.__wc.hasZeroEpisode = async () => null
    assert.equal(await W.ensureZeroOffsetForMedia(media), 0)
    assert.equal(JSON.parse(globalThis.localStorage.getItem('shiro-watch-calendar-zero-offsets') || '{}')['303'], undefined, 'no mappings: not saved')
    globalThis.__wc.hasZeroEpisode = async () => [{ title: 'Prologue' }]
    assert.equal(await W.ensureZeroOffsetForMedia(media), 1)
    assert.equal(W.getZeroOffsetForMedia(303), 1)
    globalThis.__wc.hasZeroEpisode = async () => { throw new Error('must not be asked again') }
    assert.equal(await W.ensureZeroOffsetForMedia(media), 1, 'fresh answer reused')
    assert.equal(await W.ensureZeroOffsetForMedia({ id: 304 }), 0, 'unhydrated show data is never checked')
    globalThis.__wc.hasZeroEpisode = async () => null
  })

  await check('seen playback shares are local and cleared for reset shows', () => {
    W.setSeenRatio(101, 5, 0.99)
    W.setSeenRatio(202, 1, 0.5)
    assert.deepEqual(W.getSeenRatios(101), { 5: 0.99 })
    assert.equal(W.clearSeenEpisodeRatiosForResets({ 101: Date.now() }), 1)
    assert.deepEqual(W.getSeenRatios(101), {})
    assert.deepEqual(W.getSeenRatios(202), { 1: 0.5 })
    W.setSeenProgress('local', 'local:101', 4)
    assert.equal(W.getSeenProgress('local', 'local:101'), 4)
    assert.equal(W.getWatchCalendarSnapshot().seen, undefined, 'never part of the synced calendar')
  })

  await check('aniListsReady follows the newest AniList list answer only', async () => {
    globalThis.__wc.auth = 'ani'
    W.initWatchCalendar()
    let resolveSlow
    const slow = new Promise((r) => { resolveSlow = r })
    anilistClient.userLists.set(slow)
    anilistClient.userLists.set(Promise.resolve({ data: { MediaListCollection: { lists: [] } } }))
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(S.aniListsReady.value, true)
    resolveSlow({ errors: [{ message: 'late' }] })
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(S.aniListsReady.value, true, 'a late older answer is ignored')
    globalThis.__wc.auth = 'none'
  })

  await check('LAN client: full snapshot before a compact delta, remote merges not echoed, payload order', async () => {
    const { settings } = await import('@/modules/settings.js')
    settings.update((s) => ({ ...s, lanLibrarySync: true }))
    const client = await import('../lanSync/client.js')
    client.initLanLibrarySync()
    await new Promise((r) => setTimeout(r, 20))
    lanCalls.length = 0
    W.skipSession('local:101', '2026-12-18', { quiet: true })
    await new Promise((r) => setTimeout(r, 400))
    const kinds = lanCalls.map((c) => c[0])
    assert.deepEqual(kinds, ['snapshot', 'delta'], 'syncSnapshot first, then broadcastDelta')
    assert.ok(lanCalls[0][1].watchCalendar.plans['local:101'], 'the full snapshot carries the calendar')
    const delta = lanCalls[1][1].watchCalendar
    assert.deepEqual(Object.keys(delta.plans), ['local:101'])
    assert.equal('meta' in delta.plans['local:101'], false, 'unchanged meta left out')
    assert.deepEqual(Object.keys(delta.plans['local:101'].exceptions), ['2026-12-18'], 'only the changed exception')
    assert.ok(JSON.stringify(lanCalls[1][1]).length < 1200, 'fits one datagram')

    // A remote merge is not broadcast back.
    lanCalls.length = 0
    const remote = basePlan({ id: 'mal:4:404', mediaId: 404, owner: 'mal:4', createdAt: 10, updatedAt: 30, nextEpisodeUpdatedAt: 10 })
    globalThis.__wc.order.length = 0
    W.setSeenRatio(404, 2, 0.95)
    let ratiosAtCalendar = null
    const off = W.onWatchCalendarChange(() => {
      globalThis.__wc.order.push('watchCalendar')
      ratiosAtCalendar = W.getSeenRatios(404)
    })
    const origMerge = localList.merge
    localList.merge = (x) => { globalThis.__wc.order.push('localList'); return origMerge(x) }
    const changed = client.applyIncomingLanPayload({
      progressResets: { 404: Date.now() },
      localList: { entries: { 404: { id: 404, mediaId: 404, status: 'PLANNING', progress: 0, updatedAt: 50 } }, deleted: {}, clearedAt: 0 },
      watchCalendar: { version: 1, plans: { [remote.id]: remote }, deleted: {} },
      progress: [{ mediaId: 404, episode: 1, currentTime: 10, safeduration: 1440, updatedAt: 99 }]
    })
    localList.merge = origMerge
    off()
    assert.equal(changed, true)
    assert.deepEqual(globalThis.__wc.order, ['resets', 'localList', 'watchCalendar', 'progress'])
    assert.deepEqual(ratiosAtCalendar, {}, 'seen playback shares for reset shows cleared before the calendar merge')
    await new Promise((r) => setTimeout(r, 400))
    assert.ok(!lanCalls.some((c) => c[0] === 'delta' && c[1].watchCalendar), 'no echo of a remote merge')

    // Through the service callback: a delete-only delta from a peer removes the schedule.
    const tomb = { version: 1, plans: {}, deleted: { 'mal:4:404': 31 } }
    remoteHandler({ payload: { watchCalendar: tomb }, peer: { deviceName: 'Phone' } })
    assert.equal(W.getWatchPlan('mal:4:404'), null)
    await new Promise((r) => setTimeout(r, 400))
    assert.ok(lanCalls.some((c) => c[0] === 'snapshot'), 'the merged state is handed to the service')
    assert.ok(!lanCalls.some((c) => c[0] === 'delta' && c[1].watchCalendar), 'still no echo')
    localList.delete({ id: 404 })
  })

  await runStage3Shell({ W, S, C, mediaCache, localList, status, at, basePlan, mediaR: fixtures(C).mediaR, changes, read })

  console.log(`watchCalendar shell: ok (${passed} checks passed)`)
}

// =====================================================================================================================
// Stage 3: watchers, fresh list reads, note saves, "Mark session watched" (same process as the shell stage)
// =====================================================================================================================
async function runStage3Shell ({ W, S, C, mediaCache, localList, status, at, mediaR, changes }) {
  const wc = globalThis.__wc
  const { settings } = await import('@/modules/settings.js')
  const { notesVersion } = await import('@/modules/animeNotes.js')
  const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
  const sec = (ms) => Math.floor(ms / 1000)
  const emitSaved = (rec) => { for (const fn of wc.on.saved) fn({ ...rec }) }
  const emitMerged = (n) => { for (const fn of wc.on.merged) fn(n) }
  const emitReset = (mediaId) => { for (const fn of wc.on.reset) fn({ mediaId, resetAt: Date.now() }) }
  const putMedia = (m) => mediaCache.set({ ...mediaCache.value, [m.id]: m })
  const slot = (epStart, epEnd) => ({ isMarkable: true, readyCount: epEnd - epStart + 1, epStart, epEnd })
  const lastToast = () => wc.toasts.at(-1)
  const ani = () => { wc.auth = 'ani'; wc.aniUser = { viewer: { data: { Viewer: { id: 7 } } } }; S.aniListsReady.set(true) }
  const mal = () => { wc.auth = 'mal'; wc.malUser = { viewer: { data: { Viewer: { id: 9 } } } } }
  const signedOut = () => { wc.auth = 'none' }
  const weekly = (mediaId, o = {}) => ({ mediaId, kind: 'weekly', weekdays: [2, 5], time: '20:00', episodesPerSession: 2, progressMode: 'plan', nextEpisode: 5, startDate: '2026-11-30', ...o })
  const created = at('2026-11-30', '12:00')
  const reminderReasons = []
  W.onReminderDepsChanged(({ reason }) => reminderReasons.push(reason))

  /** `setStatus` as Helper.entry answers it: the saved entry lands on the show data (without notes, as MyAnimeList answers). */
  const setCalls = []
  const fakeSave = (o = {}) => async (statusName, other, media, linked) => {
    setCalls.push({ status: statusName, other: { ...other }, media, linked })
    if (o.throw) throw new Error('network')
    if (o.fail) return { errors: [{ message: 'refused' }] }
    const saved = { status: statusName, progress: other.episode, repeat: other.repeat ?? media.mediaListEntry?.repeat ?? 0, score: other.score != null ? other.score / 10 : media.mediaListEntry?.score }
    mediaCache.update((c) => ({ ...c, [media.id]: { ...(c[media.id] || media), mediaListEntry: saved } }))
    if (wc.auth === 'none') localList.entry({ id: media.id, status: statusName, episode: other.episode })
    return { data: { SaveMediaListEntry: saved }, ...(o.refused ? { refusedBySite: true } : {}) }
  }
  const updated = []
  wc.updateListEntry = async (id, e) => { updated.push([id, e]) }
  const answers = (...list) => { wc.listEntry = async () => list.length > 1 ? list.shift() : list[0] }
  const entryAnswer = (e) => ({ data: { MediaList: e } })

  console.log('watchCalendar stage 3')

  await check('3a playback: Episode 0 checked before matching, 70% cap, the seen share updated after the match, rewatch ticks, resets', async () => {
    signedOut()
    settings.value = { ...settings.value, playerAutocompleteThreshold: 95 }
    const id = 901
    putMedia({ ...mediaR(), id, cachedAt: 1, streamingEpisodes: [] })
    const planId = W.saveWatchPlan(weekly(id), { now: created, quiet: true }).plan.id
    let release
    const gate = new Promise((r) => { release = r })
    wc.getAniMappings = async () => { await gate; return { 1: {} } }
    wc.hasZeroEpisode = async () => [{ title: 'Prologue' }]
    const t = at('2026-12-08', '20:30')
    const rec = { mediaId: id, episode: 4, currentTime: 0.75 * 1440, safeduration: 1440, updatedAt: t }
    wc.progress.push(rec)
    emitSaved(rec)
    await tick(5)
    assert.deepEqual(W.getSeenRatios(id), {}, 'the seen share waits until the Episode 0 check and the match are done')
    assert.equal(W.getWatchPlan(planId).nextEpisode, 5)
    release()
    await W.playbackWatcherIdle()
    const p = W.getWatchPlan(planId)
    assert.equal(W.getZeroOffsetForMedia(id), 1)
    const ex = p.exceptions['2026-12-08']
    assert.deepEqual([p.nextEpisode, ex?.action, ex?.epStart, ex?.epEnd], [6, 'partial', 5, 6], '75% counts under the 70% cap; file Episode 4 is list Episode 5')
    assert.equal(W.getSeenRatios(id)[5], 0.75)
    // The 10-second ticks of a rewatch near the end never count again.
    Object.assign(rec, { currentTime: 0.99 * 1440, updatedAt: t + 600_000 })
    emitSaved(rec)
    await W.playbackWatcherIdle()
    assert.equal(W.getWatchPlan(planId).nextEpisode, 6)
    assert.equal(W.getSeenRatios(id)[5], 0.99, 'the share only rises')
    emitReset(id)
    assert.deepEqual(W.getSeenRatios(id), {}, 'a reset (rewatch) forgets the shares')
    W.setSeenRatio(id, 5, 0.99)
  })

  await check('3a playback: the note decides solo or group; a group never takes a Missed session, solo finishes it keeping epStart', async () => {
    const id = 901
    const planId = 'local:901'
    wc.notes[id] = 'With Sarah'
    const wed = at('2026-12-09', '12:00')
    const rec6 = { mediaId: id, episode: 5, currentTime: 0.8 * 1440, safeduration: 1440, updatedAt: wed }
    wc.progress.push(rec6)
    emitSaved(rec6)
    await W.playbackWatcherIdle()
    assert.equal(W.getWatchPlan(planId).nextEpisode, 6, 'watched together: the Tuesday session is not taken on Wednesday')
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-08'].action, 'partial')
    W.clearSeenEpisodeRatiosForResets([id])
    wc.notes[id] = 'Favourite'
    emitSaved(rec6)
    await W.playbackWatcherIdle()
    const p = W.getWatchPlan(planId)
    const ex = p.exceptions['2026-12-08']
    assert.deepEqual([p.nextEpisode, ex.action, ex.epStart, ex.epEnd], [7, 'done', 5, 6], 'a plain note is solo: the Missed session finishes, still starting at 5')
    delete wc.notes[id]
  })

  await check('3a playback: seeded on creation and on LAN arrival, so earlier watches never count', async () => {
    const id = 902
    putMedia({ ...mediaR(), id })
    const t = at('2026-12-08', '20:30')
    const rec = { mediaId: id, episode: 5, currentTime: 0.95 * 1440, safeduration: 1440, updatedAt: t }
    wc.progress.push(rec)
    const planId = W.saveWatchPlan(weekly(id), { now: at('2026-12-01', '12:00'), quiet: true }).plan.id
    assert.equal(W.getSeenRatios(id)[5], 0.95, 'seeded when the schedule was made')
    emitSaved(rec)
    await W.playbackWatcherIdle()
    assert.equal(W.getWatchPlan(planId).nextEpisode, 5, 'the episode watched before is not a new watch')
    const remote = { ...W.getWatchPlan(planId), id: 'ani:3:903', mediaId: 903, owner: 'ani:3', createdAt: 50, updatedAt: 60, nextEpisodeUpdatedAt: 50, exceptions: {} }
    wc.progress.push({ mediaId: 903, episode: 2, currentTime: 0.9 * 1440, safeduration: 1440, updatedAt: t })
    assert.equal(W.applyRemoteWatchCalendar({ version: 1, plans: { [remote.id]: remote }, deleted: {} }), true)
    assert.equal(W.getSeenRatios(903)[2], 0.9, 'seeded when a schedule arrives from another device')
  })

  await check('3a playback: a merge from another device walks at most 12 sessions and stamps the next episode once', async () => {
    const id = 904
    putMedia({ id, status: 'FINISHED', format: 'TV', episodes: 24, duration: 24, cachedAt: 1, title: { userPreferred: 'Daily' } })
    const planId = W.saveWatchPlan({ mediaId: id, kind: 'weekly', weekdays: [1, 2, 3, 4, 5, 6, 7], time: '20:00', episodesPerSession: 1, progressMode: 'plan', nextEpisode: 1, startDate: '2026-11-01' }, { now: at('2026-11-01', '10:00'), quiet: true }).plan.id
    for (let k = 1; k <= 15; k++) wc.progress.push({ mediaId: id, episode: k, currentTime: 0.9 * 1440, safeduration: 1440, updatedAt: at(C.addDaysToKey('2026-11-01', k - 1), '20:10') })
    changes.length = 0
    emitMerged(15)
    await W.playbackWatcherIdle()
    const p = W.getWatchPlan(planId)
    assert.equal(p.nextEpisode, 13, 'bounded to 12 sessions')
    const done = Object.entries(p.exceptions).filter(([, ex]) => ex.action === 'done')
    assert.equal(done.length, 12)
    assert.deepEqual([p.exceptions['2026-11-12'].epStart, p.exceptions['2026-11-12'].epEnd], [12, 12])
    assert.equal(p.nextEpisodeUpdatedAt, at('2026-11-12', '20:10'), 'stamped once, at the last watch it used')
    assert.deepEqual(changes, ['local'], 'one change for the whole walk')
    assert.equal(W.getSeenRatios(id)[15], 0.9, 'shares updated after the walk')
  })

  await check('3b fetchFreshListEntry: AniList exact score, removed, errors; MyAnimeList lookup, AniList-only shows; signed out', async () => {
    ani()
    answers(entryAnswer({ status: 'CURRENT', progress: 4, score: 9, scoreRaw: 87 }))
    let f = await W.fetchFreshListEntry({ id: 930 })
    assert.deepEqual([f.ok, f.entry.progress, f.entry.scoreRaw], [true, 4, 87])
    answers(entryAnswer(null))
    assert.deepEqual(await W.fetchFreshListEntry({ id: 930 }), { ok: true, entry: null }, 'confirmed not on the list')
    answers({ data: null, errors: [{ message: 'x' }] })
    assert.equal((await W.fetchFreshListEntry({ id: 930 })).ok, false)
    answers({ data: { MediaList: { progress: 1 } }, errors: [{ message: 'partial' }] })
    assert.equal((await W.fetchFreshListEntry({ id: 930 })).ok, false)
    answers(null)
    assert.equal((await W.fetchFreshListEntry({ id: 930 })).ok, false)
    wc.listEntry = async () => { throw new Error('net') }
    assert.equal((await W.fetchFreshListEntry({ id: 930 })).ok, false)
    wc.tokenDropped = true
    answers(entryAnswer(null))
    assert.equal((await W.fetchFreshListEntry({ id: 930 })).ok, false, 'an expired sign-in cannot read the list')
    wc.tokenDropped = false

    mal()
    const asked = []
    wc.requestMedia = async (id) => { wc.requested.push(id); const m = { id, idMal: 5931, cachedAt: 3 }; putMedia(m); return m }
    wc.malRequest = async (q) => { asked.push(q.path); return { id: 5931, my_list_status: { status: 'watching', num_episodes_watched: 3, score: 7, is_rewatching: false, num_times_rewatched: 1, start_date: '2026-11-01', comments: 'With Sarah', updated_at: '2026-12-01T10:00:00Z' } } }
    f = await W.fetchFreshListEntry({ id: 931 })
    assert.deepEqual([f.ok, f.entry.status, f.entry.progress, f.entry.score, f.entry.repeat, f.entry.notes, f.entry.startedAt], [true, 'CURRENT', 3, 7, 1, 'With Sarah', { year: 2026, month: 11, day: 1 }])
    assert.ok(wc.requested.includes(931), 'show data loaded first for the MyAnimeList id')
    assert.equal(asked[0], 'anime/5931?fields=my_list_status{status,score,num_episodes_watched,is_rewatching,updated_at,num_times_rewatched,start_date,finish_date,comments}')
    putMedia({ id: 932, cachedAt: 3 })
    asked.length = 0
    assert.deepEqual(await W.fetchFreshListEntry({ id: 932 }), { ok: true, entry: null }, 'an AniList-only show cannot be on the MyAnimeList list')
    assert.equal(asked.length, 0)
    wc.requestMedia = async () => null
    assert.equal((await W.fetchFreshListEntry({ id: 933 })).ok, false, 'show data could not load: no answer, not "not on list"')
    wc.malRequest = async () => ({ id: 1 })
    assert.equal((await W.fetchFreshListEntry({ id: 931, idMal: 5931 })).ok, false, 'an answer for another show is refused')
    wc.malRequest = async () => ({ id: 5931 })
    assert.deepEqual(await W.fetchFreshListEntry({ id: 931, idMal: 5931 }), { ok: true, entry: null })

    signedOut()
    localList.entry({ id: 934, status: 'CURRENT', episode: 2, lists: ['Fav'] })
    f = await W.fetchFreshListEntry({ id: 934 })
    assert.deepEqual([f.entry.progress, f.entry.customLists], [2, [{ name: 'Fav', enabled: true }]])
    assert.deepEqual(await W.fetchFreshListEntry({ id: 935 }), { ok: true, entry: null })
    localList.delete({ id: 934 })
    wc.requestMedia = async (id) => { wc.requested.push(id); return null }
  })

  await check('3b syncFreshEntryForNoteSave: saves in-app notes locally without touching AniList/MAL list entries or blocking offline', async () => {
    const saves = []
    wc.saveAnimeNote = async (media, note) => {
      saves.push({ id: media?.id, note })
      wc.notes[media.id] = note
      return { ok: true, notes: note, addedToPlanning: false }
    }
    ani()
    wc.listEntry = async () => { throw new Error('must not read AniList for in-app notes') }
    putMedia({ id: 940, cachedAt: 1, title: { userPreferred: 'Kappa' }, mediaListEntry: { status: 'CURRENT', progress: 2, score: 10, notes: 'AniList review' } })
    let r = await W.syncFreshEntryForNoteSave(mediaCache.value[940], 'With Sarah')
    assert.equal(r.ok, true)
    assert.deepEqual(saves.at(-1), { id: 940, note: 'With Sarah' })
    assert.equal(mediaCache.value[940].mediaListEntry.notes, 'AniList review', 'AniList list note is untouched')

    status.set('offline')
    S.aniListsReady.set(false)
    r = await W.syncFreshEntryForNoteSave(mediaCache.value[940], 'With Alex')
    assert.equal(r.ok, true, 'in-app note still saves offline and while lists are loading')
    assert.deepEqual(saves.at(-1), { id: 940, note: 'With Alex' })
    status.set('online')
    S.aniListsReady.set(true)

    assert.equal((await W.syncFreshEntryForNoteSave(null, 'x')).reason, 'media')
    delete wc.notes[940]
  })

  await check('3b markSessionWatched, plan mode: marks the schedule only, Undo restores the next episode and the session', async () => {
    signedOut()
    wc.setStatus = fakeSave()
    setCalls.length = 0
    putMedia({ ...mediaR(), id: 950 })
    const planId = W.saveWatchPlan(weekly(950), { now: created, quiet: true }).plan.id
    const before = W.getWatchPlan(planId)
    assert.equal((await W.markSessionWatched(planId, '2026-12-11', { ...slot(5, 6), isMarkable: false })).reason, 'invalid')
    assert.equal((await W.markSessionWatched(planId, '2026-12-11', { ...slot(5, 6), readyCount: 0 })).reason, 'invalid')
    const r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6))
    assert.equal(r.ok, true)
    const p = W.getWatchPlan(planId)
    const ex = p.exceptions['2026-12-11']
    assert.deepEqual([ex.action, ex.epStart, ex.epEnd, ex.toTime, p.nextEpisode], ['done', 5, 6, '20:00', 7])
    assert.ok(p.nextEpisodeUpdatedAt > before.nextEpisodeUpdatedAt)
    assert.equal(setCalls.length, 0, 'the list is never touched')
    assert.equal(lastToast().title, 'Session watched')
    assert.equal(lastToast().kind, 'success')
    assert.equal(typeof lastToast().undo, 'function')
    lastToast().undo()
    const back = W.getWatchPlan(planId)
    assert.deepEqual([back.nextEpisode, back.exceptions['2026-12-11'].action], [5, 'cleared'])
    assert.ok(back.nextEpisodeUpdatedAt > p.nextEpisodeUpdatedAt)
  })

  await check('3b markSessionWatched, list mode: greyed-out reasons, a show left the list becomes plan mode (Undo restores list mode)', async () => {
    ani()
    setCalls.length = 0
    putMedia({ ...mediaR(), id: 951, mediaListEntry: { status: 'CURRENT', progress: 4, score: 9 } })
    const planId = W.saveWatchPlan(weekly(951, { progressMode: 'list' }), { now: created, quiet: true }).plan.id
    assert.equal(planId, 'ani:7:951')
    status.set('offline')
    assert.equal((await W.markSessionWatched(planId, '2026-12-11', slot(5, 6))).reason, 'Offline')
    status.set('online')
    S.aniListsReady.set(false)
    assert.equal((await W.markSessionWatched(planId, '2026-12-11', slot(5, 6))).reason, 'Loading…')
    S.aniListsReady.set(true)
    mal()
    assert.equal((await W.markSessionWatched(planId, '2026-12-11', slot(5, 6))).reason, 'Other account')
    assert.equal(W.markActionState({ ...slot(5, 6), plan: W.getWatchPlan(planId) }).reason, 'Other account')
    ani()
    W.saveWatchPlan(weekly(951, { progressMode: 'list' }), { quiet: true })
    const localPlan = { ...W.getWatchPlan(planId), id: 'local:951', owner: 'local' }
    assert.equal(W.markActionState({ ...slot(5, 6), plan: localPlan }).reason, 'Signed-out list')
    assert.equal(setCalls.length, 0)

    answers(entryAnswer(null))
    const r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    assert.deepEqual([r.ok, r.mode], [true, 'switched'])
    const p = W.getWatchPlan(planId)
    assert.deepEqual([p.progressMode, p.nextEpisode, p.exceptions['2026-12-11'].action], ['plan', 7, 'done'])
    assert.equal(setCalls.length, 0, 'never re-added to the list')
    r.undo()
    const back = W.getWatchPlan(planId)
    assert.deepEqual([back.progressMode, back.nextEpisode, back.exceptions['2026-12-11'].action], ['list', undefined, 'cleared'])
    assert.ok(back.updatedAt > p.updatedAt)
  })

  await check('3b markSessionWatched, list mode: list behind asks to try again; list ahead only marks the calendar', async () => {
    const planId = 'ani:7:951'
    answers(entryAnswer({ status: 'CURRENT', progress: 2, score: 9, scoreRaw: 87 }))
    let r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    assert.deepEqual([r.ok, r.reason], [false, 'behind'])
    assert.equal(lastToast().title, 'List is at Episode 2; try again')
    assert.equal(lastToast().kind, 'info')
    assert.equal(W.getSeenProgress('ani:7', planId), 2)
    assert.equal(mediaCache.value[951].mediaListEntry.progress, 2, 'the show data took the fresh entry')
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-11'].action, 'cleared', 'nothing marked')
    answers(entryAnswer({ status: 'CURRENT', progress: 6, score: 9, scoreRaw: 87 }))
    r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    assert.deepEqual([r.ok, r.wrote], [true, false])
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-11'].action, 'done')
    assert.equal(W.getSeenProgress('ani:7', planId), 6)
    assert.equal(setCalls.length, 0, 'no list write')
    r.undo()
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-11'].action, 'cleared')
  })

  await check('3b markSessionWatched: a rewatch finale completes with repeat + 1; Undo goes back to the rewatch without a progress reset', async () => {
    ani()
    wc.setStatus = fakeSave()
    setCalls.length = 0
    putMedia({ id: 953, status: 'FINISHED', format: 'TV', episodes: 12, duration: 24, cachedAt: 1, title: { userPreferred: 'Mu' }, mediaListEntry: { status: 'REPEATING', progress: 9, repeat: 1, score: 9 } })
    const planId = W.saveWatchPlan(weekly(953, { progressMode: 'list' }), { now: created, quiet: true }).plan.id
    answers(entryAnswer({ status: 'REPEATING', progress: 10, repeat: 1, score: 9, scoreRaw: 87 }))
    const r = await W.markSessionWatched(planId, '2026-12-11', slot(11, 12), { quiet: true })
    assert.deepEqual([r.ok, r.wrote], [true, true])
    const call = setCalls.at(-1)
    assert.deepEqual([call.status, call.other], ['COMPLETED', { episode: 12, repeat: 2, score: 87 }])
    assert.deepEqual([call.media.mediaListEntry.status, call.media.mediaListEntry.progress], ['REPEATING', 10], 'written from the fresh entry')
    assert.deepEqual([W.getWatchPlan(planId).exceptions['2026-12-11'].action, W.getSeenProgress('ani:7', planId)], ['done', 12])
    const finished = { year: 2026, month: 12, day: 11 }
    answers(entryAnswer({ status: 'COMPLETED', progress: 12, repeat: 2, score: 9, scoreRaw: 87, completedAt: finished }))
    assert.equal(await r.undo(), true)
    const u = setCalls.at(-1)
    const noDate = { year: null, month: null, day: null }
    assert.deepEqual([u.status, u.other], ['REPEATING', { episode: 10, repeat: 1, score: 87, startedAt: noDate, completedAt: noDate }], 'the count goes back, and a date the entry did not have is cleared again')
    assert.deepEqual(u.linked, { rewatchTakenBack: true, takenBack: finished }, 'on the linked profiles too')
    assert.equal(u.media.mediaListEntry.status, 'REPEATING', 'already a rewatch: Helper resets no progress')
    assert.deepEqual([W.getWatchPlan(planId).exceptions['2026-12-11'].action, W.getSeenProgress('ani:7', planId)], ['cleared', 10])
  })

  await check('3b markSessionWatched: the newest episode of a paused show without an episode count does not complete it', async () => {
    ani()
    wc.setStatus = fakeSave()
    const nodes = Array.from({ length: 8 }, (_, i) => ({ episode: i + 1, airingAt: 1_700_000_000 + i * 604_800 }))
    putMedia({ id: 9957, status: 'HIATUS', format: 'TV', episodes: null, duration: 24, cachedAt: 1, title: { userPreferred: 'Xi' }, airingSchedule: { nodes }, mediaListEntry: { status: 'CURRENT', progress: 6 } })
    const planId = W.saveWatchPlan(weekly(9957, { progressMode: 'list' }), { now: created, quiet: true }).plan.id
    answers(entryAnswer({ status: 'CURRENT', progress: 6, repeat: 0 }))
    await W.markSessionWatched(planId, '2026-12-11', slot(7, 8), { quiet: true })
    assert.deepEqual([setCalls.at(-1).status, setCalls.at(-1).other.episode], ['CURRENT', 8])
  })

  await check('3b markSessionWatched: Undo puts back the dates the entry had', async () => {
    ani()
    wc.setStatus = fakeSave()
    putMedia({ id: 9956, status: 'FINISHED', format: 'TV', episodes: 12, duration: 24, cachedAt: 1, title: { userPreferred: 'Nu' }, mediaListEntry: { status: 'CURRENT', progress: 10 } })
    const planId = W.saveWatchPlan(weekly(9956, { progressMode: 'list' }), { now: created, quiet: true }).plan.id
    const startedAt = { year: 2026, month: 10, day: 3 }
    answers(entryAnswer({ status: 'CURRENT', progress: 10, repeat: 0, startedAt, completedAt: { year: null, month: null, day: null } }))
    const r = await W.markSessionWatched(planId, '2026-12-11', slot(11, 12), { quiet: true })
    assert.equal(setCalls.at(-1).status, 'COMPLETED')
    answers(entryAnswer({ status: 'COMPLETED', progress: 12, repeat: 0, startedAt, completedAt: { year: 2026, month: 12, day: 11 } }))
    assert.equal(await r.undo(), true)
    const u = setCalls.at(-1)
    assert.deepEqual([u.status, u.other], ['CURRENT', { episode: 10, startedAt, completedAt: { year: null, month: null, day: null } }])
  })

  await check('3b markSessionWatched Undo reads the list first: newer progress (or a removed show) is kept, only the calendar goes back', async () => {
    ani()
    wc.setStatus = fakeSave()
    putMedia({ ...mediaR(), id: 954, mediaListEntry: { status: 'CURRENT', progress: 4, score: 9 } })
    const planId = W.saveWatchPlan(weekly(954, { progressMode: 'list' }), { now: created, quiet: true }).plan.id
    answers(entryAnswer({ status: 'CURRENT', progress: 4, score: 9, scoreRaw: 87 }))
    let r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    assert.equal(r.wrote, true)
    const writes = setCalls.length
    answers(entryAnswer({ status: 'CURRENT', progress: 8, score: 9, scoreRaw: 87 }))
    assert.equal(await r.undo(), true)
    assert.equal(setCalls.length, writes, 'no list write over Episode 8')
    assert.equal(lastToast().title, 'List already moved ahead; calendar restored')
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-11'].action, 'cleared')
    assert.equal(W.getSeenProgress('ani:7', planId), 8)

    answers(entryAnswer({ status: 'CURRENT', progress: 4, score: 9, scoreRaw: 87 }))
    r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    answers(entryAnswer(null))
    assert.equal(await r.undo(), true)
    assert.equal(setCalls.length, writes + 1, 'only the second mark wrote')
    assert.equal(lastToast().title, 'Not on your list anymore; calendar restored')

    answers(entryAnswer({ status: 'CURRENT', progress: 4, score: 9, scoreRaw: 87 }))
    r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    wc.listEntry = async () => { throw new Error('net') }
    assert.equal(await r.undo(), false, 'the list cannot be read: Undo changes nothing')
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-11'].action, 'done')
    assert.equal(lastToast().kind, 'error')
  })

  await check('3b markSessionWatched: AniList is asked after a failed save (thrown or not) before rolling back', async () => {
    ani()
    const planId = 'ani:7:954'
    const reset = () => {
      putMedia({ ...mediaR(), id: 954, mediaListEntry: { status: 'CURRENT', progress: 4, score: 9 } })
      W.saveWatchPlan(weekly(954, { progressMode: 'list' }), { quiet: true })
    }
    reset()
    wc.setStatus = fakeSave({ throw: true })
    answers(entryAnswer({ status: 'CURRENT', progress: 4, score: 9, scoreRaw: 87 }), entryAnswer({ status: 'CURRENT', progress: 6, score: 9, scoreRaw: 87 }))
    let r = await W.markSessionWatched(planId, '2026-12-18', slot(5, 6), { quiet: true })
    assert.equal(r.ok, true, 'the save went through after all')
    assert.equal(mediaCache.value[954].mediaListEntry.progress, 6)
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-18'].action, 'done')

    reset()
    wc.setStatus = fakeSave({ fail: true })
    updated.length = 0
    answers(entryAnswer({ status: 'CURRENT', progress: 4, score: 9, scoreRaw: 87 }), entryAnswer({ status: 'CURRENT', progress: 4, score: 9, scoreRaw: 87 }))
    const exBefore = W.getWatchPlan(planId).exceptions['2026-12-22']
    r = await W.markSessionWatched(planId, '2026-12-22', slot(5, 6), { quiet: true })
    assert.deepEqual([r.ok, r.reason], [false, 'write'])
    assert.equal(mediaCache.value[954].mediaListEntry.progress, 4, 'show data put back')
    assert.deepEqual([updated[0]?.[0], updated[0]?.[1]?.progress], [954, 4], 'AniList list cache put back')
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-22'], exBefore, 'nothing marked')
    assert.equal(lastToast().title, 'Could not update your list')
    assert.equal(W.isMarkingPlan(planId), false, 'the busy mark is cleared')
  })

  await check('3b markSessionWatched on MyAnimeList: a refusal rolls back; a save keeps the note (comments)', async () => {
    mal()
    updated.length = 0
    putMedia({ ...mediaR(), id: 955, idMal: 5955, mediaListEntry: { status: 'CURRENT', progress: 4, score: 8, notes: 'With Sarah' } })
    const planId = W.saveWatchPlan(weekly(955, { progressMode: 'list' }), { now: created, quiet: true }).plan.id
    assert.equal(planId, 'mal:9:955')
    wc.malRequest = async () => ({ id: 5955, my_list_status: { status: 'watching', num_episodes_watched: 4, score: 8, comments: 'With Sarah', num_times_rewatched: 0, is_rewatching: false } })
    wc.setStatus = fakeSave({ refused: true })
    let r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    assert.equal(r.ok, false)
    const e = mediaCache.value[955].mediaListEntry
    assert.deepEqual([e.progress, e.notes], [4, 'With Sarah'], 'refused by the site: the entry is put back')
    assert.equal(updated.length, 0, 'no AniList list cache on MyAnimeList')
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-11'], undefined)
    wc.setStatus = fakeSave()
    r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    assert.equal(r.ok, true)
    const after = mediaCache.value[955].mediaListEntry
    assert.deepEqual([after.progress, after.notes], [6, 'With Sarah'], 'MyAnimeList answers without comments; the note stays')
  })

  await check('3b markSessionWatched signed out and offline: this device\'s list moves on, the show data stub is removed', async () => {
    signedOut()
    status.set('offline')
    wc.setStatus = fakeSave()
    localList.entry({ id: 956, status: 'CURRENT', episode: 4 })
    const planId = W.saveWatchPlan(weekly(956, { progressMode: 'list', media: { id: 956, title: { userPreferred: 'Zeta' }, episodes: 12, status: 'RELEASING' } }), { now: created, quiet: true }).plan.id
    assert.equal(mediaCache.value[956], undefined)
    const r = await W.markSessionWatched(planId, '2026-12-11', slot(5, 6), { quiet: true })
    assert.equal(r.ok, true)
    assert.equal(localList.get(956).progress, 6)
    assert.equal(mediaCache.value[956], undefined, 'no stand-in show data left behind')
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-11'].action, 'done')
    status.set('online')
    localList.delete({ id: 956 })
  })

  await check('3c list watcher: a list advance marks partial then done (epStart kept), a decrease is only remembered', () => {
    ani()
    const t0 = at('2026-12-01', '10:00')
    putMedia({ ...mediaR(), id: 960, mediaListEntry: { status: 'CURRENT', progress: 4, updatedAt: sec(t0) } })
    const planId = W.saveWatchPlan(weekly(960, { progressMode: 'list' }), { now: created, quiet: true }).plan.id
    assert.equal(W.getSeenProgress('ani:7', planId), 4, 'first look seeded')
    const setEntry = (progress, t) => mediaCache.update((c) => ({ ...c, 960: { ...c[960], mediaListEntry: { ...c[960].mediaListEntry, progress, updatedAt: sec(t) } } }))
    reminderReasons.length = 0
    setEntry(5, at('2026-12-04', '20:30'))
    let ex = W.getWatchPlan(planId).exceptions['2026-12-04']
    assert.deepEqual([ex?.action, ex?.epStart, ex?.epEnd, W.getSeenProgress('ani:7', planId)], ['partial', 5, 6, 5])
    assert.ok(reminderReasons.length > 0, 'reminders hear about it')
    setEntry(6, at('2026-12-04', '20:55'))
    ex = W.getWatchPlan(planId).exceptions['2026-12-04']
    assert.deepEqual([ex.action, ex.epStart, ex.epEnd, ex.toTime], ['done', 5, 6, '20:00'])
    setEntry(3, at('2026-12-05', '10:00'))
    assert.equal(W.getSeenProgress('ani:7', planId), 3)
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-04'].action, 'done', 'forward only: nothing is reverted')
  })

  await check('3c list watcher signed out: a list merged from a peer is only remembered; notes keep the group flag', () => {
    signedOut()
    localList.entry({ id: 961, status: 'CURRENT', episode: 2 })
    const planId = W.saveWatchPlan(weekly(961, { progressMode: 'list', media: { id: 961, title: { userPreferred: 'Omega' }, episodes: 12, status: 'RELEASING' } }), { now: created, quiet: true }).plan.id
    assert.equal(W.getSeenProgress('local', planId), 2)
    const exBefore = JSON.stringify(W.getWatchPlan(planId).exceptions)
    localList.merge({ entries: { 961: { id: 961, mediaId: 961, status: 'CURRENT', progress: 8, updatedAt: sec(Date.now()) + 100 } }, deleted: {}, clearedAt: 0 })
    assert.equal(W.getSeenProgress('local', planId), 8)
    assert.equal(JSON.stringify(W.getWatchPlan(planId).exceptions), exBefore, 'the peer\'s calendar carries its marks')
    localList.entry({ id: 961, status: 'CURRENT', episode: 9 })
    assert.equal(W.getSeenProgress('local', planId), 9, 'a change made here is watched too')

    const plan = W.getWatchPlan('local:901')
    assert.equal(Boolean(plan.group), false)
    wc.notes[901] = 'With Sarah'
    reminderReasons.length = 0
    notesVersion.update((n) => n + 1)
    const after = W.getWatchPlan('local:901')
    assert.equal(after.group, true)
    assert.equal(after.updatedAt, plan.updatedAt, 'the schedule\'s own stamp is not bumped')
    assert.ok(reminderReasons.includes('notes'))
    delete wc.notes[901]
    notesVersion.update((n) => n + 1)
    assert.equal(W.getWatchPlan('local:901').group, true, 'an unlisted show with no note here says nothing')
    localList.delete({ id: 961 })
  })

  await check('review fix: saving a show the account already schedules under a rebound signed-out id edits that schedule', () => {
    signedOut()
    putMedia({ ...mediaR(), id: 970 })
    W.saveWatchPlan(weekly(970), { now: created, quiet: true })
    ani()
    assert.equal(W.rebindLocalPlan('local:970', { quiet: true }).ok, true)
    const r = W.saveWatchPlan(weekly(970, { time: '21:00' }), { quiet: true })
    assert.deepEqual([r.created, r.plan.id, r.plan.owner, r.plan.time], [false, 'local:970', 'ani:7', '21:00'])
    assert.equal(W.getWatchPlan('ani:7:970'), null, 'no second schedule for the show')
    signedOut()
  })

  await check('stage 5: a PC reminds once, 15 minutes ahead, with the episodes spelled out; not again, not after 5 minutes late', () => {
    signedOut()
    putMedia({ ...mediaR(), id: 980, title: { userPreferred: 'Reminder show' } })
    W.saveWatchPlan(weekly(980, { weekdays: [2] }), { now: created, quiet: true })
    const due = at('2026-12-01', '19:50')
    const items = W.upcomingReminderItems(due, due + 2 * C.DAY_MS).filter((i) => i.planId === 'local:980')
    assert.equal(items[0]?.exKey, '2026-12-01')
    assert.equal(items[0].fireAtMs, at('2026-12-01', '19:45'))
    // The clock is the viewer's own (humanDate.js): "20:00" or "8:00 PM".
    assert.match(items[0].body, /^Episodes 5-6 at \S/)
    const body = items[0].body
    const mine = () => wc.toasts.filter((t) => t.title === 'Reminder show' && t.description === body).length
    const before = mine()
    assert.equal(W.checkDesktopReminders(at('2026-12-01', '19:40')) >= 0, true)
    assert.equal(mine(), before, 'not before its time')
    W.checkDesktopReminders(due)
    assert.equal(mine(), before + 1, 'shown once (no system notifications here: a pop-up in the app)')
    W.checkDesktopReminders(due + 60_000)
    assert.equal(mine(), before + 1, 'never twice')
    assert.ok(Object.keys(JSON.parse(globalThis.localStorage.getItem(W.REMINDED_KEY))).some((id) => id.startsWith('local:980:2026-12-01:')), 'remembered')
    // A week later, more than 5 minutes after the session started: too late to remind.
    W.checkDesktopReminders(at('2026-12-08', '20:06'))
    assert.equal(mine(), before + 1, 'not when it is too late')
    assert.equal(W.removeWatchPlan('local:980', { quiet: true }).ok, true)
  })

  await check('R529 follow-ups: shared group schedules across accounts, batch rebindAllLocalPlans + Undo', () => {
    const { basePlan } = fixtures(C)
    // Shared group schedule is visible across named accounts; non-shared stays hidden.
    const own = basePlan({ id: 'ani:7:981', owner: 'ani:7', mediaId: 981, shared: true, sharedUpdatedAt: 100 })
    const priv = basePlan({ id: 'ani:7:982', owner: 'ani:7', mediaId: 982, shared: false })
    assert.equal(C.isPlanVisibleOnDevice(own, 'ani:99'), true, 'shared schedule visible to another named account')
    assert.equal(C.isPlanVisibleOnDevice(priv, 'ani:99'), false, 'non-shared schedule stays hidden')
    assert.equal(C.ownerSharedPatch(priv, 'ani:99', true, 200), null, 'non-owner cannot toggle shared')
    assert.equal(C.ownerSharedPatch(priv, 'ani:7', true, 200)?.shared, true)

    // Batch migration moves non-conflicting signed-out schedules and skips duplicates; Undo restores all.
    signedOut()
    putMedia({ ...mediaR(), id: 983, title: { userPreferred: 'Batch A' } })
    putMedia({ ...mediaR(), id: 984, title: { userPreferred: 'Batch B' } })
    W.saveWatchPlan(weekly(983), { now: created, quiet: true })
    W.saveWatchPlan(weekly(984), { now: created, quiet: true })
    ani()
    W.saveWatchPlan(weekly(984, { time: '21:00' }), { now: created + 10, quiet: true }) // conflict on 984
    const res = W.rebindAllLocalPlans({ now: created + 50, quiet: true })
    assert.equal(res.ok, true)
    assert.equal(W.getWatchPlan('local:983').owner, 'ani:7')
    assert.equal(W.getWatchPlan('local:984').owner, 'local', 'duplicate show skipped')
    assert.ok(res.skipped >= 1)
    assert.equal(res.undo(), true)
    assert.equal(W.getWatchPlan('local:983').owner, 'local', 'Undo restores all rebound schedules')
    W.removeWatchPlan('local:983', { quiet: true })
    W.removeWatchPlan('local:984', { quiet: true })
    W.removeWatchPlan('ani:7:984', { quiet: true })
    signedOut()
  })

  await check('R529 follow-ups: offline merge conflict detection and keep-mine / keep-theirs resolution', () => {
    signedOut()
    putMedia({ ...mediaR(), id: 985, title: { userPreferred: 'Conflict Show' } })
    const t0 = at('2026-12-01', '10:00')
    W.saveWatchPlan(weekly(985, { time: '20:00', weekdays: [2] }), { now: t0, quiet: true })
    // Local edit after creation
    W.saveWatchPlan(weekly(985, { time: '21:00', weekdays: [2] }), { now: t0 + 1000, quiet: true })
    // Concurrent remote edit with a newer timestamp and different time
    const localCopy = W.getWatchPlan('local:985')
    const remotePlan = { ...localCopy, time: '19:30', updatedAt: t0 + 2000 }
    W.applyRemoteWatchCalendar({ version: 1, plans: { 'local:985': remotePlan }, deleted: {} })
    assert.equal(W.getWatchPlan('local:985').time, '19:30', 'LWW picks newer remote initially')
    assert.ok(S.calendarConflicts.value.some((c) => c.planId === 'local:985' && c.kind === 'edit'), 'conflict surfaced in store')
    assert.equal(W.resolveCalendarConflict('local:985', 'keep-mine', { now: t0 + 3000 }).ok, true)
    assert.equal(W.getWatchPlan('local:985').time, '21:00', 'keep-mine restores local edit with higher stamp')
    assert.equal(S.calendarConflicts.value.some((c) => c.planId === 'local:985'), false, 'resolved conflict cleared')
    W.removeWatchPlan('local:985', { quiet: true })
  })

  await check('R529 follow-ups: MAL userLists listener updates malListsReady and observes progress directly', async () => {
    const { malClient } = await import('@/modules/providers/myanimelist/myanimelist.js')
    mal()
    putMedia({ ...mediaR(), id: 986, idMal: 55986, title: { userPreferred: 'MAL Listener Show' }, mediaListEntry: { status: 'CURRENT', progress: 4 } })
    const planId = W.saveWatchPlan(weekly(986, { progressMode: 'list', weekdays: [5] }), { now: created, quiet: true }).plan.id
    W.setSeenProgress('mal:9', planId, 4)
    malClient.userLists.set(Promise.resolve({
      data: {
        MediaList: [{
          node: { id: 55986 },
          list_status: { status: 'watching', num_episodes_watched: 6, score: 8, updated_at: new Date(at('2026-12-04', '21:00')).toISOString() }
        }]
      }
    }))
    await new Promise((r) => setTimeout(r, 25))
    assert.equal(S.malListsReady.value, true)
    assert.equal(W.getSeenProgress('mal:9', planId), 6, 'MAL userLists listener observed progress jump')
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-04']?.action, 'done', 'MAL list change marked session watched')
    W.removeWatchPlan(planId, { quiet: true })
    signedOut()
  })

  await check('R529 follow-ups: older missed weeks are markable via isPastMarkable + markSessionWatched', async () => {
    signedOut()
    const now = at('2026-12-10', '12:00')
    putMedia({ ...mediaR(), id: 987, title: { userPreferred: 'Older Missed Show' } })
    const planId = W.saveWatchPlan(weekly(987, { weekdays: [2, 5], nextEpisode: 5 }), { now: at('2026-11-20', '10:00'), quiet: true }).plan.id
    const prev = project(C, { plans: [W.getWatchPlan(planId)], weekStart: at('2026-12-01', '00:00'), now }).columns.flatMap((c) => c.entries)
    const olderSlot = prev.find((e) => e.dateKey === '2026-12-01')
    assert.equal(olderSlot.state, 'superseded')
    assert.equal(olderSlot.isMarkable, false)
    assert.equal(olderSlot.isPastMarkable, true)
    assert.equal(C.markActionState(olderSlot).visible, true, 'older missed week exposes Mark session watched')
    const marked = await W.markSessionWatched(planId, olderSlot.exKey, olderSlot, { now, quiet: true })
    assert.equal(marked.ok, true)
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-01']?.action, 'done')
    assert.equal(W.getWatchPlan(planId).nextEpisode, 7)
    assert.equal(marked.undo(), true)
    assert.equal(W.getWatchPlan(planId).nextEpisode, 5)
    W.removeWatchPlan(planId, { quiet: true })
  })

  await check('R529 follow-ups: multi-episode episodeRange & unmatched-file playback complete plan sessions', async () => {
    signedOut()
    const tCreate = at('2026-12-05', '10:00')
    const fri = at('2026-12-11', '20:45')
    putMedia({ ...mediaR(), id: 988, title: { userPreferred: 'Sousou no Frieren', english: 'Frieren: Beyond Journey\'s End' } })
    const planId = W.saveWatchPlan(weekly(988, { weekdays: [5], episodesPerSession: 2, nextEpisode: 5 }), { now: tCreate, quiet: true }).plan.id
    // 1. Joined multi-episode file (ep 5~6) completes a 2-episode session in one save
    for (const fn of wc.on.saved) fn({ mediaId: 988, episode: 5, episodeRange: { first: 5, last: 6 }, currentTime: 2600, safeduration: 2880, updatedAt: fri })
    await W.playbackWatcherIdle()
    assert.equal(W.getWatchPlan(planId).exceptions['2026-12-11']?.action, 'done')
    assert.equal(W.getWatchPlan(planId).nextEpisode, 7, 'joined ep 5~6 file advances nextEpisode to 7')

    // 2. Unmatched local file (name only, no mediaId) matches scheduled show title & advances plan
    const nextFri = at('2026-12-18', '20:30')
    for (const fn of wc.on.saved) fn({ name: '[SubsPlease] Sousou no Frieren - 07 (1080p).mkv', currentTime: 1300, safeduration: 1440, updatedAt: nextFri })
    await W.playbackWatcherIdle()
    assert.equal(W.getWatchPlan(planId).nextEpisode, 8, 'unmatched file advances nextEpisode to 8')
    W.removeWatchPlan(planId, { quiet: true })
  })

  for (const t of wc.toasts) assert.ok(!String(t.title).includes(EM_DASH) && !String(t.description || '').includes(EM_DASH), 'no em dashes in toasts')
}
