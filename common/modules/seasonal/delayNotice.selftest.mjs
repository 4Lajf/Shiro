// The poster's delay banner (delayNoticeCore.js): the AniSchedule feed states delays only for the English dub, so a sub viewer must not
// see a dub's delay (seen 2026-11-06: the banner read the dub schedule first for everyone); a dub viewer sees it; the sub schedule's own
// delay fields, when present, show to everyone.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { delayNoticeFrom, matchDelayInList, breakNoticeFrom, syoboiBreaks } from './delayNoticeCore.js'

const NOW = Date.parse('2026-11-06T12:00:00Z')
const entry = (id, ep, extra) => ({ media: { media: { id } }, episodeNumber: ep, ...extra })
const dubDelayed = [entry(100, 5, { delayedFrom: '2026-11-01T00:00:00Z', delayedUntil: '2026-11-20T00:00:00Z' })]
const dubSuspended = [entry(200, 3, { delayedIndefinitely: true })]

// A sub viewer: the dub's delay is not this show's delay.
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 100, episode: 5, now: NOW }), null)
assert.equal(delayNoticeFrom({ dubLists: dubSuspended, mediaId: 200, episode: 3, now: NOW }), null)
assert.equal(delayNoticeFrom({ dubLists: dubSuspended, mediaId: 200, episode: 3, airingAtInfo: { delayedIndefinitely: true }, now: NOW }), null)

// A dub viewer: the dub's delay is shown.
const d = delayNoticeFrom({ dubLists: dubDelayed, mediaId: 100, episode: 5, dub: true, now: NOW })
assert.equal(d.source, 'dub')
assert.equal(d.indefinite, false)
// The episode, the date, a countdown while it is ahead (owner 2026-11-08, R92: "concrete dates on everything ... time only given in
// dates and counting down"). A dub with no date at all: no banner, never "on hold".
assert.equal(d.label, `Ep 5 dub · ${new Date('2026-11-20T00:00:00Z').toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · in 13d 12h`)
assert.equal(delayNoticeFrom({ dubLists: dubSuspended, mediaId: 200, episode: 3, dub: true, now: NOW }), null, 'no date anywhere')
assert.equal(delayNoticeFrom({ dubLists: [entry(200, 3, { delayedIndefinitely: true, delayedFrom: '2026-10-30T00:00:00Z' })], mediaId: 200, episode: 3, dub: true, now: NOW }).label, `Ep 3 dub · due ${new Date('2026-10-30T00:00:00Z').toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`)
assert.equal(delayNoticeFrom({ airingAtInfo: { delayedIndefinitely: true }, mediaId: 1, episode: 2, dub: true, now: NOW }), null)

// A delay window that ended, another episode, another show: nothing.
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 100, episode: 5, dub: true, now: Date.parse('2026-11-21T00:00:00Z') }), null)
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 100, episode: 6, dub: true, now: NOW }), null)
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 101, episode: 5, dub: true, now: NOW }), null)

// The sub schedule's own delay fields, if a feed ever carries them, show to every viewer.
const subDelayed = [entry(300, 1, { delayedFrom: '2026-11-05T00:00:00Z', delayedUntil: '2026-11-07T00:00:00Z' })]
assert.equal(delayNoticeFrom({ subLists: subDelayed, mediaId: 300, episode: 1, now: NOW }).source, 'sub')
assert.equal(matchDelayInList(subDelayed, 300, 1, 'sub', NOW).source, 'sub')

// Broadcast breaks, for every viewer (measured 2026-11-07, docs/episode-delays-research-2026-11-07.md). AniList times are unix seconds.
const s = (iso) => Date.parse(iso) / 1000
const weeklyNodes = (first, eps, skipAfter = null) => {
  const out = []
  let at = Date.parse(first)
  for (let ep = 1; ep <= eps; ep++) {
    out.push({ episode: ep, airingAt: at / 1000 })
    at += (ep === skipAfter ? 14 : 7) * 86400000
  }
  return out
}
const NOV7 = Date.parse('2026-11-07T01:45:00Z')
// Ao no Hako Season 2: ep 4 on 10/25 07:30Z, ep 5 moved to 11/08 (Syoboi: "!11/1は放送休止"). A sub viewer sees it.
const aoNoHako = { airingSchedule: { nodes: weeklyNodes('2026-10-04T07:30:00Z', 8, 4) }, nextAiringEpisode: { episode: 5, airingAt: s('2026-11-08T07:30:00Z') } }
const ao = delayNoticeFrom({ media: aoNoHako, mediaId: 189123, episode: 5, now: NOV7 })
assert.equal(ao.source, 'broadcast')
assert.equal(ao.via, 'anilist')
assert.equal(ao.episode, 5)
assert.equal(ao.until.toISOString(), '2026-11-08T07:30:00.000Z')
// The episode, the day it airs instead and a countdown to it (owner 2026-11-08, R92).
assert.equal(ao.label, `Ep 5 · ${ao.until.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · in 1d 5h`)
// The week before the skipped slot it already shows (6 h after ep 4 aired), and not once ep 5 aired.
assert.equal(breakNoticeFrom({ nodes: aoNoHako.airingSchedule.nodes, now: Date.parse('2026-10-25T14:00:00Z') })?.episode, 5)
assert.equal(breakNoticeFrom({ nodes: aoNoHako.airingSchedule.nodes, now: Date.parse('2026-10-25T09:00:00Z') }), null, 'not in the 6 h after ep 4')
assert.equal(breakNoticeFrom({ nodes: aoNoHako.airingSchedule.nodes, now: Date.parse('2026-11-08T08:00:00Z') }), null)
// A weekly show on schedule: nothing. A show that is not weekly (daily shorts): nothing.
assert.equal(breakNoticeFrom({ nodes: weeklyNodes('2026-10-04T07:30:00Z', 8), now: NOV7 }), null)
assert.equal(breakNoticeFrom({ nodes: [1, 2, 3, 4, 5].map((ep) => ({ episode: ep, airingAt: s('2026-11-01T00:00:00Z') + ep * 86400 * (ep === 4 ? 9 : 1) })), now: NOV7 }), null)
// The break beats a dub delay for a dub viewer too: the dub follows the broadcast.
assert.equal(delayNoticeFrom({ media: aoNoHako, dubLists: [entry(189123, 5, { delayedFrom: '2026-11-01T08:00:00Z', delayedUntil: '2026-11-08T08:00:00Z' })], mediaId: 189123, episode: 5, dub: true, now: NOV7 }).source, 'broadcast')

