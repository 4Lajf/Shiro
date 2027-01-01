/**
 * End-to-end offline selftest for Watch Together arbitrary local file direct sharing:
 * - Two `W2GCoreClient`s connected over an in-memory `WatchRelayTransport` (with `ice_config` TURN response)
 * - In-memory `RTCPeerConnection` + `RTCDataChannel` pair carrying framed HTTP-Range chunks
 * - Real host `LocalFileServer` serving a temp binary file (`LocalDiskFile`)
 * - Real guest `LocalFileServer` serving `VirtualDirectFile` over loopback HTTP 206 Range requests
 * - Verifies Desktop binary chunks, Android base64 chunks, suffix Range (`bytes=-1024`),
 *   non-host forgery rejection, host stop cleanup, and instability notice copy.
 *
 * Run:
 *   node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/w2g/directShare.selftest.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Stub `p2pt` so directShare selftest never loads native `node-datachannel` or hits external trackers.
const stubModule = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const p2ptStub = stubModule(`
  export default class P2PT {
    on () {}
    start () { return Promise.resolve() }
    requestMorePeers () {}
    send () { return Promise.resolve() }
    destroy () {}
  }
`)
register(stubModule(`
  const p2ptStub = ${JSON.stringify(p2ptStub)}
  export async function resolve (specifier, context, next) {
    if (specifier === 'p2pt') return { shortCircuit: true, url: p2ptStub }
    return next(specifier, context)
  }
`))

const { W2GCoreClient } = await import('./client.js')
const {
  createDirectShareController,
  DIRECT_SHARE_NOTICE_BODY,
  DIRECT_SHARE_NOTICE_TITLE,
  encodeChunkFrame,
  decodeChunkFrame
} = await import('./directShare.js')
const { evaluatePeerMismatch } = await import('../syncplay/episodeMatch.js')
const { LocalDiskFile, LocalFileServer, VirtualDirectFile } = await import('../../../client/lib/localFileServer.js')

const waitFor = async (predicate, timeoutMs = 4_000, label = 'condition') => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const val = predicate()
    if (val) return val
    await new Promise((r) => setTimeout(r, 15))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

// 1. Frame codec sanity & notice copy check.
{
  const payload = new Uint8Array([1, 2, 3, 4, 250])
  const frame = encodeChunkFrame(42, payload)
  const decoded = decodeChunkFrame(frame)
  assert.equal(decoded.reqId, 42)
  assert.deepEqual([...decoded.data], [1, 2, 3, 4, 250])
  assert.equal(decodeChunkFrame(new Uint8Array([1, 2])), null)
  assert.match(DIRECT_SHARE_NOTICE_TITLE, /experimental/i)
  assert.match(DIRECT_SHARE_NOTICE_BODY, /unstable/i)
  assert.match(DIRECT_SHARE_NOTICE_BODY, /fail entirely/i)
}

// 2. Build an in-memory WebSocket relay room (matching watch-worker protocol including ice_config).
function makeInMemoryRelayHub () {
  const rooms = new Map()
  let seq = 0

  class MockWebSocket {
    readyState = 0
    #listeners = new Map()
    #room
    #peerId

    constructor (url) {
      const m = /\/room\/([^/?#]+)/.exec(String(url))
      const roomId = m ? m[1] : 'default'
      if (!rooms.has(roomId)) rooms.set(roomId, new Map())
      this.#room = rooms.get(roomId)
      this.#peerId = `relay-peer-${++seq}`
      queueMicrotask(() => {
        if (this.readyState === 3) return
        this.readyState = 1
        const existing = [...this.#room.keys()]
        this.#room.set(this.#peerId, this)
        this.#deliver({ type: 'welcome', peerId: this.#peerId, peers: existing })
        for (const [otherId, otherWs] of this.#room.entries()) {
          if (otherId !== this.#peerId) otherWs.#deliver({ type: 'peer_joined', peerId: this.#peerId })
        }
      })
    }

    addEventListener (type, fn) {
      if (!this.#listeners.has(type)) this.#listeners.set(type, new Set())
      this.#listeners.get(type).add(fn)
    }

    #deliver (obj) {
      if (this.readyState !== 1) return
      const data = JSON.stringify(obj)
      for (const fn of [...(this.#listeners.get('message') || [])]) fn({ data })
    }

    send (raw) {
      if (this.readyState !== 1) return
      const msg = JSON.parse(String(raw))
      if (msg.type === 'ping') {
        this.#deliver({ type: 'pong', ts: Date.now() })
      } else if (msg.type === 'ice_config') {
        this.#deliver({
          type: 'ice_config',
          reqId: msg.reqId,
          iceServers: [
            { urls: ['stun:stun.cloudflare.com:3478'] },
            { urls: ['turn:turn.test.local:3478'], username: 'u', credential: 'c' }
          ]
        })
      } else if (msg.type === 'send') {
        const target = this.#room.get(msg.to)
        if (target) target.#deliver({ type: 'msg', from: this.#peerId, data: msg.data })
      }
    }

    close () {
      if (this.readyState === 3) return
      this.readyState = 3
      this.#room.delete(this.#peerId)
      for (const otherWs of this.#room.values()) {
        otherWs.#deliver({ type: 'peer_left', peerId: this.#peerId })
      }
      for (const fn of [...(this.#listeners.get('close') || [])]) fn({})
    }
  }

  return MockWebSocket
}

// 3. Deterministic in-memory RTCPeerConnection + RTCDataChannel pair.
function makeMockRtcFactory () {
  const peersByOfferId = new Map()
  let pcSeq = 0

  class MockDataChannel {
    label
    readyState = 'connecting'
    binaryType = 'arraybuffer'
    bufferedAmount = 0
    bufferedAmountLowThreshold = 0
    onopen = null
    onclose = null
    onerror = null
    onmessage = null
    #partner = null
    #listeners = new Map()

    constructor (label) {
      this.label = label
    }

    addEventListener (type, fn) {
      if (!this.#listeners.has(type)) this.#listeners.set(type, new Set())
      this.#listeners.get(type).add(fn)
    }

    removeEventListener (type, fn) {
      this.#listeners.get(type)?.delete(fn)
    }

    link (other) {
      this.#partner = other
      other.#partner = this
      this.readyState = 'open'
      other.readyState = 'open'
      queueMicrotask(() => {
        this.onopen?.({})
        other.onopen?.({})
      })
    }

    send (data) {
      if (this.readyState !== 'open' || !this.#partner || this.#partner.readyState !== 'open') {
        throw new Error('DataChannel not open')
      }
      const copy = typeof data === 'string'
        ? data
        : (data instanceof ArrayBuffer ? data.slice(0) : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
      const target = this.#partner
      queueMicrotask(() => {
        if (target.readyState === 'open') target.onmessage?.({ data: copy })
      })
    }

    close () {
      if (this.readyState === 'closed') return
      this.readyState = 'closed'
      this.onclose?.({})
      const partner = this.#partner
      this.#partner = null
      if (partner && partner.readyState !== 'closed') {
        partner.readyState = 'closed'
        partner.onclose?.({})
      }
    }
  }

  class MockRTCPeerConnection {
    iceServers
    connectionState = 'new'
    localDescription = null
    remoteDescription = null
    onicecandidate = null
    onconnectionstatechange = null
    ondatachannel = null
    #id = ++pcSeq
    #offeredChannels = []
    #linkedPartner = null

    constructor (cfg = {}) {
      this.iceServers = cfg.iceServers || []
    }

    createDataChannel (label) {
      const dc = new MockDataChannel(label)
      this.#offeredChannels.push(dc)
      return dc
    }

    async createOffer () {
      return { type: 'offer', sdp: `mock-offer-${this.#id}` }
    }

    async createAnswer () {
      return { type: 'answer', sdp: `mock-answer-${this.#id}` }
    }

    async setLocalDescription (desc) {
      this.localDescription = desc
      if (desc.type === 'offer') {
        peersByOfferId.set(desc.sdp, this)
      }
      queueMicrotask(() => {
        this.onicecandidate?.({ candidate: { candidate: `cand-${this.#id}` } })
      })
    }

    async setRemoteDescription (desc) {
      this.remoteDescription = desc
      if (desc.type === 'offer') {
        const offerer = peersByOfferId.get(desc.sdp)
        if (offerer) {
          this.#linkedPartner = offerer
          offerer.#linkedPartner = this
        }
      } else if (desc.type === 'answer' && this.#linkedPartner) {
        const answerer = this.#linkedPartner
        this.connectionState = 'connected'
        answerer.connectionState = 'connected'
        this.onconnectionstatechange?.({})
        answerer.onconnectionstatechange?.({})
        for (const hostDc of this.#offeredChannels) {
          const guestDc = new MockDataChannel(hostDc.label)
          answerer.ondatachannel?.({ channel: guestDc })
          hostDc.link(guestDc)
        }
      }
    }

    async addIceCandidate () {}

    async getStats () {
      return new Map([
        ['pair1', { type: 'candidate-pair', nominated: true, state: 'succeeded', localCandidateId: 'lc1', remoteCandidateId: 'rc1' }],
        ['lc1', { type: 'local-candidate', id: 'lc1', candidateType: 'srflx' }],
        ['rc1', { type: 'remote-candidate', id: 'rc1', candidateType: 'relay' }]
      ])
    }

    close () {
      this.connectionState = 'closed'
      for (const dc of this.#offeredChannels) dc.close()
    }
  }

  return MockRTCPeerConnection
}

// 4. Full end-to-end streaming test (both Desktop binary chunks and Android base64 chunks).
async function runFullStreamTest ({ useBase64Chunks }) {
  const dir = mkdtempSync(join(tmpdir(), 'shiro-direct-share-'))
  const filePath = join(dir, 'Sample Movie (1080p).mkv')
  // ~700 KB deterministic binary payload so we span multiple 32 KB DataChannel frames and 512 KB blocks.
  const totalBytes = 700 * 1024 + 333
  const sourceBytes = Buffer.alloc(totalBytes)
  for (let i = 0; i < totalBytes; i++) sourceBytes[i] = (i * 31 + (i >> 8)) & 0xff
  writeFileSync(filePath, sourceBytes)

  const hostServer = new LocalFileServer()
  const guestServer = new LocalFileServer()
  let hostClient = null
  let guestClient = null
  let hostShare = null
  let guestShare = null
  let guestVirtual = null
  let guestStreamUrl = ''

  try {
    const MockWebSocket = makeInMemoryRelayHub()
    const MockRTCPC = makeMockRtcFactory()

    const diskFile = new LocalDiskFile({ path: filePath, name: 'Sample Movie (1080p).mkv', size: totalBytes })
    const hostUrl = await hostServer.expose(diskFile)

    hostClient = new W2GCoreClient(undefined, {
      getUser: () => ({ id: 'host-u', name: 'Host' }),
      relayUrl: 'wss://watch.mock.local',
      relayOptions: { WebSocket: MockWebSocket }
    })
    await hostClient.ready
    await waitFor(() => hostClient.transportMode === 'server', 3000, 'host relay connected')

    guestClient = new W2GCoreClient(hostClient.code, {
      getUser: () => ({ id: 'guest-u', name: 'Guest' }),
      relayUrl: 'wss://watch.mock.local',
      relayOptions: { WebSocket: MockWebSocket }
    })
    await guestClient.ready
    await waitFor(() => Object.keys(hostClient.peers.value).length === 2 && Object.keys(guestClient.peers.value).length === 2, 3000, 'peers admitted')

    // Verify guest cannot forge a direct-file announcement to the host.
    guestClient.shareDirectFile({ id: 'forged1234', name: 'evil.mkv', size: 1000 })
    assert.equal(hostClient.directFile.value, null)

    hostShare = createDirectShareController({ RTCPeerConnectionImpl: MockRTCPC })
    guestShare = createDirectShareController({
      RTCPeerConnectionImpl: MockRTCPC,
      useBase64Chunks,
      onOpenVirtualStream: async (meta) => {
        guestVirtual = new VirtualDirectFile({
          ...meta,
          blockSize: 256 * 1024,
          onRead: (req) => guestShare.onWorkerRead(req),
          onCancel: (req) => guestShare.onWorkerCancel(req)
        })
        guestStreamUrl = await guestServer.expose(guestVirtual)
      },
      onCloseVirtualStream: () => {
        guestVirtual?.close('closed')
        guestVirtual = null
        guestServer.clear()
        guestStreamUrl = ''
      },
      onSendChunk: (msg) => {
        guestVirtual?.pushChunk(msg.reqId, msg.base64 != null ? msg.base64 : msg.data)
      },
      onSendEnd: (msg) => guestVirtual?.finishRequest(msg.reqId),
      onSendError: (msg) => guestVirtual?.failRequest(msg.reqId, msg.message)
    })

    hostShare.bindClient(hostClient)
    guestShare.bindClient(guestClient)

    // Host starts sharing the local file.
    const announced = hostShare.startHostShare({
      name: diskFile.name,
      size: diskFile.size,
      type: diskFile.type,
      url: hostUrl
    })
    assert.ok(announced?.id)

    await waitFor(() => Boolean(guestStreamUrl), 4000, 'guest virtual stream URL')
    await waitFor(() => guestShare.status.value.state === 'connected' && hostShare.status.value.connectedPeers === 1, 3000, 'webrtc connected')
    await waitFor(() => guestShare.status.value.path === 'relay', 2000, 'relay path detected from stats')

    // Range 1: start of file (0..99999)
    {
      const res = await fetch(guestStreamUrl, { headers: { Range: 'bytes=0-99999' } })
      assert.equal(res.status, 206)
      assert.equal(res.headers.get('content-range'), `bytes 0-99999/${totalBytes}`)
      const got = Buffer.from(await res.arrayBuffer())
      assert.equal(Buffer.compare(got, sourceBytes.subarray(0, 100000)), 0)
    }

    // Range 2: cross multiple 256 KB blocks (150000..650000)
    {
      const res = await fetch(guestStreamUrl, { headers: { Range: 'bytes=150000-650000' } })
      assert.equal(res.status, 206)
      const got = Buffer.from(await res.arrayBuffer())
      assert.equal(Buffer.compare(got, sourceBytes.subarray(150000, 650001)), 0)
    }

    // Range 3: suffix range (EOF Cues read by libmpv)
    {
      const res = await fetch(guestStreamUrl, { headers: { Range: 'bytes=-1024' } })
      assert.equal(res.status, 206)
      const got = Buffer.from(await res.arrayBuffer())
      assert.equal(Buffer.compare(got, sourceBytes.subarray(totalBytes - 1024)), 0)
    }

    // Host stops sharing -> guest cleans up virtual stream cleanly.
    hostShare.stopHostShare()
    await waitFor(() => guestClient.directFile.value === null && guestShare.status.value.role === 'idle' && !guestStreamUrl, 3000, 'guest teardown after host stop')
  } finally {
    hostShare?.destroy()
    guestShare?.destroy()
    hostClient?.destroy()
    guestClient?.destroy()
    guestVirtual?.close('test end')
    hostServer.close()
    guestServer.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

await runFullStreamTest({ useBase64Chunks: false })
await runFullStreamTest({ useBase64Chunks: true })

// 5. File-agnostic local copies: different releases sync without forced downloads/streams,
//    while still keeping one-click access to the host's torrent or direct stream copy.
async function runOwnCopyAndFileAgnosticTest () {
  const dir = mkdtempSync(join(tmpdir(), 'shiro-own-copy-'))
  const filePath = join(dir, '[SubsPlease] Frieren - 01 (1080p).mkv')
  const sourceBytes = Buffer.from('A'.repeat(16 * 1024))
  writeFileSync(filePath, sourceBytes)

  const hostServer = new LocalFileServer()
  let hostClient = null
  let guestClient = null
  let hostShare = null
  let guestShare = null
  const addedMagnets = []
  let virtualOpened = 0
  let virtualClosed = 0
  const notices = []
  const rtcs = []

  try {
    const MockWebSocket = makeInMemoryRelayHub()
    const MockRTCPC = class extends makeMockRtcFactory() { constructor (cfg) { super(cfg); rtcs.push(this) } }
    const diskFile = new LocalDiskFile({ path: filePath, name: '[SubsPlease] Frieren - 01 (1080p).mkv', size: sourceBytes.length })
    const hostUrl = await hostServer.expose(diskFile)

    hostClient = new W2GCoreClient(undefined, {
      getUser: () => ({ id: 'host-u', name: 'Host' }),
      relayUrl: 'wss://watch.mock.local',
      relayOptions: { WebSocket: MockWebSocket }
    })
    await hostClient.ready
    await waitFor(() => hostClient.transportMode === 'server', 3000, 'host connected')

    guestClient = new W2GCoreClient(hostClient.code, {
      getUser: () => ({ id: 'guest-u', name: 'Guest' }),
      onAddMagnet: (m) => addedMagnets.push(m),
      relayUrl: 'wss://watch.mock.local',
      relayOptions: { WebSocket: MockWebSocket }
    })
    await guestClient.ready
    await waitFor(() => Object.keys(hostClient.peers.value).length === 2 && Object.keys(guestClient.peers.value).length === 2, 3000, 'peers admitted')

    // Host and guest each have a different release of the same episode locally.
    hostClient.setLocalFile({ name: '[SubsPlease] Frieren - 01 (1080p).mkv', duration: 1420, size: sourceBytes.length, source: 'local' })
    guestClient.setLocalFile({ name: '[Erai-raws] Frieren - 01 [1080p].mkv', duration: 1420.5, size: 999999, source: 'local' })

    await waitFor(() => Boolean(guestClient.peerFiles.value[hostClient.memberId]?.name), 3000, 'guest sees host file')
    await waitFor(() => Boolean(hostClient.peerFiles.value[guestClient.memberId]?.name), 3000, 'host sees guest file')

    const hostFileOnGuest = guestClient.peerFiles.value[hostClient.memberId]
    const ownFileOnGuest = guestClient.peerFiles.value['guest-u']
    const cmp = evaluatePeerMismatch({
      user: { name: hostClient.memberId, file: hostFileOnGuest.name, duration: hostFileOnGuest.duration, size: hostFileOnGuest.size },
      selfUsername: 'guest-u',
      ownFile: ownFileOnGuest.name,
      ownDuration: ownFileOnGuest.duration,
      ownSize: ownFileOnGuest.size
    })
    assert.deepEqual(cmp, { text: 'Different release', warn: false })

    // Host picks a torrent of the same episode -> guest already has a local release open, so auto-download is skipped
    // and useOwnCopy flips on automatically, while hostPick remains available for one-click opt-in.
    const magnet = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=${encodeURIComponent('[SubsPlease] Frieren - 01 (1080p).mkv')}`
    hostClient.magnetLink({ magnet, hash: 'a'.repeat(40) })
    await waitFor(() => guestClient.hostPick.value?.hash === 'a'.repeat(40), 3000, 'guest sees hostPick')
    assert.equal(guestClient.useOwnCopy.value, true)
    assert.equal(addedMagnets.length, 0)

    // Guest explicitly opts into the host's torrent copy -> downloads cleanly and clears useOwnCopy.
    assert.equal(guestClient.acceptHostPick(), true)
    assert.equal(guestClient.useOwnCopy.value, false)
    assert.equal(addedMagnets.length, 1)

    // Now test direct file share while guest prefers their own copy: does NOT auto-open WebRTC,
    // stays 'available', and lets guest stream from host or switch back to own copy on demand.
    guestClient.setUseOwnCopy(true)
    hostShare = createDirectShareController({ RTCPeerConnectionImpl: MockRTCPC })
    guestShare = createDirectShareController({
      RTCPeerConnectionImpl: MockRTCPC,
      hostWordMs: 250,
      onNotify: (_kind, title) => notices.push(title),
      onOpenVirtualStream: () => { virtualOpened += 1 },
      onCloseVirtualStream: () => { virtualClosed += 1 }
    })
    hostShare.bindClient(hostClient)
    guestShare.bindClient(guestClient)

    hostShare.startHostShare({
      name: diskFile.name,
      size: diskFile.size,
      type: diskFile.type,
      url: hostUrl
    })
    await waitFor(() => guestShare.status.value.state === 'available', 3000, 'guest sees host stream as available without auto-connecting')
    assert.equal(virtualOpened, 0)
    assert.equal(hostShare.status.value.connectedPeers, 0)

    // Guest explicitly chooses to stream from the host -> connects!
    guestClient.setUseOwnCopy(false)
    assert.equal(guestShare.connectGuest(), true)
    await waitFor(() => guestShare.status.value.state === 'connected' && virtualOpened === 1, 3000, 'guest connects on demand')

    // Guest switches back to their own copy -> tears down WebRTC cleanly but keeps host stream available.
    guestClient.setUseOwnCopy(true)
    assert.equal(guestShare.useOwnCopy(), true)
    assert.equal(guestShare.status.value.state, 'available')
    assert.equal(virtualClosed, 1)

    // File-agnostic playback sync: even with completely unrelated filenames, timestamps and getLivePlayerState stay in sync.
    guestClient.setLocalFile({ name: 'completely_different_movie_cut.mp4', duration: 1400, source: 'local' })
    let receivedPlayer = null
    guestClient.addEventListener('player', ({ detail }) => { receivedPlayer = detail })
    hostClient.playerStateChanged({ paused: true, time: 123.45, rate: 1 })
    await waitFor(() => receivedPlayer && Math.abs(receivedPlayer.time - 123.45) < 0.05 && receivedPlayer.paused === true, 3000, 'file-agnostic player sync')
    const live = guestClient.getLivePlayerState()
    assert.equal(live.hasState, true)
    assert.equal(live.paused, true)
    assert.ok(Math.abs(live.time - 123.45) < 0.05)

    // The host shares another file, then stops: the guest moves on with it and is warned of nothing.
    guestClient.setUseOwnCopy(false)
    guestShare.connectGuest()
    await waitFor(() => guestShare.status.value.state === 'connected', 3000, 'guest streams again')
    const shared = hostShare.startHostShare({ name: 'Another.mkv', size: diskFile.size, type: diskFile.type, url: hostUrl })
    await waitFor(() => guestShare.status.value.state === 'connected' && guestShare.status.value.file?.id === shared.id, 3000, 'guest streams the other file')
    hostShare.stopHostShare()
    await waitFor(() => guestShare.status.value.state === 'idle', 3000, 'guest knows it stopped')
    await new Promise((resolve) => setTimeout(resolve, 350))
    assert.deepEqual(notices, [])

    // A stream that ends with no word from the host is a failure, said once.
    hostShare.startHostShare({ name: diskFile.name, size: diskFile.size, type: diskFile.type, url: hostUrl })
    await waitFor(() => guestShare.status.value.state === 'connected', 3000, 'guest streams once more')
    rtcs.findLast((pc) => pc.localDescription?.type === 'offer').close()
    await waitFor(() => guestShare.status.value.state === 'failed', 3000, 'the lost stream is told')
    assert.deepEqual(notices, ['Direct file stream failed'])
  } finally {
    hostShare?.destroy()
    guestShare?.destroy()
    hostClient?.destroy()
    guestClient?.destroy()
    hostServer.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

await runOwnCopyAndFileAgnosticTest()

// A guest who opens their own copy while the connection still waits for its servers is left alone: nothing connects, nothing warns.
{
  const { writable } = await import('simple-store-svelte')
  let serversAnswer
  let connections = 0
  const notices = []
  const signals = []
  const client = Object.assign(new EventTarget(), {
    isHost: false,
    useOwnCopy: writable(false),
    directFile: writable(null),
    getIceServers: () => new Promise((resolve) => { serversAnswer = resolve }),
    sendRtcSignal: (_to, signal) => { signals.push(signal.kind) }
  })
  const share = createDirectShareController({
    RTCPeerConnectionImpl: class { constructor () { connections++ } close () {} },
    connectTimeoutMs: 20,
    onNotify: (_kind, title) => notices.push(title)
  })
  share.bindClient(client)
  client.dispatchEvent(new CustomEvent('direct-file', { detail: { id: 'share-0001', name: 'ep.mkv', size: 5, type: 'video/x-matroska', hostId: 'host' } }))
  assert.equal(share.status.value.state, 'connecting')
  share.useOwnCopy()
  serversAnswer([])
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(share.status.value.state, 'available')
  assert.deepEqual([connections, signals, notices], [0, [], []])

  // Asked for again, it connects.
  assert.equal(share.connectGuest(), true)
  serversAnswer([])
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual([connections, signals], [1, ['request']])
  share.destroy()
}

console.log('w2g directShare selftest: ok')
