// node --experimental-default-type=module scripts/by-itself-selftest.mjs
// What a show gets by itself is decided in one place (common/modules/seasonal/grab/byItself.js): the next episode in order, one
// per show per check; the start's read and a server notice only report a show. The case that started it (2026-11-13): with
// nothing watched, episodes 1 and 2 of a show were started within 20 seconds, by two parts that each took one.
import assert from 'node:assert/strict'
import { noteEpisodeZero, learnEpisodeZero, episodeZeroVersion, cardEpisode } from '../common/modules/anime/nextEpisode.js'
import { oldNumber, movedWaiting, movedFloors, movedJobs, movedAsked, movedProofs, movedFiles } from '../common/modules/seasonal/grab/oldNumbers.js'
import { firstAfterFloor } from '../common/modules/seasonal/grab/behindBacklog.js'
import { nextInOrder, createByItself, lastEpisodeOfJustFinished, LAST_EPISODE_DAYS } from '../common/modules/seasonal/grab/byItself.js'

// ---- the next episode in order ----
assert.equal(nextInOrder({ anilistId: 1, progress: 0, latestAired: 6 }), 1, 'nothing watched: episode 1')
assert.equal(nextInOrder({ anilistId: 1, progress: 4, latestAired: 6 }), 5)
assert.equal(nextInOrder({ anilistId: 1, progress: 6, latestAired: 6 }), null, 'caught up: nothing')
assert.equal(nextInOrder({ anilistId: 1, progress: 0, latestAired: 0 }), null, 'nothing aired: nothing')
{
  const has = new Set(['1:1', '1:2', '1:4'])
  const taken = (id, ep) => has.has(`${id}:${ep}`)
  assert.equal(nextInOrder({ anilistId: 1, progress: 0, latestAired: 6, taken }), 3, 'the first one the app does not have, never a later one before it')
  assert.equal(nextInOrder({ anilistId: 1, progress: 3, latestAired: 4, taken }), null, 'everything aired is there')
  assert.equal(nextInOrder({ anilistId: 2, progress: 0, latestAired: 6, taken }), 1, 'another show is another show')
}
assert.equal(nextInOrder(), null)
assert.equal(nextInOrder({ anilistId: 1, progress: 'x', latestAired: 2 }), 1, 'odd input never throws')

// ---- one episode per show per check ----
let clock = 1_000_000
const GAP = 270_000 // a little under the five minutes between two timed checks
const round = createByItself({ gapMs: GAP, now: () => clock })

// The start, nothing watched, a show that airs today. The timed check (10 s) looks at it and gives it episode 1.
assert.equal(round.givenLately(7), false)
assert.equal(round.holds(7, 1), false)
round.looked(7, { given: true, more: true, episode: 1 })
assert.equal(round.givenLately(7), true)
assert.equal(round.holds(7, 2), true, 'its next episode waits for the next timed check')
assert.equal(round.holds(7, 1), false, 'the episode it was given is still looked after (a failed download is replaced)')
assert.equal(round.holds(99, 1), false, 'another show is not held')
assert.deepEqual(round.reported(), [7], 'it has more aired episodes: it stays reported')
// The start's read (15 s) finds its next episode on the server and reports the show: it WAITS; nothing is taken now.
clock += 5_000
assert.equal(round.report(7), 'waits', 'a second episode within the same round is not taken')
// The next timed check, five minutes after the first: it may be given the next one.
clock += 295_000
assert.equal(round.givenLately(7), false)
assert.equal(round.holds(7, 2), false, 'the next timed check: its next episode may come')
round.looked(7, { given: true, more: false, episode: 2 })
assert.deepEqual(round.reported(), [], 'caught up: no longer reported')

// A show that got nothing lately and is reported (a server notice of a new release): looked at at once.
assert.equal(round.report(8), 'now')
assert.equal(round.isReported(8), true)
// The check looked and there was nothing to take (no release yet): done until the next report.
round.looked(8, { given: false, more: true })
assert.equal(round.isReported(8), false)
assert.equal(round.report(8), 'now', 'the next notice reports it again')
// A show given its only missing episode: done.
round.looked(8, { given: true, more: false })
assert.equal(round.isReported(8), false)
assert.equal(round.report(8), 'waits')

// A timed check that comes right after a reported show's own check must not give that show a second one.
clock += 1_000_000
assert.equal(round.report(9), 'now')
round.looked(9, { given: true, more: true })
clock += 10_000
assert.equal(round.givenLately(9), true, 'ten seconds later the timed check leaves it out')
assert.equal(round.isReported(9), true, 'and it is still on the list for the check after')

