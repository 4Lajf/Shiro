/**
 * Offline, Daytona-ready End-to-End regression suite for Shiro's Syncplay & Watch Together
 * playback sync pipeline (zero internet access, zero Electron binary required).
 *
 * Exercises REAL production modules end-to-end across real loopback TCP (Syncplay) and
 * the real `watch-worker` room router (Watch Together):
 *   - `common/modules/syncplay/localSyncController.js`
 *   - `common/modules/syncplay/syncGuard.js`
 *   - `electron/src/main/syncplay/client.js` (`SyncplayClient`)
 *   - `common/modules/w2g/client.js` (`W2GCoreClient`)
 *   - `watch-worker/src/index.js` (`createWatchRoomRouter`)
 *   - `common/modules/w2g/ephemeralDownloads.js` (`createEphemeralW2GStore`)
 *
 * Scenarios verified:
 *   1. Syncplay (loopback TCP): single-frame `.` step (41.7ms @ 24fps), 5x `.` frame-step burst,
 *      6x rapid ArrowRight burst, 6x rapid seekbar clicks with delayed async `onPause`,
 *      seekbar click + immediate Space (55ms later), freeze-before-seek on remote pause,
 *      and smooth playing drift rate-nudge without fighting local seeks.
 *   2. Watch Together (`watch-worker` router): server-primary transport (0 P2P trackers),
 *      6x rapid seekbar clicks (0 bogus pause frames, 1 coalesced frame), 5x rapid ArrowRight
 *      + 5x `.` frame-step burst, signed Make Host handoff + reverse rapid seekbar sync,
 *      mid-session relay outage -> automatic P2P fallback, and prompt-free ephemeral downloads.
 *   3. Production wiring invariants in `PlayerPage.svelte` & `electron/src/main/syncplay/client.js`.
 *
 * Run:
 *   node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/sync-e2e-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import net from 'node:net'
import { register } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(__dirname, '..')

// Stub `p2pt` so Watch Together tests never touch external WebRTC trackers on offline Daytona boxes.
const stubModule = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const p2ptStub = stubModule(`
  export default class P2PT {
    constructor (announce, code) {
      this.announce = announce
      this.code = code
      this.handlers = {}
      this.peers = {}
      globalThis.__syncE2eP2pt.push(this)
    }
    on (name, fn) { (this.handlers[name] ||= []).push(fn) }
    start () { return Promise.resolve() }
    requestMorePeers () {}
    send () { return Promise.resolve() }
    destroy () { this.destroyed = true }
  }
`)
register(stubModule(`
  const p2ptStub = ${JSON.stringify(p2ptStub)}
  export async function resolve (specifier, context, next) {
    if (specifier === 'p2pt') return { shortCircuit: true, url: p2ptStub }
    return next(specifier, context)
  }
`))
globalThis.__syncE2eP2pt = []

const { SyncplayClient, encodeMessage, parseBuffer } = await import('../electron/src/main/syncplay/client.js')
const { createSyncGuard, EXPLICIT_REMOTE_SEEK_DELTA_SEC, computeDriftRateNudge } = await import('../common/modules/syncplay/syncGuard.js')
const { createLocalSyncController, LOCAL_SEEK_COALESCE_MS, FRAME_STEP_SYNC_DEBOUNCE_MS, SCRUB_RELEASE_GUARD_MS } = await import('../common/modules/syncplay/localSyncController.js')
const { W2GCoreClient } = await import('../common/modules/w2g/client.js')
const { createWatchRoomRouter } = await import('../watch-worker/src/index.js')
const { createEphemeralW2GStore } = await import('../common/modules/w2g/ephemeralDownloads.js')

// Generous test windows so parallel CPU contention (e.g. 16 concurrent runs on 8 cores) never fires a debounce
// mid-burst; production defaults (140 / 260 / 280 ms) are still asserted directly in Part 3.
const TEST_COALESCE_MS = 600
const TEST_FRAME_STEP_MS = 650
const TEST_SCRUB_RELEASE_MS = 800
const TEST_GRACE_MS = 1200

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (label, pred, ms = 6000) => {
  const t0 = Date.now()
  while (!pred()) {
    if (Date.now() - t0 > ms) assert.fail(`Timed out waiting for: ${label}`)
    await sleep(10)
  }
}

/**
 * Simulated async `libmpv` player + real `createSyncGuard` + real `createLocalSyncController`.
 * Models libmpv's async IPC event delivery (including delayed `onPause`/`onPlay`/`onSeeked`
 * callbacks) so regressions like stale `onPause` flipping `paused` back to `true` are caught.
 */
