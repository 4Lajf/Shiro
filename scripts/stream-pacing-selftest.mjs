/**
 * Verifies the read-priority disk queue in `UnsafeFileGuardStore` and the adaptive stream
 * pacing in `client/lib/streamPacing.js` that prevent fast torrent downloads from starving
 * local HTTP playback (`127.0.0.1` -> libmpv) on slow-CPU / slow-eMMC devices (32-bit Android TV).
 *
 * Run:
 *   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/stream-pacing-selftest.mjs
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import UnsafeFileGuardStore from '../client/lib/unsafeFileStore.js'
import {
  StreamPacer,
  paceTorrentUpdates,
  MIN_PACED_RATE,
  INITIAL_BACKOFF_CAP,
  RECOVERY_STEP_BYTES,
  RECOVERY_HEALTHY_TICKS,
  PACE_TICK_MS,
  BACKOFF_COOLDOWN_MS
} from '../client/lib/streamPacing.js'

let passed = 0
async function test (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

// 1. UnsafeFileGuardStore: caps concurrent writes and gives reads priority ahead of queued writes.
await test('UnsafeFileGuardStore caps concurrent writes and prioritizes reads over queued writes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-io-gate-'))
  try {
    const pieceLen = 1024
    const torrent = { _wantedFileIndexes: new Set([0]) }
    const store = new UnsafeFileGuardStore(pieceLen, {
      torrent,
      path: dir,
      files: [{ path: 'clip.mkv', length: pieceLen * 10 }],
      maxConcurrentWrites: 2
    })
    assert.equal(torrent._rawStore, store, 'attaches _rawStore onto torrent')

    // Seed piece 0 first so it exists on disk for reading.
    await new Promise((resolve, reject) => store.put(0, Buffer.alloc(pieceLen, 0xaa), (err) => err ? reject(err) : resolve()))

    // Observe concurrency by wrapping super.put via prototype-level tracking on _dispatchWrite -> FSChunkStore.put.
    let inFlightWrites = 0
    let maxObservedWrites = 0
    const deferredWrites = []
    const origSuperPut = Object.getPrototypeOf(UnsafeFileGuardStore.prototype).put
    const origPut = store._dispatchWrite.bind(store)
    // Intercept the underlying FSChunkStore put by overriding super's put on this instance?
    // Even cleaner: pause completion of file.write so we can inspect queueing deterministically.
    const openedFile = await new Promise((resolve, reject) => store.files[0].open((err, f) => err ? reject(err) : resolve(f)))
    const realWrite = openedFile.write.bind(openedFile)
    openedFile.write = (offset, buf, cb) => {
      inFlightWrites++
      maxObservedWrites = Math.max(maxObservedWrites, inFlightWrites)
      deferredWrites.push(() => {
        inFlightWrites--
        realWrite(offset, buf, cb)
      })
    }

    const doneOrder = []
    const writePromises = []
    for (let i = 1; i <= 6; i++) {
      writePromises.push(new Promise((resolve, reject) => {
        store.put(i, Buffer.alloc(pieceLen, i), (err) => {
          if (err) return reject(err)
          doneOrder.push(`w${i}`)
          resolve()
        })
      }))
    }

    // Give microtasks a tick for fresh-file prepare if any.
    await new Promise((r) => setImmediate(r))
    assert.equal(maxObservedWrites, 2, 'at most 2 concurrent writes dispatched')
    assert.equal(store._activeWrites, 2)
    assert.equal(store._pendingWrites.length, 4, 'remaining 4 writes wait in queue')

    // Now issue a read for piece 0 while writes are backed up: it MUST start immediately and finish before queued writes!
    const readBuf = await new Promise((resolve, reject) => {
      store.get(0, (err, buf) => {
        if (err) return reject(err)
        doneOrder.push('read0')
        resolve(buf)
      })
    })
    assert.equal(readBuf.length, pieceLen)
    assert.equal(readBuf[0], 0xaa)
    assert.equal(doneOrder[0], 'read0', 'read completed before any backed-up write')

    // Drain all deferred writes.
    while (deferredWrites.length || store._activeWrites > 0 || store._pendingWrites.length > 0) {
      const fn = deferredWrites.shift()
      if (fn) fn()
      await new Promise((r) => setImmediate(r))
    }
    await Promise.all(writePromises)
    assert.equal(maxObservedWrites, 2, 'write concurrency never exceeded cap during drain')
    assert.equal(store._activeWrites, 0)
    assert.equal(store._pendingWrites.length, 0)
    assert.ok(origSuperPut && origPut)

    await new Promise((resolve) => store.close(resolve))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

// 2. UnsafeFileGuardStore: close() rejects queued pending writes cleanly instead of hanging.
await test('UnsafeFileGuardStore close rejects queued writes cleanly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shiru-io-close-'))
  try {
    const store = new UnsafeFileGuardStore(512, {
      path: dir,
      files: [{ path: 'clip.mkv', length: 2048 }],
      maxConcurrentWrites: 1
    })
    // Hold the gate with a simulated active read so write is queued.
    store._activeReads = 1
    const errPromise = new Promise((resolve) => {
      store.write(0, Buffer.alloc(512, 1), (err) => resolve(err))
    })
    assert.equal(store._pendingWrites.length, 1)
    await new Promise((resolve) => store.close(resolve))
    const err = await errPromise
    assert.ok(err instanceof Error && /closed/i.test(err.message), 'queued write callback gets Storage is closed')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

// 3. paceTorrentUpdates: coalesces bursty _update() calls and defers while reads/writes are busy.
await test('paceTorrentUpdates coalesces bursts and defers while store is busy', async () => {
  const listeners = new Set()
  const rawStore = {
    closed: false,
    _activeReads: 0,
    _pendingWrites: [],
    onIoState (fn) { listeners.add(fn); return () => listeners.delete(fn) },
    emit () { for (const fn of listeners) fn({ kind: 'readDone' }) }
  }
  let wireUpdates = 0
  const torrent = Object.assign(new EventEmitter(), {
    destroyed: false,
    _rawStore: rawStore,
    _update () { this._updateWireWrapper() },
    _updateWireWrapper () { wireUpdates++ }
  })

  const queue = []
  const cleanup = paceTorrentUpdates(torrent, {
    maxPendingWrites: 3,
    schedule: (fn) => { queue.push(fn); return queue.length },
    cancel: () => { queue.length = 0 }
  })

  // Burst of 20 _update calls coalesces to 1 scheduled run.
  for (let i = 0; i < 20; i++) torrent._update()
  assert.equal(queue.length, 1, '20 burst updates coalesce into 1 scheduled tick')
  queue.shift()()
  assert.equal(wireUpdates, 1)

  // While a read is active, _update() is deferred until read finishes.
  rawStore._activeReads = 1
  torrent._update()
  assert.equal(queue.length, 0, 'deferred while read active')
  rawStore._activeReads = 0
  rawStore.emit()
  assert.equal(queue.length, 1, 'resumed once read finished')
  queue.shift()()
  assert.equal(wireUpdates, 2)

  // While >= 3 writes are queued, _update() is deferred until write queue drains below 3.
  rawStore._pendingWrites = [1, 2, 3]
  torrent._update()
  assert.equal(queue.length, 0, 'deferred while write queue full')
  rawStore._pendingWrites = [1, 2]
  rawStore.emit()
  assert.equal(queue.length, 1, 'resumed once write queue drained')
  queue.shift()()
  assert.equal(wireUpdates, 3)

  cleanup()
})

// 4. StreamPacer: stays inactive when healthy, backs off under lag/slow read, recovers additively, respects user limit, releases on close/done.
await test('StreamPacer AIMD pacing, user-limit ceiling, and clean release', async () => {
  let clock = 1000
  const throttles = []
  const currentTorrent = {
    destroyed: false,
    current: true,
    done: false,
    downloadSpeed: 5_000_000,
    _rawStore: { _pendingWrites: [] }
  }
  const client = {
    torrents: [currentTorrent],
    throttleDownload (rate) { throttles.push(rate) }
  }
  const pacer = new StreamPacer(client, {
    userLimit: -1,
    now: () => clock,
    setIntervalFn: () => ({ unref () {} }),
    clearIntervalFn: () => {}
  })

  // Open an HTTP stream, healthy ticks must NOT throttle at all.
  pacer.streamOpened()
  for (let i = 0; i < 10; i++) {
    clock += PACE_TICK_MS
    pacer.tick({ lagMs: 5, readMs: 4, pendingWrites: 0 })
  }
  assert.deepEqual(throttles, [], 'healthy machine never throttles')

  // Congestion spike (lag >= 45 ms): backs off to min(speed*0.55, INITIAL_BACKOFF_CAP) = 2 MB/s.
  clock += PACE_TICK_MS
  pacer.tick({ lagMs: 120, readMs: 10, pendingWrites: 0 })
  assert.equal(throttles.at(-1), INITIAL_BACKOFF_CAP, 'backs off to initial cap on lag spike')

  // Second spike inside cooldown is ignored.
  clock += 100
  pacer.tick({ lagMs: 120, readMs: 10, pendingWrites: 0 })
  assert.equal(throttles.length, 1, 'cooldown prevents double drop on same burst')

  // Slow disk read after cooldown drops multiplicatively toward MIN_PACED_RATE.
  clock += BACKOFF_COOLDOWN_MS
  pacer.tick({ lagMs: 10, readMs: 180, pendingWrites: 0 })
  assert.equal(throttles.at(-1), Math.round(INITIAL_BACKOFF_CAP * 0.7))

  // Sustained congestion floors at MIN_PACED_RATE (never starves below 1 MB/s).
  for (let i = 0; i < 6; i++) {
    clock += BACKOFF_COOLDOWN_MS
    pacer.tick({ lagMs: 200, readMs: 200, pendingWrites: 6 })
  }
  assert.equal(throttles.at(-1), MIN_PACED_RATE, 'floors at MIN_PACED_RATE')

  // Healthy recovery ticks raise rate additively by RECOVERY_STEP_BYTES.
  for (let i = 0; i < RECOVERY_HEALTHY_TICKS; i++) {
    clock += PACE_TICK_MS
    pacer.tick({ lagMs: 5, readMs: 5, pendingWrites: 0 })
  }
  assert.equal(throttles.at(-1), MIN_PACED_RATE + RECOVERY_STEP_BYTES, 'recovers additively once healthy')

  // User sets a stricter limit (800 KB/s): honored immediately and never exceeded.
  pacer.setUserLimit(800_000)
  assert.equal(throttles.at(-1), 800_000)
  clock += BACKOFF_COOLDOWN_MS
  pacer.tick({ lagMs: 200, readMs: 200, pendingWrites: 6 })
  assert.equal(throttles.at(-1), 800_000, 'never raises above tighter user limit')

  // User lifts limit to 3 MB/s; congestion paces to 2 MB/s; closing stream restores 3 MB/s.
  pacer.setUserLimit(3_000_000)
  clock += BACKOFF_COOLDOWN_MS
  pacer.tick({ lagMs: 150, readMs: 10, pendingWrites: 0 })
  assert.equal(throttles.at(-1), INITIAL_BACKOFF_CAP)
  pacer.streamClosed()
  assert.equal(throttles.at(-1), 3_000_000, 'restores user limit when stream closes')

  // Opening again, pacing, then torrent finishing releases immediately.
  pacer.streamOpened()
  clock += BACKOFF_COOLDOWN_MS
  pacer.tick({ lagMs: 150, readMs: 10, pendingWrites: 0 })
  assert.equal(throttles.at(-1), INITIAL_BACKOFF_CAP)
  currentTorrent.done = true
  clock += PACE_TICK_MS
  pacer.tick({ lagMs: 150, readMs: 10, pendingWrites: 0 })
  assert.equal(throttles.at(-1), 3_000_000, 'releases pacing when torrent finishes')

  pacer.destroy()
})

// 5. StreamPacer.attachServer only counts GET requests to file streams (<hash>/<path>), not index pages.
await test('StreamPacer.attachServer tracks GET file streams and ignores index/HEAD requests', async () => {
  const httpServer = new EventEmitter()
  const pacer = new StreamPacer({ torrents: [], throttleDownload () {} }, {
    setIntervalFn: () => ({ unref () {} }),
    clearIntervalFn: () => {}
  })
  pacer.attachServer({ server: httpServer, pathname: '/webtorrent' })

  const resIndex = new EventEmitter()
  httpServer.emit('request', { method: 'GET', url: '/webtorrent/abc123' }, resIndex)
  assert.equal(pacer.activeStreams, 0, 'index page does not count as stream')

  const resHead = new EventEmitter()
  httpServer.emit('request', { method: 'HEAD', url: '/webtorrent/abc123/show/ep01.mkv' }, resHead)
  assert.equal(pacer.activeStreams, 0, 'HEAD does not count as stream')

  const resFile = new EventEmitter()
  httpServer.emit('request', { method: 'GET', url: '/webtorrent/abc123/show/ep01.mkv' }, resFile)
  assert.equal(pacer.activeStreams, 1, 'GET file stream increments activeStreams')
  resFile.emit('close')
  resFile.emit('finish')
  assert.equal(pacer.activeStreams, 0, 'close+finish decrements only once')

  pacer.destroy()
})

console.log(`stream-pacing-selftest: ${passed} passed`)
