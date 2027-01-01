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
 *   7. On direct connections the relay is asked again and returned to; a member reached only directly stays.
 *   8. A member that joins after the host changed still gets the release the lobby watches.
 *   9. Having the host's own earlier release open is following the host, not a copy of one's own.
 *  10. A time belongs to the file it was said for: the next file does not start at the last one's place.
 *  11. A host paused at the start is waited for, also by a guest who would start by itself; a file the host stopped sharing is
 *      gone for a guest who was away meanwhile, whichever of the two is the older version.
 *  12. A lobby everybody had left says it is over, also to a friend who follows its link, and takes that back for a host that was
 *      only away; "Make host" that could not be done says so.
 *  13. A host that answers a member which had lost it stays the host: only that member is told and sent the place again.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/w2g-relay-client-selftest.mjs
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
    send (peer, text) {
      if (peer.connected && peer.far) setImmediate(() => { for (const fn of peer.far.owner.handlers.msg || []) fn(peer.far, text) })
      return Promise.resolve()
    }
    destroy () {
      this.destroyed = true
      for (const channels of Object.values(this.peers)) for (const peer of Object.values(channels)) peer.connected = peer.far.connected = false
      this.peers = {}
    }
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

  // A guest on its own copy keeps its numbers to itself.
  const hostIndexes = []
  host.addEventListener('index', ({ detail }) => hostIndexes.push(detail))
  guest.setUseOwnCopy(true)
  guest.mediaIndexChanged(7)
  guest.setUseOwnCopy(false)
  guest.mediaIndexChanged(5)
  await until('host hears the guest again', () => hostIndexes.length > 0)
  assert.deepEqual(hostIndexes, [5])

  // A new release starts at its own first number, and the file the host opens in it is told even under the number of the last one.
  const release = 'ab'.repeat(20)
  host.magnetLink({ magnet: `magnet:?xt=urn:btih:${release}&dn=Pack`, hash: release })
  await until('guest has the release', () => guest.magnet?.hash === release)
  assert.equal(host.index, 0)
  assert.equal(guest.index, 0)
  indexEvents.length = 0
  host.mediaIndexChanged(5, { release, file: 'file-of-episode-6' })
  await until('guest hears the file', () => guest.playing?.file === 'file-of-episode-6')
  assert.deepEqual(indexEvents, [5], 'the number stays what older versions read')
  host.mediaIndexChanged(5, { release, file: 'file-of-episode-6' })
  // The word on a file can come before the pick it belongs to: kept, and nothing of the old release plays.
  const next = 'cd'.repeat(20)
  host.mediaIndexChanged(2, { release: next, file: 'next-3' })
  await until('guest keeps the word', () => guest.playing?.file === 'next-3')
  host.magnetLink({ magnet: `magnet:?xt=urn:btih:${next}&dn=Next`, hash: next })
  await until('guest has the next release', () => guest.magnet?.hash === next)
  assert.deepEqual([guest.index, guest.playing?.file, host.playing?.file], [2, 'next-3', 'next-3'])
  assert.deepEqual(indexEvents, [5])
  const late = new W2GCoreClient(host.code, { getUser: () => ({ id: 'u-late', name: 'Cid' }), relayUrl: 'wss://watch.anithing.moe', relayOptions: { WebSocket: mock.WebSocket } })
  await until('a member that joins late hears the file too', () => late.playing?.file === 'next-3' && late.index === 2)
  await late.leave()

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

  // 6c2. The host's speed is the lobby's; a member's own, and a host of an earlier version that says none, are not.
  assert.equal(heartbeats[0].hostRate, 1)
  host.playerStateChanged({ paused: false, time: 15.6, rate: 1.5 })
  await until("the host's new speed delivered", () => playerEvents.some((e) => e.hostRate === 1.5))
  assert.equal(guest.getLivePlayerState().hostRate, 1.5)
  const hostHeard = []
  host.addEventListener('player', (e) => hostHeard.push(e.detail))
  guest.playerStateChanged({ paused: true, time: 15.7, rate: 1 })
  await until("the guest's pause delivered", () => hostHeard.length >= 1)
  assert.equal(hostHeard[0].hostRate, undefined)
  const { stringify } = JSON
  JSON.stringify = (value, ...rest) => stringify(value?.type === 'player' ? { ...value, payload: { ...value.payload, rate: undefined } } : value, ...rest)
  const heardBefore = heartbeats.length
  host.playerStateChanged({ paused: false, time: 15.5, rate: 1.5, heartbeat: true })
  JSON.stringify = stringify
  await until('heartbeat without a speed delivered', () => heartbeats.length > heardBefore)
  assert.equal(heartbeats.at(-1).hostRate, undefined)
  host.playerStateChanged({ paused: false, time: 15.5, rate: 1, heartbeat: true })
  await until("the host's normal speed delivered", () => heartbeats.at(-1).hostRate === 1)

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

