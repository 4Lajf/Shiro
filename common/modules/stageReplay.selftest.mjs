import assert from 'node:assert/strict'
import { makeStageReplay } from './stageReplay.js'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

// 1. Asked and acknowledged: nothing to ask again after a crash.
{
  const r = makeStageReplay()
  r.asked(['magnet:a', { episode: 1 }, A])
  r.taken(A.toUpperCase())
  assert.deepEqual(r.toAskAgain(), [])
}

// 2. Asked, the engine died before it acknowledged (the window did not know yet): asked again after the restart, with the same
// arguments, oldest first, and only once.
{
  const r = makeStageReplay()
  const first = ['magnet:a', { episode: 1 }, A, undefined, [1], { targetEpisode: 1 }]
  const second = ['magnet:b', { episode: 2 }, B]
  r.asked(first)
  r.asked(second)
  assert.deepEqual(r.toAskAgain(), [first, second])
  assert.deepEqual(r.toAskAgain(), [], 'each is handed out once')
}

// 3. The same episode of a release asked for twice: one ask, the newest arguments. Another episode of it, or the same number of
//    another show in it, is an ask of its own; the engine names only the release, so its answer is for all of them.
{
  const r = makeStageReplay()
  r.asked(['magnet:a', { episode: 1 }, A])
  const newer = ['magnet:a2', { episode: 1 }, A, undefined, [1]]
  r.asked(newer)
  assert.deepEqual(r.toAskAgain(), [newer])
  const asks = [['magnet:a', { episode: 1, media: { id: 7 } }, A], ['magnet:a', { episode: 3, media: { id: 7 } }, A], ['magnet:a', { episode: 1, media: { id: 8 } }, A], ['magnet:a', null, A]]
  for (const ask of asks) r.asked(ask)
  assert.deepEqual(r.toAskAgain(), asks, 'none takes the place of another')
  for (const ask of asks) r.asked(ask)
  r.taken(A)
  assert.equal(r.size, 0)
}

// 4. An ask from long before the crash is not made again (the engine refused it or the viewer removed it meanwhile).
{
  let t = 0
  const r = makeStageReplay({ now: () => t })
  r.asked(['magnet:a', null, A])
  t = 11 * 60_000
  r.asked(['magnet:b', null, B])
  assert.deepEqual(r.toAskAgain().map((args) => args[2]), [B])
}

// 5. No hash: a link is kept for a minute only (no acknowledgement can be matched to it); a file's bytes are not kept.
{
  let t = 0
  const r = makeStageReplay({ now: () => t })
  r.asked(['https://example.invalid/a.torrent', null, undefined])
  r.asked([new Uint8Array(4), null, undefined])
  assert.equal(r.size, 1)
  t = 30_000
  assert.equal(r.toAskAgain().length, 1)
  r.asked(['https://example.invalid/a.torrent', null, false])
  t = 30_000 + 61_000
  assert.deepEqual(r.toAskAgain(), [])
}

// 6. Ten minutes with the engine away: the ask is given up on and said once, in the owner's words (R496); with the engine there, or
//    acknowledged in time, nothing is said. One that comes back too old when the engine returns is said too.
{
  const { droppedLine, askName } = await import('./stageReplay.js')
  let t = 0
  let away = true
  const said = []
  const timers = []
  const r = makeStageReplay({ now: () => t, engineAway: () => away, onDropped: (args) => said.push(droppedLine(args)), schedule: (fn, ms) => timers.push({ fn, at: t + ms }) })
  const run = () => { for (const timer of timers.splice(0)) if (timer.at <= t) timer.fn(); else timers.push(timer) }
  const C = 'cc'.repeat(20)
  const D = 'dd'.repeat(20)
  r.asked(['magnet:?xt=urn:btih:' + C + '&dn=%5BGroup%5D%20Show%20-%2003.mkv', null, C])
  r.asked(['magnet:?xt=urn:btih:' + D, { media: { title: { userPreferred: 'Show' } }, episode: 4 }, D])
  t = 5 * 60_000
  run()
  assert.deepEqual(said, [], 'nothing before ten minutes')
  t = 10 * 60_000 + 1_000
  r.taken(D)
  run()
  assert.deepEqual(said, ['[Group] Show - 03.mkv did not start. Try the download again.'], 'once, by its name; the acknowledged one says nothing')
  assert.equal(r.size, 0)
  // The engine is there when the time is up: kept (it may still acknowledge), nothing said.
  away = false
  r.asked(['magnet:?xt=urn:btih:' + C, null, C])
  t += 10 * 60_000 + 1_000
  run()
  assert.equal(said.length, 1)
  assert.equal(r.size, 1)
  // It comes back too old when the engine returns: said instead of asked again.
  t += 60_000
  assert.deepEqual(r.toAskAgain(), [])
  assert.deepEqual(said.at(-1), 'This download did not start. Try the download again.', 'no name known: "This download"')
  // A link with no hash is not said (it cannot be matched to an acknowledgement).
  r.asked(['https://example.invalid/a.torrent', null, undefined])
  t += 2 * 60_000
  assert.deepEqual(r.toAskAgain(), [])
  assert.equal(said.length, 2)
  assert.equal(askName(['x', { media: { title: { romaji: 'Romaji' } }, episode: 0 }]), 'Romaji Episode 0')
}

console.log('stageReplay selftest passed')
