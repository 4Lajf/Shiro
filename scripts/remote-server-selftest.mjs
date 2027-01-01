/**
 * End-to-end selftest for Shiro's Remote Companion (item 2.51 / R528):
 * - Protocol helpers (`common/modules/remoteServer/protocol.js`)
 * - Secret scrubbing (`common/modules/settingsSecrets.js` hides `remoteServer.token`)
 * - Live Shiro PC Remote Host HTTP server (`electron/src/main/remoteHost/server.js`):
 *   discovery, 6-digit one-time pairing + rate limit, Bearer auth, opaque library IDs (no disk path leaks),
 *   HTTP Range video streaming (200 / 206 / 416), sidecar subtitle streaming, and download hand-over.
 *
 * Run: node --experimental-default-type=module scripts/remote-server-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import {
  normalizeServerUrl,
  normalizeRemoteServerConfig,
  remoteServerConfigured,
  remoteServerDisplayLabel,
  buildRemoteStreamUrl,
  buildRemoteSubtitleUrl,
  buildRemoteDownloadPayload,
  findRemoteEpisode,
  indexRemoteEpisodesByMedia,
  buildPairingUri,
  parsePairingUri
} from '../common/modules/remoteServer/protocol.js'
import { encodeQrMatrix, qrSvgDataUri } from '../common/modules/remoteServer/qr.js'
import { createTouchGestureHandler } from '../common/modules/player/touchGestures.js'
import { hideSecrets, withoutSecrets, keepLocalSecrets } from '../common/modules/settingsSecrets.js'
import { createRemoteHostServer, deriveIndexProxyToken } from '../electron/src/main/remoteHost/server.js'
import { resolveClassifiedHopAddress } from '../electron/src/main/remoteHost/mediaHostAddress.js'
import { createLanDiscoveryResponder, probeLanDiscovery } from '../electron/src/main/remoteHost/discovery.js'

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

/** One of its own for each server: 0 means the usual one there, which Shiro itself or its helper can be using on this PC. */
async function freePort () {
  return new Promise((resolve, reject) => {
    const s = http.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => resolve(p))
    })
    s.on('error', reject)
  })
}

await check('protocol URL normalization strips trailing slashes, credentials, and rejects bad schemes', () => {
  assert.equal(normalizeServerUrl('http://192.168.1.50:8789///'), 'http://192.168.1.50:8789')
  assert.equal(normalizeServerUrl('https://user:pass@index.example.com/sub/?a=1#b'), 'https://index.example.com/sub')
  assert.equal(normalizeServerUrl('ftp://192.168.1.50'), '')
  assert.equal(normalizeServerUrl('javascript:alert(1)'), '')
  assert.equal(normalizeServerUrl('not a url'), '')
})

await check('protocol config, display labels, stream URLs, and episode span matching', () => {
  const cfg = normalizeRemoteServerConfig({ enabled: true, mode: 'custom', url: 'https://index.example.com/', token: 'tok123', serverName: 'Home NAS' })
  assert.equal(remoteServerConfigured(cfg), true)
  assert.equal(remoteServerDisplayLabel(cfg), 'Home NAS')
  assert.equal(remoteServerDisplayLabel({ enabled: true, mode: 'pc', serverKind: 'shiro-pc', serverName: 'Shiro PC' }), 'PC')
  assert.equal(buildRemoteStreamUrl(cfg.url, 'abc123', 'tok123'), 'https://index.example.com/remote/v1/stream/abc123?token=tok123')
  assert.equal(buildRemoteSubtitleUrl(cfg.url, 'abc123', 0, 'tok123'), 'https://index.example.com/remote/v1/stream/abc123/subtitles/0?token=tok123')

  const eps = [
    { id: 'e1', anilistId: 154587, episode: 1, mtime: 100 },
    { id: 'e2', anilistId: 154587, episode: 2, span: { first: 2, last: 4 }, mtime: 200 },
    { id: 'e3', anilistId: 154587, episode: 3, mtime: 150 }
  ]
  assert.equal(findRemoteEpisode(eps, 154587, 3)?.id, 'e3')
  assert.equal(findRemoteEpisode(eps, 154587, 4)?.id, 'e2')
  assert.equal(findRemoteEpisode(eps, 154587, 9), null)
  assert.equal(findRemoteEpisode([{ id: 'none', anilistId: 154587, episode: null }], 154587, 0), null, 'a file without a number is not episode 0')
  assert.equal(findRemoteEpisode([{ id: 'zero', anilistId: 154587, episode: 0 }], 154587, 0)?.id, 'zero')
  assert.equal(indexRemoteEpisodesByMedia(eps).get(154587).length, 3)

  const payload = buildRemoteDownloadPayload({
    media: { id: 154587, title: { userPreferred: 'Frieren' } },
    episode: 5,
    result: { hash: 'a'.repeat(40), title: '[SubsPlease] Frieren - 05.mkv', link: `magnet:?xt=urn:btih:${'a'.repeat(40)}` },
    route: 'torrent',
    served: { episodes: [5], opts: { fileIndexHints: [{ index: 0, path: '05.mkv', source: 'index' }] } }
  })
  assert.equal(payload.anilistId, 154587)
  assert.equal(payload.episode, 5)
  assert.equal(payload.hash, 'a'.repeat(40))
  assert.equal(payload.fileIndexHints[0].index, 0)
})