// 7. The relay is asked again after the switch to direct connections, and returned to without losing who is reached directly.
{
  const nets = globalThis.__w2gRelayTest.p2ptInstances
  nets.length = 0
  const mock = makeMockRelayWebSocketFactory()
  const own = makeMockRelayWebSocketFactory()
  const offline = makeMockRelayWebSocketFactory({ failAll: true })
  // The guest's own network, which fails by itself; the rooms are the shared ones.
  let guestOffline = false
  const GuestSocket = class { constructor (url) { return new (guestOffline ? offline : mock).WebSocket(url) } }
  const join = (code, name, WebSocket) => new W2GCoreClient(code, {
    getUser: () => ({ id: `u-${name}`, name }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket, reconnectBaseMs: 10, maxReconnects: 2, returnBaseMs: 60 }
  })
  const host = join(undefined, 'Host', mock.WebSocket)
  await host.ready
  const guest = join(host.code, 'Guest', GuestSocket)
  await until('both on the relay', () => Object.keys(host.peers.value).length === 2 && Object.keys(guest.peers.value).length === 2)
  // A member whose network never reaches the relay.
  const direct = join(host.code, 'Direct', offline.WebSocket)
  await until('the third is on direct connections', () => direct.transportMode === 'p2p')

  guestOffline = true
  mock.sockets[1].simulateDrop()
  await until('guest fell back', () => guest.transportMode === 'p2p')
  const [directNet, guestNet] = nets
  const atGuest = { id: 'net-direct', channelName: 'c', connected: true, owner: guestNet }
  const atDirect = { id: 'net-guest', channelName: 'c', connected: true, owner: directNet, far: atGuest }
  atGuest.far = atDirect
  guestNet.peers['net-direct'] = { c: atGuest }
  directNet.peers['net-guest'] = { c: atDirect }
  for (const fn of guestNet.handlers.peerconnect) fn(atGuest)
  for (const fn of directNet.handlers.peerconnect) fn(atDirect)
  await until('guest and the third reach each other directly', () => !!guest.peers.value[direct.memberId] && !!direct.peers.value[guest.memberId])

  guestOffline = false
  await until('guest is back on the relay with the host', () => guest.transportMode === 'server' && !!guest.peers.value[host.memberId] && !!host.peers.value[guest.memberId])
  await new Promise((resolve) => setTimeout(resolve, 1300)) // past the next look at who is here
  assert.ok(guest.peers.value[direct.memberId], 'the member reached directly is still there')
  guest.message('still here')
  for (const other of [host, direct]) await until('both hear the guest', () => other.messages.value.some((m) => m.message === 'still here'))
  direct.message('and me')
  await until('the guest hears the third', () => guest.messages.value.some((m) => m.message === 'and me'))
  assert.equal(guestNet.destroyed, undefined)

  // Nobody is reached only directly any more: the direct connections end.
  atGuest.connected = atDirect.connected = false
  await until('the spare direct connections are closed', () => guestNet.destroyed === true)
  assert.equal(Object.keys(guest.peers.value).length, 2)
  assert.equal(guest.transportMode, 'server')
  host.destroy(); guest.destroy(); direct.destroy()
  assert.equal(own.sockets.length, 0)
  console.log('  ok the relay is returned to, and a member reached only directly stays')
}