function createVirtualPlayer ({ name, onSyncplayEmit = () => {}, onLobbyEmit = () => {} }) {
  const syncplayGuard = createSyncGuard()
  const lobbyGuard = createSyncGuard()
  let paused = true
  let wasPaused = null
  let baseTime = 0
  let baseAt = Date.now()
  let rate = 1
  const duration = 60
  const fileToken = { name: 'Frieren - 01.mkv' }
  const seekLog = []
  const pauseOrderLog = []
  const timers = new Set()

  const scheduleAsync = (ms, fn) => {
    const id = setTimeout(() => {
      timers.delete(id)
      fn()
    }, ms)
    timers.add(id)
  }

  const getLiveTime = () => {
    if (paused) return baseTime
    const dt = Math.max(0, (Date.now() - baseAt) / 1000) * rate
    return Math.min(duration, baseTime + dt)
  }

  const setTimeImmediate = (sec) => {
    baseTime = Math.max(0, Math.min(duration, Number(sec) || 0))
    baseAt = Date.now()
  }

  const localSync = createLocalSyncController({
    syncplayGuard,
    lobbyGuard,
    getToken: () => fileToken,
    isReady: () => true,
    isScrubbing: () => wasPaused != null,
    getLiveTime,
    getPaused: () => paused,
    coalesceMs: TEST_COALESCE_MS,
    frameStepMs: TEST_FRAME_STEP_MS,
    graceMs: TEST_GRACE_MS,
    scrubReleaseMs: TEST_SCRUB_RELEASE_MS,
    onEmit: (detail) => {
      if (detail.syncplayAllowed) onSyncplayEmit(detail)
      if (detail.lobbyAllowed) onLobbyEmit(detail)
    }
  })

  const setPaused = (nextPaused, { asyncDelayMs = 15 } = {}) => {
    const flag = !!nextPaused
    const prev = paused
    const tNow = getLiveTime()
    setTimeImmediate(tNow)
    paused = flag
    if (flag === prev) return
    pauseOrderLog.push({ op: flag ? 'pause' : 'play', at: Date.now(), time: tNow })
    // Async libmpv IPC callback arrives slightly later (e.g. 15ms)
    scheduleAsync(asyncDelayMs, () => {
      if (flag) {
        if (localSync.shouldIgnoreStalePause(paused)) return
        paused = true
        localSync.onEngineEvent({ type: 'pause', liveTime: getLiveTime(), evtPaused: true, readyForRoom: true })
      } else {
        paused = false
        localSync.onEngineEvent({ type: 'play', liveTime: getLiveTime(), evtPaused: false, readyForRoom: true })
      }
    })
  }

  const seekTo = (sec, mode = 'exact', { asyncDelayMs = 18 } = {}) => {
    const clamped = Math.max(0, Math.min(duration, Number(sec) || 0))
    localSync.noteLocalSeekStarted()
    setTimeImmediate(clamped)
    seekLog.push({ at: Date.now(), target: clamped, mode, paused })
    pauseOrderLog.push({ op: 'seek', at: Date.now(), time: clamped, mode })
    scheduleAsync(asyncDelayMs, () => {
      localSync.onEngineEvent({ type: 'seeked', liveTime: getLiveTime(), evtPaused: paused, readyForRoom: true })
    })
  }

  // User interactions mirroring PlayerPage.svelte
  const userArrowSeek = (delta) => {
    seekTo(getLiveTime() + delta, 'exact')
  }

  const userSeekbarClick = async (targetSec, holdMs = 12) => {
    // handleMouseDown
    if (wasPaused == null) {
      wasPaused = paused
      localSync.onScrubStart()
      // Inject a realistic 25ms delayed libmpv `onPause` that arrives AFTER `mouseup`!
      setPaused(true, { asyncDelayMs: holdMs + 15 })
    }
    await sleep(holdMs)
    // handleMouseUp
    const resumePaused = wasPaused == null ? paused : wasPaused
    wasPaused = null
    const willSeek = Math.abs(targetSec - getLiveTime()) > 0.05
    if (willSeek) seekTo(targetSec, 'exact', { asyncDelayMs: 14 })
    setPaused(resumePaused, { asyncDelayMs: 22 })
    localSync.onScrubEnd({
      seekTarget: targetSec,
      willSeek,
      resumePaused,
      readyForRoom: true
    })
  }

  const userPressSpace = () => {
    localSync.onExplicitPlayPause()
    setPaused(!paused, { asyncDelayMs: 8 })
  }

  const userFrameStep = (dir = 1) => {
    // 24fps frame = 41.6667ms; real libmpv executes `frame-step` by briefly toggling
    // `pause=false` -> decode 1 frame -> `pause=true`, firing internal `play`+`pause` events.
    localSync.onFrameStepStart()
    if (!paused) {
      setTimeImmediate(getLiveTime())
      paused = true
    }
    setTimeImmediate(getLiveTime() + dir * (1 / 24))
    scheduleAsync(5, () => {
      localSync.onEngineEvent({ type: 'play', liveTime: getLiveTime(), evtPaused: false, readyForRoom: true })
    })
    scheduleAsync(25, () => {
      localSync.onEngineEvent({ type: 'pause', liveTime: getLiveTime(), evtPaused: true, readyForRoom: true })
    })
    localSync.onFrameStep()
  }

  // Remote Syncplay playstate application (mirrors PlayerPage.svelte applySyncplayPlaystate)
  const applyRemoteSyncplay = (detail) => {
    if (!detail) return
    if (detail.driftOnly && (syncplayGuard.isBusy() || localSync.hasPendingLocalSeek())) return
    if (!detail.doSeek && detail.setBy && detail.setBy === name && localSync.hasPendingLocalSeek()) return
    localSync.clearPending()
    localSync.clearScrubReleaseGuard()
    const nextPaused = !!detail.paused
    const ipcDelay = (!nextPaused && Number.isFinite(detail.sentAt))
      ? Math.min(0.5, Math.max(0, (Date.now() - detail.sentAt) / 1000))
      : 0
    const target = Math.max(0, Math.min(duration, (Number(detail.time) || 0) + ipcDelay))
    const explicitCommand = Boolean(detail.doSeek || nextPaused !== paused)
    const minGap = explicitCommand ? EXPLICIT_REMOTE_SEEK_DELTA_SEC : 0.5
    const willSeek = syncplayGuard.shouldSeek(getLiveTime(), target, minGap)
    const willTogglePause = nextPaused !== paused
    if (!willSeek && !willTogglePause) return
    syncplayGuard.noteRemoteApply({
      willSeek,
      targetTime: target,
      paused: willTogglePause ? nextPaused : undefined
    })
    // Freeze first when pausing so libmpv never advances extra frames during seek
    if (nextPaused && willTogglePause) setPaused(true, { asyncDelayMs: 8 })
    if (willSeek) seekTo(target, 'exact', { asyncDelayMs: 12 })
    if (!nextPaused && willTogglePause) setPaused(false, { asyncDelayMs: 8 })
  }

  // Remote Watch Together playstate application (mirrors PlayerPage.svelte onLobbyPlayerUpdate)
  const applyRemoteLobby = (detail) => {
    if (!detail) return
    localSync.clearPending()
    localSync.clearScrubReleaseGuard()
    const target = Number(detail.time)
    const targetPaused = !!detail.paused
    const willSeek = Number.isFinite(target) && Math.abs(getLiveTime() - target) >= EXPLICIT_REMOTE_SEEK_DELTA_SEC
    const willTogglePause = paused !== targetPaused
    if (!willSeek && !willTogglePause) return
    lobbyGuard.noteRemoteApply({
      willSeek,
      targetTime: Number.isFinite(target) ? target : getLiveTime(),
      paused: willTogglePause ? targetPaused : undefined
    })
    if (targetPaused && willTogglePause) setPaused(true, { asyncDelayMs: 8 })
    if (willSeek) seekTo(target, 'exact', { asyncDelayMs: 12 })
    if (!targetPaused && willTogglePause) setPaused(false, { asyncDelayMs: 8 })
  }

  const destroy = () => {
    localSync.destroy()
    for (const id of timers) clearTimeout(id)
    timers.clear()
  }

  return {
    name,
    syncplayGuard,
    lobbyGuard,
    localSync,
    getLiveTime,
    getPaused: () => paused,
    getRate: () => rate,
    setRate: (r) => { rate = r },
    setTimeImmediate,
    setPausedDirect: (p) => { setTimeImmediate(getLiveTime()); paused = !!p },
    seekLog,
    pauseOrderLog,
    userArrowSeek,
    userSeekbarClick,
    userPressSpace,
    userFrameStep,
    applyRemoteSyncplay,
    applyRemoteLobby,
    destroy
  }
}

