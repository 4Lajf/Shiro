// The stuck-download rule (hashRematch.js) replayed on 40 recorded downloads that had 1-2 seeders
// (common/modules/seasonal/grab/fixtures/weakDownloadRecordings.json: made 2026-11-12 with the app's download library, one
// episode-sized file each, read every 10 seconds for at most 15 minutes).
// What the recordings showed, and what the rule must do with them:
// - 15 kept nothing of their file (they never got a file list), yet the library reported a speed above zero at most readings:
//   given up after twelve minutes. The rule before ("no progress AND speed 0 for five minutes") gave up none of them.
// - 3 kept their first byte only after 341, 571 and 652 seconds and then came at a normal pace: NOT given up. A five-minute wait
//   on the file's bytes would have dropped all three, a ten-minute one the last.
// - 1 kept 23 MiB in its first minutes and nothing for the ten after: given up (a real stall).
// - The slow ones (1-6 hours for the file) keep bytes all the time: not given up. Neither is the one that only trickles
//   (15 KB/s on a 6.9 GB file): the rule does not cover it.
// Run: node --experimental-default-type=module scripts/stuck-download-recordings-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createStallClock, deadSwarmVerdict, DEAD_SWARM_MS } from '../common/modules/seasonal/grab/hashRematch.js'

const { recordings } = JSON.parse(readFileSync(new URL('../common/modules/seasonal/grab/fixtures/weakDownloadRecordings.json', import.meta.url), 'utf8'))
const T0 = 1_800_000_000_000
const MIB = 1048576

/** The second the rule gives a recording up, or null. `waitMs`: the wait tried (the rule's own by default). */
function givenUpAt (recording, waitMs = DEAD_SWARM_MS) {
  const clock = createStallClock()
  const ev = { status: 'downloading', updatedAt: T0 }
  // The download appears in the app's list, then every reading.
  clock.note(recording.id, { progress: 0, downloadSpeed: 0 }, T0)
  for (const [t, kept, speed] of recording.ticks) {
    const now = T0 + t * 1000
    // As the engine reports a staged download: before its file list there is no `keptBytes` yet.
    const listed = recording.fileListAfterS != null && t >= recording.fileListAfterS
    clock.note(recording.id, { progress: listed && recording.fileBytes ? Math.min(kept / recording.fileBytes, 0.999) : 0, ...(listed ? { keptBytes: kept } : {}), downloadSpeed: speed }, now)
    if (deadSwarmVerdict(ev, { now, idleSince: clock.idleSince(recording.id), deadAfterMs: waitMs }).dead) return t
  }
  return null
}
/** The rule before this one: any speed above zero counted as bytes arriving, and the wait was five minutes. */
function oldRuleGivenUpAt (recording) {
  let since = 0
  let last = 0
  for (const [t, kept, speed] of recording.ticks) {
    if (kept !== last || speed > 0) { since = t; last = kept }
    if (t - since >= 300) return t
  }
  return null
}
const firstByte = (recording) => (recording.ticks.find(([, kept]) => kept > 0) || [null])[0]
const kinds = (kind) => recordings.filter((r) => r.kind === kind)

assert.equal(DEAD_SWARM_MS, 12 * 60_000, 'twelve minutes')
assert.equal(recordings.length, 40)
assert.deepEqual([kinds('normal').length, kinds('slow').length, kinds('trickle').length, kinds('nothing').length], [20, 4, 1, 15])

// The 15 that sent nothing of their file: every one given up at twelve minutes.
for (const r of kinds('nothing')) {
  assert.equal(r.fileListAfterS, null, `${r.id}: no file list either`)
  assert.ok(r.ticks.filter(([, , speed]) => speed > 0).length > r.ticks.length / 3, `${r.id}: the library reported a speed above zero at many readings`)
  // (The readings are about 10 s apart, not on the dot: the first one at or after twelve minutes.)
  const at = givenUpAt(r)
  assert.ok(at >= 720 && at < 735, `${r.id} is given up at twelve minutes (was: ${at})`)
  assert.equal(oldRuleGivenUpAt(r), null, `${r.id}: the rule before never gave it up (the speed kept its wait starting again)`)
}

// The three late starters: not given up; five minutes would have dropped all three, ten the last.
const late = recordings.filter((r) => firstByte(r) > 300).sort((a, b) => firstByte(a) - firstByte(b))
assert.deepEqual(late.map(firstByte), [341, 571, 652])
for (const r of late) {
  assert.equal(r.kind, 'normal', `${r.id} came at a normal pace once it started`)
  assert.equal(givenUpAt(r), null, `${r.id} (first byte after ${firstByte(r)} s) is not given up`)
  assert.notEqual(givenUpAt(r, 300_000), null, `${r.id}: a five-minute wait would have dropped it`)
}
assert.deepEqual(late.map((r) => givenUpAt(r, 600_000) != null), [false, false, true], 'a ten-minute wait still drops the last')

