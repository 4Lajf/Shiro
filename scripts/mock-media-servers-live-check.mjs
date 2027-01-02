/**
 * Live local mock-server integration harness for ALL Shiro media server protocols:
 *   1. Jellyfin       (real HTTP server: /System/Info/Public, /Users/AuthenticateByName, 403->/Users/Me, Items, Range video + ASS subs)
 *   2. Emby           (real HTTP server: /emby/... routes, auth, Items, Range video + SRT subs)
 *   3. Plex           (real HTTP server: /identity, X-Plex-Token, /library/sections, Range part stream + external subs)
 *   4. WebDAV NAS     (real HTTP server: OPTIONS, PROPFIND Depth 0/1 207 XML, Basic Auth, subfolder crawl, Range video + ASS sidecar)
 *   5. HTTP Directory (real HTTP server: Nginx/Apache HTML index with traps, subfolder crawl, Range video + SRT sidecar)
 *   6. Shiro Companion (real `electron/src/main/remoteHost/server.js` with 6-digit pairing & download capability)
 *
 * Modes:
 *   - Verification (default):
 *       node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/mock-media-servers-live-check.mjs
 *     Starts all 6 servers on loopback ports, runs real TCP end-to-end checks through Shiro's real
 *     `client.js`, `adapters.js`, `mediaSources.js`, and Range video + subtitle streaming, then exits cleanly.
 *
 *   - Interactive serve mode (for clicking around in a running Shiro app):
 *       node scripts/mock-media-servers-live-check.mjs --serve
 *     Leaves all 6 servers running on fixed localhost ports with a real ffmpeg-generated video clip
 *     and prints URLs, credentials, and a pairing code.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const SERVE_MODE = process.argv.includes('--serve')
const FRIEREN_ID = 154587
const SAMPLE_ASS = `[Script Info]
Title: Mock Frieren Sub
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,Mock NAS subtitle stream works!
`
const SAMPLE_SRT = `1
00:00:00,000 --> 00:00:02,000
Mock NAS SRT subtitle works!
`

/**
 * Create a tiny real playable MP4 video via ffmpeg if available, else synthetic bytes.
 * @param {string} outDir
 */
function buildSampleVideo (outDir) {
  const mp4Path = path.join(outDir, 'sample.mp4')
  try {
    execFileSync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=#1e293b:s=320x180:d=2:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
      '-c:a', 'aac', '-b:a', '64k',
      '-movflags', '+faststart',
      mp4Path
    ], { stdio: 'ignore', timeout: 15_000 })
    const buf = fs.readFileSync(mp4Path)
    if (buf.byteLength > 1024) return { buf, path: mp4Path, realVideo: true }
  } catch {}
  const fallback = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
    Buffer.alloc(8192, 0x42)
  ])
  fs.writeFileSync(mp4Path, fallback)
  return { buf: fallback, path: mp4Path, realVideo: false }
}

/**
 * Serve a Buffer with full HTTP Range (`206 Partial Content`) support, like real NASes/media servers.
 */
