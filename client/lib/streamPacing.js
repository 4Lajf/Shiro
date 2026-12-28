/**
 * Keeps local HTTP playback (`NodeServer` -> libmpv) responsive while a torrent downloads fast
 * on constrained hardware (notably 32-bit Android TVs with slow eMMC and a 4-thread libuv pool).
 *
 * Measured on Xiaomi MiTV (4-core ARMv7, 1.7 GB RAM, eMMC) at 4–6 MB/s:
 * - Unthrottled WebTorrent pipelines ~300 blocks/s, calling `queueMicrotask(() => _update())` on
 *   every 16 KB block and flooding `fs.write` into libuv's 4-thread pool.
 * - Result: MainThread hits 75–83% CPU (`pingMs` 530 ms vs 32 ms idle) and loopback reads of
 *   already-verified pieces drop to 0.12 MB/s (vs 11.65 MB/s idle) — below a 0.5 MB/s video
 *   bitrate, draining mpv's buffer to 0.00 s for 2–7 s.
 *
 * Three cooperating mechanisms fix this without hardcoding a low global speed cap:
 * 1. `UnsafeFileGuardStore` (unsafeFileStore.js): caps concurrent disk writes (2) and prioritizes
 *    reads (`get`) ahead of queued writes (`write`) so player reads never wait behind write bursts.
 * 2. `paceTorrentUpdates(torrent)`: coalesces per-block `_update()` bursts into a single
 *    `setImmediate` (yielding to `http.Server` I/O) and defers new peer requests while disk reads
 *    are active or disk writes are backed up.
 * 3. `StreamPacer`: while a local HTTP stream is open for an unfinished torrent, monitors real
 *    event-loop lag, store read latency, and write backlog. On fast machines it stays completely
 *    inactive; when lag or read latency spikes, it applies AIMD pacing via WebTorrent's own
 *    `throttleDownload()` (never exceeding the user's configured limit) and restores the user's
 *    limit as soon as the machine catches up or the stream ends.
 */

export const MAX_PENDING_WRITES_BEFORE_PAUSE = 4
export const PACE_TICK_MS = 100
export const LAG_HIGH_MS = 45
export const LAG_LOW_MS = 20
export const READ_HIGH_MS = 45
export const READ_LOW_MS = 20
export const MIN_PACED_RATE = 1_000_000
export const INITIAL_BACKOFF_CAP = 2_000_000
export const FALLBACK_INITIAL_RATE = 1_500_000
export const BACKOFF_FACTOR = 0.7
export const BACKOFF_COOLDOWN_MS = 300
export const RECOVERY_STEP_BYTES = 400_000
export const RECOVERY_HEALTHY_TICKS = 8
export const RELEASE_RATE = 12_000_000

/**
 * Coalesce `torrent._update()` bursts onto `setImmediate` and defer new peer block requests while
 * `torrent._rawStore` has active player reads or a backed-up write queue.
 *
 * Safe to call before metadata arrives: hooks `_rawStore` lazily once the store exists.
 * @param {any} torrent
 * @param {{ maxPendingWrites?: number, schedule?: (fn: () => void) => any, cancel?: (handle: any) => void }} [opts]
 */
export function paceTorrentUpdates (torrent, opts = {}) {
  if (!torrent || torrent._updatePaced || typeof torrent._updateWireWrapper !== 'function') return () => {}
  torrent._updatePaced = true
  const maxPending = Number(opts.maxPendingWrites) > 0 ? Number(opts.maxPendingWrites) : MAX_PENDING_WRITES_BEFORE_PAUSE
  const schedule = opts.schedule || ((fn) => {
    const id = setImmediate(fn)
    id.unref?.()
    return id
  })
  const cancel = opts.cancel || ((id) => clearImmediate(id))

  let scheduled = null
  let deferred = false
  let hookedStore = null
  let unhookStore = null

  const storeBusy = () => {
    const store = torrent._rawStore
    if (!store || store.closed) return false
    return (store._activeReads || 0) > 0 || (store._pendingWrites?.length || 0) >= maxPending
  }

  const ensureStoreHook = () => {
    const store = torrent._rawStore
    if (!store || store === hookedStore || typeof store.onIoState !== 'function') return
    unhookStore?.()
    hookedStore = store
    unhookStore = store.onIoState(() => {
      if (deferred && !torrent.destroyed && !storeBusy()) {
        deferred = false
        trigger()
      }
    })
  }

  const run = () => {
    scheduled = null
    if (torrent.destroyed) return
    ensureStoreHook()
    if (storeBusy()) {
      deferred = true
      return
    }
    deferred = false
    torrent._updateWireWrapper()
  }

  const trigger = () => {
    if (torrent.destroyed) return
    ensureStoreHook()
    if (storeBusy()) {
      deferred = true
      return
    }
    if (scheduled !== null) return
    scheduled = schedule(run)
  }

  const originalUpdate = torrent._update
  torrent._update = trigger

  const cleanup = () => {
    if (scheduled !== null) {
      cancel(scheduled)
      scheduled = null
    }
    deferred = false
    unhookStore?.()
    unhookStore = null
    hookedStore = null
    if (torrent._update === trigger) torrent._update = originalUpdate
    torrent._updatePaced = false
  }
  torrent.once?.('close', cleanup)
  return cleanup
}