await check('a list that calls itself a video is neither listed nor served, and a website in a browser here learns nothing', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-remote-fake-'))
  const write = (name, content) => { const file = path.join(tmp, name); fs.writeFileSync(file, content); return file }
  const fake = write('Show - 01.mkv', '#EXTM3U\nhttp://other.example/a.mkv\n')
  const real = write('Show - 02.mkv', Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 0, 0, 0]))
  write('Show - 02.mka', '#EXTM3U\nhttp://other.example/a.mka\n')
  const srv = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', enableDiscovery: false, serverName: 'JANE-PC', token: 'tok-fake' })
  try {
    const { localUrl } = await srv.start()
    const ask = (route, headers = {}) => fetch(`${localUrl}/remote/v1/${route}`, { headers: { authorization: 'Bearer tok-fake', ...headers } })
    const share = () => srv.setLibrarySnapshot({ episodes: [fake, real].map((file, i) => ({ path: file, anilistId: 1, episode: i + 1 })) })
    share()
    const { episodes } = await (await ask('library')).json()
    assert.deepEqual(episodes.map((e) => e.episode), [2])
    assert.equal((await ask(`stream/${episodes[0].id}`)).status, 200)
    assert.equal((await ask(`stream/${episodes[0].id}/audio/0`)).status, 404)
    const { episodeIdForPath } = await import('../electron/src/main/remoteHost/server.js')
    for (const route of ['', '?quality=720p', '/probe', '/embedded-sub/0']) assert.equal((await ask(`stream/${episodeIdForPath(fake)}${route}`)).status, 404, route)
    fs.writeFileSync(real, '#EXTM3U\nhttp://other.example/b.mkv\n') // another file at its place
    assert.equal((await ask(`stream/${episodes[0].id}`)).status, 404)

    const allowed = async (origin) => (await ask('info', { origin })).headers.has('access-control-allow-origin')
    assert.equal(await allowed('null'), false, 'a sandboxed frame on any website')
    assert.equal(await allowed('file://'), true)
  } finally {
    await srv.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('settingsSecrets scrubs remoteServer.token from logs, exports, and imports', () => {
  const local = { remoteServer: { enabled: true, mode: 'pc', url: 'http://192.168.1.50:8789', token: 'shiro-secret-token-xyz' } }
  assert.equal(hideSecrets(local).remoteServer.token, '(hidden)')
  assert.equal('token' in withoutSecrets(local).remoteServer, false)
  // Same URL: local token is preserved and any injected token in the backup is ignored.
  const sameUrlImport = { remoteServer: { enabled: true, mode: 'pc', url: 'http://192.168.1.50:8789', token: 'injected-token' } }
  const mergedSame = keepLocalSecrets(sameUrlImport, local)
  assert.equal(mergedSame.remoteServer.token, 'shiro-secret-token-xyz')
  assert.equal(mergedSame.remoteServer.url, 'http://192.168.1.50:8789')
  // Redirected URL: local token must NOT be restored onto a different server origin (prevents credential exfiltration).
  const redirectedImport = { remoteServer: { enabled: true, mode: 'custom', url: 'https://evil.test', token: 'injected-token' } }
  const mergedRedirect = keepLocalSecrets(redirectedImport, local)
  assert.equal(mergedRedirect.remoteServer.token, undefined)
  assert.equal(mergedRedirect.remoteServer.url, 'https://evil.test')
})

await check('live Shiro PC Remote Host server handles pairing, auth, library, Range streaming, sidecar subtitles, and download hand-over', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-remote-host-test-'))
  const videoPath = path.join(tmp, '[SubsPlease] Frieren - 01 (1080p).mkv')
  const subPath = path.join(tmp, '[SubsPlease] Frieren - 01 (1080p).en.ass')
  const videoBytes = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ')
  const subText = '[Script Info]\nTitle: English\n'
  fs.writeFileSync(videoPath, videoBytes)
  fs.writeFileSync(subPath, subText)

  const receivedDownloads = []
  const port = await freePort()
  const host = createRemoteHostServer({
    port,
    exposeMode: 'local',
    serverName: 'Living Room PC',
    onDownloadRequest: async (payload) => {
      receivedDownloads.push(payload)
      return { ok: true, status: 'queued', message: payload.title || 'queued' }
    }
  })

  try {
    await host.start()
    const base = `http://127.0.0.1:${port}`

    host.setLibrarySnapshot({
      episodes: [{ path: videoPath, anilistId: 154587, episode: 1, size: videoBytes.length, mtime: 123456 }],
      activeDownloads: [{ hash: 'b'.repeat(40), name: 'Ep 02', progress: 0.42, status: 'downloading', anilistId: 154587, episode: 2 }]
    })

    // 1. Unauthenticated info works
    const infoRes = await fetch(`${base}/remote/v1/info`)
    assert.equal(infoRes.status, 200)
    const info = await infoRes.json()
    assert.equal(info.serverKind, 'shiro-pc')
    assert.equal(info.serverName, 'Living Room PC')
    assert.equal(info.capabilities.pairing, true)

    // 2. Unauthenticated library/downloads/status are rejected
    assert.equal((await fetch(`${base}/remote/v1/status`)).status, 401)
    assert.equal((await fetch(`${base}/remote/v1/library`)).status, 401)
    assert.equal((await fetch(`${base}/remote/v1/downloads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)

    // 3. One-time 6-digit pairing
    const pairing = host.createPairingCode(60_000)
    assert.match(pairing.code, /^\d{6}$/)
    const badPair = await fetch(`${base}/remote/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: '000000' === pairing.code ? '111111' : '000000' })
    })
    assert.equal(badPair.status, 401)

    const okPair = await fetch(`${base}/remote/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairing.code })
    })
    assert.equal(okPair.status, 200)
    const paired = await okPair.json()
    assert.ok(paired.token && paired.token.startsWith('shiro-'))

    // Reusing the same pairing code fails immediately (single-use)
    const replayPair = await fetch(`${base}/remote/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairing.code })
    })
    assert.equal(replayPair.status, 401)

    // 4. Authorized library returns opaque IDs and NEVER exposes local filesystem paths
    const libRes = await fetch(`${base}/remote/v1/library`, {
      headers: { authorization: `Bearer ${paired.token}` }
    })
    assert.equal(libRes.status, 200)
    const lib = await libRes.json()
    assert.equal(lib.episodes.length, 1)
    assert.equal(lib.activeDownloads.length, 1)
    const ep = lib.episodes[0]
    assert.equal(ep.anilistId, 154587)
    assert.equal(ep.episode, 1)
    assert.equal('path' in ep, false, 'library response must never leak local filesystem paths')
    assert.equal(ep.subtitles.length, 1)
    assert.equal(ep.subtitles[0].ext, 'ass')

    // 5. Video streaming: unauthorized 401, full 200, Range 206, bad Range 416
    assert.equal((await fetch(`${base}/remote/v1/stream/${ep.id}`)).status, 401)
    const fullStream = await fetch(buildRemoteStreamUrl(base, ep.id, paired.token))
    assert.equal(fullStream.status, 200)
    assert.equal(fullStream.headers.get('accept-ranges'), 'bytes')
    assert.deepEqual(Buffer.from(await fullStream.arrayBuffer()), videoBytes)

    const rangeStream = await fetch(buildRemoteStreamUrl(base, ep.id, paired.token), {
      headers: { range: 'bytes=4-11' }
    })
    assert.equal(rangeStream.status, 206)
    assert.equal(rangeStream.headers.get('content-range'), `bytes 4-11/${videoBytes.length}`)
    assert.equal(await rangeStream.text(), '456789AB')

    const badRange = await fetch(buildRemoteStreamUrl(base, ep.id, paired.token), {
      headers: { range: 'bytes=999-1000' }
    })
    assert.equal(badRange.status, 416)

    // 6. Sidecar subtitle streaming
    const subRes = await fetch(buildRemoteSubtitleUrl(base, ep.id, 0, paired.token))
    assert.equal(subRes.status, 200)
    assert.equal(await subRes.text(), subText)

    // 7. Remote download hand-over
    const badDl = await fetch(`${base}/remote/v1/downloads`, {
      method: 'POST',
      headers: { authorization: `Bearer ${paired.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ torrentUrl: 'file:///etc/passwd' })
    })
    assert.equal(badDl.status, 400)

    const goodDl = await fetch(`${base}/remote/v1/downloads`, {
      method: 'POST',
      headers: { authorization: `Bearer ${paired.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        anilistId: 154587,
        episode: 2,
        title: 'Frieren',
        magnet: `magnet:?xt=urn:btih:${'c'.repeat(40)}`,
        hash: 'c'.repeat(40)
      })
    })
    assert.equal(goodDl.status, 202)
    assert.equal(receivedDownloads.length, 1)
    assert.equal(receivedDownloads[0].anilistId, 154587)
    assert.equal(receivedDownloads[0].episode, 2)

    // 8. Cross-device resume timestamp sync (/remote/v1/progress, last-write-wins)
    host.setProgressSnapshot([
      { name: 'Frieren E1', mediaId: 154587, episode: 1, currentTime: 300, safeduration: 1440, updatedAt: 1000 }
    ])
    const postProg = await fetch(`${base}/remote/v1/progress`, {
      method: 'POST',
      headers: { authorization: `Bearer ${paired.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        entries: [
          { name: 'Frieren E1', mediaId: 154587, episode: 1, currentTime: 862, safeduration: 1440, updatedAt: 2000 },
          { name: 'Frieren E1', mediaId: 154587, episode: 1, currentTime: 10, safeduration: 1440, updatedAt: 500 }
        ]
      })
    })
    assert.equal(postProg.status, 200)
    const getProg = await (await fetch(`${base}/remote/v1/progress?mediaId=154587&episode=1`, {
      headers: { authorization: `Bearer ${paired.token}` }
    })).json()
    assert.equal(getProg.entries.length, 1)
    assert.equal(getProg.entries[0].currentTime, 862)
  } finally {
    await host.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('QR pairing URI round-trip and SVG matrix encoding', () => {
  const uri = buildPairingUri('http://192.168.1.50:8789/', '482915')
  assert.equal(uri, 'shiro://pair?url=http%3A%2F%2F192.168.1.50%3A8789&code=482915')
  assert.deepEqual(parsePairingUri(uri), { url: 'http://192.168.1.50:8789', code: '482915', fallbackUrl: '', mac: '' })
  assert.equal(parsePairingUri('shiro://pair?url=ftp://bad&code=123456'), null)

  const matrix = encodeQrMatrix(uri)
  assert.ok(Array.isArray(matrix) && matrix.length >= 29 && matrix.length === matrix[0].length)
  // Top-left 7x7 finder pattern outer ring is dark
  assert.equal(matrix[0][0], true)
  assert.equal(matrix[0][6], true)
  assert.equal(matrix[1][1], false)
  const svgUri = qrSvgDataUri(uri)
  assert.ok(svgUri.startsWith('data:image/svg+xml;utf8,'))

  // With a backup address and a wake address the link needs version 8, where two alignment patterns lie on the timing lines.
  const fullUri = buildPairingUri('http://192.168.1.50:8789', '482915', { fallbackUrl: 'http://100.101.102.103:8789', mac: 'AA:BB:CC:DD:EE:FF' })
  const full = encodeQrMatrix(fullUri)
  assert.equal(full.length, 49)
  for (const [row, col] of [[6, 24], [24, 6], [24, 24], [24, 42], [42, 24], [42, 42]]) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const ring = Math.max(Math.abs(dr), Math.abs(dc))
        assert.equal(full[row + dr][col + dc], ring !== 1, `alignment pattern at ${row},${col} is drawn whole`)
      }
    }
  }
})

await check('media server name: pinned to an address that passed, never to a link-local, metadata or rebound one', async () => {
  const resolve = (host, ...ips) => resolveClassifiedHopAddress(host, async () => ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })))

  const pcName = await resolve('studio-pc', 'fe80::1c2d', '169.254.10.20', '192.168.1.20')
  assert.equal(pcName.kind, 'private')
  assert.deepEqual(pcName.addr, { address: '192.168.1.20', family: 4 })

  const mixed = await resolve('nas.example.com', '2606:4700:4700::1111', '192.168.1.20')
  assert.equal(mixed.kind, 'private')
  assert.equal(mixed.addr.address, '192.168.1.20')

  const publicHost = await resolve('media.example.com', '169.254.169.254', '8.8.8.8')
  assert.equal(publicHost.kind, 'public')
  assert.equal(publicHost.addr.address, '8.8.8.8')
  const own = await resolve('localhost', '::1', '127.0.0.1')
  assert.equal(own.kind, 'loopback')
  assert.deepEqual(own.addrs.map((a) => a.address), ['::1', '127.0.0.1'], 'a server that listens on IPv4 only is still reached')
  assert.deepEqual(mixed.addrs.map((a) => a.address), ['192.168.1.20'], 'only addresses of the kind that was allowed are tried')
  assert.deepEqual((await resolve('tv.example.com', '2606:4700:4700::1111', '8.8.8.8')).addrs.map((a) => a.address), ['2606:4700:4700::1111', '8.8.8.8'])

  for (const ips of [['fe80::1', '169.254.169.254'], ['127.0.0.1'], ['8.8.8.8', '127.0.0.1'], ['192.168.1.20', '::1'], ['::ffff:169.254.169.254']]) {
    const refused = await resolve('bad.example.com', ...ips)
    assert.equal(refused.kind, 'blocked', `expected ${ips.join(', ')} to be refused`)
    assert.equal(refused.addr, undefined)
  }
  assert.equal((await resolve('169.254.169.254', '8.8.8.8')).kind, 'blocked')
})

await check('UDP LAN auto-discovery responder answers SHIRO-DISCOVER-V1 probes', async () => {
  const testUdpPort = 41299
  const responder = createLanDiscoveryResponder({
    port: testUdpPort,
    getAnnouncement: () => ({
      serverName: 'Studio PC',
      serverKind: 'shiro-pc',
      port: 8789,
      url: 'http://192.168.1.42:8789',
      mac: 'AA:BB:CC:11:22:33'
    })
  })
  const started = await responder.start()
  assert.equal(started, true)
  try {
    const found = await probeLanDiscovery({ port: testUdpPort, timeoutMs: 500, targetHost: '127.0.0.1' })
    assert.equal(found.length, 1)
    assert.equal(found[0].serverName, 'Studio PC')
    // Probe derives URL from the verified UDP sender address rather than trusting spoofable payload URLs,
    // and unauthenticated discovery omits MAC/Tailscale metadata.
    assert.equal(found[0].url, 'http://127.0.0.1:8789')
    assert.equal(found[0].mac, undefined)
  } finally {
    await responder.stop()
  }
})

await check('mobile player touch gestures handle configurable double-tap seek (default 5s), brightness/volume swipes, and pinch fit', () => {
  let now = 1000
  let seekStep = 5
  const seeks = []
  const brightnessDeltas = []
  const volumeDeltas = []
  const pinches = []
  let cancelledHold = 0

  const g = createTouchGestureHandler({
    getSeekSeconds: () => seekStep,
    onSeek: (delta, total, side) => seeks.push({ delta, total, side }),
    onBrightnessDelta: (d) => brightnessDeltas.push(d),
    onVolumeDelta: (d) => volumeDeltas.push(d),
    onPinchFit: (cover) => pinches.push(cover),
    onCancelHold: () => { cancelledHold++ },
    nowFn: () => now
  })

  const rect = { left: 0, width: 400, height: 800 }
  // Double-tap right => +5s, third tap => +10s total
  g.onTouchStart([{ clientX: 350, clientY: 400 }], rect)
  g.onTouchEnd([{ clientX: 350, clientY: 400 }], 0, rect)
  now += 150
  g.onTouchStart([{ clientX: 355, clientY: 402 }], rect)
  g.onTouchEnd([{ clientX: 355, clientY: 402 }], 0, rect)
  now += 150
  g.onTouchStart([{ clientX: 352, clientY: 400 }], rect)
  g.onTouchEnd([{ clientX: 352, clientY: 400 }], 0, rect)
  assert.deepEqual(seeks, [
    { delta: 5, total: 5, side: 'right' },
    { delta: 5, total: 10, side: 'right' }
  ])

  // Configurable seek (10s) double-tap left => -10s
  seekStep = 10
  now += 500
  g.onTouchStart([{ clientX: 40, clientY: 400 }], rect)
  g.onTouchEnd([{ clientX: 40, clientY: 400 }], 0, rect)
  now += 120
  g.onTouchStart([{ clientX: 42, clientY: 400 }], rect)
  g.onTouchEnd([{ clientX: 42, clientY: 400 }], 0, rect)
  assert.deepEqual(seeks[2], { delta: -10, total: -10, side: 'left' })

  // Vertical swipe up on left half => brightness increase
  g.onTouchStart([{ clientX: 80, clientY: 500 }], rect)
  g.onTouchMove([{ clientX: 82, clientY: 450 }], rect)
  g.onTouchMove([{ clientX: 82, clientY: 400 }], rect)
  g.onTouchEnd([{ clientX: 82, clientY: 400 }], 0, rect)
  assert.ok(brightnessDeltas.length > 0 && brightnessDeltas[0] > 0)

  // Vertical swipe down on right half => volume decrease
  g.onTouchStart([{ clientX: 320, clientY: 300 }], rect)
  g.onTouchMove([{ clientX: 320, clientY: 360 }], rect)
  g.onTouchMove([{ clientX: 320, clientY: 420 }], rect)
  g.onTouchEnd([{ clientX: 320, clientY: 420 }], 0, rect)
  assert.ok(volumeDeltas.length > 0 && volumeDeltas[0] < 0)

  // Two-finger pinch out => cover=true
  g.onTouchStart([{ clientX: 150, clientY: 400 }, { clientX: 250, clientY: 400 }], rect)
  g.onTouchMove([{ clientX: 100, clientY: 400 }, { clientX: 300, clientY: 400 }], rect)
  g.onTouchEnd([], 0, rect)
  assert.deepEqual(pinches, [true])
  assert.ok(cancelledHold >= 3)
  g.destroy()
})

await check('live Shiro PC Remote Host supports SSE /events, /profile sync, /devices + /cast, and remote DELETE', async () => {
  const { createRemoteHostServer } = await import('../electron/src/main/remoteHost/server.js')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-remote-v2-'))
  const epPath = path.join(tmpDir, 'Frieren - 01.mkv')
  fs.writeFileSync(epPath, Buffer.from('0123456789abcdef'))
  let deletedPaths = []
  let hostProfileUpdates = []
  const srv = createRemoteHostServer({
    port: await freePort(),
    exposeMode: 'local',
    serverName: 'TestHostV2',
    token: 'tok-v2-secret',
    allowRemoteDelete: true,
    enableDiscovery: false,
    onDeleteEpisode: async (entry) => {
      deletedPaths.push(entry.path)
      fs.unlinkSync(entry.path)
      return { ok: true }
    },
    onProfileUpdate: (p) => hostProfileUpdates.push(p)
  })
  try {
    const st = await srv.start()
    const base = st.localUrl
    const auth = { authorization: 'Bearer tok-v2-secret', 'content-type': 'application/json' }
    srv.setLibrarySnapshot({
      episodes: [{ path: epPath, anilistId: 154587, episode: 1, size: 16, mtime: Date.now() }],
      activeDownloads: []
    })

    // 1. Capabilities advertise events, profile, cast, progress, delete
    const info = await fetch(`${base}/remote/v1/info`).then((r) => r.json())
    assert.equal(info.capabilities.events, true)
    assert.equal(info.capabilities.profile, true)
    assert.equal(info.capabilities.cast, true)
    assert.equal(info.capabilities.progress, true)
    assert.equal(info.capabilities.delete, true)

    // 2. Connect an SSE TV client and collect real-time frames
    const sseAbort = new AbortController()
    const received = []
    const sseRes = await fetch(`${base}/remote/v1/events?deviceId=tv-1&deviceName=LivingRoomTV&deviceKind=tv`, {
      headers: { authorization: 'Bearer tok-v2-secret', accept: 'text/event-stream' },
      signal: sseAbort.signal
    })
    assert.equal(sseRes.status, 200)
    const reader = sseRes.body.getReader()
    const decoder = new TextDecoder()
    let sseBuf = ''
    const pumpSse = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          sseBuf += decoder.decode(value, { stream: true })
          let idx
          while ((idx = sseBuf.indexOf('\n\n')) !== -1) {
            const frame = sseBuf.slice(0, idx)
            sseBuf = sseBuf.slice(idx + 2)
            let event = 'message'
            let data = ''
            for (const line of frame.split(/\r?\n/)) {
              if (line.startsWith('event:')) event = line.slice(6).trim()
              else if (line.startsWith('data:')) data += line.slice(5).trimStart()
            }
            if (data) received.push({ event, data: JSON.parse(data) })
          }
        }
      } catch {}
    })()

    const waitForEvent = async (name, timeoutMs = 2000) => {
      const end = Date.now() + timeoutMs
      while (Date.now() < end) {
        const hit = received.find((e) => e.event === name)
        if (hit) return hit
        await new Promise((r) => setTimeout(r, 20))
      }
      return null
    }

    const connectedEv = await waitForEvent('connected')
    assert.ok(connectedEv?.data?.ok)
    const devRes = await fetch(`${base}/remote/v1/devices`, { headers: auth }).then((r) => r.json())
    assert.equal(devRes.devices.length, 1)
    assert.equal(devRes.devices[0].deviceName, 'LivingRoomTV')

    // 3. Cast command delivered to TV over SSE
    const castRes = await fetch(`${base}/remote/v1/cast`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ targetDeviceId: 'tv-1', fromDeviceName: 'Pixel', command: 'playEpisode', payload: { anilistId: 154587, episode: 1 } })
    }).then((r) => r.json())
    assert.equal(castRes.ok, true)
    assert.equal(castRes.delivered, 1)
    const castEv = await waitForEvent('cast')
    assert.equal(castEv?.data?.command, 'playEpisode')
    assert.equal(castEv?.data?.payload?.anilistId, 154587)

    // 4. Profile sync allowlists safe opt-in settings, strips per-device/secret keys, and broadcasts library state over SSE
    const profRes = await fetch(`${base}/remote/v1/profile`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        updatedAt: Date.now() + 1000,
        settings: {
          playerSeek: 10,
          playerShaderPreset: 'a4k-heavy',
          subtitleScale: 1.3,
          showTrackPrefs: { 154587: { audio: 'jpn|0', sub: 'eng|0', updatedAt: 123 } },
          secretToken: 'MUST_NOT_PASS'
        },
        localList: {
          entries: {
            154587: { id: 154587, mediaId: 154587, status: 'CURRENT', progress: 8, score: 9, updatedAt: 1000 }
          },
          deleted: {},
          clearedAt: 0
        }
      })
    }).then((r) => r.json())
    assert.equal(profRes.ok, true)
    assert.equal(profRes.applied, true)
    assert.equal(profRes.profile.settings.playerSeek, 10)
    assert.equal(profRes.profile.settings.playerShaderPreset, undefined, 'shader preset must remain per-device')
    assert.equal(profRes.profile.settings.subtitleScale, undefined, 'subtitleScale must remain per-device')
    assert.equal(profRes.profile.settings.showTrackPrefs['154587'].audio, 'jpn|0')
    assert.equal(profRes.profile.settings.secretToken, undefined, 'secrets must never be synced')
    assert.equal(profRes.profile.localList.entries['154587'].progress, 8)
    assert.equal(hostProfileUpdates.length, 1)
    const profEv = await waitForEvent('profile')
    assert.equal(profEv?.data?.profile?.settings?.playerSeek, 10)
    assert.equal(profEv?.data?.profile?.settings?.secretToken, undefined)
    assert.equal(profEv?.data?.profile?.localList?.entries?.['154587']?.progress, 8)

    // 4b. Live Handoff publishes active playback & broadcasts SSE handoff event
    const handoffRes = await fetch(`${base}/remote/v1/handoff`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ mediaId: 154587, episode: 3, title: 'Frieren', currentTime: 420, duration: 1440, deviceId: 'pc-1', deviceName: 'Desktop PC' })
    }).then((r) => r.json())
    assert.equal(handoffRes.ok, true)
    assert.equal(handoffRes.handoff.currentTime, 420)
    const handoffEv = await waitForEvent('handoff')
    assert.equal(handoffEv?.data?.handoff?.mediaId, 154587)
    // Nothing is offered of an episode stopped at its end, and another device's place stays.
    const tell = (fields) => fetch(`${base}/remote/v1/handoff`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ mediaId: 154587, episode: 3, duration: 1440, deviceId: 'pc-1', ...fields }) }).then((r) => r.json())
    assert.equal((await tell({ deviceId: 'phone-1', mediaId: 0, paused: true })).handoff?.deviceId, 'pc-1')
    assert.equal((await tell({ currentTime: 1440, paused: true })).handoff, null, 'as an older version sends it')
    assert.equal((await tell({ currentTime: 600, paused: true })).handoff?.currentTime, 600)
    assert.equal((await tell({ mediaId: 0, paused: true })).handoff, null)

    // 5. Remote delete removes episode & broadcasts library SSE
    const libBefore = await fetch(`${base}/remote/v1/library`, { headers: auth }).then((r) => r.json())
    assert.equal(libBefore.episodes.length, 1)
    const delRes = await fetch(`${base}/remote/v1/library/${libBefore.episodes[0].id}`, { method: 'DELETE', headers: auth }).then((r) => r.json())
    assert.equal(delRes.ok, true)
    assert.equal(deletedPaths.length, 1)
    assert.equal(fs.existsSync(epPath), false)
    const libEv = await waitForEvent('library')
    assert.equal(libEv?.data?.deletedId, libBefore.episodes[0].id)

    sseAbort.abort()
    await pumpSse
  } finally {
    await srv.destroy()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

await check('smart storage cleanup planner protects favourites/active files and enforces age + size cap', async () => {
  const { planStorageCleanup, executeStorageCleanup } = await import('../electron/src/main/storageCleanup.js')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-cleanup-'))
  try {
    const GIB = 1024 * 1024 * 1024
    const now = Date.UTC(2026, 11, 5)
    const day = 86_400_000
    const fActive = path.join(tmpDir, 'active.mkv')
    const fFav = path.join(tmpDir, 'fav.mkv')
    const fOldWatched = path.join(tmpDir, 'old-watched.mkv')
    const fRecentWatched = path.join(tmpDir, 'recent-watched.mkv')
    const fUnwatched = path.join(tmpDir, 'unwatched.mkv')
    const pastDate = new Date(Date.now() - 20 * day)
    for (const f of [fActive, fFav, fOldWatched, fRecentWatched, fUnwatched]) {
      fs.writeFileSync(f, 'x')
      fs.utimesSync(f, pastDate, pastDate)
    }

    const episodes = [
      { path: fActive, mediaId: 1, episode: 1, size: 10 * GIB, mtime: now - 30 * day, watched: true, watchedAt: now - 30 * day },
      { path: fFav, mediaId: 2, episode: 1, size: 10 * GIB, mtime: now - 30 * day, watched: true, watchedAt: now - 30 * day },
      { path: fOldWatched, mediaId: 3, episode: 1, size: 10 * GIB, mtime: now - 20 * day, watched: true, watchedAt: now - 20 * day },
      { path: fRecentWatched, mediaId: 4, episode: 1, size: 10 * GIB, mtime: now - 2 * day, watched: true, watchedAt: now - 2 * day },
      { path: fUnwatched, mediaId: 5, episode: 1, size: 10 * GIB, mtime: now - 1 * day, watched: false }
    ]

    const planned = planStorageCleanup({
      episodes,
      activePaths: [fActive],
      pinnedMediaIds: [2],
      maxGb: 35,
      deleteWatchedDays: 14,
      keepFavorites: true,
      nowMs: now
    })
    assert.deepEqual(planned.plan.map((x) => path.basename(x.path)), ['old-watched.mkv', 'recent-watched.mkv'])

    // What the disk says of the files: as the Library lists them, here since before they were watched.
    const listed = new Map(episodes.map((e) => [e.path, e]))
    const statFile = async (p) => ({ size: listed.get(p).size, mtimeMs: listed.get(p).mtime, birthtimeMs: listed.get(p).mtime - day, ctimeMs: listed.get(p).mtime })

    // Dry run deletes nothing on disk
    const dry = await executeStorageCleanup({
      statFile,
      episodes,
      activePaths: [fActive],
      pinnedMediaIds: [2],
      maxGb: 35,
      deleteWatchedDays: 14,
      keepFavorites: true,
      dryRun: true,
      nowMs: now,
      isAllowedPath: async (p) => ({ allowed: true, realPath: p })
    })
    assert.equal(dry.deleted.length, 2)
    assert.equal(fs.existsSync(fOldWatched), true)

    // Real run deletes only the 2 planned files
    const real = await executeStorageCleanup({
      statFile,
      episodes,
      activePaths: [fActive],
      pinnedMediaIds: [2],
      maxGb: 35,
      deleteWatchedDays: 14,
      keepFavorites: true,
      dryRun: false,
      nowMs: now,
      isAllowedPath: async (p) => ({ allowed: true, realPath: p })
    })
    assert.equal(real.deleted.length, 2)
    assert.equal(fs.existsSync(fOldWatched), false)
    assert.equal(fs.existsSync(fRecentWatched), false)
    assert.equal(fs.existsSync(fActive), true)
    assert.equal(fs.existsSync(fFav), true)
    assert.equal(fs.existsSync(fUnwatched), true)

    // Disk stat recent-mtime grace protects a freshly written file even if renderer metadata says it is old
    const fJustSaved = path.join(tmpDir, 'just-saved.mkv')
    fs.writeFileSync(fJustSaved, 'fresh')
    const guardRun = await executeStorageCleanup({
      episodes: [{ path: fJustSaved, mediaId: 9, episode: 1, size: 10 * GIB, mtime: now - 30 * day, watched: true, watchedAt: now - 30 * day }],
      maxGb: 1,
      deleteWatchedDays: 1,
      dryRun: false,
      nowMs: now,
      isAllowedPath: async (p) => ({ allowed: true, realPath: p })
    })
    assert.equal(guardRun.deleted.length, 0, 'fresh file on disk must be spared by real stat mtime grace')
    assert.equal(fs.existsSync(fJustSaved), true)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

await check('storage cleanup deletes only the very file that was watched', async () => {
  const { executeStorageCleanup } = await import('../electron/src/main/storageCleanup.js')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-cleanup-'))
  try {
    const day = 86_400_000
    const old = Date.now() - 300 * day
    const watchedAt = Date.now() - 30 * day
    const file = path.join(tmpDir, 'episode.mkv')
    const run = (listed, statFile) => executeStorageCleanup({
      episodes: [{ path: file, mediaId: 1, episode: 1, watched: true, watchedAt, ...listed }],
      deleteWatchedDays: 14,
      isAllowedPath: async (p) => ({ allowed: true, realPath: p }),
      ...(statFile ? { statFile } : {})
    })

    // Copied here today with the old date it had elsewhere, for an episode watched a month ago: the disk's own answer.
    fs.writeFileSync(file, 'copied')
    fs.utimesSync(file, new Date(old), new Date(old))
    const st = fs.statSync(file)
    assert.equal((await run({ size: st.size, mtime: st.mtimeMs })).deleted.length, 0, 'a file that came after the watching was not watched')
    assert.equal(fs.existsSync(file), true)

    const onDisk = { size: 6, mtimeMs: old, birthtimeMs: old, ctimeMs: old }
    // Written over in place since the Library looked: another date, or another size under the same date.
    for (const listed of [{ size: 6, mtime: old - day }, { size: 7, mtime: old }]) {
      assert.equal((await run(listed, async () => onDisk)).deleted.length, 0, 'not the file the Library listed')
    }
    // Written over with a file as old, and the Library has looked since: only the change time tells.
    assert.equal((await run({ size: 6, mtime: old }, async () => ({ ...onDisk, ctimeMs: Date.now() - day }))).deleted.length, 0)
    // Written over between the plan and the delete.
    let looks = 0
    assert.equal((await run({ size: 6, mtime: old }, async () => looks++ ? { ...onDisk, size: 9 } : onDisk)).deleted.length, 0)
    // The disk does not say when it came, or does not answer: kept.
    assert.equal((await run({ size: 6, mtime: old }, async () => ({ size: 6, mtimeMs: old }))).deleted.length, 0)
    assert.equal((await run({ size: 6, mtime: old }, async () => { throw new Error('EIO') })).deleted.length, 0)
    assert.equal(fs.existsSync(file), true)

    // The file that was here when the episode was watched goes, and a file that cannot be deleted is counted.
    assert.equal((await run({ size: 6, mtime: old }, async () => onDisk)).deleted.length, 1)
    assert.equal(fs.existsSync(file), false)
    const gone = await run({ size: 6, mtime: old }, async () => onDisk)
    assert.deepEqual([gone.deleted.length, gone.failed], [0, 0])
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

await check('Wake-on-LAN MAC normalization, 102-byte magic packet, and PC readiness inspection', async () => {
  const { normalizeMacAddress, buildMagicPacket, detectLanMacAddress, computeBroadcastTargets, checkWolReadiness } = await import('../electron/src/main/remoteHost/wol.js')
  assert.equal(normalizeMacAddress('aa-bb-cc-dd-ee-ff'), 'AA:BB:CC:DD:EE:FF')
  assert.equal(normalizeMacAddress('00:00:00:00:00:00'), '')
  assert.equal(normalizeMacAddress('not-a-mac'), '')

  const pkt = buildMagicPacket('01:23:45:67:89:ab')
  assert.equal(pkt.length, 102)
  assert.deepEqual([...pkt.subarray(0, 6)], [0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
  assert.deepEqual([...pkt.subarray(6, 12)], [0x01, 0x23, 0x45, 0x67, 0x89, 0xab])
  assert.deepEqual([...pkt.subarray(96, 102)], [0x01, 0x23, 0x45, 0x67, 0x89, 0xab])

  const detected = detectLanMacAddress({
    Ethernet: [{ family: 'IPv4', internal: false, address: '192.168.1.42', netmask: '255.255.255.0', mac: 'aa:bb:cc:11:22:33' }],
    Tailscale: [{ family: 'IPv4', internal: false, address: '100.100.10.2', netmask: '255.255.255.255', mac: '00:00:00:00:00:00' }]
  })
  assert.equal(detected.mac, 'AA:BB:CC:11:22:33')
  assert.equal(detected.interfaceName, 'Ethernet')
  const bcasts = computeBroadcastTargets({
    Ethernet: [{ family: 'IPv4', internal: false, address: '192.168.1.42', netmask: '255.255.255.0' }]
  })
  assert.ok(bcasts.includes('255.255.255.255') && bcasts.includes('192.168.1.255'))

  const { isMagicWakeOn } = await import('../electron/src/main/remoteHost/wol.js')
  const ethtool = (now) => `Settings for eth0:\n\tSupports Wake-on: pumbg\n\tWake-on: ${now}\n\tLink detected: yes\n`
  assert.equal(isMagicWakeOn(ethtool('d')), false, 'what the adapter could do is not what is on')
  assert.equal(isMagicWakeOn(ethtool('g')), true)
  assert.equal(isMagicWakeOn(ethtool('pumbg')), true)
  assert.equal(isMagicWakeOn(''), false)

  const readiness = await checkWolReadiness()
  assert.equal(readiness.ok, true)
  assert.ok(Array.isArray(readiness.steps) && readiness.steps.length >= 1)
  assert.ok(readiness.recommendation?.headline && readiness.recommendation?.options?.length >= 2)

  const { identifyRouterVendor, recommendRemoteWakeStrategy } = await import('../electron/src/main/remoteHost/wol.js')
  assert.equal(identifyRouterVendor('3C-F0-83-BE-25-D0').kind, 'isp')
  assert.equal(identifyRouterVendor('04:D4:C4:11:22:33').kind, 'prosumer')
  assert.equal(recommendRemoteWakeStrategy({ router: { vendor: 'ASUS', kind: 'prosumer' } }).recommendedAwayMethod, 'router-wol')
  assert.equal(recommendRemoteWakeStrategy({ router: { vendor: 'Arcadyan (ISP gateway)', kind: 'isp' } }).recommendedAwayMethod, 'smart-plug')
  for (const kind of ['isp', 'prosumer', 'consumer', 'unknown']) {
    const advice = recommendRemoteWakeStrategy({ router: { vendor: 'Router', kind } })
    assert.doesNotMatch([advice.headline, ...advice.options.map((o) => `${o.title} ${o.detail}`)].join(' '), /\bARP\b|\u2014/)
  }

  const { normalizeWakeUrl } = await import('../common/modules/remoteServer/protocol.js')
  assert.equal(normalizeWakeUrl('http://100.117.224.46:8790/wake'), 'http://100.117.224.46:8790/wake')
  assert.equal(normalizeWakeUrl('javascript:alert(1)'), '')

  const { buildFfmpegTranscodeArgs, buildFfmpegAudioTrimArgs } = await import('../electron/src/main/remoteHost/transcode.js')
  const ffArgs = buildFfmpegTranscodeArgs('C:\\anime\\ep01.mkv', '720p', 95)
  const ffInputIdx = ffArgs.indexOf('-i')
  assert.ok(ffArgs.includes('-ss') && ffArgs.includes('95') && !ffArgs.includes('-copyts') && ffArgs.includes('libx264') && ffArgs.includes('matroska') && ffArgs.includes('0:s?') && ffArgs.includes('0:t?') && ffArgs.includes('pipe:1'))
  assert.ok(ffInputIdx > 0 && ffArgs[ffInputIdx + 2] === '-ss' && ffArgs[ffInputIdx + 3] === '0', 'transcode start > 0 clips negative pre-seek PTS with output -ss 0')
  const audTrimArgs = buildFfmpegAudioTrimArgs('C:\\anime\\ep01.pol.m4a', 95)
  const audInputIdx = audTrimArgs.indexOf('-i')
  assert.ok(audInputIdx > 0 && audTrimArgs[audInputIdx + 2] === '-ss' && audTrimArgs[audInputIdx + 3] === '0', 'trimmed audio start > 0 also clips negative pre-seek PTS with output -ss 0')
  const mp4Args = buildFfmpegTranscodeArgs('/tmp/test.mp4', '720p', 0, { encoder: 'libx264', format: 'matroska' })
  assert.ok(mp4Args && mp4Args[mp4Args.indexOf('-c:s') + 1] === 'ass', 'MP4 sources convert mov_text subtitles to ASS for Matroska')
  const nvencArgs = buildFfmpegTranscodeArgs('C:\\anime\\ep01.mkv', 'tv-compat', 0, { encoder: 'h264_nvenc' })
  assert.ok(nvencArgs.includes('h264_nvenc') && nvencArgs.includes('matroska'))
  for (const encoder of ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf']) {
    const made = buildFfmpegTranscodeArgs('C:\\anime\\ep01.mkv', 'tv-compat', 0, { encoder })
    assert.ok(Number(made[made.indexOf('-g') + 1]) <= 60, `${encoder}: keyframes close enough to draw the picture again after the player was left`)
  }
  assert.equal(buildFfmpegTranscodeArgs('C:\\anime\\ep01.mkv', 'invalid'), null)
  assert.equal(
    buildRemoteStreamUrl('http://100.1.2.3:8789', 'ep1', 'tok', { quality: 'tv-compat', startSec: 42 }),
    'http://100.1.2.3:8789/remote/v1/stream/ep1?token=tok&quality=tv-compat&start=42'
  )
  assert.equal(hideSecrets({ jimakuApiKey: 'secret-jimaku-key' }).jimakuApiKey, '(hidden)')
})

await check('pairing URI and config preserve LAN primary, Tailscale fallback, and WoL MAC', () => {
  const uri = buildPairingUri('http://192.168.1.15:8789', '123456', {
    fallbackUrl: 'http://100.117.224.46:8789',
    mac: 'aa:bb:cc:dd:ee:ff'
  })
  const parsed = parsePairingUri(uri)
  assert.equal(parsed?.url, 'http://192.168.1.15:8789')
  assert.equal(parsed?.code, '123456')
  assert.equal(parsed?.fallbackUrl, 'http://100.117.224.46:8789')
  assert.equal(parsed?.mac, 'AA:BB:CC:DD:EE:FF')

  const cfg = normalizeRemoteServerConfig({
    enabled: true,
    url: 'http://192.168.1.15:8789/',
    fallbackUrl: 'http://100.117.224.46:8789/',
    mac: 'aa-bb-cc-dd-ee-ff',
    token: 'tok',
    deviceName: 'Bedroom TV',
    syncProfile: false,
    tvWolRelay: true
  })
  assert.equal(cfg.url, 'http://192.168.1.15:8789')
  assert.equal(cfg.fallbackUrl, 'http://100.117.224.46:8789')
  assert.equal(cfg.mac, 'AA:BB:CC:DD:EE:FF')
  assert.equal(cfg.deviceName, 'Bedroom TV')
  assert.equal(cfg.syncProfile, false)
  assert.equal(cfg.tvWolRelay, true)
})

await check('audit regressions: setToken closes SSE, updateConfig preserves SSE, CORS/info hardened, canonical profile keys & localList merge', async () => {
  const { createLocalList } = await import('../common/modules/localList/localList.js')
  let saved = null
  let clockA = 200_000
  const listA = createLocalList({ load: () => saved, save: (s) => { saved = s }, now: () => clockA })
  listA.entry({ id: 5114, status: 'CURRENT', episode: 3 })
  const listB = createLocalList({ load: () => null, save: () => {}, now: () => 100_000 })
  listB.entry({ id: 21, status: 'PLANNING', episode: 0 })
  listB.entry({ id: 5114, status: 'CURRENT', episode: 1 })
  let bEvents = []
  listB.onChange((ev) => bEvents.push(ev.source))
  assert.equal(listB.merge(listA.snapshot()), true)
  assert.equal(listB.get(5114).progress, 3, 'newer remote entry wins')
  assert.equal(listB.get(21).status, 'PLANNING', 'local-only entry preserved')
  assert.deepEqual(bEvents, ['remote'], 'merge notifies onChange with remote source')
  assert.equal('events' in listA.snapshot(), false, 'compact snapshot omits unbounded events history')

  // Deletes propagate across devices and never resurrect
  clockA = 300_000
  listA.delete({ id: 5114 })
  assert.equal(listB.merge(listA.snapshot()), true)
  assert.equal(listB.get(5114), null, 'remote delete removes show on peer')
  assert.equal(listA.merge(listB.snapshot()), true)
  assert.equal(listA.get(5114), null, 'deleted show does not resurrect on round-trip')

  // Whole-list clear propagates and is not undone by older peer snapshots
  clockA = 400_000
  listA.clear()
  assert.equal(listA.merge(listB.snapshot()), false, 'older peer entries do not undo clear()')
  assert.equal(listA.entries().length, 0)
  assert.equal(listB.merge(listA.snapshot()), true, 'peer honors newer clearedAt')
  assert.equal(listB.entries().length, 0)

  // storageCleanup protects unknown mtime:0 fresh files and normalized forward-slash active paths
  const { planStorageCleanup } = await import('../electron/src/main/storageCleanup.js')
  const plan = planStorageCleanup({
    episodes: [
      { path: 'C:\\Anime\\Fresh.mkv', size: 5 * 1024 * 1024 * 1024, mtime: 0, watched: false },
      { path: 'C:\\Anime\\Active.mkv', size: 5 * 1024 * 1024 * 1024, mtime: 1_000, watched: false },
      { path: 'C:\\Anime\\Old.mkv', size: 2 * 1024 * 1024 * 1024, mtime: 1_000, watched: true },
      { path: 'C:\\Anime\\Guess.mkv', size: 2 * 1024 * 1024 * 1024, mtime: 1_000, watched: true, unsure: true }
    ],
    deleteWatchedDays: 1,
    activePaths: ['C:/Anime/Active.mkv'],
    maxGb: 1,
    nowMs: 1_000_000_000
  })
  assert.deepEqual(plan.plan.map((e) => e.path), ['C:\\Anime\\Old.mkv'], 'only genuinely old non-active file is planned')

  const srv = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', serverName: 'AuditHost', token: 'tok-initial', enableDiscovery: false })
  try {
    const st = await srv.start()
    const base = st.localUrl
    // 1. Unauthenticated /info hides mac/lanUrl/tailscaleUrl and rejects evil Origin CORS
    const evilInfo = await fetch(`${base}/remote/v1/info`, { headers: { origin: 'https://evil.example' } })
    assert.equal(evilInfo.headers.get('access-control-allow-origin'), null)
    assert.equal(evilInfo.headers.get('access-control-allow-private-network'), null)
    const infoJson = await evilInfo.json()
    assert.equal('mac' in infoJson, false)
    assert.equal('lanUrl' in infoJson, false)
    assert.equal('tailscaleUrl' in infoJson, false)

    // Allowed app origin receives CORS
    const appInfo = await fetch(`${base}/remote/v1/info`, { headers: { origin: 'http://localhost:5000' } })
    assert.equal(appInfo.headers.get('access-control-allow-origin'), 'http://localhost:5000')

    // 2. Canonical synced setting keys work, showTrackPrefs 500-cap keeps newest entries, and library state syncs
    const manyTrackPrefs = {}
    for (let i = 1; i <= 510; i++) {
      manyTrackPrefs[String(100000 + i)] = { audio: 'jpn|0', sub: 'eng|0', updatedAt: i * 1000 }
    }
    const pRes = await fetch(`${base}/remote/v1/profile`, {
      method: 'POST',
      headers: { authorization: 'Bearer tok-initial', 'content-type': 'application/json' },
      body: JSON.stringify({
        updatedAt: Date.now() + 1000,
        settings: { rssQuality: '1080', titleLang: 'english', presetTheme: 'default-light', playerSeek: 15, showTrackPrefs: manyTrackPrefs },
        localList: { entries: { '154587': { id: 154587, mediaId: 154587, status: 'CURRENT', progress: 5, notes: 'peak', notesAt: 200, updatedAt: 200 } }, deleted: {}, clearedAt: 0 },
        progressResets: { '21': 5000 }
      })
    }).then((r) => r.json())
    assert.equal(pRes.profile.settings.rssQuality, '1080')
    assert.equal(pRes.profile.settings.titleLang, 'english')
    assert.equal(pRes.profile.settings.presetTheme, 'default-light')
    assert.equal(Object.keys(pRes.profile.settings.showTrackPrefs).length, 500)
    assert.ok(pRes.profile.settings.showTrackPrefs['100510'], 'newest showTrackPrefs entry must be kept')
    assert.equal(pRes.profile.settings.showTrackPrefs['100001'], undefined, 'oldest showTrackPrefs entry trimmed first')
    assert.equal(pRes.profile.localList?.entries?.['154587']?.progress, 5)
    assert.equal(pRes.profile.localList?.entries?.['154587']?.notes, 'peak')
    assert.equal(pRes.profile.progressResets?.['21'], 5000)

    // 3. updateConfig keeps SSE open; setToken closes SSE immediately
    const sseRes = await fetch(`${base}/remote/v1/events?deviceId=tv-revoke&deviceName=TV&deviceKind=tv`, {
      headers: { authorization: 'Bearer tok-initial', accept: 'text/event-stream' }
    })
    assert.equal(sseRes.status, 200)
    const reader = sseRes.body.getReader()
    await reader.read() // initial connected frame
    srv.updateConfig({ serverName: 'RenamedHost', allowRemoteDelete: true })
    assert.equal(srv.listConnectedDevices().length, 1, 'updateConfig must not drop SSE clients')
    assert.equal(srv.getStatus().serverName, 'RenamedHost')

    srv.setToken('tok-rotated')
    assert.equal(srv.listConnectedDevices().length, 0, 'setToken must disconnect existing SSE clients')
    const afterClose = await reader.read()
    assert.equal(afterClose.done, true, 'SSE stream closed after token rotation')
  } finally {
    await srv.destroy()
  }
})

await check('Android GitHub Releases updater picks best ABI/universal APK and respects stable vs nightly', async () => {
  const { parseVersionFromTag, pickAndroidApkAsset, selectLatestGithubRelease } = await import('../capacitor/src/main/updaterCore.js')
  assert.equal(parseVersionFromTag('v6.9.0'), '6.9.0')
  assert.equal(parseVersionFromTag('6.9.0-beta.1'), '6.9.0-beta.1')

  const assets = [
    { name: 'Shiro-v6.9.0-debug.apk', browser_download_url: 'https://github.com/4Lajf/Shiro/releases/download/v6.9.0/Shiro-v6.9.0-debug.apk' },
    { name: 'Shiro-v6.9.0-universal.apk', browser_download_url: 'https://github.com/4Lajf/Shiro/releases/download/v6.9.0/Shiro-v6.9.0-universal.apk' },
    { name: 'Shiro-v6.9.0-arm64-v8a.apk', browser_download_url: 'https://github.com/4Lajf/Shiro/releases/download/v6.9.0/Shiro-v6.9.0-arm64-v8a.apk' }
  ]
  assert.match(pickAndroidApkAsset(assets, 'arm64-v8a').name, /arm64-v8a/)
  assert.match(pickAndroidApkAsset(assets, 'x86_64').name, /universal/)
  assert.equal(pickAndroidApkAsset([{ name: 'app-release.apk', browser_download_url: 'https://github.com/4Lajf/Shiro/releases/download/v6.9.0/app-release.apk' }], 'arm64-v8a').name, 'app-release.apk')
  // Reject untrusted hosts, plain HTTP, debug-only APKs, and mismatched-ABI APKs.
  assert.equal(pickAndroidApkAsset([{ name: 'app-release.apk', browser_download_url: 'https://example.com/app-release.apk' }], 'arm64-v8a'), null)
  assert.equal(pickAndroidApkAsset([{ name: 'app-release.apk', browser_download_url: 'http://github.com/4Lajf/Shiro/releases/download/v6.9.0/app-release.apk' }], 'arm64-v8a'), null)
  assert.equal(pickAndroidApkAsset([{ name: 'Shiro-v6.9.0-debug.apk', browser_download_url: 'https://github.com/4Lajf/Shiro/releases/download/v6.9.0/Shiro-v6.9.0-debug.apk' }], 'arm64-v8a'), null)
  assert.equal(pickAndroidApkAsset([{ name: 'Shiro-v6.9.0-x86_64.apk', browser_download_url: 'https://github.com/4Lajf/Shiro/releases/download/v6.9.0/Shiro-v6.9.0-x86_64.apk' }], 'arm64-v8a'), null)

  const releases = [
    { tag_name: 'v6.10.0-beta.1', prerelease: true, draft: false, html_url: 'https://github.com/4Lajf/Shiro/releases/tag/v6.10.0-beta.1', assets },
    { tag_name: 'v6.9.0', prerelease: false, draft: false, html_url: 'https://github.com/4Lajf/Shiro/releases/tag/v6.9.0', assets },
    { tag_name: 'v6.9.1', prerelease: false, draft: false, html_url: 'https://github.com/4Lajf/Shiro/releases/tag/v6.9.1', assets: [] } // no APK attached
  ]
  const stablePick = selectLatestGithubRelease(releases, { channel: 'stable', abi: 'arm64-v8a' })
  assert.equal(stablePick?.version, '6.9.0')
  const nightlyPick = selectLatestGithubRelease(releases, { channel: 'nightly', abi: 'arm64-v8a' })
  assert.equal(nightlyPick?.version, '6.10.0-beta.1')
})

await check('PC Remote Host controls active downloads and saves TV screenshots (without Browser Web UI)', async () => {
  const actions = []
  const screenshots = []
  const srv = createRemoteHostServer({
    port: 19879,
    exposeMode: 'local',
    serverName: 'RemoteHostActions',
    token: 'secret-web-token',
    enableDiscovery: false,
    onDownloadAction: async (req) => {
      actions.push(req)
      return { ok: true }
    },
    onSaveScreenshot: async (req) => {
      screenshots.push(req)
      return { ok: true, filename: req.filename || 'shot.png', folder: '/pics' }
    }
  })
  const st = await srv.start()
  try {
    // 1. Non-API root path returns 404 (Browser Web UI removed)
    const home = await fetch(`${st.localUrl}/`)
    assert.equal(home.status, 404)

    // 2. Capabilities advertise downloadControl and screenshots (and no webUi)
    const info = await fetch(`${st.localUrl}/remote/v1/info`).then((r) => r.json())
    assert.equal(info.capabilities.webUi, undefined)
    assert.equal(info.capabilities.downloadControl, true)
    assert.equal(info.capabilities.screenshots, true)

    // 3. Remote download control (pause / resume / cancel) + auth & 40-hex hash validation
    const validHash = 'a'.repeat(40)
    const noAuth = await fetch(`${st.localUrl}/remote/v1/downloads/${validHash}/action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'pause' })
    })
    assert.equal(noAuth.status, 401)
    const badHash = await fetch(`${st.localUrl}/remote/v1/downloads/abc123/action`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret-web-token', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'pause' })
    })
    assert.equal(badHash.status, 400)
    const badAct = await fetch(`${st.localUrl}/remote/v1/downloads/${validHash}/action`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret-web-token', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'nuke' })
    })
    assert.equal(badAct.status, 400)
    const goodAct = await fetch(`${st.localUrl}/remote/v1/downloads/${validHash}/action`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret-web-token', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'pause' })
    })
    assert.equal(goodAct.status, 200)
    assert.deepEqual(actions, [{ hash: validHash, action: 'pause' }])

    // 4. Remote screenshot upload from TV -> PC (omits host folder path from response)
    const shotRes = await fetch(`${st.localUrl}/remote/v1/screenshots`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret-web-token', 'content-type': 'application/json' },
      body: JSON.stringify({ base64: Buffer.from('fake-png-bytes').toString('base64'), filename: 'Frieren - Ep01.png' })
    })
    assert.equal(shotRes.status, 200)
    const shotJson = await shotRes.json()
    assert.equal(shotJson.ok, true)
    assert.equal(shotJson.folder, undefined, 'screenshot response must not leak local host folder path')
    assert.equal(screenshots.length, 1)
    assert.equal(screenshots[0].filename, 'Frieren - Ep01.png')

    // 5. Clock-skew resilience: pushes with an older client clock still merge allowlisted settings + library and stamp server time.
    const p1 = await fetch(`${st.localUrl}/remote/v1/profile`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret-web-token', 'content-type': 'application/json' },
      body: JSON.stringify({ updatedAt: Date.now() + 60_000, settings: { playerSeek: 10 }, localList: { entries: { '1': { id: 1, mediaId: 1, status: 'CURRENT', progress: 2, updatedAt: 100 } }, deleted: {} } })
    }).then((r) => r.json())
    assert.equal(p1.applied, true)
    assert.equal(p1.profile.settings.playerSeek, 10)
    const p2 = await fetch(`${st.localUrl}/remote/v1/profile`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret-web-token', 'content-type': 'application/json' },
      body: JSON.stringify({ updatedAt: 1, settings: { playerSeek: 15 }, localList: { entries: { '1': { id: 1, mediaId: 1, status: 'CURRENT', progress: 3, updatedAt: 200 } }, deleted: {} } })
    }).then((r) => r.json())
    assert.equal(p2.applied, true)
    assert.equal(p2.profile.settings.playerSeek, 15)
    assert.equal(p2.profile.localList.entries['1'].progress, 3)
    assert.ok(p2.profile.updatedAt > p1.profile.updatedAt)

    // 6. B5-9 & B5-7: POST /pair requires application/json (415) and SSE survives >16 KiB backpressure frame.
    const badCt = await fetch(`${st.localUrl}/remote/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ code: '123456' })
    })
    assert.equal(badCt.status, 415, 'POST /pair must reject non-JSON Content-Type')

    const ac = new AbortController()
    const sseRes = await fetch(`${st.localUrl}/remote/v1/events?deviceId=bp-dev&deviceName=BP&deviceKind=tv`, {
      headers: { authorization: 'Bearer secret-web-token' },
      signal: ac.signal
    })
    assert.equal(sseRes.status, 200)
    // Push a >20 KiB profile snapshot so res.write() crosses Node's 16 KiB highWaterMark; SSE client must stay connected.
    const bigEntries = {}
    for (let i = 0; i < 200; i++) {
      bigEntries[String(10000 + i)] = { id: 10000 + i, title: 'x'.repeat(100), updatedAt: Date.now() + i }
    }
    const bigPush = await fetch(`${st.localUrl}/remote/v1/profile`, {
      method: 'POST',
      headers: { authorization: 'Bearer secret-web-token', 'content-type': 'application/json' },
      body: JSON.stringify({ updatedAt: Date.now(), localList: { entries: bigEntries, deleted: {} } })
    })
    assert.equal(bigPush.status, 200)
    await new Promise((r) => setTimeout(r, 80))
    assert.ok(srv.listConnectedDevices().some((d) => d.deviceId === 'bp-dev'), 'SSE client must survive >16 KiB broadcast backpressure')
    ac.abort()
    await sseRes.body?.cancel?.().catch(() => {})
  } finally {
    await srv.destroy()
  }
})

await check('B5-10: ffmpeg -protocol_whitelist file precedes -i in transcode args', async () => {
  const { buildFfmpegTranscodeArgs } = await import('../electron/src/main/remoteHost/transcode.js')
  const args = buildFfmpegTranscodeArgs('/tmp/ep01.mkv', '720p', 10)
  const wlIdx = args.indexOf('-protocol_whitelist')
  const iIdx = args.indexOf('-i')
  assert.ok(wlIdx >= 0 && args[wlIdx + 1] === 'file' && wlIdx < iIdx, '-protocol_whitelist file must appear before -i')
})

await check('PC Remote Host serves authenticated /remote/v1/accounts for TV pairing-only OAuth and TV blocks external web links', async () => {
  const { createRemoteHostServer } = await import('../electron/src/main/remoteHost/server.js')
  const srv = createRemoteHostServer({
    port: await freePort(),
    exposeMode: 'local',
    serverName: 'TestAccountsHost',
    token: 'tok-acct-secret',
    enableDiscovery: false
  })
  try {
    const st = await srv.start()
    const unauth = await fetch(`${st.localUrl}/remote/v1/accounts`)
    assert.equal(unauth.status, 401, '/remote/v1/accounts must require Bearer auth')

    const statusJson = await fetch(`${st.localUrl}/remote/v1/status`, {
      headers: { authorization: 'Bearer tok-acct-secret' }
    }).then((r) => r.json())
    assert.equal(statusJson.capabilities.accounts, true)

    assert.equal(srv.setAccountsSnapshot({
      alToken: { token: 'al-secret-token', expires_in: 1999999999, reauth: false, viewer: { data: { Viewer: { id: 42, name: 'TestUser', avatar: { medium: 'https://s4.anilist.co/a.png' } } } } },
      malToken: { token: '', viewer: { data: { Viewer: { id: 99 } } } }, // invalid empty token must be stripped
      profiles: [
        { token: 'mal-secret-token', refresh: 'mal-refresh', refresh_in: 1999999999, reauth: false, viewer: { data: { Viewer: { id: 77, name: 'MalUser' } } } },
        { token: 'bad-no-viewer', viewer: null }
      ],
      sync: ['al:42']
    }), true)

    const acctRes = await fetch(`${st.localUrl}/remote/v1/accounts`, {
      headers: { authorization: 'Bearer tok-acct-secret' }
    })
    assert.equal(acctRes.status, 200)
    const acctJson = await acctRes.json()
    assert.equal(acctJson.ok, true)
    assert.equal(acctJson.accounts.alToken.token, 'al-secret-token')
    assert.equal(acctJson.accounts.malToken, null)
    assert.equal(acctJson.accounts.profiles.length, 1)
    assert.equal(acctJson.accounts.profiles[0].viewer.data.Viewer.id, 77)
    assert.deepEqual(acctJson.accounts.sync, ['al:42'])
  } finally {
    await srv.destroy()
  }

  // Guard assertions: TV never opens external web links and OAuth on TV is pairing-only.
  const preloadSrc = fs.readFileSync(new URL('../capacitor/src/preload/preload.js', import.meta.url), 'utf8')
  assert.match(preloadSrc, /openURI:\s*async[\s\S]*?if\s*\(\s*SUPPORTS\.isTV\s*\)\s*return/, 'preload.openURI must no-op on TV')
  assert.match(preloadSrc, /linkAccount:\s*async[\s\S]*?if\s*\(\s*SUPPORTS\.isTV\s*\)\s*return\s+null/, 'preload.linkAccount must no-op on TV')
  const mainActSrc = fs.readFileSync(new URL('../capacitor/android/app/src/main/java/watch/shiro/MainActivity.java', import.meta.url), 'utf8')
  assert.match(mainActSrc, /isBlockedTvExternalUrl/, 'MainActivity must block external HTTP(S) WebView navigation on TV')
  const profilesSrc = fs.readFileSync(new URL('../common/modals/ProfilesModal.svelte', import.meta.url), 'utf8')
  assert.match(profilesSrc, /isTvPairingAuth/, 'ProfilesModal must render pairing-only sign-in UI on TV')
})

await check('Full-screen TV remote commands (dpad, subtitles, audioTrack, menu) and large playRelease drops deliver over SSE', async () => {
  const srv = createRemoteHostServer({
    port: 18793,
    exposeMode: 'local',
    serverName: 'CastReleaseHost',
    token: 'tok-cast-release',
    enableDiscovery: false
  })
  const st = await srv.start()
  const base = st.localUrl
  const ac = new AbortController()
  try {
    const sseRes = await fetch(`${base}/remote/v1/events?deviceId=tv-cast-1&deviceName=MiTV&deviceKind=tv`, {
      headers: { authorization: 'Bearer tok-cast-release', accept: 'text/event-stream' },
      signal: ac.signal
    })
    assert.equal(sseRes.status, 200)
    const received = []
    const reader = sseRes.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buf += dec.decode(value, { stream: true })
          const blocks = buf.split('\n\n')
          buf = blocks.pop() || ''
          for (const blk of blocks) {
            const evLine = blk.split('\n').find((l) => l.startsWith('event:'))
            const dataLine = blk.split('\n').find((l) => l.startsWith('data:'))
            if (evLine?.includes('cast') && dataLine) {
              received.push(JSON.parse(dataLine.slice(5).trim()))
            }
          }
        }
      } catch {}
    })()

    for (const [command, payload] of [
      ['dpad', { key: 'down' }],
      ['dpad', { key: 'ok' }],
      ['subtitles', {}],
      ['audioTrack', {}],
      ['menu', {}],
      ['playRelease', { anilistId: 154587, episode: 1, title: 'Sousou no Frieren', torrentBase64: 'A'.repeat(90_000) }]
    ]) {
      const r = await fetch(`${st.localUrl}/remote/v1/cast`, {
        method: 'POST',
        headers: { authorization: 'Bearer tok-cast-release', 'content-type': 'application/json' },
        body: JSON.stringify({ targetDeviceId: 'tv-cast-1', command, payload, fromDeviceName: 'Phone' })
      })
      assert.equal(r.status, 200, `Cast command ${command} failed with ${r.status}`)
    }

    const deadline = Date.now() + 3000
    while (received.length < 6 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 40))
    }
    assert.equal(received.length, 6, `Expected 6 cast SSE events, got ${received.length}`)
    assert.deepEqual(received.map((e) => e.command), ['dpad', 'dpad', 'subtitles', 'audioTrack', 'menu', 'playRelease'])
    assert.equal(received[5].payload.torrentBase64.length, 90_000)
    ac.abort()
    await pump.catch(() => {})
  } finally {
    ac.abort()
    await srv.destroy()
  }
})

await check('classifyRemoteHostReachability & evaluateRemoteNetworkAccess handle cellular vs Wi-Fi and Tailscale', async () => {
  const {
    classifyRemoteHostReachability,
    evaluateRemoteNetworkAccess,
    remoteServerAwayMessage
  } = await import('../common/modules/remoteServer/protocol.js')

  assert.equal(classifyRemoteHostReachability('http://192.168.1.50:8789'), 'lan')
  assert.equal(classifyRemoteHostReachability('http://10.0.0.15:8789'), 'lan')
  assert.equal(classifyRemoteHostReachability('http://172.16.4.2:8789'), 'lan')
  assert.equal(classifyRemoteHostReachability('http://desktop-1cskro8.local:8789'), 'lan')
  assert.equal(classifyRemoteHostReachability('http://desktop-1cskro8:8789'), 'lan')
  assert.equal(classifyRemoteHostReachability('http://100.80.1.2:8789'), 'tailscale')
  assert.equal(classifyRemoteHostReachability('https://my-pc.tailnet.ts.net:8789'), 'tailscale')
  assert.equal(classifyRemoteHostReachability('https://anime.example.com'), 'public')

  const lanOnlyCfg = {
    enabled: true,
    mode: 'pc',
    url: 'http://192.168.1.50:8789',
    mac: 'AA:BB:CC:DD:EE:FF',
    token: 'tok-123'
  }
  const cellularNoVpn = { known: true, connected: true, wifi: false, ethernet: false, cellular: true, vpn: false, tailscaleConnected: false }
  const wifiNet = { known: true, connected: true, wifi: true, ethernet: false, cellular: false, vpn: false, tailscaleConnected: false }
  const cellularWithTs = { known: true, connected: true, wifi: false, ethernet: false, cellular: true, vpn: true, tailscaleConnected: true }

  const awayLan = evaluateRemoteNetworkAccess(lanOnlyCfg, cellularNoVpn)
  assert.equal(awayLan.away, true)
  assert.equal(awayLan.awayReason, 'cellular_lan_only')
  assert.deepEqual(awayLan.reachableUrls, [])
  assert.equal(awayLan.canLocalWol, false)
  assert.equal(awayLan.canRemoteWake, false)
  assert.match(remoteServerAwayMessage('DESKTOP-1CSKRO8', awayLan.awayReason), /mobile data.*home Wi-Fi/i)

  const onWifi = evaluateRemoteNetworkAccess(lanOnlyCfg, wifiNet)
  assert.equal(onWifi.away, false)
  assert.deepEqual(onWifi.reachableUrls, ['http://192.168.1.50:8789'])
  assert.equal(onWifi.canLocalWol, true)

  const withTsBackup = {
    ...lanOnlyCfg,
    fallbackUrl: 'http://100.80.1.2:8789',
    wakeUrl: 'http://100.80.1.3:8790/wake'
  }
  const awayTsOff = evaluateRemoteNetworkAccess(withTsBackup, cellularNoVpn)
  assert.equal(awayTsOff.away, true)
  assert.equal(awayTsOff.awayReason, 'cellular_tailscale_off')
  assert.equal(awayTsOff.canRemoteWake, false)
  assert.match(remoteServerAwayMessage('DESKTOP-1CSKRO8', awayTsOff.awayReason), /Tailscale/i)

  const cellTsOn = evaluateRemoteNetworkAccess(withTsBackup, cellularWithTs)
  assert.equal(cellTsOn.away, false)
  assert.equal(cellTsOn.reachableUrls[0], 'http://100.80.1.2:8789', 'Tailscale URL should be tried first on cellular + Tailscale')
  assert.equal(cellTsOn.canLocalWol, false)
  assert.equal(cellTsOn.canRemoteWake, true)

  const publicCfg = { enabled: true, mode: 'custom', url: 'https://anime.example.com', token: 'tok-pub' }
  const cellPublic = evaluateRemoteNetworkAccess(publicCfg, cellularNoVpn)
  assert.equal(cellPublic.away, false)
  assert.deepEqual(cellPublic.reachableUrls, ['https://anime.example.com'])
})

await check('PC Remote Host /remote/v1/profile merges and syncs watchCalendar and localNotes away from home', async () => {
  const port = await freePort()
  const host = createRemoteHostServer({ port, exposeMode: 'local', serverName: 'Sync Host' })
  try {
    await host.start()
    const base = `http://127.0.0.1:${port}`
    const token = host.getStatus().token
    const authHeaders = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }

    const planPc = {
      id: 'local:154587',
      mediaId: 154587,
      owner: 'local',
      kind: 'weekly',
      weekdays: [5],
      time: '20:00',
      episodesPerSession: 2,
      progressMode: 'plan',
      nextEpisode: 5,
      nextEpisodeUpdatedAt: 2000,
      shared: true,
      sharedUpdatedAt: 2000,
      startDate: '2026-12-01',
      exceptions: {},
      createdAt: 1000,
      updatedAt: 2000
    }
    const push1 = await fetch(`${base}/remote/v1/profile`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        updatedAt: 3000,
        watchCalendar: { version: 1, plans: { 'local:154587': planPc }, deleted: {} },
        localNotes: { entries: { '154587': { text: 'With Sarah', updatedAt: 200 }, '888888': { text: 'Unlisted note', updatedAt: 210 } } }
      })
    })
    assert.equal(push1.status, 200)

    // Away-from-home device pushes a newer skip + cleared unlisted note + second show note
    const push2 = await fetch(`${base}/remote/v1/profile`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        updatedAt: 4000,
        watchCalendar: {
          version: 1,
          plans: { 'local:154587': { ...planPc, exceptions: { '2026-12-11': { action: 'skip', updatedAt: 2500 } } } },
          deleted: {}
        },
        localNotes: { entries: { '888888': { text: '', updatedAt: 220 }, '21': { text: 'With Alex', updatedAt: 230 } } }
      })
    })
    assert.equal(push2.status, 200)

    const pull = await (await fetch(`${base}/remote/v1/profile`, { headers: { authorization: `Bearer ${token}` } })).json()
    assert.equal(pull.profile.watchCalendar.plans['local:154587'].shared, true)
    assert.equal(pull.profile.watchCalendar.plans['local:154587'].exceptions['2026-12-11'].action, 'skip')
    assert.equal(pull.profile.localNotes.entries['154587'].text, 'With Sarah')
    assert.equal(pull.profile.localNotes.entries['888888'].text, '')
    assert.equal(pull.profile.localNotes.entries['21'].text, 'With Alex')
  } finally {
    await host.destroy()
  }
})