function sendRangeBuffer (req, res, buf, contentType = 'video/mp4') {
  const total = buf.byteLength
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Content-Type', contentType)
  const range = String(req.headers.range || '')
  const m = range.match(/^bytes=(\d+)-(\d*)$/i)
  if (m) {
    const start = Number(m[1])
    const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1
    if (start >= total || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` })
      res.end()
      return
    }
    const slice = buf.subarray(start, end + 1)
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(slice.byteLength)
    })
    res.end(req.method === 'HEAD' ? undefined : slice)
    return
  }
  res.writeHead(200, { 'Content-Length': String(total) })
  res.end(req.method === 'HEAD' ? undefined : buf)
}

function readBody (req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => resolve(''))
  })
}

function checkBasicAuth (req, expectedUser, expectedPass) {
  const hdr = String(req.headers.authorization || '')
  if (!hdr.startsWith('Basic ')) return false
  const decoded = Buffer.from(hdr.slice(6).trim(), 'base64').toString('utf8')
  return decoded === `${expectedUser}:${expectedPass}`
}

function listenServer (server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject)
      const addr = server.address()
      resolve(typeof addr === 'object' && addr ? addr.port : port)
    })
  })
}

function closeServer (server) {
  return new Promise((resolve) => {
    try { server.close(() => resolve()) } catch { resolve() }
  })
}

// ---------------------------------------------------------------------------
// 1. Mock Jellyfin & 2. Mock Emby factory
// ---------------------------------------------------------------------------
function createMockJellyfinOrEmby ({ kind = 'jellyfin', videoBuf }) {
  const isEmby = kind === 'emby'
  const prefix = isEmby ? '/emby' : ''
  const serverName = isEmby ? 'Mock Emby NAS' : 'Mock Jellyfin NAS'
  const productName = isEmby ? 'Emby Server' : 'Jellyfin Server'
  const adminToken = isEmby ? 'emby-admin-key-123' : 'jf-admin-key-123'
  const userToken = isEmby ? 'emby-user-tok-456' : 'jf-user-tok-456'
  const userId = isEmby ? 'emby-user-01' : 'jf-user-01'
  const epItemId = isEmby ? 'emby-ep-02' : 'jf-ep-01'
  const epNum = isEmby ? 2 : 1
  const subExt = isEmby ? 'srt' : 'ass'
  const subText = isEmby ? SAMPLE_SRT : SAMPLE_ASS

  function extractToken (req, urlObj) {
    const h = String(req.headers['x-emby-token'] || '')
    if (h) return h.trim()
    const auth = String(req.headers['x-emby-authorization'] || '')
    const m = auth.match(/Token="([^"]+)"/i)
    if (m) return m[1]
    return String(urlObj.searchParams.get('api_key') || '').trim()
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
    const p = urlObj.pathname

    // Emby only answers under /emby prefix; Jellyfin answers at root
    if (isEmby && !p.startsWith('/emby/')) {
      res.writeHead(404)
      res.end('Not found')
      return
    }
    const rel = isEmby ? p.slice('/emby'.length) : p

    if (req.method === 'GET' && rel === '/System/Info/Public') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        ServerName: serverName,
        ProductName: productName,
        Version: isEmby ? '4.8.10.0' : '10.10.3',
        Id: `${kind}-mock-id-01`
      }))
      return
    }

    if (req.method === 'POST' && rel === '/Users/AuthenticateByName') {
      const raw = await readBody(req)
      let body = {}
      try { body = JSON.parse(raw) } catch {}
      if (body.Username === 'animeuser' && body.Pw === 'secret123') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          AccessToken: userToken,
          User: { Id: userId, Name: 'animeuser' }
        }))
        return
      }
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Invalid credentials' }))
      return
    }

    const tok = extractToken(req, urlObj)
    if (tok !== adminToken && tok !== userToken) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Unauthorized' }))
      return
    }

    if (req.method === 'GET' && rel === '/System/Info') {
      // Simulate real Jellyfin/Emby behavior: non-admin user tokens receive 403 on /System/Info!
      if (tok !== adminToken) {
        res.writeHead(403, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Admin required' }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ServerName: serverName, ProductName: productName, Version: '10.10.3' }))
      return
    }

    if (req.method === 'GET' && rel === '/Users/Me') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ Id: userId, Name: 'animeuser' }))
      return
    }

    if (req.method === 'GET' && (rel === `/Users/${userId}/Items` || rel === '/Items')) {
      const types = String(urlObj.searchParams.get('IncludeItemTypes') || '')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (types === 'Series') {
        res.end(JSON.stringify({
          Items: [{ Id: `${kind}-series-frieren`, Name: 'Sousou no Frieren', ProviderIds: { AniList: String(FRIEREN_ID) } }]
        }))
        return
      }
      res.end(JSON.stringify({
        Items: [{
          Id: epItemId,
          Type: 'Episode',
          Name: `Frieren Episode ${epNum}`,
          SeriesId: `${kind}-series-frieren`,
          SeriesName: 'Sousou no Frieren',
          IndexNumber: epNum,
          ParentIndexNumber: 1,
          Path: `/media/anime/Frieren/[SubsPlease] Sousou no Frieren - 0${epNum} (1080p).mkv`,
          DateCreated: '2026-01-15T12:00:00Z',
          MediaSources: [{
            Id: `${epItemId}-src`,
            Size: videoBuf.byteLength,
            MediaStreams: [{
              Type: 'Subtitle',
              IsExternal: true,
              Index: 2,
              Codec: subExt,
              Language: 'eng',
              DisplayTitle: `English (${subExt.toUpperCase()})`
            }]
          }]
        }]
      }))
      return
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && rel === `/Videos/${epItemId}/stream`) {
      sendRangeBuffer(req, res, videoBuf, 'video/mp4')
      return
    }

    if (req.method === 'GET' && rel === `/Videos/${epItemId}/${epItemId}-src/Subtitles/2/Stream.${subExt}`) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(subText)
      return
    }

    res.writeHead(404)
    res.end('Not found')
  })

  return { server, serverName, adminToken, userToken, userId, username: 'animeuser', password: 'secret123', epNum, prefix }
}

// ---------------------------------------------------------------------------
// 3. Mock Plex Media Server
// ---------------------------------------------------------------------------
function createMockPlex ({ videoBuf }) {
  const token = 'plex-secret-token-789'
  const serverName = 'Mock Plex NAS'
  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
    const p = urlObj.pathname

    if (req.method === 'GET' && p === '/identity') {
      res.writeHead(200, {
        'Content-Type': 'application/xml; charset=utf-8',
        'X-Plex-Protocol': '1.0'
      })
      res.end('<?xml version="1.0" encoding="UTF-8"?><MediaContainer size="0" machineIdentifier="mock-plex-machine-01" version="1.41.0"/>')
      return
    }

    const tok = String(req.headers['x-plex-token'] || urlObj.searchParams.get('X-Plex-Token') || '').trim()
    if (tok !== token) {
      res.writeHead(401, { 'Content-Type': 'text/plain' })
      res.end('Unauthorized')
      return
    }

    if (req.method === 'GET' && p === '/') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        MediaContainer: { friendlyName: serverName, version: '1.41.0.8994', machineIdentifier: 'mock-plex-machine-01' }
      }))
      return
    }

    if (req.method === 'GET' && p === '/library/sections') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        MediaContainer: { Directory: [{ key: '1', type: 'show', title: 'Anime' }] }
      }))
      return
    }

    // As Plex does: the list of all episodes leaves the subtitle files out, and only the episode itself names them.
    if (req.method === 'GET' && (p === '/library/sections/1/all' || p === '/library/metadata/9003')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({
        MediaContainer: {
          Metadata: [{
            ratingKey: '9003',
            title: 'Killing Magic',
            grandparentTitle: 'Sousou no Frieren',
            index: 3,
            addedAt: 1736942400,
            Guid: [{ id: `anilist://${FRIEREN_ID}` }],
            Media: [{
              Part: [{
                key: '/library/parts/9003/file.mp4',
                file: '/anime/Frieren/[SubsPlease] Sousou no Frieren - 03 (1080p).mkv',
                size: videoBuf.byteLength,
                ...(p === '/library/metadata/9003'
                  ? {
                      Stream: [
                        { streamType: 1, codec: 'h264' },
                        { streamType: 3, codec: 'ass', displayTitle: 'Inside the video' },
                        { streamType: 3, key: '/library/streams/90031', codec: 'ass', language: 'English', displayTitle: 'English (ASS)' }
                      ]
                    }
                  : {})
              }]
            }]
          }]
        }
      }))
      return
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && p === '/library/parts/9003/file.mp4') {
      sendRangeBuffer(req, res, videoBuf, 'video/mp4')
      return
    }

    if (req.method === 'GET' && p === '/library/streams/90031') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(SAMPLE_ASS)
      return
    }

    res.writeHead(404)
    res.end('Not found')
  })

  return { server, serverName, token, epNum: 3 }
}

