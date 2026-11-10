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

// 3. Asked twice for the same hash: one ask, the newest arguments.
{
  const r = makeStageReplay()
  r.asked(['magnet:a', { episode: 1 }, A])
  const newer = ['magnet:a', { episode: 3 }, A]
  r.asked(newer)
  assert.deepEqual(r.toAskAgain(), [newer])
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

console.log('stageReplay selftest passed')