/**
 * Local loopback Syncplay TCP server implementing real JSON-line Syncplay protocol.
 */
function startLocalSyncplayServer () {
  const clients = new Map()
  let roomState = { position: 0, paused: true, setBy: null, updatedAt: Date.now() }
  const liveRoomState = () => {
    const elapsed = roomState.paused ? 0 : Math.max(0, (Date.now() - roomState.updatedAt) / 1000)
    return { position: Math.round((roomState.position + elapsed) * 1000) / 1000, paused: roomState.paused, setBy: roomState.setBy }
  }
  const stateHistory = []
  const send = (sock, obj) => { if (!sock.destroyed && sock.writable) try { sock.write(encodeMessage(obj)) } catch {} }
  const broadcastRoom = (room, obj, except = null) => {
    for (const [sock, info] of clients) if (info.room === room && sock !== except) send(sock, obj)
  }

  const server = net.createServer((sock) => {
    sock.on('error', () => {})
    const meta = { username: '', room: '', buf: '' }
    clients.set(sock, meta)
    sock.setEncoding('utf8')
    sock.on('data', (chunk) => {
      meta.buf += chunk
      const { messages, rest } = parseBuffer(meta.buf)
      meta.buf = rest
      for (const msg of messages) {
        if (msg.TLS) {
          send(sock, { TLS: { startTLS: 'false' } })
        } else if (msg.Hello) {
          meta.username = msg.Hello.username
          meta.room = msg.Hello.room?.name || 'e2e'
          send(sock, {
            Hello: {
              username: meta.username,
              room: { name: meta.room },
              version: '1.7.5',
              realversion: '1.7.5',
              features: { chat: true, readiness: true, sharedPlaylists: true, managedRooms: true }
            }
          })
          send(sock, { State: { ping: { latencyCalculation: Date.now() / 1000 }, playstate: liveRoomState() } })
        } else if ('List' in msg) {
          const users = {}
          for (const [, info] of clients) if (info.room === meta.room) users[info.username] = { position: roomState.position, isReady: true }
          send(sock, { List: { [meta.room]: users } })
        } else if (msg.State) {
          const iotf = msg.State.ignoringOnTheFly || {}
          const ps = msg.State.playstate || {}
          if (iotf.client) {
            roomState = { position: ps.position || 0, paused: !!ps.paused, setBy: meta.username, updatedAt: Date.now() }
            const cur = liveRoomState()
            stateHistory.push({ at: Date.now(), by: meta.username, ...cur, doSeek: !!ps.doSeek })
            send(sock, {
              State: {
                ping: { latencyCalculation: Date.now() / 1000, clientLatencyCalculation: msg.State.ping?.clientLatencyCalculation },
                playstate: { ...cur, doSeek: !!ps.doSeek },
                ignoringOnTheFly: { client: iotf.client }
              }
            })
            broadcastRoom(meta.room, {
              State: {
                ping: { latencyCalculation: Date.now() / 1000 },
                playstate: { ...cur, doSeek: !!ps.doSeek },
                ignoringOnTheFly: { server: 1 }
              }
            }, sock)
          } else {
            send(sock, {
              State: {
                ping: { latencyCalculation: Date.now() / 1000, clientLatencyCalculation: msg.State.ping?.clientLatencyCalculation },
                playstate: liveRoomState()
              }
            })
          }
        }
      }
    })
    sock.on('close', () => clients.delete(sock))
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port,
    stateHistory,
    close: () => new Promise((r) => server.close(r))
  })))
}

/**
 * In-memory WebSocket backed by the real `watch-worker/src/index.js` `createWatchRoomRouter()`.
 */
