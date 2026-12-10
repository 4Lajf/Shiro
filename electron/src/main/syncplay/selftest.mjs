import assert from 'node:assert/strict'
import net from 'node:net'
import { encodeMessage, parseBuffer, hashPassword, formatClock, SyncplayClient } from './client.js'

// 1. Pure framing & helpers
assert.equal(hashPassword('test').length, 32)
assert.ok(encodeMessage({ Hello: { username: 'a' } }).endsWith('\r\n'))
assert.equal(formatClock(0), '0:00')
assert.equal(formatClock(65), '1:05')
assert.equal(formatClock(3665), '1:01:05')

{
  const { messages, rest } = parseBuffer('{"Hello":{"username":"Bob"}}\r\n{"List":null}\r\npartial')
  assert.equal(messages.length, 2)
  assert.equal(messages[0].Hello.username, 'Bob')
  assert.equal(rest, 'partial')
}

// 2. End-to-end local mock Syncplay server testing full protocol parity:
//    TLS fallback -> Hello (features: chat, readiness, managedRooms, sharedPlaylists)
//    -> List -> Set.file -> Set.ready -> Chat -> State sync + ignoringOnTheFly -> Room switch -> Playlist -> Clean disconnect
async function runMockServerTest () {
  /** @type {Map<net.Socket, { username: string, room: string, file: any, isReady: boolean | null, buf: string }>} */
  const clients = new Map()
  let roomState = { position: 0, paused: true, setBy: null }
  let playlist = []
  let playlistIndex = null

  const send = (sock, obj) => {
    if (!sock.destroyed && sock.writable) {
      try { sock.write(encodeMessage(obj)) } catch {}
    }
  }
  const broadcastRoom = (room, obj, except = null) => {
    for (const [sock, info] of clients) {
      if (info.room === room && sock !== except) send(sock, obj)
    }
  }
  const sendList = (sock, room) => {
    const users = {}
    for (const [, info] of clients) {
      if (info.room === room) {
        users[info.username] = { position: roomState.position, file: info.file || {}, isReady: info.isReady, controller: false }
      }
    }
    send(sock, { List: { [room]: users } })
  }

  const server = net.createServer((sock) => {
    sock.on('error', () => {})
    const meta = { username: '', room: '', file: null, isReady: null, buf: '' }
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
          meta.room = msg.Hello.room?.name || 'default'
          assert.equal(msg.Hello.features.chat, true)
          assert.equal(msg.Hello.features.readiness, true)
          assert.equal(msg.Hello.features.sharedPlaylists, true)
          assert.equal(msg.Hello.features.managedRooms, true)
          send(sock, {
            Hello: {
              username: meta.username,
              room: { name: meta.room },
              version: '1.7.5',
              realversion: '1.7.5',
              motd: 'Welcome to mock Syncplay',
              features: { chat: true, readiness: true, sharedPlaylists: true, managedRooms: true, maxChatMessageLength: 150 }
            }
          })
          broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, event: { joined: true } } } } }, sock)
          const initialPlaystate = meta.room === 'fresh-room' ? { position: 0, paused: true, setBy: null } : roomState
          send(sock, {
            State: {
              ping: { latencyCalculation: Date.now() / 1000 },
              playstate: initialPlaystate
            }
          })
        } else if ('List' in msg) {
          sendList(sock, meta.room)
        } else if (msg.Chat) {
          broadcastRoom(meta.room, { Chat: { username: meta.username, message: msg.Chat } })
        } else if (msg.Set) {
          if (msg.Set.file) {
            meta.file = msg.Set.file
            broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, file: meta.file } } } })
          }
          if (msg.Set.ready) {
            meta.isReady = !!msg.Set.ready.isReady
            broadcastRoom(meta.room, { Set: { ready: { username: meta.username, isReady: meta.isReady, manuallyInitiated: !!msg.Set.ready.manuallyInitiated } } })
          }
          if (msg.Set.room?.name) {
            const oldRoom = meta.room
            meta.room = msg.Set.room.name
            broadcastRoom(oldRoom, { Set: { user: { [meta.username]: { room: { name: oldRoom }, event: { left: true } } } } }, sock)
            broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, event: { joined: true } } } } }, sock)
          const initialPlaystate = meta.room === 'fresh-room' ? { position: 0, paused: true, setBy: null } : roomState
          send(sock, {
            State: {
              ping: { latencyCalculation: Date.now() / 1000 },
              playstate: initialPlaystate
            }
          })
          }
          if (msg.Set.playlistChange) {
            playlist = msg.Set.playlistChange.files || []
            broadcastRoom(meta.room, { Set: { playlistChange: { user: meta.username, files: playlist } } })
          }
          if (msg.Set.playlistIndex) {
            playlistIndex = msg.Set.playlistIndex.index
            broadcastRoom(meta.room, { Set: { playlistIndex: { user: meta.username, index: playlistIndex } } })
          }
        } else if (msg.State) {
          const iotf = msg.State.ignoringOnTheFly || {}
          const ps = msg.State.playstate || {}
          if (iotf.client) {
            roomState = { position: ps.position || 0, paused: !!ps.paused, setBy: meta.username }
            // Ack back to sender with client iotf
            send(sock, {
              State: {
                ping: { latencyCalculation: Date.now() / 1000, clientLatencyCalculation: msg.State.ping?.clientLatencyCalculation },
                playstate: { ...roomState, doSeek: !!ps.doSeek },
                ignoringOnTheFly: { client: iotf.client }
              }
            })
            // Broadcast forced state to peers
            broadcastRoom(meta.room, {
              State: {
                ping: { latencyCalculation: Date.now() / 1000 },
                playstate: { ...roomState, doSeek: !!ps.doSeek },
                ignoringOnTheFly: { server: 1 }
              }
            }, sock)
          } else {
            send(sock, {
              State: {
                ping: { latencyCalculation: Date.now() / 1000, clientLatencyCalculation: msg.State.ping?.clientLatencyCalculation },
                playstate: roomState
              }
            })
          }
        }
      }
    })
    sock.on('close', () => {
      clients.delete(sock)
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  const eventsA = []
  const eventsB = []
  const a = new SyncplayClient((ev, p) => eventsA.push({ ev, p }))
  const b = new SyncplayClient((ev, p) => eventsB.push({ ev, p }))

  const resA = await a.connect({ host: '127.0.0.1', port, room: 'anime-night', username: 'Alice', autoReconnect: false })
  assert.equal(resA.ok, true)
  const resB = await b.connect({ host: '127.0.0.1', port, room: 'anime-night', username: 'Bob', autoReconnect: false })
  assert.equal(resB.ok, true)

  await new Promise((r) => setTimeout(r, 80))

  // File announcement
  a.setFile({ name: '[SubsPlease] Show - 01.mkv', duration: 1440, size: 500_000_000 })
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(b.snapshot().users.Alice?.file?.name, '[SubsPlease] Show - 01.mkv')
  assert.ok(b.snapshot().logs.some((l) => l.kind === 'file' && l.text.includes('Alice opened')))

  // Readiness (ready -> 'ready', not ready -> 'unready')
  a.setReady(true)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(b.snapshot().users.Alice?.isReady, true)
  assert.ok(b.snapshot().logs.some((l) => l.kind === 'ready' && l.text.includes('Alice is ready')))
  a.setReady(false)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(b.snapshot().users.Alice?.isReady, false)
  assert.ok(b.snapshot().logs.some((l) => l.kind === 'unready' && l.text.includes('Alice is not ready')))

  // Chat
  assert.equal(a.sendChat('hello everyone!').ok, true)
  await new Promise((r) => setTimeout(r, 60))
  assert.ok(b.snapshot().logs.some((l) => l.kind === 'chat' && l.username === 'Alice' && l.text === 'hello everyone!'))

  // Playback sync (play + seek) & silent updatePosition
  a.setPlaystate({ paused: false, position: 125, doSeek: true })
  await new Promise((r) => setTimeout(r, 80))
  const remoteB = eventsB.filter((e) => e.ev === 'remotePlaystate').at(-1)
  assert.ok(remoteB, 'Bob received remotePlaystate from Alice')
  assert.equal(remoteB.p.paused, false)
  assert.ok(remoteB.p.position >= 125 && remoteB.p.position < 127)
  assert.equal(remoteB.p.setBy, 'Alice')
  assert.ok(b.snapshot().logs.some((l) => l.kind === 'sync' && l.text.includes('Alice seeked to 2:05')))

  // Silent updatePosition must not emit remotePlaystate or spam logs
  const logsBefore = a.snapshot().logs.length
  a.updatePosition({ position: 130, paused: false })
  assert.equal(a.snapshot().playstate.position, 130)
  assert.equal(a.snapshot().logs.length, logsBefore)

  // Shared playlist + remote playlistIndex event emitted for peers (never for self)
  const plEventsBeforeA = eventsA.filter((e) => e.ev === 'playlistIndex').length
  const plEventsBeforeB = eventsB.filter((e) => e.ev === 'playlistIndex').length
  a.setPlaylist(['ep01.mkv', 'ep02.mkv'])
  a.setPlaylistIndex(1)
  await new Promise((r) => setTimeout(r, 60))
  assert.deepEqual(b.snapshot().playlist, ['ep01.mkv', 'ep02.mkv'])
  assert.equal(b.snapshot().playlistIndex, 1)
  assert.equal(eventsA.filter((e) => e.ev === 'playlistIndex').length, plEventsBeforeA, 'self playlistIndex change must not emit auto-follow event')
  const bPlEvents = eventsB.filter((e) => e.ev === 'playlistIndex')
  assert.equal(bPlEvents.length, plEventsBeforeB + 1, 'peer playlistIndex change emits playlistIndex event for auto-follow')
  assert.equal(bPlEvents.at(-1).p.filename, 'ep02.mkv')
  assert.equal(bPlEvents.at(-1).p.user, 'Alice')

  // Room switch
  a.changeRoom('other-room')
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(a.snapshot().room, 'other-room')
  assert.equal(b.snapshot().users.Alice, undefined, 'Alice left anime-night')

  // updatePosition must never flip paused state and emits lightweight 'position' event
  const posEventsBefore = eventsA.filter((e) => e.ev === 'position').length
  a.setPlaystate({ paused: true, position: 100 })
  a.updatePosition({ position: 105, paused: false })
  assert.equal(a.playstate.paused, true, 'updatePosition must not mutate paused')
  assert.equal(a.playstate.position, 105)
  assert.equal(eventsA.filter((e) => e.ev === 'position').length, posEventsBefore + 1, 'lightweight position tick emitted')

  // Clearing file while ready must reset isReady to false
  a.setReady(true)
  assert.equal(a.isReady, true)
  a.setFile(null)
  assert.equal(a.file, null)
  assert.equal(a.isReady, false, 'setFile(null) resets readiness when connected')

  // Clean single disconnect event
  const discBefore = eventsA.filter((e) => e.ev === 'disconnected').length
  a.disconnect()
  b.disconnect()
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(eventsA.filter((e) => e.ev === 'disconnected').length, discBefore + 1, 'exactly one disconnected event')

  // Reconnecting the same client instance to a fresh room must reset playstate & file and emit initial remotePlaystate (paused at 0)
  a.playstate = { paused: false, position: 1200, doSeek: false, setBy: 'Alice' }
  a.file = { name: 'stale.mkv', duration: 1400, size: 123 }
  const remoteBefore = eventsA.filter((e) => e.ev === 'remotePlaystate').length
  const rejoin = await a.connect({ host: '127.0.0.1', port, room: 'fresh-room', username: 'Alice', autoReconnect: false })
  assert.equal(rejoin.ok, true)
  assert.equal(a.file, null, 'fresh connect clears stale file')
  assert.equal(a.playstate.paused, true, 'fresh connect starts paused')
  assert.equal(a.playstate.position, 0, 'fresh connect resets position to 0')
  await new Promise((r) => setTimeout(r, 120))
  assert.ok(eventsA.filter((e) => e.ev === 'remotePlaystate').length > remoteBefore, 'initial paused-at-0:00 room emits remotePlaystate')
  const latestRemote = eventsA.filter((e) => e.ev === 'remotePlaystate').at(-1).p
  assert.equal(latestRemote.paused, true, 'initial paused-at-0:00 room emits remotePlaystate to pause any running local video')
  // Port validation rejects out-of-range ports
  const badPort = await a.connect({ host: '127.0.0.1', port: 99999, room: 'anime-night', username: 'Alice', autoReconnect: false })
  assert.equal(badPort.ok, false)

  // Reconnect after a local pause during reconnecting must assert the paused state instead of letting server unpause
  a.reconnecting = true
  a.setPlaystate({ paused: true, position: 77 })
  const reconn = await a.connect({ host: '127.0.0.1', port, room: 'anime-night', username: 'Alice', autoReconnect: true, _isReconnect: true })
  assert.equal(reconn.ok, true)
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(a.playstate.paused, true, 'local pause made during reconnect is preserved after reconnect')

  // Slowest-viewer drift thresholds while playing: 1.8s jitter must NOT hard-seek (but MUST emit smooth syncHeartbeat),
  // while 4.5s ahead drift MUST hard-seek.
  a.setFile({ name: 'ep01.mkv', duration: 1420, size: 100 })
  a.setPlaystate({ paused: false, position: 200 })
  await new Promise((r) => setTimeout(r, 40))
  const remoteBeforeDrift = eventsA.filter((e) => e.ev === 'remotePlaystate').length
  const hbBeforeDrift = eventsA.filter((e) => e.ev === 'syncHeartbeat').length
  for (const [sock, info] of clients) {
    if (info.username === 'Alice') {
      // Simulate real Syncplay server reporting slowest peer 1.8s behind (no explicit doSeek) with 200ms serverRtt
      send(sock, {
        State: {
          ping: { latencyCalculation: Date.now() / 1000, serverRtt: 0.2 },
          playstate: { paused: false, position: 198.2, setBy: 'MpvFriend' }
        }
      })
    }
  }
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(
    eventsA.filter((e) => e.ev === 'remotePlaystate').length,
    remoteBeforeDrift,
    'small 1.8s slowest-viewer jitter while playing must not trigger hard-seek'
  )
  const hbAfterDrift = eventsA.filter((e) => e.ev === 'syncHeartbeat')
  assert.equal(
    hbAfterDrift.length,
    hbBeforeDrift + 1,
    'playing drift within hard-seek bounds must emit lightweight syncHeartbeat for smooth rate nudging'
  )
  assert.ok(
    hbAfterDrift.at(-1).p.position >= 198.24 && hbAfterDrift.at(-1).p.position <= 198.35,
    `syncHeartbeat must include forward-delay RTT compensation, got ${hbAfterDrift.at(-1).p.position}`
  )
  assert.ok(Number.isFinite(hbAfterDrift.at(-1).p.sentAt), 'syncHeartbeat must include sentAt timestamp')

  // Paused explicit remote update must have ZERO forward-delay boost so peers freeze on the exact same millisecond/frame
  roomState = { paused: true, position: 42.345, setBy: 'MpvFriend' }
  for (const [sock, info] of clients) {
    if (info.username === 'Alice') {
      send(sock, {
        State: {
          ping: { latencyCalculation: Date.now() / 1000, serverRtt: 0.4 },
          playstate: { ...roomState },
          ignoringOnTheFly: { server: 9 }
        }
      })
    }
  }
  await new Promise((r) => setTimeout(r, 50))
  const exactPauseEv = eventsA.filter((e) => e.ev === 'remotePlaystate').at(-1)
  assert.equal(exactPauseEv.p.paused, true)
  assert.equal(exactPauseEv.p.position, 42.345, 'paused remotePlaystate must preserve exact millisecond with zero RTT boost')
  assert.ok(Number.isFinite(exactPauseEv.p.sentAt), 'remotePlaystate must include sentAt timestamp')

  // Resume playing at 200s and verify > 4.0s ahead drift still triggers hard-seek
  a.setPlaystate({ paused: false, position: 200 })
  await new Promise((r) => setTimeout(r, 40))
  const remoteBeforeHardDrift = eventsA.filter((e) => e.ev === 'remotePlaystate').length
  for (const [sock, info] of clients) {
    if (info.username === 'Alice') {
      // Simulate 4.5s ahead drift (> 4.0s rewind threshold)
      send(sock, {
        State: {
          ping: { latencyCalculation: Date.now() / 1000 },
          playstate: { paused: false, position: 195.0, setBy: 'MpvFriend' }
        }
      })
    }
  }
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(
    eventsA.filter((e) => e.ev === 'remotePlaystate').length,
    remoteBeforeHardDrift + 1,
    'drift > 4.0s ahead while playing must hard-seek back to slowest peer'
  )

  // Cross-room Set.user events on non-isolated servers must NOT pollute this room's log/OSD
  const logsBeforeForeign = a.snapshot().logs.length
  for (const [sock, info] of clients) {
    if (info.username === 'Alice') {
      send(sock, {
        Set: {
          user: {
            Stranger: { room: { name: 'other-room' }, event: { joined: true }, file: { name: 'other.mkv', duration: 1200 } }
          }
        }
      })
    }
  }
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(a.snapshot().logs.length, logsBeforeForeign, 'events from other rooms must not pollute this room log')

  // Operator password log entry must set noOsd: true so it never flashes over video while screen-sharing
  for (const [sock, info] of clients) {
    if (info.username === 'Alice') {
      send(sock, { Set: { newControlledRoom: { roomName: '+anime-night', password: 'secret-op-password' } } })
    }
  }
  await new Promise((r) => setTimeout(r, 60))
  const opLog = a.snapshot().logs.find((l) => l.text.includes('secret-op-password'))
  assert.ok(opLog, 'operator password logged in room history')
  assert.equal(opLog.noOsd, true, 'operator password log must be suppressed from video OSD')

  // B6-6: Pre-Hello cleartext refusal when a password is set must return the real cleartext error (not 'Cancelled').
  const c = new SyncplayClient()
  const cleartextRes = await c.connect({
    host: '127.0.0.1',
    port,
    room: 'anime-night',
    username: 'Carol',
    password: 'room-password-123',
    allowCleartext: false,
    autoReconnect: false
  })
  assert.equal(cleartextRes.ok, false)
  assert.match(String(cleartextRes.error || ''), /cleartext/i, 'pre-Hello cleartext refusal must preserve real error')

  // B6-7: Malformed Set payloads (prototype keys, oversized playlist) must not corrupt Object.prototype or exceed caps.
  for (const [sock, info] of clients) {
    if (info.username === 'Alice') {
      send(sock, { Set: { ready: { username: '__proto__', isReady: true } } })
      send(sock, { Set: { controllerAuth: { user: 'constructor', success: true } } })
      send(sock, { Set: { playlistChange: { user: 'Alice', files: Array.from({ length: 650 }, (_, i) => `ep-${i}.mkv`) } } })
    }
  }
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(({}).isReady, undefined, 'Object.prototype must not be polluted by set.ready')
  assert.equal(({}).controller, undefined, 'Object.prototype must not be polluted by set.controllerAuth')
  assert.equal(a.snapshot().playlist.length, 500, 'playlist must be capped at 500 items')

  // Abrupt mid-session drop from server must enter reconnecting=true (not wedge connected or silently vanish)
  for (const [sock, info] of clients) {
    if (info.username === 'Alice') sock.destroy(new Error('Simulated reset'))
  }
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(a.reconnecting, true, 'abrupt drop enters auto-reconnect state')
  a.disconnect()

  await new Promise((resolve) => server.close(resolve))
}

await runMockServerTest()
console.log('syncplay selftest ok')