// Pop Pap Polters: AniList still lists ep 5 on 11/01 10:00 JST, Syoboi's first-run channel (TV Asahi, ChID 6) says no broadcast on
// 11/1 and ep 5 airs 11/08; another channel's own break (11/8 on ChID 240) is not this show's first run.
const jstMs = (d) => Date.parse(`${d}+09:00`)
const popPapNodes = weeklyNodes('2026-10-04T01:00:00Z', 9)
const popPapSyoboi = [
  ...[['2026-10-04T10:00:00', 1], ['2026-10-11T10:00:00', 2], ['2026-10-18T10:00:00', 3]].map(([d, c]) => ({ chId: 6, st: jstMs(d), count: c, comment: '' })),
  { chId: 6, st: jstMs('2026-10-25T10:00:00'), count: 4, comment: '!11/1は放送休止' },
  ...[['2026-11-08T10:00:00', 5], ['2026-11-15T10:00:00', 6]].map(([d, c]) => ({ chId: 6, st: jstMs(d), count: c, comment: '' })),
  ...[['2026-10-11T08:35:00', 1], ['2026-10-18T08:35:00', 2], ['2026-10-25T08:35:00', 3]].map(([d, c]) => ({ chId: 240, st: jstMs(d), count: c, comment: '' })),
  { chId: 240, st: jstMs('2026-11-01T08:35:00'), count: 4, comment: '!11/8は放送休止' }
]
assert.equal(breakNoticeFrom({ nodes: popPapNodes, now: NOV7 }), null, 'AniList alone does not see it')
const pp = breakNoticeFrom({ nodes: popPapNodes, syoboi: popPapSyoboi, now: NOV7 })
assert.equal(pp.via, 'syoboi')
assert.equal(pp.episode, 5)
assert.match(pp.label, /^Ep 5 · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)
assert.equal(pp.until.getTime(), jstMs('2026-11-08T10:00:00'))
assert.deepEqual([...syoboiBreaks(popPapSyoboi).days], ['11/1'], 'only the first-run channel\'s breaks')
// "!11/1、11/8は放送休止" names two days; a recap in the weekly slot (no episode number) is a break day too.
assert.deepEqual([...syoboiBreaks([{ chId: 1, st: jstMs('2026-10-25T10:00:00'), count: 4, comment: '!11/1、11/8は放送休止' }]).days], ['11/1', '11/8'])
assert.deepEqual([...syoboiBreaks([
  { chId: 1, st: jstMs('2026-10-26T23:00:00'), count: 4 }, { chId: 1, st: jstMs('2026-11-02T23:00:00'), count: null, comment: 'https://x.com/x' },
  { chId: 1, st: jstMs('2026-11-09T23:00:00'), count: 5 }
]).days], ['11/2'])
// A special beside a normal week is no break (Odekake Kozame S2: an unnumbered programme 11/07, #90 11/01, #91 11/08), nor is a comment's
// day on which the episode still airs.
assert.equal(syoboiBreaks([
  { chId: 1, st: jstMs('2026-11-01T07:05:00'), count: 90 }, { chId: 1, st: jstMs('2026-11-07T07:00:00'), count: null },
  { chId: 1, st: jstMs('2026-11-08T07:05:00'), count: 91 }
]).days.size, 0)
assert.equal(syoboiBreaks([
  { chId: 1, st: jstMs('2026-10-31T23:00:00'), count: 18, comment: '!11/7は放送休止' }, { chId: 1, st: jstMs('2026-11-07T23:00:00'), count: 19 }
]).days.size, 0)
// Tensei Goblin (2026-11-07): Syoboi #6 11/02, #7 11/16; AniList still says ep 7 on 11/09.
const goblinNodes = weeklyNodes('2026-09-28T13:00:00Z', 9)
const goblinSyoboi = [4, 5, 6].map((c, i) => ({ chId: 6, st: jstMs(`2026-10-${19 + 7 * i}T22:30:00`.replace('10-33', '11-02')), count: c, comment: '' }))
  .concat([{ chId: 6, st: jstMs('2026-11-16T22:30:00'), count: 7, comment: '' }])
const gb = breakNoticeFrom({ nodes: goblinNodes, syoboi: goblinSyoboi, now: NOV7 })
assert.equal(gb.episode, 7)
assert.match(gb.label, /^Ep 7 · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)
assert.equal(gb.until.getTime(), jstMs('2026-11-16T22:30:00'))

