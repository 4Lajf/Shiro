// Dates and times by the patterns a viewer set by hand in Windows (windowsPatterns.js; owner 2026-11-13).
// Run: node --experimental-default-type=module common/modules/windowsPatterns.selftest.mjs
import assert from 'node:assert/strict'
import { pieces, without, writeDate, writeTime, readPatterns, fromRegQuery } from './windowsPatterns.js'

const D = new Date(2026, 10, 14, 17, 30, 5) // Saturday, 14 November 2026, 17:30:05
const EARLY = new Date(2026, 0, 3, 5, 7, 9) // Saturday, 3 January 2026, 05:07:09
const date = (pattern, d = D, o) => writeDate(d, pieces(pattern, 'date'), o)
const time = (pattern, d = D, o) => writeTime(d, pieces(pattern, 'time'), o)

// The owner's own PC (read from its registry on 2026-11-13): short date, long date, time.
assert.equal(date('yyyy-MM-dd'), '2026-11-14')
assert.equal(date('dddd, MMMM d, yyyy'), 'Saturday, November 14, 2026')
assert.equal(time('HH:mm'), '17:30')
assert.equal(time('HH:mm:ss'), '17:30:05')
assert.equal(time('HH:mm:ss', D, { seconds: false }), '17:30')

// Windows' own defaults for other regions.
assert.equal(date('M/d/yyyy'), '11/14/2026')
assert.equal(date('dd.MM.yyyy'), '14.11.2026')
assert.equal(date('d.MM.yyyy', EARLY), '3.01.2026')
assert.equal(date('dd/MM/yy', EARLY), '03/01/26')
assert.equal(date('dddd, d MMMM yyyy'), 'Saturday, 14 November 2026')
assert.equal(date('d MMMM yyyy'), '14 November 2026')
assert.equal(date('ddd, MMM d, yyyy'), 'Sat, Nov 14, 2026')
assert.equal(time('h:mm tt'), '5:30 PM')
assert.equal(time('hh:mm tt', EARLY), '05:07 AM')
assert.equal(time('h:mm:ss tt', D, { seconds: false }), '5:30 PM')
assert.equal(time('H:mm', EARLY), '5:07')
assert.equal(time('h:mm t'), '5:30 P')
assert.equal(time('h:mm tt', new Date(2026, 0, 1, 0, 5)), '12:05 AM', 'midnight is 12 on a 12-hour clock')
assert.equal(time('h:mm tt', new Date(2026, 0, 1, 12, 5)), '12:05 PM')
assert.equal(time('tt h:mm', D, { am: 'a.m.', pm: 'p.m.' }), 'p.m. 5:30', 'the viewer\'s own markers')

// Text between single quotes is written as it is; letters inside it are not fields.
assert.equal(date("d 'de' MMMM 'de' yyyy"), '14 de November de 2026')
assert.equal(date("yyyy'年'M'月'd'日'"), '2026年11月14日')
assert.equal(time("H 'h' mm"), '17 h 30')
assert.equal(date("'day' d"), 'day 14')

// A worded date without its weekday, without its year, or both: one separator goes with the field.
const long = pieces('dddd, MMMM d, yyyy', 'date')
assert.equal(writeDate(D, without(long, { weekday: false })), 'November 14, 2026')
assert.equal(writeDate(D, without(long, { year: false })), 'Saturday, November 14')
assert.equal(writeDate(D, without(long, { weekday: false, year: false })), 'November 14')
assert.equal(writeDate(D, without(long, { weekday: false, year: false }), { shortNames: true }), 'Nov 14')
assert.equal(writeDate(D, without(long, { year: false }), { shortNames: true }), 'Sat, Nov 14')
const dayFirst = pieces('dddd, d MMMM yyyy', 'date')
assert.equal(writeDate(D, without(dayFirst, { weekday: false, year: false })), '14 November')
assert.equal(writeDate(D, without(dayFirst, { year: false })), 'Saturday, 14 November')
// A unit word after a field belongs to the field.
assert.equal(writeDate(D, without(pieces("d MMMM yyyy 'г.'", 'date'), { year: false })), '14 November')
assert.equal(writeDate(D, without(pieces("yyyy'年'M'月'd'日' dddd", 'date'), { year: false })), '11月14日 Saturday')
assert.equal(writeDate(D, without(pieces("yyyy'年'M'月'd'日' dddd", 'date'), { weekday: false, year: false })), '11月14日')
// A long date set to numbers (a viewer may): still a date.
assert.equal(writeDate(D, without(pieces('yyyy-MM-dd', 'date'), { year: false })), '11-14')
// Nothing to leave out: unchanged.
assert.equal(writeDate(D, without(pieces('d MMMM', 'date'), { weekday: false, year: false })), '14 November')

// What Windows holds, as `reg query "HKCU\Control Panel\International"` prints it.
const REG = `
HKEY_CURRENT_USER\\Control Panel\\International
    Locale    REG_SZ    00000409
    LocaleName    REG_SZ    en-US
    s1159    REG_SZ    AM
    s2359    REG_SZ    PM
    sLongDate    REG_SZ    dddd, MMMM d, yyyy
    sShortDate    REG_SZ    yyyy-MM-dd
    sTimeFormat    REG_SZ    HH:mm:ss
    sShortTime    REG_SZ    HH:mm
    iFirstDayOfWeek    REG_SZ    0
`
assert.deepEqual(fromRegQuery(REG), { am: 'AM', pm: 'PM', longDate: 'dddd, MMMM d, yyyy', shortDate: 'yyyy-MM-dd', shortTime: 'HH:mm' })
assert.deepEqual(fromRegQuery(REG.replace(/\n/g, '\r\n')), fromRegQuery(REG), 'Windows line ends')
assert.deepEqual(fromRegQuery(''), {})
assert.deepEqual(fromRegQuery('ERROR: The system was unable to find the specified registry key or value.'), {})

// Checked before use: a pattern that cannot write a whole date or time is left out.
const p = readPatterns(fromRegQuery(REG))
assert.ok(p.shortDate && p.longDate && p.time)
assert.equal(writeDate(D, p.shortDate), '2026-11-14')
assert.equal(writeTime(D, p.time, p), '17:30')
assert.equal(readPatterns(null), null)
assert.equal(readPatterns({}), null)
assert.equal(readPatterns({ shortDate: '', longDate: '   ', shortTime: null }), null)
assert.equal(readPatterns({ shortDate: 'yyyy' }), null, 'a year alone is no date')
assert.equal(readPatterns({ shortTime: 'tt' }), null, 'a marker alone is no time')
const partly = readPatterns({ shortDate: 'yyyy-MM-dd', shortTime: 'nonsense' })
assert.ok(partly.shortDate)
assert.equal(partly.longDate, null)
assert.equal(partly.time, null)
assert.equal(partly.am, 'AM')

console.log('windowsPatterns selftest: ok')
