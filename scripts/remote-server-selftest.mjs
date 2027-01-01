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

    // Dry run deletes nothing on disk
    const dry = await executeStorageCleanup({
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

  const readiness = await checkWolReadiness()
  assert.equal(readiness.ok, true)
  assert.ok(Array.isArray(readiness.steps) && readiness.steps.length >= 1)
  assert.ok(readiness.recommendation?.headline && readiness.recommendation?.options?.length >= 2)

  const { identifyRouterVendor, recommendRemoteWakeStrategy } = await import('../electron/src/main/remoteHost/wol.js')
  assert.equal(identifyRouterVendor('3C-F0-83-BE-25-D0').kind, 'isp')
  assert.equal(identifyRouterVendor('04:D4:C4:11:22:33').kind, 'prosumer')
  assert.equal(recommendRemoteWakeStrategy({ router: { vendor: 'ASUS', kind: 'prosumer' } }).recommendedAwayMethod, 'router-wol')
  assert.equal(recommendRemoteWakeStrategy({ router: { vendor: 'Arcadyan (ISP gateway)', kind: 'isp' } }).recommendedAwayMethod, 'smart-plug')

  const { normalizeWakeUrl } = await import('../common/modules/remoteServer/protocol.js')
  assert.equal(normalizeWakeUrl('http://100.117.224.46:8790/wake'), 'http://100.117.224.46:8790/wake')
  assert.equal(normalizeWakeUrl('javascript:alert(1)'), '')

  const { buildFfmpegTranscodeArgs } = await import('../electron/src/main/remoteHost/transcode.js')
  const ffArgs = buildFfmpegTranscodeArgs('C:\\anime\\ep01.mkv', '720p', 95)
  assert.ok(ffArgs.includes('-ss') && ffArgs.includes('95') && ffArgs.includes('-copyts') && ffArgs.includes('libx264') && ffArgs.includes('matroska') && ffArgs.includes('0:s?') && ffArgs.includes('0:t?') && ffArgs.includes('pipe:1'))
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
      { path: 'C:\\Anime\\Old.mkv', size: 2 * 1024 * 1024 * 1024, mtime: 1_000, watched: true }
    ],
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

    // 4. Phone browser sends pasteText & importConfig via drop page
    const pasteRes = await fetch(`${sess.url}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'pasteText', text: 'Frieren', submit: true })
    }).then((r) => r.json())
    assert.equal(pasteRes.ok, true)
    assert.equal(await waitCastCount(2), true)
    assert.equal(castEvents[1].command, 'pasteText')
    assert.equal(castEvents[1].payload.submit, true)

    const cfgRes = await fetch(`${sess.url}/send`, {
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
    const badFont = await fetch(`${sess.url}/send`, {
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

console.log(`remote-server selftest: ${passed}/${passed} passed`)