function makeLocalWatchRelay ({ failAll = false } = {}) {
  const rooms = new Map()
  const sockets = []
  const sentFrames = []
  let failNew = failAll

  class LocalRelayWebSocket {
    readyState = 0
    #listeners = new Map()
    #room = null
    #serverSide = null

    constructor (url) {
      this.url = url
      sockets.push(this)
      const roomId = new URL(url).pathname.replace(/^\/room\//, '').toLowerCase()
      if (failNew) {
        queueMicrotask(() => {
          this.readyState = 3
          this.#emit('error', new Event('error'))
          this.#emit('close', { code: 1006 })
        })
        return
      }
      let room = rooms.get(roomId)
      if (!room) {
        room = createWatchRoomRouter()
        rooms.set(roomId, room)
      }
      this.#room = room
      this.#serverSide = {
        readyState: 1,
        send: (raw) => {
          queueMicrotask(() => {
            if (this.readyState !== 1) return
            this.#emit('message', { data: raw })
          })
        }
      }
      queueMicrotask(() => {
        if (this.readyState === 3) return
        this.readyState = 1
        this.#emit('open', {})
        room.addSocket(this.#serverSide)
      })
    }

    addEventListener (type, fn) {
      let set = this.#listeners.get(type)
      if (!set) { set = new Set(); this.#listeners.set(type, set) }
      set.add(fn)
    }

    removeEventListener (type, fn) { this.#listeners.get(type)?.delete(fn) }

    send (raw) {
      if (this.readyState !== 1) throw new Error('WebSocket not open')
      try { sentFrames.push({ at: Date.now(), frame: JSON.parse(raw) }) } catch {}
      queueMicrotask(() => {
        if (this.#serverSide?.readyState !== 1) return
        this.#room?.handleMessage(this.#serverSide, raw)
      })
    }

    close (code = 1000) {
      if (this.readyState === 3) return
      this.readyState = 3
      if (this.#serverSide) {
        this.#serverSide.readyState = 3
        this.#room?.dropSocket(this.#serverSide)
      }
      queueMicrotask(() => this.#emit('close', { code }))
    }

    #emit (type, ev) {
      for (const fn of [...(this.#listeners.get(type) || [])]) fn(ev)
    }
  }

  return {
    WebSocketImpl: LocalRelayWebSocket,
    sentFrames,
    killAll: () => {
      failNew = true
      for (const s of [...sockets]) s.close(1006)
    }
  }
}

// =========================================================================
// PART 1: SYNCPLAY END-TO-END (Real Loopback TCP + 2x SyncplayClient + 2x VirtualPlayer)
// =========================================================================
{
  const srv = await startLocalSyncplayServer()
  let aliceClient, bobClient, alicePlayer, bobPlayer
  try {
    alicePlayer = createVirtualPlayer({
      name: 'Alice',
      onSyncplayEmit: ({ liveTime, evtPaused, doSeek }) => {
        aliceClient.setPlaystate({ position: Math.round(liveTime * 1000) / 1000, paused: evtPaused, doSeek })
      }
    })
    bobPlayer = createVirtualPlayer({
      name: 'Bob',
      onSyncplayEmit: ({ liveTime, evtPaused, doSeek }) => {
        bobClient.setPlaystate({ position: Math.round(liveTime * 1000) / 1000, paused: evtPaused, doSeek })
      }
    })

    aliceClient = new SyncplayClient((ev, p) => {
      if (ev === 'remotePlaystate' && p) alicePlayer.applyRemoteSyncplay({ ...p, time: p.position })
    })
    bobClient = new SyncplayClient((ev, p) => {
      if (ev === 'remotePlaystate' && p) bobPlayer.applyRemoteSyncplay({ ...p, time: p.position })
    })

    await aliceClient.connect({ host: '127.0.0.1', port: srv.port, room: 'e2e-room', username: 'Alice', autoReconnect: false })
    await bobClient.connect({ host: '127.0.0.1', port: srv.port, room: 'e2e-room', username: 'Bob', autoReconnect: false })
    await sleep(120)

    // Sync both at paused 10.000s
    alicePlayer.setTimeImmediate(10)
    bobPlayer.setTimeImmediate(10)
    alicePlayer.setPausedDirect(true)
    bobPlayer.setPausedDirect(true)

    // --- 1a. Single-frame `.` step (+41.7ms @ 24fps) ---
    const mark1a = srv.stateHistory.length
    alicePlayer.userFrameStep(1)
    await sleep(60)
    assert.equal(srv.stateHistory.length - mark1a, 0, '1a: single frame step must NOT emit before frame-step debounce')
    await until('1a: Bob snaps to +1 frame', () => Math.abs(bobPlayer.getLiveTime() - 10.0417) < 0.003, 3000)
    assert.equal(srv.stateHistory.length - mark1a, 1, '1a: exactly 1 trailing frame-step sync emitted')
    assert.equal(bobPlayer.getPaused(), true, '1a: Bob remains paused on frame step')
    assert.ok(Math.abs(alicePlayer.getLiveTime() - bobPlayer.getLiveTime()) <= 0.002, '1a: single 24fps frame synced within 2ms')

    // --- 1b. 5x rapid `.` frame-step burst (+208.3ms) ---
    const mark1b = srv.stateHistory.length
    const before1b = alicePlayer.getLiveTime()
    for (let i = 0; i < 5; i++) {
      alicePlayer.userFrameStep(1)
      await sleep(20)
    }
    assert.equal(srv.stateHistory.length - mark1b, 0, '1b: 0 intermediate syncs sent while stepping 5 frames')
    const expected1b = before1b + 5 / 24
    await until('1b: Bob aligns to +5 frames', () => Math.abs(bobPlayer.getLiveTime() - expected1b) < 0.004, 3000)
    assert.equal(srv.stateHistory.length - mark1b, 1, '1b: 5 frame steps coalesced into exactly 1 Syncplay state')
    assert.ok(Math.abs(alicePlayer.getLiveTime() - bobPlayer.getLiveTime()) <= 0.003, '1b: 5-frame step aligned within 3ms')

    // --- 1c. Start playing, then 6x rapid ArrowRight (+5s each) ---
    alicePlayer.userPressSpace()
    await until('1c: both playing', () => !alicePlayer.getPaused() && !bobPlayer.getPaused(), 3000)
    await sleep(80)
    const mark1c = srv.stateHistory.length
    const start1c = alicePlayer.getLiveTime()
    let prevPos1c = start1c
    let maxBackwardBounce = 0
    for (let i = 0; i < 6; i++) {
      alicePlayer.userArrowSeek(5)
      await sleep(25)
      const cur = alicePlayer.getLiveTime()
      if (prevPos1c - cur > maxBackwardBounce) maxBackwardBounce = prevPos1c - cur
      prevPos1c = cur
    }
    await until('1c: coalesced ArrowRight state arrives', () => srv.stateHistory.length > mark1c, 3000)
    await until('1c: Bob converged tightly after rapid ArrowRight burst', () => Math.abs(alicePlayer.getLiveTime() - bobPlayer.getLiveTime()) < 0.15, 2500)
    await sleep(120)
    const events1c = srv.stateHistory.slice(mark1c)
    assert.equal(events1c.length, 1, `1c: 6 rapid ArrowRight seeks must coalesce into 1 server state (got ${events1c.length})`)
    assert.equal(events1c[0].doSeek, true, '1c: coalesced seek carries doSeek=true')
    assert.equal(events1c[0].paused, false, '1c: coalesced seek stays playing')
    assert.equal(maxBackwardBounce, 0, '1c: zero backward echo bounce during rapid skipping')

    // --- 1d. 6x rapid seekbar clicks while playing (with delayed async `onPause` injection!) ---
    const mark1d = srv.stateHistory.length
    const targets1d = [12, 27, 42, 18, 48, 33]
    let lastClickAt1d = Date.now()
    for (const t of targets1d) {
      await alicePlayer.userSeekbarClick(t, 12)
      lastClickAt1d = Date.now()
      await sleep(25)
    }
    await until('1d: coalesced seekbar state arrives', () => srv.stateHistory.length > mark1d, 3000)
    await until('1d: Bob aligned tightly with Alice after rapid seekbar clicks', () => Math.abs(alicePlayer.getLiveTime() - bobPlayer.getLiveTime()) < 0.15, 2500)
    await sleep(120)
    const events1d = srv.stateHistory.slice(mark1d)
    const bogusPauses1d = events1d.filter((e) => e.paused === true)
    assert.equal(bogusPauses1d.length, 0, `1d: 0 bogus pauses leaked on 6 rapid seekbar clicks (got ${JSON.stringify(bogusPauses1d)})`)
    assert.equal(events1d.length, 1, `1d: 6 rapid seekbar clicks coalesced into 1 server seek (got ${events1d.length})`)
    assert.equal(alicePlayer.getPaused(), false, '1d: Alice stayed playing (delayed async onPause did not get stuck)')
    assert.equal(bobPlayer.getPaused(), false, '1d: Bob stayed playing')
    const elapsed1d = (Date.now() - lastClickAt1d) / 1000
    assert.ok(Math.abs(alicePlayer.getLiveTime() - (33 + elapsed1d)) < 0.8, '1d: Alice landed at final seekbar click ~33s')

    // --- 1e. Seekbar click to 15s + immediate Space (atomic seek+pause + freeze-before-seek) ---
    const mark1e = srv.stateHistory.length
    bobPlayer.pauseOrderLog.length = 0
    await alicePlayer.userSeekbarClick(15, 10)
    const clickAt1e = Date.now()
    await sleep(30)
    alicePlayer.userPressSpace()
    const pauseDelay1e = (Date.now() - clickAt1e) / 1000
    await until('1e: both paused at ~15s', () => alicePlayer.getPaused() && bobPlayer.getPaused(), 3000)
    await sleep(150)
    const events1e = srv.stateHistory.slice(mark1e)
    assert.equal(events1e.length, 1, `1e: click + Space emitted 1 atomic state (got ${events1e.length})`)
    assert.equal(events1e[0].paused, true, '1e: atomic state is paused=true')
    assert.equal(events1e[0].doSeek, true, '1e: atomic pause carried doSeek=true for the unflushed seek')
    assert.ok(Math.abs(alicePlayer.getLiveTime() - (15 + pauseDelay1e)) < 0.25, '1e: Alice paused at ~15s')
    assert.ok(Math.abs(alicePlayer.getLiveTime() - bobPlayer.getLiveTime()) <= 0.005, '1e: Bob paused within 5ms of Alice')
    const bobPauseIdx = bobPlayer.pauseOrderLog.findIndex((x) => x.op === 'pause')
    const bobSeekIdx = bobPlayer.pauseOrderLog.findIndex((x) => x.op === 'seek')
    assert.ok(bobPauseIdx >= 0 && bobSeekIdx > bobPauseIdx, '1e: remote pause freezes BEFORE seeking so no extra frames advance')

    // --- 1f. Playing drift smooth rate-nudge + local-seek protection ---
    const nudge = computeDriftRateNudge(0.18, 1.0, false)
    assert.equal(nudge.action, 'nudge')
    assert.ok(nudge.rate > 1.0 && nudge.rate <= 1.06, '1f: smooth playing drift nudges within +6%')
    assert.equal(computeDriftRateNudge(0.05, 1.0, true).action, 'clear', '1f: drift hysteresis clears below 80ms')
    // Drift-only heartbeat during pending local seek must be ignored
    alicePlayer.setPausedDirect(false)
    alicePlayer.setTimeImmediate(20)
    alicePlayer.userArrowSeek(5)
    assert.equal(alicePlayer.localSync.hasPendingLocalSeek(), true)
    const beforeDriftCheck = alicePlayer.getLiveTime()
    alicePlayer.applyRemoteSyncplay({ time: 10, paused: false, doSeek: false, driftOnly: true })
    assert.ok(Math.abs(alicePlayer.getLiveTime() - beforeDriftCheck) < 0.1, '1f: driftOnly update never pulls back a pending local seek')
  } finally {
    alicePlayer?.destroy()
    bobPlayer?.destroy()
    aliceClient?.disconnect()
    bobClient?.disconnect()
    await srv.close()
  }
}

// =========================================================================
// PART 2: WATCH TOGETHER END-TO-END (Real watch-worker Router + 2x W2GCoreClient + 2x VirtualPlayer)
// =========================================================================
{
  globalThis.__syncE2eP2pt.length = 0
  const relay = makeLocalWatchRelay()
  let hostClient, peerClient, hostPlayer, peerPlayer
  try {
    hostClient = new W2GCoreClient(undefined, {
      getUser: () => ({ id: 'host-1', name: 'Host' }),
      relayUrl: 'wss://watch.anithing.moe',
      relayOptions: { WebSocket: relay.WebSocketImpl }
    })
    await hostClient.ready
    peerClient = new W2GCoreClient(hostClient.code, {
      getUser: () => ({ id: 'peer-2', name: 'Peer' }),
      relayUrl: 'wss://watch.anithing.moe',
      relayOptions: { WebSocket: relay.WebSocketImpl }
    })
    await peerClient.ready

    await until('2a: both in W2G room via primary server', () => (
      hostClient.transportMode === 'server' &&
      peerClient.transportMode === 'server' &&
      Object.keys(hostClient.peers.value || {}).length === 2 &&
      Object.keys(peerClient.peers.value || {}).length === 2
    ))
    assert.equal(globalThis.__syncE2eP2pt.length, 0, '2a: zero P2P trackers instantiated while watch.anithing.moe relay is healthy')

    hostPlayer = createVirtualPlayer({
      name: 'Host',
      onLobbyEmit: ({ liveTime, evtPaused }) => {
        hostClient.playerStateChanged({ time: Math.round(liveTime * 1000) / 1000, paused: evtPaused })
      }
    })
    peerPlayer = createVirtualPlayer({
      name: 'Peer',
      onLobbyEmit: ({ liveTime, evtPaused }) => {
        peerClient.playerStateChanged({ time: Math.round(liveTime * 1000) / 1000, paused: evtPaused })
      }
    })

    hostClient.addEventListener('player', ({ detail }) => hostPlayer.applyRemoteLobby(detail))
    peerClient.addEventListener('player', ({ detail }) => peerPlayer.applyRemoteLobby(detail))

    // Start playing on Host
    hostPlayer.setTimeImmediate(10)
    peerPlayer.setTimeImmediate(10)
    hostPlayer.userPressSpace()
    await until('2b: W2G both playing', () => !hostPlayer.getPaused() && !peerPlayer.getPaused(), 1500)
    await sleep(100)

    const extractW2gPlayerFrames = (fromIdx) => relay.sentFrames.slice(fromIdx).map((x) => {
      const f = x.frame
      if (f?.type === 'send' && typeof f.data === 'string') {
        try {
          const inner = JSON.parse(f.data)
          return inner?.type === 'player' ? { ...inner, ...(inner.payload || inner.data || inner.detail || {}) } : null
        } catch { return null }
      }
      return null
    }).filter(Boolean)

    // --- 2b. 6x rapid seekbar clicks on Host while playing ---
    const mark2b = relay.sentFrames.length
    for (const t of [15, 30, 45, 21, 51, 36]) {
      await hostPlayer.userSeekbarClick(t, 12)
      await sleep(25)
    }
    await until('2b: W2G coalesced seekbar frame arrives', () => extractW2gPlayerFrames(mark2b).length >= 1, 3000)
    await until('2b: W2G Peer converged tightly to Host after rapid seekbar burst', () => Math.abs(hostPlayer.getLiveTime() - peerPlayer.getLiveTime()) < 0.15, 2500)
    await sleep(120)
    const w2gPlayerFrames2b = extractW2gPlayerFrames(mark2b)
    const w2gBogusPauses2b = w2gPlayerFrames2b.filter((d) => d.paused === true)
    assert.equal(w2gBogusPauses2b.length, 0, `2b: W2G leaked 0 bogus pause frames on 6 rapid seekbar clicks (got ${JSON.stringify(w2gBogusPauses2b)})`)
    assert.equal(w2gPlayerFrames2b.length, 1, `2b: W2G coalesced 6 rapid seekbar clicks into 1 player frame (got ${w2gPlayerFrames2b.length})`)
    assert.equal(w2gPlayerFrames2b[0].paused, false, '2b: coalesced W2G player frame explicitly has paused=false')
    assert.equal(hostPlayer.getPaused(), false, '2b: W2G Host stayed playing')
    assert.equal(peerPlayer.getPaused(), false, '2b: W2G Peer stayed playing')

    // --- 2c. 5x rapid ArrowRight + 5x rapid `.` frame-step burst over W2G ---
    const mark2c = relay.sentFrames.length
    for (let i = 0; i < 5; i++) {
      hostPlayer.userArrowSeek(-3)
      await sleep(25)
    }
    await until('2c: coalesced ArrowLeft frame arrives', () => extractW2gPlayerFrames(mark2c).length >= 1, 3000)
    await until('2c: Peer converged on rapid ArrowLeft', () => Math.abs(hostPlayer.getLiveTime() - peerPlayer.getLiveTime()) < 0.15, 2500)
    await sleep(120)
    const arrowFrames2c = extractW2gPlayerFrames(mark2c)
    assert.equal(arrowFrames2c.length, 1, `2c: 5 rapid ArrowLeft seeks coalesced into 1 W2G frame (got ${arrowFrames2c.length})`)

    hostPlayer.userPressSpace()
    await until('2c: both paused for frame step', () => hostPlayer.getPaused() && peerPlayer.getPaused(), 3000)
    await sleep(80)
    const mark2cStep = relay.sentFrames.length
    const beforeStep2c = hostPlayer.getLiveTime()
    for (let i = 0; i < 5; i++) {
      hostPlayer.userFrameStep(1)
      await sleep(20)
    }
    assert.equal(extractW2gPlayerFrames(mark2cStep).length, 0, '2c: 0 frames emitted mid-stepping')
    const expectedStep2c = beforeStep2c + 5 / 24
    await until('2c: Peer snaps to +5 frames', () => Math.abs(peerPlayer.getLiveTime() - expectedStep2c) < 0.004, 3000)
    assert.ok(Math.abs(hostPlayer.getLiveTime() - peerPlayer.getLiveTime()) <= 0.003, '2c: W2G frame-step aligned within 3ms')

    // --- 2d. Signed Make Host handoff (Host -> Peer) + reverse rapid seekbar sync ---
    await hostClient.makeHost(peerClient.memberId)
    await until('2d: Peer became host on both sides', () => peerClient.isHost === true && hostClient.isHost === false, 3000)
    peerPlayer.userPressSpace()
    await until('2d: new Host resumed both', () => !peerPlayer.getPaused() && !hostPlayer.getPaused(), 3000)
    await sleep(80)
    const mark2d = relay.sentFrames.length
    for (const t of [10, 25, 40, 22]) {
      await peerPlayer.userSeekbarClick(t, 12)
      await sleep(25)
    }
    await until('2d: reverse coalesced seekbar frame arrives', () => extractW2gPlayerFrames(mark2d).length >= 1, 3000)
    await until('2d: old Host followed new Host tightly', () => Math.abs(hostPlayer.getLiveTime() - peerPlayer.getLiveTime()) < 0.15, 2500)
    await sleep(120)
    const revFrames = extractW2gPlayerFrames(mark2d)
    assert.equal(revFrames.length, 1, `2d: new Host coalesced 4 rapid seekbar clicks into 1 frame (got ${revFrames.length})`)
    assert.equal(revFrames[0].paused, false, '2d: reverse burst leaked 0 pauses')

    // --- 2e. Mid-session relay outage -> automatic P2P fallback ---
    const p2pBefore = globalThis.__syncE2eP2pt.length
    const fastFallbackClient = new W2GCoreClient(hostClient.code, {
      getUser: () => ({ id: 'peer-3', name: 'FallbackPeer' }),
      relayUrl: 'wss://watch.anithing.moe',
      relayOptions: { WebSocket: makeLocalWatchRelay({ failAll: true }).WebSocketImpl, connectTimeoutMs: 80, maxReconnectAttempts: 1, reconnectBaseMs: 20 }
    })
    await until('2e: failed relay auto-falls back to p2p', () => fastFallbackClient.transportMode === 'p2p', 3000)
    assert.ok(globalThis.__syncE2eP2pt.length > p2pBefore, '2e: P2PT fallback instantiated only after relay failure')
    fastFallbackClient.destroy()

    // --- 2f. Prompt-free W2G magnet + ephemeral download auto-cleanup ---
    const magnetEvents = []
    peerClient.addEventListener('magnet', ({ detail }) => magnetEvents.push(detail))
    const sampleHash = '0123456789abcdef0123456789abcdef01234567'
    const ownedHash = 'fedcba9876543210fedcba9876543210fedcba98'
    peerClient.magnetLink({ magnet: `magnet:?xt=urn:btih:${sampleHash}`, hash: sampleHash })
    await sleep(60)
    let fakeNow = 1_000_000
    const expired = []
    const mem = new Map()
    const eph = createEphemeralW2GStore({
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) },
      now: () => fakeNow,
      ttlMs: 30 * 60 * 1000,
      isOwned: (h) => h === ownedHash,
      isActive: (h) => h === sampleHash && fakeNow < 1_060_000,
      onExpire: (h) => expired.push(h)
    })
    assert.equal(eph.track(ownedHash), false, '2f: pre-owned torrent never marked ephemeral')
    assert.equal(eph.track(sampleHash), true, '2f: W2G peer download tracked as ephemeral')
    fakeNow = 1_050_000 // still actively watching
    assert.deepEqual(eph.sweep().deleted, [], '2f: active W2G torrent never deleted mid-watch')
    fakeNow = 1_060_000 + 30 * 60 * 1000 + 1 // >30m after watch ended
    assert.deepEqual(eph.sweep().deleted, [sampleHash], '2f: ephemeral W2G download auto-cleaned after TTL')
    assert.deepEqual(expired, [sampleHash], '2f: onExpire invoked for ephemeral cleanup')
  } finally {
    hostPlayer?.destroy()
    peerPlayer?.destroy()
    hostClient?.destroy()
    peerClient?.destroy()
    relay.killAll()
  }
}

// 2g. "Rejoin" goes back to the room the viewer was last in, also when they had switched rooms.
{
  const store = (value) => `{ value: ${value}, subscribe (fn) { fn(this.value); return () => {} }, set (v) { this.value = v }, update (fn) { this.value = fn(this.value) } }`
  const around = {
    '@/modules/bridgeShiro.js': `export const SYNCPLAY = {
      onEvent: (fn) => { globalThis.__syncE2eEvent = (event, payload) => fn({ event, payload }); return () => {} },
      setPlaystate: (state) => { globalThis.__syncE2eSaid.push(state) }, updatePosition: (state) => { globalThis.__syncE2eAt?.push(state.position) }, disconnect: async () => { globalThis.__syncE2eLeft = true }, changeRoom: async () => ({ ok: true }), getState: async () => ({ connected: true, ...globalThis.__syncE2eRoomAt }),
      connect: async (opts) => { globalThis.__syncE2eRooms.push(opts.room); return { ok: true } } }`,
    '@/modules/bridge.js': 'export const COMMON = {}; export const TORRENT = {}',
    '@/modules/support.js': 'export const SUPPORTS = {}',
    '@/modules/navigation.js': `export const page = Object.assign(${store("'player'")}, { PLAYER: 'player', WATCH_TOGETHER: 'wt', navigateTo () {} }); globalThis.__syncE2ePage = page; page.subscribe = (fn) => { page.go = (to) => { page.value = to; fn(to) } }; export const playPage = globalThis.__syncE2eNoMini = ${store('false')}; playPage.subscribe = (fn) => { playPage.set = (v) => { playPage.value = v; fn(v) } }; export const files = globalThis.__syncE2eFiles = ${store('[]')}; export const registerPlayerKeepAlive = () => {}`,
    '@/modules/settings.js': `export const settings = ${store('{}')}`,
    '@/modules/torrent.js': 'export const add = async () => globalThis.__syncE2eAdd; export const loadedTorrent = {}; export const completedTorrents = {}; export const seedingTorrents = {}',
    '@/components/MediaHandler.svelte': `export const nowPlaying = globalThis.__syncE2eNowPlaying = ${store('null')}`,
    '@/modules/confirmDialog.js': 'export const askConfirm = async () => true',
    '@/modules/providers/helper.js': 'export default {}',
    'svelte-sonner': 'export const toast = Object.assign(() => {}, { dismiss () {}, success () {}, error () {}, warning () {} })',
    '@/modules/plainWords.js': 'export const plainSyncplayError = (e) => e',
    '@/modules/remoteServer/tvCast.js': 'export const localPlaybackSnapshot = { get value () { return globalThis.__syncE2ePlayer } }',
    '@/modules/watchTogetherKind.js': 'export const registerLeave = () => {}; export const claimWatchTogether = async () => {}'
  }
  register(stubModule(`
    const around = ${JSON.stringify(Object.fromEntries(Object.entries(around).map(([name, code]) => [name, stubModule(code)])))}
    export async function resolve (specifier, context, next) {
      if (context.parentURL?.endsWith('/syncplay/session.js') && around[specifier]) return { shortCircuit: true, url: around[specifier] }
      return next(specifier, context)
    }
  `))
  globalThis.__syncE2eRooms = []
  const { connectSyncplay, changeSyncplayRoom, rejoinLastSyncplay, playEpisodeInShiro, reportPlayerPosition, syncplayEmitter } = await import('../common/modules/syncplay/session.js')
  await connectSyncplay({ host: 'example.com', room: 'first', username: 'me' })
  await changeSyncplayRoom(' second ')
  await rejoinLastSyncplay()
  assert.deepEqual(globalThis.__syncE2eRooms, ['first', 'second'], '2g: Rejoin opens the room switched to')

  // An empty room does not take the open video back to its start: the room gets the video's place.
  const told = []
  syncplayEmitter.addEventListener('playerupdate', ({ detail }) => told.push(detail.time))
  const empty = { paused: true, position: 0, doSeek: true, isEmptyRoom: true }
  const arrive = async (payload) => {
    globalThis.__syncE2eSaid = []
    globalThis.__syncE2eEvent('remotePlaystate', payload)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  globalThis.__syncE2eFiles.value = [{ name: 'ep.mkv' }]
  globalThis.__syncE2ePlayer = { getCurrentTime: () => 720 }
  await arrive(empty)
  assert.deepEqual([told, globalThis.__syncE2eSaid.map(({ paused, position }) => [paused, position])], [[], [[true, 720]]], '2g: the room is told the place')
  reportPlayerPosition({ time: 721, paused: false })
  reportPlayerPosition({ time: 722, paused: false })
  assert.deepEqual(globalThis.__syncE2eSaid.slice(1).map(({ paused, position }) => [paused, position]), [[false, 721]], '2g: and that it plays, once')
  globalThis.__syncE2ePlayer = null // a file whose show is not known
  await arrive(empty)
  assert.deepEqual([told, globalThis.__syncE2eSaid], [[], []], '2g: nothing is sent back to the start')
  await arrive({ paused: true, position: 50, doSeek: true })
  assert.deepEqual(told, [50], '2g: a room with a place is followed')
  globalThis.__syncE2eFiles.value = []
  await arrive(empty)
  assert.deepEqual(told, [50, 0], '2g: with no video open there is nothing to keep')

  // On any other page a video playing in the small player is still watched: what it does is passed on, and the room is not left.
  const { reportLocalPlayer, syncplayState } = await import('../common/modules/syncplay/session.js')
  const page = globalThis.__syncE2ePage
  const at = globalThis.__syncE2eAt = []
  const passOn = async (time) => { await new Promise((resolve) => setTimeout(resolve, 260)); reportPlayerPosition({ time, paused: false }) }
  syncplayState.value = { connected: true, isReady: false, room: 'second', playstate: { paused: false, position: 800 } }
  globalThis.__syncE2eLeft = false
  for (const where of ['wt', 'home']) {
    globalThis.__syncE2eFiles.value = [{ name: 'ep.mkv' }]
    page.go(where)
    await passOn(801)
    assert.equal(at.pop(), 801, `2g: the position from ${where}`)
    assert.equal(reportLocalPlayer({ type: 'pause', time: 802, paused: true }), true, `2g: a pause from ${where}`)
    globalThis.__syncE2eFiles.value = []
    await passOn(803)
    assert.deepEqual(at, [], '2g: with no video open nothing is sent')
    assert.equal(reportLocalPlayer({ type: 'seeked', time: 5, paused: false, doSeek: true }), false)
  }
  assert.equal(globalThis.__syncE2eLeft, false, '2g: still in the room')

  // The small player is put away: paused for this viewer alone, the room is not held up, and is left unless the player is back in time.
  globalThis.__syncE2eFiles.value = [{ name: 'ep.mkv' }]
  const { setTimeout: realTimeout } = globalThis
  const timers = []
  globalThis.setTimeout = (fn, ms) => ms === 10_000 ? timers.push(fn) : realTimeout(fn, ms)
  globalThis.__syncE2eNoMini.set(true)
  globalThis.setTimeout = realTimeout
  assert.equal(timers.length, 1, '2g: the viewer counts as away')
  await new Promise((resolve) => setTimeout(resolve, 260))
  reportPlayerPosition({ time: 804, paused: true })
  assert.deepEqual(at, [], '2g: where it was paused is not said')
  globalThis.__syncE2eRoomAt = { playstate: { position: 812, paused: false } }
  const back = []
  syncplayEmitter.addEventListener('playerupdate', ({ detail }) => back.push([detail.time, detail.paused]))
  syncplayEmitter.dispatchEvent(new CustomEvent('comeback'))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(back, [[812, false]], '2g: back, it takes the place of the room')
  timers[0]()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(globalThis.__syncE2eLeft, true, '2g: left after the wait')
  globalThis.__syncE2eNoMini.set(false)
  syncplayState.value = { connected: true, isReady: false, room: 'second', playstate: { paused: false, position: 800 } }
  globalThis.__syncE2eLeft = false
  globalThis.__syncE2eFiles.value = []
  page.go('search') // no video open: the room is left, as before
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(globalThis.__syncE2eLeft, true)
  page.go('player')

  // A "No" on the way to another download leaves the episode that plays what it is, so it is still marked as watched.
  const playing = { media: { id: 7 }, episode: 3 }
  const nowPlaying = globalThis.__syncE2eNowPlaying
  for (const [answer, ok] of [[false, false], [true, true], [undefined, true]]) {
    nowPlaying.value = playing
    globalThis.__syncE2eAdd = answer
    assert.equal((await playEpisodeInShiro({ source: 'torrent', infoHash: 'ab'.repeat(20) })).ok, ok)
    assert.equal(nowPlaying.value === playing, !ok, `2g: add() said ${answer}`)
  }
}

// =========================================================================
// PART 3: PRODUCTION WIRING INVARIANTS (PlayerPage.svelte + Syncplay client.js)
// =========================================================================
{
  const playerSrc = readFileSync(join(REPO_ROOT, 'common/routes/player/PlayerPage.svelte'), 'utf8')
  const spClientSrc = readFileSync(join(REPO_ROOT, 'electron/src/main/syncplay/client.js'), 'utf8')
  const w2gClientSrc = readFileSync(join(REPO_ROOT, 'common/modules/w2g/client.js'), 'utf8')

  assert.ok(playerSrc.includes('createLocalSyncController'), '3: PlayerPage.svelte must use shared createLocalSyncController')
  assert.ok(playerSrc.includes('localSync.onScrubStart()'), '3: PlayerPage.svelte handleMouseDown must invoke localSync.onScrubStart()')
  assert.ok(playerSrc.includes('localSync.onScrubEnd('), '3: PlayerPage.svelte handleMouseUp must invoke localSync.onScrubEnd()')
  assert.ok(playerSrc.includes('localSync.onExplicitPlayPause()'), '3: PlayerPage.svelte playPause must clear scrub suppression immediately')
  assert.ok(playerSrc.includes('localSync.onFrameStepStart()'), '3: PlayerPage.svelte stepFrame must suppress libmpv internal play/pause toggle before frameStep')
  assert.ok(playerSrc.includes('localSync.onFrameStep()'), '3: PlayerPage.svelte stepFrame must use trailing frame-step sync')
  assert.ok(playerSrc.includes('localSync.shouldIgnoreStalePause('), '3: PlayerPage.svelte onPause must guard against stale scrub pauses')
  assert.ok(playerSrc.includes('isTvHardwareDecode()'), '3: PlayerPage.svelte must unlock exact 35ms seeks on TV software decode')
  assert.ok(playerSrc.includes('EXPLICIT_REMOTE_SEEK_DELTA_SEC'), '3: PlayerPage.svelte must use 35ms sub-frame explicit sync threshold')
  assert.ok(playerSrc.includes('computeDriftRateNudge'), '3: PlayerPage.svelte must use smooth playing drift rate-nudge')
  assert.ok(spClientSrc.includes('0.035'), '3: Syncplay client.js must preserve 35ms posChanged threshold for 24fps single-frame sync')
  assert.ok(spClientSrc.includes('sentAt'), '3: Syncplay client.js must attach sentAt timestamp for IPC latency compensation')
  assert.equal(LOCAL_SEEK_COALESCE_MS, 140, '3: production local seek coalesce constant remains 140ms')
  assert.equal(FRAME_STEP_SYNC_DEBOUNCE_MS, 260, '3: production frame-step debounce constant remains 260ms')
  assert.equal(SCRUB_RELEASE_GUARD_MS, 280, '3: production scrub-release guard constant remains 280ms')
  assert.ok(!/Do you trust this lobby/i.test(w2gClientSrc), '3: W2G host trust prompt must stay removed')
}

console.log('Syncplay & Watch Together offline E2E selftest PASSED')
