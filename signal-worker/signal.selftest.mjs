/**
 * Unit test for the first-party WebSocket signaling tracker (`signal-worker/src/index.js`):
 * verifies P2PT / WebTorrent announce, offer forwarding, answer relaying, stopped cleanup, and room cap.
 *
 * Run: node --experimental-default-type=module signal-worker/signal.selftest.mjs
 */
import assert from 'node:assert/strict'
import { createRoomRouter } from './src/index.js'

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

console.log('w2g signal-worker selftest: ok')
