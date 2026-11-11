// Dates in viewer lines read as a person writes them (common/modules/humanDate.js; owner 2026-11-11, on "Episode 5 airs Sat Nov 14
// 2026.": "make the date more human friednly than like a string of Date()"). The helper's own cases.
// Run: node --experimental-default-type=module scripts/human-date-selftest.mjs
import assert from 'node:assert/strict'
import { humanDay, humanTime, humanDayTime, airsLine } from '../common/modules/humanDate.js'

const now = new Date(2026, 10, 11, 18, 0) // Wednesday 11 November 2026, 18:00 local
const gb = { now, locale: 'en-GB' }
const us = { now, locale: 'en-US' }

// The owner's line.
assert.equal(`Episode 5 airs ${humanDay(new Date(2026, 10, 14, 17, 30), gb)}.`, 'Episode 5 airs Saturday, 14 November.')
// Today, tomorrow, yesterday, by the calendar day and not by 24 hours.
assert.equal(humanDay(new Date(2026, 10, 11, 23, 59), gb), 'today')
assert.equal(humanDay(new Date(2026, 10, 11, 0, 1), gb), 'today')
assert.equal(humanDay(new Date(2026, 10, 12, 0, 1), gb), 'tomorrow', 'six hours ahead, but the next day')
assert.equal(humanDay(new Date(2026, 10, 10, 23, 0), gb), 'yesterday')
assert.equal(humanDay(new Date(2026, 10, 13), gb), 'Friday, 13 November')
assert.equal(humanDay(new Date(2026, 10, 9), gb), 'Monday, 9 November')
// The year only when it is another year.
assert.equal(humanDay(new Date(2027, 0, 2), gb), 'Saturday, 2 January 2027')
assert.equal(humanDay(new Date(2025, 11, 31), gb), 'Wednesday, 31 December 2025')
assert.ok(!/2026/.test(humanDay(new Date(2026, 11, 31), gb)))
// The viewer's locale: day or month first, a 24-hour or a 12-hour clock. The words stay English, as the app's are.
assert.equal(humanDay(new Date(2026, 10, 14), us), 'Saturday, November 14')
assert.equal(humanDay(new Date(2027, 0, 2), us), 'Saturday, January 2, 2027')
assert.equal(humanDay(new Date(2026, 10, 14), { now, locale: 'ja-JP' }), 'Saturday, November 14')
assert.equal(humanDay(new Date(2026, 10, 14), { now, locale: 'pl-PL' }), 'Saturday, 14 November')
assert.equal(humanTime(new Date(2026, 10, 14, 17, 30), gb), '17:30')
assert.equal(humanTime(new Date(2026, 10, 14, 17, 30), us), '5:30 PM')
assert.equal(humanTime(new Date(2026, 10, 14, 5, 5), gb), '05:05')
assert.equal(humanDayTime(new Date(2026, 10, 11, 17, 30), gb), 'today at 17:30')
assert.equal(humanDayTime(new Date(2026, 10, 14, 17, 30), us), 'Saturday, November 14 at 5:30 PM')
// The options, and anything that is no date.
assert.equal(humanDay(new Date(2026, 9, 30), { ...gb, weekday: false }), '30 October')
assert.equal(humanDay(new Date(2026, 10, 12), { ...gb, relative: false }), 'Thursday, 12 November')
assert.equal(humanDay(new Date(2026, 10, 12), { ...gb, capital: true }), 'Tomorrow')
assert.equal(humanDay(new Date(2026, 10, 14).getTime(), gb), 'Saturday, 14 November', 'a time in milliseconds')
assert.equal(humanDay('2026-11-14T12:00:00', gb), 'Saturday, 14 November', 'a date in text')
for (const none of [null, undefined, '', 'nope', NaN, new Date(NaN)]) {
  assert.equal(humanDay(none, gb), '')
  assert.equal(humanTime(none, gb), '')
  assert.equal(humanDayTime(none, gb), '')
}
// None of them is what a Date prints by itself.
const RAW_DATE = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{2} \d{4}\b|GMT[+-]\d{4}|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}|\b\d{1,2}\/\d{1,2}\/\d{4}, \d/
for (const d of [new Date(2026, 10, 14, 17, 30), new Date(2027, 0, 2), now]) for (const o of [gb, us, { now }]) for (const f of [humanDay, humanTime, humanDayTime]) assert.ok(!RAW_DATE.test(f(d, o)), f(d, o))
assert.ok(RAW_DATE.test(new Date(2026, 10, 14).toDateString()) && RAW_DATE.test(String(new Date(2026, 10, 14))) && RAW_DATE.test(new Date(2026, 10, 14).toISOString()), 'the pattern knows a raw Date string')
assert.ok(RAW_DATE.test(new Date(2026, 10, 14, 17, 30).toLocaleString('en-US')), 'and what toLocaleString() gives with no options')

// An episode that has not aired: a countdown in the line, the day for the hover text (owner 2026-11-11: "make it "Episode 5 airs
// in DD:HH:MM and in hover the date Saturday, 14 Nomvember").
{
  const from = new Date(2026, 10, 11, 12, 0)
  const o = { now: from, locale: 'en-GB' }
  const H = 3_600_000
  assert.deepEqual(airsLine('Episode 5', from.getTime() + 77.5 * H, o), { line: 'Episode 5 airs in 3d 5h 30m.', date: 'Saturday, 14 November' })
  assert.deepEqual(airsLine('Episode 5', from.getTime() + 48 * H, o), { line: 'Episode 5 airs in 2d 0h 0m.', date: 'Friday, 13 November' })
  assert.deepEqual(airsLine('Episode 5', from.getTime() + 5.5 * H, o), { line: 'Episode 5 airs in 5h 30m.', date: 'Wednesday, 11 November' }, 'the hover text is the day itself, never "today"')
  assert.deepEqual(airsLine('Episode 5', from.getTime() + 20 * H, o), { line: 'Episode 5 airs in 20h 0m.', date: 'Thursday, 12 November' })
  assert.deepEqual(airsLine(null, from.getTime() + 12 * 60_000, o), { line: 'This movie comes out in 12m.', date: 'Wednesday, 11 November' }, 'a film')
  assert.deepEqual(airsLine(null, null, o), { line: "This movie hasn't come out yet.", date: '' })
  assert.deepEqual(airsLine('Episode 5', from.getTime() + 20_000, o), { line: 'Episode 5 airs in 1m.', date: 'Wednesday, 11 November' })
  assert.deepEqual(airsLine('Episode 5', from.getTime() + 77.5 * H, { now: from, locale: 'en-US' }), { line: 'Episode 5 airs in 3d 5h 30m.', date: 'Saturday, November 14' })
  assert.deepEqual(airsLine('Episode 5', new Date(2027, 0, 2, 12, 0), o).date, 'Saturday, 2 January 2027')
  for (const none of [null, undefined, '', 'soon', from.getTime(), from.getTime() - H]) assert.deepEqual(airsLine('Episode 5', none, o), { line: "Episode 5 hasn't aired yet.", date: '' }, String(none))
}

console.log('human-date selftest: PASS')
