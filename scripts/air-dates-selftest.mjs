// "Air dates" (owner 2026-11-11: "see the airing dates of episodes so you can observe the week the episiode was delayed where there
// was no episodes"): one row per episode, a row for each week of a weekly show that had none, the next episode with its countdown.
// The weeks without an episode are the delay banner's own reading (delayNoticeCore.js), checked here against the banner itself.
// Run: node --experimental-default-type=module scripts/air-dates-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { airDateRows, airDateWords, rowToOpenOn } from '../common/modules/seasonal/airDates.js'
import { breakNoticeFrom, isBreakGap, skippedWeeks, SPLIT_GAP_DAYS } from '../common/modules/seasonal/delayNoticeCore.js'

const DAY = 86_400
const sat = (y, m, d) => Math.floor(new Date(y, m - 1, d, 17, 30).getTime() / 1000)
const first = sat(2026, 10, 3) // a Saturday
const node = (episode, weeksAfter, extraDays = 0) => ({ episode, airingAt: first + weeksAfter * 7 * DAY + extraDays * DAY })
const gb = { locale: 'en-GB' }
const kinds = (rows) => rows.map((r) => (r.kind === 'episode' ? `${r.episode}${r.next ? '*' : ''}` : r.kind))

// A weekly show, one week skipped between episodes 3 and 4; now is two days before episode 6.
{
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 4), node(5, 5), node(6, 6), node(7, 7)]
  const now = (node(6, 6).airingAt - 2 * DAY - 5.5 * 3600) * 1000
  const rows = airDateRows(nodes, { now })
  assert.deepEqual(kinds(rows), ['1', '2', '3', 'none', '4', '5', '6*', '7'])
  const words = rows.map((r) => airDateWords(r, { now, ...gb }))
  assert.deepEqual(words[2], { what: 'Episode 3', when: 'Saturday, 17 October', countdown: '' })
  assert.deepEqual(words[3], { what: 'No episode', when: 'Saturday, 24 October', countdown: '' }, 'the skipped week, on its own day')
  assert.deepEqual(words[4], { what: 'Episode 4', when: 'Saturday, 31 October', countdown: '' }, 'no "late" words on the episode after it')
  assert.deepEqual(words[6], { what: 'Episode 6', when: 'Saturday, 14 November', countdown: 'in 2d 5h 30m' })
  assert.deepEqual(words[7], { what: 'Episode 7', when: 'Saturday, 21 November', countdown: '' }, 'only the next episode counts down')
  assert.equal(rowToOpenOn(rows), 6, 'the list opens on the next episode')
  for (const w of words) assert.ok(!/late|hiatus|no date|delay/i.test(`${w.what} ${w.when} ${w.countdown}`), JSON.stringify(w))
  // Unordered and repeated air times give the same rows (the show's own data and a fresh answer overlap).
  assert.deepEqual(airDateRows([...nodes].reverse().concat(nodes.slice(2, 5)), { now }), rows)
}
// Two weeks skipped: two rows. An episode that only moved by two days: none.
{
  const now = node(1, 0).airingAt * 1000 - 1
  assert.deepEqual(kinds(airDateRows([node(1, 0), node(2, 1), node(3, 2), node(4, 5), node(5, 6)], { now })), ['1*', '2', '3', 'none', 'none', '4', '5'])
  assert.deepEqual(kinds(airDateRows([node(1, 0), node(2, 1), node(3, 2), node(4, 3, 2), node(5, 4)], { now })), ['1*', '2', '3', '4', '5'])
}
// A stop longer than a planned split's threshold is one row with its first and last week, not a row a week.
{
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 3), node(5, 14), node(6, 15)]
  const now = node(6, 15).airingAt * 1000 + 1
  const rows = airDateRows(nodes, { now })
  assert.deepEqual(kinds(rows), ['1', '2', '3', '4', 'pause', '5', '6'])
  assert.deepEqual(airDateWords(rows[4], { now, ...gb }), { what: 'No episodes', when: '31 October 2026 to 2 January', countdown: '' }, 'the year only on the day that is not in this year (now is January 2027)')
  assert.equal(rowToOpenOn(rows), 6, 'nothing upcoming: the list opens on the last episode')
  assert.ok((node(5, 14).airingAt - node(4, 3).airingAt) / DAY > SPLIT_GAP_DAYS)
}
// A show that does not air weekly (a batch, a monthly one) gets no rows of weeks.
{
  const monthly = [1, 2, 3, 4].map((e) => node(e, (e - 1) * 4))
  assert.deepEqual(kinds(airDateRows(monthly, { now: 0 })), ['1*', '2', '3', '4'])
  assert.deepEqual(kinds(airDateRows([node(1, 0), node(2, 0), node(3, 0)], { now: Date.now() + 1e12 })), ['1', '2', '3'])
}
// Air times with a hole (episodes the source gave no time for): no week is invented between them.
assert.deepEqual(kinds(airDateRows([node(1, 0), node(2, 1), node(3, 2), node(9, 8), node(10, 9)], { now: 0 })), ['1*', '2', '3', '9', '10'])
assert.deepEqual(airDateRows([], { now: 0 }), [])
assert.deepEqual(airDateRows(null, { now: 0 }), [])
assert.equal(rowToOpenOn([]), -1)

// The banner and the list read a skipped week the same way: where the banner shows a break for the next episode, the list has a
// "No episode" row before that episode, and the other way round.
for (const [weeks, days] of [[1, 0], [2, 0], [1, 2], [3, 0], [2, -1]]) {
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 2 + weeks, days)]
  const now = (node(3, 2).airingAt + DAY) * 1000
  const banner = breakNoticeFrom({ nodes, nextAiringEpisode: nodes[3], now })
  const rows = airDateRows(nodes, { now })
  const gap = isBreakGap(nodes[2].airingAt * 1000, nodes[3].airingAt * 1000)
  assert.equal(!!banner, gap, `weeks ${weeks}, days ${days}: the banner follows isBreakGap`)
  assert.equal(rows.filter((r) => r.kind === 'none').length, gap ? skippedWeeks(nodes[2].airingAt * 1000, nodes[3].airingAt * 1000).length : 0)
  if (rows.some((r) => r.kind === 'none')) assert.ok(banner, 'a week the list calls empty is a break to the banner')
}

// The app: one menu item in the one show menu, under "Open details"; the window mounted once.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const menu = read('common/components/ShowContextMenu.svelte')
assert.ok(menu.indexOf("<span class='menu-item-text'>Air dates</span>") > menu.indexOf("<span class='menu-item-text'>Open details</span>"))
assert.ok(menu.includes('{#if hasAirDates(media)}'), 'left out for a show with no air times')
assert.ok(read('common/App.svelte').includes('<AirDatesModal />'))
const core = read('common/modules/seasonal/delayNoticeCore.js')
assert.ok(core.includes('isBreakGap(prev.at, next.at)') && core.includes('for (const at of skippedWeeks(a.st, b.st)) days.add(jstDay(at))'), 'the banner calls the shared reading')
const panel = read('common/modules/seasonal/airDatesPanel.js')
assert.ok(panel.includes('airingSchedules(mediaId: $id, sort: TIME_DESC)'), 'the newest air times first')

console.log('air-dates selftest: PASS')