// Not a show.
for (const bad of [null, undefined, 'x', 0, -3, 1.5]) assert.equal(round.report(bad), 'ignored', String(bad))
assert.deepEqual(round.reported(), [8, 9], 'a show that waits stays reported; no bad id was added')

// Started over: nothing reported, nothing given lately.
round.forget()
assert.deepEqual(round.reported(), [])
assert.equal(round.givenLately(9), false)

// ---- an episode deleted by hand does not stop the show (open work 9.34) ----
{
  const r = createByItself({ gapMs: GAP, now: () => clock })
  const has = new Set(['5:1'])
  const taken = (id, ep) => has.has(`${id}:${ep}`) || r.passedOver(id, ep)
  // Episode 2 was deleted by hand: the check chooses it, finds it not wanted and passes it over.
  assert.equal(nextInOrder({ anilistId: 5, progress: 1, latestAired: 4, taken }), 2)
  r.passOver(5, 2)
  r.looked(5, { given: false, episode: 2 })
  assert.equal(r.isReported(5), true, 'the show stays reported, so the next check looks at it again')
  assert.equal(nextInOrder({ anilistId: 5, progress: 1, latestAired: 4, taken }), 3, 'the next check gives it the episode after')
  // Asked for by hand: wanted again.
  r.wantedAgain(5, 2)
  assert.equal(nextInOrder({ anilistId: 5, progress: 1, latestAired: 4, taken }), 2)
  // A show looked at with nothing passed over and nothing given is done until reported again.
  r.looked(5, { given: false, episode: 2 })
  assert.equal(r.isReported(5), false)
  r.passOver(5, 3)
  r.forget()
  assert.equal(r.passedOver(5, 3), false, 'a fresh round forgets')
}

// The last episode of a show that turned finished lately is still taken by itself (R439); not an earlier one, not a show that
// ended long ago, not one still airing (the airing rules take those), not one with no end date or episode count.
{
  const day = 24 * 60 * 60 * 1000
  const ended = new Date(2026, 10, 14).getTime()
  const show = { status: 'FINISHED', episodes: 12, endDate: { year: 2026, month: 11, day: 14 } }
  assert.equal(lastEpisodeOfJustFinished(show, 12, ended + 20 * 60 * 60 * 1000), true, 'its release came out the evening after')
  assert.equal(lastEpisodeOfJustFinished(show, 12, ended + 3 * day), true, 'or days later')
  assert.equal(lastEpisodeOfJustFinished(show, 12, ended + (LAST_EPISODE_DAYS + 2) * day), false, "a show that ended long ago: the search window is the viewer's")
  assert.equal(lastEpisodeOfJustFinished(show, 11, ended + day), false, 'an earlier episode is not the last one')
  assert.equal(lastEpisodeOfJustFinished({ ...show, status: 'RELEASING' }, 12, ended + day), false, "a show still airing is the airing rules'")
  assert.equal(lastEpisodeOfJustFinished({ ...show, endDate: null }, 12, ended + day), false)
  assert.equal(lastEpisodeOfJustFinished({ ...show, episodes: null }, 12, ended + day), false)
  assert.equal(lastEpisodeOfJustFinished(null, 12, ended + day), false)
}

// A show with an episode 0 (146065): AniList counts 6 aired and 5 watched, its files are 0 to 5.
{
  noteEpisodeZero(146065, true)
  const next = (o) => nextInOrder({ anilistId: 146065, ...o })
  assert.equal(next({ progress: 0, latestAired: 6 }), 0, 'the prologue first')
  assert.equal(next({ progress: 5, latestAired: 6 }), 5)
  assert.equal(next({ progress: 6, latestAired: 6 }), null, 'there is no episode 6 yet')
  assert.equal(next({ progress: 0, latestAired: 6, taken: (_id, ep) => ep === 0 }), 1)
  assert.equal(next({ progress: 0, latestAired: 0 }), null)
  const now = new Date(2026, 10, 15).getTime()
  const show = { id: 146065, status: 'FINISHED', episodes: 13, endDate: { year: 2026, month: 11, day: 14 } }
  assert.deepEqual([lastEpisodeOfJustFinished(show, 12, now), lastEpisodeOfJustFinished(show, 13, now)], [true, false])
}