// 8 and 9. What the host picked outlives a change of host, and the host's own earlier release is no copy of one's own.
{
  const mock = makeMockRelayWebSocketFactory()
  const member = (code, name) => {
    const added = []
    const client = new W2GCoreClient(code, {
      getUser: () => ({ id: `u-${name}`, name }),
      onAddMagnet: (magnet) => added.push(magnet),
      relayUrl: 'wss://watch.anithing.moe',
      relayOptions: { WebSocket: mock.WebSocket }
    })
    return Object.assign(client, { added })
  }
  const release = (c, name) => ({ hash: c.repeat(40), magnet: `magnet:?xt=urn:btih:${c.repeat(40)}&dn=${encodeURIComponent(name)}` })
  const first = release('a', '[SubsPlease] Frieren - 01 (1080p).mkv')
  const second = release('b', '[Erai-raws] Frieren - 01 [1080p].mkv')
  const third = release('c', '[Erai-raws] Frieren - 02 [1080p].mkv')
  const host = member(undefined, 'Host')
  await host.ready
  const guest = member(host.code, 'Guest')
  await until('guest is in', () => Object.keys(host.peers.value).length === 2)
  host.magnetLink(first)
  await until('guest has the first release', () => guest.added.length === 1)
  guest.setLocalFile({ name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420, source: 'torrent', release: first.hash.toUpperCase() })
  host.magnetLink(second)
  await until('guest follows to another release of the same episode', () => guest.added.length === 2)
  assert.equal(guest.useOwnCopy.value, false)
  host.magnetLink(third)
  await until('and to the next episode', () => guest.added.length === 3)

  // A release of its own, which no host named, is still its own copy.
  guest.setLocalFile({ name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420, source: 'torrent', release: 'd'.repeat(40) })
  host.magnetLink(second)
  await until('the pick is known', () => guest.hostPick.value?.hash === second.hash)
  assert.deepEqual([guest.useOwnCopy.value, guest.added.length], [true, 3])
  guest.setUseOwnCopy(false)

  await until('the host can hand over', () => host.canMakeHost(guest.memberId))
  assert.equal(await host.makeHost(guest.memberId), true)
  await until('guest hosts', () => guest.isHost && host.hostId === guest.memberId)
  const late = member(host.code, 'Late')
  await until('who joins after the change gets the release', () => late.added.length === 1)
  assert.equal(late.magnet.hash, second.hash)
  assert.deepEqual([host.added.length, guest.added.length], [0, 3], 'those who have it are given nothing again')

  guest.shareDirectFile({ id: 'share-0001', name: 'movie.mkv', size: 5 })
  await until('the others know the shared file', () => host.directFile.value && late.directFile.value)
  // Sharing a file took the release away, also for who joins while it is shared.
  const during = member(host.code, 'During')
  await until('one who joins now gets the file', () => during.directFile.value?.name === 'movie.mkv')
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.deepEqual([during.added, during.hostPick.value], [[], null], 'and not the release from before')
  during.destroy()
  // The next host names none either.
  await until('the role can go on', () => guest.canMakeHost(host.memberId))
  assert.equal(await guest.makeHost(host.memberId), true)
  await until('the first host hosts again', () => host.isHost)
  const later = member(host.code, 'Later')
  await until('a last one joins', () => later.hostId === host.memberId)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.deepEqual([later.added, later.hostPick.value], [[], null])
  for (const client of [host, guest, late, later]) client.destroy()
  console.log('  ok a change of host keeps the release for who joins later; the host\'s earlier release is no own copy')
}

