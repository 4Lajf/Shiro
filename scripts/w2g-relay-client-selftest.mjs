/**
 * End-to-end unit test for Watch Together server-primary (`wss://watch.anithing.moe`)
 * + automatic peer-to-peer (`p2pt`) fallback in `W2GCoreClient` & `WatchRelayTransport`.
 *
 * Uses the real `createWatchRoomRouter()` from `watch-worker/src/index.js` as an in-memory
 * WebSocket relay server and stubs `p2pt` to verify:
 *   1. Primary server connection works end-to-end (host election, signed chat, player sync,
 *      episode index sync, Make Host handoff, host leave handover) and NEVER instantiates `p2pt`.
 *   2. Initial relay failure/error automatically falls back to `p2pt` (`transportMode === 'p2p'`).
 *   3. Initial relay timeout automatically falls back to `p2pt`.
 *   4. Transient mid-session drop reconnects to the server without falling back to `p2pt`.
 *   5. Exhausted mid-session reconnects fall back cleanly to `p2pt`.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/w2g-relay-client-selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { createWatchRoomRouter } from '../watch-worker/src/index.js'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const p2ptStub = stub(`
  export default class P2PT {
    constructor (announce, code) {
      this.announce = announce
      this.code = code
      this.handlers = {}
      this.peers = {}
      globalThis.__w2gRelayTest.p2ptInstances.push(this)
    }
    on (name, fn) { (this.handlers[name] ||= []).push(fn) }
    start () { return Promise.resolve() }
    requestMorePeers () {}
    send () { return Promise.resolve() }
    destroy () { this.destroyed = true }
  }
`)

register(stub(`
  const p2ptStub = ${JSON.stringify(p2ptStub)}
  export async function resolve (specifier, context, next) {
    if (specifier === 'p2pt') return { shortCircuit: true, url: p2ptStub }
    return next(specifier, context)
  }
`))

globalThis.__w2gRelayTest = { p2ptInstances: [] }

const { W2GCoreClient } = await import('../common/modules/w2g/client.js')
const { PRIMARY_W2G_RELAY_URL, PRIMARY_W2G_SIGNAL_URL } = await import('../common/modules/w2g/trackers.js')

assert.equal(PRIMARY_W2G_RELAY_URL, 'wss://watch.anithing.moe')
assert.equal(PRIMARY_W2G_SIGNAL_URL, 'wss://signal.anithing.moe')

const until = async (label, pred, ms = 4000) => {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > ms) assert.fail(`Timed out waiting for: ${label}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

/**
 * In-memory WebSocket class backed by the real `watch-worker` room router, keyed by room path.
 */
