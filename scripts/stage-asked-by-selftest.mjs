// Who started a download reaches the engine: the real common/modules/torrent.js stage() tells it when the app started the
// download by itself (AutoGrab), and says nothing of the kind for one the viewer started. The engine needs that to lift a
// viewer's dropped file only for a request by hand (scripts/download-engine-selftest.mjs "dropped-file-comes-back-by-hand").
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/stage-asked-by-selftest.mjs
import assert from 'node:assert/strict'
import { torrent, sent, settle, MAGNET, search, setSettings, watchdog } from './stage-stand.mjs'

// A folder is chosen: the "where should downloads go" question plays no part here.
setSettings({ torrentPathNew: 'D:/Anime', downloadFolderAsked: true })

await torrent.stage(MAGNET(1), search, undefined, undefined, [3], { unattended: true, targetMediaId: 7, targetEpisode: 3 })
await settle()
assert.equal(sent.length, 1)
assert.equal(sent[0][4]?.unattended, true, 'a download the app started by itself says so to the engine')
assert.equal(sent[0][4]?.targetMediaId, 7, 'beside what it already said')

await torrent.stage(MAGNET(2), search, undefined, undefined, [3], { targetMediaId: 7, targetEpisode: 3 })
await torrent.stage(MAGNET(3), null, undefined, undefined, undefined, undefined)
await settle()
assert.equal(sent.length, 3)
assert.ok(!('unattended' in (sent[1][4] || {})), 'a download the viewer started does not')
assert.equal(sent[2][4], undefined, 'and one with nothing to say still says nothing')

// The app's own download with nothing else to say still names who started it.
await torrent.stage(MAGNET(4), null, undefined, undefined, undefined, { unattended: true })
await settle()
assert.deepEqual(sent[3][4], { unattended: true })

// One a phone handed over: no question is asked here, and a viewer picked it all the same.
await torrent.stage(MAGNET(4), null, undefined, undefined, undefined, { unattended: true, askedByViewer: true })
await settle()
assert.deepEqual(sent[4][4], { unattended: true, askedByViewer: true })

// A release a Watch Together lobby picked is played as the lobby's, and when its time is up the engine is told so: it decides what of it
// may go (scripts/download-engine-selftest.mjs "lobby-download-deletes-its-own-only"). One the viewer asked for since is not given up.
{
  const { cache } = await import('../common/modules/cache.js')
  cache.getEntry = () => null
  const { sweepEphemeralW2G } = await import('../common/modules/w2g/ephemeralDownloads.js')
  const played = []
  const removed = []
  Object.assign(globalThis.__engine, { stream: (...args) => { played.push(args) }, untrack: (data) => { removed.push(data) } })
  const { now } = Date
  try {
    for (const [n, since] of [[5, () => {}], [6, (hash) => torrent.resume(hash)], [7, (hash) => torrent.bringFile(hash, 1)], [8, (hash) => torrent.stage(MAGNET(8), null, hash)]]) {
      const hash = String(n).repeat(40)
      assert.equal(await torrent.addEphemeralW2G(MAGNET(n)), true)
      assert.deepEqual(played.at(-1)[4], { lobby: true })
      await since(hash)
    }
    Date.now = () => now() + 31 * 60_000
    sweepEphemeralW2G()
    assert.deepEqual(removed, [{ hash: '5'.repeat(40), lobby: true }])
  } finally {
    Date.now = now
  }
  await torrent.untrack('9'.repeat(40), { onlyOwn: true })
  assert.deepEqual(removed.at(-1), { hash: '9'.repeat(40), onlyOwn: true })
}

// Removed with its files and asked for again while the engine is still deleting them: the engine's word about the removal says nothing of
// the new download, which keeps its show, its episode and the run its finished file is proven by.
{
  const hash = 'a'.repeat(40)
  let reported
  let removedMany
  Object.assign(globalThis.__engine, { onUntrack: (fn) => { reported = fn }, onUntrackMany: (fn) => { removedMany = fn }, untrack () {} })
  // Without these the app stops half-way in listening to the engine.
  globalThis.addEventListener ??= () => {}
  const { cache } = await import('../common/modules/cache.js')
  Object.assign(cache, { getEntry: (_, key) => key.endsWith('Torrents') ? [] : null, setEntry () {} })
  const fresh = await import('../common/modules/torrent.js?start=2')
  await fresh.ensureTorrentEngineStarted()
  const target = { targetMediaId: 7, targetEpisode: 3 }
  const runOf = () => sent.at(-1)[4].seasonalProofRunId
  const ask = () => fresh.stage(MAGNET('a'), search, hash, undefined, [3], target)
  await ask()
  const first = runOf()
  for (const report of [() => reported(hash), () => removedMany([hash])]) {
    await fresh.untrack(hash)
    await ask()
    const second = runOf()
    assert.notEqual(second, first)
    report()
    assert.equal(fresh.stagedTargetMemory.recall(hash)?.episode, 3)
    await ask() // a second request of the same download joins its run
    assert.equal(runOf(), second, 'the proof of the new download still counts')
  }
  // Removed for good: forgotten, also when it was removed twice with a request between them.
  await fresh.untrack(hash)
  await ask()
  await fresh.untrack(hash)
  reported(hash)
  reported(hash)
  assert.equal(fresh.stagedTargetMemory.recall(hash) ?? null, null)
}

clearTimeout(watchdog)
console.log('stage-asked-by-selftest: ok (the engine is told when the app started a download by itself)')
process.exit(0)
