// The poster's delay banner (delayNoticeCore.js): the AniSchedule feed states delays only for the English dub, so a sub viewer must not
// see a dub's delay (the banner once read the dub schedule first for everyone); a dub viewer sees it; the sub schedule's own
// delay fields, when present, show to everyone.
import assert from 'node:assert/strict'
import { delayNoticeFrom, matchDelayInList, breakNoticeFrom } from './delayNoticeCore.js'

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
// The episode, the date, a countdown while it is ahead (owner 2026-11-08: "concrete dates on everything ... time only given in
// dates and counting down"). A dub with no date at all: no banner, never "on hold".
assert.equal(d.label, 'Delayed · Episode 5 dub · in 13d 12h')
assert.equal(delayNoticeFrom({ dubLists: dubSuspended, mediaId: 200, episode: 3, dub: true, now: NOW }), null, 'no date anywhere')
assert.equal(delayNoticeFrom({ dubLists: [entry(200, 3, { delayedIndefinitely: true, delayedFrom: '2026-10-30T00:00:00Z' })], mediaId: 200, episode: 3, dub: true, now: NOW }).label, 'Delayed · Episode 3 dub')
assert.equal(delayNoticeFrom({ airingAtInfo: { delayedIndefinitely: true }, mediaId: 1, episode: 2, dub: true, now: NOW }), null)

// A delay window that ended, another episode, another show: nothing.
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 100, episode: 5, dub: true, now: Date.parse('2026-11-21T00:00:00Z') }), null)
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 100, episode: 6, dub: true, now: NOW }), null)
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 101, episode: 5, dub: true, now: NOW }), null)

// The sub schedule's own delay fields, if a feed ever carries them, show to every viewer.
const subDelayed = [entry(300, 1, { delayedFrom: '2026-11-05T00:00:00Z', delayedUntil: '2026-11-07T00:00:00Z' })]
assert.equal(delayNoticeFrom({ subLists: subDelayed, mediaId: 300, episode: 1, now: NOW }).source, 'sub')
assert.equal(matchDelayInList(subDelayed, 300, 1, 'sub', NOW).source, 'sub')

// Broadcast breaks, for every viewer. AniList times are unix seconds.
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
// The episode, the day it airs instead and a countdown to it (owner 2026-11-08).
assert.equal(ao.label, 'Delayed · Episode 5 · in 1d 5h')
// The week before the skipped slot it already shows (6 h after ep 4 aired), and not once ep 5 aired.
assert.equal(breakNoticeFrom({ nodes: aoNoHako.airingSchedule.nodes, now: Date.parse('2026-10-25T14:00:00Z') })?.episode, 5)
assert.equal(breakNoticeFrom({ nodes: aoNoHako.airingSchedule.nodes, now: Date.parse('2026-10-25T09:00:00Z') }), null, 'not in the 6 h after ep 4')
assert.equal(breakNoticeFrom({ nodes: aoNoHako.airingSchedule.nodes, now: Date.parse('2026-11-08T08:00:00Z') }), null)
// A weekly show on schedule: nothing. A show that is not weekly (daily shorts): nothing.
assert.equal(breakNoticeFrom({ nodes: weeklyNodes('2026-10-04T07:30:00Z', 8), now: NOV7 }), null)
assert.equal(breakNoticeFrom({ nodes: [1, 2, 3, 4, 5].map((ep) => ({ episode: ep, airingAt: s('2026-11-01T00:00:00Z') + ep * 86400 * (ep === 4 ? 9 : 1) })), now: NOV7 }), null)
// The break beats a dub delay for a dub viewer too: the dub follows the broadcast.
assert.equal(delayNoticeFrom({ media: aoNoHako, dubLists: [entry(189123, 5, { delayedFrom: '2026-11-01T08:00:00Z', delayedUntil: '2026-11-08T08:00:00Z' })], mediaId: 189123, episode: 5, dub: true, now: NOV7 }).source, 'broadcast')

// AniList alone: ep 7 three weeks after ep 6.
const lateNodes = weeklyNodes('2026-09-21T13:00:00Z', 6).concat([{ episode: 7, airingAt: s('2026-11-16T13:00:00Z') }])
assert.match(breakNoticeFrom({ nodes: lateNodes, nextAiringEpisode: { episode: 7, airingAt: s('2026-11-16T13:00:00Z') }, now: NOV7 })?.label, /^Delayed · Episode 7 · in \d+[dh] \d+[hm]$/)