await check('PC Remote Host supports QR companion drop sessions, cast addSubtitle/pasteText/importConfig, sidecar save, subtitle proxy allowlist, and remote subtitle auto-sync', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-drop-test-'))
  const epPath = path.join(tmpDir, 'Frieren - 01.mkv')
  fs.writeFileSync(epPath, Buffer.from('fake-video-data'))
  const savedSidecars = []
  const proxyRequests = []

  const host = createRemoteHostServer({
    port: await freePort(),
    exposeMode: 'local',
    serverName: 'Drop Host PC',
    token: 'tok-drop-secret',
    enableDiscovery: false,
    onSaveSidecarSubtitle: async ({ entry, name, content }) => {
      savedSidecars.push({ id: entry.id, name, content })
      return { ok: true, filename: `Frieren - 01.${name}` }
    },
    onSyncSubtitle: async ({ videoPath, subtitleContent, subtitleName }) => ({
      ok: true,
      tool: 'ffsubsync',
      content: `${subtitleContent}\n; synced:${path.basename(videoPath)}:${subtitleName}`
    }),
    subtitleFetch: async (url, init) => {
      proxyRequests.push({ url, headers: init?.headers || {} })
      return new Response('1\n00:00:01,000 --> 00:00:02,000\nProxied sub\n', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' }
      })
    }
  })

  try {
    const st = await host.start()
    const base = st.localUrl
    const auth = { authorization: 'Bearer tok-drop-secret', 'content-type': 'application/json' }
    host.setLibrarySnapshot({
      episodes: [{ path: epPath, anilistId: 154587, episode: 1, size: 15, mtime: Date.now() }],
      activeDownloads: []
    })
    const lib = await fetch(`${base}/remote/v1/library`, { headers: auth }).then((r) => r.json())
    const epId = lib.episodes[0].id

    // Capabilities advertise drop, subtitleProxy, subtitleSync, saveSidecar
    const info = await fetch(`${base}/remote/v1/info`).then((r) => r.json())
    assert.equal(info.capabilities.drop, true)
    assert.equal(info.capabilities.subtitleProxy, true)
    assert.equal(info.capabilities.subtitleSync, true)
    assert.equal(info.capabilities.saveSidecar, true)

    // Connect a TV SSE client
    const sseAbort = new AbortController()
    const castEvents = []
    const sseRes = await fetch(`${base}/remote/v1/events?deviceId=lg-tv-1&deviceName=LG%20OLED&deviceKind=tv`, {
      headers: { authorization: 'Bearer tok-drop-secret', accept: 'text/event-stream' },
      signal: sseAbort.signal
    })
    assert.equal(sseRes.status, 200)
    const reader = sseRes.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          let idx
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            const frame = buf.slice(0, idx)
            buf = buf.slice(idx + 2)
            let event = 'message'
            let data = ''
            for (const line of frame.split(/\r?\n/)) {
              if (line.startsWith('event:')) event = line.slice(6).trim()
              else if (line.startsWith('data:')) data += line.slice(5).trimStart()
            }
            if (event === 'cast' && data) castEvents.push(JSON.parse(data))
          }
        }
      } catch {}
    })()

    const waitCastCount = async (n, timeoutMs = 2000) => {
      const end = Date.now() + timeoutMs
      while (Date.now() < end) {
        if (castEvents.length >= n) return true
        await new Promise((r) => setTimeout(r, 15))
      }
      return false
    }

    // 1. Create QR drop session (auth required)
    assert.equal((await fetch(`${base}/remote/v1/drop/sessions`, { method: 'POST', body: '{}' })).status, 401)
    const sess = await fetch(`${base}/remote/v1/drop/sessions`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        targetDeviceId: 'lg-tv-1',
        deviceName: 'LG OLED',
        deviceKind: 'tv',
        mode: 'subtitle',
        episodeId: epId,
        episodeLabel: 'Frieren · Ep 1',
        supportsFontImport: false
      })
    }).then((r) => r.json())
    assert.equal(sess.ok, true)
    assert.ok(sess.token && sess.url.includes(`/remote/v1/drop/${sess.token}`))

    // 2. Unauthenticated phone browser loads the QR drop HTML page
    const pageRes = await fetch(sess.url)
    assert.equal(pageRes.status, 200)
    assert.match(pageRes.headers.get('content-type') || '', /text\/html/)
    assert.match(pageRes.headers.get('content-security-policy') || '', /default-src 'none'/)
    const pageHtml = await pageRes.text()
    assert.match(pageHtml, /Send to LG OLED/)
    assert.match(pageHtml, /Frieren · Ep 1/)

    // 3. Phone browser sends subtitle via drop page with saveSidecar=true
    const subSend = await fetch(`${sess.url}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'subtitle',
        name: 'custom.pl.srt',
        content: '1\n00:00:01,000 --> 00:00:03,000\nCzesc!\n',
        saveSidecar: true
      })
    }).then((r) => r.json())
    assert.equal(subSend.ok, true)
    assert.equal(subSend.delivered, 1)
    assert.equal(subSend.savedSidecar, true)
    assert.equal(savedSidecars.length, 1)
    assert.equal(savedSidecars[0].name, 'custom.pl.srt')
    assert.equal(await waitCastCount(1), true)
    assert.equal(castEvents[0].command, 'addSubtitle')
    assert.equal(castEvents[0].payload.name, 'custom.pl.srt')

    // 4. Subtitle-only QR drop session rejects pasteText and importConfig with 403
    const deniedPaste = await fetch(`${sess.url}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'pasteText', text: 'Frieren', submit: true })
    })
    assert.equal(deniedPaste.status, 403)
    const deniedCfg = await fetch(`${sess.url}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'importConfig', jimakuApiKey: 'jmk-123' })
    })
    assert.equal(deniedCfg.status, 403)

    // 5. Full ("all") QR drop session allows pasteText & importConfig (and enforces supportsFontImport / valid ext)
    const allSess = await fetch(`${base}/remote/v1/drop/sessions`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        targetDeviceId: 'lg-tv-1',
        deviceName: 'LG OLED',
        deviceKind: 'tv',
        mode: 'all',
        episodeId: epId,
        episodeLabel: 'Frieren · Ep 1',
        supportsFontImport: true
      })
    }).then((r) => r.json())
    assert.equal(allSess.ok, true)

    const pasteRes = await fetch(`${allSess.url}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'pasteText', text: 'Frieren', submit: true })
    }).then((r) => r.json())
    assert.equal(pasteRes.ok, true)
    assert.equal(await waitCastCount(2), true)
    assert.equal(castEvents[1].command, 'pasteText')
    assert.equal(castEvents[1].payload.submit, true)

    const cfgRes = await fetch(`${allSess.url}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'importConfig', jimakuApiKey: 'jmk-123', extensionSource: 'gh:example/ext' })
    }).then((r) => r.json())
    assert.equal(cfgRes.ok, true)
    assert.equal(await waitCastCount(3), true)
    assert.equal(castEvents[2].command, 'importConfig')
    assert.equal(castEvents[2].payload.jimakuApiKey, 'jmk-123')
    assert.equal(castEvents[2].payload.extensionSource, 'gh:example/ext')

    // Rejects invalid font extension on importConfig
    const badFont = await fetch(`${allSess.url}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'importConfig', fontName: 'evil.exe', fontBase64: Buffer.from('0123456789abcdef').toString('base64') })
    })
    assert.equal(badFont.status, 400)

    // 5. Revoking session immediately expires GET & POST (410)
    const delSess = await fetch(`${base}/remote/v1/drop/sessions/${sess.token}`, { method: 'DELETE', headers: auth })
    assert.equal(delSess.status, 200)
    assert.equal((await fetch(sess.url)).status, 410)
    assert.equal((await fetch(`${sess.url}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'pasteText', text: 'late' })
    })).status, 410)

    // 6. Direct Bearer /cast works for addSubtitle/pasteText/importConfig too
    const directCast = await fetch(`${base}/remote/v1/cast`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        targetDeviceId: 'lg-tv-1',
        fromDeviceName: 'Phone App',
        command: 'addSubtitle',
        payload: { name: 'direct.ass', content: '[Script Info]\nTitle: Direct\n', asSecondary: true }
      })
    }).then((r) => r.json())
    assert.equal(directCast.ok, true)
    assert.equal(await waitCastCount(4), true)
    assert.equal(castEvents[3].command, 'addSubtitle')
    assert.equal(castEvents[3].payload.name, 'direct.ass')
    assert.equal(castEvents[3].payload.asSecondary, true)

    // 7. Subtitle proxy enforces auth + host allowlist + Jimaku-only Authorization header
    assert.equal((await fetch(`${base}/remote/v1/subtitles/fetch`, { method: 'POST', body: '{}' })).status, 401)
    const evilProxy = await fetch(`${base}/remote/v1/subtitles/fetch`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ url: 'https://evil.example/sub.srt' })
    })
    assert.equal(evilProxy.status, 400)
    const localProxy = await fetch(`${base}/remote/v1/subtitles/fetch`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ url: 'http://127.0.0.1:8789/remote/v1/status' })
    })
    assert.equal(localProxy.status, 400)

    const osProxy = await fetch(`${base}/remote/v1/subtitles/fetch`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        url: 'https://opensubtitles-v3.strem.io/subtitles/series/tt22248376:1:1.json',
        headers: { Authorization: 'should-strip-for-opensubtitles' }
      })
    }).then((r) => r.json())
    assert.equal(osProxy.ok, true)
    assert.match(Buffer.from(osProxy.bodyBase64, 'base64').toString('utf8'), /Proxied sub/)
    assert.equal(proxyRequests[0].headers.authorization, undefined, 'Authorization must only pass to jimaku.cc')

    const jmkProxy = await fetch(`${base}/remote/v1/subtitles/fetch`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        url: 'https://jimaku.cc/api/entries/search?anilist_id=154587',
        headers: { Authorization: 'jimaku-key-ok' }
      })
    }).then((r) => r.json())
    assert.equal(jmkProxy.ok, true)
    assert.equal(proxyRequests[1].headers.authorization, 'jimaku-key-ok')

    // 8. Remote subtitle auto-sync aligns subtitles against PC episode file
    const syncRes = await fetch(`${base}/remote/v1/stream/${epId}/sync-subtitle`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ subtitleName: 'frieren.ass', subtitleContent: '[Script Info]\nTitle: Raw' })
    }).then((r) => r.json())
    assert.equal(syncRes.ok, true)
    assert.equal(syncRes.tool, 'ffsubsync')
    assert.match(syncRes.content, /synced:Frieren - 01\.mkv:frieren\.ass/)

    sseAbort.abort()
    await pump
  } finally {
    await host.destroy()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

await check('Lightweight standby wake helper reports appState=standby, authenticates wake-app, yields port cleanly to full server, and shuts down', async () => {
  const { createRequire } = await import('node:module')
  const req = createRequire(import.meta.url)
  const { createStandbyController } = req('../electron/src/main/remoteHost/standbyWorker.cjs')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-standby-test-'))
  let spawnedCount = 0
  let exited = false
  let ctrl = null
  let fullHost = null
  const net = await import('node:net')
  const freePort = await new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
    s.on('error', reject)
  })
  try {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({
      enabled: true,
      standbyEnabled: true,
      port: freePort,
      exposeMode: 'local',
      serverName: 'My Gaming PC',
      token: 'tok-standby-secret'
    }))
    fs.writeFileSync(path.join(tmpDir, 'standby.json'), JSON.stringify({
      enabled: true,
      appExecPath: process.execPath,
      appArgs: ['--minimized']
    }))

    ctrl = createStandbyController({
      rootDir: tmpDir,
      spawnApp: () => {
        spawnedCount += 1
        return 999999 // non-existent fake PID
      },
      onExit: () => { exited = true }
    })
    const bound = await ctrl.start()
    assert.equal(bound.port, freePort, 'standby bound exact configured port')
    const base = `http://127.0.0.1:${bound.port}`
    const fromFrame = await fetch(`${base}/remote/v1/info`, { headers: { origin: 'null' } })
    assert.equal(fromFrame.headers.has('access-control-allow-origin'), false, 'a sandboxed frame on any website')
    const auth = { authorization: 'Bearer tok-standby-secret', 'content-type': 'application/json' }

    // 1. Unauthenticated /info reports appState=standby + wakeApp capability
    const info = await fetch(`${base}/remote/v1/info`).then((r) => r.json())
    assert.equal(info.ok, true)
    assert.equal(info.appState, 'standby')
    assert.equal(info.serverName, 'My Gaming PC')
    assert.equal(info.capabilities?.wakeApp, true)
    assert.equal(info.capabilities?.stream, false)

    // 2. /status requires Bearer auth (401 without, 200 standby with)
    assert.equal((await fetch(`${base}/remote/v1/status`)).status, 401)
    const st = await fetch(`${base}/remote/v1/status`, { headers: auth }).then((r) => r.json())
    assert.equal(st.ok, true)
    assert.equal(st.appState, 'standby')

    // 3. /library and /downloads return 503 with appState=standby
    const libRes = await fetch(`${base}/remote/v1/library`, { headers: auth })
    assert.equal(libRes.status, 503)
    assert.equal((await libRes.json()).appState, 'standby')

    // 4. /wake-app rejects unauthorized, accepts authorized (202), releases port, and spawns app
    assert.equal((await fetch(`${base}/remote/v1/wake-app`, { method: 'POST' })).status, 401)
    const wakeRes = await fetch(`${base}/remote/v1/wake-app`, { method: 'POST', headers: auth })
    assert.equal(wakeRes.status, 202)
    assert.equal((await wakeRes.json()).launching, true)
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(spawnedCount, 1, 'wake-app spawned Shiro once')
    assert.equal(ctrl.getState().listening, false, 'standby released port immediately after wake-app')

    // 5. Full Remote Host binds the exact same port cleanly and reports appState=running
    fullHost = createRemoteHostServer({
      port: bound.port,
      exposeMode: 'local',
      serverName: 'My Gaming PC',
      token: 'tok-standby-secret',
      enableDiscovery: false
    })
    await fullHost.start()
    const fullInfo = await fetch(`${base}/remote/v1/info`).then((r) => r.json())
    assert.equal(fullInfo.appState, 'running')
    await fullHost.destroy()
    fullHost = null

    // 6. Standby re-binds and responds cleanly to loopback _internal/yield and _internal/shutdown
    await ctrl.startListening()
    assert.equal(ctrl.getState().listening, true)
    const yieldRes = await fetch(`${base}/remote/v1/_internal/yield`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ pid: process.pid })
    })
    assert.equal(yieldRes.status, 200)
    await new Promise((r) => setTimeout(r, 120))
    assert.equal(ctrl.getState().listening, false, 'yield released port for Shiro')

    await ctrl.startListening()
    const stopRes = await fetch(`${base}/remote/v1/_internal/shutdown`, { method: 'POST', headers: auth })
    assert.equal(stopRes.status, 200)
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(exited, true, 'shutdown triggered clean exit')
  } finally {
    if (fullHost) await fullHost.destroy().catch(() => {})
    if (ctrl) await ctrl.destroy().catch(() => {})
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

await check('a question an index asks through this PC that leads back to it comes to an end', async () => {
  const { createEmbeddedLocalIndexServer } = await import('../electron/src/main/localIndex/server.js')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-index-ring-'))
  let asked = 0
  const index = createEmbeddedLocalIndexServer({
    dataDir: path.join(tmp, 'cache'),
    seedDir: path.join(tmp, 'seed'),
    port: await freePort(),
    autoCatchup: false,
    autoDeltaSync: false,
    resolveMedia: async (id) => ({ id }),
    buildMiss: async () => ({ sections: { recommended: [{ hash: 'a'.repeat(40), title: 'ours' }] } }),
    fetchImpl: (url, init) => { asked++; return fetch(url, init) }
  })
  const { localUrl } = await index.start()
  const host = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', serverName: 'Ring', token: 'tok-ring', enableDiscovery: false, getLocalIndexUrl: () => localUrl })
  try {
    const { localUrl: base } = await host.start()
    index.setUpstreamUrl(`${base}/remote/v1/index/${deriveIndexProxyToken('tok-ring')}`)
    const list = await (await fetch(`${localUrl}/anime/anilist/7/1.rank.json`)).text()
    assert.ok(list.includes('ours'))
    assert.equal(asked, 1)
  } finally {
    await index.destroy()
    await host.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a private server with a key in its path is not given out in place of an index that does not run', async () => {
  let url = ''
  const host = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', serverName: 'Path', token: 'tok-path', enableDiscovery: false, getLocalIndexUrl: () => url })
  try {
    const { localUrl: base } = await host.start()
    const say = async () => (await (await fetch(`${base}/remote/v1/status`, { headers: { authorization: 'Bearer tok-path' } })).text())
    url = 'http://127.0.0.1:8787'
    assert.match(await say(), /"available":true/)
    url = 'http://127.0.0.1:8787/PLAIN'
    assert.equal(/"available":true|PLAIN|remote\/v1\/index/.test(await say()), false)
  } finally { await host.destroy() }
})

await check('a PC whose page is still loading says so, answers once it has the library, and hands over what came meanwhile', async () => {
  const { registerHooks } = await import('node:module')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-starting-test-'))
  const code = (text) => 'data:text/javascript,' + encodeURIComponent(text)
  globalThis.__pc = { dir, handlers: new Map() }
  const standIns = {
    electron: code(`export const app = { getPath: () => globalThis.__pc.dir }, shell = {}
      export const ipcMain = { handle: (name, fn) => globalThis.__pc.handlers.set(name, fn), on: (name, fn) => globalThis.__pc.handlers.set(name, fn) }`),
    'electron-log': code('export default { info () {}, warn () {} }'),
    '../mpv/index.js': code('export const saveScreenshotToDisk = null'),
    '../mpv/subtitleSync.js': code('export const autoSyncSubtitleContent = null, detectSubtitleSyncTool = () => ({ available: false })'),
    '../storageCleanup.js': code('export const executeStorageCleanup = null'),
    '../libraryFs.js': code(`export const isLexicallyInRegisteredRoots = () => true, onAllowlistChange = () => {}
      export const isAllowedVideoPathReal = async (p) => ({ allowed: true, realPath: p }), isAllowedAudioPathReal = isAllowedVideoPathReal, isAllowedDeletePathReal = isAllowedVideoPathReal`),
    './standbyManager.js': code(`export const writeStandbyMetadata = () => ({}), syncStandbyAutoStart = () => {}, isStandbyHelperAlive = () => false
      export const yieldStandbyHelper = async () => {}, shutdownStandbyHelper = yieldStandbyHelper, ensureStandbyHelperRunning = yieldStandbyHelper`)
  }
  const hooks = registerHooks({
    resolve: (specifier, context, next) => standIns[specifier] && String(context.parentURL).endsWith('/remoteHost/index.js')
      ? { url: standIns[specifier], shortCircuit: true }
      : next(specifier, context)
  })
  const { attachRemoteHost } = await import('../electron/src/main/remoteHost/index.js')
  hooks.deregister()

  const got = []
  let isPageListening = false // what Electron does: a message to a page without listeners is gone, and nobody is told
  let reload = () => {}
  const webContents = {
    isDestroyed: () => false,
    send: (channel, payload) => { if (isPageListening && channel !== 'remoteHost:status') got.push([channel, payload]) },
    on: (name, fn) => { if (name === 'did-start-navigation') reload = () => { isPageListening = false; fn({ isMainFrame: true, isSameDocument: false }) } }
  }
  const call = (name, arg) => globalThis.__pc.handlers.get(name)({ sender: webContents, senderFrame: { parent: null } }, arg)
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const host = attachRemoteHost({ mainWindow: { isDestroyed: () => false, webContents } })
  const video = path.join(dir, 'Show - 01.mkv')
  fs.writeFileSync(video, 'video')
  const library = { episodes: [{ path: video, anilistId: 5, episode: 1, size: 5, mtime: 1 }] }
  const pageLoads = () => { isPageListening = true; return call('remoteHost:syncLibrary', library) }
  try {
    const st = await call('remoteHost:configure', { enabled: true, port: await freePort(), exposeMode: 'local' })
    const ask = (route, body) => fetch(`${st.localUrl}/remote/v1/${route}`, {
      headers: { authorization: `Bearer ${st.token}`, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
    })
    assert.equal((await (await ask('status')).json()).appState, 'starting')
    const progress = { mediaId: 5, episode: 1, name: 'Show', currentTime: 60, safeduration: 1400, updatedAt: 1000 }
    assert.equal((await ask('progress', progress)).status, 200)
    const download = ask('downloads', { anilistId: 5, episode: 2 })
    const list = ask('library')
    await pause(150)
    assert.deepEqual(got, [])
    await pageLoads()

    assert.deepEqual((await (await list).json()).episodes.map((e) => e.episode), [1], 'the library is not answered as empty')
    assert.deepEqual(got.map(([channel]) => channel), ['remoteHost:progressUpdate', 'remoteHost:downloadRequest'], 'both reach the page once it listens')
    assert.equal(got[0][1][0].currentTime, 60)
    assert.equal(got[1][1].payload.episode, 2)
    call('remoteHost:downloadResult', { jobId: got[1][1].jobId, result: { ok: true, status: 'queued' } })
    assert.equal((await download).status, 202)
    assert.equal((await (await ask('status')).json()).appState, 'running')

    // The page loads again (a restored backup): the library is known, but nobody listens for a moment.
    reload()
    got.length = 0
    await ask('progress', { ...progress, currentTime: 90, updatedAt: 2000 })
    assert.deepEqual(got, [])
    await pageLoads()
    assert.equal(got[0]?.[1][0].currentTime, 90)

    // A file whose show is only a guess is not deleted on a device's request; once it is certain, it is.
    const remove = async () => {
      const { episodes } = await (await ask('library')).json()
      assert.equal('unsure' in episodes[0], false, 'devices are not sent what they do not use')
      const res = await fetch(`${st.localUrl}/remote/v1/library/${episodes[0].id}`, { method: 'DELETE', headers: { authorization: `Bearer ${st.token}` } })
      return [res.status, (await res.json()).error]
    }
    got.length = 0
    library.episodes[0].unsure = true
    await pageLoads()
    assert.deepEqual(await remove(), [409, 'Shiro is not sure yet which show this file belongs to. Refresh the library on the PC, then delete again.'])
    assert.equal(fs.existsSync(video), true)
    assert.deepEqual(got, [], 'the page is not told of a deletion')
    delete library.episodes[0].unsure
    await pageLoads()
    assert.deepEqual(await remove(), [200, undefined])
    assert.equal(fs.existsSync(video), false)

    // What the PC's own player says it plays is offered to the devices. With the sync switch off nothing is, also right after a start.
    const played = await call('remoteHost:sendCast', { command: 'handoff', payload: { mediaId: 5, episode: 1, currentTime: 60, deviceId: 'pc', deviceKind: 'desktop' } })
    assert.equal(played.ok, true)
    assert.equal((await (await ask('devices')).json()).handoff?.mediaId, 5)
    await call('remoteHost:syncProgress', null)
    assert.equal((await ask('progress', progress)).status, 403)
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'remote-host', 'config.json'), 'utf8')).shareProgress, false)
    await call('remoteHost:syncProgress', [progress])
    assert.equal((await ask('progress', { ...progress, updatedAt: 3000 })).status, 200)
    await call('remoteHost:syncProgress', null)

    // The files that hold the access key and the synced library cannot be read at a start (a folder in their place stands in for
    // one another program holds): what they hold is not replaced, and is used as soon as they can be read.
    await host.destroy()
    const kept = ['config.json', 'profile.json'].map((name) => path.join(dir, 'remote-host', name))
    const savedConfig = JSON.parse(fs.readFileSync(kept[0], 'utf8'))
    const savedProfile = { updatedAt: 5, settings: { rssQuality: '720', playerSeek: 5 }, localList: { entries: { 11: { id: 11, mediaId: 11, status: 'CURRENT', progress: 3, updatedAt: 10 } }, deleted: {} } }
    fs.writeFileSync(kept[1], JSON.stringify(savedProfile))
    for (const file of kept) { fs.renameSync(file, `${file}.held`); fs.mkdirSync(file) }
    const again = attachRemoteHost({ mainWindow: { isDestroyed: () => false, webContents } })
    try {
      await call('remoteHost:configure', { enabled: true, port: savedConfig.port, exposeMode: 'local', serverName: 'Renamed' })
      await call('remoteHost:syncProfile', { updatedAt: 9, settings: { playerSeek: 30 }, localList: { entries: { 12: { id: 12, mediaId: 12, status: 'CURRENT', progress: 1, updatedAt: 20 } }, deleted: {} } })
      for (const file of kept) { fs.rmdirSync(file); fs.renameSync(`${file}.held`, file) }
      const now = await call('remoteHost:getStatus')
      await pause(100) // the key that was read now closed the connections made with the one before
      assert.equal((await fetch(`${now.localUrl}/remote/v1/progress`, { method: 'POST', headers: { authorization: `Bearer ${now.token}`, 'content-type': 'application/json' }, body: JSON.stringify(progress) })).status, 403)
      assert.equal(now.token, savedConfig.token, 'paired devices keep their access')
      assert.equal(now.config.serverName, 'Renamed')
      const onDisk = JSON.parse(fs.readFileSync(kept[0], 'utf8'))
      assert.deepEqual([onDisk.token, onDisk.serverName], [savedConfig.token, 'Renamed'])
      const profile = await call('remoteHost:syncProfile', { updatedAt: 10, settings: {} })
      assert.deepEqual(Object.keys(profile.localList.entries), ['11', '12'])
      assert.deepEqual([profile.settings.rssQuality, profile.settings.playerSeek], ['720', 30], 'what was synced meanwhile is the newer one')
      assert.deepEqual(JSON.parse(fs.readFileSync(kept[1], 'utf8')).localList, profile.localList)
    } finally {
      await again.destroy()
    }
  } finally {
    await host.destroy()
    delete globalThis.__pc
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

await check('a page that never gets ready: the library says "starting", and a download that was given up is not started later', async () => {
  const host = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', serverName: 'Slow', token: 'tok-slow', enableDiscovery: false, waitsForPage: true, libraryWaitMs: 50 })
  try {
    const { localUrl: base } = await host.start()
    const headers = { authorization: 'Bearer tok-slow' }
    for (const route of ['library', 'stream/abc', 'accounts']) {
      const res = await fetch(`${base}/remote/v1/${route}`, { headers })
      assert.equal(res.status, 503)
      assert.equal((await res.json()).appState, 'starting')
    }
  } finally { await host.destroy() }

  const { createPageLink } = await import('../electron/src/main/remoteHost/pageLink.js')
  const got = []
  const page = createPageLink((channel) => { got.push(channel); return true })
  const limit = { timeoutMs: 20, timeoutError: 'too long' }
  const anchor = setTimeout(() => {}, 5000) // the link's own timers do not keep a process alive
  assert.deepEqual(await page.ask('download', {}, limit), { ok: false, statusCode: 504, error: 'too long' })
  clearTimeout(anchor)
  page.opened()
  assert.deepEqual(got, [])
})

await check('the library stays while only downloads change, and comes whole again after the server was off or other folders are allowed', async () => {
  let allowed = ['a', 'b']
  const host = createRemoteHostServer({
    port: await freePort(), exposeMode: 'local', serverName: 'Same', token: 'tok-same', enableDiscovery: false, waitsForPage: true, libraryWaitMs: 50,
    isPathInRegisteredRoots: (file) => allowed.includes(path.basename(file)[0])
  })
  const episodes = ['a', 'b'].map((name, i) => ({ path: path.join(os.tmpdir(), `${name}.mkv`), anilistId: i + 1, episode: 1 }))
  const going = { sameLibrary: true, activeDownloads: [{ hash: 'a'.repeat(40), name: 'x', progress: 0.5 }] }
  const counts = () => [host.getStatus().episodesCount, host.getStatus().activeDownloadsCount]
  try {
    await host.start()
    assert.equal(host.setLibrarySnapshot(going), false, 'there is none to go on with')
    assert.equal(host.setLibrarySnapshot({ episodes }), true)
    assert.equal(host.setLibrarySnapshot(going), true)
    assert.deepEqual(counts(), [2, 1])

    allowed = ['a']
    host.foldersChanged()
    assert.equal(host.setLibrarySnapshot(going), false)
    host.setLibrarySnapshot({ episodes })
    assert.equal(host.setLibrarySnapshot(going), true)
    assert.deepEqual(counts(), [1, 1])

    await host.stop()
    const { localUrl } = await host.start()
    assert.equal(host.setLibrarySnapshot(going), false)
    assert.equal((await fetch(`${localUrl}/remote/v1/library`, { headers: { authorization: 'Bearer tok-same' } })).status, 503, 'the one from before is not given out as the one of now')
    assert.equal(host.setLibrarySnapshot({ episodes }), true)
  } finally { await host.destroy() }
})

await check('an episode whose device left before its file was found is not kept as streaming', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-left-early-'))
  const video = path.join(tmp, 'Show - 01.mkv')
  fs.writeFileSync(video, Buffer.alloc(8 * 1024 * 1024)) // more than the sockets take in by themselves
  let onAsked = null
  let goOn = null
  const host = createRemoteHostServer({
    port: await freePort(),
    exposeMode: 'local',
    token: 'tok-left',
    enableDiscovery: false,
    isAllowedVideoPath: async (p) => { // a disk that has to wake up first
      onAsked()
      await new Promise((resolve) => { goOn = resolve })
      return { allowed: true, realPath: p }
    }
  })
  try {
    const { localUrl: base } = await host.start()
    host.setLibrarySnapshot({ episodes: [{ path: video, anilistId: 1, episode: 1, size: 1 }] })
    const asked = new Promise((resolve) => { onAsked = resolve })
    const { createHash } = await import('node:crypto')
    const id = createHash('sha256').update(video).digest('hex').slice(0, 24)
    const req = http.get(`${base}/remote/v1/stream/${id}`, { headers: { authorization: 'Bearer tok-left' } })
    req.on('error', () => {})
    await asked
    req.destroy()
    await new Promise((resolve) => setTimeout(resolve, 100))
    goOn()
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(host.getActiveStreamPaths(), [])
  } finally {
    await host.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await check('a PC that does not sync watch progress neither keeps nor gives out positions, and a device keeps its own for later', async () => {
  const host = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', token: 'tok-share', enableDiscovery: false })
  const entry = (mediaId, updatedAt) => ({ mediaId, episode: 1, name: `Show ${mediaId}`, currentTime: 60, safeduration: 1400, updatedAt })
  try {
    const { localUrl: base } = await host.start()
    const ask = async (route, body) => {
      const res = await fetch(`${base}/remote/v1/${route}`, { headers: { authorization: 'Bearer tok-share', 'content-type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
      return { status: res.status, ...(await res.json()) }
    }
    host.setProgressSnapshot([entry(1, 1000)])
    await ask('handoff', { mediaId: 1, episode: 1, currentTime: 60 })
    assert.equal((await ask('progress')).entries.length, 1)
    host.setProgressSharing(false)
    assert.deepEqual((await ask('progress')).entries, [])
    assert.equal((await ask('devices')).handoff, null)
    assert.equal((await ask('progress', entry(2, 2000))).status, 403, 'refused, so that the device sends it again later')
    assert.equal((await ask('handoff', { mediaId: 2, episode: 1, currentTime: 5 })).handoff, null)
    host.setProgressSharing(true)
    assert.deepEqual((await ask('progress')).entries, [])
    assert.equal((await ask('progress', entry(2, 2000))).status, 200)
    assert.equal((await ask('progress')).entries[0].mediaId, 2)
  } finally { await host.destroy() }
})

await check('lists of release groups are synced whole, and one too long to sync is left out instead of cut', async () => {
  const host = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', token: 'tok-lists', enableDiscovery: false })
  const names = (n) => Array.from({ length: n }, (_, i) => `Group ${i}`)
  const send = (seasonal, updatedAt) => {
    host.setProfileSnapshot({ updatedAt, settings: { seasonal } })
    return host.getProfileSnapshot().settings.seasonal
  }
  assert.deepEqual(send({ blacklistGroups: names(400), trustedGroups: names(3) }, 1).blacklistGroups, names(400))
  const after = send({ blacklistGroups: names(1500), resolution: '720' }, 2)
  assert.equal(after.blacklistGroups, undefined, 'neither cut, nor answered with the older, shorter one')
  assert.deepEqual(after.trustedGroups, names(3))
  assert.equal(after.resolution, '720')
})

await check('"started over" marks are kept per account: another account on the PC does not lose its positions', async () => {
  const host = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', token: 'tok-marks', enableDiscovery: false })
  const { localUrl } = await host.start()
  const post = async (progressResets) => (await (await fetch(`${localUrl}/remote/v1/profile`, {
    method: 'POST',
    headers: { authorization: 'Bearer tok-marks', 'content-type': 'application/json' },
    body: JSON.stringify({ profile: { updatedAt: Date.now(), progressResets } })
  })).json()).profile.progressResets
  const marks = (server = host) => server.getProfileSnapshot().progressResets
  try {
    host.setAccount('anilist:1')
    host.setProfileSnapshot({ updatedAt: 1, progressResets: { 21: 5000 } })
    host.setProgressSnapshot([{ mediaId: 21, episode: 1, currentTime: 9, safeduration: 100, updatedAt: 6000 }])
    assert.deepEqual(await post({ 22: 7000 }), { 21: 5000, 22: 7000 })
    host.setAccount('anilist:2')
    assert.deepEqual(marks(), {}, 'the second account gets none of the first one\'s')
    const progress = await (await fetch(`${localUrl}/remote/v1/progress`, { headers: { authorization: 'Bearer tok-marks' } })).json()
    assert.deepEqual(progress.entries, [], 'nor do its devices go on getting the first one\'s positions')
    assert.deepEqual(await post({ 21: 5000, 22: 7000, 23: 8000 }), { 23: 8000 }, 'also not back from a phone that had them')

    const kept = JSON.parse(JSON.stringify(host.getStoredProfile()))
    const again = createRemoteHostServer({ port: 1, token: 'x', enableDiscovery: false })
    again.loadStoredProfile(kept)
    assert.deepEqual(marks(again), { 23: 8000 })
    again.setAccount('anilist:1')
    assert.deepEqual(marks(again), { 21: 5000, 22: 7000 }, 'the first account has its own back')
  } finally { await host.destroy() }

  // A file from before: whose marks they are is not known, so nobody's positions are deleted for them.
  for (const isLate of [false, true]) {
    const old = createRemoteHostServer({ port: 1, token: 'x', enableDiscovery: false })
    const file = { updatedAt: 5, settings: { rssQuality: '720' }, progressResets: { 21: 5000 } }
    if (isLate) old.setAccount('anilist:1')
    old.loadStoredProfile(file, { isLate })
    old.setAccount('anilist:1')
    assert.deepEqual([marks(old), old.getProfileSnapshot().settings.rssQuality], [{}, '720'])
    old.setProfileSnapshot({ updatedAt: Date.now(), progressResets: { 21: 5000 } })
    assert.deepEqual(marks(old), { 21: 5000 }, 'what the page itself has is its own')
  }
})

await check('a MyAnimeList sign-in renewed by the TV reaches the PC, and nothing else can be put in its place', async () => {
  const told = []
  const host = createRemoteHostServer({ port: await freePort(), exposeMode: 'local', token: 'tok-renew', enableDiscovery: false, onSignInRenewed: (account) => told.push(account) })
  const { localUrl } = await host.start()
  const now = Math.floor(Date.now() / 1000)
  const mal = (id, refresh, days) => ({ token: `acc-${refresh}`, refresh, refresh_in: now + days * 86400, reauth: false, viewer: { data: { Viewer: { id, name: 'n' } } } })
  const post = async (account, key = 'tok-renew') => {
    const res = await fetch(`${localUrl}/remote/v1/accounts`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ account }) })
    return res.ok ? (await res.json()).taken : res.status
  }
  try {
    host.setAccountsSnapshot({ malToken: { ...mal(5, 'old', 0), reauth: true }, profiles: [mal(6, 'six', 3)], sync: [] })
    assert.equal(await post(mal(5, 'new', 14), 'wrong'), 401)
    const { streamToken } = await (await fetch(`${localUrl}/remote/v1/status`, { headers: { authorization: 'Bearer tok-renew' } })).json()
    assert.equal(await post(mal(5, 'new', 14), streamToken), 401, 'the key for reading episodes is none for this')
    for (const no of [mal(7, 'stranger', 14), mal(6, 'older', 1), mal(5, 'far', 400), { ...mal(5, 'x', 14), reauth: true }, { ...mal(5, 'x', 14), viewer: { data: { Viewer: { id: 5, avatar: { medium: 'a' } } } } }, null]) assert.equal(await post(no), false)
    assert.deepEqual(told, [])
    assert.equal(await post(mal(5, 'new', 14)), true)
    assert.equal(await post(mal(6, 'six-new', 14)), true)
    assert.deepEqual(told.map(({ refresh, reauth }) => [refresh, reauth]), [['new', false], ['six-new', false]])
    assert.equal(host.getAccountsSnapshot().malToken.refresh, 'new')
  } finally { await host.destroy() }
})

console.log(`remote-server selftest: ${passed}/${passed} passed`)