/**
 * Normalizes a user download limit to WebTorrent's convention (`-1` = unlimited, `>= 0` = bytes/s).
 * @param {unknown} raw
 * @returns {number}
 */
export function normalizeUserLimit (raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return -1
  return Math.round(n)
}

/**
 * Adaptive stream-aware download pacer for a `TorrentClient`.
 * Activates only while an HTTP stream request is open on `NodeServer` for an unfinished torrent.
 */
export class StreamPacer {
  /**
   * @param {any} client WebTorrent / TorrentClient instance
   * @param {{ userLimit?: number, now?: () => number, setIntervalFn?: typeof setInterval, clearIntervalFn?: typeof clearInterval }} [opts]
   */
  constructor (client, opts = {}) {
    this.client = client
    this.now = opts.now || (() => performance.now())
    this._setInterval = opts.setIntervalFn || setInterval
    this._clearInterval = opts.clearIntervalFn || clearInterval
    this.userLimit = normalizeUserLimit(opts.userLimit)
    this.activeStreams = 0
    this.pacedRate = null
    this.healthyTicks = 0
    this.lastBackoffAt = -Infinity
    this.maxReadMsSinceTick = 0
    this._lastTickAt = 0
    this._timer = null
    this._destroyed = false
    this._serverCleanup = null
    this._storeHooks = new Map()
  }

  /**
   * Attach to a WebTorrent `NodeServer` (`client.server`) to track active HTTP video streams.
   * @param {any} nodeServer
   */
  attachServer (nodeServer) {
    this._serverCleanup?.()
    this._serverCleanup = null
    const httpServer = nodeServer?.server
    if (!httpServer || typeof httpServer.on !== 'function') return
    const pathname = nodeServer.pathname || '/webtorrent'
    const onRequest = (req, res) => {
      if (this._destroyed || req?.method !== 'GET') return
      let urlPath = ''
      try { urlPath = new URL(req.url, 'http://localhost').pathname } catch { return }
      if (!urlPath.startsWith(pathname + '/')) return
      const rest = urlPath.slice(pathname.length + 1)
      // Only actual file streams (`<infoHash>/<filePath>`), not the HTML index page (`<infoHash>`).
      if (!rest.includes('/')) return
      this.streamOpened()
      let closed = false
      const done = () => {
        if (closed) return
        closed = true
        this.streamClosed()
      }
      res.once('close', done)
      res.once('finish', done)
    }
    httpServer.on('request', onRequest)
    this._serverCleanup = () => httpServer.removeListener('request', onRequest)
  }

  /**
   * Observe read durations from a torrent's `UnsafeFileGuardStore` so slow disk reads also
   * trigger pacing before the player's buffer runs dry.
   * @param {any} torrent
   */
  watchTorrent (torrent) {
    if (!torrent || this._destroyed) return
    const hook = () => {
      const store = torrent._rawStore
      if (!store || this._storeHooks.has(torrent) || typeof store.onIoState !== 'function') return
      const unsub = store.onIoState((ev) => {
        if (ev?.kind === 'readDone' && Number.isFinite(ev.ms) && ev.ms > this.maxReadMsSinceTick) {
          this.maxReadMsSinceTick = ev.ms
        }
      })
      this._storeHooks.set(torrent, unsub)
    }
    hook()
    torrent.once?.('metadata', hook)
    torrent.once?.('ready', hook)
    torrent.once?.('close', () => {
      const unsub = this._storeHooks.get(torrent)
      if (unsub) {
        unsub()
        this._storeHooks.delete(torrent)
      }
    })
  }

  /** @param {unknown} rawLimit */
  setUserLimit (rawLimit) {
    this.userLimit = normalizeUserLimit(rawLimit)
    if (this.pacedRate !== null) {
      if (this.userLimit >= 0 && this.userLimit <= this.pacedRate) {
        this.pacedRate = null
        this._applyRate(this.userLimit)
      } else {
        this._applyRate(this._effectiveRate())
      }
    } else {
      this._applyRate(this.userLimit)
    }
  }

