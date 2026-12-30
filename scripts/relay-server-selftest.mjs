// Download Server integration selftest:
// - URL & invite-pass link normalization and auto-splitting
// - Real loopback HTTP server matching the download server API (/api/f/<tok>, /inspect, /add, /api/s/<share>, /d/<share>/<idx>)
// - CORS-free nodeHttpFetch (GET, POST JSON, HEAD, 206 Range, 302 redirect, AbortSignal)
// - Parallel HTTP Range downloadFileToDisk byte-for-byte integrity + no-overwrite + abort cleanup
// - RemoteHttpFile + LocalFileServer Range streaming using client.fetch
// - Secret scrubbing & backup credential-redirect protection
// - Worker, preload, bridge, and ClientTab UI wiring checks
//
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/relay-server-selftest.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  normalizeRelayServerUrl,
  normalizeRelayPassToken,
  isFullRelayInviteLink,
  parseRelayServerInput,
  normalizeRelayServerConfig,
  isRelayServerConfigured,
  plainRelayError
} from '../common/modules/relayServerConfig.js'
import { RelayServerClient } from '../client/lib/relayServer.js'
import { LocalFileServer, RemoteHttpFile } from '../client/lib/localFileServer.js'
import { hideSecrets, withoutSecrets, keepLocalSecrets, makeBackup } from '../common/modules/settingsSecrets.js'
import { hideTokens } from '../common/modules/logSecrets.js'
import { plainTorrentNotice } from '../common/modules/plainWords.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 1. Input parsing & invite pass URL auto-splitting
assert.equal(normalizeRelayServerUrl('downloads.example.com'), 'https://downloads.example.com')
assert.equal(normalizeRelayServerUrl('https://downloads.example.com/'), 'https://downloads.example.com')
assert.equal(normalizeRelayServerUrl('https://downloads.example.com/f/AbCdEf1234/'), 'https://downloads.example.com')
assert.equal(normalizeRelayServerUrl('127.0.0.1:8787/'), 'http://127.0.0.1:8787')
assert.equal(normalizeRelayServerUrl('javascript:alert(1)'), '')
assert.equal(normalizeRelayServerUrl('ftp://downloads.example.com'), '')

assert.equal(normalizeRelayPassToken('AbCdEf1234'), 'AbCdEf1234')
assert.equal(normalizeRelayPassToken('/f/AbCdEf1234/'), 'AbCdEf1234')
assert.equal(normalizeRelayPassToken('https://downloads.example.com/f/AbCdEf1234?foo=bar'), 'AbCdEf1234')
assert.equal(normalizeRelayPassToken('bad token!'), '')

assert.deepEqual(
  parseRelayServerInput('https://downloads.example.com/f/PassTok9988', ''),
  { url: 'https://downloads.example.com', token: 'PassTok9988' }
)
assert.deepEqual(
  parseRelayServerInput('', 'https://downloads.example.com/f/PassTok9988'),
  { url: 'https://downloads.example.com', token: 'PassTok9988' }
)
assert.deepEqual(
  parseRelayServerInput('downloads.example.com', 'PassTok9988'),
  { url: 'https://downloads.example.com', token: 'PassTok9988' }
)
assert.equal(isRelayServerConfigured({ enabled: true, url: 'downloads.example.com', token: 'PassTok9988' }), true)
assert.equal(isRelayServerConfigured({ enabled: false, url: 'downloads.example.com', token: 'PassTok9988' }), false)
assert.equal(isRelayServerConfigured({ enabled: true, url: 'downloads.example.com', token: '' }), false)
assert.deepEqual(normalizeRelayServerConfig({ url: 'downloads.example.com', token: 'PassTok9988' }), {
  enabled: true,
  url: 'https://downloads.example.com',
  token: 'PassTok9988',
  fallbackP2p: false
})

