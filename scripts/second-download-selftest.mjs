// A second download beside a silent one (common/modules/seasonal/grab/besideRace.js): the rule's own cases, and the rule replayed
// on the 40 recorded downloads that had 1-2 seeders (fixtures/weakDownloadRecordings.json), every recording as the first choice
// with every other one as the second (1,560 pairs), looked at every 5 seconds as the app does.
// Owner 2026-11-12: "isint 12 minutes too much"; "yes" to the next download starting beside a silent one after three minutes.
// Run: node --experimental-default-type=module scripts/second-download-selftest.mjs [--print]
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createStallClock, deadSwarmVerdict } from '../common/modules/seasonal/grab/hashRematch.js'
import { SECOND_AFTER_MS, SECOND_GONE_MS, LOST_FOR_MS, silentSince, secondDue, raceVerdict, secondTakesOver, withLost, lostHashes, besideRole, BESIDE_WORDS } from '../common/modules/seasonal/grab/besideRace.js'

const T0 = 1_800_000_000_000
const MIN = 60_000

// ---- the rule's own cases ----
assert.equal(SECOND_AFTER_MS, 3 * MIN, 'three minutes')
{
  const ev = { status: 'queued', hash: 'a'.repeat(40), updatedAt: T0 }
  assert.equal(secondDue(ev, { now: T0 + 3 * MIN - 1, idleSince: T0 }), false, 'not before three minutes')
  assert.equal(secondDue(ev, { now: T0 + 3 * MIN, idleSince: T0 }), true, 'at three minutes of nothing kept')
  assert.equal(secondDue({ ...ev, status: 'downloading' }, { now: T0 + 10 * MIN, idleSince: T0 + 8 * MIN }), false, 'bytes kept two minutes ago: not yet')
  assert.equal(secondDue({ ...ev, status: 'downloading' }, { now: T0 + 11 * MIN, idleSince: T0 + 8 * MIN }), true, 'a download that started and then kept nothing for three minutes')
  assert.equal(secondDue({ ...ev, reason: 'paused' }, { now: T0 + 9 * MIN, idleSince: T0 }), false, 'paused by the viewer: never')
  for (const status of ['ready', 'failed', 'skipped', 'matched', 'queued_nzb']) assert.equal(secondDue({ ...ev, status }, { now: T0 + 9 * MIN, idleSince: T0 }), false, status)
  assert.equal(secondDue(ev, { now: T0 + 9 * MIN, idleSince: null }), false, 'a download the app has not seen in its list yet')
  assert.equal(secondDue({ ...ev, hash: undefined }, { now: T0 + 9 * MIN, idleSince: T0 }), false)
  assert.equal(secondDue({ ...ev, beside: { hash: 'b'.repeat(40), startedAt: T0 + 3 * MIN } }, { now: T0 + 9 * MIN, idleSince: T0 }), false, 'one second at a time')
  assert.equal(secondDue({ ...ev, beside: { none: true, forHash: 'A'.repeat(40) } }, { now: T0 + 9 * MIN, idleSince: T0 }), false, 'asked once for this first; none could be started')
  assert.equal(secondDue({ ...ev, beside: { none: true, forHash: 'c'.repeat(40) } }, { now: T0 + 9 * MIN, idleSince: T0 }), true, 'that was for another download of the episode')
  // The record's own clock: a note on the record (its updatedAt moves) does not start the three minutes again.
  assert.equal(silentSince({ updatedAt: T0 + 5 * MIN, clockFrom: T0 }, T0 + MIN), T0 + MIN)
  assert.equal(silentSince({ updatedAt: T0 + 5 * MIN }, T0 + MIN), T0 + 5 * MIN)
  assert.equal(secondDue({ ...ev, updatedAt: T0 + 4 * MIN, clockFrom: T0 }, { now: T0 + 5 * MIN, idleSince: T0 + MIN }), true)
}
{
  const beside = { hash: 'b'.repeat(40), startedAt: T0, firstKept: 500 }
  const now = T0 + MIN
  assert.equal(raceVerdict(beside, { firstKept: 500, secondKept: 0, secondPresent: true, now }), 'wait', 'both silent')
  assert.equal(raceVerdict(beside, { firstKept: 501, secondKept: 0, secondPresent: true, now }), 'first', 'the first kept bytes again')
  assert.equal(raceVerdict(beside, { firstKept: 500, secondKept: 1, secondPresent: true, now }), 'second', 'the second kept a byte while the first is silent')
  assert.equal(raceVerdict(beside, { firstKept: 900, secondKept: 9_000_000, secondPresent: true, now }), 'first', 'a tie within one look: the first choice stays')
  assert.equal(raceVerdict(beside, { firstKept: null, secondKept: 0, secondPresent: true, now }), 'wait', 'the first has no file list yet')
  assert.equal(raceVerdict(beside, { firstKept: 500, secondKept: 0, secondPresent: false, now: T0 + SECOND_GONE_MS - 1 }), 'wait', 'the second is still landing')
  assert.equal(raceVerdict(beside, { firstKept: 500, secondKept: 0, secondPresent: false, now: T0 + SECOND_GONE_MS }), 'gone', 'the second is in no list: removed by the viewer, or it never landed')
  assert.equal(raceVerdict(beside, { firstKept: 800, secondKept: 0, secondPresent: false, now: T0 + SECOND_GONE_MS }), 'first')
  assert.equal(raceVerdict(null, { firstKept: 1, secondKept: 1 }), 'wait')
  assert.equal(raceVerdict({ none: true, forHash: 'x' }, { firstKept: 1, secondKept: 1 }), 'wait')
}
{
  const ev = { anilistId: 1, episode: 2, hash: 'A'.repeat(40), title: 'first', group: 'One', status: 'queued', besideLost: { ['9'.repeat(40)]: T0 - LOST_FOR_MS - 1, ['8'.repeat(40)]: T0 - MIN }, beside: { hash: 'B'.repeat(40), title: 'second', group: 'Two', link: 'magnet:?xt=urn:btih:b', trusted: true, startedAt: T0 - 2 * MIN, firstKept: 0 } }
  const next = secondTakesOver(ev, { now: T0, kept: true })
  assert.deepEqual(next, { hash: 'b'.repeat(40), title: 'second', group: 'Two', link: 'magnet:?xt=urn:btih:b', trusted: true, status: 'downloading', reason: null, detail: undefined, beside: null, clockFrom: T0 - 2 * MIN, besideLost: { ['8'.repeat(40)]: T0 - MIN, ['a'.repeat(40)]: T0 } })
  assert.equal(secondTakesOver(ev, { now: T0 }).status, 'queued', 'a second that has kept nothing yet (the first was given up at twelve minutes)')
  assert.equal(secondTakesOver({ ...ev, beside: { none: true } }), null)
  assert.deepEqual(lostHashes({ besideLost: next.besideLost }, T0 + MIN).sort(), ['8'.repeat(40), 'a'.repeat(40)])
  assert.deepEqual(lostHashes({ besideLost: next.besideLost }, T0 + LOST_FOR_MS), ['a'.repeat(40)].filter(() => false), 'after a day it may be picked again')
  assert.deepEqual(withLost(null, undefined, T0), {})
  assert.deepEqual(lostHashes(null), [])
}

