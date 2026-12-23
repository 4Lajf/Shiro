/**
 * Unit test for the first-party Watch Together WebSocket room relay (`watch-worker/src/index.js`):
 * verifies room id validation, welcome/join/leave lifecycle, targeted send, broadcast, ping/pong,
 * security caps (room size, oversized frames, IP limit), and Durable Object hibernation restore.
 *
 * Run: node --experimental-default-type=module watch-worker/watch.selftest.mjs
 */
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import worker, { buildIceServers, buildIceServersWithMeta, createWatchRoomRouter, DEFAULT_STUN_SERVERS, evaluateCfTurnGuard, normalizeRoomId, WatchRoom } from './src/index.js'

const makeSocket = () => {
  const sent = []
  return { readyState: 1, sent, send: (raw) => sent.push(JSON.parse(raw)) }
}

// 1. Room ID validation.
const VALID_ROOM = '0123456789abcdef'.repeat(3)
assert.equal(normalizeRoomId(VALID_ROOM.toUpperCase()), VALID_ROOM)
assert.equal(normalizeRoomId('short'), '')
assert.equal(normalizeRoomId('../etc/passwd12345678'), '')
assert.equal(normalizeRoomId('zzzzzzzzzzzzzzzz'), '')

// 2. Room lifecycle: welcome, peer_joined, targeted send, broadcast, ping/pong, peer_left.
{
  let seq = 0
  const room = createWatchRoomRouter({ makePeerId: () => `peer-${++seq}` })
  const alice = makeSocket()
  const bob = makeSocket()
  const carol = makeSocket()

  const aRes = room.addSocket(alice)
  assert.equal(aRes.ok, true)
  assert.equal(aRes.peerId, 'peer-1')
  assert.deepEqual(alice.sent, [{ type: 'welcome', peerId: 'peer-1', peers: [] }])

  const bRes = room.addSocket(bob)
  assert.equal(bRes.ok, true)
  assert.equal(bRes.peerId, 'peer-2')
  assert.deepEqual(bob.sent, [{ type: 'welcome', peerId: 'peer-2', peers: ['peer-1'] }])
  assert.deepEqual(alice.sent[1], { type: 'peer_joined', peerId: 'peer-2' })

  const cRes = room.addSocket(carol)
  assert.equal(cRes.peerId, 'peer-3')
  assert.deepEqual(carol.sent[0], { type: 'welcome', peerId: 'peer-3', peers: ['peer-1', 'peer-2'] })
  assert.deepEqual(alice.sent[2], { type: 'peer_joined', peerId: 'peer-3' })
  assert.deepEqual(bob.sent[1], { type: 'peer_joined', peerId: 'peer-3' })

  // Targeted send only reaches target, tagged with server-verified `from`.
  const sendRes = room.handleMessage(alice, JSON.stringify({ type: 'send', to: 'peer-2', data: '{"type":"player","payload":{"paused":false,"time":42}}' }))
  assert.equal(sendRes.ok, true)
  assert.deepEqual(bob.sent.at(-1), { type: 'msg', from: 'peer-1', data: '{"type":"player","payload":{"paused":false,"time":42}}' })
  assert.equal(carol.sent.length, 1, 'targeted send must not leak to carol')

  // Self-send and unknown target rejected.
  assert.equal(room.handleMessage(alice, { type: 'send', to: 'peer-1', data: 'hi' }).ok, false)
  assert.equal(room.handleMessage(alice, { type: 'send', to: 'missing', data: 'hi' }).ok, false)

  // Broadcast reaches all other peers, not sender.
  const bcastRes = room.handleMessage(bob, JSON.stringify({ type: 'broadcast', data: 'hello all' }))
  assert.equal(bcastRes.ok, true)
  assert.equal(bcastRes.delivered, 2)
  assert.deepEqual(alice.sent.at(-1), { type: 'msg', from: 'peer-2', data: 'hello all' })
  assert.deepEqual(carol.sent.at(-1), { type: 'msg', from: 'peer-2', data: 'hello all' })

  // Ping / pong keepalive.
  const pingRes = room.handleMessage(carol, JSON.stringify({ type: 'ping' }))
  assert.equal(pingRes.ok, true)
  assert.equal(carol.sent.at(-1).type, 'pong')

  // Oversized frame rejected.
  assert.equal(room.handleMessage(alice, 'x'.repeat(40 * 1024)).ok, false)
  assert.equal(room.handleMessage(alice, { type: 'send', to: 'peer-2', data: 'x'.repeat(30 * 1024) }).ok, false)

  // Drop socket broadcasts peer_left to remaining peers.
  room.dropSocket(bob)
  assert.equal(room.size(), 2)
  assert.deepEqual(alice.sent.at(-1), { type: 'peer_left', peerId: 'peer-2' })
  assert.deepEqual(carol.sent.at(-1), { type: 'peer_left', peerId: 'peer-2' })
}