function makeMockRelayWebSocketFactory ({ failAll = false, hangAll = false, msgDelayMs = 0 } = {}) {
  const rooms = new Map()
  const sockets = []
  let failNext = false
  let currentDelayMs = msgDelayMs

  class MockRelayWebSocket {
    readyState = 0
    #listeners = new Map()
    #room = null
    #serverSide = null

    constructor (url) {
      this.url = url
      sockets.push(this)
      const parsed = new URL(url)
      const roomId = parsed.pathname.replace(/^\/room\//, '').toLowerCase()

      if (hangAll) return
      if (failAll || failNext) {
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
          const deliver = () => {
            if (this.readyState !== 1) return
            this.#emit('message', { data: raw })
          }
          if (currentDelayMs > 0) setTimeout(deliver, currentDelayMs)
          else queueMicrotask(deliver)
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

    #emit (type, evt) {
      const set = this.#listeners.get(type)
      if (!set) return
      for (const fn of [...set]) fn(evt)
    }

    send (raw) {
      if (this.readyState !== 1 || !this.#room || !this.#serverSide) return
      this.#room.handleMessage(this.#serverSide, raw)
    }

    close () {
      if (this.readyState === 3) return
      this.readyState = 3
      if (this.#serverSide) this.#serverSide.readyState = 3
      this.#room?.dropSocket(this.#serverSide)
      this.#emit('close', { code: 1000 })
    }

    /** Simulate abrupt network drop from server side. */
    simulateDrop () {
      this.close()
    }
  }

  return {
    WebSocket: MockRelayWebSocket,
    sockets,
    setFailNext: (v) => { failNext = v },
    setMsgDelayMs: (ms) => { currentDelayMs = ms }
  }
}

// 1. Primary server relay works end-to-end and NEVER instantiates P2PT.
{
  globalThis.__w2gRelayTest.p2ptInstances.length = 0
  const mock = makeMockRelayWebSocketFactory()

  const host = new W2GCoreClient(undefined, {
    getUser: () => ({ id: 'u-host', name: 'Alice' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket }
  })
  await host.ready
  await until('host connected to server', () => host.transportMode === 'server')

  const guest = new W2GCoreClient(host.code, {
    getUser: () => ({ id: 'u-guest', name: 'Bob' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket }
  })
  await guest.ready
  await until('guest connected to server', () => guest.transportMode === 'server')

  // Host election & member list.
  await until('guest knows host', () => guest.hostId === host.memberId)
  await until('both see 2 members', () => Object.keys(host.peers.value).length === 2 && Object.keys(guest.peers.value).length === 2)
  assert.equal(globalThis.__w2gRelayTest.p2ptInstances.length, 0, 'P2PT must NOT be instantiated while watch.anithing.moe is healthy')

  // Bidirectional signed chat.
  host.message('Hello from Alice over watch.anithing.moe')
  await until('guest receives host chat', () => guest.messages.value.some((m) => m.type === 'incoming' && m.message === 'Hello from Alice over watch.anithing.moe'))
  guest.message('Hi Alice from Bob')
  await until('host receives guest chat', () => host.messages.value.some((m) => m.type === 'incoming' && m.message === 'Hi Alice from Bob'))

  // Playback state & episode index sync.
  const playerEvents = []
  const indexEvents = []
  guest.addEventListener('player', ({ detail }) => playerEvents.push(detail))
  guest.addEventListener('index', ({ detail }) => indexEvents.push(detail))
  host.playerStateChanged({ paused: false, time: 135 })
  host.mediaIndexChanged(3)
  await until('guest receives player sync', () => playerEvents.some((p) => p.paused === false && Math.abs(p.time - 135) < 0.1))
  await until('guest receives episode index', () => indexEvents.includes(3))

  // Make host handoff.
  const handed = await host.makeHost(guest.memberId)
  assert.equal(handed, true)
  await until('guest becomes host', () => guest.isHost === true && host.isHost === false && host.hostId === guest.memberId)

  // Clean leave hands host back to Alice.
  await guest.leave()
  await until('host returns to Alice when Bob leaves', () => host.isHost === true && host.hostId === host.memberId)
  assert.equal(globalThis.__w2gRelayTest.p2ptInstances.length, 0, 'P2PT must remain unused after clean relay session')
  host.destroy()
  console.log('  ok server-primary relay (chat, playback sync, host handover, zero P2P)')
}

// 2. Initial relay error triggers immediate P2P fallback.
{
  globalThis.__w2gRelayTest.p2ptInstances.length = 0
  const mock = makeMockRelayWebSocketFactory({ failAll: true })
  const events = []
  const client = new W2GCoreClient(undefined, {
    getUser: () => ({ id: 'u-fail', name: 'OfflineRelay' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket }
  })
  client.addEventListener('transport', ({ detail }) => events.push(detail))
  await client.ready
  await until('fell back to p2p on error', () => client.transportMode === 'p2p')
  assert.equal(globalThis.__w2gRelayTest.p2ptInstances.length, 1, 'P2PT fallback must start once')
  assert.equal(client.transport.value, 'p2p')
  assert.ok(events.some((e) => e.mode === 'p2p'))
  client.destroy()
  console.log('  ok automatic P2P fallback when watch.anithing.moe errors')
}

// 3. Initial relay timeout triggers P2P fallback.
{
  globalThis.__w2gRelayTest.p2ptInstances.length = 0
  const mock = makeMockRelayWebSocketFactory({ hangAll: true })
  const client = new W2GCoreClient(undefined, {
    getUser: () => ({ id: 'u-hang', name: 'SlowRelay' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket, connectTimeoutMs: 60 }
  })
  await client.ready
  await until('fell back to p2p on timeout', () => client.transportMode === 'p2p')
  assert.equal(globalThis.__w2gRelayTest.p2ptInstances.length, 1)
  client.destroy()
  console.log('  ok automatic P2P fallback when watch.anithing.moe times out')
}

// 4. Transient mid-session drop reconnects to server without falling back to P2P.
{
  globalThis.__w2gRelayTest.p2ptInstances.length = 0
  const mock = makeMockRelayWebSocketFactory()
  const host = new W2GCoreClient(undefined, {
    getUser: () => ({ id: 'u-rec-h', name: 'Host' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket, reconnectBaseMs: 25, maxReconnects: 2 }
  })
  await host.ready
  await until('host connected', () => host.transportMode === 'server')

  const guest = new W2GCoreClient(host.code, {
    getUser: () => ({ id: 'u-rec-g', name: 'Guest' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket, reconnectBaseMs: 25, maxReconnects: 2 }
  })
  await guest.ready
  await until('2 peers before drop', () => Object.keys(host.peers.value).length === 2)

  // Drop guest's WebSocket once — it should reconnect and rejoin the room over server.
  const guestWs = mock.sockets[1]
  guestWs.simulateDrop()
  await until('guest reconnects on server', () => mock.sockets.length >= 3 && Object.keys(host.peers.value).length === 2 && guest.transportMode === 'server')
  assert.equal(globalThis.__w2gRelayTest.p2ptInstances.length, 0, 'transient drop must not trigger P2P')
  host.destroy()
  guest.destroy()
  console.log('  ok transient mid-session drop reconnects to server without P2P fallback')
}

// 5. Exhausted mid-session reconnects fall back cleanly to P2P.
{
  globalThis.__w2gRelayTest.p2ptInstances.length = 0
  const mock = makeMockRelayWebSocketFactory()
  const client = new W2GCoreClient(undefined, {
    getUser: () => ({ id: 'u-exh', name: 'MidOutage' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket, reconnectBaseMs: 20, maxReconnects: 2 }
  })
  await client.ready
  await until('connected initially', () => client.transportMode === 'server')
  mock.setFailNext(true)
  mock.sockets[0].simulateDrop()
  await until('fell back to p2p after reconnects exhausted', () => client.transportMode === 'p2p')
  assert.equal(globalThis.__w2gRelayTest.p2ptInstances.length, 1)
  client.destroy()
  console.log('  ok mid-session outage falls back to P2P after reconnect retries exhaust')
}

// 6. Sub-second millisecond precision, transit latency compensation, host heartbeat, and late-join extrapolation.
{
  const mock = makeMockRelayWebSocketFactory()
  const host = new W2GCoreClient(undefined, {
    getUser: () => ({ id: 'u-prec-h', name: 'Host' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket }
  })
  await host.ready
  const guest = new W2GCoreClient(host.code, {
    getUser: () => ({ id: 'u-prec-g', name: 'Guest' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket }
  })
  await guest.ready
  await until('precision pair connected', () => Object.keys(host.peers.value).length === 2 && Object.keys(guest.peers.value).length === 2)

  const playerEvents = []
  const heartbeats = []
  guest.addEventListener('player', (e) => playerEvents.push(e.detail))
  guest.addEventListener('sync-heartbeat', (e) => heartbeats.push(e.detail))

  // 6a. Paused timestamp preserves exact milliseconds (10.208s -> 10.208s, NOT 10s).
  host.playerStateChanged({ paused: true, time: 10.208 })
  await until('exact paused timestamp delivered', () => playerEvents.some((e) => e.paused === true && e.time === 10.208))

  // 6b. Playing timestamp with 150ms transit delay compensates forward (~10.358s).
  mock.setMsgDelayMs(150)
  host.playerStateChanged({ paused: false, time: 10.208, rate: 1 })
  await until('playing transit-compensated event delivered', () => playerEvents.some((e) => e.paused === false))
  const playEvt = playerEvents.find((e) => e.paused === false)
  assert.ok(playEvt.time >= 10.30 && playEvt.time <= 10.55, `expected transit-compensated time ~10.36s, got ${playEvt.time}`)

  // 6c. Host heartbeat emits 'sync-heartbeat' without firing another 'player' hard-seek event.
  const countBeforeHb = playerEvents.length
  mock.setMsgDelayMs(0)
  host.playerStateChanged({ paused: false, time: 15.5, rate: 1, heartbeat: true })
  await until('sync-heartbeat delivered', () => heartbeats.length >= 1)
  assert.equal(playerEvents.length, countBeforeHb, 'heartbeat must not emit hard-seek player event')
  assert.ok(heartbeats[0].time >= 15.5 && heartbeats[0].time < 15.8)

  // 6d. Late joiner receives live extrapolated time while host is playing.
  await new Promise((r) => setTimeout(r, 220))
  const late = new W2GCoreClient(host.code, {
    getUser: () => ({ id: 'u-prec-l', name: 'LateJoiner' }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket }
  })
  const lateEvents = []
  late.addEventListener('player', (e) => lateEvents.push(e.detail))
  await late.ready
  await until('late joiner received initial extrapolated state', () => lateEvents.length >= 1)
  assert.equal(lateEvents[0].paused, false)
  assert.ok(lateEvents[0].time >= 15.68, `expected extrapolated late-join time >= 15.68s, got ${lateEvents[0].time}`)

  host.destroy()
  guest.destroy()
  late.destroy()
  console.log('  ok sub-second precision (10.208s), transit latency compensation, host heartbeat & late-join extrapolation')
}

console.log('w2g relay-client selftest: ok')