// ---------------------------------------------------------------------------
// 4. Mock WebDAV NAS (Synology / QNAP / Nextcloud style)
// ---------------------------------------------------------------------------
function createMockWebDav ({ videoBuf }) {
  const username = 'nasuser'
  const password = 'naspassword'
  const mkvName = '[SubsPlease] Sousou no Frieren - 04 (1080p).mkv'
  const subName = '[SubsPlease] Sousou no Frieren - 04 (1080p).en.ass'
  const encMkv = encodeURIComponent(mkvName)
  const encSub = encodeURIComponent(subName)

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
    const p = urlObj.pathname

    if (req.method === 'OPTIONS') {
      res.writeHead(200, { DAV: '1, 2', Allow: 'OPTIONS, PROPFIND, GET, HEAD' })
      res.end()
      return
    }

    if (!checkBasicAuth(req, username, password)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Mock WebDAV NAS"', DAV: '1, 2' })
      res.end('Auth required')
      return
    }

    if (req.method === 'PROPFIND') {
      const depth = String(req.headers.depth || '1')
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8', DAV: '1, 2' })
      if (p === '/anime' || p === '/anime/') {
        const subDir = depth === '0'
          ? ''
          : `<D:response><D:href>/anime/Frieren/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
        res.end(`<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response><D:href>/anime/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
  ${subDir}
</D:multistatus>`)
        return
      }
      if (p === '/anime/Frieren' || p === '/anime/Frieren/') {
        res.end(`<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response><D:href>/anime/Frieren/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
  <D:response><D:href>/anime/Frieren/${encMkv}</D:href><D:propstat><D:prop><D:getcontentlength>${videoBuf.byteLength}</D:getcontentlength><D:getlastmodified>Thu, 15 Jan 2026 12:00:00 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
  <D:response><D:href>/anime/Frieren/${encSub}</D:href><D:propstat><D:prop><D:getcontentlength>${Buffer.byteLength(SAMPLE_ASS)}</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
</D:multistatus>`)
        return
      }
      res.writeHead(404)
      res.end('Not found')
      return
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && decodeURIComponent(p) === `/anime/Frieren/${mkvName}`) {
      sendRangeBuffer(req, res, videoBuf, 'video/mp4')
      return
    }

    if (req.method === 'GET' && decodeURIComponent(p) === `/anime/Frieren/${subName}`) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(SAMPLE_ASS)
      return
    }

    res.writeHead(404)
    res.end('Not found')
  })

  return { server, username, password, epNum: 4, mkvName }
}

// ---------------------------------------------------------------------------
// 5. Mock HTTP Directory Index (Nginx / Apache / Caddy / rclone style)
// ---------------------------------------------------------------------------
function createMockHttpIndex ({ videoBuf }) {
  const mkvName = '[SubsPlease] Sousou no Frieren - 05 (1080p).mkv'
  const subName = '[SubsPlease] Sousou no Frieren - 05 (1080p).srt'
  const encMkv = encodeURIComponent(mkvName)
  const encSub = encodeURIComponent(subName)

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1')
    const p = urlObj.pathname

    if (req.method === 'PROPFIND' || req.method === 'OPTIONS') {
      res.writeHead(405)
      res.end('Method Not Allowed')
      return
    }

    if (req.method === 'GET' && (p === '/anime' || p === '/anime/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html><html><head><title>Index of /anime/</title></head><body>
<h1>Index of /anime/</h1><hr><pre>
<a href="../">../</a>
<a href="?C=N;O=D">Name</a>
<a href="https://evil.example/nope.mkv">External Trap</a>
<a href="Frieren/">Frieren/</a>
</pre><hr></body></html>`)
      return
    }

    if (req.method === 'GET' && (p === '/anime/Frieren' || p === '/anime/Frieren/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html><html><head><title>Index of /anime/Frieren/</title></head><body>
<h1>Index of /anime/Frieren/</h1><hr><pre>
<a href="../">../</a>
<a href="${encMkv}">${mkvName}</a>
<a href="${encSub}">${subName}</a>
</pre><hr></body></html>`)
      return
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && decodeURIComponent(p) === `/anime/Frieren/${mkvName}`) {
      sendRangeBuffer(req, res, videoBuf, 'video/mp4')
      return
    }

    if (req.method === 'GET' && decodeURIComponent(p) === `/anime/Frieren/${subName}`) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(SAMPLE_SRT)
      return
    }

    res.writeHead(404)
    res.end('Not found')
  })

  return { server, epNum: 5, mkvName }
}

// ---------------------------------------------------------------------------
// Main runner
// ---------------------------------------------------------------------------
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-mock-nas-'))
const sample = buildSampleVideo(tmpDir)

const jf = createMockJellyfinOrEmby({ kind: 'jellyfin', videoBuf: sample.buf })
const em = createMockJellyfinOrEmby({ kind: 'emby', videoBuf: sample.buf })
const px = createMockPlex({ videoBuf: sample.buf })
const dav = createMockWebDav({ videoBuf: sample.buf })
const httpIdx = createMockHttpIndex({ videoBuf: sample.buf })

const { createRemoteHostServer } = await import('../electron/src/main/remoteHost/server.js')

const jfPort = await listenServer(jf.server, SERVE_MODE ? 18096 : 0)
const emPort = await listenServer(em.server, SERVE_MODE ? 18097 : 0)
const pxPort = await listenServer(px.server, SERVE_MODE ? 18240 : 0)
const davPort = await listenServer(dav.server, SERVE_MODE ? 18005 : 0)
const httpPort = await listenServer(httpIdx.server, SERVE_MODE ? 18080 : 0)

let shiroPort = SERVE_MODE ? 18789 : 0
if (!shiroPort) {
  const probe = http.createServer()
  shiroPort = await listenServer(probe, 0)
  await closeServer(probe)
}
const shiroHost = createRemoteHostServer({
  port: shiroPort,
  exposeMode: 'local',
  enableDiscovery: false,
  serverName: 'Mock Shiro PC'
})
await shiroHost.start()
const shiroEpPath = path.join(tmpDir, '[SubsPlease] Sousou no Frieren - 06 (1080p).mkv')
fs.copyFileSync(sample.path, shiroEpPath)
fs.writeFileSync(path.join(tmpDir, '[SubsPlease] Sousou no Frieren - 06 (1080p).en.ass'), SAMPLE_ASS)
shiroHost.setLibrarySnapshot({
  episodes: [{
    path: shiroEpPath,
    name: path.basename(shiroEpPath),
    size: sample.buf.byteLength,
    mtime: Date.now(),
    anilistId: FRIEREN_ID,
    episode: 6,
    title: 'Sousou no Frieren'
  }],
  activeDownloads: []
})

const urls = {
  jellyfin: `http://127.0.0.1:${jfPort}`,
  emby: `http://127.0.0.1:${emPort}`,
  plex: `http://127.0.0.1:${pxPort}`,
  webdav: `http://127.0.0.1:${davPort}/anime`,
  httpIndex: `http://127.0.0.1:${httpPort}/anime/`,
  shiro: `http://127.0.0.1:${shiroPort}`
}

if (SERVE_MODE) {
  const { code } = shiroHost.createPairingCode(30 * 60_000)
  console.log('\nMock media servers running (Ctrl+C to stop):')
  console.log(`  Video clip: ${sample.realVideo ? 'real 2s H.264/AAC MP4 via ffmpeg' : 'synthetic fallback'} (${sample.buf.byteLength} bytes)\n`)
  console.log(`  1. Jellyfin       ${urls.jellyfin}`)
  console.log(`       Sign-in:     user=${jf.username}  pass=${jf.password}  (or API key: ${jf.adminToken})`)
  console.log(`  2. Emby           ${urls.emby}`)
  console.log(`       Sign-in:     user=${em.username}  pass=${em.password}  (or API key: ${em.adminToken})`)
  console.log(`  3. Plex           ${urls.plex}`)
  console.log(`       Token:       ${px.token}`)
  console.log(`  4. WebDAV NAS     ${urls.webdav}`)
  console.log(`       Basic Auth:  user=${dav.username}  pass=${dav.password}`)
  console.log(`  5. HTTP Directory ${urls.httpIndex}`)
  console.log(`       Auth:        none`)
  console.log(`  6. Shiro PC       ${urls.shiro}`)
  console.log(`       Pair code:   ${code}  (valid 30 min)\n`)
  process.on('SIGINT', async () => {
    await Promise.all([closeServer(jf.server), closeServer(em.server), closeServer(px.server), closeServer(dav.server), closeServer(httpIdx.server), shiroHost.destroy()])
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
    process.exit(0)
  })
  await new Promise(() => {})
}

// ---------------------------------------------------------------------------
// Live end-to-end verification through Shiro's real client & helper modules
// ---------------------------------------------------------------------------
await import('fake-indexeddb/auto')
if (typeof globalThis.window === 'object' && globalThis.window) {
  globalThis.window.addEventListener ??= () => {}
  globalThis.window.removeEventListener ??= () => {}
  globalThis.window.dispatchEvent ??= () => true
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    visibilityState: 'visible',
    documentElement: { style: { setProperty: () => {} } }
  }
}

const { cache, caches, cacheReady } = await import('@/modules/cache.js')
await cacheReady()
const { settings } = await import('@/modules/settings.js')
const {
  autoDetectRemoteServer,
  signInJellyfinServer,
  pairWithRemoteServer,
  testRemoteServerConnection,
  refreshRemoteLibrary,
  sendDownloadToRemote,
  remoteLibraryEpisodes,
  remoteEpisodesByMedia,
  remoteServerEnabled,
  remoteServerCanDownload,
  remoteServerLabel,
  remoteServerState
} = await import('@/modules/remoteServer/client.js')
const { withOwnSubtitles } = await import('@/modules/remoteServer/adapters.js')
const {
  compactSourceLabel,
  buildModalServerOptions,
  remoteEpisodeToModalRow,
  summarizeMediaAvailability
} = await import('@/modules/mediaSources.js')

// Pre-seed the external match cache for WebDAV & HTTP Directory filenames so the test stays 100% offline/deterministic
// while still running the real `resolveExternalMediaEntry` code path in `client.js`.
cache.setEntry(caches.GENERAL, 'externalNasMatchCache', {
  [`f:frieren/${dav.mkvName.toLowerCase()}`]: { mediaId: FRIEREN_ID, episode: dav.epNum },
  [`f:frieren/${httpIdx.mkvName.toLowerCase()}`]: { mediaId: FRIEREN_ID, episode: httpIdx.epNum }
})

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

async function verifyLiveRangeStreamAndSubtitles (ep, expectedSubText) {
  assert.ok(ep.streamUrl || ep.id, 'episode has stream target')
  const streamUrl = ep.streamUrl
  const headers = ep.headers || {}
  const rangeRes = await fetch(streamUrl, {
    headers: { ...headers, Range: 'bytes=0-511' }
  })
  assert.equal(rangeRes.status, 206, `expected 206 Partial Content from ${streamUrl}, got ${rangeRes.status}`)
  const chunk = Buffer.from(await rangeRes.arrayBuffer())
  assert.equal(chunk.byteLength, 512, 'exact 512-byte range chunk returned')
  assert.ok(chunk.equals(sample.buf.subarray(0, 512)), 'streamed video bytes match source file exactly')

  assert.ok(Array.isArray(ep.subtitles) && ep.subtitles.length >= 1, 'external/sidecar subtitle discovered')
  const sub = ep.subtitles[0]
  const subRes = await fetch(sub.url, { headers: sub.headers || headers })
  assert.equal(subRes.status, 200, `subtitle fetch failed (${subRes.status}) at ${sub.url}`)
  const subBody = await subRes.text()
  assert.ok(subBody.includes(expectedSubText), 'subtitle body matches expected content')
}

function verifyUiDerivedState (expectedLabel, expectedEpNum, expectedCanDownload) {
  assert.equal(remoteServerEnabled.value, true)
  assert.equal(remoteServerCanDownload.value, expectedCanDownload)
  const eps = remoteEpisodesByMedia.value.get(FRIEREN_ID) || []
  assert.equal(eps.length, 1)
  assert.equal(eps[0].episode, expectedEpNum)

  const badge = summarizeMediaAvailability({
    remoteEnabled: remoteServerEnabled.value,
    remoteLabel: remoteServerLabel.value,
    remoteEpisodes: eps,
    episode: expectedEpNum
  })
  assert.equal(badge.kind, 'remote')
  assert.equal(badge.label, compactSourceLabel(expectedLabel, 12))
  assert.ok(badge.tooltip.includes(expectedLabel), `tooltip should contain full server name: ${badge.tooltip}`)

  const modalOpts = buildModalServerOptions({
    remote: { enabled: true, label: remoteServerLabel.value, url: settings.value.remoteServer.url, hasEpisode: true },
    shiro: { enabled: true, label: 'Shiro Index' }
  })
  assert.equal(modalOpts.length, 2)
  assert.equal(modalOpts[0].id, 'remote')
  assert.equal(modalOpts[0].detail, 'Saved here')

  const row = remoteEpisodeToModalRow(eps[0], { serverLabel: remoteServerLabel.value, episode: expectedEpNum })
  assert.equal(row.kind, 'remote')
  assert.equal(row.served.groupName, expectedLabel)
  assert.equal(row.served.labels[0].text, `Saved on ${expectedLabel}`)
}

console.log(`Live mock media-server integration check (${sample.realVideo ? 'real ffmpeg MP4' : 'synthetic MP4'}, ${sample.buf.byteLength} bytes):`)

try {
  await check('Auto-detect distinguishes all 6 live servers over real TCP/HTTP', async () => {
    const dJf = await autoDetectRemoteServer(urls.jellyfin)
    assert.equal(dJf.ok, true)
    assert.equal(dJf.mode, 'jellyfin')
    assert.equal(dJf.serverName, 'Mock Jellyfin NAS')

    const dEm = await autoDetectRemoteServer(urls.emby)
    assert.equal(dEm.ok, true)
    assert.equal(dEm.mode, 'emby')
    assert.equal(dEm.serverName, 'Mock Emby NAS')

    const dPx = await autoDetectRemoteServer(urls.plex)
    assert.equal(dPx.ok, true)
    assert.equal(dPx.mode, 'plex')

    const dDav = await autoDetectRemoteServer(urls.webdav)
    assert.equal(dDav.ok, true)
    assert.equal(dDav.mode, 'webdav')

    const dHttp = await autoDetectRemoteServer(urls.httpIndex)
    assert.equal(dHttp.ok, true)
    assert.equal(dHttp.mode, 'http-index')

    const dShiro = await autoDetectRemoteServer(urls.shiro)
    assert.equal(dShiro.ok, true)
    assert.equal(dShiro.mode, 'pc')
    assert.equal(dShiro.serverName, 'Mock Shiro PC')
  })

  await check('Jellyfin: bad password fails, non-admin sign-in passes 403->/Users/Me, library + Range MP4 + ASS sub + download refused', async () => {
    const bad = await signInJellyfinServer({ url: urls.jellyfin, mode: 'jellyfin', username: 'animeuser', password: 'wrong' })
    assert.equal(bad.ok, false)

    const signed = await signInJellyfinServer({ url: urls.jellyfin, mode: 'jellyfin', username: jf.username, password: jf.password })
    assert.equal(signed.ok, true, `Jellyfin sign-in failed: ${signed.error}`)
    assert.equal(signed.userId, jf.userId)
    assert.equal(settings.value.remoteServer.password, '', 'Jellyfin password is not persisted after token sign-in')
    assert.equal(remoteServerState.value.status, 'connected')

    verifyUiDerivedState('Mock Jellyfin NAS', 1, false)
    await verifyLiveRangeStreamAndSubtitles(remoteLibraryEpisodes.value[0], 'Mock NAS subtitle stream works!')

    const dl = await sendDownloadToRemote({ title: 'Frieren', episode: 1 }, { quiet: true })
    assert.equal(dl.ok, false)
    assert.match(dl.error, /cannot accept downloads/i)
  })

  await check('Emby: non-admin sign-in under /emby prefix, library + Range MP4 + SRT sub + download refused', async () => {
    const signed = await signInJellyfinServer({ url: urls.emby, mode: 'emby', username: em.username, password: em.password })
    assert.equal(signed.ok, true, `Emby sign-in failed: ${signed.error}`)
    assert.equal(settings.value.remoteServer.mode, 'emby')
    assert.equal(remoteServerState.value.status, 'connected')

    verifyUiDerivedState('Mock Emby NAS', 2, false)
    await verifyLiveRangeStreamAndSubtitles(remoteLibraryEpisodes.value[0], 'Mock NAS SRT subtitle works!')
  })

  await check('Plex: bad token refused, valid X-Plex-Token connects, library + Range MP4 + ASS sub + download refused', async () => {
    const bad = await testRemoteServerConnection(urls.plex, 'bad-token', { mode: 'plex' })
    assert.equal(bad.ok, false)

    settings.value = {
      ...settings.value,
      remoteServer: {
        ...settings.value.remoteServer,
        enabled: true,
        mode: 'plex',
        url: urls.plex,
        token: px.token,
        serverName: '',
        serverKind: 'plex'
      }
    }
    const ok = await testRemoteServerConnection()
    assert.equal(ok.ok, true, `Plex test failed: ${ok.error}`)
    const lib = await refreshRemoteLibrary({ quiet: true })
    assert.equal(lib.ok, true, `Plex refresh failed: ${lib.error}`)

    verifyUiDerivedState('Mock Plex NAS', 3, false)
    await verifyLiveRangeStreamAndSubtitles(await withOwnSubtitles(remoteLibraryEpisodes.value[0]), 'Mock NAS subtitle stream works!')

    // The server answers, but not with the episodes: those known from it stay, and the failure is told.
    const liveFetch = globalThis.fetch
    globalThis.fetch = async (input, init) => String(input).includes('/library/sections/')
      ? new Response('', { status: 500 })
      : liveFetch(input, init)
    try {
      const failedLib = await refreshRemoteLibrary({ quiet: true })
      assert.equal(failedLib.ok, false)
      assert.ok(failedLib.error)
      assert.equal(remoteServerState.value.status, 'connected')
      assert.equal(remoteServerState.value.error, failedLib.error)
      verifyUiDerivedState('Mock Plex NAS', 3, false)

      // Another server's episodes are not kept in its place.
      const plexUrl = settings.value.remoteServer.url
      settings.value = { ...settings.value, remoteServer: { ...settings.value.remoteServer, url: plexUrl.replace('127.0.0.1', 'localhost') } }
      await refreshRemoteLibrary({ quiet: true })
      assert.equal(remoteLibraryEpisodes.value.length, 0)
      settings.value = { ...settings.value, remoteServer: { ...settings.value.remoteServer, url: plexUrl } }
    } finally {
      globalThis.fetch = liveFetch
    }
    assert.equal((await refreshRemoteLibrary({ quiet: true })).ok, true)
    assert.equal(remoteServerState.value.error, '')
    verifyUiDerivedState('Mock Plex NAS', 3, false)
  })

  await check('WebDAV NAS: bad Basic Auth refused, PROPFIND crawl + Range MP4 + ASS sidecar + download refused', async () => {
    const bad = await testRemoteServerConnection(urls.webdav, '', { mode: 'webdav', username: 'nasuser', password: 'wrong' })
    assert.equal(bad.ok, false)

    const preSaveTest = await testRemoteServerConnection(urls.webdav, '', { mode: 'webdav', username: dav.username, password: dav.password })
    assert.equal(preSaveTest.ok, true, `WebDAV pre-save test failed: ${preSaveTest.error}`)

    settings.value = {
      ...settings.value,
      remoteServer: {
        ...settings.value.remoteServer,
        enabled: true,
        mode: 'webdav',
        url: urls.webdav,
        token: '',
        username: dav.username,
        password: dav.password,
        serverName: 'Synology NAS',
        serverKind: 'webdav'
      }
    }
    const lib = await refreshRemoteLibrary({ quiet: true })
    assert.equal(lib.ok, true, `WebDAV refresh failed: ${lib.error}`)

    verifyUiDerivedState('Synology NAS', 4, false)
    await verifyLiveRangeStreamAndSubtitles(remoteLibraryEpisodes.value[0], 'Mock NAS subtitle stream works!')
  })

  await check('HTTP Directory: tokenless HTML index crawl (ignoring traps) + Range MP4 + SRT sidecar + download refused', async () => {
    const preSaveTest = await testRemoteServerConnection(urls.httpIndex, '', { mode: 'http-index', username: '', password: '' })
    assert.equal(preSaveTest.ok, true, `HTTP Index pre-save test failed: ${preSaveTest.error}`)

    settings.value = {
      ...settings.value,
      remoteServer: {
        ...settings.value.remoteServer,
        enabled: true,
        mode: 'http-index',
        url: urls.httpIndex,
        token: '',
        username: '',
        password: '',
        serverName: 'Seedbox HTTP',
        serverKind: 'http-index'
      }
    }
    const lib = await refreshRemoteLibrary({ quiet: true })
    assert.equal(lib.ok, true, `HTTP Index refresh failed: ${lib.error}`)

    verifyUiDerivedState('Seedbox HTTP', 5, false)
    await verifyLiveRangeStreamAndSubtitles(remoteLibraryEpisodes.value[0], 'Mock NAS SRT subtitle works!')
  })

  await check('Shiro Companion PC: 6-digit pairing unlocks remoteServerCanDownload=true + Range MP4 + ASS sub', async () => {
    const { code } = shiroHost.createPairingCode(60_000)
    const paired = await pairWithRemoteServer(urls.shiro, code)
    assert.equal(paired.ok, true, `Shiro pairing failed: ${paired.error}`)

    verifyUiDerivedState('Mock Shiro PC', 6, true)

    const ep = remoteLibraryEpisodes.value[0]
    const tok = settings.value.remoteServer.token
    const streamRes = await fetch(`${urls.shiro}/remote/v1/stream/${encodeURIComponent(ep.id)}`, {
      headers: { Authorization: `Bearer ${tok}`, Range: 'bytes=0-511' }
    })
    assert.equal(streamRes.status, 206)
    const chunk = Buffer.from(await streamRes.arrayBuffer())
    assert.ok(chunk.equals(sample.buf.subarray(0, 512)))

    const subRes = await fetch(`${urls.shiro}/remote/v1/stream/${encodeURIComponent(ep.id)}/subtitles/0`, {
      headers: { Authorization: `Bearer ${tok}` }
    })
    assert.equal(subRes.status, 200)
    assert.ok((await subRes.text()).includes('Mock NAS subtitle stream works!'))
  })

  console.log(`\nmock-media-servers-live-check: ok (${passed} live protocol checks passed)`)
} finally {
  await Promise.all([
    closeServer(jf.server),
    closeServer(em.server),
    closeServer(px.server),
    closeServer(dav.server),
    closeServer(httpIdx.server),
    shiroHost.destroy()
  ])
  try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
}