// 3. Room capacity cap (64 peers).
{
  let seq = 0
  const room = createWatchRoomRouter({ makePeerId: () => `p-${++seq}` })
  const sockets = []
  for (let i = 0; i < 64; i++) {
    const s = makeSocket()
    sockets.push(s)
    assert.equal(room.addSocket(s).ok, true)
  }
  assert.equal(room.size(), 64)
  assert.equal(room.addSocket(makeSocket()).ok, false, '65th peer must be rejected')
  // Dropping one frees capacity.
  room.dropSocket(sockets[0])
  assert.equal(room.addSocket(makeSocket()).ok, true)
}

// 4. Default Worker fetch() routing (/health, CORS OPTIONS, invalid room 400, WS upgrade to per-room DO).
{
  const healthRes = await worker.fetch(new Request('https://watch.anithing.moe/health'), {})
  assert.equal(healthRes.status, 200)
  assert.deepEqual(await healthRes.json(), { ok: true, service: 'anithing-w2g-watch', protocol: 1 })
  assert.equal(healthRes.headers.get('access-control-allow-origin'), '*')

  const optRes = await worker.fetch(new Request('https://watch.anithing.moe/health', { method: 'OPTIONS' }), {})
  assert.equal(optRes.status, 204)

  const badRoomRes = await worker.fetch(new Request('https://watch.anithing.moe/room/not-hex!'), {})
  assert.equal(badRoomRes.status, 400)

  const plainRes = await worker.fetch(new Request('https://watch.anithing.moe/'), {})
  assert.equal(plainRes.status, 200)
  assert.match(await plainRes.text(), /watch\.anithing\.moe/)

  let dispatchedRoom = ''
  const mockEnv = {
    WATCH_ROOM: {
      idFromName: (name) => { dispatchedRoom = name; return { name } },
      get: () => ({ fetch: async () => new Response('upgraded', { status: 200 }) })
    }
  }
  const wsReq = new Request(`https://watch.anithing.moe/room/${VALID_ROOM.toUpperCase()}`, {
    headers: { Upgrade: 'websocket' }
  })
  const wsRes = await worker.fetch(wsReq, mockEnv)
  assert.equal(wsRes.status, 200)
  assert.equal(dispatchedRoom, VALID_ROOM)
}