// A stopped show with no next date, or AniList's hiatus: the banner still shows, with the date the next episode was due (owner
// 2026-11-08: "actually still show banner to not make user miunderstand that episode iwll come"; no status words).
const { unannouncedNoticeFrom } = await import('./delayNoticeCore.js')
const stopped = (lastIso, extra = {}) => ({ status: 'RELEASING', episodes: 12, nextAiringEpisode: null, airingSchedule: { nodes: weeklyNodes(lastIso, 6).map((n) => ({ ...n, airingAt: n.airingAt - 5 * 7 * 86400 })) }, ...extra })
assert.equal(delayNoticeFrom({ media: stopped('2026-10-28T13:00:00Z'), mediaId: 1, now: NOV7 })?.label, 'Delayed · Episode 7')
assert.equal(delayNoticeFrom({ media: stopped('2026-08-01T13:00:00Z', { status: 'HIATUS' }), mediaId: 1, now: NOV7 })?.label, 'Delayed · Episode 7')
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
// Postponed by months with a date: the date and the countdown.
const postponed = weeklyNodes('2026-08-03T13:00:00Z', 8).concat([{ episode: 9, airingAt: s('2027-01-04T13:00:00Z') }])
assert.match(breakNoticeFrom({ nodes: postponed, nextAiringEpisode: { episode: 9, airingAt: s('2027-01-04T13:00:00Z') }, now: NOV7 })?.label, /^Delayed · Episode 9 · in \d+[dh] \d+[hm]$/)

const { countdownLabel, dateLabel } = await import('./delayNoticeCore.js')
assert.deepEqual([0.1, 0.5, 5.2, 26, 51.5].map((h) => countdownLabel(h * 3600000)), ['in 6m', 'in 30m', 'in 5h 12m', 'in 1d 2h', 'in 2d 3h'])
assert.match(dateLabel('Episode 5', Date.parse('2026-11-08T07:30:00Z'), NOV7), /^Delayed · Episode 5 · in 1d 5h$/)
assert.match(dateLabel('Episode 5', Date.parse('2026-11-01T07:30:00Z'), NOV7), /^Delayed · Episode 5$/, 'a past date: no countdown')