// The one that stalled part-way: given up; it is the only download that kept bytes and is given up.
const dropped = recordings.filter((r) => r.kind !== 'nothing' && givenUpAt(r) != null)
assert.equal(dropped.length, 1)
const stall = dropped[0]
const keptAtEnd = stall.ticks.at(-1)[1]
assert.ok(keptAtEnd > 20 * MIB && keptAtEnd < 26 * MIB, `the stall kept ${(keptAtEnd / MIB).toFixed(1)} MiB`)
const lastChange = stall.ticks.find(([, kept]) => kept === keptAtEnd)[0]
assert.ok(givenUpAt(stall) >= lastChange + 720 && givenUpAt(stall) < lastChange + 735, `twelve minutes after its last byte (last byte ${lastChange} s, given up ${givenUpAt(stall)} s)`)

// Everything else stays: the normal ones, the other slow ones, and the trickle (not covered by this rule).
for (const r of recordings) if (r.kind === 'normal') assert.equal(givenUpAt(r), null, `${r.id} (normal) is not given up`)
assert.equal(kinds('slow').filter((r) => givenUpAt(r) == null).length, 3, 'the three slow ones that keep bytes all the time stay')
assert.equal(givenUpAt(kinds('trickle')[0]), null, 'the trickle is not given up: this rule does not cover it')

// In all: 16 of the 40 move on to the next release (the 15 dead ones and the stall); before, none of these 16 did.
assert.equal(recordings.filter((r) => givenUpAt(r) != null).length, 16)
assert.equal(recordings.filter((r) => oldRuleGivenUpAt(r) != null && (r.kind === 'nothing' || r === stall)).length, 0)

// The speed alone never starts the wait again; a byte kept does.
{
  const clock = createStallClock()
  clock.note('x', { progress: 0, downloadSpeed: 0 }, T0)
  clock.note('x', { progress: 0, downloadSpeed: 950 }, T0 + 60_000)
  assert.equal(clock.idleSince('x'), T0, 'a speed above zero with nothing kept is not the file arriving')
  clock.note('x', { progress: 0, keptBytes: 0, downloadSpeed: 0 }, T0 + 120_000)
  assert.equal(clock.idleSince('x'), T0, 'the file list arriving is not a byte of the file')
  clock.note('x', { progress: 0.999, keptBytes: 5_000_000_000, downloadSpeed: 0 }, T0 + 180_000)
  clock.note('x', { progress: 0.999, keptBytes: 5_000_400_000, downloadSpeed: 0 }, T0 + 240_000)
  assert.equal(clock.idleSince('x'), T0 + 240_000, 'bytes kept while the shown progress stands still at 99.9% count')
  // An engine that reports no kept bytes: its progress is read, as before.
  clock.note('y', { progress: 0.2 }, T0)
  clock.note('y', { progress: 0.2, downloadSpeed: 3000 }, T0 + 60_000)
  clock.note('y', { progress: 0.21 }, T0 + 120_000)
  assert.equal(clock.idleSince('y'), T0 + 120_000)
}

// 5.27: Sustained trickling guard (with `trickle: clock.trickleMetrics(id, now)`):
// gives up the 1 trickler (16.2 KiB/s on 6.9 GiB -> 121 h ETA) at ~12 min while keeping all 20 normal + 3 working slow recordings!
{
  const givenUpWithTrickle = (recording) => {
    const clock = createStallClock()
    const ev = { status: 'downloading', updatedAt: T0 }
    clock.note(recording.id, { progress: 0, downloadSpeed: 0 }, T0)
    for (const [t, kept, speed] of recording.ticks) {
      const now = T0 + t * 1000
      const listed = recording.fileListAfterS != null && t >= recording.fileListAfterS
      clock.note(recording.id, {
        progress: listed && recording.fileBytes ? Math.min(kept / recording.fileBytes, 0.999) : 0,
        ...(listed ? { keptBytes: kept, wantedBytes: recording.fileBytes } : {}),
        downloadSpeed: speed
      }, now)
      const v = deadSwarmVerdict(ev, { now, idleSince: clock.idleSince(recording.id), trickle: clock.trickleMetrics(recording.id, now) })
      if (v.dead) return { at: t, cause: v.cause }
    }
    return null
  }
  const trickleRec = kinds('trickle')[0]
  const tv = givenUpWithTrickle(trickleRec)
  assert.ok(tv && tv.cause === 'trickling' && tv.at >= 720 && tv.at < 800, `trickler ${trickleRec.id} given up as trickling (~12 min, was ${JSON.stringify(tv)})`)
  for (const r of kinds('normal')) assert.equal(givenUpWithTrickle(r), null, `${r.id} (normal) stays under trickling rule`)
  assert.equal(kinds('slow').filter((r) => givenUpWithTrickle(r) == null).length, 3, 'all 3 working slow recordings (1.1-3.9 h ETA) stay under trickling rule')
  assert.equal(recordings.filter((r) => givenUpWithTrickle(r) != null).length, 17, '17 of 40 given up (15 nothing + 1 stall + 1 trickle), 23 working kept')
}

console.log(`stuck-download recordings selftest: ok (${recordings.length} recordings; 16 silence-only, 17 with 5.27 trickle guard, 23 working kept)`)