// Detective Conan (2026-11-07): NTV (ChID 4) airs #1218 10/31 and #1219 11/07 18:00; ABEMA's catch-up channel (ChID 281) lists more
// numbered programmes, two weeks later, and says "11/7は放送休止" for itself. The first-run channel is NTV: no break.
const conanSyoboi = [
  { chId: 4, st: jstMs('2026-10-31T18:00:00'), count: 1218, comment: '' }, { chId: 4, st: jstMs('2026-11-07T18:00:00'), count: 1219, comment: '' },
  { chId: 4, st: jstMs('2026-11-14T18:00:00'), count: 1220, comment: '' },
  { chId: 281, st: jstMs('2026-10-24T22:30:00'), count: 1216, comment: '' }, { chId: 281, st: jstMs('2026-10-31T22:30:00'), count: 1217, comment: '!11/7は放送休止' },
  { chId: 281, st: jstMs('2026-11-14T22:30:00'), count: 1218, comment: '' }, { chId: 281, st: jstMs('2026-11-21T22:30:00'), count: 1219, comment: '' },
  { chId: 281, st: jstMs('2026-11-07T15:55:00'), count: 219, comment: '' }, { chId: 281, st: jstMs('2026-11-14T18:30:00'), count: 303, comment: '' }
]
const conanNodes = weeklyNodes('2025-06-07T09:00:00Z', 25).map((n) => ({ ...n, episode: n.episode + 1066 }))
assert.equal(breakNoticeFrom({ nodes: conanNodes, nextAiringEpisode: { episode: 1219, airingAt: s('2026-11-07T09:00:00Z') }, syoboi: conanSyoboi, now: Date.parse('2026-11-07T08:56:00Z') }), null)
assert.equal(syoboiBreaks(conanSyoboi).days.size, 0)
// Koupen-chan (2026-11-07): AniList returns only its oldest 25 air times (eps 53-77) and says ep 84 on 11/08; Syoboi: no broadcast
// 11/1 on TV Asahi, the next episode 11/08. No episode number is known for sure, so the banner names the day only.
const koupenNodes = weeklyNodes('2025-05-11T23:00:00Z', 25).map((n) => ({ ...n, episode: n.episode + 52 }))
const koupenSyoboi = [
  { chId: 6, st: jstMs('2026-10-18T08:00:00'), count: 81, comment: '' }, { chId: 6, st: jstMs('2026-10-25T08:00:00'), count: 82, comment: '!11/1は放送休止' },
  { chId: 6, st: jstMs('2026-11-08T08:00:00'), count: 83, comment: '' }, { chId: 6, st: jstMs('2026-11-15T08:00:00'), count: 84, comment: '' },
  { chId: 240, st: jstMs('2026-10-25T08:30:00'), count: 82, comment: '!11/1は放送休止' }, { chId: 240, st: jstMs('2026-11-08T08:30:00'), count: 83, comment: '' }
]
const kp = breakNoticeFrom({ nodes: koupenNodes, nextAiringEpisode: { episode: 84, airingAt: s('2026-11-07T23:00:00Z') }, syoboi: koupenSyoboi, now: Date.parse('2026-11-07T08:56:00Z') })
assert.equal(kp.via, 'syoboi')
assert.equal(kp.episode, 0)
assert.equal(kp.until.getTime(), jstMs('2026-11-08T08:00:00'))
assert.match(kp.label, /^Next ep · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)
// Once the next episode aired, nothing.
assert.equal(breakNoticeFrom({ nodes: koupenNodes, syoboi: koupenSyoboi, now: jstMs('2026-11-08T09:00:00') }), null)

// Delayed more than a week (owner 2026-11-07: "What if a show is delayed more than a week"). Syoboi's first run airs #6 10/26 and #7
// 11/16, three weeks apart; AniList still lists #7 on 11/02. "Ep 7 · Mon, Nov 16 · in …", also once the first skipped week is over.
const longSyoboi = [['2026-10-12T22:00:00', 4], ['2026-10-19T22:00:00', 5], ['2026-10-26T22:00:00', 6], ['2026-11-16T22:00:00', 7], ['2026-11-23T22:00:00', 8]]
  .map(([d, c]) => ({ chId: 6, st: jstMs(d), count: c, comment: '' }))
assert.deepEqual([...syoboiBreaks(longSyoboi).days], ['11/2', '11/9'])
const longNodes = weeklyNodes('2026-09-21T13:00:00Z', 10)
for (const at of [NOV7, jstMs('2026-11-12T12:00:00')]) {
  const lg = breakNoticeFrom({ nodes: longNodes, syoboi: longSyoboi, now: at })
  assert.equal(lg?.episode, 7)
  assert.match(lg.label, /^Ep 7 · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)
}
assert.equal(breakNoticeFrom({ nodes: longNodes, syoboi: longSyoboi, now: jstMs('2026-11-16T23:00:00') }), null)
// The same from Syoboi alone (AniList's 25 times end long ago): counted from the first missed slot, not the last.
const oldNodes = weeklyNodes('2025-01-05T13:00:00Z', 25)
assert.match(breakNoticeFrom({ nodes: oldNodes, syoboi: longSyoboi, now: jstMs('2026-11-12T12:00:00') })?.label, /^Next ep · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)
// AniList alone: ep 7 three weeks after ep 6.
const lateNodes = weeklyNodes('2026-09-21T13:00:00Z', 6).concat([{ episode: 7, airingAt: s('2026-11-16T13:00:00Z') }])
assert.match(breakNoticeFrom({ nodes: lateNodes, nextAiringEpisode: { episode: 7, airingAt: s('2026-11-16T13:00:00Z') }, now: NOV7 })?.label, /^Ep 7 · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)
// Over eight weeks between two episodes is a planned split, not a delay; very long waits read in months.
assert.equal(syoboiBreaks([{ chId: 1, st: jstMs('2026-09-01T22:00:00'), count: 12 }, { chId: 1, st: jstMs('2026-11-10T22:00:00'), count: 13 }]).days.size, 0)

