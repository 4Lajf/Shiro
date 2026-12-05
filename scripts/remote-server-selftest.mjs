/**
 * End-to-end selftest for Shiru's Remote Companion (item 2.51 / R528):
 * - Protocol helpers (`common/modules/remoteServer/protocol.js`)
 * - Secret scrubbing (`common/modules/settingsSecrets.js` hides `remoteServer.token`)
 * - Live Shiru PC Remote Host HTTP server (`electron/src/main/remoteHost/server.js`):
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
  indexRemoteEpisodesByMedia
} from '../common/modules/remoteServer/protocol.js'
import { hideSecrets, withoutSecrets, keepLocalSecrets } from '../common/modules/settingsSecrets.js'
import { createRemoteHostServer } from '../electron/src/main/remoteHost/server.js'

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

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
  assert.equal(remoteServerDisplayLabel({ enabled: true, mode: 'pc', serverKind: 'shiru-pc', serverName: 'Shiru PC' }), 'PC')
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
  const local = { remoteServer: { enabled: true, mode: 'pc', url: 'http://192.168.1.50:8789', token: 'shiru-secret-token-xyz' } }
  assert.equal(hideSecrets(local).remoteServer.token, '(hidden)')
  assert.equal('token' in withoutSecrets(local).remoteServer, false)
  const imported = { remoteServer: { enabled: true, mode: 'custom', url: 'https://evil.test', token: 'injected-token' } }
  const merged = keepLocalSecrets(imported, local)
  assert.equal(merged.remoteServer.token, 'shiru-secret-token-xyz')
  assert.equal(merged.remoteServer.url, 'https://evil.test')
})

await check('live Shiru PC Remote Host server handles pairing, auth, library, Range streaming, sidecar subtitles, and download hand-over', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-remote-host-test-'))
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
    assert.equal(info.serverKind, 'shiru-pc')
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
    assert.ok(paired.token && paired.token.startsWith('shiru-'))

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
  } finally {
    await host.destroy()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

console.log(`remote-server selftest: ${passed}/${passed} passed`)