// A card made before the show's numbers were known names the right episode once they are, and whoever draws it is told.
{
  const card = { media: { id: 20657 }, nextEpisode: 6, isFromZero: false }
  let told = 0
  const stop = episodeZeroVersion.subscribe(() => { told++ })
  await learnEpisodeZero([card.media], { waitMs: 1, ask: () => new Promise((resolve) => setTimeout(() => resolve([{}]), 30)) })
  assert.deepEqual([cardEpisode(card), told], [6, 1], 'not known in time')
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual([cardEpisode(card), told], [5, 2])
  assert.equal(cardEpisode({ ...card, nextEpisode: 5, isFromZero: true }), 5)
  noteEpisodeZero(20657, null)
  assert.equal(cardEpisode(card), 5, 'a lookup that failed later takes nothing back')
  stop()
}

// Records of a show with an episode 0 as the versions before its own numbers wrote them: AniList's count, one higher (oldNumbers.js).
{
  assert.equal(oldNumber(6, '[Group] Some Show - 05 (1080p) [ABCD1234].mkv', false), 5, 'its file says so')
  assert.equal(oldNumber(6, '[Group] Some Show - 06 (1080p) [ABCD1234].mkv', true), 6, 'asked of a source that counts as the show does')
  assert.equal(oldNumber(6, '[Group] Some Show - 29 (1080p).mkv', true), 5, 'numbered on from the season before')
  assert.deepEqual([oldNumber(6, null, true), oldNumber(6, null, false), oldNumber(1, null, true), oldNumber(0, null, true)], [5, 6, 0, 0])

  const ids = new Set([146065])
  const waiting = movedWaiting({ episodes: [{ anilistId: 146065, episode: 6, since: 1 }, { anilistId: 9, episode: 6, since: 1 }], dropped: ['146065:3', '9:3'], notified: [], none: ['146065:6'], readAt: { '146065:6': 5, '9:6': 5 } }, ids, true)
  assert.deepEqual(waiting, { episodes: [{ anilistId: 146065, episode: 5, since: 1 }, { anilistId: 9, episode: 6, since: 1 }], dropped: ['146065:2', '9:3'], notified: [], none: ['146065:5'], readAt: { '146065:5': 5, '9:6': 5 } })
  assert.deepEqual(movedAsked({ 146065: { whenAvailable: { from: 1 }, enabled: true }, 9: { whenAvailable: { from: 1 } } }, ids, true), { 146065: { whenAvailable: { from: 0 }, enabled: true }, 9: { whenAvailable: { from: 1 } } })
  assert.deepEqual(movedJobs([{ id: 'a', anilistId: 146065, episodes: [1, 2, 3], remaining: [2, 3] }], ids), [{ id: 'a', anilistId: 146065, episodes: [0, 1, 2], remaining: [1, 2] }])

  // "Latest only" from the time 6 had aired: the newest, episode 5, is still the one that comes.
  const { floors } = movedFloors({ floors: { 146065: 5, 9: 5 }, acknowledgedFloors: {} }, ids)
  assert.deepEqual(floors, { 146065: 4, 9: 5 })
  assert.equal(nextInOrder({ anilistId: 146065, progress: 2, latestAired: 6, minEpisode: firstAfterFloor(floors[146065], 146065) }), 5)

  // The proof of the file and its place in the Library go along; the viewer's own word for a file stays.
  const file = (fileHash, episode, name, more) => ({ fileHash, mediaId: 146065, episode, seasonalRuntimeVerified: true, seasonalFilePath: name, ...more })
  const proofs = movedProofs([{ hash: 'aa', files: [file('f1', 6, 'Some Show - 05.mkv'), file('f2', 6, 'Some Show - 06.mkv'), file('f3', 6, 'Some Show - 05.mkv', { locked: true })] }], ids, true)
  assert.deepEqual(proofs.map(({ hash, mappings }) => [hash, mappings.map((m) => [m.fileHash, m.targetEpisode])]), [['aa', [['f1', 5]]]])
  const files = movedFiles({ 'D:\\A\\Some Show - 05.mkv': { mediaId: 146065, episode: 6, size: 1 }, 'D:\\A\\Other - 06.mkv': { mediaId: 146065, episode: 6, size: 1 }, 'D:\\B\\Some Show - 05.mkv': { mediaId: 146065, episode: 6, size: 1, byViewer: true } }, proofs, ids, true)
  assert.deepEqual(files, [{ mediaId: 146065, episode: 5, size: 1, path: 'D:\\A\\Some Show - 05.mkv' }])
}

console.log('by-itself selftest: ok')