// A stopped show with no next date, or AniList's hiatus: the banner still shows, with the date the next episode was due (owner
// 2026-11-08: "actually still show banner to not make user miunderstand that episode iwll come"; R92: no status words).
const { usualSubWaitFrom, unannouncedNoticeFrom } = await import('./delayNoticeCore.js')
const dayOf = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const stopped = (lastIso, extra = {}) => ({ status: 'RELEASING', episodes: 12, nextAiringEpisode: null, airingSchedule: { nodes: weeklyNodes(lastIso, 6).map((n) => ({ ...n, airingAt: n.airingAt - 5 * 7 * 86400 })) }, ...extra })
assert.equal(delayNoticeFrom({ media: stopped('2026-10-28T13:00:00Z'), mediaId: 1, now: NOV7 })?.label, `Ep 7 · due ${dayOf('2026-11-04T13:00:00Z')}`)
assert.equal(delayNoticeFrom({ media: stopped('2026-08-01T13:00:00Z', { status: 'HIATUS' }), mediaId: 1, now: NOV7 })?.label, `Ep 7 · due ${dayOf('2026-08-08T13:00:00Z')}`)
assert.equal(unannouncedNoticeFrom({ media: { status: 'HIATUS', episodes: null, nextAiringEpisode: null, airingSchedule: { nodes: [] } }, now: NOV7 }), null, 'no date at all')
// Not proven: the slot passed under 8 days ago, over 60 days ago, the episode count unknown or reached, a next date known, finished,
// AniList's list cut at 25 times.
assert.equal(unannouncedNoticeFrom({ media: stopped('2026-11-02T13:00:00Z'), now: NOV7 }), null)
assert.equal(unannouncedNoticeFrom({ media: stopped('2026-08-01T13:00:00Z'), now: NOV7 }), null)
assert.equal(unannouncedNoticeFrom({ media: stopped('2026-10-28T13:00:00Z', { episodes: null }), now: NOV7 }), null)
assert.equal(unannouncedNoticeFrom({ media: stopped('2026-10-28T13:00:00Z', { episodes: 6 }), now: NOV7 }), null)
assert.equal(unannouncedNoticeFrom({ media: stopped('2026-10-28T13:00:00Z', { nextAiringEpisode: { episode: 7, airingAt: s('2026-11-11T13:00:00Z') } }), now: NOV7 }), null)
assert.equal(unannouncedNoticeFrom({ media: stopped('2026-10-28T13:00:00Z', { status: 'FINISHED' }), now: NOV7 }), null)
assert.equal(unannouncedNoticeFrom({ media: { ...stopped('2026-10-28T13:00:00Z'), airingSchedule: { nodes: weeklyNodes('2026-04-28T13:00:00Z', 25) } }, now: NOV7 }), null)
// Syoboi decides when known: its first run's last episode 9 days ago and none ahead (a long runner, count unknown).
const syStop = [['2026-10-15T22:00:00', 40], ['2026-10-22T22:00:00', 41], ['2026-10-29T22:00:00', 42]].map(([d, c]) => ({ chId: 6, st: jstMs(d), count: c, comment: '' }))
const longRunner = { status: 'RELEASING', episodes: null, nextAiringEpisode: null, airingSchedule: { nodes: weeklyNodes('2025-01-05T13:00:00Z', 25) } }
assert.equal(unannouncedNoticeFrom({ media: longRunner, syoboi: syStop, now: NOV7 })?.label, `Ep 43 · due ${dayOf(new Date(jstMs('2026-11-05T22:00:00')).toISOString())}`)
assert.equal(unannouncedNoticeFrom({ media: longRunner, syoboi: [...syStop, { chId: 6, st: jstMs('2026-11-19T22:00:00'), count: 43, comment: '' }], now: NOV7 }), null)
// Postponed by months with a date: the date and the countdown.
const postponed = weeklyNodes('2026-08-03T13:00:00Z', 8).concat([{ episode: 9, airingAt: s('2027-01-04T13:00:00Z') }])
assert.match(breakNoticeFrom({ nodes: postponed, nextAiringEpisode: { episode: 9, airingAt: s('2027-01-04T13:00:00Z') }, now: NOV7 })?.label, /^Ep 9 · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)

// The poster passes the viewer's dub preference, the AniList entry and the show's Syoboi programmes.
const card = fs.readFileSync(new URL('../../routes/seasonal/components/MissedPosterCard.svelte', import.meta.url), 'utf8')
assert.match(card, /resolveDelayNotice\(media\?\.id, card\?\.nextEpisode, card\.airingAtInfo, \{ dub: !!settings\.value\?\.preferDubs, media \}\)/)