// AnimeSchedule.net's delays.
const { scheduledNoticeFrom } = await import('./delayNoticeCore.js')
const NOV8 = Date.parse('2026-11-07T23:30:00Z')
const sched = (air, episode, from, until, extra = {}) => ({ anilistId: 1, route: 'x', title: 'x', air, episode, delayedFrom: from, delayedUntil: until, indefinite: false, ...extra })
const wanmei = [sched('raw', 3, '2026-10-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z')]
const chiikawa = [sched('raw', 384, '2026-10-05T00:00:00.000Z', null), sched('raw', 383, '2026-10-05T00:00:00.000Z', null)]
assert.match(scheduledNoticeFrom({ entries: wanmei, air: 'raw', now: NOV8 }).label, /^Delayed · Episode 3 · in \d+[dh] \d+[hm]$/)
assert.equal(scheduledNoticeFrom({ entries: wanmei, air: 'raw', now: NOV8 }).source, 'broadcast')
assert.equal(scheduledNoticeFrom({ entries: wanmei, air: 'raw', now: NOV8 }).via, 'animeschedule')
assert.equal(scheduledNoticeFrom({ entries: chiikawa, air: 'raw', now: NOV8 }).label, 'Delayed · Episode 383', 'no end date: the date it was due')
// The same delay listed under this week's and next week's episode: the earliest whose new date is ahead. Over: nothing.
const aoRows = [sched('sub', 6, '2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z'), sched('sub', 5, '2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z')]
assert.match(scheduledNoticeFrom({ entries: aoRows, air: 'sub', now: NOV8 }).label, /^Delayed · Episode 5 subs · in 30m$/)
assert.equal(scheduledNoticeFrom({ entries: aoRows, air: 'sub', now: Date.parse('2026-11-08T01:00:00Z') }), null)
assert.equal(scheduledNoticeFrom({ entries: aoRows, air: 'raw', now: NOV8 }), null, 'another kind')
// More than a week ahead: not yet.
assert.equal(scheduledNoticeFrom({ entries: [sched('raw', 9, '2026-11-20T00:00:00.000Z', '2026-11-27T00:00:00.000Z')], air: 'raw', now: NOV8 }), null)
assert.match(scheduledNoticeFrom({ entries: [sched('dub', 9, '2026-10-24T00:00:00.000Z', '2026-11-23T00:00:00.000Z')], air: 'dub', now: NOV8 }).label, /^Delayed · Episode 9 dub · in \d+[dh] \d+[hm]$/)
assert.equal(scheduledNoticeFrom({ entries: [sched('dub', 68, '2026-08-16T00:00:00.000Z', null, { indefinite: true })], air: 'dub', now: NOV8 }).label, 'Delayed · Episode 68 dub')
// In the poster's order: AniList's own break first; else the TV delay for everyone; the stream's for a sub viewer only; the dub's
// for a dub viewer only.
assert.equal(delayNoticeFrom({ media: aoNoHako, mediaId: 189123, scheduled: [sched('raw', 5, '2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z')], now: NOV7 }).via, 'anilist')
assert.match(delayNoticeFrom({ mediaId: 217628, scheduled: wanmei, now: NOV8 }).label, /^Delayed · Episode 3/)
assert.match(delayNoticeFrom({ mediaId: 217628, scheduled: wanmei, dub: true, now: NOV8 }).label, /^Delayed · Episode 3 · /, 'TV delays are for everyone')
assert.match(delayNoticeFrom({ mediaId: 1, scheduled: aoRows, now: NOV8 }).label, /^Delayed · Episode 5 subs/)
assert.equal(delayNoticeFrom({ mediaId: 1, scheduled: aoRows, dub: true, now: NOV8 }), null)
assert.equal(delayNoticeFrom({ mediaId: 1, scheduled: [sched('dub', 9, '2026-10-24T00:00:00.000Z', '2026-11-23T00:00:00.000Z')], now: NOV8 }), null)

// On a poster whose line above already counts down to the delayed episode, the banner is the one word that line does not say
// (a card says a thing once); everywhere else it keeps its whole text.
{
  const { posterBannerLabel, dateLabel, dueLabel } = await import('./delayNoticeCore.js')
  const at = Date.parse('2026-11-13T15:00:00Z')
  const from = Date.parse('2026-11-11T15:30:00Z')
  const moved = { indefinite: false, episode: 6, until: new Date(at), source: 'broadcast', via: 'anilist', label: dateLabel('Episode 6', at, from) }
  assert.equal(moved.label, 'Delayed · Episode 6 · in 1d 23h')
  assert.equal(posterBannerLabel(moved, { lineEpisode: 6, lineCountsDown: true }), 'Delayed', 'the line above reads "Episode 6 airs in 1d 23h 30m"')
  assert.equal(posterBannerLabel(moved, { lineEpisode: 6, lineCountsDown: false }), moved.label, 'the line above does not count down')
  assert.equal(posterBannerLabel(moved, { lineEpisode: 5, lineCountsDown: true }), moved.label, 'the line above is about another episode')
  assert.equal(posterBannerLabel(moved), moved.label, 'no line above (the schedule page)')
  assert.equal(posterBannerLabel(moved, { lineEpisode: NaN, lineCountsDown: true }), moved.label)
  // No new time: there is no countdown to repeat.
  const stopped = { indefinite: true, episode: 7, until: null, source: 'broadcast', via: 'anilist', label: dueLabel('Episode 7', at) }
  assert.equal(posterBannerLabel(stopped, { lineEpisode: 7, lineCountsDown: true }), 'Delayed · Episode 7')
  // Late subs and a dub's delay count to another moment than the line above.
  for (const source of ['sub', 'dub']) {
    const other = { indefinite: false, episode: 6, until: new Date(at), source, label: dateLabel(`Episode 6 ${source}`, at, from) }
    assert.equal(posterBannerLabel(other, { lineEpisode: 6, lineCountsDown: true }), other.label, source)
  }
  assert.equal(posterBannerLabel(null, { lineEpisode: 6, lineCountsDown: true }), '')
}

console.log('delayNotice.selftest: ok')