// 10. A time belongs to the file it was said for
{
  const mock = makeMockRelayWebSocketFactory()
  const member = (code, name) => new W2GCoreClient(code, {
    getUser: () => ({ id: `u-${name}`, name }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket }
  })
  const release = 'a'.repeat(40)
  const host = member(undefined, 'Host')
  await host.ready
  const guest = member(host.code, 'Guest')
  await until('guest is in', () => [host, guest].every((client) => Object.keys(client.peers.value).length === 2) && guest.hostId === host.memberId)
  await new Promise((resolve) => setTimeout(resolve, 200)) // what the host tells a newcomer has arrived
  const heard = []
  for (const type of ['player', 'sync-heartbeat']) guest.addEventListener(type, ({ detail }) => heard.push(detail.time))
  host.magnetLink({ hash: release, magnet: `magnet:?xt=urn:btih:${release}&dn=Pack` })
  host.mediaIndexChanged(3, { release, file: 'file-4' })
  host.playerStateChanged({ time: 1360, paused: false, file: 'file-4' })
  await until('guest plays along', () => guest.getLivePlayerState().time >= 1360)

  host.mediaIndexChanged(4, { release, file: 'file-5' })
  await until('guest is told of the next episode', () => guest.playing?.file === 'file-5')
  const waiting = guest.getLivePlayerState()
  assert.deepEqual([waiting.time, waiting.paused, waiting.hasState], [0, true, true], 'the next episode waits at its start')

  heard.length = 0
  host.playerStateChanged({ time: 1362, paused: false, heartbeat: true, file: 'file-4' })
  host.playerStateChanged({ time: 1, paused: false, file: 'file-5' })
  await until('the next episode starts', () => heard.length > 0)
  assert.ok(heard.every((time) => time < 5), `no time of the episode before: ${heard}`)

  // An earlier version names no file: its word counts as before.
  host.playerStateChanged({ time: 300, paused: true })
  await until('a time without a file is followed', () => heard.at(-1) === 300)
  // The same file named for the first time is no other file.
  host.playing = guest.playing = null
  host.mediaIndexChanged(4, { release, file: 'file-5' })
  await until('the file has its name', () => guest.playing?.file === 'file-5')
  assert.equal(guest.getLivePlayerState().time, 300)
  for (const client of [host, guest]) client.destroy()
  console.log('  ok the next file waits at its start, and a time of the one before is not followed')
}

// 11. What a guest hears who was not there, or hears nothing new
{
  const mock = makeMockRelayWebSocketFactory()
  const member = (code, name) => new W2GCoreClient(code, {
    getUser: () => ({ id: `u-${name}`, name }),
    relayUrl: 'wss://watch.anithing.moe',
    relayOptions: { WebSocket: mock.WebSocket }
  })
  const host = member(undefined, 'Host')
  await host.ready
  const guest = member(host.code, 'Guest')
  await until('guest is in', () => guest.hostId === host.memberId && Object.keys(guest.peers.value).length === 2)
  await until('the host\'s word that it waits counts', () => guest.getLivePlayerState().hasState)
  assert.deepEqual([guest.getLivePlayerState().paused, guest.getLivePlayerState().time], [true, 0])

  for (const isOldHost of [false, true]) {
    host.shareDirectFile({ id: `share-000${isOldHost ? 2 : 1}`, name: 'movie.mkv', size: 5 })
    await until('guest has the file', () => guest.directFile.value?.name === 'movie.mkv')
    // The guest's connection drops, the sharing stops, and the guest comes back. An older host says nothing of a file then.
    const { stringify } = JSON
    if (isOldHost) JSON.stringify = (value) => stringify(value, (key, v) => key === 'directFile' && v === null ? undefined : v)
    try {
      mock.sockets.filter((socket) => socket.readyState === 1).at(-1).simulateDrop()
      host.clearDirectFile()
      assert.ok(guest.directFile.value)
      await until('the file is gone', () => guest.directFile.value === null, 8000)
    } finally {
      JSON.stringify = stringify
    }
  }
  for (const client of [host, guest]) client.destroy()
  console.log('  ok a host paused at the start is waited for, and a file no longer shared is gone for who was away')
}