// Syoboi's ProgLookup XML (shape of TID 8075, 2026-11-07) and the request url, in Japan time.
const { countdownLabel, dateLabel } = await import('./delayNoticeCore.js')
assert.deepEqual([0.1, 0.5, 5.2, 26, 51.5].map((h) => countdownLabel(h * 3600000)), ['in 6m', 'in 30m', 'in 5h 12m', 'in 1d 2h', 'in 2d 3h'])
assert.match(dateLabel('Ep 5', Date.parse('2026-11-08T07:30:00Z'), NOV7), /^Ep 5 · \w{3}, \w{3} \d{1,2} · in 1d 5h$/)
assert.match(dateLabel('Ep 5', Date.parse('2026-11-01T07:30:00Z'), NOV7), /^Ep 5 · \w{3}, \w{3} \d{1,2}$/, 'a past date: no countdown')
const { parseSyoboiPrograms, syoboiProgramsUrl } = await import('./syoboiPrograms.js')
const xml = '<?xml version="1.0" encoding="UTF-8"?><ProgLookupResponse><ProgItems>' +
  '<ProgItem id="1"><TID>8075</TID><StTime>2026-10-25 10:00:00</StTime><Count>4</Count><ChID>6</ChID><ProgComment>!11/1は放送休止</ProgComment><Deleted>0</Deleted></ProgItem>' +
  '<ProgItem id="2"><TID>8075</TID><StTime>2026-11-01 10:00:00</StTime><Count></Count><ChID>178</ChID><ProgComment>a &amp; b</ProgComment><Deleted>0</Deleted></ProgItem>' +
  '<ProgItem id="3"><TID>8075</TID><StTime>2026-11-08 10:00:00</StTime><Count>5</Count><ChID>6</ChID><ProgComment></ProgComment><Deleted>1</Deleted></ProgItem>' +
  '</ProgItems><Result><Code>200</Code><Message></Message></Result></ProgLookupResponse>'
const progs = parseSyoboiPrograms(xml)
assert.equal(progs.length, 2, 'a deleted programme is left out')
assert.deepEqual(progs[0], { tid: 8075, chId: 6, st: Date.parse('2026-10-25T01:00:00Z'), count: 4, comment: '!11/1は放送休止' })
assert.equal(progs[1].count, null)
assert.equal(progs[1].comment, 'a & b')
assert.equal(parseSyoboiPrograms('<html>busy</html>'), null)
assert.equal(syoboiProgramsUrl([8075, '7442', 8075, 'x'], Date.parse('2026-10-31T00:00:00Z'), Date.parse('2026-11-21T00:00:00Z')),
  'https://cal.syoboi.jp/db.php?Command=ProgLookup&TID=7442,8075&Range=20261031_090000-20261121_090000')