// 5. WatchRoom Durable Object: hibernation rebuild, message forwarding, cleanup, and per-IP 429 cap.
{
  const makeHibernatedSocket = (attachment) => {
    const sent = []
    let att = attachment
    return {
      readyState: 1,
      sent,
      send: (raw) => sent.push(JSON.parse(raw)),
      deserializeAttachment: () => att,
      serializeAttachment: (next) => { att = next }
    }
  }
  const hibAlice = makeHibernatedSocket({ peerId: 'hib-alice', ip: '203.0.113.10' })
  const hibBob = makeHibernatedSocket({ peerId: 'hib-bob', ip: '203.0.113.11' })
  const doRoom = new WatchRoom({
    getWebSockets: () => [hibAlice, hibBob],
    acceptWebSocket: () => {}
  }, {})

  assert.equal(doRoom.router.size(), 2)
  doRoom.webSocketMessage(hibAlice, JSON.stringify({ type: 'send', to: 'hib-bob', data: 'after-hibernate' }))
  assert.deepEqual(hibBob.sent, [{ type: 'msg', from: 'hib-alice', data: 'after-hibernate' }])

  doRoom.webSocketClose(hibAlice)
  assert.equal(doRoom.router.size(), 1)
  assert.deepEqual(hibBob.sent.at(-1), { type: 'peer_left', peerId: 'hib-alice' })
  doRoom.webSocketClose(hibBob)
  assert.equal(doRoom.router.size(), 0)
  assert.equal(doRoom.ipSockets.size, 0)

  // Per-IP cap (16 concurrent sockets) returns HTTP 429.
  const crowded = Array.from({ length: 16 }, (_, i) => makeHibernatedSocket({ peerId: `c-${i}`, ip: '198.51.100.7' }))
  const crowdedRoom = new WatchRoom({ getWebSockets: () => crowded, acceptWebSocket: () => {} }, {})
  const cappedRes = await crowdedRoom.fetch(new Request(`https://watch.anithing.moe/room/${VALID_ROOM}`, {
    headers: { Upgrade: 'websocket', 'cf-connecting-ip': '198.51.100.7' }
  }))
  assert.equal(cappedRes.status, 429)
}