// 12. A lobby nobody can host.
{
  const { noLobbyHostKnown } = await import('../common/modules/w2g/lobbyUi.js')
  const { LOBBY_OVER, HOST_IS_BACK, hostNotChangedLine } = await import('../common/modules/lobbyHostWords.js')
  const mock = makeMockRelayWebSocketFactory()
  const member = (code, name) => {
    const told = []
    const client = new W2GCoreClient(code, { getUser: () => ({ id: `u-${name}`, name }), relayUrl: 'wss://watch.anithing.moe', relayOptions: { WebSocket: mock.WebSocket }, overAfterLooks: 2, notify: (line) => told.push(line) })
    return Object.assign(client, { told })
  }
  const host = member(undefined, 'Host')
  await host.ready
  const code = host.code
  const again = member(code, 'Again')
  await until('the host is known', () => again.hostId === host.memberId)
  assert.equal(await host.makeHost('0'.repeat(32)), false)
  assert.deepEqual(host.told, [hostNotChangedLine(null)])
  await new Promise((resolve) => setTimeout(resolve, 2500))
  assert.deepEqual([host.over.value, again.over.value], [false, false])
  host.destroy()
  await again.leave()
  await new Promise((resolve) => setTimeout(resolve, 400))

  const first = member(code, 'First')
  assert.equal(noLobbyHostKnown(first), true)
  await until('the lobby is over', () => first.over.value, 6000)
  assert.equal(noLobbyHostKnown(first), false, 'nobody is being looked for any more')
  const friend = member(code, 'Friend')
  await until('for the friend too', () => friend.over.value, 6000)
  assert.deepEqual([first.told, friend.told, first.isHost, friend.isHost], [[LOBBY_OVER], [LOBBY_OVER], false, false], 'said once, and nobody took the lobby')
  for (const client of [first, friend]) client.destroy()

  // The host was only away: a lobby that is alive is not called over for good.
  const away = member(undefined, 'Away')
  await away.ready
  await until('the host is connected', () => away.transportMode === 'server')
  const socket = mock.sockets.at(-1)
  mock.setFailNext(true)
  socket.simulateDrop()
  await new Promise((resolve) => setTimeout(resolve, 20))
  mock.setFailNext(false)
  const waiting = member(away.code, 'Waiting')
  await until('nobody is there', () => waiting.over.value || waiting.hostId, 6000)
  await until('the host is found', () => waiting.hostId === away.memberId && !waiting.over.value, 9000)
  if (waiting.told.length) assert.deepEqual(waiting.told, [LOBBY_OVER, HOST_IS_BACK])
  for (const client of [away, waiting]) client.destroy()
  console.log('  ok a lobby nobody can host says so, and only then')
}

// 13. A member that lost its line and took over comes back: the host stays who it was, which is news to that member alone.
{
  const mock = makeMockRelayWebSocketFactory()
  const realNow = Date.now
  const start = realNow()
  Date.now = () => start + (realNow() - start) * 4 // the waits of a lost host, in a quarter of the time
  const member = async (code, name) => {
    const told = []
    const client = Object.assign(new W2GCoreClient(code, { getUser: () => ({ id: `u-${name}`, name }), relayUrl: 'wss://watch.anithing.moe', relayOptions: { WebSocket: mock.WebSocket, reconnectBaseMs: name === 'Lost' ? 5000 : 25 }, notify: (line) => told.push(line) }), { told })
    await client.ready
    return client
  }
  const clients = []
  try {
    const host = await member(undefined, 'Host')
    clients.push(host)
    for (const name of ['Third', 'Lost']) {
      clients.push(await member(host.code, name))
      await until(`${name} is in`, () => clients.at(-1).hostId === host.memberId && host.memberOrder.length === clients.length, 16_000)
    }
    const [, third, lost] = clients
    host.shareDirectFile({ id: 'shared-file-1', name: 'ep.mkv', size: 1000 })
    await until('the file is shared', () => lost.directFile.value && third.directFile.value, 16_000)
    const toThird = []
    const { send } = mock.sockets[0]
    mock.sockets[0].send = function (raw) {
      if (JSON.parse(raw).to === host.peers.value[third.memberId].peer.id) toThird.push(raw)
      return send.call(this, raw)
    }
    mock.sockets.at(-1).simulateDrop()
    await until('it took over', () => lost.isHost, 40_000)
    await until('the host is the host again', () => lost.hostId === host.memberId, 40_000)
    await until('it has the shared file again', () => lost.directFile.value?.hostId === host.memberId, 16_000)
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual([host.isHost, host.told, third.told], [true, [], []], 'nobody else is told of a change')
    assert.deepEqual(lost.told.at(-1), 'Host is now the host.')
    assert.ok(toThird.length)
    assert.equal(toThird.filter((raw) => /"type\\?":\\?"(?:player|index)/.test(raw)).length, 0, 'nor sent the place again')
  } finally {
    for (const client of clients) client.destroy()
    Date.now = realNow
  }
  console.log('  ok a host that stays is no change of host')
}

console.log('w2g relay-client selftest: ok')