assert.equal(syoboiProgramsUrl([], 0, 1), null)
// The main process reads it (no CORS in the renderer); the web build has none; the poster asks for its show's programmes.
const root = new URL('../../../', import.meta.url)
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8')
assert.match(read('electron/src/main/util.js'), /ipcMain\.handle\('common:syoboiPrograms'/)
// Syoboi blocks an address for hours when asked too often: its retry-after is honoured, a failure waits 30 minutes, the window starts on the hour.
assert.match(read('electron/src/main/util.js'), /if \(Date\.now\(\) < syoboiBlockedUntil\) return null/)
assert.match(read('common/modules/seasonal/syoboi.js'), /const now = Math\.floor\(Date\.now\(\) \/ HOUR\) \* HOUR/)
assert.match(read('common/modules/seasonal/syoboi.js'), /asked\.set\(id, Date\.now\(\) - REFRESH \+ 30 \* 60 \* 1000\)/)
assert.match(read('electron/src/preload/preload.js'), /syoboiPrograms: \(tids, fromMs, toMs\) => ipcRenderer\.invoke\('common:syoboiPrograms', tids, fromMs, toMs\)/)
assert.match(read('common/modules/bridge.js'), /syoboiPrograms: async \(\) => null/)
assert.match(card, /requestSyoboi\(media\)/)
assert.match(read('common/modules/seasonal/delayNotice.js'), /syoboi: mediaId != null \? syoboiByMedia\.value\?\.\[mediaId\]/)

// Subs late, from the index's release history (answer.arrivals: first upload overall and per group, and when the index judged).
const { lateSubNoticeFrom, STEADY_GROUPS } = await import('./delayNoticeCore.js')
assert.ok(STEADY_GROUPS.includes('SubsPlease') && !STEADY_GROUPS.includes('Yameii') && !STEADY_GROUPS.includes('Judas'))
const H = 3600000
const weekEps = (firstIso, n, lagHours, { group = 'Erai-raws', judgedAfter = 24 } = {}) => Array.from({ length: n }, (_, i) => {
  const airedAt = Date.parse(firstIso) + i * 7 * 86400000
  const lag = Array.isArray(lagHours) ? lagHours[i] : lagHours
  const first = lag == null ? null : new Date(airedAt + lag * H).toISOString()
  return { episode: i + 1, airedAt, arrivals: { at: new Date(airedAt + (lag ?? judgedAfter) * H + H).toISOString(), first, byGroup: first ? { [group]: first } : {} } }
})
// A steady group (Erai-raws ~1.5 h after broadcast) and nothing for episode 5 at 30 h, the index looked at 30 h: late by 28.5 h.
const me = weekEps('2026-09-26T15:00:00Z', 5, [1.5, 1.4, 1.6, 1.5, null], { judgedAfter: 29 })
const meNow = me[4].airedAt + 30 * H
const late = lateSubNoticeFrom({ episodes: me, now: meNow })
assert.equal(late.episode, 5)
assert.equal(late.label, `Ep 5 subs · due ${new Date(me[4].airedAt + 1.5 * H).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`, 'when they were due')
assert.equal(late.via, 'steady')
// One earlier episode is enough for a steady group; none is not.
assert.equal(lateSubNoticeFrom({ episodes: me.slice(3), now: meNow })?.via, 'steady')
assert.equal(lateSubNoticeFrom({ episodes: me.slice(4), now: meNow }), null)
// Before due + 6 h, not judged after it, or the release came: nothing.
assert.equal(lateSubNoticeFrom({ episodes: me, now: me[4].airedAt + 7 * H }), null)
assert.equal(lateSubNoticeFrom({ episodes: weekEps('2026-09-26T15:00:00Z', 5, [1.5, 1.4, 1.6, 1.5, null], { judgedAfter: 3 }), now: meNow }), null, 'judged at 4 h: says nothing about 30 h')
assert.equal(lateSubNoticeFrom({ episodes: weekEps('2026-09-26T15:00:00Z', 5, [1.5, 1.4, 1.6, 1.5, 20]), now: meNow }), null)
// An episode file read before this field existed (no arrivals): unknown, nothing.
assert.equal(lateSubNoticeFrom({ episodes: [...me.slice(0, 4), { ...me[4], arrivals: null }], now: meNow }), null)
// A stream that ran ahead of TV once (Tokyo Revengers ep 1, 9.5 h early) is not the usual: ep 2 on time at +0.5 h is not late.
const tr = weekEps('2026-10-01T15:00:00Z', 2, [-9.5, 0.5], { group: 'ToonsHub' })
assert.equal(lateSubNoticeFrom({ episodes: tr, now: tr[1].airedAt + 20 * H }), null)
// The previous episode came from a steady group only after two days (Spare Me S3 ep 2, Gecko 304 h): no stream time known, and with
// one earlier episode the show's own usual is unknown too: nothing.
const sm = weekEps('2026-09-26T02:00:00Z', 3, [304, 300, null], { group: 'Gecko', judgedAfter: 100 })
assert.equal(lateSubNoticeFrom({ episodes: sm.slice(1), now: sm[2].airedAt + 100 * H }), null)
// Groups not steady (Judas wanders by hours): one earlier episode says nothing.
assert.equal(lateSubNoticeFrom({ episodes: weekEps('2026-09-26T15:00:00Z', 2, [2.5, null], { group: 'Judas', judgedAfter: 40 }), now: Date.parse('2026-10-05T00:00:00Z') }), null)
// Subs that naturally come later: a group that always takes 14 days (Yameii, median 336.6 h in the research) is not late at day 10;
// it is at day 30 with nothing (the show's own usual, three or more earlier episodes).
const ya = weekEps('2026-08-01T15:00:00Z', 7, [336, 337, 335, 336, 338, 336, null], { group: 'Yameii', judgedAfter: 24 * 30 })
assert.equal(lateSubNoticeFrom({ episodes: ya, group: 'Yameii', now: ya[6].airedAt + 10 * 24 * H }), null)
const yaLate = lateSubNoticeFrom({ episodes: ya, group: 'Yameii', now: ya[6].airedAt + 31 * 24 * H })
assert.equal(yaLate?.via, 'group')
assert.equal(yaLate?.label, `Ep 7 subs · due ${new Date(ya[6].airedAt + 336 * H).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`)
// The viewer follows a steady group that is late while another group already released: late for this viewer, by its own time.
const two = weekEps('2026-09-26T15:00:00Z', 5, [2, 2, 2, 2, null], { group: 'SubsPlease', judgedAfter: 29 })
two[4].arrivals.first = new Date(two[4].airedAt + 1 * H).toISOString()
two[4].arrivals.byGroup = { ToonsHub: two[4].arrivals.first }
assert.equal(lateSubNoticeFrom({ episodes: two, group: 'SubsPlease', now: two[4].airedAt + 30 * H })?.label, `Ep 5 subs · due ${new Date(two[4].airedAt + 2 * H).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`)
// ...and for a viewer with no group, another group's release means the subs are out.
assert.equal(lateSubNoticeFrom({ episodes: two, now: two[4].airedAt + 30 * H }), null)
// Order: a break wins; a dub viewer never sees late subs.
assert.equal(delayNoticeFrom({ mediaId: 1, arrivals: me, now: meNow })?.label, late.label)
assert.equal(delayNoticeFrom({ mediaId: 1, arrivals: me, now: meNow, dub: true }), null)
// Wiring: the poster asks for its show's history; delayNotice passes it with the viewer's group; two episodes are enough to read.
assert.match(card, /requestArrivals\(media\)/)
assert.match(read('common/modules/seasonal/delayNotice.js'), /arrivals: mediaId != null \? arrivalsByMedia\.value\?\.\[mediaId\]/)
assert.match(read('common/modules/seasonal/delayNotice.js'), /lastGroupFor\(mediaId\)\?\.group/)
assert.match(read('common/modules/seasonal/lateSubs.js'), /if \(eps\.length < 2\) return/)

// "Usually out 2 days after airing" (owner 2026-11-07), as a countdown (R92): a group that always takes two weeks, newest episode 3 days old with
// nothing yet: the countdown line gets the usual wait. A fast show, or once the release came: nothing.
const wait = usualSubWaitFrom({ episodes: ya, group: 'Yameii', now: ya[6].airedAt + 3 * 24 * H })
assert.deepEqual(wait && { episode: wait.episode, dueMs: wait.dueMs }, { episode: 7, dueMs: ya[6].airedAt + 336 * H })
assert.equal(usualSubWaitFrom({ episodes: me, now: me[4].airedAt + 3 * H }), null)
assert.equal(usualSubWaitFrom({ episodes: weekEps('2026-08-01T15:00:00Z', 5, [40, 38, 41, 39, 40]), now: Date.parse('2026-09-01T00:00:00Z') }), null)
assert.equal(usualSubWaitFrom({ episodes: weekEps('2026-08-01T15:00:00Z', 5, [40, 38, 41, 39, null]), now: Date.parse('2026-08-30T00:00:00Z') })?.dueMs, Date.parse('2026-08-29T15:00:00Z') + 40 * H)
// The poster swaps "out for 3h" for it, for a sub viewer, on the episode it names, and not under a banner.
assert.match(card, /resolveSubWait\(media\?\.id, \{ dub: !!settings\.value\?\.preferDubs \}\)/)
assert.match(card, /time: countdown\(\(subWait\.dueMs - Date\.now\(\)\) \/ 1000\), episode: `Episode \$\{subWait\.episode\} subs in`/)
// No "Suspended" status in the countdown line: no date, no line.
assert.match(card, /if \(airingAt\.delayedIndefinitely\) return null/)
// A break moved later than AniList's time: the countdown counts to the banner's day (Tensei Goblin, 2026-11-07).
assert.match(card, /airingInfo = formatLiveCountdown\(\{ \.\.\.card\.airingAtInfo, time: delayNotice\.until \}\)/)
assert.match(read('common/modules/seasonal/delayNotice.js'), /if \(dub \|\| mediaId == null\) return null/)

// AnimeSchedule.net's delays from the release index's list (owner 2026-11-08: "Server serves a list"); rows as the list served them on
// 2026-11-07 23:20Z.
const { scheduledNoticeFrom } = await import('./delayNoticeCore.js')
const NOV8 = Date.parse('2026-11-07T23:30:00Z')
const sched = (air, episode, from, until, extra = {}) => ({ anilistId: 1, route: 'x', title: 'x', air, episode, delayedFrom: from, delayedUntil: until, indefinite: false, ...extra })
const wanmei = [sched('raw', 3, '2026-10-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z')]
const chiikawa = [sched('raw', 384, '2026-10-05T00:00:00.000Z', null), sched('raw', 383, '2026-10-05T00:00:00.000Z', null)]
assert.match(scheduledNoticeFrom({ entries: wanmei, air: 'raw', now: NOV8 }).label, /^Ep 3 · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)
assert.equal(scheduledNoticeFrom({ entries: wanmei, air: 'raw', now: NOV8 }).source, 'broadcast')
assert.equal(scheduledNoticeFrom({ entries: wanmei, air: 'raw', now: NOV8 }).via, 'animeschedule')
assert.equal(scheduledNoticeFrom({ entries: chiikawa, air: 'raw', now: NOV8 }).label, `Ep 383 · due ${dayOf('2026-10-05T00:00:00.000Z')}`, 'no end date: the date it was due')
// The same delay listed under this week's and next week's episode: the earliest whose new date is ahead. Over: nothing.
const aoRows = [sched('sub', 6, '2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z'), sched('sub', 5, '2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z')]
assert.match(scheduledNoticeFrom({ entries: aoRows, air: 'sub', now: NOV8 }).label, /^Ep 5 subs · \w{3}, \w{3} \d{1,2} · in 30m$/)
assert.equal(scheduledNoticeFrom({ entries: aoRows, air: 'sub', now: Date.parse('2026-11-08T01:00:00Z') }), null)
assert.equal(scheduledNoticeFrom({ entries: aoRows, air: 'raw', now: NOV8 }), null, 'another kind')
// More than a week ahead: not yet.
assert.equal(scheduledNoticeFrom({ entries: [sched('raw', 9, '2026-11-20T00:00:00.000Z', '2026-11-27T00:00:00.000Z')], air: 'raw', now: NOV8 }), null)
assert.match(scheduledNoticeFrom({ entries: [sched('dub', 9, '2026-10-24T00:00:00.000Z', '2026-11-23T00:00:00.000Z')], air: 'dub', now: NOV8 }).label, /^Ep 9 dub · \w{3}, \w{3} \d{1,2} · in \d+[dh] \d+[hm]$/)
assert.equal(scheduledNoticeFrom({ entries: [sched('dub', 68, '2026-08-16T00:00:00.000Z', null, { indefinite: true })], air: 'dub', now: NOV8 }).label, `Ep 68 dub · due ${dayOf('2026-08-16T00:00:00.000Z')}`)
// In the poster's order: AniList's own break first; else the TV delay for everyone; the stream's for a sub viewer only; the dub's
// for a dub viewer only.
assert.equal(delayNoticeFrom({ media: aoNoHako, mediaId: 189123, scheduled: [sched('raw', 5, '2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z')], now: NOV7 }).via, 'anilist')
assert.match(delayNoticeFrom({ mediaId: 217628, scheduled: wanmei, now: NOV8 }).label, /^Ep 3 · /)
assert.match(delayNoticeFrom({ mediaId: 217628, scheduled: wanmei, dub: true, now: NOV8 }).label, /^Ep 3 · /, 'TV delays are for everyone')
assert.match(delayNoticeFrom({ mediaId: 1, scheduled: aoRows, now: NOV8 }).label, /^Ep 5 subs · /)
assert.equal(delayNoticeFrom({ mediaId: 1, scheduled: aoRows, dub: true, now: NOV8 }), null)
assert.equal(delayNoticeFrom({ mediaId: 1, scheduled: [sched('dub', 9, '2026-10-24T00:00:00.000Z', '2026-11-23T00:00:00.000Z')], now: NOV8 }), null)
// The list is read from the connected index and grouped by AniList id; the Seasonal page credits AnimeSchedule.net while a banner uses it.
const sdSrc = read('common/modules/seasonal/scheduleDelays.js')
assert.match(sdSrc, /fetch\(`\$\{base\}\/schedule\/delays\.json`/)
assert.match(read('common/modules/seasonal/delayNotice.js'), /scheduled: mediaId != null \? scheduleDelaysByMedia\.value\?\.\[mediaId\]/)
assert.match(read('common/modules/seasonal/delayNotice.js'), /const wants = notice\?\.via === 'animeschedule'/)
assert.match(card, /requestScheduleDelays\(\)/)
assert.match(read('common/routes/seasonal/SeasonalHomePage.svelte'), /\{#if Object\.keys\(\$scheduleCredited\)\.length\}/)
assert.match(read('common/routes/seasonal/SeasonalHomePage.svelte'), /COMMON\.openURI\('https:\/\/animeschedule\.net'\)/)
// No token in the app (the API terms keep tokens out of public code).
assert.doesNotMatch(sdSrc + read('common/modules/seasonal/delayNoticeCore.js'), /Authorization|Bearer/)

// R92 on the core's source: no label text with a status word or a lateness duration (the old wording fails this).
const coreSrc = read('common/modules/seasonal/delayNoticeCore.js').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l)).join('\n')
assert.doesNotMatch(coreSrc, /on hiatus|no date yet|on hold|Delayed indefinitely|Delayed until|\} late|later than usual/)

// R92 beyond the poster (coordinator 2026-11-08: same rule): the dub-schedule screens give dates and countdowns. The old texts fail these.
const episodeList = read('common/modals/details/components/EpisodeList.svelte')
assert.doesNotMatch(episodeList, /'Suspended'|\(\$\{entry\.delayedText \|\| 'Delayed'\}\)/)
assert.match(episodeList, /if \(episode !== entry\.episodeNumber\) return/)
assert.match(episodeList, /return dueAt \? \{ airdate: null, text: `due \$\{dayDate\(dueAt\)\}`/)
assert.match(episodeList, /delayed \? `\$\{dayDate\(airDate\)\} · \$\{since\(airDate\)\}`/)
assert.doesNotMatch(read('common/modals/notification/components/NotificationCard.svelte'), /text: 'Delayed'/)
const animeJs = read('common/modules/anime/anime.js')
assert.doesNotMatch(animeJs, /time: 'Suspended'|`Episode \$\{nodes\[0\]\.episode\} is`/)
assert.match(animeJs, /return \{ delayedIndefinitely: true, time: null, dueAt: dueDateOf\(entry\), episode: episode\(media, variables\) \}/)
assert.doesNotMatch(read('common/modules/anime/animeschedule.js'), /further notice|production has been suspended|has been delayed until/)

// The recent episode files: back from the episode before the newest, ending at the first one with no file.
{
  const { readArrivals } = await import('./delayNoticeCore.js')
  const reader = (files) => {
    const asked = []
    return {
      asked,
      read: async (episode) => {
        asked.push(episode)
        if (files[episode] === 'error') throw new Error('down')
        if (files[episode] === 500) return { ok: false, status: 500, json: async () => { throw new Error('no body') } }
        return files[episode] ? { ok: true, status: 200, json: async () => ({ answer: { arrivals: files[episode] } }) } : { ok: false, status: 404, json: async () => ({}) }
      }
    }
  }
  const eps = [1, 2, 3, 4].map((episode) => ({ episode, airedAt: episode }))
  const arrivalsOf = (out) => out.map((e) => e.arrivals)
  // A show the index hasn't judged: one request.
  let r = reader({})
  assert.deepEqual(arrivalsOf(await readArrivals(eps, r.read)), [null, null, null, null])
  assert.deepEqual(r.asked, [3])
  // Everything there: all read, in the episodes' own order.
  r = reader({ 1: 'a', 2: 'b', 3: 'c', 4: 'd' })
  const whole = await readArrivals(eps, r.read)
  assert.deepEqual(arrivalsOf(whole), ['a', 'b', 'c', 'd'])
  assert.deepEqual(whole.map((e) => e.episode), [1, 2, 3, 4])
  assert.deepEqual(r.asked, [3, 2, 1, 4])
  // The newest not judged yet: the history is still read (lateSubNoticeFrom and usualSubWaitFrom use it).
  r = reader({ 1: 'a', 2: 'b', 3: 'c' })
  assert.deepEqual(arrivalsOf(await readArrivals(eps, r.read)), ['a', 'b', 'c', null])
  // Older episodes from before the index knew the show (Ranma 1/2 3rd Season, 2026-11-09): one miss, and the newest still read.
  r = reader({ 3: 'c', 4: 'd' })
  assert.deepEqual(arrivalsOf(await readArrivals(eps, r.read)), [null, null, 'c', null])
  assert.deepEqual(r.asked, [3, 2], 'a 404 ends the reading')
  // A failure that isn't a 404 says nothing about the others.
  r = reader({ 1: 'a', 2: 'error', 3: 500, 4: 'd' })
  const errors = []
  assert.deepEqual(arrivalsOf(await readArrivals(eps, r.read, (episode) => errors.push(episode))), ['a', null, null, 'd'])
  assert.deepEqual(errors, [2])
}

console.log('delayNotice.selftest: ok')