// The downloads list says why an episode has two rows: which of the two a download is, by the episodes' records.
{
  const records = [{ hash: 'A'.repeat(40), beside: { hash: 'b'.repeat(40) } }, { hash: 'c'.repeat(40), beside: { none: true, forHash: 'c'.repeat(40) } }, { hash: 'd'.repeat(40) }]
  assert.equal(besideRole('a'.repeat(40), records), 'first')
  assert.equal(besideRole('B'.repeat(40), records), 'second')
  for (const h of ['c'.repeat(40), 'd'.repeat(40), 'e'.repeat(40), '', null]) assert.equal(besideRole(h, records), null, `one download, or none: ${h}`)
  assert.equal(besideRole('a'.repeat(40), null), null)
  assert.match(BESIDE_WORDS.first, /^Nothing has arrived for 3 minutes, so Shiro is also trying another download of this episode\./)
  assert.match(BESIDE_WORDS.second, /^Shiro started this download because nothing arrived from this episode's first one for 3 minutes\./)
  for (const line of Object.values(BESIDE_WORDS)) assert.ok(line.endsWith('The first one to get data stays and the other is removed.'))
}

// ---- the rule replayed on the recordings ----
const { recordings } = JSON.parse(readFileSync(new URL('../common/modules/seasonal/grab/fixtures/weakDownloadRecordings.json', import.meta.url), 'utf8'))
assert.equal(recordings.length, 40)
const firstByte = (r) => (r.ticks.find(([, kept]) => kept > 0) || [null])[0]
/** A recording that ended because enough had come: it went on arriving after its last reading. */
const wentOn = (r) => r.ended !== 'time up'
/** What a download held `s` seconds after its start, as the engine reports it: nothing before its file list. */
function at (r, s) {
  if (s < 0) return { present: false }
  let kept = 0
  for (const [t, k] of r.ticks) { if (t > s) break; kept = k }
  const last = r.ticks.at(-1)[0]
  if (s > last && wentOn(r)) kept += Math.floor((s - last) / 5) + 1
  const listed = r.fileListAfterS != null && s >= r.fileListAfterS
  return { present: true, keptBytes: listed ? kept : undefined, progress: 0 }
}

/**
 * One episode: `first` is started at second 0; `second` (or none) is what the server would give next.
 * @returns {{ secondAt: number | null, stays: 'first' | 'second' | 'none', decidedAt: number | null, why: string, episodeFirstByteAt: number | null }}
 */
function play (first, second, { afterMs = SECOND_AFTER_MS, horizonS = 900 } = {}) {
  const clock = createStallClock()
  let ev = { status: 'queued', hash: 'first', updatedAt: T0, beside: null }
  let secondAt = null
  let episodeFirstByteAt = null
  for (let s = 0; s <= horizonS; s += 5) {
    const now = T0 + s * 1000
    const a = at(first, s)
    clock.note('first', a, now)
    const b = secondAt != null ? at(second, s - secondAt) : null
    if (b) clock.note('second', b, now)
    if ((a.keptBytes || 0) > 0 && episodeFirstByteAt == null) episodeFirstByteAt = s
    if (ev.beside?.hash) {
      const verdict = raceVerdict(ev.beside, { firstKept: a.keptBytes ?? null, secondKept: b.keptBytes ?? null, secondPresent: true, now })
      if (verdict === 'first') return { secondAt, stays: 'first', decidedAt: s, why: 'the first kept bytes again', episodeFirstByteAt: episodeFirstByteAt ?? s }
      if (verdict === 'second') return { secondAt, stays: 'second', decidedAt: s, why: 'the second kept a byte first', episodeFirstByteAt: s }
    } else if (secondDue(ev, { now, idleSince: clock.idleSince('first'), afterMs })) {
      if (second) { secondAt = s; ev = { ...ev, clockFrom: silentSince(ev, clock.idleSince('first')), beside: { hash: 'second', startedAt: now, firstKept: a.keptBytes ?? 0 } } } else ev = { ...ev, clockFrom: silentSince(ev, clock.idleSince('first')), beside: { none: true, forHash: 'first' } }
    }
    // The twelve minutes of a silent download, by the record's own clock.
    if (deadSwarmVerdict({ ...ev, updatedAt: ev.clockFrom ?? ev.updatedAt }, { now, idleSince: clock.idleSince('first') }).dead) {
      if (ev.beside?.hash) return { secondAt, stays: 'second', decidedAt: s, why: 'both silent: the first is given up at its twelve minutes', episodeFirstByteAt: null }
      return { secondAt, stays: 'none', decidedAt: s, why: 'given up at twelve minutes, alone', episodeFirstByteAt: null }
    }
  }
  return { secondAt, stays: ev.beside?.hash ? 'none' : 'first', decidedAt: null, why: ev.beside?.hash ? 'undecided when the recording ends' : 'the first is never silent for three minutes, or wakes with no second beside it', episodeFirstByteAt }
}

/** Would this recording have delivered as the only download (a byte within the twelve minutes it gets)? */
const works = (r) => play(r, null).stays === 'first'

function tally (afterMs) {
  const t = { pairs: 0, secondStarted: 0, firstStays: 0, firstWokeAndStays: 0, secondStays: 0, preferredLost: 0, preferredLostIds: new Set(), bothSilent: 0, undecided: 0, savedS: [] }
  for (const first of recordings) {
    for (const second of recordings) {
      if (first === second) continue
      t.pairs++
      const r = play(first, second, { afterMs })
      if (r.secondAt != null) t.secondStarted++
      if (r.stays === 'first') { t.firstStays++; if (r.secondAt != null) t.firstWokeAndStays++ }
      if (r.stays === 'second') {
        if (r.why.startsWith('both silent')) t.bothSilent++
        else {
          t.secondStays++
          if (works(first)) { t.preferredLost++; t.preferredLostIds.add(first.id) } else if (r.episodeFirstByteAt != null && firstByte(second) != null) t.savedS.push(720 + firstByte(second) - r.episodeFirstByteAt)
        }
      }
      if (r.stays === 'none' && r.decidedAt == null) t.undecided++
    }
  }
  return t
}

const alone = recordings.map((r) => play(r, null))
assert.equal(alone.filter((r) => r.stays === 'first').length, 24, 'alone, 24 of the 40 deliver')
assert.equal(alone.filter((r) => r.stays === 'none').length, 16, 'and 16 are given up at twelve minutes')

const three = tally(SECOND_AFTER_MS)
const print = process.argv.includes('--print')
if (print) {
  for (const ms of [120_000, 180_000, 240_000, 300_000, 420_000, 600_000]) {
    const t = tally(ms)
    const saved = t.savedS.slice().sort((a, b) => a - b)
    console.log(`${ms / 60000} min:`, JSON.stringify({ ...t, preferredLostIds: [...t.preferredLostIds], savedS: undefined, savedMedianS: saved[Math.floor(saved.length / 2)], savedN: saved.length }))
  }
  const firsts = recordings.filter((r) => play(r, recordings.find((x) => x.kind === 'normal' && x !== r)).secondAt != null)
  console.log('recordings that get a second beside them:', firsts.length, 'of 40; of them deliver alone:', firsts.filter(works).map((r) => `${r.id} first byte ${firstByte(r)} s`))
}
assert.equal(three.pairs, 1560)
// A second starts beside 19 of the 40 as first choice: the 15 that never send a byte, the one that stalls part-way, and the
// three late starters (first byte after 341, 571 and 652 s). The other 21 keep bytes within three minutes and stay alone.
assert.equal(three.secondStarted, 19 * 39)
// The first choice is dead (16 of the 40) and the second works: the second stays, and the episode starts arriving a median
// nine minutes sooner than under the twelve-minute rule alone (which starts the next download only after giving up).
const saved = three.savedS.slice().sort((a, b) => a - b)
assert.equal(saved.length, 367)
assert.equal(saved[Math.floor(saved.length / 2)], 540)
assert.ok(saved.every((s) => s > 0), 'never later than before')
// Both silent: the first is given up at its twelve minutes as before, and the second is the episode's download from then on.
assert.equal(three.bothSilent, 257)
// The cost, stated: a late starter as the first choice (3 of the 40; 117 pairs) keeps its place when the second is silent
// too (49 pairs) and loses it to a second that sends a byte first (68 pairs). No other first choice that would have delivered
// is ever dropped: a download that keeps bytes at least every three minutes never gets a second beside it.
assert.equal(three.firstWokeAndStays, 49)
assert.equal(three.preferredLost, 68)
assert.deepEqual([...three.preferredLostIds].map((id) => firstByte(recordings.find((r) => r.id === id))).sort((a, b) => a - b), [341, 571, 652])
assert.equal(three.secondStays, 435)
assert.equal(three.undecided, 0)
// Four minutes instead of three starts a second beside the same 19 and loses the preferred download in 66 pairs instead of 68,
// for a minute more of waiting each time: three it is.
const four = tally(240_000)
assert.deepEqual([four.secondStarted, four.preferredLost], [741, 66])
console.log(`second-download selftest: ok (${three.pairs} pairs; a second started in ${three.secondStarted}, the first stayed in ${three.firstStays}, the second in ${three.secondStays + three.bothSilent})`)
