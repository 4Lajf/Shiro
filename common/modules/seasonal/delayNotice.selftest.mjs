// The poster's delay banner (delayNoticeCore.js): the AniSchedule feed states delays only for the English dub, so a sub viewer must not
// see a dub's delay (seen 2026-11-06: the banner read the dub schedule first for everyone); a dub viewer sees it; the sub schedule's own
// delay fields, when present, show to everyone.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { delayNoticeFrom, matchDelayInList } from './delayNoticeCore.js'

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
assert.match(d.label, /^Delayed until /)
assert.equal(delayNoticeFrom({ dubLists: dubSuspended, mediaId: 200, episode: 3, dub: true, now: NOW }).label, 'Delayed indefinitely')
assert.equal(delayNoticeFrom({ airingAtInfo: { delayedIndefinitely: true }, mediaId: 1, episode: 2, dub: true, now: NOW }).label, 'Delayed indefinitely')

// A delay window that ended, another episode, another show: nothing.
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 100, episode: 5, dub: true, now: Date.parse('2026-11-21T00:00:00Z') }), null)
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 100, episode: 6, dub: true, now: NOW }), null)
assert.equal(delayNoticeFrom({ dubLists: dubDelayed, mediaId: 101, episode: 5, dub: true, now: NOW }), null)

// The sub schedule's own delay fields, if a feed ever carries them, show to every viewer.
const subDelayed = [entry(300, 1, { delayedFrom: '2026-11-05T00:00:00Z', delayedUntil: '2026-11-07T00:00:00Z' })]
assert.equal(delayNoticeFrom({ subLists: subDelayed, mediaId: 300, episode: 1, now: NOW }).source, 'sub')
assert.equal(matchDelayInList(subDelayed, 300, 1, 'sub', NOW).source, 'sub')

// The poster passes the viewer's dub preference.
const card = fs.readFileSync(new URL('../../routes/seasonal/components/MissedPosterCard.svelte', import.meta.url), 'utf8')
assert.match(card, /resolveDelayNotice\(media\?\.id, card\?\.nextEpisode, card\.airingAtInfo, \{ dub: !!settings\.value\?\.preferDubs \}\)/)

console.log('delayNotice.selftest: ok')