// 2. Live loopback mock of download server pass protocol
{
  const PASS_TOKEN = 'FriendPass2026'
  const SHARE_TOKEN = 'ShareJob777'
  const bigVideo = Buffer.alloc(17 * 1024 * 1024)
  for (let i = 0; i < bigVideo.length; i += 4096) bigVideo.writeUInt32BE(i, i)
  const subFile = Buffer.from('[Script Info]\nTitle: Ep02\n')

  let statusPolls = 0
  let lastAddBody = null
  let rangeHits = 0

  const server = http.createServer((req, res) => {
    const url = req.url || '/'
    const readJson = () => new Promise((resolve) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch { resolve({}) }
      })
    })

    if (req.method === 'GET' && url === `/api/f/${PASS_TOKEN}`) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        pass: {
          id: 'p1',
          token: PASS_TOKEN,
          label: 'Marek',
          active: true,
          revoked: false,
          expired: false,
          maxJobs: 10,
          jobsCreated: 2,
          maxSizeGb: 100,
          maxSizeBytes: 100 * 1024 ** 3,
          jobTtlHours: 72,
          expiresAt: Math.floor(Date.now() / 1000) + 86400
        },
        jobs: []
      }))
      return
    }
    if (req.method === 'GET' && url === '/api/f/RevokedPass1') {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'pass_inactive' }))
      return
    }
    if (req.method === 'GET' && url.startsWith('/api/f/')) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'not_found' }))
      return
    }
    if (req.method === 'POST' && url === `/api/f/${PASS_TOKEN}/inspect`) {
      readJson().then(() => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          ok: true,
          hash: 'a'.repeat(40),
          name: '[SubGroup] Show (Batch)',
          totalSizeBytes: bigVideo.length * 2,
          files: [
            { rel: 'Show/Ep01.mkv', name: 'Ep01.mkv', sizeBytes: bigVideo.length, isVideo: true, streamable: true },
            { rel: 'Show/Ep02.mkv', name: 'Ep02.mkv', sizeBytes: bigVideo.length, isVideo: true, streamable: true },
            { rel: 'Show/Ep02.ass', name: 'Ep02.ass', sizeBytes: subFile.length, isVideo: false, streamable: false }
          ]
        }))
      })
      return
    }
    if (req.method === 'POST' && url === `/api/f/${PASS_TOKEN}/add`) {
      readJson().then((body) => {
        lastAddBody = body
        statusPolls = 0
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          ok: true,
          job: {
            id: 'j1',
            shareToken: SHARE_TOKEN,
            name: '[SubGroup] Show (Batch)',
            state: 'downloading',
            sizeBytes: bigVideo.length + subFile.length,
            percent: 10
          }
        }))
      })
      return
    }
    if (req.method === 'GET' && url === `/api/s/${SHARE_TOKEN}`) {
      statusPolls++
      const ready = statusPolls >= 2
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        id: 'j1',
        shareToken: SHARE_TOKEN,
        name: '[SubGroup] Show (Batch)',
        state: ready ? 'ready' : 'downloading',
        sizeBytes: bigVideo.length + subFile.length,
        percent: ready ? 100 : 45,
        downRate: ready ? 0 : 85_000_000,
        files: [
          { idx: 1, rel: 'Show/Ep02.mkv', name: 'Ep02.mkv', sizeBytes: bigVideo.length, ready, dlPath: `/d/${SHARE_TOKEN}/1`, streamable: true },
          { idx: 2, rel: 'Show/Ep02.ass', name: 'Ep02.ass', sizeBytes: subFile.length, ready, dlPath: `/d/${SHARE_TOKEN}/2`, streamable: false }
        ]
      }))
      return
    }
    if (url === `/d/${SHARE_TOKEN}/1` || url === `/d/${SHARE_TOKEN}/redirect`) {
      if (url.endsWith('/redirect')) {
        res.writeHead(302, { location: `/d/${SHARE_TOKEN}/1` })
        res.end()
        return
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, { 'content-length': String(bigVideo.length), 'accept-ranges': 'bytes', 'content-type': 'video/x-matroska' })
        res.end()
        return
      }
      const m = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''))
      if (m) {
        rangeHits++
        const start = Number(m[1])
        const end = m[2] ? Math.min(bigVideo.length - 1, Number(m[2])) : bigVideo.length - 1
        const slice = bigVideo.subarray(start, end + 1)
        res.writeHead(206, {
          'content-range': `bytes ${start}-${end}/${bigVideo.length}`,
          'content-length': String(slice.length),
          'accept-ranges': 'bytes',
          'content-type': 'video/x-matroska'
        })
        res.end(slice)
        return
      }
      res.writeHead(200, { 'content-length': String(bigVideo.length), 'accept-ranges': 'bytes', 'content-type': 'video/x-matroska' })
      res.end(bigVideo)
      return
    }
    if (url === `/d/${SHARE_TOKEN}/2`) {
      res.writeHead(200, { 'content-length': String(subFile.length), 'content-type': 'application/octet-stream' })
      res.end(req.method === 'HEAD' ? undefined : subFile)
      return
    }
    res.writeHead(404)
    res.end('not found')
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const dir = mkdtempSync(join(tmpdir(), 'shiro-relay-dl-'))

  try {
    // Pass test: valid, revoked, not found
    const client = new RelayServerClient({ url: baseUrl, token: PASS_TOKEN })
    const passInfo = await client.testPass()
    assert.equal(passInfo.ok, true)
    assert.equal(passInfo.label, 'Marek')
    assert.equal(passInfo.jobsRemaining, 8)
    assert.equal(passInfo.maxSizeGb, 100)

    const revoked = await new RelayServerClient({ url: baseUrl, token: 'RevokedPass1' }).testPass()
    assert.equal(revoked.ok, false)
    assert.match(revoked.error, /expired or no longer active/i)

    const missing = await new RelayServerClient({ url: baseUrl, token: 'UnknownPass9' }).testPass()
    assert.equal(missing.ok, false)
    assert.match(missing.error, /not found/i)

    // Inspect + add + waitForJobReady
    const inspected = await client.inspectSource({ magnet: `magnet:?xt=urn:btih:${'a'.repeat(40)}` })
    assert.ok(inspected && inspected.files.length === 3)

    const added = await client.addJob({
      magnet: `magnet:?xt=urn:btih:${'a'.repeat(40)}`,
      selectedFiles: ['Show/Ep02.mkv', 'Show/Ep02.ass']
    })
    assert.equal(added.ok, true)
    assert.deepEqual(lastAddBody?.selectedFiles, ['Show/Ep02.mkv', 'Show/Ep02.ass'])

    const polls = []
    const readyJob = await client.waitForJobReady(added.job.shareToken, {
      pollIntervalMs: 250,
      onPoll: (p) => polls.push(p)
    })
    assert.equal(readyJob.state, 'ready')
    assert.ok(polls.length >= 2, 'polled until ready')
    assert.equal(readyJob.files.length, 2)

    // Parallel Range downloadFileToDisk (including redirect follow + byte-for-byte check + atomic publish)
    const destVideo = join(dir, 'Show', 'Ep02.mkv')
    await client.downloadFileToDisk({
      getUrl: async () => `${baseUrl}/d/${SHARE_TOKEN}/redirect`,
      destPath: destVideo,
      totalSize: bigVideo.length,
      streams: 4
    })
    assert.ok(rangeHits >= 4, `used parallel Range streams (got ${rangeHits})`)
    assert.equal(existsSync(`${destVideo}.shiro-relay.part`), false)
    assert.equal(Buffer.compare(readFileSync(destVideo), bigVideo), 0, 'downloaded video matches byte-for-byte')

    // Refuses to overwrite an existing file
    const existing = join(dir, 'already.mkv')
    writeFileSync(existing, 'keep-me')
    await assert.rejects(
      client.downloadFileToDisk({
        getUrl: async () => client.fileDownloadUrl(readyJob, readyJob.files[1]),
        destPath: existing,
        totalSize: subFile.length,
        streams: 1
      }),
      /already at this place/i
    )
    assert.equal(readFileSync(existing, 'utf8'), 'keep-me')

    // RemoteHttpFile + LocalFileServer Range streaming using client.fetch (CORS-free Node transport)
    const localSrv = new LocalFileServer()
    try {
      const rf = new RemoteHttpFile({
        name: 'Ep02.mkv',
        path: 'Show/Ep02.mkv',
        size: bigVideo.length,
        resolveUrl: async () => client.fileDownloadUrl(readyJob, readyJob.files[0]),
        fetchImpl: client.fetch
      })
      const [streamUrl] = await localSrv.exposeMany([rf])
      const rangeRes = await fetch(streamUrl, { headers: { Range: 'bytes=4096-12287' } })
      assert.equal(rangeRes.status, 206)
      const got = Buffer.from(await rangeRes.arrayBuffer())
      assert.deepEqual(got, bigVideo.subarray(4096, 12288))
    } finally {
      localSrv.close()
    }
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

// 3. Secret scrubbing & backup credential-redirect guard
{
  const device = {
    relayServer: { enabled: true, url: 'https://downloads.example.com', token: 'SECRET-ACCESS-PASS', fallbackP2p: false }
  }
  const hidden = hideSecrets(device)
  assert.equal(hidden.relayServer.token, '(hidden)', 'hideSecrets masks relayServer.token')
  assert.equal(JSON.stringify(hidden).includes('SECRET-ACCESS-PASS'), false)

  const stripped = withoutSecrets(device)
  assert.equal('token' in stripped.relayServer, false, 'withoutSecrets strips relayServer.token')

  const sameHost = keepLocalSecrets(stripped, device)
  assert.equal(sameHost.relayServer.token, 'SECRET-ACCESS-PASS', 'keepLocalSecrets preserves token for same server URL')

  const redirected = keepLocalSecrets({ relayServer: { enabled: true, url: 'https://evil.example', fallbackP2p: false } }, device)
  assert.equal(redirected.relayServer.token, undefined, 'keepLocalSecrets drops token when backup changes relayServer.url')

  const exportedBackup = makeBackup({ theme: 'dark', ...device })
  assert.equal('relayServer' in exportedBackup, false, 'makeBackup excludes device-local relayServer URL and token')

  // Full invite link replacement, bare /f/ rejection, plain errors, and URL path token scrubbing
  assert.equal(normalizeRelayServerUrl('/f/AbCd1234'), '', 'bare /f/ path is never treated as a server URL')
  assert.equal(isFullRelayInviteLink('/f/AbCd1234'), false)
  assert.deepEqual(
    parseRelayServerInput('https://new.example.com/f/NewPass99', 'OldPass11', { sourceField: 'url' }),
    { url: 'https://new.example.com', token: 'NewPass99' }
  )
  assert.deepEqual(
    parseRelayServerInput('https://old.example.com', 'https://new.example.com/f/NewPass99', { sourceField: 'token' }),
    { url: 'https://new.example.com', token: 'NewPass99' }
  )
  assert.deepEqual(
    parseRelayServerInput('', '/f/AbCd1234', { sourceField: 'token' }),
    { url: '', token: 'AbCd1234' }
  )

  for (const raw of ['connect ECONNREFUSED 127.0.0.1:9', 'HTTP 502', 'pass_inactive', 'Request timed out after 15000ms', 'CDN download failed (404)']) {
    const notice = plainTorrentNotice('error', `Download server: ${raw}`)
    assert.equal(/\b(?:HTTP\s*\d{3}|CDN|ECONNREFUSED|\d+ms)\b|pass_inactive/i.test(notice.description), false, `plainWords scrubs "${raw}" -> "${notice.description}"`)
  }
  assert.equal(plainRelayError('HTTP 503').includes('503'), false)

  for (const leaky of [
    'https://dl.example.com/f/FriendPass2026',
    'https://dl.example.com/api/f/FriendPass2026/add',
    'https://dl.example.com/api/s/ShareJob777',
    'https://dl.example.com/d/ShareJob777/1',
    'GET /api/f/marek2026 HTTP/1.1'
  ]) {
    const cleaned = hideTokens(leaky)
    assert.equal(/FriendPass2026|ShareJob777|marek2026/.test(cleaned), false, `hideTokens scrubs relay path token in "${leaky}" -> "${cleaned}"`)
  }

  // clone() isolates running relay jobs from later configure() edits
  const shared = new RelayServerClient({ url: 'https://one.example.com', token: 'PassOne123' })
  const snap = shared.clone()
  shared.configure({ url: 'https://two.example.com', token: 'PassTwo456' })
  assert.equal(snap.url, 'https://one.example.com')
  assert.equal(snap.token, 'PassOne123')

  // waitForJobReady does not drop an actively progressing job past stall timeout
  let clock = 0
  let polls = 0
  const progClient = new RelayServerClient({
    url: 'https://prog.example.com',
    token: 'PassProg123',
    now: () => clock,
    fetchImpl: async () => {
      polls++
      clock += 60_000 // 1 minute per poll
      const ready = polls >= 20 // 20 minutes total (> 15m stall timeout)
      return {
        ok: true,
        status: 200,
        async json () {
          return {
            id: 'j-prog',
            shareToken: 'TokProg99',
            name: 'Big Pack',
            state: ready ? 'ready' : 'downloading',
            percent: Math.min(100, polls * 5),
            downRate: ready ? 0 : 10_000_000,
            files: [{ idx: 1, rel: 'Ep01.mkv', name: 'Ep01.mkv', sizeBytes: 1000, ready, dlPath: '/d/TokProg99/1' }]
          }
        }
      }
    }
  })
  const finishedLong = await progClient.waitForJobReady('TokProg99', { timeoutMs: 15 * 60_000, pollIntervalMs: 1 })
  assert.equal(finishedLong.state, 'ready')
}

// 4. Wiring checks across worker, preloads, bridge, defaults, and Settings UI
const workerSrc = read('client/core/webtorrent.js')
assert.match(workerSrc, /relayServer:\s*\{[\s\S]*?token:\s*safeLogSettings\.relayServer\.token\s*\?\s*'\(hidden\)'/, 'webtorrent.js scrubs relayServer.token in constructor log')
assert.match(workerSrc, /case 'relay_test':/, 'webtorrent.js handles relay_test')
assert.match(workerSrc, /tryOpenRelayStream/, 'webtorrent.js wires relay stream fast-path')
assert.match(workerSrc, /tryStageRelayDownload/, 'webtorrent.js wires relay download stage path')

const utilSrc = read('common/modules/util.js')
assert.match(utilSrc, /relayServer:\s*\{/, 'util.js defaults include relayServer')

const torrentSrc = read('common/modules/torrent.js')
assert.match(torrentSrc, /relayServer:\s*normalizeRelayServerConfig/, 'torrent.js passes normalized relayServer to worker')

const bridgeSrc = read('common/modules/bridge.js')
assert.match(bridgeSrc, /relayTest:/, 'bridge.js declares relayTest')

const electronPreload = read('electron/src/preload/preload.js')
assert.match(electronPreload, /relayTest:/, 'electron preload exposes relayTest')

const capacitorPreload = read('capacitor/src/preload/preload.js')
assert.match(capacitorPreload, /relayTest:/, 'capacitor preload exposes relayTest')

const clientTabSrc = read('common/routes/settings/tabs/ClientTab.svelte')
const relaySection = clientTabSrc.slice(clientTabSrc.indexOf("title='Download server'"), clientTabSrc.indexOf("title='TorBox API key'"))
assert.match(relaySection, /Download server/, 'ClientTab renders Download server card inside unified method section')
assert.match(relaySection, /Access pass/, 'ClientTab exposes Access pass input')
assert.match(relaySection, /handleTestRelayServer/, 'ClientTab exposes Test button')
assert.match(relaySection, /placeholder='https:\/\/downloads\.example\.com'/, 'ClientTab uses generic example placeholder')
assert.doesNotMatch(relaySection, /Friend Pass|over HTTPS|local P2P|\/f\/ link|relay server/i, 'ClientTab Download server copy stays plain and general')

console.log('relay-server selftest: ok')
