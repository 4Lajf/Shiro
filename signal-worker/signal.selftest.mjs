/**
 * Unit test for the first-party WebSocket signaling tracker (`signal-worker/src/index.js`):
 * verifies P2PT / WebTorrent announce, offer forwarding, answer relaying, stopped cleanup, and room cap.
 *
 * Run: node --experimental-default-type=module signal-worker/signal.selftest.mjs
 */
import assert from 'node:assert/strict'
import worker, { createRoomRouter, SignalRoom } from './src/index.js'

const makeSocket = () => {
  const sent = []
  return { sent, send: (raw) => sent.push(JSON.parse(raw)) }
}

const room = createRoomRouter()
const alice = makeSocket()
const bob = makeSocket()
const hash = '0123456789abcdef0123'

// 1. Alice announces first: gets standard announce reply, no peers yet.
room.handleMessage(alice, JSON.stringify({
  action: 'announce',
  info_hash: hash,
  peer_id: 'alice-peer-id',
  offers: [{ offer_id: 'off-1', offer: { type: 'offer', sdp: 'v=0 alice' } }]
}))
assert.equal(room.size(), 1)
assert.equal(alice.sent.length, 1)
assert.equal(alice.sent[0].incomplete, 1)

// 2. Bob announces with an offer: Alice receives Bob's offer.
room.handleMessage(bob, JSON.stringify({
  action: 'announce',
  info_hash: hash,
  peer_id: 'bob-peer-id',
  offers: [{ offer_id: 'off-2', offer: { type: 'offer', sdp: 'v=0 bob' } }]
}))
assert.equal(room.size(), 2)
assert.equal(bob.sent.length, 1)
assert.equal(bob.sent[0].incomplete, 2)
assert.equal(alice.sent.length, 2)
assert.deepEqual(alice.sent[1], {
  action: 'announce',
  info_hash: hash,
  offer_id: 'off-2',
  peer_id: 'bob-peer-id',
  offer: { type: 'offer', sdp: 'v=0 bob' }
})

// 3. Alice sends an answer back to Bob: Bob receives it.
room.handleMessage(alice, JSON.stringify({
  action: 'announce',
  info_hash: hash,
  peer_id: 'alice-peer-id',
  to_peer_id: 'bob-peer-id',
  offer_id: 'off-2',
  answer: { type: 'answer', sdp: 'v=0 alice-ans' }
}))
assert.equal(bob.sent.length, 2)
assert.deepEqual(bob.sent[1], {
  action: 'announce',
  info_hash: hash,
  offer_id: 'off-2',
  peer_id: 'alice-peer-id',
  answer: { type: 'answer', sdp: 'v=0 alice-ans' }
})

// 4. Stopped event and socket close drop peers cleanly.
room.handleMessage(bob, JSON.stringify({ action: 'announce', info_hash: hash, peer_id: 'bob-peer-id', event: 'stopped' }))
assert.equal(room.size(), 1)
room.dropSocket(alice)
assert.equal(room.size(), 0)

// 5. Security hardening (C56): peer_id hijack rejected, 1 peer_id per socket per room, oversized message rejected.
const carol = makeSocket()
const mallory = makeSocket()
room.handleMessage(carol, JSON.stringify({ action: 'announce', info_hash: hash, peer_id: 'carol-id' }))
assert.equal(room.size(), 1)
const hijackRes = room.handleMessage(mallory, JSON.stringify({ action: 'announce', info_hash: hash, peer_id: 'carol-id' }))
assert.equal(hijackRes.ok, false)
assert.match(mallory.sent[0]['failure reason'], /already registered/)
// Single socket switching peer_id replaces its old slot rather than filling the room.
room.handleMessage(carol, JSON.stringify({ action: 'announce', info_hash: hash, peer_id: 'carol-id-2' }))
assert.equal(room.size(), 1)
// Oversized frame is dropped.
const hugeRes = room.handleMessage(mallory, 'x'.repeat(70 * 1024))
assert.equal(hugeRes.ok, false)
room.dropSocket(carol)
assert.equal(room.size(), 0)