// 6. ICE/TURN config minting (STUN-only, stateless coturn HMAC-SHA1, Cloudflare TURN, and WS ice_config frame).
{
  const stunOnly = await buildIceServers({}, { peerId: 'p1', nowSec: 1_700_000_000 })
  assert.deepEqual(stunOnly, DEFAULT_STUN_SERVERS)

  const coturn = await buildIceServers({
    TURN_URLS: 'turn:turn.example.com:3478?transport=udp, turns:turn.example.com:5349?transport=tcp, http://ignored',
    TURN_SECRET: 'super-secret-key',
    TURN_TTL_SEC: '3600'
  }, { peerId: 'peer_42', nowSec: 1_700_000_000 })
  assert.equal(coturn.length, 2)
  assert.deepEqual(coturn[1].urls, ['turn:turn.example.com:3478?transport=udp', 'turns:turn.example.com:5349?transport=tcp'])
  assert.equal(coturn[1].username, '1700003600:peer_42')
  const expectedCred = createHmac('sha1', 'super-secret-key').update('1700003600:peer_42').digest('base64')
  assert.equal(coturn[1].credential, expectedCred)

  let cfCalledUrl = ''
  const cfTurn = await buildIceServers({
    CF_TURN_TOKEN_ID: 'tok123',
    CF_TURN_API_TOKEN: 'api456',
    TURN_TTL_SEC: '1800'
  }, {
    peerId: 'p2',
    fetchImpl: async (url, init) => {
      cfCalledUrl = String(url)
      assert.equal(init.method, 'POST')
      assert.equal(init.headers.authorization, 'Bearer api456')
      return {
        ok: true,
        json: async () => ({ iceServers: [{ urls: ['turn:turn.cloudflare.com:3478'], username: 'u', credential: 'c' }] })
      }
    }
  })
  assert.match(cfCalledUrl, /\/v1\/turn\/keys\/tok123\/credentials\/generate-ice-servers$/)
  assert.equal(cfTurn.length, 2)
  assert.equal(cfTurn[1].username, 'u')

  // Dual-provider mode: Cloudflare Realtime TURN primary FIRST, self-hosted coturn ALWAYS appended as fallback.
  const dual = await buildIceServersWithMeta({
    CF_TURN_TOKEN_ID: 'tok123',
    CF_TURN_API_TOKEN: 'api456',
    TURN_URLS: 'turn:13.140.153.84:3478?transport=udp,turn:13.140.153.84:3478?transport=tcp',
    TURN_SECRET: 'coturn-secret',
    TURN_TTL_SEC: '1800'
  }, {
    peerId: 'p3',
    nowSec: 1_700_000_000,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ iceServers: [{ urls: ['turn:turn.cloudflare.com:3478'], username: 'cf-u', credential: 'cf-c' }] })
    })
  })
  assert.equal(dual.servers.length, 3)
  assert.equal(dual.servers[1].username, 'cf-u', 'Cloudflare TURN must come before coturn fallback')
  assert.equal(dual.servers[2].username, '1700001800:p3', 'coturn fallback must always follow CF TURN')
  assert.equal(dual.meta.cfIssued, true)
  assert.equal(dual.meta.coturnIssued, true)
  assert.equal(dual.meta.cfError, false)

  // Cloudflare API failure falls back cleanly to coturn without throwing.
  const cfErr = await buildIceServersWithMeta({
    CF_TURN_TOKEN_ID: 'tok123',
    CF_TURN_API_TOKEN: 'api456',
    TURN_URLS: 'turn:13.140.153.84:3478?transport=udp',
    TURN_SECRET: 'coturn-secret'
  }, {
    peerId: 'p4',
    fetchImpl: async () => ({ ok: false, status: 503 })
  })
  assert.equal(cfErr.servers.length, 2)
  assert.deepEqual(cfErr.servers[1].urls, ['turn:13.140.153.84:3478?transport=udp'])
  assert.equal(cfErr.meta.cfError, true)
  assert.equal(cfErr.meta.cfIssued, false)
  assert.equal(cfErr.meta.coturnIssued, true)

  // Monthly free-tier budget guard (default 950 GB/mo): skips CF API call and routes straight to coturn.
  assert.equal(evaluateCfTurnGuard({ CF_TURN_TOKEN_ID: 't', CF_TURN_API_TOKEN: 'a' }).capGb, 950)
  assert.equal(evaluateCfTurnGuard({ CF_TURN_TOKEN_ID: 't', CF_TURN_API_TOKEN: 'a', CF_TURN_USED_GB: '949' }).allowed, true)
  assert.equal(evaluateCfTurnGuard({ CF_TURN_TOKEN_ID: 't', CF_TURN_API_TOKEN: 'a', CF_TURN_USED_GB: '950' }).allowed, false)
  let guardFetchCalled = false
  const guarded = await buildIceServersWithMeta({
    CF_TURN_TOKEN_ID: 'tok123',
    CF_TURN_API_TOKEN: 'api456',
    CF_TURN_MONTHLY_CAP_GB: '950',
    CF_TURN_USED_GB: '955',
    TURN_URLS: 'turn:13.140.153.84:3478?transport=udp',
    TURN_SECRET: 'coturn-secret'
  }, {
    peerId: 'p5',
    fetchImpl: async () => { guardFetchCalled = true; return { ok: true, json: async () => ({}) } }
  })
  assert.equal(guardFetchCalled, false, 'free-tier guard must skip CF API call when >= capGb')
  assert.equal(guarded.meta.cfSkippedGuard, true)
  assert.equal(guarded.meta.cfSkipReason, 'monthly_gb_cap')
  assert.equal(guarded.meta.coturnIssued, true)
  assert.equal(guarded.servers.length, 2)

  // WebSocket ice_config request inside WatchRoom returns iceServers with matching reqId and records telemetry in /stats.
  const store = new Map()
  const telemetryDo = new WatchRoom({
    getWebSockets: () => [],
    acceptWebSocket: () => {},
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => store.set(k, v)
    }
  }, {})
  const mockEnvWithTelemetry = {
    TURN_URLS: 'turn:13.140.153.84:3478?transport=udp',
    TURN_SECRET: 'coturn-secret',
    CF_TURN_MONTHLY_CAP_GB: '950',
    WATCH_ROOM: {
      idFromName: (name) => ({ name }),
      get: () => telemetryDo
    }
  }
  const wsSent = []
  const ws = {
    readyState: 1,
    send: (raw) => wsSent.push(JSON.parse(raw)),
    deserializeAttachment: () => ({ peerId: 'ice-peer', ip: '203.0.113.50' }),
    serializeAttachment: () => {}
  }
  const iceRoom = new WatchRoom({
    getWebSockets: () => [ws],
    acceptWebSocket: () => {}
  }, mockEnvWithTelemetry)
  iceRoom.webSocketMessage(ws, JSON.stringify({ type: 'ice_config', reqId: 'req-7' }))
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(wsSent.length, 1)
  assert.equal(wsSent[0].type, 'ice_config')
  assert.equal(wsSent[0].reqId, 'req-7')
  assert.equal(wsSent[0].iceServers.length, 2)
  assert.deepEqual(wsSent[0].iceServers[1].urls, ['turn:13.140.153.84:3478?transport=udp'])

  // GET /stats is fail-closed without STATS_TOKEN.
  const unconfiguredStats = await worker.fetch(new Request('https://watch.anithing.moe/stats'), mockEnvWithTelemetry)
  assert.equal(unconfiguredStats.status, 401)

  const authedEnv = { ...mockEnvWithTelemetry, STATS_TOKEN: 'dash-secret-key-999' }

  // Unauthenticated API client gets 401 JSON; browser gets 401 HTML login form.
  const unauthApi = await worker.fetch(new Request('https://watch.anithing.moe/stats'), authedEnv)
  assert.equal(unauthApi.status, 401)
  assert.equal(unauthApi.headers.get('access-control-allow-origin'), null)
  const unauthHtml = await worker.fetch(new Request('https://watch.anithing.moe/stats', { headers: { accept: 'text/html' } }), authedEnv)
  assert.equal(unauthHtml.status, 401)
  assert.match(await unauthHtml.text(), /name="token"/)

  // Wrong token rejected.
  const wrongTok = await worker.fetch(new Request('https://watch.anithing.moe/stats', {
    headers: { authorization: 'Bearer wrong-key' }
  }), authedEnv)
  assert.equal(wrongTok.status, 401)

  // Query unlock (?token=...) sets HttpOnly Secure SameSite=Strict cookie and 302-redirects to /stats.
  const qUnlock = await worker.fetch(new Request('https://watch.anithing.moe/stats?token=dash-secret-key-999'), authedEnv)
  assert.equal(qUnlock.status, 302)
  assert.equal(qUnlock.headers.get('location'), '/stats')
  const setCookie = qUnlock.headers.get('set-cookie') || ''
  assert.match(setCookie, /sid=dash-secret-key-999/)
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /Secure/)
  assert.match(setCookie, /SameSite=Strict/)

  // POST form unlock also works (tolerates pasting full unlock URL).
  const formUnlock = await worker.fetch(new Request('https://watch.anithing.moe/stats', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'token=' + encodeURIComponent('https://watch.anithing.moe/stats?token=dash-secret-key-999')
  }), authedEnv)
  assert.equal(formUnlock.status, 302)
  assert.match(formUnlock.headers.get('set-cookie') || '', /sid=dash-secret-key-999/)

  // Cookie auth, Bearer auth, and X-Dashboard-Token header all unlock /stats.
  for (const headers of [
    { cookie: 'sid=dash-secret-key-999' },
    { authorization: 'Bearer dash-secret-key-999' },
    { 'x-dashboard-token': 'dash-secret-key-999' }
  ]) {
    const statsRes = await worker.fetch(new Request('https://watch.anithing.moe/stats', { headers }), authedEnv)
    assert.equal(statsRes.status, 200)
    assert.equal(statsRes.headers.get('cache-control'), 'no-store')
    const stats = await statsRes.json()
    assert.equal(stats.ok, true)
    assert.equal(stats.turn.primary, 'coturn')
    assert.equal(stats.turn.cfConfigured, false)
    assert.equal(stats.turn.coturnConfigured, true)
    assert.equal(stats.turn.cfMonthlyCapGb, 950)
    assert.equal(stats.turn.monthly.iceRequests, 1)
    assert.equal(stats.turn.monthly.coturnIssued, 1)
    assert.equal(stats.turn.monthly.cfIssued, 0)
  }

  // Logout clears session cookie.
  const logoutRes = await worker.fetch(new Request('https://watch.anithing.moe/stats?logout=1'), authedEnv)
  assert.equal(logoutRes.status, 302)
  assert.match(logoutRes.headers.get('set-cookie') || '', /Max-Age=0/)
}

console.log('w2g watch-worker selftest: ok')
