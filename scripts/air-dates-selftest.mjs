// "Air dates" (owner 2026-11-11: "see the airing dates of episodes so you can observe the week the episiode was delayed where there
// was no episodes"): one row per episode, a row for each week of a weekly show that had none, the next episode with its countdown.
// The weeks without an episode are the delay banner's own reading (delayNoticeCore.js), checked here against the banner itself.
// Run: node --experimental-default-type=module scripts/air-dates-selftest.mjs
import assert from 'node:assert/strict'
import { airDateRows, airDateWords, rowToOpenOn, aniZipAirTimes } from '../common/modules/seasonal/airDates.js'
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

// Syoboi overlay: when AniList missed a break week, Syoboi shifts the episode and attaches the reason + announcement link.
{
  // AniList thinks ep 4 aired on Oct 24 (week 3); Syoboi says 10/24 is 放送休止 with official notice link, and ep 4 airs Oct 31.
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 3)]
  const now = node(3, 2).airingAt * 1000 + 3600_000
  const syoboi = [
    { chId: 15, st: node(1, 0).airingAt * 1000, count: 1, comment: '' },
    { chId: 15, st: node(2, 1).airingAt * 1000, count: 2, comment: '' },
    { chId: 15, st: node(3, 2).airingAt * 1000, count: 3, comment: '!10/24は放送休止 https://x.com/example_anime/status/123456' },
    { chId: 15, st: node(4, 4).airingAt * 1000, count: 4, comment: '' }
  ]
  const rows = airDateRows(nodes, { now, syoboi })
  assert.deepEqual(kinds(rows), ['1', '2', '3', 'none', '4*'])
  assert.equal(rows[3].reason, 'Broadcast break')
  assert.equal(rows[3].url, 'https://x.com/example_anime/status/123456')
  assert.equal(rows[3].urlLabel, 'Announcement on X')
}

// Syoboi recap special on a break week AniList already knew about attaches "Recap special" + official notice link.
{
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 4), node(5, 5)]
  const syoboi = [
    { chId: 19, st: node(3, 2).airingAt * 1000, count: 3, comment: '' },
    { chId: 19, st: node(4, 3).airingAt * 1000, count: null, comment: '#1～#3総集編 https://example-anime.com/news/recap.html' },
    { chId: 19, st: node(4, 4).airingAt * 1000, count: 4, comment: '' }
  ]
  const rows = airDateRows(nodes, { now: 0, syoboi })
  assert.equal(rows[3].kind, 'none')
  assert.equal(rows[3].reason, 'Recap special')
  assert.equal(rows[3].url, 'https://example-anime.com/news/recap.html')
  assert.equal(rows[3].urlLabel, 'Official notice')
}

// Syoboi unnumbered cast/MC special (no literal 特番 in comment, plus a YouTube stream link alongside the official notice).
{
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 4), node(5, 5)]
  const syoboi = [
    { chId: 178, st: node(4, 3).airingAt * 1000, count: null, comment: 'https://www.youtube.com/@aniplex 出演：白石晴香、河野ひより MC：天津飯大郎 https://nama-anaru.com/news/?article_id=71767' }
  ]
  const rows = airDateRows(nodes, { now: 0, syoboi })
  assert.equal(rows[3].kind, 'none')
  assert.equal(rows[3].reason, 'Special broadcast')
  assert.equal(rows[3].url, 'https://nama-anaru.com/news/?article_id=71767')
  assert.equal(rows[3].urlLabel, 'Official notice')
}

// Syoboi sports preemption, intermediate-reason wording, and news-site link label.
{
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 4)]
  const syoboi = [
    { chId: 15, st: node(3, 2).airingAt * 1000, count: 3, comment: '!10/24は野球中継のため放送休止 https://www.animatetimes.com/news/details.php?id=999' }
  ]
  const rows = airDateRows(nodes, { now: 0, syoboi })
  assert.equal(rows[3].kind, 'none')
  assert.equal(rows[3].reason, 'Sports broadcast')
  assert.equal(rows[3].urlLabel, 'News article')
}

// Minor episode shifts on the first-run broadcast (sports overtime pushback, earlier slot with X notice); regional rebroadcast shifts ignored.
{
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 3)]
  const syoboi = [
    { chId: 4, st: node(1, 0).airingAt * 1000, count: 1, comment: '' },
    { chId: 4, st: node(2, 1).airingAt * 1000, count: 2, comment: '!サッカー中継延長のため15分の追加繰り下げ 地震情報テロップあり' },
    { chId: 4, st: node(3, 2).airingAt * 1000, count: 3, comment: '!「ぱかライブTV\' #9」のため繰り上げ https://x.com/uma_musu/status/2123703272519401713' },
    { chId: 4, st: node(4, 3).airingAt * 1000, count: 4, comment: '!地震速報テロップあり' },
    // Secondary channel airing 3 days later with its own shift should not leak onto the first-run episode row.
    { chId: 54, st: (node(4, 3).airingAt + 3 * DAY) * 1000, count: 4, comment: '!野球中継延長のため繰り下げ' }
  ]
  const rows = airDateRows(nodes, { now: 0, syoboi })
  assert.equal(rows[1].reason, 'Pushed back 15m · soccer overtime')
  assert.equal(rows[1].url, undefined)
  assert.equal(rows[2].reason, 'Moved earlier')
  assert.equal(rows[2].url, 'https://x.com/uma_musu/status/2123703272519401713')
  assert.equal(rows[2].urlLabel, 'Announcement on X')
  assert.equal(rows[3].reason, undefined, 'ticker-only comments and later regional rebroadcast shifts are ignored')
}

// AnimeSchedule fallback link (ignores generic "Delayed" text, keeps custom reason text if present).
{
  const nodes = [node(1, 0), node(2, 1), node(3, 2), node(4, 4)]
  const delays = [{ episode: 4, route: 'psyren', text: 'Production delay' }]
  const rows = airDateRows(nodes, { now: 0, delays })
  assert.equal(rows[3].kind, 'none')
  assert.equal(rows[3].reason, 'Production delay')
  assert.equal(rows[3].url, 'https://animeschedule.net/anime/psyren')
  assert.equal(rows[3].urlLabel, 'AnimeSchedule')
}

// ani.zip fallback air dates for older completed shows (preserves UTC time when present, marks YYYY-MM-DD as dateOnly).
{
  const mapped = aniZipAirTimes({
    episodes: {
      1: { airDateUtc: '2023-09-29T14:00:00Z', airDate: '2023-09-29' },
      2: { airDate: '2023-10-06' },
      S1: { airDate: '2023-09-29' }
    }
  })
  assert.equal(mapped.length, 2)
  assert.equal(mapped[0].episode, 1)
  assert.equal(mapped[0].dateOnly, undefined)
  assert.equal(mapped[1].episode, 2)
  assert.equal(mapped[1].dateOnly, true)
  const rows = airDateRows(mapped, { now: Date.now() })
  assert.equal(rows[0].dateOnly, undefined)
  assert.equal(rows[1].dateOnly, true)
}

console.log('air-dates selftest: PASS')