  streamOpened () {
    if (this._destroyed) return
    this.activeStreams++
    if (this.activeStreams === 1) this._startMonitor()
  }

  streamClosed () {
    if (this.activeStreams > 0) this.activeStreams--
    if (this.activeStreams === 0) {
      this._stopMonitor()
      this._release()
    }
  }

  _activeTorrent () {
    const torrents = this.client?.torrents
    if (!Array.isArray(torrents)) return null
    return torrents.find((t) => t && !t.destroyed && t.current) || null
  }

  _effectiveRate () {
    if (this.pacedRate === null) return this.userLimit
    if (this.userLimit >= 0) return Math.min(this.userLimit, this.pacedRate)
    return this.pacedRate
  }

  _applyRate (rate) {
    if (this._destroyed || typeof this.client?.throttleDownload !== 'function') return
    try {
      this.client.throttleDownload(rate)
    } catch {}
  }

  _release () {
    this.healthyTicks = 0
    this.maxReadMsSinceTick = 0
    if (this.pacedRate === null) return
    this.pacedRate = null
    this._applyRate(this.userLimit)
  }

  _startMonitor () {
    if (this._timer || this._destroyed) return
    this._lastTickAt = this.now()
    this.healthyTicks = 0
    this.maxReadMsSinceTick = 0
    this._timer = this._setInterval(() => this.tick(), PACE_TICK_MS)
    this._timer?.unref?.()
  }

  _stopMonitor () {
    if (!this._timer) return
    this._clearInterval(this._timer)
    this._timer = null
  }

  /**
   * Run one pacing measurement step. Public so unit tests can drive it deterministically.
   * @param {{ lagMs?: number, readMs?: number, pendingWrites?: number, downloadSpeed?: number }} [sample]
   */
  tick (sample = null) {
    if (this._destroyed) return
    const now = this.now()
    const elapsed = this._lastTickAt ? now - this._lastTickAt : PACE_TICK_MS
    this._lastTickAt = now
    const lagMs = sample?.lagMs ?? Math.max(0, elapsed - PACE_TICK_MS)
    const readMs = sample?.readMs ?? this.maxReadMsSinceTick
    this.maxReadMsSinceTick = 0

    const current = this._activeTorrent()
    if (this.activeStreams === 0 || !current || current.done) {
      this._release()
      return
    }

    const pendingWrites = sample?.pendingWrites ?? (current._rawStore?._pendingWrites?.length || 0)
    const speed = sample?.downloadSpeed ?? (Number(current.downloadSpeed) || 0)

    const congested = lagMs >= LAG_HIGH_MS || readMs >= READ_HIGH_MS || pendingWrites >= MAX_PENDING_WRITES_BEFORE_PAUSE
    if (congested) {
      this.healthyTicks = 0
      if (now - this.lastBackoffAt < BACKOFF_COOLDOWN_MS) return
      this.lastBackoffAt = now
      let nextRate
      if (this.pacedRate === null) {
        nextRate = speed > MIN_PACED_RATE
          ? Math.max(MIN_PACED_RATE, Math.min(Math.round(speed * 0.55), INITIAL_BACKOFF_CAP))
          : FALLBACK_INITIAL_RATE
      } else {
        nextRate = Math.max(MIN_PACED_RATE, Math.round(this.pacedRate * BACKOFF_FACTOR))
      }
      if (this.userLimit >= 0 && this.userLimit <= nextRate) {
        // User's own cap is already tighter than what pacing wants.
        return
      }
      if (nextRate !== this.pacedRate) {
        this.pacedRate = nextRate
        this._applyRate(this._effectiveRate())
      }
      return
    }

    if (this.pacedRate === null) return

    const healthy = lagMs <= LAG_LOW_MS && readMs <= READ_LOW_MS && pendingWrites < 2
    if (!healthy) {
      this.healthyTicks = 0
      return
    }

    this.healthyTicks++
    if (this.healthyTicks < RECOVERY_HEALTHY_TICKS) return
    this.healthyTicks = 0

    const raised = this.pacedRate + RECOVERY_STEP_BYTES
    const ceiling = this.userLimit >= 0 ? Math.min(this.userLimit, RELEASE_RATE) : RELEASE_RATE
    if (raised >= ceiling) {
      this._release()
    } else {
      this.pacedRate = raised
      this._applyRate(this._effectiveRate())
    }
  }

  destroy () {
    this._destroyed = true
    this._stopMonitor()
    this._serverCleanup?.()
    this._serverCleanup = null
    for (const unsub of this._storeHooks.values()) {
      try { unsub() } catch {}
    }
    this._storeHooks.clear()
    this.activeStreams = 0
    this.pacedRate = null
  }
}