// 6. Pre-parsed object payloads and >10 peer fan-out shuffling work without starving later peers.
const peers = []
for (let i = 0; i < 15; i++) {
  const s = makeSocket()
  peers.push(s)
  room.handleMessage(s, { action: 'announce', info_hash: hash, peer_id: `peer-${String(i).padStart(2, '0')}` })
}
assert.equal(room.size(), 15)
const lateJoiner = makeSocket()
const offers = Array.from({ length: 10 }, (_, i) => ({ offer_id: `off-${i}`, offer: { type: 'offer', sdp: 'v=0' } }))
const seenLaterPeer = new Set()
for (let round = 0; round < 6; round++) {
  room.handleMessage(lateJoiner, { action: 'announce', info_hash: hash, peer_id: 'late-joiner', offers })
  for (let i = 10; i < 15; i++) {
    if (peers[i].sent.some((m) => m.peer_id === 'late-joiner')) seenLaterPeer.add(i)
  }
}
assert.ok(seenLaterPeer.size > 0, 'peers beyond index 10 must receive offers via random subset selection')
for (const s of [...peers, lateJoiner]) room.dropSocket(s)
assert.equal(room.size(), 0)

// 7. Default Worker fetch() routing (/health JSON, non-WS 200, WS upgrade dispatch to Durable Object).
{
  const healthRes = await worker.fetch(new Request('https://signal.anithing.moe/health'), {})
  assert.equal(healthRes.status, 200)
  assert.deepEqual(await healthRes.json(), { ok: true, service: 'anithing-w2g-signal' })

  const plainRes = await worker.fetch(new Request('https://signal.anithing.moe/'), {})
  assert.equal(plainRes.status, 200)
  assert.match(await plainRes.text(), /WebSocket/)

  let dispatchedName = ''
  let dispatchedReq = null
  const mockEnv = {
    SIGNAL_ROOM: {
      idFromName: (name) => { dispatchedName = name; return { name } },
      get: () => ({ fetch: async (req) => { dispatchedReq = req; return new Response('upgraded', { status: 200 }) } })
    }
  }
  const wsReq = new Request('https://signal.anithing.moe/', { headers: { Upgrade: 'websocket' } })
  const wsRes = await worker.fetch(wsReq, mockEnv)
  assert.equal(wsRes.status, 200)
  assert.equal(dispatchedName, 'global-v1')
  assert.equal(dispatchedReq, wsReq)
}

// 8. SignalRoom Durable Object: non-WS 200, hibernation rebuild from attachments, message routing, cleanup & IP cap.
{
  const makeHibernatedSocket = (attachment) => {
    const sent = []
    let att = attachment
    return {
      sent,
      send: (raw) => sent.push(JSON.parse(raw)),
      deserializeAttachment: () => att,
      serializeAttachment: (next) => { att = next }
    }
  }
  const hibernatedAlice = makeHibernatedSocket({ ip: '203.0.113.10', entries: [[hash, 'hib-alice']] })
  const doRoom = new SignalRoom({
    getWebSockets: () => [hibernatedAlice],
    acceptWebSocket: () => {}
  }, {})

  // Non-WS request returns 200 plain banner.
  const infoRes = await doRoom.fetch(new Request('https://signal.anithing.moe/'))
  assert.equal(infoRes.status, 200)

  // Hibernated peer is restored into routing table and receives new peer's offer.
  const freshBob = makeHibernatedSocket(null)
  doRoom.webSocketMessage(freshBob, JSON.stringify({
    action: 'announce',
    info_hash: hash,
    peer_id: 'fresh-bob',
    offers: [{ offer_id: 'hib-off', offer: { type: 'offer', sdp: 'v=0' } }]
  }))
  assert.equal(hibernatedAlice.sent.length, 1)
  assert.equal(hibernatedAlice.sent[0].peer_id, 'fresh-bob')
  assert.equal(hibernatedAlice.sent[0].offer_id, 'hib-off')

  // Closing both sockets empties rooms and IP tracking cleanly.
  doRoom.webSocketClose(freshBob)
  doRoom.webSocketClose(hibernatedAlice)
  assert.equal(doRoom.rooms.size, 0)
  assert.equal(doRoom.ipSockets.size, 0)

  // Per-IP connection limit (16 sockets) returns HTTP 429 before upgrading.
  const crowdedSockets = Array.from({ length: 16 }, () => makeHibernatedSocket({ ip: '198.51.100.7', entries: [] }))
  const crowdedRoom = new SignalRoom({ getWebSockets: () => crowdedSockets, acceptWebSocket: () => {} }, {})
  const cappedRes = await crowdedRoom.fetch(new Request('https://signal.anithing.moe/', {
    headers: { Upgrade: 'websocket', 'cf-connecting-ip': '198.51.100.7' }
  }))
  assert.equal(cappedRes.status, 429)
}

console.log('w2g signal-worker selftest: ok')
